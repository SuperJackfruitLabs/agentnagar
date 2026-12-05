// @vitest-environment happy-dom
// Follows city/godot/tests/test_title.gd.
//
// Godot boots main.gd on its fixture packs (fake_pack, broken_pack); here
// main.ts boots in the test's page on the voxel pack (`bootedMainInPage`),
// with its settings kept in memory, so a setting saved "before the launch"
// is put in a store the boot is given. Where Godot reads what its fake pack
// recorded (the title's drift, the flights), the port asks the voxel pack's
// orbit rig, and records the flights by watching the pack's `flyTo`. Other
// styles a test needs to list or choose are registered for it, drawn by
// the voxel pack. The map (W5) is not in this build, so the title's
// "Map & read" stays hidden; and a page cannot close itself, so Quit is
// never shown (as in Godot's own web build). The 2D pack's previews and
// camera are not drawn by this build: those parts are noted where they
// would stand.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DirectionalLight, Group, PerspectiveCamera, Scene, Vector3 } from "three";
import type { Object3D } from "three";
import { afterEach, expect, test, vi } from "vitest";
import * as CityArgs from "../src/core/args";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import { InputMap, KEY } from "../src/core/input_router";
import type { InputEvent } from "../src/core/input_router";
import { OrbitRig } from "../src/core/orbit_rig";
import { BANNER } from "../src/core/ui/play_hud";
import { shown } from "../src/core/ui/screen";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { GameMenu } from "../src/core/ui/screens/game_menu";
import { JoinScreen, PREVIEW_ID } from "../src/core/ui/screens/join";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import { SettingsScreen } from "../src/core/ui/screens/settings_screen";
import { NAME_SIZE, TitleScreen } from "../src/core/ui/screens/title";
import { MemoryStore, Settings } from "../src/core/ui/settings";
import { UiTheme } from "../src/core/ui/ui_theme";
import type { CityWorld } from "../src/core/city_world";
import type { Main } from "../src/main";
import { Pack3D } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { CITY, bootedMainInPage, voxelPack } from "./suite";

afterEach(() => {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  (document.activeElement as HTMLElement | null)?.blur?.();
  document.body.replaceChildren();
});

/** A store holding `values` ({section: {key: value}}), as a settings file saved before the launch. */
function storeWith(values: Record<string, Dict>): MemoryStore {
  const store = new MemoryStore();
  const saved = new Settings(store);
  for (const [section, keys] of Object.entries(values)) {
    for (const [k, v] of Object.entries(keys)) {
      saved.setValue(section, k, v);
    }
  }
  return store;
}

/** Main booted on the title, on settings of its own (a fresh store unless given). */
function titled(store = new MemoryStore(), extraStyles: string[] = []): Promise<Main> {
  return bootedMainInPage(["--crowd=0", "--title"], { store, extraStyles });
}

function title(main: Main): TitleScreen {
  return main.stack.top() as TitleScreen;
}

/** The voxel pack's orbit rig. */
function rig(main: Main): OrbitRig {
  return (main.host.pack as Pack3D).rig as OrbitRig;
}

/** Every flight the pack shown is asked for from now on, as [groundCm, seconds] (the fake pack's `flights`). */
function flights(main: Main): [Vec2, number][] {
  const seen: [Vec2, number][] = [];
  const pack = main.host.pack as StylePack;
  const fly = pack.flyTo.bind(pack);
  vi.spyOn(pack, "flyTo").mockImplementation((groundCm: Vec2, seconds: number, keepView = false) => {
    seen.push([groundCm, seconds]);
    fly(groundCm, seconds, keepView);
  });
  return seen;
}

test("title first with no player", async () => {
  const main = await titled();
  expect(main.stack.top() instanceof TitleScreen, "title").toBe(true);
  expect(main.player.id, "nobody joined").toBe("");
  expect(shown(main.hud.fixture) || title(main).root.querySelector("[data-name='Fixture']") !== null, "fixture notice on the title").toBe(true);
});

