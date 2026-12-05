// Follows city/godot/core/city_geometry.gd.
//
// Geometry every style pack draws the same city from, in metres on the
// ground plane (x east, y = the world's z, south): building footprints and
// their sides with the doors that open onto them, the placements of the
// catalogue's kinds with their footprints and lots, the ground around the
// water, and polylines for streets and fences.

import type { Dict } from "./gd";
import { Rect2, Vec2, boundsOf, clampf, closestPointToSegment, degToRad, idiv, roundi, snappedf } from "./gd";
import type { NavQuery } from "./nav_query";
import { CELL } from "./nav_query";

export const SIDES: Readonly<Record<string, Vec2>> = {
  north: new Vec2(0, -1),
  south: new Vec2(0, 1),
  east: new Vec2(1, 0),
  west: new Vec2(-1, 0),
};

export interface Side {
  side: string;
  a: Vec2;
  b: Vec2;
  normal: Vec2;
  openings: number[];
  widths: number[];
}

export interface Building {
  id: string;
  kind: string;
  roof: string;
  storeys: number;
  footprint: Rect2;
  rooms: Dict[];
  sides: Side[];
  wall: number;
}

export interface Placement {
  id: string;
  kind: string;
  pos: Vec2;
  facing: number;
  size: Vec2;
  level: number;
}

export function rectM(rc: Dict): Rect2 {
  return new Rect2(rc.x / 100, rc.z / 100, rc.w / 100, rc.d / 100);
}

export function ptM(p: Dict): Vec2 {
  return new Vec2(p.x / 100, p.z / 100);
}

function merge(rects: readonly Rect2[]): Rect2 {
  let out = new Rect2();
  for (const r of rects) {
    out = out.w === 0 && out.h === 0 ? r : out.merge(r);
  }
  return out;
}

/**
 * The building kind a facility is drawn as (its `kind`, a building-class
 * kind of the catalogue), or "" for a facility that is no building.
 */
export function buildingKind(facility: Dict): string {
  const kind = facility.kind ?? null;
  return kind !== null ? String(kind) : "";
}

/** An interior door's width when it gives none, metres (spec §3). */
export const INTERIOR_DOOR_WIDTH = 1.0;

/**
 * Facilities drawn as whole buildings (those with a building kind), each
 * with {id, kind, roof, storeys, footprint, rooms, sides, wall}. A side is
 * {side, a, b, normal, openings, widths}: a and b run clockwise seen from
 * above, openings are the distances from a of doors leading out of the
 * building, and widths each one's width. `wall` is the kind's wall
 * thickness: the shell stands that far outside the rooms (spec §3).
 * `kinds` is the catalogue's kinds by ID (StylePack.kinds()), which give
 * each building kind's wall and door width.
 */
export function buildings(manifest: Dict, kinds: Readonly<Record<string, Dict>>): Building[] {
  const out: Building[] = [];
  for (const d of manifest.city?.districts ?? []) {
    for (const f of d.facilities ?? []) {
      const kind = buildingKind(f);
      if (kind === "") {
        continue;
      }
      const rooms: Dict[] = f.rooms ?? [];
      const ids = rooms.map((r) => r.id);
      const fp = merge(rooms.filter((r) => (r.rect ?? null) !== null).map((r) => rectM(r.rect)));
      const doors: Vec2[] = [];
      const widths: number[] = [];
      for (const r of rooms) {
        for (const door of r.doors ?? []) {
          if ((door.pos ?? null) !== null && !ids.includes(door.to)) {
            doors.push(ptM(door.pos));
            widths.push(doorWidth(door, kinds[kind] ?? {}, true));
          }
        }
      }
      out.push({
        id: f.id,
        kind,
        roof: (f.roof ?? null) !== null ? String(f.roof) : "flat",
        storeys: (f.storeys ?? null) !== null ? Math.trunc(f.storeys) : 1,
        footprint: fp,
        rooms,
        sides: sidesOf(fp, doors, widths),
        wall: Number(kinds[kind]?.wall ?? 25) / 100,
      });
    }
  }
  return out;
}

/**
 * A door's walkable width in metres, as the core cuts it (spec §3): its
 * own `width`, else the building kind's `door_width` for a door out of
 * the building (`exterior`, its catalogue `kind`), else a metre.
 */
