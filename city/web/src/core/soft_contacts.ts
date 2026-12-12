// Follows city/godot/core/soft_contacts.gd.
//
// Plants that sway (interactions spec section 2): a soft shape's clumps
// part round anyone whose body passes through them. Client-side only:
// nothing in the core depends on it.
//
// Built once from the layout's placements and the catalogue (which
// placements are soft, and where), then given the clumps a pack drew
// there (bind): a spatial hash of them per district, a grid of CELL_M
// cells over the district's soft ground. Each frame (update), for the
// people within REACH_M of the camera only, the clumps their body circle
// overlaps are pushed away from them: a 3D pack's clump (an instance of a
// multimesh) gets the push in its custom data (customDataOf): the push (its
// direction, in the clump's own frame, times its strength), where its
// ease-in starts, and when it came; the sway shader eases it over and
// springs it back from then.
//
// A clump comes to rest within SETTLE_S of its last contact. Updating
// allocates nothing: the hash and the clumps' state are made at bind.
//
// A pixel-art clump (a sprite) plays its three rustle frames instead:
// pushed over while touched, swinging back, then at rest.

import type { InstancedBufferAttribute, Matrix4, Object3D } from "three";
import * as CityGeometry from "./city_geometry";
import type { Dict } from "./gd";
import { Rect2, Vec2, Xform2, clampf, degToRad, lerpf, smoothstep } from "./gd";
import { sway } from "./lit";

/**
 * Contacts are found only for people within this many metres of the
 * camera (spec section 2): of the ground point in the middle of its view
 * (StylePack.swayCentre).
 */
export const REACH_M = 15.0;
/** A person's body circle, metres: legs and hips, where they brush grass. */
export const BODY_RADIUS_M = 0.25;
/**
 * A clump is still again this long after its last contact (spec: "springs
 * back within a second").
 */
export const SETTLE_S = 1.0;
/**
 * The side of a hash cell, metres: about one clump a cell (meadows plant
 * one every 25 cm), so the cells a body circle and a clump's reach span
 * hold little beyond the clumps it touches.
 */
export const CELL_M = 0.25;
/**
 * How a 3D clump moves, as the sway shader draws it (see spring): pushed,
 * it eases over for ATTACK_S (so grass never jumps, even at someone
 * already standing in it as they come within reach), holds for HOLD_S
 * (longer than two frames down to 20 frames a second, so a body looked at
 * every other frame holds it: see update), then springs back, swinging
 * past upright once, decaying at SPRING_DECAY a second at SPRING_RATE
 * radians a second, faded out from SPRING_FADE_S to SPRING_END_S after the
 * push, from when it stands upright: a little inside SETTLE_S, so a
 * frame's rounding never carries it past.
 */
export const ATTACK_S = 0.08;
export const HOLD_S = 0.1;
export const SPRING_DECAY = 4.5;
export const SPRING_RATE = 9.0;
export const SPRING_FADE_S = 0.7;
export const SPRING_END_S = 0.95;
/**
 * A pixel-art clump's rustle: pushed over (frame 1) until this long after
 * its last contact, then swinging back (frame 2) until RUSTLE_BACK_S, then
 * at rest (frame 0).
 */
export const RUSTLE_PUSHED_S = 0.3;
export const RUSTLE_BACK_S = 0.65;
/**
 * The contacts' clock runs from 0 up to this and starts over, so the
 * contact times a shader reads stay exact in 32 bits. Every clump's contact
 * time moves back with it (startOver).
 */
export const CLOCK_WRAP_S = 1024.0;

/** The spring's constants, as the sway shader is written with them. */
export const SPRING = { attack: ATTACK_S, hold: HOLD_S, end: SPRING_END_S, decay: SPRING_DECAY, rate: SPRING_RATE, fade: SPRING_FADE_S };

/**
 * One district's clumps: a grid of CELL_M cells over its soft ground, and
 * the clumps rooted in each, packed cell after cell: `items[start[c]]` to
 * `items[start[c + 1] - 1]`. Its clumps reach at most `reach` from their
 * roots, so a body circle looks in the cells that far round it.
 */
