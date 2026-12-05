// Follows city/godot/core/station/apps/chat_app.gd.
//
// The Chat app: the station agent's console session (the console's chat
// tab; AgentPod's ACP session, protocol section 5a). The transcript shows
// the session's events in `seq` order, each once:
//
// - the player's prompt as a bubble;
// - the agent's text and thoughts, consecutive chunks joined into one
//   bubble;
// - a tool call as one collapsible row, which its updates change in place;
// - a plan as a checklist;
// - a permission request as a card with its options (one the mode answered
//   by itself shows as answered);
// - an error as a notice built from its kind;
// - any update it does not know as a quiet "(update)".
//
// The session's state is the status chip, which the computer passes on for
// the monitor's activity pulse (`status_changed`). The player can send a
// prompt, cancel while the agent works, switch the mode (full auto asks
// first) and start a new session.
//
// The session's events are kept by `ChatTranscript` and drawn by
// `ChatRows`, a few rows a frame, so a long session stays responsive.
//
// Watching, it attaches to the station's session (`watchChat`) and never
// starts one; with none, it says so quietly.
//
// In the page the transcript is a log a screen reader follows, and the
// composer a labelled text area; Godot's OptionButton and MenuButton are
// lists (`<select>`), which open the browser's own menu.

import type { Dict } from "../../gd";
import { Signal, h } from "../../ui/screen";
import { RETRY, SOMETHING_WENT_WRONG, StationApp, firstLine, hbox, label } from "../app";
import type { ChatStream, StationError } from "../stream";
import { ChatRows } from "./chat/chat_rows";
import { ChatTranscript, Taken } from "./chat/chat_transcript";

export const STATUS_WORDS: Record<string, string> = { starting: "Starting", idle: "Idle", working: "Working", waiting: "Waiting", ended: "Ended" };
export const MODES = ["ask", "accept-edits", "full-auto"];
export const MODE_NAMES: Record<string, string> = { ask: "Ask", "accept-edits": "Accept edits", "full-auto": "Full auto" };
export const CONNECTING = "Connecting…";
export const RECONNECTING = "Reconnecting…";
export const ENDED = "This session has ended.";
/** The session ended because its station's node stayed offline. */
export const ENDED_NODE_LOST = "The station went offline, so this session ended.";
/**
 * What the hub says of a session whose node dropped: it parks it at
 * `waiting` with this reason, and ends it with NODE_LOST_REASON if the node
 * is not back within its grace. It never reattaches it.
 */
export const NODE_OFFLINE_REASON = "node offline";
export const NODE_LOST_REASON = "Couldn't reach the node.";
/** The failure line's key for a session parked while its node is offline. */
export const NODE = "node";
export const NEW_SESSION = "New session";
export const UPDATE = "(update)";
export const ANSWERED = "Answered";
export const ANSWERED_AUTOMATICALLY = "Answered automatically";
export const CANCELLED = "Cancelled";
export const COULD_NOT_OPEN = "The chat could not open";
/** Watching a station with no session open. */
export const NO_SESSION = "No session";
export const PROMPT_HINT = "Ask the agent something";
/** What an error says, by its `TurnErrorKind`; its message is the provider's and is not shown. */
export const ERROR_NOTICES: Record<string, string> = {
  quota: "The model's quota is used up.",
  rate_limit: "The model's provider is limiting requests. Try again shortly.",
  auth: "The agent could not sign in to its model's provider.",
  bad_request: "The model's provider refused the request.",
  context_exhausted: "The conversation is too long for the model.",
  timeout: "The model took too long to answer.",
  provider_unavailable: "The model's provider is unavailable.",
  refusal: "The model declined to answer.",
  max_tokens: "The reply reached the model's length limit.",
  cancelled: "The turn was cancelled.",
  node_offline: "The station's node went offline.",
  harness_exited: "The agent's process exited.",
  unknown: "The agent's turn failed.",
};
/** A plan entry's mark, by its status. */
export const PLAN_MARKS: Record<string, string> = { completed: "☑", in_progress: "◐", pending: "☐" };
/**
 * How long making rows may take in one frame, in microseconds; the rest
 * waits, so a replay's worst frame stays short.
 */
