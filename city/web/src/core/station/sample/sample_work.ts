// Follows city/godot/core/station/sample/sample_work.gd.
//
// Sample station's Superpipeline: the recorded boards, agents and card
// histories from work.json, and the changes a player makes to them.
// `SampleSource` answers its Work calls through this, one call a method:
// each returns [ok, body, status] and makes its change as Superpipeline's
// board does (board-do.ts at d53992f), announcing it on the board's open
// streams.

import type { Dict } from "../../gd";
import { MAX_GAP, PLAYER, copy, failure, forgetFreed, schedule, success, timestampOf } from "../sample_source";
import type { Outcome, StationClock } from "../sample_source";
import type { SampleBoardStream } from "./sample_board";

export class SampleWork {
  static readonly GATE_DECISIONS: readonly string[] = ["approve", "request_changes", "reject"];

  /** How fast the recording plays; the source keeps it in step with its own. */
  speed = 1.0;

  private streams: SampleBoardStream[] = [];

  constructor(
    private readonly work: Dict,
    private readonly clock: StationClock,
  ) {}

  /** The Superpipeline agent that works at `stationId`, or "". */
  agentLink(stationId: string): string {
    return this.work.station_links[stationId] ?? "";
  }

  hasBoard(boardId: string): boolean {
    return Object.hasOwn(this.work.snapshots, boardId);
  }

  /** A copy of the board's snapshot as it stands now. */
  snapshot(boardId: string): Dict {
    return copy(this.snapshotOf(boardId));
  }

  /** Sends the board's changes to `stream` from now on, while it is open. */
  watch(stream: SampleBoardStream): void {
    forgetFreed(this.streams);
    this.streams.push(stream);
  }

  boards(): Outcome {
    return success(copy(this.work.boards));
  }

  agents(): Outcome {
    return success(copy(this.work.agents));
  }

  cardActivities(boardId: string, cardId: string): Outcome {
    if (!this.hasBoard(boardId)) {
      return this.noBoard();
    }
    const history: Dict | undefined = this.work.activities[boardId][cardId];
    if (history === undefined || history === null) {
      return failure("not_found", "card not found: " + cardId, 404);
    }
    const gates = (this.snapshotOf(boardId).gates as Dict[]).filter((g) => g.cardId === cardId);
    return success({
      activities: copy(history.activities),
      handoff: copy(history.handoff),
      gates: copy(gates),
    });
  }

  moveCard(boardId: string, cardId: string, toStage: string): Outcome {
    if (!this.hasBoard(boardId)) {
      return this.noBoard();
    }
    const state = this.snapshotOf(boardId);
    const card = SampleWork.find(state.cards, cardId);
    if (Object.keys(card).length === 0) {
      return failure("not_found", "card not found: " + cardId, 404);
    }
    const target = SampleWork.findStage(state, toStage);
    if (Object.keys(target).length === 0) {
      return failure("failed", "unknown stage: " + toStage, 400);
    }
    if (toStage === card.currentStageKey) {
      return success({ card: copy(card) });
    }
    const held = (state.cards as Dict[]).filter((c) => c.currentStageKey === toStage).length;
    if (Object.hasOwn(target, "wipLimit") && held >= target.wipLimit) {
      return failure("conflict", `WIP limit reached for stage "${toStage}" (limit ${Math.trunc(target.wipLimit)})`, 409);
    }
    // As the board does: a person's move re-queues the card and retires
    // whatever it was waiting on.
    const now = this.timestamp();
    for (const gate of state.gates as Dict[]) {
      if (gate.cardId === cardId && gate.status === "pending") {
        gate.status = "cancelled";
        gate.resolvedAt = now;
      }
    }
    for (const question of state.elicitations as Dict[]) {
      if (question.cardId === cardId && question.status === "pending") {
        question.status = "cancelled";
      }
    }
    const from: string = card.currentStageKey;
    card.currentStageKey = toStage;
    card.state = "submitted";
    card.delegateAgentId = null;
    card.queuedBy = PLAYER;
    card.updatedAt = now;
    this.boardEvent(boardId, "card.moved", { cardId, from, to: toStage, by: PLAYER });
    return success({ card: copy(card) });
  }

