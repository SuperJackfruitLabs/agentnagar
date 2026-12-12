// @vitest-environment happy-dom
// Follows city/godot/tests/test_interact.gd.
//
// The one interaction path (interactions spec section 2): targeting in
// each view (first person within 3 m, overhead within 1.5 m and 60° of
// facing, touch), the verbs and their order with Inspect last, cycling them
// with E or Y, Go-then-Use out of reach, and the overlay for Inspect and
// Read.
//
// It boots main.gd on lowpoly_tropical, as Godot's does, in the test's page,
// as a test run does (no title: `forTool`).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import { FpvCamera } from "../src/core/fpv_camera";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2, clampf, degToRad, posmod, radToDeg, roundi } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { InputMap, InputRouter, JOY, KEY } from "../src/core/input_router";
import { Interact, OVERHEAD_HALF_ANGLE } from "../src/core/interact";
import { Motion } from "../src/core/motion";
import type { Cell, NavQuery } from "../src/core/nav_query";
import type { PlayerWorld } from "../src/core/player";
import { Player } from "../src/core/player";
import { InputGlyphs } from "../src/core/ui/input_glyphs";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import { PanelScreen } from "../src/core/ui/panel_screen";
import { StylePack } from "../src/styles/style_pack";
import { Main } from "../src/main";
import { DISTRICT, bootedMainInStyle, cityModule } from "./suite";

const NOTICEBOARD = "placement:square-noticeboard";
const FOUNTAIN = "placement:square-fountain";
const STYLE = "lowpoly_tropical";

const RIGHT = new Vec2(1, 0);
const LEFT = new Vec2(-1, 0);
const UP = new Vec2(0, -1);
const DOWN = new Vec2(0, 1);

async function booted(args: string[], prepared?: readonly string[]): Promise<Main> {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  const main = await bootedMainInStyle(args, { forTool: true, prepared });
  expect(!main.hud.errorShown(), "booted").toBe(true);
  // The district's sample panels, read beside its manifest as the page's
  // boot reads them (Godot's set_fixture_dir).
  for (const name of ["panels/guild-hall.json", "panels/library-shelves.json", "panels/square-notices.json"]) {
    (main.driver.world as CityWorld).setFixtureFile(name, readFileSync(join(DISTRICT, name), "utf8"));
  }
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

/** Steps until the player stands still in the city and no tram is by the Square (see first_person.test.ts). */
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

/** One tick, and a few frames drawn of it. */
function tick(main: Main): void {
  main.driver.stepOnce();
  frames(main, 0.05);
}

/** Walks the player (Go) to `pos` (cm) and waits for it to stand there. */
function walkTo(main: Main, pos: Vec2): void {
  main.player.goPoint(pos);
  for (let i = 0; i < 80; i++) {
    tick(main);
    if (!(main.player.view.moving ?? false) && !main.player.following) {
      break;
    }
  }
}

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

function pad(button: number, pressed = true): InputEvent {
  return { type: "joy_button", device: 0, button, pressed };
}

function thing(main: Main, id: string): Dict {
  for (const t of (main.interact as Interact).things) {
    if (t.target === id) {
      return t;
    }
  }
  return {};
}

function prompt(main: Main): string {
  return main.hud.prompt.hidden ? "" : (main.hud.promptLabel.textContent ?? "");
}

/** Passes a world's calls through, noting each command sent. */
class Recorder implements PlayerWorld {
  constructor(
    readonly world: PlayerWorld,
    readonly sent: Dict[],
  ) {}

  join(as: string, look: string): string {
    return this.world.join(as, look);
  }

  command(json: string): string {
    this.sent.push(JSON.parse(json));
    return this.world.command(json);
  }

  board(): string {
    return this.world.board();
  }

  alight(): string {
    return this.world.alight();
  }

  leave(): string {
    return this.world.leave();
  }
}

function types(sent: Dict[]): string[] {
  return sent.map((c) => String(c.type));
}

function cellPlus(c: Cell, dx: number, dy: number): Cell {
  return { x: c.x + dx, y: c.y + dy };
}

/** Godot's Vector2.angle_to. */
function angleTo(a: Vec2, b: Vec2): number {
  return Math.atan2(a.cross(b), a.dot(b));
}

// ---- Verbs ----

test("verbs follow the catalogue with inspect last", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const cases: [string, string[]][] = [
    [NOTICEBOARD, ["Read", "Inspect"]],
    ["placement:library-kiosk", ["Browse", "Inspect"]],
    ["placement:guild-hall-plaque", ["Read", "Inspect"]],
    ["placement:reading-shelf-1", ["Read", "Inspect"]],
    [FOUNTAIN, ["Sit", "Inspect"]],
    ["placement:library-steps", ["Sit", "Inspect"]],
    ["placement:park-wall-1", ["Sit", "Inspect"]],
    ["placement:park-meadow-1", ["Inspect"]],
    ["seat:p1", ["Sit", "Inspect"]],
  ];
  for (const c of cases) {
    const t = thing(main, c[0]);
    expect(Object.keys(t).length > 0, c[0] + " is something to act on").toBe(true);
    if (Object.keys(t).length > 0) {
      expect(it.verbs(it.candidateOf(t, t.anchors.length > 0 ? t.anchors[0].index : -1)), c[0]).toEqual(c[1]);
    }
  }
  expect(it.verbs({ type: "ground", target: "", kind: "ground", anchor: -1, capabilities: [], pos: new Vec2() }), "the ground").toEqual(["Walk here"]);
  expect(it.verbs({ type: "building", target: "room:workshop", kind: "guild-hall", anchor: 0, capabilities: ["enter", "inspect"], pos: new Vec2() }), "a building").toEqual(["Go in", "Inspect"]);
  expect(it.verbs(it.inUse({ target: "seat:p1", capability: "sit", anchor: 0 })), "seated").toEqual(["Stand up", "Inspect"]);
  expect(it.verbs(it.inUse({ target: NOTICEBOARD, capability: "read", anchor: 0 })), "reading: stop, open again, inspect").toEqual(["Stop reading", "Read", "Inspect"]);
  // Someone else on a seat: only inspecting is left. A taken place on a
  // rim offers its free neighbour (see the held anchor test below).
  it.taken = new Set(["seat:p1", FOUNTAIN + "#2"]);
  expect(it.verbs(it.candidateOf(thing(main, "seat:p1"), 0)), "a taken seat").toEqual(["Inspect"]);
  expect(it.verbs(it.candidateOf(thing(main, FOUNTAIN), 2)), "a taken place on the rim: a free one near").toEqual(["Sit", "Inspect"]);
  expect(it.verbs(it.candidateOf(thing(main, FOUNTAIN), 3)), "its free neighbour").toEqual(["Sit", "Inspect"]);
});

