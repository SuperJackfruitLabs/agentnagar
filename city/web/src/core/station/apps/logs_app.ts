// Follows city/godot/core/station/apps/logs_app.gd.
//
// The Logs app: the station's live log tail (the console's logs tab).
//
// - The newest 5,000 lines are kept in a ring; older ones fall off.
// - The view follows the newest line until the player pauses it. Paused, it
//   holds still while lines still arrive into the ring; Resume goes back to
//   the newest. Scrolling back, or jumping to a match, pauses it too, so the
//   line the player is reading stays put.
// - Search matches without regard to case, highlights every match in view,
//   and jumps between them, round from either end.
//
// Only the lines in view are drawn, so a full ring costs no more a frame
// than a short one. In the page the view scrolls as a page does, over room
// for every line kept, and draws the lines in view as text a reader can
// select; the screen reader hears it as a log.

import { h } from "../../ui/screen";
import { StationApp, hbox, label, lineEdit } from "../app";
import { StationSource } from "../source";
import type { LogsStream, StationError } from "../stream";
import { TerminalApp } from "./terminal_app";

/** How many lines the ring keeps. */
export const RING_LINES = 5000;
/** Lines a wheel notch scrolls. */
export const WHEEL_LINES = 3;
export const PAUSE = "Pause";
export const RESUME = "Resume";
export const PREVIOUS = "Previous";
export const NEXT = "Next";
export const NO_MATCHES = "No matches";
/** The failure line's key for the tail's stream. */
export const STREAM = "stream";
/** Room at the left of each line, in pixels. */
export const MARGIN = 6.0;

/** A match as drawn: the line, where it starts, how long it is, its number, and whether it is the current one. */
export interface Highlight {
  line: string;
  col: number;
  length: number;
  number: number;
  current: boolean;
}

/** Godot's `findn`: where `what` is in `text` from `from`, without regard to case, or -1. */
function findn(text: string, what: string, from = 0): number {
  return text.toLowerCase().indexOf(what, from);
}

export class LogsApp extends StationApp {
  static readonly RING_LINES = RING_LINES;
  static readonly PAUSE = PAUSE;
  static readonly RESUME = RESUME;
  static readonly NO_MATCHES = NO_MATCHES;

  stream: LogsStream | null = null;
  pauseButton!: HTMLButtonElement;
  searchField!: HTMLInputElement;
  previousButton!: HTMLButtonElement;
  nextButton!: HTMLButtonElement;
  matchLabel!: HTMLElement;
  logView!: HTMLElement;
  /** The room for every line kept, which the view scrolls over. */
  private spacer!: HTMLElement;
  /** The lines in view. */
  private layer!: HTMLElement;
  /** Whether the view holds still instead of following the newest line. */
  paused = false;
  /** The view's height in pixels; a seam for tests, whose document lays nothing out. */
  heightOf: () => number = () => this.logView.clientHeight;
  /** Whether this stream has opened before: its next `open` is a reconnection. */
  private openedBefore = false;

  /** The ring: line number `n` (counting every line ever received) is kept at `n % RING_LINES` while it is among the newest RING_LINES. */
  private ring: string[] = new Array<string>(RING_LINES).fill("");
  /** How many lines have arrived in all. */
  private total = 0;
  /** The line number at the top of the view. */
  private top = 0;
  /** The search, lower-cased; "" for none. */
  private query = "";
  /**
   * Every match found, oldest first: [line number, column]. Those before
   * `firstMatch` belong to lines the ring has let go; they are dropped in
   * bulk now and then.
   */
  private matches: [number, number][] = [];
  private firstMatch = 0;
  /** Which match is current, counting from the oldest kept, or -1. */
  private current = -1;
  private fontSize = 14;
  private lineHeight = 18.0;
  /** Whether lines are waiting to be drawn this frame. */
  private dirty = false;

