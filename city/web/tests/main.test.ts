// @vitest-environment happy-dom
// Follows city/godot/tests/test_main.gd.
//
// Godot's tests boot main.gd and read its HUD, router, menus and developer
// panel. What those tests check of the launch options (src/core/args.ts),
// of the driver, the model and the host wired by hand the way main.ts wires
// them, and of how main.ts lands a tick over several frames, is asked of a
// Main made without a page (no canvas, and a stand-in for the page the HUD
// writes to). The launch options reach the page in its query string, so
// each boot is given one, as `CityArgs.fromQuery` reads it. What reads the
// HUD, the router, the menus and the developer panel boots main.ts in the
// test's page instead (`bootedMainInPage`, on the voxel pack, where Godot
// boots on its fake pack), and hands it input as the page does, through
// `dispatch`, or straight to the router as Godot's tests do. The tests that
// are not ported are noted where they would stand, each with why.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Group } from "three";
import type { Object3D } from "three";
import { expect, test, vi } from "vitest";
import type { Options } from "../src/core/args";
import { fromQuery, notSupported, parse, showsTitle, unknown } from "../src/core/args";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Vec2 } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { AXIS, InputMap, JOY, KEY } from "../src/core/input_router";
import { Motion } from "../src/core/motion";
import { NavQuery } from "../src/core/nav_query";
import type { OrbitRig } from "../src/core/orbit_rig";
import { SceneModel } from "../src/core/scene_model";
import { StyleHost } from "../src/core/style_host";
import { shown } from "../src/core/ui/screen";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import { MemoryStore, Settings } from "../src/core/ui/settings";
import { WorldDriver } from "../src/core/world_driver";
import { Pack3D } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { Main } from "../src/main";
import { CITY, STYLES, bootedMainInPage, cityModule, districtFeed, districtLayout, districtManifest } from "./suite";

const FAKE = "fake_pack";
const BROKEN = "broken_pack";

/** A pack that draws nothing and records what it was asked to show (tests/fixtures/fake_pack/pack.gd). */
class FakePack extends StylePack {
  built = false;

  override buildWorld(manifest: Dict): boolean {
    this.built = "city" in manifest;
    return this.built;
  }

  override teardown(): void {
    super.teardown();
    this.built = false;
  }

  override makeOccupant(view: Dict): Object3D {
    this.resolve("occupants", StylePack.occupantKey(view));
    return new Group();
  }

  override setPresence(id: string, headline: string): void {
    super.setPresence(id, headline);
    this.resolve("headlines", headline);
  }
}

/** A pack whose world never builds (tests/fixtures/broken_pack/pack.gd). */
class BrokenPack extends StylePack {
  override buildWorld(_manifest: Dict): boolean {
    return false;
  }
}

function fixtureStyle(dir: string): Dict {
  return JSON.parse(readFileSync(join(CITY, "godot", "tests", "fixtures", dir, "style.json"), "utf8"));
}

/** What main.ts holds once booted, less the page: the HUD, the renderer and the keys. */
interface Client {
  options: Options;
  d: WorldDriver;
  host: StyleHost;
  model: SceneModel;
  motion: Motion;
  nav: NavQuery;
  /** The places, from the core: what a pack is built from. */
  layout: Dict;
  styles: string[];
  /** The projection that landed last. */
  last: Dict;
  /** A projection's path into the scene, as main.ts's onProjected lands one at once. */
  land: (p: Dict) => void;
}

/**
 * The client booted on the district with the options of `query`, the page's
 * query string, over Godot's two fixture packs (its tests boot on
 * tests/fixtures): the steps of main.ts's `boot`, in its order, that need
 * no page.
 */
