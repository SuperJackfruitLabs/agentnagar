// The W0 gate, held from this side: the world core run in the page's own
// way (the built module, through core/city_world.ts) gives the district
// fixture's final public projection byte for byte as the native build does.
//
// The native value is the SHA-256 of what
//   cargo run -q -p city-web --example projection
// prints (seed 7, a crowd of 60, one 600-tick day), run from city/ on
// 2026-12-05; crates/city-web/tests/smoke.mjs compares the same two at run
// time. tools/capture.mjs can ask a real browser the same question (see
// evidence/w1-notes.md).

import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { CityWorld } from "../src/core/city_world";
import { WorldDriver } from "../src/core/world_driver";
import { cityModule, districtFeed, districtManifest } from "./suite";

const NATIVE_SHA256 = "961fefa7bf467d8afdbc7d364154b4957ce051aea8d57e045eb9ad65df608830";

test("the district's final public projection is the native build's, byte for byte", async () => {
  const world = new CityWorld(await cityModule());
  const loaded = JSON.parse(world.load(districtManifest(), districtFeed(), 7, 60));
  expect(loaded.ok, "the district loads").toBe(true);
  let tick = -1;
  for (let i = 0; i < 600; i++) {
    tick = world.step();
  }
  expect(tick, "one 600-tick day").toBe(600);
  const sha = createHash("sha256").update(world.projectBytes("public")).digest("hex");
  world.free();
  expect(sha).toBe(NATIVE_SHA256);
});

test("the driver reaches the same projection a tick at a time", async () => {
  // The path the page takes: the driver steps, and projects after each tick.
  const d = new WorldDriver(await cityModule());
  expect(d.start(districtManifest(), districtFeed(), 7, 60, false).ok).toBe(true);
  for (let i = 0; i < 600; i++) {
    d.stepOnce();
  }
  const sha = createHash("sha256")
    .update((d.world as CityWorld).projectBytes("public"))
    .digest("hex");
  d.world?.free();
  expect(sha).toBe(NATIVE_SHA256);
});
