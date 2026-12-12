// @vitest-environment happy-dom
// Follows city/godot/tests/test_things_to_use.gd, for the 3D styles' half
// of it, in each of the five 3D styles as Godot runs it: the noticeboard,
// plaque, kiosk, steps, low wall, fountain and meadow come from the style's
// kit; a perch has a seat at each sit anchor, and its sitters are drawn on
// them; and a meadow is planted inside its lot, as instances whose bend
// weight (the kit's second UV's x) rises from root to tip; a display's
// text lies on the face it draws and fits it. The pixel-art tests are in
// things_to_use.pixel.test.ts. Without a page that draws, a display's text
// is measured by the rule of thumb in surfaces.ts (Label3D), which the fit
// is then held to.

import { Matrix4, Vector3 } from "three";
import type { Object3D } from "three";
import { expect, test, vi } from "vitest";
import { parse } from "../src/core/args";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Vec2, Xform2, degToRad, posmod } from "../src/core/gd";
import type { NavQuery } from "../src/core/nav_query";
import { meshAabb, surfacesOf, toWorld } from "../src/core/nodes";
import { Main } from "../src/main";
import type { KitTown } from "../src/styles/kit_town";
import type { Pack3D } from "../src/styles/pack_3d";
import { MEADOW_RANGE_M, SURFACE_LIFT_M } from "../src/styles/pack_3d";
import type { Label3D } from "../src/styles/surfaces";
import * as Surfaces from "../src/styles/surfaces";
import { StylePack } from "../src/styles/style_pack";
import { PACKS_3D, assetsOf, bootedStyle, cityModule, districtFeed, districtManifest, standInPage, styleJson } from "./suite";

// Each test here boots a client for every style it takes, one after
// another: more time than a test is given by default, on a busy machine.
vi.setConfig({ testTimeout: 180_000 });

const STYLES = ["lowpoly_tropical", "anime_cel", "solarpunk", "neon_noir", "voxel"];
const DISPLAYS = ["placement:square-noticeboard", "placement:guild-hall-plaque", "placement:library-kiosk"];
const PERCHES = ["placement:library-steps", "placement:park-wall-1", "placement:park-wall-2", "placement:square-fountain"];
// The tram shelters, whose benches are perches too (spec section 1,
// criterion 2): one on each platform.
const SHELTERS = [
  "placement:shelter-square-north-1",
  "placement:shelter-square-north-2",
  "placement:shelter-square-south-1",
  "placement:shelter-avenue-north-1",
  "placement:shelter-avenue-south-1",
];
const MEADOWS = ["placement:park-meadow-1", "placement:park-meadow-2", "placement:park-meadow-3"];
const NEW_KINDS = ["noticeboard", "plaque", "kiosk", "steps", "low-wall", "fountain-rim", "meadow"];

/**
 * main.ts booted on the district with --crowd=0 --as=none --style=`style`
 * and that style's pack shown, without a page (as `bootedMain` in
 * tests/suite.ts boots it for the voxel style).
 */
