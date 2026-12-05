// Follows city/godot/styles/voxel/townscape.gd.
//
// The voxel city around the rooms, assembled from the v2 voxel kit
// (city/tools/styles/voxel, 10 cm voxels): the yellow sawtooth workshop and
// the orange barrel-vault library from their wall, corner, door and roof
// modules along each footprint (with low twins for the cut-away), and the
// river, bridge, streets, tram, blocks and ground from tiles and pieces.

import { Group, Matrix4, Vector3 } from "three";
import type { Object3D } from "three";
import * as CityGeometry from "../../core/city_geometry";
import type { Dict } from "../../core/gd";
import { Rect2, Vec2, clampf, signf } from "../../core/gd";
import { MeshBatch } from "../../core/mesh_batch";
import { batchOwner } from "../../core/static_batch";
import { at as originAt, basisOf, rotY, scaledLocal, xform } from "../../core/xf";
import { KitTown } from "../kit_town";

/** The workshop's walls and bays, and the library's. */
export const WS_H = 5.0;
export const WS_BAY = 4.0;
export const LIB_H = 6.0;
export const LIB_BAY = 2.0;
/**
 * A door piece (ws_door, lib_entrance) is drawn DOOR_PIECE wide round an
 * opening DOOR_OPENING wide, clear in the walking band; a door's bay is
 * the piece stretched so that opening is as wide as the door.
 */
export const DOOR_PIECE = 4.0;
export const DOOR_OPENING = 2.0;
/** The vault's span; a wider or narrower library stretches it. */
export const VAULT_SPAN = 18.0;
/** How far outside the bridge's deck its parapets' inner faces stand. */
export const PARAPET_CLEAR = 0.01;
/**
 * How far above the deck a span's own surfaces may stand and still be
 * deck: its raised pavements (10 cm) are walked on, as low steps are.
 */
export const DECK_TOP = 0.12;

export interface Module {
  t: number;
  w: number;
  kind: string;
}

function run(out: Module[], a: number, b: number, unit: number, half: number, pattern: readonly string[]): void {
  const span = b - a;
  if (span < 0.05) {
    return;
  }
  const widths: number[] = [];
  let left = span;
  while (left >= unit - 0.01) {
    widths.push(unit);
    left -= unit;
  }
  if (left >= half * 0.5 || widths.length === 0) {
    widths.push(half);
  }
  let total = 0;
  for (const w of widths) {
    total += w;
  }
  const s = span / total;
  let t = a;
  for (let k = 0; k < widths.length; k++) {
    const w = widths[k] * s;
    const kind = widths[k] < unit ? "half" : String(pattern[k % pattern.length]);
    out.push({ t: t + w / 2, w, kind });
    t += w;
  }
}

/**
 * Modules along a side: [{t, w, kind}], `t` the centre's distance from
 * the side's start. A door bay on each opening, its piece's opening as wide
 * as the door (`widths`, metres, one per opening); between them `unit`
 * modules following `pattern`, a `half` where the unit grid breaks, and
 * each run stretched a little to fit exactly.
 */
export function modules(length: number, openings: readonly number[], widths: readonly number[], unit: number, half: number, pattern: readonly string[]): Module[] {
  const out: Module[] = [];
  let cursor = 0;
  const marks: [number, number][] = openings.map((o, k) => [o, (widths[k] * DOOR_PIECE) / DOOR_OPENING]);
  marks.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  for (const o of marks) {
    const d0 = clampf(o[0] - o[1] / 2, cursor, length);
    run(out, cursor, d0, unit, half, pattern);
    const d1 = Math.min(o[0] + o[1] / 2, length);
    out.push({ t: (d0 + d1) / 2, w: d1 - d0, kind: "door" });
    cursor = d1;
  }
  run(out, cursor, length, unit, half, pattern);
  return out;
}

/** [full, low] module names for a bay of `kind`. */
function moduleNames(hall: boolean, kind: string): [string, string] {
  if (hall) {
    switch (kind) {
      case "door":
        return ["ws_door", "ws_door_low"];
      case "half":
        return ["ws_wall_half", "ws_wall_low_half"];
      case "glazed":
        return ["ws_wall_glazed", "ws_wall_low"];
      case "wall":
        return ["ws_wall", "ws_wall_low"];
      default:
        return ["ws_window", "ws_wall_low"];
    }
  }
  switch (kind) {
    case "door":
      return ["lib_entrance", "lib_entrance_low"];
    case "plain":
      return ["lib_wall_plain", "lib_wall_low"];
    default:
      return ["lib_wall", "lib_wall_low"];
  }
}