test("cycling shows each verb in turn and a new target starts again", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const board = it.candidateOf(thing(main, NOTICEBOARD), 0);
  const names = it.verbs(board);
  expect(names[it.shownVerb(board)], "first, Read").toBe("Read");
  it.cycle();
  expect(names[it.shownVerb(board)], "then Inspect").toBe("Inspect");
  it.cycle();
  expect(names[it.shownVerb(board)], "and round again").toBe("Read");
  it.cycle();
  const bench = it.candidateOf(thing(main, "seat:p1"), 0);
  expect(it.verbs(bench)[it.shownVerb(bench)], "a new target starts at its first verb").toBe("Sit");
});

test("e and y cycle and have a glyph", () => {
  InputMap.reset();
  const r = new InputRouter();
  const log: string[] = [];
  r.interact_alt.connect(() => log.push("alt"));
  for (const e of [key(KEY.E), key(KEY.E, false), pad(JOY.Y), pad(JOY.Y, false)]) {
    r.handle(e);
  }
  expect(log, "E and Y cycle").toEqual(["alt", "alt"]);
  const g = new InputGlyphs();
  expect(g.label("interact_alt"), "the keyboard's key").toBe("E");
  g.note(pad(JOY.A));
  expect(g.label("interact_alt"), "the controller's button").toBe("Y");
  expect(g.icon("interact_alt") !== null, "with its glyph").toBe(true);
});

// ---- Targeting ----

test("overhead targets the nearest anchor within 1 5 m ahead", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const rim = thing(main, FOUNTAIN);
  // The rim's west place, (-180, 0) from the fountain, where a sitter faces west.
  const west: Dict = rim.anchors.filter((a: Dict) => a.facing === 270)[0];
  const at: Vec2 = west.pos.add(new Vec2(-120, 0));
  const ahead = it.targets({ view: "overhead", at, facing: RIGHT });
  expect(ahead.length > 0 && ahead[0].target === FOUNTAIN, `facing it 1.2 m off: the rim: ${ahead.map((c) => c.target)}`).toBe(true);
  if (ahead.length > 0) {
    expect(ahead[0].anchor, "at its nearest place").toBe(west.index);
    expect(ahead[0].pos, "the reticle's point is that place").toEqual(west.pos);
  }
  expect(!it.targets({ view: "overhead", at, facing: LEFT }).some((c) => c.target === FOUNTAIN), "facing away: not the rim").toBe(true);
  // 70° off facing is outside 60°.
  const off = RIGHT.rotated(degToRad(70.0));
  expect(!it.targets({ view: "overhead", at, facing: off }).some((c) => c.target === FOUNTAIN), "70° off: not the rim").toBe(true);
  const far: Vec2 = west.pos.add(new Vec2(-160, 0));
  expect(!it.targets({ view: "overhead", at: far, facing: RIGHT }).some((c) => c.target === FOUNTAIN), "1.6 m off: out of reach").toBe(true);
});

/**
 * Standing on an anchor's own cell counts as ahead whichever way one
 * faces (for a perch as for a workstation's stand anchor): on the rim's
 * west place, facing away from the fountain, the rim is still the target,
 * at that place. Off that cell the 1.5 m and 60° rule is unchanged: one
 * cell further west, facing away, the rim is not offered; facing it, it
 * is, at its nearest place.
 */
test("standing on an anchors cell targets it facing any way", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const nav = main.nav as NavQuery;
  const rim = thing(main, FOUNTAIN);
  const west: Dict = rim.anchors.filter((a: Dict) => a.facing === 270)[0];
  const cell = nav.cellOf(west.pos);
  const on = nav.centre(cell);
  expect(on.distanceTo(west.pos) >= 1.0, `the place lies off its cell's centre: ${on.distanceTo(west.pos)}`).toBe(true);
  for (const facing of [LEFT, UP, DOWN, RIGHT]) {
    const ahead = it.targets({ view: "overhead", at: on, facing });
    expect(ahead.length > 0 && ahead[0].target === FOUNTAIN, `on the place facing (${facing.x}, ${facing.y}): the rim: ${ahead.map((c) => c.target)}`).toBe(true);
    if (ahead.length > 0 && ahead[0].target === FOUNTAIN) {
      expect(ahead[0].anchor, `facing (${facing.x}, ${facing.y}): at the place stood on`).toBe(west.index);
      expect(it.verbs(ahead[0]), `facing (${facing.x}, ${facing.y}): sit there`).toEqual(["Sit", "Inspect"]);
    }
  }
  const beside = nav.centre(cellPlus(cell, -1, 0));
  expect(!it.targets({ view: "overhead", at: beside, facing: LEFT }).some((c) => c.target === FOUNTAIN), "a cell off it, facing away: not the rim").toBe(true);
  const facingIt = it.targets({ view: "overhead", at: beside, facing: RIGHT });
  expect(facingIt.length > 0 && facingIt[0].target === FOUNTAIN && facingIt[0].anchor === west.index, "a cell off it, facing it: the rim at its nearest place").toBe(true);
});

/**
 * Review Focus 3: in the crowded plaza, with several anchors in reach,
 * the prompt names the target the reticle marks, and cycling moves only
 * through that target's verbs, never to an anchor out of reach.
 */
test("in a crowded plaza the prompt names the marked target and cycling stays in reach", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const it = main.interact as Interact;
  const nav = main.nav as NavQuery;
  // The walkable plaza cell and facing with the most anchors in reach (an
  // anchorless thing, a tree or a lamp, counts as one): by the fountain's
  // rim, between two of its places.
  let best: { n: number; cell: Cell; facing: Vec2 } = { n: 0, cell: { x: 0, y: 0 }, facing: new Vec2() };
  for (let j = 0; j < nav.rows; j++) {
    for (let i = 0; i < nav.cols; i++) {
      const c = { x: i, y: j };
      if (nav.roomAt(c) !== "room:plaza" || !nav.walkable(c) || nav.isSeatCell(c)) {
        continue;
      }
      for (let k = 0; k < 8; k++) {
        const facing = UP.rotated(degToRad(45.0 * k));
        let n = 0;
        for (const t of it.targets({ view: "overhead", at: nav.centre(c), facing })) {
          n += Math.max(1, inReach(t.thing, nav.centre(c), facing).length);
        }
        if (n > best.n) {
          best = { n, cell: c, facing };
        }
      }
    }
  }
  expect(best.n >= 2, `a spot with ${best.n} anchors in reach`).toBe(true);
  const at = nav.centre(best.cell);
  const list = it.targets({ view: "overhead", at, facing: best.facing });
  for (const c of list) {
    expect((c.pos as Vec2).distanceTo(at) <= Interact.OVERHEAD_REACH_M * 100.0 + 0.5 || c.anchor < 0, `${c.target} within reach`).toBe(true);
  }
  // In the client: stand there, face that way, and the prompt and reticle agree.
  walkTo(main, at);
  expect(main.player.cell, "standing there").toEqual(best.cell);
  main.player.view.facing = roundi(radToDeg(Math.atan2(best.facing.x, -best.facing.y)));
  frames(main, 0.05);
  let now: Dict = main.interaction.choice();
  expect("target" in now, "a target: " + JSON.stringify(Object.keys(now))).toBe(true);
  const target: Dict = now.target;
  expect(target.target, "the first in reach").toBe(list[0].target);
  const anchors = inReach(target.thing, at, best.facing);
  if (anchors.length > 0) {
    let nearest: Dict = anchors[0];
    for (const a of anchors) {
      if ((a.pos as Vec2).distanceTo(at) < (nearest.pos as Vec2).distanceTo(at)) {
        nearest = a;
      }
    }
    expect(target.anchor, `its nearest anchor of the ${anchors.length} in reach`).toBe(nearest.index);
  }
  const pack = main.host.pack as StylePack;
  expect(pack.reticle !== null && pack.reticle.visible, "marked").toBe(true);
  expect(pack.reticleGroundPos().distanceTo(target.pos) < 1.0, "the reticle on the target the prompt names").toBe(true);
  const seen = new Set<string>();
  for (let n = 0; n < 4; n++) {
    now = main.interaction.choice();
    expect([now.target.target, now.target.anchor], "cycling keeps the target and its anchor").toEqual([target.target, target.anchor]);
    expect(it.verbs(target).includes(now.text), "a verb of that target: " + now.text).toBe(true);
    seen.add(now.text);
    expect(prompt(main), "the prompt says it").toBe(now.text);
    main.router.handle(key(KEY.E));
    main.router.handle(key(KEY.E, false));
    frames(main, 1.0 / 60.0);
  }
  expect(seen.size, "every verb shown in turn: " + [...seen].join(", ")).toBe(it.verbs(target).length);
});

