// Follows city/godot/tests/test_map_model.gd: the map screen's model:
// places, projection, filter, search, selection and label placement.

import { expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import { MapModel, PIN_PX, encloses } from "../src/core/map/map_model";
import { districtLayout } from "./suite";

const layout = (): Promise<Dict> => districtLayout();
const measure = (t: string): Vec2 => new Vec2(t.length * 11.0 + 16.0, 28.0);
const ids = (list: { id: string }[]): string[] => list.map((p) => p.id);
const centre = (m: MapModel, id: string): Vec2 => (m.place(id) as { centre: Vec2 }).centre;

test("places have their categories and the streets are left out", async () => {
  const m = MapModel.fromLayout(await layout());
  expect(ids(m.places).includes("facility:streets"), "streets are not a place").toBe(false);
  expect(m.place("facility:library")?.category, "library").toBe("library");
  expect(m.place("room:reading")?.id, "a room finds its facility").toBe("facility:library");
  expect(m.places[0].category, "workshop sorts first").toBe("workshop");
});

test("north is up and the river is west", async () => {
  const m = MapModel.fromLayout(await layout());
  const size = new Vec2(1000, 800);
  const lib = m.toMap(centre(m, "facility:library"), size);
  const ws = m.toMap(centre(m, "facility:guild-hall"), size);
  expect(lib.x > ws.x, "the library is east of the workshop").toBe(true);
  const stop = m.toMap(centre(m, "facility:tram-stop"), size);
  expect(stop.y > ws.y, "the tram stop is south, lower on the map").toBe(true);
  expect(m.fromMap(lib, size).distanceTo(centre(m, "facility:library")) < 0.01, "round trip").toBe(true);
});

test("filter and search", async () => {
  const m = MapModel.fromLayout(await layout());
  m.filter = "park";
  expect(ids(m.visiblePlaces()), "only parks").toEqual(["facility:park"]);
  m.filter = "";
  m.query = "LIB";
  expect(ids(m.visiblePlaces()), "case-insensitive").toEqual(["facility:library"]);
  m.query = "zzz";
  expect(m.visiblePlaces(), "no match").toEqual([]);
});

test("arrows move to the nearest place that way", async () => {
  const m = MapModel.fromLayout(await layout());
  m.select("facility:guild-hall");
  m.step(new Vec2(1, 0));
  expect(m.selected !== "facility:guild-hall", "moved east").toBe(true);
  m.select("facility:library");
  m.step(new Vec2(1, 0));
  expect(m.selected, "moved east again, to the Avenue stop").toBe("facility:avenue-stop");
  const before = m.selected;
  m.step(new Vec2(1, 0));
  expect(m.selected, "nothing further east: unchanged").toBe(before);
});

test("first arrow starts from you are here", async () => {
  const m = MapModel.fromLayout(await layout());
  m.origin = centre(m, "facility:tram-stop").add(new Vec2(0, 5));
  m.step(new Vec2(0, -1));
  expect(m.selected, "the nearest place north of you").toBe("facility:tram-stop");
});

test("occupancy counts visible occupants of the place rooms", async () => {
  const m = MapModel.fromLayout(await layout());
  const proj = {
    rooms: [
      { id: "room:workshop", occupants: [{ id: "a" }, { id: "b" }], waiting: [{ id: "c" }] },
      { id: "room:commons", occupants: [{ id: "d" }], waiting: [] },
      { id: "room:reading", occupants: [{ id: "e" }], waiting: [] },
    ],
  };
  expect(MapModel.occupancy(proj, m.place("facility:guild-hall")), "two rooms, waiting not counted").toBe(3);
});

test("labels never overlap and stay inside", async () => {
  const m = MapModel.fromLayout(await layout());
  for (const size of [new Vec2(1920, 1080), new Vec2(800, 900)]) {
    const list = [...m.layoutLabels(size, measure).values()];
    for (let i = 0; i < list.length; i++) {
      expect(encloses(new Rect2(0, 0, size.x, size.y), list[i]), `inside at ${size.x}`).toBe(true);
      for (let j = i + 1; j < list.length; j++) {
        expect(list[i].intersects(list[j]), `no overlap at ${size.x}`).toBe(false);
      }
    }
  }
});

test("labels never overlap the pins", async () => {
  const m = MapModel.fromLayout(await layout());
  for (const size of [new Vec2(1920, 1080), new Vec2(800, 900)]) {
    const rects = m.layoutLabels(size, measure);
    for (const p of m.places) {
      if (p.category === "") {
        continue;
      }
      const c = m.toMap(p.centre, size);
      const pin = new Rect2(c.x - PIN_PX / 2, c.y - PIN_PX / 2, PIN_PX, PIN_PX);
      for (const [id, r] of rects) {
        expect(r.intersects(pin), `label ${id} clear of ${p.id}'s pin`).toBe(false);
      }
    }
  }
});

test("a place without a category also tries the four sides", () => {
  const m = new MapModel();
  m.extent = new Rect2(-10, -10, 20, 20);
  m.places = [
    { id: "facility:a", name: "A", category: "workshop", rooms: [], footprint: new Rect2(-1, -1, 2, 2), centre: new Vec2(0, 0) },
    { id: "facility:b", name: "B", category: "", rooms: [], footprint: new Rect2(0, 0, 0.2, 0.2), centre: new Vec2(0.2, 0) },
  ];
  const size = new Vec2(400, 400);
  const rects = m.layoutLabels(size, () => new Vec2(28, 28));
  expect(rects.has("facility:b"), "b's centred spot is blocked by a's pin, but a side is free").toBe(true);
  const anchor = m.toMap(new Vec2(0.2, 0), size);
  expect((rects.get("facility:b") as Rect2).center().distanceTo(anchor) > 10.0, "b moved off its centred spot").toBe(true);
});

test("a drop pin stands on its place and labels clear it", async () => {
  const anchor = new Vec2(300, 200);
  const drop = MapModel.pinRect(anchor, "drop");
  expect([drop.w, drop.h], "40 px").toEqual([PIN_PX, PIN_PX]);
  expect([drop.center().x, drop.endY], "the point on the place").toEqual([anchor.x, anchor.y]);
  expect(MapModel.pinRect(anchor, "badge").center().equals(anchor), "a badge centred").toBe(true);
  expect(MapModel.pinRect(anchor, "square").center().equals(anchor), "a square centred").toBe(true);
  const m = MapModel.fromLayout(await layout());
  for (const size of [new Vec2(1920, 1080), new Vec2(800, 900)]) {
    m.pin = "badge";
    const withBadges = m.layoutLabels(size, measure).size;
    m.pin = "drop";
    const rects = m.layoutLabels(size, measure);
    expect(rects.size >= withBadges, "as many labels placed as with badges").toBe(true);
    for (const p of m.places) {
      if (p.category === "") {
        continue;
      }
      const pin = MapModel.pinRect(m.toMap(p.centre, size), "drop");
      for (const [id, r] of rects) {
        expect(r.intersects(pin), `label ${id} clear of ${p.id}'s drop pin`).toBe(false);
      }
    }
  }
});

test("labels and arrows follow the map s places", async () => {
  const m = MapModel.fromLayout(await layout());
  m.filter = "transit";
  const rects = m.layoutLabels(new Vec2(800, 900), measure);
  expect([...rects.keys()], "only the transit places laid out").toEqual(["facility:tram-stop", "facility:avenue-stop"]);
  m.filter = "";
  m.query = "lib";
  expect(m.mapPlaces().length, "the search leaves the map whole").toBe(m.places.length);
  expect(ids(m.visiblePlaces()), "the List searched").toEqual(["facility:library"]);
  expect(m.layoutLabels(new Vec2(1920, 1080), measure).has("facility:park"), "the park still labelled").toBe(true);
  m.origin = centre(m, "facility:tram-stop");
  m.step(new Vec2(0, -1));
  m.step(new Vec2(-1, 0));
  expect(m.selected, "the arrows reach places the search does not match").toBe("facility:guild-hall");
});
