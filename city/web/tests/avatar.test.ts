// @vitest-environment happy-dom
// Follows city/godot/tests/test_avatar.gd.
//
// The local player in the client: joining, the "you" marker in every
// pack, the HUD's status line, steering and clicking through the router,
// and changing look. Godot boots main.gd on its fake pack or on the real
// styles; here main.ts boots in the test's page on the style asked for,
// drawn by its own pack, and "every pack" is every style this build has.
// Where Godot
// reads where its fake pack placed the avatar (`places`), the port reads
// the avatar's node, in metres. Godot's window is the pack's view size
// here (`viewSize`, CSS pixels). Input reaches the router as the page
// hands it over.

import { expect, test } from "vitest";
import * as CityArgs from "../src/core/args";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2, isEqualApprox } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { JOY } from "../src/core/input_router";
import { Motion } from "../src/core/motion";
import type { Cell, NavQuery } from "../src/core/nav_query";
import { Player } from "../src/core/player";
import { SceneModel } from "../src/core/scene_model";
import { shown } from "../src/core/ui/screen";
import type { StylePack } from "../src/styles/style_pack";
import type { Main } from "../src/main";
import { PACKS, STYLE_DIRS, assetsOf, bootedMainInStyle, cityModule, districtManifest, styleJson } from "./suite";
import { StyleHost } from "../src/core/style_host";

async function booted(args: string[], prepared?: readonly string[]): Promise<Main> {
  const main = await bootedMainInStyle(args, { prepared });
  expect(main.hud.errorLabel.hidden, "booted: " + main.hud.errorLabel.textContent).toBe(true);
  return main;
}

function world(main: Main): CityWorld {
  return main.driver.world as CityWorld;
}

function nav(main: Main): NavQuery {
  return main.nav as NavQuery;
}

function pack(main: Main): StylePack {
  return main.host.pack as StylePack;
}

function publicIds(main: Main): string[] {
  return Player.viewsOf(JSON.parse(world(main).projectJson("public"))).map((v) => String(v.id));
}

/**
 * Whether any tram's body lies within one tram length of the district's
 * Square stop, either side (tests/suite.gd's tram_by_the_square).
 */
function tramByTheSquare(w: CityWorld): boolean {
  const lines = new Map<string, Dict>();
  for (const l of JSON.parse(w.layoutJson()).lines ?? []) {
    lines.set(l.id, l);
  }
  const p = JSON.parse(w.projectJson("public"));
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
 * Steps whole ticks until the player stands still in the city, then until
 * no tram is by the Square: the player rides in and steps off there among
 * the tram's other riders, who walk on past it, and the tests below start
 * with it standing alone and the tracks clear, as it used to arrive.
 */
function arrive(main: Main): void {
  for (let i = 0; i < 80; i++) {
    main.driver.stepOnce();
    if (main.player.present && !(main.player.view.moving ?? false)) {
      break;
    }
  }
  for (let i = 0; i < 40; i++) {
    if (!tramByTheSquare(world(main))) {
      break;
    }
    main.driver.stepOnce();
  }
  expect(!tramByTheSquare(world(main)), "the trams have left the Square").toBe(true);
}

/** Runs the client for `seconds` of 60 fps frames, as the engine would. */
function frames(main: Main, seconds: number): void {
  for (let f = 0; f < Math.round(seconds * 60.0); f++) {
    main.process(1.0 / 60.0);
    main.driver.advance(1.0 / 60.0);
  }
}

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

function add(a: Cell, b: Cell): Cell {
  return { x: a.x + b.x, y: a.y + b.y };
}

function str(v: Vec2 | Cell | null): string {
  return v === null ? "<null>" : `(${v.x}, ${v.y})`;
}

/** Where the pack drew `id`, in centimetres on the ground (Godot's fake pack's `places`). */
function placed(main: Main, id: string): Vec2 {
  const node = pack(main).nodes.get(id);
  return node === undefined ? new Vec2(NaN, NaN) : new Vec2(node.position.x * 100.0, node.position.z * 100.0);
}

/** Godot's Vector2.is_equal_approx, to the float precision of a node's position in metres. */
function approxVec(a: Vec2, b: Vec2): boolean {
  return (isEqualApprox(a.x, b.x) || Math.abs(a.x - b.x) < 1e-6) && (isEqualApprox(a.y, b.y) || Math.abs(a.y - b.y) < 1e-6);
}

const KEY_D = 68;
const KEY_L = 76;

test("launch options choose who joins and their look", () => {
  let o = CityArgs.parse([]);
  expect(o.as, "a registered person by default").toBe("registered");
  expect(o.look, "with the first look").toBe("0,0");
  o = CityArgs.parse(["--as=observer", "--look=3,1"]);
  expect([o.as, o.look], "--as and --look").toEqual(["observer", "3,1"]);
  expect(CityArgs.parse(["--as=none"]).as, "or nobody").toBe("none");
});

test("a registered join shows in public with a you marker", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  expect(main.player.id, "joined as the registered player").toBe("person:you");
  expect(main.driver.viewer, "seeing through its own eyes").toBe("person:you");
  expect(main.dev.viewerIds[0], "offered first among the viewers").toBe("person:you");
  arrive(main);
  expect(publicIds(main).includes("person:you"), "everyone can see a registered player").toBe(true);
  expect(pack(main).playerId, "the pack knows which occupant is you").toBe("person:you");
  expect(pack(main).playerMarker() !== null, "and marks it").toBe(true);
  expect(main.hud.statusText !== "", "the HUD knows the player").toBe(true);
  expect(main.hud.statusText.startsWith("Visitor"), "labelled honestly: " + main.hud.statusText).toBe(true);
  expect(shown(main.hud.fixture), "under the fixture banner").toBe(true);
});