  resolveGate(boardId: string, gateId: string, decision: string, comment: string): Outcome {
    if (!this.hasBoard(boardId)) {
      return this.noBoard();
    }
    if (!SampleWork.GATE_DECISIONS.includes(decision)) {
      return failure("failed", "Unknown decision.", 400);
    }
    const state = this.snapshotOf(boardId);
    const gate = SampleWork.find(state.gates, gateId);
    if (Object.keys(gate).length === 0) {
      return failure("not_found", "gate not found: " + gateId, 404);
    }
    if (gate.status !== "pending") {
      return failure("conflict", "gate is already resolved", 409);
    }
    const now = this.timestamp();
    gate.status = "resolved";
    gate.decision = decision;
    gate.comment = comment === "" ? null : comment;
    gate.decidedBy = PLAYER;
    gate.resolvedAt = now;
    const card = SampleWork.find(state.cards, gate.cardId);
    const stages = SampleWork.stagesInOrder(state);
    const at = stages.indexOf(gate.stageKey);
    card.delegateAgentId = null;
    card.updatedAt = now;
    switch (decision) {
      case "approve":
        // The sample's review stage is followed by an ungated one, or by
        // none; a gated next stage would open another gate.
        if (at + 1 < stages.length) {
          card.currentStageKey = stages[at + 1];
          card.state = "submitted";
          this.boardEvent(boardId, "card.advanced", { cardId: card.id, from: stages[at], to: stages[at + 1] });
        } else {
          card.state = "completed";
          this.boardEvent(boardId, "card.completed", { cardId: card.id });
        }
        break;
      case "request_changes": {
        // Back to the stage whose work was under review.
        const back = stages[Math.max(at - 1, 0)];
        card.currentStageKey = back;
        card.state = "submitted";
        this.boardEvent(boardId, "card.changes_requested", { cardId: card.id, gateId, to: back });
        break;
      }
      case "reject":
        card.state = "rejected";
        this.boardEvent(boardId, "card.rejected", { cardId: card.id, gateId });
        break;
    }
    this.boardEvent(boardId, "gate.resolved", {
      gateId,
      cardId: card.id,
      decision,
      decidedBy: PLAYER,
    });
    return success({ card: copy(card) });
  }

  answer(boardId: string, elicitationId: string, option: string, text: string): Outcome {
    if (!this.hasBoard(boardId)) {
      return this.noBoard();
    }
    const state = this.snapshotOf(boardId);
    const question = SampleWork.find(state.elicitations, elicitationId);
    if (Object.keys(question).length === 0) {
      return failure("not_found", "elicitation not found: " + elicitationId, 404);
    }
    if (question.status !== "pending") {
      return failure("conflict", `this question is already ${question.status}`, 409);
    }
    const chosen = SampleWork.findOption(question.options, stripEdges(option));
    if (stripEdges(option) !== "" && Object.keys(chosen).length === 0) {
      return failure("failed", `"${option}" is not one of the offered options`, 400);
    }
    if (stripEdges(option) === "" && stripEdges(text) === "") {
      const why = (question.options as Dict[]).length > 0 ? "pick one of the offered options" : "an answer needs some text";
      return failure("failed", why, 400);
    }
    const card = SampleWork.find(state.cards, question.cardId);
    if (!["input-required", "auth-required"].includes(card.state)) {
      return failure("conflict", `a card in "${card.state}" is not waiting on an answer`, 409);
    }
    const now = this.timestamp();
    const picked = Object.keys(chosen).length === 0 ? null : chosen.name;
    const said = stripEdges(text) === "" ? null : stripEdges(text);
    question.status = "answered";
    question.answer = { option: picked, text: said, answeredBy: PLAYER, answeredAt: now };
    card.state = "working";
    card.updatedAt = now;
    const parts: string[] = [];
    for (const part of [chosen.title ?? "", said]) {
      if (part !== null && part !== "") {
        parts.push(part);
      }
    }
    this.addActivity(boardId, card.id, {
      runId: question.runId,
      type: "prompt",
      body: parts.join(" — "),
      action: null,
      parameter: { elicitationId, option: picked },
      result: null,
    });
    this.boardEvent(boardId, "elicitation.answered", {
      elicitationId,
      cardId: card.id,
      runId: question.runId,
      option: picked,
      answeredBy: PLAYER,
    });
    this.playAgentSteps(boardId, card.id, question.runId, this.work.after_answer[elicitationId] ?? [], 0);
    return success({ card: copy(card), elicitation: copy(question) });
  }

