// Follows city/godot/tests/test_pack_contract.gd.
//
// Every discovered style pack honours the same contract: it maps every
// required key, spawns every kind of occupant, takes every pose, headline
// and time of day, shows name tags on demand, draws the scenery and the
// buildings with their cut-away, and offers the cameras.
//
// Godot runs each "for every pack" test for every pack it discovers. Here
// `discover()` gives the five 3D packs (low-poly tropical, voxel, cel-shaded
// anime, solarpunk and neon noir); the pixel-art pack is not in this client
// yet, and its half of each test is left out with it.

import type { Color, MeshStandardMaterial, Object3D } from "three";
import { expect, test } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import { facilitiesOf } from "../src/core/cutaway";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2, Xform2, boundsOf, colourHtml, degToRad, idiv, isEqualApprox } from "../src/core/gd";
import { colour } from "../src/core/lit";
import { Motion } from "../src/core/motion";
import { findChild, meshNodes, surfacesOf } from "../src/core/nodes";
import { SceneModel } from "../src/core/scene_model";
import { KitTown, chunksOf } from "../src/styles/kit_town";
import type { Pack3D } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { STYLES_3D, assetsOf, districtLayout, districtManifest, hostWith, styleJson } from "./suite";
import { PixelArtPack } from "../src/styles/pixel_art/pack";
import * as Surfaces from "../src/styles/surfaces";

const KINDS: Dict[] = [
  { type: "GuildAgent" },
  { type: "CityRoleAgent" },
  { type: "PersonalAgent", owner: "person:asha" },
  { type: "SimCitizen" },
  { type: "Human", tier: "Registered" },
];
const POSES = ["walking", "sitting", "standing", "queued"];
const HEADLINES = ["Working", "Waiting", "Queued", "Idle", "Done", "Present", "Offline", "Error", "Stale", "Unknown"];

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function occupantsModel(): SceneModel {
  const views: Dict[] = [];
  for (let k = 0; k < KINDS.length; k++) {
    views.push({
      id: `o:${k}`,
      kind: KINDS[k],
      display_name: `O${k}`,
      role: "",
      badge: k < 3 ? "Ai" : k === 3 ? "Simulation" : null,
      appearance: { palette: String(k), hair: String(k % 4) },
      seat: null,
      presence: { headline: "Working" },
      pos: { x: 1000 + 60 * k, z: 1000 },
      task_summary: k === 0 ? "a public summary" : null,
      using: k === 1 ? { target: "placement:square-noticeboard", capability: "read", anchor: 0 } : null,
    });
  }
  const m = new SceneModel();
  m.apply({ rooms: [{ id: "room:plaza", occupants: views, waiting: [] }], in_transit: [], time_of_day: 420 });
  return m;
}

/** The pack shown, as the 3D pack it is (every pack here is one). */
function shown(h: { pack: StylePack | null }): Pack3D {
  return h.pack as Pack3D;
}

test("at least one pack is discovered", async () => {
  const h = await hostWith();
  expect(h.discover().length, "a style pack exists under the styles folder").toBeGreaterThanOrEqual(1);
});