export const DRAW_BUDGET_USEC = 2000;
/** The failure line's keys: the stream, and ending a session. */
export const STREAM = "stream";
/** The failure line's key, and its words, for a message the chat could not keep while it reconnected. */
export const UNSENT = "unsent";
export const NOT_SENT = "Not sent: too many messages were waiting";
export const ENDING = "ending";

/** The text of an ACP content block: its text, or what kind of thing it is. */
export function contentText(content: unknown): string {
  if (content === null || typeof content !== "object" || Array.isArray(content)) {
    return "";
  }
  const c = content as Dict;
  const type = String(c.type ?? "");
  switch (type) {
    case "text":
      return String(c.text ?? "");
    case "resource_link":
      return `[${String(c.name ?? c.uri ?? "link")}]`;
    default:
      return type !== "" ? `[${type}]` : "";
  }
}

/** A plan as a checklist, an entry a line. */
export function planText(entries: unknown): string {
  const lines: string[] = [];
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) {
        lines.push(`${PLAN_MARKS[String(entry.status ?? "")] ?? "☐"} ${String(entry.content ?? "")}`);
      }
    }
  }
  return lines.join("\n");
}

/** What an error event says: from its kind; one without a kind (a message the hub refused) says the hub's one line. */
export function noticeFor(payload: Dict): string {
  const kind = payload.kind;
  if (typeof kind === "string" && kind !== "") {
    return ERROR_NOTICES[kind] ?? ERROR_NOTICES.unknown;
  }
  const message = firstLine(String(payload.message ?? ""));
  return message !== "" ? message : SOMETHING_WENT_WRONG;
}

export class ChatApp extends StationApp {
  /** The session's status changed: `starting`, `idle`, `working`, `waiting` or `ended`. */
  readonly status_changed = new Signal<[string]>();

  static readonly STATUS_WORDS = STATUS_WORDS;
  static readonly MODES = MODES;
  static readonly MODE_NAMES = MODE_NAMES;
  static readonly CONNECTING = CONNECTING;
  static readonly RECONNECTING = RECONNECTING;
  static readonly ENDED = ENDED;
  static readonly ENDED_NODE_LOST = ENDED_NODE_LOST;
  static readonly NODE_OFFLINE_REASON = NODE_OFFLINE_REASON;
  static readonly NODE_LOST_REASON = NODE_LOST_REASON;
  static readonly NEW_SESSION = NEW_SESSION;
  static readonly UPDATE = UPDATE;
  static readonly ANSWERED = ANSWERED;
  static readonly ANSWERED_AUTOMATICALLY = ANSWERED_AUTOMATICALLY;
  static readonly CANCELLED = CANCELLED;
  static readonly COULD_NOT_OPEN = COULD_NOT_OPEN;
  static readonly NO_SESSION = NO_SESSION;
  static readonly PROMPT_HINT = PROMPT_HINT;
  static readonly ERROR_NOTICES = ERROR_NOTICES;
  static readonly NOT_SENT = NOT_SENT;
  static readonly DRAW_BUDGET_USEC = DRAW_BUDGET_USEC;
  static readonly contentText = contentText;
  static readonly planText = planText;
  static readonly noticeFor = noticeFor;

  /** The open console session's stream. */
  stream: ChatStream | null = null;
  /** The session's `AcpSessionRow`, as it last came. */
  sessionRow: Dict = {};
  /** The session's status, "" until known. */
  status = "";
  /** The session's mode, as last chosen or reported. */
  mode = "ask";

