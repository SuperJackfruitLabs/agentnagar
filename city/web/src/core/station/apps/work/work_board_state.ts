// Follows city/godot/core/station/apps/work/work_board_state.gd.
//
// What the Work app knows of a Superpipeline board (protocol section 7): the
// snapshot, kept up to date from the board's events and the player's own
// changes, and the questions asked of it. Every function works on a
// `BoardSnapshot` dictionary in place; none draws or asks anything.

import type { Dict } from "../../../gd";

/** GDScript's `str()` of a value read with `.get(key, "")`: a missing or null key reads as `""` or `"<null>"`. */
function str(value: unknown): string {
  if (value === undefined) {
    return "";
  }
  if (value === null) {
    return "<null>";
  }
  return String(value);
}

function isDict(value: unknown): value is Dict {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rowsOf(state: Dict, list: string): unknown[] {
  const rows = state[list];
  return Array.isArray(rows) ? rows : [];
}

/**
 * Applies one board event to `state`, as far as its payload says; an event
 * it does not know changes nothing, and the next snapshot has it. The
 * payloads are Superpipeline's own (board-do.ts's `emit` calls, in the
 * recordings). `gate.opened` and `elicitation.opened` name their new row
 * without carrying it, so they change nothing here: the live board follows
 * either with a fresh snapshot.
 */
export function applyEvent(state: Dict, type: string, payload: Dict): void {
  const card = find(state.cards ?? [], str(payload.cardId));
  switch (type) {
    case "card.moved":
    case "card.advanced":
    case "card.changes_requested":
      if (Object.keys(card).length > 0 && payload.to !== undefined && payload.to !== null) {
        card.currentStageKey = str(payload.to);
      }
      if (type === "card.moved") {
        // A move retires what the card waited on (the errata).
        retireWaits(state, str(payload.cardId));
      }
      if (type === "card.changes_requested") {
        settleGate(state, str(payload.gateId), "request_changes");
      }
      break;
    case "card.rejected":
      if (Object.keys(card).length > 0) {
        card.state = "rejected";
      }
      settleGate(state, str(payload.gateId), "reject");
      break;
    case "card.completed":
      if (Object.keys(card).length > 0) {
        card.state = "completed";
      }
      break;
    case "card.created":
    case "card.updated":
      if (isDict(payload.card)) {
        put(state, "cards", payload.card);
      }
      break;
    case "card.deleted": {
      const gone = str(payload.cardId);
      state.cards = rowsOf(state, "cards").filter((c) => str((c as Dict).id) !== gone);
      break;
    }
    case "gate.resolved":
      settleGate(state, str(payload.gateId), str(payload.decision));
      break;
    case "elicitation.answered": {
      const question = find(state.elicitations ?? [], str(payload.elicitationId));
      if (Object.keys(question).length > 0) {
        question.status = "answered";
      }
      break;
    }
    case "board.renamed":
      if (typeof payload.name === "string") {
        state.name = payload.name;
      }
      break;
    case "board.stages_changed":
      if (Array.isArray(payload.stages)) {
        state.stages = payload.stages;
      }
      break;
  }
}

/** The row in `rows` with ID `id`, or {}. */
export function find(rows: unknown, id: string): Dict {
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (isDict(row) && str(row.id) === id) {
        return row;
      }
    }
  }
  return {};
}

/** Puts `row` into `state[list]`, replacing the one with its ID. */
export function put(state: Dict, list: string, row: Dict): void {
  const rows: unknown[] = state[list] ?? [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (isDict(r) && str(r.id) === str(row.id)) {
      rows[i] = structuredClone(row);
      return;
    }
  }
  rows.push(structuredClone(row));
  state[list] = rows;
}

/** Marks a pending gate resolved with `decision` ("" to leave it unsaid). */
export function settleGate(state: Dict, gateId: string, decision: string): void {
  const gate = find(state.gates ?? [], gateId);
  if (Object.keys(gate).length === 0 || gate.status !== "pending") {
    return;
  }
  gate.status = "resolved";
  if (decision !== "") {
    gate.decision = decision;
  }
}

