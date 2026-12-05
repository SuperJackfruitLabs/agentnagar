// @vitest-environment happy-dom
// Follows city/godot/tests/test_monitor.gd, for what the client has of the
// in-world monitor (src/core/station/monitor.ts) and of the workstation's
// art: every workstation's screen shows "idle", or "in use" where its seat
// is occupied, as the projection says; and each of the five 3D styles draws
// the desk, the chair and the monitor from its own kit, the `display` node
// at the monitor's face. Godot runs the two tests of the screens' states on
// the low-poly style; here they run on it, and on the voxel style, where
// phase W1 ran them. The live feed, the pulse, the bezels and the pixel-art
// screens come with the station computer (W6) and that style (W7); the
// phases' test notes under evidence/ list each test left for them.

import { MeshStandardMaterial, Vector3 } from "three";
import type { Color, Object3D } from "three";
import { expect, test, vi } from "vitest";
import { parse } from "../src/core/args";
import * as CityGeometry from "../src/core/city_geometry";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Vec2, Xform2, colourHtml, degToRad, isEqualApprox } from "../src/core/gd";
import { colour } from "../src/core/lit";
import { findChild, isMeshNode, surfacesOf, toWorld } from "../src/core/nodes";
import { IDLE, IN_USE, LIVE, StationMonitor, usersByTarget } from "../src/core/station/monitor";
import { ComputerScreen } from "../src/core/station/computer_screen";
import { ManualClock } from "../src/core/station/sample_source";
import { Screen } from "../src/core/ui/screen";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { Color as UiColor, UiTheme } from "../src/core/ui/ui_theme";
import { Main } from "../src/main";
import type { Pack3D } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { PACKS_3D, assetsOf, bootedMainInPage, cityModule, pixelPack, districtFeed, districtManifest, sampleFiles, standInPage, styleJson } from "./suite";

// Each test here boots a client for every style it takes, one after
// another: more time than a test is given by default, on a busy machine.
vi.setConfig({ testTimeout: 180_000 });

const STYLES = ["lowpoly_tropical", "anime_cel", "solarpunk", "neon_noir", "voxel"];
/** A desk the sitter faces north at (the workshop's). */
const NORTH_DESK = "seat:w1";

/**
 * main.ts booted on the district with --crowd=0 --style=`style` --as=none
 * and that style's pack shown, without a page (as `bootedMain` in
 * tests/suite.ts boots it for the voxel style).
 */
async function booted(style: string): Promise<Main> {
  const main = new Main(null, standInPage());
  main.options = parse(["--crowd=0", "--style=" + style, "--as=none"]);
  main.host.register(style, PACKS_3D[style]);
  main.host.setStyle(style, styleJson(style), assetsOf(style));
  await main.host.prepare(style);
  if (!main.startWorld(await cityModule(), districtManifest(), districtFeed())) {
    throw new Error("the world did not start");
  }
  main.activate(style);
  if (main.host.packDir !== style) {
    throw new Error(`booted: the ${style} pack was not shown: ` + main.host.lastError);
  }
  return main;
}

/** The public projection now (Godot's tests read main's last one). */
function projection(main: Main): Dict {
  return JSON.parse((main.driver.world as CityWorld).projectJson("public"));
}

/** The seats and placements someone sits at or uses, by ID. */
function seatedAt(main: Main): Set<string> {
  return new Set(usersByTarget(projection(main)).keys());
}

function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60); f++) {
    main.process(1 / 60);
    main.driver.advance(1 / 60);
  }
}

function tick(main: Main): void {
  main.driver.stepOnce();
  frames(main, 0.05);
}

function untilTicks(main: Main, done: () => boolean, most: number): boolean {
  for (let i = 0; i < most; i++) {
    if (done()) {
      return true;
    }
    tick(main);
  }
  return done();
}

/** Every screen shows in use where its seat is occupied, and idle elsewhere. */
function expectScreensFollowTheSeats(main: Main, style: string): void {
  const pack = main.host.pack as StylePack;
  expect(pack.screens.size, `${style}: the district's ten workstations have screens`).toBeGreaterThanOrEqual(10);
  const seated = seatedAt(main);
  for (const [id, { state }] of pack.screens) {
    expect(state, `${style}: ${id}: ${seated.has(id) ? "occupied, in use" : "empty, idle"}`).toBe(seated.has(id) ? IN_USE : IDLE);
  }
}

