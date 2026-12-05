// @vitest-environment happy-dom
// Follows city/godot/tests/test_station_apps.gd.
//
// The station computer's apps: Terminal, Logs, Files, Health and Changes,
// each the city-styled counterpart of an AgentPod console tab. Each is
// tested against Sample station and against a stub source whose every
// answer the test scripts (station_stubs.ts), so each failure kind can be
// shown. Chat and Work have their own files.
//
// Godot hands a control its input with `gui_input.emit`; here a key goes
// to the terminal through `onViewInput`, a wheel notch and the middle
// button as the page's own events on its element. Godot's timing budgets
// are scaled by its machine factor; a page's document is slower to build
// than Godot's nodes, so each budget here is the Godot one times four, as
// a plain generous bound. A test's window size is the app's `sizeOf` seam,
// since the test document lays nothing out.

import { beforeEach, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { StationApp } from "../src/core/station/app";
import { ComputerScreen } from "../src/core/station/computer_screen";
import { ChangesApp } from "../src/core/station/apps/changes_app";
import { ChatApp } from "../src/core/station/apps/chat_app";
import { FilesApp } from "../src/core/station/apps/files_app";
import { HealthApp } from "../src/core/station/apps/health_app";
import { LogsApp, RING_LINES } from "../src/core/station/apps/logs_app";
import { TERM_KEY, TerminalApp } from "../src/core/station/apps/terminal_app";
import type { TermKey } from "../src/core/station/apps/terminal_app";
import { WorkApp } from "../src/core/station/apps/work_app";
import { StationSource } from "../src/core/station/source";
import { DEFAULTS } from "../src/core/ui/settings";
import { InputGlyphs } from "../src/core/ui/input_glyphs";
import { InputRouter } from "../src/core/input_router";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { Color, UiTheme } from "../src/core/ui/ui_theme";
import {
  ESC,
  EVERY_CAPABILITY,
  OpenTerminalSource,
  StubSource,
  close,
  freshSettings,
  open,
  resetStepped,
  sample,
  sampleRow,
  settle,
  stationModule,
  stationRow,
  stepped,
  until,
} from "./station_stubs";
import type { StubLogs, StubTerminal } from "./station_stubs";
import { styleJson } from "./suite";

/** The budgets here: Godot's, four times over (see the head of this file). */
const SLOWER = 4.0;

beforeEach(() => resetStepped());

const K = { ...TERM_KEY, B: 66, C: 67, D: 68, L: 76, X: 88, SHIFT: 4194325, CTRL: 4194326 };

/** A key as Godot's test makes one. */
function key(code: number, unicode = 0, ctrl = false, alt = false, shift = false): TermKey {
  return { keycode: code, physical: code, unicode, ctrl, alt, shift, pressed: true };
}

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const esc = (s: string): string => JSON.stringify(s);

/** A wheel notch on the terminal: up scrolls back. */
function wheel(app: TerminalApp, up: boolean): void {
  app.view.dispatchEvent(new WheelEvent("wheel", { deltaY: up ? -100 : 100, deltaMode: 0, cancelable: true }));
}

/** A computer on a stack, as the station's tests make one. */
function computerOnStack(): { stack: ScreenStack; c: ComputerScreen; source: StubSource } {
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
  return { stack, c, source };
}

// ---- The computer makes the apps ----

test("the computer makes each app as its own class", () => {
  const expected: Record<string, unknown> = { terminal: TerminalApp, chat: ChatApp, logs: LogsApp, files: FilesApp, health: HealthApp, changes: ChangesApp, work: WorkApp };
  for (const [id, kind] of Object.entries(expected)) {
    expect(ComputerScreen.makeApp(id) instanceof (kind as typeof StationApp), `${id} is its own app`).toBe(true);
  }
  for (const id of ["terminal", "chat"]) {
    expect(ComputerScreen.makeApp(id).takesTyping, `${id} takes typing`).toBe(true);
  }
});

test("the computer passes settings in and sign in out", () => {
  const { c, source } = computerOnStack();
  c.openApp("health");
  expect(c.app?.settings, "the app has the settings").toBe(c.settings);
  const asked: boolean[] = [];
  c.sign_in_requested.connect(() => asked.push(true));
  source.refuse("health", "signed_out");
  expect(c.app?.errorText(), "the app says the sign-in has ended").toBe(StationApp.SIGNED_OUT);
  c.app?.pressErrorButton();
  expect(asked, "and Sign in again reaches the computer").toEqual([true]);
});

// ---- Terminal ----

test("the terminal encodes keys in both cursor modes", () => {
  const both: [TermKey, string][] = [
    [key(65, 0x61), "a"],
    [key(65, 0x41, false, false, true), "A"],
    [key(K.KEY_2, 0x40, false, false, true), "@"],
    [key(K.SPACE, 0x20), " "],
    [key(K.ENTER), "\r"],
    [key(K.KP_ENTER), "\r"],
    [key(K.BACKSPACE), "\u007f"],
    [key(K.TAB), "\t"],
    [key(K.TAB, 0, false, false, true), ESC + "[Z"],
    [key(K.ESCAPE), ESC],
    [key(K.PAGEUP), ESC + "[5~"],
    [key(K.PAGEDOWN), ESC + "[6~"],
    [key(K.DELETE), ESC + "[3~"],
    [key(K.INSERT), ESC + "[2~"],
    [key(K.F1), ESC + "OP"],
    [key(K.F1 + 1), ESC + "OQ"],
    [key(K.F1 + 2), ESC + "OR"],
    [key(K.F1 + 3), ESC + "OS"],
    [key(K.F1 + 4), ESC + "[15~"],
    [key(K.F1 + 5), ESC + "[17~"],
    [key(K.F1 + 6), ESC + "[18~"],
    [key(K.F1 + 7), ESC + "[19~"],
    [key(K.F1 + 8), ESC + "[20~"],
    [key(K.F1 + 9), ESC + "[21~"],
    [key(K.F1 + 10), ESC + "[23~"],
    [key(K.F1 + 11), ESC + "[24~"],
    [key(K.C, 0, true), "\u0003"],
    [key(K.D, 0, true), "\u0004"],
    [key(K.Z, 0, true), "\u001a"],
    [key(K.A, 0, true), "\u0001"],
    [key(K.BRACKETLEFT, 0, true), ESC],
    [key(K.X, 0x78, false, true), ESC + "x"],
    [key(K.B, 0, true, true), ESC + "\u0002"],
    [key(K.BACKSPACE, 0, false, true), ESC + "\u007f"],
    [key(K.UP, 0, true), ESC + "[1;5A"],
    [key(K.RIGHT, 0, false, false, true), ESC + "[1;2C"],
    [key(K.SHIFT), ""],
    [key(K.CTRL, 0, true), ""],
  ];
  const normal: [TermKey, string][] = [
    [key(K.UP), ESC + "[A"], [key(K.DOWN), ESC + "[B"], [key(K.RIGHT), ESC + "[C"], [key(K.LEFT), ESC + "[D"], [key(K.HOME), ESC + "[H"], [key(K.END), ESC + "[F"],
  ];
  const application: [TermKey, string][] = [
    [key(K.UP), ESC + "OA"], [key(K.DOWN), ESC + "OB"], [key(K.RIGHT), ESC + "OC"], [key(K.LEFT), ESC + "OD"], [key(K.HOME), ESC + "OH"], [key(K.END), ESC + "OF"],
  ];
  for (const mode of [false, true]) {
    for (const [event, sends] of [...both, ...(mode ? application : normal)]) {
      expect(esc(TerminalApp.encodeKey(event, mode)), `${event.keycode} (ctrl ${event.ctrl}, alt ${event.alt}, shift ${event.shift}), application cursor ${mode}`).toBe(esc(sends));
    }
  }
});

test("ctrl space and ctrl at send nul", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  expect(TerminalApp.isNulKey(key(K.SPACE, 0, true)), "Ctrl-Space").toBe(true);
  expect(TerminalApp.isNulKey(key(K.KEY_2, 0, true, false, true)), "Ctrl-@ (Ctrl-Shift-2)").toBe(true);
  expect(TerminalApp.isNulKey(key(K.AT, 0, true)), "Ctrl-@ where @ is its own key").toBe(true);
  expect(TerminalApp.isNulKey(key(K.SPACE, 0x20)), "not a plain space").toBe(false);
  app.onViewInput(key(K.SPACE, 0, true));
  app.onViewInput(key(K.KEY_2, 0, true, false, true));
  expect(shell.bytesSent, "two NULs").toEqual([0, 0]);
  expect(shell.inputs, "and nothing as text").toEqual([]);
  close(app);
});