test("an observer is marked in the hud and absent from public", async () => {
  const main = await booted(["--crowd=0", "--style=voxel", "--as=observer"]);
  expect(main.player.id, "joined as the observer").toBe("person:observer-1");
  // Through the ride in (it steps off at the Square at 35) and after.
  for (let i = 0; i < 40; i++) {
    main.driver.stepOnce();
    expect(!publicIds(main).includes("person:observer-1"), `tick ${i}: never in public`).toBe(true);
  }
  expect(main.player.present, "yet present to itself").toBe(true);
  expect(pack(main).nodes.has("person:observer-1"), "and drawn in its own view").toBe(true);
  expect(main.hud.statusText.startsWith("Observer"), "the HUD says so: " + main.hud.statusText).toBe(true);
});

test("nobody joins with as none", async () => {
  const main = await booted(["--crowd=0", "--style=voxel", "--as=none"]);
  expect(main.player.id, "no player").toBe("");
  expect(main.driver.viewer, "the public view").toBe("public");
  expect(main.hud.statusText, "no player line").toBe("");
});

test("the hud status follows the queue", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  // At this seed the Guild hall's workshop fills by about tick 35.
  let full = false;
  for (let i = 0; i < 60; i++) {
    main.driver.stepOnce();
    const p = JSON.parse(world(main).projectJson("public"));
    for (const room of p.rooms) {
      if (room.id === "room:workshop" && room.occupants.length >= room.capacity && room.waiting.length > 0) {
        full = true;
      }
    }
    if (full) {
      break;
    }
  }
  expect(full, "the workshop is full, with a queue").toBe(true);
  const inside = new Vec2(-2600, -600);
  expect(main.player.goPoint(inside).ok, "Go into the Guild hall's workshop").toBe(true);
  const seen: string[] = [];
  for (let i = 0; i < 200; i++) {
    main.driver.stepOnce();
    const line = main.hud.statusText;
    if (seen.length === 0 || seen[seen.length - 1] !== line) {
      seen.push(line);
    }
    if ((main.player.view.queue ?? null) === null && seen.some((s) => s.includes("queued")) && nav(main).roomAt(main.player.cell) === "room:workshop") {
      break;
    }
  }
  const queued = seen.filter((s) => s.includes("queued at"));
  expect(queued.length > 0, `it queued: ${JSON.stringify(seen)}`).toBe(true);
  expect(seen.includes("Visitor · walking"), "it walked there first").toBe(true);
  // GDScript's int() of the text after "queued at ": its leading digits.
  const places = queued.map((s) => parseInt(s.split("queued at ")[1], 10));
  for (let k = 1; k < places.length; k++) {
    expect(places[k] < places[k - 1], `the place counts down: ${JSON.stringify(places)}`).toBe(true);
  }
  expect(nav(main).roomAt(main.player.cell), `and it got in: ${JSON.stringify(seen)}`).toBe("room:workshop");
});

