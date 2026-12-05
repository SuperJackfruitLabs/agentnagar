// @vitest-environment happy-dom
// Follows city/godot/tests/test_main.gd.
//
// Godot's tests boot main.gd and read its HUD, router, menus and developer
// panel, none of which this phase has. What is ported is what those tests
// check of the launch options (src/core/args.ts), of the driver, the model
// and the host wired by hand the way main.ts wires them, and of how main.ts
// lands a tick over several frames, asked of a Main made without a page
// (no canvas, and a stand-in for the page the HUD writes to). The launch
// options reach the page in its query string, so each boot is given one, as
// `CityArgs.fromQuery` reads it. The tests that are not ported are noted
// where they would stand, each with why.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Group } from "three";
import type { Object3D } from "three";
import { expect, test } from "vitest";
import type { Options } from "../src/core/args";
import { fromQuery, notSupported, parse, showsTitle, unknown } from "../src/core/args";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Vec2 } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { NavQuery } from "../src/core/nav_query";
import { SceneModel } from "../src/core/scene_model";
import { StyleHost } from "../src/core/style_host";
import { WorldDriver } from "../src/core/world_driver";
import { StylePack } from "../src/styles/style_pack";
import { Main } from "../src/main";
import { CITY, cityModule, districtFeed, districtLayout, districtManifest } from "./suite";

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

// Not ported: test_error_screen_when_extension_missing. It reads the HUD's
// error and its fixture notice, which are the page's. (That a driver with no
// module does not start is driver.test.ts's.)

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
  // Not ported: that a client booted with --open-all has its host open every
  // building (main.ts's own step, which needs the page) and its developer
  // panel show it (there is no panel yet).
});

test("no hud hides the controls but keeps the fixture banner", () => {
  expect(parse(["--no-hud"]).no_hud, "--no-hud").toBe(true);
  expect(parse(fromQuery("?no-hud")).no_hud, "?no-hud").toBe(true);
  // Not ported: the clock, the hints and the fixture banner are the HUD's,
  // on the page; the developer panel is not here yet.
});

// Not ported, each for what it drives or reads:
//   test_keys_and_pad_buttons_reach_the_client_through_the_router: the
//     router and the pad (main.ts hears the page's own key events).
//   test_the_pad_zooms_orbits_and_switches_styles: the pad, and a 2D style
//     to switch to.
//   test_the_status_line_names_the_style_shown_at_once: the developer
//     panel's status line.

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

// Not ported:
//   test_esc_opens_the_menu_and_holds_the_world_still and
//   test_esc_through_the_window_opens_the_menu_and_esc_again_closes_it: the
//     game menu and the screen stack.
//   test_developer_shortcuts_are_off_by_default_and_on_with_dev and
//   test_space_acts_and_never_pauses: the router and the developer panel.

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

// Not ported:
//   test_a_tool_boot_ignores_the_players_saved_settings: the settings.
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
  // developer panel and the frame cap are acted on.
  const actedOn = ["--crowd=0", "--style=voxel", "--as=none", "--open-all", "--no-hud", "--camera=street", "--viewer=public", "--as=observer", "--look=1,2", "--dev", "--title", "--open-menu", "--fps=30"];
  expect(notSupported(actedOn, styles), "acted on").toEqual([]);
  const said = (args: string[]): string[] => notSupported(args, styles).map((line) => line.split(":")[0]);
  const later = ["--fpv", "--camera=fpv", "--map", "--style=pixel_art"];
  expect(said(later), "said, each by its name").toEqual(["fpv", "camera=fpv", "map", "style=pixel_art"]);
  // The title's rule is the options' own (CityArgs.shows_title).
  expect(showsTitle(parse([]), false), "a plain launch opens on the title").toBe(true);
  expect(showsTitle(parse([]), true), "not a test or a tool").toBe(false);
  expect(showsTitle(parse(["--style=voxel"]), false), "a play argument goes straight to play").toBe(false);
  expect(showsTitle(parse(["--title", "--style=voxel"]), true), "--title forces it").toBe(true);
});
