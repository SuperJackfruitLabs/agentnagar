// @vitest-environment happy-dom
// city/godot/tests/test_collision_audit.gd: the collision audit, run in
// every style this build has (voxel), held to
// city/godot/evidence/placement-budget.json, and its rules on solids,
// seats' squares, perches, soft ground, the band's ground and trams.
// test_the_pixel_garden_gate_s_post_caps_are_read_as_drawn reads the
// pixel-art pack's sprite shapes (solids_2d.gd), which is W7's.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import { NavQuery } from "../src/core/nav_query";
import { BUILT, CollisionAudit, DAY_TICKS, GATES } from "../tools/collision_audit/audit";
import { Solid, Xform2D } from "../tools/collision_audit/solid";
import { PIXEL, Solids3D } from "../tools/collision_audit/solids_3d";
import { gridOf } from "../tools/collision_audit/walk";
import { GODOT, cityModule } from "./suite";

const SHOWN = 20;

function budget(): Dict {
  try {
    return JSON.parse(readFileSync(join(GODOT, "evidence", "placement-budget.json"), "utf8"));
  } catch {
    return {};
  }
}

/** One offender on a line: what it is, whose, where, and how deep. */
function describe(o: Dict): string {
  const whose = String(o.placement_id ?? o.building ?? o.mesh ?? "");
  let text = `${o.kind} ${whose} at cell (${o.cell[0]}, ${o.cell[1]}), ${o.depth_cm} cm`;
  if ("visits" in o) {
    text += `, ${o.visits} visits`;
  }
  return text;
}

test("test_every_style_keeps_to_its_collision_budget", async () => {
  await cityModule();
  const limits = budget();
  expect(Object.keys(limits).length > 0, "placement-budget.json holds a budget").toBe(true);
  // Every 3D style (the pixel-art pack's sprites are read by solids_2d.gd,
  // which is not ported).
  for (const style of Object.keys(BUILT)) {
    const result = await CollisionAudit.run(style, { ticks: DAY_TICKS });
    expect("error" in result, `${style} activates`).toBe(false);
    expect(result.info.unplaced_multimeshes, `${style} keeps every multimesh's transforms`).toEqual({});
    const allowed: Dict = limits[style] ?? {};
    for (const gate of GATES) {
      const count: number = result[gate].count;
      const limit = Math.trunc(Number(allowed[gate] ?? -1));
      if (count > limit) {
        console.log(`  ${style} ${gate} by kind: ${JSON.stringify(result[gate].by_kind)}`);
        for (const o of result[gate].offenders.slice(0, SHOWN)) {
          console.log(`  ${style} ${gate}: ${describe(o)}`);
        }
      }
      expect(count, `${style} ${gate} against its budget (${count > limit ? `over: its offenders by kind and the first ${SHOWN} are listed above` : `under: lower the budget to ${count}`})`).toBe(limit);
    }
  }
}, 900000);

test("test_a_solid_is_read_by_its_centres_distance", () => {
  // A 1 m box: a centre inside it is through it, one 5 cm off is 5 cm from
  // it, and one beyond the clearance is not read at all.
  const box = new Solid();
  const square = [new Vec2(0, 0), new Vec2(1, 0), new Vec2(1, 1), new Vec2(0, 1)];
  box.pieces.push(square);
  box.contours.push(square);
  box.pixel = 0.001;
  box.place(Xform2D.IDENTITY);
  expect(box.probe(new Vec2(0.5, 0.5), 0.1) < 0.0, "a centre inside is through").toBe(true);
  expect(Math.abs(box.probe(new Vec2(1.05, 0.5), 0.1) - 0.05) < 1e-4, "a centre 5 cm off is 5 cm from it").toBe(true);
  expect(box.probe(new Vec2(1.5, 0.5), 0.1), "a centre beyond the clearance is not read").toBe(Infinity);
});

test("test_what_a_solids_faces_enclose_is_inside_it", () => {
  // A wall seen from above is its faces: four segments round a 1 m square.
  // What they enclose is solid; outside them is not.
  const corners = [new Vec2(0, 0), new Vec2(1, 0), new Vec2(1, 1), new Vec2(0, 1)];
  const faces = corners.map((c, k) => [c, corners[(k + 1) % 4]]);
  const wall = new Solid();
  wall.pieces = faces;
  wall.contours = Solids3D.trace(faces, PIXEL);
  wall.pixel = PIXEL;
  wall.place(Xform2D.IDENTITY);
  expect(wall.probe(new Vec2(0.5, 0.5), 0.1) < -0.4, "the middle is 0.5 m inside").toBe(true);
  expect(wall.probe(new Vec2(0.995, 0.5), 0.1) <= 0.0, "just inside a face is through").toBe(true);
  const gap = wall.probe(new Vec2(1.08, 0.5), 0.1);
  expect(gap > 0.07 && gap < 0.09, `8 cm outside a face is 8 cm from it (${gap})`).toBe(true);
});