export class Townscape extends KitTown {
  static modules = modules;

  // ---- Buildings ----

  /**
   * {root, roof, sides: {side: {full, low, normal}}, centre}. The walls
   * stand outside the rooms, `wall` thick (the building kind's, spec §3):
   * every module's walking-band slice is fitted into that ring, the corner
   * piers fill its corner squares, and each door bay's opening is as wide
   * as its door.
   */
  override building(b: Dict): Dict {
    const hall = String(b.roof) === "sawtooth";
    const fp: Rect2 = b.footprint;
    const wall: number = b.wall ?? 0.25;
    const root = new Group();
    root.name = String(b.id).replaceAll(":", "_");
    const sides: Record<string, { full: Object3D; low: Object3D; normal: Vec2 }> = {};
    let signed = false;
    for (const s of b.sides as CityGeometry.Side[]) {
      // Each is shown, hidden and drawn on its own (the cut-away).
      const full = batchOwner(new Group());
      full.name = s.side + "_full";
      const low = batchOwner(new Group());
      low.name = s.side + "_low";
      low.visible = false;
      root.add(full);
      root.add(low);
      const a = s.a;
      const bb = s.b;
      const length = a.distanceTo(bb);
      const along = bb.sub(a).div(length);
      const normal = s.normal;
      const across = s.side === "north" || s.side === "south";
      const pattern = hall ? (across ? ["window", "glazed"] : ["window", "wall"]) : ["plain", "wall"];
      // A door bay keeps in line with the wall bays beside it.
      const plain = hall ? "ws_wall" : "lib_wall_plain";
      for (const m of modules(length, s.openings, s.widths, hall ? WS_BAY : LIB_BAY, 2.0, pattern)) {
        const names = moduleNames(hall, m.kind);
        const nominal = m.kind === "door" ? DOOR_PIECE : m.kind === "half" ? 2.0 : hall ? WS_BAY : LIB_BAY;
        const t0 = m.t - m.w / 2;
        const t1 = m.t + m.w / 2;
        const door = m.kind === "door";
        this.fitted(full, names[0], a, along, normal, t0, t1, 0, wall, nominal, door ? plain : "");
        this.fitted(low, names[1], a, along, normal, t0, t1, 0, wall, nominal, door ? (hall ? "ws_wall_low" : "lib_wall_low") : "");
        if (door && !signed) {
          // One name board a building, over its first door, on the
          // wall's face.
          signed = true;
          const at = a.add(along.mul(m.t)).add(normal.mul(wall));
          this.piece(full, hall ? "ws_sign" : "lib_sign", new Vector3(at.x, hall ? 3.5 : 4.3, at.y), normal);
        }
      }
      // The corner pier at the side's start belongs to this side: it
      // fills the ring's corner square there.
      this.fitted(full, hall ? "ws_corner" : "lib_corner", a, along, normal, -wall, 0, 0, wall);
      this.fitted(low, hall ? "ws_corner_low" : "lib_corner_low", a, along, normal, -wall, 0, 0, wall);
      sides[s.side] = { full, low, normal };
    }
    const roof = batchOwner(new Group());
    roof.name = "roof";
    root.add(roof);
    // The roof covers the walls too.
    if (hall) {
      this.sawtooth(roof, fp.grow(wall));
    } else {
      this.vault(roof, fp.grow(wall));
    }
    return { root, roof, sides, centre: fp.center() };
  }