test("explore on first launch asks and joins", async () => {
  const main = await titled();
  title(main).explore.emit();
  const j = main.stack.top() as JoinScreen;
  expect(j instanceof JoinScreen, "asks how to enter").toBe(true);
  j.done.emit("registered", "3,1");
  expect(main.player.id !== "", "joined").toBe(true);
  expect(main.stack.top(), "in play").toBe(main.hud);
  expect(main.settings.getValue("interface", "join_as"), "remembered").toBe("registered");
});

test("just watch joins nobody", async () => {
  const main = await titled();
  title(main).explore.emit();
  (main.stack.top() as JoinScreen).done.emit("none", "0,0");
  expect(main.player.id, "watching").toBe("");
  expect(main.stack.top(), "in play").toBe(main.hud);
});

test("a later launch skips the question", async () => {
  const main = await titled();
  main.settings.setValue("interface", "join_as", "observer");
  title(main).explore.emit();
  expect(main.player.id !== "", "joined straight away").toBe(true);
  expect(main.player.observer, "as an observer").toBe(true);
});

test("quit to title leaves and explore joins again", async () => {
  const main = await titled();
  main.settings.setValue("interface", "join_as", "registered");
  title(main).explore.emit();
  expect(main.player.id !== "", "joined").toBe(true);
  main.quitToTitle();
  expect(main.stack.top() instanceof TitleScreen, "title again").toBe(true);
  expect(main.player.id, "left").toBe("");
  title(main).explore.emit();
  expect(main.player.id !== "", "joined again").toBe(true);
});

test("play arguments skip the title", async () => {
  // Godot's fixture pack is the voxel pack here.
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel", "--as=none"]);
  expect(main.stack.top(), "straight to play").toBe(main.hud);
});

// ---- Beyond the first six ----

// The test's page is 1024 wide (happy-dom's window), the full layout, where
// Godot's headless window is 64 px wide, the narrow one; the narrow name's
// size is checked in narrow_layout.test.ts. The display face is the skin's
// `--ui-font-display`, which ui.css gives the title's h1: a page computes
// no style here, so the port asks the skin that the stack carries.
test("the title card and its menu", async () => {
  const main = await titled();
  const t = title(main);
  expect(main.stack.screens.length, "the HUD under the title, and nothing else").toBe(2);
  expect(main.stack.screens[0], "the HUD at the bottom").toBe(main.hud);
  expect(!main.hud.isVisible(), "hidden on the title").toBe(true);
  expect(t.nameLabel.textContent, "the name, upper case").toBe("AGENTNAGAR");
  expect(t.narrow, "the full layout").toBe(false);
  expect(t.nameLabel.style.fontSize, "large").toBe(`${main.ui.displaySize(NAME_SIZE)}px`);
  expect(t.nameLabel.tagName === "H1" && main.stack.root.style.getPropertyValue("--ui-font-display") === main.ui.displayFont, "in the display font").toBe(true);
  expect(t.buttons.map((b) => b.name), "the five actions, in order").toEqual(["Explore", "Map & read", "Settings", "About", "Quit"]);
  // Godot: "the map is there to read". The map is W5's: hidden until then.
  expect(t.actionButton("Map & read").hidden, "the map is not in this build").toBe(true);
  // A page is always "web": Quit is never shown.
  expect(!t.actionButton("Quit").hidden, "Quit only off the web").toBe(false);
  expect(document.activeElement, "Explore has the focus").toBe(t.actionButton("Explore"));
  const fixture = t.root.querySelector("[data-name='Fixture']");
  expect(fixture !== null && fixture.textContent === BANNER, "the fixture line on the title").toBe(true);
  expect(!main.router.worldEnabled, "no walking, no camera on the title").toBe(true);
});

test("the card steps aside for a screen over it", async () => {
  const main = await titled();
  const t = title(main);
  t.explore.emit();
  expect(t.panel.hidden, "hidden under the Join screen").toBe(true);
  expect(shown(t.fixture), "the fixture line stays").toBe(true);
  main.stack.back();
  expect(!t.panel.hidden, "back again").toBe(true);
});

