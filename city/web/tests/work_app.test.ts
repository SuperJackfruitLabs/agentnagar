// @vitest-environment happy-dom
// Follows city/godot/tests/test_work_app.gd.
//
// The station computer's Work app: the station agent's Superpipeline
// cards, gates and questions, against Sample station and a scripted stub
// board (station_stubs.ts). Godot keeps the station links in a file of the
// test's own; here they are in a store of the test's own (`links`), kept
// across the opens that read them again. A card's stage (Godot's `stage`
// meta) is the row's `stage`. Budgets are Godot's times four.

import { beforeEach, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { WorkApp } from "../src/core/station/apps/work_app";
import { StationLinks } from "../src/core/station/apps/work/station_links";
import { WorkCardRow } from "../src/core/station/apps/work/work_card_row";
import { ComputerScreen } from "../src/core/station/computer_screen";
import type { StationSource } from "../src/core/station/source";
import { MemoryStore } from "../src/core/ui/settings";
import { StubSource, close, open, resetStepped, sample, sampleRow, stationRow, until } from "./station_stubs";

const SLOWER = 4.0;
const LINKS_FILE = "test_station_links";

beforeEach(() => resetStepped());

function workCard(id: string, title: string, stage: string, state: string, delegate: string | null): Dict {
  return { id, title, spec: "", ownerUserId: "usr_a", queuedBy: "usr_a", queuedGrant: null, currentStageKey: stage, state, delegateAgentId: delegate, priority: 0, contextId: null, createdAt: "2026-09-29T00:00:00.000Z", updatedAt: null, costUsd: 0, overBudget: false, attemptCount: 1 };
}

function workGate(id: string, cardId: string, status: string, producedBy: string): Dict {
  return { id, cardId, stageKey: "review", status, decision: status !== "resolved" ? null : "approve", options: [], producedBy, createdAt: "2026-09-29T00:00:00.000Z", decidedBy: null, comment: null, resolvedAt: null };
}

function workQuestion(id: string, cardId: string, agentId: string, options: Dict[], status = "pending"): Dict {
  return { id, cardId, runId: "run_" + id, stageKey: "build", agentId, question: `Question ${id}?`, signal: null, options, status, answer: null, createdAt: "2026-09-29T00:00:00.000Z" };
}

/** A board whose cards test the filter (see the Godot test). */
function workBoard(boardId = "brd_a", name = "Launch board"): Dict {
  return {
    boardId, tenantId: "tnt_a", name,
    stages: [
      { key: "review", name: "Review", order: 2, ownerKind: "human", gate: "approval" },
      { key: "backlog", name: "Backlog", order: 0, ownerKind: "human" },
      { key: "build", name: "Build", order: 1, ownerKind: "capability", owner: "code", wipLimit: 2 },
      { key: "done", name: "Done", order: 3, ownerKind: "human" },
    ],
    cards: [
      workCard("crd_mine", "Delegated to agt_a", "build", "working", "agt_a"),
      workCard("crd_theirs", "Delegated to agt_b", "build", "working", "agt_b"),
      workCard("crd_gated", "At agt_a's gate", "review", "input-required", null),
      workCard("crd_asked", "Asked by agt_a", "build", "input-required", null),
      workCard("crd_settled", "Its gate settled", "done", "completed", null),
      workCard("crd_moved", "Its gate cancelled", "backlog", "submitted", null),
      workCard("crd_other_gate", "At agt_b's gate", "review", "input-required", null),
      workCard("crd_answered", "Its question answered", "build", "working", null),
    ],
    gates: [workGate("gate_1", "crd_gated", "pending", "agt_a"), workGate("gate_2", "crd_settled", "resolved", "agt_a"), workGate("gate_3", "crd_moved", "cancelled", "agt_a"), workGate("gate_4", "crd_other_gate", "pending", "agt_b")],
    elicitations: [workQuestion("elc_1", "crd_asked", "agt_a", []), workQuestion("elc_2", "crd_answered", "agt_a", [], "answered")],
    references: [], usage: {}, github: {},
  };
}

const WORK_AGENTS = {
  agents: [
    { id: "agt_a", tenantId: "tnt_a", name: "Agent A", capabilities: ["code"] },
    { id: "agt_b", tenantId: "tnt_a", name: "Agent B", capabilities: ["code"] },
  ],
};

/** The tests' own links, emptied when `fresh`. */
let links = new MemoryStore();

async function openWork(source: StationSource, row: Dict, fresh = true, readOnly = false): Promise<WorkApp> {
  if (fresh) {
    links = new MemoryStore();
  }
  return (await open("work", source, row, readOnly, null, { x: 1200, y: 640 }, {}, links)) as WorkApp;
}

async function openLinkedWork(boards: Dict[] = [workBoard()], live = false): Promise<[StubSource, WorkApp]> {
  const source = new StubSource();
  source.live = live;
  source.builtInLinks = { stn_a: "agt_a" };
  const app = await openWork(source, stationRow());
  source.reply("agents", WORK_AGENTS);
  source.reply("boards", { boards: boards.map((b) => ({ id: b.boardId, name: b.name })) });
  boards.forEach((b, i) => source.boardStreams[i].sendSnapshot(b));
  return [source, app];
}

const shown = (el: Element | null): boolean => ComputerScreen.shown(el);
const row = (app: WorkApp, board: string, card: string): WorkCardRow => app.cardRow(board, card) as WorkCardRow;
const said = (app: WorkApp): string => app.confirmLabel?.textContent ?? "";

/** Types `text` into a field as the page does. */
function typeInto(field: HTMLInputElement, text: string): void {
  field.value = text;
  field.dispatchEvent(new Event("input"));
}

test("work asks which agent and remembers", async () => {
  let source = new StubSource();
  let app = await openWork(source, stationRow());
  expect(app.linkPrompt.hidden, "it asks").toBe(false);
  expect(app.text().includes(WorkApp.WHICH_AGENT), `in those words: ${app.text()}`).toBe(true);
  expect(source.callsTo("boards"), "and opens no board yet").toEqual([]);
  source.reply("agents", WORK_AGENTS);
  expect(app.linkChoices(), "each agent, and None").toEqual(["Agent A", "Agent B", WorkApp.NONE]);
  app.chooseLink(0);
  expect(app.linkPrompt.hidden, "answered").toBe(true);
  expect(app.linkedAgent).toBe("agt_a");
  expect(source.callsTo("boards").length, "then the boards open").toBe(1);
  const stored = links.getItem(LINKS_FILE) ?? "";
  expect(stored.includes("stn_a") && stored.includes("agt_a"), `kept by station: ${stored}`).toBe(true);
  expect(stored.includes("Agent A") || stored.includes("Build box"), `IDs only: ${stored}`).toBe(false);
  close(app);

  source = new StubSource();
  app = await openWork(source, stationRow(), false);
  expect(app.linkPrompt.hidden, "remembered").toBe(true);
  expect(app.linkedAgent).toBe("agt_a");
  expect(source.callsTo("boards").length, "the boards open at once").toBe(1);
  app.changeLinkButton.click();
  expect(app.linkPrompt.hidden, "it can be changed").toBe(false);
  source.reply("agents", WORK_AGENTS);
  app.chooseLink(2);
  expect(app.linkedAgent, "None").toBe("");
  expect(app.text().includes(WorkApp.NO_AGENT), `says so: ${app.text()}`).toBe(true);
  close(app);

  source = new StubSource();
  app = await openWork(source, stationRow(), false);
  expect(app.linkPrompt.hidden, "None is remembered too").toBe(true);
  expect(source.callsTo("boards"), "and opens no boards").toEqual([]);
  close(app);
});

test("work on the sample needs no link question", async () => {
  const app = await openWork(sample(), sampleRow());
  expect(app.linkPrompt.hidden, "no question").toBe(true);
  expect(app.linkedAgent).toBe("agt_sample");
  expect(until(() => app.shownCards().length === 2), "its cards show").toBe(true);
  expect(app.shownCards(), "by stage: build, then review").toEqual(["crd_sample_json", "crd_sample_tabs"]);
  expect(links.getItem(LINKS_FILE), "nothing kept on the device").toBe(null);
  const text = app.text();
  expect(text.includes("Sample board") && text.includes("Build") && text.includes("Review"), `grouped by board and stage: ${text}`).toBe(true);
  // A screen reader moves through the board's stages and their cards.
  const board = app.root.querySelector("section.board") as HTMLElement;
  expect(document.getElementById(String(board.getAttribute("aria-labelledby")))?.textContent, "the board is a region named by its title").toBe("Sample board");
  const lists = [...board.querySelectorAll("ul[aria-labelledby]")].filter((l) => shown(l));
  expect(lists.map((l) => document.getElementById(String(l.getAttribute("aria-labelledby")))?.textContent), "each stage a list named by its heading").toEqual(["Build", "Review"]);
  expect(lists.map((l) => l.querySelectorAll(":scope > li").length), "the cards its items").toEqual([1, 1]);
  close(app);
});

test("work filters cards by the linked agent", async () => {
  const [source, app] = await openLinkedWork([workBoard(), workBoard("brd_b", "Second board")]);
  expect(source.callsTo("board").map((c) => c.args[0]), "each board opens").toEqual(["brd_a", "brd_b"]);
  expect(app.shownCards(), "agt_a's cards, board by board, stage by stage").toEqual(["crd_mine", "crd_asked", "crd_gated", "crd_mine", "crd_asked", "crd_gated"]);
  expect(row(app, "brd_a", "crd_mine").stateChip.textContent, "with a state chip").toBe("Working");
  expect(row(app, "brd_a", "crd_gated").stateChip.textContent).toBe("Input required");
  expect(app.text().includes("Second board"), "under each board's name").toBe(true);
  close(app);
});

test("work gate decisions send the right body", async () => {
  for (const live of [false, true]) {
    const [source, app] = await openLinkedWork([workBoard()], live);
    const r = row(app, "brd_a", "crd_gated");
    expect(r.gateBox.hidden, "the pending gate shows").toBe(false);
    r.gateComment.value = "Looks right.";
    r.decisionButtons.approve.click();
    expect(source.last("resolve_gate")?.args, "approve, at once").toEqual(["brd_a", "gate_1", "approve", "Looks right."]);
    source.refuse("resolve_gate", "offline");
    for (const decision of ["request_changes", "reject"]) {
      const before = source.callsTo("resolve_gate").length;
      r.gateComment.value = "Not yet: " + decision;
      r.decisionButtons[decision].click();
      expect(app.asking(), `${decision} asks`).toBe(true);
      expect(said(app).includes("Launch board"), `naming the board: ${said(app)}`).toBe(true);
      expect(said(app).includes("real"), `real only when live: ${said(app)}`).toBe(live);
      app.cancelButton?.click();
      expect(source.callsTo("resolve_gate").length, "cancelled: nothing sent").toBe(before);
      r.decisionButtons[decision].click();
      app.confirmButton?.click();
      expect(source.last("resolve_gate")?.args, decision).toEqual(["brd_a", "gate_1", decision, "Not yet: " + decision]);
      if (decision === "request_changes") {
        source.refuse("resolve_gate", "offline");
      }
    }
    source.refuse("resolve_gate", "conflict", "gate is already resolved", 409);
    expect(app.errorText(), "a refusal shows its message").toBe("gate is already resolved");
    close(app);
  }
});

test("work answer body for each question shape", async () => {
  const board = workBoard();
  board.elicitations = [
    workQuestion("elc_free", "crd_asked", "agt_a", []),
    workQuestion("elc_pick", "crd_mine", "agt_a", [{ name: "prod", title: "Production" }, { name: "staging", title: "Staging" }]),
    workQuestion("elc_mixed", "crd_gated", "agt_a", [
      { name: "object", title: "One object", promptFill: null, interactive: false },
      { name: "other", title: "Something else", promptFill: null, interactive: true },
    ]),
  ];
  const [source, app] = await openLinkedWork([board]);
  const free = row(app, "brd_a", "crd_asked");
  expect(!free.questionBox.hidden && !free.answerField.hidden, "free text: a field").toBe(true);
  expect(Object.keys(free.optionButtons).length, "and no options").toBe(0);
  typeInto(free.answerField, "  Staging, please.  ");
  free.answerButton.click();
  expect(source.last("answer")?.args, "the text alone").toEqual(["brd_a", "elc_free", "", "Staging, please."]);
  const pick = row(app, "brd_a", "crd_mine");
  expect(Object.keys(pick.optionButtons), "choices").toEqual(["prod", "staging"]);
  expect(pick.answerField.hidden, "and no field").toBe(true);
  expect(pick.answerButton.disabled, "nothing chosen yet").toBe(true);
  pick.optionButtons.staging.click();
  expect(pick.optionButtons.staging.getAttribute("aria-pressed"), "a reader hears it chosen").toBe("true");
  pick.answerButton.click();
  expect(source.last("answer")?.args, "the option alone").toEqual(["brd_a", "elc_pick", "staging", ""]);
  const mixed = row(app, "brd_a", "crd_gated");
  mixed.optionButtons.object.click();
  expect(mixed.answerField.hidden, "a plain option takes no text").toBe(true);
  mixed.optionButtons.other.click();
  expect(mixed.answerField.hidden, "an interactive one does").toBe(false);
  expect(mixed.answerButton.disabled, "and needs it").toBe(true);
  typeInto(mixed.answerField, "Newline-delimited JSON.");
  mixed.answerButton.click();
  expect(source.last("answer")?.args, "both").toEqual(["brd_a", "elc_mixed", "other", "Newline-delimited JSON."]);
  close(app);
});

test("work answers the samples question", async () => {
  const app = await openWork(sample(), sampleRow());
  expect(until(() => app.shownCards().length === 2), "shown").toBe(true);
  const r = row(app, "brd_sample", "crd_sample_json");
  r.optionButtons.array.click();
  r.answerButton.click();
  expect(until(() => r.questionBox.hidden === true), "answered, the question goes").toBe(true);
  expect(r.stateChip.textContent, "and the card works again").toBe("Working");
  close(app);
});

test("a refused move shows its message", async () => {
  let app = await openWork(sample(), sampleRow());
  expect(until(() => app.shownCards().length === 2), "shown").toBe(true);
  const r = row(app, "brd_sample", "crd_sample_tabs");
  expect(r.moveTargets(), "the other stages, in order").toEqual(["backlog", "build", "done"]);
  r.moveTo("build");
  expect(until(() => app.errorText() !== ""), "refused").toBe(true);
  expect(app.errorText(), "in the board's words").toBe('WIP limit reached for stage "build" (limit 1)');
  close(app);

  const [source, linked] = await openLinkedWork();
  app = linked;
  // The move menu, as the player picks a stage from it.
  const menu = row(app, "brd_a", "crd_mine").moveMenu;
  expect(menu.items.map((i) => i.text), "the other stages, in order").toEqual(["Backlog", "Review", "Done"]);
  menu.open();
  ((menu.list.querySelectorAll("button")[2] as HTMLButtonElement)).click();
  expect(source.last("move_card")?.args, "the move's body").toEqual(["brd_a", "crd_mine", "done"]);
  source.reply("move_card", { card: workCard("crd_mine", "Delegated to agt_a", "done", "submitted", "agt_a") });
  expect(row(app, "brd_a", "crd_mine").stage, "the answer's card shows where it went").toBe("done");
  close(app);
});

test("work follows the board stream", async () => {
  const [source, app] = await openLinkedWork();
  const stream = source.boardStreams[0];
  const calls = source.calls.length;
  stream.boardEvent.emit({ seq: 30, type: "card.moved", payload: { cardId: "crd_mine", from: "build", to: "review", by: "usr_a" }, ts: "2026-09-29T00:01:00.000Z" });
  expect(row(app, "brd_a", "crd_mine").stage, "moved").toBe("review");
  stream.boardEvent.emit({ seq: 31, type: "gate.resolved", payload: { gateId: "gate_1", cardId: "crd_gated", decision: "approve", decidedBy: "usr_b" }, ts: "2026-09-29T00:01:01.000Z" });
  const gated = app.cardRow("brd_a", "crd_gated");
  expect(gated !== null && gated.gateBox.hidden === true, "a card held only by its gate stays, its gate gone").toBe(true);
  expect(gated?.outcomeLabel.textContent, "marked with what became of it").toBe(WorkCardRow.OUTCOMES.approve);
  stream.boardEvent.emit({ seq: 32, type: "card.rejected", payload: { cardId: "crd_asked", gateId: "x" }, ts: "2026-09-29T00:01:02.000Z" });
  expect(row(app, "brd_a", "crd_asked").stateChip.textContent, "rejected").toBe("Rejected");
  stream.boardEvent.emit({ seq: 33, type: "elicitation.answered", payload: { elicitationId: "elc_1", cardId: "crd_asked" }, ts: "2026-09-29T00:01:03.000Z" });
  const asked = app.cardRow("brd_a", "crd_asked");
  expect(asked !== null && asked.questionBox.hidden === true, "and one held only by its question").toBe(true);
  expect(asked?.outcomeLabel.textContent, "marked answered").toBe("Answered");
  stream.boardEvent.emit({ seq: 33, type: "card.moved", payload: { cardId: "crd_mine", from: "review", to: "done" }, ts: "2026-09-29T00:01:03.000Z" });
  expect(row(app, "brd_a", "crd_mine").stage, "an event seen before is not applied again").toBe("review");
  stream.boardEvent.emit({ seq: 34, type: "something.new", payload: {}, ts: "2026-09-29T00:01:04.000Z" });
  expect(source.calls.length, "no refetch").toBe(calls);
  stream.to("offline");
  expect(app.text().includes(WorkApp.RECONNECTING), `a dropped board says so: ${app.text()}`).toBe(true);
  const fresh = workBoard();
  fresh.cards[0].title = "Renamed while away";
  stream.sendSnapshot(fresh);
  expect(app.text().includes(WorkApp.RECONNECTING), "back").toBe(false);
  expect(row(app, "brd_a", "crd_mine").stage, "the snapshot replaces what the events built").toBe("build");
  expect(app.text().includes("Renamed while away"), "all of it").toBe(true);
  close(app);
});

test("work shows a cards activity when selected", async () => {
  const app = await openWork(sample(), sampleRow());
  expect(until(() => app.shownCards().length === 2), "shown").toBe(true);
  const r = row(app, "brd_sample", "crd_sample_tabs");
  expect(r.activity.visible, "not until selected").toBe(false);
  r.titleButton.click();
  expect(until(() => r.activity.visible && r.activity.text.includes("cargo test")), `its activity: ${r.activity.text}`).toBe(true);
  expect(r.activity.text.includes("Words now split on any whitespace"), "to its last response").toBe(true);
  close(app);
});

test("watched work sends nothing", async () => {
  const app = await openWork(sample(), sampleRow(), true, true);
  expect(until(() => app.shownCards().length === 2), "shown").toBe(true);
  const r = row(app, "brd_sample", "crd_sample_tabs");
  expect(shown(r.decisionButtons.approve), "no decisions").toBe(false);
  expect(shown(r.moveMenu.button), "no moves").toBe(false);
  expect(shown(row(app, "brd_sample", "crd_sample_json").answerButton), "no answers").toBe(false);
  close(app);
});

test("cards stay in view until work reopens", async () => {
  let app = await openWork(sample(), sampleRow());
  expect(until(() => app.shownCards().length === 2), "shown").toBe(true);
  const r = row(app, "brd_sample", "crd_sample_tabs");
  r.decisionButtons.approve.click();
  expect(until(() => r.gateBox.hidden === true), "approved").toBe(true);
  expect(app.cardRow("brd_sample", "crd_sample_tabs"), "still in view").toBe(r);
  expect(r.stage, "where it went").toBe("done");
  expect(r.stateChip.textContent, "in its new state").toBe("Submitted");
  expect(r.outcomeLabel.textContent, "and what became of its gate").toBe(WorkCardRow.OUTCOMES.approve);
  const source = app.source;
  close(app);
  app = await openWork(source, sampleRow());
  expect(until(() => app.shownCards().length === 1), "opened again").toBe(true);
  expect(app.shownCards(), "the approved card is no longer the agent's").toEqual(["crd_sample_json"]);
  close(app);
});

test("none is offered before the agents come", async () => {
  const source = new StubSource();
  const app = await openWork(source, stationRow());
  expect(app.linkChoices(), "None at once").toEqual([WorkApp.NONE]);
  source.refuse("agents", "offline");
  expect(app.linkChoices(), "and after a failure").toEqual([WorkApp.NONE]);
  expect(app.errorText(), "which shows").toBe(WorkApp.UNREACHABLE);
  app.chooseLink(0);
  expect(app.linkedAgent, "None chosen").toBe("");
  expect(StationLinks.readLink(LINKS_FILE, "stn_a", links), "and kept").toBe("");
  close(app);
});

test("gate and answer buttons wait for their request", async () => {
  const [source, app] = await openLinkedWork();
  const r = row(app, "brd_a", "crd_gated");
  r.decisionButtons.approve.click();
  for (const [decision, b] of Object.entries(r.decisionButtons)) {
    expect(b.disabled, `${decision} waits`).toBe(true);
  }
  source.refuse("resolve_gate", "offline");
  for (const [decision, b] of Object.entries(r.decisionButtons)) {
    expect(b.disabled, `${decision} is back`).toBe(false);
  }
  const asked = row(app, "brd_a", "crd_asked");
  typeInto(asked.answerField, "Staging.");
  asked.answerButton.click();
  expect(asked.answerButton.disabled, "the answer waits").toBe(true);
  source.refuse("answer", "offline");
  expect(asked.answerButton.disabled, "and is back").toBe(false);
  close(app);
});

test("the gate comment is read when confirmed", async () => {
  const [source, app] = await openLinkedWork();
  const r = row(app, "brd_a", "crd_gated");
  r.gateComment.value = "first thought";
  r.decisionButtons.reject.click();
  r.gateComment.value = "second thought";
  app.confirmButton?.click();
  expect(source.last("resolve_gate")?.args, "the later comment").toEqual(["brd_a", "gate_1", "reject", "second thought"]);
  close(app);
});

test("board events stay cheap with many cards", async () => {
  const board = workBoard();
  for (let i = 0; i < 300; i++) {
    board.cards.push(workCard(`crd_many_${i}`, `Card ${i}`, ["backlog", "build", "done"][i % 3], "working", "agt_a"));
  }
  const [source, app] = await openLinkedWork([board]);
  const stream = source.boardStreams[0];
  const budget = 4.0 * SLOWER;
  const took: number[] = [];
  for (let i = 0; i < 60; i++) {
    const t = performance.now();
    stream.boardEvent.emit({ seq: 100 + i, type: "card.moved", payload: { cardId: `crd_many_${i}`, from: ["backlog", "build", "done"][i % 3], to: "review" }, ts: "2026-09-29T00:02:00.000Z" });
    took.push(performance.now() - t);
  }
  expect(row(app, "brd_a", "crd_many_59").stage, "the last moved").toBe("review");
  // Godot holds the worst event to the budget. Here the tests share a
  // machine with other tests' workers, and one event that lands on a pause
  // says nothing of the app: the middle event is held to the budget, which
  // an event that rebuilt every card would still miss sixty times over.
  took.sort((x, y) => x - y);
  const middle = took[Math.floor(took.length / 2)];
  const worst = took[took.length - 1];
  console.log(`work: 303 cards, a board event ${middle.toFixed(2)} ms at the middle, ${worst.toFixed(2)} ms at the worst (budget ${budget} ms)`);
  expect(middle < budget, `the middle event took ${middle.toFixed(2)} ms`).toBe(true);
  close(app);
});
