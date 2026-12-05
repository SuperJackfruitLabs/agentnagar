// Follows city/godot/tests/test_cutaway.gd.
//
// Buildings open when you are inside, when the selected person is inside,
// when the camera is inside (with hysteresis), or when "open all" is on.
//
// Godot's rule gives a dictionary of the open buildings' ids; here it is a
// Set of them, and the facilities are a Map by id.

import { describe, expect, test } from "vitest";
import type { Facility } from "../src/core/cutaway";
import { CutawayRule } from "../src/core/cutaway";
import { Rect2, Vec2 } from "../src/core/gd";
import { districtManifest } from "./suite";

const facilities = new Map<string, Facility>([
  ["facility:hall", { rooms: ["room:workshop", "room:commons"], rects: [new Rect2(-3400, -1400, 1600, 2400)] }],
  ["facility:library", { rooms: ["room:reading"], rects: [new Rect2(1800, -1200, 1800, 2000)] }],
]);
const FAR = new Vec2(0, 0);

function open(...ids: string[]): Set<string> {
  return new Set(ids);
}

describe("cutaway", () => {
  test("closed by default", () => {
    const r = new CutawayRule();
    expect(r.update(null, null, FAR, false, facilities), "nothing open").toStrictEqual(open());
  });

  test("open when the avatar or selection is inside", () => {
    const r = new CutawayRule();
    expect(r.update("room:commons", null, FAR, false, facilities), "avatar inside").toStrictEqual(open("facility:hall"));
    expect(r.update(null, "room:reading", FAR, false, facilities), "selected inside").toStrictEqual(open("facility:library"));
    expect(r.update("room:plaza", "room:park", FAR, false, facilities), "outdoors opens nothing").toStrictEqual(open());
  });

  test("open all", () => {
    const r = new CutawayRule();
    expect(r.update(null, null, FAR, true, facilities), "all").toStrictEqual(open("facility:hall", "facility:library"));
  });

  test("camera inside with hysteresis", () => {
    const r = new CutawayRule();
    const edge = new Vec2(1800, 0);
    expect(r.update(null, null, edge.add(new Vec2(10, 0)), false, facilities), "inside").toStrictEqual(open("facility:library"));
    for (const jitter of [-10, 10, -10, 10, -100]) {
      expect(r.update(null, null, edge.add(new Vec2(jitter, 0)), false, facilities), `stays open across the edge (${jitter})`).toStrictEqual(
        open("facility:library"),
      );
    }
    expect(r.update(null, null, edge.add(new Vec2(-200, 0)), false, facilities), "closes beyond 150 cm").toStrictEqual(open());
    expect(r.update(null, null, edge.add(new Vec2(-100, 0)), false, facilities), "stays closed outside").toStrictEqual(open());
  });

  test("no camera position means no camera rule", () => {
    const r = new CutawayRule();
    expect(r.update(null, null, null, false, facilities), "a 2D pack reports no camera position").toStrictEqual(open());
  });

  test("facilities come from buildings only", () => {
    const m = JSON.parse(districtManifest());
    const f = CutawayRule.facilitiesOf(m);
    const ids = [...f.keys()].sort();
    expect(ids, "only facilities with a building kind").toStrictEqual(["facility:guild-hall", "facility:library"]);
    expect(f.get("facility:guild-hall")?.rooms, "rooms listed").toStrictEqual(["room:workshop", "room:commons"]);
  });
});