test("back does nothing on the title", async () => {
  const main = await titled();
  const t = main.stack.top();
  main.stack.back();
  expect(main.stack.top(), "still the title").toBe(t);
  main.router.menu.emit();
  expect(main.stack.top(), "Esc opens no game menu over it").toBe(t);
});

// Godot's focus neighbours are `links`. With the map hidden (W5) and no
// Quit on a page, the shown buttons are Explore, Settings and About: down
// from Explore is Settings, and up wraps to About, the last. (Godot's test
// names Settings as the last when Quit is hidden, as it was before About
// came after it.) The title with the map available, as Godot's desktop
// build has it, is asked of the screen alone below.
test("the d pad runs round the title menu", async () => {
  const main = await titled();
  const t = title(main);
  const explore = t.actionButton("Explore");
  const quit = t.actionButton("Quit");
  expect(t.links.get(explore)?.bottom, "down to the next action shown (Map & read is not in this build)").toBe(t.actionButton("Settings"));
  expect(t.links.get(explore)?.top, "up wraps to the last").toBe(!quit.hidden ? quit : t.actionButton("About"));

  document.body.replaceChildren();
  const stack = new ScreenStack(document.body);
  stack.setTheme(UiTheme.fromStyle({}));
  const alone = new TitleScreen();
  stack.push(alone);
  expect(alone.links.get(alone.actionButton("Explore"))?.bottom, "down to Map & read").toBe(alone.actionButton("Map & read"));
  expect(alone.links.get(alone.actionButton("Explore"))?.top, "up wraps to the last").toBe(alone.actionButton("About"));
});

test("settings from the title and back", async () => {
  const main = await titled();
  const t = title(main);
  t.open_settings.emit();
  expect(main.stack.top() instanceof SettingsScreen, "settings open over the title").toBe(true);
  main.stack.back();
  expect(main.stack.top(), "back to the title").toBe(t);
});

// The styles chosen here are registered beside the voxel pack, which draws
// them (Godot's test boots on the real styles).
test("the title starts in the last used style", async () => {
  const main = await titled(storeWith({ interface: { style: "pixel_art" } }), ["pixel_art"]);
  expect(main.host.packDir, "the style last chosen").toBe("pixel_art");
});

// Godot's fixture packs give fake_pack order 1; here the first by order of
// the styles registered.
test("a first launch starts in the first style by order", async () => {
  let main = await titled(new MemoryStore(), ["pixel_art", "anime_cel"]);
  expect(main.styles, "pixel art (2) before voxel (3) and anime (4)").toEqual(["pixel_art", "voxel", "anime_cel"]);
  expect(main.host.packDir, "order 1").toBe(main.styles[0]);
  main = await titled(storeWith({ interface: { style: "no_such_style" } }), ["pixel_art", "anime_cel"]);
  expect(main.host.packDir, "a style that is gone falls back to the first").toBe(main.styles[0]);
});

test("style on the command line wins over the saved one", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel", "--as=none"], { store: storeWith({ interface: { style: "pixel_art" } }), extraStyles: ["pixel_art"] });
  expect(main.host.packDir, "--style chosen").toBe("voxel");
});

test("who gets the title", () => {
  let o = CityArgs.parse([]);
  expect(CityArgs.showsTitle(o, false), "a plain launch").toBe(true);
  expect(!CityArgs.showsTitle(o, true), "not a test or a tool").toBe(true);
  o = CityArgs.parse(["--as=observer"]);
  expect(!CityArgs.showsTitle(o, false), "play arguments go straight to play").toBe(true);
  o = CityArgs.parse(["--title", "--style=voxel"]);
  expect(CityArgs.showsTitle(o, true), "--title forces it").toBe(true);
});