  statusChip!: HTMLElement;
  modePicker!: HTMLSelectElement;
  menu!: HTMLSelectElement;
  scroll!: HTMLElement;
  /** Where the rows are drawn. */
  transcriptBox!: HTMLElement;
  /** "This session has ended", with a new one. */
  endedBar!: HTMLElement;
  endedLabel!: HTMLElement;
  newSessionButton!: HTMLButtonElement;
  promptField!: HTMLTextAreaElement;
  sendButton!: HTMLButtonElement;
  cancelTurnButton!: HTMLButtonElement;
  promptBar!: HTMLElement;

  /** The session's events, each once, in order. */
  transcript = new ChatTranscript();
  /** The transcript as drawn. */
  chatRows!: ChatRows;
  /** Watching a station with no session open. */
  private noSession = false;
  /** Why the session ended, as the hub said it ("" until then). */
  private endedReason = "";
  /** Whether the transcript follows new rows: until the player scrolls up. */
  private follow = true;

  override build(): void {
    this.root.classList.add("chat-app");
    const top = hbox("Top", 12);
    this.statusChip = label("Status", CONNECTING);
    this.statusChip.classList.add("expand");
    this.statusChip.setAttribute("role", "status");
    top.appendChild(this.statusChip);
    this.modePicker = document.createElement("select");
    this.modePicker.name = "Mode";
    this.modePicker.setAttribute("aria-label", "Mode");
    for (const m of MODES) {
      const o = document.createElement("option");
      o.value = m;
      o.textContent = MODE_NAMES[m];
      this.modePicker.appendChild(o);
    }
    this.modePicker.addEventListener("change", () => this.pickMode(this.modePicker.value));
    this.modePicker.hidden = this.readOnly;
    top.appendChild(this.modePicker);
    this.menu = document.createElement("select");
    this.menu.name = "Menu";
    this.menu.setAttribute("aria-label", "Session");
    this.menu.classList.add("menu-button");
    const heading = document.createElement("option");
    heading.value = "";
    heading.textContent = "Session";
    heading.hidden = true;
    const fresh = document.createElement("option");
    fresh.value = "new";
    fresh.textContent = NEW_SESSION;
    this.menu.append(heading, fresh);
    this.menu.addEventListener("change", () => {
      const picked = this.menu.value;
      this.menu.value = "";
      if (picked === "new") {
        this.menuNewSession();
      }
    });
    this.menu.hidden = this.readOnly;
    top.appendChild(this.menu);
    this.root.appendChild(top);

    this.scroll = h("div", "scroll expand-v");
    this.scroll.dataset.name = "Scroll";
    this.transcriptBox = h("div", "vbox chat-transcript");
    this.transcriptBox.dataset.name = "Transcript";
    this.transcriptBox.style.gap = "8px";
    this.transcriptBox.setAttribute("role", "log");
    this.transcriptBox.setAttribute("aria-label", "Transcript");
    this.scroll.appendChild(this.transcriptBox);
    this.chatRows = new ChatRows(this, this.transcriptBox);
    this.root.appendChild(this.scroll);
    this.scroll.addEventListener("scroll", () => {
      const s = this.scroll;
      this.follow = s.scrollTop >= s.scrollHeight - s.clientHeight - 4.0;
    });

    this.endedBar = hbox("Ended", 12);
    this.endedLabel = label("EndedLabel", ENDED);
    this.endedLabel.classList.add("expand");
    this.newSessionButton = this.makeButton("NewSession", NEW_SESSION, () => this.openNewSession());
    this.newSessionButton.hidden = this.readOnly;
    this.endedBar.append(this.endedLabel, this.newSessionButton);
    this.endedBar.hidden = true;
    this.root.appendChild(this.endedBar);

    this.promptBar = hbox("Prompt", 12);
    this.promptBar.classList.add("chat-prompt");
    this.promptField = document.createElement("textarea");
    this.promptField.name = "Field";
    this.promptField.placeholder = PROMPT_HINT;
    this.promptField.setAttribute("aria-label", PROMPT_HINT);
    this.promptField.rows = 2;
    this.promptField.classList.add("well", "expand");
    this.promptField.readOnly = this.readOnly;
    this.promptField.tabIndex = this.readOnly ? -1 : 0;
    this.promptField.addEventListener("keydown", (e) => this.onPromptKey(e));
    this.promptBar.appendChild(this.promptField);
    this.sendButton = this.makeButton("Send", "Send", () => this.sendPrompt());
    this.cancelTurnButton = this.makeButton("CancelTurn", "Cancel", () => this.cancelTurn());
    for (const b of [this.sendButton, this.cancelTurnButton]) {
      b.hidden = this.readOnly;
      this.promptBar.appendChild(b);
    }
    this.root.appendChild(this.promptBar);
    this.typingTarget = this.promptField;
    this.refreshControls();
    this.openStream();
  }

