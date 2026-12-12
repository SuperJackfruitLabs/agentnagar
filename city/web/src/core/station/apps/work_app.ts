// Follows city/godot/core/station/apps/work_app.gd.
//
// The Work app: the station agent's Superpipeline work (spec section 5.2;
// protocol section 7). No route links an AgentPod station to its
// Superpipeline agent, so the first time Work opens for a station it asks
// which agent works there, and keeps the answer on this device, IDs only
// (`StationLinks`). A source that knows the link already (the sample's is
// built in) spares the question.
//
// Each board is opened as its snapshot and push-only stream, and the view
// follows the stream's events without asking again; a reconnection's
// snapshot replaces what the events built. The agent's cards (delegated to
// it, or waiting at a gate it produced, or on a question it asked) show
// grouped by board and stage, each with its state. On them the player can:
//
// - decide a pending gate: approve, request changes or reject, with a
//   comment; the last two ask first, naming the board;
// - answer an open question: free text, one of its options, or an
//   interactive option with text;
// - read the card's activity, by selecting it;
// - move it to another stage, where a refusal (a full stage) shows the
//   board's own words.
//
// A card shown stays in view until Work opens again, even once the gate or
// question that made it the agent's is settled, marked with what became of
// it: a card vanishing on Approve would read as a failure.
//
// In the page a board is a region named by its title, each stage a list
// under its heading, and each card an item of it, so a screen reader can
// move through the board's stages and their cards.

import type { Dict } from "../../gd";
import { h } from "../../ui/screen";
import { RETRY, SIGN_IN_AGAIN, SOMETHING_WENT_WRONG, StationApp, firstLine, hbox, label, vbox } from "../app";
import type { BoardStream, StationError } from "../stream";
import type { LinkStorage } from "./work/station_links";
import { StationLinks, pageStorage } from "./work/station_links";
import { WorkBoardState } from "./work/work_board_state";
import { WorkCardRow } from "./work/work_card_row";

export const WHICH_AGENT = "Which Superpipeline agent works at this station?";
export const NONE = "None";
export const NO_AGENT = "No Superpipeline agent works at this station.";
export const NOT_LINKED = "This station's Superpipeline agent is not set on this device.";
export const NO_CARDS = "Nothing on your boards is this agent's.";
export const NO_BOARDS = "You have no boards.";
export const LOADING = "Loading…";
export const RECONNECTING = "Reconnecting…";
export const CHANGE_AGENT = "Change agent";
/** What live Request changes and Reject add to their question. */
export const REAL: Record<string, string> = {
  request_changes: "This is real: the card goes back for more work.",
  reject: "This is real: the card is rejected.",
};
/** Superpipeline's failures in its own words: its refusals are not the station's. */
export const NOT_ACCEPTED = "Superpipeline did not accept this sign-in";
export const UNREACHABLE = "Superpipeline can't be reached";
export const NO_BOARD_ACCESS = "You don't have access to this board";
/** The failure line's keys. */
export const AGENTS = "agents";
export const BOARDS = "boards";

/** A board's section, and what it keeps (Godot's node metadata). */
interface Section {
  root: HTMLElement;
  title: HTMLElement;
  status: HTMLElement;
  stages: Map<string, StageGroup>;
}

/** A stage's group: its heading and the list of its cards. */
interface StageGroup {
  root: HTMLElement;
  key: string;
  heading: HTMLElement;
  cards: HTMLElement;
}

export class WorkApp extends StationApp {
  static readonly WHICH_AGENT = WHICH_AGENT;
  static readonly NONE = NONE;
  static readonly NO_AGENT = NO_AGENT;
  static readonly NOT_LINKED = NOT_LINKED;
  static readonly NO_CARDS = NO_CARDS;
  static readonly NO_BOARDS = NO_BOARDS;
  static readonly LOADING = LOADING;
  static readonly RECONNECTING = RECONNECTING;
  static readonly CHANGE_AGENT = CHANGE_AGENT;
  static readonly REAL = REAL;
  static readonly NOT_ACCEPTED = NOT_ACCEPTED;
  static readonly UNREACHABLE = UNREACHABLE;
  static readonly NO_BOARD_ACCESS = NO_BOARD_ACCESS;

