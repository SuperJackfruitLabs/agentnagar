// @vitest-environment happy-dom
// Follows city/godot/tests/test_chat_app.gd.
//
// The station computer's Chat app: the station agent's ACP console
// session, against Sample station and a scripted stub session
// (station_stubs.ts). Godot's mode picker is an OptionButton; here it is a
// list (`<select>`), whose value is the mode. Budgets are Godot's times
// four, as station_apps.test.ts says.

import { beforeEach, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { StationApp } from "../src/core/station/app";
import { ChatApp } from "../src/core/station/apps/chat_app";
import { ComputerScreen } from "../src/core/station/computer_screen";
import { StationSource } from "../src/core/station/source";
import { InputGlyphs } from "../src/core/ui/input_glyphs";
import { InputRouter } from "../src/core/input_router";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { UiTheme } from "../src/core/ui/ui_theme";
import { StubSource, close, frame, freshSettings, open, resetStepped, sample, sampleRow, stationRow, until } from "./station_stubs";
import type { StubChat } from "./station_stubs";

const SLOWER = 4.0;

beforeEach(() => resetStepped());

/** An `AcpEvent` of the hub's shape. */
function acp(seq: number, type: string, payload: Dict): Dict {
  return { sessionId: "acps_a", seq, type, payload, createdAt: `2026-09-29T00:00:${String(seq % 60).padStart(2, "0")}.000Z` };
}

function chunk(seq: number, text: string, update = "agent_message_chunk"): Dict {
  return acp(seq, "agent-update", { sessionUpdate: update, content: { type: "text", text } });
}

function acpState(seq: number, status: string): Dict {
  return acp(seq, "state", { status });
}

/** An `AcpSessionRow` of the hub's shape. */
function sessionRow(status = "idle", mode = "ask", id = "acps_a"): Dict {
  return { id, stationId: "stn_a", userId: "usr_a", mode, status, endedReason: null, createdAt: "2026-09-29T00:00:00.000Z", lastEventAt: "2026-09-29T00:00:05.000Z", title: null, lastSeq: 0 };
}

function permissionRequest(seq: number, auto = false): Dict {
  const payload: Dict = {
    toolCall: { toolCallId: `call_${seq}`, title: "Edit src/lib.rs", kind: "edit", status: "pending" },
    options: [
      { optionId: "opt_allow_once", kind: "allow_once", name: "Allow" },
      { optionId: "opt_reject_once", kind: "reject_once", name: "Reject" },
    ],
  };
  if (auto) {
    payload.auto = true;
  }
  return acp(seq, "permission-request", payload);
}

/** Opens the chat on a stub, whose session replays `events`. */
async function openChat(source: StubSource, events: Dict[], status = "idle", row: Dict = stationRow(), readOnly = false): Promise<ChatApp> {
  const app = (await open("chat", source, row, readOnly)) as ChatApp;
  (source.chats.at(-1) as StubChat).replay(sessionRow(status), events);
  app.flush();
  return app;
}

/** The button named `name` in `card`. */
function option(card: HTMLElement | null, name: string): HTMLButtonElement {
  return (card as HTMLElement).querySelector(`button[name="${name}"]`) as HTMLButtonElement;
}

const shown = (el: Element | null): boolean => ComputerScreen.shown(el);

test("the chat renders every event type", async () => {
  const source = new StubSource();
  const app = await openChat(
    source,
    [
      acpState(1, "idle"),
      acp(2, "user-prompt", { text: "Run the tests." }),
      acpState(3, "working"),
      chunk(4, "I'll run "),
      chunk(5, "the tests."),
      chunk(6, "Reading the suite first.", "agent_thought_chunk"),
      acp(7, "agent-update", { sessionUpdate: "tool_call", toolCallId: "call_1", title: "cargo test", kind: "execute", status: "pending" }),
      acp(8, "agent-update", { sessionUpdate: "tool_call_update", toolCallId: "call_1", status: "completed" }),
      acp(9, "agent-update", {
        sessionUpdate: "plan",
        entries: [
          { content: "Run the tests", status: "completed", priority: "high" },
          { content: "Fix the failure", status: "in_progress", priority: "high" },
          { content: "Run them again", status: "pending", priority: "medium" },
        ],
      }),
      acp(10, "agent-update", { sessionUpdate: "a_future_update", whatever: [1, 2] }),
      permissionRequest(11),
      permissionRequest(12, true),
      acp(13, "error", { message: "provider said: quota for key sk-123 used up", kind: "quota" }),
      acpState(14, "waiting"),
    ],
    "waiting",
  );
  expect(app.rows().map((r) => r[0]), "one row each, the chunks and the tool call's updates joined").toEqual(["prompt", "message", "thought", "tool", "plan", "update", "permission", "permission", "notice"]);
  const texts = app.rows().map((r) => r[1]);
  expect(texts[0], "the player's prompt").toBe("Run the tests.");
  expect(texts[1], "the chunks, joined into one bubble").toBe("I'll run the tests.");
  expect(texts[2].includes("Reading the suite first."), `the thought: ${texts[2]}`).toBe(true);
  for (const part of ["cargo test", "execute", "completed"]) {
    expect(texts[3].includes(part), `the tool call's ${part}: ${texts[3]}`).toBe(true);
  }
  expect(texts[3].includes("pending"), `updated in place: ${texts[3]}`).toBe(false);
  expect(texts[4], "the plan as a checklist").toBe("☑ Run the tests\n◐ Fix the failure\n☐ Run them again");
  expect(texts[5], "an unknown update, quietly").toBe("(update)");
  expect(texts[6].includes("Edit src/lib.rs") && texts[6].includes("Allow") && texts[6].includes("Reject"), `the request with its options: ${texts[6]}`).toBe(true);
  expect(texts[7].includes(ChatApp.ANSWERED_AUTOMATICALLY), `an automatic one shows answered: ${texts[7]}`).toBe(true);
  expect(shown(option(app.permissionCard(12), "Option_opt_allow_once")), "with nothing to choose").toBe(false);
  expect(texts[8], "the error, from its kind").toBe(ChatApp.ERROR_NOTICES.quota);
  expect(app.text().includes("sk-123"), "and not from its message").toBe(false);
  expect(app.statusChip.textContent, "the state on the chip").toBe("Waiting");
  expect(app.status).toBe("waiting");
  // A screen reader follows the transcript as a log.
  expect(app.transcriptBox.getAttribute("role"), "the transcript is a log").toBe("log");
  close(app);
});

test("the chat status chip and signal", async () => {
  const source = new StubSource();
  const app = (await open("chat", source, stationRow())) as ChatApp;
  const seen: string[] = [];
  app.status_changed.connect((s) => seen.push(s));
  const stream = source.chats[0];
  stream.replay(sessionRow("starting"), []);
  let seq = 1;
  for (const status of ["idle", "working", "waiting", "ended"]) {
    stream.event.emit(acpState(seq, status));
    seq += 1;
    expect(app.statusChip.textContent, status).toBe(status.charAt(0).toUpperCase() + status.slice(1));
  }
  expect(seen, "each change, once").toEqual(["starting", "idle", "working", "waiting", "ended"]);
  close(app);
});

test("the chat ignores duplicate seqs and keeps seq order", async () => {
  const source = new StubSource();
  const events = [acpState(1, "idle"), acp(2, "user-prompt", { text: "one" }), acpState(3, "working"), chunk(4, "reply one"), acpState(5, "idle")];
  const app = await openChat(source, events);
  expect(app.rows().length, "a prompt and a reply").toBe(2);
  const stream = source.chats[0];
  stream.replay(sessionRow(), [...events, acp(6, "user-prompt", { text: "two" })]);
  app.flush();
  expect(app.rows().map((r) => r[1]), "the replay added only seq 6").toEqual(["one", "reply one", "two"]);
  stream.event.emit(acp(8, "user-prompt", { text: "four" }));
  stream.event.emit(acp(7, "user-prompt", { text: "three" }));
  stream.event.emit(acp(8, "user-prompt", { text: "four" }));
  app.flush();
  expect(app.rows().map((r) => r[1]), "seq order, and 8 once").toEqual(["one", "reply one", "two", "three", "four"]);
  stream.event.emit(acp(0, "error", { message: "Session is busy — wait for the current turn to finish." }));
  stream.event.emit(acp(0, "error", { message: "Session is busy — wait for the current turn to finish." }));
  app.flush();
  const notices = app.rows().filter((r) => r[0] === "notice");
  expect(notices.length, "each refusal shows; seq 0 is never a duplicate").toBe(2);
  expect(notices[0][1], "in the hub's words").toBe("Session is busy — wait for the current turn to finish.");
  close(app);
});

test("the chat sends the permission answer", async () => {
  let source = new StubSource();
  let app = await openChat(source, [acpState(1, "working"), permissionRequest(2), acpState(3, "waiting")], "waiting");
  const stream = source.chats[0];
  const allow = option(app.permissionCard(2), "Option_opt_allow_once");
  allow.click();
  expect(stream.answers, "the answer names the request's seq and the option").toEqual([[2, "opt_allow_once"]]);
  expect(allow.disabled, "and the options wait for the hub").toBe(true);
  stream.event.emit(acp(4, "permission-answer", { requestSeq: 2, optionId: "opt_allow_once" }));
  app.flush();
  expect(app.rows()[0][1].includes("Allow") && app.rows()[0][1].includes(ChatApp.ANSWERED), `the card says what was chosen: ${app.rows()[0][1]}`).toBe(true);
  expect(shown(allow), "and offers nothing more").toBe(false);
  close(app);

  // Answered as cancelled, when the turn is cancelled.
  source = new StubSource();
  app = await openChat(source, [permissionRequest(1), acp(2, "permission-answer", { requestSeq: 1, cancelled: true })]);
  expect(app.rows()[0][1].includes(ChatApp.CANCELLED), `cancelled: ${app.rows()[0][1]}`).toBe(true);
  close(app);
});

test("the chat plays the sample", async () => {
  const app = (await open("chat", sample(), sampleRow())) as ChatApp;
  expect(until(() => app.status === "waiting"), "the recorded session waits").toBe(true);
  app.flush();
  const card = app.permissionCard(13);
  expect(card !== null, "on its permission request").toBe(true);
  option(card, "Option_opt_allow_once").click();
  expect(
    until(() => {
      app.flush();
      return app.status === "idle" && app.text().includes("All 7 tests pass");
    }),
    "the continuation plays",
  ).toBe(true);
  app.promptField.value = "Anything else?";
  app.sendButton.click();
  expect(
    until(() => {
      app.flush();
      return app.text().includes("Connect your AgentPod to talk to a real agent.");
    }),
    "and a prompt is answered",
  ).toBe(true);
  close(app);
});

test("the chat sends a prompt and cancels", async () => {
  const source = new StubSource();
  const app = await openChat(source, [acpState(1, "idle")]);
  const stream = source.chats[0];
  expect(!app.sendButton.disabled && app.cancelTurnButton.disabled, "idle: send, nothing to cancel").toBe(true);
  expect(app.typingTarget, "the prompt field takes the typing").toBe(app.promptField);
  expect(StationApp.isTypingTarget(app.promptField), "so Esc goes to it").toBe(true);
  expect(app.promptField.getAttribute("aria-label"), "a labelled composer").toBe(ChatApp.PROMPT_HINT);
  app.promptField.value = "   ";
  app.sendButton.click();
  expect(stream.prompts, "nothing to send").toEqual([]);
  app.promptField.value = "Run the tests.";
  app.sendButton.click();
  expect(stream.prompts, "sent").toEqual(["Run the tests."]);
  expect(app.promptField.value, "and the field emptied").toBe("");
  app.promptField.value = "Fix it.";
  app.promptField.focus();
  app.promptField.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(stream.prompts, "Enter sends too").toEqual(["Run the tests.", "Fix it."]);
  stream.event.emit(acpState(2, "working"));
  expect(app.sendButton.disabled && !app.cancelTurnButton.disabled, "working: cancel, no send").toBe(true);
  app.cancelTurnButton.click();
  expect(stream.cancels, "cancelled").toBe(1);
  close(app);
});

test("full auto asks for confirmation", async () => {
  let source = new StubSource();
  let app = await openChat(source, [acpState(1, "idle")]);
  const stream = source.chats[0];
  app.pickMode("accept-edits");
  expect(stream.modes, "accept-edits at once").toEqual(["accept-edits"]);
  app.pickMode("full-auto");
  expect(stream.modes, "full-auto waits").toEqual(["accept-edits"]);
  expect(app.asking(), "and asks").toBe(true);
  const said = (): string => app.confirmLabel?.textContent ?? "";
  expect(said().includes(app.stationName()), `naming the station: ${said()}`).toBe(true);
  expect(said().includes("real"), `not live: ${said()}`).toBe(false);
  app.cancelButton?.click();
  expect(stream.modes, "cancelled: nothing sent").toEqual(["accept-edits"]);
  expect(app.modePicker.value, "the picker put back").toBe("accept-edits");
  app.pickMode("full-auto");
  app.confirmButton?.click();
  expect(stream.modes, "confirmed: sent").toEqual(["accept-edits", "full-auto"]);
  expect(app.mode, "no reply comes, so the app takes it as set").toBe("full-auto");
  close(app);
  source = new StubSource();
  source.live = true;
  app = await openChat(source, [acpState(1, "idle")]);
  app.pickMode("full-auto");
  expect(said().includes("real"), `live: it says it is real: ${said()}`).toBe(true);
  expect(said().includes("Build box"), `naming the live station: ${said()}`).toBe(true);
  close(app);
});

test("the chat opens a new session", async () => {
  const source = new StubSource();
  const app = await openChat(source, [acpState(1, "idle"), acp(2, "user-prompt", { text: "old" }), acp(3, "state", { status: "ended", reason: "Session ended." })]);
  expect(shown(app.newSessionButton), "an ended session offers a new one").toBe(true);
  expect(app.sendButton.disabled, "and takes no prompt").toBe(true);
  expect(app.text().includes(ChatApp.ENDED), `saying it ended: ${app.text()}`).toBe(true);
  source.chats[0].close();
  app.newSessionButton.click();
  expect(source.callsTo("end_chat"), "nothing to end").toEqual([]);
  expect(source.callsTo("open_chat").length, "a new chat opens").toBe(2);
  expect(source.last("open_chat")?.args, "a new one, in the chosen mode").toEqual(["stn_a", "ask", true]);
  source.chats[1].replay(sessionRow("idle", "ask", "acps_b"), [acpState(1, "idle")]);
  app.flush();
  expect(app.rows(), "on an empty transcript").toEqual([]);
  expect(shown(app.newSessionButton), "open again").toBe(false);
  app.menuNewSession();
  expect(app.asking(), "from the menu, it asks while the session is open").toBe(true);
  app.confirmButton?.click();
  expect(source.last("end_chat")?.args, "ends the open session").toEqual(["acps_b"]);
  expect(source.callsTo("open_chat").length, "and waits for that").toBe(2);
  source.reply("end_chat", {});
  expect(source.chats[1].state, "the old stream is closed").toBe("closed");
  expect(source.callsTo("open_chat").length, "then opens a new one").toBe(3);
  expect(source.last("open_chat")?.args[2], "asked for as new").toBe(true);
  expect(app.menu.items.map((i) => i.text), "the menu holds it").toEqual([ChatApp.NEW_SESSION]);
  // Opened, its list is a menu of its items, the first focused, and Esc closes it.
  app.menu.open();
  expect(app.menu.list.getAttribute("role"), "a menu").toBe("menu");
  expect(document.activeElement?.textContent, "its item focused").toBe(ChatApp.NEW_SESSION);
  app.menu.list.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(app.menu.isOpen(), "Esc closes it").toBe(false);
  expect(document.activeElement, "back on its button").toBe(app.menu.button);
  close(app);
});

test("a watched chat sends nothing", async () => {
  const source = new StubSource();
  const app = await openChat(source, [acpState(1, "working"), permissionRequest(2), acpState(3, "waiting")], "waiting", stationRow(), true);
  expect(app.promptField.readOnly && app.promptField.tabIndex === -1, "no typing").toBe(true);
  expect(shown(app.sendButton) || shown(app.modePicker.button), "no controls").toBe(false);
  expect(shown(option(app.permissionCard(2), "Option_opt_allow_once")), "no answers").toBe(false);
  app.sendPrompt();
  app.pickMode("full-auto");
  expect(source.chats[0].prompts, "nothing sent").toEqual([]);
  expect(source.chats[0].modes, "nothing switched").toEqual([]);
  close(app);
});

test("the chat shows a failed stream", async () => {
  const source = new StubSource();
  const app = (await open("chat", source, stationRow())) as ChatApp;
  source.chats[0].failed.emit(StationSource.makeError("offline", "gone"));
  expect(app.errorText(), "offline").toBe(StationApp.OFFLINE);
  app.pressErrorButton();
  expect(source.callsTo("open_chat").length, "Retry opens it again").toBe(2);
  expect(source.last("open_chat")?.args[2], "the open session, not a new one").toBe(false);
  source.chats[1].to("offline");
  expect(app.statusChip.textContent, "a dropped stream says it is reconnecting").toBe(ChatApp.RECONNECTING);
  close(app);
});

test("a long session stays responsive", async () => {
  const source = new StubSource();
  const app = (await open("chat", source, stationRow())) as ChatApp;
  const events: Dict[] = [];
  let seq = 0;
  for (let turn = 0; turn < 60; turn++) {
    events.push(acp(++seq, "user-prompt", { text: `Turn ${turn}: run the tests and fix what fails.` }));
    events.push(acpState(++seq, "working"));
    for (let c = 0; c < 8; c++) {
      events.push(chunk(++seq, `Part ${c} of a longer reply, with some words in it. `));
    }
    events.push(acp(++seq, "agent-update", { sessionUpdate: "tool_call", toolCallId: `call_${turn}`, title: "cargo test", kind: "execute", status: "pending" }));
    events.push(acp(++seq, "agent-update", { sessionUpdate: "tool_call_update", toolCallId: `call_${turn}`, status: "completed" }));
    events.push(acpState(++seq, "idle"));
  }
  const budget = 16.0 * SLOWER;
  const started = performance.now();
  source.chats[0].replay(sessionRow(), events);
  const intake = performance.now() - started;
  let worst = intake;
  let frames = 1;
  while (app.drawing() && frames < 1000) {
    const t = performance.now();
    frame();
    worst = Math.max(worst, performance.now() - t);
    frames += 1;
  }
  console.log(`chat: ${events.length} events taken in ${intake.toFixed(1)} ms, drawn over ${frames} frames, the worst ${worst.toFixed(1)} ms (budget ${budget} ms)`);
  expect(worst < budget, `the worst frame took ${worst.toFixed(1)} ms`).toBe(true);
  expect(app.rows().length, "a prompt, a reply and a tool call a turn").toBe(60 * 3);
  const stream = source.chats[0];
  stream.event.emit(acp(seq + 1, "user-prompt", { text: "Write a long reply." }));
  for (let c = 0; c < 400; c++) {
    stream.event.emit(chunk(seq + 2 + c, `word${c} `));
  }
  frame();
  expect(app.rows().length, "one more prompt and one bubble").toBe(60 * 3 + 2);
  const last = app.rows()[app.rows().length - 1][1];
  expect(last.startsWith("word0 word1 ") && last.endsWith("word399 "), "the whole reply").toBe(true);
  close(app);
});

test("the computer passes the chat status on", () => {
  const stack = new ScreenStack(document.body);
  stack.router = new InputRouter();
  stack.setTheme(UiTheme.fromStyle({}));
  const source = new StubSource();
  const c = new ComputerScreen();
  c.settings = freshSettings();
  c.glyphs = new InputGlyphs();
  c.platform = "desktop";
  c.touch = false;
  stack.push(c);
  c.open({ target: "seat:w2", kind: "workstation", binding: {} }, source);
  source.reply("list_stations", { stats: {}, agents: [stationRow()] });
  c.choose(0);
  const seen: string[] = [];
  c.chat_status_changed.connect((s) => seen.push(s));
  c.openApp("chat");
  source.chats[0].replay(sessionRow("idle"), [acpState(1, "idle"), acpState(2, "working")]);
  expect(c.chatStatus, "the computer holds the status").toBe("working");
  expect(seen, "and says when it changes").toEqual(["idle", "working"]);
});

test("watching attaches and never opens a session", async () => {
  const source = new StubSource();
  const app = (await open("chat", source, stationRow(), true)) as ChatApp;
  expect(source.callsTo("watch_chat").length, "it attaches").toBe(1);
  expect(source.callsTo("open_chat"), "and opens nothing").toEqual([]);
  source.chats[0].failed.emit(StationSource.makeError("not_found", StationSource.NO_SESSION));
  expect(app.errorText(), "no session is not an error").toBe("");
  expect(app.statusChip.textContent, "it says so").toBe(ChatApp.NO_SESSION);
  source.chats[source.chats.length - 1].failed.emit(StationSource.makeError("offline", "gone"));
  expect(app.errorText(), "a real failure shows").toBe(StationApp.OFFLINE);
  app.pressErrorButton();
  expect(source.callsTo("watch_chat").length, "Retry attaches again").toBe(2);
  expect(source.callsTo("open_chat"), "and still opens nothing").toEqual([]);
  app.menuNewSession();
  expect(source.callsTo("open_chat"), "nor does the menu, watching").toEqual([]);
  close(app);
  const watched = (await open("chat", sample(), sampleRow(), true)) as ChatApp;
  expect(until(() => watched.status === "waiting"), "the sample's session shows").toBe(true);
  close(watched);
});

test("a tool call ends a bubble", async () => {
  const source = new StubSource();
  const app = await openChat(source, [chunk(1, "Before. "), acp(2, "agent-update", { sessionUpdate: "tool_call", toolCallId: "c", title: "ls", kind: "read", status: "pending" }), chunk(3, "After.")]);
  expect(app.rows().map((r) => r[0]), "two bubbles").toEqual(["message", "tool", "message"]);
  expect(app.rows()[2][1], "the second holds only what came after").toBe("After.");
  close(app);
});

test("an unknown event type is quiet", async () => {
  const source = new StubSource();
  const app = await openChat(source, [acp(1, "a-future-event", { anything: true }), chunk(2, "Still here.")]);
  expect(app.rows(), "quiet, then the rest").toEqual([["update", ChatApp.UPDATE], ["message", "Still here."]]);
  close(app);
});

test("refusals stay across a redraw", async () => {
  const source = new StubSource();
  const app = await openChat(source, [acp(1, "user-prompt", { text: "one" }), acp(3, "user-prompt", { text: "three" })]);
  const stream = source.chats[0];
  stream.event.emit(acp(0, "error", { message: "Session is busy." }));
  stream.event.emit(acp(2, "user-prompt", { text: "two" }));
  expect(app.rows().map((r) => r[1]), "the late event in its place, the refusal still after what it followed").toEqual(["one", "two", "three", "Session is busy."]);
  close(app);
});

test("permission options come back when the stream reopens", async () => {
  const source = new StubSource();
  const app = await openChat(source, [permissionRequest(1), acpState(2, "waiting")], "waiting");
  const stream = source.chats[0];
  const allow = option(app.permissionCard(1), "Option_opt_allow_once");
  allow.click();
  expect(allow.disabled, "waiting for the hub").toBe(true);
  stream.to("offline");
  stream.to("open");
  expect(allow.disabled, "back once the stream is").toBe(false);
  close(app);
});

test("picking a mode puts away the full auto question", async () => {
  const source = new StubSource();
  const app = await openChat(source, [acpState(1, "idle")]);
  app.pickMode("full-auto");
  expect(app.asking(), "full auto asks").toBe(true);
  app.pickMode("accept-edits");
  expect(app.asking(), "put away").toBe(false);
  expect(source.chats[0].modes, "only the second was sent").toEqual(["accept-edits"]);
  expect(app.modePicker.value).toBe("accept-edits");
  close(app);
});

test("a 64 kib reply streamed a chunk a frame", async () => {
  const source = new StubSource();
  const app = await openChat(source, [acpState(1, "working")], "working");
  const stream = source.chats[0];
  const paragraph = "A sentence of an agent's long reply, with ordinary words in it and some `code`. ".repeat(8);
  let text = "";
  while (text.length < 64 * 1024) {
    text += paragraph + "\n\n";
  }
  const budget = 16.0 * SLOWER;
  let worst = 0.0;
  let seq = 2;
  let at = 0;
  while (at < text.length) {
    const t = performance.now();
    stream.event.emit(chunk(seq, text.slice(at, at + 256)));
    frame();
    worst = Math.max(worst, performance.now() - t);
    seq += 1;
    at += 256;
  }
  console.log(`chat: a ${Math.trunc(text.length / 1024)} KiB reply over ${seq - 2} chunks, the worst frame ${worst.toFixed(1)} ms (budget ${budget} ms)`);
  expect(worst < budget, `the worst frame took ${worst.toFixed(1)} ms`).toBe(true);
  expect(app.rows().length, "one bubble").toBe(1);
  expect(app.rows()[0][1], "the whole reply").toBe(text);
  close(app);
});
