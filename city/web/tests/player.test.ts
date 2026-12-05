// Follows city/godot/tests/test_player.gd.
//
// The local player: its client-side walkable grid, predicted steering that
// the real core accepts cell for cell, and corrections that ease. The
// world is the browser module's CityWorld, loaded as Godot's tests load
// the extension's; cells are {x, y} (Godot's Vector2i). Godot's private
// `_rest_on` and NavQuery's `_seat_cells` are reached with a cast. One
// difference: the observer's wander takes its 30 random headings from a
// seeded generator of its own (Godot's RandomNumberGenerator, a PCG, is
// not reproduced), so its legs are not Godot's; what it asserts holds for
// any headings.

import { beforeAll, expect, test } from "vitest";
import { CityWorld } from "../src/core/city_world";
import type { CityModule } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { TAU, Vec2, degToRad, fposmod, isEqualApprox, radToDeg } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import type { Cell } from "../src/core/nav_query";
import { NavQuery } from "../src/core/nav_query";
import { Player } from "../src/core/player";
import { cityModule, districtFeed, districtManifest } from "./suite";

const FPS = 60.0;
const EAST = new Vec2(1, 0);

let mod: CityModule;

beforeAll(async () => {
  mod = await cityModule();
});

function layout(w: CityWorld): Dict {
  return JSON.parse(w.layoutJson());
}

function loaded(crowd = 0): CityWorld {
  const w = new CityWorld(mod);
  const r = JSON.parse(w.load(districtManifest(), districtFeed(), 7, crowd));
  expect(r.ok, "the district loads").toBe(true);
  return w;
}

function cell(x: number, y: number): Cell {
  return { x, y };
}

function add(a: Cell, b: Cell): Cell {
  return { x: a.x + b.x, y: a.y + b.y };
}

