// Follows city/godot/core/station/apps/chat/chat_rows.gd.
//
// The Chat app's transcript as drawn: a row a thing said or done, in the
// transcript's order. Events wait in a queue and are drawn a few a frame
// (`drawQueued`, within a budget), so a long session's replay never holds
// a frame. A bubble's text is set once a frame, however many chunks joined
// it, and a bubble holds one paragraph element a paragraph, so a long
// reply streamed a chunk at a time re-lays only its last paragraph.
//
// The rows:
// - the player's prompt, the agent's text and its thoughts: bubbles, where
//   consecutive chunks join the last bubble of their kind;
// - a tool call: one collapsible row, which its updates change in place;
// - a plan: a checklist;
// - a permission request: a card with its options, until it is answered;
// - an error: a notice built from its kind;
// - anything else: a quiet "(update)".
//
// In the page each row is an item of the transcript's log (`role="log"`),
// so a screen reader hears each new one; a tool call's header is a button
// that says whether it is expanded.

import type { Dict } from "../../../gd";
import { h } from "../../../ui/screen";
import { label } from "../../app";
import type { ChatApp } from "../chat_app";
import { ANSWERED, ANSWERED_AUTOMATICALLY, CANCELLED, UPDATE, contentText, noticeFor, planText } from "../chat_app";
import { Taken } from "./chat_transcript";

/** What a paragraph break is in a bubble's text. */
export const PARAGRAPH = "\n\n";
/** The kinds of row that are text: a bubble, or a line. */
export const TEXT_KINDS = ["prompt", "message", "thought", "plan", "update", "notice"];

/** What a row keeps of itself (Godot's node metadata). */
interface RowMeta {
  kind: string;
  text?: string;
  paragraphs?: HTMLElement;
  sealed?: number;
  tool?: Dict;
  header?: HTMLButtonElement;
  details?: HTMLElement;
  seq?: number;
  label?: HTMLElement;
  names?: Record<string, string>;
  options?: HTMLElement;
  answer?: HTMLElement;
  auto?: boolean;
}

/** The time now, in microseconds. */
function usec(): number {
  return (typeof performance !== "undefined" ? performance.now() : Date.now()) * 1000;
}

export class ChatRows {
  private readonly app: ChatApp;
  /** Where the rows go. */
  private readonly box: HTMLElement;
  /** Events waiting to be drawn, from `queueAt` on. */
  private queued: Dict[] = [];
  private queueAt = 0;
  /** The last row drawn: a chunk joins it when it is a bubble of its kind. */
  private lastRow: HTMLElement | null = null;
  /** Each row's metadata. */
  private readonly meta = new WeakMap<HTMLElement, RowMeta>();
  /** Each tool call's row, by `toolCallId`. */
  private readonly toolRows = new Map<string, HTMLElement>();
  /** Each permission request's card, by its seq. */
  private readonly permissionCards = new Map<number, HTMLElement>();
  /** The bubbles whose text grew since it was last set. */
  private readonly dirty = new Set<HTMLElement>();

  constructor(app: ChatApp, box: HTMLElement) {
    this.app = app;
    this.box = box;
  }

  /** Queues `acpEvent` to be drawn. */
  queue(acpEvent: Dict): void {
    this.queued.push(acpEvent);
  }

  /** Whether events or text are still waiting to be drawn. */
  drawing(): boolean {
    return this.queueAt < this.queued.length || this.dirty.size > 0;
  }

  /** Draws everything waiting, at once. */
  flush(): void {
    this.drawQueued(-1);
    this.setText();
  }

  /** Draws waiting events until `budgetUsec` has passed, or all of them when it is negative. */
  drawQueued(budgetUsec: number): void {
    const started = usec();
    while (this.queueAt < this.queued.length) {
      this.drawEvent(this.queued[this.queueAt]);
      this.queueAt += 1;
      if (budgetUsec >= 0 && usec() - started >= budgetUsec) {
        break;
      }
    }
    if (this.queueAt >= this.queued.length) {
      this.queued = [];
      this.queueAt = 0;
    }
  }

  /** Sets the text of every bubble that grew, once. */
  setText(): void {
    for (const row of this.dirty) {
      if (row.isConnected) {
        this.layOutText(row);
      }
    }
    this.dirty.clear();
  }

