// Follows city/godot/tests/test_nav_query.gd.
//
// The client's copy of the walkable grid: loaded from the core's, it agrees
// with the core cell for cell, follows the cells placements change, and
// tells ground clear of the walkable floor.

import { describe, expect, test, vi } from "vitest";
import { clearOfWalkable } from "../src/core/city_geometry";
import { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Rect2 } from "../src/core/gd";
import type { Cell } from "../src/core/nav_query";
import { NavQuery } from "../src/core/nav_query";
import { cityModule, districtFeed, districtManifest } from "./suite";

/** The neighbours CityWorld.gridAnswers reports steps to, in its order. */
const STEPS: Cell[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
];

async function loaded(): Promise<CityWorld> {
  const w = new CityWorld(await cityModule());
  const r = JSON.parse(w.load(districtManifest(), districtFeed(), 7, 0));
  expect(r.ok, "the district loads").toBe(true);
  return w;
}

function navOf(w: CityWorld): NavQuery {
  return NavQuery.fromLayout(JSON.parse(w.layoutJson()));
}

/** Every cell's room index, or -1, row by row. */
function roomsOf(nav: NavQuery): number[] {
  const out: number[] = [];
  for (let j = 0; j < nav.rows; j++) {
    for (let i = 0; i < nav.cols; i++) {
      out.push(nav.roomIds.indexOf(nav.roomAt({ x: i, y: j })));
    }
  }
  return out;
}

/** GDScript's == on two arrays of numbers. */
function same(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, k) => v === b[k]);
}

/**
 * A grid of 4 by 2 cells, one open-air room, whose ground level's runs
 * cover `runs`.
 */
function tinyGrid(runs: number[][]): Dict {
  return { origin: { x: 0, z: 0 }, cols: 4, rows: 2, rooms: ["room:a"], outdoor: [true], levels: [{ rooms: runs }], spans: [], seats: [] };
}