  override restyle(): void {
    super.restyle();
    if (this.ui === null) {
      return;
    }
    this.chatRows.restyle();
  }

  override closing(): void {
    this.letGoOfStream();
    super.closing();
  }

  // ---- The stream ----

  /**
   * Opens the session: the player's open one, or a new one in `mode`
   * (always a new one with `newSession`, the player's "New session").
   * Watching, it only attaches: it never starts a session as the watcher.
   */
  private openStream(newSession = false): void {
    this.noSession = false;
    this.stream = this.readOnly ? this.source.watchChat(this.stationId()) : this.source.openChat(this.stationId(), this.mode, newSession);
    if (this.stream === null) {
      this.showLine(COULD_NOT_OPEN, RETRY, () => this.reopen(), STREAM);
      return;
    }
    this.stream.event.connect(this.onEvent);
    this.stream.session.connect(this.onSession);
    this.stream.stateChanged.connect(this.onStreamState);
    this.stream.failed.connect(this.onFailed);
    this.stream.unsent.connect(this.onUnsent);
    this.refreshControls();
  }

  /** Stops listening to the stream and closes it. */
  private letGoOfStream(): void {
    const old = this.stream;
    if (old === null) {
      return;
    }
    this.stream = null;
    old.event.disconnect(this.onEvent);
    old.session.disconnect(this.onSession);
    old.stateChanged.disconnect(this.onStreamState);
    old.failed.disconnect(this.onFailed);
    old.unsent.disconnect(this.onUnsent);
    old.close();
  }

  /** Opens the stream again after a failure: the same session, whose events the transcript already has are not drawn twice. */
  private reopen(): void {
    this.clearError(STREAM);
    this.letGoOfStream();
    this.openStream();
  }

  private readonly onFailed = (reason: StationError): void => {
    if (this.readOnly && String(reason.kind ?? "") === "not_found") {
      // Nothing to watch: a state, not a failure to retry.
      this.noSession = true;
      this.clearError(STREAM);
      this.refreshControls();
      return;
    }
    this.showError(reason as unknown as Dict, () => this.reopen(), STREAM);
  };

  private readonly onUnsent = (): void => {
    this.showLine(NOT_SENT, "", null, UNSENT);
  };

  private readonly onStreamState = (_state: string): void => {
    if (this.stream !== null && this.stream.state === "open") {
      this.clearError(STREAM);
      this.clearError(UNSENT);
      this.chatRows.reopenOptions();
    }
    this.refreshControls();
  };

  private readonly onSession = (row: Dict): void => {
    if (Object.keys(this.sessionRow).length > 0 && String(row.id ?? "") !== String(this.sessionRow.id ?? "")) {
      this.clearTranscript();
    }
    this.sessionRow = row;
    if (typeof row.endedReason === "string") {
      this.endedReason = row.endedReason;
    }
    // A row does not say why a session waits; one not waiting is not parked
    // for its node.
    if (String(row.status ?? "") !== "waiting") {
      this.clearError(NODE);
    }
    const reported = String(row.mode ?? this.mode);
    if (MODES.includes(reported) && !this.asking()) {
      this.mode = reported;
      this.showMode(this.mode);
    }
    this.setStatus(String(row.status ?? this.status));
  };

