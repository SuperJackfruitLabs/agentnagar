// Follows city/godot/tests/test_driver.gd.
//
// The driver steps the world in real time at its speed, projects for its
// viewer after every tick, and in play spreads a tick over two frames when
// frames are short against it.
//
// Godot's `projected` signal is the driver's `projected` list of callbacks:
// tests/suite.ts's `driver` pushes one that keeps every projection, and
// throws where the Godot helper asserts "driver starts". `d.free()` is
// freeing the world the driver owns.

import { describe, expect, test } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import { WorldDriver } from "../src/core/world_driver";
import { cityModule, districtFeed, driver } from "./suite";

/** The driver's world's tick (`d.world.tick()`). */
function tickOf(d: WorldDriver): number {
  return (d.world as CityWorld).tick();
}

describe("world driver", () => {
  test("driver steps at speed", async () => {
    const { d, projections } = await driver();
    expect(projections.length, "projects once on start").toBe(1);
    d.setSpeed(2);
    d.advance(0.5);
    expect(tickOf(d), "half a second at 2x is one tick").toBe(1);
    d.advance(1);
    expect(tickOf(d), "one more second is two more ticks").toBe(3);
    expect(projections.length, "one projection per tick").toBe(4);
    d.pause();
    d.advance(5);
    expect(tickOf(d), "paused").toBe(3);
    d.stepOnce();
    expect(tickOf(d), "single step while paused").toBe(4);
    d.world?.free();
  });

  test("viewer switch reprojects same tick", async () => {
    const { d, projections } = await driver();
    d.advance(3);
    const tick = tickOf(d);
    expect(d.setViewer("person:asha"), "switched").toBe(true);
    const p = projections[projections.length - 1];
    expect(Math.trunc(p.tick), "same tick").toBe(tick);
    expect(p.viewer.id, "for Asha").toBe("person:asha");
    d.world?.free();
  });

  test("operator hidden without flag", async () => {
    const { d } = await driver(false);
    expect(d.setViewer("operator"), "refused without --operator").toBe(false);
    expect(d.viewers(), "not offered").toStrictEqual(["public", "person:asha"]);
    d.world?.free();
    const { d: o } = await driver(true);
    expect(o.setViewer("operator"), "allowed with --operator").toBe(true);
    expect(o.viewers().includes("operator"), "offered").toBe(true);
    o.world?.free();
  });

  test("extension missing is reported", () => {
    // Godot overrides `class_exists` to say the extension is not there; here
    // the driver is made without the world's module.
    const d = new WorldDriver(null);
    const r = d.start("", "", 1, 0, false);
    expect(r.error, "reported, not crashed").toBe("extension-missing");
  });

  test("invalid manifest lists issues", async () => {
    const d = new WorldDriver(await cityModule());
    const r = d.start('{"schema_version": 9, "city": {"id": "c", "name": "C", "districts": []}}', districtFeed(), 1, 0, false);
    expect(r.ok, "refused").toBe(false);
    expect((r.issues ?? []).length, "issues listed").toBeGreaterThan(0);
  });

  test("in play a tick is spread over frames", async () => {
    const { d, projections } = await driver();
    d.setSpeed(1);
    const before = projections.length;
    // Short frames (a high frame rate), until the tick falls due.
    while (tickOf(d) < 1) {
      d.frame(0.004);
    }
    expect(tickOf(d), "the tick is stepped on the frame it falls due").toBe(1);
    expect(projections.length, "its projection waits for the next frame").toBe(before);
    expect(d.shownTime(), "walkers hold at the end of their steps meanwhile").toBe(1);
    d.frame(0.004);
    expect(projections.length, "projected on the next frame").toBe(before + 1);
    expect(d.shownTime(), `and time runs on from the new tick: ${d.shownTime()}`).toBeLessThan(0.5);
    d.world?.free();
  });

  test("several ticks due at once are all projected", async () => {
    const { d, projections } = await driver();
    const before = projections.length;
    d.frame(3.2);
    d.frame(0.004);
    expect(tickOf(d), "three ticks").toBe(3);
    expect(projections.length, "each projected").toBe(before + 3);
    d.world?.free();
  });

  test("when frames are long against the tick it lands at once", async () => {
    // At 8x on a 60 Hz display a frame is an eighth of a tick: holding the
    // walkers three frames for a staged landing would stutter them.
    const { d, projections } = await driver();
    d.setSpeed(8);
    const before = projections.length;
    d.frame((1 / 60) * 7.6);
    expect(tickOf(d), "stepped").toBe(1);
    expect(projections.length, "and projected on the same frame").toBe(before + 1);
    expect(d.staged, "not staged").toBe(false);
    d.world?.free();
  });
});
