// Follows city/godot/core/fpv_camera.gd.
//
// The first-person camera: at eye height over the avatar, turned by the
// mouse (while captured) or the right stick, pitch clamped to ±80° and yaw
// free; its crosshair resolves to what the act button acts on (see
// Interact). Aboard a tram it sits at the rider's seat instead (`sit`),
// turning with the tram so a look out of a window stays one, and walks
// nowhere.
//
// Godot's Camera3D turns in the order Y, X, Z; the camera here is given the
// same order, so a yaw and a pitch mean the same view in both clients.

import { PerspectiveCamera, Vector3 } from "three";
import type { Rect2 } from "./gd";
import { Vec2, clampf, degToRad, fposmod, radToDeg } from "./gd";

export const EYE_HEIGHT = 1.6;
/** Eye height over the floor for someone seated. */
export const SEATED_EYE = 1.2;
export const PITCH_LIMIT = 80.0;
/** Degrees per pixel of mouse motion. */
export const MOUSE_SENSITIVITY = 0.15;
/**
 * How near the crosshair's ground point must fall to an anchor on the
 * floor (a seat, a perch's place) to pick it.
 */
export const ANCHOR_PICK = 0.8;
/** How near the line of sight a person must stand to be looked at. */
export const PERSON_PICK = 0.5;
/** How far the crosshair reaches. */
export const REACH = 40.0;

/** Godot's AABB: a corner and a size, in metres. */
export interface Aabb {
  position: Vector3;
  size: Vector3;
}

export function aabb(position: Vector3, size: Vector3): Aabb {
  return { position, size };
}

/**
 * Where the ray from `origin` along `dir` meets `box`, as Godot's
 * AABB.intersects_ray: the point of entry, the origin itself when it
 * starts inside, or null when it misses.
 */
export function intersectsRay(box: Aabb, origin: Vector3, dir: Vector3): Vector3 | null {
  let tmin = -1e20;
  let tmax = 1e20;
  const from = [origin.x, origin.y, origin.z];
  const d = [dir.x, dir.y, dir.z];
  const lo = [box.position.x, box.position.y, box.position.z];
  const hi = [box.position.x + box.size.x, box.position.y + box.size.y, box.position.z + box.size.z];
  for (let i = 0; i < 3; i++) {
    if (d[i] === 0) {
      if (from[i] < lo[i] || from[i] > hi[i]) {
        return null;
      }
    } else {
      let t1 = (lo[i] - from[i]) / d[i];
      let t2 = (hi[i] - from[i]) / d[i];
      if (t1 > t2) {
        [t1, t2] = [t2, t1];
      }
      if (t1 >= tmin) {
        tmin = t1;
      }
      if (t2 < tmax) {
        if (t2 < 0) {
          return null;
        }
        tmax = t2;
      }
      if (tmin > tmax) {
        return null;
      }
    }
  }
  if (tmin < 0) {
    return origin.clone();
  }
  return origin.clone().addScaledVector(dir, tmin);
}

/** What `aim` may rest on: a spot on the floor, or boxes standing in the way. */
export interface AimEntry {
  id: string;
  pos?: Vec2;
  boxes?: Aabb[];
}

export interface AimHit {
  kind: string;
  id: string;
  point: Vec2;
  index?: number;
  inside?: string;
}

export class FpvCamera extends PerspectiveCamera {
  static readonly EYE_HEIGHT = EYE_HEIGHT;
  static readonly SEATED_EYE = SEATED_EYE;
  static readonly PITCH_LIMIT = PITCH_LIMIT;
  static readonly MOUSE_SENSITIVITY = MOUSE_SENSITIVITY;
  static readonly ANCHOR_PICK = ANCHOR_PICK;
  static readonly PERSON_PICK = PERSON_PICK;
  static readonly REACH = REACH;

  yaw = 0.0;
  pitch = 0.0;
  /** Whether the mouse is captured (Esc releases it). */
  captured = false;
  /**
   * Whether the eye sits at a seat aboard a vehicle (see `sit`), rather
   * than standing over the avatar on the ground.
   */
  seated = false;
  /** The heading of the vehicle sat in, as of the last `sit`. */
  private seatHeading = 0.0;
  /** The player's mouse look sensitivity, a multiple of MOUSE_SENSITIVITY. */
  lookScale = 1.0;
  /** Whether moving the mouse up looks down (invert look Y). */
  invertY = false;

  constructor() {
    super(70.0, 16 / 9, 0.05, 600.0);
    this.name = "FpvCamera";
    this.rotation.order = "YXZ";
    this.apply();
  }

  /** Stands the eye over ground position `p` (metres). */
  follow(p: Vec2): void {
    this.seated = false;
    this.position.set(p.x, EYE_HEIGHT, p.y);
  }

  /**
   * Seat mode: puts the eye at `eye` (metres, already at eye height) aboard
   * a vehicle heading `headingDeg` (clockwise from north). While seated
   * the view turns as the vehicle does, so where the rider looks stays the
   * same way from the seat; the mouse and the stick still look around.
   */
  sit(eye: Vector3, headingDeg: number): void {
    if (this.seated) {
      const turn = fposmod(headingDeg - this.seatHeading + 180.0, 360.0) - 180.0;
      if (turn !== 0.0) {
        this.look(-turn, 0.0);
      }
    }
    this.seated = true;
    this.seatHeading = headingDeg;
    this.position.copy(eye);
  }

  /** The yaw that looks along ground direction `dir` (x east, y south). */
  static yawAlong(dir: Vec2): number {
    return radToDeg(Math.atan2(-dir.x, -dir.y));
  }