test("tools boot straight to play", async () => {
  const main = await bootedMainInPage(["--crowd=0"], { forTool: true });
  expect(main.stack.top(), "the bench and the audit are unchanged").toBe(main.hud);
});

test("the title drifts and explore flies down", async () => {
  const main = await titled();
  const r = rig(main);
  expect(r.drifting, "the camera drifts behind the title").toBe(true);
  const flown = flights(main);
  main.settings.setValue("interface", "join_as", "none");
  title(main).explore.emit();
  expect(!r.drifting, "the drift stops").toBe(true);
  expect(flown, "Just watch flies to the square").toEqual([[main.squareCentre(), 1.2]]);
  expect(main.hud.isVisible(), "the HUD shows").toBe(true);
});

test("calm mode neither drifts nor flies", async () => {
  const main = await titled(storeWith({ accessibility: { calm: true }, interface: { join_as: "none" } }));
  expect(!rig(main).drifting, "no drift").toBe(true);
  const flown = flights(main);
  title(main).explore.emit();
  expect(flown, "a cut").toEqual([[main.squareCentre(), 0.0]]);
});

test("calm mode turned on at the title stops the drift", async () => {
  const main = await titled();
  main.settings.setValue("accessibility", "calm", true);
  expect(!rig(main).drifting, "stopped").toBe(true);
  main.settings.setValue("accessibility", "calm", false);
  expect(rig(main).drifting, "drifting again").toBe(true);
});

/** Whether the player is on the ground in the city: in its own view, and off the tram (Godot's `player.present`). */
function present(main: Main): boolean {
  return main.player.id !== "" && main.player.view.pos !== undefined && main.player.view.pos !== null && !main.player.aboard;
}

function tick(main: Main): number {
  return (main.driver.world as CityWorld).tick();
}

/** The HUD's prompt while it shows, else "" (Godot's prompt()). */
function prompt(main: Main): string {
  return main.hud.prompt.hidden ? "" : (main.hud.promptLabel.textContent ?? "");
}

// Joining by tram, Explore flies the view to the Square's stop at once,
// where the player will step off, and while the player waits to ride in
// the prompt counts down the ticks until its tram reaches the Square
// ("Your tram reaches the Square in N s"). Once the player is on the
// ground no second flight comes.
test("explore frames the square stop and counts down to the tram", async () => {
  const main = await titled();
  // Joining at 5, east:1 (entering at 1) has gone by: the next to reach
  // the Square is east:2, entering at 31.
  for (let i = 0; i < 5; i++) {
    main.driver.stepOnce();
  }
  main.settings.setValue("interface", "join_as", "registered");
  const flown = flights(main);
  title(main).explore.emit();
  const stop = CityGeometry.rectM(CityGeometry.roomOf(main.manifest, "room:tram-stop").rect).center().mul(100.0);
  expect(flown, "down to the Square's stop, where the player steps off, at once").toEqual([[stop, 1.2]]);
  const countdown = new Map<number, number>();
  let off = -1;
  let waited = 0;
  for (let i = 0; i < 60; i++) {
    main.process(0.0);
    if (present(main)) {
      off = tick(main);
      break;
    }
    if (!main.player.aboard) {
      const m = /^Your tram reaches the Square in (\d+) s$/.exec(prompt(main));
      expect(m !== null, "waiting to ride in: " + prompt(main)).toBe(true);
      if (m !== null) {
        countdown.set(tick(main), parseInt(m[1], 10));
      }
    }
    waited += 1;
    main.driver.stepOnce();
  }
  expect(off > 0, "rode in and stepped off").toBe(true);
  expect(waited > 20, `waited for the tram: ${waited} ticks`).toBe(true);
  expect(countdown.size > 20, `counted down while it waited: ${countdown.size} ticks`).toBe(true);
  for (const [t, n] of countdown) {
    expect(n, `at tick ${t} the countdown is the ticks to the Square`).toBe(off - t);
  }
  expect(flown.length, "no second flight").toBe(1);
});

