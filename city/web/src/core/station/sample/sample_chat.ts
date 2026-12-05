// Follows city/godot/core/station/sample/sample_chat.gd.
//
// Sample station's chat: a view onto the console session the source keeps
// (`SampleChatState`). Opening replays the session as the hub's socket does;
// the messages it sends are handled on a later frame, and only while it is
// open.

import { StationSource } from "../source";
import { ChatStream } from "../stream";
import { copy } from "../sample_source";
import type { SampleSource } from "../sample_source";
import type { SampleChatState } from "./sample_chat_state";

export class SampleChatStream extends ChatStream {
  constructor(
    private readonly source: SampleSource,
    private readonly sessionState: SampleChatState,
    private readonly stationId: string,
    /** Watch mode's stream (`watchChat`): an ended session is not one to attach to. */
    private readonly attachOnly = false,
  ) {
    super();
    this.sessionState.watch(this);
    this.source.after(0.0, () => this.open());
  }

  override prompt(text: string): void {
    this.later(() => this.sessionState.prompt(this, text));
  }

  override cancel(): void {
    this.later(() => this.sessionState.cancel());
  }

  override answer(requestSeq: number, optionId: string): void {
    this.later(() => this.sessionState.answer(this, requestSeq, optionId));
  }

  override setMode(mode: string): void {
    this.later(() => this.sessionState.setMode(this, mode));
  }

  override close(): void {
    this.setState("closed");
  }

  /** Sends a message to the session, as a socket would. */
  private later(message: () => void): void {
    this.source.after(0.0, () => {
      if (this.state === "open") {
        message();
      }
    });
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
    if (this.attachOnly && this.sessionState.session.status === "ended") {
      this.failed.emit(StationSource.makeError("not_found", StationSource.NO_SESSION));
      this.setState("closed");
      return;
    }
    this.setState("open");
    this.session.emit(copy(this.sessionState.session));
    for (const recorded of this.sessionState.events) {
      this.event.emit(copy(recorded));
    }
    this.replayDone.emit(this.sessionState.session.lastSeq);
  }
}