export function doorWidth(door: Dict, kind: Dict, exterior: boolean): number {
  if ((door.width ?? null) !== null) {
    return Number(door.width) / 100;
  }
  if (exterior) {
    return Number(kind.door_width ?? 200) / 100;
  }
  return INTERIOR_DOOR_WIDTH;
}

/**
 * The footprint's four sides with the doors (`doors`, points in metres,
 * each `widths[k]` wide) that open onto each.
 */
export function sidesOf(fp: Rect2, doors: readonly Vec2[], widths: readonly number[]): Side[] {
  const x0 = fp.x;
  const z0 = fp.y;
  const x1 = fp.endX;
  const z1 = fp.endY;
  const raw: [string, Vec2, Vec2][] = [
    ["north", new Vec2(x0, z0), new Vec2(x1, z0)],
    ["east", new Vec2(x1, z0), new Vec2(x1, z1)],
    ["south", new Vec2(x1, z1), new Vec2(x0, z1)],
    ["west", new Vec2(x0, z1), new Vec2(x0, z0)],
  ];
  const out: Side[] = [];
  for (const [name, a, b] of raw) {
    const along = b.sub(a).normalized();
    const found: [number, number][] = [];
    for (let k = 0; k < doors.length; k++) {
      const p = doors[k];
      const t = p.sub(a).dot(along);
      if (p.sub(a.add(along.mul(t))).length() < 0.05 && t > 0 && t < a.distanceTo(b)) {
        found.push([t, Number(widths[k])]);
      }
    }
    found.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    out.push({ side: name, a, b, normal: SIDES[name], openings: found.map((o) => o[0]), widths: found.map((o) => o[1]) });
  }
  return out;
}

/** True when the segment a-b lies along the footprint's outline. */
export function onPerimeter(a: Vec2, b: Vec2, fp: Rect2): boolean {
  const E = 0.01;
  if (Math.abs(a.y - b.y) < E) {
    return Math.abs(a.y - fp.y) < E || Math.abs(a.y - fp.endY) < E;
  }
  if (Math.abs(a.x - b.x) < E) {
    return Math.abs(a.x - fp.x) < E || Math.abs(a.x - fp.endX) < E;
  }
  return false;
}

/**
 * Every placement of the manifest's districts, in ID order (the order the
 * core applies them in): {id, kind, pos (metres), facing (degrees
 * clockwise from north), size (a sized kind's lot, in metres; zero for
 * any other), level}.
 */