  /** The links' key; tests give their own. */
  linksPath: string = StationLinks.PATH;
  /** Where the links are kept; tests give their own. */
  linkStorage: LinkStorage | null = pageStorage();
  /** The agent that works at the station, "" for none. */
  linkedAgent = "";
  /** Whether the link is known: built in, kept, or just chosen. */
  linkKnown = false;

  header!: HTMLElement;
  agentLabel!: HTMLElement;
  changeLinkButton!: HTMLButtonElement;
  linkPrompt!: HTMLElement;
  linkQuestion!: HTMLElement;
  linkList!: HTMLElement;
  bodyScroll!: HTMLElement;
  boardsBox!: HTMLElement;
  noteLabel!: HTMLElement;

  /** Each open board's snapshot, as the stream and the player's changes keep it, by board ID. */
  boards = new Map<string, Dict>();
  /** The boards, in the order `boards()` gave them. */
  boardOrder: string[] = [];
  /** Each board's stream, by board ID. */
  streams = new Map<string, BoardStream>();

  /** The agents, as `agents()` gave them. */
  private agents: Dict[] = [];
  private agentsLoaded = false;
  private agentsCall = 0;
  /** Each board's name from the list, for its heading before its snapshot. */
  private boardNames = new Map<string, string>();
  /** Each board's section, by board ID. */
  private sections = new Map<string, Section>();
  /** Each shown card's row, by "board/card". */
  private rowsByKey = new Map<string, WorkCardRow>();
  /** The last event applied on each board, so none is applied twice. */
  private lastSeq = new Map<string, number>();
  /** Each board stream's listeners, so they can be let go of. */
  private listeners = new Map<string, { snapshot: (s: Dict) => void; event: (c: Dict) => void; state: (s: string) => void; failed: (r: StationError) => void }>();
  /** Whether the board list has come. */
  private boardsListed = false;
  /** The selected card's key, or "". */
  private selected = "";
  /** Every card shown since Work opened (and its agent was chosen), by key: each stays in view until Work opens again. */
  private kept = new Set<string>();

  override build(): void {
    this.root.classList.add("work-app");
    this.header = hbox("Header", 12);
    this.agentLabel = label("Agent");
    this.agentLabel.classList.add("expand", "clip");
    this.header.appendChild(this.agentLabel);
    this.changeLinkButton = this.makeButton("ChangeAgent", CHANGE_AGENT, () => this.askLink());
    this.changeLinkButton.hidden = this.readOnly;
    this.header.appendChild(this.changeLinkButton);
    this.root.appendChild(this.header);

    this.linkPrompt = vbox("LinkPrompt", 8);
    this.linkQuestion = label("LinkQuestion", WHICH_AGENT);
    this.linkQuestion.classList.add("wrap");
    this.linkQuestion.id = `which-${Math.random().toString(36).slice(2)}`;
    this.linkPrompt.appendChild(this.linkQuestion);
    this.linkList = h("ul", "vbox plain-list");
    this.linkList.dataset.name = "Choices";
    this.linkList.setAttribute("aria-labelledby", this.linkQuestion.id);
    this.linkPrompt.appendChild(this.linkList);
    this.linkPrompt.hidden = true;
    this.root.appendChild(this.linkPrompt);

    this.noteLabel = label("Note");
    this.noteLabel.classList.add("wrap");
    this.noteLabel.setAttribute("role", "status");
    this.noteLabel.hidden = true;
    this.root.appendChild(this.noteLabel);

    this.bodyScroll = h("div", "scroll expand-v");
    this.bodyScroll.dataset.name = "Scroll";
    this.boardsBox = vbox("Boards", 16);
    this.bodyScroll.appendChild(this.boardsBox);
    this.root.appendChild(this.bodyScroll);

    this.loadAgents();
    // The links are read only where the source has no link of its own.
    const builtIn = this.source.builtInAgentLink(this.stationId());
    const kept = builtIn === "" ? StationLinks.readLink(this.linksPath, this.stationId(), this.linkStorage) : null;
    if (builtIn !== "") {
      this.setLink(builtIn);
    } else if (kept !== null) {
      this.setLink(String(kept));
    } else if (this.readOnly) {
      this.showNote(NOT_LINKED);
    } else {
      this.askLink();
    }
    this.refreshHeader();
  }

  override restyle(): void {
    super.restyle();
    if (this.ui === null) {
      return;
    }
    for (const section of this.sections.values()) {
      this.styleSection(section);
    }
    for (const row of this.rowsByKey.values()) {
      row.restyle(this);
    }
  }

