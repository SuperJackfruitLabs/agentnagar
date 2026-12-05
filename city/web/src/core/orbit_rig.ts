// Follows city/godot/core/orbit_rig.gd.
//
// The 3D packs' camera: orbits a target on the ground, with named presets
// (top-down, the sheets' diagonal, and a low street view), mouse orbit and
// zoom, and double-click to re-centre. Behind the title it drifts, circling
// the square; Explore flies it down to where play begins (see `advance`).
//
// Godot hands the rig its input events; a page has DOM events, so `handle`
// is split into what each does: `press`, `wheel`, `doubleClick`, `drag` and
// `key`. The pack wires them to the canvas.

import { Object3D, PerspectiveCamera, Vector3 } from "three";
import { Rect2, Vec2, clampf, degToRad, fposmod, lerpf, smoothstep, wrapf } from "./gd";

export const PRESETS = ["topdown", "diagonal", "street"];

/** Degrees the view turns for each pixel of a right-drag, at a look scale of one. */
export const DRAG_DEGREES_PER_PX = 0.3;
/** The title's drift: one full turn round the square every three minutes. */
export const DRIFT_DEG_PER_S = 360 / 180;

interface Flight {
  from: Vector3;
  to: Vector3;
  fromDistance: number;
  toDistance: number;
  fromYaw: number;
  turn: number;
  seconds: number;
  elapsed: number;
}

/** 45° vertical field of view at 16:9: visible height is 0.83 d and width 1.47 d. */
function fit(r: Rect2): number {
  return Math.max(r.w / 1.47, r.h / 0.83);
}

export class OrbitRig extends Object3D {
  static readonly PRESETS = PRESETS;

  camera: PerspectiveCamera;
  yaw = 32;
  pitch = -36;
  distance = 55;
  /** The district's rooms in metres, which the diagonal frames. */
  bounds = new Rect2();
  /** Everything placed, scenery included, which the top-down frames. */
  whole = new Rect2();
  /** Where the street view stands, in metres (the square's centre). */
  streetTarget = new Vector3();
  preset = "diagonal";
  /**
   * Whether a right-drag is turning the view; `StylePack.endDrag` clears
   * it when a screen takes the mouse mid-drag.
   */
  dragging = false;
  /**
   * The player's mouse look sensitivity: how far a right-drag turns the
   * view, as a multiple of the usual 0.3 degrees a pixel.
   */
  lookScale = 1;
  /** Whether dragging up tilts the view down instead of up (invert look Y). */
  invertY = false;
  /** Whether the view is circling the square behind the title. */
  drifting = false;
  /** A flight under way, or null. */
  private flight: Flight | null = null;

  constructor() {
    super();
    this.name = "CameraRig";
    this.rotation.order = "YXZ";
    this.camera = new PerspectiveCamera(45, 16 / 9, 0.1, 600);
    this.camera.name = "Camera";
    this.add(this.camera);
  }

  /**
   * Frames `district` (metres, the rooms) and `all` (with the scenery); the
   * street view looks north across `street`.
   */
  frame(district: Rect2, street: Vector3, all: Rect2 = new Rect2()): void {
    this.bounds = district;
    this.whole = all.w !== 0 || all.h !== 0 ? all : district;
    this.streetTarget = street;
    this.applyPreset(this.preset);
  }

  applyPreset(name: string): boolean {
    switch (name) {
      case "topdown":
        this.position.set(this.whole.center().x, 0, this.whole.center().y);
        this.yaw = this.presetYaw(name);
        this.pitch = -89;
        this.distance = this.presetDistance(name);
        break;
      case "diagonal":
        // The sheets' diagonal: from the south-east, looking north-west.
        this.position.set(this.bounds.center().x, 0, this.bounds.center().y + 2);
        this.yaw = this.presetYaw(name);
        this.pitch = -36;
        this.distance = this.presetDistance(name);
        break;
      case "street":
        // Eye height (1.7 m) on the tram-stop platform, 17 m south of the
        // square's centre, looking north and a little up at the tree.
        this.position.copy(this.streetTarget).add(new Vector3(0, 3, 0));
        this.yaw = this.presetYaw(name);
        this.pitch = 4.4;
        this.distance = this.presetDistance(name);
        break;
      default:
        return false;
    }
    this.preset = name;
    this.camera.fov = name === "street" ? 55 : 45;
    this.camera.updateProjectionMatrix();
    this.update();
    return true;
  }

  update(): void {
    this.rotation.set(degToRad(this.pitch), degToRad(this.yaw), 0, "YXZ");
    this.camera.position.set(0, 0, this.distance);
    this.updateMatrixWorld(true);
  }

  /** Where the camera is, in the rig's parent's frame (metres). */
  cameraPosition(): Vector3 {
    this.updateMatrix();
    return this.camera.position.clone().applyMatrix4(this.matrix);
  }

  /** The camera's position over the ground, in centimetres. */
  groundPos(): Vec2 {
    const p = this.cameraPosition();
    return new Vec2(p.x * 100, p.z * 100);
  }

