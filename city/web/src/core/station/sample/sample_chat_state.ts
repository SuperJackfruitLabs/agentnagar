// Follows city/godot/core/station/sample/sample_chat_state.gd.
//
// Sample station's console session: the recorded session from chat.json and
// what happens to it. Like the hub's, it outlives the chats that watch it,
// so reopening the chat replays everything. The messages a chat sends
// (prompt, answer, cancel, set-mode) change it as the hub's service does
// (acp-sessions.ts at 9bc1997), writing the events the hub would write and
// playing the agent's recorded steps. Ending it (the DELETE route) closes
// its chats, and the next chat starts a new, empty session.

import type { Dict } from "../../gd";
import { MAX_GAP, copy, failure, forgetFreed, schedule, success, timestampOf } from "../sample_source";
import type { Outcome, StationClock } from "../sample_source";
import type { SampleChatStream } from "./sample_chat";

export class SampleChatState {
  /** The hub's own words for a refused console message. */
  static readonly SESSION_BUSY = "Session is busy — wait for the current turn to finish.";
  static readonly NO_PENDING_REQUEST = "No pending permission request.";
  static readonly INVALID_MESSAGE = "Invalid message.";

  static readonly MODES: readonly string[] = ["ask", "accept-edits", "full-auto"];
  /** Why the hub ends a session the player ends (station-acp.ts). */
  static readonly ENDED_FROM_CONSOLE = "Ended from the console.";

  /** How fast the recording plays; the source keeps it in step with its own. */
  speed = 1.0;

  /** The session's `AcpSessionRow`, as it stands now. */
  session: Dict;
  /** Every event in the session, in `seq` order. */
  events: Dict[] = [];

  /** The permission request waiting for an answer, or empty. */
  private waitingRequest: Dict = {};
  /** Bumped to stop a turn that is playing, when it is cancelled. */
  private turn = 0;
  private chats: SampleChatStream[] = [];
  /** The sessions ended so far, which a second end finds. */
  private endedIds: string[] = [];

  constructor(
    private readonly recording: Dict,
    private readonly clock: StationClock,
  ) {
    this.session = copy(recording.session);
    this.events = copy(recording.events);
    this.waitingRequest = SampleChatState.findWaitingRequest(this.events);
  }

  /** Sends the session's new events to `chat` from now on, while it is open. */
  watch(chat: SampleChatStream): void {
    forgetFreed(this.chats);
    this.chats.push(chat);
  }

  prompt(chat: SampleChatStream, text: string): void {
    if (text === "") {
      this.refuse(chat, SampleChatState.INVALID_MESSAGE);
      return;
    }
    if (this.session.status !== "idle") {
      this.refuse(chat, SampleChatState.SESSION_BUSY);
      return;
    }
    if (this.session.title === null) {
      this.session.title = Array.from(text).slice(0, 80).join("");
    }
    this.record("user-prompt", { text });
    this.record("state", { status: "working" });
    this.playTurn(this.recording.reply, 0, this.turn);
  }

  answer(chat: SampleChatStream, requestSeq: number, optionId: string): void {
    if (Object.keys(this.waitingRequest).length === 0 || this.waitingRequest.seq !== requestSeq) {
      this.refuse(chat, SampleChatState.NO_PENDING_REQUEST);
      return;
    }
    let kind = "";
    for (const option of this.waitingRequest.payload.options as Dict[]) {
      if (option.optionId === optionId) {
        kind = option.kind;
      }
    }
    this.waitingRequest = {};
    this.record("permission-answer", { requestSeq, optionId });
    this.record("state", { status: "working" });
    const continuation = kind.startsWith("allow") ? "allow" : "reject";
    this.playTurn(this.recording.continuations[continuation], 0, this.turn);
  }

  cancel(): void {
    if (!["working", "waiting"].includes(this.session.status)) {
      return;
    }
    this.turn += 1;
    if (Object.keys(this.waitingRequest).length > 0) {
      this.record("permission-answer", { requestSeq: this.waitingRequest.seq, cancelled: true });
      this.waitingRequest = {};
    }
    this.record("state", { status: "idle" });
  }

