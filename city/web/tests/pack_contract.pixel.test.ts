// Follows city/godot/tests/test_pack_contract.gd: its pixel-art tests.
//
// The pixel-art pack honours the contract every discovered pack does: it
// maps every required key, spawns every kind of occupant, takes every
// pose, headline and time of day, shows name tags on demand, draws the
// scenery and the buildings with their cut-away, offers the cameras, and
// lifts walkers onto the bridge's deck; and, as a 2D pack, sorts its
// occupants by depth with the scenery. The host here has the pixel-art pack
// alone, so each loop over `discover()` runs for it.

import { expect, test } from "vitest";
import { facilitiesOf } from "../src/core/cutaway";
import type { Dict } from "../src/core/gd";
import { Vec2 } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import { chunksOf } from "../src/styles/kit_town";
import { Node2D } from "../src/styles/pixel_art/canvas";
import type { PixelArtPack } from "../src/styles/pixel_art/pack";
import { StylePack } from "../src/styles/style_pack";
import { districtManifest, pixelHost, styleJson } from "./suite";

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

test("every pack honours the contract", async () => {
  const h = await pixelHost();
  for (const dir of h.discover()) {
    const style = styleJson(dir);
    expect(StylePack.unmapped(style), dir + " maps every required key").toEqual([]);
    expect(h.activate(dir, manifest(), occupantsModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as PixelArtPack;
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
      expect(pack.tags.has(id), `${dir} gives ${id} a name tag`).toBe(true);
      expect(pack.tags.get(id)?.visible, dir + " hides name tags by default").toBe(false);
    }
    pack.showNames(true);
    for (const id of pack.nodes.keys()) {
      expect(pack.tags.get(id)?.visible, dir + " shows name tags on demand").toBe(true);
    }
    expect(pack.tags.get("o:0")?.text, dir + " shows a summary it was given").toContain("a public summary");
    expect(pack.tags.get("o:1")?.text, dir + " shows what someone is using").toContain("reading");
    const declared: string[] = style.declared_placeholders ?? [];
    for (const key of pack.missing) {
      expect(declared, dir + " has no mapping for " + key).toContain(key);
    }
    pack.teardown();
    expect(pack.children.length, dir + " tears down cleanly").toBe(0);
  }
});

test("2d occupants are depth sorted with the scenery", async () => {
  const h = await pixelHost();
  let sorted = 0;
  for (const dir of h.discover()) {
    const style = styleJson(dir);
    if (style.dimension !== "2d") {
      continue;
    }
    h.activate(dir, manifest(), occupantsModel(), new Motion(), 0.0);
    for (const node of (h.pack as StylePack).nodes.values()) {
      const parent = node.parent;
      expect(parent instanceof Node2D && parent.ySortEnabled, `${dir} sorts ${node.name} with walls and furniture`).toBe(true);
      sorted += 1;
    }
  }
  // With the pixel-art pack alone, the loop above must have read it.
  expect(sorted, "the 2D pack's occupants were read").toBe(KINDS.length);
});

test("every pack draws scenery buildings cutaway and cameras", async () => {
  const h = await pixelHost();
  const m = manifest();
  const buildings = [...facilitiesOf(m).keys()].sort();
  for (const dir of h.discover()) {
    expect(h.activate(dir, m, occupantsModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as PixelArtPack;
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
    // the district framing stays on the district's own rooms (a 2D pack
    // has no rig: its `district`).
    const framed = pack.district;
    // The line's platforms are left out of it (the Avenue stop's, at
    // x = 52..68 m, would widen it by half): see vehicles.pixel.test.ts.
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

// Someone on the bridge stands on its deck, not in it: every pack lifts
// walkers by its style's `bridge_deck` (eased up its `bridge_ramp` at
// each end), and sets them down again on land. In 2D the lift is the
// body's rise over the ground point, 16 px a metre.
test("walkers on the bridge stand on its deck", async () => {
  const h = await pixelHost();
  for (const dir of h.discover()) {
    expect(h.activate(dir, manifest(), occupantsModel(), new Motion(), 0.0), dir + " builds").toBe(true);
    const pack = h.pack as PixelArtPack;
    const deck = Number(pack.style.bridge_deck ?? 0.0);
    const lift = (): number => -((pack.nodes.get("o:0") as Node2D).getNode("Body") as Node2D).position.y / 16.0;
    pack.place("o:0", new Vec2(-4000, 0), new Vec2());
    const land = lift();
    pack.place("o:0", new Vec2(-5800, 2300), new Vec2());
    const lifted = lift() - land;
    expect(Math.abs(lifted - deck), `${dir} lifts a walker mid-bridge (to the pixel) by its deck (${deck.toFixed(2)} m): ${lifted.toFixed(2)}`).toBeLessThan(0.07);
    pack.place("o:0", new Vec2(-4000, 0), new Vec2());
    expect(Math.abs(lift() - land), dir + " and sets them down on land").toBeLessThan(0.01);
  }
});
