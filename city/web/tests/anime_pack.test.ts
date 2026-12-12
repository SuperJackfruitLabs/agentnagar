// Follows city/godot/tests/test_anime_pack.gd.
//
// The cel-shaded anime style: toon everywhere, ink on people, faces from
// the atlas, the far crowd drawn simply, A1 as the sheets draw it, glass
// lit at night, rain on the streets and umbrellas outdoors only.
//
// Where this client keeps something another way than Godot does, the test
// that reads it says how it is asked here. In short: a toon material is one
// `isToon` knows (core/lit.ts); a person's ink is one hull round its inked
// parts, not a pass of each part's material (AnimeCelPack.outlinesOf); the
// line pass rides the pack's viewport, not its camera; a visibility range
// is kept on the node (`userData.rangeEnd`, `rangeBegin`); a painted part
// is marked `userData.override`; and a face plate holds its own numbers
// over the shared atlas (AnimeFace.choicesOf).

import { Color, Group, MeshStandardMaterial, Scene, ShaderMaterial, Vector3 } from "three";
import type { BoxGeometry, Matrix4, Mesh, Object3D } from "three";
import { describe, expect, test } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import { isToon } from "../src/core/lit";
import { Motion } from "../src/core/motion";
import { findChild, surfacesOf } from "../src/core/nodes";
import { SceneModel } from "../src/core/scene_model";
import type { StyleHost } from "../src/core/style_host";
import * as AnimeFace from "../src/styles/anime_cel/face";
import type { AnimeCelPack } from "../src/styles/anime_cel/pack";
import { INKED, OUTLINE_PX } from "../src/styles/anime_cel/pack";
import { FACE_ATLAS } from "../src/styles/anime_cel/pieces";
import { outlineMaterial } from "../src/styles/anime_cel/shaders/outline";
import * as Toon from "../src/styles/anime_cel/toon";
import { KitTown, chunksOf } from "../src/styles/kit_town";
import type { Pack3D } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { assetsOf, districtManifest, hostWith } from "./suite";

const DIR = "anime_cel";

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function person(id: string, kind: Dict, x: number, z: number): Dict {
  return {
    id,
    kind,
    display_name: id,
    role: "",
    badge: null,
    appearance: { palette: "3", hair: "2" },
    seat: null,
    presence: { headline: "Present" },
    pos: { x, z },
  };
}

function modelWith(views: readonly Dict[], minutes = 720): SceneModel {
  const m = new SceneModel();
  m.apply({ rooms: [{ id: "room:plaza", occupants: views, waiting: [] }], in_transit: [], time_of_day: minutes });
  return m;
}

/** A host showing the pack in `dir` on the district, with `views` in the square at `minutes`. */
async function host(views: readonly Dict[] = [], minutes = 720, dir = DIR): Promise<StyleHost> {
  const h = await hostWith([dir]);
  expect(h.activate(dir, manifest(), modelWith(views, minutes), new Motion(), 0.0), `${dir} builds: ${h.lastError}`).toBe(true);
  return h;
}

function anime(h: StyleHost): AnimeCelPack {
  return h.pack as AnimeCelPack;
}

/** Occupant `id`'s kit scene (Godot's nodes[id].get_node("Model")). */
function modelOf(pack: Pack3D, id: string): Object3D {
  const model = pack.nodes.get(id)?.children.find((c) => c.name === "Model");
  if (model === undefined) {
    throw new Error(id + " has no model");
  }
  return model;
}

/** Node.find_children(name, "", true, false): every descendant so named. */
function findChildren(root: Object3D, name: string): Object3D[] {
  const out: Object3D[] = [];
  root.traverse((n) => {
    if (n !== root && n.name === name) {
      out.push(n);
    }
  });
  return out;
}

/** Rect2.encloses. */
function encloses(outer: Rect2, inner: Rect2): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.endX <= outer.endX && inner.endY <= outer.endY;
}

function rectText(r: Rect2): string {
  return `[${r.x.toFixed(4)}, ${r.y.toFixed(4)}, ${r.w.toFixed(4)}, ${r.h.toFixed(4)}]`;
}

