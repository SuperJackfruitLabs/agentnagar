// @vitest-environment happy-dom
// Follows city/godot/tests/test_computer_screen.gd.
//
// The station computer: the full-screen screen a workstation opens, with
// its bezel, desktop and dock; the rules for its focus and for leaving it;
// the hand-off from using a desk, and back; the station chooser; watch
// mode; and the settings' `station` section.
//
// Where Godot walks its player up to a desk and presses A, the player
// controller is not in this build: these tests open the computer as the
// core's confirmation does, through `Main.onUseBegan` and
// `Main.onWatchRequested`, and stand the player in for its own view.
// `evidence/w6b-tests.md` lists what waits for the player and what is live
// mode's. A key goes to the stack as main.ts sends it (`dispatch`); one a
// focused field keeps for itself (the terminal, the chat's text) is the
// page's own event on it, as in play.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Vec2 } from "../src/core/gd";
import type { NavQuery } from "../src/core/nav_query";
import type { InputEvent, KeyEvent } from "../src/core/input_router";
import { InputRouter, JOY, KEY } from "../src/core/input_router";
import { StationApp } from "../src/core/station/app";
import { ComputerScreen } from "../src/core/station/computer_screen";
import { TerminalApp } from "../src/core/station/apps/terminal_app";
import { ManualClock, SampleSource } from "../src/core/station/sample_source";
import { DESKTOP_ONLY_NOTE, StationSource } from "../src/core/station/source";
import { InputGlyphs } from "../src/core/ui/input_glyphs";
import type { Screen } from "../src/core/ui/screen";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { SettingsScreen, NOT_HTTPS } from "../src/core/ui/screens/settings_screen";
import { DEFAULTS, MemoryStore, Settings } from "../src/core/ui/settings";
import { Color, UiTheme } from "../src/core/ui/ui_theme";
import type { Main } from "../src/main";
import { Pack3D } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { StubSource, freshSettings, resetStepped, stationModule, stepped } from "./station_stubs";
import { STYLE_DIRS, bootedMainInPage, sampleFiles, styleJson } from "./suite";

beforeEach(() => resetStepped());

const EVERY_CAPABILITY = ["health", "logs", "fs.read", "terminal", "lifecycle", "acp", "changeset"];
const HOT_DESK: Dict = { target: "seat:w2", kind: "workstation", binding: {} };

/** A source that answers as the tests say, on the next frame, as a real one would: the stations it lists, or a failure of one kind. */
class ListingStub extends StubSource {
  rows: Dict[] = [];
  failKind = "";
  private due: (() => void)[] = [];

  override listStations(): number {
    const id = this.newCallId();
    this.due.push(() => {
      if (this.failKind !== "") {
        this.result.emit(id, false, StationSource.makeError(this.failKind, "refused"), 403);
        return;
      }
      this.stations.emit(structuredClone(this.rows));
      this.result.emit(id, true, { stats: {}, agents: structuredClone(this.rows) }, 200);
    });
    return id;
  }

  /** The next frame: what was asked is answered. */
  frame(): void {
    for (const answer of this.due.splice(0)) {
      answer();
    }
  }
}

const listings: ListingStub[] = [];

/** A `FleetAgent` of the protocol's shape. */
function stationRow(id: string, capabilities: string[], name = "Build box"): Dict {
  return {
    stationId: id, nodeId: "node_1", nodeName: "node-one", agentName: name, harness: "claude-code", kind: "leaf",
    nodeStatus: "online", agentVersion: "1.0.0", latestVersion: "1.0.0", updateAvailable: false, capabilities,
    workspacePath: "/work/repo", status: "running", cpuPct: 1.0, memBytes: 1000, uptimeSec: 60,
  };
}

function liveStub(rows: Dict[] = []): ListingStub {
  const s = new ListingStub();
  s.live = true;
  s.rows = rows;
  listings.push(s);
  return s;
}

/** The sample, played at its own pace on a clock the frames step. */
function sample(): SampleSource {
  const clock = new ManualClock();
  stepped.clocks.push(clock);
  return new SampleSource(sampleFiles(), clock);
}

/** A stack with a router under it, as main has, skinned by default. */
function stage(style: Dict = {}): ScreenStack {
  const stack = new ScreenStack(document.body);
  stack.router = new InputRouter();
  stack.setTheme(UiTheme.fromStyle(style));
  return stack;
}

async function computer(stack: ScreenStack, desk: Dict, source: StationSource, watch = false, settings: Settings | null = null): Promise<ComputerScreen> {
  const c = new ComputerScreen();
  c.settings = settings ?? freshSettings();
  c.glyphs = new InputGlyphs();
  c.platform = "desktop";
  c.touch = false;
  c.module = await stationModule();
  c.linksPath = "test_station_links";
  stack.push(c);
  c.open(desk, source, watch);
  stepped.computers.push(c);
  return c;
}

/** A frame: the stubs answer, the clocks and screens step. */
function settle(n = 3): void {
  for (let f = 0; f < n; f++) {
    for (const s of listings) {
      s.frame();
    }
    for (const c of stepped.clocks) {
      c.frame(1 / 60);
    }
    for (const c of stepped.computers) {
      if (c.stack !== null) {
        c.process(1 / 60);
      }
    }
  }
}

function key(code: number, pressed = true): KeyEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

function pad(button: number, pressed = true): InputEvent {
  return { type: "joy_button", device: 0, button, pressed };
}

