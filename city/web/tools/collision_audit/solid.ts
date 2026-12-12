// Follows city/godot/tools/collision_audit/solid.gd.
//
// One drawn solid, as the collision audit sees it: what a style draws for
// one thing, cut to the walking band and seen from above, and whose it is.
//
// The shape is kept in the frame it was measured in (a kit piece's own,
// shared by every copy of it, or the world's) with the transform to the
// world, so a thousand trees share one measurement:
// - `pieces` are the exact band slices: each triangle's part between the
//   band's heights, flattened (a convex polygon, or a segment where the
//   face is vertical);
// - `contours` are the outlines of what the pieces enclose (a wall's two
//   faces and its ends enclose the wall), traced on a raster `pixel` wide,
//   so they reach up to a pixel past the pieces.
// Distances come from the pieces, which are exact; the contours only say
// what lies inside.

import type { Dict } from "../../src/core/gd";
import { Rect2, Vec2, closestPointToSegment } from "../../src/core/gd";

/** Godot's Transform2D: two axes and an origin. */
export class Xform2D {
  constructor(
    readonly x: Vec2 = new Vec2(1, 0),
    readonly y: Vec2 = new Vec2(0, 1),
    readonly origin: Vec2 = new Vec2(0, 0),
  ) {}

  static readonly IDENTITY = new Xform2D();

  /** A turn by `angle` radians and a move, as Transform2D(rotation, origin). */
  static turned(angle: number, origin: Vec2): Xform2D {
    return new Xform2D(new Vec2(Math.cos(angle), Math.sin(angle)), new Vec2(-Math.sin(angle), Math.cos(angle)), origin);
  }

  apply(p: Vec2): Vec2 {
    return new Vec2(this.x.x * p.x + this.y.x * p.y + this.origin.x, this.x.y * p.x + this.y.y * p.y + this.origin.y);
  }

  applyAll(ps: readonly Vec2[]): Vec2[] {
    return ps.map((p) => this.apply(p));
  }

  inverse(): Xform2D {
    const det = this.x.x * this.y.y - this.y.x * this.x.y;
    const ix = new Vec2(this.y.y / det, -this.x.y / det);
    const iy = new Vec2(-this.y.x / det, this.x.x / det);
    const o = this.origin;
    return new Xform2D(ix, iy, new Vec2(-(ix.x * o.x + iy.x * o.y), -(ix.y * o.x + iy.y * o.y)));
  }
}

/** Geometry2D.is_point_in_polygon: even and odd crossings. */
export function pointInPolygon(q: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Pieces this close (metres) count as touched: the point is on the solid. */
export const TOUCH = 0.01;

export class Solid {
  /**
   * Whose solid this is: {kind, placement_id} for a placement or seat,
   * {kind: "building", building, mesh} for a building's shell, {kind:
   * "scenery:<kind>", mesh} for scenery, {kind: "untagged", mesh}.
   */
  owner: Dict = {};
  contours: Vec2[][] = [];
  pieces: Vec2[][] = [];
  /** Discs among the pieces: (x, z, radius). */
  discs: [number, number, number][] = [];
  toWorld = Xform2D.IDENTITY;
  toLocal = Xform2D.IDENTITY;
  /** World metres per unit of the local frame. */
  scale = 1.0;
  /** The raster's pixel, in local units. */
  pixel = 0.01;
  /** The world rectangle the shape lies in. */
  bounds = new Rect2();

  /**
   * Distance, in metres, from world point `p` to the solid: zero or less
   * when `p` is on or inside it (minus how far the outside is), more than
   * zero outside it, and Infinity when farther than `reach`.
   */
  probe(p: Vec2, reach: number): number {
    const q = this.toLocal.apply(p);
    let inside = false;
    let toContour = Infinity;
    for (const c of this.contours) {
      if (pointInPolygon(q, c)) {
        inside = true;
      }
      toContour = Math.min(toContour, Solid.edgeDistance(q, c));
    }
    for (const disc of this.discs) {
      const off = q.distanceTo(new Vec2(disc[0], disc[1])) - disc[2];
      if (off < 0.0) {
        inside = true;
      }
      toContour = Math.min(toContour, Math.abs(off));
    }
    // Well inside the traced outline, or well clear of it: the outline is
    // within a pixel and a half of the pieces, so it decides alone.
    const loose = this.pixel * 2.0;
    if (inside && toContour > loose) {
      return -toContour * this.scale;
    }
    if (!inside && toContour > reach / this.scale + loose) {
      return Infinity;
    }
    const gap = this.gap(q);
    if (gap <= TOUCH / this.scale) {
      return inside ? -toContour * this.scale : 0.0;
    }
    // Inside the outline but near a piece: the strip the tracing adds
    // outside the pieces is under a pixel and a half wide, so a point
    // farther in than that from the outline is between pieces (enclosed).
    if (inside && toContour > this.pixel * 1.5) {
      return -toContour * this.scale;
    }
    return gap * this.scale;
  }

  private gap(q: Vec2): number {
    let best = Infinity;
    for (const piece of this.pieces) {
      let d = 0.0;
      if (piece.length === 1) {
        d = q.distanceTo(piece[0]);
      } else if (piece.length === 2) {
        d = q.distanceTo(closestPointToSegment(q, piece[0], piece[1]));
      } else {
        if (pointInPolygon(q, piece)) {
          return 0.0;
        }
        d = Solid.edgeDistance(q, piece);
      }
      best = Math.min(best, d);
    }
    for (const disc of this.discs) {
      best = Math.min(best, Math.max(0.0, q.distanceTo(new Vec2(disc[0], disc[1])) - disc[2]));
      if (best === 0.0) {
        return 0.0;
      }
    }
    return best;
  }

  static edgeDistance(q: Vec2, poly: readonly Vec2[]): number {
    let best = Infinity;
    const n = poly.length;
    for (let k = 0; k < n; k++) {
      best = Math.min(best, q.distanceTo(closestPointToSegment(q, poly[k], poly[(k + 1) % n])));
    }
    return best;
  }

  /**
   * Places the solid in the world with `xform` (local to world, a turn,
   * uniform scale and move on the ground plane), and bounds it.
   */
  place(xform: Xform2D): void {
    this.toWorld = xform;
    this.toLocal = xform.inverse();
    this.scale = xform.x.length();
    let box = new Rect2();
    let first = true;
    for (const c of this.contours) {
      for (const p of xform.applyAll(c)) {
        box = first ? new Rect2(p.x, p.y, 0, 0) : box.expand(p);
        first = false;
      }
    }
    for (const disc of this.discs) {
      const c = xform.apply(new Vec2(disc[0], disc[1]));
      const r = disc[2] * this.scale;
      const d = new Rect2(c.x - r, c.y - r, r * 2.0, r * 2.0);
      box = first ? d : box.merge(d);
      first = false;
    }
    this.bounds = box;
  }

  /**
   * The world points of the exact pieces (and each disc's extreme points on
   * eight bearings), for measuring a kind's silhouette.
   */
  worldPoints(): Vec2[] {
    const out: Vec2[] = [];
    for (const piece of this.pieces) {
      out.push(...this.toWorld.applyAll(piece));
    }
    for (const disc of this.discs) {
      for (let k = 0; k < 8; k++) {
        const a = (Math.PI * 2 * k) / 8.0;
        // Out to the circumscribed octagon, so the disc's whole circle lies
        // inside what is measured.
        const r = disc[2] / Math.cos(Math.PI / 8.0);
        out.push(this.toWorld.apply(new Vec2(disc[0] + Math.cos(a) * r, disc[1] + Math.sin(a) * r)));
      }
    }
    return out;
  }
}