/**
 * A crowd of things packed closer than the district's: a noticeboard,
 * steps, a low wall, a bench seat and a street tree within a few metres.
 * From every cell round them and every facing, each target offered is in
 * reach and ahead, offered once, and the first is one the player can use
 * whenever any is; its verbs are its own.
 */
test("among many anchors only those in reach are offered", async () => {
  await cityModule();
  const layout: Dict = {
    city: {
      districts: [
        {
          id: "district:test",
          facilities: [
            {
              id: "facility:yard",
              rooms: [{ id: "room:yard", rect: { x: -600, z: -600, w: 1200, d: 1200 }, seats: [{ id: "seat:b", kind: "bench", pos: { x: -100, z: -80 }, facing: 0 }] }],
            },
          ],
          placements: [
            { id: "placement:board", kind: "noticeboard", at: { x: 0, z: -120 } },
            { id: "placement:steps", kind: "steps", at: { x: -200, z: 0 }, facing: 90 },
            { id: "placement:wall", kind: "low-wall", at: { x: 150, z: 0 }, facing: 270 },
            { id: "placement:tree", kind: "street-tree", at: { x: 100, z: -100 } },
          ],
        },
      ],
    },
  };
  const it = Interact.fromLayout(layout, StylePack.kinds(), null);
  expect(it.things.length, "five things").toBe(5);
  const reach = Interact.OVERHEAD_REACH_M * 100.0;
  let crowded = 0;
  for (let z = -400; z < 425; z += 25) {
    for (let x = -400; x < 425; x += 25) {
      const at = new Vec2(x, z);
      for (let k = 0; k < 8; k++) {
        const facing = UP.rotated(degToRad(45.0 * k));
        const list = it.targets({ view: "overhead", at, facing });
        const ids = list.map((c) => c.target);
        if (list.length >= 3) {
          crowded += 1;
        }
        for (const id of ids) {
          expect(ids.filter((i) => i === id).length, "offered once").toBe(1);
        }
        for (const c of list) {
          let spot: Vec2 = c.pos;
          if (c.anchor < 0) {
            const r: Rect2 = c.thing.boxes[0].rect;
            spot = new Vec2(clampf(at.x / 100.0, r.x, r.endX), clampf(at.y / 100.0, r.y, r.endY)).mul(100.0);
          }
          const to = spot.sub(at);
          expect(
            to.length() <= reach + 0.5 && (to.length() < 1.0 || radToDeg(Math.abs(angleTo(facing, to))) <= OVERHEAD_HALF_ANGLE + 0.01),
            `${c.target} offered from (${at.x}, ${at.y}) facing (${facing.x}, ${facing.y}) is in reach and ahead`,
          ).toBe(true);
          expect(
            it.verbs(c).every((v) => ["Sit", "Read", "Inspect"].includes(v)),
            "its own verbs",
          ).toBe(true);
        }
        if (list.some((c) => Interact.usable(c))) {
          expect(Interact.usable(list[0]), `one to use first, at (${at.x}, ${at.y})`).toBe(true);
        }
      }
    }
  }
  expect(crowded > 20, `often three or more at once (${crowded})`).toBe(true);
});

/** The anchors of `thing` within overhead reach of `at` (cm), ahead of `facing`. */
function inReach(thing: Dict, at: Vec2, facing: Vec2): Dict[] {
  return thing.anchors.filter((a: Dict) => {
    const to = (a.pos as Vec2).sub(at);
    return to.length() <= Interact.OVERHEAD_REACH_M * 100.0 && (to.length() < 1.0 || radToDeg(Math.abs(angleTo(facing, to))) <= OVERHEAD_HALF_ANGLE + 0.01);
  });
}

test("first person targets what the crosshair rests on within 3 m", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const board = thing(main, NOTICEBOARD);
  const stand: Dict = board.anchors.filter((a: Dict) => a.type === "stand")[0];
  const display: Dict = board.anchors.filter((a: Dict) => a.type === "display")[0];
  for (const c of [
    [stand.pos.add(new Vec2(0, -100)), true],
    [stand.pos.add(new Vec2(0, -400)), false],
  ] as [Vec2, boolean][]) {
    walkTo(main, c[0]);
    main.toggleFpv();
    const cam = main.host.pack?.fpv as FpvCamera;
    const eye = new Vec2(cam.position.x, cam.position.z);
    const to = (display.pos as Vec2).div(100.0).sub(eye);
    cam.yaw = FpvCamera.yawAlong(to);
    cam.pitch = -radToDeg(Math.atan2(FpvCamera.EYE_HEIGHT - 1.3, to.length()));
    cam.look(0, 0);
    frames(main, 1.0 / 60.0);
    const hit: Dict = main.interaction.fpvTarget();
    if (c[1]) {
      expect(hit.target, `${to.length().toFixed(1)} m away: the noticeboard: ${hit.target}`).toBe(NOTICEBOARD);
      expect(prompt(main), "Read").toBe("Read");
      expect(!main.hud.promptMore.hidden, "and the hint that E shows more").toBe(true);
    } else {
      expect(hit.target !== NOTICEBOARD, `${to.length().toFixed(1)} m away: out of reach: ${hit.target}`).toBe(true);
    }
    main.toggleFpv();
  }
});