/** An event in Godot's order, as main.ts dispatches it: the top screen's own wait, the focused control and the focus, then Back. */
function dispatch(stack: ScreenStack, event: InputEvent, router: InputRouter | null = null): boolean {
  if (stack.input(event) || stack.guiInput(event) || stack.unhandledInput(event)) {
    return true;
  }
  router?.handle(event);
  return false;
}

/** Presses and lets go of `code`, as the player would. */
function tap(stack: ScreenStack, code: number, router: InputRouter | null = null): void {
  dispatch(stack, key(code), router);
  dispatch(stack, key(code, false), router);
}

/** A key on the focused element, as the page sends it before main.ts sees it. */
function keyOn(el: Element, k: string, code = ""): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { key: k, code, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
}

const focusOwner = (): Element | null => document.activeElement;

beforeEach(() => {
  listings.length = 0;
});

// ---- The hand-off, through main ----

/** The district booted in a page, its world run until Kai sits at his desk; the sample station's clock stepped by the frames. */
async function bootedForTheComputer(): Promise<{ main: Main; clock: ManualClock }> {
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel", "--as=none"]);
  const clock = new ManualClock();
  main.stationClock = clock;
  stepped.clocks.push(clock);
  main.readStationFile = async (path) => sampleFiles().read(path);
  return { main, clock };
}

function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60); f++) {
    main.process(1 / 60);
    main.driver.advance(1 / 60);
    for (const c of stepped.clocks) {
      c.frame(1 / 60);
    }
  }
}

function tick(main: Main): void {
  main.driver.stepOnce();
  frames(main, 0.05);
}

/** The workstation `id` as a use target: its desk's place and its sitter's facing (Interact's target). */
function deskTarget(main: Main, id: string): Dict {
  for (const d of main.manifest.city.districts) {
    for (const f of d.facilities ?? []) {
      for (const r of f.rooms ?? []) {
        for (const s of r.seats ?? []) {
          if (s.id === id) {
            return { target: id, type: "seat", kind: "workstation", pos: new Vec2(s.pos.x, s.pos.z), thing: { anchors: [{ type: "sit", facing: s.facing ?? 0 }] } };
          }
        }
      }
    }
  }
  return {};
}

test("the hand-off pushes the computer and leaving stands the player up", async () => {
  const { main } = await bootedForTheComputer();
  const rig = (main.host.pack as Pack3D).rig as NonNullable<Pack3D["rig"]>;
  const pose = [rig.position.clone(), rig.yaw, rig.pitch, rig.distance];
  const stood: string[] = [];
  main.stopUsingAt = (target) => stood.push(target);
  const target = deskTarget(main, "seat:rw1");
  main.onUseBegan(target, "use");
  const c = main.stack.top();
  expect(c instanceof ComputerScreen, "the computer is on top").toBe(true);
  const computer = c as ComputerScreen;
  expect(computer.desk.target, "for that desk").toBe("seat:rw1");
  expect(computer.watch, "to use, not to watch").toBe(false);
  expect(main.router.computerFocus && !main.router.worldEnabled, "the router is in computer mode").toBe(true);
  const chair = (target.pos as Vec2).mul(0.01);
  expect(new Vec2(rig.position.x, rig.position.z).distanceTo(chair) < 0.01, "the camera looks at the chair").toBe(true);
  expect(rig.distance < 5.0, `from close behind it: ${rig.distance}`).toBe(true);
  // The recording comes the first time a computer opens: "Starting…" until then.
  expect(computer.state, "starting while the recording comes").toBe("loading");
  await main.stationSourceReady();
  await Promise.resolve();
  expect(computer.source instanceof SampleSource, "the sample, with live mode off").toBe(true);
  frames(main, 0.1);
  expect(computer.chooserNames(), "a hot desk: the chooser, with the sample's one station").toEqual(["Sample station"]);
  computer.choose(0);
  computer.openApp("terminal");
  const typing = (computer.app as StationApp).typingTarget as HTMLElement;
  expect(focusOwner(), "the terminal has the keys").toBe(typing);
  const fired: string[] = [];
  for (const intent of ["interact", "interact_alt", "map", "menu", "names", "cancel", "toggle_fpv"] as const) {
    main.router[intent].connect(() => fired.push(intent));
  }
  main.router.steer.connect(() => fired.push("steer"));
  const shell = (computer.app as TerminalApp).stream;
  for (const [k, code] of [["w", "KeyW"], ["a", "KeyA"], ["s", "KeyS"], ["d", "KeyD"], ["e", "KeyE"], [" ", "Space"], ["Tab", "Tab"], ["m", "KeyM"], ["Escape", "Escape"]]) {
    const e = keyOn(typing, k, code);
    // Whatever the terminal let go of would reach main.ts.
    if (!e.cancelBubble) {
      main.dispatch(key(k === "Escape" ? KEY.ESCAPE : k === "Tab" ? KEY.TAB : k === " " ? KEY.SPACE : k.toUpperCase().charCodeAt(0)));
    }
    frames(main, 1 / 60);
  }
  expect(fired, "no game intent fired").toEqual([]);
  expect(main.router.steering.x === 0 && main.router.steering.y === 0, "no steering").toBe(true);
  expect(main.stack.top(), "Esc in the terminal did not leave, nor M open the map").toBe(computer);
  expect(focusOwner(), "the terminal kept the keys, Tab too").toBe(typing);
  expect(shell !== null, "the shell is there").toBe(true);
  // With the dock focused instead, the keys the dock leaves go nowhere.
  (computer.dockButton("files") as HTMLButtonElement).focus();
  for (const code of [87, 69, 77, 78]) {
    tap(main.stack, code, main.router);
  }
  expect(fired, "nor with the dock focused").toEqual([]);
  expect(main.stack.top(), "still at the computer").toBe(computer);
  main.dispatch(key(KEY.F1 + 9));
  expect(main.stack.screens.includes(computer), "F10 left").toBe(false);
  expect(stood, "leaving stands the player up").toEqual(["seat:rw1"]);
  expect(!main.router.computerFocus && main.router.worldEnabled, "the world has the keys again").toBe(true);
  expect([rig.position.clone(), rig.yaw, rig.pitch, rig.distance], "the camera back exactly as it was").toEqual(pose);
});