  /** Takes one event: once, in `seq` order (see `ChatTranscript`), and queues it to be drawn. */
  private readonly onEvent = (acpEvent: Dict): void => {
    if (this.closed) {
      return;
    }
    const taken = this.transcript.take(acpEvent);
    if (taken === Taken.REPEAT) {
      return;
    }
    if (taken === Taken.LATE) {
      // Out of order, which is rare: the transcript is drawn again.
      this.chatRows.redraw(this.transcript.events);
      return;
    }
    const payload: Dict = acpEvent.payload !== null && typeof acpEvent.payload === "object" && !Array.isArray(acpEvent.payload) ? acpEvent.payload : {};
    switch (String(acpEvent.type ?? "")) {
      case "state":
        if (taken === Taken.NEWEST) {
          this.showNode(payload);
          this.setStatus(String(payload.status ?? this.status));
        }
        break;
      case "permission-answer":
        this.chatRows.showAnswer(Math.trunc(Number(payload.requestSeq ?? 0)));
        break;
      default:
        break;
    }
    this.chatRows.queue(acpEvent);
  };

  /**
   * The session's newest state says whether its node is offline: parked at
   * `waiting` for it shows "Station offline"; any other state clears it. An
   * end remembers why, to say so beside New session.
   */
  private showNode(statePayload: Dict): void {
    if (statePayload.status === "waiting" && statePayload.reason === NODE_OFFLINE_REASON) {
      this.showLine(StationApp.OFFLINE, "", null, NODE);
    } else {
      this.clearError(NODE);
    }
    if (statePayload.status === "ended" && typeof statePayload.reason === "string") {
      this.endedReason = statePayload.reason;
    }
  }

  private setStatus(next: string): void {
    if (STATUS_WORDS[next] === undefined || next === this.status) {
      this.refreshControls();
      return;
    }
    this.status = next;
    this.refreshControls();
    this.status_changed.emit(this.status);
  }

  private refreshControls(): void {
    if (this.statusChip === undefined) {
      return;
    }
    const open = this.stream !== null && this.stream.state === "open";
    if (this.noSession) {
      this.statusChip.textContent = NO_SESSION;
    } else if (this.stream !== null && this.stream.state === "offline") {
      this.statusChip.textContent = RECONNECTING;
    } else if (this.status === "") {
      this.statusChip.textContent = CONNECTING;
    } else {
      this.statusChip.textContent = STATUS_WORDS[this.status];
    }
    this.sendButton.disabled = this.readOnly || !open || this.status !== "idle";
    this.cancelTurnButton.disabled = this.readOnly || !open || !["working", "waiting"].includes(this.status);
    this.modePicker.disabled = this.readOnly || !open || this.status === "ended";
    this.endedBar.hidden = this.status !== "ended";
    this.endedLabel.textContent = this.endedReason === NODE_LOST_REASON ? ENDED_NODE_LOST : ENDED;
  }

  // ---- What the player does ----

  /** Sends what the prompt field holds, when the agent is idle. */
  sendPrompt(): void {
    if (this.readOnly || this.sendButton.disabled || this.stream === null) {
      return;
    }
    const text = this.promptField.value.trim();
    if (text === "") {
      return;
    }
    this.stream.prompt(text);
    this.promptField.value = "";
  }

  /**
   * Enter sends; Shift-Enter is a new line. Every other key is the field's,
   * but Tab (the focus's), Esc (which stays, as the computer says) and F10.
   */
  private onPromptKey(e: KeyboardEvent): void {
    if (e.key === "Tab" || e.key === "Escape" || e.key === "F10") {
      return;
    }
    e.stopPropagation();
    if ((e.key === "Enter" || e.code === "NumpadEnter") && !e.shiftKey) {
      e.preventDefault();
      this.sendPrompt();
    }
  }

  /** Stops the agent's turn. */
  cancelTurn(): void {
    if (this.readOnly || this.cancelTurnButton.disabled || this.stream === null) {
      return;
    }
    this.stream.cancel();
  }