describe("nav query", () => {
  test("the loaded grid agrees with the core on every cell", async () => {
    const w = await loaded();
    const nav = navOf(w);
    const answers = w.gridAnswers();
    expect(nav.cols > 0 && nav.rows > 0, "the grid has cells").toBe(true);
    expect(answers.length, "the core answers for every cell").toBe(nav.cols * nav.rows);
    const wrong: unknown[][] = [];
    const counts = { floor: 0, span: 0, seat: 0, steps: 0, allowed: 0 };
    for (let k = 0; k < answers.length; k++) {
      const c = { x: k % nav.cols, y: Math.trunc(k / nav.cols) };
      const a = answers[k];
      const room = (a & 0xffff) - 1;
      const span = ((a >> 16) & 1) === 1;
      const seat = ((a >> 17) & 1) === 1;
      counts.floor += room >= 0 ? 1 : 0;
      counts.span += span ? 1 : 0;
      counts.seat += seat ? 1 : 0;
      if (
        nav.walkable(c) !== (room >= 0) ||
        nav.roomAt(c) !== (room >= 0 ? nav.roomIds[room] : "") ||
        nav.inDoorSpan(c) !== span ||
        nav.isSeatCell(c) !== seat
      ) {
        wrong.push(["cell", c]);
      }
      if (k % 7 !== 0) {
        continue;
      }
      for (let n = 0; n < STEPS.length; n++) {
        const to = { x: c.x + STEPS[n].x, y: c.y + STEPS[n].y };
        const allowed = ((a >> (18 + n)) & 1) === 1;
        const toK = to.y * nav.cols + to.x;
        const toSeat = to.x >= 0 && to.y >= 0 && to.x < nav.cols && to.y < nav.rows && ((answers[toK] >> 17) & 1) === 1;
        counts.steps += 1;
        counts.allowed += allowed ? 1 : 0;
        if (nav.canStep(c, to, true) !== allowed) {
          wrong.push(["step to a destination", c, to]);
        }
        // A step is never steered onto a seat: only a walk to it ends there.
        if (nav.canStep(c, to) !== (allowed && !toSeat)) {
          wrong.push(["steered step", c, to]);
        }
      }
    }
    expect(wrong.slice(0, 10), `${wrong.length} disagreements with the core`).toStrictEqual([]);
    expect(
      counts.floor > 0 && counts.span > 0 && counts.seat > 0 && counts.allowed > 0,
      `the district has floor, door spans, seats and steps: ${JSON.stringify(counts)}`,
    ).toBe(true);
    w.free();
  });

  test("apply changes flips exactly the listed cells", async () => {
    const w = await loaded();
    const nav = navOf(w);
    w.free();
    const before = roomsOf(nav);
    const floor = before.indexOf(nav.roomIds.indexOf("room:plaza"));
    const off = before.indexOf(-1);
    expect(floor >= 0 && off >= 0, "a plaza cell and a cell off the floor").toBe(true);
    const closing = { x: floor % nav.cols, y: Math.trunc(floor / nav.cols) };
    const opening = { x: off % nav.cols, y: Math.trunc(off / nav.cols) };
    const reading = nav.roomIds.indexOf("room:reading");
    nav.applyChanges([
      { i: closing.x, j: closing.y, walkable: false },
      { i: opening.x, j: opening.y, walkable: true, room: reading },
    ]);
    const after = roomsOf(nav);
    const expected = [...before];
    expected[floor] = -1;
    expected[off] = reading;
    expect(same(after, expected), "only the two listed cells changed").toBe(true);
    expect(nav.walkable(closing), "the closed cell is not floor").toBe(false);
    expect(nav.roomAt(opening), "the opened cell is the named room's floor").toBe("room:reading");
  });

  // A grid whose runs do not cover its cells exactly is an error: the cells
  // no run reaches stay off the floor, never another room's, and runs past
  // the last cell are dropped.
  //
  // Godot's test calls `_load` on a new NavQuery and reads the errors its
  // runner caught; `load` is private here, so the grid goes in as a layout's
  // (`fromLayout`, which is all that calls it), and push_error is
  // console.error.
  test("a grid whose runs do not cover its cells is an error", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const cases: [number[][], boolean[]][] = [
        [[[0, 5]], [true, true, true, true, true, false, false, false]],
        [
          [
            [0, 3],
            [-1, 1],
            [0, 6],
          ],
          [true, true, true, false, true, true, true, true],
        ],
      ];
      for (const [runs, floor] of cases) {
        const nav = NavQuery.fromLayout({ grid: tinyGrid(runs) });
        const logged = errors.mock.calls.map((call) => String(call[0])).filter((e) => e.includes("runs cover"));
        errors.mockClear();
        expect(logged.length, `${JSON.stringify(runs)}: said, once: ${JSON.stringify(logged)}`).toBe(1);
        const walkable: boolean[] = [];
        for (let k = 0; k < 8; k++) {
          walkable.push(nav.walkable({ x: k % 4, y: Math.trunc(k / 4) }));
        }
        expect(walkable, `${JSON.stringify(runs)}: the floor the runs give, and no more`).toStrictEqual(floor);
      }
      const exact = NavQuery.fromLayout({
        grid: tinyGrid([
          [0, 6],
          [-1, 2],
        ]),
      });
      expect(exact.walkable({ x: 1, y: 1 }) && !exact.walkable({ x: 2, y: 1 }), "an exact grid loads as given").toBe(true);
      // Godot's runner fails a test on any error left logged when it ends.
      expect(errors.mock.calls, "and says nothing").toStrictEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  test("the grid changes of a placement bring the copy to the core's grid", async () => {
    const w = await loaded();
    const nav = navOf(w);
    // Commands come from a joined session; the operator's place things. The
    // web client joins nobody yet, but the module's bridge does: this is the
    // bridge's own path, as in Godot.
    expect(JSON.parse(w.join("observer", "1,1")).ok, "joins").toBe(true);
    w.setOperator(true);
    const place = { type: "Place", placement: { id: "placement:planter", kind: "planter", at: { x: 1000, z: 1000 } } };
    expect(JSON.parse(w.command(JSON.stringify(place))), "the operator places a planter").toEqual({ ok: true });
    w.step();
    const changes: Dict[] = JSON.parse(w.projectJson("public")).grid_changes ?? [];
    expect(changes.length > 0, "the planter changes the grid").toBe(true);
    nav.applyChanges(changes);
    expect(roomsOf(nav), "the copy is the core's grid after the planter").toEqual(roomsOf(navOf(w)));
    const remove = { type: "RemovePlacement", id: "placement:planter" };
    expect(JSON.parse(w.command(JSON.stringify(remove))), "and removes it").toEqual({ ok: true });
    w.step();
    nav.applyChanges(JSON.parse(w.projectJson("public")).grid_changes ?? []);
    expect(roomsOf(nav), "and after it goes").toEqual(roomsOf(navOf(w)));
    w.free();
  });

  test("clear of walkable is true on the water and false on the plaza", async () => {
    const w = await loaded();
    const nav = navOf(w);
    w.free();
    // Godot's Rect2i of whole centimetres is a Rect2 here.
    expect(clearOfWalkable(nav, new Rect2(-6800, -3800, 1000, 1000)), "open water is clear").toBe(true);
    expect(clearOfWalkable(nav, new Rect2(-400, -400, 100, 100)), "the plaza is floor").toBe(false);
  });
});