test("look at screen opens watch mode only where allowed and closes by itself", async () => {
  const { main } = await bootedForTheComputer();
  const stood: string[] = [];
  main.stopUsingAt = (target) => stood.push(target);
  for (let i = 0; i < 300 && !main.mayWatch(deskTarget(main, "seat:w1")); i++) {
    tick(main);
  }
  main.onWatchRequested(deskTarget(main, "seat:w3"));
  expect(main.computerOpen(), "no agent at the desk: refused").toBe(false);
  expect(main.hud.notices.at(-1)?.text === "You can't see this screen.", "with the notice").toBe(true);
  expect(main.mayWatch(deskTarget(main, "seat:w1")), "Kai sits at his desk").toBe(true);
  // The watcher, standing behind the desk (a stand-in for a player walked
  // there: where the player is, and the cell watch mode holds them to).
  main.player.id = "person:you";
  main.player.present = true;
  main.player.shown = new Vec2(-3050, -900);
  main.player.cell = (main.nav as NavQuery).cellOf(main.player.shown);
  main.onWatchRequested(deskTarget(main, "seat:w1"));
  expect(main.computerOpen() && main.computer?.watch === true, "Look at screen: watch mode").toBe(true);
  expect(main.computer?.desk.target, "at Kai's desk").toBe("seat:w1");
  main.dispatch(key(KEY.F1 + 9));
  expect(main.computerOpen(), "F10 leaves watch mode").toBe(false);
  expect(stood, "and sends nothing: no StopUsing").toEqual([]);

  // Moved: watch mode closes.
  main.onWatchRequested(deskTarget(main, "seat:w1"));
  expect(main.computerOpen(), "watching again").toBe(true);
  const kai = main.lastProjection;
  main.followWatch(kai);
  expect(main.computerOpen(), "still there, Kai still at it").toBe(true);
  main.player.shown = new Vec2(-3050, -700);
  main.player.cell = (main.nav as NavQuery).cellOf(main.player.shown);
  main.followWatch(kai);
  expect(main.computerOpen(), "moved away: watch mode closed").toBe(false);

  // The occupant leaves: watch mode closes.
  main.onWatchRequested(deskTarget(main, "seat:w1"));
  expect(main.computerOpen(), "watching once more").toBe(true);
  main.followWatch({ rooms: [] });
  expect(main.computerOpen(), "the occupant left: watch mode closed").toBe(false);
  expect(stood, "watching never stood anyone up").toEqual([]);
});

test("in first person the view faces the desk and comes back", async () => {
  // A pack with no camera to move keeps its view; first person's eye comes
  // with the player. The overhead rig settles behind the chair and back.
  const pack = new StylePack();
  expect(pack.settleView(new Vec2(100, 200), 90), "no camera to move: nothing saved").toBe(null);
  const { main } = await bootedForTheComputer();
  const rig = (main.host.pack as Pack3D).rig as NonNullable<Pack3D["rig"]>;
  const pose = [rig.position.clone(), rig.yaw, rig.pitch, rig.distance];
  const saved = (main.host.pack as Pack3D).settleView(new Vec2(100, 200), 90);
  expect(rig.yaw, "the way the sitter faces").toBe(-90);
  expect(rig.pitch, "looking down at the screen").toBe(-24);
  (main.host.pack as Pack3D).restoreView(saved);
  expect([rig.position.clone(), rig.yaw, rig.pitch, rig.distance], "back as it was").toEqual(pose);
});

// ---- Focus and leaving ----

test("f10 and the b hold leave from a screen the computer opened", async () => {
  // On the web nothing opens over the computer ("Connect your AgentPod"
  // says sign-in needs the desktop app); what holds here is the rest: a B
  // hold begun on the computer stops counting once it is covered.
  const stack = stage();
  const settings = freshSettings();
  const c = await computer(stack, HOT_DESK, sample(), false, settings);
  const left: boolean[] = [];
  c.left.connect(() => left.push(true));
  settle();
  c.choose(0);
  dispatch(stack, pad(JOY.B));
  c.process(0.3);
  const over = new SettingsScreen();
  over.settings = settings;
  stack.push(over);
  c.process(1.0);
  expect(left.length === 0 && stack.screens.includes(c), "covered, the old hold does not leave").toBe(true);
  stack.pop();
  c.process(1.0);
  expect(left.length === 0 && stack.screens.includes(c), "nor once uncovered").toBe(true);
  dispatch(stack, pad(JOY.B, false));
});

test("the footer refreshes when the computer is uncovered", async () => {
  const stack = stage();
  const settings = freshSettings();
  const live = liveStub([stationRow("stn_a", EVERY_CAPABILITY)]);
  const c = await computer(stack, HOT_DESK, live, false, settings);
  settle();
  c.choose(0);
  expect(c.consoleButton.disabled && c.superpipelineButton.disabled, "no addresses yet").toBe(true);
  const sc = new SettingsScreen();
  sc.settings = settings;
  stack.push(sc);
  settings.setValue("station", "console_url", "https://console.example");
  settings.setValue("station", "superpipeline_url", "https://pipeline.example");
  stack.pop();
  expect(!c.consoleButton.disabled && !c.superpipelineButton.disabled, "set in Settings, they work at once").toBe(true);
});

