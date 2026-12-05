// @vitest-environment happy-dom
// Follows city/godot/tests/test_spec_controls.gd.
//
// Controls from the spec's table and first-person section: the overhead
// soft reticle for A, the name tag of whoever you look at in first person,
// --camera=fpv, Esc and the camera presets in first person.
//
// It boots main.gd on lowpoly_tropical, as Godot's does, in the test's page,
// as a test run does (no title: `forTool`).

import { expect, test } from "vitest";
import { parse } from "../src/core/args";
import type { CityWorld } from "../src/core/city_world";
import { FpvCamera } from "../src/core/fpv_camera";
import type { Dict } from "../src/core/gd";
import { Vec2, radToDeg } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { InputMap, KEY } from "../src/core/input_router";
import { Motion } from "../src/core/motion";
import type { NavQuery } from "../src/core/nav_query";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import type { StylePack } from "../src/styles/style_pack";
import type { Main } from "../src/main";
import { STYLE_DIRS, bootedMainInStyle } from "./suite";

const STYLE = "lowpoly_tropical";
const KEY_T = 84;

async function booted(args: string[], prepared?: readonly string[]): Promise<Main> {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  const main = await bootedMainInStyle(args, { forTool: true, prepared });
  expect(!main.hud.errorShown(), "booted").toBe(true);
  return main;
}

/** Whether any tram's body lies within one tram length of the Square stop (tests/suite.gd's tram_by_the_square). */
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

/**
 * Steps whole ticks until the player stands still in the city, then
 * until no tram is by the Square.
 */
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
  expect(!tramByTheSquare(main.driver.world as CityWorld), "the trams have left the Square").toBe(true);
}

function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60.0); f++) {
    main.process(1.0 / 60.0);
    main.driver.advance(1.0 / 60.0);
  }
}

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

/** Walks the player to stand facing a free plaza bench, one step away; the seat's ID, or "". */
function faceABench(main: Main): string {
  const nav = main.nav as NavQuery;
  for (const s of nav.seats) {
    if (s.room === "room:plaza" && !main.player.unavailableSeats().has(s.id)) {
      main.player.goPoint(s.pos.add(new Vec2(0, 90)));
      for (let i = 0; i < 60; i++) {
        main.driver.stepOnce();
        const ahead: Dict = main.interaction.currentTarget();
        if (!(main.player.view.moving ?? false) && ahead.type === "seat") {
          return ahead.target;
        }
      }
    }
  }
  return "";
}

test("every pack draws the reticle where asked", async () => {
  const main = await booted(["--crowd=0", "--as=none"], STYLE_DIRS);
  for (const dir of main.styles) {
    main.activate(dir);
    const pack = main.host.pack as StylePack;
    pack.showReticle(new Vec2(-600, 900));
    expect(pack.reticle !== null && pack.reticle.visible, dir + " shows a reticle").toBe(true);
    const at = pack.screenAt(new Vec2(-600, 900));
    const nodeAt = pack.reticleScreenPos();
    expect(at !== null && nodeAt !== null && nodeAt.distanceTo(at) < 3.0, `${dir}: at the point (${JSON.stringify(at)}, ${JSON.stringify(nodeAt)})`).toBe(true);
    pack.showReticle(null);
    expect(!pack.reticle?.visible, dir + " hides it").toBe(true);
  }
});

test("overhead the reticle shows the seat a would take", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const seat = faceABench(main);
  expect(seat !== "", "standing by a free bench").toBe(true);
  frames(main, 0.1);
  const pack = main.host.pack as StylePack;
  expect(pack.reticle !== null && pack.reticle.visible, "the reticle is up").toBe(true);
  const want = (main.nav as NavQuery).seats.filter((s) => s.id === seat)[0].pos;
  expect(pack.reticleGroundPos().distanceTo(want) < 1.0, "on the seat A would take").toBe(true);
  main.toggleFpv();
  frames(main, 0.1);
  expect(!pack.reticle?.visible, "not in first person: the crosshair does that").toBe(true);
});