  private timestamp(): string {
    return timestampOf(this.clock.now());
  }

  private noBoard(): Outcome {
    return failure("not_found", "board not found", 404);
  }

  private snapshotOf(boardId: string): Dict {
    return this.work.snapshots[boardId];
  }

  private static find(rows: Dict[], id: string): Dict {
    for (const row of rows) {
      if (row.id === id) {
        return row;
      }
    }
    return {};
  }

  private static findOption(options: Dict[], name: string): Dict {
    for (const option of options) {
      if (option.name === name) {
        return option;
      }
    }
    return {};
  }

  private static findStage(state: Dict, key: string): Dict {
    for (const stage of state.stages as Dict[]) {
      if (stage.key === key) {
        return stage;
      }
    }
    return {};
  }

  private static stagesInOrder(state: Dict): string[] {
    const stages = [...(state.stages as Dict[])];
    stages.sort((a, b) => a.order - b.order);
    return stages.map((s) => s.key);
  }

  /** Sends one change to every open stream on `boardId`, numbered after the board's last. */
  private boardEvent(boardId: string, type: string, payload: Dict): void {
    const seq: number = this.work.last_event_seq[boardId] + 1;
    this.work.last_event_seq[boardId] = seq;
    const change = { seq, type, payload, ts: this.timestamp() };
    for (const stream of [...this.streams]) {
      if (stream.state === "open" && stream.boardId === boardId) {
        stream.boardEvent.emit(copy(change));
      }
    }
  }

  /** Adds an activity to a card's history, numbered after the board's last. */
  private addActivity(boardId: string, cardId: string, fields: Dict): void {
    let seq = 0;
    for (const history of Object.values(this.work.activities[boardId]) as Dict[]) {
      for (const activity of history.activities as Dict[]) {
        seq = Math.max(seq, activity.seq);
      }
    }
    const activity = {
      seq: seq + 1,
      runId: fields.runId,
      type: fields.type,
      ts: this.timestamp(),
      body: fields.body,
      action: fields.action,
      parameter: copy(fields.parameter),
      result: copy(fields.result),
      signal: null,
    };
    this.work.activities[boardId][cardId].activities.push(activity);
  }

  /** Plays what the agent does next on a card, as recorded: each step is a new activity, which the board announces. */
  private playAgentSteps(boardId: string, cardId: string, runId: string, steps: Dict[], index: number): void {
    if (index >= steps.length) {
      return;
    }
    const step = steps[index] as Dict;
    schedule(this.clock, this.speed, Math.min(step.after, MAX_GAP), () => {
      const fields = copy(step);
      fields.runId = runId;
      this.addActivity(boardId, cardId, fields);
      this.boardEvent(boardId, "activity", { runId, cardId, activityType: step.type });
      this.playAgentSteps(boardId, cardId, runId, steps, index + 1);
    });
  }
}

/** GDScript's `String.strip_edges()`: whitespace and control characters off both ends. */
function stripEdges(s: string): string {
  return s.replace(/^[\u0000- ]+|[\u0000- ]+$/g, "");
}