export function placements(manifest: Dict): Placement[] {
  const out: Placement[] = [];
  for (const d of manifest.city?.districts ?? []) {
    for (const p of d.placements ?? []) {
      const size = p.size ?? null;
      out.push({
        id: String(p.id),
        kind: String(p.kind),
        pos: ptM(p.at),
        facing: (p.facing ?? null) !== null ? Number(p.facing) : 0,
        size: size !== null && typeof size === "object" ? new Vec2(size.w / 100, size.d / 100) : new Vec2(),
        level: (p.level ?? null) !== null ? Math.trunc(p.level) : 0,
      });
    }
  }
  // By code unit, as GDScript's String < compares.
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

/** A sized placement's lot, in metres: its size centred on its point. */
export function lot(placement: Pick<Placement, "pos" | "size">): Rect2 {
  const size = placement.size;
  return new Rect2(placement.pos.x - size.x / 2, placement.pos.y - size.y / 2, size.x, size.y);
}

/**
 * The rects of `kind`'s footprint (a catalogue kind; its discs left out)
 * where `placement` stands, in metres: each turned by the placement's
 * facing about its point, as the core turns them (city-core
 * footprint.rs), and bounded. Exact at right angles, which is how every
 * rect-footed kind is placed today.
 */
export function footprintRects(kind: Dict, placement: { pos: Vec2; facing?: number }): Rect2[] {
  const out: Rect2[] = [];
  const turn = degToRad(Number(placement.facing ?? 0));
  const sinT = snappedf(Math.sin(turn), 1e-9);
  const cosT = snappedf(Math.cos(turn), 1e-9);
  const at = placement.pos;
  for (const shape of kind.footprint ?? []) {
    if (!("w" in shape)) {
      continue;
    }
    const corners = [
      new Vec2(shape.x, shape.z),
      new Vec2(shape.x + shape.w, shape.z),
      new Vec2(shape.x, shape.z + shape.d),
      new Vec2(shape.x + shape.w, shape.z + shape.d),
    ];
    out.push(boundsOf(corners.map((c) => new Vec2(at.x + (c.x * cosT - c.y * sinT) / 100, at.y + (c.x * sinT + c.y * cosT) / 100))));
  }
  return out;
}

/**
 * The rectangle (metres) that something filling the axis-aligned
 * footprint rectangle `r` (metres) draws in the walking band so that it
 * comes within the body clearance of every cell the grid blocks round it
 * and of none it leaves walkable: an edge the centres of `grid`'s blocked
 * cells lie beyond (the core blocks a cell whose centre is 10 cm or less
 * outside a footprint) moves out to 2.5 cm past them. A footprint's edges
 * fall anywhere across the 25 cm cells, so a thing drawn exactly on its
 * footprint can leave a blocked cell at a corner, 8 cm beyond both edges,
 * more than 10 cm from it; the next cells out lie 25 cm further, so the
 * grown edge stays clear of them.
 */
export function drawnRect(grid: NavQuery, r: Rect2): Rect2 {
  const lo = [0, 0];
  const hi = [0, 0];
  const origin = [grid.origin.x, grid.origin.y];
  const start = [r.x, r.y];
  const end = [r.endX, r.endY];
  for (let axis = 0; axis < 2; axis++) {
    // A cell's centre in whole centimetres, as the core's (GDScript divides
    // the cell's 25 cm as a whole number: 12).
    const o = origin[axis] + Math.trunc(CELL / 2);
    const a = start[axis] * 100;
    const b = end[axis] * 100;
    const first = o + CELL * Math.ceil((a - 10 - o) / CELL - 1e-6);
    const last = o + CELL * Math.floor((b + 10 - o) / CELL + 1e-6);
    lo[axis] = Math.min(a, first - 2.5) / 100;
    hi[axis] = Math.max(b, last + 2.5) / 100;
  }
  return new Rect2(lo[0], lo[1], hi[0] - lo[0], hi[1] - lo[1]);
}

/** A scenery item's points in metres (a bridge's two ends, a street's line). */
export function sceneryPoints(item: Dict): Vec2[] {
  switch (String(item.kind ?? "")) {
    case "bridge":
      return [ptM(item.from), ptM(item.to)];
    case "street":
    case "fence":
      return (item.points ?? []).map((p: Dict) => ptM(p));
    default:
      return [];
  }
}

/**
 * The point on a street's centre line (the manifest's `street` scenery)
 * nearest `p` (metres); null with no street (Godot's Vector2.INF).
 */
export function nearestStreet(manifest: Dict, p: Vec2): Vec2 | null {
  let best: Vec2 | null = null;
  for (const item of manifest.scenery ?? []) {
    if (String(item.kind ?? "") !== "street") {
      continue;
    }
    const pts = sceneryPoints(item);
    for (let k = 1; k < pts.length; k++) {
      const q = closestPointToSegment(p, pts[k - 1], pts[k]);
      if (best === null || p.distanceSquaredTo(q) < p.distanceSquaredTo(best)) {
        best = q;
      }
    }
  }
  return best;
}

/** The ground area an item covers, in metres. */
export function sceneryBounds(item: Dict): Rect2 {
  if ("rect" in item) {
    return rectM(item.rect);
  }
  const pts = sceneryPoints(item);
  if (pts.length === 0) {
    return new Rect2();
  }
  return boundsOf(pts).grow(Number(item.width ?? 0) / 200);
}

/**
 * The rooms a pack draws: every room with a floor but open ground (the
 * "ground" template), which is walked but not drawn, since the scenery
 * beneath it is its floor.
 */
export function drawnRooms(manifest: Dict): Dict[] {
  const out: Dict[] = [];
  for (const d of manifest.city?.districts ?? []) {
    for (const f of d.facilities ?? []) {
      for (const r of f.rooms ?? []) {
        if ((r.rect ?? null) !== null && String(r.template ?? "") !== "ground") {
          out.push(r);
        }
      }
    }
  }
  return out;
}

/**
 * The rooms the opening views frame: the drawn rooms but the transit
 * lines' platforms, so a stop out along a line never widens them (the
 * top-down view still frames everything, through `extent`).
 */
export function framedRooms(manifest: Dict): Dict[] {
  const platforms = new Set<string>();
  for (const line of manifest.lines ?? []) {
    for (const stop of line.stops ?? []) {
      for (const room of stop.platforms ?? []) {
        platforms.add(room);
      }
    }
  }
  return drawnRooms(manifest).filter((r) => !platforms.has(r.id));
}

/**
 * Everything the manifest lays out: rooms, the surfaces and edges of the
 * scenery (water, streets, bridges, fences) and the block lots. Planting
 * and street furniture stand within it or on the lawns beyond, which
 * never widen it.
 */
export function extent(manifest: Dict): Rect2 {
  const rects: Rect2[] = [];
  for (const d of manifest.city?.districts ?? []) {
    for (const f of d.facilities ?? []) {
      for (const r of f.rooms ?? []) {
        if ((r.rect ?? null) !== null) {
          rects.push(rectM(r.rect));
        }
      }
    }
  }
  for (const s of manifest.scenery ?? []) {
    const b = sceneryBounds(s);
    if (!b.isZero()) {
      rects.push(b);
    }
  }
  for (const p of placements(manifest)) {
    if (!p.size.isZero()) {
      rects.push(lot(p));
    }
  }
  return merge(rects);
}

/** `r` without `hole`, as up to four rectangles. */
export function subtract(r: Rect2, hole: Rect2): Rect2[] {
  if (!r.intersects(hole)) {
    return [r];
  }
  const h = r.intersection(hole);
  const out: Rect2[] = [];
  if (h.y > r.y) {
    out.push(new Rect2(r.x, r.y, r.w, h.y - r.y));
  }
  if (h.endY < r.endY) {
    out.push(new Rect2(r.x, h.endY, r.w, r.endY - h.endY));
  }
  if (h.x > r.x) {
    out.push(new Rect2(r.x, h.y, h.x - r.x, h.h));
  }
  if (h.endX < r.endX) {
    out.push(new Rect2(h.endX, h.y, r.endX - h.endX, h.h));
  }
  return out;
}

/** Land: the extent grown by `margin`, less every body of water. */
export function ground(manifest: Dict, margin: number): Rect2[] {
  let parts = [extent(manifest).grow(margin)];
  for (const s of manifest.scenery ?? []) {
    if (s.kind === "water") {
      const hole = rectM(s.rect);
      const next: Rect2[] = [];
      for (const p of parts) {
        next.push(...subtract(p, hole));
      }
      parts = next;
    }
  }
  return parts;
}

export function length(points: readonly Vec2[]): number {
  let total = 0;
  for (let k = 1; k < points.length; k++) {
    total += points[k - 1].distanceTo(points[k]);
  }
  return total;
}

/** The point `d` metres along a polyline, clamped to it: {pos, dir}. */
export function pointAt(points: readonly Vec2[], d: number): { pos: Vec2; dir: Vec2 } {
  if (points.length < 2) {
    return { pos: points.length === 1 ? points[0] : new Vec2(), dir: new Vec2(1, 0) };
  }
  let left = Math.max(d, 0);
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1];
    const b = points[k];
    const seg = a.distanceTo(b);
    if (left <= seg || k === points.length - 1) {
      const t = seg > 0 ? clampf(left / seg, 0, 1) : 0;
      return { pos: a.lerp(b, t), dir: b.sub(a).normalized() };
    }
    left -= seg;
  }
  return { pos: points[points.length - 1], dir: new Vec2(1, 0) };
}

