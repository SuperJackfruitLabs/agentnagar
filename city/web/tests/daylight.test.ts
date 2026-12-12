// Follows city/godot/tests/test_daylight.gd.
//
// The sun moves every frame, not once a tick, so shadows glide rather than
// jump each second.
//
// Godot boots main.gd in lowpoly_tropical and calls its _process. Only the
// voxel pack exists here, and the page's Main needs a canvas, so the world,
// the model and the host are wired as Main wires them and a frame is the
// part of Main.process that places the scene. The sun's turn is the pack's
// `sunYaw` (Godot's rotation_degrees.y).

import { describe, expect, test } from "vitest";
import { StyleHost } from "../src/core/style_host";
import type { WorldDriver } from "../src/core/world_driver";
import { driver, voxelPack } from "./suite";

type Booted = Awaited<ReturnType<typeof voxelPack>> & { d: WorldDriver };

/** The client as main.gd boots it with --crowd=0 --as=none, showing the voxel pack. */
async function booted(): Promise<Booted> {
  const shown = await voxelPack();
  const { d } = await driver(false, 0);
  d.projected.length = 0;
  d.projected.push((p) => shown.host.applyChanges(shown.model.apply(p), shown.motion));
  d.project();
  return { ...shown, d };
}

/**
 * main.gd's _process, as far as this phase's Main.process goes: everyone
 * and the light placed for where the tick has got to, the plants swayed
 * and the buildings opened. (A tick the driver is advanced through lands
 * at once, so none of Main's landing stages is ever due here.)
 */
function frame(b: Booted, delta: number): void {
  b.host.tickFrame(b.d.shownTime(), b.motion, b.d.paused ? 0.0 : b.d.speed, delta);
  b.host.sway(delta);
  b.host.updateCutaway(null, null);
}

/** The host's easing of the day, which Godot's test calls by its private names too. */
interface DayEasing {
  easeDayTo(minutes: number): void;
  daySpan(): number;
}

describe("daylight", () => {
  test("the sun moves smoothly between ticks", async () => {
    const b = await booted();
    for (let i = 0; i < 100; i++) {
      b.d.stepOnce();
    }
    expect(b.pack.sun, "the pack has its sun").not.toBeNull();
    const angles: number[] = [];
    for (let f = 0; f < 61; f++) {
      b.d.advance(1.0 / 60.0);
      frame(b, 1.0 / 60.0);
      angles.push(b.pack.sunYaw);
    }
    let biggest = 0.0;
    let moves = 0;
    for (let k = 1; k < angles.length; k++) {
      const d = Math.abs(angles[k] - angles[k - 1]);
      biggest = Math.max(biggest, d);
      if (d > 0.0) {
        moves += 1;
      }
    }
    expect(moves > 50, `the sun moves on nearly every frame (${moves} of 60)`).toBe(true);
    const perTick = Math.abs(angles[angles.length - 1] - angles[0]);
    expect(biggest < perTick / 20.0, `no frame jumps a tick's worth (${biggest.toFixed(3)}° of ${perTick.toFixed(3)}° a tick)`).toBe(true);
  });

  test("daylight eases the short way round midnight", () => {
    const host = new StyleHost() as unknown as DayEasing;
    host.easeDayTo(1438);
    host.easeDayTo(0);
    expect(Math.abs(host.daySpan() - 2.0) < 0.001, `1438 → 0 is two minutes on, not a day back: ${host.daySpan()}`).toBe(true);
    host.easeDayTo(600);
    expect(host.daySpan(), "a leap of hours is taken at once").toBe(0);
  });

  // In the engine's order (the client's frame, then the driver's tick), the
  // frame a tick lands on shows the sun where the frame before left it, not
  // a tick ahead.
  test("the tick boundary frame does not jump the sun ahead", async () => {
    const b = await booted();
    for (let i = 0; i < 100; i++) {
      b.d.stepOnce();
    }
    let last = b.pack.sunYaw;
    let biggest = 0.0;
    for (let f = 0; f < 180; f++) {
      frame(b, 1.0 / 60.0);
      b.d.advance(1.0 / 60.0);
      biggest = Math.max(biggest, Math.abs(b.pack.sunYaw - last));
      last = b.pack.sunYaw;
    }
    expect(biggest < 0.05, `no frame moves the sun more than a frame's worth: ${biggest.toFixed(3)}°`).toBe(true);
  });
});