  /**
   * The ground point under a point of the view (`x` and `y` from -1 to 1,
   * y up), or null where the view does not meet the ground.
   */
  groundHit(x: number, y: number): Vector3 | null {
    this.updateMatrixWorld(true);
    const origin = new Vector3().setFromMatrixPosition(this.camera.matrixWorld);
    const dir = new Vector3(x, y, 0.5).unproject(this.camera).sub(origin).normalize();
    if (Math.abs(dir.y) < 0.0001) {
      return null;
    }
    const t = -origin.y / dir.y;
    return t > 0 ? origin.addScaledVector(dir, t) : null;
  }

  /** The right mouse button going down or up. */
  press(down: boolean): void {
    this.dragging = down;
    this.update();
  }

  /** One notch of the wheel: `direction` 1 zooms in, -1 out. */
  wheel(direction: number): void {
    this.distance = direction > 0 ? Math.max(4, this.distance * 0.9) : Math.min(200, this.distance * 1.1);
    this.update();
  }

  /** A double-click at a point of the view re-centres on the ground there. */
  doubleClick(x: number, y: number): void {
    const hit = this.groundHit(x, y);
    if (hit !== null) {
      this.position.set(hit.x, 0, hit.z);
    }
    this.update();
  }

  /** The mouse moving by `relative` pixels: turns the view while the right button is down. */
  drag(relative: Vec2): void {
    if (this.dragging) {
      this.turn(relative.mul(this.lookScale));
    }
  }

  /** A key going down: O goes back to the diagonal view. */
  key(code: string): void {
    if (code === "KeyO") {
      this.applyPreset("diagonal");
    }
  }

  /**
   * Circles `centre` (metres, on the ground) from now on, at the diagonal
   * preset's pitch and distance, as the title's backdrop.
   */
  drift(centre: Vector3): void {
    this.applyPreset("diagonal");
    this.position.copy(centre);
    this.flight = null;
    this.drifting = true;
    this.update();
  }

  /** Stops the drift where it has got to. */
  stopDrift(): void {
    this.drifting = false;
  }

  /**
   * Moves the view to look at `target` (metres) from `toDistance`, facing
   * `toYaw` degrees, easing in and out over `seconds`; at 0 it cuts there
   * at once. The yaw turns the short way round; the pitch stays.
   */
  flyTo(target: Vector3, toDistance: number, toYaw: number, seconds: number): void {
    this.drifting = false;
    if (seconds <= 0) {
      this.flight = null;
      this.position.copy(target);
      this.distance = toDistance;
      this.yaw = toYaw;
      this.update();
      return;
    }
    this.flight = {
      from: this.position.clone(),
      to: target.clone(),
      fromDistance: this.distance,
      toDistance,
      fromYaw: this.yaw,
      turn: wrapf(toYaw - this.yaw, -180, 180),
      seconds,
      elapsed: 0,
    };
  }

  /** Whether a flight is under way. */
  flying(): boolean {
    return this.flight !== null;
  }

  /**
   * The yaw `preset` looks from (the diagonal's by default): the sheets'
   * south-east, straight north from above, or north along the street.
   */
  presetYaw(name: string = this.preset): number {
    switch (name) {
      case "topdown":
        return 0;
      case "street":
        return -10;
      default:
        return 32;
    }
  }

  /**
   * The distance `preset` frames the district from (the diagonal's by
   * default), without moving the view.
   */
  presetDistance(name: string = this.preset): number {
    switch (name) {
      case "topdown":
        return fit(this.whole) * 0.98;
      case "street":
        return 17;
      default:
        return fit(this.bounds) * 1.25;
    }
  }

  /**
   * Moves the drift or the flight on by `delta` seconds; the pack calls it
   * every frame.
   */
  advance(delta: number): void {
    if (this.drifting) {
      this.yaw = fposmod(this.yaw + DRIFT_DEG_PER_S * delta, 360);
      this.update();
    }
    const f = this.flight;
    if (f === null) {
      return;
    }
    f.elapsed = Math.min(f.elapsed + delta, f.seconds);
    const t = smoothstep(0, 1, f.elapsed / f.seconds);
    this.position.lerpVectors(f.from, f.to, t);
    this.distance = lerpf(f.fromDistance, f.toDistance, t);
    this.yaw = f.fromYaw + f.turn * t;
    if (f.elapsed >= f.seconds) {
      this.flight = null;
    }
    this.update();
  }

  /**
   * Turns and tilts the view as a right-drag of `relative` pixels would,
   * before any sensitivity: the mouse scales its drag by `lookScale`, the
   * stick by its own sensitivity. `invertY` flips the tilt either way.
   */
  turn(relative: Vec2): void {
    this.yaw -= relative.x * DRAG_DEGREES_PER_PX;
    const tilt = this.invertY ? -relative.y : relative.y;
    this.pitch = clampf(this.pitch - tilt * DRAG_DEGREES_PER_PX, -89, -3);
    this.update();
  }
}