test("a tap targets a placement or seat and open ground walks", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const nav = main.nav as NavQuery;
  const rim = thing(main, FOUNTAIN);
  const place: Dict = rim.anchors[3];
  let tapped = it.targets({ view: "touch", tap: (place.pos as Vec2).add(new Vec2(20, 0)) });
  expect(tapped.length === 1 && tapped[0].target === FOUNTAIN && tapped[0].anchor === place.index, "a place on the rim").toBe(true);
  tapped = it.targets({ view: "touch", tap: new Vec2(1000, -500) });
  expect(tapped.length === 1 && tapped[0].target === FOUNTAIN, "the fountain itself").toBe(true);
  tapped = it.targets({ view: "touch", tap: nav.seats[0].pos });
  expect(tapped.length === 1 && tapped[0].target === nav.seats[0].id, "a seat").toBe(true);
  const meadow = thing(main, "placement:park-meadow-1");
  expect(it.targets({ view: "touch", tap: meadow.pos }), "a meadow is walked through, not tapped").toEqual([]);
});

// ---- Acting ----

/**
 * Out of reach, A walks to the anchor and uses it on arrival; there, A
 * uses it at once; Stand up ends it.
 */
test("sitting on the fountain walks there then sits", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const nav = main.nav as NavQuery;
  const it = main.interact as Interact;
  const rim = thing(main, FOUNTAIN);
  const west: Dict = rim.anchors.filter((a: Dict) => a.facing === 270)[0];
  walkTo(main, west.pos.add(new Vec2(-300, 0)));
  const sent: Dict[] = [];
  main.player.world = new Recorder(main.player.world as PlayerWorld, sent);
  main.interaction.act(it.candidateOf(rim, west.index), 0);
  expect(sent.length, "one command now").toBe(1);
  expect(sent[0].type, "a Go to the rim").toBe("Go");
  expect(nav.cellOf(Motion.point(sent[0].to.pos)), "to its place").toEqual(nav.cellOf(west.pos));
  for (let i = 0; i < 40; i++) {
    tick(main);
    if ((main.player.view.using ?? null) !== null) {
      break;
    }
  }
  expect(types(sent), "then the Use, on arrival").toEqual(["Go", "Use"]);
  const last = sent[sent.length - 1];
  expect([last.target, last.capability, Math.trunc(last.anchor)], "sitting there").toEqual([FOUNTAIN, "sit", west.index]);
  const using = main.player.view.using;
  expect(using !== null && typeof using === "object" && using.target === FOUNTAIN && using.capability === "sit" && Math.trunc(using.anchor) === west.index, `the core has it sitting: ${JSON.stringify(using)}`).toBe(true);
  frames(main, 0.1);
  expect(prompt(main), "the prompt: Stand up").toBe("Stand up");
  expect(main.player.status(), "sitting").toBe("sitting");
  expect(main.model.occupants.get(main.player.id)?.pose, "drawn sitting").toBe("sitting");
  main.interactNow();
  tick(main);
  expect(sent[sent.length - 1].type, "A stands up").toBe("StopUsing");
  expect((main.player.view.using ?? null) === null, "no longer sitting").toBe(true);
  // On the place already: A sits at once, with no walk.
  sent.length = 0;
  frames(main, 0.1);
  main.interaction.act(it.candidateOf(rim, west.index), 0);
  expect(types(sent), "at the anchor: the Use alone").toEqual(["Use"]);
});

/** A room seat is sat on through Use too: a Go to the seat, then Use sit. */
test("a room seat is sat on through use", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const nav = main.nav as NavQuery;
  const seat = nav.seats.filter((s) => s.id === "seat:p6")[0];
  walkTo(main, seat.pos.add(new Vec2(0, 90)));
  main.player.view.facing = 0;
  frames(main, 0.05);
  expect(prompt(main), "Sit, at the bench ahead").toBe("Sit");
  const sent: Dict[] = [];
  main.player.world = new Recorder(main.player.world as PlayerWorld, sent);
  main.interactNow();
  for (let i = 0; i < 20; i++) {
    tick(main);
    if ((main.player.view.using ?? null) !== null && sent.length >= 2) {
      break;
    }
  }
  expect(types(sent), "Go to the seat, then Use").toEqual(["Go", "Use"]);
  expect(sent[0].to, "the Go takes the seat's rules").toEqual({ type: "Seat", seat: "seat:p6" });
  expect(main.player.view.seat, "seated").toBe("seat:p6");
  expect((main.player.view.using ?? {}).capability, "using it").toBe("sit");
});

/**
 * Read at the noticeboard: a Use read and the overlay, with its sample
 * content; out of reach, the walk first and the overlay on arrival.
 * Inspect sends nothing and opens the overlay.
 */
test("reading and inspecting open the overlay", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const it = main.interact as Interact;
  const board = thing(main, NOTICEBOARD);
  const stand: Dict = board.anchors.filter((a: Dict) => a.type === "stand")[0];
  walkTo(main, stand.pos.add(new Vec2(0, -300)));
  const sent: Dict[] = [];
  main.player.world = new Recorder(main.player.world as PlayerWorld, sent);
  main.interaction.act(it.candidateOf(board, 0), 0);
  expect(types(sent), "out of reach: the walk first").toEqual(["Go"]);
  expect(main.stack.top(), "no overlay yet").toBe(main.hud);
  for (let i = 0; i < 40; i++) {
    tick(main);
    if (main.stack.top() instanceof PanelScreen) {
      break;
    }
  }
  expect(types(sent), "then Use").toEqual(["Go", "Use"]);
  expect(sent[sent.length - 1].capability, "reading").toBe("read");
  const top = main.stack.top();
  expect(top instanceof PanelScreen, "the overlay opens on arrival").toBe(true);
  if (top instanceof PanelScreen) {
    const text = top.text();
    expect(text.includes("Sample") && text.includes("v0.0.3") && text.includes("Noticeboard"), "its sample notices: " + text).toBe(true);
    main.stack.pop();
  }
  tick(main);
  expect((main.player.view.using ?? {}).capability, "the core has it reading").toBe("read");
  frames(main, 0.05);
  expect(prompt(main), "the prompt: Stop reading").toBe("Stop reading");
  // Inspect: the overlay, and nothing sent.
  sent.length = 0;
  const tree: Dict = it.things.filter((t) => t.kind === "street-tree")[0];
  main.interaction.act(it.candidateOf(tree, -1), 0);
  expect(sent, "inspecting sends nothing").toEqual([]);
  const name = String(StylePack.kinds()["street-tree"].name);
  const card = main.stack.top();
  expect(card instanceof PanelScreen && card.text().includes(name), "the overlay names it").toBe(true);
});

// ---- Review round 1 ----

/** A world that notes every command and accepts it, for driving a Player by hand-made projections. */
class FakeWorld implements PlayerWorld {
  sent: Dict[] = [];

  join(_as: string, _look: string): string {
    return '{"ok": true}';
  }

  command(json: string): string {
    this.sent.push(JSON.parse(json));
    return '{"ok": true}';
  }

  board(): string {
    return '{"ok": true}';
  }

  alight(): string {
    return '{"ok": true}';
  }

