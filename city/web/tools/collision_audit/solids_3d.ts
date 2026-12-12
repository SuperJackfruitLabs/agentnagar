// Follows city/godot/tools/collision_audit/solids_3d.gd.
//
// The collision audit's reading of a 3D pack: every visible mesh node (a
// kit piece's, or each instance of a multimesh), cut to the walking band
// above the ground drawn under it (a bridge's deck on the bridge; a raised
// sidewalk, kerb, platform or quay edge where a style draws one, found by
// raiseGround), flattened, with what its faces enclose, and named by whose
// it is: the placement, seat, building, scenery or nothing (untagged) its
// nearest tagged ancestor says (the tags StylePack sets).
//
// The web pack folds its still meshes into a few batches for drawing and
// keeps the scene it built as it is (core/static_batch.ts): the audit reads
// that scene, as Godot's reads its nodes, and leaves the batches out.
//
// What of a thing counts (the spike's rules, spec §7):
// - trees count at the trunk: their leaf surfaces are dropped, and street
//   trees and palms count only within TRUNK_R of their axis;
// - the great tree keeps its roots; shrubs count whole;
// - an umbrella counts round its pole;
// - soft ground (a meadow's grass) is walked through: a copy drawn wholly
//   inside its lot is no solid, one reaching past it counts.
// People and trams are left out (trams are checked apart).
//
// Godot traces what the pieces enclose with BitMap.opaque_to_polygons; here
// each region of the raster is traced round its outer edge, pixel side by
// pixel side, which keeps the outline within a pixel of the pieces as
// Godot's does.

import { Box3, Matrix4, Vector3 } from "three";
import type { BufferGeometry, Material, Mesh, Object3D } from "three";
import type { Dict } from "../../src/core/gd";
import { Rect2, Vec2 } from "../../src/core/gd";
import type { NavQuery } from "../../src/core/nav_query";
import { isMeshNode, surfacesOf, toWorld } from "../../src/core/nodes";
import type { Pack3D } from "../../src/styles/pack_3d";
import { Solid, Xform2D } from "./solid";

/** The raster enclosed shapes are traced on, in world metres. */
export const PIXEL = 0.025;
/** How far from a tree's axis its trunk counts, in its own scale. */
export const TRUNK_R = 1.0;
/** Kinds that count only near their axis, and how near. */
export const AXIS_R: Readonly<Record<string, number>> = { "street-tree": TRUNK_R, palm: TRUNK_R, umbrella: 0.3 };
/** Kinds whose leaf surfaces are dropped. */
export const LEAFY = ["street-tree", "palm", "great-tree"];
/** What a leaf surface's material is called in the kits. */
export const LEAF_MATERIAL = /leaf|leaves|foliage|frond/;
/** The most raster cells one silhouette is traced on; a larger shape is traced on a coarser raster. */
export const MAX_RASTER = 8_000_000;
/** The tags that name whose a node is, nearest first (StylePack's userData). */
export const TAGS = ["placementId", "placementIds", "building", "scenery", "lampOf", "vehicle", "occupant"];
/** Surfaces this high or higher are no ground a walker stands on: they are in the band, and solid. */
export const GROUND_TOP = 0.25;

interface Triangles {
  verts: Float32Array;
  surface: Int32Array;
  leafy: Uint8Array;
}

interface Shape {
  contours: Vec2[][];
  pieces: Vec2[][];
  pixel: number;
}

interface Copy {
  surfaces: Mesh[];
  xform: Matrix4;
  tagged: { node: Object3D; tag: string };
  node: Object3D;
  instance: number;
}

export class Solids3D {
  static readonly PIXEL = PIXEL;

  /** (mesh, band, rule) -> its shape, shared by every copy. */
  private readonly cache = new Map<string, Shape>();
  /** Mesh -> its triangles. */
  private readonly meshes = new Map<string, Triangles>();
  band = new Vec2(0.25, 1.9);
  /** Placement or seat ID -> its kind. */
  kinds: Record<string, string> = {};
  /** Soft ground's placement ID -> its lot, metres (CollisionAudit.softGround). */
  soft: Map<string, Rect2> = new Map();
  private deck: (p: Vec2) => number = () => 0;
  private bridges: Rect2[] = [];
  /** The grid the ground heights are kept on. */
  nav: NavQuery | null = null;
  /** Per cell: the height of the ground drawn under its centre, metres. */
  ground = new Float32Array(0);
  /** Multimeshes (by name) whose pieces could not be placed, and how many. */
  unplaced: Record<string, number> = {};