  /** Turns the view by the given degrees (positive yaw turns left, positive pitch looks up). */
  look(dYaw: number, dPitch: number): void {
    this.yaw = fposmod(this.yaw + dYaw + 180.0, 360.0) - 180.0;
    this.pitch = clampf(this.pitch + dPitch, -PITCH_LIMIT, PITCH_LIMIT);
    this.apply();
  }

  private apply(): void {
    this.rotation.set(degToRad(this.pitch), degToRad(this.yaw), 0);
  }

  /** The way the view faces, flat on the ground, as a unit vector (x, z). */
  forward(): Vec2 {
    const r = degToRad(this.yaw);
    return new Vec2(-Math.sin(r), -Math.cos(r));
  }

  /** The line of sight, as Basis.from_euler(pitch, yaw) * FORWARD. */
  sight(): Vector3 {
    const p = degToRad(this.pitch);
    const y = degToRad(this.yaw);
    return new Vector3(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
  }

  /** Mouse motion by `relative` pixels: turns the view while the mouse is captured. */
  handle(relative: Vec2): void {
    if (!this.captured) {
      return;
    }
    const turn = relative.mul(MOUSE_SENSITIVITY * this.lookScale);
    this.look(-turn.x, this.invertY ? turn.y : -turn.y);
  }

  /**
   * What the crosshair rests on: {kind: "anchor" | "building" | "person" |
   * "ground" | "none", id, point}; an anchor's also has `index`, its
   * entry's place in `anchors`. `anchors` are {id, pos}, a spot on the
   * floor, picked when the crosshair's ground point falls within
   * ANCHOR_PICK of it, or {id, boxes}, picked where the line of sight meets
   * one of its boxes; `people` are {id, pos}; `buildings` are {id,
   * footprint, height?}. The nearest along the view wins. From inside a
   * building the view reaches no further than its walls: ground beyond
   * them is aimed at where the wall stands, and ground carries `inside`,
   * the building's ID.
   */
  aim(anchors: readonly AimEntry[], buildings: readonly { id: string; footprint: Rect2; height?: number }[], people: readonly { id: string; pos: Vec2 }[] = []): AimHit {
    const origin = this.position.clone();
    const dir = this.sight();
    let best: AimHit = { kind: "none", id: "", point: new Vec2() };
    let bestT = REACH;
    const eye = new Vec2(origin.x, origin.z);
    let inside = "";
    let wallsT = REACH;
    for (const b of buildings) {
      const fp = b.footprint;
      if (fp.hasPoint(eye)) {
        inside = b.id;
        wallsT = Math.min(wallsT, FpvCamera.exitT(fp, origin, dir));
      }
    }
    if (dir.y < -0.0001) {
      const t = Math.min(-origin.y / dir.y, wallsT);
      if (t < bestT) {
        const g = origin.clone().addScaledVector(dir, t);
        const point = new Vec2(g.x, g.z);
        best = { kind: "ground", id: "", point };
        if (inside !== "") {
          best.inside = inside;
        }
        bestT = t;
        let nearest = ANCHOR_PICK;
        for (let k = 0; k < anchors.length; k++) {
          const a = anchors[k];
          if (a.pos === undefined) {
            continue;
          }
          const d = point.distanceTo(a.pos);
          if (d < nearest) {
            nearest = d;
            best = { kind: "anchor", id: a.id, point: a.pos, index: k };
          }
        }
      }
    }
    bestT = Math.min(bestT, wallsT);
    for (const b of buildings) {
      const fp = b.footprint;
      // From inside a building its walls are all around: aim at the seats
      // and floor within.
      if (fp.hasPoint(eye)) {
        continue;
      }
      const box = aabb(new Vector3(fp.x, 0, fp.y), new Vector3(fp.w, b.height ?? 6.0, fp.h));
      const hit = intersectsRay(box, origin, dir);
      if (hit !== null) {
        const t = hit.clone().sub(origin).length();
        if (t < bestT) {
          bestT = t;
          best = { kind: "building", id: b.id, point: new Vec2(hit.x, hit.z) };
        }
      }
    }
    // Things standing in the way: the nearest box the line of sight meets.
    for (let k = 0; k < anchors.length; k++) {
      for (const box of anchors[k].boxes ?? []) {
        const hit = intersectsRay(box, origin, dir);
        if (hit === null) {
          continue;
        }
        const t = hit.clone().sub(origin).length();
        if (t < bestT) {
          bestT = t;
          best = { kind: "anchor", id: anchors[k].id, point: new Vec2(hit.x, hit.z), index: k };
        }
      }
    }
    // People: whoever stands nearest the line of sight, within a body's
    // width of it, at chest height.
    for (const person of people) {
      const p = person.pos;
      const chest = new Vector3(p.x, 1.2, p.y);
      const t = chest.clone().sub(origin).dot(dir);
      if (t <= 0.0 || t >= bestT) {
        continue;
      }
      const miss = origin.clone().addScaledVector(dir, t).distanceTo(chest);
      if (miss < PERSON_PICK * Math.max(1.0, t / 8.0)) {
        bestT = t;
        best = { kind: "person", id: person.id, point: p };
      }
    }
    return best;
  }

  /**
   * How far along the ray from `origin` (inside footprint `fp`) along `dir`
   * it leaves the footprint, seen from above.
   */
  static exitT(fp: Rect2, origin: Vector3, dir: Vector3): number {
    let t = Infinity;
    if (dir.x > 0.0) {
      t = Math.min(t, (fp.endX - origin.x) / dir.x);
    } else if (dir.x < 0.0) {
      t = Math.min(t, (fp.x - origin.x) / dir.x);
    }
    if (dir.z > 0.0) {
      t = Math.min(t, (fp.endY - origin.z) / dir.z);
    } else if (dir.z < 0.0) {
      t = Math.min(t, (fp.y - origin.z) / dir.z);
    }
    return t;
  }
}