/** Cancels a card's pending gate and question, as a person's move does. */
export function retireWaits(state: Dict, cardId: string): void {
  for (const list of ["gates", "elicitations"]) {
    for (const row of rowsOf(state, list)) {
      if (isDict(row) && str(row.cardId) === cardId && row.status === "pending") {
        row.status = "cancelled";
      }
    }
  }
}

/** Each card's pending gate and open question, by card ID, gathered in one pass: [gates, questions]. */
export function waitsByCard(state: Dict): [Record<string, Dict>, Record<string, Dict>] {
  const gates: Record<string, Dict> = {};
  const questions: Record<string, Dict> = {};
  for (const gate of rowsOf(state, "gates")) {
    if (isDict(gate) && gate.status === "pending" && !Object.hasOwn(gates, str(gate.cardId))) {
      gates[str(gate.cardId)] = gate;
    }
  }
  for (const question of rowsOf(state, "elicitations")) {
    if (isDict(question) && question.status === "pending" && !Object.hasOwn(questions, str(question.cardId))) {
      questions[str(question.cardId)] = question;
    }
  }
  return [gates, questions];
}

/** The card's pending gate, or {}. */
export function pendingGate(state: Dict, cardId: string): Dict {
  return waitsByCard(state)[0][cardId] ?? {};
}

/** The card's open question, or {}. */
export function openQuestion(state: Dict, cardId: string): Dict {
  return waitsByCard(state)[1][cardId] ?? {};
}

/**
 * Whether `card` is `agentId`'s: delegated to it, or waiting at a gate it
 * produced (`gate`, the card's pending one or {}), or on a question it
 * asked (`question`, likewise). A card waiting at a gate has no delegate,
 * so the gate and the question say whose it is.
 */
export function isAgentsCard(card: Dict, agentId: string, gate: Dict, question: Dict): boolean {
  if (agentId === "") {
    return false;
  }
  return str(card.delegateAgentId) === agentId || str(gate.producedBy) === agentId || str(question.agentId) === agentId;
}

/** The board's stages, in their order. */
export function stagesInOrder(state: Dict): Dict[] {
  const stages = rowsOf(state, "stages").filter(isDict);
  stages.sort((a, b) => Math.trunc(Number(a.order ?? 0)) - Math.trunc(Number(b.order ?? 0)));
  return stages;
}

/**
 * A card's history, a line an activity: its time, what it was, and what it
 * said; then the handoff's summary.
 */
export function activityText(history: Dict): string {
  const lines: string[] = [];
  for (const activity of rowsOf(history, "activities")) {
    if (!isDict(activity)) {
      continue;
    }
    const ts = str(activity.ts);
    const time = ts.length >= 16 ? ts.substring(11, 16) : ts;
    const what = activity.action !== undefined && activity.action !== null ? str(activity.action) : str(activity.type);
    let line = `${time}  ${what}  ${str(activity.body).replaceAll("\n", " ")}`;
    const outcome = activity.result;
    if (isDict(outcome) && Object.hasOwn(outcome, "exitCode")) {
      line += `  (exit ${str(outcome.exitCode)})`;
    }
    lines.push(line);
  }
  const handoff = history.handoff;
  if (isDict(handoff) && handoff.summary !== undefined && handoff.summary !== null) {
    lines.push("Handoff: " + str(handoff.summary));
  }
  if (lines.length === 0) {
    return "No activity yet.";
  }
  return lines.join("\n");
}

/** The functions above under the GDScript class's name, `WorkBoardState.applyEvent(...)`. */
export const WorkBoardState = {
  applyEvent,
  find,
  put,
  settleGate,
  retireWaits,
  waitsByCard,
  pendingGate,
  openQuestion,
  isAgentsCard,
  stagesInOrder,
  activityText,
} as const;