/** Points every `spacing` metres along a polyline, from its start to its end. */
export function along(points: readonly Vec2[], spacing: number): { pos: Vec2; dir: Vec2 }[] {
  const out: { pos: Vec2; dir: Vec2 }[] = [];
  const total = length(points);
  const n = Math.trunc(Math.floor(total / spacing + 0.001));
  for (let k = 0; k <= n; k++) {
    out.push(pointAt(points, k * spacing));
  }
  return out;
}

export interface FenceModule {
  centre: Vec2;
  dir: Vec2;
  length: number;
}

/**
 * A fence along `points` (metres) laid as modules of about `module`
 * metres: {modules: [{centre, dir, length}], posts}. Each run gets a
 * whole number of modules, stretched to fit it exactly; a module's own
 * post stands at its start (toward the run's start), so corners need
 * nothing more, and a post closes each open end of the fence.
 */
export function fence(points: readonly Vec2[], module: number): { modules: FenceModule[]; posts: Vec2[] } {
  const modules: FenceModule[] = [];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1];
    const b = points[k];
    const run = a.distanceTo(b);
    if (run <= 0) {
      continue;
    }
    const n = Math.max(1, roundi(run / module));
    const dir = b.sub(a).div(run);
    for (let i = 0; i < n; i++) {
      modules.push({ centre: a.add(dir.mul((run * (i + 0.5)) / n)), dir, length: run / n });
    }
  }
  let posts: Vec2[] = [];
  if (points.length >= 2 && !points[0].equals(points[points.length - 1])) {
    posts = [points[0], points[points.length - 1]];
  }
  return { modules, posts };
}

