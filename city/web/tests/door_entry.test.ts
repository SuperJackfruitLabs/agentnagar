// @vitest-environment happy-dom
// Follows city/godot/tests/test_door_entry.gd.
//
// Doors let you in from any reasonable approach (spec §6, §1 success 2):
// the library form of tools/probes/door_probe.gd. For every building door
// it boots the client under the door study's conditions (seed 7, no
// crowd, from tick 300, when the rooms are open), turns real input into
// the client's steering (the router, as a stick or as keys, then the
// pack's ground direction), and walks the steering prediction in pure
// logic on the client's own grid. The core accepts every step the
// prediction takes (player.test.ts walks the rule against it), so an
// approach the prediction walks in is one the player walks in.
// First-person "Go in" is played out against the core itself.
//
// Families, each asserted at 100% and printed as a table:
// - straight in, starting across the drawn opening (−100…+100 cm for an
//   exterior door, the door's own width for an interior one), with the
//   stick;
// - the angled sweep, −80°…+80° off the door's normal in 5° steps, each
//   line crossing the door's plane at points no more than
//   CROSSING_SPACING_CM apart across its opening, with the stick;
// - in pixel art, every movement key that heads into the door (each at
//   exactly 45° to it), on the same crossing lines;
// - in the 3D styles, first person: facing the door from 3 m out, A acts
//   on the crosshair ("Go in", or "Walk here" from inside the building).
//
// All six of Godot's tests, a style each. The table goes to the console,
// as Godot's goes to its output.

import { expect, test } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Vec2, degToRad, radToDeg } from "../src/core/gd";
import { FpvCamera } from "../src/core/fpv_camera";
import type { InputEvent } from "../src/core/input_router";
import { AXIS, keycodeString } from "../src/core/input_router";
import { Motion } from "../src/core/motion";
import type { Cell, NavQuery } from "../src/core/nav_query";
import { Player } from "../src/core/player";
import { StylePack } from "../src/styles/style_pack";
import type { Main } from "../src/main";
import { STYLE_DIRS, bootedMainInStyle } from "./suite";

const SWEEP_STEP_DEG = 5;
/**
 * Lines of the sweep and the keys cross each door's plane at points this
 * far apart at most, evenly spread across its opening from
 * CROSSING_INSET_CM in from one jamb to as far in from the other.
 */
const CROSSING_SPACING_CM = 15.0;
const CROSSING_INSET_CM = 5.0;
/** Each walk starts up to this far back along its line from the door. */
const RUN_UP_CM = 300.0;
/**
 * A walk's line may pass through the door's own wall within this depth of
 * the door; beyond it, furniture in the way shortens the run-up (a player
 * stands in front of the desk, not inside it).
 */
const WALL_BAND_CM = 50.0;
/** A walk still outside after this many steps has slid past. */
const MAX_STEPS = 80;
const START_TICK = 300;

const KEY_W = 87;
const KEY_A = 65;
const KEY_S = 83;
const KEY_D = 68;

interface Door {
  door: string;
  room: string;
  from: string;
  pos: Vec2;
  inward: Vec2;
  tangent: Vec2;
  width: number;
}

interface Approach {
  dir: Vec2;
  along: number;
  label: string;
  straight?: boolean;
}

async function booted(style: string): Promise<Main> {
  const main = await bootedMainInStyle(["--crowd=0", "--seed=7", "--style=" + style, `--ticks=${START_TICK}`]);
  expect(main.hud.errorLabel.hidden, `booted ${style}: ${main.hud.errorLabel.textContent}`).toBe(true);
  land(main);
  return main;
}

/** Plays the frames that land the last projection in the client (the player observes it on the fourth). */
function land(main: Main): void {
  for (let f = 0; f < 6; f++) {
    main.process(1.0 / 60.0);
  }
}

function nav(main: Main): NavQuery {
  return main.nav as NavQuery;
}