  /** Removes every row and everything waiting. */
  clear(): void {
    this.box.textContent = "";
    this.queued = [];
    this.queueAt = 0;
    this.lastRow = null;
    this.toolRows.clear();
    this.permissionCards.clear();
    this.dirty.clear();
  }

  /** Draws the transcript again from `events`, in their order. */
  redraw(events: Dict[]): void {
    this.clear();
    this.queued = [...events];
  }

  /** Re-applies the skin to every row. */
  restyle(): void {
    for (const row of this.box.children) {
      this.styleRow(row as HTMLElement);
    }
  }

  /** The card for the permission request at `seq`, or null. */
  permissionCard(seq: number): HTMLElement | null {
    return this.permissionCards.get(seq) ?? null;
  }

  /** Shows the answer the transcript holds for request `seq`, if its card is drawn. */
  showAnswer(seq: number): void {
    const card = this.permissionCards.get(seq);
    if (card !== undefined) {
      this.showAnswerOf(card);
    }
  }

  /** Offers again the options of every request not yet answered: an answer sent while the stream dropped may never have reached the hub. */
  reopenOptions(): void {
    for (const card of this.permissionCards.values()) {
      for (const b of (this.meta.get(card)?.options as HTMLElement).querySelectorAll("button")) {
        b.disabled = false;
      }
      this.showAnswerOf(card);
    }
  }

  /** The options of request `seq` wait for the hub to record the answer. */
  holdOptions(seq: number): void {
    const card = this.permissionCards.get(seq);
    if (card !== undefined) {
      for (const b of (this.meta.get(card)?.options as HTMLElement).querySelectorAll("button")) {
        b.disabled = true;
      }
    }
  }

  /**
   * The transcript as shown, for tests: each row's kind and its words (a
   * text row's whole text; otherwise every label and button showing in it,
   * a line each).
   */
  rows(): [string, string][] {
    const out: [string, string][] = [];
    for (const row of this.box.children) {
      const m = this.meta.get(row as HTMLElement);
      if (m === undefined) {
        continue;
      }
      const words = m.text !== undefined ? m.text : ChatRows.words(row as HTMLElement).join("\n");
      out.push([m.kind, words]);
    }
    return out;
  }

  private static words(node: HTMLElement): string[] {
    const words: string[] = [];
    for (const child of node.children) {
      const c = child as HTMLElement;
      if (c.hidden) {
        continue;
      }
      if ((c.classList.contains("label") || c instanceof HTMLButtonElement) && (c.textContent ?? "") !== "") {
        words.push(c.textContent ?? "");
      }
      words.push(...ChatRows.words(c));
    }
    return words;
  }

  // ---- Drawing one event ----

  private drawEvent(acpEvent: Dict): void {
    const payload: Dict = acpEvent.payload !== null && typeof acpEvent.payload === "object" && !Array.isArray(acpEvent.payload) ? acpEvent.payload : {};
    switch (String(acpEvent.type ?? "")) {
      case "user-prompt": {
        let text = String(payload.text ?? "");
        const images: unknown[] = Array.isArray(payload.images) ? payload.images : [];
        if (images.length > 0) {
          text += `\n(${images.length} ${images.length === 1 ? "image" : "images"})`;
        }
        this.addTextRow("prompt", text);
        break;
      }
      case "agent-update":
        this.drawUpdate(payload);
        break;
      case "permission-request":
        this.addPermissionCard(Math.trunc(Number(acpEvent.seq ?? 0)), payload);
        break;
      case "error":
        this.addTextRow("notice", noticeFor(payload));
        break;
      case "state":
      case "permission-answer":
        break;
      default:
        this.addTextRow("update", UPDATE);
    }
  }

  private drawUpdate(payload: Dict): void {
    const update = String(payload.sessionUpdate ?? "");
    switch (update) {
      case "agent_message_chunk":
      case "agent_thought_chunk": {
        const kind = update === "agent_message_chunk" ? "message" : "thought";
        const text = contentText(payload.content);
        const last = this.lastRow !== null ? this.meta.get(this.lastRow) : undefined;
        if (this.lastRow !== null && last !== undefined && last.kind === kind) {
          last.text = String(last.text ?? "") + text;
          this.dirty.add(this.lastRow);
        } else {
          this.addTextRow(kind, text);
        }
        break;
      }
      case "tool_call":
      case "tool_call_update": {
        const id = String(payload.toolCallId ?? "");
        const row = this.toolRows.get(id) ?? this.addToolRow(id);
        this.updateToolRow(row, payload);
        break;
      }
      case "plan":
        this.addTextRow("plan", planText(payload.entries ?? []));
        break;
      default:
        this.addTextRow("update", UPDATE);
    }
  }