  setMode(chat: SampleChatStream, mode: string): void {
    if (!SampleChatState.MODES.includes(mode)) {
      this.refuse(chat, SampleChatState.INVALID_MESSAGE);
      return;
    }
    // The hub records the mode on the session and sends nothing.
    this.session.mode = mode;
  }

  /** Ends session `sessionId`, as the DELETE route does: [ok, body, status]. */
  endSession(sessionId: string): Outcome {
    if (this.endedIds.includes(sessionId)) {
      return success(null, 204);
    }
    if (sessionId !== this.session.id) {
      return failure("not_found", "Not Found", 404);
    }
    this.turn += 1;
    if (Object.keys(this.waitingRequest).length > 0) {
      this.record("permission-answer", { requestSeq: this.waitingRequest.seq, cancelled: true });
      this.waitingRequest = {};
    }
    this.session.endedReason = SampleChatState.ENDED_FROM_CONSOLE;
    this.record("state", { status: "ended", reason: SampleChatState.ENDED_FROM_CONSOLE });
    this.endedIds.push(sessionId);
    // The hub says bye and closes each socket.
    for (const chat of [...this.chats]) {
      chat.close();
    }
    return success(null, 204);
  }

  /**
   * Starts a new session in `mode`, after the last one ended: empty, idle,
   * and numbered from 1, as the hub creates one.
   */
  startNew(mode: string): void {
    const now = this.timestamp();
    this.session = {
      id: `acps_sample_${this.endedIds.length + 1}`,
      stationId: this.session.stationId,
      userId: this.session.userId,
      mode: SampleChatState.MODES.includes(mode) ? mode : "ask",
      status: "starting",
      endedReason: null,
      createdAt: now,
      lastEventAt: now,
      title: null,
      lastSeq: 0,
    };
    this.events = [];
    this.waitingRequest = {};
    this.record("state", { status: "idle" });
  }

  private static findWaitingRequest(recorded: Dict[]): Dict {
    let waiting: Dict = {};
    for (const event of recorded) {
      if (event.type === "permission-request" && !(event.payload.auto ?? false)) {
        waiting = event;
      } else if (event.type === "permission-answer" && Object.keys(waiting).length > 0 && event.payload.requestSeq === waiting.seq) {
        waiting = {};
      }
    }
    return waiting;
  }

  private timestamp(): string {
    return timestampOf(this.clock.now());
  }

  /**
   * Records a new event in the session and sends it to every open chat, as
   * the hub persists and fans one out.
   */
  private record(type: string, payload: Dict): void {
    const now = this.timestamp();
    const seq: number = this.session.lastSeq + 1;
    const event = { sessionId: this.session.id, seq, type, payload, createdAt: now };
    this.session.lastSeq = seq;
    this.session.lastEventAt = now;
    if (type === "state") {
      this.session.status = payload.status;
    }
    this.events.push(event);
    for (const chat of [...this.chats]) {
      if (chat.state === "open") {
        chat.event.emit(copy(event));
      }
    }
  }

  /**
   * An error for one chat only, outside the transcript: seq 0, never
   * recorded, as the hub answers a message it refuses.
   */
  private refuse(chat: SampleChatStream, message: string): void {
    if (chat.state !== "open") {
      return;
    }
    chat.event.emit({
      sessionId: this.session.id,
      seq: 0,
      type: "error",
      payload: { message },
      createdAt: this.timestamp(),
    });
  }

  /** Plays the agent's recorded steps from `index`, unless the turn they belong to has been cancelled. */
  private playTurn(steps: Dict[], index: number, turn: number): void {
    if (index >= steps.length) {
      return;
    }
    const step = steps[index] as Dict;
    schedule(this.clock, this.speed, Math.min(step.after, MAX_GAP), () => {
      if (turn !== this.turn) {
        return;
      }
      this.record(step.type, copy(step.payload));
      this.playTurn(steps, index + 1, turn);
    });
  }
}