class Grid {
  origin = new Vec2();
  cols = 0;
  rows = 0;
  bounds = new Rect2();
  reach = 0;
  start = new Int32Array(0);
  items = new Int32Array(0);
}

/**
 * How far a clump pushed `age` seconds ago leans, of its push: easing
 * from `start` (0 upright; negative leaning back) to right over (1) by
 * ATTACK_S, held there HOLD_S, then swinging back once past upright, and 0
 * from SPRING_END_S on (and before the push). The sway shader draws the
 * same.
 */
export function spring(age: number, start = 0): number {
  if (age < 0 || age >= SPRING_END_S) {
    return 0;
  }
  if (age < ATTACK_S) {
    return lerpf(start, 1, age / ATTACK_S);
  }
  if (age < ATTACK_S + HOLD_S) {
    return 1;
  }
  const back = age - ATTACK_S - HOLD_S;
  return Math.exp(-SPRING_DECAY * back) * Math.cos(SPRING_RATE * back) * (1 - smoothstep(SPRING_FADE_S, SPRING_END_S, age));
}

/** The rustle frame of a clump pushed `age` seconds ago. */
export function rustleFrame(age: number): number {
  if (age < 0 || age >= RUSTLE_BACK_S) {
    return 0;
  }
  return age < RUSTLE_PUSHED_S ? 1 : 2;
}

export interface SoftSet {
  /** A multimesh (see KitTown.tiles) whose instances carry custom data. */
  multimesh: Object3D;
  /** How far its clumps reach across the ground, metres. */
  reach: number;
}

/**
 * A pixel-art pack's clumps of one meadow (StylePack.softInstances): its
 * sprites, their roots (metres), its placement ID, how far they reach, and
 * how one is shown at a rustle frame.
 */
export interface SpriteSoftSet {
  sprites: readonly unknown[];
  points: readonly Vec2[];
  id: string;
  reach: number;
  rustle: (sprite: unknown, frame: number) => void;
}

export class SoftContacts {
  static readonly REACH_M = REACH_M;
  static readonly BODY_RADIUS_M = BODY_RADIUS_M;
  static readonly SETTLE_S = SETTLE_S;
  static spring = spring;
  static rustleFrame = rustleFrame;

  /** Seconds, for contact times (see CLOCK_WRAP_S); the sway shader's `now`. */
  clock = 0;
  /**
   * Soft placement ID -> its district's index and its soft shapes' bounds
   * (metres), from the layout (fromLayout).
   */
  areas = new Map<string, { district: number; shapes: Rect2[] }>();
  /** The `now` last given to the sway shader. */
  shaderNow = 0;
  /**
   * For tests: while set, the custom data last written to each 3D clump is
   * kept in `written`, by clump.
   */
  recordWrites = false;
  written = new Map<number, [number, number, number, number]>();

  /** Each district's hash of its clumps (see Grid), in the layout's order. */
  private grids: Grid[] = [];
  // Per clump, in bind order: its root (metres), its reach across the
  // ground (metres), how its own frame is turned (the cosine and sine of its
  // yaw, to put a push in it), which of the bound sets it belongs to and its
  // index there, and its district.
  private x: number[] = [];
  private z: number[] = [];
  private reach: number[] = [];
  private cos: number[] = [];
  private sin: number[] = [];
  private set: number[] = [];
  private index: number[] = [];
  private district: number[] = [];
  // Per clump, its last push: strength (0 to 1), the direction it leans (the
  // ground, away from who touched it), the lean its ease-in started from
  // (of its strength; see spring) and when (clock).
  private strength = new Float32Array(0);
  private startLean = new Float32Array(0);
  private dirX = new Float32Array(0);
  private dirZ = new Float32Array(0);
  // (Times in 64 bits, as the clock is: a time rounded to 32 bits can lie
  // after the clock that set it.)
  private touched = new Float64Array(0);
  // Per clump, the frame it was last pushed on: a push is shown once a
  // frame, the hardest.
  private pushedOn = new Int32Array(0);
  private frames = 0;
  /** The bound sets' custom data, one attribute a multimesh. */
  private customs: (InstancedBufferAttribute | null)[] = [];
  /** The clock at the last contact; nothing moves once SETTLE_S has passed. */
  private lastContact = -Infinity;
  /** The bound sets, and for each whether it draws sprites. */
  private sets: readonly (SoftSet | SpriteSoftSet)[] = [];
  private spriteSet: boolean[] = [];
  /**
   * The sprites rustling now (indices of clumps, the first rustlingCount),
   * and the frame each clump shows.
   */
  private rustling = new Int32Array(0);
  private rustlingCount = 0;
  private frameShown = new Uint8Array(0);