async function booted(query: string): Promise<Client> {
  const options = parse(fromQuery(query));
  const host = new StyleHost();
  host.register(BROKEN, () => new BrokenPack());
  host.register(FAKE, () => new FakePack());
  host.setStyle(BROKEN, fixtureStyle(BROKEN));
  host.setStyle(FAKE, fixtureStyle(FAKE));
  const styles = host.discover();
  // The style asked for, else the first by order.
  const chosen = styles.includes(options.style) ? options.style : styles[0];
  const d = new WorldDriver(await cityModule());
  const c: Client = {
    options,
    d,
    host,
    model: new SceneModel(),
    motion: new Motion(),
    nav: new NavQuery(),
    layout: {},
    styles,
    last: {},
    land: (p) => {
      c.nav.applyChanges(p.grid_changes ?? []);
      c.host.applyChanges(c.model.apply(p), c.motion);
      c.host.refreshViews(c.model);
      c.last = p;
    },
  };
  d.projected.push((p) => c.land(p));
  const r = d.start(districtManifest(), districtFeed(), options.seed, options.crowd, options.operator);
  expect(r.ok, "the world loads: " + JSON.stringify(r)).toBe(true);
  // Packs get the places only, from the core: no roster, no reservations.
  c.layout = JSON.parse((d.world as CityWorld).layoutJson());
  c.nav = NavQuery.fromLayout(c.layout);
  d.setSpeed(options.speed);
  expect(host.activate(chosen, c.layout, c.model, c.motion, d.tickTime), "the style is shown: " + host.lastError).toBe(true);
  return c;
}

/** main.ts booted in the test's page with launch options `args`, on the input map the project gives. */
function inPage(args: string[], options: { store?: MemoryStore; forTool?: boolean; extraStyles?: string[] } = {}): Promise<Main> {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  return bootedMainInPage(args, options);
}