// Every other desk shows the style's idle screen or its glow: in use where
// its seat is occupied, by an agent at its desk or anyone sitting, and idle
// again once they leave.
//
// Godot: in lowpoly_tropical.
test("other desks show idle or in use", async () => {
  for (const style of ["lowpoly_tropical", "voxel"]) {
    const main = await booted(style);
    const pack = main.host.pack as StylePack;
    for (const [id, { state }] of pack.screens) {
      expect(state, `${style}: ${id}: idle before anyone arrives`).toBe(IDLE);
    }
    expect(untilTicks(main, () => seatedAt(main).has(NORTH_DESK), 300), `${style}: someone sits at ${NORTH_DESK}`).toBe(true);
    frames(main, 0.1);
    expect(pack.screens.get(NORTH_DESK)?.state, `${style}: an occupied desk is in use`).toBe(IN_USE);
    expectScreensFollowTheSeats(main, style);
    // Godot goes on to hold that no feed is made or rendered with no
    // computer open; there is no feed to make before the station computer
    // (W6).
  }
});

// A desk taken by someone still walking to it (its seat set, as the core
// sets it the moment the seat is taken) stays idle until they sit there,
// as the core shows them using it only then.
//
// Godot: in lowpoly_tropical.
test("a desk someone walks to stays idle until they sit", async () => {
  for (const style of ["lowpoly_tropical", "voxel"]) {
    const main = await booted(style);
    const pack = main.host.pack as StylePack;
    const walking = new Set<string>();
    const sat = new Set<string>();
    for (let i = 0; i < 300; i++) {
      tick(main);
      const p = projection(main);
      const seated = new Set(usersByTarget(p).keys());
      for (const room of p.rooms ?? []) {
        for (const v of room.occupants ?? []) {
          const seat = v.seat ?? null;
          if (seat === null || !pack.screens.has(String(seat))) {
            continue;
          }
          if (!seated.has(String(seat))) {
            walking.add(String(seat));
            expect(pack.screens.get(String(seat))?.state, `${style}: ${seat}: ${v.id} walks to it, still idle`).toBe(IDLE);
          } else if (walking.has(String(seat))) {
            sat.add(String(seat));
            expect(pack.screens.get(String(seat))?.state, `${style}: ${seat}: sat at, in use`).toBe(IN_USE);
          }
        }
      }
      if (sat.size > 0) {
        break;
      }
    }
    expect(walking.size, `${style}: someone was seen walking to a workstation it had taken`).toBeGreaterThan(0);
    expect(sat.size, `${style}: and sitting down at it: ` + [...walking].join(", ")).toBeGreaterThan(0);
  }
});

// ---- The art ----

/** Anchor `a` of seat or placement `p` in the world: its place (metres) and its facing (degrees). */
function anchorAt(p: { pos: Vec2; facing: number }, a: Dict): { at: Vec2; facing: number } {
  const turn = new Xform2(degToRad(p.facing), p.pos);
  return { at: turn.apply(new Vec2(a.at.x / 100, a.at.z / 100)), facing: p.facing + Number(a.facing ?? 0) };
}

function displayAnchor(): Dict {
  for (const a of StylePack.kinds().workstation.anchors as Dict[]) {
    if (a.type === "display") {
      return a;
    }
  }
  return {};
}

/** Each workstation seat of the district, by ID: where it is (metres) and how it faces. */
function seatsOf(main: Main): Map<string, { pos: Vec2; facing: number }> {
  const out = new Map<string, { pos: Vec2; facing: number }>();
  for (const f of main.manifest.city.districts[0].facilities) {
    for (const r of f.rooms ?? []) {
      for (const s of r.seats ?? []) {
        if (s.kind === "workstation") {
          out.set(String(s.id), { pos: CityGeometry.ptM(s.pos), facing: Number(s.facing ?? 0) });
        }
      }
    }
  }
  return out;
}

function sameColour(a: Color, b: Color): boolean {
  return isEqualApprox(a.r, b.r) && isEqualApprox(a.g, b.g) && isEqualApprox(a.b, b.b);
}

