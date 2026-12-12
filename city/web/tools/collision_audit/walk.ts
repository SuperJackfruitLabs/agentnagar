// Follows city/godot/tools/collision_audit/walk.gd.
//
// The collision audit's recorded day: every public walker's cells tick by
// tick (what the client draws them crossing), the trams, and the player
// walked along every street and into every building. The core decides all
// of it, so the day is the same in every style.

import * as CityGeometry from "../../src/core/city_geometry";
import type { Dict } from "../../src/core/gd";
import { Vec2 } from "../../src/core/gd";
import { point } from "../../src/core/motion";
import type { Cell, NavQuery } from "../../src/core/nav_query";
import type { Main } from "../../src/main";

/** A waypoint along a street every this many metres. */
export const STREET_STEP_M = 8.0;
/** The most ticks the player spends reaching one waypoint. */
export const LEG_TICKS = 80;
/** Ticks standing still before a leg counts as stuck. */
export const STUCK_TICKS = 4;
/** The most ticks the whole run takes, the player's walk included. */
export const MAX_TICKS = 2400;

/** NavQuery's own per-cell rooms and outdoor flags, which the audit reads as Godot's reads `_room` and `_outdoor`. */
export function gridOf(nav: NavQuery): { room: Int32Array; outdoor: boolean[] } {
  return nav as unknown as { room: Int32Array; outdoor: boolean[] };
}

/**
 * A day's record: visits are flat [tick, occupant, i, j, end] records (end
 * 1 for the cell a walker ends the tick on); seated [tick, occupant, i, j]
 * where the seated sit; vehicles [tick, vehicle, x, z, heading]
 * (centimetres, degrees), each vehicle's line in vehicleLines; the
 * player's visits [tick, i, j, end].
 */
export interface Day {
  day_ticks: number;
  ticks_run: number;
  occupants: string[];
  visits: Int32Array;
  seated: Int32Array;
  vehicles: Float64Array;
  vehicle_ids: string[];
  vehicle_lines: string[];
  player: { id: string; visits: Int32Array; waypoints: Dict[]; log: Dict[] };
}

/** The cells a view crossed last tick (0) and stands on now (1): "i,j" -> whether it is where the view ends the tick. */
function cells(nav: NavQuery, v: Dict): Map<string, [Cell, number]> {
  const out = new Map<string, [Cell, number]>();
  for (const p of v.trail ?? []) {
    const c = nav.cellOf(point(p));
    out.set(`${c.x},${c.y}`, [c, 0]);
  }
  if ((v.pos ?? null) !== null) {
    const c = nav.cellOf(point(v.pos));
    out.set(`${c.x},${c.y}`, [c, 1]);
  }
  return out;
}

/** Every occupant view of a projection by ID (SceneModel's flatten). */
function flatten(p: Dict): Map<string, Dict> {
  const out = new Map<string, Dict>();
  for (const room of p.rooms ?? []) {
    for (const v of [...(room.occupants ?? []), ...(room.waiting ?? [])]) {
      out.set(v.id, v);
    }
  }
  for (const v of [...(p.in_transit ?? []), ...(p.aboard ?? [])]) {
    out.set(v.id, v);
  }
  return out;
}

/**
 * The player's route: points every STREET_STEP_M along every street and
 * the bridge (snapped to the nearest walkable cell), then every indoor
 * room by `goRoom`.
 */
export function route(main: Main): Dict[] {
  const nav = main.nav as NavQuery;
  const legs: Dict[] = [];
  for (const item of main.manifest.scenery ?? []) {
    const kind = String(item.kind ?? "");
    if (kind !== "street" && kind !== "bridge") {
      continue;
    }
    const pts = CityGeometry.sceneryPoints(item);
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1];
      const b = pts[k];
      const n = Math.max(1, Math.trunc(Math.ceil(a.distanceTo(b) / STREET_STEP_M)));
      for (let s = 0; s <= n; s++) {
        const c = snap(nav, a.lerp(b, s / n).mul(100.0));
        if (c !== null) {
          legs.push({ kind: "point", street: kind, cell: c, at: nav.centre(c) });
        }
      }
    }
  }
  const outdoor = gridOf(nav).outdoor;
  for (const id of nav.roomIds) {
    const r = CityGeometry.roomOf(main.manifest, id);
    const indoor = !outdoor[nav.roomIds.indexOf(id)] && String(r.template ?? "") !== "ground";
    if (indoor) {
      legs.push({ kind: "room", room: id });
      // And back out to the square (south of its tree) before the next.
      const out = snap(nav, main.squareCentre().add(new Vec2(0, 600)));
      if (out !== null) {
        legs.push({ kind: "point", street: "exit", cell: out, at: nav.centre(out) });
      }
    }
  }
  return legs;
}

