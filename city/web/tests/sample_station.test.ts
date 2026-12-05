// Follows city/godot/tests/test_sample_station.gd.
//
// Sample station: the recording under city/godot/sample_station/, played by
// `SampleSource` behind the `StationSource` interface. Field names are the
// protocol reference's; a live source must answer with the same ones.
//
// Godot's tests wait frame by frame for what they expect; here the source
// runs on a `ManualClock` and `until` steps its frames, a 60th of a second
// each, so nothing waits in real time.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { StationSource } from "../src/core/station/source";
import { ManualClock, SampleSource } from "../src/core/station/sample_source";
import { TermGrid } from "../src/core/term_grid";
import { GODOT, cityModule, sampleFiles } from "./suite";

const STATION = "stn_sample";
const BOARD = "brd_sample";

const FLEET_AGENT_KEYS = [
  "stationId", "nodeId", "nodeName", "agentName", "harness", "kind", "nodeStatus", "agentVersion",
  "latestVersion", "updateAvailable", "capabilities", "workspacePath", "status", "cpuPct", "memBytes",
  "uptimeSec",
];
const HEALTH_KEYS = ["running", "pid", "cpuPct", "memBytes", "diskBytes", "uptimeSec", "lastActivity", "note"];
const FS_ENTRY_KEYS = ["name", "path", "type", "size", "modified"];
const CHANGESET_KEYS = ["repo", "base", "uncommitted", "committed", "truncatedFiles"];
const CHANGESET_FILE_KEYS = ["path", "oldPath", "status", "insertions", "deletions", "binary"];
const COMMIT_KEYS = ["sha", "shortSha", "subject", "author", "committedAt"];
const DIFF_KEYS = ["content", "truncated", "binary"];
const SESSION_KEYS = [
  "id", "stationId", "userId", "mode", "status", "endedReason", "createdAt", "lastEventAt", "title", "lastSeq",
];
const EVENT_KEYS = ["sessionId", "seq", "type", "payload", "createdAt"];
const SNAPSHOT_KEYS = [
  "boardId", "tenantId", "name", "stages", "cards", "gates", "elicitations", "references", "usage", "github",
];
const CARD_KEYS = [
  "id", "title", "spec", "ownerUserId", "queuedBy", "queuedGrant", "currentStageKey", "state",
  "delegateAgentId", "priority", "contextId", "createdAt", "updatedAt", "costUsd", "overBudget", "attemptCount",
];
const GATE_KEYS = [
  "id", "cardId", "stageKey", "status", "decision", "options", "producedBy", "createdAt", "decidedBy",
  "comment", "resolvedAt",
];
const ELICITATION_KEYS = [
  "id", "cardId", "runId", "stageKey", "agentId", "question", "signal", "options", "status", "answer", "createdAt",
];
const ELICITATION_OPTION_KEYS = ["name", "title", "promptFill", "interactive"];
const ACTIVITY_KEYS = ["seq", "runId", "type", "ts", "body", "action", "parameter", "result", "signal"];
const AGENT_KEYS = [
  "id", "tenantId", "name", "capabilities", "iconUrl", "concurrency", "externalId", "externalSource", "tokenIds",
];
const BOARD_EVENT_KEYS = ["seq", "type", "payload", "ts"];
const ACP_EVENT_TYPES = ["user-prompt", "agent-update", "permission-request", "permission-answer", "state", "error"];
const ACP_STATUSES = ["starting", "idle", "working", "waiting", "ended"];
const TASK_STATES = [
  "submitted", "working", "input-required", "auth-required", "completed", "rejected", "failed", "canceled",
];

const fromUtf8 = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/**
 * A source that plays the recording quickly: a recorded second passes in a
 * millisecond, so a test never waits real seconds.
 */
function source(): SampleSource {
  const s = new SampleSource(sampleFiles(), new ManualClock());
  s.speed = 1000.0;
  return s;
}

function keys(d: Dict): string[] {
  return Object.keys(d).sort();
}

function sorted(a: readonly string[]): string[] {
  return [...a].sort();
}

function assertShape(d: Dict, expected: readonly string[], what: string): void {
  expect(keys(d), what + " has exactly the protocol's fields").toEqual(sorted(expected));
}

/** Steps the source's clock frame by frame until `condition` holds, for at most `frames`. */
function until(s: SampleSource, condition: () => boolean, frames = 3000): boolean {
  for (let i = 0; i < frames; i++) {
    if (condition()) {
      return true;
    }
    (s.clock as ManualClock).frame();
  }
  return condition();
}

/** Steps `count` frames. */
function frames(s: SampleSource, count: number): void {
  for (let i = 0; i < count; i++) {
    (s.clock as ManualClock).frame();
  }
}

interface Answer {
  ok: boolean;
  body: any;
  status: number;
}