  /**
   * Sawtooth teeth every 4 m along z, ridges running along x and glazing
   * facing south towards the square's diagonal, as on the sheets; a gable
   * closes each tooth at the west and east ends.
   */
  private sawtooth(roof: Object3D, fp: Rect2): void {
    const cols = Math.max(1, Math.round(fp.w / WS_BAY));
    const rows = Math.max(1, Math.round(fp.h / WS_BAY));
    const sx = fp.w / (cols * WS_BAY);
    const sz = fp.h / (rows * WS_BAY);
    const east = new Vec2(1, 0);
    for (let j = 0; j < rows; j++) {
      const z = fp.y + (j + 0.5) * WS_BAY * sz;
      for (let i = 0; i < cols; i++) {
        // A bay turned east runs its ridge west from its origin.
        this.piece(roof, "ws_roof_bay", new Vector3(fp.x + (i + 1) * WS_BAY * sx, WS_H, z), east, new Vector3(sz, 1, sx));
      }
      this.piece(roof, "ws_gable", new Vector3(fp.x + 0.3, WS_H, z), east, new Vector3(sz, 1, 1));
      this.piece(roof, "ws_gable", new Vector3(fp.endX, WS_H, z), east, new Vector3(sz, 1, 1));
    }
  }

  /**
   * The orange barrel vault along the library's length (z), a white rounded
   * cap at each end and 2 m segments between.
   */
  private vault(roof: Object3D, fp: Rect2): void {
    const cx = fp.center().x;
    const sx = fp.w / VAULT_SPAN;
    this.piece(roof, "lib_vault_end", new Vector3(cx, LIB_H, fp.y), new Vec2(0, -1), new Vector3(sx, 1, 1));
    this.piece(roof, "lib_vault_end", new Vector3(cx, LIB_H, fp.endY), new Vec2(0, 1), new Vector3(sx, 1, 1));
    const inner = fp.h - 8.0;
    const n = Math.max(0, Math.round(inner / 2.0));
    const sz = n > 0 ? inner / (n * 2.0) : 1.0;
    for (let k = 0; k < n; k++) {
      this.piece(roof, "lib_vault", new Vector3(cx, LIB_H, fp.y + 4.0 + (k + 0.5) * 2.0 * sz), new Vec2(0, -1), new Vector3(sx, 1, sz));
    }
  }

  // ---- Scenery ----

  /**
   * Lawn tiles over the land near the district, leaving the rooms (they
   * have floors) open, and a flat lawn beyond, to the horizon.
   */
  override ground(rects: readonly Rect2[], floors: readonly Rect2[], near: Rect2): Object3D {
    const root = new Group();
    root.name = "Ground";
    const xf: Matrix4[] = [];
    const grown = floors.map((f) => f.grow(0.5));
    for (const r of rects) {
      const area = r.intersection(near);
      if (area.w <= 0 || area.h <= 0) {
        continue;
      }
      let z = Math.floor(area.y / 2.0) * 2.0 + 1.0;
      while (z < area.endY) {
        let x = Math.floor(area.x / 2.0) * 2.0 + 1.0;
        while (x < area.endX) {
          const p = new Vec2(x, z);
          if (!grown.some((f) => f.hasPoint(p))) {
            xf.push(originAt(x, -0.02, z));
          }
          x += 2.0;
        }
        z += 2.0;
      }
    }
    root.add(this.tiles("lawn_tile", xf, "Lawn"));
    const bt = new MeshBatch();
    for (const r of rects) {
      for (const part of CityGeometry.subtract(r, near)) {
        bt.block(new Vector3(part.x, -0.5, part.y), new Vector3(part.endX, -0.12, part.endY), this.mat("lawn", 0.95));
      }
    }
    if (!bt.isEmpty()) {
      root.add(bt.build("Far", false));
    }
    return root;
  }