test("quit to title puts the title back as it was", async () => {
  const main = await titled();
  main.settings.setValue("interface", "join_as", "registered");
  title(main).explore.emit();
  main.router.menu.emit();
  const menu = main.stack.top() as GameMenu;
  expect(menu instanceof GameMenu, "the game menu").toBe(true);
  expect(!menu.actionButton("Quit to title").hidden, "Quit to title is offered").toBe(true);
  menu.quit_to_title.emit();
  expect(main.stack.top() instanceof TitleScreen, "the title").toBe(true);
  expect(main.stack.screens.length, "the HUD under the title, and nothing else").toBe(2);
  expect(!main.hud.isVisible(), "the HUD hidden").toBe(true);
  expect(rig(main).drifting, "drifting again").toBe(true);
  expect(main.host.avatarId, "no avatar").toBe("");
  expect(main.driver.viewer, "the public view").toBe("public");
  expect(!main.router.worldEnabled, "no walking").toBe(true);
});

// Quit to title and then Explore joins again straight away: the last
// visit leaves on the next tick, the HUD showing the wait meanwhile
// ("Your tram reaches the Square in "), and the new visit rides in on the
// soonest tram as a first one does.
test("quit to title then explore joins within a tick", async () => {
  const main = await titled();
  main.settings.setValue("interface", "join_as", "registered");
  title(main).explore.emit();
  for (let i = 0; i < 45; i++) {
    main.process(0.0);
    if (present(main)) {
      break;
    }
    main.driver.stepOnce();
  }
  expect(present(main), "the first visit rode in").toBe(true);
  main.quitToTitle();
  title(main).explore.emit();
  expect(main.player.id, "the core refuses a second arrival until the first has gone").toBe("");
  main.process(0.0);
  expect(prompt(main).startsWith("Your tram reaches the Square in "), "the wait is shown: " + prompt(main)).toBe(true);
  main.driver.stepOnce();
  main.process(0.0);
  expect(main.player.id !== "", "joined on the next tick").toBe(true);
  let arrived = -1;
  for (let i = 0; i < 45; i++) {
    main.process(0.0);
    if (present(main)) {
      arrived = i;
      break;
    }
    main.driver.stepOnce();
  }
  expect(arrived >= 0, "and rode in, as a first visit does").toBe(true);
});

test("settings look row changes the look only", async () => {
  const main = await titled();
  main.settings.setValue("interface", "join_as", "observer");
  title(main).open_settings.emit();
  const s = main.stack.top() as SettingsScreen;
  // Godot's `visible` is the row's own flag (its page is not the one shown).
  expect(!(s.lookButton.parentElement as HTMLElement).hidden, "the Look row shows").toBe(true);
  s.open_look.emit();
  const j = main.stack.top() as JoinScreen;
  expect(j instanceof JoinScreen && j.lookOnly, "the look step alone").toBe(true);
  expect(j.joinAs, "as saved").toBe("observer");
  j.done.emit("observer", "5,2");
  expect(main.settings.getValue("interface", "look"), "saved").toBe("5,2");
  expect(main.settings.getValue("interface", "join_as"), "unchanged").toBe("observer");
  expect(main.stack.top(), "back to the settings").toBe(s);
});

// ---- The Join screen ----

function joinScreen(lookOnly = false, pack: StylePack | null = null): JoinScreen {
  const j = new JoinScreen();
  j.lookOnly = lookOnly;
  j.joinAs = "observer";
  j.pack = pack;
  const stack = new ScreenStack(document.body);
  stack.setTheme(UiTheme.fromStyle({}));
  stack.push(j);
  return j;
}

function key(code: number): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed: true, echo: false, shift: false };
}

