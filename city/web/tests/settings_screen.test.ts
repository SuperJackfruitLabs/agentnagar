// @vitest-environment happy-dom
// Follows city/godot/tests/test_settings_screen.gd.
//
// A screen is pushed on a stack in the test's page, its settings kept in
// memory; main.ts boots in the page on the voxel pack. Godot's
// `find_child(key)` is the row named so (`data-name`), an OptionButton's
// items are a select's options, a CheckButton is a checkbox with the
// switch role, `InputMap.action_has_event` is whether the event is the
// action's (`isAction`), and an event a row's `gui_input` is given goes to
// the control's own input (`guiInputs`). A page leaves the display mode,
// vsync and the frame cap to the browser, so their rows, and the display
// change's "Keep this display setting?" question, are not here: where a
// Godot test steps one of those rows to ask how a kind of row behaves, the
// port asks a row of the same kind that the page has, and says so. Godot's
// renderer settings (shadow atlas, MSAA, SSR, SSAO) are not this build's,
// and are noted where they stand.

import type { LineSegments } from "three";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Vec2, isEqualApprox } from "../src/core/gd";
import { FpvCamera } from "../src/core/fpv_camera";
import type { InputEvent } from "../src/core/input_router";
import { InputMap, JOY, KEY, isAction } from "../src/core/input_router";
import type { OrbitRig } from "../src/core/orbit_rig";
import { DRAG_DEGREES_PER_PX, OrbitRig as Rig } from "../src/core/orbit_rig";
import { shown } from "../src/core/ui/screen";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { GameMenu } from "../src/core/ui/screens/game_menu";
import { ACTIONS, RebindScreen } from "../src/core/ui/screens/rebind";
import { SettingsScreen } from "../src/core/ui/screens/settings_screen";
import { MemoryStore, Settings } from "../src/core/ui/settings";
import { UiTheme } from "../src/core/ui/ui_theme";
import type { Main } from "../src/main";
import { Pack3D, RAIN_STREAKS } from "../src/styles/pack_3d";
import { STICK_DRAG_PX_PER_S } from "../src/styles/style_pack";
import { bootedMainInPage } from "./suite";

beforeEach(() => {
  InputMap.reset();
  RebindScreen.forgetDefaults();
});

afterEach(() => {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  (document.activeElement as HTMLElement | null)?.blur?.();
  document.body.replaceChildren();
});

function freshSettings(): Settings {
  const s = new Settings(new MemoryStore());
  s.loadFile();
  return s;
}

function stage(): ScreenStack {
  const stack = new ScreenStack(document.body);
  stack.setTheme(UiTheme.fromStyle({}));
  return stack;
}

function screen(): SettingsScreen {
  const sc = new SettingsScreen();
  sc.settings = freshSettings();
  stage().push(sc);
  return sc;
}

function rebindScreen(settings: Settings = freshSettings()): RebindScreen {
  RebindScreen.captureDefaults();
  const r = new RebindScreen();
  r.settings = settings;
  stage().push(r);
  return r;
}

function key(code: number): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed: true, echo: false, shift: false };
}

function pad(button: number): InputEvent {
  return { type: "joy_button", device: 0, button, pressed: true };
}

/** Godot's `InputMap.action_has_event`: whether the event is one of the action's. */
function hasEvent(action: string, e: InputEvent): boolean {
  return isAction(e, action);
}

function row(sc: { root: HTMLElement }, k: string): HTMLElement | null {
  return sc.root.querySelector<HTMLElement>(`[data-name='${k}']`);
}

test("every spec setting has a row", () => {
  const sc = screen();
  for (const k of ["quality", "mouse_sensitivity", "stick_sensitivity", "invert_y", "names", "text_size", "join_as", "calm", "tools"]) {
    expect(row(sc, k) !== null, "row " + k).toBe(true);
  }
  // Left to the browser, by design: Display, Vsync and Frame cap.
  for (const k of ["display", "vsync", "frame_cap"]) {
    expect(row(sc, k), "no row " + k + " in a page").toBe(null);
  }
});

test("changing a row saves it", () => {
  const sc = screen();
  sc.setRow("quality", "low");
  expect(sc.settings.getValue("graphics", "quality"), "saved").toBe("low");
});

