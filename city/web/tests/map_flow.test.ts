// @vitest-environment happy-dom
// Follows city/godot/tests/test_map_flow.gd: the map in the game: M in
// play, Map in the game menu, Map & read on the title, Go (a spectator's
// view glides there; a player's Go goes to the player controller), the
// `map` and `place` options, and every step of it by a controller alone.
//
// Godot boots its fake pack; here main.ts boots in the test's page on the
// voxel pack (low-poly where Godot boots it), and the fake pack's flight
// log is the pack's `flyTo`, recorded. A player's Go is held where this
// client hands it on: `Main.playerIntent("go_room", null, room)` (after
// `stop_using` for one seated). Not ported here, being the player's (W3):
// test_a_refused_go_is_the_huds_notice (the refusal comes back from the
// player controller), test_a_seated_player_stands_and_walks_there,
// test_go_from_first_person_stays_in_first_person,
// test_the_map_shows_the_player_and_the_latest_projection's "at the
// player" half (the projection's is held below), and
// test_play_resumed_in_first_person_takes_the_mouse_back.

import { expect, test, vi } from "vitest";
import { parse } from "../src/core/args";
import { Vec2 } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { InputMap, JOY, KEY } from "../src/core/input_router";
import { MapModel } from "../src/core/map/map_model";
import { MapScreen } from "../src/core/map/map_screen";
import type { OrbitRig } from "../src/core/orbit_rig";
import { GameMenu } from "../src/core/ui/screens/game_menu";
import { JoinScreen } from "../src/core/ui/screens/join";
import { SettingsScreen } from "../src/core/ui/screens/settings_screen";
import { TitleScreen } from "../src/core/ui/screens/title";
import type { Main } from "../src/main";
import type { Pack3D } from "../src/styles/pack_3d";
import { bootedInPageWithPanels } from "./suite";

vi.setConfig({ testTimeout: 120_000 });

function booted(extra: string[] = [], style = "voxel"): Promise<Main> {
  return bootedInPageWithPanels(["--crowd=0", ...extra], style);
}

function titled(extra: string[] = []): Promise<Main> {
  return bootedInPageWithPanels(["--crowd=0", "--title", ...extra]);
}

function key(code: number): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed: true, echo: false, shift: false };
}

function pad(button: number): InputEvent {
  return { type: "joy_button", device: 0, button, pressed: true };
}

/** Presses `e` and lets it go again, through the client's own path for input. */
function pressAndRelease(main: Main, e: InputEvent): void {
  main.dispatch({ ...e, pressed: true } as InputEvent);
  main.dispatch({ ...e, pressed: false } as InputEvent);
}

/** The pack's flights, recorded: [ground cm, seconds, keep the view]. */
function flights(main: Main): [Vec2, number, boolean][] {
  const log: [Vec2, number, boolean][] = [];
  const pack = main.host.pack as Pack3D;
  const fly = pack.flyTo.bind(pack);
  vi.spyOn(pack, "flyTo").mockImplementation((at: Vec2, seconds: number, keep = false) => {
    log.push([at, seconds, keep]);
    fly(at, seconds, keep);
  });
  return log;
}

/** What Go asks of the player, recorded in place of being sent: [what, room]. */
function intents(main: Main): [string, string][] {
  const log: [string, string][] = [];
  vi.spyOn(main.player, "stopUsing").mockImplementation(() => {
    log.push(["stop_using", ""]);
    return { ok: true };
  });
  vi.spyOn(main.player, "goRoom").mockImplementation((room: string) => {
    log.push(["go_room", room]);
    return { ok: true };
  });
  return log;
}

// ---- The brief's tests ----

test("m opens the map and m closes it", async () => {
  const main = await booted();
  main.router.handle(key(77));
  expect(main.stack.top() instanceof MapScreen, "open").toBe(true);
  (main.stack.top() as MapScreen).handleKey(key(77));
  expect(main.stack.top(), "closed").toBe(main.hud);
});

test("go walks a player to the first room", async () => {
  const main = await booted();
  const sent = intents(main);
  main.openMap("facility:library");
  (main.stack.top() as MapScreen).pressGo();
  expect(main.stack.top(), "map closed").toBe(main.hud);
  expect(sent, "Go sent for the reading room").toEqual([["go_room", "room:reading"]]);
});

test("go as a spectator moves the camera", async () => {
  const main = await booted(["--as=none"]);
  const log = flights(main);
  main.openMap("facility:library");
  (main.stack.top() as MapScreen).pressGo();
  expect(log.length, "the camera flew").toBe(1);
});

test("place argument selects by room or facility and warns when unknown", async () => {
  for (const [arg, want] of [
    ["room:reading", "facility:library"],
    ["facility:park", "facility:park"],
  ]) {
    const main = await booted(["--place=" + arg]);
    expect(main.stack.top() instanceof MapScreen, "map open").toBe(true);
    expect((main.stack.top() as MapScreen).model.selected, "selected " + want).toBe(want);
  }
  const bad = await booted(["--place=room:nowhere"]);
  const map = bad.stack.top() as MapScreen;
  expect(map.model.selected, "nothing selected").toBe("");
  expect(!map.noticeChip.hidden, "a notice on the map says so").toBe(true);
});