test("join asks how to enter then for a look", () => {
  const j = joinScreen();
  expect(j.step, "how to enter first").toBe(1);
  expect(j.choices.map((b) => b.name), "three ways in").toEqual(["Visitor", "Observer", "Just watch"]);
  expect(document.activeElement, "Visitor focused").toBe(j.choices[0]);
  const got: [string, string][] = [];
  j.done.connect((a, l) => got.push([a, l]));
  j.choose("registered");
  expect(j.step, "then the look").toBe(2);
  expect(!j.lookBox.hidden && j.choiceBox.hidden, "only the look step shows").toBe(true);
  j.stepOutfit(-1);
  expect(j.outfit, "outfits wrap round").toBe(7);
  j.stepHair(1);
  j.stepHair(1);
  expect(j.hair, "hair steps").toBe(2);
  expect(j.lookText(), "the look as the core takes it").toBe("7,2");
  j.start();
  expect(got, "Start says how and in what look").toEqual([["registered", "7,2"]]);
});

test("just watch asks no look", () => {
  const j = joinScreen();
  const got: [string, string][] = [];
  j.done.connect((a, l) => got.push([a, l]));
  j.choose("none");
  expect(got, "done at once").toEqual([["none", "0,0"]]);
});

test("back from the look returns to the question", () => {
  const j = joinScreen();
  const stack = j.stack as ScreenStack;
  j.choose("registered");
  stack.back();
  expect(stack.top(), "still open").toBe(j);
  expect(j.step, "the question again").toBe(1);
  stack.back();
  expect(stack.top(), "and then closed").toBe(null);
});

test("look only skips the question and keeps join as", () => {
  const j = joinScreen(true);
  expect(j.step, "the look at once").toBe(2);
  const got: [string, string][] = [];
  j.done.connect((a, l) => got.push([a, l]));
  j.start();
  expect(got, "join_as carried through").toEqual([["observer", "0,0"]]);
});

// Godot emits a ui_left / ui_right action on the row's value; here the
// value's own input (Godot's gui_input) is given the arrow keys.
test("the look rows step with left and right", () => {
  const j = joinScreen(true);
  const outfitValue = j.value(j.outfitRow);
  const hairValue = j.value(j.hairRow);
  j.guiInputs.get(outfitValue)?.(key(KEY.RIGHT));
  expect(j.outfit, "right, the next outfit").toBe(1);
  j.guiInputs.get(hairValue)?.(key(KEY.LEFT));
  expect(j.hair, "left, the hair before, wrapping").toBe(3);
  expect(j.links.get(outfitValue)?.bottom, "down to the hair").toBe(hairValue);
  expect(j.links.get(hairValue)?.bottom, "down to Start").toBe(j.startButton);
});

/** A pack that makes no figure (tests/fixtures/fake_pack/pack.gd's empty Node). */
class NoFigures extends StylePack {
  override makeOccupant(view: Dict): Object3D {
    this.resolve("occupants", StylePack.occupantKey(view));
    return new Group();
  }
}

test("a pack without figures shows the numbers only", () => {
  const j = joinScreen(true, new NoFigures());
  expect(j.preview === null || j.preview.hidden, "no preview").toBe(true);
  const text = j.value(j.outfitRow).textContent ?? "";
  expect(text.includes("1"), "the number shows: " + text).toBe(true);
});

/** The Join screen's own scene, which a page keeps inside the screen. */
function previewScene(j: JoinScreen): Scene {
  return (j as unknown as { scene: Scene }).scene;
}