  /** Every solid `pack` draws in the band that `wanted(bounds)` says may matter. */
  collect(pack: Pack3D, wanted: (r: Rect2) => boolean): Solid[] {
    const nav = this.nav as NavQuery;
    this.deck = (p: Vec2): number => pack.deckAt(p);
    for (const b of pack.bridges) {
      this.bridges.push(new Rect2(b.a.x, b.a.y, 0, 0).expand(b.b).grow(b.width / 2.0 + 2.0));
    }
    const skip = new Set<Object3D>();
    for (const n of pack.nodes.values()) {
      skip.add(n);
    }
    for (const n of pack.vehicleNodes.values()) {
      skip.add(n);
    }
    for (const extra of [pack.playerMarker(), pack.reticle]) {
      if (extra !== null) {
        skip.add(extra);
      }
    }
    pack.updateMatrixWorld(true);
    // Every copy of every mesh.
    const copies: Copy[] = [];
    const visit = (n: Object3D, shown: boolean): void => {
      for (const child of n.children) {
        // The drawing's own batches stand for what is read below.
        if (child.userData.batch === true) {
          continue;
        }
        const visible = shown && child.visible;
        if (!visible) {
          continue;
        }
        if (child.userData.multimesh === true) {
          const tagged = this.tagged(child, pack, skip);
          if (tagged !== null) {
            const kept: Matrix4[] = child.userData.instanceXforms ?? [];
            const count = Number(child.userData.instanceCount ?? kept.length);
            if (kept.length < count) {
              console.error(`collision audit: ${child.name} keeps no transforms for its ${count} pieces`);
              this.unplaced[child.name] = count;
            } else {
              const at = toWorld(child);
              // The kit piece's own mesh, as Godot's MultiMesh holds it: the
              // drawn copies fold its plain surfaces into one, and lose
              // which were leaves.
              const piece = String(child.userData.piece ?? "");
              const kit = pack.town !== null && piece !== "" ? surfacesOf(pack.town.meshOf(piece)) : [];
              const surfaces = kit.length > 0 ? kit : (child.children.filter((c) => (c as Mesh).isMesh === true) as Mesh[]);
              for (let k = 0; k < count; k++) {
                copies.push({ surfaces, xform: at.clone().multiply(kept[k]), tagged, node: child, instance: k });
              }
            }
          }
          continue;
        }
        if (isMeshNode(child)) {
          const tagged = this.tagged(child, pack, skip);
          const surfaces = surfacesOf(child);
          if (tagged !== null && surfaces.length > 0) {
            copies.push({ surfaces, xform: toWorld(child), tagged, node: child, instance: -1 });
          }
        }
        visit(child, visible);
      }
    };
    visit(pack, pack.visible);
    // The ground drawn under each cell, from everything that is not a
    // placement (placements stand on the ground).
    this.ground = new Float32Array(nav.cols * nav.rows);
    for (const c of copies) {
      if (["placementId", "placementIds", "lampOf"].includes(c.tagged.tag)) {
        continue;
      }
      if (this.box(c).min.y >= GROUND_TOP) {
        continue;
      }
      Solids3D.raiseGround(this.ground, nav, transformed(this.triangles(c.surfaces).verts, c.xform));
    }
    const out: Solid[] = [];
    for (const c of copies) {
      const axis = c.instance >= 0 ? new Vector3().setFromMatrixPosition(c.xform) : new Vector3().setFromMatrixPosition(toWorld(c.tagged.node));
      this.read(c, this.owner(c.tagged, c.node, c.instance), axis, wanted, out);
    }
    return out;
  }

  /** A copy's world box (xform * mesh.get_aabb()). */
  private box(c: Copy): Box3 {
    const box = new Box3();
    for (const s of c.surfaces) {
      s.geometry.computeBoundingBox();
      box.union((s.geometry.boundingBox as Box3).clone().applyMatrix4(c.xform));
    }
    return box;
  }