test("in first person you see the name of whoever you look at", async () => {
  const main = await booted(["--crowd=20", "--style=" + STYLE]);
  arrive(main);
  for (let i = 0; i < 40; i++) {
    main.driver.stepOnce();
  }
  main.toggleFpv();
  frames(main, 0.1);
  const pack = main.host.pack as StylePack;
  const cam = pack.fpv as FpvCamera;
  const eye = new Vec2(cam.position.x, cam.position.z);
  let who = "";
  let best = Infinity;
  for (const [id, held] of main.model.occupants) {
    // Someone on the ground: a tram's riders are drawn inside it.
    if (id === main.player.id || (held.view.vehicle ?? null) !== null) {
      continue;
    }
    const p = Motion.point(held.view.pos).div(100.0);
    const d = p.distanceTo(eye);
    if (d > 1.5 && d < best) {
      best = d;
      who = id;
    }
  }
  expect(who !== "", "someone in view").toBe(true);
  const node = pack.nodes.get(who);
  const p = new Vec2(node?.position.x ?? 0, node?.position.z ?? 0);
  const to = p.sub(eye);
  cam.yaw = radToDeg(Math.atan2(-to.x, -to.y));
  cam.pitch = -radToDeg(Math.atan2(FpvCamera.EYE_HEIGHT - 1.2, to.length()));
  cam.look(0, 0);
  frames(main, 1.0 / 60.0);
  expect(main.interaction.fpvTarget().type, "the crosshair is on them").toBe("person");
  expect(pack.labels.get(who)?.visible, "their name tag shows").toBe(true);
  cam.look(180.0, 0.0);
  frames(main, 1.0 / 60.0);
  expect(!pack.labels.get(who)?.visible, "and goes when you look away").toBe(true);
});

test("camera fpv starts in first person", async () => {
  const main = await booted(["--crowd=0", "--style=voxel", "--ticks=40", "--camera=fpv"]);
  expect(main.host.firstPerson, "--camera=fpv").toBe(true);
});

test("esc in first person frees the mouse and backspace cancels the walk", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  main.toggleFpv();
  frames(main, 0.1);
  const fpv = (): FpvCamera => main.host.pack?.fpv as FpvCamera;
  fpv().captured = true;
  // A walk along the platform it stepped off onto: the way into the
  // square meets the tram's riders walking in at its doors.
  main.player.goPoint(new Vec2(1600, 1600));
  main.driver.stepOnce();
  expect(main.player.view.moving ?? false, "walking").toBe(true);
  main.router.handle(key(KEY.ESCAPE));
  main.router.handle(key(KEY.ESCAPE, false));
  // Two ticks: a walk can read as still for a single tick on its way.
  main.driver.stepOnce();
  main.driver.stepOnce();
  expect(!fpv().captured, "Esc frees the mouse").toBe(true);
  expect(main.stack.top(), "and does nothing else: no menu").toBe(main.hud);
  expect(main.player.view.moving ?? false, "the walk goes on").toBe(true);
  fpv().captured = true;
  main.router.handle(key(KEY.BACKSPACE));
  main.router.handle(key(KEY.BACKSPACE, false));
  main.driver.stepOnce();
  expect(!fpv().captured, "Backspace frees the mouse").toBe(true);
  expect(!(main.player.view.moving ?? false), "and the walk stopped, in one press").toBe(true);
});

test("a camera preset leaves first person", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE, "--dev"]);
  arrive(main);
  main.toggleFpv();
  frames(main, 0.1);
  main.router.handle(key(KEY_T));
  main.router.handle(key(KEY_T, false));
  frames(main, 0.1);
  expect(!main.host.firstPerson, "T leaves first person").toBe(true);
  expect(main.host.cameraPreset, "for the top-down view").toBe("topdown");
});

/** With fpv-in-2d=stay, pixel art stays overhead and offers nothing. */
test("the pixel style stays overhead when set to", async () => {
  expect(parse([]).fpv_in_2d, "offers by default").toBe("offer");
  const main = await booted(["--crowd=0", "--style=pixel_art", "--fpv-in-2d=stay"]);
  arrive(main);
  main.toggleFpv();
  expect(!main.host.firstPerson, "stays overhead").toBe(true);
  const notices = main.hud.notices;
  expect(notices.length > 0 && notices[notices.length - 1].element.querySelector('button[name="Action"]') === null, "says why, offers nothing").toBe(true);
}, 120000);
