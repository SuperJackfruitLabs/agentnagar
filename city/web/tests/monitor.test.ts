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
import { IDLE, IN_USE, usersByTarget } from "../src/core/station/monitor";
import { Main } from "../src/main";
import type { Pack3D } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { PACKS_3D, assetsOf, cityModule, districtFeed, districtManifest, standInPage, styleJson } from "./suite";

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