  /**
   * Raises `heights` (per cell of `grid`, metres) to every surface of the
   * triangle soup `verts` (world metres, x y z) that faces up, lies below
   * GROUND_TOP and covers the cell's centre: a sidewalk, kerb or platform
   * drawn above the street. A face is up as Godot winds a front face
   * (clockwise seen from the front); Three.js winds the other way, so a
   * soup read from a Three.js mesh is given with its corners turned (see
   * `transformed`).
   */
  static raiseGround(heights: Float32Array, grid: NavQuery, verts: Float32Array): void {
    const n = Math.floor(verts.length / 9);
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    for (let t = 0; t < n; t++) {
      a.fromArray(verts, t * 9);
      b.fromArray(verts, t * 9 + 3);
      c.fromArray(verts, t * 9 + 6);
      const top = Math.max(a.y, b.y, c.y);
      if (top >= GROUND_TOP || top <= 0.0) {
        continue;
      }
      const cross = b.clone().sub(a).cross(c.clone().sub(a));
      if (cross.lengthSq() < 1e-12) {
        continue;
      }
      // Plane(a, b, c).normal in Godot: (a - c) x (a - b), normalised.
      const normal = a.clone().sub(c).cross(a.clone().sub(b)).normalize();
      if (normal.y < 0.7) {
        continue;
      }
      const y = (a.y + b.y + c.y) / 3.0;
      const lo = grid.cellOf(new Vec2(Math.min(a.x, b.x, c.x), Math.min(a.z, b.z, c.z)).mul(100.0));
      const hi = grid.cellOf(new Vec2(Math.max(a.x, b.x, c.x), Math.max(a.z, b.z, c.z)).mul(100.0));
      const pa = new Vec2(a.x, a.z);
      const pb = new Vec2(b.x, b.z);
      const pc = new Vec2(c.x, c.z);
      for (let j = Math.max(0, lo.y); j < Math.min(grid.rows, hi.y + 1); j++) {
        for (let i = Math.max(0, lo.x); i < Math.min(grid.cols, hi.x + 1); i++) {
          const k = j * grid.cols + i;
          if (y > heights[k] && inTriangle(grid.centre({ x: i, y: j }).div(100.0), pa, pb, pc)) {
            heights[k] = y;
          }
        }
      }
    }
  }

  /** The ground drawn at `p` (metres): a bridge's deck, or the cell's. */
  private groundAt(p: Vec2, onBridge: boolean): number {
    const nav = this.nav as NavQuery;
    let g = 0.0;
    const c = nav.cellOf(p.mul(100.0));
    if (c.x >= 0 && c.y >= 0 && c.x < nav.cols && c.y < nav.rows) {
      g = this.ground[c.y * nav.cols + c.x];
    }
    return onBridge ? Math.max(g, this.deck(p)) : g;
  }