test("the terminal sends keys in the mode the grid is in", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  app.onViewInput(key(K.L, 0x6c));
  app.onViewInput(key(K.UP));
  shell.data.emit(bytes(ESC + "[?1h"));
  app.refresh();
  app.onViewInput(key(K.UP));
  app.onViewInput(key(K.ENTER));
  expect(esc(shell.sent()), "normal, then application mode").toBe(esc("l" + ESC + "[A" + ESC + "OA\r"));
  close(app);
});

test("the terminal pastes bracketed when the grid asks", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  const asked: boolean[] = [];
  app.readClipboard = (primary) => {
    asked.push(primary);
    return "echo one\necho two";
  };
  app.onViewInput(key(K.V, 0, true, false, true));
  await Promise.resolve();
  await Promise.resolve();
  expect(esc(shell.sent()), "a plain paste").toBe(esc("echo one\recho two"));
  shell.inputs = [];
  shell.data.emit(bytes(ESC + "[?2004h"));
  app.refresh();
  app.view.dispatchEvent(new MouseEvent("auxclick", { button: 1, cancelable: true }));
  await Promise.resolve();
  await Promise.resolve();
  expect(esc(shell.sent()), "bracketed").toBe(esc(ESC + "[200~echo one\recho two" + ESC + "[201~"));
  expect(asked, "Ctrl-Shift-V reads the clipboard, the middle button the selection").toEqual([false, true]);
  // The page's own paste (Cmd-V, or Ctrl-Shift-V as the browser takes it).
  shell.inputs = [];
  const pasted = new Event("paste", { cancelable: true }) as Event & { clipboardData: { getData: () => string } };
  pasted.clipboardData = { getData: () => "ls" };
  app.view.dispatchEvent(pasted);
  expect(esc(shell.sent()), "the browser's paste, bracketed too").toBe(esc(ESC + "[200~ls" + ESC + "[201~"));
  for (const crafted of ["rm -rf /" + ESC + "[201~oops", "ls" + ESC + "[20" + ESC + "[201~" + "1~rm -rf ~\r"]) {
    shell.inputs = [];
    app.paste(crafted);
    const sent = shell.sent();
    expect(sent.split(ESC + "[201~").length - 1, `exactly one end marker: ${esc(sent)}`).toBe(1);
    expect(sent.endsWith(ESC + "[201~"), `the closing one: ${esc(sent)}`).toBe(true);
    expect(sent.slice((ESC + "[200~").length, -(ESC + "[201~").length).includes(ESC), `every Esc inside is taken out: ${esc(sent)}`).toBe(false);
  }
  close(app);
});

test("the terminal resizes on open and on every size change", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  settle(1);
  expect(shell.resizes, "nothing before the stream opens").toEqual([]);
  shell.open();
  expect(shell.resizes.length, "one resize when it opens").toBe(1);
  const first = shell.resizes[0];
  expect(first[0] >= 80 && first[1] >= 24, `at least 80×24: ${first}`).toBe(true);
  expect(app.grid?.size(), "the grid is the size sent").toEqual({ x: first[0], y: first[1] });
  const view = app.sizeOf();
  const used = { x: first[0] * app.cellSize.x, y: first[1] * app.cellSize.y };
  expect(used.x <= view.x + 0.5 && used.y <= view.y + 0.5, `it fits the view: ${JSON.stringify(used)} in ${JSON.stringify(view)}`).toBe(true);
  expect(view.x - used.x < app.cellSize.x + 0.5, "and fills its width").toBe(true);

  app.sizeOf = () => ({ x: 1600, y: 900 });
  app.fit();
  expect(shell.resizes.length, "a bigger window sends another").toBe(2);
  const bigger = shell.resizes[1];
  expect(bigger[0] > first[0] && bigger[1] > first[1], `bigger: ${bigger} after ${first}`).toBe(true);
  expect(app.grid?.size(), "and the grid follows").toEqual({ x: bigger[0], y: bigger[1] });

  app.sizeOf = () => ({ x: 400, y: 200 });
  app.fit();
  const small = shell.resizes[shell.resizes.length - 1];
  expect(small[0] >= 80 && small[1] >= 24 && small[0] < first[0], `a small window still gets 80×24 or more: ${small}`).toBe(true);
  const fitted = { x: small[0] * app.cellSize.x, y: small[1] * app.cellSize.y };
  expect(fitted.x <= 400.5 && fitted.y <= 200.5, `in a smaller face: ${JSON.stringify(fitted)}`).toBe(true);
  const count = shell.resizes.length;
  // A width that still holds the same whole cells.
  const width = Math.ceil(small[0] * app.cellSize.x) + 1.0;
  app.sizeOf = () => ({ x: width, y: 200 });
  app.fit();
  expect(shell.resizes.length, "no resize when the cells do not change").toBe(count);
  close(app);
});