// Every 3D style draws the workstation from its kit: desk, chair and a
// monitor whose `screen` the in-world monitor lights, its `display` node
// at the monitor's face, by the display anchor, at its height and facing
// the chair; no stand-in box.
//
// Godot asks the pack where a piece draws its display's face
// (`display_face`, which the displays' surfaces also mount their text by,
// W5): the world transform of the piece's `display` node. Here that node is
// read the same way, and is the one the pack hangs the lit face on
// (`screenOverlay`). A screen's dark colour is Godot's material override:
// here the material its surfaces are given, compared with the kit's own as
// a fresh copy of the piece has it. Godot also holds that each screen's
// feed is 256 by 160: the feed comes with the station computer (W6).
test("every 3d style draws the workstation from its kit", async () => {
  // The catalogue's kinds are read once the world's module has loaded.
  await cityModule();
  const anchor = displayAnchor();
  expect(anchor.type, "the workstation kind has a display anchor").toBe("display");
  for (const style of STYLES) {
    const main = await booted(style);
    const pack = main.host.pack as Pack3D;
    const skin = pack.resolve("seats", "workstation");
    expect(!("monitor" in skin) && !("desk" in skin), `${style}: one piece of its own, no stand-in`).toBe(true);
    expect("screen" in skin && "idle" in skin.screen && "glow" in skin.screen, `${style}: its idle screen and its glow`).toBe(true);
    const seats = seatsOf(main);
    expect(seats.size, `${style}: the district's ten workstations`).toBe(10);
    const kitScreen = findChild(pack.scene(String(skin.scene ?? "")), "screen");
    expect(kitScreen !== null && isMeshNode(kitScreen), `${style}: the kit's workstation has a screen`).toBe(true);
    const kitMaterial = surfacesOf(kitScreen as Object3D)[0].material as MeshStandardMaterial;
    expect(kitMaterial.name, `${style}: a fresh copy of the piece has the kit's own screen material`).not.toBe("screen_idle");
    const idle = colour(colourHtml(String(skin.screen.idle)));
    for (const [id, seat] of seats) {
      const node = pack.placementNodes.get(id) ?? null;
      const screenMesh = node !== null ? findChild(node, "screen") : null;
      expect(screenMesh !== null && isMeshNode(screenMesh), `${style}: ${id} has its screen`).toBe(true);
      expect(pack.screens.has(id), `${style}: ${id}'s screen is the monitor's to light`).toBe(true);
      const painted = surfacesOf(screenMesh as Object3D);
      // Culled where the kit's own is not, the screen's near face (wound
      // away from the sitter in the double-sided kits) is lost and the
      // case behind it shows.
      expect(
        painted.length > 0 &&
          painted.every((surface) => {
            const dark = surface.material;
            return dark instanceof MeshStandardMaterial && sameColour(dark.color, idle) && dark.side === kitMaterial.side;
          }),
        `${style}: ${id}'s idle screen is its dark colour, drawn from both sides as its kit's is`,
      ).toBe(true);
      const display = node !== null ? findChild(node, "display") : null;
      expect(display, `${style}: ${id} draws its display node`).not.toBeNull();
      if (display === null) {
        continue;
      }
      expect(pack.screenOverlay(id)?.parent === display, `${style}: ${id}'s lit face is on its display node`).toBe(true);
      const face = toWorld(display);
      const origin = new Vector3().setFromMatrixPosition(face);
      const want = anchorAt(seat, anchor);
      const at = new Vec2(origin.x, origin.z);
      expect(at.distanceTo(want.at), `${style}: ${id}'s face is by its display anchor (${at.distanceTo(want.at).toFixed(3)} m off)`).toBeLessThan(0.1);
      const bottom = Number(anchor.height) / 100.0;
      const top = bottom + Number(anchor.size.d) / 100.0;
      expect(origin.y > bottom && origin.y < top, `${style}: ${id}'s face is ${origin.y.toFixed(2)} m up, in its anchor's span`).toBe(true);
      const out = new Vector3().setFromMatrixColumn(face, 2).negate();
      const normal = new Vec2(Math.sin(degToRad(want.facing)), -Math.cos(degToRad(want.facing)));
      expect(new Vec2(out.x, out.z).normalized().dot(normal), `${style}: ${id}'s face looks at the chair`).toBeGreaterThan(0.99);
    }
    expect(pack.missingScenes, `${style}: no kit piece missing`).toEqual([]);
  }
});

// ---- The live feed, the pulse and the bezels (the station computer, W6) ----
//
// Godot walks its player to the reading room's desk and uses it; the
// player controller is not in this build, so the computer is opened as the
// core's confirmation opens it (`Main.onUseBegan`), and a watcher is the
// player's own view stood behind the desk. The sample's clock is the
// test's, stepped with the frames.

const SOUTH_DESK = "seat:rw1";
const ALL_STYLES = ["lowpoly_tropical", "anime_cel", "solarpunk", "neon_noir", "voxel", "pixel_art"];
/** Each style's bezel shape. */
const BEZELS: Record<string, string> = { pixel_art: "crt", neon_noir: "glass", solarpunk: "wood", voxel: "chunky", lowpoly_tropical: "flat", anime_cel: "inked" };