/** Godot's Vector2.angle_to. */
function angleTo(a: Vec2, b: Vec2): number {
  return Math.atan2(a.cross(b), a.dot(b));
}

function str(v: Vec2 | Cell | null): string {
  return v === null ? "<null>" : `(${v.x}, ${v.y})`;
}

function signed(n: number): string {
  return (n >= 0 ? "+" : "") + Math.trunc(n);
}

/** "%-Ns": left-justified to `n`. */
function pad(s: string, n: number): string {
  return s.padEnd(n);
}

test("every door lets you in in lowpoly tropical", async () => {
  await checkStyle("lowpoly_tropical");
}, 300000);

test("every door lets you in in anime cel", async () => {
  await checkStyle("anime_cel");
}, 300000);

test("every door lets you in in neon noir", async () => {
  await checkStyle("neon_noir");
}, 300000);

test("every door lets you in in solarpunk", async () => {
  await checkStyle("solarpunk");
}, 300000);

test("every door lets you in in voxel", async () => {
  await checkStyle("voxel");
}, 300000);

test("every door lets you in in pixel art", async () => {
  await checkStyle("pixel_art");
}, 300000);

async function checkStyle(style: string): Promise<void> {
  const started = performance.now();
  const main = await booted(style);
  expect([...main.styles].sort(), "every style is checked").toEqual([...STYLE_DIRS].sort());
  expect(main.player.present, `${style}: the player is in the city`).toBe(true);
  const doors = buildingDoors(main);
  expect(doors.length, `${style}: the guild hall's and the library's doors, outside and in`).toBe(5);
  for (const room of ["room:workshop", "room:commons", "room:reading"]) {
    expect(!nav(main).isClosed(room), `${style}: ${room} is open at tick ${(main.driver.world as CityWorld).tick()}`).toBe(true);
  }
  const threeD = (main.host.pack as StylePack).supportsFpv();
  const lines = [`door entry, ${style} (tick ${(main.driver.world as CityWorld).tick()}): entries that ended inside / attempts`];
  lines.push(`  ${pad("door", 24)} ${pad("straight in", 12)} ${pad("sweep", 12)} ${pad("keys 45°", 12)} first person`);
  for (const d of doors) {
    const straight = family(main, d, straightIn(main, d), style + " straight in");
    const sweep = family(main, d, swept(main, d), style + " sweep");
    const keys = !threeD ? family(main, d, keyed(main, d), style + " keys") : [0, 0];
    const first = threeD ? goIn(main, d, style) : [0, 0];
    lines.push(`  ${pad(d.door, 24)} ${pad(cell(straight), 12)} ${pad(cell(sweep), 12)} ${pad(!threeD ? cell(keys) : "—", 12)} ${threeD ? cell(first) : "—"}`);
    if (!threeD) {
      expect(keys[1] > 0, `${style}: some key heads into ${d.door}`).toBe(true);
    }
  }
  lines.push(`  (${Math.round(performance.now() - started)} ms)`);
  console.log(lines.join("\n"));
}

function cell(tally: number[]): string {
  return `${tally[0]}/${tally[1]}`;
}

// ---- Doors ----

/**
 * Every door into a building's room, from outside or from another of its
 * rooms: {door, room, from, pos (cm), inward, tangent, width (cm)}.
 */