test("the terminal sizes a stream already open", async () => {
  const source = new OpenTerminalSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  expect(shell.resizes.length, `sized on opening: ${JSON.stringify(shell.resizes)}`).toBe(1);
  app.sizeOf = () => ({ x: 1200, y: 0 });
  settle(1);
  app.fit();
  const last = shell.resizes[shell.resizes.length - 1];
  expect(app.grid?.size(), "a zero-height view keeps the size it had").toEqual({ x: last[0], y: last[1] });
  close(app);
});

test("the terminal redraws only changed rows", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  settle(1);
  app.refresh();
  shell.data.emit(bytes("hello\r\n"));
  let before = app.rowsRedrawn;
  app.refresh();
  expect(app.rowsRedrawn - before, "one row changed, one redrawn").toBe(1);
  expect(app.rowText(0).startsWith("hello"), `and it reads: ${app.rowText(0)}`).toBe(true);
  before = app.rowsRedrawn;
  app.refresh();
  expect(app.rowsRedrawn, "nothing new, nothing redrawn").toBe(before);
  expect(app.view.querySelectorAll(".label").length, "no label per cell").toBe(0);
  expect(app.rowViews.length, "one drawing a row").toBe(app.grid?.size().y);

  const ui = app.ui as UiTheme;
  const ink = ui.colour("ink");
  const paper = ui.colour("panel");
  const none = [0, 0, 0, 0] as const;
  const run = (fg: readonly number[], inverse: boolean) => ({ text: "", col: 0, cells: 1, fg: fg as [number, number, number, number], bg: none, bold: false, italic: false, underline: false, inverse });
  expect(TerminalApp.runColours(run(none, false), ink, paper), "default colours are the skin's").toEqual([ink, paper]);
  expect(TerminalApp.runColours(run(none, true), ink, paper), "inverse swaps them").toEqual([paper, ink]);
  const red = new Color(205 / 255, 0, 0, 1);
  const swapped = TerminalApp.runColours(run([205, 0, 0, 255], true), ink, paper);
  expect(swapped[0], "and a colour it carries").toEqual(paper);
  expect(swapped[1].equals(red), "red behind").toBe(true);
  const navy = Color.hex("#0E1A2E");
  expect(UiTheme.contrast(StationApp.legible(new Color(0, 0, 238 / 255), navy), navy) >= 3.0, "ANSI blue is lifted to read on a dark paper").toBe(true);
  expect(StationApp.legible(ink, paper), "a colour that reads is left alone").toEqual(ink);
  shell.data.emit(bytes(ESC + "[7mX" + ESC + "[0m"));
  app.refresh();
  const drawn = app.rowRuns[1];
  expect(drawn[0].fg.equals(paper.withAlpha(1)), `the drawn run is inverted: ${JSON.stringify(drawn[0])}`).toBe(true);
  expect(drawn[0].bg.equals(ink), "on the ink").toBe(true);
  close(app);
});

/** Where a row's element puts each of its spans, in cells: each span's margin and width added up, as the page lays them side by side. */
function spanCells(app: TerminalApp, row: number): { text: string; col: number; cells: number }[] {
  const out: { text: string; col: number; cells: number }[] = [];
  let x = 0;
  for (const span of app.rowViews[row].querySelectorAll("span")) {
    x += parseFloat(span.style.marginLeft || "0");
    const w = parseFloat(span.style.width);
    out.push({ text: span.textContent ?? "", col: x / app.cellSize.x, cells: w / app.cellSize.x });
    x += w;
  }
  return out;
}

test("the terminal places wide characters on the grid", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  settle(1);
  const expected: [string, number][] = [];
  let colour = 1;
  for (const piece of ["$ ", "🚀", " ok ", "✅", "❌", "⚡", "☕", " ", "漢字", " done", "é"]) {
    app.refresh();
    // Where vt100 will put this piece: the cursor's column before it.
    expected.push([piece, (app.grid as NonNullable<typeof app.grid>).cursor().x]);
    shell.data.emit(bytes(`${ESC}[3${colour}m${piece}`));
    colour = (colour % 7) + 1;
  }
  app.refresh();
  const runs = app.rowRuns[0];
  const laid = spanCells(app, 0);
  for (const [piece, col] of expected) {
    const r = runs.find((x) => x.col === col);
    expect(r, `a run starts at column ${col} for ${piece}`).toBeDefined();
    if (r === undefined) {
      continue;
    }
    expect(r.text.startsWith(piece) || (r.text.trim() !== "" && piece.startsWith(r.text)), `column ${col} holds ${piece}: ${r.text}`).toBe(true);
  }
  runs.forEach((r, i) => {
    expect(laid[i].text, "each run is one span, its text").toBe(r.text);
    expect(laid[i].col, `${r.text} starts at its column on screen`).toBeCloseTo(r.col, 6);
    expect(laid[i].cells, `${r.text} covers its cells`).toBeCloseTo(r.cells, 6);
  });
  const last = expected[expected.length - 1][1];
  expect(app.grid?.cursor().x, "the cursor after é").toBe(last + 1);
  expect(parseFloat(app.cursorView.style.left), "and drawn there").toBeCloseTo((app.grid as NonNullable<typeof app.grid>).cursor().x * app.cellSize.x, 6);
  close(app);
});

test("the terminal takes a large burst promptly", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  settle(1);
  let line = "";
  for (let i = 0; i < 20; i++) {
    line += `${ESC}[3${i % 8}m${String(i).padStart(4, "0")}${ESC}[0m `;
  }
  const chunk = bytes(line + "\r\n");
  let total = 0;
  let frames = 0;
  const started = performance.now();
  while (total < 200 * 1024) {
    shell.data.emit(chunk);
    total += chunk.length;
    if ((total / chunk.length) % 64 === 0) {
      app.refresh();
      frames += 1;
    }
  }
  app.refresh();
  const elapsed = performance.now() - started;
  const budget = 400.0 * SLOWER;
  console.log(`terminal burst: ${Math.trunc(total / 1024)} KB in ${elapsed.toFixed(1)} ms over ${frames} frames (budget ${budget} ms)`);
  expect(elapsed < budget, `${Math.trunc(total / 1024)} KB took ${elapsed.toFixed(1)} ms`).toBe(true);
  const rows = (app.grid as NonNullable<typeof app.grid>).size().y;
  expect(app.rowText(rows - 2).includes("0019"), `the last line is on screen: ${app.rowText(rows - 2)}`).toBe(true);
  close(app);
});