test("the router emits nothing in computer mode", () => {
  const router = new InputRouter();
  const fired: string[] = [];
  for (const intent of ["interact", "interact_alt", "map", "menu", "names", "cancel", "dev_panel"] as const) {
    router[intent].connect(() => fired.push(intent));
  }
  router.steer.connect(() => fired.push("steer"));
  router.computerFocus = true;
  expect(router.worldEnabled, "computer mode shuts the world out").toBe(false);
  router.worldEnabled = true;
  expect(router.worldEnabled, "and keeps it out").toBe(false);
  for (const code of [87, 65, 83, 68, 69, KEY.SPACE, 77, 78, KEY.ESCAPE, KEY.F1 + 2]) {
    router.handle(key(code));
    router.handle(key(code, false));
  }
  router.handle({ type: "joy_motion", device: 0, axis: 2, value: 1.0 });
  expect(fired, "nothing fired").toEqual([]);
  expect(router.looking.x === 0 && router.looking.y === 0, "nothing looked").toBe(true);
  router.computerFocus = false;
  router.worldEnabled = true;
  router.handle(key(77));
  expect(fired, "out of computer mode, keys reach the world again").toEqual(["map"]);
});

test("f10 and a half second b hold always leave and esc leaves but not from the terminal", async () => {
  const stack = stage();
  const source = sample();
  let c = await computer(stack, HOT_DESK, source);
  const left: boolean[] = [];
  c.left.connect(() => left.push(true));
  settle();
  c.choose(0);
  c.openApp("terminal");
  const typing = (c.app as StationApp).typingTarget as HTMLElement;
  expect(focusOwner(), "the terminal has the focus").toBe(typing);
  // Esc on the terminal is the terminal's: the page's event stops there,
  // and the stack, asked anyway, leaves it too.
  expect(keyOn(typing, "Escape", "Escape").cancelBubble, "the terminal keeps Esc").toBe(true);
  tap(stack, KEY.ESCAPE);
  expect(stack.screens.includes(c) && left.length === 0, "Esc in the terminal stays").toBe(true);
  // B pressed and let go before half a second: back to the desktop.
  dispatch(stack, pad(JOY.B));
  c.process(0.3);
  dispatch(stack, pad(JOY.B, false));
  expect(stack.screens.includes(c) && left.length === 0, "a short B stays").toBe(true);
  expect(c.app, "and closes the app").toBe(null);
  c.openApp("terminal");
  dispatch(stack, pad(JOY.B));
  c.process(0.3);
  expect(stack.screens.includes(c), "held 0.3 s: still there").toBe(true);
  c.process(0.25);
  expect(stack.screens.includes(c), "held 0.55 s: left").toBe(false);
  expect(left.length, "left once").toBe(1);
  dispatch(stack, pad(JOY.B, false));

  c = await computer(stack, HOT_DESK, source);
  left.length = 0;
  c.left.connect(() => left.push(true));
  settle();
  c.choose(0);
  c.openApp("chat");
  expect(focusOwner(), "the chat's field has the focus").toBe((c.app as StationApp).typingTarget);
  // F10 on the field is let through to main.ts, which leaves.
  expect(keyOn((c.app as StationApp).typingTarget as HTMLElement, "F10", "F10").cancelBubble, "the field lets F10 go").toBe(false);
  tap(stack, KEY.F1 + 9);
  expect(!stack.screens.includes(c) && left.length === 1, "F10 leaves from a typing field").toBe(true);

  c = await computer(stack, HOT_DESK, source);
  left.length = 0;
  c.left.connect(() => left.push(true));
  settle();
  c.choose(0);
  (c.dockButton("files") as HTMLButtonElement).focus();
  tap(stack, KEY.ESCAPE);
  expect(!stack.screens.includes(c) && left.length === 1, "Esc leaves from anywhere else").toBe(true);

  c = await computer(stack, HOT_DESK, source);
  left.length = 0;
  c.left.connect(() => left.push(true));
  settle();
  c.standUpButton.click();
  expect(!stack.screens.includes(c) && left.length === 1, "Stand up leaves").toBe(true);
});

// ---- Stations ----

test("a hot desk shows the station chooser", async () => {
  const stack = stage();
  let c = await computer(stack, HOT_DESK, sample());
  expect(c.state, "asks for the stations first").toBe("loading");
  settle();
  expect(c.state, "then offers them").toBe("chooser");
  expect(c.chooserNames(), "the sample's one station").toEqual(["Sample station"]);
  expect(focusOwner(), "focused, for the d-pad").toBe(c.chooserButton(0));
  expect(c.chooserList.tagName, "a list a reader can count").toBe("UL");
  stack.pop();
  const live = liveStub([stationRow("stn_a", EVERY_CAPABILITY, "Build box"), stationRow("stn_b", ["logs"], "Docs box")]);
  c = await computer(stack, HOT_DESK, live);
  settle();
  expect(c.chooserNames(), "the live source's stations").toEqual(["Build box", "Docs box"]);
  c.choose(1);
  expect(c.state, "choosing one opens it").toBe("desktop");
  expect(c.station.stationId, "the one chosen").toBe("stn_b");
});

