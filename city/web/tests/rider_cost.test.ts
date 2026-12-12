// Follows city/godot/tests/test_rider_cost.gd.
//
// The rule for hiding a tram's riders (Pack3D.ridersSeen): they are drawn
// only where they could be seen. The costs they are spared aboard (shadows,
// animation) are tested with the trams in vehicles.test.ts.

import { expect, test } from "vitest";
import { Pack3D, RIDER_SEEN_M } from "../src/styles/pack_3d";

// Whether a tram's riders could be seen: always with its roof faded,
// otherwise near enough to see in anyhow, or through its side windows from
// a view that is not looking down on its roof, and not so far off that
// they would be specks.
test("riders are seen with the roof faded near or through the windows", () => {
  expect(Pack3D.ridersSeen(0.0, 80.0, 89.0), "the roof faded: seen from anywhere").toBe(true);
  expect(Pack3D.ridersSeen(0.5, 80.0, 89.0), "the roof fading: seen").toBe(true);
  expect(Pack3D.ridersSeen(1.0, 20.0, 89.0), "near: seen").toBe(true);
  expect(Pack3D.ridersSeen(1.0, 66.0, 36.0), "the diagonal view: seen through the windows").toBe(true);
  expect(Pack3D.ridersSeen(1.0, 90.0, 85.0), "looking down on the roof from afar: hidden").toBe(false);
  expect(Pack3D.ridersSeen(1.0, 200.0, 20.0), "specks far off: hidden").toBe(false);
  // Godot's Pack3D.RIDER_SEEN_M is a constant of the module here.
  expect(RIDER_SEEN_M, "as far as the roof cuts away overhead").toBe(45.0);
});