function same(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

function str(c: Cell | Vec2): string {
  return `(${c.x}, ${c.y})`;
}

/** Godot's Vector2.angle_to: the signed angle from `a` to `b`. */
function angleTo(a: Vec2, b: Vec2): number {
  return Math.atan2(a.cross(b), a.dot(b));
}

/** Godot's Vector2.from_angle. */
function fromAngle(a: number): Vec2 {
  return new Vec2(Math.cos(a), Math.sin(a));
}

/** Godot's Vector2.is_equal_approx. */
function approxVec(a: Vec2, b: Vec2): boolean {
  return isEqualApprox(a.x, b.x) && isEqualApprox(a.y, b.y);
}

/** "%+d": the sign always shown. */
function signed(n: number): string {
  return (n >= 0 ? "+" : "") + Math.trunc(n);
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

interface Session {
  world: CityWorld;
  nav: NavQuery;
  player: Player;
  clock: number;
  sent: Vec2[][];
  accepted: Vec2[][];
  trail?: Motion;
}

/**
 * A joined player standing still at the tram stop, and the world and grid
 * it walks. It rides in on east:1, the tram that reaches the Square
 * first, and steps off onto the tram stop.
 */
function joined(as: string, crowd = 0): Session {
  const w = loaded(crowd);
  const nav = NavQuery.fromLayout(layout(w));
  const p = new Player();
  expect(p.join(w, as, "1,2").ok, "joins as " + as).toBe(true);
  for (let i = 0; i < 80; i++) {
    w.step();
    p.observe(JSON.parse(w.projectJson(p.id)), nav);
    if (p.present && !(p.view.moving ?? false)) {
      break;
    }
  }
  expect(p.present && !(p.view.moving ?? false), "it has arrived and stands still").toBe(true);
  // It rode in and stepped off at the Square among the tram's other
  // riders, who walk on past it: the tests start once no tram is by the
  // Square and they have gone, with it standing alone and the tracks
  // clear, as it used to arrive.
  for (let i = 0; i < 40; i++) {
    if (!tramByTheSquare(w)) {
      break;
    }
    w.step();
  }
  expect(!tramByTheSquare(w), "the trams have left the Square").toBe(true);
  p.observe(JSON.parse(w.projectJson(p.id)), nav);
  // No trail replay runs here: let the display settle where it stands.
  p.predict(Player.EASE_S, new Vec2(), nav);
  return { world: w, nav, player: p, clock: 0.0, sent: [], accepted: [] };
}

/**
 * Runs `seconds` of frames at 1x, steering `steer` (a ground direction),
 * as the client does: every frame, predict, showing a Go walk from its
 * trail; on each tick boundary send the tick's cells, step the world,
 * observe the result and replay the new trail. `eachFrame` sees the
 * session after every frame.
 */
function play(s: Session, seconds: number, steer: Vec2, eachFrame: ((s: Session) => void) | null = null): void {
  const p = s.player;
  s.trail ??= new Motion();
  const trail = s.trail;
  for (let f = 0; f < Math.round(seconds * FPS); f++) {
    const replay = trail.has(p.id) ? trail.sample(p.id, s.clock).pos : null;
    p.predict(1.0 / FPS, steer, s.nav, replay);
    s.clock += 1.0 / FPS;
    if (s.clock >= 1.0 - 1e-6) {
      s.clock = 0.0;
      const was = p.view.pos ?? null;
      const sent = p.submitTick();
      s.world.step();
      const own = JSON.parse(s.world.projectJson(p.id));
      p.observe(own, s.nav);
      const moved: Dict[] = p.view.trail ?? [];
      trail.setTrack(p.id, was !== null && moved.length > 0 ? was : (p.view.pos ?? {}), moved);
      s.sent.push(sent.map((c) => s.nav.centre(c)));
      s.accepted.push(moved.map((t) => Motion.point(t)));
    }
    if (eachFrame !== null) {
      eachFrame(s);
    }
  }
}

/**
 * The grid the core derives from `rooms`, in one facility of one
 * district, and the district's `placements`, as the client loads it.
 * Rooms need only an ID and a rect, and doors an ID, a room and a
 * position. The city's entrance lies on open ground, so a patch of it is
 * laid a metre east of every room, touching none, for the core to accept
 * the layout.
 */
function coreNav(rooms: Dict[], placements: Dict[] = []): NavQuery {
  const laid: Dict[] = rooms.map((r) => {
    const room: Dict = { name: r.id, capacity: 50, ...r };
    room.doors = (r.doors ?? []).map((d: Dict) => ({ transit: { min: 1, max: 1 }, ...d }));
    return room;
  });
  let east = 0;
  for (const r of rooms) {
    east = Math.max(east, r.rect.x + r.rect.w);
  }
  const wayIn = { x: east + 100, z: rooms[0].rect.z, w: 100, d: 100 };
  laid.push({ id: "room:way-in", name: "Way in", capacity: 50, outdoor: true, rect: wayIn });
  const m = {
    schema_version: 2,
    catalogue: 1,
    city: {
      id: "city:t",
      name: "T",
      entrances: [{ x: wayIn.x + 50, z: wayIn.z + 50 }],
      districts: [{ id: "district:t", name: "T", placements, facilities: [{ id: "facility:t", name: "T", rooms: laid }] }],
    },
  };
  const feed = JSON.stringify({ record: "header", schema_version: 1, source: "fixture:test", fixture: true }) + "\n";
  const w = new CityWorld(mod);
  const r = JSON.parse(w.load(JSON.stringify(m), feed, 1, 0));
  expect(r.ok, `the rooms load: ${JSON.stringify(r)}`).toBe(true);
  return NavQuery.fromLayout(layout(w));
}

function stepsApart(a: Cell, b: Cell): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function vecsEqual(a: Vec2[], b: Vec2[]): boolean {
  return a.length === b.length && a.every((v, i) => v.equals(b[i]));
}

// ---- The walkable grid ----

test("the grid follows rooms shells and doors", () => {
  const nav = NavQuery.fromLayout(layout(loaded()));
  const plaza = nav.cellOf(new Vec2(0, 1390));
  const tram = nav.cellOf(new Vec2(0, 1410));
  expect(nav.roomAt(plaza), "north of the line is the plaza").toBe("room:plaza");
  expect(nav.roomAt(tram), "south of it is the tram stop").toBe("room:tram-stop");
  expect(nav.canStep(tram, plaza), "open ground joins open ground anywhere along the edge").toBe(true);
  // The guild hall's shell stands outside its rooms, on the square's
  // edge column.
  const hall = nav.cellOf(new Vec2(-1810, -1200));
  const wall = nav.cellOf(new Vec2(-1790, -1200));
  const paving = nav.cellOf(new Vec2(-1765, -1200));
  expect(nav.walkable(hall) && nav.walkable(paving), "the workshop and the square are both floor").toBe(true);
  expect(!nav.walkable(wall), "but the hall's wall stands between them").toBe(true);
  expect(nav.canStep(nav.cellOf(new Vec2(-1790, -600)), nav.cellOf(new Vec2(-1810, -600))), "except at its door").toBe(true);
  expect(nav.roomAt(nav.cellOf(new Vec2(0, 1810))), "the tram street lies south of the stop").toBe("room:tram-street");
  expect(!nav.walkable(nav.cellOf(new Vec2(0, -6660))), "nothing past the city's edge").toBe(true);
  expect(!nav.canStep(tram, add(tram, cell(2, 0))), "one cell at a time").toBe(true);
  const centre = nav.centre(tram);
  expect(nav.cellOf(centre), "a cell's centre is in the cell").toEqual(tram);
  expect(fposmod(centre.x - nav.origin.x, 25.0), "centres round down to whole centimetres, as the core's do").toBe(12.0);
});

test("outdoor rooms join along their shared edge as the core says", () => {
  // A hall (indoor) and a yard (outdoor) side by side, and a street
  // (outdoor) below both: no doors anywhere.
  const nav = coreNav([
    { id: "room:hall", rect: { x: 0, z: 0, w: 100, d: 100 }, doors: [] },
    { id: "room:yard", outdoor: true, rect: { x: 100, z: 0, w: 100, d: 100 }, doors: [] },
    { id: "room:street", template: "plaza", rect: { x: 0, z: 100, w: 200, d: 100 }, doors: [] },
  ]);
  expect(nav.canStep(cell(5, 2), cell(5, 4)) === false, "two cells is never one step").toBe(true);
  expect(nav.canStep(cell(5, 3), cell(5, 4)), "yard to street, no door").toBe(true);
  expect(nav.canStep(cell(4, 3), cell(5, 4)), "diagonally, all open ground").toBe(true);
  expect(!nav.canStep(cell(3, 3), cell(3, 4)), "the hall's wall to the street").toBe(true);
  expect(!nav.canStep(cell(3, 2), cell(4, 2)), "the hall's wall to the yard").toBe(true);
  expect(!nav.canStep(cell(3, 3), cell(4, 4)), "no diagonal past the hall's corner").toBe(true);
});

test("the grid leaves out placements and never cuts a corner", () => {
  // Two rooms side by side, 1 m by 2 m, with a door 50 cm down their shared
  // wall, and a bollard on the wall at x 50 (where schema 1 had a 25 cm
  // obstacle in cell (2, 0)): with the clearance it takes cells (1, 0) and
  // (2, 0).
  const nav = coreNav(
    [
      { id: "room:a", capacity: 4, rect: { x: 0, z: 0, w: 100, d: 200 }, doors: [{ id: "door:a-b", to: "room:b", pos: { x: 100, z: 50 } }] },
      { id: "room:b", capacity: 4, rect: { x: 100, z: 0, w: 100, d: 200 }, doors: [] },
    ],
    [{ id: "placement:bollard", kind: "bollard", at: { x: 50, z: 0 } }],
  );
  expect(!nav.walkable(cell(2, 0)) && !nav.walkable(cell(1, 0)), "a placement's cells are not floor").toBe(true);
  expect(nav.walkable(cell(0, 0)) && nav.walkable(cell(3, 0)), "but its neighbours are").toBe(true);
  expect(!nav.canStep(cell(1, 1), cell(2, 0)), "no step diagonally past the placement's corner").toBe(true);
  expect(nav.canStep(cell(3, 2), cell(4, 2)), "through the door span").toBe(true);
  expect(nav.canStep(cell(3, 0), cell(4, 0)), "the span reaches 50 cm along the wall").toBe(true);
  expect(!nav.canStep(cell(3, 5), cell(4, 5)), "but not through the wall beyond it").toBe(true);
  expect(!nav.canStep(cell(3, 1), cell(4, 2)), "never diagonally between rooms").toBe(true);
  nav.setHeld([cell(1, 1)]);
  expect(nav.isHeld(cell(1, 1)) && !nav.isHeld(cell(1, 2)), "held cells are known").toBe(true);
});

// ---- Prediction against the real core ----

test("predicted cells for a straight walk equal what the core accepts", () => {
  const s = joined("registered");
  const p = s.player;
  const start = p.cell;
  play(s, 4.0, EAST);
  for (let k = 0; k < s.sent.length; k++) {
    expect(s.sent[k].length, `tick ${k}: five cells, 125 cm`).toBe(5);
    expect(s.accepted[k], `tick ${k}: the core accepts every predicted cell`).toEqual(s.sent[k]);
  }
  expect(p.cell, "four ticks of walking east").toEqual(add(start, cell(20, 0)));
  expect(s.nav.cellOf(Motion.point(p.view.pos)), "the core stands where the prediction does").toEqual(p.cell);
});

/** A seeded generator of numbers in [0, 1) (mulberry32), standing in for Godot's RandomNumberGenerator. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("an observer wandering everywhere is never corrected", () => {
  const s = joined("observer", 60);
  const randf = seeded(11);
  const rooms = new Set<string>();
  for (let leg = 0; leg < 30; leg++) {
    const heading = fromAngle(randf() * TAU);
    play(s, 2.0, heading, (x) => {
      rooms.add(x.nav.roomAt(x.player.cell));
    });
  }
  for (let k = 0; k < s.sent.length; k++) {
    expect(s.accepted[k], `tick ${k}: every predicted step is one the core allows`).toEqual(s.sent[k]);
  }
  expect(rooms.size >= 2, `the walk crossed between rooms: ${JSON.stringify([...rooms])}`).toBe(true);
}, 120000);

test("walking into a wall does not move", () => {
  const s = joined("registered");
  const p = s.player;
  // South from the tram stop, across the tracks and the lane, between the
  // houses and on to the fence at the city's southern edge: the player
  // steps off east:1 at x = 6.4 m, in line with the gap between two
  // houses, so the first wall that way is the fence, 33 m on.
  play(s, 40.0, new Vec2(0, 1));
  const against = p.cell;
  expect(!s.nav.walkable(add(against, cell(0, 1))), "it walked up to the wall").toBe(true);
  play(s, 2.0, new Vec2(0, 1));
  expect(p.cell, "pressing on does not move it").toEqual(against);
  expect(s.sent[s.sent.length - 1], "and sends no steps").toEqual([]);
  expect(s.nav.cellOf(Motion.point(p.view.pos)), "the core agrees").toEqual(against);
});

test("a tap walks one metre", () => {
  const s = joined("registered");
  const p = s.player;
  const start = p.cell;
  p.predict(1.0 / FPS, EAST, s.nav);
  play(s, 2.0, new Vec2());
  expect(p.cell, "four cells for one press").toEqual(add(start, cell(4, 0)));
  expect(s.nav.cellOf(Motion.point(p.view.pos)), "and the core took them").toEqual(p.cell);
});

test("a correction eases and never jumps more than a frame", () => {
  const s = joined("registered");
  const p = s.player;
  const nav = s.nav;
  play(s, 0.5, EAST);
  const before = p.shown;
  // The core puts the player a metre away from where it predicted.
  const elsewhere = add(p.cell, cell(-4, 0));
  p.reconcile(nav.centre(elsewhere));
  expect(p.cell, "the prediction rebases on the core").toEqual(elsewhere);
  expect(approxVec(p.shown, before), "the display has not jumped").toBe(true);
  const offset = before.distanceTo(nav.centre(elsewhere));
  let last = p.shown;
  for (let f = 0; f < Math.trunc(FPS * 0.25) + 2; f++) {
    p.predict(1.0 / FPS, new Vec2(), nav);
    const moved = p.shown.distanceTo(last);
    expect(moved <= offset / (0.25 * FPS) + 0.01, `frame ${f}: moves ${moved.toFixed(2)} cm, one frame's worth of easing`).toBe(true);
    last = p.shown;
  }
  expect(approxVec(p.shown, nav.centre(elsewhere)), "after 0.25 s it is where the core says").toBe(true);
});

test("steering through a crowd is never corrected", () => {
  const s = joined("registered", 60);
  // Into the busy square, along its wall, and back out over the tram stop.
  const rooms = new Set<string>();
  for (const heading of [new Vec2(0, -1), new Vec2(-1, -1).normalized(), new Vec2(-1, 0), new Vec2(0, 1), new Vec2(1, 1).normalized()]) {
    play(s, 6.0, heading, (x) => {
      rooms.add(x.nav.roomAt(x.player.cell));
    });
  }
  for (let k = 0; k < s.sent.length; k++) {
    expect(s.accepted[k], `tick ${k}: the prediction steps round the people the core would refuse`).toEqual(s.sent[k]);
  }
  expect(rooms.has("room:plaza"), "it got into the square: " + JSON.stringify([...rooms])).toBe(true);
}, 120000);

test("drift against a crowd stays within one tick of walking", () => {
  const s = joined("registered", 60);
  const p = s.player;
  const nav = s.nav;
  play(s, 60.0, new Vec2());
  // Someone seated and settled, and a click that walks up beside them.
  let seated: { cell: Cell; id: string } | null = null;
  for (const v of Player.viewsOf(JSON.parse(s.world.projectJson(p.id)))) {
    const c = (v.pos ?? null) !== null ? nav.cellOf(Motion.point(v.pos)) : cell(0, 0);
    if ((v.seat ?? null) !== null && !(v.moving ?? false) && Player.holdsCells(v) && (seated === null || stepsApart(c, p.cell) < stepsApart(seated.cell, p.cell))) {
      seated = { cell: c, id: v.id };
    }
  }
  expect(seated !== null, "someone is sitting").toBe(true);
  const target = seated as { cell: Cell; id: string };
  expect(p.goPoint(nav.centre(target.cell)).ok, "Go to them").toBe(true);
  for (let i = 0; i < 60; i++) {
    play(s, 1.0, new Vec2());
    if (i > 1 && !p.following) {
      break;
    }
  }
  expect(stepsApart(p.cell, target.cell) <= 2, "the walk ends beside them").toBe(true);
  // Now steer into them with a prediction that cannot see people, nor
  // the seat they sit on, so the core refuses what the client predicted.
  (nav as unknown as { seatCells: Set<string> }).seatCells.clear();
  const first = s.sent.length;
  const worst = { drift: 0, jump: 0.0 };
  let last = p.shown;
  const check = (): void => {
    nav.setHeld([]);
    const core = nav.cellOf(Motion.point(p.view.pos));
    worst.drift = Math.max(worst.drift, stepsApart(p.cell, core));
    worst.jump = Math.max(worst.jump, p.shown.distanceTo(last));
    last = p.shown;
  };
  for (let leg = 0; leg < 4; leg++) {
    nav.setHeld([]);
    play(s, 1.0, nav.centre(target.cell).sub(nav.centre(p.cell)).normalized(), check);
  }
  let corrected = 0;
  for (let k = first; k < s.sent.length; k++) {
    expect(s.sent[k].length <= Player.STEPS_PER_TICK, "at most five cells a tick").toBe(true);
    if (!vecsEqual(s.accepted[k], s.sent[k])) {
      corrected += 1;
    }
  }
  expect(corrected >= 1, "the core refused steps into the seated person").toBe(true);
  expect(worst.drift <= Player.STEPS_PER_TICK, `never more than one tick of walking from the core: ${worst.drift} cells`).toBe(true);
  // One frame of walking diagonally, plus easing a whole tick's correction.
  const tickCm = 25.0 * Math.sqrt(2.0) * Player.STEPS_PER_TICK;
  const bound = tickCm / FPS + tickCm / (Player.EASE_S * FPS);
  expect(worst.jump <= bound, `it eases back, never teleports: ${worst.jump.toFixed(1)} cm in a frame`).toBe(true);
  expect(nav.cellOf(Motion.point(p.view.pos)), "and ends where the core has it").toEqual(p.cell);
}, 120000);

function restOn(p: Player, c: Cell): void {
  (p as unknown as { restOn(c: Cell): void }).restOn(c);
}

test("off grid steering draws a straight walk facing the steer", () => {
  // On an open floor the grid walks a line 20° off an axis as a staircase
  // of straight and diagonal steps; the avatar is drawn along a straight
  // line facing the way it is steered, and settles onto its cell at rest.
  const nav = coreNav([{ id: "room:open", rect: { x: 0, z: 0, w: 3000, d: 3000 } }]);
  const p = new Player();
  p.nav = nav;
  p.present = true;
  p.cell = nav.cellOf(new Vec2(400, 1500));
  restOn(p, p.cell);
  p.predict(0.1, new Vec2(), nav);
  const dir = new Vec2(Math.cos(degToRad(20.0)), -Math.sin(degToRad(20.0)));
  const start = p.shown;
  let worstOff = 0.0;
  let worstTurn = 0.0;
  let worstJump = 0.0;
  let last = p.shown;
  for (let f = 0; f < 90; f++) {
    p.predict(1.0 / 60.0, dir, nav);
    if (f % 60 === 59) {
      p.cellsThisTick();
    }
    worstOff = Math.max(worstOff, Math.abs(p.shown.sub(start).cross(dir)));
    const side = Math.abs(p.shown.sub(last).cross(dir));
    worstJump = Math.max(worstJump, side);
    last = p.shown;
    if (!p.heading.isZero()) {
      worstTurn = Math.max(worstTurn, radToDeg(Math.abs(angleTo(p.heading, dir))));
    }
  }
  expect(p.shown.sub(start).dot(dir) > 150.0, `it walked on: ${p.shown.sub(start).dot(dir).toFixed(0)} cm`).toBe(true);
  expect(worstOff < 6.0, `along a straight line (worst ${worstOff.toFixed(1)} cm off it)`).toBe(true);
  expect(worstJump < 1.5, `never shifting sideways by more than a hair a frame (${worstJump.toFixed(1)} cm)`).toBe(true);
  expect(worstTurn < 1.0, `facing the steer, not each step (worst ${worstTurn.toFixed(1)}°)`).toBe(true);
  for (let f = 0; f < 40; f++) {
    p.predict(1.0 / 60.0, new Vec2(), nav);
  }
  expect(p.shown.distanceTo(nav.centre(p.cell)) < 1.0, "at rest, on its cell").toBe(true);
});

test("sliding round a placement never jumps sideways", () => {
  // A flowerbed end-on in the way (x 620–730, z 1320–1630, where schema 1
  // had a 50 by 150 cm post) makes the walk slide round it and start a new
  // line; the drawn avatar glides across, never jumping. (A kind with no
  // anchors: this room has no way in, so an anchor in it is unreachable.)
  const nav = coreNav([{ id: "room:open", rect: { x: 0, z: 0, w: 3000, d: 3000 } }], [{ id: "placement:bed", kind: "flowerbed", at: { x: 675, z: 1475 }, facing: 90 }]);
  const p = new Player();
  p.nav = nav;
  p.present = true;
  restOn(p, nav.cellOf(new Vec2(400, 1490)));
  p.predict(0.1, new Vec2(), nav);
  const dir = new Vec2(Math.cos(degToRad(8.0)), -Math.sin(degToRad(8.0)));
  let last = p.shown;
  let worstJump = 0.0;
  for (let f = 0; f < 300; f++) {
    p.predict(1.0 / 60.0, dir, nav);
    if (f % 60 === 59) {
      p.cellsThisTick();
    }
    worstJump = Math.max(worstJump, last.distanceTo(p.shown));
    last = p.shown;
  }
  expect(p.shown.x > 850.0, `it got round the post: ${str(p.shown)}`).toBe(true);
  expect(worstJump < 4.0, `no frame moves it more than walking and a glide would (${worstJump.toFixed(1)} cm)`).toBe(true);
});

// A full room is closed to steering past its door span, as the core says:
// the prediction never walks into a full open-ground room along its edge
// (only to be pulled back every tick).
test("steering stops at the edge of a full open room", () => {
  const s = joined("registered");
  const p = s.player;
  const nav = s.nav;
  const proj = JSON.parse(s.world.projectJson(p.id));
  const full = {
    id: "crowd:9999",
    kind: { type: "SimCitizen" },
    display_name: "Someone",
    role: "",
    badge: "Simulation",
    appearance: {},
    seat: null,
    presence: { headline: "Present" },
    pos: { x: 1500, z: 1825 },
  };
  let found = false;
  for (const room of proj.rooms) {
    if (room.id === "room:tram-street") {
      room.capacity = 1;
      room.occupants = [full];
      found = true;
    }
  }
  expect(found, "the projection lists the tram street").toBe(true);
  p.observe(proj, nav);
  for (let f = 0; f < Math.trunc(3.0 * FPS); f++) {
    p.predict(1.0 / FPS, new Vec2(0, 1), nav);
    if (f % Math.trunc(FPS) === Math.trunc(FPS) - 1) {
      p.cellsThisTick();
    }
    expect(nav.roomAt(p.cell) !== "room:tram-street", `frame ${f}: not into the full tram street`).toBe(true);
  }
  expect(nav.roomAt(add(p.cell, cell(0, 1))), "it stopped at its edge").toBe("room:tram-street");
  expect(p.turnedAway, "and says the tram street is full, as the core would").toBe("room:tram-street");
});

// A room that is full, or queued for by others, is closed at its door: in
// the district at the tick the workshop is at capacity with others queued,
// steering in from the plaza stops on the threshold, the plaza's side of
// the door span. The core refuses the step onto the workshop's span
// (`RoomFull`), so the prediction never takes it, and nothing admits,
// queues or overflows the player: a steered entry tries only that room.
test("steering into a full room s door stops at the threshold", () => {
  const s = joined("registered");
  const w = s.world;
  const p = s.player;
  const nav = s.nav;
  // A step outside the workshop's plaza door, in its east wall, level
  // with the door's southern half (the queue forms from its north end).
  p.goPoint(new Vec2(-1738, -563));
  let own: Dict = {};
  for (let i = 0; i < 200; i++) {
    w.step();
    own = JSON.parse(w.projectJson(p.id));
    p.observe(own, nav);
    if (w.tick() > 60 && !(p.view.moving ?? false) && nav.isClosed("room:workshop")) {
      break;
    }
  }
  expect(nav.isClosed("room:workshop"), `the workshop is full or queued for by tick ${w.tick()}`).toBe(true);
  expect(!(p.view.moving ?? false), "standing by its door").toBe(true);
  const start = p.cell;
  let spanRow = false;
  for (let di = 1; di < 5; di++) {
    const c = add(start, cell(-di, 0));
    if (nav.roomAt(c) === "room:workshop") {
      spanRow = nav.inDoorSpan(c);
      break;
    }
  }
  expect(spanRow, `west of it lies the workshop's door span: ${str(start)}`).toBe(true);
  w.takePlayerEvents();
  const events: Dict[] = [];
  play(s, 3.0, new Vec2(-1, 0), () => {
    expect(nav.roomAt(p.cell) !== "room:workshop", `the prediction stays out: ${str(p.cell)}`).toBe(true);
    let taken: unknown = null;
    try {
      taken = JSON.parse(w.takePlayerEvents());
    } catch {
      taken = null;
    }
    if (Array.isArray(taken)) {
      events.push(...taken);
    }
  });
  const at = nav.cellOf(Motion.point(p.view.pos));
  expect(nav.roomAt(at), "the core has it on the plaza").toBe("room:plaza");
  expect(nav.inDoorSpan(at), `at the threshold, on the door span: ${str(at)}`).toBe(true);
  expect(nav.roomAt(add(at, cell(-1, 0))), "the workshop's span beyond it").toBe("room:workshop");
  expect(p.cell, "and the prediction agrees").toEqual(at);
  expect(p.turnedAway, "turned away at the workshop's door, as the core would").toBe("room:workshop");
  const kinds = events.map((e) => String(e.kind.type));
  for (const kind of ["Rejected", "Waitlisted", "Overflowed", "Admitted"]) {
    expect(!kinds.includes(kind), `no ${kind}: ${JSON.stringify(kinds)}`).toBe(true);
  }
});

// ---- Doors ----

const INWARDS: Cell[] = [cell(1, 0), cell(-1, 0), cell(0, 1), cell(0, -1)];

/**
 * A hall and a lobby, each 6 by 12 m, sharing a wall with no shell in it,
 * and a metre-wide door in its middle at (600, 600): the hall lies on the
 * `inward` side of the wall. Walking in is walking along `inward`.
 */
function doorNav(inward: Cell): NavQuery {
  const halves =
    inward.x !== 0
      ? [
          { x: 0, z: 0, w: 600, d: 1200 },
          { x: 600, z: 0, w: 600, d: 1200 },
        ]
      : [
          { x: 0, z: 0, w: 1200, d: 600 },
          { x: 0, z: 600, w: 1200, d: 600 },
        ];
  const hall = inward.x + inward.y > 0 ? halves[1] : halves[0];
  const lobby = inward.x + inward.y > 0 ? halves[0] : halves[1];
  return coreNav([
    { id: "room:hall", rect: hall, doors: [{ id: "door:hall-lobby", to: "room:lobby", pos: { x: 600, z: 600 } }] },
    { id: "room:lobby", rect: lobby, doors: [] },
  ]);
}

function insideHall(nav: NavQuery, c: Cell): boolean {
  return nav.roomAt(c) === "room:hall" && !nav.inDoorSpan(c);
}

/**
 * The cells a steered walk from `start` along `dir` predicts, frame by
 * frame, until it is on the hall's floor past the door span, stops, or
 * has taken `most` steps.
 */
function steeredWalk(nav: NavQuery, start: Vec2, dir: Vec2, most = 60): Cell[] {
  const p = new Player();
  p.nav = nav;
  p.reconcile(nav.centre(nav.cellOf(start)));
  const cells: Cell[] = [p.cell];
  while (cells.length <= most) {
    p.predict(1.0 / Player.STEPS_PER_TICK, dir, nav);
    const stepped = p.cellsThisTick();
    if (stepped.length === 0) {
      break;
    }
    for (const c of stepped) {
      const from = cells[cells.length - 1];
      expect(nav.canStep(from, c), `every step is one the core allows: ${str(from)} to ${str(c)}`).toBe(true);
      cells.push(c);
      if (insideHall(nav, c)) {
        return cells;
      }
    }
  }
  return cells;
}

function asVec(c: Cell): Vec2 {
  return new Vec2(c.x, c.y);
}

// Walking into a door at an angle goes in. A step between rooms must be
// straight across the door span, never diagonal, so the walk's preferred
// diagonal is refused at the threshold; the step through the door goes
// before a slide along the wall, whichever way the door faces.
test("at every door orientation the 45 50 and 60 degree approaches get in", () => {
  for (const inward of INWARDS) {
    const nav = doorNav(inward);
    for (const ang of [-60, -50, -45, 45, 50, 60]) {
      const dir = asVec(inward).rotated(degToRad(ang));
      const cells = steeredWalk(nav, new Vec2(600, 600).sub(dir.mul(250.0)), dir);
      const threshold = cells.filter((c) => nav.roomAt(c) === "room:lobby" && nav.inDoorSpan(c)).length;
      const end = cells[cells.length - 1];
      expect(insideHall(nav, end), `facing ${str(inward)}, ${signed(ang)}°: in the hall, not at ${str(end)}`).toBe(true);
      expect(threshold <= 2, `facing ${str(inward)}, ${signed(ang)}°: through the door, not along its threshold (${threshold} span cells)`).toBe(true);
    }
  }
});

// Walking at an angle into the door of a room that is closed (full, or
// queued for), the walk's diagonal is refused by the grid and the step
// onto the span by the closed room: it stays out, and says why rather
// than sliding silently along the threshold.
test("an angled walk into a closed room s door says it is full", () => {
  for (const inward of INWARDS) {
    const nav = doorNav(inward);
    nav.setClosed(["room:hall"]);
    for (const ang of [-50, -45, 45, 50]) {
      const dir = asVec(inward).rotated(degToRad(ang));
      const p = new Player();
      p.nav = nav;
      p.reconcile(nav.centre(nav.cellOf(new Vec2(600, 600).sub(dir.mul(250.0)))));
      let told = false;
      for (let f = 0; f < 40; f++) {
        p.predict(1.0 / Player.STEPS_PER_TICK, dir, nav);
        p.cellsThisTick();
        told = told || p.turnedAway === "room:hall";
        expect(nav.roomAt(p.cell) !== "room:hall", `facing ${str(inward)}, ${signed(ang)}°: kept out of the hall`).toBe(true);
      }
      expect(told, `facing ${str(inward)}, ${signed(ang)}°: told the hall is full`).toBe(true);
    }
  }
});

/**
 * Walking along a façade past a door, one or two cells out from the wall,
 * keeps to the lobby: a door ranks before a slide only for a walk that
 * heads through it, never for one going past. With `held`, someone stands
 * on the walk's line level with the doorway, so the walk slides round
 * them there, and still not in.
 */
function walkPastDoor(nav: NavQuery, inward: Cell, outCells: number, alongSign: number, held: boolean): void {
  const wall = new Vec2(600, 600);
  const into = asVec(inward);
  const along = new Vec2(-into.y, into.x).mul(alongSign);
  const line = wall.sub(into.mul(NavQuery.CELL * outCells - NavQuery.CELL * 0.5));
  nav.setHeld(held ? [nav.cellOf(line)] : []);
  const p = new Player();
  p.nav = nav;
  p.reconcile(nav.centre(nav.cellOf(line.sub(along.mul(300.0)))));
  const label = `facing ${str(inward)}, ${outCells} out, along ${str(along)}${held ? ", held" : ""}`;
  for (let f = 0; f < 60; f++) {
    p.predict(1.0 / Player.STEPS_PER_TICK, along, nav);
    p.cellsThisTick();
    expect(nav.roomAt(p.cell), `${label}: in the lobby at ${str(p.cell)}`).toBe("room:lobby");
    expect(p.turnedAway, `${label}: nothing turned it away`).toBe("");
  }
  expect(nav.centre(p.cell).sub(wall).dot(along) > 150.0, `${label}: it walked on past the door to ${str(p.cell)}`).toBe(true);
}

test("walking along a facade past a door never goes in", () => {
  for (const inward of INWARDS) {
    for (const outCells of [1, 2]) {
      for (const alongSign of [-1, 1]) {
        walkPastDoor(doorNav(inward), inward, outCells, alongSign, false);
      }
    }
  }
});

test("sliding round someone level with a doorway never goes in", () => {
  for (const inward of INWARDS) {
    for (const outCells of [1, 2]) {
      for (const alongSign of [-1, 1]) {
        walkPastDoor(doorNav(inward), inward, outCells, alongSign, true);
      }
    }
  }
});

// Pushed straight into the wall with the doorway one cell to the side,
// the walk steps across to it and goes in, as the jamb would guide a body
// that wide; two cells off, it stays against the wall.
test("a walk pushed into the wall beside a doorway is guided in", () => {
  for (const inward of INWARDS) {
    const nav = doorNav(inward);
    const dir = asVec(inward);
    const along = new Vec2(-dir.y, dir.x);
    for (const off of [-62.0, 62.0]) {
      const cells = steeredWalk(nav, new Vec2(600, 600).sub(dir.mul(250.0)).add(along.mul(off)), dir);
      const end = cells[cells.length - 1];
      expect(insideHall(nav, end), `facing ${str(inward)}, ${signed(off)} cm off: in the hall, not at ${str(end)}`).toBe(true);
    }
    for (const off of [-87.0, 87.0]) {
      const cells = steeredWalk(nav, new Vec2(600, 600).sub(dir.mul(250.0)).add(along.mul(off)), dir);
      const end = cells[cells.length - 1];
      expect(nav.roomAt(end), `facing ${str(inward)}, ${signed(off)} cm off: it stays in the lobby`).toBe("room:lobby");
      expect(!nav.canStep(end, add(end, inward)), "against the wall").toBe(true);
    }
  }
});

// In the district, a steered walk at 45° into the workshop's plaza door
// (pixel art's W) goes straight through it: the core accepts every
// predicted cell and admits the player, which never walked along the
// threshold.
test("a steered walk at 45 degrees goes through the workshop door", () => {
  const s = joined("registered");
  const w = s.world;
  const p = s.player;
  const nav = s.nav;
  const door = new Vec2(-1800, -600);
  const dir = new Vec2(-1, 0).rotated(degToRad(45.0));
  p.goPoint(door.sub(dir.mul(300.0)));
  for (let i = 0; i < 80; i++) {
    w.step();
    p.observe(JSON.parse(w.projectJson(p.id)), nav);
    if (!(p.view.moving ?? false) && !p.following) {
      break;
    }
  }
  expect(!nav.isClosed("room:workshop"), `the workshop is open at tick ${w.tick()}`).toBe(true);
  const first = s.sent.length;
  const cells: Cell[] = [];
  play(s, 5.0, dir, () => {
    if (cells.length === 0 || !same(cells[cells.length - 1], p.cell)) {
      cells.push(p.cell);
    }
  });
  for (let k = first; k < s.sent.length; k++) {
    expect(s.accepted[k], `tick ${k}: the core accepts every predicted cell`).toEqual(s.sent[k]);
  }
  const own = JSON.parse(w.projectJson(p.id));
  let admitted = false;
  for (const room of own.rooms) {
    if (room.id === "room:workshop") {
      admitted = room.occupants.some((v: Dict) => v.id === p.id);
    }
  }
  expect(admitted, `the core admitted it to the workshop: ${JSON.stringify(cells)}`).toBe(true);
  const threshold = cells.filter((c) => nav.roomAt(c) === "room:plaza" && nav.inDoorSpan(c)).length;
  expect(threshold <= 2, `it went through the door, not along its threshold: ${JSON.stringify(cells)}`).toBe(true);
});
