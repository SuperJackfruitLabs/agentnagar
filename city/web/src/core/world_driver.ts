// Follows city/godot/core/world_driver.gd.
//
// Owns the city world and steps it in real time: one tick per second at 1x,
// faster at 2x, 4x or 8x. Hands the viewer's projection to its listeners
// after every tick.

import type { CityModule } from "./city_world";
import { CityWorld } from "./city_world";
import type { Dict } from "./gd";

export const SPEEDS = [1, 2, 4, 8];

/**
 * Frames shorter than this share of a tick land a tick over several of
 * them (walkers hold for those frames); longer ones land it at once, since
 * holding would stutter them and a whole tick then fits a frame's budget.
 */
export const STAGE_BELOW = 0.005;

function parseDict(json: string): Dict | null {
  try {
    const v: unknown = JSON.parse(json);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Dict) : null;
  } catch {
    return null;
  }
}

export class WorldDriver {
  static readonly SPEEDS = SPEEDS;

  world: CityWorld | null = null;
  viewer = "public";
  operator = false;
  speed = 1;
  paused = false;
  /** How far through the current tick we are, 0 to 1; motion uses it. */
  tickTime = 0;
  /** Whether a projection being handed on was stepped a frame ago. */
  staged = false;
  /** Called with the viewer's projection after every tick. */
  readonly projected: ((p: Dict) => void)[] = [];
  /** Called just before each tick is stepped: the moment live input for it is sent. */
  readonly aboutToStep: (() => void)[] = [];

  // In play (frame), a tick is stepped on the frame it falls due and
  // projected on the next, so no one frame carries both: the stepped tick's
  // projection waits here.
  private dueJson = "";
  private pending = false;

  /**
   * `module` is the instantiated world core, or null when it did not load
   * (Godot's missing extension).
   */
  constructor(public module: CityModule | null) {}

  start(manifestJson: string, feedJsonl: string, seed: number, crowd: number, allowOperator: boolean): Dict {
    if (this.module === null) {
      return { ok: false, error: "extension-missing" };
    }
    const world = new CityWorld(this.module);
    this.operator = allowOperator;
    world.setOperator(allowOperator);
    const r = parseDict(world.load(manifestJson, feedJsonl, seed, crowd));
    if (r === null || r.ok !== true) {
      world.free();
      this.world = null;
      return r ?? { ok: false, error: "load failed" };
    }
    this.world = world;
    this.tickTime = 0;
    this.project();
    return { ok: true };
  }

  viewers(): string[] {
    return ["public", "person:asha", ...(this.operator ? ["operator"] : [])];
  }

  private emit(p: Dict): void {
    for (const f of this.projected) {
      f(p);
    }
  }

  project(): void {
    if (this.world === null) {
      return;
    }
    const p = parseDict(this.world.projectJson(this.viewer));
    if (p !== null && !("error" in p)) {
      this.emit(p);
    }
  }

  setViewer(v: string): boolean {
    if (v === "operator" && !this.operator) {
      return false;
    }
    // The old viewer's projection still on its way is no longer wanted: the
    // new viewer's, projected now, has the same tick.
    this.pending = false;
    this.viewer = v;
    this.project();
    return true;
  }

  setSpeed(x: number): void {
    if (SPEEDS.includes(x)) {
      this.speed = x;
    }
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  private step(): void {
    for (const f of this.aboutToStep) {
      f();
    }
    (this.world as CityWorld).step();
  }

  stepOnce(): void {
    if (this.world === null) {
      return;
    }
    if (this.pending) {
      this.flush();
    }
    this.step();
    this.tickTime = 0;
    this.project();
  }

  /** Advances real time by `delta` seconds, stepping whole ticks as they pass. */
  advance(delta: number): void {
    if (this.paused || this.world === null) {
      return;
    }
    this.tickTime += delta * this.speed;
    while (this.tickTime >= 1) {
      this.tickTime -= 1;
      this.step();
      this.project();
    }
  }

  /**
   * A frame of play: projects the tick stepped last frame, then steps any
   * tick now due (each earlier one of several due at once projected first).
   */
  frame(delta: number): void {
    if (this.pending) {
      this.flush();
    }
    if (this.paused || this.world === null) {
      return;
    }
    this.tickTime += delta * this.speed;
    const stage = delta * this.speed < STAGE_BELOW;
    while (this.tickTime >= 1) {
      this.tickTime -= 1;
      if (this.pending) {
        this.flush();
      }
      this.step();
      if (stage) {
        this.dueJson = this.world.projectJson(this.viewer);
        this.pending = true;
      } else {
        this.project();
      }
    }
  }

  private flush(): void {
    this.pending = false;
    const p = parseDict(this.dueJson);
    if (p !== null && !("error" in p)) {
      this.staged = true;
      this.emit(p);
      this.staged = false;
    }
  }

  /**
   * Where in the tick the scene is shown: its end while a stepped tick's
   * projection is still on its way, so walkers hold rather than jump back.
   */
  shownTime(): number {
    return this.pending ? 1 : this.tickTime;
  }
}
