// Follows city/godot/tests/test_motion.gd.
//
// A walker's track is replayed by distance along the cells it crossed, and a
// vehicle's along its line's track, bends and all, ending exactly where the
// projection has it.

import { describe, expect, test } from "vitest";
import { Vec2, isEqualApprox } from "../src/core/gd";
import { Motion } from "../src/core/motion";

function track(): Motion {
  const m = new Motion();
  m.setTrack("a", new Vec2(0, 0), [
    { x: 100, z: 0 },
    { x: 100, z: 100 },
  ]);
  return m;
}

/** assert_eq on two Vector2s: GDScript's ==, which is exact (and takes -0 for 0). */
function expectAt(got: Vec2, want: Vec2, message: string): void {
  expect(got.equals(want), `${message}: (${got.x}, ${got.y}) != (${want.x}, ${want.y})`).toBe(true);
}

/** A vehicle's track: 10 m east, then 10 m south (cm). */
const BENT: Vec2[] = [new Vec2(0, 0), new Vec2(1000, 0), new Vec2(1000, 1000)];

describe("motion", () => {
  test("starts at pos", () => {
    expectAt(track().sample("a", 0).pos, new Vec2(0, 0), "t = 0");
  });

  test("ends at last waypoint", () => {
    expectAt(track().sample("a", 1).pos, new Vec2(100, 100), "t = 1");
  });

  test("moves by arc length and faces the segment", () => {
    const s = track().sample("a", 0.25);
    expect(s.pos.distanceTo(new Vec2(50, 0)), "a quarter of 200 cm is 50 cm along x").toBeLessThan(0.01);
    expect(s.dir.distanceTo(new Vec2(1, 0)), "facing along the first segment").toBeLessThan(0.01);
    const late = track().sample("a", 0.75);
    expect(late.pos.distanceTo(new Vec2(100, 50)), "then down the second").toBeLessThan(0.01);
  });

  test("stays on segments", () => {
    const m = track();
    for (let k = 0; k < 11; k++) {
      const p = m.sample("a", k / 10).pos;
      const onFirst = isEqualApprox(p.y, 0) && p.x >= -0.01 && p.x <= 100.01;
      const onSecond = isEqualApprox(p.x, 100) && p.y >= -0.01 && p.y <= 100.01;
      expect(onFirst || onSecond, `off the path at t=${k / 10}: (${p.x}, ${p.y})`).toBe(true);
    }
  });

  test("empty path is still and unknown is origin", () => {
    const m = new Motion();
    m.setTrack("b", new Vec2(30, 40), []);
    expectAt(m.sample("b", 0.7).pos, new Vec2(30, 40), "still");
    m.clear("b");
    expectAt(m.sample("b", 0.5).pos, Vec2.ZERO, "cleared");
    expect(m.has("b"), "forgotten").toBe(false);
  });

  test("pace is the ground a track covers in its tick", () => {
    expect(track().pace("a"), "two metres this tick").toBe(200);
    const m = new Motion();
    m.setTrack("b", new Vec2(30, 40), []);
    expect(m.pace("b"), "a still track has no pace").toBe(0);
    expect(m.pace("nobody"), "nor does no track").toBe(0);
  });

  test("a vehicle follows its track round a bend over the tick", () => {
    const m = new Motion();
    // Its front went from 8 m to 12 m along: round the corner at 10 m.
    m.setVehicleTrack("v", BENT, [800, 1200], { x: 1000, z: 200 });
    expectAt(m.sample("v", 0).pos, new Vec2(800, 0), "from where it was");
    expect(m.sample("v", 0.25).pos.distanceTo(new Vec2(900, 0)), "a quarter of the way: still heading east").toBeLessThan(0.01);
    expect(m.sample("v", 0.25).dir.distanceTo(new Vec2(1, 0)), "facing east").toBeLessThan(0.01);
    expect(m.sample("v", 0.5).pos.distanceTo(new Vec2(1000, 0)), "half way: at the corner, not cutting it").toBeLessThan(0.01);
    expect(m.sample("v", 0.75).pos.distanceTo(new Vec2(1000, 100)), "then south").toBeLessThan(0.01);
    expect(m.sample("v", 0.75).dir.distanceTo(new Vec2(0, 1)), "facing south").toBeLessThan(0.01);
    expectAt(m.sample("v", 1).pos, new Vec2(1000, 200), "to where it is");
    expect(m.pace("v"), "four metres this tick").toBe(400);
  });

  test("a vehicle running back follows its track the other way", () => {
    const m = new Motion();
    m.setVehicleTrack("v", BENT, [1200, 800], { x: 800, z: 0 });
    expect(m.sample("v", 0.5).pos.distanceTo(new Vec2(1000, 0)), "through the corner").toBeLessThan(0.01);
    expect(m.sample("v", 0.25).dir.distanceTo(new Vec2(0, -1)), "north first").toBeLessThan(0.01);
    expect(m.sample("v", 0.75).dir.distanceTo(new Vec2(-1, 0)), "then west").toBeLessThan(0.01);
  });

  test("a vehicle at rest is exactly where it is", () => {
    const m = new Motion();
    m.setVehicleTrack("v", BENT, [], { x: 1000, z: 437 });
    expectAt(m.sample("v", 0.6).pos, new Vec2(1000, 437), "exact, at any fraction");
    expect(m.pace("v"), "and still").toBe(0);
  });

  test("a vehicle past the end of its track runs straight on", () => {
    const m = new Motion();
    // Entering through a portal: its front comes on from 3 m before the start.
    m.setVehicleTrack("v", [new Vec2(0, 0), new Vec2(1000, 0)], [-300, 100], { x: 100, z: 0 });
    expectAt(m.sample("v", 0).pos, new Vec2(-300, 0), "from beyond the portal");
    expect(m.sample("v", 0.5).pos.distanceTo(new Vec2(-100, 0)), "straight on").toBeLessThan(0.01);
  });
});