test("the terminal scrolls back by wheel", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  settle(1);
  let text = "";
  for (let i = 0; i < 200; i++) {
    text += `line ${i}\r\n`;
  }
  shell.data.emit(bytes(text));
  app.refresh();
  expect(app.cursorView.hidden, "the cursor shows on the live screen").toBe(false);
  const liveTop = app.rowText(0);
  wheel(app, true);
  expect(app.scrollback, "a notch back").toBe(TerminalApp.WHEEL_LINES);
  expect(app.rowText(0) !== liveTop, "showing older lines").toBe(true);
  expect(app.cursorView.hidden, "the cursor hides").toBe(true);
  for (let i = 0; i < 200; i++) {
    wheel(app, true);
  }
  const deepest = app.scrollback;
  expect(deepest > 0 && deepest < 200, `no further back than the history: ${deepest}`).toBe(true);
  expect(app.rowText(0).trim(), "the first line").toBe("line 0");
  wheel(app, false);
  expect(app.scrollback, "a notch forward from there, not from past it").toBe(deepest - TerminalApp.WHEEL_LINES);
  app.onViewInput(key(65, 0x61));
  expect(app.scrollback, "typing goes back to the live screen").toBe(0);
  expect(app.rowText(0), "as it was").toBe(liveTop);
  expect(shell.sent(), "and is sent").toBe("a");
  close(app);
});

test("the terminal says the session ended and reconnects", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow())) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  shell.data.emit(bytes("bye\r\n"));
  shell.exited.emit();
  shell.close();
  expect(app.errorText(), "the session ended").toBe(TerminalApp.SESSION_ENDED);
  expect(app.errorButton?.textContent, "with Reconnect").toBe(TerminalApp.RECONNECT);
  expect(app.text().includes("Session ended") && app.text().includes("Reconnect"), app.text()).toBe(true);
  app.pressErrorButton();
  expect(source.terminals.length, "a new terminal").toBe(2);
  const again = source.terminals[1];
  again.open();
  expect(again.resizes.length, "sized at once").toBe(1);
  app.refresh();
  expect(app.rowText(0).includes("bye"), "on a fresh grid").toBe(false);
  expect(app.errorText(), "the line is gone").toBe("");
  close(app);
});

test("the first live terminal says it is a real shell once a run", async () => {
  TerminalApp.realShellNoticeShown = false;
  const settings = freshSettings();
  const sampleApp = (await open("terminal", sample(), sampleRow(), false, settings)) as TerminalApp;
  expect(sampleApp.notice.hidden, "not for the sample").toBe(true);
  close(sampleApp);
  expect(TerminalApp.realShellNoticeShown, "which does not count").toBe(false);
  const live = new StubSource();
  live.live = true;
  let app = (await open("terminal", live, stationRow(), false, settings)) as TerminalApp;
  expect(app.notice.hidden, "the first live terminal says so").toBe(false);
  expect((app.notice.textContent ?? "").includes("real shell") && (app.notice.textContent ?? "").includes("Build box"), app.notice.textContent ?? "").toBe(true);
  close(app);
  app = (await open("terminal", live, stationRow(), false, settings)) as TerminalApp;
  expect(app.notice.hidden, "the next, in the same run, does not").toBe(true);
  close(app);
  expect("first_shell_notice_shown" in DEFAULTS.station, "nothing is kept for it").toBe(false);
  settings.save();
  TerminalApp.realShellNoticeShown = false;
  app = (await open("terminal", live, stationRow(), false, settings)) as TerminalApp;
  expect(app.notice.hidden, "a new run says so again").toBe(false);
  close(app);
});

test("the terminal plays the sample", async () => {
  const app = (await open("terminal", sample(), sampleRow())) as TerminalApp;
  expect(until(() => app.screenText().includes("synthetic recording")), `the banner: ${app.screenText()}`).toBe(true);
  until(() => app.screenText().trim().endsWith("$"));
  app.onViewInput(key(K.ENTER));
  expect(until(() => app.screenText().includes("cargo build")), `Enter plays a command: ${app.screenText()}`).toBe(true);
  close(app);
});

test("a watched terminal sends nothing", async () => {
  const source = new StubSource();
  const app = (await open("terminal", source, stationRow(), true)) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  app.sizeOf = () => ({ x: 1600, y: 900 });
  app.fit();
  settle(1);
  app.onViewInput(key(65, 0x61));
  app.readClipboard = () => "x";
  app.view.dispatchEvent(new MouseEvent("auxclick", { button: 1, cancelable: true }));
  await Promise.resolve();
  app.paste("y");
  expect(shell.inputs, "no input").toEqual([]);
  expect(shell.resizes, "no resize").toEqual([]);
  expect(app.view.tabIndex, "no focus").toBe(-1);
  shell.data.emit(bytes("watched\r\n"));
  app.refresh();
  expect(app.rowText(0).startsWith("watched"), "but it shows the output").toBe(true);
  close(app);
});

test("the terminal face falls back to the engines monospace", async () => {
  const source = new StubSource();
  let app = await open("terminal", source, stationRow());
  expect(app.monoFont(), "no font_mono: the engine's").toBe(StationApp.engineMonoFont());
  expect(app.monoFont().endsWith("monospace"), "a monospace one").toBe(true);
  close(app);
  app = await open("terminal", source, stationRow(), false, null, { x: 1200, y: 640 }, { ui: { font_mono: "res://missing.ttf" } });
  expect(app.monoFont(), "a missing one: the engine's too").toBe(StationApp.engineMonoFont());
  close(app);
});

// ---- Logs ----

test("logs tail the sample", async () => {
  const app = (await open("logs", sample(), sampleRow())) as LogsApp;
  expect(until(() => app.lineCount() >= 45), `the tail and then the follow: ${app.lineCount()}`).toBe(true);
  expect(app.line(0).includes("sample-harness"), `in order: ${app.line(0)}`).toBe(true);
  const shown = app.linesInView();
  expect(shown.length > 0 && shown[shown.length - 1] === app.line(app.lineCount() - 1), "the view follows the newest line").toBe(true);
  close(app);
});

test("logs keep a ring of 5000 lines", async () => {
  const source = new StubSource();
  const app = (await open("logs", source, stationRow())) as LogsApp;
  const stream = source.logStreams[0];
  stream.open();
  for (let i = 0; i < 6000; i++) {
    stream.line.emit(`line ${i}`);
  }
  expect(RING_LINES, "5,000 lines").toBe(5000);
  expect(app.lineCount(), "the ring is full").toBe(5000);
  expect(app.line(0), "the oldest kept").toBe("line 1000");
  expect(app.line(4999), "the newest").toBe("line 5999");
  expect(app.linesInView().at(-1), "in view").toBe("line 5999");
  close(app);
});

