// No Godot test file follows these: Godot tests the Chat and Work apps' state
// through the apps themselves (test_chat_app.gd, test_work_app.gd), which
// draw, and which come with the station computer's screens. These hold the
// state models the screens will read, ported in this phase, to the rules
// those app tests rely on, so the screens start from checked ground.

import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { ChatTranscript, Taken } from "../src/core/station/apps/chat/chat_transcript";
import { StationLinks } from "../src/core/station/apps/work/station_links";
import type { LinkStorage } from "../src/core/station/apps/work/station_links";
import { WorkBoardState } from "../src/core/station/apps/work/work_board_state";
import { ManualClock, RECORDING_FILES, ROOT, SampleSource, loadSampleFiles } from "../src/core/station/sample_source";
import { sampleFiles } from "./suite";

/** A page's storage, in memory. */
function memoryStorage(): LinkStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
}

const event = (seq: number, type = "agent-update", payload: Dict = {}): Dict => ({ sessionId: "s", seq, type, payload, createdAt: "" });

describe("chat transcript", () => {
  test("takes each seq once, in seq order, and keeps refusals where they came", () => {
    const t = new ChatTranscript();
    expect(t.take(event(1))).toBe(Taken.NEWEST);
    expect(t.take(event(3))).toBe(Taken.NEWEST);
    expect(t.take(event(3)), "a repeat changes nothing").toBe(Taken.REPEAT);
    expect(t.take(event(0, "error")), "a refusal is a notice").toBe(Taken.NOTICE);
    expect(t.take(event(2)), "a late event goes before newer ones").toBe(Taken.LATE);
    expect(t.events.map((e) => [e.seq, e.type])).toEqual([
      [1, "agent-update"],
      [2, "agent-update"],
      [3, "agent-update"],
      [0, "error"],
    ]);
    expect(t.take(event(0, "error")), "every refusal is kept").toBe(Taken.NOTICE);
    expect(t.events.length).toBe(5);
  });

  test("keeps each permission answer by its request", () => {
    const t = new ChatTranscript();
    t.take(event(4, "permission-request", { options: [] }));
    t.take(event(5, "permission-answer", { requestSeq: 4, optionId: "opt_allow_once" }));
    expect(t.answerTo(4)).toEqual({ requestSeq: 4, optionId: "opt_allow_once" });
    expect(t.answerTo(9)).toBe(null);
    t.clear();
    expect([t.events.length, t.answerTo(4)]).toEqual([0, null]);
    expect(t.take(event(5)), "cleared, the same seq is new again").toBe(Taken.NEWEST);
  });
});

describe("station links", () => {
  test("none chosen, then an agent, then None, beside other stations", () => {
    const storage = memoryStorage();
    const path = "user://test_station_links.cfg";
    expect(StationLinks.readLink(path, "stn_a", storage), "none chosen").toBe(null);
    StationLinks.storeLink(path, "stn_a", "agt_one", storage);
    StationLinks.storeLink(path, "stn_b", "", storage);
    expect(StationLinks.readLink(path, "stn_a", storage)).toBe("agt_one");
    expect(StationLinks.readLink(path, "stn_b", storage), "None is kept as empty").toBe("");
    StationLinks.storeLink(path, "stn_a", "agt_two", storage);
    expect(StationLinks.readLink(path, "stn_a", storage)).toBe("agt_two");
    expect(StationLinks.readLink(path, "stn_b", storage), "the other station's link stays").toBe("");
    expect(JSON.parse(storage.items.get(path) as string), "IDs only, nothing else").toEqual({ links: { stn_a: "agt_two", stn_b: "" } });
    expect(StationLinks.readLink("user://elsewhere.cfg", "stn_a", storage), "another path is another file").toBe(null);
  });

  test("a file that does not read is no links, and storing starts it afresh", () => {
    const storage = memoryStorage();
    storage.setItem(StationLinks.PATH, "{not json");
    expect(StationLinks.readLink(StationLinks.PATH, "stn_a", storage)).toBe(null);
    StationLinks.storeLink(StationLinks.PATH, "stn_a", "agt_one", storage);
    expect(StationLinks.readLink(StationLinks.PATH, "stn_a", storage)).toBe("agt_one");
    expect(StationLinks.readLink(StationLinks.PATH, "stn_a", null), "no storage, nothing kept").toBe(null);
  });
});

