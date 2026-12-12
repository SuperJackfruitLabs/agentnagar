// Follows city/godot/core/station/source.gd.
//
// Where the station computer's apps get a station and its work from. Two
// sources implement it in Godot: `SampleSource` plays the bundled recording,
// and the live source asks AgentPod's hub and Superpipeline as the player.
// Both answer with the protocols' own shapes, field for field, so an app
// never asks which source it has. The web client has the sample alone (the
// design's section 2, third allowed difference: live mode's sign-in is
// desktop only); this interface is kept whole so a live source could be
// added later.
//
// Every call answers later, never inside the call: calls return an ID and
// answer through `result`, and streams through their own signals. Bodies are
// the routes' bodies, parsed from JSON. A failure's body is a normalised
// error, `{kind, message}` (see `makeError`).

import type { Dict } from "../gd";
import { Signal } from "./stream";
import type { BoardStream, ChatStream, LogsStream, StationError, TerminalStream } from "./stream";

/**
 * What the station computer's "Connect your AgentPod" says where sign-in is
 * not offered (computer_screen.gd's `DESKTOP_ONLY_NOTE`, shown on the web and
 * on phones). The web client has no live mode, so its screens say this.
 */
export const DESKTOP_ONLY_NOTE = "Sign-in needs the desktop app for now.";

export abstract class StationSource {
  /**
   * The stations the player can open: `FleetAgent` dictionaries. Emitted
   * after `listStations` succeeds, just before its `result`.
   */
  readonly stations = new Signal<[list: Dict[]]>();

  /**
   * The answer to one call. `ok` says whether it succeeded; `body` is the
   * route's body when it did and an error, `{kind, message}`, when it did
   * not; `status` is the HTTP status the route answered with.
   */
  readonly result = new Signal<[callId: number, ok: boolean, body: any, status: number]>();

  /**
   * What a failure can be, whatever the route: the sign-in was refused, the
   * player may not see this, the station's node is unreachable, it does not
   * exist, it conflicts with the current state (a full stage, a settled
   * gate), or anything else.
   */
  static readonly ERROR_KINDS: readonly string[] = ["signed_out", "no_access", "offline", "not_found", "conflict", "failed"];

  /** What `watchChat` fails with when the station has no session to watch. */
  static readonly NO_SESSION = "No session";

  /**
   * How many network objects any source has made, through
   * `newNetworkObject`. Tests read it to show that a path made none.
   */
  static networkObjectsCreated = 0;

  /**
   * Told where each connection goes, "host:port", as it is made (see
   * `noteDestination`); tests set it to check where the station computer
   * connects. Unset in play, where nothing is noted.
   */
  static connecting: ((destination: string) => void) | null = null;

  private nextCallId = 0;

  /**
   * Makes a network object. Every one a source makes goes through here, and
   * is counted, so a test can check that the sample makes none. Godot makes
   * the object by its class name; here the caller passes what makes it.
   */
  static newNetworkObject<T>(make: () => T): T {
    StationSource.networkObjectsCreated += 1;
    return make();
  }

  /** Notes a connection's destination for `connecting`, when set. */
  static noteDestination(host: string, port: number): void {
    StationSource.connecting?.(`${host}:${port}`);
  }

  /**
   * A normalised error. `kind` is one of ERROR_KINDS; `message` is one line
   * for the player and never a response body.
   */
  static makeError(kind: string, message: string): StationError {
    if (!StationSource.ERROR_KINDS.includes(kind)) {
      throw new Error("an unknown error kind");
    }
    return { kind, message };
  }