// Godot's extension is the page's world module: a page whose module cannot
// be fetched shows the HUD's error with the command that builds it. The
// page's files are given by a stand-in for `fetch` that serves the voxel
// pack's style.json and fails the module, and main.ts boots as the page
// does (`boot`).
test("error screen when extension missing", async () => {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  document.body.replaceChildren();
  const voxel = readFileSync(join(STYLES, "voxel", "style.json"), "utf8");
  vi.stubGlobal("fetch", async (url: unknown) => {
    const address = String(url);
    if (address.endsWith(".wasm")) {
      throw new TypeError("Failed to fetch");
    }
    return address.endsWith("/voxel/style.json") ? new Response(voxel) : new Response("", { status: 404 });
  });
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const main = new Main(null, document.body);
    await main.boot([]);
    const text = main.hud.errorLabel.textContent ?? "";
    expect(main.hud.errorShown(), "error shown").toBe(true);
    expect(text.includes("build-web.sh"), "with the build command").toBe(true);
    expect(shown(main.hud.fixture), "the fixture notice still shown").toBe(true);
  } finally {
    quiet.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("boots the district with the first style", async () => {
  const main = await booted("?crowd=0&style=fake_pack");
  // Godot reads the HUD's error label; here, that the host has nothing to say.
  expect(main.host.lastError, "no error").toBe("");
  expect(main.host.packDir, "chosen style").toBe(FAKE);
  // The district's arrivals ride in by tram: the first step off at the
  // Square at 35 (east:1) and 38 (west:1), so no one is drawn before.
  main.d.advance(40.0);
  expect(main.host.pack?.nodes.size, "occupants drawn").toBeGreaterThan(0);
  expect(main.host.pack?.namesOn, "names hidden by default").toBe(false);
});

// A projection's grid changes (placement commands) reach the client's
// grid as it lands, so prediction steps where the core now allows.
test("a projection s grid changes reach the client s grid", async () => {
  const main = await booted("?crowd=0&style=fake_pack");
  main.d.advance(2.0);
  const c = main.nav.cellOf(new Vec2(0, 0));
  for (let i = 0; i < 400; i++) {
    if (main.nav.roomAt(c) === "room:plaza") {
      break;
    }
    c.x += 1;
  }
  expect(main.nav.roomAt(c), "a plaza cell to close").toBe("room:plaza");
  const p: Dict = structuredClone(main.last);
  expect(Object.keys(p).length, "a projection has landed").toBeGreaterThan(0);
  p.grid_changes = [{ i: c.x, j: c.y, walkable: false }];
  main.land(p);
  expect(main.nav.walkable(c), "the closed cell is off the client's grid").toBe(false);
  const plaza = main.nav.roomIds.indexOf("room:plaza");
  p.grid_changes = [{ i: c.x, j: c.y, walkable: true, room: plaza }];
  main.land(p);
  expect(main.nav.roomAt(c), "and the reopened cell is the plaza's again").toBe("room:plaza");
});

test("packs are given places not people", async () => {
  // main.ts builds its packs from the core's layout (`manifest`).
  const layout = await districtLayout();
  expect("occupants" in layout, "no occupant roster reaches a pack").toBe(false);
  expect(JSON.stringify(layout).includes("agent:"), "no occupant IDs reach a pack").toBe(false);
});

test("launch options open every building and choose the camera", () => {
  const o = parse(["--open-all", "--camera=street"]);
  expect(o.open_all, "--open-all").toBe(true);
  expect(o.camera, "--camera").toBe("street");
  expect(parse([]).open_all, "closed by default").toBe(false);
  // The same, as the page is given them.
  expect(parse(fromQuery("?open-all&camera=street")), "?open-all&camera=street").toEqual(o);
  // The client booted with it: the next test.
});

// The booted half of the test above.
test("launch options open every building and choose the camera, booted", async () => {
  const main = await inPage(["--crowd=0", "--style=voxel", "--open-all"]);
  expect(main.host.openAll, "the host opens every building").toBe(true);
  expect(main.dev.openAll, "and the developer panel shows it").toBe(true);
});

test("no hud hides the controls but keeps the fixture banner", () => {
  expect(parse(["--no-hud"]).no_hud, "--no-hud").toBe(true);
  expect(parse(fromQuery("?no-hud")).no_hud, "?no-hud").toBe(true);
  // The client booted with it: the next test.
});

// The booted half of the test above.
test("no hud hides the controls but keeps the fixture banner, booted", async () => {
  const main = await inPage(["--crowd=0", "--style=voxel", "--no-hud", "--dev"]);
  expect(!shown(main.hud.clock) && !shown(main.hud.hints), "controls hidden").toBe(true);
  expect(!main.dev.visible, "the developer panel and its status hidden").toBe(true);
  expect(shown(main.hud.fixture), "the fixture banner always shows").toBe(true);
});

function key(code: number, pressed = true, physical = 0): InputEvent {
  return { type: "key", keycode: code, physical, pressed, echo: false, shift: false };
}

function padButton(button: number, pressed = true): InputEvent {
  return { type: "joy_button", device: 0, button, pressed };
}

/** Presses and releases through the client's own router. */
function tap(main: Main, e: InputEvent): void {
  main.router.handle({ ...e, pressed: true } as InputEvent);
  main.router.handle({ ...e, pressed: false } as InputEvent);
}

/** Lets a style switch (asynchronous in a page) land. */
async function settled(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise((done) => setTimeout(done, 0));
  }
}

test("keys and pad buttons reach the client through the router", async () => {
  const main = await inPage(["--crowd=0", "--style=voxel", "--dev"]);
  tap(main, key(78));
  expect(main.host.namesOn, "N shows name tags").toBe(true);
  tap(main, padButton(JOY.X));
  expect(!main.host.namesOn, "X on the pad hides them").toBe(true);
  tap(main, key(88));
  expect(main.host.openAll, "X opens every building").toBe(true);
  tap(main, key(84));
  expect(main.host.cameraPreset, "T picks the top-down camera").toBe("topdown");
  tap(main, key(80));
  expect(main.driver.paused, "P pauses").toBe(true);
  const tick = (main.driver.world as CityWorld).tick();
  tap(main, key(46));
  expect((main.driver.world as CityWorld).tick(), ". steps one tick").toBe(tick + 1);
  tap(main, padButton(JOY.UP));
  expect(main.driver.speed, "D-pad up speeds up").toBe(2);
});

// Godot boots on lowpoly_tropical, the first style, and steps on to pixel
// art, its 2D one. Here the first style is pixel art drawn by the voxel
// pack (registered beside it for the switching), and the voxel pack after
// it: the 3D view zooms and orbits. Not ported: that the next style is a 2D
// one and that the right stick pans it, which needs a 2D pack drawn. A
// style switch is asynchronous in a page (its files are fetched first).
test("the pad zooms orbits and switches styles", async () => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  try {
    const main = await inPage(["--crowd=0", "--style=pixel_art", "--dev"], { extraStyles: ["pixel_art", "anime_cel"] });
    const rig = (main.host.pack as Pack3D).rig as OrbitRig;
    const distance = rig.distance;
    main.router.handle({ type: "joy_motion", device: 0, axis: AXIS.TRIGGER_RIGHT, value: 1.0 });
    expect(rig.distance < distance, "RT zooms in, as the wheel does").toBe(true);
    const yaw = rig.yaw;
    main.router.handle({ type: "joy_motion", device: 0, axis: AXIS.RIGHT_X, value: 1.0 });
    main.process(0.5);
    expect(Math.abs(rig.yaw - yaw) > 1e-6, "the right stick orbits").toBe(true);
    main.router.handle({ type: "joy_motion", device: 0, axis: AXIS.RIGHT_X, value: 0.0 });
    const styles = main.styles;
    expect(main.host.packDir, "the first style").toBe(styles[0]);
    tap(main, padButton(JOY.RB));
    await settled();
    expect(main.host.packDir, "RB: the next style").toBe(styles[1]);
    tap(main, padButton(JOY.LB));
    await settled();
    tap(main, padButton(JOY.LB));
    await settled();
    expect(main.host.packDir, "LB twice: back round to the last").toBe(styles[styles.length - 1]);
  } finally {
    vi.unstubAllGlobals();
  }
});