  /**
   * The layout's soft ground, from its placements and the catalogue: each
   * placement of a kind with soft shapes, by district. A sized kind with
   * soft shapes and no footprint (a meadow) is soft over its whole lot; any
   * other kind's soft shapes are turned and placed as its footprint is.
   */
  static fromLayout(manifest: Dict, kinds: Readonly<Record<string, Dict>>): SoftContacts {
    const out = new SoftContacts();
    const districts: Dict[] = manifest.city?.districts ?? [];
    for (let d = 0; d < districts.length; d++) {
      const one = { city: { districts: [districts[d]] } };
      for (const p of CityGeometry.placements(one)) {
        const kind: Dict = kinds[p.kind] ?? {};
        const soft: Dict[] = kind.soft ?? [];
        if (soft.length === 0) {
          continue;
        }
        const shapes: Rect2[] = [];
        if ((kind.footprint ?? []).length === 0 && !p.size.isZero()) {
          shapes.push(CityGeometry.lot(p));
        } else {
          shapes.push(...CityGeometry.footprintRects({ footprint: soft }, p));
          for (const s of soft) {
            if ("r" in s) {
              const turn = new Xform2(degToRad(p.facing), p.pos);
              const c = turn.apply(new Vec2(s.x / 100, s.z / 100));
              const r = Number(s.r) / 100;
              shapes.push(new Rect2(c.x - r, c.y - r, r * 2, r * 2));
            }
          }
        }
        if (shapes.length > 0) {
          out.areas.set(p.id, { district: d, shapes });
        }
      }
      out.grids.push(new Grid());
    }
    return out;
  }

  /**
   * Takes the clumps a pack drew on soft ground (StylePack.softInstances):
   * each set a multimesh and how far its clumps reach. Its instances'
   * transforms and placement IDs it carries (`instanceXforms` and
   * `placementIds`), and each is pushed through its custom data. Only
   * clumps of soft placements, rooted in their soft shapes, are kept.
   * Builds each district's hash.
   */
  bind(sets: readonly (SoftSet | SpriteSoftSet)[]): void {
    this.sets = [...sets];
    for (let s = 0; s < sets.length; s++) {
      const set = sets[s];
      if (!("multimesh" in set)) {
        // A pixel-art meadow's clumps, each shown its rustle frame by the set.
        for (let k = 0; k < set.points.length; k++) {
          this.add(s, k, set.id, set.points[k], set.reach, 1, 0);
        }
        this.spriteSet.push(true);
        this.customs.push(null);
        continue;
      }
      this.spriteSet.push(false);
      const node = set.multimesh;
      const xforms: Matrix4[] = node.userData.instanceXforms ?? [];
      const ids: string[] = node.userData.placementIds ?? [];
      for (let k = 0; k < Math.min(xforms.length, ids.length); k++) {
        const e = xforms[k].elements;
        const bx = new Vec2(e[0], e[2]).normalized();
        this.add(s, k, ids[k], new Vec2(e[12], e[14]), sets[s].reach, bx.x, -bx.y);
      }
      this.customs.push((node.userData.custom as InstancedBufferAttribute | undefined) ?? null);
    }
    const n = this.x.length;
    this.rustling = new Int32Array(n);
    this.frameShown = new Uint8Array(n);
    this.strength = new Float32Array(n);
    this.startLean = new Float32Array(n);
    this.dirX = new Float32Array(n);
    this.dirZ = new Float32Array(n);
    this.touched = new Float64Array(n).fill(-Infinity);
    this.pushedOn = new Int32Array(n).fill(-1);
    this.buildGrids();
  }