/** A bare floor of `cols` x `rows` cells, every cell walkable and near it. */
function floorAudit(cols: number, rows: number): CollisionAudit {
  const audit = new CollisionAudit();
  const nav = new NavQuery();
  nav.cols = cols;
  nav.rows = rows;
  gridOf(nav).room = new Int32Array(cols * rows).fill(0);
  audit.nav = nav;
  audit.near = new Uint8Array(cols * rows).fill(1);
  return audit;
}

/**
 * An audit of a bare 12 × 12 cell floor holding one seat of `kind` at
 * `pos` (metres) facing `facing`, and `solids` (discs, [x, z, r] in metres,
 * and their owner's ID).
 */
function seatAudit(kind: string, pos: Vec2, facing: number, solids: [[number, number, number], string][]): CollisionAudit {
  const audit = floorAudit(12, 12);
  audit.addSeat("seat:s", kind, pos, facing);
  for (const s of solids) {
    const d = new Solid();
    d.owner = { kind, placement_id: s[1] };
    d.discs.push(s[0]);
    d.place(Xform2D.IDENTITY);
    audit.solids.push(d);
  }
  audit.nearestAll();
  return audit;
}

function cells(gate: Dict): string[] {
  return gate.offenders.map((o: Dict) => `${o.cell[0]},${o.cell[1]}`);
}

/** Cell `c`'s centre, metres. */
function centre(i: number, j: number): Vec2 {
  return new Vec2(i * 25.0 + 12, j * 25.0 + 12).div(100.0);
}

/** A 3 cm disc whose edge is 5 cm from `p` (metres). */
function discNear(p: Vec2): [number, number, number] {
  return [p.x + 0.08, p.y, 0.03];
}

test("test_a_seats_own_furniture_is_exempt_within_its_protected_square", async () => {
  await cityModule();
  // A seat on a cell corner (as the district's are): the four cells round
  // it lie within 25 cm of its point. Its own furniture there is neither
  // through nor near them; at a cell outside the square it counts, and
  // another seat's furniture counts inside it too.
  const corner = new Vec2(1.25, 1.25);
  const square = [
    [4, 4],
    [5, 4],
    [4, 5],
    [5, 5],
  ];
  for (const kind of ["desk", "workstation", "bench", "cafe-table", "reading-chair"]) {
    const own: [[number, number, number], string][] = square.map(([i, j]) => [[centre(i, j).x, centre(i, j).y, 0.05], "seat:s"]);
    // 5 cm off the centre of (6, 5), 37 cm east of the point.
    own.push([discNear(centre(6, 5)), "seat:s"]);
    const audit = seatAudit(kind, corner, 90.0, own);
    const through = cells(audit.through());
    const within = cells(audit.within());
    for (const [i, j] of square) {
      expect(!through.includes(`${i},${j}`) && !within.includes(`${i},${j}`), `${kind}: its own furniture is exempt at (${i}, ${j})`).toBe(true);
    }
    expect(within.includes("6,5"), `${kind}: its own furniture counts outside the square`).toBe(true);
    expect(audit.within().by_kind, `${kind}: the offenders by kind`).toEqual({ [kind]: within.length });
    for (const owner of ["seat:other", "placement:planter"]) {
      const other = seatAudit(kind, corner, 90.0, [[[centre(5, 5).x, centre(5, 5).y, 0.05], owner]]);
      expect(cells(other.through()).includes("5,5"), `${kind}: ${owner} counts inside its square`).toBe(true);
    }
  }
});

test("test_a_seats_protected_square_turns_with_it", async () => {
  await cityModule();
  // On a cell's centre the square holds the nine cells round it; turned
  // 45°, it is a diamond whose corners reach 35 cm, so the diagonal
  // neighbours fall outside it and the straight ones stay in.
  const at = centre(5, 5);
  for (const facing of [0.0, 45.0]) {
    const audit = seatAudit("bench", at, facing, [
      [[centre(6, 6).x, centre(6, 6).y, 0.05], "seat:s"],
      [[centre(6, 5).x, centre(6, 5).y, 0.05], "seat:s"],
    ]);
    const through = cells(audit.through());
    expect(through.includes("6,6"), `facing ${facing}: the diagonal neighbour is outside only when turned`).toBe(facing === 45.0);
    expect(!through.includes("6,5"), `facing ${facing}: the straight neighbour is inside`).toBe(true);
  }
});