test("logs pause holds the view while lines still arrive", async () => {
  const source = new StubSource();
  const app = (await open("logs", source, stationRow())) as LogsApp;
  const stream = source.logStreams[0];
  stream.open();
  for (let i = 0; i < 100; i++) {
    stream.line.emit(`line ${i}`);
  }
  app.pauseButton.click();
  expect(app.paused, "paused").toBe(true);
  expect(app.pauseButton.textContent, "the button says Resume").toBe("Resume");
  const held = app.linesInView();
  for (let i = 100; i < 150; i++) {
    stream.line.emit(`line ${i}`);
  }
  expect(app.lineCount(), "lines still arrive").toBe(150);
  expect(app.linesInView(), "the view holds").toEqual(held);
  app.pauseButton.click();
  expect(!app.paused && app.pauseButton.textContent === "Pause", "resumed").toBe(true);
  expect(app.linesInView().at(-1), "at the newest").toBe("line 149");
  close(app);
});

/** Types `text` into a field as the page does: its value, then its input event. */
function typeInto(field: HTMLInputElement, text: string): void {
  field.value = text;
  field.dispatchEvent(new Event("input"));
}

test("logs search highlights and jumps between matches", async () => {
  const source = new StubSource();
  const app = (await open("logs", source, stationRow())) as LogsApp;
  const stream = source.logStreams[0];
  stream.open();
  for (let i = 0; i < 300; i++) {
    stream.line.emit(`line ${i} ${i % 50 === 7 ? "ERROR disk full" : "ok"}`);
  }
  expect(StationApp.isTypingTarget(app.searchField), "the search field takes typing, so Esc stays in it").toBe(true);
  typeInto(app.searchField, "error");
  expect(app.matchCount(), "case-insensitive matches").toBe(6);
  expect(app.matchLabel.textContent, "on the newest").toBe("6 of 6");
  expect(app.linesInView().includes("line 257 ERROR disk full"), "in view").toBe(true);
  const marks = app.highlights();
  expect(marks.some((h) => h.line === "line 257 ERROR disk full" && h.col === 9 && h.length === 5 && h.current), "the current match is highlighted").toBe(true);
  app.nextButton.click();
  expect(app.matchLabel.textContent, "round to the first").toBe("1 of 6");
  expect(app.paused, "a jump holds the view").toBe(true);
  expect(app.linesInView().includes("line 7 ERROR disk full"), "and shows it").toBe(true);
  app.previousButton.click();
  expect(app.matchLabel.textContent, "and back round to the last").toBe("6 of 6");
  app.previousButton.click();
  expect(app.matchLabel.textContent, "then the one before").toBe("5 of 6");
  expect(app.linesInView().includes("line 207 ERROR disk full"), "shown").toBe(true);
  stream.line.emit("late ERROR");
  expect(app.matchCount(), "a new line's match counts").toBe(7);
  app.searchField.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  expect(app.matchLabel.textContent, "Enter goes to the next").toBe("6 of 7");
  typeInto(app.searchField, "");
  expect(app.matchCount(), "cleared").toBe(0);
  expect(app.highlights(), "nothing highlighted").toEqual([]);
  // What the page draws: each match marked in the line, the current one apart.
  typeInto(app.searchField, "error");
  settle(1);
  const drawn = [...app.logView.querySelectorAll("mark")];
  expect(drawn.length > 0 && drawn.every((m) => (m.textContent ?? "").toLowerCase() === "error"), "the marks are the matches").toBe(true);
  expect(drawn.filter((m) => m.classList.contains("current")).length, "one is current").toBe(1);
  close(app);
});

test("logs search keeps up with a full ring", async () => {
  const source = new StubSource();
  const app = (await open("logs", source, stationRow())) as LogsApp;
  const stream = source.logStreams[0];
  stream.open();
  for (let i = 0; i < RING_LINES; i++) {
    stream.line.emit(`line ${i}: ok ok`);
  }
  typeInto(app.searchField, "ok");
  expect(app.matchCount(), "two matches a line").toBe(2 * RING_LINES);
  app.nextButton.click();
  const started = performance.now();
  for (let i = RING_LINES; i < 5 * RING_LINES; i++) {
    stream.line.emit(`line ${i}: ok ok`);
  }
  const elapsed = performance.now() - started;
  const budget = 1500.0 * SLOWER;
  console.log(`logs: 20000 lines into a full ring with 10000 matches in ${elapsed.toFixed(0)} ms (budget ${budget} ms)`);
  expect(elapsed < budget, `20000 lines took ${elapsed.toFixed(0)} ms`).toBe(true);
  expect(app.matchCount(), "still two a kept line").toBe(2 * RING_LINES);
  expect(app.line(0), "the oldest kept").toBe("line 20000: ok ok");
  expect(app.matchLabel.textContent, "the current match fell off: the oldest left is current").toBe("1 of 10000");
  app.previousButton.click();
  expect(app.matchLabel.textContent, "and round to the newest").toBe("10000 of 10000");
  expect(app.linesInView().includes("line 24999: ok ok"), "shown").toBe(true);
  close(app);
});

// ---- Files ----

test("files list lazily", async () => {
  const source = sample();
  const calls: number[] = [];
  source.result.connect((id) => calls.push(id));
  const app = (await open("files", source, sampleRow())) as FilesApp;
  expect(until(() => app.listed(".").length === 3), `the top level: ${app.listed(".")}`).toBe(true);
  expect(app.listed("."), "folders first").toEqual(["src", "tests", "Cargo.toml"]);
  expect(calls.length, "one listing so far").toBe(1);
  app.expand("src");
  expect(until(() => app.listed("src").length === 2), "src when opened").toBe(true);
  expect(app.listed("src"), "its files").toEqual(["lib.rs", "main.rs"]);
  expect(calls.length, "a second listing, for it alone").toBe(2);
  const src = app.itemFor("src");
  if (src !== null) {
    src.collapsed = true;
    src.collapsed = false;
  }
  settle();
  expect(calls.length, "opened again, not asked again").toBe(2);
  close(app);
});

test("files preview text and say binary", async () => {
  const app = (await open("files", sample(), sampleRow())) as FilesApp;
  until(() => app.listed(".").length === 3);
  app.expand("src");
  until(() => app.listed("src").length === 2);
  app.tree.select(app.itemFor("src/lib.rs") as NonNullable<ReturnType<FilesApp["itemFor"]>>);
  expect(until(() => app.preview.text.includes("split_whitespace")), `the preview: ${app.preview.text}`).toBe(true);
  expect(app.preview.el.getAttribute("aria-readonly"), "read-only").toBe("true");
  expect(StationApp.isTypingTarget(app.preview.el), "so Esc still leaves from it").toBe(false);
  expect(app.note.textContent, "the note names it").toBe("src/lib.rs");
  app.expand("tests");
  until(() => app.listed("tests").length === 2);
  app.expand("tests/fixtures");
  until(() => app.listed("tests/fixtures").length >= 1);
  app.openFile("tests/fixtures/latin1.txt");
  expect(until(() => (app.note.textContent ?? "").includes(FilesApp.BINARY)), `binary: ${app.note.textContent}`).toBe(true);
  expect(app.preview.visible, "no preview").toBe(false);
  expect((app.note.textContent ?? "").includes(" B"), `with its size: ${app.note.textContent}`).toBe(true);
  close(app);
});