  leave(): string {
    return '{"ok": true}';
  }
}

const ME = "person:you";

/** Our own view on `cell` of `nav`, walking or not. */
function meOn(nav: NavQuery, cell: Cell, moving: boolean): Dict {
  const at = nav.centre(cell);
  return { id: ME, kind: { type: "Human", tier: "Registered" }, pos: { x: Math.trunc(at.x), z: Math.trunc(at.y) }, moving, trail: [], seat: null };
}

/** A projection with `views` in the plaza. */
function plaza(views: Dict[]): Dict {
  return { rooms: [{ id: "room:plaza", capacity: 100, seats: [], occupants: views, waiting: [] }] };
}

interface Waiting {
  p: Player;
  world: FakeWorld;
  place: Cell;
  use: Dict;
}

/**
 * A player on the fountain's west side, 3 m off its place, with a Go
 * there and the Use sit waiting. The Go ends wherever the test's
 * projections put it.
 */
function waitingPlayer(main: Main): Waiting {
  const nav = main.nav as NavQuery;
  const rim = thing(main, FOUNTAIN);
  const west: Dict = rim.anchors.filter((a: Dict) => a.facing === 270)[0];
  const place = nav.cellOf(west.pos);
  const world = new FakeWorld();
  const p = new Player();
  p.world = world;
  p.id = ME;
  p.observe(plaza([meOn(nav, cellPlus(place, -12, 0), false)]), nav);
  const use = { target: FOUNTAIN, capability: "sit", anchor: west.index };
  p.goThenUse({ type: "Point", pos: { x: Math.trunc(west.pos.x), z: Math.trunc(west.pos.y) } }, use, (c) => (main.interact as Interact).atAnchor(rim, west.index, c));
  expect(types(world.sent), "the Go is sent").toEqual(["Go"]);
  expect(p.useWaiting(), "and the Use waits").toBe(true);
  return { p, world, place, use };
}

function uses(world: FakeWorld): Dict[] {
  return world.sent.filter((c) => c.type === "Use");
}

/**
 * The waiting Use goes when the walk reaches the anchor, and only then:
 * a walk that ends short drops it, unless the anchor is held by someone
 * else, where the core's refusal says so.
 */
test("the waiting use fires only at the anchor", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const nav = main.nav as NavQuery;
  // Arriving on the place: the Use.
  let w = waitingPlayer(main);
  w.p.observe(plaza([meOn(nav, cellPlus(w.place, -6, 0), true)]), nav);
  expect(uses(w.world), "not while walking").toEqual([]);
  w.p.observe(plaza([meOn(nav, w.place, false)]), nav);
  expect(uses(w.world).length, "arrived: the Use").toBe(1);
  // A walk that stops short, the place free: nothing.
  w = waitingPlayer(main);
  w.p.observe(plaza([meOn(nav, cellPlus(w.place, -6, 0), true)]), nav);
  w.p.observe(plaza([meOn(nav, cellPlus(w.place, -3, 0), false)]), nav);
  expect(uses(w.world), "stopped short: no Use").toEqual([]);
  expect(!w.p.useWaiting(), "and none waits").toBe(true);
  // Stopped short because someone sits there: the Use goes, for the
  // core's refusal to tell the player.
  w = waitingPlayer(main);
  const sitter = meOn(nav, w.place, false);
  sitter.id = "person:someone";
  sitter.using = w.use;
  w.p.observe(plaza([meOn(nav, cellPlus(w.place, -6, 0), true), sitter]), nav);
  w.p.observe(plaza([meOn(nav, cellPlus(w.place, -1, 0), false), sitter]), nav);
  expect(uses(w.world).length, "held: the Use goes to be refused").toBe(1);
  expect(w.p.lastUseHeld, "known to be held").toBe(true);
  main.hud.dismissNotices();
  main.player.lastUseHeld = true;
  main.player.lastUse = "sit";
  main.noticeEvents([{ occupant: main.player.id, kind: { type: "Rejected", command: "Use", reason: "NotAtAnchor" } }]);
  expect(main.hud.notices.length, "a notice").toBe(1);
  if (main.hud.notices.length === 1) {
    expect(main.hud.notices[0].text, "someone is already there").toBe(Main.useNotice("AnchorTaken"));
  }
});

/**
 * Every way the waiting Use is dropped: steering, cancelling, another
 * Go, a refused Go, changing look (L), and leaving the ground.
 */
test("the waiting use is dropped by anything else", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const nav = main.nav as NavQuery;
  let w = waitingPlayer(main);
  w.p.predict(0.1, RIGHT, nav);
  expect(!w.p.useWaiting(), "steering drops it").toBe(true);
  w = waitingPlayer(main);
  w.p.cancel();
  expect(!w.p.useWaiting(), "cancelling drops it").toBe(true);
  w = waitingPlayer(main);
  w.p.goPoint(nav.centre(cellPlus(w.place, -20, 0)));
  expect(!w.p.useWaiting(), "another Go drops it").toBe(true);
  w = waitingPlayer(main);
  w.p.cycleLook();
  expect(!w.p.useWaiting(), "L drops it").toBe(true);
  w = waitingPlayer(main);
  w.p.observe({ aboard: [meOn(nav, w.place, false)] }, nav);
  expect(!w.p.useWaiting(), "leaving the ground drops it").toBe(true);
  // A refused Go, through the client's notices.
  w = waitingPlayer(main);
  main.player = w.p;
  main.noticeEvents([{ occupant: ME, kind: { type: "Rejected", command: "Go", reason: "Unreachable" } }]);
  expect(!w.p.useWaiting(), "a refused Go drops it").toBe(true);
  for (let i = 0; i < 3; i++) {
    w.p.observe(plaza([meOn(nav, w.place, false)]), nav);
  }
  expect(uses(w.world), "and it never fires").toEqual([]);
});

/**
 * A room seat is reached by Go {Seat} and then Use: the loser of a race
 * for it has its Go refused, and is told why when a use was waiting on
 * that walk; a plain Go refused so tells nothing of a use.
 */
test("losing a race for a room seat says why", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  for (const reason of ["SeatTaken", "NotYourSeat"]) {
    const w = waitingPlayer(main);
    main.player = w.p;
    main.hud.dismissNotices();
    main.noticeEvents([{ occupant: ME, kind: { type: "Rejected", command: "Go", reason } }]);
    expect(!w.p.useWaiting(), `${reason}: the waiting use is dropped`).toBe(true);
    expect(main.hud.notices.length, `${reason}: a notice`).toBe(1);
    if (main.hud.notices.length === 1) {
      const want = Main.useNotice(reason === "SeatTaken" ? "AnchorTaken" : "NotYourSeat");
      expect(main.hud.notices[0].text, `${reason}: it says why`).toBe(want);
    }
    // A plain Go, with no use waiting: no notice of a use.
    main.hud.dismissNotices();
    main.noticeEvents([{ occupant: ME, kind: { type: "Rejected", command: "Go", reason } }]);
    expect(main.hud.notices.length, `${reason}: a plain Go refused tells of no use`).toBe(0);
  }
});