// On the title the HUD is hidden, so an unknown place is told on the map,
// which shows over the title.
test("an unknown place from the title is told on the map", async () => {
  const main = await titled(["--place=room:nowhere"]);
  expect(main.stack.top() instanceof MapScreen, "the map over the title").toBe(true);
  expect(!(main.stack.top() as MapScreen).noticeChip.hidden, "the notice shows").toBe(true);
  expect(main.hud.isVisible(), "where the HUD's would not").toBe(false);
});

test("the menu and the title offer the map", async () => {
  const main = await booted();
  main.router.handle(key(KEY.ESCAPE));
  const menu = main.stack.top() as GameMenu;
  expect(!menu.actionButton("Map").hidden, "menu has Map").toBe(true);
  menu.open_map.emit();
  expect(main.stack.top() instanceof MapScreen, "opened from the menu").toBe(true);
});

// ---- The arguments ----

test("map and place arguments", async () => {
  let o = parse([]);
  expect([o.map, o.place], "off by default").toEqual([false, ""]);
  o = parse(["--map"]);
  expect([o.map, o.place, o.play, o.title], "--map alone is not a play argument").toEqual([true, "", false, false]);
  o = parse(["--place=room:reading"]);
  expect([o.map, o.place, o.play], "--place implies --map").toEqual([true, "room:reading", false]);
  const main = await booted(["--map"]);
  expect(main.stack.top() instanceof MapScreen, "--map opens the map after boot").toBe(true);
  expect((main.stack.top() as MapScreen).model.selected, "with nothing selected").toBe("");
});

// ---- Go ----

test("go closes the map and the menu under it", async () => {
  const main = await booted();
  intents(main);
  main.router.handle(key(KEY.ESCAPE));
  (main.stack.top() as GameMenu).open_map.emit();
  const map = main.stack.top() as MapScreen;
  map.select("facility:park");
  map.pressGo();
  expect(main.stack.top(), "back in play, the menu closed too").toBe(main.hud);
  expect(main.router.worldEnabled, "the world takes input again").toBe(true);
});

// A seated player is stood up before the walk (Godot's player.stop_using,
// then go_room), at the boundary the player controller takes it from.
test("a seated player is stood up and sent on", async () => {
  const main = await booted();
  const sent = intents(main);
  main.player.present = true;
  main.player.view = { ...main.player.view, seat: "seat:bench-1", room: "room:plaza" };
  main.openMap("facility:park");
  (main.stack.top() as MapScreen).pressGo();
  expect(sent, "stood up, then walks to the park").toEqual([
    ["stop_using", ""],
    ["go_room", "room:park"],
  ]);
});

test("go as a spectator keeps the view heading and zoom", async () => {
  const main = await booted(["--as=none"], "lowpoly_tropical");
  const rig = (main.host.pack as Pack3D).rig as OrbitRig;
  rig.yaw = 100.0;
  rig.distance = rig.presetDistance() * 0.5;
  rig.update();
  const from = rig.position.clone();
  const distance = rig.distance;
  main.openMap("facility:park");
  (main.stack.top() as MapScreen).pressGo();
  for (let i = 0; i < 10; i++) {
    rig.advance(0.1);
  }
  expect(Math.abs(rig.yaw - 100.0) < 1e-6, `the heading is kept: ${rig.yaw}`).toBe(true);
  expect(Math.abs(rig.distance - distance) < 1e-6, `and the zoom: ${rig.distance}`).toBe(true);
  const park = (MapModel.fromLayout(main.manifest).place("facility:park") as { centre: Vec2 }).centre;
  expect(rig.position.distanceTo(from) > 1.0, "the view moved").toBe(true);
  expect(new Vec2(rig.position.x, rig.position.z).distanceTo(park) < 0.01, "to the park").toBe(true);
});

test("a spectators flight takes six tenths of a second and calm cuts", async () => {
  const main = await booted(["--as=none"]);
  const log = flights(main);
  main.openMap("facility:park");
  (main.stack.top() as MapScreen).pressGo();
  expect(log[log.length - 1][1], "0.6 s").toBe(0.6);
  main.settings.setValue("accessibility", "calm", true);
  main.openMap("facility:library");
  (main.stack.top() as MapScreen).pressGo();
  expect(log[log.length - 1][1], "calm cuts").toBe(0.0);
});

// ---- The title ----

