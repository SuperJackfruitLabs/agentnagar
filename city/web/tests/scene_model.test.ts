// Follows city/godot/tests/test_scene_model.gd.
//
// Successive projections become the changes a pack renders, in a fixed
// order: who appeared, left, moved or changed pose or headline, the time of
// day, and the vehicles with their doors and riders.

import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { SceneModel } from "../src/core/scene_model";

function view(id: string, extra: Dict = {}): Dict {
  return {
    id,
    kind: { type: "GuildAgent" },
    display_name: id,
    role: "",
    badge: "Ai",
    appearance: {},
    seat: null,
    presence: { headline: "Unknown", connection: "Unknown", process: "Unknown", task: "Unknown" },
    pos: { x: 100, z: 100 },
    ...extra,
  };
}

function projection(inRoom: Dict[] = [], waiting: Dict[] = [], transit: Dict[] = [], minutes: number | null = null): Dict {
  const p: Dict = { rooms: [{ id: "room:w", occupants: inRoom, waiting }], in_transit: transit };
  if (minutes !== null) {
    p.time_of_day = minutes;
  }
  return p;
}

function types(changes: Dict[]): string[] {
  return changes.map((c) => c.type);
}

// ---- Vehicles and their riders ----

function vehicle(id: string, along: number, extra: Dict = {}): Dict {
  return {
    id,
    line: "line:boulevard",
    direction: "east",
    pos: { x: -1800 + along, z: 1950 },
    heading: 90,
    along,
    trail: [],
    status: "running",
    doors_open: false,
    ...extra,
  };
}

function withVehicles(p: Dict, vehicles: Dict[], aboard: Dict[] = []): Dict {
  p.vehicles = vehicles;
  p.aboard = aboard;
  return p;
}