/**
 * A street tree standing alone: one with a walkable cell a metre south of
 * it and nothing else within 3 m of that cell. [the tree, the cell's
 * centre (cm)], or null.
 */
function loneTree(main: Main): [Dict, Vec2] | null {
  const nav = main.nav as NavQuery;
  const it = main.interact as Interact;
  for (const t of it.things) {
    if (t.kind !== "street-tree") {
      continue;
    }
    const spot = nav.centre(nav.cellOf((t.pos as Vec2).add(new Vec2(0, 100))));
    if (!nav.walkable(nav.cellOf(spot))) {
      continue;
    }
    let alone = true;
    for (const other of it.things) {
      if (other !== t && ((other.pos as Vec2).distanceTo(spot) < 300.0 || other.anchors.some((a: Dict) => (a.pos as Vec2).distanceTo(spot) < 300.0))) {
        alone = false;
        break;
      }
    }
    if (alone) {
      return [t, spot];
    }
  }
  return null;
}

/**
 * A tap or click on something that offers only Inspect (a tree, a lamp, a
 * block's lot) walks there, as on open ground: a click to walk past a
 * tree must walk. Inspect stays reachable: the act button on the tree
 * ahead, and E cycling to it on something usable.
 */
test("a tap on an inspect only thing walks and inspect stays reachable", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const lone = loneTree(main);
  expect(lone !== null, "a street tree stands alone").toBe(true);
  if (lone === null) {
    return;
  }
  const tree = lone[0];
  walkTo(main, lone[1].add(new Vec2(0, 250)));
  frames(main, 0.1);
  const sent: Dict[] = [];
  main.player.world = new Recorder(main.player.world as PlayerWorld, sent);
  const tapped = (main.interact as Interact).targets({ view: "touch", tap: tree.pos });
  expect(tapped.length === 1 && tapped[0].target === tree.target, "the tap lands on the tree").toBe(true);
  main.hud.dismissNotices();
  main.onWalkTo((main.host.pack as StylePack).screenAt(tree.pos) as Vec2);
  expect(!(main.stack.top() instanceof PanelScreen), "a tap on the tree opens no overlay").toBe(true);
  expect(types(sent), "it walks there").toEqual(["Go"]);
  for (let i = 0; i < 40; i++) {
    tick(main);
    if (!(main.player.view.moving ?? false) && !main.player.following) {
      break;
    }
  }
  // At the tree, facing it: the act button inspects it.
  walkTo(main, lone[1]);
  main.player.view.facing = 0;
  frames(main, 0.05);
  expect(prompt(main), "the tree ahead: Inspect").toBe("Inspect");
  sent.length = 0;
  main.interactNow();
  const name = String(StylePack.kinds()["street-tree"].name);
  const card = main.stack.top();
  expect(card instanceof PanelScreen && card.text().includes(name), "A inspects the tree").toBe(true);
  expect(sent, "inspecting sends nothing").toEqual([]);
  if (main.stack.top() instanceof PanelScreen) {
    main.stack.pop();
  }
  // On something usable, E steps round to Inspect.
  const board = thing(main, NOTICEBOARD);
  const stand: Dict = board.anchors.filter((a: Dict) => a.type === "stand")[0];
  walkTo(main, stand.pos);
  main.player.view.facing = posmod(Math.trunc(stand.facing), 360);
  frames(main, 0.05);
  expect(prompt(main), "at the noticeboard: Read").toBe("Read");
  for (let i = 0; i < 4; i++) {
    if (prompt(main) === "Inspect") {
      break;
    }
    main.router.handle(key(KEY.E));
    main.router.handle(key(KEY.E, false));
    frames(main, 0.05);
  }
  expect(prompt(main), "E steps round to Inspect").toBe("Inspect");
  main.interactNow();
  const board_ = main.stack.top();
  expect(board_ instanceof PanelScreen && board_.text().includes("Noticeboard"), "A inspects the noticeboard").toBe(true);
});

/**
 * Starting to read changes the verbs: the prompt starts again at the
 * first, "Stop reading", however far E had cycled.
 */
test("starting to read shows stop reading first", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const board = it.candidateOf(thing(main, NOTICEBOARD), 0);
  it.shownVerb(board);
  it.cycle();
  it.cycle();
  expect(it.verbs(board)[it.shownVerb(board)], "cycled twice: round to Read").toBe("Read");
  const reading = it.inUse({ target: NOTICEBOARD, capability: "read", anchor: 0 });
  expect(it.verbs(reading)[it.shownVerb(reading)], "reading: Stop reading first").toBe("Stop reading");
});

/**
 * Something beyond reach still stands in the way: the crosshair on it
 * offers a walk to its nearest anchor, never the ground behind it.
 */
test("a thing out of reach blocks the crosshair and offers a walk to it", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  const board = thing(main, NOTICEBOARD);
  const stand: Dict = board.anchors.filter((a: Dict) => a.type === "stand")[0];
  const display: Dict = board.anchors.filter((a: Dict) => a.type === "display")[0];
  walkTo(main, stand.pos.add(new Vec2(0, -500)));
  main.toggleFpv();
  const cam = main.host.pack?.fpv as FpvCamera;
  const eye = new Vec2(cam.position.x, cam.position.z);
  const to = (display.pos as Vec2).div(100.0).sub(eye);
  expect(to.length() > Interact.FIRST_PERSON_REACH_M, `beyond reach: ${to.length().toFixed(1)} m`).toBe(true);
  cam.yaw = FpvCamera.yawAlong(to);
  cam.pitch = -radToDeg(Math.atan2(FpvCamera.EYE_HEIGHT - 1.3, to.length()));
  cam.look(0, 0);
  frames(main, 1.0 / 60.0);
  const hit: Dict = main.interaction.fpvTarget();
  expect(hit.type, `a walk: ${hit.type}`).toBe("ground");
  const nearest: Vec2 = (stand.pos as Vec2).distanceTo(eye.mul(100.0)) < (display.pos as Vec2).distanceTo(eye.mul(100.0)) ? stand.pos : display.pos;
  const pos: Vec2 = hit.pos ?? new Vec2(Infinity, Infinity);
  expect(pos.distanceTo(nearest) < 1.0, `to its nearest anchor, not the ground behind: (${pos.x}, ${pos.y})`).toBe(true);
  expect(main.interaction.choice().text, "Walk here").toBe("Walk here");
});

// ---- Workstations ----

/**
 * A workstation (the workshop's desks, two in the reading room) is a room
 * seat whose chair is also where its computer is used, with a place behind
 * the chair to look over a shoulder: "Use computer", then "Sit", then
 * Inspect; while in use, Stand up first, and the chair's other verb to
 * switch without getting up; "Look at screen" only from behind the chair
 * of a desk someone sits at.
 */