  /** The lowest and highest ground drawn under world rectangle `r`. */
  private groundUnder(r: Rect2): Vec2 {
    const nav = this.nav as NavQuery;
    const a = nav.cellOf(r.position.mul(100.0));
    const b = nav.cellOf(r.end.mul(100.0));
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = a.y; j <= b.y; j++) {
      for (let i = a.x; i <= b.x; i++) {
        let g = 0.0;
        if (i >= 0 && j >= 0 && i < nav.cols && j < nav.rows) {
          g = this.ground[j * nav.cols + i];
        }
        lo = Math.min(lo, g);
        hi = Math.max(hi, g);
      }
    }
    return new Vec2(lo, hi);
  }

  /**
   * The nearest tagged ancestor of `g` (itself included): {node, tag}; null
   * when it is a person, a vehicle or one of the pack's own markers; tag ""
   * when nothing is tagged.
   */
  private tagged(g: Object3D, pack: Object3D, skip: Set<Object3D>): { node: Object3D; tag: string } | null {
    let n: Object3D | null = g;
    let found: { node: Object3D; tag: string } | null = null;
    while (n !== null && n !== pack) {
      if (skip.has(n)) {
        return null;
      }
      if (found === null) {
        for (const tag of TAGS) {
          if (n.userData[tag] !== undefined) {
            found = { node: n, tag };
            break;
          }
        }
      }
      n = n.parent;
    }
    if (found === null) {
      return { node: g, tag: "" };
    }
    if (found.tag === "vehicle" || found.tag === "occupant") {
      return null;
    }
    return found;
  }

  private owner(tagged: { node: Object3D; tag: string }, g: Object3D, instance: number): Dict {
    const node = tagged.node;
    const path = pathOf(g);
    switch (tagged.tag) {
      case "placementId": {
        const id = String(node.userData.placementId);
        return { kind: this.kinds[id] ?? "placement", placement_id: id };
      }
      case "placementIds": {
        const ids: string[] = node.userData.placementIds;
        if (instance >= 0 && instance < ids.length) {
          return { kind: this.kinds[ids[instance]] ?? "placement", placement_id: ids[instance] };
        }
        return { kind: "untagged", mesh: `${path}#${instance}` };
      }
      case "lampOf": {
        const id = String(node.userData.lampOf);
        return { kind: this.kinds[id] ?? "placement", placement_id: id };
      }
      case "building":
        return { kind: "building", building: String(node.userData.building), mesh: path };
      case "scenery":
        return { kind: "scenery:" + String(node.userData.scenery), mesh: path };
      default:
        return { kind: "untagged", mesh: path + (instance >= 0 ? `#${instance}` : "") };
    }
  }

  /** Adds the solid one copy draws in the band, when it reaches the band and `wanted` its bounds. */
  private read(c: Copy, owner: Dict, axisWorld: Vector3, wanted: (r: Rect2) => boolean, out: Solid[]): void {
    const box = this.box(c);
    const flat = new Rect2(box.min.x, box.min.z, box.max.x - box.min.x, box.max.z - box.min.z);
    let onBridge = false;
    for (const b of this.bridges) {
      if (b.intersects(flat)) {
        onBridge = true;
        break;
      }
    }
    const under = this.groundUnder(flat);
    if (onBridge) {
      under.y = Math.max(under.y, this.deck(flat.position), this.deck(flat.end), this.deck(flat.center()));
    }
    if (box.max.y <= under.x + this.band.x || box.min.y >= under.y + this.band.y) {
      return;
    }
    if (!wanted(flat)) {
      return;
    }
    if (Solids3D.walkedThrough(this.soft, owner, flat)) {
      return;
    }
    const kind = String(owner.kind ?? "");
    const rule = { leafy: LEAFY.includes(kind), axisR: AXIS_R[kind] ?? -1.0 };
    const e = c.xform.elements;
    // Godot's basis columns: x = (e0, e1, e2), y = (e4, e5, e6), z = (e8, e9, e10).
    const level = Math.abs(e[1]) < 1e-4 && Math.abs(e[9]) < 1e-4 && Math.abs(e[4]) < 1e-4 && Math.abs(e[6]) < 1e-4;
    const sx = new Vec2(e[0], e[2]);
    const sz = new Vec2(e[8], e[10]);
    const uniform = Math.abs(sx.length() - sz.length()) < 1e-3 && Math.abs(sx.dot(sz)) < 1e-3 * sx.lengthSquared();
    const solid = new Solid();
    solid.owner = owner;
    let shape: Shape;
    let placed = Xform2D.IDENTITY;
    const tris = this.triangles(c.surfaces);
    if (level && uniform && !onBridge && e[5] > 1e-6 && under.y - under.x < 0.005) {
      // On level ground: the kit piece's own frame, shared by every copy at
      // this height and scale.
      const s = sx.length();
      const lo = (under.x + this.band.x - e[13]) / e[5];
      const hi = (under.x + this.band.y - e[13]) / e[5];
      const toWorldXf = new Xform2D(sx, sz, new Vec2(e[12], e[14]));
      const axis = toWorldXf.inverse().apply(new Vec2(axisWorld.x, axisWorld.z));
      const key = `${c.surfaces.map((m) => m.geometry.uuid).join(",")}|${lo.toFixed(3)}|${hi.toFixed(3)}|${rule.leafy}|${rule.axisR.toFixed(3)}|${axis.x.toFixed(3)},${axis.y.toFixed(3)}|${(PIXEL / s).toFixed(4)}`;
      let cached = this.cache.get(key);
      if (cached === undefined) {
        cached = Solids3D.silhouette(tris.verts, tris.surface, tris.leafy, rule, axis, new Vec2(lo, hi), null, PIXEL / s);
        this.cache.set(key, cached);
      }
      shape = cached;
      placed = toWorldXf;
    } else {
      // Turned out of level, stretched, or across a change in the ground (a
      // kerb, a bridge's deck): read in the world's frame, each triangle
      // over the ground beneath it.
      const verts = transformed(tris.verts, c.xform, false);
      const grounds = new Float32Array(verts.length / 9);
      for (let t = 0; t < grounds.length; t++) {
        const cx = (verts[t * 9] + verts[t * 9 + 3] + verts[t * 9 + 6]) / 3.0;
        const cz = (verts[t * 9 + 2] + verts[t * 9 + 5] + verts[t * 9 + 8]) / 3.0;
        grounds[t] = this.groundAt(new Vec2(cx, cz), onBridge);
      }
      shape = Solids3D.silhouette(verts, tris.surface, tris.leafy, rule, new Vec2(axisWorld.x, axisWorld.z), this.band, grounds, PIXEL);
    }
    if (shape.pieces.length === 0) {
      return;
    }
    solid.contours = shape.contours;
    solid.pieces = shape.pieces;
    solid.pixel = shape.pixel;
    solid.place(placed);
    out.push(solid);
  }

  /**
   * Whether a copy drawn for `owner` over `flat` (its bounds, metres) is
   * soft ground walked through: soft ground's (`soft`, its lots by
   * placement ID), wholly inside its lot.
   */
  static walkedThrough(soft: ReadonlyMap<string, Rect2>, owner: Dict, flat: Rect2): boolean {
    const lot = soft.get(String(owner.placement_id ?? ""));
    if (lot === undefined) {
      return false;
    }
    const g = lot.grow(1e-4);
    return flat.x >= g.x && flat.y >= g.y && flat.endX <= g.endX && flat.endY <= g.endY;
  }

  /** A mesh node's triangles as a flat vertex list, the surface each came from, and which surfaces are leaves. */
  private triangles(surfaces: readonly Mesh[]): Triangles {
    const key = surfaces.map((m) => m.geometry.uuid).join(",");
    const known = this.meshes.get(key);
    if (known !== undefined) {
      return known;
    }
    const verts: number[] = [];
    const surface: number[] = [];
    const leafy = new Uint8Array(surfaces.length);
    surfaces.forEach((m, s) => {
      const material = (Array.isArray(m.material) ? m.material[0] : m.material) as Material | undefined;
      leafy[s] = material !== undefined && LEAF_MATERIAL.test(material.name.toLowerCase()) ? 1 : 0;
      const g: BufferGeometry = m.geometry;
      const pos = g.getAttribute("position");
      if (pos === undefined) {
        return;
      }
      const index = g.getIndex();
      const count = index !== null ? index.count : Math.floor(pos.count / 3) * 3;
      for (let k = 0; k < count; k++) {
        const v = index !== null ? index.getX(k) : k;
        verts.push(pos.getX(v), pos.getY(v), pos.getZ(v));
      }
      const n = verts.length / 9 - surface.length;
      for (let k = 0; k < n; k++) {
        surface.push(s);
      }
    });
    const out = { verts: new Float32Array(verts), surface: new Int32Array(surface), leafy };
    this.meshes.set(key, out);
    return out;
  }

  /**
   * The band slice of a triangle soup: each triangle's part between band.x
   * and band.y (above `grounds[t]` when given), flattened to (x, z), and
   * the outlines of all that they enclose, traced on a raster `pixel`
   * wide. Leaf surfaces are dropped where `rule` says, and triangles
   * farther than rule.axisR from `axis` where it gives one.
   */
  static silhouette(verts: Float32Array, surface: Int32Array, leafy: Uint8Array, rule: { leafy: boolean; axisR: number }, axis: Vec2, band: Vec2, grounds: Float32Array | null, pixel: number): Shape {
    const pieces: Vec2[][] = [];
    const tiny = pixel * pixel * 0.0625;
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    const n = Math.floor(verts.length / 9);
    for (let t = 0; t < n; t++) {
      if (rule.leafy && leafy[surface[t]] === 1) {
        continue;
      }
      a.fromArray(verts, t * 9);
      b.fromArray(verts, t * 9 + 3);
      c.fromArray(verts, t * 9 + 6);
      let lo = band.x;
      let hi = band.y;
      if (grounds !== null) {
        lo += grounds[t];
        hi += grounds[t];
      }
      if (Math.max(a.y, b.y, c.y) <= lo || Math.min(a.y, b.y, c.y) >= hi) {
        continue;
      }
      if (rule.axisR >= 0.0 && new Vec2((a.x + b.x + c.x) / 3.0, (a.z + b.z + c.z) / 3.0).distanceTo(axis) > rule.axisR) {
        continue;
      }
      const pts: Vec2[] = [];
      for (const v of [a, b, c]) {
        if (v.y >= lo && v.y <= hi) {
          pts.push(new Vec2(v.x, v.z));
        }
      }
      for (const [p, q] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const den = q.y - p.y;
        if (den === 0.0) {
          continue;
        }
        for (const level of [lo, hi]) {
          const s = (level - p.y) / den;
          if (s > 0.0 && s < 1.0) {
            pts.push(new Vec2(p.x + (q.x - p.x) * s, p.z + (q.z - p.z) * s));
          }
        }
      }
      if (pts.length === 0) {
        continue;
      }
      const hull = convexHull(pts);
      if (hull.length >= 3 && Math.abs(Solids3D.area(hull)) > tiny) {
        pieces.push(hull);
      } else {
        pieces.push(Solids3D.extremes(pts));
      }
    }
    if (pieces.length === 0) {
      return { contours: [], pieces, pixel };
    }
    return { contours: Solids3D.trace(pieces, pixel), pieces, pixel };
  }

  static area(poly: readonly Vec2[]): number {
    let s = 0.0;
    const n = poly.length;
    for (let k = 0; k < n; k++) {
      s += poly[k].cross(poly[(k + 1) % n]);
    }
    return s / 2.0;
  }

  /** The two points farthest apart (a vertical face seen from above), or the one point. */
  static extremes(pts: readonly Vec2[]): Vec2[] {
    let best = [pts[0]];
    let far = 0.0;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = pts[i].distanceSquaredTo(pts[j]);
        if (d > far) {
          far = d;
          best = [pts[i], pts[j]];
        }
      }
    }
    return best;
  }

  /**
   * The outlines of what `pieces` cover and enclose: drawn on a raster
   * `pixel` wide (polygons filled, segments as unbroken lines), whose outer
   * outlines are traced; holes are not traced, so what the pieces enclose
   * is inside.
   */
  static trace(pieces: readonly Vec2[][], pixel: number): Vec2[][] {
    let box = new Rect2(pieces[0][0].x, pieces[0][0].y, 0, 0);
    for (const piece of pieces) {
      for (const p of piece) {
        box = box.expand(p);
      }
    }
    let px = pixel;
    while ((box.w / px + 5.0) * (box.h / px + 5.0) > MAX_RASTER) {
      px *= 2.0;
    }
    const origin = new Vec2(box.x - px * 2.0, box.y - px * 2.0);
    const w = Math.ceil(box.w / px) + 5;
    const h = Math.ceil(box.h / px) + 5;
    const bits = new Uint8Array(w * h);
    for (const piece of pieces) {
      const local = piece.map((p) => p.sub(origin).div(px));
      if (local.length >= 3) {
        fill(bits, w, h, local);
      }
      for (let k = 0; k < local.length; k++) {
        line(bits, w, h, local[k], local[(k + 1) % local.length]);
      }
    }
    return outlines(bits, w, h).map((poly) => poly.map((p) => origin.add(p.mul(px))));
  }

  /**
   * The drawn tram body's half width and the offset of its middle across
   * its length, from the kit's tram (which runs along its x): what it draws
   * in the band.
   */
  tramHalfWidth(pack: Pack3D): Dict {
    if (pack.town === null) {
      return {};
    }
    const body = pack.town.tram();
    let z0 = Infinity;
    let z1 = -Infinity;
    body.updateMatrixWorld(true);
    const visit = (n: Object3D): void => {
      for (const child of n.children) {
        if (isMeshNode(child)) {
          const surfaces = surfacesOf(child);
          const tris = this.triangles(surfaces);
          const shape = Solids3D.silhouette(transformed(tris.verts, toWorld(child), false), tris.surface, tris.leafy, { leafy: false, axisR: -1.0 }, new Vec2(), this.band, null, PIXEL);
          for (const piece of shape.pieces) {
            for (const p of piece) {
              z0 = Math.min(z0, p.y);
              z1 = Math.max(z1, p.y);
            }
          }
        }
        visit(child);
      }
    };
    visit(body);
    if (z0 > z1) {
      return {};
    }
    return { half_width: (z1 - z0) / 2.0, centre: (z0 + z1) / 2.0 };
  }
}