// Godot's lowpoly_tropical figure; the voxel pack is this build's 3D pack.
// The preview is a canvas of its own, drawn by a renderer of its own into a
// scene of its own (there is no WebGL here, so the figure is kept, not
// drawn). The figure is the pack's person, not Godot's "Model" child.
test("a 3d pack shows a lit turning figure", async () => {
  const { pack } = await voxelPack();
  const j = joinScreen(true, pack);
  expect(j.preview instanceof HTMLCanvasElement && !j.preview.hidden, "a preview").toBe(true);
  const scene = previewScene(j);
  let inPreview = false;
  scene.traverse((o) => {
    inPreview ||= o === pack;
  });
  expect(scene instanceof Scene && !inPreview, "a world of its own").toBe(true);
  const lights: Object3D[] = [];
  scene.traverse((o) => {
    if (o instanceof DirectionalLight) {
      lights.push(o);
    }
  });
  expect(lights.length > 0, "lit").toBe(true);
  expect((j as unknown as { camera: PerspectiveCamera | null }).camera instanceof PerspectiveCamera, "a camera").toBe(true);
  const figure = j.figure as Object3D;
  expect(figure !== null && figure.children.length > 0, "a person").toBe(true);
  const before = figure.rotation.y;
  j.turn(1.0);
  expect(Math.abs(figure.rotation.y - before - 0.5) < 1e-6, "turning at 0.5 rad/s").toBe(true);
  expect(!pack.labels.has(PREVIEW_ID) && !pack.nodes.has(PREVIEW_ID), "the pack keeps nothing of it").toBe(true);
  j.stepOutfit(1);
  expect(j.figure !== figure && j.figure !== null, "a new look, a new figure").toBe(true);
});

// Not ported: test_pixel_art_shows_its_sprite_in_a_2d_preview. This build
// draws no 2D pack.

// ---- The camera hooks ----

test("the orbit rig circles the square at the diagonal", () => {
  const r = new OrbitRig();
  r.frame(new Rect2(0, 0, 40, 30), new Vector3(20, 0, 15));
  r.applyPreset("diagonal");
  const distance = r.distance;
  const pitch = r.pitch;
  r.drift(new Vector3(10, 0, 5));
  expect(r.position.toArray(), "round the square's centre").toEqual([10, 0, 5]);
  expect([r.pitch, r.distance], "at the diagonal's pitch and distance").toEqual([pitch, distance]);
  const yaw = r.yaw;
  r.advance(90.0);
  expect(Math.abs(r.yaw - yaw - 180.0) < 1e-6, `half a turn in 90 s: ${r.yaw - yaw}`).toBe(true);
  r.stopDrift();
  r.advance(10.0);
  expect(Math.abs(r.yaw - yaw - 180.0) < 1e-6, "stopped").toBe(true);
});

test("the orbit rig flies and cuts", () => {
  const r = new OrbitRig();
  r.frame(new Rect2(0, 0, 40, 30), new Vector3(20, 0, 15));
  r.drift(new Vector3(10, 0, 5));
  r.distance = 80.0;
  r.yaw = 350.0;
  r.flyTo(new Vector3(30, 0, 25), 40.0, 32.0, 1.2);
  r.advance(0.6);
  expect(r.position.x > 10.0 && r.position.x < 30.0, "on its way").toBe(true);
  expect(r.yaw > 350.0 && r.yaw < 32.0 + 360.0, `turning the short way, through north: ${r.yaw}`).toBe(true);
  r.advance(0.6);
  expect(r.position.toArray(), "arrived").toEqual([30, 0, 25]);
  expect(r.distance, "at the distance asked").toBe(40.0);
  expect(Math.abs((((r.yaw % 360) + 360) % 360) - 32.0) < 1e-6, `at the yaw asked: ${r.yaw}`).toBe(true);
  r.flyTo(new Vector3(0, 0, 0), 30.0, -10.0, 0.0);
  expect([r.position.toArray(), r.distance, r.yaw], "a cut").toEqual([[0, 0, 0], 30.0, -10.0]);
});

// Godot's lowpoly_tropical; here the voxel pack, this build's 3D pack.
test("pack 3d drifts round the square and flies to the diagonal distance", async () => {
  const { pack } = await voxelPack();
  const r = pack.rig as OrbitRig;
  pack.titleDrift(true);
  const heart = r.position.clone();
  const own = (pack as unknown as { heart(): Vec2 }).heart();
  expect(Math.abs(heart.x - own.x) < 1e-6 && Math.abs(heart.z - own.y) < 1e-6, "round the square").toBe(true);
  pack.process(1.0);
  expect(r.drifting, "drifting").toBe(true);
  pack.titleDrift(false);
  pack.flyTo(new Vec2(1000, 2000), 0.0);
  expect(r.position.toArray(), "cut to the point").toEqual([10, 0, 20]);
  const presetDistance = r.distance;
  const presetYaw = r.yaw;
  r.applyPreset("diagonal");
  expect(presetDistance, "at the preset's distance").toBe(r.distance);
  expect(presetYaw, "facing as the preset does").toBe(r.yaw);
});