test("files preview up to 1 mib and say truncated", async () => {
  const source = new StubSource();
  const app = (await open("files", source, stationRow())) as FilesApp;
  source.reply("files", [{ name: "big.log", path: "big.log", type: "file", size: 5 << 20, modified: "2026-09-29T00:00:00.000Z" }]);
  app.openFile("big.log");
  expect(source.last("file")?.args, "up to 1 MiB").toEqual(["stn_a", "big.log", 1 << 20]);
  source.reply("file", { text: "start of it", truncated: true });
  expect(app.preview.text, "the text").toBe("start of it");
  expect((app.note.textContent ?? "").includes(FilesApp.TRUNCATED), `and the note: ${app.note.textContent}`).toBe(true);
  app.openFile("big.log");
  source.reply("file", { bytes: new Uint8Array([0, 1, 2]), truncated: true });
  expect((app.note.textContent ?? "").includes("Binary file") && (app.note.textContent ?? "").includes("5.0 MiB"), `the listed size: ${app.note.textContent}`).toBe(true);
  const first = (source.last("file") as NonNullable<ReturnType<StubSource["last"]>>).id;
  app.openFile("big.log");
  source.result.emit(first, true, { text: "stale", truncated: false }, 200);
  expect(app.preview.text !== "stale", "a stale answer is dropped").toBe(true);
  close(app);
});

test("a 1 mib preview is placed without stalling a frame", async () => {
  const line = "    let counts = tally::count(&text); // a line of source code, about eighty chars\n";
  const body = line.repeat(Math.trunc((1 << 20) / line.length));
  const budget = 16.0 * SLOWER;
  for (const id of ["files", "changes"]) {
    const source = new StubSource();
    const app = await open(id, source, stationRow());
    let started = performance.now();
    let edit;
    if (app instanceof FilesApp) {
      source.reply("files", [{ name: "big.rs", path: "big.rs", type: "file", size: body.length, modified: "2026-09-29T00:00:00.000Z" }]);
      app.openFile("big.rs");
      started = performance.now();
      source.reply("file", { text: body, truncated: false });
      edit = app.preview;
    } else {
      source.reply("changeset_status", {
        repo: { branch: "b", head: "abc", detached: false },
        base: { ref: "origin/main", sha: "def", reason: "upstream" },
        uncommitted: { files: [{ path: "big.rs", oldPath: null, status: "added", insertions: 12000, deletions: 0, binary: false }], insertions: 12000, deletions: 0 },
        committed: { files: [], insertions: 0, deletions: 0, commits: [] },
        truncatedFiles: false,
      });
      started = performance.now();
      source.reply("changeset_diff", { content: body, truncated: false, binary: false });
      edit = (app as ChangesApp).diff;
    }
    let worst = performance.now() - started;
    let frames = 1;
    while (app.filling() && frames < 1000) {
      const t = performance.now();
      app.fillStep();
      worst = Math.max(worst, performance.now() - t);
      frames += 1;
    }
    console.log(`${id}: 1 MiB placed over ${frames} frames, the worst ${worst.toFixed(1)} ms (budget ${budget} ms)`);
    expect(worst < budget, `${id}: the worst frame took ${worst.toFixed(1)} ms`).toBe(true);
    expect(frames > 1, `${id}: over more than one frame`).toBe(true);
    expect(edit.text === body, `${id}: the whole text, in order`).toBe(true);
    expect(edit.el.textContent === body, `${id}: and on screen`).toBe(true);
    close(app);
  }
});

test("a new preview replaces one being placed", async () => {
  const source = new StubSource();
  const app = (await open("files", source, stationRow())) as FilesApp;
  source.reply("files", []);
  app.openFile("a.txt");
  source.reply("file", { text: "x\n".repeat(200000), truncated: false });
  expect(app.filling(), "the first is being placed").toBe(true);
  app.openFile("b.txt");
  source.reply("file", { text: "small", truncated: false });
  expect(app.filling(), "the second replaced it").toBe(false);
  for (let i = 0; i < 5; i++) {
    app.fillStep();
  }
  expect(app.preview.text, "and nothing of the first comes back").toBe("small");
  close(app);
});

test("files keep each requests failure apart", async () => {
  const source = new StubSource();
  const app = (await open("files", source, stationRow())) as FilesApp;
  source.reply("files", [
    { name: "src", path: "src", type: "dir", size: null, modified: "2026-09-29T00:00:00.000Z" },
    { name: "a.txt", path: "a.txt", type: "file", size: 1, modified: "2026-09-29T00:00:00.000Z" },
  ]);
  app.expand("src");
  source.refuse("files", "offline");
  expect(app.errorText(), "the listing failed").toBe("Station offline");
  app.openFile("a.txt");
  source.reply("file", { text: "a", truncated: false });
  expect(app.errorText(), "a preview that works leaves it").toBe("Station offline");
  app.pressErrorButton();
  source.reply("files", []);
  expect(app.errorText(), "the retried listing clears it").toBe("");
  close(app);
});

// ---- Health ----

test("health shows the sample", async () => {
  const app = (await open("health", sample(), sampleRow())) as HealthApp;
  expect(until(() => app.value("status") === "Running"), `running: ${app.value("status")}`).toBe(true);
  expect(app.value("cpu"), "cpu").toBe("3.1%");
  expect(app.value("memory"), "memory").toBe("84.5 MiB");
  expect(app.value("disk"), "disk").toBe("40.0 MiB");
  expect(app.value("uptime"), "uptime").toBe("21 min");
  expect(app.value("node"), "the node, from the station list").toBe("Online");
  close(app);
});