  private add(s: number, k: number, id: string, at: Vec2, reach: number, cosYaw: number, sinYaw: number): void {
    const area = this.areas.get(id);
    if (area === undefined || !area.shapes.some((r) => r.grow(1e-3).hasPoint(at))) {
      return;
    }
    this.x.push(at.x);
    this.z.push(at.y);
    this.reach.push(reach);
    this.cos.push(cosYaw);
    this.sin.push(sinYaw);
    this.set.push(s);
    this.index.push(k);
    this.district.push(area.district);
  }

  /** Lists each clump in the cell of its district's grid its root stands in. */
  private buildGrids(): void {
    for (const area of this.areas.values()) {
      const g = this.grids[area.district];
      for (const r of area.shapes) {
        g.bounds = g.bounds.w === 0 && g.bounds.h === 0 ? r : g.bounds.merge(r);
      }
    }
    for (const g of this.grids) {
      g.origin = g.bounds.position;
      g.cols = Math.max(1, Math.ceil(g.bounds.w / CELL_M));
      g.rows = Math.max(1, Math.ceil(g.bounds.h / CELL_M));
      g.start = new Int32Array(g.cols * g.rows + 1);
    }
    const cells = new Int32Array(this.x.length);
    for (let i = 0; i < this.x.length; i++) {
      const g = this.grids[this.district[i]];
      g.reach = Math.max(g.reach, this.reach[i]);
      const cx = clampf(Math.floor((this.x[i] - g.origin.x) / CELL_M), 0, g.cols - 1);
      const cz = clampf(Math.floor((this.z[i] - g.origin.y) / CELL_M), 0, g.rows - 1);
      cells[i] = cz * g.cols + cx;
      g.start[cells[i] + 1] += 1;
    }
    for (const g of this.grids) {
      for (let c = 0; c < g.cols * g.rows; c++) {
        g.start[c + 1] += g.start[c];
      }
      g.items = new Int32Array(g.start[g.cols * g.rows]);
      // A body circle's clumps reach into it from outside the soft ground.
      g.bounds = g.bounds.grow(g.reach + BODY_RADIUS_M);
    }
    for (let gIndex = 0; gIndex < this.grids.length; gIndex++) {
      const g = this.grids[gIndex];
      const next = g.start.slice();
      for (let i = 0; i < this.x.length; i++) {
        if (this.district[i] === gIndex) {
          g.items[next[cells[i]]] = i;
          next[cells[i]] += 1;
        }
      }
    }
  }

  instanceCount(): number {
    return this.x.length;
  }

  /** Clump `i`'s root on the ground, metres. */
  instancePoint(i: number): Vec2 {
    return new Vec2(this.x[i], this.z[i]);
  }

  /** How far clump `i` reaches across the ground from its root, metres. */
  reachOf(i: number): number {
    return this.reach[i];
  }

  /**
   * The way clump `i` was last pushed, on the ground (away from whoever
   * touched it).
   */
  pushDirection(i: number): Vec2 {
    return new Vec2(this.dirX[i], this.dirZ[i]);
  }

  /**
   * How far clump `i` is bent now, 0 (upright) to 1 (pushed right over),
   * as the sway shader draws it (its swing back past upright counts as
   * bent too).
   */
  bendOf(i: number): number {
    return Math.abs(this.strength[i] * spring(this.clock - this.touched[i], this.startLean[i]));
  }

  /**
   * How far clump `i` leans now toward `direction` (a unit vector on the
   * ground), of right over: negative leaning away from it.
   */
  signedBendOf(i: number, direction: Vec2): number {
    return this.strength[i] * spring(this.clock - this.touched[i], this.startLean[i]) * this.pushDirection(i).dot(direction);
  }