/**
 * A triangle soup moved by `xform`; with `godotWinding`, each triangle's
 * last two corners swapped, so a face Three.js winds as its front reads as
 * Godot's front does (see raiseGround).
 */
export function transformed(verts: Float32Array, xform: Matrix4, godotWinding = true): Float32Array {
  const out = new Float32Array(verts.length);
  const v = new Vector3();
  for (let k = 0; k < verts.length / 3; k++) {
    v.fromArray(verts, k * 3).applyMatrix4(xform);
    let at = k;
    if (godotWinding) {
      const corner = k % 3;
      at = corner === 1 ? k + 1 : corner === 2 ? k - 1 : k;
    }
    v.toArray(out, at * 3);
  }
  return out;
}

/** A node's path under the pack, by name, for naming untagged geometry. */
function pathOf(n: Object3D): string {
  const parts: string[] = [];
  let at: Object3D | null = n;
  while (at !== null && at.parent !== null && at.userData.styleRoot !== true) {
    parts.unshift(at.name !== "" ? at.name : at.type);
    at = at.parent;
  }
  return parts.join("/");
}

/** Geometry2D.point_is_inside_triangle. */
function inTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const d1 = (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
  const d2 = (p.x - c.x) * (b.y - c.y) - (b.x - c.x) * (p.y - c.y);
  const d3 = (p.x - a.x) * (c.y - a.y) - (c.x - a.x) * (p.y - a.y);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/** Geometry2D.convex_hull, without its closing point. */
function convexHull(points: readonly Vec2[]): Vec2[] {
  const pts = [...points].sort((p, q) => p.x - q.x || p.y - q.y);
  if (pts.length < 3) {
    return pts;
  }
  const cross = (o: Vec2, a: Vec2, b: Vec2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Sets every raster cell whose centre lies in convex polygon `poly` (raster units). */
function fill(bits: Uint8Array, w: number, h: number, poly: readonly Vec2[]): void {
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of poly) {
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  for (let j = Math.max(0, Math.floor(y0 - 0.5) + 1); j < Math.min(h, Math.floor(y1 - 0.5) + 1); j++) {
    const y = j + 0.5;
    let x0 = Infinity;
    let x1 = -Infinity;
    const n = poly.length;
    for (let k = 0; k < n; k++) {
      const a = poly[k];
      const b = poly[(k + 1) % n];
      if ((a.y - y) * (b.y - y) > 0.0 || a.y === b.y) {
        continue;
      }
      const x = a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
    }
    if (x0 <= x1) {
      const i0 = Math.max(0, Math.floor(x0));
      const i1 = Math.min(w - 1, Math.floor(x1));
      for (let i = i0; i <= i1; i++) {
        bits[j * w + i] = 1;
      }
    }
  }
}

/** Sets every raster cell segment a-b crosses, 4-connected so a traced outline has no gaps. */
function line(bits: Uint8Array, w: number, h: number, a: Vec2, b: Vec2): void {
  const set = (x: number, y: number): void => {
    if (x >= 0 && y >= 0 && x < w && y < h) {
      bits[y * w + x] = 1;
    }
  };
  const n = Math.ceil(a.distanceTo(b) * 3.0) + 1;
  let prev = { x: Math.floor(a.x), y: Math.floor(a.y) };
  set(prev.x, prev.y);
  for (let s = 1; s <= n; s++) {
    const p = a.lerp(b, s / n);
    const c = { x: Math.floor(p.x), y: Math.floor(p.y) };
    if (c.x === prev.x && c.y === prev.y) {
      continue;
    }
    if (c.x !== prev.x && c.y !== prev.y) {
      set(c.x, prev.y);
    }
    set(c.x, c.y);
    prev = c;
  }
}

/**
 * The outer outline of each 4-connected region of set cells, along the
 * cells' sides (raster units), straight runs merged: what
 * BitMap.opaque_to_polygons gives, without its holes.
 */
function outlines(bits: Uint8Array, w: number, h: number): Vec2[][] {
  const label = new Int32Array(w * h).fill(-1);
  const out: Vec2[][] = [];
  const at = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && bits[y * w + x] === 1;
  let regions = 0;
  for (let start = 0; start < w * h; start++) {
    if (bits[start] !== 1 || label[start] >= 0) {
      continue;
    }
    // The region, by flood fill.
    const region = regions++;
    const stack = [start];
    label[start] = region;
    while (stack.length > 0) {
      const k = stack.pop() as number;
      const x = k % w;
      const y = Math.floor(k / w);
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ]) {
        if (at(nx, ny) && label[ny * w + nx] < 0) {
          label[ny * w + nx] = region;
          stack.push(ny * w + nx);
        }
      }
    }
    // Its boundary as directed sides, the region on their right (y down):
    // corner -> next corner.
    const inRegion = (x: number, y: number): boolean => at(x, y) && label[y * w + x] === region;
    const next = new Map<number, number[]>();
    const key = (x: number, y: number): number => y * (w + 1) + x;
    const add = (x0: number, y0: number, x1: number, y1: number): void => {
      const list = next.get(key(x0, y0));
      if (list === undefined) {
        next.set(key(x0, y0), [key(x1, y1)]);
      } else {
        list.push(key(x1, y1));
      }
    };
    for (let k = start; k < w * h; k++) {
      if (label[k] !== region) {
        continue;
      }
      const x = k % w;
      const y = Math.floor(k / w);
      if (!inRegion(x, y - 1)) add(x, y, x + 1, y);
      if (!inRegion(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!inRegion(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!inRegion(x - 1, y)) add(x, y + 1, x, y);
    }
    // The outer loop starts at the region's first cell's top-left corner.
    const first = key(start % w, Math.floor(start / w));
    const loop: number[] = [first];
    let cur = first;
    let prevDir = { x: 1, y: 0 };
    for (let guard = 0; guard < 4 * w * h + 4; guard++) {
      const options = next.get(cur) ?? [];
      if (options.length === 0) {
        break;
      }
      let pick = 0;
      if (options.length > 1) {
        // At a corner two cells touch diagonally, turn right first: the
        // outline keeps to the region's outside.
        const cx = cur % (w + 1);
        const cy = Math.floor(cur / (w + 1));
        let best = -Infinity;
        options.forEach((o, i) => {
          const d = { x: (o % (w + 1)) - cx, y: Math.floor(o / (w + 1)) - cy };
          const turn = prevDir.x * d.y - prevDir.y * d.x;
          if (turn > best) {
            best = turn;
            pick = i;
          }
        });
      }
      const nextKey = options.splice(pick, 1)[0];
      prevDir = { x: (nextKey % (w + 1)) - (cur % (w + 1)), y: Math.floor(nextKey / (w + 1)) - Math.floor(cur / (w + 1)) };
      cur = nextKey;
      if (cur === first) {
        break;
      }
      loop.push(cur);
    }
    const pts = loop.map((k) => new Vec2(k % (w + 1), Math.floor(k / (w + 1))));
    // Straight runs merged.
    const merged = pts.filter((p, i) => {
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[(i + 1) % pts.length];
      return (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x) !== 0;
    });
    if (merged.length >= 3) {
      out.push(merged);
    }
  }
  return out;
}