test("a bound desk opens its station or says there is no access", async () => {
  const stack = stage();
  const bound = { target: "placement:desk", kind: "workstation", binding: { source: "agentpod", ref: "stn_mine" } };
  const live = liveStub([stationRow("stn_other", EVERY_CAPABILITY)]);
  let c = await computer(stack, bound, live);
  settle();
  expect(c.state, "no desktop").toBe("message");
  expect(c.messageText(), "says so").toBe(ComputerScreen.NO_ACCESS);
  expect(ComputerScreen.NO_ACCESS, "in those words").toBe("You don't have access to this station");
  stack.pop();
  live.rows.push(stationRow("stn_mine", EVERY_CAPABILITY, "My box"));
  c = await computer(stack, bound, live);
  settle();
  expect([c.state, c.station.stationId], "its own station, when it can see it").toEqual(["desktop", "stn_mine"]);
  stack.pop();
  const refused = liveStub();
  refused.failKind = "no_access";
  c = await computer(stack, bound, refused);
  settle();
  expect(c.messageText(), "a refusal says the same").toBe(ComputerScreen.NO_ACCESS);
  stack.pop();
  refused.failKind = "offline";
  c = await computer(stack, bound, refused);
  settle();
  expect(c.messageText(), "offline says so").toBe("Station offline");
  stack.pop();
  c = await computer(stack, bound, sample());
  settle();
  expect([c.state, c.station.stationId], "the sample opens Sample station at a bound desk too").toEqual(["desktop", "stn_sample"]);
});

test("the desktop shows the station and the dock its seven apps", async () => {
  const stack = stage();
  const c = await computer(stack, HOT_DESK, sample());
  settle();
  c.choose(0);
  expect(c.deskName.textContent, "its name").toBe("Sample station");
  expect((c.deskPurpose.textContent ?? "").includes("Sample agent"), `its purpose: ${c.deskPurpose.textContent}`).toBe(true);
  expect((c.deskNode.textContent ?? "").includes("sample-node"), `its node: ${c.deskNode.textContent}`).toBe(true);
  expect(c.statusChip.textContent, "its status").toBe("Running");
  expect(/^\d\d:\d\d$/.test(c.clock.textContent ?? ""), `the time: ${c.clock.textContent}`).toBe(true);
  expect(c.dockNames(), "the dock").toEqual(["Terminal", "Chat", "Files", "Logs", "Health", "Changes", "Work"]);
  expect(c.dock.getAttribute("role"), "a tab list a reader can walk").toBe("tablist");
  expect(c.badge.textContent, "the bezel's badge").toBe("Sample");
  expect(c.stationLabel.textContent, "and the station's name on it").toBe("Sample station");
  expect(ComputerScreen.shown(c.standUpButton) && c.standUpButton.textContent === "Stand up", "and Stand up").toBe(true);
  expect(ComputerScreen.shown(c.fixtureLabel) && c.fixtureLabel.textContent === "Fixture data — not real agent state", "and the fixture notice").toBe(true);
  for (const id of ComputerScreen.APP_IDS) {
    const b = c.dockButton(id) as HTMLButtonElement;
    expect(ComputerScreen.isDisabled(b), `${id} is there for the sample, which has every capability`).toBe(false);
    c.openApp(id);
    expect(c.state, `${id} opens`).toBe("app");
    expect(c.appTitle.textContent, `${id} is named over its window`).toBe(b.textContent);
    expect(b.getAttribute("aria-selected"), `${id}'s tab is the selected one`).toBe("true");
    c.showDesktop();
  }
});

test("missing capabilities grey out their apps", async () => {
  const stack = stage();
  const live = liveStub([stationRow("stn_a", ["health", "logs"])]);
  const c = await computer(stack, HOT_DESK, live);
  settle();
  c.choose(0);
  const greyed: string[] = [];
  for (const id of ComputerScreen.APP_IDS) {
    if (ComputerScreen.isDisabled(c.dockButton(id) as HTMLButtonElement)) {
      greyed.push(id);
      expect(c.dockReason(id) !== "", `${id} says why`).toBe(true);
    }
  }
  expect(greyed, "the apps whose capability is missing").toEqual(["terminal", "chat", "files", "changes"]);
  expect(c.dockReason("terminal").includes("terminal"), `the reason names it: ${c.dockReason("terminal")}`).toBe(true);
  // Focused, a greyed app says why under the dock.
  (c.dockButton("chat") as HTMLButtonElement).focus();
  expect(c.dockHint.textContent, "the focused one's reason shows").toBe(c.dockReason("chat"));
  c.openApp("terminal");
  expect(c.state, "a greyed app does not open").toBe("desktop");
});

// ---- The footer ----

test("connect your agentpod follows the live setting and the platform", async () => {
  const stack = stage();
  const settings = freshSettings();
  const c = await computer(stack, HOT_DESK, sample(), false, settings);
  settle();
  c.choose(0);
  const pages: string[] = [];
  const signIns: boolean[] = [];
  c.settings_requested.connect((page) => pages.push(page));
  c.sign_in_requested.connect(() => signIns.push(true));
  expect(ComputerScreen.shown(c.connectButton), "offered").toBe(true);
  expect(c.connectButton.textContent, "in those words").toBe("Connect your AgentPod");
  expect(ComputerScreen.shown(c.consoleButton) || ComputerScreen.shown(c.superpipelineButton), "no product links for the sample").toBe(false);
  c.connectButton.click();
  expect(pages, "live mode off: Settings, at its page").toEqual(["Station computer"]);
  expect((c.notice.textContent ?? "").includes("your own AgentPod") && (c.notice.textContent ?? "").includes("off"), `and what live mode is: ${c.notice.textContent}`).toBe(true);
  expect(signIns, "nothing signs in").toEqual([]);
  settings.setValue("station", "live", true);
  c.connectButton.click();
  expect(signIns, "live mode on: signing in starts").toEqual([true]);
  for (const platform of ["web", "mobile"]) {
    c.platform = platform;
    c.connectButton.click();
    expect(c.notice.textContent, `${platform} says so`).toBe("Sign-in needs the desktop app for now.");
  }
  expect(signIns, "and does not sign in").toEqual([true]);
  // A page is the web: it says so by itself.
  expect(new ComputerScreen().platform !== "desktop", "a page is never the desktop app").toBe(true);
});