async function atTheComputer(extraStyles: string[] = []): Promise<{ main: Main; clock: ManualClock }> {
  const main = await bootedMainInPage(["--crowd=0", "--style=voxel", "--as=none"], { extraStyles });
  const clock = new ManualClock();
  main.stationClock = clock;
  main.readStationFile = async (path) => sampleFiles().read(path);
  main.stopUsingAt = () => {};
  const target = deskTargetOf(main, SOUTH_DESK);
  main.onUseBegan(target, "use");
  await main.stationSourceReady();
  await Promise.resolve();
  liveFrames(main, clock, 0.05);
  expect(main.computerOpen(), "the computer is open").toBe(true);
  return { main, clock };
}

function deskTargetOf(main: Main, id: string): Dict {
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

function liveFrames(main: Main, clock: ManualClock, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60); f++) {
    main.process(1 / 60);
    main.driver.advance(1 / 60);
    clock.frame(1 / 60);
  }
}

/** Every screen but `live` shows in use where its seat is occupied, idle elsewhere, with no feed and no pulse. */
function expectScreensFollow(main: Main, live = ""): void {
  const pack = main.host.pack as StylePack;
  const seated = new Set(usersByTarget(main.lastProjection).keys());
  for (const [id, shown] of pack.screens) {
    if (id === live) {
      expect(shown.state, `${id}: the player's own, live`).toBe(LIVE);
      continue;
    }
    expect(shown.state, `${id}: ${seated.has(id) ? "occupied, in use" : "free, idle"}`).toBe(seated.has(id) ? IN_USE : IDLE);
    expect(shown.feed, `${id}: no feed`).toBe(null);
    expect(shown.pulse, `${id}: no pulse`).toBe(0);
  }
}

test("the monitor updates at 10 hz for the players own desk only", async () => {
  const { main, clock } = await atTheComputer();
  const monitor = main.monitor;
  const pack = main.host.pack as StylePack;
  expect(monitor.ownDesk, "the feed is the player's own desk's").toBe(SOUTH_DESK);
  expect(monitor.feed, "a feed").not.toBe(null);
  expect([monitor.feed?.size.x, monitor.feed?.size.y], "at 256 x 160 in 3D").toEqual([256, 160]);
  expect([monitor.feed?.canvas.width, monitor.feed?.canvas.height], "painted at that size").toEqual([256, 160]);
  expect(pack.screens.get(SOUTH_DESK)?.feed, "the desk's screen shows the feed").toBe(monitor.feed?.texture);
  expectScreensFollow(main, SOUTH_DESK);
  let before = monitor.renders;
  liveFrames(main, clock, 1.0);
  expect(monitor.renders - before, "ten renders in a second of frames").toBe(10);
  before = monitor.renders;
  liveFrames(main, clock, 0.5);
  expect(monitor.renders - before, "five in half a second").toBe(5);
  before = monitor.renders;
  main.process(0.35);
  expect(monitor.renders - before, "one render for a long frame").toBe(1);
  main.computer?.leave();
  main.driver.stepOnce();
  liveFrames(main, clock, 0.05);
  expect(monitor.feed, "standing up ends the feed").toBe(null);
  expect(monitor.ownDesk, "for every desk").toBe("");
  before = monitor.renders;
  liveFrames(main, clock, 1.0);
  expect(monitor.renders - before, "and nothing renders after it").toBe(0);
  expectScreensFollow(main);
});

test("a watched desk feeds only within 4 m", () => {
  const screen = new Vec2(10, 10);
  expect(StationMonitor.feeds(false, null, screen), "seated at it: always").toBe(true);
  expect(StationMonitor.feeds(true, screen.add(new Vec2(0, 0.6)), screen), "watching from behind the chair").toBe(true);
  expect(StationMonitor.feeds(true, screen.add(new Vec2(4.0, 0)), screen), "watching from 4 m").toBe(true);
  expect(StationMonitor.feeds(true, screen.add(new Vec2(4.01, 0)), screen), "not from farther").toBe(false);
  expect(StationMonitor.feeds(true, null, screen), "nor from nowhere").toBe(false);
  expect(StationMonitor.feeds(true, screen, null), "nor at a desk drawn with no screen").toBe(false);
});

