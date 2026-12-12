// Follows city/godot/styles/lowpoly_tropical/townscape.gd.
//
// The low-poly city around the rooms, assembled from the v2 kit
// (city/tools/styles/lowpoly): whole buildings from façade, corner and roof
// modules laid along each footprint, and the scenery from tiles and blocks.
// Small connective pieces (low walls for the cut-away, the library's main
// roof, road markings, the catenary wire) are batched meshes in the pack's
// palette.

import { Group, Matrix4, Vector3 } from "three";
import type { Object3D } from "three";
import type * as CityGeometry from "../../core/city_geometry";
import type { Dict } from "../../core/gd";
import { Rect2, Vec2, clampf, signf } from "../../core/gd";
import { MeshBatch, material } from "../../core/mesh_batch";
import { batchOwner } from "../../core/static_batch";
import { basisOf, rotY, scaledLocal, xform } from "../../core/xf";
import { KitTown } from "../kit_town";

export const HALL_BAY = 4.0;
export const HALL_H = 5.2;
export const LIB_BAY = 2.0;
export const LIB_H = 8.0;
/**
 * A door bay: the door's opening, clear in the walking band, and a reveal
 * either side its leaves fold into (the kit's DOOR_REVEAL). The door pieces
 * are drawn for a 2 m door, DOOR_BAY wide.
 */
export const DOOR_REVEAL = 0.3;
export const DOOR_BAY = 2.0 + 2.0 * DOOR_REVEAL;
/** Near-façade stand-ins shown while a building is open. */
export const LOW_WALL = 0.6;
export const SIDEWALK = 1.6;
/** How far outside the bridge's deck its parapets' inner faces stand. */
export const PARAPET_CLEAR = 0.01;
/**
 * How far above the style's deck height a bridge piece's own walking
 * surface may stand before it counts as rising from the deck.
 */
export const DECK_TOP = 0.02;

type Bay = { t0: number; t1: number; door: boolean };

export class Townscape extends KitTown {
  // ---- Buildings ----

  wallHeight(b: Dict): number {
    return b.roof === "sawtooth" ? HALL_H : LIB_H;
  }

  /**
   * {root, roof, sides: {side: {full, low, normal}}, centre}. The walls
   * stand outside the rooms, `wall` thick (the building kind's, spec §3):
   * every piece's walking-band slice is fitted into that ring, and each
   * door bay is as wide as its door, its opening clear.
   */
  override building(b: Dict): Dict {
    const hall = String(b.roof) === "sawtooth";
    const fp: Rect2 = b.footprint;
    const wall: number = b.wall ?? 0.25;
    const root = new Group();
    root.name = String(b.id).replaceAll(":", "_");
    const sides: Record<string, { full: Object3D; low: Object3D; normal: Vec2 }> = {};
    for (const s of b.sides as CityGeometry.Side[]) {
      // Each is shown, hidden and drawn on its own (the cut-away).
      const full = batchOwner(new Group());
      full.name = s.side + "_full";
      root.add(full);
      const a = s.a;
      const bb = s.b;
      const length = a.distanceTo(bb);
      const along = bb.sub(a).div(length);
      const normal = s.normal;
      const list: Bay[] = KitTown.bays(
        length,
        s.openings,
        hall ? HALL_BAY : LIB_BAY,
        s.widths.map((w) => w + 2.0 * DOOR_REVEAL),
      );
      for (let k = 0; k < list.length; k++) {
        const bay = list[k];
        const width = bay.t1 - bay.t0;
        let name: string;
        let nominal: number;
        if (hall) {
          nominal = bay.door ? DOOR_BAY : HALL_BAY;
          name = bay.door ? "hall_door_wall" : width < HALL_BAY * 0.75 || k % 3 === 2 ? "hall_wall" : "hall_window_wall";
        } else {
          nominal = bay.door ? DOOR_BAY : LIB_BAY;
          name = bay.door ? "lib_entrance" : "lib_wall_arch";
        }
        this.fitted(full, name, a, along, normal, bay.t0, bay.t1, 0.0, wall, nominal, bay.door ? (hall ? "hall_wall" : "lib_wall_arch") : "");
        if (bay.door) {
          const leaves = hall ? "hall_door_leaves" : "lib_door_leaves";
          this.fitted(full, leaves, a, along, normal, bay.t0, bay.t0 + DOOR_REVEAL, 0.0, wall);
          this.fitted(full, leaves, a, along, normal, bay.t1 - DOOR_REVEAL, bay.t1, 0.0, wall);
        }
        if (!hall) {
          this.column(full, a, along, normal, list, k, wall);
          if (bay.door) {
            for (const t of [bay.t0 - 0.9, bay.t1 + 0.9]) {
              const g = a.add(along.mul(t)).add(normal.mul(wall));
              this.piece(full, "lib_banner", new Vector3(g.x, 7.2, g.y), normal);
            }
          }
        }
      }
      if (hall) {
        // The pier fills the ring's corner square before the side.
        this.fitted(full, "hall_corner", a, along, normal, -wall, 0.0, 0.0, wall);
      }
      const low = new MeshBatch();
      this.lowWall(low, a, bb, normal, s.openings, s.widths, hall, wall);
      const ln = batchOwner(low.build(s.side + "_low"));
      ln.visible = false;
      root.add(ln);
      sides[s.side] = { full, low: ln, normal };
    }
    const roof = batchOwner(new Group());
    roof.name = "roof";
    root.add(roof);
    // The roof covers the walls too.
    if (hall) {
      this.sawtooth(roof, fp.grow(wall));
    } else {
      this.libraryRoof(roof, fp.grow(wall));
    }
    return { root, roof, sides, centre: fp.center() };
  }

