// Follows city/godot/core/motion.gd.
//
// Interpolates each walker through one tick. A track is where the walker
// was and the cells it actually crossed last tick (its trail), so movement
// is replayed truthfully one tick behind and a held-up walker stands still.
// `sample(t)` is the point a fraction `t` of the way along, by distance.
// Positions are ground-plane centimetres as Vec2(x, z).
//
// A vehicle's track is the stretch of its line's track its front ran last
// tick (its trail of `along` values), bends and all, so it is replayed
// along the rails rather than across a corner.

import { pointAlong } from "./city_geometry";
import type { Dict } from "./gd";
import { Vec2, clampf } from "./gd";

interface Track {
  points: Vec2[];
  lengths: number[];
  total: number;
}

/** A point given as {x, z} or as a Vec2. */
export function point(p: Dict | Vec2 | null | undefined): Vec2 {
  if (p instanceof Vec2) {
    return p;
  }
  return new Vec2(Number(p?.x ?? 0), Number(p?.z ?? 0));
}

export class Motion {
  static point = point;

  private readonly tracks = new Map<string, Track>();

  setTrack(id: string, pos: Dict | Vec2 | null, trail: readonly (Dict | Vec2)[]): void {
    const pts = [point(pos)];
    for (const p of trail) {
      pts.push(point(p));
    }
    this.setPoints(id, pts);
  }

  /**
   * Sets vehicle `id`'s track: along `track` (its line's track, in cm) from
   * the first `along` of `trail` through each after it, ending exactly at
   * `pos`, where the projection has its front. With fewer than two
   * `along`s it stands at `pos`.
   */
  setVehicleTrack(id: string, track: readonly Vec2[], trail: readonly number[], pos: Dict | Vec2 | null): void {
    if (trail.length < 2 || track.length < 2) {
      this.setTrack(id, pos, []);
      return;
    }
    const pts = [pointAlong(track, Number(trail[0]))];
    const lengths = [0];
    for (let k = 1; k < track.length; k++) {
      lengths.push(lengths[k - 1] + track[k - 1].distanceTo(track[k]));
    }
    for (let k = 1; k < trail.length; k++) {
      const a = Number(trail[k - 1]);
      const b = Number(trail[k]);
      // The bends passed on the way, in the order they are passed.
      const bends: number[] = [];
      for (let i = 1; i < track.length - 1; i++) {
        if (lengths[i] > Math.min(a, b) && lengths[i] < Math.max(a, b)) {
          bends.push(i);
        }
      }
      if (b < a) {
        bends.reverse();
      }
      for (const i of bends) {
        pts.push(track[i]);
      }
      pts.push(pointAlong(track, b));
    }
    pts[pts.length - 1] = point(pos);
    this.setPoints(id, pts);
  }

  private setPoints(id: string, pts: Vec2[]): void {
    const lengths: number[] = [];
    let total = 0;
    for (let k = 1; k < pts.length; k++) {
      const d = pts[k - 1].distanceTo(pts[k]);
      lengths.push(d);
      total += d;
    }
    this.tracks.set(id, { points: pts, lengths, total });
  }

  has(id: string): boolean {
    return this.tracks.has(id);
  }

  clear(id: string): void {
    this.tracks.delete(id);
  }

  /**
   * The ground `id`'s track covers in its tick, in centimetres (0 when
   * still or unknown): someone is shown walking while it is above zero.
   */
  pace(id: string): number {
    return this.tracks.get(id)?.total ?? 0;
  }

  /** {pos, dir} at fraction `t` (0..1) of this tick. */
  sample(id: string, t: number): { pos: Vec2; dir: Vec2 } {
    const tr = this.tracks.get(id);
    if (tr === undefined) {
      return { pos: new Vec2(), dir: new Vec2() };
    }
    const pts = tr.points;
    if (pts.length === 1 || tr.total <= 0) {
      return { pos: pts[0], dir: new Vec2() };
    }
    let target = clampf(t, 0, 1) * tr.total;
    for (let k = 0; k < tr.lengths.length; k++) {
      const seg = tr.lengths[k];
      if (target <= seg || k === tr.lengths.length - 1) {
        const f = seg <= 0 ? 0 : Math.min(target / seg, 1);
        const a = pts[k];
        const b = pts[k + 1];
        return { pos: a.lerp(b, f), dir: b.sub(a).normalized() };
      }
      target -= seg;
    }
    return { pos: pts[pts.length - 1], dir: new Vec2() };
  }
}