test("steering moves the avatar at once and the core follows", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  const start = placed(main, "person:you");
  const at = main.player.cell;
  main.router.handle(key(KEY_D));
  frames(main, 0.1);
  expect(placed(main, "person:you").x > start.x, "the avatar moves east before the core has heard").toBe(true);
  frames(main, 1.0);
  main.router.handle(key(KEY_D, false));
  frames(main, 1.0);
  const core = nav(main).cellOf(Motion.point(main.player.view.pos));
  expect(main.player.cell.x > at.x + 4, `it walked east: ${str(at)} to ${str(main.player.cell)}`).toBe(true);
  expect(core, "the core has it where the avatar is").toEqual(main.player.cell);
  expect(approxVec(placed(main, "person:you"), nav(main).centre(core)), "drawn there").toBe(true);
});

test("a click on the ground walks there in every pack", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"], STYLE_DIRS);
  arrive(main);
  const target = nav(main).centre(add(main.player.cell, { x: -16, y: 0 }));
  for (const dir of main.styles) {
    main.activate(dir);
    const screen = pack(main).screenAt(target);
    expect(screen !== null, dir + " shows the target on screen").toBe(true);
    const ground = pack(main).groundAt(screen as Vec2);
    expect(ground !== null && ground.distanceTo(target) < 13.0, dir + ` finds the ground under it: ${str(ground)}`).toBe(true);
  }
  main.router.handle({ type: "mouse_button", button: 1, pressed: true, position: pack(main).screenAt(target) as Vec2 });
  for (let i = 0; i < 10; i++) {
    main.driver.stepOnce();
  }
  expect(Motion.point(main.player.view.pos).distanceTo(target) < 40.0, "a Go walked it to the click").toBe(true);
});

test("steering goes where the screen says", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"], STYLE_DIRS);
  for (const dir of main.styles) {
    main.activate(dir);
    for (const preset of ["topdown", "diagonal", "street"]) {
      main.host.setCamera(preset);
      const p = pack(main);
      // Three-quarters down the screen: ground in every preset, the
      // eye-level street view included (its centre is the horizon).
      const view = p.viewSize;
      const mid = new Vec2(view.x / 2.0, view.y * 0.75);
      for (const screenDir of [new Vec2(1, 0), new Vec2(0, -1)]) {
        const want = p.groundAt(mid.add(screenDir.mul(2.0)));
        const from = p.groundAt(mid);
        expect(want !== null && from !== null, `${dir} ${preset}: the probe point is on the ground`).toBe(true);
        const got = p.groundDirection(screenDir);
        const toward = (want as Vec2).sub(from as Vec2).normalized();
        expect(got.dot(toward) > 0.99, `${dir} ${preset}: ${str(screenDir)} on screen steers ${str(got)}, toward ${str(toward)}`).toBe(true);
      }
    }
  }
});

test("l changes look by joining again", async () => {
  const main = await booted(["--crowd=0", "--style=voxel", "--look=2,3"]);
  arrive(main);
  expect(main.player.view.appearance, "the chosen look").toEqual({ outfit: "2", hair: "3" });
  main.router.handle(key(KEY_L));
  expect(main.hud.statusText.includes("changing look"), "the HUD says what is happening").toBe(true);
  let back = false;
  for (let i = 0; i < 150; i++) {
    main.driver.stepOnce();
    if (main.player.present && main.player.look === "3,0" && Object.keys(main.player.view).length > 0) {
      back = true;
      break;
    }
  }
  expect(back, "it left and joined again").toBe(true);
  expect(main.player.view.appearance, "with the next look").toEqual({ outfit: "3", hair: "0" });
  expect(pack(main).playerMarker() !== null, "still marked as you").toBe(true);
});