describe("scene model", () => {
  test("first projection appears everyone", () => {
    const m = new SceneModel();
    const ch = m.apply(projection([view("a")], [view("q")], [view("t", { moving: true })], 420));
    expect(types(ch), "order").toStrictEqual(["appeared", "appeared", "appeared", "time"]);
    const poses: Dict = {};
    for (const c of ch) {
      if (c.type === "appeared") {
        poses[c.occupant.id] = c.pose;
      }
    }
    expect(poses, "poses").toStrictEqual({ a: "standing", q: "queued", t: "walking" });
  });

  test("leaving emits left", () => {
    const m = new SceneModel();
    m.apply(projection([view("a"), view("b")]));
    const ch = m.apply(projection([view("a")]));
    expect(types(ch), "one left").toStrictEqual(["left"]);
    expect(ch[0].id, "b left").toBe("b");
    expect(m.occupants.has("b"), "forgotten").toBe(false);
  });

  test("walk then sit", () => {
    const m = new SceneModel();
    m.apply(projection([], [], [view("a", { moving: true, path_ahead: [{ x: 125, z: 100 }] })]));
    const ch = m.apply(projection([view("a", { seat: "seat:1", pos: { x: 150, z: 100 } })]));
    expect(types(ch), "pose then move").toStrictEqual(["pose", "moved"]);
    expect(ch[0].pose, "sits").toBe("sitting");
    expect(m.occupants.get("a")?.room, "now in the room").toBe("room:w");
  });

  test("headline change only when changed", () => {
    const m = new SceneModel();
    m.apply(projection([view("a")]));
    expect(m.apply(projection([view("a")])), "nothing changed").toStrictEqual([]);
    const working = view("a", { presence: { headline: "Working" } });
    const ch = m.apply(projection([working]));
    expect(types(ch), "presence only").toStrictEqual(["presence"]);
    expect(ch[0].headline, "new headline").toBe("Working");
  });

  test("time change", () => {
    const m = new SceneModel();
    m.apply(projection([], [], [], 420));
    expect(m.apply(projection([], [], [], 420)), "same minute").toStrictEqual([]);
    const ch = m.apply(projection([], [], [], 421));
    expect(ch, "new minute").toStrictEqual([{ type: "time", minutes: 421 }]);
  });

  test("current matches state", () => {
    const m = new SceneModel();
    m.apply(projection([view("b"), view("a", { seat: "s" })], [], [], 600));
    const cur = m.current();
    expect(
      cur.map((c) => c.occupant.id),
      "sorted by id",
    ).toStrictEqual(["a", "b"]);
    expect(cur[0].pose, "pose kept").toBe("sitting");
    expect(m.time, "time kept").toBe(600);
  });

  test("a vehicle appears moves opens its doors and leaves", () => {
    const m = new SceneModel();
    let ch = m.apply(withVehicles(projection(), [vehicle("vehicle:a", 0)]));
    expect(types(ch), "appears").toStrictEqual(["vehicle_appeared"]);
    expect(ch[0].view.id, "with its view").toBe("vehicle:a");
    expect(m.vehicles.has("vehicle:a"), "kept").toBe(true);
    ch = m.apply(withVehicles(projection(), [vehicle("vehicle:a", 700, { trail: [0, 700] })]));
    expect(types(ch), "moves").toStrictEqual(["vehicle_moved"]);
    expect(ch[0].id, "which").toBe("vehicle:a");
    expect(ch[0].view.along, "to its new along").toBe(700);
    expect(ch[0].from, "from where it was").toStrictEqual({ x: -1800, z: 1950 });
    const standing = vehicle("vehicle:a", 700, { status: "standing", doors_open: true, stop: "stop:square" });
    ch = m.apply(withVehicles(projection(), [standing]));
    expect(types(ch), "it stops (its trail empties) and opens").toStrictEqual(["vehicle_moved", "doors"]);
    expect(ch[1], "the doors open").toStrictEqual({ type: "doors", id: "vehicle:a", open: true });
    expect(m.apply(withVehicles(projection(), [standing])), "nothing changes while it stands").toStrictEqual([]);
    ch = m.apply(withVehicles(projection(), []));
    expect(ch, "leaves").toStrictEqual([{ type: "vehicle_left", id: "vehicle:a" }]);
    expect(m.vehicles.size, "forgotten").toBe(0);
  });

  test("riders are occupants aboard their vehicle", () => {
    const m = new SceneModel();
    const rider = view("r", { vehicle: "vehicle:a", slot: 3, pos: { x: -1851, z: 2000 } });
    const ch = m.apply(withVehicles(projection(), [vehicle("vehicle:a", 0)], [rider]));
    expect(types(ch), "the vehicle first, then who rides it").toStrictEqual(["vehicle_appeared", "appeared"]);
    expect(ch[1].occupant.vehicle, "the rider carries its vehicle").toBe("vehicle:a");
    expect(ch[1].room, "and is in no room").toBeNull();
    expect(m.occupants.get("r")?.pose, "the core's pose for someone aboard").toBe("standing");
  });

  test("boarding and alighting are one change not a despawn", () => {
    const m = new SceneModel();
    const waiting = view("r", { waiting_for: { stop: "stop:square", direction: "east" } });
    m.apply(withVehicles(projection([waiting]), [vehicle("vehicle:a", 2825, { status: "standing", doors_open: true })]));
    const aboard = view("r", { vehicle: "vehicle:a", slot: 0, pos: { x: 974, z: 1900 } });
    let ch = m.apply(withVehicles(projection(), [vehicle("vehicle:a", 2825, { status: "standing", doors_open: true })], [aboard]));
    expect(types(ch), "it boards and is drawn at its slot").toStrictEqual(["aboard", "moved"]);
    expect(ch[0], "which vehicle and slot").toStrictEqual({ type: "aboard", id: "r", vehicle: "vehicle:a", slot: 0, pos: { x: 974, z: 1900 } });
    ch = m.apply(
      withVehicles(projection([view("r", { pos: { x: 1000, z: 1700 } })]), [vehicle("vehicle:a", 2825, { status: "standing", doors_open: true })]),
    );
    expect(types(ch), "it steps off").toStrictEqual(["aboard", "moved"]);
    expect(ch[0], "onto the ground, where it steps off").toStrictEqual({ type: "aboard", id: "r", vehicle: null, slot: null, pos: { x: 1000, z: 1700 } });
    expect(m.occupants.get("r")?.room, "into the platform's room").toBe("room:w");
  });

  test("a rider steps off before its vehicle leaves", () => {
    const m = new SceneModel();
    const aboard = view("r", { vehicle: "vehicle:a", slot: 0 });
    m.apply(withVehicles(projection(), [vehicle("vehicle:a", 8000)], [aboard]));
    const ch = m.apply(withVehicles(projection([view("r")]), []));
    expect(types(ch), "the rider is off the vehicle before it goes").toStrictEqual(["aboard", "vehicle_left"]);
  });

  test("current vehicles rebuild a pack", () => {
    const m = new SceneModel();
    m.apply(withVehicles(projection(), [vehicle("vehicle:b", 100), vehicle("vehicle:a", 0)]));
    const cur = m.currentVehicles();
    expect(
      cur.map((c) => c.view.id),
      "sorted by id",
    ).toStrictEqual(["vehicle:a", "vehicle:b"]);
    expect(types(cur), "as appearances").toStrictEqual(["vehicle_appeared", "vehicle_appeared"]);
  });
});
