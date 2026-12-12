// Follows city/godot/core/station/stream.gd.
//
// A stream from a station or a board: the log tail, the terminal, the
// agent's chat or the board's push channel. A `StationSource` opens one and
// the app that asked holds it, listens to its signals and closes it when it
// is done. Every kind shares the connection's state and its failure; each
// kind below adds what it carries.
//
// A stream starts `connecting`. It never emits inside the call that opened
// it, so the app can connect its signals first, as it must for a live one.
//
// `Signal` stands in for Godot's signals, which every station class uses:
// GDScript gives them for free, so this file holds the one copy.

import type { Dict } from "../gd";

/**
 * A Godot signal: listeners connected in order, each called with what is
 * emitted. A listener connected or disconnected while one is being called
 * takes effect from the next emission, as in Godot.
 */
export class Signal<A extends unknown[] = []> {
  private listeners: ((...args: A) => void)[] = [];

  connect(listener: (...args: A) => void): void {
    this.listeners.push(listener);
  }

  disconnect(listener: (...args: A) => void): void {
    const at = this.listeners.indexOf(listener);
    if (at >= 0) {
      this.listeners.splice(at, 1);
    }
  }

  isConnected(listener: (...args: A) => void): boolean {
    return this.listeners.includes(listener);
  }

  /** How many listeners are connected. */
  connectionCount(): number {
    return this.listeners.length;
  }

  emit(...args: A): void {
    for (const listener of [...this.listeners]) {
      listener(...args);
    }
  }
}

/** A connection's state: see `StationStream.stateChanged`. */
export type StreamState = "connecting" | "open" | "offline" | "closed";

/** A normalised error, as `StationSource.makeError` builds one. */
export interface StationError {
  kind: string;
  message: string;
}

export abstract class StationStream {
  /**
   * The connection's state changed: `connecting`, `open`, `offline` (lost,
   * and trying again) or `closed` (for good).
   */
  readonly stateChanged = new Signal<[state: StreamState]>();

  /**
   * The stream could not open or was refused. `reason` is a normalised
   * error, `{kind, message}`, as `StationSource.makeError` builds.
   */
  readonly failed = new Signal<[reason: StationError]>();

  /**
   * Something the player sent could not be sent or kept (the connection is
   * down, or too much already waits), so it was dropped; the app says so.
   * Emitted inside the call that sent it.
   */
  readonly unsent = new Signal();

  static readonly STATES: readonly StreamState[] = ["connecting", "open", "offline", "closed"];

  /** The connection's current state; see `stateChanged`. */
  state: StreamState = "connecting";

  /** Stops the stream for good. No signal but `stateChanged("closed")` is emitted after it. */
  abstract close(): void;

  /** Moves to `next` and says so, once. */
  protected setState(next: StreamState): void {
    if (next === this.state) {
      return;
    }
    this.state = next;
    this.stateChanged.emit(next);
  }
}

/**
 * The station's log tail (AgentPod's SSE route), a line at a time. The node
 * starts every tail with its last lines, so after a reconnection (`offline`,
 * then `open` again) the tail repeats lines it already sent; an app starts
 * its view afresh on each `open`.
 */
export abstract class LogsStream extends StationStream {
  /** One log line, without its newline. */
  readonly line = new Signal<[text: string]>();
}

/**
 * The station's shell (AgentPod's terminal WebSocket). Its output is raw
 * terminal bytes, for `TermGrid.feed`.
 */
export abstract class TerminalStream extends StationStream {
  /** Output from the shell, as the bytes it wrote. */
  readonly data = new Signal<[bytes: Uint8Array]>();
  /** The shell ended; the stream closes after this. */
  readonly exited = new Signal();

  /** Sends keystrokes, already encoded as the terminal expects. */
  abstract sendInput(text: string): void;

  /**
   * Sends keystrokes as raw bytes, for what a string cannot carry in Godot:
   * NUL (Ctrl-Space). A live source sends it in the same `input` frame,
   * escaped in its JSON (`\u0000`). False when they cannot be sent, and
   * `unsent` says so: the terminal protocol carries text, so bytes that are
   * not UTF-8 (apart from their NULs) are refused, as is anything a live
   * source cannot send or hold.
   */
  abstract sendBytes(bytes: Uint8Array): boolean;

  /** Tells the shell its window's size in cells. */
  abstract sendResize(cols: number, rows: number): void;
}

/**
 * The agent's console session (AgentPod's ACP session WebSocket, §5a). On
 * opening it replays the session: `session`, then every `event` in `seq`
 * order, then `replayDone`, then live events.
 */
export abstract class ChatStream extends StationStream {
  /**
   * An `AcpEvent`: `{sessionId, seq, type, payload, createdAt}`. An event
   * whose `seq` is 0 is outside the transcript (a refused message).
   */
  readonly event = new Signal<[acpEvent: Dict]>();
  /** The session's `AcpSessionRow`. */
  readonly session = new Signal<[row: Dict]>();
  /** The replay has caught up; `lastSeq` is the last event it sent. */
  readonly replayDone = new Signal<[lastSeq: number]>();

  /** Asks the agent something. */
  abstract prompt(text: string): void;

  /** Stops the agent's turn, answering any waiting request as cancelled. */
  abstract cancel(): void;

  /** Answers the permission request whose event had `requestSeq`. */
  abstract answer(requestSeq: number, optionId: string): void;

  /** Switches the session to `ask`, `accept-edits` or `full-auto`. */
  abstract setMode(mode: string): void;
}

/**
 * A Superpipeline board's push channel. It opens with the whole board, then
 * sends each change; nothing is ever sent the other way.
 */
export abstract class BoardStream extends StationStream {
  /** The whole board: a `BoardSnapshot`. */
  readonly snapshot = new Signal<[boardState: Dict]>();
  /** One change: `{seq, type, payload, ts}`. */
  readonly boardEvent = new Signal<[change: Dict]>();
}