  override closing(): void {
    this.closeBoards();
    super.closing();
  }

  // ---- Which agent is this station's ----

  /** Asks which agent works at the station, listing the agents and None. */
  askLink(): void {
    if (this.readOnly) {
      return;
    }
    this.linkPrompt.hidden = false;
    this.fillLinkChoices();
    if (!this.agentsLoaded && this.agentsCall === 0) {
      this.loadAgents();
    }
  }

  /** The choices the question offers, as shown. */
  linkChoices(): string[] {
    return [...this.linkList.querySelectorAll("button")].map((b) => b.textContent ?? "");
  }

  /** Chooses the question's choice `index`, as listed: an agent, or None. */
  chooseLink(index: number): void {
    const choices = [...this.linkList.querySelectorAll("button")];
    if (this.readOnly || this.linkPrompt.hidden || index < 0 || index >= choices.length) {
      return;
    }
    const agentId = String(choices[index].dataset.agentId ?? "");
    StationLinks.storeLink(this.linksPath, this.stationId(), agentId, this.linkStorage);
    this.linkPrompt.hidden = true;
    this.setLink(agentId);
  }

  private setLink(agentId: string): void {
    this.closeBoards();
    this.linkedAgent = agentId;
    this.linkKnown = true;
    this.refreshHeader();
    if (agentId === "") {
      this.showNote(NO_AGENT);
      return;
    }
    this.showNote(LOADING);
    this.openBoards();
  }

  private loadAgents(): void {
    this.agentsCall = this.source.agents();
    this.request(this.agentsCall, (ok, body, status) => this.onAgents(ok, body, status));
  }

  private onAgents(ok: boolean, body: any, _status: number): void {
    this.agentsCall = 0;
    if (!ok) {
      this.showError(body !== null && typeof body === "object" ? body : {}, () => this.loadAgents(), AGENTS);
      this.fillLinkChoices();
      return;
    }
    this.clearError(AGENTS);
    const listed: unknown = body !== null && typeof body === "object" ? body.agents : [];
    this.agents = Array.isArray(listed) ? listed.filter((a) => a !== null && typeof a === "object" && !Array.isArray(a)) : [];
    this.agentsLoaded = true;
    this.refreshHeader();
    this.fillLinkChoices();
  }

  /** The agents as they have come, then None, which is there from the start: choosing it needs no list. */
  private fillLinkChoices(): void {
    this.linkList.textContent = "";
    const choices: [string, string][] = this.agents.map((agent) => [String(agent.id ?? ""), String(agent.name ?? agent.id ?? "")]);
    choices.push(["", NONE]);
    choices.forEach(([id, name], i) => {
      const item = h("li");
      const b = this.makeButton(`Choice${i}`, name, () => this.chooseLink(i));
      b.dataset.agentId = id;
      if (this.ui !== null) {
        b.style.minHeight = `${this.ui.buttonHeight()}px`;
      }
      item.appendChild(b);
      this.linkList.appendChild(item);
    });
  }

  private refreshHeader(): void {
    if (!this.linkKnown) {
      this.agentLabel.textContent = "";
      return;
    }
    if (this.linkedAgent === "") {
      this.agentLabel.textContent = "Agent: " + NONE;
      return;
    }
    let name = this.linkedAgent;
    for (const agent of this.agents) {
      if (String(agent.id ?? "") === this.linkedAgent) {
        name = String(agent.name ?? this.linkedAgent);
      }
    }
    this.agentLabel.textContent = "Agent: " + name;
  }

  private showNote(text: string): void {
    this.noteLabel.textContent = text;
    this.noteLabel.hidden = text === "";
  }

  // ---- The boards ----

  private openBoards(): void {
    this.request(this.source.boards(), (ok, body, status) => this.onBoards(ok, body, status));
  }