/** Collects every `result` a source emits, keyed by call ID. */
function results(s: StationSource): Map<number, Answer> {
  const got = new Map<number, Answer>();
  s.result.connect((callId, ok, body, status) => {
    got.set(callId, { ok, body, status });
  });
  return got;
}

/** Makes one call and waits for its answer. */
function call(s: SampleSource, got: Map<number, Answer>, callId: number): Answer {
  until(s, () => got.has(callId));
  expect(got.has(callId), `call ${callId} was answered`).toBe(true);
  return got.get(callId) ?? { ok: false, body: {}, status: 0 };
}

/** The last element of `a` (GDScript's `back()`), or an empty dictionary. */
function back(a: Dict[]): Dict {
  return a[a.length - 1] ?? {};
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

describe("sample station", () => {
  test("the label is sample and it is not live", () => {
    const s = source();
    expect(s.label()).toBe("Sample");
    expect(s.LIVE, "Sample station never reaches a real station").toBe(false);
    expect(s instanceof StationSource, "it implements the station interface").toBe(true);
  });

  test("every call answers on a later frame never inside the call", () => {
    const s = source();
    const got = results(s);
    const listed: Dict[][] = [];
    s.stations.connect((list) => listed.push(list));
    const ids = [
      s.listStations(), s.health(STATION), s.files(STATION, "."),
      s.file(STATION, "src/lib.rs", 0), s.changesetStatus(STATION, ""),
      s.changesetDiff(STATION, "uncommitted", ""), s.boards(), s.agents(),
      s.cardActivities(BOARD, "crd_sample_tabs"),
    ];
    expect(got.size, "no result arrives synchronously, as none can from the network").toBe(0);
    expect(listed.length, "nor the station list").toBe(0);
    expect(new Set(ids).size, "every call has its own ID").toBe(ids.length);
    until(s, () => got.size === ids.length);
    expect(got.size, "and every call is answered").toBe(ids.length);
    expect(listed.length, "the station list arrives once").toBe(1);
  });

  test("the station list is fleet agents", () => {
    const s = source();
    const got = results(s);
    const listed: Dict[][] = [];
    s.stations.connect((list) => listed.push(list));
    const answer = call(s, got, s.listStations());
    expect(answer.ok, "listing succeeds").toBe(true);
    expect(answer.status).toBe(200);
    expect(keys(answer.body), "the route's body: stats and agents").toEqual(["agents", "stats"]);
    expect(listed.length).toBe(1);
    const agents = listed[0] as Dict[];
    expect(agents.length, "one station").toBe(1);
    const agent = agents[0] as Dict;
    assertShape(agent, FLEET_AGENT_KEYS, "FleetAgent");
    expect(agent.stationId).toBe(STATION);
    expect(agent.agentName).toBe("Sample agent");
    expect(agent.nodeName).toBe("sample-node");
    expect(agent.nodeStatus).toBe("online");
    expect(agent.status).toBe("running");
    expect(agent.capabilities, "a coding agent's capabilities").toEqual(["health", "logs", "fs.read", "terminal", "lifecycle", "acp", "changeset"]);
    expect(s.builtInAgentLink(STATION), "Sample's Work link is built in").toBe("agt_sample");
  });

  test("health is a station health and lifecycle changes it", () => {
    const s = source();
    const got = results(s);
    const first = call(s, got, s.health(STATION));
    expect(first.ok, "health answers").toBe(true);
    assertShape(first.body, HEALTH_KEYS, "StationHealth");
    expect(first.body.running).toBe(true);
    const pid: number = first.body.pid;

    const stopped = call(s, got, s.lifecycle(STATION, "stop"));
    expect(stopped.ok, "stop succeeds").toBe(true);
    assertShape(stopped.body, HEALTH_KEYS, "lifecycle answers with the post-action health");
    expect(stopped.body.running, "stopped").toBe(false);
    expect(stopped.body.pid, "a stopped station has no process").toBe(null);
    const afterStop = call(s, got, s.health(STATION));
    expect(afterStop.body.running, "health stays stopped").toBe(false);
    const listed: Dict[][] = [];
    s.stations.connect((list) => listed.push(list));
    call(s, got, s.listStations());
    expect(listed[0]?.[0]?.status, "the station list follows the lifecycle").toBe("stopped");

    const started = call(s, got, s.lifecycle(STATION, "start"));
    expect(started.body.running, "started again").toBe(true);
    expect(started.body.pid !== pid, "as a new process").toBe(true);
    expect(started.body.uptimeSec, "whose uptime starts over").toBe(0);

    const refused = call(s, got, s.lifecycle(STATION, "explode"));
    expect(refused.ok, "an unknown action is refused").toBe(false);
    expect(refused.body.kind).toBe("failed");
  });

  test("files list fs entries and read text and bytes", () => {
    const s = source();
    const got = results(s);
    const root = call(s, got, s.files(STATION, "."));
    expect(root.ok, "the root lists").toBe(true);
    const names: string[] = [];
    for (const entry of root.body as Dict[]) {
      assertShape(entry, FS_ENTRY_KEYS, "FsEntry");
      expect(["file", "dir", "symlink"].includes(entry.type), "a known entry type").toBe(true);
      names.push(entry.name);
    }
    expect(names.includes("src") && names.includes("Cargo.toml"), `the invented project: ${names}`).toBe(true);
    const src = call(s, got, s.files(STATION, "src/"));
    expect(src.body[0].path, "paths are relative to the workspace, trailing slash or not").toBe("src/lib.rs");

    const text = call(s, got, s.file(STATION, "src/lib.rs", 0));
    expect(text.ok, "a text file reads").toBe(true);
    expect(keys(text.body)).toEqual(["text", "truncated"]);
    expect(text.body.text.includes("split_whitespace"), "the fixed source").toBe(true);
    expect(text.body.truncated).toBe(false);

    const cut = call(s, got, s.file(STATION, "src/lib.rs", 16));
    expect(Array.from(cut.body.text as string).length, "maxBytes cuts the body").toBe(16);
    expect(cut.body.truncated, "and says so").toBe(true);

    const binary = call(s, got, s.file(STATION, "tests/fixtures/latin1.txt", 0));
    expect(keys(binary.body), "text that is not UTF-8 comes back as bytes").toEqual(["bytes", "truncated"]);
    expect(binary.body.bytes instanceof Uint8Array).toBe(true);

    const missing = call(s, got, s.file(STATION, "src/missing.rs", 0));
    expect(missing.ok, "an unknown path fails").toBe(false);
    expect(missing.status, "as the node's error does").toBe(502);
    expect(missing.body.kind).toBe("failed");
    const escape = call(s, got, s.file(STATION, "../README.md", 0));
    expect(escape.ok, "nothing outside the recorded workspace is read").toBe(false);
    const notADir = call(s, got, s.files(STATION, "src/lib.rs"));
    expect(notADir.ok, "a file is not a listing").toBe(false);
  });

  test("the changeset and its diff", () => {
    const s = source();
    const got = results(s);
    const status = call(s, got, s.changesetStatus(STATION, ""));
    expect(status.ok).toBe(true);
    const body: Dict = status.body;
    assertShape(body, CHANGESET_KEYS, "ChangesetStatus");
    expect(keys(body.repo)).toEqual(["branch", "detached", "head"]);
    expect(keys(body.base)).toEqual(["reason", "ref", "sha"]);
    expect(["explicit", "upstream", "default-branch", "head"].includes(body.base.reason)).toBe(true);
    expect(keys(body.uncommitted)).toEqual(["deletions", "files", "insertions"]);
    expect(keys(body.committed)).toEqual(["commits", "deletions", "files", "insertions"]);
    for (const side of ["uncommitted", "committed"]) {
      for (const f of body[side].files as Dict[]) {
        assertShape(f, CHANGESET_FILE_KEYS, "ChangesetFile");
      }
    }
    for (const c of body.committed.commits as Dict[]) {
      assertShape(c, COMMIT_KEYS, "ChangesetCommit");
    }

    const uncommitted = call(s, got, s.changesetDiff(STATION, "uncommitted", ""));
    assertShape(uncommitted.body, DIFF_KEYS, "ChangesetDiff");
    const content: string = uncommitted.body.content;
    expect(content.startsWith("diff --git a/src/lib.rs"), "the uncommitted side is the fix").toBe(true);
    expect(!content.includes("tests/count.rs"), "and only the fix").toBe(true);

    const one = call(s, got, s.changesetDiff(STATION, "committed", "tests/count.rs"));
    const oneContent: string = one.body.content;
    expect(oneContent.startsWith("diff --git a/tests/count.rs"), "one file's diff").toBe(true);
    expect(!oneContent.includes("src/main.rs"), "and nothing else").toBe(true);
    const badSide = call(s, got, s.changesetDiff(STATION, "sideways", ""));
    expect(badSide.ok, "an unknown side is refused").toBe(false);
  });

  test("the changeset against an explicit base and an unknown one", () => {
    const s = source();
    const got = results(s);
    const explicit = call(s, got, s.changesetStatus(STATION, "origin/main"));
    expect(explicit.ok, "the recorded base, named").toBe(true);
    expect(explicit.body.base.ref).toBe("origin/main");
    expect(explicit.body.base.reason, "a named base is explicit, not the upstream").toBe("explicit");
    const unknown = call(s, got, s.changesetStatus(STATION, "origin/nowhere"));
    expect(unknown.ok, "a base the workspace does not have fails").toBe(false);
    expect(unknown.status, "as the node's error does").toBe(502);
    expect(unknown.body.kind).toBe("failed");
  });

  test("an unknown station is not found", () => {
    const s = source();
    const got = results(s);
    const answer = call(s, got, s.health("stn_elsewhere"));
    expect(answer.ok).toBe(false);
    expect(answer.status).toBe(404);
    expect(keys(answer.body), "errors normalise to kind and message").toEqual(["kind", "message"]);
    expect(answer.body.kind).toBe("not_found");
    const stream = s.openTerminal("stn_elsewhere");
    const failures: Dict[] = [];
    stream.failed.connect((reason) => failures.push(reason));
    until(s, () => failures.length > 0);
    expect(failures.length, "a stream to it fails").toBe(1);
    expect(failures[0]?.kind ?? "").toBe("not_found");
    expect(stream.state).toBe("closed");
  });

  test("the log tail arrives line by line", () => {
    const s = source();
    const stream = s.openLogs(STATION);
    const states: string[] = [];
    const lines: string[] = [];
    stream.stateChanged.connect((state) => states.push(state));
    stream.line.connect((text) => lines.push(text));
    expect(stream.state, "a stream starts connecting").toBe("connecting");
    expect(lines.length, "nothing arrives inside the call").toBe(0);
    until(s, () => lines.length >= 55);
    expect(states[0], "then opens").toBe("open");
    expect(lines.length, "every recorded line, the tail and then the follow").toBe(55);
    expect((lines[0] as string).includes("sample-harness"), `in order: ${lines[0]}`).toBe(true);
    expect(!(lines[0] as string).endsWith("\n"), "one line a signal, without its newline").toBe(true);
    stream.close();
    expect(stream.state).toBe("closed");
    expect(states[states.length - 1]).toBe("closed");
  });

  test("the terminal replays echoes typing and plays a command on enter", async () => {
    const s = source();
    const terminal = s.openTerminal(STATION);
    let out: Uint8Array = new Uint8Array();
    terminal.data.connect((bytes) => {
      out = concat(out, bytes);
    });
    const grid = new TermGrid(await cityModule());
    grid.setup(80, 24);
    terminal.data.connect((bytes) => grid.feed(bytes));
    terminal.sendResize(100, 30);
    until(s, () => fromUtf8(out).endsWith("$ "));
    const intro = fromUtf8(out);
    expect(intro.includes("synthetic recording"), "the banner says it is a recording").toBe(true);
    expect(!intro.includes("cargo"), "and it waits at the prompt for Enter").toBe(true);

    out = new Uint8Array();
    terminal.sendInput("ls");
    until(s, () => out.length >= 2);
    expect(fromUtf8(out), "typing is echoed").toBe("ls");
    terminal.sendInput("\u007f");
    until(s, () => out.length >= 5);
    expect(fromUtf8(out.slice(2)), "Backspace rubs a character out").toBe("\b \b");

    out = new Uint8Array();
    terminal.sendInput("\r");
    until(s, () => fromUtf8(out).includes("Finished"));
    const first = fromUtf8(out);
    expect(first.startsWith("\b \b"), "Enter clears what was typed").toBe(true);
    expect(first.includes("cargo build"), "and plays the first recorded command").toBe(true);
    until(s, () => fromUtf8(out).endsWith("$ "));

    out = new Uint8Array();
    terminal.sendInput("\r");
    until(s, () => fromUtf8(out).includes("error"));
    until(s, () => fromUtf8(out).endsWith("$ "));
    expect(fromUtf8(out).includes("FAILED"), "the second is the failing test run").toBe(true);
    let screen = "";
    for (let row = 0; row < 24; row++) {
      for (const run of grid.rowRuns(row)) {
        screen += run.text;
      }
      screen += "\n";
    }
    expect(screen.includes("test result: FAILED. 6 passed; 1 failed"), `TermGrid reads the bytes: ${screen}`).toBe(true);
    terminal.close();
    expect(terminal.state).toBe("closed");
    grid.free();
  });

  test("the terminal ends on ctrl d", () => {
    const s = source();
    const terminal = s.openTerminal(STATION);
    const exits: boolean[] = [];
    terminal.exited.connect(() => exits.push(true));
    until(s, () => terminal.state === "open");
    terminal.sendInput("\u0004");
    until(s, () => exits.length > 0);
    expect(exits.length, "Ctrl-D on an empty line logs out").toBe(1);
    expect(terminal.state).toBe("closed");
  });

  test("the chat replays and answers its permission request", () => {
    const s = source();
    const chat = s.openChat(STATION, "ask");
    const rows: Dict[] = [];
    const events: Dict[] = [];
    const done: number[] = [];
    chat.session.connect((row) => rows.push(row));
    chat.event.connect((event) => events.push(event));
    chat.replayDone.connect((lastSeq) => done.push(lastSeq));
    until(s, () => done.length > 0);
    expect(rows.length, "the session row comes first").toBe(1);
    assertShape(rows[0] as Dict, SESSION_KEYS, "AcpSessionRow");
    expect(rows[0]?.status, "waiting on a permission answer").toBe("waiting");
    expect(done[0], "replay-done carries the last seq").toBe(back(events).seq);

    let request: Dict = {};
    let sawText = false;
    let sawToolCall = false;
    let seq = 0;
    for (const event of events) {
      assertShape(event, EVENT_KEYS, "AcpEvent");
      expect(ACP_EVENT_TYPES.includes(event.type), `a known event type: ${event.type}`).toBe(true);
      expect(event.seq > seq, "seq rises").toBe(true);
      seq = event.seq;
      if (event.type === "state") {
        expect(ACP_STATUSES.includes(event.payload.status)).toBe(true);
      }
      if (event.type === "agent-update") {
        const update: string = event.payload.sessionUpdate;
        sawText = sawText || update === "agent_message_chunk";
        sawToolCall = sawToolCall || update === "tool_call";
      }
      if (event.type === "permission-request") {
        request = event;
      }
    }
    expect(sawText && sawToolCall, "text chunks and a tool call").toBe(true);
    expect(keys(request.payload ?? {}), "one permission request").toEqual(["options", "toolCall"]);
    for (const option of request.payload.options as Dict[]) {
      expect(keys(option)).toEqual(["kind", "name", "optionId"]);
      expect(["allow_once", "allow_always", "reject_once", "reject_always"].includes(option.kind)).toBe(true);
    }

    events.length = 0;
    chat.answer(request.seq, "opt_allow_once");
    expect(events.length, "the answer plays later, not inside the call").toBe(0);
    until(s, () => events.length > 0 && back(events).type === "state" && back(events).payload.status === "idle");
    expect(events[0]?.type, "the hub records the answer first").toBe("permission-answer");
    expect(events[0]?.payload).toEqual({ requestSeq: request.seq, optionId: "opt_allow_once" });
    expect(events[0]?.seq, "continuing the session's seq").toBe((done[0] as number) + 1);
    expect(events[1]?.payload).toEqual({ status: "working" });
    let finished = false;
    for (const event of events) {
      if (event.type === "agent-update" && event.payload.sessionUpdate === "agent_message_chunk") {
        finished = finished || (event.payload.content.text as string).includes("All 7 tests pass");
      }
    }
    expect(finished, "the recorded continuation plays").toBe(true);

    events.length = 0;
    chat.answer(request.seq, "opt_allow_once");
    until(s, () => events.length > 0);
    expect(events[0]?.type, "a second answer is an error event").toBe("error");
    expect(events[0]?.seq, "outside the transcript, as the hub's are").toBe(0);
  });

  test("the chat takes a prompt and a reopened chat replays everything", () => {
    const s = source();
    const chat = s.openChat(STATION, "ask");
    const events: Dict[] = [];
    chat.event.connect((event) => events.push(event));
    until(s, () => events.length > 0 && back(events).type === "state");

    chat.prompt("hello");
    until(s, () => back(events).type === "error");
    expect(back(events).seq, "a prompt while the agent waits is refused, as the hub does").toBe(0);

    chat.cancel();
    until(s, () => back(events).type === "state" && back(events).payload.status === "idle");
    expect(events[events.length - 2]?.type, "cancelling answers the request as cancelled").toBe("permission-answer");
    expect(events[events.length - 2]?.payload.cancelled).toBe(true);

    chat.setMode("accept-edits");
    chat.prompt("What's left to do?");
    until(
      s,
      () => back(events).type === "state" && back(events).payload.status === "idle" && events[events.length - 2]?.type === "agent-update",
    );
    let promptEvent: Dict = {};
    for (const event of events) {
      if (event.type === "user-prompt" && event.payload.text === "What's left to do?") {
        promptEvent = event;
      }
    }
    expect(Object.keys(promptEvent).length > 0, "the prompt joins the transcript").toBe(true);

    chat.close();
    const again = s.openChat(STATION, "ask");
    const replayed: Dict[] = [];
    const rows: Dict[] = [];
    again.event.connect((event) => replayed.push(event));
    again.session.connect((row) => rows.push(row));
    const done: number[] = [];
    again.replayDone.connect((lastSeq) => done.push(lastSeq));
    until(s, () => done.length > 0);
    expect(rows[0]?.mode, "the session kept its mode").toBe("accept-edits");
    expect(rows[0]?.status).toBe("idle");
    expect(back(replayed).seq, "the whole session replays").toBe(done[0]);
    expect(replayed.some((e) => e.seq === promptEvent.seq), "with the new prompt in it").toBe(true);
  });

  test("an empty prompt and an unknown mode are refused", () => {
    const s = source();
    const chat = s.openChat(STATION, "ask");
    const events: Dict[] = [];
    chat.event.connect((event) => events.push(event));
    until(s, () => events.length > 0 && back(events).type === "state");
    chat.cancel();
    until(s, () => back(events).type === "state" && back(events).payload.status === "idle");
    const recorded: number = back(events).seq;

    chat.prompt("");
    until(s, () => back(events).type === "error");
    expect(back(events).seq, "an empty prompt is refused outside the transcript").toBe(0);
    expect(back(events).payload.message, "as the hub refuses an invalid message").toBe("Invalid message.");
    frames(s, 5);
    expect(!events.some((e) => e.type === "user-prompt" && e.seq > recorded), "and nothing is recorded").toBe(true);

    chat.setMode("reckless");
    const refusals = (): Dict[] => events.filter((e) => e.type === "error");
    until(s, () => refusals().length >= 2);
    expect(refusals().length, "an unknown mode is refused too").toBe(2);
    expect(refusals()[1]?.payload.message).toBe("Invalid message.");
    chat.close();
    const again = s.openChat(STATION, "ask");
    const rows: Dict[] = [];
    again.session.connect((row) => rows.push(row));
    until(s, () => rows.length > 0);
    expect(rows[0]?.mode, "and the session keeps its mode").toBe("ask");
  });

  // Ending the session, as `DELETE /api/acp/sessions/:id` does: a waiting
  // request is answered as cancelled, the session ends with the hub's
  // reason, and its chats close. The next chat opens a new, empty session in
  // the mode asked for.
  test("ending the chat and opening a new session", () => {
    const s = source();
    const got = results(s);
    const chat = s.openChat(STATION, "ask");
    const events: Dict[] = [];
    const done: number[] = [];
    chat.event.connect((event) => events.push(event));
    chat.replayDone.connect((lastSeq) => done.push(lastSeq));
    until(s, () => done.length > 0);
    const nowhere = call(s, got, s.endChat("acps_nowhere"));
    expect([nowhere.ok, nowhere.status], "an unknown session is not found").toEqual([false, 404]);
    const ended = call(s, got, s.endChat("acps_sample"));
    expect([ended.ok, ended.status], "ended").toEqual([true, 204]);
    until(s, () => chat.state === "closed");
    expect(chat.state, "and its chat closed, as the hub's bye does").toBe("closed");
    const tail = events.slice(events.length - 2);
    expect(tail[0]?.payload, "the waiting request cancelled").toEqual({ requestSeq: (done[0] as number) - 1, cancelled: true });
    expect(tail[1]?.payload, "then the end").toEqual({ status: "ended", reason: "Ended from the console." });
    const again = call(s, got, s.endChat("acps_sample"));
    expect(again.ok, "ending it again is harmless").toBe(true);

    const fresh = s.openChat(STATION, "accept-edits");
    const rows: Dict[] = [];
    const replayed: Dict[] = [];
    fresh.session.connect((row) => rows.push(row));
    fresh.event.connect((event) => replayed.push(event));
    until(s, () => rows.length > 0);
    assertShape(rows[0] as Dict, SESSION_KEYS, "AcpSessionRow");
    expect(rows[0]?.id !== "acps_sample", `a new session: ${rows[0]?.id}`).toBe(true);
    expect(rows[0]?.mode, "in the mode asked for").toBe("accept-edits");
    expect(rows[0]?.status).toBe("idle");
    expect(
      replayed.map((e) => [e.seq, e.type]),
      "starting its own seq",
    ).toEqual([[1, "state"]]);
    fresh.close();
  });

  // Watching attaches to the open session and replays it, without starting
  // one: once the session has ended, watching fails "No session" and the
  // session stays ended, where opening the chat would start a new one.
  test("watching the chat attaches and never starts a session", () => {
    const s = source();
    const got = results(s);
    const watched = s.watchChat(STATION);
    const rows: Dict[] = [];
    const done: number[] = [];
    watched.session.connect((row) => rows.push(row));
    watched.replayDone.connect((lastSeq) => done.push(lastSeq));
    until(s, () => done.length > 0);
    expect(rows.map((r) => r.id), "the open session, replayed").toEqual(["acps_sample"]);
    watched.close();
    call(s, got, s.endChat("acps_sample"));
    const after = s.watchChat(STATION);
    const failures: Dict[] = [];
    after.failed.connect((reason) => failures.push(reason));
    until(s, () => after.state === "closed");
    expect(failures, "no session to watch").toEqual([StationSource.makeError("not_found", StationSource.NO_SESSION)]);
    const again = s.watchChat(STATION);
    until(s, () => again.state === "closed");
    expect(again.state, "still none: watching started nothing").toBe("closed");
  });

  test("the board stream opens with its snapshot", () => {
    const s = source();
    const got = results(s);
    const boards = call(s, got, s.boards());
    expect(boards.body).toEqual({ boards: [{ id: BOARD, name: "Sample board" }] });
    const agents = call(s, got, s.agents());
    assertShape(agents.body.agents[0], AGENT_KEYS, "AgentRecord");

    const stream = s.board(BOARD);
    const snapshots: Dict[] = [];
    stream.snapshot.connect((state) => snapshots.push(state));
    until(s, () => snapshots.length > 0);
    const snapshot = snapshots[0] as Dict;
    assertShape(snapshot, SNAPSHOT_KEYS, "BoardSnapshot");
    expect(snapshot.name).toBe("Sample board");
    for (const card of snapshot.cards as Dict[]) {
      assertShape(card, CARD_KEYS, "CardView");
      expect(TASK_STATES.includes(card.state), "a known card state").toBe(true);
    }
    for (const gate of snapshot.gates as Dict[]) {
      assertShape(gate, GATE_KEYS, "GateView");
    }
    for (const question of snapshot.elicitations as Dict[]) {
      assertShape(question, ELICITATION_KEYS, "ElicitationView");
      for (const option of question.options as Dict[]) {
        assertShape(option, ELICITATION_OPTION_KEYS, "an elicitation's option");
        expect(typeof option.interactive, "interactive is a flag").toBe("boolean");
      }
      expect((question.options as Dict[]).some((o) => o.interactive), "one option also takes text").toBe(true);
    }
    const atReview = (snapshot.cards as Dict[]).filter((c) => c.currentStageKey === "review");
    expect(atReview.length, "one card at review").toBe(1);
    expect((snapshot.gates as Dict[]).filter((g) => g.status === "pending").length, "one pending gate").toBe(1);
    expect((snapshot.elicitations as Dict[]).filter((e) => e.status === "pending").length, "one open question").toBe(1);

    const history = call(s, got, s.cardActivities(BOARD, "crd_sample_tabs"));
    expect(keys(history.body)).toEqual(["activities", "gates", "handoff"]);
    for (const activity of history.body.activities as Dict[]) {
      assertShape(activity, ACTIVITY_KEYS, "ActivityView");
    }
    expect(history.body.gates[0].id, "the card's gates ride along").toBe("gate_sample");
    stream.close();
  });

  test("resolving the gate plays its result", () => {
    const s = source();
    const got = results(s);
    const stream = s.board(BOARD);
    const events: Dict[] = [];
    stream.boardEvent.connect((event) => events.push(event));
    until(s, () => stream.state === "open");

    const bad = call(s, got, s.resolveGate(BOARD, "gate_sample", "shrug", ""));
    expect(bad.ok, "only the three decisions").toBe(false);
    const answer = call(s, got, s.resolveGate(BOARD, "gate_sample", "approve", "Looks right."));
    expect(answer.ok, "the gate resolves").toBe(true);
    expect(keys(answer.body), "answering with the card").toEqual(["card"]);
    expect(answer.body.card.currentStageKey, "which moves on").toBe("done");
    until(s, () => events.length >= 2);
    for (const event of events) {
      assertShape(event, BOARD_EVENT_KEYS, "the board's event");
    }
    expect(events.map((e) => e.type)).toEqual(["card.advanced", "gate.resolved"]);
    expect(events[1]?.payload.decision).toBe("approve");
    expect((events[1]?.seq as number) > 0 && (events[0]?.seq as number) < (events[1]?.seq as number), "seq rises").toBe(true);

    const again = call(s, got, s.resolveGate(BOARD, "gate_sample", "reject", ""));
    expect(again.ok, "a resolved gate cannot be resolved twice").toBe(false);
    expect(again.status).toBe(409);
    expect(again.body.kind).toBe("conflict");
    const reopened = s.board(BOARD);
    const later: Dict[] = [];
    reopened.snapshot.connect((state) => later.push(state));
    until(s, () => later.length > 0);
    expect(later[0]?.gates[0].status, "a new snapshot holds the result").toBe("resolved");
    expect(later[0]?.gates[0].comment).toBe("Looks right.");
  });

  test("answering the question plays the agents next activities", () => {
    const s = source();
    const got = results(s);
    const stream = s.board(BOARD);
    const events: Dict[] = [];
    stream.boardEvent.connect((event) => events.push(event));
    until(s, () => stream.state === "open");

    const unknown = call(s, got, s.answer(BOARD, "elc_sample", "sideways", ""));
    expect(unknown.ok, "an option must be one offered").toBe(false);
    const answer = call(s, got, s.answer(BOARD, "elc_sample", "array", ""));
    expect(answer.ok, "the question is answered").toBe(true);
    expect(keys(answer.body)).toEqual(["card", "elicitation"]);
    expect(answer.body.elicitation.status).toBe("answered");
    expect(answer.body.elicitation.answer.option).toBe("array");
    expect(answer.body.elicitation.answer.text).toBe(null);
    expect(answer.body.card.state, "the card resumes").toBe("working");
    until(s, () => events.length >= 3);
    expect(events[0]?.type).toBe("elicitation.answered");
    expect(events[1]?.type, "then the agent's recorded next steps").toBe("activity");
    const history = call(s, got, s.cardActivities(BOARD, "crd_sample_json"));
    const types = (history.body.activities as Dict[]).map((a) => a.type);
    expect(types.includes("prompt"), `the answer joins the card's activities: ${types}`).toBe(true);
  });

  test("a move into a full stage is a conflict", () => {
    const s = source();
    const got = results(s);
    const full = call(s, got, s.moveCard(BOARD, "crd_sample_files", "build"));
    expect(full.ok, "Build holds one card").toBe(false);
    expect(full.status).toBe(409);
    expect(full.body.kind).toBe("conflict");
    expect((full.body.message as string).includes("WIP limit"), "the board's own message").toBe(true);
    const moved = call(s, got, s.moveCard(BOARD, "crd_sample_files", "review"));
    expect(moved.ok, "a move elsewhere works").toBe(true);
    expect(moved.body.card.currentStageKey).toBe("review");
    const nowhere = call(s, got, s.moveCard(BOARD, "crd_sample_files", "moon"));
    expect(nowhere.ok, "an unknown stage is refused").toBe(false);
  });

  test("nothing reaches the network", () => {
    // Read the player's own source, sample_source.ts and every file of its
    // helpers under sample/: no network interface is named in any of them,
    // and the only files they name are the recording's.
    const station = join(import.meta.dirname, "..", "src", "core", "station");
    const scripts = [join(station, "sample_source.ts")];
    for (const name of readdirSync(join(station, "sample"))) {
      if (name.endsWith(".ts")) {
        scripts.push(join(station, "sample", name));
      }
    }
    expect(scripts.length, `the source and its six helpers are scanned: ${scripts}`).toBeGreaterThanOrEqual(7);
    for (const path of scripts) {
      const text = readFileSync(path, "utf8");
      const file = path.slice(path.lastIndexOf("/") + 1);
      expect(text.length > 0, `${path} reads`).toBe(true);
      for (const name of [
        "fetch(", "XMLHttpRequest", "WebSocket", "EventSource", "RTCPeerConnection", "sendBeacon",
        "newNetworkObject", "localStorage", "indexedDB", "node:", "user://",
      ]) {
        expect(!text.includes(name), `${file} never mentions ${name}`).toBe(true);
      }
      for (const found of text.matchAll(/[a-z]+:\/\/[A-Za-z_./]*/g)) {
        expect(found[0].startsWith("res://sample_station/"), `${file} names only the recording: ${found[0]}`).toBe(true);
      }
    }

    // And at run time: every network object a source makes goes through
    // StationSource.newNetworkObject, which counts. Playing everything the
    // sample has leaves the count where it was.
    const before = StationSource.networkObjectsCreated;
    const s = source();
    const got = results(s);
    const ids = [
      s.listStations(), s.health(STATION), s.files(STATION, "."),
      s.file(STATION, "Cargo.toml", 0), s.lifecycle(STATION, "restart"),
      s.changesetStatus(STATION, ""), s.changesetDiff(STATION, "committed", ""),
      s.boards(), s.agents(), s.cardActivities(BOARD, "crd_sample_json"),
      s.moveCard(BOARD, "crd_sample_files", "backlog"),
      s.resolveGate(BOARD, "gate_sample", "request_changes", "Split on tabs only."),
      s.answer(BOARD, "elc_sample", "other", "Newline-delimited JSON."),
    ];
    const logs = s.openLogs(STATION);
    const terminal = s.openTerminal(STATION);
    const chat = s.openChat(STATION, "ask");
    const board = s.board(BOARD);
    terminal.sendInput("\r");
    until(s, () => got.size === ids.length);
    for (const callId of ids) {
      expect(got.get(callId)?.ok, `call ${callId} answered from the recording`).toBe(true);
    }
    for (const stream of [logs, terminal, chat, board]) {
      stream.close();
    }
    expect(StationSource.networkObjectsCreated, "no network object was made").toBe(before);

    // The counter is real: making one moves it.
    const probe = StationSource.newNetworkObject(() => new Uint8Array(1));
    expect(StationSource.networkObjectsCreated, "the hook counts what it makes").toBe(before + 1);
    expect(probe instanceof Uint8Array).toBe(true);
    StationSource.networkObjectsCreated = before;
  });

  test("the recording is marked synthetic and holds no real paths", () => {
    const readme = readFileSync(join(GODOT, "sample_station", "README.md"), "utf8");
    expect(readme.includes("synthetic"), "the README says it is synthetic").toBe(true);
    expect(readme.includes("no real station's data"), "and holds no real station's data").toBe(true);
    for (const name of ["station.json", "terminal.cast", "chat.json", "files.json", "logs.txt", "health.json", "changeset.json", "diff.patch", "work.json"]) {
      const text = readFileSync(join(GODOT, "sample_station", name), "utf8");
      expect(text.length > 0, name + " is bundled").toBe(true);
      for (const forbidden of ["/home/", "/Users/", "C:\\\\Users", "Bearer ", "superjackfruit"]) {
        expect(!text.toLowerCase().includes(forbidden.toLowerCase()), `${name} holds no ${forbidden}`).toBe(true);
      }
    }
  });
});
