// Follows city/godot/core/station/apps/terminal_app.gd.
//
// The Terminal app: a real shell on the station (the console's terminal
// tab), drawn from `TermGrid` in the monospace face.
//
// - Size: at least 80×24, filling the app area; where 80×24 does not fit,
//   the face shrinks until it does. The hub opens every shell at 80×24, so
//   the size is sent as soon as the stream opens, and again on every
//   change.
// - Drawing: one element a row, each rebuilt only when `TermGrid` says its
//   row changed, so an unchanged row costs nothing a frame. Output is
//   gathered as it arrives and fed to the grid once a frame, so a burst of
//   small writes is parsed in one pass.
// - Keys: encoded as xterm does (`encodeKey`), in the grid's cursor mode.
//   Ctrl-Shift-V, the browser's own paste and the middle button paste,
//   bracketed when the shell asks. The wheel scrolls back.
// - Watching, it shows the shell and sends it nothing, not even a resize.
//
// In the page the cells are text: each row a line of runs, each run at its
// column and over the cells the grid gives it, so a reader can select and
// copy it and a screen reader read it.

import type { CityModule } from "../../city_world";
import type { Rgba8, TermRun } from "../../term_grid";
import { TermGrid } from "../../term_grid";
import { Color } from "../../ui/ui_theme";
import { h } from "../../ui/screen";
import { StationApp, label } from "../app";
import { StationSource } from "../source";
import type { TerminalStream } from "../stream";

/** The smallest terminal, in cells: the hub's own size, and spec §5's floor. */
export const MIN_COLUMNS = 80;
export const MIN_ROWS = 24;
/** Lines a wheel notch scrolls. */
export const WHEEL_LINES = 3;
/** The smallest face the terminal shrinks to, to fit 80×24. */
export const SMALLEST_FONT_SIZE = 6;
export const SESSION_ENDED = "Session ended";
/** Typing that could not reach the shell: never kept for later, since a keystroke replayed minutes on into a shell could do harm. */
export const NOT_SENT = "Not sent: the station is not connected";
/** The failure line's key for typing not sent. */
export const UNSENT = "unsent";
export const RECONNECT = "Reconnect";
export const REAL_SHELL = "This is a real shell on %s: what you type runs there.";
export const NO_EXTENSION = "The terminal needs the city's extension, which did not load.";
export const PASTE_START = "\u001b[200~";
export const PASTE_END = "\u001b[201~";
/** The failure line's key for the shell's stream. */
export const STREAM = "stream";
/** How many glyphs a cell's width is measured over. */
export const CELL_SAMPLE = 64;
/**
 * The least contrast a run's text keeps against its background; a colour
 * the shell asks for that would read worse on the skin's paper is lightened
 * or darkened to it.
 */
export const LEGIBLE = 3.0;

/** Godot's keycodes the terminal encodes (Godot's `Key`). */
export const TERM_KEY = {
  NONE: 0,
  SPACE: 32,
  AT: 64,
  KEY_2: 50,
  KEY_6: 54,
  MINUS: 45,
  A: 65,
  V: 86,
  Z: 90,
  BRACKETLEFT: 91,
  BACKSLASH: 92,
  BRACKETRIGHT: 93,
  ESCAPE: 4194305,
  TAB: 4194306,
  BACKSPACE: 4194308,
  ENTER: 4194309,
  KP_ENTER: 4194310,
  INSERT: 4194311,
  DELETE: 4194312,
  HOME: 4194317,
  END: 4194318,
  LEFT: 4194319,
  UP: 4194320,
  RIGHT: 4194321,
  DOWN: 4194322,
  PAGEUP: 4194323,
  PAGEDOWN: 4194324,
  F1: 4194332,
} as const;

/** A key as the terminal reads one (Godot's InputEventKey, with its modifiers). */
export interface TermKey {
  keycode: number;
  physical?: number;
  pressed: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  /** The character the key types, as a code point; 0 for none. */
  unicode?: number;
}