test("a workstation offers use computer sit and from behind look at screen", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const nav = main.nav as NavQuery;
  const desk = thing(main, "seat:w2");
  expect(desk.kind, "the workshop's desks are workstations").toBe("workstation");
  expect(
    desk.anchors.map((a: Dict) => [a.index, a.type]),
    "its chair (sit and use at one point) and the place behind it",
  ).toEqual([
    [0, "sit"],
    [1, "use"],
    [3, "stand"],
  ]);
  const chair: Dict = desk.anchors[0];
  const behind: Dict = desk.anchors[2];
  expect(desk.anchors[1].pos, "sitting and using are one place").toEqual(chair.pos);
  expect((behind.pos as Vec2).distanceTo((chair.pos as Vec2).add(new Vec2(0, 60))) < 1.0, `60 cm behind the chair: (${behind.pos.x}, ${behind.pos.y})`).toBe(true);
  for (const ws of ["seat:rw1", "seat:rw2"]) {
    expect(thing(main, ws).kind, ws + " in the reading room").toBe("workstation");
  }
  it.taken = new Set();
  expect(it.verbs(it.candidateOf(desk, 0)), "a free desk").toEqual(["Use computer", "Sit", "Inspect"]);
  expect(it.verbs(it.candidateOf(desk, 1)), "at its use anchor too").toEqual(["Use computer", "Sit", "Inspect"]);
  expect(it.verbs(it.candidateOf(desk, 3)), "from behind, no one there to watch").toEqual(["Use computer", "Sit", "Inspect"]);
  // Someone sits at it (or uses it): only looking on, from behind.
  for (const held of [0, 1]) {
    it.taken = new Set(["seat:w2", `seat:w2#${held}`]);
    expect(it.verbs(it.candidateOf(desk, 0)), `held at ${held}: nothing to take at the chair`).toEqual(["Inspect"]);
    expect(it.verbs(it.candidateOf(desk, 3)), `held at ${held}: look on from behind`).toEqual(["Look at screen", "Inspect"]);
  }
  // Reserved, or walked to, but no one sits there yet: nothing to watch.
  it.taken = new Set(["seat:w2"]);
  expect(it.verbs(it.candidateOf(desk, 3)), "a desk reserved but empty").toEqual(["Inspect"]);
  it.taken = new Set();
  expect(it.verbs(it.inUse({ target: "seat:w2", capability: "use", anchor: 1 })), "using: Stand up, or just sit").toEqual(["Stand up", "Sit", "Inspect"]);
  expect(it.verbs(it.inUse({ target: "seat:w2", capability: "sit", anchor: 0 })), "sitting: Stand up, or use the computer").toEqual(["Stand up", "Use computer", "Inspect"]);
  // What acting does: a Go to the seat and a Use at its use anchor; the
  // switch, at once; looking on sends nothing.
  const far = nav.cellOf((chair.pos as Vec2).add(new Vec2(0, 300)));
  let act = it.action(it.candidateOf(desk, 3), 0, far);
  expect(act.do, "Use computer: a use").toBe("use");
  expect(act.use, "at the use anchor").toEqual({ target: "seat:w2", capability: "use", anchor: 1 });
  expect(act.go, "after a Go to the seat").toEqual({ type: "Seat", seat: "seat:w2" });
  act = it.action(it.candidateOf(desk, 0), 1, far);
  expect(act.use, "Sit: at the sit anchor").toEqual({ target: "seat:w2", capability: "sit", anchor: 0 });
  const seated = nav.cellOf(chair.pos);
  act = it.action(it.inUse({ target: "seat:w2", capability: "use", anchor: 1 }), 1, seated);
  expect([act.do, act.use, act.go], "using, Sit switches where it sits").toEqual(["use", { target: "seat:w2", capability: "sit", anchor: 0 }, null]);
  expect(it.action(it.inUse({ target: "seat:w2", capability: "use", anchor: 1 }), 0, seated), "Stand up").toEqual({ do: "stop" });
  it.taken = new Set(["seat:w2", "seat:w2#0"]);
  expect(it.action(it.candidateOf(desk, 3), 0, far), "Look at screen: the client's alone").toEqual({ do: "watch" });
});

/**
 * A placed workstation (a station's own desk, bound to it) is sat at and
 * used at one point, as a room seat's chair is, and the core holds the two
 * anchors as one place: someone at either leaves neither to take, at the
 * chair or from behind it, where "Look at screen" is offered instead of a
 * Use the core would refuse. A placement whose anchors stand apart (the
 * fountain's rim) still offers its free ones.
 */
test("a placed workstation held at either anchor offers neither use nor sit", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const desk = it.thing("placement", "placement:station-desk", StylePack.kinds().workstation, new Vec2(3100, 300), 90);
  expect(desk.anchors.map((a: Dict) => a.type), "its anchors").toEqual(["sit", "use", "display", "stand"]);
  it.taken = new Set();
  for (const anchor of [0, 1, 3]) {
    expect(it.verbs(it.candidateOf(desk, anchor)), `free, at ${anchor}`).toEqual(["Use computer", "Sit", "Inspect"]);
  }
  for (const held of [0, 1]) {
    it.taken = new Set([`placement:station-desk#${held}`]);
    expect(it.verbs(it.candidateOf(desk, 0)), `held at ${held}: nothing to take at the chair`).toEqual(["Inspect"]);
    expect(it.verbs(it.candidateOf(desk, 1)), `held at ${held}: nor at its use anchor`).toEqual(["Inspect"]);
    expect(it.verbs(it.candidateOf(desk, 3)), `held at ${held}: look on from behind`).toEqual(["Look at screen", "Inspect"]);
  }
  it.taken = new Set([FOUNTAIN + "#2"]);
  expect(it.verbs(it.candidateOf(thing(main, FOUNTAIN), 3)), "the fountain's free place").toEqual(["Sit", "Inspect"]);
});

/**
 * Ruling (final review): the anchor a use happens at skips anchors
 * someone else holds, so a free place is chosen: at the fountain's rim,
 * aimed at a place taken, the free one nearest it is offered and sat at.
 * What is offered (candidateOf) and what acting does (action) measure
 * from the same point, the place aimed at, not where the player stands,
 * so the two never pick different anchors. A room seat is sat on at its
 * own anchor, held or not (the seat rules decide), and a placed
 * workstation held at its chair has no other chair to offer.
 */
