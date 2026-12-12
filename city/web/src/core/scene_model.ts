// Follows city/godot/core/scene_model.gd.
//
// Turns successive projections into the changes a style pack renders: who
// appeared or left, their pose, where they move, their headline, and the
// time of day; which vehicles run, where, and with their doors open or
// shut; and who boards or steps off them. It holds only what the
// projection gave it.
//
// Riders (the projection's `aboard`) are occupants like any other, in no
// room, whose views carry their `vehicle` and `slot`.

import type { Dict } from "./gd";
import { deepEqual } from "./gd";

export interface Held {
  view: Dict;
  pose: string;
  room: string | null;
}

export function poseOf(view: Dict, waiting: boolean): string {
  if (view.moving === true) {
    return "walking";
  }
  if (waiting) {
    return "queued";
  }
  // A perch is sat on through a use, with no seat.
  const using = view.using;
  if ((view.seat ?? null) !== null || (using !== null && typeof using === "object" && using.capability === "sit")) {
    return "sitting";
  }
  return "standing";
}

function flatten(p: Dict): Map<string, Held> {
  const out = new Map<string, Held>();
  for (const room of p.rooms ?? []) {
    for (const v of room.occupants ?? []) {
      out.set(v.id, { view: v, pose: poseOf(v, false), room: room.id });
    }
    for (const v of room.waiting ?? []) {
      out.set(v.id, { view: v, pose: poseOf(v, true), room: room.id });
    }
  }
  for (const v of p.in_transit ?? []) {
    out.set(v.id, { view: v, pose: poseOf(v, false), room: null });
  }
  for (const v of p.aboard ?? []) {
    out.set(v.id, { view: v, pose: poseOf(v, false), room: null });
  }
  return out;
}

/** Where a vehicle is and how it moved: what a moved vehicle is drawn from. */
function run(v: Dict): unknown[] {
  return [v.pos ?? null, v.heading ?? null, v.along ?? null, v.trail ?? []];
}

function motionOf(v: Dict): unknown[] {
  return [v.pos ?? null, v.facing ?? 0, v.trail ?? []];
}

export class SceneModel {
  /** id -> {view, pose, room} */
  occupants = new Map<string, Held>();
  /** id -> the vehicle's latest view. */
  vehicles = new Map<string, Dict>();
  /** Minutes after midnight, or -1 without a clock. */
  time = -1;
  /** How hard it rains, 0 to 100 percent (0 without weather). */
  rain = 0;

  static poseOf = poseOf;

  /**
   * Applies projection `p` and returns the changes, in this order: left,
   * vehicle_appeared, appeared, aboard, pose, moved, vehicle_moved, doors,
   * vehicle_left, presence, time, rain. A vehicle appears before anyone
   * drawn inside it, and its riders step off before it leaves.
   */
  apply(p: Dict): Dict[] {
    const next = flatten(p);
    const left: Dict[] = [];
    const appeared: Dict[] = [];
    const boarding: Dict[] = [];
    const poses: Dict[] = [];
    const moves: Dict[] = [];
    const presence: Dict[] = [];
    for (const id of [...this.occupants.keys()].sort()) {
      if (!next.has(id)) {
        left.push({ type: "left", id });
      }
    }
    for (const id of [...next.keys()].sort()) {
      const now = next.get(id) as Held;
      const v = now.view;
      const was = this.occupants.get(id);
      if (was === undefined) {
        appeared.push({ type: "appeared", occupant: v, pose: now.pose, room: now.room });
        continue;
      }
      const ride = v.vehicle ?? null;
      if ((was.view.vehicle ?? null) !== ride || (was.view.slot ?? null) !== (v.slot ?? null)) {
        boarding.push({ type: "aboard", id, vehicle: ride, slot: v.slot ?? null, pos: v.pos ?? null });
      }
      if (was.pose !== now.pose) {
        poses.push({ type: "pose", id, pose: now.pose });
      }
      // Movement is replayed from what happened last tick (the trail from
      // where it was), never from the plan, so a held-up walker stands still.
      if (!deepEqual(motionOf(was.view), motionOf(v))) {
        moves.push({ type: "moved", id, from: was.view.pos ?? null, pos: v.pos ?? null, facing: v.facing ?? 0, trail: v.trail ?? [] });
      }
      const hWas = was.view.presence?.headline ?? null;
      const hNow = v.presence?.headline ?? null;
      if (hWas !== hNow) {
        presence.push({ type: "presence", id, headline: hNow });
      }
    }
    this.occupants = next;
    const runs = this.vehicleChanges(p);
    const changes: Dict[] = [
      ...left,
      ...runs.appeared,
      ...appeared,
      ...boarding,
      ...poses,
      ...moves,
      ...runs.moved,
      ...runs.doors,
      ...runs.left,
      ...presence,
    ];
    const minutes = p.time_of_day ?? null;
    const t = minutes === null ? -1 : Math.trunc(Number(minutes));
    if (t !== this.time) {
      this.time = t;
      if (t >= 0) {
        changes.push({ type: "time", minutes: t });
      }
    }
    const r = p.rain ?? null;
    const percent = r === null ? 0 : Math.trunc(Number(r));
    if (percent !== this.rain) {
      this.rain = percent;
      changes.push({ type: "rain", percent });
    }
    return changes;
  }

  /**
   * The vehicles of projection `p` against those held, by id: which
   * appeared, moved (with `from`, where the front was), opened or shut
   * their doors, and left. The held vehicles become `p`'s.
   */
  private vehicleChanges(p: Dict): { appeared: Dict[]; moved: Dict[]; doors: Dict[]; left: Dict[] } {
    const out = { appeared: [] as Dict[], moved: [] as Dict[], doors: [] as Dict[], left: [] as Dict[] };
    const next = new Map<string, Dict>();
    for (const v of p.vehicles ?? []) {
      next.set(v.id, v);
    }
    for (const id of [...next.keys()].sort()) {
      const v = next.get(id) as Dict;
      const was = this.vehicles.get(id);
      if (was === undefined) {
        out.appeared.push({ type: "vehicle_appeared", view: v });
        continue;
      }
      if (!deepEqual(run(was), run(v))) {
        out.moved.push({ type: "vehicle_moved", id, view: v, from: was.pos ?? null });
      }
      if (Boolean(was.doors_open ?? false) !== Boolean(v.doors_open ?? false)) {
        out.doors.push({ type: "doors", id, open: Boolean(v.doors_open ?? false) });
      }
    }
    for (const id of [...this.vehicles.keys()].sort()) {
      if (!next.has(id)) {
        out.left.push({ type: "vehicle_left", id });
      }
    }
    this.vehicles = next;
    return out;
  }

  /**
   * Every vehicle running now, as `vehicle_appeared` changes sorted by id;
   * used, before `current`, to rebuild a style pack from scratch.
   */
  currentVehicles(): Dict[] {
    return [...this.vehicles.keys()].sort().map((id) => ({ type: "vehicle_appeared", view: this.vehicles.get(id) }));
  }

  /**
   * Everyone present now, as `appeared` changes sorted by id; used to
   * rebuild a style pack from scratch.
   */
  current(): Dict[] {
    return [...this.occupants.keys()].sort().map((id) => {
      const o = this.occupants.get(id) as Held;
      return { type: "appeared", occupant: o.view, pose: o.pose, room: o.room };
    });
  }
}