test("map and read from the title flies the title camera and stays", async () => {
  const main = await titled();
  const title = main.stack.top() as TitleScreen;
  expect(title instanceof TitleScreen, "the title").toBe(true);
  expect(!title.actionButton("Map & read").hidden, "Map & read shown").toBe(true);
  const log = flights(main);
  title.map_and_read.emit();
  const map = main.stack.top() as MapScreen;
  expect(map instanceof MapScreen, "the map over the title").toBe(true);
  expect(map.you, "nobody is here").toBe(null);
  map.select("facility:park");
  map.pressGo();
  expect(main.stack.top(), "still on the title").toBe(title);
  expect(main.player.id, "nobody joined").toBe("");
  expect(log.length, "the title camera flew").toBe(1);
  expect((main.host.pack as Pack3D).rig?.drifting, "and stopped drifting").toBe(false);
});

// ---- Opening ----

test("the map holds the main views 3d while open", async () => {
  const main = await booted();
  const was = main.disable3d;
  main.openMap();
  expect(main.disable3d, "no 3D under the map").toBe(true);
  (main.stack.top() as MapScreen).handleKey(key(77));
  expect(main.disable3d, "back as it was").toBe(was);
});

test("the map shows the latest projection", async () => {
  const main = await booted(["--as=none"]);
  for (let i = 0; i < 3; i++) {
    main.driver.stepOnce();
  }
  main.openMap();
  const map = main.stack.top() as MapScreen;
  expect(Object.keys(map.projection).length > 0, "the latest projection, for the counts").toBe(true);
});

// ---- A controller alone ----

test("ui accept and ui cancel answer the controller", () => {
  InputMap.reset();
  const has = (action: string, test: (e: { type: string; button?: number; keycode?: number }) => boolean): boolean => InputMap.actionGetEvents(action).some((e) => test(e));
  expect(has("ui_accept", (e) => e.type === "joy_button" && e.button === JOY.A), "A accepts").toBe(true);
  expect(has("ui_cancel", (e) => e.type === "joy_button" && e.button === JOY.B), "B goes back").toBe(true);
  for (const k of [KEY.ENTER, KEY.KP_ENTER, KEY.SPACE]) {
    expect(has("ui_accept", (e) => e.type === "key" && e.keycode === k), "still " + k).toBe(true);
  }
  expect(has("ui_cancel", (e) => e.type === "key" && e.keycode === KEY.ESCAPE), "still Esc").toBe(true);
});

test("the whole way round by controller alone", async () => {
  const main = await titled();
  const title = main.stack.top() as TitleScreen;
  expect(title instanceof TitleScreen, "the title").toBe(true);
  expect(document.activeElement, "Explore focused").toBe(title.actionButton("Explore"));
  pressAndRelease(main, pad(JOY.A));
  const join = main.stack.top() as JoinScreen;
  expect(join instanceof JoinScreen, "A on Explore asks how to enter").toBe(true);
  expect(document.activeElement, "Visitor focused").toBe(join.choices[0]);
  pressAndRelease(main, pad(JOY.A));
  expect(join.step, "A on Visitor goes on to the look").toBe(2);
  pressAndRelease(main, pad(JOY.UP));
  expect(document.activeElement, "up wraps round to Start").toBe(join.startButton);
  pressAndRelease(main, pad(JOY.A));
  expect(main.stack.top(), "A on Start: in play").toBe(main.hud);
  expect(main.player.id !== "", "joined").toBe(true);
  let acts = 0;
  let stops = 0;
  main.router.interact.connect(() => (acts += 1));
  main.router.cancel.connect(() => (stops += 1));
  pressAndRelease(main, pad(JOY.A));
  expect(acts, "A in play acts, once").toBe(1);
  pressAndRelease(main, pad(JOY.START));
  const menu = main.stack.top() as GameMenu;
  expect(menu instanceof GameMenu, "Start opens the menu").toBe(true);
  for (let i = 0; i < 4 && document.activeElement !== menu.actionButton("Settings"); i++) {
    pressAndRelease(main, pad(JOY.DOWN));
  }
  expect(document.activeElement, "down to Settings").toBe(menu.actionButton("Settings"));
  pressAndRelease(main, pad(JOY.A));
  expect(main.stack.top() instanceof SettingsScreen, "A opens the settings").toBe(true);
  pressAndRelease(main, pad(JOY.B));
  expect(main.stack.top(), "B goes back to the menu").toBe(menu);
  pressAndRelease(main, pad(JOY.B));
  expect(main.stack.top(), "B again: back in play").toBe(main.hud);
  expect(stops, "and neither B reached the world").toBe(0);
  pressAndRelease(main, pad(JOY.B));
  expect(main.stack.top(), "B in play closes nothing").toBe(main.hud);
  expect(stops, "it stops a walk, once").toBe(1);
  pressAndRelease(main, pad(JOY.LS));
  expect(main.stack.top() instanceof MapScreen, "the left-stick press opens the map").toBe(true);
  pressAndRelease(main, pad(JOY.B));
  expect(main.stack.top(), "B closes it").toBe(main.hud);
  expect(stops, "without reaching the world").toBe(1);
});