// Not ported: test_a_display_change_reverts_without_an_answer. A page has
// no Display row and asks no "Keep this display setting?".

test("rebinding a key and a conflict", () => {
  const s = freshSettings();
  const r = rebindScreen(s);
  r.begin("names", "key");
  const k = key(75);
  r.capture(k);
  expect(s.getValue("controls", "bindings").names.key, "saved").toBe(75);
  expect(hasEvent("names", k), "applied").toBe(true);
  r.begin("cycle_look", "key");
  r.capture(k);
  expect(r.conflict !== "", "conflict with names").toBe(true);
  r.resolve(true);
  expect(hasEvent("cycle_look", k), "swapped onto cycle_look").toBe(true);
  RebindScreen.reset(s);
  expect(hasEvent("names", key(78)), "defaults back").toBe(true);
});

/** The voxel pack's sun's shadow map, the size Godot's shadow atlas stands for here. */
function shadowSize(pack: Pack3D): number {
  pack.process(0.0);
  return (pack as unknown as { sun: { shadow: { mapSize: { x: number } } } }).sun.shadow.mapSize.x;
}

// Godot switches lowpoly_tropical to solarpunk and reads its SSAO, which a
// page does not have; here the voxel pack's sun's shadow map is what Low
// lowers (4096 to 2048), and the style switched to is registered beside
// the voxel pack, which draws it.
test("low quality survives a style switch", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel"], { extraStyles: ["solarpunk"] });
  const high = shadowSize(main.host.pack as Pack3D);
  main.settings.setValue("graphics", "quality", "low");
  expect(shadowSize(main.host.pack as Pack3D), "a smaller shadow map when low").toBe(high / 2);
  main.host.activate("solarpunk", main.manifest, main.model, main.motion, 0.0);
  expect((main.host.pack as Pack3D).qualityLow, "kept after switching").toBe(true);
  expect(shadowSize(main.host.pack as Pack3D), "and applied").toBe(high / 2);
});

// ---- Beyond the first tests ----

// Godot reads the Graphics page's Display row, which a page has not; the
// page's Graphics row is Quality.
test("q e and the shoulder buttons switch pages", () => {
  const sc = screen();
  expect(sc.pageNames(), "the pages, in order").toEqual(["Graphics", "Controls", "Interface", "Accessibility", "Developer", "Station computer"]);
  expect(sc.currentTab, "Graphics first").toBe(0);
  sc.unhandledInput(key(KEY.E));
  expect(sc.currentTab, "E: next").toBe(1);
  sc.unhandledInput(pad(JOY.RB));
  expect(sc.currentTab, "RB: next").toBe(2);
  sc.unhandledInput(pad(JOY.LB));
  sc.unhandledInput(key(KEY.Q));
  expect(sc.currentTab, "Q and LB: back").toBe(0);
  sc.unhandledInput(key(KEY.Q));
  expect(sc.currentTab, "wraps to the last page").toBe(5);
  expect(shown(row(sc, "live")), "the Station computer page shows").toBe(true);
  expect(!shown(row(sc, "quality")), "and Graphics does not").toBe(true);
});

// Godot steps the Frame cap list and the Vsync switch; a page has neither,
// so the list stepped is Quality (High, Low) and the switch Name tags.
test("left and right change the focused row", () => {
  const sc = screen();
  const quality = sc.valueControl("quality") as HTMLSelectElement;
  const right = key(KEY.RIGHT);
  sc.guiInputs.get(quality)?.(right);
  expect(sc.settings.getValue("graphics", "quality"), "High -> Low").toBe("low");
  sc.guiInputs.get(quality)?.(key(KEY.LEFT));
  sc.guiInputs.get(quality)?.(key(KEY.LEFT));
  expect(sc.settings.getValue("graphics", "quality"), "stops at the first choice").toBe("high");
  const names = sc.valueControl("names") as HTMLInputElement;
  sc.guiInputs.get(names)?.(key(KEY.RIGHT));
  expect(sc.settings.getValue("interface", "names"), "a toggle flips").toBe(true);
  sc.stepRow("mouse_sensitivity", 1);
  expect(sc.settings.getValue("controls", "mouse_sensitivity"), "a quarter step").toBe(1.25);
  const slider = sc.valueControl("mouse_sensitivity") as HTMLInputElement;
  expect(Number(slider.min), "from a quarter").toBe(0.25);
  expect(Number(slider.max), "to three times").toBe(3.0);
});

