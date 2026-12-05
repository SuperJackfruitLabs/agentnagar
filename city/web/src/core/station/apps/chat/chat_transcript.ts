// Follows city/godot/core/station/apps/chat/chat_transcript.gd.
//
// The Chat app's record of a console session: its events in `seq` order,
// each once, and the permission answers the hub recorded. It draws nothing;
// `ChatRows` draws what it holds.
//
// A refusal (an event with `seq` 0, outside the hub's order) is kept where
// it arrived, after whatever was newest then, so drawing the transcript
// again puts it back in the same place.

import type { Dict } from "../../../gd";

/**
 * What taking an event did: nothing (a repeat), added it at the end (the
 * newest, or a refusal), or put it before newer ones (a late event, after
 * which the transcript is drawn again).
 */
export enum Taken {
  REPEAT,
  NEWEST,
  NOTICE,
  LATE,
}

/** GDScript's `int()` of a value read with `.get(key, 0)`. */
function int(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

export class ChatTranscript {
  static readonly Taken = Taken;

  /** Every event, in the order shown. */
  events: Dict[] = [];
  /** Each answered permission request's `permission-answer` payload, by the request's seq. */
  answers = new Map<number, Dict>();

  /** The seqs taken. */
  private seen = new Set<number>();
  private newest = 0;

  /** Takes one event, once; see `Taken`. */
  take(acpEvent: Dict): Taken {
    const seq = int(acpEvent.seq);
    if (seq === 0) {
      this.events.push(acpEvent);
      return Taken.NOTICE;
    }
    if (this.seen.has(seq)) {
      return Taken.REPEAT;
    }
    this.seen.add(seq);
    if (String(acpEvent.type ?? "") === "permission-answer") {
      const payload: unknown = acpEvent.payload;
      if (payload !== null && typeof payload === "object" && !Array.isArray(payload)) {
        this.answers.set(int((payload as Dict).requestSeq), payload as Dict);
      }
    }
    if (seq > this.newest) {
      this.newest = seq;
      this.events.push(acpEvent);
      return Taken.NEWEST;
    }
    let at = this.events.length;
    for (let i = 0; i < this.events.length; i++) {
      if (int((this.events[i] as Dict).seq) > seq) {
        at = i;
        break;
      }
    }
    this.events.splice(at, 0, acpEvent);
    return Taken.LATE;
  }

  /** The answer recorded for the request at `requestSeq`, or null. */
  answerTo(requestSeq: number): Dict | null {
    return this.answers.get(requestSeq) ?? null;
  }

  clear(): void {
    this.events.length = 0;
    this.answers.clear();
    this.seen.clear();
    this.newest = 0;
  }
}