  /**
   * The library's column at the start of bay `k` of `list`: in the ring's
   * corner square at the side's start, beside a door's opening where a
   * door bay starts or ends there (never across it), else centred on the
   * joint.
   */
  private column(parent: Object3D, a: Vec2, along: Vec2, normal: Vec2, list: readonly Bay[], k: number, wall: number): void {
    const t = list[k].t0;
    const half = this.bandBox("lib_column").w / 2.0;
    let u = new Vec2(t - half, t + half);
    if (k === 0) {
      u = new Vec2(-wall, 0.0);
    } else if (list[k].door) {
      u = new Vec2(t - 2.0 * half, t);
    } else if (list[k - 1].door) {
      u = new Vec2(t, t + 2.0 * half);
    }
    this.fitted(parent, "lib_column", a, along, normal, u.x, u.y, 0.0, wall);
  }

  /**
   * Sawtooth roof tiles over the whole footprint, ridges running
   * north–south, and a gable closing each tooth at both ends.
   */
  private sawtooth(roof: Object3D, fp: Rect2): void {
    const cols = Math.max(1, Math.round(fp.w / HALL_BAY));
    const rows = Math.max(1, Math.round(fp.h / HALL_BAY));
    const sx = fp.w / (cols * HALL_BAY);
    const sz = fp.h / (rows * HALL_BAY);
    for (let i = 0; i < cols; i++) {
      const x = fp.x + (i + 0.5) * HALL_BAY * sx;
      for (let j = 0; j < rows; j++) {
        const z = fp.y + (j + 0.5) * HALL_BAY * sz;
        this.piece(roof, "hall_sawtooth_bay", new Vector3(x, HALL_H, z), new Vec2(0, -1), new Vector3(sx, 1, sz));
      }
      for (const z of [fp.y + 0.1, fp.endY - 0.1]) {
        this.piece(roof, "hall_sawtooth_gable", new Vector3(x, HALL_H, z), new Vec2(0, -1), new Vector3(sx, 1, 1));
      }
    }
  }

  /**
   * A green-copper hip roof on a stone cornice, and the ribbed dome on its
   * drum rising through it at the south-east.
   */
  protected libraryRoof(roof: Object3D, fp: Rect2): void {
    const bt = new MeshBatch();
    bt.block(new Vector3(fp.x + 0.1, LIB_H - 0.05, fp.y + 0.1), new Vector3(fp.endX - 0.1, LIB_H + 0.15, fp.endY - 0.1), this.mat("sandstone"));
    bt.hipRoof(fp.w - 1.2, fp.h - 1.2, 2.4, new Vector3(fp.center().x, LIB_H + 0.15, fp.center().y), material(this.c("copper"), 0.5, null, 0.25), 0.1);
    roof.add(bt.build("slopes"));
    const r = 4.6;
    this.piece(roof, "lib_dome", new Vector3(fp.endX - r - 1.0, LIB_H - 0.2, fp.endY - r - 1.0));
  }