// A select shows one of its options whatever it holds: while Join as is
// not chosen yet it shows a disabled "Not chosen yet" option first, where
// Godot's OptionButton shows that text with none of its items selected.
// The choices are the options that can be chosen.
test("the rows hold their choices in order", () => {
  const sc = screen();
  const expected: Record<string, string[]> = {
    quality: ["High", "Low"],
    text_size: ["100%", "125%", "150%"],
    join_as: ["Visitor", "Observer", "Just watch"],
  };
  for (const [k, items] of Object.entries(expected)) {
    const o = sc.valueControl(k) as HTMLSelectElement;
    expect([...o.options].filter((x) => !x.disabled).map((x) => x.textContent), k).toEqual(items);
  }
  sc.setRow("text_size", 1.5);
  expect(sc.settings.getValue("interface", "text_size"), "text size saved as a scale").toBe(1.5);
  expect((sc.valueControl("text_size") as HTMLSelectElement).selectedIndex, "150% shown").toBe(2);
  expect(!(row(sc, "look") as HTMLElement).hidden, "Look opens the Join screen's look step").toBe(true);
});

// Not ported: test_keep_holds_a_display_change_and_revert_undoes_it. A
// page has no Display row and asks no "Keep this display setting?".

test("the controls page resets its rows and the bindings", () => {
  const sc = screen();
  RebindScreen.captureDefaults();
  sc.setRow("mouse_sensitivity", 2.0);
  sc.setRow("invert_y", true);
  sc.settings.setValue("controls", "bindings", { names: { key: 75 } });
  RebindScreen.applyBindings(sc.settings);
  sc.resetControls();
  expect(sc.settings.getValue("controls", "mouse_sensitivity"), "sensitivity back").toBe(1.0);
  expect(sc.settings.getValue("controls", "invert_y"), "invert back").toBe(false);
  expect(sc.settings.getValue("controls", "bindings"), "bindings cleared").toEqual({});
  expect(hasEvent("names", key(78)), "N names again").toBe(true);
  expect(!hasEvent("names", key(75)), "and K does not").toBe(true);
});

test("rebinding waits and esc cancels except for the menu", () => {
  const s = freshSettings();
  const r = rebindScreen(s);
  expect((row(r, "names") as HTMLElement).children.length, "label, key and pad").toBe(3);
  r.begin("interact", "key");
  expect(r.waiting(), "waits").toBe(true);
  r.capture(key(KEY.ESCAPE));
  expect(!r.waiting(), "Esc cancels").toBe(true);
  expect(hasEvent("interact", key(KEY.SPACE)), "unchanged").toBe(true);
  r.begin("menu", "key");
  r.capture(key(KEY.ESCAPE));
  expect(!r.waiting(), "bound").toBe(true);
  expect(s.getValue("controls", "bindings").menu.key, "Esc bound to the menu").toBe(KEY.ESCAPE);
  r.begin("names", "pad");
  r.capture(pad(JOY.UP));
  expect(s.getValue("controls", "bindings").names.pad, "a pad button saved").toBe(JOY.UP);
  expect(hasEvent("names", pad(JOY.UP)), "and applied").toBe(true);
  expect(!hasEvent("names", pad(JOY.X)), "replacing X").toBe(true);
  r.begin("toggle_fpv", "pad");
  r.capture(pad(JOY.UP));
  expect(r.conflict, "conflict named").toBe("names");
  r.resolve(false);
  expect(!hasEvent("toggle_fpv", pad(JOY.UP)), "cancel leaves it").toBe(true);
  expect(!r.waiting(), "and stops waiting").toBe(true);
  RebindScreen.reset(s);
  // Bindings saved earlier are applied at boot, over the project's map.
  s.setValue("controls", "bindings", { cycle_look: { key: 74, pad: JOY.X } });
  RebindScreen.applyBindings(s);
  expect(hasEvent("cycle_look", key(74)), "key applied").toBe(true);
  expect(!hasEvent("cycle_look", key(76)), "replacing L").toBe(true);
  expect(hasEvent("cycle_look", pad(JOY.X)), "pad applied").toBe(true);
  // X was name tags' by default: the saved binding wins, and name tags
  // lose it, as a rebind on the screen would take it; nothing answers to
  // X twice.
  expect(!hasEvent("names", pad(JOY.X)), "name tags lose pad X").toBe(true);
  expect(hasEvent("names", key(78)), "and keep N").toBe(true);
  for (const action of ACTIONS) {
    if (action !== "cycle_look") {
      expect(!hasEvent(action, pad(JOY.X)), action + " is not on X too").toBe(true);
    }
  }
  RebindScreen.reset(s);
  expect(hasEvent("names", pad(JOY.X)), "reset gives it back").toBe(true);
});

