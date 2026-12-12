// Follows city/godot/styles/pixel_art/rain_overlay.gd.
//
// Pixel-art rain: short slanted streaks (four pixels) on the style's pixel
// grid (one world pixel wide, at the camera's whole-number zoom), falling
// over a light darkening of the scene, drawn over the world and under the
// HUD. Godot draws it on a CanvasLayer of its own; here the pack's renderer
// (draw.ts) draws `drops` and `shade` over the picture after the lamps, in
// the drawing buffer's own pixels, so a streak's pixel is a whole number of
// them at any device pixel ratio.

import type { Colour } from "./canvas";
import { colour } from "./canvas";
import { Vec2, clampf } from "../../core/gd";

/** Streaks on screen at full rain, per million screen pixels. */
export const DENSITY = 700.0;
/** How far a streak falls per second, in world pixels. */
export const FALL = 420.0;
/** A streak's pixels, slanting down and a little east. */
export const STREAK: readonly Vec2[] = [new Vec2(0, 0), new Vec2(0, 1), new Vec2(1, 2), new Vec2(1, 3)];

export class RainOverlay {
  name = "Rain";
  /** The CanvasLayer's layer: above the world (0), under the HUD. */
  readonly layer = 5;
  amount = 0;
  /** The share of DENSITY drawn: a quarter in calm mode. */
  density = 1.0;
  /** The camera's zoom: a streak's pixel is this many screen pixels. */
  zoom = 1;
  colour: Colour = colour(0xb8 / 255, 0xc8 / 255, 0xdc / 255);
  visible = false;
  /** The darkening over the scene. */
  shade: Colour = colour(0.1, 0.12, 0.2, 0);
  /** Each streak's top-left, in screen pixels. */
  readonly drops: Vec2[] = [];
  /** The size of the screen in its pixels (the viewport's visible rect). */
  size = new Vec2(1280, 720);
  /** Where a random number comes from (randf); a test may give its own. */
  random: () => number = Math.random;

  setAmount(a: number): void {
    this.amount = clampf(a, 0, 1);
    this.visible = this.amount > 0.001;
    this.shade.a = 0.25 * this.amount;
  }

  process(delta: number): void {
    if (!this.visible) {
      return;
    }
    const size = this.size;
    const want = Math.trunc((DENSITY * this.density * this.amount * size.x * size.y) / 1e6);
    while (this.drops.length < want) {
      this.drops.push(new Vec2(this.random() * size.x, this.random() * size.y));
    }
    if (this.drops.length > want) {
      this.drops.length = want;
    }
    const step = FALL * this.zoom * delta;
    for (let k = 0; k < this.drops.length; k++) {
      let d = this.drops[k].add(new Vec2(step * 0.25, step));
      if (d.y > size.y) {
        d = new Vec2(this.random() * size.x, -8.0 * this.zoom);
      }
      this.drops[k] = d;
    }
  }

  /**
   * Each streak as its pixels, snapped to the world's pixel grid: calls
   * `rect` with a square's top-left and side, in screen pixels.
   */
  drawDrops(rect: (x: number, y: number, side: number) => void): void {
    const z = this.zoom;
    for (const d of this.drops) {
      const px = Math.floor(d.x / z) * z;
      const py = Math.floor(d.y / z) * z;
      for (const o of STREAK) {
        rect(px + o.x * z, py + o.y * z, z);
      }
    }
  }
}