test("every pack marks you", async () => {
  await cityModule();
  const h = new StyleHost();
  for (const [dir, make] of Object.entries(PACKS)) {
    h.register(dir, make);
    h.setStyle(dir, styleJson(dir), assetsOf(dir));
    await h.prepare(dir);
  }
  const m = new SceneModel();
  const you = {
    id: "person:you",
    kind: { type: "Human", tier: "Registered" },
    display_name: "You",
    role: "",
    badge: null,
    appearance: { outfit: "1", hair: "2" },
    seat: null,
    presence: { headline: "Present" },
    pos: { x: 0, z: 1500 },
  };
  m.apply({ rooms: [{ id: "room:tram-stop", occupants: [you], waiting: [] }], in_transit: [], time_of_day: 600 });
  h.setAvatar("person:you");
  for (const dir of h.discover()) {
    expect(h.activate(dir, JSON.parse(districtManifest()), m, new Motion(), 0.0), dir + " builds").toBe(true);
    const p = h.pack as StylePack;
    const marker = p.playerMarker();
    expect(marker !== null, dir + " marks you").toBe(true);
    expect(marker?.parent === p.nodes.get("person:you"), dir + ": the marker moves with the avatar").toBe(true);
    expect(p.views.get("person:you")?.appearance?.palette, dir + " dresses you in your outfit").toBe("1");
    p.setPlayer("");
    expect(p.playerMarker() === null, dir + " can unmark you").toBe(true);
    p.setPlayer("person:you");
    expect(p.playerMarker() !== null, dir + " and mark you again").toBe(true);
  }
});

test("a on the pad sits at the seat ahead and stands again", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  const free = nav(main).seats.filter((s) => s.room === "room:plaza" && !main.player.unavailableSeats().has(s.id));
  expect(free.length > 0, "a free bench in the square").toBe(true);
  const bench = free[0];
  main.player.goPoint(bench.pos);
  for (let i = 0; i < 40; i++) {
    main.driver.stepOnce();
  }
  expect(Motion.point(main.player.view.pos).distanceTo(bench.pos) <= 60.0, "it stands by the bench").toBe(true);
  const a = (pressed: boolean): InputEvent => ({ type: "joy_button", device: 0, button: JOY.A, pressed });
  main.router.handle(a(true));
  for (let i = 0; i < 5; i++) {
    main.driver.stepOnce();
  }
  expect(main.player.view.seat, "A sits at it").toBe(bench.id);
  expect(main.hud.statusText.endsWith("sitting"), "the HUD says so: " + main.hud.statusText).toBe(true);
  main.router.handle(a(false));
  main.router.handle(a(true));
  main.driver.stepOnce();
  expect(main.player.view.seat ?? null, "A again stands up").toBe(null);
  expect(main.hud.statusText.endsWith("standing"), "the HUD says so: " + main.hud.statusText).toBe(true);
});

// A click walk animates exactly while the avatar is shown moving: no
// gliding on without steps at either end, and the stride matches the pace.
test("a click walk steps while it moves and only then", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  frames(main, 1.0);
  main.player.goPoint(nav(main).centre(add(main.player.cell, { x: -16, y: 0 })));
  let last = main.player.shown;
  let glides = 0;
  let treads = 0;
  let walked = 0;
  let wasWalking = false;
  let stride = 0.0;
  for (let f = 0; f < 60 * 6; f++) {
    frames(main, 1.0 / 60.0);
    // The move into this frame's position was drawn with the last
    // frame's pose and stride.
    const moved = main.player.shown.sub(last).length();
    last = main.player.shown;
    if (moved > 0.5 && !wasWalking) {
      glides += 1;
    }
    if (wasWalking && moved < 0.1) {
      treads += 1;
    }
    if (wasWalking) {
      walked += 1;
      expect(Math.abs(stride - moved * 60.0) < 20.0 || moved < 0.1, `stride ${stride.toFixed(0)} cm/s matches the ${(moved * 60.0).toFixed(0)} cm/s shown`).toBe(true);
    }
    wasWalking = pack(main).poses.get(main.player.id) === "walking";
    stride = pack(main).strides.get(main.player.id) ?? 0.0;
  }
  expect(walked > 60, `it walked (${walked} frames)`).toBe(true);
  expect(glides, "frames moving without walking").toBe(0);
  expect(treads <= 2, `frames walking without moving: ${treads}`).toBe(true);
});