  /**
   * A low wall along a side in the shell's ring, `wall` thick outside the
   * rooms, with a gap as wide as each door (the cut-away shows it instead
   * of the façade).
   */
  lowWall(bt: MeshBatch, a: Vec2, b: Vec2, normal: Vec2, openings: readonly number[], widths: readonly number[], hall: boolean, wall: number): void {
    const length = a.distanceTo(b);
    const along = b.sub(a).div(length);
    const basis = basisOf(new Vector3(along.x, 0, along.y), new Vector3(0, 1, 0), new Vector3(normal.x, 0, normal.y));
    const cuts = [0.0];
    for (let k = 0; k < openings.length; k++) {
      cuts.push(openings[k] - widths[k] / 2.0);
      cuts.push(openings[k] + widths[k] / 2.0);
    }
    cuts.push(length);
    for (let k = 0; k < cuts.length; k += 2) {
      const t0 = cuts[k];
      const t1 = cuts[k + 1];
      if (t1 - t0 < 0.05) {
        continue;
      }
      const g = a.add(along.mul((t0 + t1) / 2.0)).add(normal.mul(wall / 2.0));
      bt.box(new Vector3(t1 - t0, LOW_WALL, wall), xform(basis, new Vector3(g.x, LOW_WALL / 2.0, g.y)), this.mat(hall ? "brick" : "limewash"));
      bt.box(new Vector3(t1 - t0, 0.08, wall), xform(basis, new Vector3(g.x, LOW_WALL + 0.04, g.y)), this.mat(hall ? "wood" : "sandstone"));
    }
  }

  // ---- Scenery ----

