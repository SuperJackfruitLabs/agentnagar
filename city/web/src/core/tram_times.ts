// Follows city/godot/core/tram_times.gd.
//
// When the next tram comes, for the HUD's countdown and the map's card.
// For a stop and a direction it counts the ticks until a tram stands
// there with its doors open, from the vehicles the viewer sees and the
// line's timetable, the way the core estimates a catch (transit.rs
// `catch_tick`): a tram on its way runs at its timetable speed and stands
// a dwell at each stop between; with none on the way, the next one the
// timetable sends in from the portal. It also finds the stop a platform
// room belongs to, names stops, and says which side of a tram a stop's
// platform is on. Holds no nodes. Positions are centimetres.

import * as CityGeometry from "./city_geometry";
import type { Dict } from "./gd";
import { Rect2, Vec2, idiv } from "./gd";

/** Directions by index, as the lines list their tracks and platforms. */
export const DIRECTIONS = ["east", "west"];
/** The core's cell: a timetable's speed is in cells a tick. */
export const CELL_CM = 25;

function directionOf(v: Dict): number {
  return v.direction === "west" ? 1 : 0;
}

/** +1 east, -1 west: which way along the track a direction runs. */
function sign(direction: number): number {
  return direction === 1 ? -1 : 1;
}

function lengthOf(line: Dict): number {
  return Number(line.vehicle?.length ?? 0);
}

/** Where a vehicle's centre is when its front is at `front`. */
function centreOf(line: Dict, front: number, direction: number): number {
  return front - sign(direction) * Math.floor(lengthOf(line) / 2);
}

/**
 * Where its front enters: the west end of the eastbound track, the east
 * end of the westbound one.
 */
function portal(line: Dict, direction: number): number {
  if (direction === 0) {
    return 0;
  }
  return Math.round(CityGeometry.length(CityGeometry.trackPoints(line, 1)));
}

/**
 * Ticks a tram with its front at `front` takes to stand at `stop`, at its
 * timetable speed, standing a dwell at each stop between.
 */