// The styles beside the voxel pack are registered for it, drawn by it.
test("the status line names the style shown at once", async () => {
  const main = await inPage(["--crowd=0", "--as=none"], { extraStyles: ["pixel_art", "anime_cel", "neon_noir"] });
  main.driver.stepOnce();
  main.driver.pause();
  for (const d of main.styles) {
    main.activate(d);
    const name = main.host.styleName(d);
    const status = main.dev.status.textContent ?? "";
    expect(status.includes(name), `after switching to ${name} the status says so: ${status}`).toBe(true);
  }
});

/** A model that records the ticks it is given, in order. */
class Recorder extends SceneModel {
  ticks: number[] = [];

  override apply(p: Dict): Dict[] {
    this.ticks.push(Math.trunc(p.tick ?? -1));
    return super.apply(p);
  }
}

/**
 * Just enough of a page for the HUD to write to: elements that keep what
 * they are given and draw nothing.
 */
function standInElement(): HTMLElement {
  const element: Dict = {
    className: "",
    textContent: "",
    hidden: false,
    dataset: {},
    style: { setProperty: (): void => {} },
    setAttribute: (): void => {},
    addEventListener: (): void => {},
    append: (): void => {},
    appendChild: (child: unknown): unknown => child,
    remove: (): void => {},
  };
  element.ownerDocument = { createElement: (): HTMLElement => standInElement() };
  return element as unknown as HTMLElement;
}

/**
 * main.ts booted on the district over Godot's fake pack, without a page:
 * its own `startWorld` and `activate`, as its `boot` calls them. Its frame
 * is in two parts, as in Godot: `process` (main's and the pack's), then the
 * driver's `frame`.
 */
async function bootedMain(): Promise<Main> {
  const main = new Main(null, standInElement());
  main.options = parse(["--crowd=20", "--style=fake_pack", "--as=none"]);
  main.host.register(FAKE, () => new FakePack());
  main.host.setStyle(FAKE, fixtureStyle(FAKE));
  expect(main.startWorld(await cityModule(), districtManifest(), districtFeed()), "the world loads").toBe(true);
  main.activate(FAKE);
  expect(main.host.packDir, "the style is shown").toBe(FAKE);
  return main;
}

test("in play a tick lands over several frames without a jump back", async () => {
  const main = await bootedMain();
  const world = main.driver.world as CityWorld;
  const timeWas = main.model.time;
  while (world.tick() < 1) {
    main.driver.frame(0.004);
  }
  main.process(0.004);
  expect(main.shownTime(), "stepped, not yet shown: walkers hold at the end of their steps").toBe(1.0);
  main.driver.frame(0.004);
  expect(main.model.time, "projected, but the scene takes it on the next frame").toBe(timeWas);
  expect(main.shownTime(), "still holding").toBe(1.0);
  main.process(0.004);
  expect(main.model.time !== timeWas, "the model has the new tick").toBe(true);
  expect(main.shownTime(), "still holding until the scene has it").toBe(1.0);
  main.process(0.004);
  expect(main.shownTime() < 0.5, "the scene has it, and time runs on from it").toBe(true);
});