  /**
   * Parses a route's JSON body, or null when it is not JSON. Godot reads
   * every JSON number as a float and this makes the whole ones ints there; a
   * JavaScript number is one kind already, so `1.0` and `1` are the same.
   */
  static parseJson(text: string): any {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  /**
   * Whether `bytes` is text: valid UTF-8 with no NUL, as the node decides
   * between sending text and base64. Checked by hand, as in Godot.
   */
  static isUtf8(bytes: Uint8Array): boolean {
    let i = 0;
    while (i < bytes.length) {
      const lead = bytes[i] as number;
      let extra = 0;
      if (lead === 0) {
        return false;
      } else if (lead < 0x80) {
        extra = 0;
      } else if (lead >= 0xc2 && lead <= 0xdf) {
        extra = 1;
      } else if (lead >= 0xe0 && lead <= 0xef) {
        extra = 2;
      } else if (lead >= 0xf0 && lead <= 0xf4) {
        extra = 3;
      } else {
        return false;
      }
      if (i + extra >= bytes.length && extra > 0) {
        return false;
      }
      for (let k = 1; k <= extra; k++) {
        if (((bytes[i + k] as number) & 0xc0) !== 0x80) {
          return false;
        }
      }
      i += extra + 1;
    }
    return true;
  }

  /** Whether this source reaches a real station. The station computer shows "Live" and asks before real operations when it does. */
  get LIVE(): boolean {
    return this.isLive();
  }

  /** "Sample" or "Live", for the bezel's badge. */
  label(): string {
    return this.LIVE ? "Live" : "Sample";
  }

  /** Whether this source is live; see `LIVE`. */
  protected abstract isLive(): boolean;

  /** A new call's ID, unique within this source. */
  protected newCallId(): number {
    this.nextCallId += 1;
    return this.nextCallId;
  }

  // --- Stations (AgentPod) ---

  /** Lists the player's stations, `GET /api/fleet/agents`. The body is `{stats, agents}`, and `stations` carries the agents. */
  abstract listStations(): number;

  /** The station's `StationHealth`. */
  abstract health(stationId: string): number;

  /** The `FsEntry[]` listing of `path`, relative to the station's workspace. */
  abstract files(stationId: string, path: string): number;

  /**
   * Reads one file. The body is `{text, truncated}` for text and
   * `{bytes, truncated}` for anything else. `maxBytes` of 0 or less keeps
   * the node's own limit.
   */
  abstract file(stationId: string, path: string, maxBytes: number): number;

  /** Starts, stops or restarts the station's agent (`start`, `stop`, `restart`). The body is the `StationHealth` after it. */
  abstract lifecycle(stationId: string, action: string): number;

  /** The workspace's `ChangesetStatus` against `base`, or the default base when `base` is empty. */
  abstract changesetStatus(stationId: string, base: string): number;

  /** The `ChangesetDiff` of one side (`uncommitted` or `committed`), of one file when `path` is not empty. */
  abstract changesetDiff(stationId: string, side: string, path: string): number;

  /** Opens the station's log tail. */
  abstract openLogs(stationId: string): LogsStream;

  /** Opens the station's shell. */
  abstract openTerminal(stationId: string): TerminalStream;

  /**
   * Opens the agent's console session: the player's open one when there is
   * one, else a new one in `mode`; always a new one with `newSession` (the
   * Chat app's "New session", after ending the one open).
   */
  abstract openChat(stationId: string, mode: string, newSession?: boolean): ChatStream;

  /**
   * Attaches to the agent's console session without ever starting one, for
   * watch mode: the newest of the station's sessions that has not ended.
   * With none, the stream fails with `not_found` ("No session") and closes.
   */
  abstract watchChat(stationId: string): ChatStream;

  /**
   * Ends a console session for good, as `DELETE /api/acp/sessions/:id` does:
   * a waiting permission request is answered as cancelled, the session's
   * `state` becomes `ended`, and its chats close. The body is empty. Ending
   * one already ended succeeds. The next `openChat` then opens a new one.
   */
  abstract endChat(sessionId: string): number;

  // --- Work (Superpipeline) ---

  /** The player's boards, `{boards: [{id, name}]}`. */
  abstract boards(): number;

  /** Opens a board's push channel, which starts with its snapshot. */
  abstract board(boardId: string): BoardStream;

  /** The workspace's agents, `{agents: [...]}`. */
  abstract agents(): number;

  /**
   * Whether the player may see `stationId`, as far as this source knows
   * without asking. A source with no stations of the player's own (the
   * sample) has nothing to hide.
   */
  maySee(_stationId: string): boolean {
    return true;
  }

  /**
   * The Superpipeline agent that works at `stationId` when the source
   * already knows it, else "". No route links a station to its agent, so the
   * Work app asks the player; a source with its own link (the sample's is
   * built in) answers here and spares the question.
   */
  builtInAgentLink(_stationId: string): string {
    return "";
  }

  /** A card's history, `{activities, handoff, gates}`. */
  abstract cardActivities(boardId: string, cardId: string): number;

  /** Moves a card to another stage. The body is `{card}`. */
  abstract moveCard(boardId: string, cardId: string, toStage: string): number;

  /** Resolves a gate: `approve`, `request_changes` or `reject`, with an optional comment. The body is `{card}`. */
  abstract resolveGate(boardId: string, gateId: string, decision: string, comment: string): number;

  /** Answers an agent's question with one of its options, some text, or both; an empty one is left out. The body is `{card, elicitation}`. */
  abstract answer(boardId: string, elicitationId: string, option: string, text: string): number;
}