test("every pack honours the contract", async () => {
  const h = await hostWith();
  expect(h.discover(), "the 3D packs this client has").toEqual(STYLES_3D);
  for (const dir of h.discover()) {
    const style = styleJson(dir);
    expect(StylePack.unmapped(style), dir + " maps every required key").toEqual([]);
    expect(h.activate(dir, manifest(), occupantsModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as StylePack;
    expect(pack.nodes.size, dir + " spawns every kind").toBe(KINDS.length);
    for (const id of pack.nodes.keys()) {
      for (const pose of POSES) {
        pack.setPose(id, pose);
      }
      for (const headline of HEADLINES) {
        pack.setPresence(id, headline);
      }
      pack.place(id, new Vec2(1200, 1100), new Vec2(1, 0));
      pack.place(id, new Vec2(1200, 1100), new Vec2());
    }
    for (const minutes of [360, 720, 1260]) {
      pack.setTimeOfDay(minutes);
    }
    for (const id of pack.nodes.keys()) {
      expect(pack.labels.has(id), `${dir} gives ${id} a name tag`).toBe(true);
      expect(pack.labels.get(id)?.visible, dir + " hides name tags by default").toBe(false);
    }
    pack.showNames(true);
    for (const id of pack.nodes.keys()) {
      expect(pack.labels.get(id)?.visible, dir + " shows name tags on demand").toBe(true);
    }
    expect(pack.labels.get("o:0")?.text, dir + " shows a summary it was given").toContain("a public summary");
    expect(pack.labels.get("o:1")?.text, dir + " shows what someone is using").toContain("reading");
    const declared: string[] = style.declared_placeholders ?? [];
    for (const key of pack.missing) {
      expect(declared, dir + " has no mapping for " + key).toContain(key);
    }
    pack.teardown();
    expect(pack.children.length, dir + " tears down cleanly").toBe(0);
  }
});

// Over every pack: the five 3D packs and pixel art.
test("every pack declares and draws surfaces", async () => {
  const h = await hostWith();
  h.register("pixel_art", () => new PixelArtPack());
  h.setStyle("pixel_art", styleJson("pixel_art"), assetsOf("pixel_art"));
  await h.prepare("pixel_art");
  const m = manifest();
  const displays: Dict[] = Surfaces.ofLayout(m, StylePack.kinds());
  expect(displays.length >= 7, `the district has its displays (${displays.length})`).toBe(true);
  const notices = { type: "Notices", title: "Notices", sample: true, items: [{ date: "2026-09-01", headline: "First", body: "B" }] };
  for (const d of displays) {
    d.panel = d.id === "placement:square-noticeboard" ? notices : {};
  }
  h.surfaces = displays;
  for (const dir of h.discover()) {
    const style = styleJson(dir);
    const surfaces: Dict = style.surfaces ?? {};
    expect(Object.keys(surfaces), dir + " declares surfaces far, near and open").toEqual(["far", "near", "open"]);
    expect(String(surfaces.far?.icon_key ?? ""), dir + ": far draws the chip").toBe("chip");
    const near: Dict = surfaces.near ?? {};
    expect("colour" in near && Math.trunc(Number(near.font_scale ?? 0)) >= 1 && Math.trunc(Number(near.max_lines ?? 0)) === 3, dir + ": near has a colour, a whole font scale and three lines").toBe(true);
    expect(h.activate(dir, m, occupantsModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as StylePack;
    expect(pack.surfaces.size, dir + " knows every display").toBe(displays.length);
    for (const [id, s] of pack.surfaces) {
      expect(s.node !== null, dir + " draws " + id).toBe(true);
    }
    h.updateSurfaces(null);
    expect(pack.surfaceText("placement:square-noticeboard"), dir + ": the chip far away").toBe("Noticeboard · Sample");
    h.updateSurfaces(pack.surfaces.get("placement:square-noticeboard")?.pos as Vec2);
    expect(pack.surfaceText("placement:square-noticeboard"), dir + ": the headlines near").toBe("Sample\nNotices\n2026-09-01 · First");
    expect(pack.missing.includes("surfaces/near"), dir + " maps surfaces/near").toBe(false);
  }
});

// Not ported: test_2d_occupants_are_depth_sorted_with_the_scenery. It reads
// the 2D packs alone (pixel art), and there is none here.

test("every pack draws scenery buildings cutaway and cameras", async () => {
  const h = await hostWith();
  const m = manifest();
  const buildings = [...facilitiesOf(m).keys()].sort();
  for (const dir of h.discover()) {
    expect(h.activate(dir, m, occupantsModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = shown(h);
    const ids = pack.facilityIds().sort();
    expect(ids, dir + " knows the buildings").toEqual(buildings);
    expect(pack.sceneryCount(), dir + " draws every scenery item").toBeGreaterThanOrEqual(m.scenery.length);
    const fences = pack.sceneryNodes.filter((n) => (n.userData.kind ?? "") === "fence");
    expect(fences.length, dir + " draws every fence").toBe(m.scenery.filter((i: Dict) => i.kind === "fence").length);
    let total = 0;
    for (const f of fences) {
      // Railing is drawn as tiled pieces (multimeshes, perhaps chunked)
      // or as single pieces: count every piece.
      let parts = 0;
      for (const c of f.children) {
        const tiled = chunksOf(c);
        if (tiled.length === 0) {
          parts += 1;
        }
        for (const t of tiled) {
          parts += Number(t.userData.instanceCount);
        }
      }
      expect(parts, `${dir} lays railing along each fence: ${parts} pieces`).toBeGreaterThanOrEqual(2);
      total += parts;
    }
    expect(total, `${dir} lays railing all round the city: ${total} pieces`).toBeGreaterThan(100);
    for (const node of pack.sceneryNodes) {
      expect(node.children.length, dir + " draws something for " + node.name).toBeGreaterThan(0);
    }
    for (const id of buildings) {
      expect(pack.shellState(id).roof, dir + " roofs " + id).toBe(true);
      pack.setOpen(id, true);
      expect(pack.isOpen(id), dir + " opens " + id).toBe(true);
      expect(pack.shellState(id).roof, dir + " lifts the roof off " + id).toBe(false);
      pack.setOpen(id, false);
      expect(pack.isOpen(id), dir + " closes " + id).toBe(false);
      expect(pack.shellState(id).roof, dir + " puts the roof back on " + id).toBe(true);
      // With roofs kept on, opening drops the near walls under the roof.
      pack.setKeepRoofs(true);
      pack.setOpen(id, true);
      expect(pack.shellState(id).roof, dir + " keeps the roof on " + id).toBe(true);
      pack.setKeepRoofs(false);
      expect(pack.shellState(id).roof, dir + " lifts it when roofs may come off " + id).toBe(false);
      pack.setOpen(id, false);
    }
    // Open ground is walked, not drawn: the scenery is its floor, and
    // the district framing stays on the district's own rooms.
    const framed = pack.rig?.bounds ?? new Rect2();
    // The line's platforms are left out of it (the Avenue stop's, at
    // x = 52..68 m, would widen it by half): see vehicles.test.ts.
    expect([framed.x, framed.y, framed.w, framed.h], dir + " frames the district, not the whole city").toEqual([-34, -14, 70, 44]);
    const presets = pack.cameraPresets();
    for (const want of ["topdown", "diagonal", "street"]) {
      expect(presets, dir + " offers " + want).toContain(want);
    }
    for (const preset of presets) {
      if (preset !== "fpv") {
        expect(pack.setCameraPreset(preset), dir + " applies " + preset).toBe(true);
      }
    }
  }
});

/**
 * The colour part `part` of a dressed person is painted (Godot's
 * `material_override.albedo_color`: here the part's surfaces are given the
 * colour's material).
 */
function painted(model: Object3D, part: string): Color {
  const node = findChild(model, part);
  expect(node, "the model has a part named " + part).not.toBeNull();
  const surfaces = meshNodes(node as Object3D, true).flatMap((n) => surfacesOf(n));
  expect(surfaces.length, part + " is drawn").toBeGreaterThan(0);
  return (surfaces[0].material as MeshStandardMaterial).color;
}

function sameColour(a: Color, b: Color): boolean {
  return isEqualApprox(a.r, b.r) && isEqualApprox(a.g, b.g) && isEqualApprox(a.b, b.b);
}

test("a person looks the same in the 3d styles", async () => {
  // Skin is skin[k % 4], hair colour hair_colours[(k + 1) % 4] and
  // trousers bottoms[(k + k / 4) % 4] for outfit k, as the pixel sheets
  // draw them, so no style reshuffles who someone is.
  const h = await hostWith();
  const looked: string[] = [];
  for (const dir of h.discover()) {
    // Godot's test names these two styles.
    if (!["lowpoly_tropical", "voxel"].includes(dir)) {
      continue;
    }
    looked.push(dir);
    expect(h.activate(dir, manifest(), new SceneModel(), new Motion(), 0.0), dir).toBe(true);
    const pack = shown(h);
    for (const k of [0, 2, 5, 7]) {
      const id = `person:look-${k}`;
      pack.spawn(
        { id, kind: { type: "Human", tier: "Registered" }, display_name: id, appearance: { palette: String(k), hair: "1" }, pos: { x: 0, z: 0 } },
        "standing",
      );
      const model = pack.nodes.get(id)?.children.find((c) => c.name === "Model") as Object3D;
      const skin = painted(model, "skin");
      const hair = painted(model, "hair_1");
      const wantSkin = colour(colourHtml(pack.style.skin[k % 4]));
      const wantHair = colour(colourHtml(pack.style.hair_colours[(k + 1) % 4]));
      const bottom = painted(model, "bottom");
      const wantBottom = colour(colourHtml(pack.style.bottoms[(k + idiv(k, 4)) % 4]));
      expect(sameColour(bottom, wantBottom), `${dir} outfit ${k}: trousers ${bottom.getHexString()}, want ${wantBottom.getHexString()}`).toBe(true);
      expect(sameColour(skin, wantSkin), `${dir} outfit ${k}: skin ${skin.getHexString()}, want ${wantSkin.getHexString()}`).toBe(true);
      expect(sameColour(hair, wantHair), `${dir} outfit ${k}: hair ${hair.getHexString()}, want ${wantHair.getHexString()}`).toBe(true);
    }
  }
  expect(looked, "both styles were looked at").toEqual(["lowpoly_tropical", "voxel"]);
});

/**
 * Where seat `node` draws between heights `band` (metres), as points in
 * its seat's frame: the sitter on the origin, facing -z.
 */
function seatPoints(node: Object3D, seat: Dict, band: Vec2): Vec2[] {
  // Godot measures a copy of the node under a holder of its own; here the
  // node itself is measured from the world it stands in, which is where a
  // holder at the origin would have it.
  const world = node.parent as Object3D;
  const toSeat = new Xform2(degToRad(Number(seat.facing ?? 0)), CityGeometry.ptM(seat.pos));
  const out: Vec2[] = [];
  const siblings = world.children;
  world.children = [node];
  try {
    for (const q of KitTown.bandPointsOf(world, band)) {
      out.push(toSeat.applyInverse(q));
    }
  } finally {
    world.children = siblings;
  }
  return out;
}

// Benches and café chairs are drawn at their kits' own size, not stretched
// round the sitter: a bench's sitter sits in the middle of its length with
// the backrest close behind, and a café chair is its sitter's width.
test("the 3d styles seat people on benches and chairs of their own size", async () => {
  const h = await hostWith();
  // The layout the core gives, grid and all, so each seat is fitted to the
  // cells as it is in the city.
  const layout = await districtLayout();
  const seats = new Map<string, Dict>();
  for (const f of layout.city.districts[0].facilities) {
    for (const r of f.rooms) {
      for (const s of r.seats ?? []) {
        seats.set(s.id, s);
      }
    }
  }
  for (const dir of h.discover()) {
    expect(h.activate(dir, layout, new SceneModel(), new Motion(), 0.0), dir).toBe(true);
    const pack = shown(h);
    if (pack.rig === null) {
      continue;
    }
    const style = dir;
    expect(pack.walkableGrid().cols, `${style}: fitted to the core's grid`).toBeGreaterThan(0);
    let benches = 0;
    for (const [id, seat] of seats) {
      const node = pack.placementNodes.get(id);
      if (node === undefined || Number(seat.facing ?? 0) % 90.0 !== 0.0) {
        continue;
      }
      if (seat.kind === "bench") {
        benches += 1;
        const whole = boundsOf(seatPoints(node, seat, new Vec2(0.25, 1.9)));
        const pad = boundsOf(seatPoints(node, seat, new Vec2(0.38, 0.5)));
        // The back, above the armrests.
        const back = seatPoints(node, seat, new Vec2(0.7, 0.9));
        let behind = Infinity;
        for (const q of back) {
          if (q.y > 0.05) {
            behind = Math.min(behind, q.y);
          }
        }
        expect(whole.w <= 1.65 && whole.h <= 0.63, `${style} ${id}: a bench of its own size, ${whole.w} by ${whole.h}`).toBe(true);
        expect(Math.abs(pad.center().x), `${style} ${id}: the sitter in the middle of the seat (${pad.center().x.toFixed(2)} off)`).toBeLessThan(0.02);
        expect(pad.y <= -0.2 && pad.endY >= 0.12, `${style} ${id}: the sitter on the seat, ${pad.y} to ${pad.endY}`).toBe(true);
        expect(behind, `${style} ${id}: the backrest close behind the sitter (${behind.toFixed(2)} m)`).toBeLessThanOrEqual(0.3);
      } else if (seat.kind === "cafe-table") {
        const chair = boundsOf(seatPoints(node, seat, new Vec2(0.25, 1.9)));
        // Its sitter's own width (the kind's sides, 25 cm either side,
        // where the grid's cells allow), no wider.
        expect(chair.w <= 0.51 && chair.h <= 0.5, `${style} ${id}: a chair of its own size, ${chair.w} by ${chair.h}`).toBe(true);
      }
    }
    expect(benches, `${style}: the district's benches at right angles (${benches})`).toBeGreaterThanOrEqual(8);
  }
});

// Someone on the bridge stands on its deck, not in it: every pack lifts
// walkers by its style's `bridge_deck` (eased up its `bridge_ramp` at
// each end), and sets them down again on land.
test("walkers on the bridge stand on its deck", async () => {
  const h = await hostWith();
  for (const dir of h.discover()) {
    expect(h.activate(dir, manifest(), occupantsModel(), new Motion(), 0.0), dir + " builds").toBe(true);
    const pack = h.pack as StylePack;
    const deck = Number(pack.style.bridge_deck ?? 0.0);
    const lift = (): number => (pack.nodes.get("o:0") as Object3D).position.y;
    pack.place("o:0", new Vec2(-4000, 0), new Vec2());
    const land = lift();
    pack.place("o:0", new Vec2(-5800, 2300), new Vec2());
    const lifted = lift() - land;
    expect(Math.abs(lifted - deck), `${dir} lifts a walker mid-bridge by its deck (${deck.toFixed(2)} m): ${lifted.toFixed(2)}`).toBeLessThan(0.07);
    pack.place("o:0", new Vec2(-4000, 0), new Vec2());
    expect(Math.abs(lift() - land), dir + " and sets them down on land").toBeLessThan(0.01);
  }
});

// Boats moor clear of the bridge, never through it.
test("no boat is moored through the bridge", async () => {
  const h = await hostWith();
  let moored = 0;
  for (const dir of h.discover()) {
    expect(h.activate(dir, manifest(), occupantsModel(), new Motion(), 0.0), dir + " builds").toBe(true);
    const pack = shown(h);
    expect(pack.bridges.length, dir + " knows the river's bridge").toBeGreaterThan(0);
    for (const boat of pack.boats) {
      moored += 1;
      for (const br of pack.bridges) {
        const d = Math.abs(boat.position.z - br.a.y);
        expect(d, `${dir} moors a boat ${d.toFixed(1)} m from the bridge`).toBeGreaterThan(br.width / 2.0 + 4.0);
      }
    }
    // A style that names a boat moors some (the voxel style names none).
    expect(pack.boats.length > 0, `${dir} moors the boats its style names (${pack.boats.length})`).toBe("boat" in pack.style);
  }
  expect(moored, "there are boats to measure against the bridge").toBeGreaterThan(0);
});