/** A run as drawn: its text, column, cells, colours resolved and face. */
export interface DrawnRun {
  text: string;
  col: number;
  cells: number;
  fg: Color;
  bg: Color;
  face: string;
  underline: boolean;
}

/** A page key event as the terminal reads it: Godot's keycode for the key, its modifiers and the character it types. */
export function termKeyOf(e: KeyboardEvent): TermKey {
  const named: Record<string, number> = {
    Escape: TERM_KEY.ESCAPE,
    Tab: TERM_KEY.TAB,
    Backspace: TERM_KEY.BACKSPACE,
    Enter: e.code === "NumpadEnter" ? TERM_KEY.KP_ENTER : TERM_KEY.ENTER,
    Insert: TERM_KEY.INSERT,
    Delete: TERM_KEY.DELETE,
    Home: TERM_KEY.HOME,
    End: TERM_KEY.END,
    ArrowLeft: TERM_KEY.LEFT,
    ArrowUp: TERM_KEY.UP,
    ArrowRight: TERM_KEY.RIGHT,
    ArrowDown: TERM_KEY.DOWN,
    PageUp: TERM_KEY.PAGEUP,
    PageDown: TERM_KEY.PAGEDOWN,
    " ": TERM_KEY.SPACE,
  };
  let keycode = 0;
  if (named[e.key] !== undefined) {
    keycode = named[e.key];
  } else if (/^F\d+$/.test(e.key)) {
    keycode = TERM_KEY.F1 + Number(e.key.slice(1)) - 1;
  } else if (/^Key[A-Z]$/.test(e.code) && (e.altKey || e.ctrlKey)) {
    // Option and Control change what a letter types on some systems; the
    // key is the letter where it sits.
    keycode = e.code.charCodeAt(3);
  } else if (e.key.length === 1) {
    keycode = e.key.toUpperCase().charCodeAt(0);
  } else if ([...e.key].length === 1) {
    keycode = e.key.codePointAt(0) ?? 0;
  }
  const typed = [...e.key].length === 1 && !e.ctrlKey ? (e.key.codePointAt(0) ?? 0) : 0;
  return { keycode, pressed: true, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, unicode: typed };
}

/** A grid colour as Godot's `Color.from_rgba8`. */
function rgba(c: Rgba8): Color {
  return new Color(c[0] / 255, c[1] / 255, c[2] / 255, c[3] / 255);
}

/** The terminal's cell measure, in a page: one face's advance and height at a size. */
let measureCanvas: CanvasRenderingContext2D | null | undefined;

export class TerminalApp extends StationApp {
  static readonly MIN_COLUMNS = MIN_COLUMNS;
  static readonly MIN_ROWS = MIN_ROWS;
  static readonly SESSION_ENDED = SESSION_ENDED;
  static readonly NOT_SENT = NOT_SENT;
  static readonly RECONNECT = RECONNECT;
  static readonly REAL_SHELL = REAL_SHELL;
  static readonly NO_EXTENSION = NO_EXTENSION;
  static readonly PASTE_START = PASTE_START;
  static readonly PASTE_END = PASTE_END;
  static readonly WHEEL_LINES = WHEEL_LINES;

  /** The grid, or null where the world's module is not to be had. */
  grid: TermGrid | null = null;
  stream: TerminalStream | null = null;
  /** How many times the app has said typing was not sent. */
  notSentShown = 0;
  /** The drawing area: its background, the rows and the cursor. */
  view!: HTMLElement;
  /** The rows' elements, top to bottom, one a grid row. */
  rowViews: HTMLElement[] = [];
  /** Each row's runs as drawn, by row. */
  rowRuns: DrawnRun[][] = [];
  cursorView!: HTMLElement;
  /** Whether the cursor shows filled (the terminal has the focus). */
  cursorFocused = false;
  /** The one-line real-shell notice. */
  notice!: HTMLElement;
  /** The grid's size in cells. */
  columns = MIN_COLUMNS;
  rows = MIN_ROWS;
  /** One cell, in pixels, at `fontSize`. */
  cellSize = { x: 8, y: 16 };
  fontSize = 14;
  /** How far back the view is scrolled, in lines; 0 is the live screen. */
  scrollback = 0;
  /** How many rows have been redrawn, for tests: a row counts each time its drawing is rebuilt. */
  rowsRedrawn = 0;
  /**
   * Reads the clipboard: the selection (`primary`, for the middle button)
   * or the clipboard (Ctrl-Shift-V). A seam for tests; a page offers only
   * the clipboard, and only when the player allows it.
   */
  readClipboard: (primary: boolean) => string | Promise<string> = () =>
    typeof navigator !== "undefined" && navigator.clipboard !== undefined ? navigator.clipboard.readText().catch(() => "") : "";
  /** The view's size in pixels; a seam for tests, whose document lays nothing out. */
  sizeOf: () => { x: number; y: number } = () => ({ x: this.view.clientWidth, y: this.view.clientHeight });

