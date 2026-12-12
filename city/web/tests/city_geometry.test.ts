// Follows city/godot/tests/test_city_geometry.gd.
//
// The shared geometry every pack draws buildings and scenery from: the
// buildings and their sides and doors, placements and footprints, the ground
// round the water, polylines, fences, and the transit lines' tracks and
// rider slots.
//
// StylePack.kinds() is `kinds()` of src/core/catalogue.ts, filled once the
// world's module has loaded (tests/suite.ts's `cityModule`).

import { describe, expect, test } from "vitest";
import { kinds } from "../src/core/catalogue";
import type { Building, Placement, Side } from "../src/core/city_geometry";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2, isEqualApprox } from "../src/core/gd";
import { NavQuery } from "../src/core/nav_query";
import { cityModule, districtManifest } from "./suite";

function district(): Dict {
  return JSON.parse(districtManifest());
}

/** The catalogue's kinds by ID, once the world's module has given them. */
async function catalogue(): Promise<Readonly<Record<string, Dict>>> {
  await cityModule();
  return kinds();
}

async function building(id: string): Promise<Building> {
  const found = CityGeometry.buildings(district(), await catalogue()).find((b) => b.id === id);
  expect(found, `the district has ${id}`).toBeDefined();
  return found as Building;
}

function showPoint(p: Vec2): string {
  return `(${p.x}, ${p.y})`;
}

function showRect(r: Rect2): string {
  return `[P: (${r.x}, ${r.y}), S: (${r.w}, ${r.h})]`;
}

/** assert_eq on two Vector2s: GDScript's ==, which is exact (and takes -0 for 0). */
function expectAt(got: Vec2, want: Vec2, message: string): void {
  expect(got.equals(want), `${message}: ${showPoint(got)} != ${showPoint(want)}`).toBe(true);
}

/** assert_eq on two arrays of Vector2s. */
function expectPoints(got: readonly Vec2[], want: readonly Vec2[], message: string): void {
  const text = `${message}: [${got.map(showPoint).join(", ")}] != [${want.map(showPoint).join(", ")}]`;
  expect(got.length === want.length && got.every((p, k) => p.equals(want[k])), text).toBe(true);
}

/** assert_eq on two Rect2s. */
function expectRect(got: Rect2, want: Rect2, message: string): void {
  expect(got.equals(want), `${message}: ${showRect(got)} != ${showRect(want)}`).toBe(true);
}

/** assert_eq on two arrays of Rect2s. */
function expectRects(got: readonly Rect2[], want: readonly Rect2[], message: string): void {
  const text = `${message}: [${got.map(showRect).join(", ")}] != [${want.map(showRect).join(", ")}]`;
  expect(got.length === want.length && got.every((r, k) => r.equals(want[k])), text).toBe(true);
}

/** Rect2.get_area. */
function area(r: Rect2): number {
  return r.w * r.h;
}

/** Rect2.encloses: whether `inner` lies wholly within `outer`. */
function encloses(outer: Rect2, inner: Rect2): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.endX <= outer.endX && inner.endY <= outer.endY;
}

/** Rect2.is_equal_approx. */
function rectApprox(a: Rect2, b: Rect2): boolean {
  return isEqualApprox(a.x, b.x) && isEqualApprox(a.y, b.y) && isEqualApprox(a.w, b.w) && isEqualApprox(a.h, b.h);
}