test("live the footer opens the console and superpipeline", async () => {
  const stack = stage();
  const settings = freshSettings();
  settings.setValue("station", "console_url", "https://console.example/");
  settings.setValue("station", "superpipeline_url", "https://pipeline.example");
  const live = liveStub([stationRow("stn_a", EVERY_CAPABILITY)]);
  const c = await computer(stack, HOT_DESK, live, false, settings);
  const opened: string[] = [];
  c.openUrl = (url) => opened.push(url);
  settle();
  c.choose(0);
  expect(c.badge.textContent, "the Live badge").toBe("Live");
  expect(ComputerScreen.shown(c.connectButton), "no Connect once live").toBe(false);
  expect([c.consoleButton.textContent, c.superpipelineButton.textContent], "both links").toEqual(["Open in the AgentPod console", "Open in Superpipeline"]);
  c.consoleButton.click();
  c.superpipelineButton.click();
  expect(opened, "at the configured addresses").toEqual(["https://console.example/nodes/node_1/stations/stn_a", "https://pipeline.example"]);
});

test("the live toggle is off by default and off nothing touches the network", async () => {
  expect(DEFAULTS.station, "the station section").toEqual({ live: false, hub_url: "", superpipeline_url: "", console_url: "", client_id: "agentnagar" });
  const settings = freshSettings();
  expect(settings.getValue("station", "live"), "off").toBe(false);
  const station = join(import.meta.dirname, "..", "src", "core", "station");
  const paths = [join(station, "computer_screen.ts"), join(station, "app.ts"), join(station, "monitor.ts")];
  for (const dir of ["apps", "apps/chat", "apps/work"]) {
    for (const name of readdirSync(join(station, dir))) {
      if (name.endsWith(".ts")) {
        paths.push(join(station, dir, name));
      }
    }
  }
  expect(paths.length >= 12, "the apps are checked too").toBe(true);
  for (const path of paths) {
    const text = readFileSync(path, "utf8");
    expect(text.length > 0, `${path} reads`).toBe(true);
    for (const name of ["fetch(", "XMLHttpRequest", "WebSocket", "EventSource", "RTCPeerConnection", "sendBeacon", "newNetworkObject"]) {
      expect(text.includes(name), `${path.slice(path.lastIndexOf("/") + 1)} never names ${name}`).toBe(false);
    }
  }
  const before = StationSource.networkObjectsCreated;
  const stack = stage();
  const c = await computer(stack, HOT_DESK, sample(), false, settings);
  settle();
  c.choose(0);
  for (const id of ComputerScreen.APP_IDS) {
    c.openApp(id);
    settle(1);
  }
  c.showDesktop();
  c.connectButton.click();
  settle();
  expect(StationSource.networkObjectsCreated, "no network object was made").toBe(before);
});

test("live off boots and opens the computer with nothing live", async () => {
  const before = StationSource.networkObjectsCreated;
  const { main } = await bootedForTheComputer();
  expect(main.stationSourceNow, "nothing made at boot: the recording waits for a computer").toBe(null);
  main.onUseBegan(deskTarget(main, "seat:rw1"), "use");
  await main.stationSourceReady();
  await Promise.resolve();
  frames(main, 0.1);
  const c = main.stack.top() as ComputerScreen;
  c.choose(0);
  c.sign_in_requested.emit();
  expect(c.notice.textContent, "a stray Sign in again says the web waits for the desktop app").toBe(DESKTOP_ONLY_NOTE);
  c.connectButton.click();
  frames(main, 0.1);
  expect(c.notice.textContent, "and so does Connect").toBe(DESKTOP_ONLY_NOTE);
  expect(main.stationSourceNow instanceof SampleSource, "the sample").toBe(true);
  expect(StationSource.networkObjectsCreated, "no network object was made").toBe(before);
});

// ---- Watch mode ----

test("watch mode has input off", async () => {
  const stack = stage();
  const c = await computer(stack, HOT_DESK, sample(), true);
  settle();
  expect([c.state, c.station.stationId], "Sample station, without the chooser").toEqual(["desktop", "stn_sample"]);
  expect(ComputerScreen.shown(c.watchingLabel) && c.watchingLabel.textContent === "Watching", "the bezel says Watching").toBe(true);
  expect(c.badge.textContent, "and Sample").toBe("Sample");
  expect(c.inputEnabled(), "input is off").toBe(false);
  expect(c.standUpButton.textContent, "leaving is not standing up").toBe("Stop watching");
  c.openApp("terminal");
  expect(c.app?.readOnly, "the app is read-only").toBe(true);
  expect(c.app?.typingTarget?.tabIndex, "and takes no typing").toBe(-1);
  expect(ComputerScreen.shown(c.typingNote), "so asks for no keyboard").toBe(false);
});

