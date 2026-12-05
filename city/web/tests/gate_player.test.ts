// @vitest-environment happy-dom
// Follows city/godot/tests/test_gate_player.gd.
//
// The player gate: the local player's route through the district in every
// style — click-walk from the tram stop to the Guild hall, queue because
// it is full, get in and sit at a free desk, stand and steer in first
// person with WASD and then a stick, cross the square into the library,
// and switch styles at the hall and at the library — with every invariant
// held on every tick and the input log replaying the session byte for
// byte. Repeated as an observer, no public projection ever holds them.
//
// Godot boots main.gd on lowpoly_tropical and switches through every
// style; here main.ts boots in the test's page on the voxel pack, the one
// style this build has, and "every style" is the styles main.ts found:
// voxel alone. Input reaches the router as the page hands it over.

import { expect, test } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Vec2 } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { AXIS } from "../src/core/input_router";
import type { NavQuery } from "../src/core/nav_query";
import { Player } from "../src/core/player";
import type { Main } from "../src/main";
import { bootedMainInPage } from "./suite";

async function booted(args: string[]): Promise<Main> {
  const main = await bootedMainInPage(args);
  expect(main.hud.errorLabel.hidden, "booted: " + main.hud.errorLabel.textContent).toBe(true);
  world(main).setChecking(true);
  return main;
}

function world(main: Main): CityWorld {
  return main.driver.world as CityWorld;
}

function nav(main: Main): NavQuery {
  return main.nav as NavQuery;
}

function publicIds(main: Main): string[] {
  return Player.viewsOf(JSON.parse(world(main).projectJson("public"))).map((v) => String(v.id));
}

/** Runs the client for `seconds` of 60 fps frames, as the engine would. */
function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60.0); f++) {
    main.process(1.0 / 60.0);
    main.driver.advance(1.0 / 60.0);
  }
}

function until(main: Main, ticks: number, done: () => boolean): boolean {
  for (let i = 0; i < ticks; i++) {
    if (done()) {
      return true;
    }
    main.driver.stepOnce();
  }
  return done();
}

function roomOf(main: Main): string {
  return nav(main).roomAt(main.player.cell);
}

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

/** The W key (Godot's KEY_W), by its letter's code. */
const W = 87;

function stick(y: number): InputEvent {
  return { type: "joy_motion", device: 0, axis: AXIS.LEFT_Y, value: y };
}

/** Every pack draws the avatar where the player is. */
function switchEverywhere(main: Main, where: string): void {
  for (const dir of main.styles) {
    main.activate(dir);
    frames(main, 0.1);
    expect(main.host.pack?.nodes.has(main.player.id), `${where}: ${dir} draws the avatar`).toBe(true);
  }
  // Godot returns to lowpoly_tropical, the style it booted on; here voxel.
  for (const dir of main.styles) {
    if (dir === "voxel") {
      main.activate(dir);
    }
  }
}

function held(main: Main): void {
  expect(JSON.parse(world(main).violationsJson()), `every invariant held to tick ${world(main).tick()}`).toEqual([]);
}

test("the players route through every style", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  expect(
    until(main, 80, () => main.player.present && !(main.player.view.moving ?? false)),
    "arrived",
  ).toBe(true);
  // The player rides in on east:1, the first tram to reach the Square,
  // and steps off at 35.
  expect(roomOf(main), "at the tram stop").toBe("room:tram-stop");
  // The Guild hall's workshop fills, with a queue, by about tick 72 at
  // this seed: the story's people ride in first.
  const full = until(main, 80, () => {
    for (const room of JSON.parse(world(main).projectJson("public")).rooms) {
      if (room.id === "room:workshop" && room.occupants.length >= room.capacity && room.waiting.length > 0) {
        return true;
      }
    }
    return false;
  });
  expect(full, "the workshop is full, with a queue").toBe(true);

  // Click-walk to the hall.
  main.router.handle({ type: "mouse_button", button: 1, pressed: true, position: main.host.pack?.screenAt(new Vec2(-2600, -600)) as Vec2 });
  const seen = { queued: false };
  const inside = until(main, 260, () => {
    if ((main.player.view.queue ?? null) !== null) {
      seen.queued = true;
    }
    return roomOf(main) === "room:workshop" && (main.player.view.queue ?? null) === null && seen.queued;
  });
  expect(seen.queued, "it queued, the hall being full").toBe(true);
  expect(inside, "and got in").toBe(true);
  held(main);

  // Sit at a free desk.
  let desk = "";
  for (const s of nav(main).seats) {
    if (s.room === "room:workshop" && !main.player.unavailableSeats().has(s.id)) {
      desk = s.id;
    }
  }
  expect(desk !== "", "a free desk").toBe(true);
  main.player.goSeat(desk);
  expect(
    until(main, 60, () => main.player.view.seat === desk),
    "sitting at " + desk,
  ).toBe(true);
  switchEverywhere(main, "at the hall");
  held(main);

  // Stand and steer in first person, with WASD and then a stick.
  main.toggleFpv();
  frames(main, 0.1);
  expect(main.host.firstPerson, "first person").toBe(true);
  const from = main.player.shown;
  main.router.handle(key(W));
  frames(main, 3.0);
  main.router.handle(key(W, false));
  frames(main, 1.0);
  expect((main.player.view.seat ?? null) === null, "W stood up").toBe(true);
  const walked = main.player.shown;
  expect(walked.distanceTo(from) > 50.0, `and walked: (${from.x}, ${from.y}) → (${walked.x}, ${walked.y})`).toBe(true);
  main.host.pack?.fpv?.look(180.0, 0.0);
  main.router.handle(stick(-1.0));
  frames(main, 3.0);
  main.router.handle(stick(0.0));
  frames(main, 1.0);
  expect(main.player.shown.distanceTo(walked) > 50.0, "the stick walks too").toBe(true);
  main.toggleFpv();
  held(main);

  // Across the square into the library.
  main.player.goRoom("room:reading");
  expect(
    until(main, 240, () => roomOf(main) === "room:reading" && !(main.player.view.moving ?? false)),
    "into the library",
  ).toBe(true);
  frames(main, 0.1);
  expect(main.host.pack?.isOpen("facility:library"), "the library opens round the avatar").toBe(true);
  switchEverywhere(main, "at the library");
  held(main);

  const replay: Dict = JSON.parse(world(main).replayJson());
  expect(replay.identical, `the input log replays the session byte for byte: ${JSON.stringify(replay)}`).toBe(true);
}, 180000);

test("an observer never shows in public", async () => {
  const main = await booted(["--crowd=20", "--style=voxel", "--as=observer"]);
  expect(main.player.id, "joined as an observer").toBe("person:observer-1");
  expect(main.hud.statusText.startsWith("Observer"), "marked observer: " + main.hud.statusText).toBe(true);
  let seenPublic = false;
  for (let t = 0; t < 120; t++) {
    if (t === 30) {
      main.player.goRoom("room:workshop");
    }
    if (t === 80) {
      main.player.goRoom("room:reading");
    }
    main.driver.stepOnce();
    if (publicIds(main).includes(main.player.id)) {
      seenPublic = true;
    }
  }
  expect(main.player.present, "the observer walked the district").toBe(true);
  expect(!seenPublic, "no public projection held the observer").toBe(true);
  held(main);
  const replay: Dict = JSON.parse(world(main).replayJson());
  expect(replay.identical, `replayed byte for byte: ${JSON.stringify(replay)}`).toBe(true);
}, 180000);