// Godot reads Engine.max_fps for the frame cap. A page has no Frame cap
// row, but main.ts still honours the setting: each frame it draws at most
// what Settings.framePolicy gives it, which is what is asked.
test("settings apply live in main", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel"]);
  main.settings.setValue("interface", "text_size", 1.5);
  expect(main.ui.fontSize(20), "text rescaled").toBe(30);
  expect(main.stack.ui, "and every screen reskinned").toBe(main.ui);
  main.settings.setValue("interface", "names", true);
  expect(main.host.namesOn, "name tags on").toBe(true);
  main.settings.setValue("developer", "tools", true);
  expect(main.dev.enabled && main.router.devShortcuts, "developer tools on").toBe(true);
  main.settings.setValue("developer", "tools", false);
  expect(!main.dev.enabled && !main.router.devShortcuts, "and off").toBe(true);
  main.settings.setValue("accessibility", "calm", true);
  expect(main.host.calm && (main.host.pack as Pack3D).calm, "calm reaches the pack").toBe(true);
  main.settings.setValue("controls", "mouse_sensitivity", 2.0);
  main.settings.setValue("controls", "stick_sensitivity", 0.5);
  main.settings.setValue("controls", "invert_y", true);
  const pack = main.host.pack as Pack3D;
  expect(pack.lookScale, "mouse").toBe(2.0);
  expect(pack.stickScale, "stick").toBe(0.5);
  expect(pack.invertY, "invert").toBe(true);
  main.settings.setValue("graphics", "frame_cap", 120);
  expect(Settings.framePolicy(main.settings, -1, main.options.fps).max_fps, "frame cap").toBe(120);
  main.settings.setValue("graphics", "frame_cap", 0);
  expect(Settings.framePolicy(main.settings, -1, main.options.fps).max_fps, "display rate").toBe(0);
});

test("the menu opens settings", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel"]);
  main.router.handle(key(KEY.ESCAPE));
  const menu = main.stack.top() as GameMenu;
  expect(!menu.actionButton("Settings").hidden, "Settings shown").toBe(true);
  menu.open_settings.emit();
  const sc = main.stack.top() as SettingsScreen;
  expect(sc instanceof SettingsScreen, "settings open").toBe(true);
  expect(sc.settings, "on the player's settings").toBe(main.settings);
  sc.openRebind();
  expect(main.stack.top() instanceof RebindScreen, "Rebind… opens the rebinding screen").toBe(true);
});

// Not ported: test_low_quality_lowers_shadows_msaa_and_reflections_and_high_restores_them.
// The shadow atlas split, MSAA, SSR and SSAO are Godot's renderer's; the
// page's one shadow map, which Low halves, is asked in "low quality
// survives a style switch".

/** How many streaks the voxel pack's rain draws now. */
function streaks(pack: Pack3D): number {
  return (pack as unknown as { rainNode: LineSegments }).rainNode.geometry.drawRange.count / 2;
}

// Godot's solarpunk; the voxel pack's rain is the same Pack3D rain. Not
// ported: the streaks under the lamps, which the voxel style has none of.
test("calm rain is a quarter without streaks", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel"]);
  const pack = main.host.pack as Pack3D;
  pack.setRain(1.0);
  expect(streaks(pack), "full rain").toBe(RAIN_STREAKS);
  main.settings.setValue("accessibility", "calm", true);
  expect(streaks(pack), "a quarter").toBe(RAIN_STREAKS / 4);
  main.host.activate("voxel", main.manifest, main.model, main.motion, 0.0);
  (main.host.pack as Pack3D).setRain(1.0);
  expect(streaks(main.host.pack as Pack3D), "kept after a switch").toBe(RAIN_STREAKS / 4);
});