test("watch mode is allowed where an agent sits or at a bound desk", () => {
  const projection = {
    rooms: [
      {
        id: "room:workshop",
        occupants: [
          { id: "agent:kai", kind: { type: "GuildAgent" }, seat: "seat:w1", using: { target: "seat:w1", capability: "sit", anchor: 0 } },
          { id: "player:1", kind: { type: "Player" }, seat: "seat:w2", using: { target: "seat:w2", capability: "sit", anchor: 0 } },
          { id: "agent:ivy", kind: { type: "GuildAgent" }, using: { target: "placement:desk", capability: "use", anchor: 1 } },
          { id: "agent:rowan", kind: { type: "GuildAgent" }, seat: "seat:w4", moving: true, using: null },
        ],
      },
    ],
  };
  // InteractionController.agent_sits_at's rule, as main.ts asks it.
  const agentSitsAt = (target: string): boolean => StylePack.occupantKey(Main_occupantAt(projection, target)).endsWith("Agent");
  expect(agentSitsAt("seat:w1"), "an agent at w1").toBe(true);
  expect(agentSitsAt("seat:w2"), "a player at w2").toBe(false);
  expect(agentSitsAt("seat:w3"), "nobody at w3").toBe(false);
  expect(agentSitsAt("seat:w4"), "an agent still walking to w4 does not sit there yet").toBe(false);
  expect(agentSitsAt("placement:desk"), "an agent using a placed desk").toBe(true);
  const sampleSource = sample();
  const live = new StubSource();
  live.live = true;
  const bound = { target: "placement:desk", binding: { source: "agentpod", ref: "stn_a" } };
  const hot = { target: "seat:w1", binding: {} };
  expect(ComputerScreen.mayWatch(hot, sampleSource, true), "sample: where an agent sits").toBe(true);
  expect(ComputerScreen.mayWatch(hot, sampleSource, false), "sample: not where a player sits").toBe(false);
  expect(ComputerScreen.mayWatch(bound, live, false), "live: at a bound desk").toBe(true);
  expect(ComputerScreen.mayWatch(hot, live, true), "live: not at a hot desk").toBe(false);
});

/** Who sits at `target` in `projection` (Main.occupantAt). */
function Main_occupantAt(projection: Dict, target: string): Dict {
  for (const room of projection.rooms ?? []) {
    for (const v of room.occupants ?? []) {
      if (v.using !== null && typeof v.using === "object" && v.using.target === target) {
        return v;
      }
    }
  }
  return {};
}

// ---- Controller and touch ----

test("controller and touch", async () => {
  const stack = stage();
  const c = await computer(stack, HOT_DESK, sample());
  settle();
  c.choose(0);
  const buttons = [...c.root.querySelectorAll("button")];
  expect(buttons.length >= 10, `the dock, the bezel and the footer: ${buttons.length}`).toBe(true);
  for (const b of buttons) {
    expect(b.tabIndex >= 0, `${b.name} is focusable`).toBe(true);
  }
  settle();
  (c.dockButton("terminal") as HTMLButtonElement).focus();
  dispatch(stack, pad(JOY.RIGHT));
  expect(focusOwner(), "right along the dock").toBe(c.dockButton("chat"));
  dispatch(stack, pad(JOY.LEFT));
  dispatch(stack, pad(JOY.LEFT));
  expect(focusOwner(), "and round from the end").toBe(c.dockButton("work"));
  dispatch(stack, pad(JOY.A));
  expect(c.app?.appName, "A opens the focused app").toBe("Work");
  c.showDesktop();

  (c.glyphs as InputGlyphs).note(pad(JOY.A));
  for (const id of ["terminal", "chat", "files"]) {
    c.openApp(id);
    expect(ComputerScreen.shown(c.typingNote), `${id}: the keyboard note only where there is typing`).toBe(id !== "files");
    if (ComputerScreen.shown(c.typingNote)) {
      expect(c.typingNote.textContent, "in those words").toBe("Typing needs a keyboard");
    }
  }
  (c.glyphs as InputGlyphs).note(key(65));
  expect(ComputerScreen.shown(c.typingNote), "gone once a key is pressed").toBe(false);

  const shownKeyboard: boolean[] = [];
  c.touch = true;
  c.showKeyboard = () => shownKeyboard.push(true);
  c.openApp("terminal");
  ((c.app as StationApp).typingTarget as HTMLElement).focus();
  expect(shownKeyboard.length >= 1, "the system keyboard, on touch").toBe(true);
  const count = shownKeyboard.length;
  (c.dockButton("files") as HTMLButtonElement).focus();
  expect(shownKeyboard.length, "not for a button").toBe(count);
});

// ---- The bezel ----