  private addRow(m: RowMeta, row: HTMLElement): HTMLElement {
    this.meta.set(row, m);
    row.classList.add("chat-row");
    row.dataset.kind = m.kind;
    this.styleRow(row);
    this.box.appendChild(row);
    this.lastRow = row;
    return row;
  }

  /** A bubble or a line of text: a panel holding a paragraph element a paragraph. */
  private addTextRow(kind: string, text: string): HTMLElement {
    const row = h("div");
    const paragraphs = h("div", "vbox");
    paragraphs.style.gap = "6px";
    row.appendChild(paragraphs);
    // Where the last paragraph starts: those before it are laid out for good.
    this.addRow({ kind, text, paragraphs, sealed: 0 }, row);
    this.layOutText(row);
    return row;
  }

  /**
   * Brings a text row's paragraphs up to its text: each paragraph finished
   * since last time gets its own element, and only the last paragraph's is
   * set again.
   */
  private layOutText(row: HTMLElement): void {
    const m = this.meta.get(row) as RowMeta;
    const text = String(m.text ?? "");
    const paragraphs = m.paragraphs as HTMLElement;
    let sealed = m.sealed ?? 0;
    if (paragraphs.children.length === 0) {
      this.addParagraph(row);
    }
    let at = text.indexOf(PARAGRAPH, sealed);
    while (at !== -1) {
      (paragraphs.lastElementChild as HTMLElement).textContent = text.slice(sealed, at);
      sealed = at + PARAGRAPH.length;
      this.addParagraph(row);
      at = text.indexOf(PARAGRAPH, sealed);
    }
    m.sealed = sealed;
    const last = paragraphs.lastElementChild as HTMLElement;
    const tail = text.slice(sealed);
    if (last.textContent !== tail) {
      last.textContent = tail;
    }
  }

  private addParagraph(row: HTMLElement): void {
    const m = this.meta.get(row) as RowMeta;
    const p = h("p", "label wrap");
    p.style.textAlign = m.kind === "prompt" ? "right" : "left";
    (m.paragraphs as HTMLElement).appendChild(p);
  }

  /** A tool call: its title, kind and status on a button that shows or hides what it did. */
  private addToolRow(id: string): HTMLElement {
    const row = h("div");
    const box = h("div", "vbox");
    const header = h("button", "flat chat-tool-header");
    header.type = "button";
    header.name = "Header";
    header.setAttribute("aria-expanded", "false");
    const details = label("Details");
    details.classList.add("wrap");
    details.hidden = true;
    details.id = `tool-${Math.random().toString(36).slice(2)}`;
    header.setAttribute("aria-controls", details.id);
    header.addEventListener("click", () => {
      details.hidden = !(details.hidden && (details.textContent ?? "") !== "");
      header.setAttribute("aria-expanded", String(!details.hidden));
      this.refreshToolHeader(row);
    });
    box.append(header, details);
    row.appendChild(box);
    this.toolRows.set(id, row);
    return this.addRow({ kind: "tool", tool: { toolCallId: id }, header, details }, row);
  }

  /** Takes a tool call's fields, the first report's and each update's. */
  private updateToolRow(row: HTMLElement, payload: Dict): void {
    const m = this.meta.get(row) as RowMeta;
    const tool = m.tool as Dict;
    for (const field of ["title", "kind", "status", "content", "locations"]) {
      if (payload[field] !== null && payload[field] !== undefined) {
        tool[field] = payload[field];
      }
    }
    const lines: string[] = [];
    if (Array.isArray(tool.content)) {
      for (const item of tool.content) {
        if (item === null || typeof item !== "object" || Array.isArray(item)) {
          continue;
        }
        if (item.type === "diff") {
          lines.push(`Changed ${String(item.path ?? "")}`);
        } else {
          const text = contentText(item.content ?? item);
          if (text !== "") {
            lines.push(text);
          }
        }
      }
    }
    if (Array.isArray(tool.locations)) {
      for (const location of tool.locations) {
        if (location !== null && typeof location === "object" && "path" in location) {
          lines.push(String(location.path));
        }
      }
    }
    (m.details as HTMLElement).textContent = lines.join("\n");
    this.refreshToolHeader(row);
  }