async function booted(style: string): Promise<Main> {
  const main = new Main(null, standInPage());
  main.options = parse(["--crowd=0", "--as=none", "--style=" + style]);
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

function placementOf(main: Main, id: string): CityGeometry.Placement {
  const found = CityGeometry.placements(main.manifest).find((p) => p.id === id);
  if (found === undefined) {
    throw new Error("no placement " + id);
  }
  return found;
}

/** Anchor `a` of placement `p` in the world: its place (metres) and its facing (degrees). */
function anchorAt(p: CityGeometry.Placement, a: Dict): { at: Vec2; facing: number } {
  const turn = new Xform2(degToRad(p.facing), p.pos);
  return { at: turn.apply(new Vec2(a.at.x / 100, a.at.z / 100)), facing: p.facing + Number(a.facing ?? 0) };
}

function ground(v: Vector3): Vec2 {
  return new Vec2(v.x, v.z);
}

test("every 3d style draws the new kinds from its kit", async () => {
  for (const style of STYLES) {
    const main = await booted(style);
    const pack = main.host.pack as Pack3D;
    for (const kind of NEW_KINDS) {
      expect("box" in pack.resolve("props", kind), `${style}: ${kind} is drawn from its kit, not a placeholder box`).toBe(false);
    }
    expect(pack.missingScenes, `${style}: no kit piece missing`).toEqual([]);
    for (const id of [...DISPLAYS, ...PERCHES, ...MEADOWS]) {
      expect(pack.placementNodes.has(id), `${style}: ${id} is drawn`).toBe(true);
    }
  }
});

test("a perch has a seat at each sit anchor", async () => {
  for (const style of STYLES) {
    const main = await booted(style);
    const pack = main.host.pack as Pack3D;
    for (const id of [...PERCHES, ...SHELTERS]) {
      const p = placementOf(main, id);
      const node = pack.placementNodes.get(id) as Object3D;
      const sits: Dict[] = (StylePack.kinds()[p.kind].anchors as Dict[]).filter((a) => a.type === "sit");
      expect(sits.length, `${style}: ${id} has sit anchors`).toBeGreaterThan(0);
      // The body, then a seat per anchor, in the anchors' order.
      expect(node.children.length, `${style}: ${id} has its body and a seat per sit anchor`).toBe(1 + sits.length);
      for (let k = 0; k < sits.length; k++) {
        const seat = node.children[1 + k];
        const want = anchorAt(p, sits[k]);
        expect(ground(seat.position).distanceTo(want.at), `${style}: ${id}'s seat ${k} is at its anchor`).toBeLessThan(0.005);
        const front = new Vector3(0, 0, -1).applyQuaternion(seat.quaternion);
        const facing = degToRad(want.facing);
        expect(ground(front).dot(new Vec2(Math.sin(facing), -Math.cos(facing))), `${style}: ${id}'s seat ${k} faces its sitter's way`).toBeGreaterThan(0.99);
      }
    }
  }
});

// One perch of each kind, a tram shelter's bench among them.
const PERCH_KINDS = ["placement:library-steps", "placement:park-wall-1", "placement:square-fountain", "placement:shelter-square-south-1"];

// A perch's sitter is drawn on its seat: the core keeps a sitter at the
// middle of the anchor's 25 cm cell, while the seat stands at the anchor
// itself (up to 12 cm away, and on the fountain's diagonals past the seat's
// front edge). Sitting after its last move, moved again while it sits, and
// standing up where the core has it.
test("a perch sitter is drawn on its seat", async () => {
  for (const style of STYLES) {
    const main = await booted(style);
    const pack = main.host.pack as Pack3D;
    const nav = main.nav as NavQuery;
    for (const id of PERCH_KINDS) {
      const p = placementOf(main, id);
      const node = pack.placementNodes.get(id) as Object3D;
      const anchors: Dict[] = StylePack.kinds()[p.kind].anchors;
      let k = 0;
      for (let index = 0; index < anchors.length; index++) {
        if (anchors[index].type !== "sit") {
          continue;
        }
        const seat = node.children[1 + k];
        k += 1;
        const want = anchorAt(p, anchors[index]);
        const core = nav.centre(nav.cellOf(want.at.mul(100)));
        const who = "o:sitter";
        const view: Dict = {
          id: who,
          kind: { type: "Human", tier: "Registered" },
          display_name: "Sitter",
          appearance: { palette: "1", hair: "1" },
          seat: null,
          presence: { headline: "Present" },
          pos: { x: core.x, z: core.y },
          facing: posmod(Math.trunc(want.facing), 360),
          using: null,
        };
        pack.spawn(view, "standing");
        pack.place(who, core, new Vec2());
        view.using = { target: id, capability: "sit", anchor: index };
        pack.updateView(view);
        pack.setPose(who, "sitting");
        const body = pack.nodes.get(who) as Object3D;
        const on = toWorld(seat);
        const origin = ground(new Vector3().setFromMatrixPosition(on));
        const off = ground(body.position).distanceTo(origin);
        expect(off, `${style}: ${id}'s sitter ${index} is drawn on its seat (the core's place is ${core.div(100).distanceTo(origin).toFixed(3)} m off)`).toBeLessThan(0.03);
        const front = ground(new Vector3(0, 0, -1).applyQuaternion(body.quaternion)).normalized();
        const seatFront = ground(new Vector3(0, 0, -1).transformDirection(on)).normalized();
        expect(front.dot(seatFront), `${style}: ${id}'s sitter ${index} faces as its seat`).toBeGreaterThan(0.99);
        pack.place(who, core, new Vec2());
        expect(ground(body.position).distanceTo(origin), `${style}: ${id}'s sitter ${index} stays on its seat as it is placed again`).toBeLessThan(0.03);
        view.using = null;
        pack.updateView(view);
        expect(ground(body.position).distanceTo(core.div(100)), `${style}: ${id}'s sitter ${index} stands up where the core has it`).toBeLessThan(0.001);
        pack.despawn(who);
      }
      expect(k, `${style}: ${id} has a sitter drawn`).toBeGreaterThan(0);
    }
  }
});

// How near two clumps of one meadow may stand: neighbours on the grid,
// each nudged up to 30% of a step toward the other, stay 40% of a step
// apart, and a step is 12 cm or more on the district's lots, so 4.8 cm.
const MEADOW_APART_M = 0.045;

/** How far a kit mesh's bounds reach from its origin across the ground. */
function reachOf(mesh: Object3D): number {
  const box = meshAabb(mesh);
  return Math.hypot(Math.max(Math.abs(box.min.x), Math.abs(box.max.x)), Math.max(Math.abs(box.min.z), Math.abs(box.max.z)));
}

test("a meadow is planted inside its lot with bend weights", async () => {
  for (const style of STYLES) {
    const main = await booted(style);
    const pack = main.host.pack as Pack3D;
    const town = pack.town as KitTown;
    const planted = new Map<string, number>();
    const rootsOf = new Map<string, Vec2[]>();
    const pieces = new Set<string>();
    // Godot's MultiMeshInstance3Ds named for the meadow are multimesh groups
    // here (see KitTown.tiles).
    const chunks: Object3D[] = [];
    pack.world?.traverse((n) => {
      if (n.userData.multimesh === true && n.name.includes("Meadow")) {
        chunks.push(n);
      }
    });
    expect(chunks.length, `${style}: the meadows are drawn`).toBeGreaterThan(0);
    for (const n of chunks) {
      const ids: string[] = n.userData.placementIds;
      const xforms: { elements: number[] }[] = n.userData.instanceXforms;
      const piece = String(n.userData.piece);
      const reach = reachOf(town.meshOf(piece));
      expect(n.userData.rangeEnd, `${style}: a meadow's chunk is drawn only within ${MEADOW_RANGE_M} m`).toBe(MEADOW_RANGE_M);
      pieces.add(piece);
      for (let k = 0; k < ids.length; k++) {
        planted.set(ids[k], (planted.get(ids[k]) ?? 0) + 1);
        const e = xforms[k].elements;
        const at = new Vec2(e[12], e[14]);
        rootsOf.set(ids[k], [...(rootsOf.get(ids[k]) ?? []), at]);
        const lot = CityGeometry.lot(placementOf(main, ids[k]));
        const grown = reach * Math.hypot(e[0], e[1], e[2]);
        expect(lot.grow(-grown + 1e-4).hasPoint(at), `${style}: ${ids[k]}'s clump ${k} stands wholly inside its lot`).toBe(true);
      }
    }
    for (const id of MEADOWS) {
      // A clump every 25 cm or so across the lot.
      const lot = CityGeometry.lot(placementOf(main, id));
      expect(planted.get(id) ?? 0, `${style}: ${id} is planted`).toBeGreaterThanOrEqual(Math.trunc(((lot.w * lot.h) / 0.0625) * 0.9));
      // Spread over it, none piled on another along the lot's edges.
      const roots = rootsOf.get(id) ?? [];
      let closest = Infinity;
      for (let a = 0; a < roots.length; a++) {
        for (let b = a + 1; b < roots.length; b++) {
          closest = Math.min(closest, roots[a].distanceTo(roots[b]));
        }
      }
      expect(closest, `${style}: ${id}'s clumps stand apart`).toBeGreaterThanOrEqual(MEADOW_APART_M);
    }
    expect(pieces.size, `${style}: grass and flower clumps`).toBe(2);
    for (const piece of pieces) {
      let lo = Infinity;
      let hi = -Infinity;
      let root = Infinity;
      let tip = -Infinity;
      for (const surface of surfacesOf(town.meshOf(piece))) {
        const verts = surface.geometry.getAttribute("position");
        // The kit's second UV, as the loader names it.
        const uv2 = surface.geometry.getAttribute("uv1");
        expect(uv2 !== undefined, `${style}: a clump carries its second UV`).toBe(true);
        if (uv2 === undefined) {
          continue;
        }
        for (let v = 0; v < verts.count; v++) {
          const weight = uv2.getX(v);
          lo = Math.min(lo, weight);
          hi = Math.max(hi, weight);
          if (verts.getY(v) < 0.01) {
            root = Math.min(root, weight);
          }
          if (verts.getY(v) > 0.4) {
            tip = Math.max(tip, weight);
          }
        }
      }
      expect(Math.abs(lo) < 0.01 && Math.abs(hi - 1) < 0.01, `${style}: bend weights run 0 to 1 (${lo.toFixed(2)}..${hi.toFixed(2)})`).toBe(true);
      expect(root < 0.01 && tip > 0.99, `${style}: 0 at the roots, 1 at the tips`).toBe(true);
    }
  }
});

/** A display's drawn face: its middle, its outward normal and its size (Godot's Transform3D basis). */
function faceOf(m: Matrix4): { origin: Vector3; out: Vector3; w: number; h: number } {
  const bx = new Vector3();
  const by = new Vector3();
  const bz = new Vector3();
  m.extractBasis(bx, by, bz);
  return { origin: new Vector3().setFromMatrixPosition(m), out: bz.clone().negate(), w: bx.length(), h: by.length() };
}

test("a display mounts its text on the face it draws", async () => {
  for (const style of STYLES) {
    const main = await bootedStyle(style);
    const pack = main.host.pack as Pack3D;
    for (const id of DISPLAYS) {
      const s = pack.surfaces.get(id) as Dict;
      const drawn = pack.displayFace(id);
      expect(drawn !== null, `${style}: ${id}'s piece carries its display node`).toBe(true);
      if (drawn === null) {
        continue;
      }
      const face = faceOf(drawn);
      const t = degToRad(Number(s.facing));
      const normal = new Vec2(Math.sin(t), -Math.cos(t));
      expect(new Vec2(face.out.x, face.out.z).normalized().dot(normal) > 0.99, `${style}: ${id}'s face looks out along its anchor`).toBe(true);
      const at = new Vec2(face.origin.x, face.origin.z);
      expect(at.distanceTo((s.pos as Vec2).div(100.0)) < 0.1, `${style}: ${id}'s face is by its display anchor`).toBe(true);
      const bottom = Number(s.height) / 100.0;
      const top = bottom + Number(s.size.d) / 100.0;
      expect(face.origin.y > bottom && face.origin.y < top, `${style}: ${id}'s face is ${face.origin.y} m up, in its anchor's span`).toBe(true);
      const label = s.node as Label3D;
      expect(new Vec2(label.position.x, label.position.z).distanceTo(at.add(normal.mul(SURFACE_LIFT_M))) < 0.01, `${style}: ${id}'s text is mounted on its face`).toBe(true);
    }
  }
});

test("a displays text fits its face", async () => {
  for (const style of STYLES) {
    const main = await bootedStyle(style);
    const pack = main.host.pack as Pack3D;
    const notices: Dict = pack.surfaces.get("placement:square-noticeboard")?.panel;
    expect(notices.type, `${style}: the noticeboard's panel`).toBe("Notices");
    for (const id of DISPLAYS) {
      const s = pack.surfaces.get(id) as Dict;
      const drawn = pack.displayFace(id);
      if (drawn === null) {
        expect(false, `${style}: ${id} draws its face`).toBe(true);
        continue;
      }
      const face = faceOf(drawn);
      const anchorW = Number(s.size.w) / 100.0;
      const anchorH = Number(s.size.d) / 100.0;
      expect(face.w > anchorW * 0.5 && face.w < anchorW * 1.5 && face.h > anchorH * 0.5 && face.h <= anchorH + 0.01, `${style}: ${id}'s display node carries its drawn face's size (${face.w} x ${face.h})`).toBe(true);
      const own = s.panel;
      for (const [level, panel] of [[Surfaces.NEAR, own], [Surfaces.FAR, own], [Surfaces.NEAR, notices]] as [string, Dict][]) {
        s.panel = panel;
        s.level = level;
        pack.showSurface(id, level);
        const label = s.node as Label3D;
        const size = label.textSize(label.text, label.fontSize).mul(label.pixelSize);
        const wrap = label.width * label.pixelSize;
        expect(wrap <= face.w * 0.9 + 0.001, `${style}: ${id}'s text wraps within its face`).toBe(true);
        expect(size.x <= Math.min(face.w, anchorW) * 0.9 + 0.001 && size.y <= Math.min(face.h, anchorH) * 0.9 + 0.001, `${style}: ${id}'s ${level} text (${panel.type}), ${size.x} x ${size.y} m, fits its face`).toBe(true);
        const bottom = face.origin.y - face.h / 2.0;
        expect(label.position.y - size.y >= bottom - 0.001 && label.position.y <= face.origin.y + face.h / 2.0, `${style}: ${id}'s ${level} text runs on its face`).toBe(true);
        if (s.panel?.sample === true) {
          expect(label.text.includes("Sample"), `${style}: ${id}'s ${level} text says Sample`).toBe(true);
        }
        if (level === Surfaces.NEAR) {
          expect(label.text.startsWith("Sample\n") || s.panel?.sample !== true, `${style}: ${id}'s near text starts Sample`).toBe(true);
        }
      }
      s.panel = own;
    }
  }
});