/** The walkable cell nearest `pCm` within 6 m, or null. */
function snap(nav: NavQuery, pCm: Vec2): Cell | null {
  const c0 = nav.cellOf(pCm);
  for (let r = 0; r < 25; r++) {
    let best: Cell | null = null;
    let bestD = Infinity;
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) {
          continue;
        }
        const c = { x: c0.x + di, y: c0.y + dj };
        if (nav.walkable(c)) {
          const d = nav.centre(c).distanceTo(pCm);
          if (d < bestD) {
            best = c;
            bestD = d;
          }
        }
      }
    }
    if (best !== null) {
      return best;
    }
  }
  return null;
}

/**
 * Runs the day: `ticks` ticks recorded for every public walker (seated and
 * aboard people are not walking), the player walking its route meanwhile
 * and on until it is done. Returns the record.
 */
export function day(main: Main, ticks: number): Day {
  const nav = main.nav as NavQuery;
  const ids = new Map<string, number>();
  const idList: string[] = [];
  const visits: number[] = [];
  const seated: number[] = [];
  const vehicles: number[] = [];
  const vid = new Map<string, number>();
  const vehicleLines: string[] = [];
  const playerVisits: number[] = [];
  const legs = route(main);
  const log: Dict[] = [];
  let leg = -1;
  let legStart = 0;
  let still = 0;
  let lastCell: Cell = { x: -1, y: -1 };
  const pid = main.player.id;
  let tick = 0;
  let started = false;
  const world = main.driver.world;
  while (tick < MAX_TICKS && world !== null) {
    main.driver.stepOnce();
    tick += 1;
    let p: Dict;
    try {
      p = JSON.parse(world.projectJson(main.driver.viewer));
    } catch {
      continue;
    }
    const flat = flatten(p);
    if (tick <= ticks) {
      for (const [id, v] of flat) {
        if (id === pid || (v.vehicle ?? null) !== null || (v.pos ?? null) === null) {
          continue;
        }
        if (!ids.has(id)) {
          ids.set(id, idList.length);
          idList.push(id);
        }
        const n = ids.get(id) as number;
        if ((v.seat ?? null) !== null) {
          // Seated: where, so walking to and from a seat can be told apart
          // from walking through furniture.
          const at = nav.cellOf(point(v.pos));
          seated.push(tick, n, at.x, at.y);
          continue;
        }
        for (const [c, end] of cells(nav, v).values()) {
          visits.push(tick, n, c.x, c.y, end);
        }
      }
      for (const v of p.vehicles ?? []) {
        if (!vid.has(v.id)) {
          vid.set(v.id, vid.size);
          vehicleLines.push(String(v.line ?? ""));
        }
        vehicles.push(tick, vid.get(v.id) as number, Number(v.pos.x), Number(v.pos.z), Number(v.heading));
      }
    }
    // The player.
    const me: Dict = flat.get(pid) ?? {};
    const onGround = Object.keys(me).length > 0 && (me.vehicle ?? null) === null && (me.pos ?? null) !== null;
    if (onGround) {
      for (const [c, end] of cells(nav, me).values()) {
        playerVisits.push(tick, c.x, c.y, end);
      }
    }
    if (!started) {
      if (onGround) {
        started = true;
        leg = -1;
        still = STUCK_TICKS;
      } else if (tick > ticks) {
        break;
      }
    }
    if (started && leg < legs.length) {
      const here = onGround ? nav.cellOf(point(me.pos)) : lastCell;
      still = here.x === lastCell.x && here.y === lastCell.y && me.moving !== true ? still + 1 : 0;
      lastCell = here;
      let arrived = false;
      if (leg >= 0) {
        const L = legs[leg];
        if (L.kind === "point") {
          arrived = (here.x === L.cell.x && here.y === L.cell.y) || Math.hypot(here.x - L.cell.x, here.y - L.cell.y) <= 1.5;
        } else {
          arrived = nav.roomAt(here) === L.room && still >= 2;
        }
      }
      if (leg < 0 || arrived || still >= STUCK_TICKS + 2 || tick - legStart > LEG_TICKS) {
        if (leg >= 0) {
          log.push({ leg, ended: tick, how: arrived ? "arrived" : still >= STUCK_TICKS + 2 ? "stuck" : "timeout", at: [here.x, here.y] });
        }
        leg += 1;
        while (leg < legs.length) {
          const L = legs[leg];
          const r = L.kind === "point" ? main.player.goPoint(L.at) : main.player.goRoom(L.room);
          legStart = tick;
          still = 0;
          if (r.ok === true) {
            break;
          }
          log.push({ leg, ended: tick, how: "refused", reply: r });
          leg += 1;
        }
      }
    }
    if (tick >= ticks && (!started || leg >= legs.length)) {
      break;
    }
  }
  const wp = legs.map((L) => (L.kind === "room" ? { ...L } : { kind: "point", street: L.street, cell: [L.cell.x, L.cell.y] }));
  return {
    day_ticks: ticks,
    ticks_run: tick,
    occupants: idList,
    visits: new Int32Array(visits),
    seated: new Int32Array(seated),
    vehicles: new Float64Array(vehicles),
    vehicle_ids: [...vid.keys()],
    vehicle_lines: vehicleLines,
    player: { id: pid, visits: new Int32Array(playerVisits), waypoints: wp, log },
  };
}