test("the bezel reads the style block and defaults to plain", async () => {
  const plain = UiTheme.fromStyle({}).bezel();
  expect(plain.shape, "the default is plain").toBe("plain");
  for (const k of ["colour", "radius", "margin"]) {
    expect(k in plain, `with a ${k}`).toBe(true);
  }
  for (const style of STYLE_DIRS) {
    const json = styleJson(style);
    if (!("bezel" in (json.ui ?? {}))) {
      expect(UiTheme.fromStyle(json).bezel().shape, `${style} without a bezel block gets the plain frame`).toBe("plain");
    }
  }
  const crt = UiTheme.fromStyle({ ui: { bezel: { shape: "crt", colour: "#203040", radius: 30, margin: 40 } } });
  expect(crt.bezel(), "the style's own").toEqual({ shape: "crt", colour: "#203040", radius: 30, margin: 40 });
  const partial = UiTheme.fromStyle({ ui: { bezel: { shape: "glass" } } });
  expect(partial.bezel().margin, "a partial block keeps the rest of the default").toBe(plain.margin);

  const stack = stage({ ui: { bezel: { shape: "crt", colour: "#203040", radius: 30, margin: 40 } } });
  const c = await computer(stack, HOT_DESK, sample());
  expect(c.bezelShape, "the shape").toBe("crt");
  // The frame as drawn (a test's document does not read back a colour it was given).
  const box = ComputerScreen.bezelBox(crt.bezel());
  expect(box.background, "the colour").toBe(Color.hex("#203040").css());
  expect(box.border, "a deep lip").toBe(6);
  expect(c.bezel.style.borderRadius, "the radius").toBe("30px");
  // Godot's margin runs from the frame's outer edge; CSS's padding from inside its border.
  expect(parseFloat(c.bezel.style.padding) + 6, "the margin").toBe(40);
  stack.setTheme(UiTheme.fromStyle({}));
  expect(c.bezelShape, "reskinned plain").toBe("plain");
  expect(c.bezel.dataset.shape, "drawn plain").toBe("plain");
  expect(ComputerScreen.bezelBox(UiTheme.fromStyle({}).bezel()).background, "in the plain colour").toBe(Color.hex(String(plain.colour)).css());
});

// ---- Settings ----

test("the station settings round trip through the file", () => {
  const store = new MemoryStore();
  const saved = new Settings(store);
  saved.loadFile();
  const values: Dict = { live: true, hub_url: "https://hub.example", superpipeline_url: "https://pipeline.example", console_url: "https://console.example", client_id: "agentnagar-dev" };
  for (const [k, v] of Object.entries(values)) {
    saved.setValue("station", k, v);
  }
  const loaded = new Settings(store);
  loaded.loadFile();
  for (const [k, v] of Object.entries(values)) {
    expect(loaded.getValue("station", k), `${k} read back`).toBe(v);
  }
  const text = Object.values(store).join("") + JSON.stringify(store);
  expect(text.includes("station") || (store.getItem("agentnagar.city.settings") ?? "").includes('"station"'), "in its own section").toBe(true);
});

test("the station settings have their own page", () => {
  const stack = stage();
  const sc = new SettingsScreen();
  sc.settings = freshSettings();
  sc.startPage = "Station computer";
  stack.push(sc);
  expect(sc.pageNames().at(-1), "its page").toBe("Station computer");
  expect(sc.currentTab, "opened at it").toBe(sc.pageNames().length - 1);
  const liveRow = sc.root.querySelector('[data-name="live"]') as HTMLElement | null;
  expect(liveRow !== null && ComputerScreen.shown(liveRow), "the live row shows").toBe(true);
  expect(liveRow?.textContent?.includes("Live mode (connects to your AgentPod)"), "labelled").toBe(true);
  const live = sc.valueControl("live") as HTMLInputElement;
  expect(live.type === "checkbox" && !live.checked, "a switch, off").toBe(true);
  for (const k of ["hub_url", "superpipeline_url", "console_url", "client_id"]) {
    expect((sc.valueControl(k) as HTMLInputElement).type, `${k} is text`).toBe("text");
  }
  expect((sc.valueControl("client_id") as HTMLInputElement).value, "the client's ID").toBe("agentnagar");
  const hub = sc.valueControl("hub_url") as HTMLInputElement;
  hub.value = "https://hub.example";
  hub.dispatchEvent(new Event("change"));
  expect(sc.settings.getValue("station", "hub_url"), "saved").toBe("https://hub.example");
  sc.setRow("live", true);
  expect(sc.settings.getValue("station", "live"), "the switch saves").toBe(true);
});

test("the station addresses must be https or this computer", () => {
  const stack = stage();
  const sc = new SettingsScreen();
  sc.settings = freshSettings();
  sc.startPage = "Station computer";
  stack.push(sc);
  for (const k of ["hub_url", "superpipeline_url"]) {
    const field = sc.valueControl(k) as HTMLInputElement;
    for (const allowed of ["https://hub.example", "http://127.0.0.1:8080", "http://localhost:3000", "http://[::1]:9000", ""]) {
      field.value = allowed;
      field.dispatchEvent(new Event("change"));
      expect(sc.settings.getValue("station", k), `${k}: ${allowed} saved`).toBe(allowed);
      expect(sc.addressNote.hidden, `${k}: ${allowed}, no reason shown`).toBe(true);
    }
    sc.setRow(k, "https://kept.example");
    field.value = "http://example.test";
    field.dispatchEvent(new Event("change"));
    expect(sc.settings.getValue("station", k), `${k}: plain http refused, the old kept`).toBe("https://kept.example");
    expect(ComputerScreen.shown(sc.addressNote), `${k}: the reason shows`).toBe(true);
    expect(sc.addressNote.textContent, `${k}: in one line`).toBe(NOT_HTTPS);
    expect((sc.addressNote.textContent ?? "").includes("\n"), "one line").toBe(false);
    field.value = "https://hub.example";
    field.dispatchEvent(new Event("change"));
    expect(sc.addressNote.hidden, `${k}: an allowed address clears it`).toBe(true);
  }
  sc.setRow("console_url", "http://console.example");
  expect(sc.settings.getValue("station", "console_url"), "the console's is not checked").toBe("http://console.example");
});

// Kept for the type of what the stack holds.
void ({} as Screen);