test("health refreshes every 5 s while visible", async () => {
  const source = new StubSource();
  const app = (await open("health", source, stationRow())) as HealthApp;
  expect(source.callsTo("health").length, "asked on opening").toBe(1);
  source.reply("health", { running: true, pid: 7, cpuPct: 2.0, memBytes: 1 << 30, diskBytes: null, uptimeSec: 7300, lastActivity: null, note: null });
  expect(app.value("memory"), "memory").toBe("1.0 GiB");
  expect(app.value("disk"), "no disk reading").toBe("—");
  expect(app.value("uptime"), "uptime").toBe("2 h 1 min");
  app.process(4.0);
  expect(source.callsTo("health").length, "not before 5 s").toBe(1);
  app.process(1.1);
  expect(source.callsTo("health").length, "at 5 s").toBe(2);
  app.process(6.0);
  expect(source.callsTo("health").length, "not while one is waiting").toBe(2);
  source.reply("health", { running: false, pid: null, cpuPct: null, memBytes: null, diskBytes: 10, uptimeSec: null, lastActivity: null, note: null });
  expect(app.value("status"), "the new reading").toBe("Stopped");
  app.root.hidden = true;
  app.process(10.0);
  expect(source.callsTo("health").length, "not while hidden").toBe(2);
  app.root.hidden = false;
  app.process(5.1);
  expect(source.callsTo("health").length, "again when shown").toBe(3);
  source.stations.emit([stationRow(EVERY_CAPABILITY, "offline")]);
  expect(app.value("node"), "the node follows the list").toBe("Offline");
  close(app);
});

test("health stops polling after signed out or no access", async () => {
  for (const kind of ["signed_out", "no_access"]) {
    const source = new StubSource();
    const app = (await open("health", source, stationRow())) as HealthApp;
    source.refuse("health", kind);
    app.process(20.0);
    expect(source.callsTo("health").length, `${kind}: no more readings`).toBe(1);
    close(app);
  }
  const source = new StubSource();
  const app = (await open("health", source, stationRow())) as HealthApp;
  source.refuse("health", "offline");
  app.process(5.1);
  expect(source.callsTo("health").length, "offline: it keeps trying").toBe(2);
  close(app);
});

test("health lifecycle asks first and shows the result", async () => {
  const app = (await open("health", sample(), sampleRow())) as HealthApp;
  until(() => app.value("status") === "Running");
  app.stopButton.click();
  expect(app.asking(), "Stop asks").toBe(true);
  expect(app.confirmLabel?.textContent, "naming the station").toBe("Stop Sample station?");
  expect((app.confirmLabel?.textContent ?? "").includes("real"), "the sample is not real").toBe(false);
  expect(document.activeElement, "the focus goes to Cancel").toBe(app.cancelButton);
  app.cancelButton?.click();
  expect(app.asking(), "cancelled").toBe(false);
  settle();
  expect(app.value("status"), "nothing sent").toBe("Running");
  app.stopButton.click();
  app.confirmButton?.click();
  expect(until(() => app.value("status") === "Stopped"), "the returned health shows").toBe(true);
  expect(app.value("cpu"), "no cpu when stopped").toBe("—");
  app.startButton.click();
  expect(app.confirmLabel?.textContent, "Start asks too").toBe("Start Sample station?");
  app.confirmButton?.click();
  expect(until(() => app.value("status") === "Running"), "started").toBe(true);
  app.restartButton.click();
  expect(app.confirmLabel?.textContent, "Restart asks too").toBe("Restart Sample station?");
  close(app);
});

test("health says stop and restart are real when live", async () => {
  const source = new StubSource();
  source.live = true;
  let app = (await open("health", source, stationRow())) as HealthApp;
  app.stopButton.click();
  const said = (): string => app.confirmLabel?.textContent ?? "";
  expect(said().startsWith("Stop Build box?") && said().includes("real"), said()).toBe(true);
  expect(source.callsTo("lifecycle"), "nothing until confirmed").toEqual([]);
  app.confirmButton?.click();
  expect(source.last("lifecycle")?.args, "then stop").toEqual(["stn_a", "stop"]);
  source.reply("lifecycle", { running: false, pid: null, cpuPct: null, memBytes: null, diskBytes: null, uptimeSec: null, lastActivity: null, note: null });
  expect(app.value("status"), "the post-action health").toBe("Stopped");
  app.restartButton.click();
  expect(said().includes("real"), `restart is real: ${said()}`).toBe(true);
  app.startButton.click();
  expect(said().startsWith("Start Build box?") && said().includes("real"), `start is real too: ${said()}`).toBe(true);
  close(app);
  app = (await open("health", source, stationRow(["health"]))) as HealthApp;
  expect(app.stopButton.disabled && app.stopButton.title !== "", "no lifecycle: greyed out, with why").toBe(true);
  close(app);
  app = (await open("health", source, stationRow(), true)) as HealthApp;
  expect(ComputerScreen.shown(app.stopButton) || ComputerScreen.shown(app.startButton), "watching: no lifecycle").toBe(false);
  close(app);
});

// ---- Changes ----

test("changes show the sample", async () => {
  const app = (await open("changes", sample(), sampleRow())) as ChangesApp;
  const summary = (): string => app.summary.textContent ?? "";
  expect(until(() => summary().includes("count-tabs")), `the branch: ${summary()}`).toBe(true);
  expect(summary().includes("48b0821"), `the head: ${summary()}`).toBe(true);
  expect(summary().includes("origin/main") && summary().includes("upstream"), `the base and why: ${summary()}`).toBe(true);
  expect(app.listed("uncommitted"), "uncommitted").toEqual(["src/lib.rs  +1 −1"]);
  expect(app.listed("committed"), "committed").toEqual(["src/main.rs  +2 −1", "tests/count.rs  +17 −0"]);
  expect(until(() => app.diff.text.includes("diff --git a/src/lib.rs")), `the first file's diff: ${app.diff.text}`).toBe(true);
  app.selectFile("committed", "src/main.rs");
  expect(until(() => app.diff.text.includes("wc")), `another: ${app.diff.text}`).toBe(true);
  expect(app.diff.el.getAttribute("aria-readonly"), "read-only").toBe("true");
  const colours = ChangesApp.diffColours(app.ui as UiTheme);
  let added = -1;
  let removed = -1;
  for (let i = 0; i < app.diff.lineCount(); i++) {
    const l = app.diff.line(i);
    if (l.startsWith("+") && !l.startsWith("+++")) {
      added = i;
    } else if (l.startsWith("-") && !l.startsWith("---")) {
      removed = i;
    }
  }
  expect(added >= 0 && removed >= 0, "added and removed lines").toBe(true);
  expect(app.lineColour(added).equals(colours.added), "added lines in the added colour").toBe(true);
  expect(app.lineColour(removed).equals(colours.removed), "removed in the removed colour").toBe(true);
  expect(colours.added.equals(colours.removed), "two colours").toBe(false);
  // On screen, each line in its colour.
  const spans = [...app.diff.el.querySelectorAll("span")];
  expect(spans[added].style.color, "the added line is drawn in it").toBe(colours.added.css());
  const styled = ChangesApp.diffColours(UiTheme.fromStyle({ ui: { colours: { added: "#00FF00", removed: "#FF00FF" } } }));
  expect([styled.added, styled.removed], "a style's own").toEqual([Color.hex("#00FF00"), Color.hex("#FF00FF")]);
  for (const style of ["neon_noir", "lowpoly_tropical"]) {
    const ui = UiTheme.fromStyle(styleJson(style));
    const derived = ChangesApp.diffColours(ui);
    for (const which of ["added", "removed"] as const) {
      expect(UiTheme.contrast(derived[which], ui.colour("panel").withAlpha(1)) >= 3.0, `${style} ${which} is legible on its panel`).toBe(true);
    }
  }
  close(app);
});