// The orbit rig's drag is its `press` and `drag`, as the page hands them
// over; the first-person camera's `handle` takes the mouse motion's
// relative pixels.
// Godot's lowpoly_tropical is the voxel pack here.
test("sensitivity and invert scale the mouse and stick look", async () => {
  const r = new Rig();
  r.press(true);
  const move = new Vec2(10, 10);
  const yaw = r.yaw;
  const pitch = r.pitch;
  r.lookScale = 2.0;
  r.drag(move);
  expect(Math.abs(r.yaw - (yaw - 10 * DRAG_DEGREES_PER_PX * 2.0)) < 1e-6, "twice the turn").toBe(true);
  expect(Math.abs(r.pitch - (pitch - 10 * DRAG_DEGREES_PER_PX * 2.0)) < 1e-6, "and the tilt").toBe(true);
  r.invertY = true;
  r.drag(move);
  expect(Math.abs(r.pitch - pitch) < 1e-6, "inverted, it tilts back").toBe(true);
  const eye = new FpvCamera();
  eye.captured = true;
  eye.lookScale = 2.0;
  eye.invertY = true;
  eye.handle(move);
  expect(isEqualApprox(eye.yaw, -10 * FpvCamera.MOUSE_SENSITIVITY * 2.0), "first-person turn scaled").toBe(true);
  expect(isEqualApprox(eye.pitch, 10 * FpvCamera.MOUSE_SENSITIVITY * 2.0), "and its pitch inverted").toBe(true);
  const main: Main = await bootedMainInPage(["--crowd=0", "--style=voxel"]);
  main.settings.setValue("controls", "mouse_sensitivity", 3.0);
  main.settings.setValue("controls", "stick_sensitivity", 0.5);
  const pack = main.host.pack as Pack3D;
  const rig = pack.rig as OrbitRig;
  expect(rig.lookScale, "the rig takes the mouse sensitivity").toBe(3.0);
  const before = rig.yaw;
  pack.orbit(new Vec2(1, 0), 0.1);
  const turned = before - rig.yaw;
  expect(Math.abs(turned - STICK_DRAG_PX_PER_S * 0.1 * 0.3 * 0.5) < 1e-6, "the stick turns at its own sensitivity").toBe(true);
});

// ---- The final review's fixes ----

test("b cancels a controller wait except for stop", () => {
  const r = rebindScreen();
  r.begin("interact", "pad");
  let hint = r.hint.textContent ?? "";
  expect(hint.includes("B") && hint.includes("Esc"), "the hint names B and Esc: " + hint).toBe(true);
  r.capture(pad(JOY.B));
  expect(!r.waiting(), "B cancels").toBe(true);
  expect(hasEvent("interact", pad(JOY.A)), "Act keeps A").toBe(true);
  expect(!hasEvent("interact", pad(JOY.B)), "and is not given B").toBe(true);
  expect(!("interact" in r.settings.getValue("controls", "bindings")), "nothing saved").toBe(true);
  r.begin("cancel", "pad");
  hint = r.hint.textContent ?? "";
  expect(hint.includes("Esc cancels") && !hint.includes("B "), "for Stop only Esc cancels: " + hint).toBe(true);
  r.capture(pad(JOY.B));
  expect(!r.waiting(), "B is taken as Stop's button").toBe(true);
  expect(r.settings.getValue("controls", "bindings").cancel.pad, "and saved").toBe(JOY.B);
  r.begin("interact", "key");
  hint = r.hint.textContent ?? "";
  expect(hint.includes("Esc") && hint.includes("B"), "waiting for a key, Esc or B cancels: " + hint).toBe(true);
  r.begin("menu", "key");
  hint = r.hint.textContent ?? "";
  expect(hint.includes("B cancels") && !hint.includes("Esc"), "for the menu's key only B does: " + hint).toBe(true);
  r.capture(pad(JOY.B));
  expect(!r.waiting(), "and it does").toBe(true);
  RebindScreen.reset(r.settings);
});

// Not ported: test_an_unlimited_frame_cap_shows_vsync_off_and_fixed. A
// page has no Vsync or Frame cap row.