function buildingDoors(main: Main): Door[] {
  const out: Door[] = [];
  for (const dist of main.manifest.city.districts) {
    for (const f of dist.facilities) {
      const kind = CityGeometry.buildingKind(f);
      if (kind === "") {
        continue;
      }
      const ids: string[] = f.rooms.map((r: Dict) => r.id);
      for (const r of f.rooms) {
        if ((r.rect ?? null) === null) {
          continue;
        }
        for (const door of r.doors ?? []) {
          if ((door.pos ?? null) === null) {
            continue;
          }
          const rc: Dict = r.rect;
          const p = new Vec2(door.pos.x, door.pos.z);
          let inward: Vec2;
          if (Math.trunc(p.x) === Math.trunc(rc.x)) {
            inward = new Vec2(1, 0);
          } else if (Math.trunc(p.x) === Math.trunc(rc.x) + Math.trunc(rc.w)) {
            inward = new Vec2(-1, 0);
          } else if (Math.trunc(p.y) === Math.trunc(rc.z)) {
            inward = new Vec2(0, 1);
          } else {
            inward = new Vec2(0, -1);
          }
          const exterior = !ids.includes(door.to);
          const width = CityGeometry.doorWidth(door, StylePack.kinds()[kind] ?? {}, exterior) * 100.0;
          out.push({ door: door.id, room: r.id, from: door.to, pos: p, inward, tangent: new Vec2(-inward.y, inward.x), width });
        }
      }
    }
  }
  return out;
}

// ---- Approaches ----

/** Straight in with the stick, from starts every 25 cm across the drawn opening. */
function straightIn(main: Main, d: Door): Approach[] {
  const out: Approach[] = [];
  const dir = stickSteer(main, d.inward);
  const half = d.width / 2.0;
  let off = -half;
  while (off <= half + 0.01) {
    out.push({ dir, along: off, label: `straight in at ${signed(off)} cm`, straight: true });
    off += 25.0;
  }
  return out;
}

/** The angled sweep with the stick. */
function swept(main: Main, d: Door): Approach[] {
  const out: Approach[] = [];
  for (let ang = -80; ang < 81; ang += SWEEP_STEP_DEG) {
    const dir = stickSteer(main, d.inward.rotated(degToRad(ang)));
    for (const cross of crossings(d)) {
      out.push({ dir, along: cross, label: `${signed(ang)}° crossing at ${signed(cross)} cm` });
    }
  }
  return out;
}

/** Every movement key that heads into the door, alone, as the router turns it into steering. */
function keyed(main: Main, d: Door): Approach[] {
  const out: Approach[] = [];
  for (const code of [KEY_W, KEY_A, KEY_S, KEY_D]) {
    const dir = keySteer(main, code);
    if (dir.dot(d.inward) < 0.2) {
      continue;
    }
    const ang = radToDeg(angleTo(d.inward, dir));
    expect(Math.abs(Math.abs(ang) - 45.0) < 0.5, `${keycodeString(code)} is 45° to ${d.door}: ${ang.toFixed(2)}°`).toBe(true);
    for (const cross of crossings(d)) {
      out.push({ dir, along: cross, label: `${keycodeString(code)} (${ang >= 0 ? "+" : ""}${ang.toFixed(0)}°) crossing at ${signed(cross)} cm` });
    }
  }
  return out;
}

function crossings(d: Door): number[] {
  const out: number[] = [];
  const half = d.width / 2.0 - CROSSING_INSET_CM;
  const gaps = Math.ceil((2.0 * half) / CROSSING_SPACING_CM);
  for (let k = 0; k < gaps + 1; k++) {
    out.push(-half + (2.0 * half * k) / gaps);
  }
  return out;
}

/**
 * Walks each approach in pure logic and tallies the entries: [inside,
 * attempts]. Every miss is a failure, with its trace.
 */
function family(main: Main, d: Door, approaches: Approach[], what: string): number[] {
  const tally = [0, 0];
  const misses: string[] = [];
  for (const a of approaches) {
    const start = runUpStart(nav(main), d, a);
    const walk = walkIn(nav(main), start, a.dir, d.room);
    tally[1] += 1;
    if (walk.inside) {
      tally[0] += 1;
    } else {
      misses.push(`${a.label}: ${walk.why} after ${walk.cells.length - 1} steps, cells (along, in; * = door span) ${trace(nav(main), d, walk.cells)}`);
    }
  }
  expect(tally[1] > 0, `${what}: ${d.door} has approaches`).toBe(true);
  expect(tally[0], `${what}: ${d.door} lets every approach in; missed:\n    ${misses.slice(0, 6).join("\n    ")}\n  `).toBe(tally[1]);
  return tally;
}