/** What the pack keeps to itself, which Godot's tests reach for by name (`_planted`, `_drawn_local`, `_fill_footprint`, `_facing_rotation`, `_room_under`). */
interface Kept {
  planted: Map<string, Object3D>;
  drawnLocal(p: { kind: string; pos: Vec2; facing: number }): Rect2;
  fillFootprint(piece: Object3D, path: string, p: { kind: string; pos: Vec2; facing: number }, turn: number): void;
  facingRotation(degrees: number): number;
  roomUnder(p: Vec2): Rect2;
}

function kept(pack: Pack3D): Kept {
  return pack as unknown as Kept;
}

describe("anime pack", () => {
  // Godot goes through the world node by node; here the materials
  // everything under the world draws with, each once (Toon.materialsOf).
  // A material that is not lit (Godot's SHADING_MODE_UNSHADED) is one that
  // is no MeshStandardMaterial: the rain's, a sprite's, the sky's.
  test("every lit material is toon", async () => {
    const h = await host();
    const pack = anime(h);
    let plain = 0;
    let seen = 0;
    for (const m of Toon.materialsOf(pack.world as Object3D)) {
      if (m instanceof MeshStandardMaterial) {
        seen += 1;
        if (!isToon(m)) {
          plain += 1;
        }
      }
    }
    expect(seen > 50, `the city has materials (${seen})`).toBe(true);
    expect(plain, "none left un-toon").toBe(0);
    // Godot's line pass is a quad on the overhead camera; here it is a
    // stage of the viewport the pack is drawn through.
    expect(pack.rig !== null && pack.screen !== null && pack.screen.stage !== null, "the overhead camera inks the city").toBe(true);
  });

  test("people are inked faced and drawn simply from afar", async () => {
    const h = await host([person("person:a", { type: "Human", tier: "Registered" }, 0, 0)]);
    const pack = anime(h);
    const model = modelOf(pack, "person:a");
    const top = findChild(model, "top") as Object3D;
    // Godot: the shirt's material has the hull as its next pass. Here one
    // hull is drawn round all of a person's inked parts, each vertex in its
    // own part's ink: the shirt is inked when the hull is there, drawn with
    // the outline shader, and holds the shirt's vertices in the shirt's ink.
    const hulls = pack.outlinesOf("person:a").near;
    expect(hulls.length, "one hull round the near parts").toBe(1);
    const hull = hulls[0];
    expect(hull.material instanceof ShaderMaterial && hull.material === outlineMaterial(OUTLINE_PX), "the hull is drawn with the outline shader").toBe(true);
    expect(top.userData.inked, "the shirt is one of the inked parts").toBe(OUTLINE_PX);
    let inked = 0;
    for (const part of INKED) {
      const n = findChild(model, part);
      if (n !== null && n.visible) {
        for (const s of surfacesOf(n)) {
          inked += s.geometry.getAttribute("position").count;
        }
      }
    }
    const inks = hull.geometry.getAttribute("color");
    expect(inks.count, "the hull is the inked parts' own vertices").toBe(inked);
    const fill = (surfacesOf(top)[0].material as MeshStandardMaterial).color.getRGB({ r: 0, g: 0, b: 0 }, "srgb");
    const ink = Toon.inkFor(fill);
    const want = new Color().setRGB(ink.r, ink.g, ink.b, "srgb");
    let shirt = 0;
    for (let k = 0; k < inks.count; k++) {
      if (Math.abs(inks.getX(k) - want.r) < 1e-4 && Math.abs(inks.getY(k) - want.g) < 1e-4 && Math.abs(inks.getZ(k) - want.b) < 1e-4) {
        shirt += 1;
      }
    }
    expect(shirt, "an ink outline on the shirt").toBe(surfacesOf(top)[0].geometry.getAttribute("position").count);
    expect(top.userData.rangeEnd, "near parts give way at 45 m").toBe(45.0);
    const far = findChild(model, "far") as Object3D;
    expect(far.userData.rangeBegin, "the far body takes over there").toBe(45.0);
    // Godot: the far body's first surface has an override material. Here it
    // carries the material its near part was painted (its role names which).
    const first = surfacesOf(far)[0];
    const near = findChild(model, String(first.userData.role));
    expect(near !== null && near.userData.override === true && first.material === surfacesOf(near)[0].material, "painted as the near body").toBe(true);
    // Godot shares one face material and varies instance uniforms. Here
    // each plate has a material of its own over the one atlas.
    const face = findChild(model, "face") as Object3D;
    const dressed = face.userData.face as AnimeFace.Dressed | undefined;
    const atlas = assetsOf(DIR).texture(FACE_ATLAS);
    expect(atlas !== null, "the pack has its face atlas").toBe(true);
    expect(
      dressed !== undefined &&
        surfacesOf(face).length > 0 &&
        surfacesOf(face).every((s) => s.material === dressed.material) &&
        dressed.atlas === atlas &&
        dressed.material.map === atlas &&
        isToon(dressed.material),
      "the shared face material",
    ).toBe(true);
    const v = AnimeFace.choicesOf(face)?.variant ?? -1;
    expect(v >= 1.0 && v <= 3.0, `a resident's face is not A1's: ${v}`).toBe(true);
  });

  test("a1 looks as the sheets draw it", async () => {
    const h = await host([person("city:librarian", { type: "CityRoleAgent" }, 0, 0)]);
    const model = modelOf(anime(h), "city:librarian");
    const hair = findChild(model, "hair_0");
    expect(hair !== null && hair.visible, "hair tied up").toBe(true);
    for (const k of [1, 2, 3]) {
      const other = findChild(model, `hair_${k}`);
      expect(other === null || !other.visible, "no other hair").toBe(true);
    }
    expect((hair as Object3D).userData.override, "its hair is painted").toBe(true);
    expect((surfacesOf(hair as Object3D)[0].material as MeshStandardMaterial).color.getHexString(), "navy").toBe("2b2e6a");
    expect(AnimeFace.choicesOf(findChild(model, "face") as Object3D)?.variant, "A1's face").toBe(0.0);
    expect(findChild(model, "jacket") !== null && findChild(model, "badge") !== null, "the uniform and the leaf badge").toBe(true);
  });

  test("glass lights up at night", async () => {
    const h = await host([], 1320);
    const lit = (anime(h).town as KitTown).glassMaterials.filter((g) => g.emissiveIntensity > 0.5);
    expect(lit.length > 0, "glass glows after dark").toBe(true);
    expect(isToon(lit[0]), "and it is still toon").toBe(true);
  });

  test("rain wets the streets and opens umbrellas outdoors only", async () => {
    const h = await host([person("person:out", { type: "Human", tier: "Registered" }, 0, 800), person("person:in", { type: "Human", tier: "Registered" }, -2600, -800)], 1250);
    const pack = anime(h);
    pack.setRain(0.8);
    const outUmbrella = findChild(modelOf(pack, "person:out"), "umbrella") as Object3D;
    const inUmbrella = findChild(modelOf(pack, "person:in"), "umbrella") as Object3D;
    expect(outUmbrella.visible && pack.umbrellaOpen("person:out"), "an umbrella in the square").toBe(true);
    expect(!inUmbrella.visible && !pack.umbrellaOpen("person:in"), "none in the workshop").toBe(true);
    // Godot's streaks are a quad a lamp; here they are one mesh, and the
    // pack says where each lies and whether they show.
    expect(pack.streaks.length > 0 && pack.streaksShown, "lamps streak on the wet ground").toBe(true);
    pack.setRain(0.0);
    expect(!outUmbrella.visible && !pack.umbrellaOpen("person:out"), "furled when it stops").toBe(true);
  });

  // Godot reads the root viewport's MSAA, which the style sets while it is
  // shown and gives back as it goes. Here a pack with antialiasing of its
  // own is drawn through its own viewport (Pack3D.screen), which it hooks
  // onto the scene it is shown in; a pack without one is drawn straight to
  // the page, which has none.
  test("leaving the style restores the viewport", async () => {
    const h = await hostWith([DIR, "lowpoly_tropical"]);
    const scene = new Scene();
    scene.add(h);
    const page = { before: scene.onBeforeRender, after: scene.onAfterRender };
    h.activate(DIR, manifest(), new SceneModel(), new Motion(), 0.0);
    const shown = anime(h);
    const screen = shown.screen;
    expect(screen !== null && screen.attached && scene.onBeforeRender !== page.before, "the scene is drawn through the style's viewport").toBe(true);
    expect(screen?.msaa, "the style's MSAA while anime").toBe(shown.msaaLevel());
    h.activate("lowpoly_tropical", manifest(), new SceneModel(), new Motion(), 0.0);
    const next = h.pack as Pack3D;
    expect(next.screen, "the next style has no viewport of its own").toBe(null);
    expect(screen?.attached === false && shown.screen === null, "the anime style's viewport is let go").toBe(true);
    expect(scene.onBeforeRender === page.before && scene.onAfterRender === page.after, "the project's own for the next style").toBe(true);
  });

  test("the river runs low enough for the bridge arches", async () => {
    const h = await host();
    const pack = anime(h);
    expect((pack.town as KitTown).waterY, "the anime river surface").toBe(-2.0);
    let boat = false;
    for (const b of pack.boats) {
      boat = true;
      expect(Math.abs(b.position.y - -2.0) < 0.1, `boats float on it: ${b.position.y}`).toBe(true);
    }
    expect(boat, "boats are moored").toBe(true);
  });

  // Godot gives each material the path of the kit piece it came from; here
  // a kit's material keeps its file's path under the pack (`userData.file`).
  test("only glass with rooms behind it is see through", () => {
    const hall = new MeshStandardMaterial();
    hall.name = "glass";
    hall.userData.file = "assets/hall_window_wall.glb";
    const tower = new MeshStandardMaterial();
    tower.name = "glass_tower";
    tower.userData.file = "assets/tower_a.glb";
    Toon.toToon(hall);
    Toon.toToon(tower);
    expect(hall.transparent, "the workshop's windows show its room").toBe(true);
    expect(hall.opacity < 0.5, "mostly clear").toBe(true);
    expect(tower.transparent, "a tower's glass stays opaque: no room behind").toBe(false);
  });

  test("floors are laid plain not in boards", async () => {
    const h = await host();
    expect(findChild(anime(h).world as Object3D, "Floorboards"), "no inked plank gaps indoors").toBe(null);
  });

  test("every piece the city places is in the kit", async () => {
    const h = await host();
    expect(anime(h).missingScenes, "no placeholders in the city").toEqual([]);
  });

  test("planting fills its footprint where people walk", async () => {
    // Palms, street trees and shrubs are drawn as wide as their footprint's
    // disc in the walking band, whatever height each grows to, so nothing
    // the grid blocks round them stands clear of them.
    const h = await host();
    const pack = anime(h);
    const town = pack.town as KitTown;
    const kinds = StylePack.kinds();
    const kindOf = new Map<string, string>();
    for (const p of CityGeometry.placements(manifest())) {
      kindOf.set(p.id, p.kind);
    }
    const seen = new Map<string, Set<number>>();
    for (const [path, node] of kept(pack).planted) {
      const reach = town.bandReach(path, !path.includes("shrub"));
      for (const mmi of chunksOf(node)) {
        const ids: string[] = mmi.userData.placementIds;
        const xforms: Matrix4[] = mmi.userData.instanceXforms;
        for (let k = 0; k < ids.length; k++) {
          const kind = kindOf.get(ids[k]) ?? "";
          if (!["palm", "street-tree", "shrub"].includes(kind)) {
            continue;
          }
          // The transform's x axis across the ground, and its y axis.
          const e = xforms[k].elements;
          const r = Number(kinds[kind].footprint[0].r) / 100.0;
          const drawn = Math.hypot(e[0], e[2]) * reach;
          expect(Math.abs(drawn - r) < 1e-3, `${ids[k]} is drawn ${drawn} m round where people walk, its footprint ${r}`).toBe(true);
          let heights = seen.get(kind);
          if (heights === undefined) {
            heights = new Set();
            seen.set(kind, heights);
          }
          heights.add(Math.round(Math.hypot(e[4], e[5], e[6]) * 100));
        }
      }
    }
    for (const kind of ["palm", "street-tree", "shrub"]) {
      const heights = [...(seen.get(kind) ?? [])].map((v) => v / 100);
      expect(heights.length > 5, `${kind} grow to many heights (${heights.join(", ")})`).toBe(true);
    }
  });

  test("every block's garden wall has a closed gate toward its nearest street", async () => {
    // The voxel style builds its blocks itself, with the same walls.
    for (const dir of [DIR, "voxel"]) {
      await gatesFaceTheirStreets(dir);
    }
  });

  async function gatesFaceTheirStreets(dir: string): Promise<void> {
    const h = await host([], 720, dir);
    const pack = h.pack as Pack3D;
    let blocks = 0;
    for (const p of CityGeometry.placements(manifest())) {
      if (!p.kind.startsWith("block-")) {
        continue;
      }
      blocks += 1;
      const lot = CityGeometry.lot(p);
      const street = CityGeometry.nearestStreet(manifest(), lot.center());
      expect(street !== null, `${dir}: the district has streets`).toBe(true);
      const node = pack.placementNodes.get(p.id);
      const gates = node === undefined ? [] : findChildren(node, "GardenGate");
      expect(gates.length, `${dir}: ${p.id} has one gate`).toBe(1);
      if (gates.length !== 1 || street === null) {
        continue;
      }
      const gate = KitTown.bandBoxOf(gates[0]);
      // Which side of the lot the gate stands on, and which faces the street.
      const names = ["north", "south", "west", "east"];
      const sides: Record<string, number> = {
        north: Math.abs(gate.center().y - lot.y),
        south: Math.abs(gate.center().y - lot.endY),
        west: Math.abs(gate.center().x - lot.x),
        east: Math.abs(gate.center().x - lot.endX),
      };
      const facing: Record<string, number> = {
        north: lot.y - street.y,
        south: street.y - lot.endY,
        west: lot.x - street.x,
        east: street.x - lot.endX,
      };
      const on = names.reduce((a, b) => (sides[a] < sides[b] ? a : b));
      // The side the street lies farthest beyond.
      const toward = names.reduce((a, b) => (facing[a] > facing[b] ? a : b));
      expect(on, `${dir}: ${p.id}'s gate faces its nearest street`).toBe(toward);
      expect(encloses(lot.grow(0.001), gate), `${dir}: ${p.id}'s gate stands on its lot: ${rectText(gate)} in ${rectText(lot)}`).toBe(true);
      const across = on === "north" || on === "south" ? gate.w : gate.h;
      expect(across >= 1.2, `${dir}: ${p.id}'s gate is a gateway wide (${across} m)`).toBe(true);
    }
    expect(blocks > 20, `${dir}: the district's blocks (${blocks})`).toBe(true);
  }

  test("fences stand just off the floor they edge", async () => {
    // Each railing module and post is set off its fence's line, away from
    // the floor, by its own depth where people walk and a centimetre: none
    // of it stands on a room's floor across the run, and it stands within
    // 2 cm of it.
    const h = await host();
    const pack = anime(h);
    const town = pack.town as KitTown;
    let checked = 0;
    for (const fence of pack.sceneryNodes.filter((n) => String(n.userData.scenery ?? "") === "fence")) {
      for (const [holderName, prop] of [
        ["Railing", "railing"],
        ["Posts", "railing-post"],
      ]) {
        const box = town.bandBox(String(pack.resolve("props", prop).scene ?? ""));
        for (const holder of fence.children.filter((c) => c.name.startsWith(holderName))) {
          for (const mmi of chunksOf(holder)) {
            for (const x of mmi.userData.instanceXforms as Matrix4[]) {
              // A railing's two faces across the run, at its middle (a
              // module is turned along its run); a post's corners.
              let points = [new Vec2(box.center().x, box.y), new Vec2(box.center().x, box.endY)];
              if (prop === "railing-post") {
                points = [box.position, new Vec2(box.endX, box.y), box.end, new Vec2(box.x, box.endY)];
              }
              const origin = new Vector3().setFromMatrixPosition(x);
              const where = `(${origin.x.toFixed(3)}, ${origin.y.toFixed(3)}, ${origin.z.toFixed(3)})`;
              let gap = Infinity;
              for (const q of points) {
                const w = new Vector3(q.x, 0, q.y).applyMatrix4(x);
                const c = new Vec2(w.x, w.z);
                expect(kept(pack).roomUnder(c).hasArea(), `a ${prop} at ${where} stands off the floor (${c.x}, ${c.y})`).toBe(false);
                for (const r of pack.roomRects.values()) {
                  const rr = CityGeometry.rectM(r.rect);
                  gap = Math.min(gap, Math.hypot(Math.max(Math.max(rr.x - c.x, 0.0), c.x - rr.endX), Math.max(Math.max(rr.y - c.y, 0.0), c.y - rr.endY)));
                }
              }
              expect(gap < 0.02, `a ${prop} at ${where} stands within 2 cm of the floor (${gap})`).toBe(true);
              checked += 1;
            }
          }
        }
      }
    }
    expect(checked > 20, `the district's fences (${checked} pieces)`).toBe(true);
  });

  test("a filled piece fills its footprint at any right angle turn", async () => {
    // The shelter (4.3 m by 1.2 m where people walk) filling a flower bed's
    // 3.1 m by 1.1 m footprint, turned within it by each right angle: its
    // band slice is the footprint wherever it stands turned.
    const h = await host();
    const pack = anime(h);
    const path = "assets/tram_shelter.glb";
    const p = { kind: "flowerbed", pos: new Vec2(0, -1000), facing: 0.0 };
    const fp = kept(pack).drawnLocal(p);
    expect(fp.hasArea(), "a flower bed has a footprint").toBe(true);
    for (const turn of [0.0, 90.0, 180.0, 270.0]) {
      const holder = new Group();
      const piece = pack.scene(path);
      holder.add(piece);
      piece.position.set(p.pos.x, 0, p.pos.y);
      piece.rotation.y = kept(pack).facingRotation(turn);
      kept(pack).fillFootprint(piece, path, p, turn);
      const drawn = KitTown.bandBoxOf(holder);
      const want = new Rect2(fp.x + p.pos.x, fp.y + p.pos.y, fp.w, fp.h);
      expect(drawn.position.distanceTo(want.position) < 1e-3 && drawn.end.distanceTo(want.end) < 1e-3, `turned ${turn}, it fills ${rectText(want)}: ${rectText(drawn)}`).toBe(true);
    }
    expect(pack.missingScenes, "the shelter is the kit's own piece").toEqual([]);
  });

  test("lamp lights shine from the lanterns", async () => {
    const h = await host([], 1320);
    const pack = anime(h);
    expect(pack.lamps.length > 3, "the district has lamps").toBe(true);
    for (const lamp of pack.lamps) {
      expect(lamp.at.y > 1.5, `a light up in its lantern, not on the ground: (${lamp.at.x}, ${lamp.at.y}, ${lamp.at.z})`).toBe(true);
    }
  });

  test("a plain floor lies above the lawn", async () => {
    const h = await host();
    const floor = findChild(anime(h).world as Object3D, "Floor_room_workshop") as Mesh | null;
    expect(floor !== null, "the workshop's floor is drawn").toBe(true);
    if (floor === null) {
      return;
    }
    const top = floor.position.y + (floor.geometry as BoxGeometry).parameters.height / 2.0;
    expect(top >= -0.001, `its top at or above the ground's (-0.02), not level with it: ${top.toFixed(3)}`).toBe(true);
  });

  test("the sun casts no shadow when it is only a dim moon", async () => {
    const h = await host([], 1320);
    const pack = anime(h);
    expect(pack.sun?.castShadow, "no moon shadows at night").toBe(false);
    pack.setDaylight(720.0);
    expect(pack.sun?.castShadow, "the sun casts shadows by day").toBe(true);
  });
});
