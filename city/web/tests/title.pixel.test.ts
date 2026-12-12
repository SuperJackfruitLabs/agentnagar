// Follows city/godot/tests/test_title.gd and test_avatar.gd: their
// pixel-art tests of the camera. The title's drift and Explore's flight
// are run on the pack itself (the title is W4); the view keeping a walking
// avatar on screen is run with a point walked along the ground in its
// place (the player is W3), through the same keepInView a player's walk
// calls.

import { describe, expect, test } from "vitest";
import { Rect2, Vec2 } from "../src/core/gd";
import { pixelPack } from "./suite";

describe("pixel art's camera", () => {
  test("pixel art pans back and forth and flies with shift_view", async () => {
    const { pack } = await pixelPack();
    const camera = pack.camera!;
    pack.titleDrift(true);
    const x0 = camera.position.x;
    pack.process(1.0);
    const moved = Math.abs(camera.position.x - x0);
    expect(moved >= 7 && moved <= 9, `8 px a second: ${moved}`).toBe(true);
    for (let i = 0; i < 2000; i++) {
      pack.process(1.0);
    }
    const span = pack.driftSpan();
    expect(camera.position.x >= span.x - 1 && camera.position.x <= span.y + 1, "stays along the district").toBe(true);
    pack.titleDrift(false);
    pack.flyTo(new Vec2(1000, 2000), 0);
    expect(pack.camera!.position, "cut to the point").toEqual(pack.iso(10, 20));
    pack.flyTo(new Vec2(0, 0), 1.0);
    pack.process(0.5);
    expect(pack.camera!.position.equals(pack.iso(0, 0)), "on its way").toBe(false);
    pack.process(0.5);
    expect(pack.camera!.position, "there").toEqual(pack.iso(0, 0));
  });

  test("the view keeps a walking avatar on screen", async () => {
    const { pack } = await pixelPack();
    pack.viewSize = new Vec2(1600, 900);
    let at = new Vec2(-2000, 600);
    pack.flyTo(at, 0);
    for (let k = 0; k < 12; k++) {
      pack.zoomStep(1);
    }
    expect(pack.camera!.zoom.x, "closed in").toBe(3);
    const rect = new Rect2(0, 0, 1600, 900).grow(-8);
    const start = at;
    let off = 0;
    for (let f = 0; f < 60 * 25; f++) {
      at = at.add(new Vec2(125 / 60, 0));
      pack.keepInView(at, 1 / 60);
      const s = pack.screenAt(at);
      if (s === null || !rect.hasPoint(s)) {
        off += 1;
      }
    }
    expect(at.distanceTo(start) > 1500, "it walked a long way").toBe(true);
    expect(off, "frames with the avatar off screen").toBe(0);
    // Calm mode cuts the view back to the middle instead.
    pack.calm = true;
    for (let f = 0; f < 60 * 5; f++) {
      at = at.add(new Vec2(125 / 60, 0));
      pack.keepInView(at, 1 / 60);
      const s = pack.screenAt(at);
      expect(s !== null && rect.hasPoint(s), "calm: still on screen").toBe(true);
    }
  });
});