/**
 * Where a walk along `a` begins: on its line (straight in, the line
 * `along` off the door's centre; angled, the line crossing the door's
 * plane at `along`), up to RUN_UP_CM back, but never beyond the first
 * thing in the way outside the door's wall.
 */
function runUpStart(n: NavQuery, d: Door, a: Approach): Vec2 {
  const dir = a.dir;
  const cross = d.pos.add(d.tangent.mul(a.along));
  let start = cross;
  let s = 0.0;
  while (s <= RUN_UP_CM) {
    const back = a.straight ?? false ? d.inward : dir;
    const at = cross.sub(back.mul(s));
    const depth = at.sub(d.pos).dot(d.inward);
    if (depth < -WALL_BAND_CM) {
      if (!n.walkable(n.cellOf(at))) {
        break;
      }
      start = at;
    }
    s += 5.0;
  }
  return start;
}

/**
 * The steering prediction's walk from `start` along `dir`, as the client
 * predicts it frame by frame: {inside, why, cells}. Inside is on the
 * room's floor past its door span.
 */
function walkIn(n: NavQuery, start: Vec2, dir: Vec2, room: string): { inside: boolean; why: string; cells: Cell[] } {
  const p = new Player();
  p.nav = n;
  p.reconcile(n.centre(n.cellOf(start)));
  const cells: Cell[] = [p.cell];
  while (cells.length <= MAX_STEPS) {
    // A step's worth of walking, then the cells a tick boundary sends.
    p.predict(1.0 / Player.STEPS_PER_TICK, dir, n);
    const stepped = p.cellsThisTick();
    if (stepped.length === 0) {
      return { inside: false, why: "stopped", cells };
    }
    for (const c of stepped) {
      cells.push(c);
      if (n.roomAt(c) === room && !n.inDoorSpan(c)) {
        return { inside: true, why: "", cells };
      }
    }
  }
  return { inside: false, why: "slid past", cells };
}

function trace(n: NavQuery, d: Door, cells: Cell[]): string {
  const out: string[] = [];
  for (const c of cells) {
    const q = n.centre(c).sub(d.pos);
    out.push(`(${Math.trunc(q.dot(d.tangent))},${Math.trunc(q.dot(d.inward))})${n.inDoorSpan(c) ? "*" : ""}`);
  }
  return out.join(" ");
}

// ---- Input ----

/**
 * The ground direction the client steers by for a stick held toward
 * `want` (a ground direction): the stick's screen direction is found by
 * search, pushed through the router as joypad motion (its dead zone made
 * up for), and turned into ground terms as the client does.
 */
function stickSteer(main: Main, want: Vec2): Vec2 {
  const pack = main.host.pack as StylePack;
  let best = 0.0;
  let bestMiss = Infinity;
  for (let k = 0; k < 360; k++) {
    const phi = degToRad(k);
    const miss = Math.abs(angleTo(pack.groundDirection(new Vec2(Math.cos(phi), Math.sin(phi))), want));
    if (miss < bestMiss) {
      bestMiss = miss;
      best = phi;
    }
  }
  // Then to a hundredth of a degree either side.
  const around = best;
  for (let k = -100; k < 101; k++) {
    const phi = around + degToRad(k / 100.0);
    const miss = Math.abs(angleTo(pack.groundDirection(new Vec2(Math.cos(phi), Math.sin(phi))), want));
    if (miss < bestMiss) {
      bestMiss = miss;
      best = phi;
    }
  }
  const screen = new Vec2(Math.cos(best), Math.sin(best));
  const DEAD_ZONE = 0.2;
  const released: InputEvent[] = [];
  for (const axis of [AXIS.LEFT_X, AXIS.LEFT_Y]) {
    const part = axis === AXIS.LEFT_X ? screen.x : screen.y;
    const value = Math.abs(part) < 0.001 ? 0.0 : Math.sign(part) * (DEAD_ZONE + (1.0 - DEAD_ZONE) * Math.abs(part));
    main.router.handle({ type: "joy_motion", device: 0, axis, value });
    released.push({ type: "joy_motion", device: 0, axis, value: 0.0 });
  }
  const dir = pack.groundDirection(main.router.steering);
  for (const e of released) {
    main.router.handle(e);
  }
  expect(Math.abs(angleTo(dir, want)) < degToRad(0.5), `the stick steers within half a degree of ${str(want)}: ${str(dir)}`).toBe(true);
  return dir;
}