export interface Bridge {
  a: Vec2;
  b: Vec2;
  width: number;
}

/**
 * How high a bridge's deck lifts a point `p` (metres) that stands on
 * one of `bridges` ({a, b, width}): `deck` metres, eased up over `ramp`
 * metres from each end (at once for no ramp); 0 off every bridge.
 */
export function deckHeight(bridges: readonly Bridge[], p: Vec2, deck: number, ramp: number): number {
  for (const br of bridges) {
    const a = br.a;
    const run = a.distanceTo(br.b);
    if (run <= 0) {
      continue;
    }
    const dir = br.b.sub(a).div(run);
    const t = p.sub(a).dot(dir);
    if (t < 0 || t > run || Math.abs(p.sub(a).dot(new Vec2(-dir.y, dir.x))) > br.width / 2) {
      continue;
    }
    return ramp <= 0 ? deck : deck * clampf(Math.min(t, run - t) / ramp, 0, 1);
  }
  return 0;
}

/**
 * The way from `pCm` (centimetres) to the nearest point of any transit
 * line's tracks, as a unit ground direction; zero with no track.
 */
export function towardTrack(manifest: Dict, pCm: Vec2): Vec2 {
  let best = Infinity;
  let out = new Vec2();
  for (const line of manifest.lines ?? []) {
    const count = (line.tracks ?? []).length;
    for (let index = 0; index < count; index++) {
      const track = trackPoints(line, index);
      for (let k = 1; k < track.length; k++) {
        const q = closestPointToSegment(pCm, track[k - 1], track[k]);
        const d = pCm.distanceTo(q);
        if (d < best && d > 0) {
          best = d;
          out = q.sub(pCm).div(d);
        }
      }
    }
  }
  return out;
}

export interface Wall {
  a: Vec2;
  b: Vec2;
  half: number;
}

/**
 * `p` (metres) moved just far enough to keep `clear` metres from every
 * wall in `walls` ({a, b, half}: a solid run from a to b, `half` metres
 * thick either side): pushed straight out from the nearest point of each
 * run it is too close to. A few passes settle corners and door jambs.
 */
export function clearOfWalls(p: Vec2, walls: readonly Wall[], clear: number): Vec2 {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const w of walls) {
      const a = w.a;
      const ab = w.b.sub(a);
      const t = clampf(p.sub(a).dot(ab) / Math.max(ab.lengthSquared(), 1e-9), 0, 1);
      const q = a.add(ab.mul(t));
      const need = w.half + clear;
      const d = p.distanceTo(q);
      if (d >= need) {
        continue;
      }
      const out = d > 1e-6 ? p.sub(q).div(d) : new Vec2(-ab.y, ab.x).normalized();
      p = q.add(out.mul(need));
      moved = true;
    }
    if (!moved) {
      break;
    }
  }
  return p;
}

/**
 * Whether `rectCm` (whole centimetres), grown by `marginCm`, holds no
 * walkable cell's centre on `nav`: ground a thing may stand on without
 * anyone walking through it. The rectangle holds its minimum edges and not
 * its maximum, as the core's footprints do.
 */
export function clearOfWalkable(nav: NavQuery, rectCm: Rect2, marginCm = 10): boolean {
  const grown = rectCm.grow(marginCm);
  const first = nav.cellOf(grown.position);
  const last = nav.cellOf(grown.end);
  for (let j = Math.max(0, first.y); j < Math.min(nav.rows, last.y + 1); j++) {
    for (let i = Math.max(0, first.x); i < Math.min(nav.cols, last.x + 1); i++) {
      const c = { x: i, y: j };
      if (nav.walkable(c) && grown.hasPoint(nav.centre(c))) {
        return false;
      }
    }
  }
  return true;
}