test("the pulse appears only in the owners and the watchers views", async () => {
  const { main, clock } = await atTheComputer();
  const pack = main.host.pack as StylePack;
  const monitor = main.monitor;
  liveFrames(main, clock, 0.5);
  expect(pack.screens.get(SOUTH_DESK)?.pulse, "no pulse before the chat is seen working").toBe(0);
  const computer = main.computer as ComputerScreen;
  computer.chat_status_changed.emit("working");
  (computer as unknown as { chatStatus: string }).chatStatus = "working";
  let pulses: number[] = [];
  for (let f = 0; f < 60; f++) {
    liveFrames(main, clock, 1 / 60);
    pulses.push(pack.screens.get(SOUTH_DESK)?.pulse ?? 0);
  }
  expect(Math.max(...pulses) > 0.9 && Math.min(...pulses) < 0.1, `the pulse rises and falls over a second: ${Math.min(...pulses)} to ${Math.max(...pulses)}`).toBe(true);
  for (const [id, shown] of pack.screens) {
    if (id !== SOUTH_DESK) {
      expect(shown.pulse, `${id} does not pulse`).toBe(0);
    }
  }
  computer.chatStatus = "idle";
  liveFrames(main, clock, 0.2);
  expect(pack.screens.get(SOUTH_DESK)?.pulse, "the chat idle: no pulse").toBe(0);
  computer.leave();
  main.driver.stepOnce();

  // Watching Kai at his desk, from behind his chair.
  for (let i = 0; i < 300 && !main.mayWatch(deskTargetOf(main, NORTH_DESK)); i++) {
    main.driver.stepOnce();
    liveFrames(main, clock, 0.05);
  }
  expect(main.mayWatch(deskTargetOf(main, NORTH_DESK)), "Kai sits at his desk").toBe(true);
  const screen = pack.screenPoint(NORTH_DESK) as Vec2;
  // A stand-in for a player walked there: present, a metre and a half behind
  // the screen. The world holds no such occupant, so the stand-in is kept
  // from reading its place out of the next projection.
  main.player.id = "person:you";
  main.player.present = true;
  main.player.observe = (): void => {};
  main.player.shown = new Vec2(screen.x * 100, screen.y * 100 + 150);
  if (main.nav !== null) {
    main.player.cell = main.nav.cellOf(main.player.shown);
  }
  main.onWatchRequested(deskTargetOf(main, NORTH_DESK));
  expect(main.computerOpen() && main.computer?.watch === true, "watching").toBe(true);
  await Promise.resolve();
  liveFrames(main, clock, 0.1);
  expect(monitor.ownDesk, "a watched desk within 4 m is fed").toBe(NORTH_DESK);
  expect(pack.screens.get(NORTH_DESK)?.state, "and shown live").toBe(LIVE);
  expect(pack.screens.get(SOUTH_DESK)?.state, "the desk the player left is idle").toBe(IDLE);
  (main.computer as ComputerScreen).chatStatus = "working";
  pulses = [];
  for (let f = 0; f < 60; f++) {
    liveFrames(main, clock, 1 / 60);
    pulses.push(pack.screens.get(NORTH_DESK)?.pulse ?? 0);
  }
  expect(Math.max(...pulses) > 0.9, "the watcher sees the pulse").toBe(true);
  // (The stand-in watcher is no occupant of the world, so the next
  // projection may already have closed watch mode: main.followWatch.)
  main.computer?.leave();
  liveFrames(main, clock, 0.1);
  expect(pack.screens.get(NORTH_DESK)?.pulse, "no pulse once the watcher looks away").toBe(0);
  expect(pack.screens.get(NORTH_DESK)?.state, "Kai's screen is in use again").toBe(IN_USE);
});

test("the feed follows a change of style", async () => {
  const { main, clock } = await atTheComputer(["anime_cel"]);
  const old = main.host.pack;
  main.activate("anime_cel");
  expect(main.host.pack !== old, "another pack").toBe(true);
  liveFrames(main, clock, 0.2);
  expect(main.monitor.pack, "the monitor draws on the new pack").toBe(main.host.pack);
  expect(main.monitor.ownDesk, "fed there").toBe(SOUTH_DESK);
  expect(main.host.pack?.screens.get(SOUTH_DESK)?.state, "live in the new style").toBe(LIVE);
});

/** A pack whose desk takes no feed, counting how often it is asked. */
class NoFeedPack extends StylePack {
  asked = 0;
  override screenFeedSize(_id: string): Vec2 {
    this.asked += 1;
    return new Vec2(0, 0);
  }
  override screenPoint(_id: string): Vec2 | null {
    return new Vec2(0, 0);
  }
}