  override build(): void {
    this.root.classList.add("logs-app");
    const bar = hbox("Toolbar", 8);
    this.pauseButton = this.makeButton("Pause", PAUSE, () => this.togglePause());
    bar.appendChild(this.pauseButton);
    this.searchField = lineEdit("Search", "Search");
    this.searchField.classList.add("expand");
    this.searchField.addEventListener("input", () => this.search(this.searchField.value));
    this.searchField.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        this.nextMatch();
      }
    });
    bar.appendChild(this.searchField);
    this.previousButton = this.makeButton("Previous", PREVIOUS, () => this.previousMatch());
    bar.appendChild(this.previousButton);
    this.nextButton = this.makeButton("Next", NEXT, () => this.nextMatch());
    bar.appendChild(this.nextButton);
    this.matchLabel = label("Matches");
    this.matchLabel.setAttribute("aria-live", "polite");
    bar.appendChild(this.matchLabel);
    this.root.appendChild(bar);
    this.logView = h("div", "logs-view expand-v");
    this.logView.dataset.name = "Lines";
    this.logView.setAttribute("role", "log");
    this.logView.setAttribute("aria-label", "Log");
    this.spacer = h("div", "logs-spacer");
    this.layer = h("div", "logs-lines");
    this.spacer.appendChild(this.layer);
    this.logView.appendChild(this.spacer);
    this.logView.addEventListener("scroll", () => this.onScrolled(this.logView.scrollTop / this.lineHeight));
    this.logView.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => this.show()).observe(this.logView);
    }
    this.root.appendChild(this.logView);
    this.refreshMatchesLabel();
    this.openStream();
  }

  override restyle(): void {
    super.restyle();
    const ui = this.ui;
    if (ui === null) {
      return;
    }
    this.fontSize = ui.fontSize(Math.max(10, this.textSize() - 4));
    this.lineHeight = TerminalApp.cellOf(this.monoFont(), this.fontSize).y + 2.0;
    this.logView.style.fontFamily = this.monoFont();
    this.logView.style.fontSize = `${this.fontSize}px`;
    this.logView.style.setProperty("--line-h", `${this.lineHeight}px`);
    this.logView.style.setProperty("--match", ui.colour("focus").withAlpha(0.25).css());
    this.logView.style.setProperty("--match-current", ui.colour("accent").withAlpha(0.5).css());
    this.show();
  }

  override closing(): void {
    this.closeStream();
    super.closing();
  }

  // ---- The stream ----

  private openStream(): void {
    this.stream = this.source.openLogs(this.stationId());
    if (this.stream === null) {
      return;
    }
    this.stream.line.connect(this.onLine);
    this.stream.failed.connect(this.onFailed);
    this.stream.stateChanged.connect(this.onState);
  }

  private closeStream(): void {
    const stream = this.stream;
    if (stream === null) {
      return;
    }
    stream.line.disconnect(this.onLine);
    stream.failed.disconnect(this.onFailed);
    stream.stateChanged.disconnect(this.onState);
    stream.close();
    this.stream = null;
  }

  /** Opens the tail again, from its backlog, on an empty ring (the backlog would repeat what the ring holds). */
  reopen(): void {
    this.closeStream();
    this.clearError(STREAM);
    this.clearRing();
    this.openStream();
    this.show();
  }

  /** Empties the ring and what was found in it. */
  private clearRing(): void {
    this.total = 0;
    this.top = 0;
    this.matches = [];
    this.firstMatch = 0;
    this.current = -1;
    this.openedBefore = false;
    this.refreshMatchesLabel();
  }

  private readonly onState = (state: string): void => {
    switch (state) {
      case "open":
        this.clearError(STREAM);
        // The tail reconnected, and starts again with lines already here.
        if (this.openedBefore) {
          this.clearRing();
          this.show();
        }
        this.openedBefore = true;
        break;
      case "offline":
        this.showError(StationSource.makeError("offline", StationApp.OFFLINE) as never, () => this.reopen(), STREAM);
        break;
      default:
        break;
    }
  };

  private readonly onFailed = (reason: StationError): void => {
    this.showError(reason as never, () => this.reopen(), STREAM);
  };

  /** A new line: into the ring, and among the matches if it matches; the oldest falls off when the ring is full. */
  private readonly onLine = (text: string): void => {
    const number = this.total;
    this.ring[number % RING_LINES] = text;
    this.total += 1;
    if (this.query !== "") {
      this.appendMatches(number, text);
    }
    const first = this.firstLine();
    let dropped = 0;
    while (this.firstMatch < this.matches.length && this.matches[this.firstMatch][0] < first) {
      this.firstMatch += 1;
      dropped += 1;
    }
    if (dropped > 0) {
      // A current match that fell off gives way to the oldest one left.
      this.current -= dropped;
      if (this.current < 0) {
        this.current = this.matchCount() > 0 ? 0 : -1;
      }
      if (this.firstMatch > 4096 && this.firstMatch * 2 > this.matches.length) {
        this.matches = this.matches.slice(this.firstMatch);
        this.firstMatch = 0;
      }
      this.refreshMatchesLabel();
    }
    this.show();
  };

  // ---- The ring ----

  /** How many lines the ring holds. */
  lineCount(): number {
    return Math.min(this.total, RING_LINES);
  }

  /** The line number of the oldest line kept. */
  firstLine(): number {
    return Math.max(0, this.total - RING_LINES);
  }

  /** Kept line `index`, 0 being the oldest. */
  line(index: number): string {
    return this.ring[(this.firstLine() + index) % RING_LINES];
  }

  /** How many lines the view shows at once. */
  visibleCount(): number {
    return Math.max(1, Math.trunc(this.heightOf() / this.lineHeight));
  }

  /** The lines in view, top to bottom. */
  linesInView(): string[] {
    const out: string[] = [];
    for (let number = this.top; number < Math.min(this.top + this.visibleCount(), this.total); number++) {
      out.push(this.ring[number % RING_LINES]);
    }
    return out;
  }

  // ---- Following and pausing ----

  /** Pause or Resume. */
  togglePause(): void {
    this.setPaused(!this.paused);
  }

  setPaused(value: boolean): void {
    this.paused = value;
    this.pauseButton.textContent = this.paused ? RESUME : PAUSE;
    this.pauseButton.setAttribute("aria-pressed", String(this.paused));
    this.show();
  }

  /** Places the view: at the newest line while following, else where it was, as far as the ring still holds it. */
  private show(): void {
    if (this.logView === undefined) {
      return;
    }
    const bottom = Math.max(this.firstLine(), this.total - this.visibleCount());
    this.top = !this.paused ? bottom : Math.min(Math.max(this.top, this.firstLine()), bottom);
    this.dirty = true;
  }

  /** The view as the page lays it out: room for every line, the scroll where the top line is, and the lines in view. Once a frame. */
  private draw(): void {
    this.dirty = false;
    // Room for every line, and for the last ones to reach the top of the
    // view however tall it is, so the scroll can always sit at `top`.
    const room = Math.max(0, this.lineCount() - this.visibleCount()) * this.lineHeight + this.heightOf();
    this.spacer.style.height = `${Math.max(this.lineHeight, room)}px`;
    const offset = (this.top - this.firstLine()) * this.lineHeight;
    if (Math.abs(this.logView.scrollTop - offset) > 0.5) {
      this.logView.scrollTop = offset;
    }
    this.layer.style.top = `${offset}px`;
    this.drawLines();
  }

  private onScrolled(at: number): void {
    // The view's own move (draw) says the same line it was given.
    if (Math.abs(at - (this.top - this.firstLine())) < 0.5) {
      return;
    }
    this.top = this.firstLine() + Math.round(at);
    if (!this.paused) {
      this.setPaused(true);
    } else {
      this.show();
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.deltaY < 0) {
      this.top -= WHEEL_LINES;
      this.setPaused(true);
    } else if (e.deltaY > 0) {
      this.top += WHEEL_LINES;
      this.show();
    }
  }

  override process(delta: number): void {
    super.process(delta);
    if (this.dirty) {
      this.draw();
    }
  }

  // ---- Search ----

  /** Searches the kept lines for `text`, without regard to case, and shows the newest match. */
  search(text: string): void {
    this.query = text.toLowerCase();
    this.matches = [];
    this.firstMatch = 0;
    this.current = -1;
    if (this.query !== "") {
      for (let index = 0; index < this.lineCount(); index++) {
        this.appendMatches(this.firstLine() + index, this.line(index));
      }
    }
    if (this.matchCount() > 0) {
      this.current = this.matchCount() - 1;
      this.reveal(false);
    }
    this.refreshMatchesLabel();
    this.dirty = true;
  }

  private appendMatches(number: number, text: string): void {
    let at = findn(text, this.query);
    while (at >= 0) {
      this.matches.push([number, at]);
      at = findn(text, this.query, at + Math.max(1, this.query.length));
    }
  }

  /** How many matches the kept lines hold. */
  matchCount(): number {
    return this.matches.length - this.firstMatch;
  }

  /** Match `index`, counting from the oldest kept: [line number, column]. */
  private match(index: number): [number, number] {
    return this.matches[this.firstMatch + index];
  }

  /** The next match, round to the first after the last. */
  nextMatch(): void {
    if (this.matchCount() === 0) {
      return;
    }
    this.current = (this.current + 1) % this.matchCount();
    this.reveal(true);
    this.refreshMatchesLabel();
  }

  /** The match before, round to the last before the first. */
  previousMatch(): void {
    if (this.matchCount() === 0) {
      return;
    }
    this.current = (this.current - 1 + this.matchCount()) % this.matchCount();
    this.reveal(true);
    this.refreshMatchesLabel();
  }

  /**
   * Brings the current match into view, centred if it was out of it. A jump
   * (`hold`) pauses the view, so the match stays put as lines arrive;
   * otherwise it pauses only if the view had to move.
   */
  private reveal(hold: boolean): void {
    const number = this.match(this.current)[0];
    const shown = this.visibleCount();
    const inView = number >= this.top && number < this.top + shown;
    if (!inView) {
      this.top = number - Math.trunc(shown / 2);
    }
    if (hold || !inView) {
      this.setPaused(true);
    } else {
      this.show();
    }
  }

  private refreshMatchesLabel(): void {
    if (this.query === "") {
      this.matchLabel.textContent = "";
    } else if (this.matchCount() === 0) {
      this.matchLabel.textContent = NO_MATCHES;
    } else {
      this.matchLabel.textContent = `${this.current + 1} of ${this.matchCount()}`;
    }
    this.previousButton.disabled = this.matchCount() === 0;
    this.nextButton.disabled = this.matchCount() === 0;
  }

  /** The matches in view, as drawn. */
  highlights(): Highlight[] {
    const out: Highlight[] = [];
    if (this.query === "") {
      return out;
    }
    const current = this.current >= 0 ? this.match(this.current) : null;
    for (let number = this.top; number < Math.min(this.top + this.visibleCount(), this.total); number++) {
      const text = this.ring[number % RING_LINES];
      let at = findn(text, this.query);
      while (at >= 0) {
        out.push({ line: text, col: at, length: this.query.length, number, current: current !== null && current[0] === number && current[1] === at });
        at = findn(text, this.query, at + Math.max(1, this.query.length));
      }
    }
    return out;
  }

  // ---- Drawing ----

  /**
   * Draws the lines in view, each match's highlight behind its text: the
   * current one in the accent, the rest fainter in the focus colour; both
   * see-through, so the ink stays legible over them.
   */
  private drawLines(): void {
    const marks = new Map<number, Highlight[]>();
    for (const mark of this.highlights()) {
      if (!marks.has(mark.number)) {
        marks.set(mark.number, []);
      }
      (marks.get(mark.number) as Highlight[]).push(mark);
    }
    this.layer.textContent = "";
    for (let number = this.top; number < Math.min(this.top + this.visibleCount(), this.total); number++) {
      const text = this.ring[number % RING_LINES];
      const line = h("div", "logs-line");
      let at = 0;
      for (const mark of marks.get(number) ?? []) {
        if (mark.col > at) {
          line.appendChild(document.createTextNode(text.slice(at, mark.col)));
        }
        const span = h("mark", mark.current ? "current" : "", text.slice(mark.col, mark.col + mark.length));
        line.appendChild(span);
        at = mark.col + mark.length;
      }
      if (at < text.length) {
        line.appendChild(document.createTextNode(text.slice(at)));
      }
      this.layer.appendChild(line);
    }
  }
}