describe("city geometry", () => {
  test("buildings are the facilities with a building kind", async () => {
    const ids = CityGeometry.buildings(district(), await catalogue()).map((b) => b.id);
    ids.sort();
    expect(ids, "two buildings").toStrictEqual(["facility:guild-hall", "facility:library"]);
    const hall = await building("facility:guild-hall");
    expect(hall.kind, "the hall's kind").toBe("guild-hall");
    expect((await building("facility:library")).kind, "the library's").toBe("library");
    expectRect(hall.footprint, new Rect2(-34, -14, 16, 24), "the hall covers the workshop and the commons");
    expect(hall.roof, "roof from the manifest").toBe("sawtooth");
    expect(hall.storeys, "one storey by default").toBe(1);
    const lib = await building("facility:library");
    expect(lib.roof, "the library's dome").toBe("dome");
    expect(lib.storeys, "two storeys").toBe(2);
  });

  test("sides carry the outside doors only", async () => {
    const hall = await building("facility:guild-hall");
    const bySide = new Map<string, Side>();
    for (const s of hall.sides) {
      bySide.set(s.side, s);
    }
    expect(bySide.size, "four sides").toBe(4);
    const east = bySide.get("east") as Side;
    expectAt(east.a, new Vec2(-18, -14), "east side starts at the north-east corner");
    expectAt(east.b, new Vec2(-18, 10), "and ends at the south-east corner");
    expectAt(east.normal, new Vec2(1, 0), "facing east");
    expect(east.openings, "the two doors to the square; the inner door is not an opening").toStrictEqual([8, 20]);
    expect(bySide.get("west")?.openings, "no doors on the west").toStrictEqual([]);
    expectAt((bySide.get("north") as Side).normal, new Vec2(0, -1), "north faces -z");
    expect(east.widths, "each opening as wide as the kind's door_width (200 cm)").toStrictEqual([2, 2]);
    expect(hall.wall, "the kind's wall, in metres").toBe(0.25);
  });

  test("a doors own width widens its opening", async () => {
    const m = district();
    for (const f of m.city.districts[0].facilities) {
      if (f.id === "facility:library") {
        f.rooms[0].doors[0].width = 300;
      }
    }
    let west: Side | null = null;
    for (const b of CityGeometry.buildings(m, await catalogue())) {
      if (b.id !== "facility:library") {
        continue;
      }
      for (const s of b.sides) {
        if (s.side === "west") {
          west = s;
        }
      }
    }
    expect(west !== null, "the library has a west side").toBe(true);
    expect(west?.widths, "the door's width, 300 cm").toStrictEqual([3]);
  });

  test("interior door widths default to a metre", async () => {
    let commons: Dict = {};
    for (const f of district().city.districts[0].facilities) {
      for (const r of f.rooms) {
        if (r.id === "room:commons") {
          commons = r;
        }
      }
    }
    const inner: Dict = commons.doors.filter((d: Dict) => d.to === "room:workshop")[0];
    const hall = (await catalogue())["guild-hall"];
    expect(CityGeometry.doorWidth(inner, hall, false), "an interior door is 100 cm").toBe(1);
    expect(CityGeometry.doorWidth({ width: 150 }, hall, false), "unless it says").toBe(1.5);
    expect(CityGeometry.doorWidth({}, hall, true), "an exterior door takes the kind's door_width").toBe(2);
  });

  test("perimeter edges are told from partitions", () => {
    const fp = new Rect2(-34, -14, 16, 24);
    expect(CityGeometry.onPerimeter(new Vec2(-34, -14), new Vec2(-18, -14), fp), "north edge").toBe(true);
    expect(CityGeometry.onPerimeter(new Vec2(-18, -14), new Vec2(-18, 2), fp), "part of the east edge").toBe(true);
    expect(CityGeometry.onPerimeter(new Vec2(-34, 2), new Vec2(-18, 2), fp), "the partition between rooms").toBe(false);
  });

  test("subtracting a hole leaves the rest", () => {
    const parts = CityGeometry.subtract(new Rect2(0, 0, 10, 10), new Rect2(4, -5, 2, 20));
    let total = 0;
    for (const p of parts) {
      total += area(p);
      expect(p.intersects(new Rect2(4, -5, 2, 20)), "no part overlaps the hole").toBe(false);
    }
    expect(total, "the hole's 20 m² removed").toBe(80);
    expectRects(CityGeometry.subtract(new Rect2(0, 0, 1, 1), new Rect2(5, 5, 1, 1)), [new Rect2(0, 0, 1, 1)], "a hole elsewhere changes nothing");
  });

  test("ground covers the extent except water", () => {
    const m = district();
    let water = new Rect2();
    for (const s of m.scenery) {
      if (s.kind === "water") {
        water = CityGeometry.rectM(s.rect);
      }
    }
    const ext = CityGeometry.extent(m);
    expect(encloses(ext, water), "the extent includes the river").toBe(true);
    expect(encloses(ext, new Rect2(-34, -14, 70, 44)), "and the rooms").toBe(true);
    let total = 0;
    for (const g of CityGeometry.ground(m, 4)) {
      total += area(g);
      expect(g.intersects(water), "no ground over water").toBe(false);
    }
    const grown = ext.grow(4);
    expect(Math.abs(total - (area(grown) - area(grown.intersection(water)))), "everything else is ground").toBeLessThan(0.01);
  });

  test("along a polyline", () => {
    const line = [new Vec2(0, 0), new Vec2(10, 0)];
    const at = CityGeometry.along(line, 5);
    expectPoints(
      at.map((p) => p.pos),
      [new Vec2(0, 0), new Vec2(5, 0), new Vec2(10, 0)],
      "every 5 m, both ends",
    );
    expectAt(at[0].dir, new Vec2(1, 0), "facing along");
    const bend = [new Vec2(0, 0), new Vec2(4, 0), new Vec2(4, 6)];
    expect(CityGeometry.length(bend), "length").toBe(10);
    const p = CityGeometry.pointAt(bend, 7);
    expectAt(p.pos, new Vec2(4, 3), "past the bend");
    expectAt(p.dir, new Vec2(0, 1), "turned");
    expectAt(CityGeometry.pointAt(bend, 99).pos, new Vec2(4, 6), "clamped to the end");
  });

  test("blocks split into lots", () => {
    const lots = CityGeometry.lots(new Rect2(0, 0, 12, 9), 6);
    expectRects(lots, [new Rect2(0, 0, 6, 9), new Rect2(6, 0, 6, 9)], "two lots along the long side");
    expectRects(CityGeometry.lots(new Rect2(0, 0, 4, 4), 6), [new Rect2(0, 0, 4, 4)], "a small block is one lot");
  });

  test("scenery points are metres", () => {
    const m = district();
    let bridges = 0;
    for (const s of m.scenery) {
      if (s.kind === "bridge") {
        bridges += 1;
        const seg = CityGeometry.sceneryPoints(s);
        expectPoints(seg, [new Vec2(-72, 23), new Vec2(-42, 23)], "the bridge's ends");
      }
    }
    // Godot's runner fails a test that asserts nothing: the district has a bridge.
    expect(bridges, "the district has a bridge").toBeGreaterThan(0);
  });

  // A fence is laid as modules of about `module` metres along each run
  // (stretched to fit exactly), turning at its corners, with a post at
  // each open end.
  test("a fence is cut into modules that fit each run", () => {
    const f = CityGeometry.fence([new Vec2(0, 0), new Vec2(5, 0), new Vec2(5, 3)], 2);
    const modules = f.modules;
    expect(modules.length, "three along the first run, two along the second").toBe(5);
    expect(Math.abs(modules[0].length - 5 / 3), `stretched to fit: ${modules[0].length}`).toBeLessThan(1e-4);
    expect(modules[0].centre.distanceTo(new Vec2(5 / 6, 0)), "the first starts at the run's start").toBeLessThan(1e-4);
    expectAt(modules[0].dir, new Vec2(1, 0), "running east");
    expectAt(modules[3].dir, new Vec2(0, 1), "then south");
    expect(Math.abs(modules[3].length - 1.5), "1.5 m each on the 3 m run").toBeLessThan(1e-4);
    expect(modules[4].centre.distanceTo(new Vec2(5, 2.25)), "the last ends at the run's end").toBeLessThan(1e-4);
    expectPoints(f.posts, [new Vec2(0, 0), new Vec2(5, 3)], "a post closes each open end");
    const ring = CityGeometry.fence([new Vec2(0, 0), new Vec2(2, 0), new Vec2(2, 2), new Vec2(0, 2), new Vec2(0, 0)], 2);
    expectPoints(ring.posts, [], "a closed ring has no open end");
  });

  // A line's two tracks, offset from its centreline as the core offsets
  // them (south-positive, mitred at a bend), in centimetres.
  test("a lines tracks are offset and mitred as the core lays them", () => {
    const line = {
      points: [
        { x: 0, z: 0 },
        { x: 1000, z: 0 },
        { x: 1000, z: 1000 },
      ],
      tracks: [-100, 100],
    };
    expectPoints(CityGeometry.trackPoints(line, 0), [new Vec2(0, -100), new Vec2(1100, -100), new Vec2(1100, 1000)], "north track, outside the bend");
    expectPoints(CityGeometry.trackPoints(line, 1), [new Vec2(0, 100), new Vec2(900, 100), new Vec2(900, 1000)], "south track, inside it");
  });

  test("a point along a track runs straight on past its ends", () => {
    const track = [new Vec2(0, 0), new Vec2(1000, 0), new Vec2(1000, 1000)];
    expectAt(CityGeometry.pointAlong(track, 1500), new Vec2(1000, 500), "round the bend");
    expectAt(CityGeometry.pointAlong(track, -200), new Vec2(-200, 0), "before the start");
    expectAt(CityGeometry.pointAlong(track, 2300), new Vec2(1000, 1300), "past the end");
  });

  // Slots two across and a row each 2 m (capacity 40 on a 20.5 m tram: 20
  // rows), even slots on the left of travel, as the core's slot_point puts
  // them; the rows at a door are for standing.
  test("rider slots sit two across and stand by the doors", () => {
    const spec = { capacity: 40, length: 2050, doors: [410, 1025, 1640] };
    expectAt(CityGeometry.slotLocal(spec, 0), new Vec2(-51, 50), "front row, left");
    expectAt(CityGeometry.slotLocal(spec, 1), new Vec2(-51, -50), "front row, right");
    expectAt(CityGeometry.slotLocal(spec, 39), new Vec2(-1998, -50), "back row, right");
    expectAt(CityGeometry.slotLocal(spec, null), new Vec2(-1025, 0), "a hidden rider rides in the middle");
    expect(CityGeometry.slotSeated(spec, 0), "the front row sits").toBe(true);
    expect(CityGeometry.slotSeated(spec, 6), "the row at the first door (3.6 m) stands").toBe(false);
    expect(CityGeometry.slotSeated(spec, 19), "the rows at the middle door stand").toBe(false);
    expect(CityGeometry.slotSeated(spec, null), "a hidden rider stands").toBe(false);
    let seated = 0;
    for (let s = 0; s < 40; s++) {
      seated += CityGeometry.slotSeated(spec, s) ? 1 : 0;
    }
    expect(seated, "fourteen rows of two seats, six rows by the doors to stand in").toBe(28);
  });

  // A building's type is its facility's `kind`.
  test("a building is known by its kind", async () => {
    const m = district();
    const kindOf: Record<string, string> = {};
    for (const d of m.city.districts) {
      for (const f of d.facilities) {
        kindOf[f.id] = CityGeometry.buildingKind(f);
      }
    }
    expect(kindOf["facility:guild-hall"], "the hall").toBe("guild-hall");
    expect(kindOf["facility:square"], "the square is no building").toBe("");
    const ids = CityGeometry.buildings(m, await catalogue()).map((b) => b.id);
    ids.sort();
    expect(ids, "the two buildings").toStrictEqual(["facility:guild-hall", "facility:library"]);
  });

  // Every district placement, in ID order, in metres: the kind, the point,
  // the facing, a sized kind's lot and the level.
  test("placements are read in id order in metres", () => {
    const list = CityGeometry.placements(district());
    expect(list.length, "every placement in the district").toBe(843);
    const ids = list.map((p) => p.id);
    const sorted = [...ids];
    sorted.sort();
    expect(ids, "in ID order").toStrictEqual(sorted);
    const byId = new Map<string, Placement>();
    for (const p of list) {
      byId.set(p.id, p);
    }
    const shelf = byId.get("placement:reading-shelf-1") as Placement;
    expect(shelf.kind, "its kind").toBe("bookshelf");
    expectAt(shelf.pos, new Vec2(35.25, -7), "its point in metres");
    expect(shelf.facing, "its facing").toBe(270);
    expectAt(shelf.size, Vec2.ZERO, "no lot for an unsized kind");
    expect(shelf.level, "on the ground").toBe(0);
    const house = byId.get("placement:house-01") as Placement;
    expect(house.facing, "facing north by default").toBe(0);
    expectAt(house.size, new Vec2(6, 8), "a block's lot");
    expectRect(CityGeometry.lot(house), new Rect2(-41, -12, 6, 8), "centred on its point");
  });

  // A kind's footprint rects stand where a placement puts them: turned by
  // its facing about its point (right angles exactly).
  test("a footprint turns with its placement", () => {
    const shelf = { kind: "bookshelf", pos: new Vec2(35.25, -7), facing: 270 };
    const kind = { footprint: [{ x: -90, z: -30, w: 180, d: 60 }] };
    const rects = CityGeometry.footprintRects(kind, shelf);
    expect(rects.length, "one rect").toBe(1);
    expect(rectApprox(rects[0], new Rect2(34.95, -7.9, 0.6, 1.8)), `turned a quarter: ${showRect(rects[0])}`).toBe(true);
    const bench = { pos: new Vec2(0, 0), facing: 90 };
    const offset = CityGeometry.footprintRects({ footprint: [{ x: 0, z: -100, w: 50, d: 20 }] }, bench);
    expect(rectApprox(offset[0], new Rect2(0.8, 0, 0.2, 0.5)), `north of the point turns to east of it: ${showRect(offset[0])}`).toBe(true);
    expectRects(CityGeometry.footprintRects({ footprint: [{ x: 0, z: 0, r: 15 }] }, bench), [], "discs are not rects");
  });

  // A cell's centre is whole centimetres here as in the core (12 cm from
  // its corner, not 12.5), which these edges hold to.
  test("a filled footprint is drawn to the cells the grid blocks", () => {
    const grid = new NavQuery();
    grid.origin = { x: 0, y: 0 };
    grid.cols = 100;
    grid.rows = 100;
    // Edges at 155 and 455 cm across; 55 and 145 cm down. Cell centres lie
    // at 12, 37, 62 ... cm; the core blocks those 10 cm or less outside.
    const drawn = CityGeometry.drawnRect(grid, new Rect2(1.55, 0.55, 3, 0.9));
    const shown = showRect(drawn);
    expect(isEqualApprox(drawn.position.x, 1.55), `no centre lies within 10 cm out of 155 cm (137 is 18 out): ${shown}`).toBe(true);
    expect(isEqualApprox(drawn.end.x, 4.645), `462 cm lies 7 cm out of 455, so the edge moves past it: ${shown}`).toBe(true);
    expect(isEqualApprox(drawn.position.y, 0.55), `37 cm lies 18 cm out of 55: ${shown}`).toBe(true);
    expect(isEqualApprox(drawn.end.y, 1.45), `137 cm lies inside 145: ${shown}`).toBe(true);
    const corner = CityGeometry.drawnRect(grid, new Rect2(1.55, 0.55, 3, 0.745));
    expect(
      isEqualApprox(corner.end.y, 1.395),
      `137 cm lies 7.5 cm out of 129.5, so the corner cell at 462, 137 is reached: ${showRect(corner)}`,
    ).toBe(true);
  });

  test("a point finds the nearest street", () => {
    const m = {
      scenery: [
        {
          kind: "street",
          points: [
            { x: 0, z: 0 },
            { x: 2000, z: 0 },
          ],
          width: 600,
        },
        {
          kind: "street",
          points: [
            { x: 3000, z: -1000 },
            { x: 3000, z: 1000 },
          ],
          width: 600,
        },
        { kind: "water", rect: { x: 0, z: 500, w: 100, d: 100 } },
      ],
    };
    const nearest = (manifest: Dict, p: Vec2): Vec2 => {
      const q = CityGeometry.nearestStreet(manifest, p);
      expect(q, "a street is found").not.toBeNull();
      return q as Vec2;
    };
    expectAt(nearest(m, new Vec2(5, 4)), new Vec2(5, 0), "straight across to the first street");
    expectAt(nearest(m, new Vec2(27, 4)), new Vec2(30, 4), "or across to the second, nearer");
    expectAt(nearest(m, new Vec2(-5, -2)), new Vec2(0, 0), "past a street's end, its end");
    // Godot gives Vector2.INF with no street; here it is null.
    expect(CityGeometry.nearestStreet({ scenery: [] }, new Vec2(1, 1)), "no street, none").toBeNull();
  });
});