// Godot switches to lowpoly_tropical; the voxel pack shown is this build's 3D pack.
test("after explore the 3d view lands at the diagonal heading", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--title", "--dev"]);
  const r = rig(main);
  expect(r.drifting, "drifting behind the title").toBe(true);
  (main.host.pack as Pack3D).process(70.0);
  const turned = (((r.yaw - r.presetYaw("diagonal")) % 360) + 360) % 360;
  expect(turned > 100.0 && turned < 260.0, `the drift has turned well away: ${turned}`).toBe(true);
  main.settings.setValue("interface", "join_as", "none");
  title(main).explore.emit();
  expect(r.flying(), "flying, not cutting").toBe(true);
  for (let i = 0; i < 20; i++) {
    (main.host.pack as Pack3D).process(0.1);
  }
  expect(!r.flying(), "landed").toBe(true);
  const d = r.yaw - r.presetYaw("diagonal");
  const off = Math.abs((((d + 180) % 360) + 360) % 360 - 180);
  expect(off < 0.01, `at the diagonal's yaw, as a calm cut or a play launch would be: ${off} off`).toBe(true);
});

// Not ported: test_pixel_art_pans_back_and_forth_and_flies_with_shift_view.
// This build draws no 2D pack.

// ---- The final review's fixes ----

/** A pack whose world never builds (tests/fixtures/broken_pack/pack.gd). */
class BrokenPack extends StylePack {
  override buildWorld(_manifest: Dict): boolean {
    return false;
  }
}

// Godot's broken_pack fixture is registered beside the voxel pack, as
// main.test.ts registers it, before the rest of the boot. Not ported: that
// the error's layer is above every screen's, which is ui.css's stacking (a
// page here is not painted).
test("a style that fails on the title path shows its error over the title", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--title"], { store: storeWith({ interface: { style: "broken_pack" } }), begin: false });
  main.host.register("broken_pack", () => new BrokenPack());
  main.host.setStyle("broken_pack", JSON.parse(readFileSync(join(CITY, "godot", "tests", "fixtures", "broken_pack", "style.json"), "utf8")));
  main.styles = main.host.discover();
  vi.spyOn(console, "error").mockImplementation(() => {});
  main.begin();
  expect(main.stack.top() instanceof TitleScreen, "the title").toBe(true);
  const text = main.hud.errorLabel.textContent ?? "";
  expect(text.includes("could not be shown"), "the error: " + text).toBe(true);
  expect(shown(main.hud.errorLabel), "shown on the title").toBe(true);
});

// Godot switches from lowpoly_tropical to pixel_art, whose figure is a 2D
// sprite. Here the style switched to is registered beside the voxel pack
// and drawn by it, so its figure is a 3D one too: what is asked is that
// the Join screen takes the style shown now and dresses its figure in it.
test("the join screen follows a style switch", async () => {
  const main = await bootedMainInPage(["--crowd=0", "--title", "--style=voxel"], { extraStyles: ["pixel_art"] });
  title(main).explore.emit();
  const j = main.stack.top() as JoinScreen;
  j.choose("registered");
  expect(j.figure !== null && j.figure.children.length > 0, "a 3D figure").toBe(true);
  const before = j.figure;
  main.activate("pixel_art");
  expect(main.host.packDir, "switched").toBe("pixel_art");
  expect(j.pack, "the Join screen has the style shown now").toBe(main.host.pack);
  j.stepOutfit(1);
  expect(j.figure !== null && j.figure !== before, "dressed by it").toBe(true);
  expect(j.lookBox.firstChild, "the preview in its place").toBe(j.preview);
});