test("a held anchor is skipped for a free one", async () => {
  const main = await booted(["--crowd=0", "--as=none"]);
  const it = main.interact as Interact;
  const nav = main.nav as NavQuery;
  const rim = thing(main, FOUNTAIN);
  const sits: Dict[] = rim.anchors.filter((a: Dict) => a.type === "sit");
  expect(sits.length >= 3, `the rim has places: ${sits.length}`).toBe(true);
  const aimed = sits[0];
  let nearestFree: Dict = {};
  for (const a of sits.slice(1)) {
    if (Object.keys(nearestFree).length === 0 || (a.pos as Vec2).distanceTo(aimed.pos) < (nearestFree.pos as Vec2).distanceTo(aimed.pos)) {
      nearestFree = a;
    }
  }
  const farthest = sits
    .slice(1)
    .reduce<Dict | null>((best, a) => (best === null || (a.pos as Vec2).distanceTo(aimed.pos) > (best.pos as Vec2).distanceTo(aimed.pos) ? a : best), null) as Dict;
  it.taken = new Set([`${FOUNTAIN}#${aimed.index}`]);
  const target = it.candidateOf(rim, aimed.index);
  expect(it.verbs(target), "aimed at a place taken: the rim still offers a seat").toEqual(["Sit", "Inspect"]);
  expect(it.anchorFor(rim, "sit", aimed.index, aimed.pos), "the free place nearest it").toBe(nearestFree.index);
  // Standing by the far side of the rim, acting on that target sits at the
  // place offered, nearest the one aimed at, not nearest the player.
  const farCell = nav.cellOf(farthest.pos);
  const act = it.action(target, 0, farCell);
  expect((act.use ?? {}).anchor, "acting sits where it was offered").toBe(nearestFree.index);
  // Every place held: nothing to sit on.
  const all = new Set<string>();
  for (const a of sits) {
    all.add(`${FOUNTAIN}#${a.index}`);
  }
  it.taken = all;
  expect(it.verbs(it.candidateOf(rim, aimed.index)), "the rim full: no Sit").toEqual(["Inspect"]);
  // A room seat: its own anchor, whatever is held.
  const desk = thing(main, "seat:w2");
  it.taken = new Set(["seat:w2", "seat:w2#0"]);
  expect(it.anchorFor(desk, "sit", 0, desk.anchors[0].pos), "a room seat's own anchor").toBe(0);
  expect(it.verbs(it.candidateOf(desk, 0)), "held: not offered").toEqual(["Inspect"]);
  // A placed workstation held at its chair: no other chair.
  const station = it.thing("placement", "placement:station-desk", StylePack.kinds().workstation, new Vec2(3100, 300), 90);
  it.taken = new Set(["placement:station-desk#0"]);
  expect(it.verbs(it.candidateOf(station, 0)), "a workstation held: nothing to take").toEqual(["Inspect"]);
  expect(it.anchorFor(station, "use", 0, station.anchors[0].pos), "its use anchor, held with the chair").toBe(1);
});

/**
 * Through play: behind the desk Kai sits at (his own, w1), "Look at
 * screen", which sends nothing; once the workshop empties, behind a free
 * desk A walks to the chair and uses the computer, taking the seat (a Go,
 * then a Use at its use anchor); the controller fires use_began; Stand up
 * leaves.
 */
test("a workstation is looked on and used through play", async () => {
  const main = await booted(["--crowd=0", "--style=" + STYLE]);
  arrive(main);
  expect(untilTicks(main, () => main.player.takenAnchors().has("seat:w1#0"), 200), "Kai sits at his desk").toBe(true);
  const satAt = "seat:w1";
  const began: [string, string][] = [];
  main.interaction.use_began.connect((t, c) => began.push([t.target, c]));
  const watched: string[] = [];
  main.interaction.watch_requested.connect((t) => watched.push(t.target));
  const sent: Dict[] = [];
  main.player.world = new Recorder(main.player.world as PlayerWorld, sent);

  // Behind the agent's desk: Look at screen, and nothing sent.
  const occupied = thing(main, satAt);
  walkTo(main, occupied.anchors[2].pos);
  main.player.view.facing = 0;
  frames(main, 0.05);
  expect(prompt(main), "behind the desk Kai sits at").toBe("Look at screen");
  sent.length = 0;
  main.interactNow();
  expect(sent, "looking on sends nothing").toEqual([]);
  expect(watched, "the controller asks for watch mode").toEqual([satAt]);

  // Later the workshop empties, Kai too: behind a free desk, Use computer.
  expect(untilTicks(main, () => !main.player.takenAnchors().has("seat:w1#0"), 300), "Kai leaves").toBe(true);
  const freeDesk = "seat:w2";
  expect(!main.player.takenAnchors().has(freeDesk), freeDesk + " is free").toBe(true);
  const desk = thing(main, freeDesk);
  walkTo(main, desk.anchors[2].pos);
  main.player.view.facing = 0;
  frames(main, 0.05);
  expect(prompt(main), "behind a free desk").toBe("Use computer");
  sent.length = 0;
  main.interactNow();
  // Seated by the Go, it is shown sitting until the Use lands.
  for (let i = 0; i < 30; i++) {
    tick(main);
    const now = main.player.view.using;
    if (now !== null && typeof now === "object" && now.capability === "use" && sent.length >= 2) {
      break;
    }
  }
  expect(types(sent), "Go to the seat, then Use").toEqual(["Go", "Use"]);
  if (sent.length === 2) {
    expect(sent[0].to, "the Go takes the seat's rules").toEqual({ type: "Seat", seat: freeDesk });
    expect([sent[1].target, sent[1].capability, Math.trunc(sent[1].anchor)], "use, at its use anchor").toEqual([freeDesk, "use", 1]);
  }
  expect(main.player.view.seat, "seated").toBe(freeDesk);
  const using = main.player.view.using;
  expect(using !== null && typeof using === "object" && using.capability === "use" && Math.trunc(using.anchor) === 1, `the core has it using: ${JSON.stringify(using)}`).toBe(true);
  frames(main, 0.05);
  expect(began, "use_began, once").toEqual([[freeDesk, "use"]]);
  expect(prompt(main), "Stand up first").toBe("Stand up");
  main.interactNow();
  tick(main);
  expect(sent[sent.length - 1].type, "A stands up").toBe("StopUsing");
  expect((main.player.view.using ?? null) === null && (main.player.view.seat ?? null) === null, "up, and the seat free").toBe(true);
});

/** Ticks until `done` holds, within `most` ticks; whether it did. */
function untilTicks(main: Main, done: () => boolean, most: number): boolean {
  for (let i = 0; i < most; i++) {
    if (done()) {
      return true;
    }
    tick(main);
  }
  return done();
}

/** In pixel art the reticle marks the bench ahead, and the prompt offers it. */
test("pixel art marks the seat ahead and offers it", async () => {
  const main = await booted(["--crowd=0", "--style=pixel_art"]);
  arrive(main);
  const seat = (main.nav as NavQuery).seats.filter((x) => x.id === "seat:p6")[0];
  walkTo(main, seat.pos.add(new Vec2(0, 90)));
  main.player.view.facing = 0;
  frames(main, 0.05);
  const now = main.interaction.choice();
  expect(now.target?.target, "the bench ahead: " + String(now.target?.target)).toBe("seat:p6");
  expect(prompt(main), "Sit").toBe("Sit");
  const pack = main.host.pack as StylePack;
  expect(pack.reticle !== null && pack.reticle.visible && pack.reticleGroundPos().distanceTo(seat.pos) < 1.0, "the reticle on it").toBe(true);
}, 120000);