describe("work board state", () => {
  const board = (): Dict => ({
    name: "B",
    stages: [
      { key: "review", order: 2 },
      { key: "build", order: 1 },
      "not a stage",
    ],
    cards: [
      { id: "c1", currentStageKey: "build", state: "working", delegateAgentId: "agt_a" },
      { id: "c2", currentStageKey: "review", state: "input-required", delegateAgentId: null },
    ],
    gates: [{ id: "g1", cardId: "c2", status: "pending", producedBy: "agt_b" }],
    elicitations: [{ id: "e1", cardId: "c2", status: "pending", agentId: "agt_c" }],
  });

  test("stages in order, waits by card and whose a card is", () => {
    const state = board();
    expect(WorkBoardState.stagesInOrder(state).map((s) => s.key)).toEqual(["build", "review"]);
    const [gates, questions] = WorkBoardState.waitsByCard(state);
    expect(Object.keys(gates)).toEqual(["c2"]);
    expect(Object.keys(questions)).toEqual(["c2"]);
    const c2 = WorkBoardState.find(state.cards, "c2");
    expect(WorkBoardState.isAgentsCard(c2, "agt_b", WorkBoardState.pendingGate(state, "c2"), {}), "the gate's producer").toBe(true);
    expect(WorkBoardState.isAgentsCard(c2, "agt_c", {}, WorkBoardState.openQuestion(state, "c2")), "the question's asker").toBe(true);
    expect(WorkBoardState.isAgentsCard(c2, "", {}, {}), "no agent, no card").toBe(false);
    expect(WorkBoardState.isAgentsCard(WorkBoardState.find(state.cards, "c1"), "agt_a", {}, {})).toBe(true);
  });

  test("a move retires the card's waits and a created card is put in", () => {
    const state = board();
    WorkBoardState.applyEvent(state, "card.moved", { cardId: "c2", from: "review", to: "build" });
    expect(WorkBoardState.find(state.cards, "c2").currentStageKey).toBe("build");
    expect(state.gates[0].status).toBe("cancelled");
    expect(state.elicitations[0].status).toBe("cancelled");
    WorkBoardState.applyEvent(state, "card.created", { card: { id: "c3", currentStageKey: "build" } });
    WorkBoardState.applyEvent(state, "card.updated", { card: { id: "c3", currentStageKey: "review" } });
    expect(state.cards.filter((c: Dict) => c.id === "c3")).toEqual([{ id: "c3", currentStageKey: "review" }]);
    WorkBoardState.applyEvent(state, "something.new", { cardId: "c1" });
    expect(state.cards.length, "an unknown event changes nothing").toBe(3);
  });

  test("activity text", () => {
    expect(WorkBoardState.activityText({})).toBe("No activity yet.");
    const text = WorkBoardState.activityText({
      activities: [
        { ts: "2026-09-28T09:02:18.000Z", type: "tool", action: "run", body: "cargo test\nagain", result: { exitCode: 101 } },
        { ts: "late", type: "prompt", action: null, body: "go" },
      ],
      handoff: { summary: "Done." },
    });
    expect(text).toBe("09:02  run  cargo test again  (exit 101)\nlate  prompt  go\nHandoff: Done.");
  });
});

describe("loading the sample", () => {
  test("fetches the recording and every listed workspace file, and nothing else", async () => {
    const asked: string[] = [];
    const disk = sampleFiles();
    const files = await loadSampleFiles(async (path) => {
      asked.push(path);
      return disk.read(path);
    });
    expect(asked.slice(0, RECORDING_FILES.length).sort()).toEqual(RECORDING_FILES.map((n) => ROOT + n).sort());
    const workspace = asked.slice(RECORDING_FILES.length);
    expect(workspace.includes(ROOT + "files/src/lib.rs") && workspace.includes(ROOT + "files/tests/fixtures/latin1.txt")).toBe(true);
    expect(workspace.every((p) => p.startsWith(ROOT + "files/")), "only the recorded workspace").toBe(true);
    expect(files.read(ROOT + "files/src/lib.rs")).toEqual(disk.read(ROOT + "files/src/lib.rs"));
    expect(files.read(ROOT + "README.md"), "what was not fetched is not there").toBe(null);

    const source = new SampleSource(files, new ManualClock());
    const got: Dict[] = [];
    source.result.connect((_id, ok, body) => got.push({ ok, body }));
    source.file("stn_sample", "src/lib.rs", 0);
    (source.clock as ManualClock).frame();
    expect(got[0]?.ok).toBe(true);
    expect((got[0]?.body.text as string).includes("split_whitespace"), "a source made from what was fetched reads it").toBe(true);
  });
});