/** A booted Main whose model records the ticks it is given. */
async function stagedMain(): Promise<{ main: Main; rec: Recorder }> {
  const main = await bootedMain();
  const rec = new Recorder();
  rec.occupants = main.model.occupants;
  rec.time = main.model.time;
  main.model = rec;
  return { main, rec };
}

/** Short frames until a tick is stepped (and its projection on its way). */
function toNextTick(main: Main): void {
  const world = main.driver.world as CityWorld;
  const t = world.tick();
  while (world.tick() === t) {
    main.driver.frame(0.004);
  }
}

test("a step while a tick lands never goes back", async () => {
  const { main, rec } = await stagedMain();
  toNextTick(main);
  main.driver.frame(0.004);
  main.driver.stepOnce();
  for (let f = 0; f < 6; f++) {
    main.process(0.004);
    main.driver.frame(0.004);
  }
  expect(rec.ticks.length, "ticks reached the model").toBeGreaterThan(1);
  for (let k = 1; k < rec.ticks.length; k++) {
    expect(rec.ticks[k] > rec.ticks[k - 1], "each tick once, in order: " + String(rec.ticks)).toBe(true);
  }
});

test("a viewer switch while a tick lands leaves no ghosts", async () => {
  const { main } = await stagedMain();
  toNextTick(main);
  main.driver.frame(0.004);
  main.process(0.004);
  toNextTick(main);
  main.driver.frame(0.004);
  main.setViewer("person:asha");
  for (let f = 0; f < 6; f++) {
    main.process(0.004);
    main.driver.frame(0.004);
  }
  const shown = [...(main.host.pack as StylePack).nodes.keys()].sort();
  const known = [...main.model.occupants.keys()].sort();
  expect(shown, "the scene shows exactly the new viewer's world").toEqual(known);
});

test("ticks due together all reach the model", async () => {
  const { main, rec } = await stagedMain();
  const start = (main.driver.world as CityWorld).tick();
  main.driver.frame(3.2);
  for (let f = 0; f < 8; f++) {
    main.process(0.001);
    main.driver.frame(0.001);
  }
  expect(rec.ticks, "each of the three ticks, in order").toEqual([start + 1, start + 2, start + 3]);
});

test("esc opens the menu and holds the world still", async () => {
  const main = await inPage(["--crowd=0", "--style=voxel"]);
  main.router.handle(key(KEY.ESCAPE, true, KEY.ESCAPE));
  expect(main.stack.top() !== main.hud, "a menu is open").toBe(true);
  expect(!main.router.worldEnabled, "the world takes no input").toBe(true);
});

test("developer shortcuts are off by default and on with dev", async () => {
  const main = await inPage(["--crowd=0", "--style=voxel"]);
  expect(!main.router.devShortcuts, "off").toBe(true);
  expect(!main.dev.visible, "panel hidden").toBe(true);
  const dev = await inPage(["--crowd=0", "--style=voxel", "--dev"]);
  expect(dev.router.devShortcuts, "on with --dev").toBe(true);
});

test("space acts and never pauses", async () => {
  const main = await inPage(["--crowd=0", "--style=voxel", "--dev"]);
  main.router.handle(key(KEY.SPACE, true, KEY.SPACE));
  expect(!main.driver.paused, "Space does not pause").toBe(true);
});

// Godot pushes the key into the window; the page's key goes through
// main.ts's `dispatch`, as its listener hands it on.
test("esc through the window opens the menu and esc again closes it", async () => {
  const main = await inPage(["--crowd=0", "--style=voxel"]);
  for (const pressed of [true, false]) {
    main.dispatch(key(KEY.ESCAPE, pressed, KEY.ESCAPE));
  }
  expect(main.stack.screens.length, "one press opens the menu, and the same press does not close it").toBe(2);
  for (const pressed of [true, false]) {
    main.dispatch(key(KEY.ESCAPE, pressed, KEY.ESCAPE));
  }
  expect(main.stack.screens.length, "Esc again closes it").toBe(1);
  expect(main.router.worldEnabled, "and the world takes input again").toBe(true);
});