test("a desk that takes no feed is asked once", () => {
  const pack = new NoFeedPack();
  pack.addScreen("seat:a");
  const monitor = new StationMonitor();
  const stack = new ScreenStack(document.body);
  const c = new ComputerScreen();
  c.desk = { target: "seat:a", kind: "workstation", binding: {} };
  stack.push(c);
  monitor.setPack(pack);
  monitor.computer = c;
  for (let f = 0; f < 30; f++) {
    monitor.advance(1 / 60);
  }
  expect(monitor.ownDesk, "the player's own desk").toBe("seat:a");
  expect(pack.asked, "asked for a feed once in 30 frames").toBe(1);
  expect(pack.screens.get("seat:a")?.state, "and glowing").toBe(IN_USE);
  stack.remove(c);
  monitor.advance(1 / 60);
  expect(monitor.ownDesk, "the computer gone, no own desk").toBe("");
  expect(pack.screens.get("seat:a")?.state, "idle again").toBe(IDLE);
});

test("the feed pauses while the computer is covered", async () => {
  const { main, clock } = await atTheComputer();
  const monitor = main.monitor;
  const over = new Screen();
  main.stack.push(over);
  let before = monitor.renders;
  liveFrames(main, clock, 1.0);
  expect(monitor.renders, "nothing renders while covered").toBe(before);
  expect(main.host.pack?.screens.get(SOUTH_DESK)?.state, "the screen keeps its last frame").toBe(LIVE);
  main.stack.remove(over);
  before = monitor.renders;
  liveFrames(main, clock, 1.0);
  expect(monitor.renders - before, "ten a second again once uncovered").toBe(10);
});

test("each style has its own bezel", () => {
  for (const style of ALL_STYLES) {
    const json = styleJson(style);
    expect("bezel" in (json.ui ?? {}), `${style} declares its bezel`).toBe(true);
    const spec = UiTheme.fromStyle(json).bezel();
    expect(spec.shape, `${style}'s bezel`).toBe(BEZELS[style]);
    const box = ComputerScreen.bezelBox(spec);
    const colour = UiColor.hex(String(spec.colour));
    const parse = (css: string): UiColor => {
      const m = /rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(css) as RegExpExecArray;
      return new UiColor(Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255, Number(m[4]));
    };
    const lum = (c: UiColor): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    switch (BEZELS[style]) {
      case "crt":
        expect(box.border >= 6 && box.shadow !== "none", `${style}: a deep lip and a shadow`).toBe(true);
        expect(box.radius >= 16, `${style}: a CRT's round corners`).toBe(true);
        break;
      case "glass":
        expect(parse(box.background).a < colour.a, `${style}: see-through`).toBe(true);
        expect(lum(parse(box.borderColour)) > lum(colour), `${style}: a bright edge`).toBe(true);
        break;
      case "wood":
        expect(box.border >= 6, `${style}: a broad frame`).toBe(true);
        expect(lum(parse(box.borderColour)) < lum(colour), `${style}: its darker grain at the edge`).toBe(true);
        expect(colour.r > colour.b, `${style}: a timber colour`).toBe(true);
        break;
      case "chunky":
        expect(box.border >= 10, `${style}: a thick frame`).toBe(true);
        expect(box.radius, `${style}: square`).toBe(0);
        expect(box.shadow.startsWith("8px 8px"), `${style}: a blocky shadow`).toBe(true);
        break;
      case "flat":
        expect(box.border, `${style}: no border`).toBe(0);
        expect(box.shadow, `${style}: no shadow`).toBe("none");
        break;
      case "inked":
        expect(box.border >= 3, `${style}: an ink line`).toBe(true);
        expect(lum(parse(box.borderColour)) < 0.2 && lum(colour) > 0.5, `${style}: dark ink round a light frame`).toBe(true);
        break;
      default:
        break;
    }
  }
});

test("pixel art's screen overlay is the glow it draws over each screen", async () => {
  const { pack } = await pixelPack();
  expect(pack.screens.size, "the district's workstations have screens").toBeGreaterThanOrEqual(10);
  for (const id of pack.screens.keys()) {
    const overlay = pack.screenOverlay(id);
    expect(overlay, `${id}: an overlay`).not.toBe(null);
    expect(overlay, `${id}: the glow drawn over it`).toBe(pack.screenFace(id));
  }
  expect(pack.screenOverlay("seat:none"), "none for a desk it does not draw").toBe(null);
});