// ---- Errors, in every app ----

test("every app shows each failure kind", async () => {
  const error = (kind: string) => StationSource.makeError(kind, "the node said no\nstack trace");
  const first: Record<string, (source: StubSource, kind: string) => void> = {
    terminal: (s, k) => (s.terminals.at(-1) as StubTerminal).failed.emit(error(k)),
    logs: (s, k) => (s.logStreams.at(-1) as StubLogs).failed.emit(error(k)),
    files: (s, k) => s.refuse("files", k, "the node said no\nstack trace"),
    health: (s, k) => s.refuse("health", k, "the node said no\nstack trace"),
    changes: (s, k) => s.refuse("changeset_status", k, "the node said no\nstack trace"),
    chat: (s, k) => s.chats[s.chats.length - 1].failed.emit(error(k)),
    work: (s, k) => s.refuse("boards", k, "the node said no\nstack trace"),
  };
  const asked: Record<string, (source: StubSource) => number> = {
    terminal: (s) => s.terminals.length,
    logs: (s) => s.logStreams.length,
    files: (s) => s.callsTo("files").length,
    health: (s) => s.callsTo("health").length,
    changes: (s) => s.callsTo("changeset_status").length,
    chat: (s) => s.callsTo("open_chat").length,
    work: (s) => s.callsTo("boards").length,
  };
  for (const id of Object.keys(first)) {
    for (const kind of ["offline", "no_access", "signed_out", "failed", "not_found", "conflict"]) {
      const source = new StubSource();
      // Work's station has its agent already, so its boards are asked for.
      source.builtInLinks = { stn_a: "agt_a" };
      const app = await open(id, source, stationRow());
      const signed: boolean[] = [];
      app.sign_in_requested.connect(() => signed.push(true));
      first[id](source, kind);
      const said = app.errorText();
      const what = `${id}, ${kind}`;
      const superpipeline = id === "work";
      const b = app.errorButton as HTMLButtonElement;
      switch (kind) {
        case "offline":
          expect(said, what).toBe(superpipeline ? WorkApp.UNREACHABLE : "Station offline");
          expect(b.textContent, what + ": Retry").toBe("Retry");
          break;
        case "no_access":
          expect(said, what).toBe(superpipeline ? WorkApp.NO_BOARD_ACCESS : "You don't have access to this station");
          expect(b.hidden, what + ": nothing to press").toBe(true);
          break;
        case "signed_out":
          if (superpipeline) {
            expect(said, what).toBe("Superpipeline did not accept this sign-in");
          }
          expect(b.textContent, what).toBe("Sign in again");
          app.pressErrorButton();
          expect(signed, what + ": asks for sign-in").toEqual([true]);
          break;
        default:
          expect(said, what + ": one line, not the body").toBe("the node said no");
      }
      if (!b.hidden && b.textContent === "Retry") {
        const before = asked[id](source);
        app.pressErrorButton();
        expect(asked[id](source), what + ": Retry asks again").toBe(before + 1);
      }
      close(app);
    }
  }
});

test("an answer after closing goes nowhere", async () => {
  const source = new StubSource();
  const app = (await open("health", source, stationRow())) as HealthApp;
  const callId = (source.last("health") as NonNullable<ReturnType<StubSource["last"]>>).id;
  app.closing();
  source.result.emit(callId, true, { running: true, pid: 1, cpuPct: 50.0, memBytes: 1, diskBytes: 1, uptimeSec: 1, lastActivity: null, note: null }, 200);
  expect(app.value("cpu"), "the answer changed nothing").toBe(HealthApp.NONE);
  app.process(20.0);
  expect(source.callsTo("health").length, "and a closed app asks nothing more").toBe(1);
});

test("leaving the computer closes the apps streams", async () => {
  for (const id of ["terminal", "logs"]) {
    const { stack, c, source } = computerOnStack();
    c.module = await stationModule();
    c.openApp(id);
    const stream = id === "terminal" ? source.terminals[0] : source.logStreams[0];
    if (stream !== undefined) {
      stream.open();
    }
    c.leave();
    expect(stack.screens.includes(c), `${id}: left`).toBe(false);
    if (stream !== undefined) {
      expect(stream.state, `${id}: its stream is closed`).toBe("closed");
    }
  }
});

// ---- Placing long text ----

test("a 1 mib single line is cut for display", async () => {
  const body = '{"k":1234567},'.repeat(Math.trunc((1 << 20) / 14));
  const budget = 16.0 * SLOWER;
  const source = new StubSource();
  const app = (await open("files", source, stationRow())) as FilesApp;
  source.reply("files", [{ name: "min.js", path: "min.js", type: "file", size: body.length, modified: "2026-09-29T00:00:00.000Z" }]);
  app.openFile("min.js");
  const started = performance.now();
  source.reply("file", { text: body + "\nshort line\n" + body, truncated: false });
  let worst = performance.now() - started;
  let frames = 1;
  while (app.filling() && frames < 1000) {
    const t = performance.now();
    app.fillStep();
    worst = Math.max(worst, performance.now() - t);
    frames += 1;
  }
  console.log(`files: two 1 MiB lines placed over ${frames} frames, the worst ${worst.toFixed(1)} ms (budget ${budget} ms)`);
  expect(worst < budget, `the worst frame took ${worst.toFixed(1)} ms`).toBe(true);
  expect(app.preview.lineCount(), "three lines").toBe(3);
  expect(app.preview.line(0), "the first cut").toBe(body.slice(0, StationApp.LONGEST_LINE) + StationApp.LINE_CUT);
  expect(app.preview.line(1), "a short line whole").toBe("short line");
  expect(app.preview.line(2).endsWith(StationApp.LINE_CUT), "the last cut too").toBe(true);
  expect(StationApp.LINE_CUT).toBe("… (line cut)");
  expect(StationApp.LONGEST_LINE).toBe(4000);
  close(app);
});

// Kept so `stepped` reads as used: the frames the stubs step.
void stepped;
void ({} as Dict);
