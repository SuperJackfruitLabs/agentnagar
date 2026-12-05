// @vitest-environment happy-dom
// Follows city/godot/tests/test_interaction_controller.gd.
//
// The interaction controller (main.gd's interaction orchestration, moved
// out of it): current_target is computed once a call to frame(), however
// many of main's own per-frame readers (the prompt, the surface in focus)
// ask for it afterwards. Godot boots main.gd on lowpoly_tropical; here
// main.ts boots in the test's page on the voxel pack, the one style this
// build has. A frame is `main.process(delta)` then the driver's `advance`,
// as Godot's tests run `_process` and the driver's `advance`.

import { expect, test } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Vec2 } from "../src/core/gd";
import { FpvCamera } from "../src/core/fpv_camera";
import type { NavQuery } from "../src/core/nav_query";
import type { Main } from "../src/main";
import { bootedMainInPage } from "./suite";

async function booted(args: string[]): Promise<Main> {
  const main = await bootedMainInPage(args);
  expect(main.hud.errorLabel.hidden, "booted: " + main.hud.errorLabel.textContent).toBe(true);
  return main;
}

/**
 * Whether any tram's body lies within one tram length of the district's
 * Square stop, either side (tests/suite.gd's tram_by_the_square).
 */
function tramByTheSquare(world: CityWorld): boolean {
  const lines = new Map<string, Dict>();
  for (const l of JSON.parse(world.layoutJson()).lines ?? []) {
    lines.set(l.id, l);
  }
  const p = JSON.parse(world.projectJson("public"));
  for (const v of p.vehicles ?? []) {
    const line = lines.get(v.line) as Dict;
    const length = Number(line.vehicle.length);
    const front = Number(v.along);
    // An eastbound tram's body trails west of its front, a westbound's east.
    const back = v.direction === "east" ? front - length : front + length;
    for (const stop of line.stops) {
      if (stop.id !== "stop:square") {
        continue;
      }
      const at = Number(stop.at);
      if (Math.max(front, back) > at - length && Math.min(front, back) < at + length) {
        return true;
      }
    }
  }
  return false;
}

function arrive(main: Main): void {
  for (let i = 0; i < 80; i++) {
    main.driver.stepOnce();
    if (main.player.present && !(main.player.view.moving ?? false)) {
      break;
    }
  }
  for (let i = 0; i < 40; i++) {
    if (!tramByTheSquare(main.driver.world as CityWorld)) {
      break;
    }
    main.driver.stepOnce();
  }
  expect(main.player.present, "arrived").toBe(true);
}

function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60.0); f++) {
    main.process(1.0 / 60.0);
    main.driver.advance(1.0 / 60.0);
  }
}

// A process() frame drives both the prompt (InteractionController.frame,
// through updatePrompt) and the surface in focus (surfaceTarget) from the
// same target: current_target's own computation runs once for that frame,
// not once for each of those two readers.
test("current target runs once a process frame for both readers", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  frames(main, 0.05);
  const before = main.interaction.targetCalcCalls;
  main.process(1.0 / 60.0);
  expect(main.interaction.targetCalcCalls - before, "current_target ran once, though the prompt and the surface in focus both read it").toBe(1);
});

// current_target() and choice() stay ordinary, always-fresh calls off the
// per-frame path: called directly (as a test, or the HUD's own refresh,
// may), each recomputes rather than answering from a frame() gone stale.
test("current target and choice stay fresh when called directly", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  frames(main, 0.05);
  // Close a room the crosshair was aimed into, with no frame() in between:
  // a direct call must see it at once, exactly as choice() always did.
  main.player.goPoint(new Vec2(-1500, 600));
  for (let i = 0; i < 60; i++) {
    main.driver.stepOnce();
    frames(main, 0.05);
    if (!(main.player.view.moving ?? false) && !main.player.following) {
      break;
    }
  }
  main.toggleFpv();
  const cam = main.host.pack?.fpv as FpvCamera;
  cam.yaw = FpvCamera.yawAlong(new Vec2(-1, 0));
  cam.pitch = 0.0;
  cam.look(0.0, -5.0);
  frames(main, 0.05);
  const nav = main.nav as NavQuery;
  nav.setClosed([]);
  expect(main.interaction.choice().text, "open, called directly").toBe("Go in");
  nav.setClosed(["room:commons"]);
  expect(main.interaction.choice().text, "full, called directly with no frame() in between").toBe("Go in · Full");
});