  /** Switches the session to `next`: at once, except full auto, which asks first, naming the station. */
  pickMode(next: string): void {
    // A question still showing (full auto, a new session) is put away.
    this.cancelConfirm();
    if (this.readOnly || this.stream === null || !MODES.includes(next) || next === this.mode) {
      this.showMode(this.mode);
      return;
    }
    if (next !== "full-auto") {
      this.switchMode(next);
      return;
    }
    let question = `Let ${this.stationName()}'s agent act without asking? In full auto it answers every permission request itself.`;
    if (this.source.LIVE) {
      question += " This is real: the agent acts on the station at once.";
    }
    this.showMode(next);
    const was = this.mode;
    this.askFirst(question, MODE_NAMES[next], () => this.switchMode(next), () => this.showMode(was));
  }

  /** The hub sends no reply to a mode switch, so it is taken as done; a later session row says otherwise if it was not. */
  private switchMode(next: string): void {
    if (this.stream === null) {
      return;
    }
    this.stream.setMode(next);
    this.mode = next;
    this.showMode(next);
  }

  private showMode(shown: string): void {
    this.modePicker.value = shown;
  }

  /** "New session" from the menu: asks first while the session is open, then ends it and opens a new one. */
  menuNewSession(): void {
    if (this.readOnly) {
      return;
    }
    if (this.status === "ended" || Object.keys(this.sessionRow).length === 0) {
      this.openNewSession();
      return;
    }
    this.askFirst(`End this session with ${this.stationName()}'s agent and start a new one?`, NEW_SESSION, () => this.endThenOpen());
  }

  private endThenOpen(): void {
    this.request(this.source.endChat(String(this.sessionRow.id ?? "")), (ok, body) => {
      const error: Dict = body !== null && typeof body === "object" ? body : {};
      if (!ok && String(error.kind ?? "") !== "not_found") {
        this.showError(error, () => this.endThenOpen(), ENDING);
        return;
      }
      this.clearError(ENDING);
      this.openNewSession();
    });
  }

  /** Closes the session's stream and opens a new session on an empty transcript. */
  private openNewSession(): void {
    if (this.readOnly) {
      return;
    }
    this.letGoOfStream();
    this.clearError(STREAM);
    this.clearTranscript();
    this.sessionRow = {};
    this.status = "";
    this.openStream(true);
  }

  private clearTranscript(): void {
    this.transcript.clear();
    this.chatRows.clear();
    this.follow = true;
    this.endedReason = "";
    this.clearError(NODE);
  }

  // ---- Drawing ----

  /** Whether events or text are still waiting to be drawn. */
  drawing(): boolean {
    return this.chatRows.drawing();
  }

  /** Draws everything waiting, at once. */
  flush(): void {
    this.chatRows.flush();
  }

  override process(delta: number): void {
    super.process(delta);
    if (this.closed) {
      return;
    }
    const before = this.transcriptBox.childElementCount;
    const grew = this.chatRows.drawing();
    this.chatRows.drawQueued(DRAW_BUDGET_USEC);
    this.chatRows.setText();
    // Following, the newest row stays in view (Godot's scroll bar `changed`).
    if (this.follow && (grew || this.transcriptBox.childElementCount !== before)) {
      this.scroll.scrollTop = this.scroll.scrollHeight;
    }
  }

  /** Sends the chosen option for request `seq`; its options wait for the hub to record the answer. */
  chooseOption(seq: number, optionId: string): void {
    if (this.readOnly || this.stream === null) {
      return;
    }
    this.stream.answer(seq, optionId);
    this.chatRows.holdOptions(seq);
  }

  /** The card for the permission request at `seq`, or null. */
  permissionCard(seq: number): HTMLElement | null {
    this.flush();
    return this.chatRows.permissionCard(seq);
  }

  /** The transcript as shown, for tests: each row's kind and its words. */
  rows(): [string, string][] {
    this.flush();
    return this.chatRows.rows();
  }
}