/** The ground direction the client steers by while `code` is held. */
function keySteer(main: Main, code: number): Vec2 {
  const down: InputEvent = { type: "key", keycode: code, physical: code, pressed: true, echo: false, shift: false };
  main.router.handle(down);
  const dir = (main.host.pack as StylePack).groundDirection(main.router.steering);
  main.router.handle({ ...down, pressed: false });
  return dir;
}

// ---- First person ----

/**
 * First person, 3 m out from the door on its centre line and facing it a
 * little downward (as tools/probes/door_probe.gd's go_in): A acts on the
 * crosshair, and the core walks the player into the door's room.
 */
function goIn(main: Main, d: Door, style: string): number[] {
  const start = d.pos.sub(d.inward.mul(RUN_UP_CM));
  const p = main.player;
  expect(standAt(main, start), `${style}: stood 3 m out from ${d.door}: ${str(nav(main).centre(p.cell))}`).toBe(true);
  main.toggleFpv();
  const cam = (main.host.pack as StylePack).fpv as FpvCamera;
  cam.yaw = FpvCamera.yawAlong(d.inward);
  cam.pitch = 0.0;
  cam.look(0.0, -5.0);
  land(main);
  const hit = main.interaction.fpvTarget();
  const prompt = String(main.interaction.choice().text);
  main.interactNow();
  main.toggleFpv();
  let inside = false;
  for (let i = 0; i < 60; i++) {
    main.driver.stepOnce();
    land(main);
    const at = coreCell(main);
    if (admitted(main, d.room) && at !== null && nav(main).roomAt(at) === d.room && !nav(main).inDoorSpan(at)) {
      inside = true;
      break;
    }
  }
  const at = coreCell(main);
  expect(
    inside,
    `${style}: first person at ${d.door}, "${prompt}" (${hit.type} ${hit.target}) takes the player into ${d.room}; it is at ${str(at)} in ${at !== null ? nav(main).roomAt(at) : "?"}`,
  ).toBe(true);
  return [inside ? 1 : 0, 1];
}

/** Walks the player (Go, as a click would) to `pos` and waits there, standing up first if the last attempt sat it down. */
function standAt(main: Main, pos: Vec2): boolean {
  const p = main.player;
  if ((p.view.seat ?? null) !== null) {
    p.stopUsing();
    main.driver.stepOnce();
    land(main);
  }
  p.goPoint(pos);
  for (let i = 0; i < 80; i++) {
    main.driver.stepOnce();
    land(main);
    if (!(p.view.moving ?? false) && !p.following) {
      break;
    }
  }
  land(main);
  return nav(main).centre(p.cell).distanceTo(pos) < 40.0;
}

function coreCell(main: Main): Cell | null {
  const v = main.player.view;
  if (Object.keys(v).length === 0 || (v.pos ?? null) === null) {
    return null;
  }
  return nav(main).cellOf(Motion.point(v.pos));
}

function admitted(main: Main, room: string): boolean {
  const proj = JSON.parse((main.driver.world as CityWorld).projectJson(main.player.id));
  for (const r of proj.rooms ?? []) {
    if (r.id === room) {
      return (r.occupants ?? []).some((v: Dict) => v.id === main.player.id);
    }
  }
  return false;
}
