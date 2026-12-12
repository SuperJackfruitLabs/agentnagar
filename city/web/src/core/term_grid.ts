// The station computer's terminal grid for the page: the `TermGrid` class
// the Godot client gets from its extension (city/crates/city-godot/src/lib.rs),
// with the same methods, over the world module's `city_term_*` exports
// (city/crates/city-web/README.md). This file follows no GDScript file:
// `TermGrid` is written in Rust, and the parsing is
// city/crates/city-client/src/term.rs's in both clients, so the same bytes
// give the same cells. It reaches the module only through `CityModule.call`
// and `take` (core/city_world.ts).

import type { CityModule } from "./city_world";

/** Godot's `Vector2i`: columns or a column across, then rows or a row down. */
export interface Vector2i {
  x: number;
  y: number;
}

/**
 * A colour as `Color.from_rgba8` takes it: red, green, blue and alpha, each
 * 0 to 255. The terminal's default colour is `[0, 0, 0, 0]`, which Godot
 * gives as `Color(0, 0, 0, 0)`, so the style's own colour applies.
 */
export type Rgba8 = readonly [number, number, number, number];

/**
 * One run of cells sharing a style, as `TermGrid.row_runs` gives each:
 * `col` is its first cell's column and `cells` how many columns it covers,
 * by the grid's own widths (a wide character covers two; a combining mark
 * shares its base's cell). A cell holding anything but one printable ASCII
 * character is a run of its own. Draw from these, never by measuring text.
 */
export interface TermRun {
  text: string;
  col: number;
  cells: number;
  fg: Rgba8;
  bg: Rgba8;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
}

/**
 * A terminal grid. As in Godot it has no grid until `setup`: before it,
 * feeding does nothing and every reading is empty, zero or false.
 */
export class TermGrid {
  private handle: number;

  constructor(private readonly module: CityModule) {
    this.handle = module.wasm.city_term_new();
  }

  /** Frees the grid in the module; it reads as never set up afterwards. */
  free(): void {
    if (this.handle !== 0) {
      this.module.wasm.city_term_free(this.handle);
      this.handle = 0;
    }
  }

  /**
   * Starts a fresh terminal of `cols` by `rows`, discarding any prior
   * content. Out-of-range sizes are clamped: columns to at least one, rows
   * to at least two, neither above 65,535.
   */
  setup(cols: number, rows: number): void {
    this.module.wasm.city_term_setup(this.handle, toI32(cols), toI32(rows));
  }

  /** Feeds terminal output, raw bytes (not necessarily UTF-8). */
  feed(bytes: Uint8Array): void {
    this.module.call(this.module.wasm.city_term_feed as never, this.handle, bytes);
  }

  /** Resizes the terminal in place, keeping its content; clamped as `setup` is. */
  resize(cols: number, rows: number): void {
    this.module.wasm.city_term_resize(this.handle, toI32(cols), toI32(rows));
  }

  /** The terminal's size: `x` columns, `y` rows. */
  size(): Vector2i {
    return this.pair(this.module.wasm.city_term_size(this.handle));
  }

  /** The rows changed since the last call, which this clears. */
  changedRows(): number[] {
    return Array.from(this.ints(this.module.wasm.city_term_changed_rows(this.handle)));
  }

  /**
   * Runs of equal style across `row`, left to right; none for a negative
   * row or one at or past the grid's row count.
   */
  rowRuns(row: number): TermRun[] {
    const runs: unknown = JSON.parse(this.module.takeString(this.module.wasm.city_term_row_runs(this.handle, toI32(row))));
    return Array.isArray(runs) ? (runs as TermRun[]) : [];
  }

  /** The cursor's position: `x` its column, `y` its row. */
  cursor(): Vector2i {
    return this.pair(this.module.wasm.city_term_cursor(this.handle));
  }

  /** Whether the cursor is drawn at all: hidden by DECTCEM, or while scrolled back. */
  cursorVisible(): boolean {
    return this.module.wasm.city_term_cursor_visible(this.handle) === 1;
  }

  /** Whether the alternate screen buffer is active. */
  alternateScreen(): boolean {
    return this.module.wasm.city_term_alternate_screen(this.handle) === 1;
  }

  /**
   * Whether the arrow keys are sent as application (`SS3`) sequences rather
   * than the normal (`CSI`) ones (DECCKM). Key encoding is the app's.
   */
  applicationCursor(): boolean {
    return this.module.wasm.city_term_application_cursor(this.handle) === 1;
  }

  /** Whether pasted text is wrapped in bracketed-paste markers. */
  bracketedPaste(): boolean {
    return this.module.wasm.city_term_bracketed_paste(this.handle) === 1;
  }

  /** The window title an OSC sequence set. */
  title(): string {
    if (this.handle === 0) {
      return "";
    }
    return this.module.takeString(this.module.wasm.city_term_title(this.handle));
  }

  /** Sets the scrollback view offset: 0 is the live screen; a negative one counts as 0. */
  scrollback(lines: number): void {
    this.module.wasm.city_term_scrollback(this.handle, toI32(lines));
  }

  /**
   * How far back the view is, in lines, 0 being the live screen: the last
   * `scrollback` as clamped to the history there is, moved on as new output
   * scrolls more lines into it.
   */
  scrollbackOffset(): number {
    return Math.max(0, this.module.wasm.city_term_scrollback_offset(this.handle));
  }

  private ints(ptr: number): Int32Array {
    const bytes = this.module.take(ptr);
    return new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  }

  private pair(ptr: number): Vector2i {
    const v = this.ints(ptr);
    return v.length === 2 ? { x: v[0] as number, y: v[1] as number } : { x: 0, y: 0 };
  }
}

/** A GDScript `int` as the `i32` the extension takes: whole, and held to its range. */
function toI32(value: number): number {
  if (Number.isNaN(value)) {
    return 0;
  }
  return Math.max(-2147483648, Math.min(2147483647, Math.trunc(value)));
}