function run(line: Dict, stop: Dict, direction: number, front: number): number {
  const timetable: Dict = line.timetable ?? {};
  const perTick = Math.max(Number(timetable.speed ?? 1) * CELL_CM, 1);
  const s = sign(direction);
  const centre = centreOf(line, front, direction);
  const at = Number(stop.at);
  let between = 0;
  for (const x of line.stops ?? []) {
    if (s * (Number(x.at) - centre) > 0 && s * (at - Number(x.at)) > 0) {
      between += 1;
    }
  }
  const stopFront = at + s * Math.floor(lengthOf(line) / 2);
  return Math.ceil(Math.max(0, s * (stopFront - front)) / perTick) + between * Math.trunc(timetable.dwell ?? 0);
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export class TramTimes {
  static readonly DIRECTIONS = DIRECTIONS;

  /** Line id -> the line, from the layout. */
  lines = new Map<string, Dict>();
  /** The latest projection's tick and vehicles. */
  tick = 0;
  vehicles: Dict[] = [];
  /** Ticks a real second: the driver's speed, or 0 while paused. */
  speed = 1;
  /** Platform room id -> {line, stop, direction (index)}. */
  private readonly platforms = new Map<string, { line: string; stop: string; direction: number }>();
  /** Platform room id -> its rectangle. */
  private readonly rects = new Map<string, Rect2>();
  /** Vehicle id -> the tick its doors were first seen open, while they are. */
  private opened = new Map<string, number>();

  /**
   * The lines of a district layout (the manifest, parsed), with their
   * stops' platform rooms.
   */
  static fromLayout(layout: Dict): TramTimes {
    const t = new TramTimes();
    for (const line of layout.lines ?? []) {
      t.lines.set(line.id, line);
      for (const stop of line.stops ?? []) {
        const platforms: string[] = stop.platforms ?? [];
        for (let i = 0; i < platforms.length; i++) {
          t.platforms.set(platforms[i], { line: line.id, stop: stop.id, direction: i });
        }
      }
    }
    for (const d of layout.city?.districts ?? []) {
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          if (t.platforms.has(r.id) && (r.rect ?? null) !== null) {
            const rc = r.rect;
            t.rects.set(r.id, new Rect2(Number(rc.x), Number(rc.z), Number(rc.w), Number(rc.d)));
          }
        }
      }
    }
    return t;
  }

  /**
   * Takes in a projection: its tick and vehicles, and when each open door
   * was first seen open (a tram seen first mid-dwell counts from then).
   */
  observe(p: Dict): void {
    this.tick = Math.trunc(p.tick ?? 0);
    this.vehicles = p.vehicles ?? [];
    const open = new Map<string, number>();
    for (const v of this.vehicles) {
      if (v.doors_open === true) {
        open.set(v.id, this.opened.get(v.id) ?? this.tick);
      }
    }
    this.opened = open;
  }

  /**
   * The stop platform room `room` belongs to: {line, stop, direction}, the
   * direction (0 east, 1 west) of the trams that stop beside it; null for
   * any other room.
   */
  platform(room: string): { line: string; stop: string; direction: number } | null {
    return this.platforms.get(room) ?? null;
  }

  /** The platform room of `stop` on the `direction` side, or "". */
  platformRoom(lineId: string, stopId: string, direction: number): string {
    const platforms: string[] = this.stop(lineId, stopId).platforms ?? [];
    return direction < platforms.length ? String(platforms[direction]) : "";
  }

  /**
   * The stop whose platforms are among `rooms` (room ids): {line, stop},
   * or null for a place that is no stop.
   */
  stopAmong(rooms: readonly string[]): { line: string; stop: string } | null {
    for (const room of rooms) {
      const at = this.platform(String(room));
      if (at !== null) {
        return { line: at.line, stop: at.stop };
      }
    }
    return null;
  }

  /** The line stop `stopId` is on, or "". */
  lineOfStop(stopId: string): string {
    for (const id of this.lines.keys()) {
      if (Object.keys(this.stop(id, stopId)).length > 0) {
        return id;
      }
    }
    return "";
  }

  /**
   * Whether trams running `direction` from `stop` have a stop still ahead
   * to take a rider to: at the last stop a player is never taken on (the
   * core refuses a Board there, `NotYourDirection`).
   */
  runsOn(lineId: string, stopId: string, direction: number): boolean {
    const here = this.stop(lineId, stopId);
    if (Object.keys(here).length === 0) {
      return false;
    }
    const s = sign(direction);
    return ((this.lines.get(lineId) as Dict).stops ?? []).some((x: Dict) => s * (Number(x.at) - Number(here.at)) > 0);
  }

  /** A stop's name, as the line gives it. */
  stopName(lineId: string, stopId: string): string {
    return String(this.stop(lineId, stopId).name ?? stopId);
  }

  /** Vehicle `id`'s latest view, or {}. */
  vehicle(id: string): Dict {
    for (const v of this.vehicles) {
      if (v.id === id) {
        return v;
      }
    }
    return {};
  }

  /**
   * The tram standing at `stop` with its doors open that runs `direction`,
   * or {}.
   */
  standingOpen(lineId: string, stopId: string, direction: number): Dict {
    for (const v of this.vehicles) {
      if (v.line === lineId && directionOf(v) === direction && v.doors_open === true && v.stop === stopId) {
        return v;
      }
    }
    return {};
  }

  /**
   * The stop vehicle view `v` stands at, or else the next it will stand
   * at: {id, name, at}, or {} past the last.
   */
  nextStop(v: Dict): Dict {
    const line: Dict = this.lines.get(v.line) ?? {};
    if ((v.stop ?? null) !== null) {
      const here = this.stop(v.line, v.stop);
      if (Object.keys(here).length > 0) {
        return here;
      }
    }
    const s = sign(directionOf(v));
    const centre = centreOf(line, Number(v.along ?? 0), directionOf(v));
    let best: Dict = {};
    for (const stop of line.stops ?? []) {
      if (s * (Number(stop.at) - centre) > 0 && (Object.keys(best).length === 0 || s * Number(stop.at) < s * Number(best.at))) {
        best = stop;
      }
    }
    return best;
  }

  /**
   * Which way from a tram running along ground direction `dir` (x east, y
   * south) the platform of `stop` on its side lies: 1 for its left, -1 for
   * its right (CityGeometry.sideOf); left when the platform is unknown or
   * straight ahead. `from` is where the tram is.
   */
  platformSide(lineId: string, stopId: string, direction: number, from: Vec2, dir: Vec2): number {
    const rect = this.rects.get(this.platformRoom(lineId, stopId, direction));
    if (rect === undefined || dir.isZero()) {
      return 1;
    }
    return CityGeometry.sideOf(rect.center(), from, dir) < 0 ? -1 : 1;
  }

  /**
   * Ticks from now until a tram running `direction` (0 east, 1 west)
   * stands at `stop` with its doors open: 0 while one does, -1 on a line or
   * stop not known.
   */
  ticksUntil(lineId: string, stopId: string, direction: number): number {
    const line: Dict = this.lines.get(lineId) ?? {};
    const stop = this.stop(lineId, stopId);
    if (Object.keys(line).length === 0 || Object.keys(stop).length === 0) {
      return -1;
    }
    const timetable: Dict = line.timetable ?? {};
    const dwell = Math.trunc(timetable.dwell ?? 0);
    const s = sign(direction);
    let best = -1;
    for (const v of this.vehicles) {
      if (v.line !== lineId || directionOf(v) !== direction) {
        continue;
      }
      if (v.stop === stopId) {
        // Standing there with its doors open it takes riders now (whether
        // it has room is not shown: a full one leaves them behind). With
        // its doors shut it takes no one more: the next one will.
        if (v.doors_open === true) {
          return 0;
        }
        continue;
      }
      const front = Number(v.along ?? 0);
      if (s * (Number(stop.at) - centreOf(line, front, direction)) <= 0) {
        continue;
      }
      let standing = 0;
      if (v.status === "standing") {
        standing = v.doors_open === true ? Math.max(0, (this.opened.get(v.id) ?? this.tick) + dwell - this.tick) : 0;
      }
      const arrives = standing + run(line, stop, direction, front);
      best = best < 0 ? arrives : Math.min(best, arrives);
    }
    if (best >= 0) {
      return best;
    }
    // None on the way: the next the timetable sends in from the portal.
    return this.byTimetable(line, stop, direction);
  }

  /**
   * Ticks from now until the next tram the timetable sends in running
   * `direction` (the first to enter after this tick) stands at `stop`.
   */
  private byTimetable(line: Dict, stop: Dict, direction: number): number {
    const timetable: Dict = line.timetable ?? {};
    const headway = Math.max(Math.trunc(timetable.headway ?? 1), 1);
    const offsets: number[] = timetable.offset ?? [0, 0];
    const offset = direction < offsets.length ? Math.trunc(offsets[direction]) : 0;
    const entry = this.tick < offset ? Math.max(offset, 1) : offset + (idiv(this.tick - offset, headway) + 1) * headway;
    return entry - this.tick + run(line, stop, direction, portal(line, direction));
  }

  /**
   * Ticks from now until a player joining now (or waiting at a portal to
   * ride in) stands at `stop`: it rides the next tram to enter that reaches
   * the stop first, either way (as the core's `soonest_entry` picks it), so
   * the trams already on the line do not count. -1 on a line or stop not
   * known.
   */
  ticksToRideIn(lineId: string, stopId: string): number {
    const line: Dict = this.lines.get(lineId) ?? {};
    const stop = this.stop(lineId, stopId);
    if (Object.keys(line).length === 0 || Object.keys(stop).length === 0) {
      return -1;
    }
    return Math.min(this.byTimetable(line, stop, 0), this.byTimetable(line, stop, 1));
  }

  /** ticksToRideIn in real seconds, as secondsUntil counts them. */
  secondsToRideIn(lineId: string, stopId: string, fraction = 0): number {
    const ticks = this.ticksToRideIn(lineId, stopId);
    if (ticks < 0) {
      return -1;
    }
    const rate = this.speed > 0 ? this.speed : 1;
    return Math.ceil(Math.max(0, ticks - fraction) / rate);
  }

  /**
   * Real seconds until then, `fraction` of the current tick already gone:
   * ticks over the speed (a tick a second at 1×), rounded up; the ticks
   * themselves while paused. -1 when unknown.
   */
  secondsUntil(lineId: string, stopId: string, direction: number, fraction = 0): number {
    const ticks = this.ticksUntil(lineId, stopId, direction);
    if (ticks < 0) {
      return -1;
    }
    const rate = this.speed > 0 ? this.speed : 1;
    return Math.ceil(Math.max(0, ticks - fraction) / rate);
  }

  /**
   * The map card's line for `stop`: "East in 12 s · West in 27 s", each way
   * that has a tram coming.
   */
  cardLine(lineId: string, stopId: string, fraction = 0): string {
    const parts: string[] = [];
    for (let i = 0; i < DIRECTIONS.length; i++) {
      const n = this.secondsUntil(lineId, stopId, i, fraction);
      if (n >= 0) {
        parts.push(`${capitalise(DIRECTIONS[i])} in ${n} s`);
      }
    }
    return parts.join(" · ");
  }

  // ---- The line's geometry, as the core measures it ----

  private stop(lineId: string, stopId: string): Dict {
    for (const stop of this.lines.get(lineId)?.stops ?? []) {
      if (stop.id === stopId) {
        return stop;
      }
    }
    return {};
  }
}