  /** Whether this run of the page has shown the real-shell notice. */
  static realShellNoticeShown = false;

  /** Output not yet fed to the grid. */
  private pendingBytes: Uint8Array[] = [];
  private ink = Color.hex("#000000");
  private paper = Color.hex("#FFFFFF");
  private resizeObserver: ResizeObserver | null = null;
  private wheel = 0;

  constructor(private readonly module: CityModule | null = null) {
    super();
  }

  override build(): void {
    this.root.classList.add("terminal-app");
    this.notice = label("Notice");
    this.notice.hidden = true;
    this.notice.classList.add("clip", "terminal-notice");
    this.root.appendChild(this.notice);
    this.view = h("div", "terminal");
    this.view.dataset.name = "Terminal";
    this.view.dataset.takesTyping = "true";
    this.view.tabIndex = this.readOnly ? -1 : 0;
    this.view.setAttribute("role", "textbox");
    this.view.setAttribute("aria-multiline", "true");
    this.view.setAttribute("aria-roledescription", "terminal");
    this.view.setAttribute("aria-label", "Terminal");
    if (this.readOnly) {
      this.view.setAttribute("aria-readonly", "true");
    }
    this.view.addEventListener("keydown", (e) => this.onKeyDown(e));
    this.view.addEventListener("paste", (e) => {
      e.preventDefault();
      this.paste(e.clipboardData?.getData("text/plain") ?? "");
    });
    this.view.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    this.view.addEventListener("auxclick", (e) => {
      if (e.button === 1 && !this.readOnly) {
        e.preventDefault();
        void Promise.resolve(this.readClipboard(true)).then((t) => this.paste(t));
      }
    });
    this.view.addEventListener("focus", () => this.placeCursor());
    this.view.addEventListener("blur", () => this.placeCursor());
    this.root.appendChild(this.view);
    this.typingTarget = this.view;
    this.cursorView = h("div", "terminal-cursor");
    this.cursorView.dataset.name = "Cursor";
    this.cursorView.setAttribute("aria-hidden", "true");
    this.view.appendChild(this.cursorView);
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.fit());
      this.resizeObserver.observe(this.view);
    }
    this.grid = this.module !== null ? new TermGrid(this.module) : null;
    if (this.grid === null) {
      this.showLine(NO_EXTENSION, "", null);
      return;
    }
    this.grid.setup(this.columns, this.rows);
    this.buildRows();
    this.showRealShellNotice();
    this.openStream();
  }

  override restyle(): void {
    super.restyle();
    const ui = this.ui;
    if (ui === null) {
      return;
    }
    this.ink = ui.colour("ink");
    this.paper = ui.colour("panel").withAlpha(1);
    this.view.style.background = this.paper.css();
    this.view.style.setProperty("--terminal-ink", this.ink.css());
    this.notice.style.fontFamily = ui.bodyFont;
    this.notice.style.fontSize = `${ui.fontSize(this.textSize())}px`;
    this.notice.style.color = ui.colour("accent").css();
    this.fit(true);
  }

  override closing(): void {
    this.closeStream();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.grid?.free();
    super.closing();
  }

  /** Everything the terminal shows, a line a row, for tests. */
  screenText(): string {
    const lines: string[] = [];
    for (let row = 0; row < this.rows; row++) {
      lines.push(this.rowText(row));
    }
    return lines.join("\n");
  }

  /** The text of grid row `row` as it shows now. */
  rowText(row: number): string {
    if (this.grid === null) {
      return "";
    }
    return this.grid
      .rowRuns(row)
      .map((r) => r.text)
      .join("");
  }

  // ---- The stream ----

  private openStream(): void {
    this.stream = this.source.openTerminal(this.stationId());
    if (this.stream === null) {
      return;
    }
    this.stream.data.connect(this.onData);
    this.stream.exited.connect(this.onExited);
    this.stream.failed.connect(this.onFailed);
    this.stream.stateChanged.connect(this.onState);
    this.stream.unsent.connect(this.notSent);
    // A stream already open will not say so again, and the hub still holds
    // its shell at 80x24.
    if (this.stream.state === "open") {
      this.sendSize();
    }
  }

  private closeStream(): void {
    const stream = this.stream;
    if (stream === null) {
      return;
    }
    stream.data.disconnect(this.onData);
    stream.exited.disconnect(this.onExited);
    stream.failed.disconnect(this.onFailed);
    stream.stateChanged.disconnect(this.onState);
    stream.unsent.disconnect(this.notSent);
    stream.close();
    this.stream = null;
  }

  /** Opens a new shell on a fresh grid, after it ended or failed. */
  reconnect(): void {
    this.closeStream();
    this.clearError(STREAM);
    this.pendingBytes = [];
    this.scrollback = 0;
    this.grid?.setup(this.columns, this.rows);
    this.openStream();
    this.refresh();
  }

  private readonly onState = (state: string): void => {
    switch (state) {
      case "open":
        this.clearError(STREAM);
        this.clearError(UNSENT);
        this.sendSize();
        break;
      case "offline":
        this.showError(StationSource.makeError("offline", StationApp.OFFLINE) as never, () => this.reconnect(), STREAM);
        break;
      default:
        break;
    }
  };

  private readonly onFailed = (reason: { kind: string; message: string }): void => {
    this.showError(reason as never, () => this.reconnect(), STREAM);
  };

  private readonly onExited = (): void => {
    this.showLine(SESSION_ENDED, RECONNECT, () => this.reconnect(), STREAM);
  };

  /** Output is gathered here and fed to the grid once a frame, in `refresh`. */
  private readonly onData = (bytes: Uint8Array): void => {
    this.pendingBytes.push(bytes);
  };

  override process(delta: number): void {
    super.process(delta);
    if (this.pendingBytes.length > 0) {
      this.refresh();
    }
  }

  /** Feeds the gathered output to the grid and redraws the rows it changed. */
  refresh(): void {
    const grid = this.grid;
    if (grid === null) {
      return;
    }
    if (this.pendingBytes.length > 0) {
      const total = this.pendingBytes.reduce((n, b) => n + b.length, 0);
      const all = new Uint8Array(total);
      let at = 0;
      for (const b of this.pendingBytes) {
        all.set(b, at);
        at += b.length;
      }
      this.pendingBytes = [];
      grid.feed(all);
    }
    for (const row of grid.changedRows()) {
      if (row < this.rowViews.length) {
        this.drawRow(row, this.resolve(grid.rowRuns(row)));
        this.rowsRedrawn += 1;
      }
    }
    this.scrollback = grid.scrollbackOffset();
    this.placeCursor();
  }

  // ---- Size ----

  /**
   * Fits the grid to the view: the largest face, up to the skin's, at which
   * 80×24 fits, and as many cells as then fit. Sends the size when it
   * changes; watching keeps the shell's 80×24.
   */
  fit(force = false): void {
    const ui = this.ui;
    const grid = this.grid;
    if (ui === null || grid === null || this.view === undefined) {
      return;
    }
    const face = this.monoFont();
    const available = this.sizeOf();
    // A view not laid out yet (no width or no height) has nothing to fit.
    if (available.x <= 0 || available.y <= 0) {
      return;
    }
    const preferred = ui.fontSize(Math.max(10, this.textSize() - 4));
    let chosen = preferred;
    let cell = TerminalApp.cellOf(face, chosen);
    while (chosen > SMALLEST_FONT_SIZE && (cell.x * MIN_COLUMNS > available.x || cell.y * MIN_ROWS > available.y)) {
      chosen -= 1;
      cell = TerminalApp.cellOf(face, chosen);
    }
    let cols = MIN_COLUMNS;
    let lines = MIN_ROWS;
    if (!this.readOnly) {
      cols = Math.max(MIN_COLUMNS, Math.trunc(available.x / cell.x));
      lines = Math.max(MIN_ROWS, Math.trunc(available.y / cell.y));
    }
    const faceChanged = chosen !== this.fontSize || cell.x !== this.cellSize.x || cell.y !== this.cellSize.y;
    this.fontSize = chosen;
    this.cellSize = cell;
    if (cols !== this.columns || lines !== this.rows) {
      this.columns = cols;
      this.rows = lines;
      grid.resize(this.columns, this.rows);
      this.buildRows();
      this.sendSize();
    } else if (faceChanged || force) {
      this.buildRows();
      for (let row = 0; row < this.rows; row++) {
        this.drawRow(row, this.resolve(grid.rowRuns(row)));
      }
    }
    this.refresh();
  }

  /**
   * One cell at `sizePx`: a glyph's true advance, measured over a long
   * line because one glyph's width comes back rounded, which would open a
   * gap after every run; and the face's height, rounded up.
   */
  static cellOf(face: string, sizePx: number): { x: number; y: number } {
    if (measureCanvas === undefined) {
      try {
        measureCanvas = typeof document !== "undefined" ? (document.createElement("canvas").getContext("2d") ?? null) : null;
      } catch {
        measureCanvas = null;
      }
    }
    let width = 0;
    let height = 0;
    if (measureCanvas !== null && measureCanvas !== undefined) {
      measureCanvas.font = `${sizePx}px ${face}`;
      const m = measureCanvas.measureText("M".repeat(CELL_SAMPLE));
      width = m.width / CELL_SAMPLE;
      const ascent = m.fontBoundingBoxAscent ?? 0;
      const descent = m.fontBoundingBoxDescent ?? 0;
      height = ascent + descent;
    }
    if (!(width > 0)) {
      width = sizePx * 0.6;
    }
    if (!(height > 0)) {
      height = sizePx * 1.2;
    }
    return { x: width, y: Math.ceil(height) };
  }

  /** One element a row, placed at its line. */
  private buildRows(): void {
    while (this.rowViews.length > this.rows) {
      this.rowViews.pop()?.remove();
      this.rowRuns.pop();
    }
    while (this.rowViews.length < this.rows) {
      const drawn = h("div", "terminal-row");
      this.view.insertBefore(drawn, this.cursorView);
      this.rowViews.push(drawn);
      this.rowRuns.push([]);
    }
    const face = this.monoFont();
    this.view.style.fontFamily = face;
    this.view.style.fontSize = `${this.fontSize}px`;
    this.view.style.setProperty("--cell-w", `${this.cellSize.x}px`);
    this.view.style.setProperty("--cell-h", `${this.cellSize.y}px`);
    this.rowViews.forEach((drawn, row) => {
      drawn.dataset.name = `Row${row}`;
      drawn.style.top = `${row * this.cellSize.y}px`;
      drawn.style.width = `${this.columns * this.cellSize.x}px`;
      drawn.style.height = `${this.cellSize.y}px`;
    });
  }

  private sendSize(): void {
    if (this.readOnly || this.stream === null || this.stream.state !== "open") {
      return;
    }
    this.stream.sendResize(this.columns, this.rows);
  }

  // ---- Drawing ----

  /**
   * A grid run's colours as drawn: [foreground, background]. A default
   * colour (transparent) is the skin's ink or paper; inverse swaps the two,
   * since the grid reports it without applying it.
   */
  static runColours(run: TermRun, ink: Color, paper: Color): [Color, Color] {
    let fg = rgba(run.fg);
    let bg = rgba(run.bg);
    if (fg.a === 0) {
      fg = ink;
    }
    if (bg.a === 0) {
      bg = paper;
    }
    return run.inverse ? [bg, fg] : [fg, bg];
  }

  /**
   * A row's runs as drawn: each at the column and over the cells the grid
   * gives it (vt100's own widths: an emoji or an ideograph covers two), its
   * colours resolved and its face chosen.
   */
  resolve(runs: TermRun[]): DrawnRun[] {
    return runs.map((run) => {
      const colours = TerminalApp.runColours(run, this.ink, this.paper);
      colours[0] = StationApp.legible(colours[0], colours[1], LEGIBLE);
      let face = "regular";
      if (run.bold && run.italic) {
        face = "bold_italic";
      } else if (run.bold) {
        face = "bold";
      } else if (run.italic) {
        face = "italic";
      }
      return { text: run.text, col: run.col, cells: run.cells, fg: colours[0], bg: colours[1], face, underline: run.underline };
    });
  }

  /**
   * Row `row` drawn from its runs: each run's text at its own column and
   * over its own cells, its background where it differs from the paper,
   * its face and its underline. A glyph wider than its cells (an emoji a
   * fallback face draws wide) overflows them without moving what follows.
   */
  private drawRow(row: number, runs: DrawnRun[]): void {
    const drawn = this.rowViews[row];
    this.rowRuns[row] = runs;
    drawn.textContent = "";
    let end = 0;
    for (const run of runs) {
      const span = document.createElement("span");
      span.textContent = run.text;
      span.style.width = `${run.cells * this.cellSize.x}px`;
      if (run.col > end) {
        span.style.marginLeft = `${(run.col - end) * this.cellSize.x}px`;
      }
      end = run.col + run.cells;
      span.style.color = run.fg.css();
      if (!run.bg.equals(this.paper)) {
        span.style.background = run.bg.css();
      }
      if (run.face === "bold" || run.face === "bold_italic") {
        span.style.fontWeight = "bold";
      }
      if (run.face === "italic" || run.face === "bold_italic") {
        span.style.fontStyle = "italic";
      }
      if (run.underline) {
        span.style.textDecoration = "underline";
      }
      drawn.appendChild(span);
    }
  }

  /**
   * Puts the cursor on its cell: filled while the terminal has the focus,
   * an outline while it does not, and hidden while the shell hides it.
   */
  private placeCursor(): void {
    const grid = this.grid;
    if (grid === null || this.cursorView === undefined) {
      return;
    }
    this.cursorView.hidden = !grid.cursorVisible();
    const at = grid.cursor();
    const s = this.cursorView.style;
    s.left = `${at.x * this.cellSize.x}px`;
    s.top = `${at.y * this.cellSize.y}px`;
    s.width = `${this.cellSize.x}px`;
    s.height = `${this.cellSize.y}px`;
    this.cursorFocused = this.view.ownerDocument.activeElement === this.view;
    this.cursorView.dataset.focused = String(this.cursorFocused);
  }

  // ---- Input ----

  /**
   * A key on the terminal: everything is the shell's, but F10 (the
   * computer's), the browser's own shortcuts with Cmd, and the paste keys,
   * which the browser turns into a paste.
   */
  private onKeyDown(e: KeyboardEvent): void {
    if (e.key === "F10" || e.metaKey) {
      return;
    }
    e.stopPropagation();
    if (this.readOnly || this.grid === null) {
      return;
    }
    // Ctrl-Shift-V, and Ctrl-V's Insert twin, paste: the browser says what.
    if ((e.ctrlKey && e.shiftKey && e.code === "KeyV") || (e.shiftKey && e.key === "Insert")) {
      return;
    }
    if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) {
      return;
    }
    e.preventDefault();
    this.onViewInput(termKeyOf(e));
  }

  /** A key the terminal reads (Godot's `gui_input` for a key). */
  onViewInput(event: TermKey): void {
    if (!event.pressed || this.readOnly || this.grid === null) {
      return;
    }
    if (event.ctrl === true && event.shift === true && TerminalApp.codeOf(event) === TERM_KEY.V) {
      void Promise.resolve(this.readClipboard(false)).then((t) => this.paste(t));
      return;
    }
    if (TerminalApp.isNulKey(event)) {
      this.sendBytes(new Uint8Array([0]));
      return;
    }
    const encoded = TerminalApp.encodeKey(event, this.grid.applicationCursor());
    if (encoded !== "") {
      this.send(encoded);
    }
  }

  /** The wheel: a notch scrolls WHEEL_LINES back or forward. */
  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.wheel += e.deltaMode === 0 ? e.deltaY : e.deltaY * 33;
    while (Math.abs(this.wheel) >= 100) {
      this.scrollLines(this.wheel < 0 ? WHEEL_LINES : -WHEEL_LINES);
      this.wheel -= Math.sign(this.wheel) * 100;
    }
  }

  /** Says that typing did not reach the shell; the line goes when the stream opens again. */
  private readonly notSent = (): void => {
    this.notSentShown += 1;
    this.showLine(NOT_SENT, "", null, UNSENT);
  };

  /**
   * Sends keystrokes to the shell, back on the live screen. The stream
   * decides what it can take: it holds what is typed while its connection
   * waits for the shell, and refuses the rest with `unsent`. Only a closed
   * stream is refused here.
   */
  send(text: string): void {
    if (this.readOnly || this.stream === null) {
      return;
    }
    if (this.stream.state === "closed") {
      this.notSent();
      return;
    }
    if (this.scrollback !== 0) {
      this.scrollLines(-this.scrollback);
    }
    this.stream.sendInput(text);
  }

  /** Sends raw bytes to the shell (a NUL), back on the live screen, as `send` does. */
  sendBytes(bytes: Uint8Array): void {
    if (this.readOnly || this.stream === null) {
      return;
    }
    if (this.stream.state === "closed") {
      this.notSent();
      return;
    }
    if (this.scrollback !== 0) {
      this.scrollLines(-this.scrollback);
    }
    this.stream.sendBytes(bytes);
  }

  /**
   * Pastes `text`: newlines as Enter, and wrapped in bracketed paste when
   * the shell asks for it. Every Esc inside a bracketed paste is taken out,
   * as kitty and foot do: taking out only the end marker lets a crafted
   * text rebuild one from the pieces round it.
   */
  paste(text: string): void {
    if (this.readOnly || text === "" || this.grid === null) {
      return;
    }
    let body = text.replaceAll("\r\n", "\r").replaceAll("\n", "\r");
    if (this.grid.bracketedPaste()) {
      body = PASTE_START + body.replaceAll("\u001b", "") + PASTE_END;
    }
    this.send(body);
  }

  /** Scrolls the view `lines` back into history (forward when negative), no further than the history the grid keeps. */
  scrollLines(lines: number): void {
    if (this.grid === null) {
      return;
    }
    this.grid.scrollback(Math.max(0, this.scrollback + lines));
    this.refresh();
  }

  /** Whether `event` is Ctrl-Space or Ctrl-@, which send NUL. */
  static isNulKey(event: TermKey): boolean {
    if (event.ctrl !== true) {
      return false;
    }
    const code = TerminalApp.codeOf(event);
    return code === TERM_KEY.SPACE || code === TERM_KEY.AT || (code === TERM_KEY.KEY_2 && event.shift === true);
  }

  private static codeOf(event: TermKey): number {
    return event.keycode !== TERM_KEY.NONE ? event.keycode : (event.physical ?? 0);
  }

  /**
   * What a key sends to the shell, as xterm encodes it; "" for a key that
   * sends nothing (a modifier alone). `applicationCursor` is the grid's
   * cursor-key mode: the arrows, Home and End then send SS3 sequences.
   */
  static encodeKey(event: TermKey, applicationCursor: boolean): string {
    const code = TerminalApp.codeOf(event);
    const ctrl = event.ctrl === true;
    const alt = event.alt === true;
    const shift = event.shift === true;
    const esc = "\u001b";
    // xterm's modifier parameter: 1, plus 1 for Shift, 2 for Alt, 4 for Ctrl.
    const modifier = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0);
    const cursorKeys: Record<number, string> = {
      [TERM_KEY.UP]: "A",
      [TERM_KEY.DOWN]: "B",
      [TERM_KEY.RIGHT]: "C",
      [TERM_KEY.LEFT]: "D",
      [TERM_KEY.HOME]: "H",
      [TERM_KEY.END]: "F",
    };
    if (cursorKeys[code] !== undefined) {
      if (modifier > 1) {
        return `${esc}[1;${modifier}${cursorKeys[code]}`;
      }
      return esc + (applicationCursor ? "O" : "[") + cursorKeys[code];
    }
    const functionKeys: Record<number, string> = { [TERM_KEY.F1]: "P", [TERM_KEY.F1 + 1]: "Q", [TERM_KEY.F1 + 2]: "R", [TERM_KEY.F1 + 3]: "S" };
    if (functionKeys[code] !== undefined) {
      return esc + (modifier > 1 ? `[1;${modifier}${functionKeys[code]}` : "O" + functionKeys[code]);
    }
    const tildeKeys: Record<number, number> = {
      [TERM_KEY.INSERT]: 2,
      [TERM_KEY.DELETE]: 3,
      [TERM_KEY.PAGEUP]: 5,
      [TERM_KEY.PAGEDOWN]: 6,
      [TERM_KEY.F1 + 4]: 15,
      [TERM_KEY.F1 + 5]: 17,
      [TERM_KEY.F1 + 6]: 18,
      [TERM_KEY.F1 + 7]: 19,
      [TERM_KEY.F1 + 8]: 20,
      [TERM_KEY.F1 + 9]: 21,
      [TERM_KEY.F1 + 10]: 23,
      [TERM_KEY.F1 + 11]: 24,
    };
    if (tildeKeys[code] !== undefined) {
      return `${esc}[${tildeKeys[code]}${modifier > 1 ? `;${modifier}` : ""}~`;
    }
    // Alt sends Esc first, as xterm's metaSendsEscape does.
    const prefix = alt ? esc : "";
    switch (code) {
      case TERM_KEY.ENTER:
      case TERM_KEY.KP_ENTER:
        return prefix + "\r";
      case TERM_KEY.BACKSPACE:
        return prefix + (ctrl ? "\b" : "\u007f");
      case TERM_KEY.TAB:
        return shift ? `${esc}[Z` : prefix + "\t";
      case TERM_KEY.ESCAPE:
        return prefix + esc;
      default:
        break;
    }
    if (ctrl) {
      if (code >= TERM_KEY.A && code <= TERM_KEY.Z) {
        return prefix + String.fromCharCode(code - TERM_KEY.A + 1);
      }
      const controlKeys: Record<number, string> = {
        [TERM_KEY.BRACKETLEFT]: esc,
        [TERM_KEY.BACKSLASH]: "\u001c",
        [TERM_KEY.BRACKETRIGHT]: "\u001d",
        [TERM_KEY.KEY_6]: "\u001e",
        [TERM_KEY.MINUS]: "\u001f",
      };
      if (controlKeys[code] !== undefined) {
        return prefix + controlKeys[code];
      }
    }
    const unicode = event.unicode ?? 0;
    if (unicode >= 0x20 && unicode !== 0x7f) {
      return prefix + String.fromCodePoint(unicode);
    }
    return "";
  }

  // ---- The real-shell notice ----

  /**
   * The first terminal opened while live in a run of the page says, on one
   * line, that it is a real shell on the station. Kept in memory only, so
   * every run warns again.
   */
  private showRealShellNotice(): void {
    if (this.readOnly || !this.source.LIVE || TerminalApp.realShellNoticeShown) {
      return;
    }
    TerminalApp.realShellNoticeShown = true;
    this.notice.textContent = REAL_SHELL.replace("%s", this.stationName());
    this.notice.hidden = false;
  }
}