/** A block split along its longer side into lots about `target` metres wide. */
export function lots(r: Rect2, target: number): Rect2[] {
  const longX = r.w >= r.h;
  const span = longX ? r.w : r.h;
  const n = Math.max(1, roundi(span / target));
  const out: Rect2[] = [];
  for (let k = 0; k < n; k++) {
    out.push(longX ? new Rect2(r.x + (span / n) * k, r.y, span / n, r.h) : new Rect2(r.x, r.y + (span / n) * k, r.w, span / n));
  }
  return out;
}

// ---- Transit lines ----
// A line's tracks, vehicles and rider slots, laid as the core lays them
// (city-core index.rs and project.rs), in centimetres: the core's integer
// rounding aside, a vehicle drawn here stands where the projection says.

/**
 * Rows of slots a rider may stand in rather than sit, within this many
 * centimetres of a door.
 */
export const DOOR_ROW_CM = 65;

/** The line `id` in the manifest, or an empty dictionary. */
export function lineOf(manifest: Dict, id: string): Dict {
  for (const line of manifest.lines ?? []) {
    if (String(line.id ?? "") === id) {
      return line;
    }
  }
  return {};
}

/**
 * The track of `line` for direction `index` (0 east, 1 west): its
 * centreline offset by `tracks[index]` centimetres, south-positive, each
 * end along its own segment's perpendicular and each bend mitred (capped
 * at four times the offset from the vertex, as the core caps it).
 */
export function trackPoints(line: Dict, index: number): Vec2[] {
  const points: Vec2[] = [];
  for (const p of line.points ?? []) {
    points.push(new Vec2(Number(p.x), Number(p.z)));
  }
  const tracks: number[] = line.tracks ?? [];
  const offset = index < tracks.length ? Number(tracks[index]) : 0;
  const n = points.length;
  if (n < 2 || offset === 0) {
    return points;
  }
  const perp = (a: Vec2, b: Vec2): Vec2 => {
    const d = b.sub(a);
    return d.isZero() ? new Vec2() : new Vec2(-d.y, d.x).normalized().mul(offset);
  };
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    let shift: Vec2;
    if (i === 0) {
      shift = perp(points[0], points[1]);
    } else if (i === n - 1) {
      shift = perp(points[i - 1], points[i]);
    } else {
      const inOff = perp(points[i - 1], points[i]);
      const outOff = perp(points[i], points[i + 1]);
      const dIn = points[i].sub(points[i - 1]);
      const dOut = points[i + 1].sub(points[i]);
      const denom = dIn.cross(dOut);
      if (denom === 0) {
        shift = inOff;
      } else {
        shift = inOff.add(dIn.mul(outOff.sub(inOff).cross(dOut) / denom));
        const cap = 4 * Math.abs(offset);
        if (shift.length() > cap) {
          shift = shift.normalized().mul(cap);
        }
      }
    }
    out.push(points[i].add(shift));
  }
  return out;
}

/**
 * The point `along` centimetres from a track's first point, carried
 * straight on past either end along its end segment (a vehicle part way
 * through a portal is drawn where it is).
 */
export function pointAlong(track: readonly Vec2[], alongCm: number): Vec2 {
  const n = track.length;
  if (n === 0) {
    return new Vec2();
  }
  if (n === 1) {
    return track[0];
  }
  if (alongCm < 0) {
    return track[0].add(track[1].sub(track[0]).normalized().mul(alongCm));
  }
  let left = alongCm;
  for (let k = 1; k < n; k++) {
    const seg = track[k - 1].distanceTo(track[k]);
    if (left <= seg || k === n - 1) {
      return seg > 0 ? track[k - 1].add(track[k].sub(track[k - 1]).normalized().mul(left)) : track[k];
    }
    left -= seg;
  }
  return track[n - 1];
}

/**
 * How far `p` (cm) lies inside the nearer end (portal) of `track`,
 * measured along the track's end segments (negative beyond the portal):
 * the trams fade out as their middles near a portal.
 */