// Clicking just after steering walks on from where the avatar is shown:
// the steps already taken are kept, never snatched back.
test("a click after steering never pulls the avatar back", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  frames(main, 1.0);
  const start = main.player.shown;
  // 3 m west and 1 m north: south of the tram stop are the tracks now,
  // where no one is set down.
  const target = nav(main).centre(add(main.player.cell, { x: -12, y: -4 }));
  let last = main.player.shown;
  let worst = 0.0;
  for (let f = 0; f < 60 * 8; f++) {
    main.router.steering = f < 90 ? new Vec2(1, 0) : new Vec2();
    if (f === 90) {
      main.onWalkTo(pack(main).screenAt(target) as Vec2);
    }
    frames(main, 1.0 / 60.0);
    worst = Math.max(worst, main.player.shown.sub(last).length());
    last = main.player.shown;
  }
  expect(worst < 4.0, `no frame jumps (worst ${worst.toFixed(1)} cm)`).toBe(true);
  expect(main.player.shown.distanceTo(target) < 30.0, `it got there: ${str(main.player.shown)} from ${str(target)}`).toBe(true);
  expect(start.distanceTo(target) > 200.0, "a real walk").toBe(true);
});

// Steering walks without a break in the walk cycle, tick after tick.
test("steering walks without pausing at tick boundaries", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  frames(main, 1.0);
  main.router.steering = new Vec2(1, 0);
  frames(main, 0.5);
  let breaks = 0;
  for (let f = 0; f < 60 * 3; f++) {
    frames(main, 1.0 / 60.0);
    if (pack(main).poses.get(main.player.id) !== "walking") {
      breaks += 1;
    }
  }
  expect(breaks, "frames not walking while steered on open ground").toBe(0);
});

// Esc cancels a Go even while it waits for the steered steps to be sent.
test("esc cancels a go still waiting on steered steps", async () => {
  const main = await booted(["--crowd=0", "--style=voxel"]);
  arrive(main);
  frames(main, 1.0);
  main.router.steering = new Vec2(1, 0);
  frames(main, 0.5);
  main.router.steering = new Vec2();
  const target = nav(main).centre(add(main.player.cell, { x: -12, y: 4 }));
  main.onWalkTo(pack(main).screenAt(target) as Vec2);
  main.cancel();
  frames(main, 4.0);
  expect(main.player.shown.distanceTo(target) > 200.0, `it stayed put: ${str(main.player.shown)}`).toBe(true);
});

// Overhead, the view follows a walking avatar: it never walks off the
// screen, however far it goes. Godot runs it in lowpoly_tropical and in
// pixel_art at a 1600 by 900 window; here in voxel, with the pack's view
// that size (the same shape as its default, so the camera is unchanged).
test("the view keeps a walking avatar on screen", async () => {
  for (const style of ["lowpoly_tropical", "pixel_art"]) {
    const main = await booted(["--crowd=0", "--style=" + style]);
    pack(main).viewSize = new Vec2(1600, 900);
    arrive(main);
    frames(main, 1.0);
    // Start with the avatar in the middle of the view: the district's
    // frame, which it used to start near, is centred 16 m east of the
    // square now that it reaches the Avenue stop.
    pack(main).flyTo(main.player.shown, 0.0);
    // Close in, as a player watching their avatar would.
    for (let k = 0; k < 12; k++) {
      pack(main).zoomStep(1);
    }
    frames(main, 1.0);
    const rect = new Rect2(0, 0, pack(main).viewSize.x, pack(main).viewSize.y);
    const start = main.player.shown;
    main.router.steering = new Vec2(1, 0);
    let off = 0;
    for (let f = 0; f < 60 * 25; f++) {
      frames(main, 1.0 / 60.0);
      const s = pack(main).screenAt(main.player.shown);
      if (s === null || !rect.grow(-8.0).hasPoint(s)) {
        off += 1;
      }
    }
    main.router.steering = new Vec2();
    expect(main.player.shown.distanceTo(start) > 1500.0, style + `: it walked a long way (${main.player.shown.distanceTo(start).toFixed(0)} cm)`).toBe(true);
    expect(off, style + ": frames with the avatar off screen").toBe(0);
  }
}, 120000);