test("test_the_reverse_problem_reads_a_seats_own_furniture_everywhere", async () => {
  await cityModule();
  // The exemption is for the sitter's cells; a blocked cell under a seat's
  // own furniture is still something drawn, not open ground.
  const audit = seatAudit("bench", new Vec2(1.25, 1.25), 0.0, [[[centre(5, 5).x, centre(5, 5).y, 0.05], "seat:s"]]);
  expect(audit.nearest[5 * 12 + 5] <= 0.0, "the cell under its own furniture reads it").toBe(true);
});

/** A solid of discs ([x, z, r] metres) owned by placement `id`. */
function disc(discs: [number, number, number][], id: string): Solid {
  const solid = new Solid();
  solid.owner = { kind: "", placement_id: id };
  solid.discs.push(...discs);
  solid.place(Xform2D.IDENTITY);
  return solid;
}

function cellOf(p: Vec2): [number, number] {
  return [Math.floor(p.x / 0.25), Math.floor(p.y / 0.25)];
}

test("test_a_perchs_own_seats_are_exempt_within_the_square_round_each_sit_anchor", async () => {
  await cityModule();
  // A low wall on the floor, facing north: its five sit anchors lie 25 cm
  // in front of its face, 60 cm apart. Its own solid in the square round a
  // sit anchor is exempt; between two squares, and anywhere a different
  // placement draws, it counts.
  const audit = floorAudit(16, 16);
  const at = new Vec2(1.675, 2.0);
  audit.addPlacement("placement:wall", "low-wall", at, 0.0);
  const sit = at.add(new Vec2(0.0, -0.4));
  const own = cellOf(sit);
  const between = cellOf(new Vec2(1.375, 1.6));
  expect(!CollisionAudit.inOwnSquare(audit.placed["placement:wall"], new Vec2(between[0] + 0.5, between[1] + 0.5).mul(0.25)), "the cell between two places lies in neither square").toBe(true);
  audit.solids.push(disc([[sit.x, sit.y, 0.15]], "placement:wall"));
  audit.solids.push(disc([[centre(between[0], between[1]).x, centre(between[0], between[1]).y, 0.03]], "placement:wall"));
  audit.nearestAll();
  const through = cells(audit.through());
  expect(!through.includes(own.join(",")), `its own seat is exempt at the sit anchor's cell ${own}`).toBe(true);
  expect(through.includes(between.join(",")), `its own solid counts between two squares, at ${between}`).toBe(true);
  const other = floorAudit(16, 16);
  other.addPlacement("placement:wall", "low-wall", at, 0.0);
  other.solids.push(disc([[sit.x, sit.y, 0.15]], "placement:planter"));
  other.nearestAll();
  expect(cells(other.through()).includes(own.join(",")), "another placement's solid counts inside the square").toBe(true);
});

test("test_a_perchs_squares_turn_with_its_anchors", async () => {
  await cityModule();
  // The fountain's rim: its north-east place, 45° round, faces north-east,
  // so its square is a diamond in the world's frame.
  const audit = floorAudit(16, 16);
  const at = new Vec2(1.5, 1.5);
  audit.addPlacement("placement:fountain", "fountain-rim", at, 0.0);
  const sits: Dict[] = audit.placed["placement:fountain"].sits;
  expect(sits.length, "a square round each of its eight places").toBe(8);
  const place: Vec2 = sits[1].pos;
  expect(place.distanceTo(at.add(new Vec2(1.27, -1.27))) < 1e-4, `the second place is north-east: ${place.x}, ${place.y}`).toBe(true);
  expect(sits[1].facing, "and faces north-east").toBe(45.0);
  expect(CollisionAudit.inOwnSquare(audit.placed["placement:fountain"], place.add(new Vec2(0.24, 0.0).rotated((45 * Math.PI) / 180))), "24 cm along its facing's square is inside").toBe(true);
  expect(!CollisionAudit.inOwnSquare(audit.placed["placement:fountain"], place.add(new Vec2(0.24, 0.24))), "24 cm east and south, inside a square not turned, is outside the turned one").toBe(true);
});

test("test_soft_ground_is_walked_through_inside_its_lot", async () => {
  await cityModule();
  // A meadow's grass parts as people pass: drawn wholly inside its lot it
  // is no solid; a clump reaching past its lot counts, and so does anything
  // of a placement with a footprint.
  const soft = new Map([["placement:meadow", new Rect2(0, 0, 2, 1.5)]]);
  expect(Solids3D.walkedThrough(soft, { placement_id: "placement:meadow" }, new Rect2(0.2, 0.2, 0.4, 0.4)), "a clump inside its lot").toBe(true);
  expect(!Solids3D.walkedThrough(soft, { placement_id: "placement:meadow" }, new Rect2(1.8, 0.2, 0.4, 0.4)), "a clump reaching past its lot").toBe(true);
  expect(!Solids3D.walkedThrough(soft, { placement_id: "placement:planter" }, new Rect2(0.2, 0.2, 0.4, 0.4)), "a planter in it").toBe(true);
  const audit = new CollisionAudit();
  audit.main = {
    manifest: {
      city: {
        districts: [
          {
            placements: [
              { id: "placement:meadow", kind: "meadow", at: { x: 100, z: 75 }, size: { w: 200, d: 150 } },
              { id: "placement:wall", kind: "low-wall", at: { x: 500, z: 500 } },
            ],
          },
        ],
      },
    },
  } as unknown as CollisionAudit["main"];
  const got = audit.softGround();
  expect([...got.keys()], "the district's soft ground is its meadows' lots").toEqual(["placement:meadow"]);
  expect((got.get("placement:meadow") as Rect2).equals(new Rect2(0, 0, 2, 1.5)), "its lot").toBe(true);
});