  private onBoards(ok: boolean, body: any, _status: number): void {
    if (!ok) {
      this.showError(body !== null && typeof body === "object" ? body : {}, () => this.openBoards(), BOARDS);
      return;
    }
    this.clearError(BOARDS);
    this.closeBoards();
    this.boardsListed = true;
    const listed: unknown = body !== null && typeof body === "object" ? body.boards : [];
    for (const entry of Array.isArray(listed) ? listed : []) {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        continue;
      }
      const boardId = String(entry.id ?? "");
      this.boardOrder.push(boardId);
      this.boardNames.set(boardId, String(entry.name ?? boardId));
      this.sections.set(boardId, this.makeSection(boardId));
      this.openBoard(boardId);
    }
    this.refreshNote();
  }

  private openBoard(boardId: string): void {
    const stream = this.source.board(boardId);
    if (stream === null) {
      return;
    }
    this.streams.set(boardId, stream);
    const l = {
      snapshot: (s: Dict) => this.onSnapshot(s, boardId),
      event: (c: Dict) => this.onBoardEvent(c, boardId),
      state: (s: string) => this.onBoardState(s, boardId),
      failed: (r: StationError) => this.onBoardFailed(r, boardId),
    };
    this.listeners.set(boardId, l);
    stream.snapshot.connect(l.snapshot);
    stream.boardEvent.connect(l.event);
    stream.stateChanged.connect(l.state);
    stream.failed.connect(l.failed);
  }

  /** Opens a board's stream again, after it failed. */
  private reopenBoard(boardId: string): void {
    this.letGoOfBoard(boardId);
    this.clearError("board " + boardId);
    this.openBoard(boardId);
  }

  private letGoOfBoard(boardId: string): void {
    const stream = this.streams.get(boardId);
    if (stream === undefined) {
      return;
    }
    this.streams.delete(boardId);
    const l = this.listeners.get(boardId);
    if (l !== undefined) {
      stream.snapshot.disconnect(l.snapshot);
      stream.boardEvent.disconnect(l.event);
      stream.stateChanged.disconnect(l.state);
      stream.failed.disconnect(l.failed);
      this.listeners.delete(boardId);
    }
    stream.close();
  }

  /** Closes every board and clears the view. */
  private closeBoards(): void {
    for (const boardId of [...this.streams.keys()]) {
      this.letGoOfBoard(boardId);
    }
    for (const section of this.sections.values()) {
      section.root.remove();
    }
    this.sections.clear();
    this.rowsByKey.clear();
    this.boards.clear();
    this.boardOrder = [];
    this.lastSeq.clear();
    this.selected = "";
    this.boardsListed = false;
    this.kept.clear();
  }

  private onBoardFailed(reason: StationError, boardId: string): void {
    this.showError(reason as unknown as Dict, () => this.reopenBoard(boardId), "board " + boardId);
  }

  private onBoardState(state: string, boardId: string): void {
    const section = this.sections.get(boardId);
    if (section === undefined) {
      return;
    }
    section.status.textContent = state === "offline" ? RECONNECTING : "";
    section.status.hidden = section.status.textContent === "";
    if (state === "open") {
      this.clearError("board " + boardId);
    }
  }

  /** The whole board, on opening and on each reconnection: it replaces what the events built. */
  private onSnapshot(boardState: Dict, boardId: string): void {
    this.boards.set(boardId, structuredClone(boardState));
    this.onBoardState("open", boardId);
    this.refreshBoard(boardId);
  }

  private onBoardEvent(change: Dict, boardId: string): void {
    const seq = Math.trunc(Number(change.seq ?? 0));
    if (seq <= (this.lastSeq.get(boardId) ?? 0)) {
      return;
    }
    this.lastSeq.set(boardId, seq);
    const state = this.boards.get(boardId) ?? {};
    if (Object.keys(state).length === 0) {
      return;
    }
    const payload: Dict = change.payload !== null && typeof change.payload === "object" && !Array.isArray(change.payload) ? change.payload : {};
    const type = String(change.type ?? "");
    if (type === "activity") {
      // The board is unchanged; only a selected card's history grew.
      if (this.selected === WorkApp.key(boardId, String(payload.cardId ?? ""))) {
        this.loadActivity(boardId, String(payload.cardId ?? ""));
      }
      return;
    }
    WorkBoardState.applyEvent(state, type, payload);
    this.refreshBoard(boardId);
  }

  private static key(boardId: string, cardId: string): string {
    return boardId + "/" + cardId;
  }

  // ---- Drawing the boards ----

  private makeSection(boardId: string): Section {
    const root = h("section", "vbox board");
    root.dataset.name = "Board";
    root.style.gap = "8px";
    const title = label("Title", this.boardNames.get(boardId) ?? boardId);
    title.setAttribute("role", "heading");
    title.setAttribute("aria-level", "3");
    title.id = `board-${Math.random().toString(36).slice(2)}`;
    root.setAttribute("aria-labelledby", title.id);
    const status = label("Connection");
    status.hidden = true;
    status.classList.add("muted-chip");
    root.append(title, status);
    this.boardsBox.appendChild(root);
    const section: Section = { root, title, status, stages: new Map() };
    this.styleSection(section);
    return section;
  }

  private styleSection(section: Section): void {
    const ui = this.ui;
    if (ui === null) {
      return;
    }
    section.title.style.fontFamily = ui.headingFont(this.textSize());
    section.title.style.fontSize = `${ui.headingSize(this.textSize())}px`;
    section.title.style.fontWeight = ui.headingFont(this.textSize()) === ui.displayFont ? "var(--ui-weight-display, 700)" : "";
  }

  /**
   * Brings a board's section up to its state: stage by stage, the agent's
   * cards in the board's order, and every card shown since Work opened. A
   * card's row is kept while it shows, so a comment or answer being typed
   * survives the board's events. One pass over the cards: a board event
   * costs little however many there are.
   */
  private refreshBoard(boardId: string): void {
    const section = this.sections.get(boardId);
    const state = this.boards.get(boardId) ?? {};
    if (section === undefined || Object.keys(state).length === 0) {
      return;
    }
    section.title.textContent = String(state.name ?? this.boardNames.get(boardId) ?? boardId);
    const stages = WorkBoardState.stagesInOrder(state);
    const waits = WorkBoardState.waitsByCard(state);
    // The cards to show, by stage, in the board's order.
    const byStage = new Map<string, Dict[]>();
    for (const card of Array.isArray(state.cards) ? state.cards : []) {
      if (card === null || typeof card !== "object" || Array.isArray(card)) {
        continue;
      }
      const cardId = String(card.id ?? "");
      const key = WorkApp.key(boardId, cardId);
      if (!this.kept.has(key) && !WorkBoardState.isAgentsCard(card, this.linkedAgent, waits[0][cardId] ?? {}, waits[1][cardId] ?? {})) {
        continue;
      }
      this.kept.add(key);
      const stageKey = String(card.currentStageKey ?? "");
      if (!byStage.has(stageKey)) {
        byStage.set(stageKey, []);
      }
      (byStage.get(stageKey) as Dict[]).push(card);
    }
    const shownKeys = new Set<string>();
    let anchor: Element = section.status;
    for (const stage of stages) {
      const stageKey = String(stage.key ?? "");
      let group = section.stages.get(stageKey);
      if (group === undefined) {
        group = this.makeStageGroup(stageKey);
        section.stages.set(stageKey, group);
      }
      if (anchor.nextElementSibling !== group.root) {
        anchor.after(group.root);
      }
      anchor = group.root;
      group.heading.textContent = String(stage.name ?? stageKey);
      const cards = byStage.get(stageKey) ?? [];
      cards.forEach((card, index) => {
        const cardId = String(card.id ?? "");
        const key = WorkApp.key(boardId, cardId);
        shownKeys.add(key);
        let row = this.rowsByKey.get(key);
        if (row === undefined) {
          row = new WorkCardRow(this, boardId, cardId);
          this.rowsByKey.set(key, row);
          row.restyle(this);
        }
        const at = group.cards.children[index];
        if (at !== row.root) {
          group.cards.insertBefore(row.root, at ?? null);
        }
        row.refresh(card, waits[0][cardId] ?? {}, waits[1][cardId] ?? {}, stages, state);
      });
      group.root.hidden = cards.length === 0;
    }
    // Stages the board no longer has go.
    const keys = stages.map((s) => String(s.key ?? ""));
    for (const [stageKey, gone] of [...section.stages]) {
      if (!keys.includes(stageKey)) {
        gone.root.remove();
        section.stages.delete(stageKey);
      }
    }
    // Cards gone from the board (or from its stages) go.
    for (const [key, row] of [...this.rowsByKey]) {
      if (key.startsWith(boardId + "/") && !shownKeys.has(key)) {
        this.rowsByKey.delete(key);
        row.root.remove();
        if (this.selected === key) {
          this.selected = "";
        }
      }
    }
    this.refreshNote();
  }

  private makeStageGroup(stageKey: string): StageGroup {
    const root = vbox("Stage", 6);
    root.dataset.key = stageKey;
    const heading = label("Heading");
    heading.classList.add("stage-heading");
    heading.setAttribute("role", "heading");
    heading.setAttribute("aria-level", "4");
    heading.id = `stage-${Math.random().toString(36).slice(2)}`;
    const cards = h("ul", "vbox plain-list");
    cards.dataset.name = "Cards";
    cards.style.gap = "6px";
    cards.setAttribute("aria-labelledby", heading.id);
    root.append(heading, cards);
    return { root, key: stageKey, heading, cards };
  }

  /** Says when there is nothing to show: no boards, or none of the agent's cards once every board has come; "Loading…" until then. */
  private refreshNote(): void {
    if (!this.linkKnown || this.linkedAgent === "") {
      return;
    }
    if (this.rowsByKey.size > 0) {
      this.showNote("");
    } else if (!this.boardsListed || this.boards.size < this.boardOrder.length) {
      this.showNote(LOADING);
    } else {
      this.showNote(this.boardOrder.length === 0 ? NO_BOARDS : NO_CARDS);
    }
  }

  /** The shown cards' IDs, top to bottom. */
  shownCards(): string[] {
    const ids: string[] = [];
    for (const boardId of this.boardOrder) {
      const section = this.sections.get(boardId);
      if (section === undefined) {
        continue;
      }
      for (const child of section.root.children) {
        const group = [...section.stages.values()].find((g) => g.root === child);
        if (group === undefined || group.root.hidden) {
          continue;
        }
        for (const item of group.cards.children) {
          const row = [...this.rowsByKey.values()].find((r) => r.root === item);
          if (row !== undefined) {
            ids.push(row.cardId);
          }
        }
      }
    }
    return ids;
  }

  /** The row of card `cardId` on board `boardId`, or null when it is not shown. */
  cardRow(boardId: string, cardId: string): WorkCardRow | null {
    return this.rowsByKey.get(WorkApp.key(boardId, cardId)) ?? null;
  }

  private boardName(boardId: string): string {
    return String(this.boards.get(boardId)?.name ?? this.boardNames.get(boardId) ?? boardId);
  }

  /** Shows a failure as Superpipeline's, not the station's. */
  override showError(error: Dict, retry: (() => void) | null, key = ""): void {
    switch (String(error.kind ?? "failed")) {
      case "offline":
        this.showLine(UNREACHABLE, RETRY, retry, key);
        break;
      case "no_access":
        this.showLine(NO_BOARD_ACCESS, "", null, key);
        break;
      case "signed_out":
        this.showLine(NOT_ACCEPTED, SIGN_IN_AGAIN, () => this.sign_in_requested.emit(), key);
        break;
      default:
        super.showError(error, retry, key);
    }
  }

  // ---- What the player does ----

  /** A refusal as the board says it: a conflict (a full stage, a settled gate) is its own words with nothing to retry; anything else as usual. */
  private showRefusal(body: any, retry: () => void, key: string): void {
    const error: Dict = body !== null && typeof body === "object" ? body : {};
    if (String(error.kind ?? "") === "conflict") {
      const message = firstLine(String(error.message ?? ""));
      this.showLine(message !== "" ? message : SOMETHING_WENT_WRONG, "", null, key);
      return;
    }
    this.showError(error, retry, key);
  }

  /**
   * Decides the card's pending gate: approve at once; request changes and
   * reject ask first, naming the board. The comment is the one in the field
   * when the decision is sent, after any question.
   */
  decide(boardId: string, cardId: string, gateId: string, decision: string): void {
    if (this.readOnly) {
      return;
    }
    if (decision === "approve") {
      this.resolve(boardId, cardId, gateId, decision);
      return;
    }
    const title = String(WorkBoardState.find(this.boards.get(boardId)?.cards ?? [], cardId).title ?? "this card");
    let question = decision === "request_changes" ? `Request changes to “${title}” on ${this.boardName(boardId)}?` : `Reject “${title}” on ${this.boardName(boardId)}?`;
    if (this.source.LIVE) {
      question += " " + REAL[decision];
    }
    const verb = decision === "request_changes" ? "Request changes" : "Reject";
    this.askFirst(question, verb, () => this.resolve(boardId, cardId, gateId, decision));
  }

  private resolve(boardId: string, cardId: string, gateId: string, decision: string): void {
    const key = "gate " + gateId;
    const row = this.cardRow(boardId, cardId);
    const comment = row !== null ? row.gateComment.value.trim() : "";
    row?.setDeciding(true);
    this.request(this.source.resolveGate(boardId, gateId, decision, comment), (ok, body) => {
      this.cardRow(boardId, cardId)?.setDeciding(false);
      if (!ok) {
        this.showRefusal(body, () => this.resolve(boardId, cardId, gateId, decision), key);
        return;
      }
      this.clearError(key);
      const state = this.boards.get(boardId) ?? {};
      if (Object.keys(state).length === 0) {
        return;
      }
      WorkBoardState.settleGate(state, gateId, decision);
      if (body !== null && typeof body === "object" && body.card !== null && typeof body.card === "object") {
        WorkBoardState.put(state, "cards", body.card);
      }
      this.refreshBoard(boardId);
    });
  }

  /** Answers a question on a card: `option` ("" for none) and `text` ("" for none). */
  answerQuestion(boardId: string, cardId: string, elicitationId: string, option: string, text: string): void {
    if (this.readOnly) {
      return;
    }
    const key = "answer " + elicitationId;
    this.cardRow(boardId, cardId)?.setAnswering(true);
    this.request(this.source.answer(boardId, elicitationId, option, text), (ok, body) => {
      this.cardRow(boardId, cardId)?.setAnswering(false);
      if (!ok) {
        this.showRefusal(body, () => this.answerQuestion(boardId, cardId, elicitationId, option, text), key);
        return;
      }
      this.clearError(key);
      const state = this.boards.get(boardId) ?? {};
      if (Object.keys(state).length === 0) {
        return;
      }
      if (body !== null && typeof body === "object") {
        if (body.elicitation !== null && typeof body.elicitation === "object") {
          WorkBoardState.put(state, "elicitations", body.elicitation);
        }
        if (body.card !== null && typeof body.card === "object") {
          WorkBoardState.put(state, "cards", body.card);
        }
      }
      this.refreshBoard(boardId);
    });
  }

  /** Moves a card to `stageKey`. */
  move(boardId: string, cardId: string, stageKey: string): void {
    if (this.readOnly) {
      return;
    }
    const key = "move " + cardId;
    this.request(this.source.moveCard(boardId, cardId, stageKey), (ok, body) => {
      if (!ok) {
        this.showRefusal(body, () => this.move(boardId, cardId, stageKey), key);
        return;
      }
      this.clearError(key);
      const state = this.boards.get(boardId) ?? {};
      if (Object.keys(state).length === 0) {
        return;
      }
      WorkBoardState.retireWaits(state, cardId);
      if (body !== null && typeof body === "object" && body.card !== null && typeof body.card === "object") {
        WorkBoardState.put(state, "cards", body.card);
      }
      this.refreshBoard(boardId);
    });
  }

  /** Selects a card, showing its activity, or unselects it. */
  select(boardId: string, cardId: string): void {
    const key = WorkApp.key(boardId, cardId);
    const was = this.selected;
    const before = this.rowsByKey.get(was);
    if (before !== undefined) {
      before.activity.visible = false;
      before.titleButton.setAttribute("aria-expanded", "false");
    }
    this.selected = was === key ? "" : key;
    if (this.selected === "") {
      return;
    }
    const row = this.rowsByKey.get(key);
    if (row === undefined) {
      return;
    }
    row.activity.visible = true;
    row.titleButton.setAttribute("aria-expanded", "true");
    this.placeText(row.activity, LOADING);
    this.loadActivity(boardId, cardId);
  }

  private loadActivity(boardId: string, cardId: string): void {
    const key = "activity " + cardId;
    this.request(this.source.cardActivities(boardId, cardId), (ok, body) => {
      const row = this.rowsByKey.get(WorkApp.key(boardId, cardId));
      if (row === undefined || this.selected !== WorkApp.key(boardId, cardId)) {
        return;
      }
      if (!ok) {
        this.showError(body !== null && typeof body === "object" ? body : {}, () => this.loadActivity(boardId, cardId), key);
        return;
      }
      this.clearError(key);
      this.placeText(row.activity, WorkBoardState.activityText(body !== null && typeof body === "object" ? body : {}));
      queueMicrotask(() => this.scrollTo(row.activity.el));
    });
  }

  /** Scrolls `control` into view, when it is still there by then: the card may have left, or Work closed, in between. */
  private scrollTo(control: HTMLElement): void {
    if (this.closed || !control.isConnected) {
      return;
    }
    control.scrollIntoView?.({ block: "nearest" });
  }
}