  override ground(rects: readonly Rect2[], _floors: readonly Rect2[] = [], _near: Rect2 = new Rect2()): Object3D {
    const bt = new MeshBatch();
    for (const g of rects) {
      bt.block(new Vector3(g.x, -0.4, g.y), new Vector3(g.endX, -0.02, g.endY), this.mat("grass"));
    }
    return bt.build("Ground", false);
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
        xf.push(xform(new Matrix4().makeScale(sx, 1, sz), new Vector3(rect.x + (i + 0.5) * 4.0 * sx, this.waterY, rect.y + (j + 0.5) * 4.0 * sz)));
      }
    }
    root.add(this.tiles("water_tile", xf, "Surface"));
    // The riverbed, and stone quays along both banks with a coping.
    const bt = new MeshBatch();
    const bed = this.waterY - 2.05;
    bt.block(new Vector3(rect.x, bed, rect.y), new Vector3(rect.endX, this.waterY - 1.05, rect.endY), this.mat("water_deep"));
    for (const x of [rect.x, rect.endX]) {
      const inward = x === rect.x ? 1.0 : -1.0;
      bt.block(new Vector3(x - 0.5 * inward - 0.4, bed, rect.y), new Vector3(x - 0.5 * inward + 0.4, 0.0, rect.endY), this.mat("stone"));
      bt.block(new Vector3(x - 0.5 * inward - 0.55, 0.0, rect.y), new Vector3(x - 0.5 * inward + 0.55, 0.15, rect.endY), this.mat("sandstone"));
    }
    root.add(bt.build("Quays"));
    return root;
  }

  /**
   * Stone arches of about 8 m across the water, a pier at every joint
   * between them; the deck sits a little above the street at both ends.
   * `opts`: the deck's `width` (metres), its `height` (the style's
   * bridge_deck) and the bridge's own room (`deck`, a Rect2). The arches
   * span the part of the line that room covers, stretched across so their
   * parapets stand just outside the deck (spec §7); beyond it, where the
   * line runs on over other ground, the deck carries on as a plain landing,
   * open either side.
   */
  override bridge(a: Vec2, b: Vec2, opts: Dict = {}): Object3D {
    const root = new Group();
    const full = a.distanceTo(b);
    const along = b.sub(a).div(full);
    const half = Number(opts.width ?? 4.0) / 2.0;
    const height = Number(opts.height ?? 0.0);
    let span = new Vec2(0.0, full);
    const deck: Rect2 = opts.deck ?? new Rect2();
    if (deck.hasArea()) {
      const ts = [deck.position, deck.end, new Vec2(deck.x, deck.endY), new Vec2(deck.endX, deck.y)].map((p) => p.sub(a).dot(along));
      span = new Vec2(clampf(Math.min(...ts), 0.0, full), clampf(Math.max(...ts), 0.0, full));
    }
    const length = span.y - span.x;
    const n = Math.max(1, Math.round(length / 8.0));
    const s = length / (n * 8.0);
    const facing = new Vec2(-along.y, along.x);
    const y = -0.9;
    // Whatever rises above the deck, in the pieces' own heights: beside
    // the deck the band is measured from the ground (or water) below, so a
    // parapet's kerb counts too.
    const band = new Vec2(height + DECK_TOP - y, height + 1.9 - y);
    let across = (half + PARAPET_CLEAR) / this.clearHalfWidth("bridge_span", band);
    for (let k = 0; k < n; k++) {
      const mid = a.add(along.mul(span.x + (k + 0.5) * 8.0 * s));
      this.piece(root, "bridge_span", new Vector3(mid.x, y, mid.y), facing, new Vector3(s, 1, across));
    }
    across = (half + PARAPET_CLEAR) / this.clearHalfWidth("bridge_pier", band);
    // Piers stand at the joints between arches, not at the ends, where
    // the deck meets the ground beyond it.
    for (let k = 1; k < n; k++) {
      const joint = a.add(along.mul(span.x + k * 8.0 * s));
      this.piece(root, "bridge_pier", new Vector3(joint.x, y, joint.y), facing, new Vector3(1, 1, across));
    }
    const bt = new MeshBatch();
    const basis = basisOf(new Vector3(along.x, 0, along.y), new Vector3(0, 1, 0), new Vector3(facing.x, 0, facing.y));
    for (const landing of [new Vec2(0.0, span.x), new Vec2(span.y, full)]) {
      if (landing.y - landing.x > 0.05) {
        const mid = a.add(along.mul((landing.x + landing.y) / 2.0));
        bt.box(new Vector3(landing.y - landing.x, height, half * 2.0), xform(basis, new Vector3(mid.x, height / 2.0, mid.y)), this.mat("paving"));
      }
    }
    if (!bt.isEmpty()) {
      root.add(bt.build("Landing"));
    }
    return root;
  }

  override street(points: readonly Vec2[], width: number): Object3D {
    const root = new Group();
    const road: Matrix4[] = [];
    const kerbs: Matrix4[] = [];
    const bt = new MeshBatch();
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
          road.push(xform(scaledLocal(basis, new Vector3(sl, 1, sw)), new Vector3(g.x, 0.0, g.y)));
        }
        for (const sgn of [-1.0, 1.0]) {
          const g = a.add(along.mul((i + 0.5) * 2.0 * sl)).add(side.mul(sgn * (width / 2.0 + 0.17)));
          // The kerb's road side (its local +Z) faces the carriageway.
          const inward = new Vector3(-side.x * sgn, 0, -side.y * sgn);
          const kb = basisOf(new Vector3(0, 1, 0).cross(inward), new Vector3(0, 1, 0), inward);
          kerbs.push(xform(scaledLocal(kb, new Vector3(sl, 1, 1)), new Vector3(g.x, 0.08, g.y)));
        }
      }
      if (width >= 5.0) {
        let t = 1.0;
        while (t < length - 1.0) {
          const g = a.add(along.mul(t + 0.9));
          bt.box(new Vector3(1.8, 0.02, 0.16), xform(basis, new Vector3(g.x, 0.01, g.y)), this.mat("limewash"));
          t += 4.5;
        }
      }
      // Sidewalks: sandstone slabs outside both kerbs, jointed every 1.6 m.
      for (const sgn of [-1.0, 1.0]) {
        const off = sgn * (width / 2.0 + 0.34 + SIDEWALK / 2.0);
        const mid = a.add(b).div(2.0).add(side.mul(off));
        bt.box(new Vector3(length, 0.1, SIDEWALK), xform(basis, new Vector3(mid.x, 0.03, mid.y)), this.mat("paving"));
        let j = 0.8;
        while (j < length) {
          const g = a.add(along.mul(j)).add(side.mul(off));
          bt.box(new Vector3(0.05, 0.1, SIDEWALK), xform(basis, new Vector3(g.x, 0.035, g.y)), this.mat("paving_dark"));
          j += 1.6;
        }
      }
    }
    root.add(this.tiles("street_tile", road, "Road"));
    root.add(this.tiles("street_kerb", kerbs, "Kerbs"));
    if (!bt.isEmpty()) {
      root.add(bt.build("Markings", false));
    }
    return root;
  }

  override tramLine(points: readonly Vec2[]): Object3D {
    const root = new Group();
    const track: Matrix4[] = [];
    const bt = new MeshBatch();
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
        track.push(xform(scaledLocal(basis, new Vector3(s, 1, 1)), new Vector3(g.x, 0.02, g.y)));
      }
      // The catenary wire; its poles are the layout's catenary-pole
      // placements, their arms reaching out over it.
      const mid = a.add(b).div(2.0);
      bt.box(new Vector3(length, 0.03, 0.03), xform(basis, new Vector3(mid.x, 5.7, mid.y)), this.mat("iron"));
    }
    root.add(this.tiles("tram_track", track, "Track"));
    root.add(bt.build("Catenary"));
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
    this.fitTramWidth(this.piece(root, "tram", new Vector3(), new Vec2(0, -1)), "tram");
    return root;
  }

  /**
   * A block's lot of buildings on `rect`, each a house, shop or tower that
   * faces `toward` (the district's heart), fitted to its lot, in a garden
   * wall on the block's edge whose gate faces `street` (the nearest
   * street's nearest point): the block's lot is blocked ground, so what
   * bounds it where people walk is drawn (spec §7).
   */
  override block(rect: Rect2, heightClass: string, seed: string, toward: Vec2 = new Vec2(), street: Vec2 | null = null): Object3D {
    const root = new Group();
    this.lotWall(root, rect, street);
    const d = toward.sub(rect.center());
    const facing = Math.abs(d.x) > Math.abs(d.y) ? new Vec2(signf(d.x), 0) : new Vec2(0, d.y !== 0.0 ? signf(d.y) : 1.0);
    const alongX = facing.x === 0.0;
    if (heightClass === "tower") {
      const lot = rect.grow(-1.0);
      const s = Math.min(lot.w, lot.h) / 11.36;
      const size = clampf(s, 0.8, 1.25);
      this.piece(root, "tower_a", new Vector3(lot.center().x, 0, lot.center().y), facing, new Vector3(size, size, size));
      return root;
    }
    const shop = heightClass === "shop";
    const width = shop ? 4.92 : 6.63;
    const depth = shop ? 8.95 : 9.0;
    const span = alongX ? rect.w : rect.h;
    const n = Math.max(1, Math.round(span / (width + 0.8)));
    for (let k = 0; k < n; k++) {
      const whole = alongX ? new Rect2(rect.x + (span / n) * k, rect.y, span / n, rect.h) : new Rect2(rect.x, rect.y + (span / n) * k, rect.w, span / n);
      const lot = whole.grow(-0.4);
      const lotW = alongX ? lot.w : lot.h;
      const lotD = alongX ? lot.h : lot.w;
      const name = shop ? "shop_a" : KitTown.hash01(seed + String(k)) < 0.5 ? "house_a" : "house_b";
      // Never wider or deeper where people walk than its lot, inside the
      // garden wall.
      const box = this.bandBox(name);
      const sw = Math.min(clampf(lotW / width, 0.7, 1.15), lotW / box.w);
      const sd = Math.min(clampf(lotD / depth, 0.7, 1.15), lotD / box.h);
      const off = new Vector3(box.center().x * sw, 0, box.center().y * sd).applyMatrix4(rotY(KitTown.yawTo(facing)));
      this.piece(root, name, new Vector3(lot.center().x, 0, lot.center().y).sub(off), facing, new Vector3(sw, Math.min(sw, sd), sd));
    }
    return root;
  }
}