test("dev title and play flags", () => {
  let o = parse([]);
  expect([o.dev, o.title, o.play], "all off by default").toEqual([false, false, false]);
  o = parse(["--dev", "--title", "--crowd=0", "--no-hud"]);
  expect([o.dev, o.title, o.play], "--dev and --title; the others are not play arguments").toEqual([true, true, false]);
  for (const a of ["--as=observer", "--look=1,2", "--style=voxel", "--camera=street", "--fpv", "--capture=/x.png", "--viewer=public"]) {
    expect(parse([a]).play, a + " goes straight to play").toBe(true);
  }
});

test("open menu is neither a play nor a title argument", () => {
  expect(parse([]).open_menu, "off by default").toBe(false);
  const o = parse(["--open-menu"]);
  expect([o.open_menu, o.play, o.title], "--open-menu alone").toEqual([true, false, false]);
});

// Godot's tool boot writes a throwaway settings file of its own; a page's
// tool boot keeps a throwaway store in memory, never the player's.
test("a tool boot ignores the player's saved settings", async () => {
  // A leftover file with name tags on, as a player's own might be.
  const store = new MemoryStore();
  new Settings(store).setValue("interface", "names", true);
  const main = await inPage(["--crowd=0", "--style=voxel"], { store, forTool: true });
  expect(main.settings.store !== store, "a throwaway store, never the player's").toBe(true);
  expect(!main.host.namesOn, "the defaults: name tags off").toBe(true);
});

// Not ported:
//   test_every_tool_that_boots_the_client_boots_it_for_a_tool: Godot's own
//     tools, which boot main.gd; the web client's drive a page.

// No test of Godot's has this one: the page takes its options from its
// query string and says on screen which it was given and does not act on
// (args.ts's fromQuery, unknown and notSupported, which main.ts's boot
// reads before anything else).
test("the page's query string gives the launch options and says what it does not act on", () => {
  expect(fromQuery("?style=voxel&as=none&crowd=60&dev"), "a value, and a flag given bare").toEqual(["--style=voxel", "--as=none", "--crowd=60", "--dev"]);
  expect(fromQuery("viewer=person%3Aasha&look=1%2C2"), "escaped, with or without the question mark").toEqual(["--viewer=person:asha", "--look=1,2"]);
  expect(fromQuery(""), "no query, no options").toEqual([]);
  expect(parse(fromQuery("?crowd=0&style=fake_pack")), "as Godot's tests boot").toEqual(parse(["--crowd=0", "--style=fake_pack"]));
  // An option nobody knows is named; one that is known is not.
  expect(unknown(["--stile=voxel", "--dev", "--crowd=0", "--crowd"]), "misspelt, or a number given no value").toEqual(["stile=voxel", "crowd"]);
  expect(unknown(fromQuery("?crowd=0&style=voxel&as=none&open-all&no-hud&camera=street&viewer=public")), "every option here is known").toEqual([]);
  // What this build acts on says nothing; what comes in a later phase is said.
  const styles = ["voxel"];
  // Since W4 the player joins (as, look), and the title, the game menu, the
  // developer panel and the frame cap are acted on; since W3 first person,
  // and since W5 the map and the place it opens on.
  const actedOn = ["--crowd=0", "--style=voxel", "--as=none", "--open-all", "--no-hud", "--camera=street", "--viewer=public", "--as=observer", "--look=1,2", "--dev", "--title", "--open-menu", "--fps=30", "--fpv", "--camera=fpv", "--fpv-in-2d=stay", "--map", "--place=room:plaza"];
  expect(notSupported(actedOn, styles), "acted on").toEqual([]);
  const said = (args: string[]): string[] => notSupported(args, styles).map((line) => line.split(":")[0]);
  const later = ["--style=pixel_art"];
  expect(said(later), "said, each by its name").toEqual(["style=pixel_art"]);
  // The title's rule is the options' own (CityArgs.shows_title).
  expect(showsTitle(parse([]), false), "a plain launch opens on the title").toBe(true);
  expect(showsTitle(parse([]), true), "not a test or a tool").toBe(false);
  expect(showsTitle(parse(["--style=voxel"]), false), "a play argument goes straight to play").toBe(false);
  expect(showsTitle(parse(["--title", "--style=voxel"]), true), "--title forces it").toBe(true);
});