  /**
   * The custom data SoftContacts gives clump `i`'s instance (the sway
   * shader reads it): (push x, push z) in the clump's own frame, its
   * direction times its strength; the lean its ease-in starts from; and
   * when it came (clock).
   */
  customDataOf(i: number): [number, number, number, number] {
    const dx = this.dirX[i] * this.strength[i];
    const dz = this.dirZ[i] * this.strength[i];
    return [dx * this.cos[i] - dz * this.sin[i], dx * this.sin[i] + dz * this.cos[i], this.startLean[i], this.touched[i]];
  }

  /**
   * One frame: the clock moves on by `delta`, and each of the first `count`
   * of `bodies` (people's drawn ground points, metres) within REACH_M of
   * `centre` (the ground point in the middle of the view, metres) pushes
   * the clumps its body circle overlaps, every other frame (half the bodies
   * on one frame, half on the next; the push holds between).
   */
  update(centre: Vec2, bodies: readonly Vec2[], count: number, delta: number): void {
    this.clock += delta;
    this.frames += 1;
    const wrapped = this.clock >= CLOCK_WRAP_S;
    if (wrapped) {
      this.startOver();
    }
    if (this.x.length === 0) {
      return;
    }
    const reach2 = REACH_M * REACH_M;
    // Each body is looked at every other frame, half of them on each: a
    // clump it pushed holds over (HOLD_S) until it is looked at again.
    for (let b = this.frames % 2; b < count; b += 2) {
      const at = bodies[b];
      if (at.distanceSquaredTo(centre) > reach2) {
        continue;
      }
      for (const g of this.grids) {
        if (g.bounds.hasPoint(at)) {
          this.touch(g, at);
        }
      }
    }
    this.advanceRustles();
    if (wrapped || this.clock - this.lastContact <= SETTLE_S + delta) {
      this.shaderNow = this.clock;
      sway.citySwayNow.value = this.clock;
    }
  }

  /**
   * The clock starts over (CLOCK_WRAP_S): every contact time moves back
   * with it, and every 3D clump ever touched is given its moved time, so
   * one still moving goes on springing back across the wrap. A settled
   * one's push is let go too: the shader's `now` restarts from 0, and a
   * clump left with its old time and push would bend again as that time
   * came round. Rare (every CLOCK_WRAP_S seconds), so it may look at every
   * clump.
   */
  private startOver(): void {
    this.clock -= CLOCK_WRAP_S;
    this.lastContact -= CLOCK_WRAP_S;
    for (let i = 0; i < this.x.length; i++) {
      this.touched[i] -= CLOCK_WRAP_S;
      if (this.spriteSet[this.set[i]] || !Number.isFinite(this.touched[i])) {
        continue;
      }
      if (this.clock - this.touched[i] >= SPRING_END_S) {
        this.strength[i] = 0;
      }
      this.write(i, this.customDataOf(i));
    }
  }

  /** Gives 3D clump `i`'s instance `custom` as its custom data. */
  private write(i: number, custom: [number, number, number, number]): void {
    const attribute = this.customs[this.set[i]];
    if (attribute !== null && attribute !== undefined) {
      // A settled clump's time may be minus infinity: the shader takes any
      // time long past the same way.
      attribute.setXYZW(this.index[i], custom[0], custom[1], custom[2], Number.isFinite(custom[3]) ? custom[3] : -1e6);
      attribute.needsUpdate = true;
    }
    if (this.recordWrites) {
      this.written.set(i, custom);
    }
  }

