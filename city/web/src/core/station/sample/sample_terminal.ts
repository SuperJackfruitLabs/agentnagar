// Follows city/godot/core/station/sample/sample_terminal.gd.
//
// Sample station's terminal: plays the recording's opening, then a command
// each time Enter is pressed, looping back to the first after the last.
// Typing is echoed and Backspace rubs out, as a shell's line editor would;
// input that arrives while a command plays waits until it has finished.
// Ctrl-D on an empty line logs out.

import { StationSource } from "../source";
import { TerminalStream } from "../stream";
import { MAX_GAP } from "../sample_source";
import type { SampleSource } from "../sample_source";

/** One output event: the gap before it in recorded seconds, and its text. */
export type CastEvent = [gap: number, text: string];
/** The events one Enter plays (or, first, the opening). */
export type CastSegment = CastEvent[];

const utf8 = new TextEncoder();

/**
 * Reads an asciicast v2 recording into segments: the output before the
 * first marker, which opens the terminal, then one per marker, the command
 * the next Enter plays. Each segment is a list of [gap, text], the gap in
 * recorded seconds and cut to MAX_GAP.
 */
export function readCast(cast: string): CastSegment[] {
  const segments: CastSegment[] = [[]];
  let last = 0.0;
  const lines = cast.split("\n").filter((l) => l !== "");
  for (let i = 1; i < lines.length; i++) {
    const event = JSON.parse(lines[i] as string) as [number, string, string];
    const at = Number(event[0]);
    const gap = Math.min(at - last, MAX_GAP);
    last = at;
    if (event[1] === "m") {
      segments.push([]);
    } else if (event[1] === "o") {
      // A segment's first gap counts from its marker, not from the end of
      // the one before, which waited for Enter.
      (segments[segments.length - 1] as CastSegment).push([gap, event[2]]);
    }
  }
  return segments;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export class SampleTerminalStream extends TerminalStream {
  static readonly readCast = readCast;

  /** The window's size in cells, as last sent; the recording is 80×24 whatever it is. */
  columns = 80;
  rows = 24;

  private nextCommand = 1;
  private playing = true;
  /** What the player has typed on the prompt's line. */
  private typed = "";
  /** Input not yet handled, because a command was playing. */
  private pending = "";

  constructor(
    private readonly source: SampleSource,
    private readonly stationId: string,
  ) {
    super();
    this.source.after(0.0, () => this.open());
  }

  override sendInput(text: string): void {
    if (this.state === "closed") {
      return;
    }
    this.pending += text;
    this.source.after(0.0, () => this.handleInput());
  }

  /** The recording has no use for a NUL, the only thing sent this way. */
  override sendBytes(_bytes: Uint8Array): boolean {
    return true;
  }

  override sendResize(cols: number, rows: number): void {
    this.columns = cols;
    this.rows = rows;
  }

  override close(): void {
    this.setState("closed");
  }

  private open(): void {
    if (this.state === "closed") {
      return;
    }
    if (!this.source.hasStation(this.stationId)) {
      this.failed.emit(StationSource.makeError("not_found", "Not Found"));
      this.setState("closed");
      return;
    }
    this.setState("open");
    this.play(this.source.terminalSegments[0] as CastSegment);
  }

  private play(segment: CastSegment): void {
    this.playing = true;
    if (segment.length === 0) {
      this.finish();
      return;
    }
    this.source.after((segment[0] as CastEvent)[0], () => this.step(segment, 0));
  }

  /**
   * Sends the event at `index`, with any that follow too closely to be worth
   * a frame of their own, then waits for the next.
   */
  private step(segment: CastSegment, index: number): void {
    if (this.state === "closed") {
      return;
    }
    let bytes: Uint8Array = utf8.encode((segment[index] as CastEvent)[1]);
    index += 1;
    while (index < segment.length && (segment[index] as CastEvent)[0] / Math.max(this.source.speed, 0.001) < 0.001) {
      bytes = concat(bytes, utf8.encode((segment[index] as CastEvent)[1]));
      index += 1;
    }
    this.data.emit(bytes);
    if (index < segment.length) {
      const next = index;
      this.source.after((segment[next] as CastEvent)[0], () => this.step(segment, next));
    } else {
      this.finish();
    }
  }

  private finish(): void {
    this.playing = false;
    this.handleInput();
  }

  private handleInput(): void {
    if (this.state === "closed" || this.playing) {
      return;
    }
    let echo = "";
    while (this.pending !== "") {
      // One character at a time, as GDScript indexes a String.
      const key = String.fromCodePoint(this.pending.codePointAt(0) as number);
      this.pending = this.pending.slice(key.length);
      if (key === "\r" || key === "\n") {
        // The recorded command replaces whatever was typed.
        echo += "\b \b".repeat(Array.from(this.typed).length);
        this.typed = "";
        if (echo !== "") {
          this.data.emit(utf8.encode(echo));
        }
        const segments = this.source.terminalSegments;
        const segment = segments[this.nextCommand] as CastSegment;
        this.nextCommand = this.nextCommand + 1 < segments.length ? this.nextCommand + 1 : 1;
        this.play(segment);
        return;
      } else if (key === "\u007f" || key === "\b") {
        if (this.typed !== "") {
          this.typed = Array.from(this.typed).slice(0, -1).join("");
          echo += "\b \b";
        }
      } else if (key === "\u0004") {
        if (this.typed === "") {
          this.data.emit(utf8.encode(echo + "logout\r\n"));
          this.exited.emit();
          this.setState("closed");
          return;
        }
      } else if (key === "\u001b") {
        this.skipEscape();
      } else if ((key.codePointAt(0) as number) >= 0x20) {
        this.typed += key;
        echo += key;
      }
    }
    if (echo !== "") {
      this.data.emit(utf8.encode(echo));
    }
  }

  /** Drops the rest of an escape sequence (an arrow, a function key), which the recording has no use for. */
  private skipEscape(): void {
    if (this.pending === "" || !["[", "O"].includes(this.pending[0] as string)) {
      return;
    }
    let i = 1;
    while (i < this.pending.length && !(this.pending.charCodeAt(i) >= 0x40 && this.pending.charCodeAt(i) <= 0x7e)) {
      i += 1;
    }
    this.pending = this.pending.slice(i + 1);
  }
}