test("test_the_band_is_measured_from_the_ground_drawn_under_it", () => {
  // A kerbed sidewalk drawn 15 cm up raises the ground its cells stand on;
  // a surface in the band (a plinth at 30 cm) is no ground, it is solid.
  const nav = new NavQuery();
  nav.cols = 16;
  nav.rows = 8;
  const ground = new Float32Array(128);
  const quad = (x0: number, x1: number, y: number): Float32Array => new Float32Array([x0, y, 0, x1, y, 0, x1, y, 2, x0, y, 0, x1, y, 2, x0, y, 2]);
  const up = quad(0.0, 1.0, 0.15);
  // Wound as Godot draws a face seen from above: clockwise, so its plane
  // faces up (Plane(a, b, c).normal = (a - c) x (a - b)).
  const normalY = (v: Float32Array): number => {
    const ac = [v[0] - v[6], v[1] - v[7], v[2] - v[8]];
    const ab = [v[0] - v[3], v[1] - v[4], v[2] - v[5]];
    const n = [ac[1] * ab[2] - ac[2] * ab[1], ac[2] * ab[0] - ac[0] * ab[2], ac[0] * ab[1] - ac[1] * ab[0]];
    return n[1] / Math.hypot(n[0], n[1], n[2]);
  };
  expect(normalY(up) > 0.99, "the sidewalk's face looks up").toBe(true);
  Solids3D.raiseGround(ground, nav, up);
  Solids3D.raiseGround(ground, nav, quad(1.0, 2.0, 0.3));
  expect(Math.abs(ground[1 * 16 + 1] - 0.15) < 1e-4, `a sidewalk's cell stands 15 cm up (${ground[17]})`).toBe(true);
  expect(ground[1 * 16 + 5], "a surface in the band raises no ground").toBe(0.0);
  // A rail's underside, 10 cm up, faces down: no one stands on it.
  const q = quad(2.0, 3.0, 0.1);
  const under = new Float32Array(18);
  for (let k = 0; k < 6; k++) {
    under.set(q.subarray((5 - k) * 3, (5 - k) * 3 + 3), k * 3);
  }
  expect(normalY(under) < -0.99, "the rail's underside looks down").toBe(true);
  Solids3D.raiseGround(ground, nav, under);
  expect(ground[1 * 16 + 9], "an underside raises no ground").toBe(0.0);
});

test("test_a_tram_on_an_unknown_line_still_counts_at_the_default_length", async () => {
  await cityModule();
  // A tram whose line the layout does not hold is an error, and its body is
  // taken at the length a pack draws a tram without one, so the gate still
  // counts the walker 1.37 m from its middle, 2.88 m behind its front.
  const audit = floorAudit(60, 20);
  const errors: string[] = [];
  const was = console.error;
  console.error = (m: string): void => {
    errors.push(String(m));
  };
  let got: Dict;
  try {
    got = audit.tramOverlap({ vehicles: new Float64Array([1, 0, 1000, 125, 90]), vehicle_lines: ["line:gone"], visits: new Int32Array([1, 0, 28, 10, 1]) }, new Set(), { half_width: 1.5, centre: 0.0 });
  } finally {
    console.error = was;
  }
  expect(errors.filter((e) => e.includes("line:gone")).length, "the unknown line is an error").toBe(1);
  expect(got.count, "the walker inside the drawn tram counts").toBe(1);
});

test("test_measurements_are_not_written_from_unplaced_meshes", () => {
  // Kind sizes or a budget read while a multimesh's pieces could not be
  // placed would hold nothing of them.
  expect(CollisionAudit.unwritable({ voxel: { info: { unplaced_multimeshes: {} } } }), "a clean run may be written").toBe("");
  const why = CollisionAudit.unwritable({ voxel: { info: { unplaced_multimeshes: { "World/Planting": 12 } } } });
  expect(why.includes("voxel") && why.includes("World/Planting"), `an unplaced multimesh stops the write: ${why}`).toBe(true);
});