  private refreshToolHeader(row: HTMLElement): void {
    const m = this.meta.get(row) as RowMeta;
    const tool = m.tool as Dict;
    const details = m.details as HTMLElement;
    const parts = [String(tool.title ?? "Tool call")];
    for (const field of ["kind", "status"]) {
      if (tool[field] !== null && tool[field] !== undefined && String(tool[field]) !== "") {
        parts.push(String(tool[field]));
      }
    }
    const mark = !details.hidden ? "▾" : (details.textContent ?? "") !== "" ? "▸" : "·";
    (m.header as HTMLButtonElement).textContent = `${mark} ${parts.join(" · ")}`;
  }

  /** A permission request: what the agent asks to do, and its options. Choosing one sends it; the card waits for the hub to record the answer. */
  private addPermissionCard(seq: number, payload: Dict): void {
    const row = h("div");
    row.setAttribute("role", "group");
    const box = h("div", "vbox");
    box.style.gap = "8px";
    const tool: Dict = payload.toolCall !== null && typeof payload.toolCall === "object" && !Array.isArray(payload.toolCall) ? payload.toolCall : {};
    const question = label("Question", `The agent asks to: ${String(tool.title ?? "use a tool")}`);
    question.classList.add("wrap");
    question.id = `permission-${Math.random().toString(36).slice(2)}`;
    row.setAttribute("aria-labelledby", question.id);
    box.appendChild(question);
    const options = h("div", "flow");
    options.dataset.name = "Options";
    options.style.columnGap = "12px";
    const names: Record<string, string> = {};
    for (const option of Array.isArray(payload.options) ? payload.options : []) {
      if (option === null || typeof option !== "object" || Array.isArray(option)) {
        continue;
      }
      const optionId = String(option.optionId ?? "");
      names[optionId] = String(option.name ?? optionId);
      options.appendChild(this.app.makeButton("Option_" + optionId, names[optionId], () => this.app.chooseOption(seq, optionId)));
    }
    box.appendChild(options);
    const answer = label("Answer");
    answer.hidden = true;
    box.appendChild(answer);
    row.appendChild(box);
    this.permissionCards.set(seq, row);
    this.addRow({ kind: "permission", seq, label: question, names, options, answer, auto: payload.auto === true }, row);
    this.showAnswerOf(row);
  }

  /** Shows a card's answer, when there is one: what was chosen, or that it was cancelled or answered by the mode. Its options go. */
  private showAnswerOf(row: HTMLElement): void {
    const m = this.meta.get(row) as RowMeta;
    const answered = this.app.transcript.answerTo(m.seq ?? 0);
    const auto = m.auto === true;
    const answer = m.answer as HTMLElement;
    const options = m.options as HTMLElement;
    if (answered === null && !auto) {
      options.hidden = this.app.readOnly;
      answer.hidden = true;
      return;
    }
    options.hidden = true;
    answer.hidden = false;
    const automatic = auto || (answered !== null && answered.auto === true);
    const words = automatic ? ANSWERED_AUTOMATICALLY : ANSWERED;
    if (answered !== null && answered.cancelled === true) {
      answer.textContent = CANCELLED;
    } else if (answered !== null && "optionId" in answered) {
      const id = String(answered.optionId);
      answer.textContent = `${words}: ${m.names?.[id] ?? id}`;
    } else {
      answer.textContent = words;
    }
  }

  /** Gives a row its kind's look (station.css, by `data-kind`): only the sizes come from the skin here. */
  private styleRow(row: HTMLElement): void {
    const ui = this.app.ui;
    const m = this.meta.get(row);
    if (ui === null || m === undefined) {
      return;
    }
    const smaller = ["update", "thought", "notice"].includes(m.kind);
    row.style.fontSize = `${ui.fontSize(this.app.textSize() - (smaller ? 4 : 0))}px`;
  }
}

/** Kept so the transcript's kinds read beside the rows'. */
export { Taken };