export function insidePortals(track: readonly Vec2[], p: Vec2): number {
  const n = track.length;
  if (n < 2) {
    return Infinity;
  }
  const intoStart = track[1].sub(track[0]).normalized();
  const intoEnd = track[n - 2].sub(track[n - 1]).normalized();
  return Math.min(p.sub(track[0]).dot(intoStart), p.sub(track[n - 1]).dot(intoEnd));
}

/**
 * Which side of a vehicle at `from` running along `travel` (ground
 * directions, x east and y south) the point `at` lies: 1 on its left, -1
 * on its right, 0 straight ahead or behind. The one measure of a
 * platform's side, for the doors (platformSide) and for the first
 * person's view out (TramTimes.platformSide).
 */
export function sideOf(at: Vec2, from: Vec2, travel: Vec2): number {
  const left = new Vec2(travel.y, -travel.x);
  const side = at.sub(from).dot(left);
  return side > 0 ? 1 : side < 0 ? -1 : 0;
}

/**
 * Which side of vehicle `view` its stop's platform lies on: 1 on its left
 * (the way it runs), -1 on its right, 0 when it stands at no stop or the
 * side can't be told.
 */
export function platformSide(manifest: Dict, view: Dict): number {
  const line = lineOf(manifest, String(view.line ?? ""));
  const stopId = view.stop ?? null;
  if (Object.keys(line).length === 0 || stopId === null) {
    return 0;
  }
  const index = String(view.direction ?? "east") === "east" ? 0 : 1;
  for (const stop of line.stops ?? []) {
    if (String(stop.id ?? "") !== String(stopId)) {
      continue;
    }
    const platforms: string[] = stop.platforms ?? [];
    if (index >= platforms.length) {
      return 0;
    }
    const room = roomOf(manifest, String(platforms[index]));
    if ((room.rect ?? null) === null) {
      return 0;
    }
    const r = room.rect;
    const centre = new Vec2(Number(r.x) + Number(r.w) / 2, Number(r.z) + Number(r.d) / 2);
    const heading = degToRad(Number(view.heading ?? 90));
    const travel = new Vec2(Math.sin(heading), -Math.cos(heading));
    const front = new Vec2(Number(view.pos?.x ?? 0), Number(view.pos?.z ?? 0));
    return sideOf(centre, front, travel);
  }
  return 0;
}

/** The room `id` of the manifest's districts, or an empty dictionary. */
export function roomOf(manifest: Dict, id: string): Dict {
  for (const d of manifest.city?.districts ?? []) {
    for (const f of d.facilities ?? []) {
      for (const r of f.rooms ?? []) {
        if (String(r.id ?? "") === id) {
          return r;
        }
      }
    }
  }
  return {};
}

/**
 * Where slot `slot` sits along a vehicle, in centimetres behind its front:
 * the middle of its row, two slots a row and `capacity / 2` rows (rounded
 * up), front row first; a rider with no slot (null) rides in the middle.
 */
export function slotAlong(vehicle: Dict, slot: number | null): number {
  const len = Math.trunc(vehicle.length ?? 0);
  if (slot === null || slot === undefined) {
    return idiv(len, 2);
  }
  const rows = Math.max(idiv(Math.trunc(vehicle.capacity ?? 0) + 1, 2), 1);
  const row = Math.min(idiv(Math.trunc(slot), 2), rows - 1);
  return idiv((2 * row + 1) * len, 2 * rows);
}

/**
 * Slot `slot`'s place in a vehicle's own frame, in centimetres: x ahead
 * of its front (so negative), y to the left of the way it runs. Even
 * slots sit 50 cm left of the middle, odd ones 50 cm right, as the core
 * draws them; a rider with no slot rides in the middle.
 */
export function slotLocal(vehicle: Dict, slot: number | null): Vec2 {
  const across = slot === null || slot === undefined ? 0 : Math.trunc(slot) % 2 === 0 ? 50 : -50;
  return new Vec2(-slotAlong(vehicle, slot), across);
}

/**
 * Whether a rider in `slot` is seated: every row but those beside a door,
 * where riders stand (and one with no slot stands in the aisle).
 */
export function slotSeated(vehicle: Dict, slot: number | null): boolean {
  if (slot === null || slot === undefined) {
    return false;
  }
  const at = slotAlong(vehicle, slot);
  for (const door of vehicle.doors ?? []) {
    if (Math.abs(at - Math.trunc(door)) <= DOOR_ROW_CM) {
      return false;
    }
  }
  return true;
}