  /** Pushes the clumps in grid `g` that a body circle at `at` overlaps. */
  private touch(g: Grid, at: Vec2): void {
    const look = BODY_RADIUS_M + g.reach;
    const x0 = Math.max(0, Math.floor((at.x - look - g.origin.x) / CELL_M));
    const x1 = Math.min(g.cols - 1, Math.floor((at.x + look - g.origin.x) / CELL_M));
    const z0 = Math.max(0, Math.floor((at.y - look - g.origin.y) / CELL_M));
    const z1 = Math.min(g.rows - 1, Math.floor((at.y + look - g.origin.y) / CELL_M));
    for (let cz = z0; cz <= z1; cz++) {
      const row = cz * g.cols;
      for (let k = g.start[row + x0]; k < g.start[row + x1 + 1]; k++) {
        const i = g.items[k];
        let dx = this.x[i] - at.x;
        let dz = this.z[i] - at.y;
        const r = BODY_RADIUS_M + this.reach[i];
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) {
          continue;
        }
        const d = Math.sqrt(d2);
        // Pushed hardest close in, and still well over most of the way out.
        const strength = 1 - d2 / (r * r);
        // Where two people brush one clump, the harder push shows: one
        // weaker than this frame's push, or than the clump's lean now, is
        // left be.
        if (this.pushedOn[i] === this.frames && this.strength[i] >= strength) {
          continue;
        }
        const age = this.clock - this.touched[i];
        const held = age >= ATTACK_S && age < ATTACK_S + HOLD_S;
        if (held && this.strength[i] > strength + 1e-4) {
          continue;
        }
        if (d > 1e-4) {
          dx /= d;
          dz /= d;
        } else {
          dx = 0;
          dz = 1;
        }
        const drawn = held ? this.strength[i] : this.strength[i] * spring(age, this.startLean[i]);
        if (Math.abs(drawn) > strength + 1e-4) {
          continue;
        }
        // The lean now, toward the new push and of its strength: the push
        // takes the clump on from there.
        this.push(i, dx, dz, strength, (drawn * (this.dirX[i] * dx + this.dirZ[i] * dz)) / strength);
      }
    }
  }

  /**
   * Records clump `i`'s push toward (dx, dz), of `strength`, while it leans
   * `along` (of that strength) that way now, and shows it. The push takes
   * the clump on from its lean, never with a jump: a clump leaning its way
   * is put that far into its ease-in (its contact time set back); one
   * leaning back eases from there (it keeps an ease-in that started farther
   * back).
   */
  private push(i: number, dx: number, dz: number, strength: number, along: number): void {
    let start = 0;
    let into = 0;
    if (along >= 0) {
      into = ATTACK_S * Math.min(along, 1);
    } else if (this.startLean[i] <= along) {
      start = this.startLean[i];
      into = (ATTACK_S * (along - start)) / (1 - start);
    } else {
      start = Math.max(along, -1);
    }
    this.strength[i] = strength;
    this.startLean[i] = start;
    this.dirX[i] = dx;
    this.dirZ[i] = dz;
    this.touched[i] = this.clock - into;
    this.pushedOn[i] = this.frames;
    this.lastContact = this.clock;
    if (this.spriteSet[this.set[i]]) {
      if (this.frameShown[i] === 0) {
        this.rustling[this.rustlingCount] = i;
        this.rustlingCount += 1;
      }
      this.showFrame(i, 1);
      return;
    }
    const px = dx * strength;
    const pz = dz * strength;
    this.write(i, [px * this.cos[i] - pz * this.sin[i], px * this.sin[i] + pz * this.cos[i], start, this.clock - into]);
  }

  /** Moves each rustling sprite on to the frame its last contact's age gives; one at rest leaves the list. */
  private advanceRustles(): void {
    let k = 0;
    while (k < this.rustlingCount) {
      const i = this.rustling[k];
      const frame = rustleFrame(this.clock - this.touched[i]);
      this.showFrame(i, frame);
      if (frame === 0) {
        this.rustlingCount -= 1;
        this.rustling[k] = this.rustling[this.rustlingCount];
      } else {
        k += 1;
      }
    }
  }

  private showFrame(i: number, frame: number): void {
    if (this.frameShown[i] === frame) {
      return;
    }
    this.frameShown[i] = frame;
    const set = this.sets[this.set[i]] as SpriteSoftSet;
    set.rustle(set.sprites[this.index[i]], frame);
  }
}
