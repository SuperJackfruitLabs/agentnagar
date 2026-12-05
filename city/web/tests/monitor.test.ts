// @vitest-environment happy-dom
// Follows city/godot/tests/test_monitor.gd, for what this phase has of the
// in-world monitor (src/core/station/monitor.ts): every workstation's
// screen shows "idle", or "in use" where its seat is occupied, as the
// projection says. Godot runs these on the low-poly style; the web client
// has the voxel style alone. The live feed, the pulse, the bezels and the
// pixel-art screens come with the station computer (W6) and that style
// (W7); evidence/w1-tests.md lists each test left for them.

import { expect, test } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { IDLE, IN_USE, usersByTarget } from "../src/core/station/monitor";
import type { Main } from "../src/main";
import type { StylePack } from "../src/styles/style_pack";
import { bootedMain } from "./suite";

/** A desk the sitter faces north at (the workshop's). */
const NORTH_DESK = "seat:w1";

function booted(): Promise<Main> {
  return bootedMain(["--crowd=0", "--style=voxel", "--as=none"]);
}

/** The public projection now (Godot's tests read main's last one). */
function projection(main: Main): Dict {
  return JSON.parse((main.driver.world as CityWorld).projectJson("public"));
}

/** The seats and placements someone sits at or uses, by ID. */
function seatedAt(main: Main): Set<string> {
  return new Set(usersByTarget(projection(main)).keys());
}

function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60); f++) {
    main.process(1 / 60);
    main.driver.advance(1 / 60);
  }
}

function tick(main: Main): void {
  main.driver.stepOnce();
  frames(main, 0.05);
}

function untilTicks(main: Main, done: () => boolean, most: number): boolean {
  for (let i = 0; i < most; i++) {
    if (done()) {
      return true;
    }
    tick(main);
  }
  return done();
}

/** Every screen shows in use where its seat is occupied, and idle elsewhere. */
function expectScreensFollowTheSeats(main: Main): void {
  const pack = main.host.pack as StylePack;
  expect(pack.screens.size, "the district's ten workstations have screens").toBeGreaterThanOrEqual(10);
  const seated = seatedAt(main);
  for (const [id, { state }] of pack.screens) {
    expect(state, `${id}: ${seated.has(id) ? "occupied, in use" : "empty, idle"}`).toBe(seated.has(id) ? IN_USE : IDLE);
  }
}

test("other desks show idle or in use", async () => {
  const main = await booted();
  const pack = main.host.pack as StylePack;
  for (const [id, { state }] of pack.screens) {
    expect(state, `${id}: idle before anyone arrives`).toBe(IDLE);
  }
  expect(untilTicks(main, () => seatedAt(main).has(NORTH_DESK), 300), `someone sits at ${NORTH_DESK}`).toBe(true);
  frames(main, 0.1);
  expect(pack.screens.get(NORTH_DESK)?.state, "an occupied desk is in use").toBe(IN_USE);
  expectScreensFollowTheSeats(main);
  // Godot goes on to hold that no feed is made or rendered with no
  // computer open; this phase has no feed to make.
});

// A desk taken by someone still walking to it (its seat set, as the core
// sets it the moment the seat is taken) stays idle until they sit there,
// as the core shows them using it only then.
test("a desk someone walks to stays idle until they sit", async () => {
  const main = await booted();
  const pack = main.host.pack as StylePack;
  const walking = new Set<string>();
  const sat = new Set<string>();
  for (let i = 0; i < 300; i++) {
    tick(main);
    const p = projection(main);
    const seated = new Set(usersByTarget(p).keys());
    for (const room of p.rooms ?? []) {
      for (const v of room.occupants ?? []) {
        const seat = v.seat ?? null;
        if (seat === null || !pack.screens.has(String(seat))) {
          continue;
        }
        if (!seated.has(String(seat))) {
          walking.add(String(seat));
          expect(pack.screens.get(String(seat))?.state, `${seat}: ${v.id} walks to it, still idle`).toBe(IDLE);
        } else if (walking.has(String(seat))) {
          sat.add(String(seat));
          expect(pack.screens.get(String(seat))?.state, `${seat}: sat at, in use`).toBe(IN_USE);
        }
      }
    }
    if (sat.size > 0) {
      break;
    }
  }
  expect(walking.size, "someone was seen walking to a workstation it had taken").toBeGreaterThan(0);
  expect(sat.size, "and sitting down at it: " + [...walking].join(", ")).toBeGreaterThan(0);
});