  override water(rect: Rect2): Object3D {
    const root = new Group();
    const xf: Matrix4[] = [];
    const nx = Math.ceil(rect.w / 4.0);
    const nz = Math.ceil(rect.h / 4.0);
    const sx = rect.w / (nx * 4.0);
    const sz = rect.h / (nz * 4.0);
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        xf.push(xform(new Matrix4().makeScale(sx, 1, sz), new Vector3(rect.x + (i + 0.5) * 4.0 * sx, -2.0, rect.y + (j + 0.5) * 4.0 * sz)));
      }
    }
    root.add(this.tiles("water_tile", xf, "Surface"));
    // Stone quays down both banks, their water side facing the river.
    const quays: Matrix4[] = [];
    let z = rect.y;
    while (z < rect.endY - 0.01) {
      quays.push(xform(rotY(KitTown.yawTo(new Vec2(1, 0))), new Vector3(rect.endX, 0, z + 1.0)));
      quays.push(xform(rotY(KitTown.yawTo(new Vec2(-1, 0))), new Vector3(rect.x, 0, z + 1.0)));
      z += 2.0;
    }
    root.add(this.tiles("quay", quays, "Quays", true));
    return root;
  }

  /**
   * Grey stone spans 4 m at a time, a pier every other joint. `opts`: the
   * deck's `width` (metres), its `height` (the style's bridge_deck) and the
   * bridge's own room (`deck`, a Rect2). The spans cover the part of the
   * line that room covers, stretched across so their parapets stand just
   * outside the deck (spec §7); beyond it the line runs on over ground the
   * deck is level with, and needs no span.
   */
  override bridge(a: Vec2, b: Vec2, opts: Dict = {}): Object3D {
    const root = new Group();
    const full = a.distanceTo(b);
    const along = b.sub(a).div(full);
    const half = Number(opts.width ?? 4.0) / 2;
    const height = Number(opts.height ?? 0);
    let span = new Vec2(0, full);
    const deck: Rect2 = opts.deck ?? new Rect2();
    if (deck.hasArea()) {
      const ts = [deck.position, deck.end, new Vec2(deck.x, deck.endY), new Vec2(deck.endX, deck.y)].map((p) => p.sub(a).dot(along));
      span = new Vec2(clampf(Math.min(...ts), 0, full), clampf(Math.max(...ts), 0, full));
    }
    const length = span.y - span.x;
    const n = Math.max(1, Math.round(length / 4.0));
    const s = length / (n * 4.0);
    const facing = new Vec2(-along.y, along.x);
    // The deck's top is the pieces' y = 0; what rises above it in the band
    // is the parapets.
    const across = (half + PARAPET_CLEAR) / this.clearHalfWidth("bridge_span", new Vec2(DECK_TOP, 1.9));
    for (let k = 0; k < n; k++) {
      const mid = a.add(along.mul(span.x + (k + 0.5) * 4.0 * s));
      this.piece(root, "bridge_span", new Vector3(mid.x, height, mid.y), facing, new Vector3(s, 1, across));
    }
    for (let k = 2; k < n - 1; k += 2) {
      const joint = a.add(along.mul(span.x + k * 4.0 * s));
      this.piece(root, "bridge_pier", new Vector3(joint.x, height, joint.y), facing, new Vector3(1, 1, across));
    }
    return root;
  }

  override street(points: readonly Vec2[], width: number): Object3D {
    const root = new Group();
    const plain: Matrix4[] = [];
    const dashed: Matrix4[] = [];
    const kerbs: Matrix4[] = [];
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1];
      const b = points[k];
      const along = b.sub(a).normalized();
      const side = new Vec2(-along.y, along.x);
      const length = a.distanceTo(b);
      const basis = basisOf(new Vector3(along.x, 0, along.y), new Vector3(0, 1, 0), new Vector3(side.x, 0, side.y));
      const nl = Math.max(1, Math.round(length / 2.0));
      const nw = Math.max(1, Math.round(width / 2.0));
      const sl = length / (nl * 2.0);
      const sw = width / (nw * 2.0);
      for (let i = 0; i < nl; i++) {
        for (let j = 0; j < nw; j++) {
          const g = a.add(along.mul((i + 0.5) * 2.0 * sl)).add(side.mul((j + 0.5) * 2.0 * sw - width / 2.0));
          const xf = xform(scaledLocal(basis, new Vector3(sl, 1, sw)), new Vector3(g.x, 0, g.y));
          // The centre line: a dash every other tile on wide streets.
          if (nw >= 3 && j === Math.trunc(nw / 2) && i % 2 === 0) {
            dashed.push(xf);
          } else {
            plain.push(xf);
          }
        }
        for (const sgn of [-1, 1]) {
          const g = a.add(along.mul((i + 0.5) * 2.0 * sl)).add(side.mul(sgn * (width / 2.0 + 0.15)));
          kerbs.push(xform(scaledLocal(basis, new Vector3(sl, 1, 1)), new Vector3(g.x, 0, g.y)));
        }
      }
    }
    root.add(this.tiles("street_tile", plain, "Road"));
    if (dashed.length > 0) {
      root.add(this.tiles("street_dash", dashed, "Dashes"));
    }
    root.add(this.tiles("kerb", kerbs, "Kerbs"));
    return root;
  }

  override tramLine(points: readonly Vec2[]): Object3D {
    const root = new Group();
    const track: Matrix4[] = [];
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1];
      const b = points[k];
      const along = b.sub(a).normalized();
      const side = new Vec2(-along.y, along.x);
      const length = a.distanceTo(b);
      const basis = basisOf(new Vector3(along.x, 0, along.y), new Vector3(0, 1, 0), new Vector3(side.x, 0, side.y));
      const n = Math.max(1, Math.round(length / 2.0));
      const s = length / (n * 2.0);
      for (let i = 0; i < n; i++) {
        const g = a.add(along.mul((i + 0.5) * 2.0 * s));
        track.push(xform(scaledLocal(basis, new Vector3(s, 1, 1)), new Vector3(g.x, 0.01, g.y)));
      }
    }
    root.add(this.tiles("tram_track", track, "Track"));
    return root;
  }

  /**
   * The kit's tram, drawn as wide as the tram kind (250 cm, the width the
   * core keeps clear round it) where people stand beside it.
   */
  override tram(): Object3D {
    const root = new Group();
    root.name = "Tram";
    // The kit's tram runs along its x; the pack turns this node to travel.
    this.fitTramWidth(this.piece(root, "tram", new Vector3(0, 0.1, 0), new Vec2(0, -1)), "tram");
    return root;
  }

  /**
   * A block cut into lots, each holding a house, shop or tower facing
   * `toward` (the district's heart), fitted to its lot and never wider or
   * deeper than it where people walk, in a garden wall on the block's edge
   * whose closed gate faces `street` (the nearest street's nearest point):
   * the block's lot is blocked ground, so what bounds it is drawn (spec §7).
   */
  override block(rect: Rect2, heightClass: string, seed: string, toward: Vec2 = new Vec2(), street: Vec2 | null = null): Object3D {
    const root = new Group();
    this.lotWall(root, rect, street);
    const d = toward.sub(rect.center());
    const facing = Math.abs(d.x) > Math.abs(d.y) ? new Vec2(signf(d.x), 0) : new Vec2(0, d.y !== 0 ? signf(d.y) : 1);
    const alongX = facing.x === 0;
    if (heightClass === "tower") {
      const lot = rect.grow(-0.5);
      const name = KitTown.hash01(seed) < 0.5 ? "tower_a" : "tower_b";
      const size = name === "tower_a" ? 14.0 : 12.8;
      // Square, and never wider than its lot where people walk.
      const box = this.bandBox(name);
      const side = Math.min(lot.w, lot.h);
      const s = Math.min(clampf(side / size, 0.7, 1.1), side / Math.max(box.w, box.h));
      const off = new Vector3(box.center().x * s, 0, box.center().y * s).applyMatrix4(rotY(KitTown.yawTo(facing)));
      this.piece(root, name, new Vector3(lot.center().x, 0, lot.center().y).sub(off), facing, new Vector3(s, s, s));
      return root;
    }
    const shop = heightClass === "shop";
    const width = 6.0;
    const depth = shop ? 6.8 : 6.0;
    const span = alongX ? rect.w : rect.h;
    const n = Math.max(1, Math.round(span / (width + 0.8)));
    for (let k = 0; k < n; k++) {
      const lot = (alongX ? new Rect2(rect.x + (span / n) * k, rect.y, span / n, rect.h) : new Rect2(rect.x, rect.y + (span / n) * k, rect.w, span / n)).grow(-0.4);
      const lotW = alongX ? lot.w : lot.h;
      const lotD = alongX ? lot.h : lot.w;
      const name = shop ? "shop_a" : KitTown.hash01(seed + String(k)) < 0.55 ? "house_a" : "house_b";
      const box = this.bandBox(name);
      const sw = Math.min(clampf(lotW / width, 0.7, 1.2), lotW / box.w);
      const sd = Math.min(clampf(lotD / depth, 0.7, 1.2), lotD / box.h);
      const off = new Vector3(box.center().x * sw, 0, box.center().y * sd).applyMatrix4(rotY(KitTown.yawTo(facing)));
      this.piece(root, name, new Vector3(lot.center().x, 0, lot.center().y).sub(off), facing, new Vector3(sw, Math.min(sw, sd), sd));
    }
    return root;
  }
}
