// Follows city/godot/tests/test_style_host.gd.
//
// The host switching between packs and forwarding the scene model's changes
// to the one shown, checked against a pack that draws nothing and records
// what it was asked: who is spawned, posed, placed and how often.
//
// Godot finds packs by scanning a folder (its fixtures are
// tests/fixtures/fake_pack and broken_pack); here packs are registered by
// name (see src/core/style_host.ts), so the two fixture packs are written
// out below and registered under their folders' names, each with the
// style.json the Godot fixture has. The map's picture is answered a moment
// later (a microtask, Godot's call_deferred), which a test waits out with
// a timer. No test here loops over the styles; the
// one that finds packs in order also finds the five 3D packs this client
// has in theirs.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Group } from "three";
import type { Object3D } from "three";
import { expect, test } from "vitest";
import { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import * as CityGeometry from "../src/core/city_geometry";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import { StyleHost } from "../src/core/style_host";
import { StylePack, callDeferred, plainPicture } from "../src/styles/style_pack";
import type { MapPicture } from "../src/styles/style_pack";
import { CITY, PACKS_3D, STYLES_3D, cityModule, districtFeed, districtManifest, styleJson } from "./suite";

const FAKE = "fake_pack";
const BROKEN = "broken_pack";

/** A pack that draws nothing and records what it was asked to show (tests/fixtures/fake_pack/pack.gd). */
class FakePack extends StylePack {
  built = false;
  presence = new Map<string, string>();
  places = new Map<string, Vec2>();
  /** Ids a test says are out of view (StylePack.isSeen). */
  unseen = new Set<string>();
  /** Frames between moves a test sets for an id (StylePack.moveEvery). */
  steps = new Map<string, number>();

  override isSeen(id: string): boolean {
    return !this.unseen.has(id);
  }

  override moveEvery(id: string): number {
    return this.steps.get(id) ?? 1;
  }

  override buildWorld(manifest: Dict): boolean {
    this.built = "city" in manifest;
    return this.built;
  }

  override teardown(): void {
    super.teardown();
    this.built = false;
  }

  override makeOccupant(view: Dict): Object3D {
    this.resolve("occupants", StylePack.occupantKey(view));
    return new Group();
  }

  override setPresence(id: string, headline: string): void {
    super.setPresence(id, headline);
    this.resolve("headlines", headline);
    this.presence.set(id, headline);
  }

  override place(id: string, posCm: Vec2, _dir: Vec2): void {
    this.places.set(id, posCm);
  }

  /** How many map pictures were asked of this pack, and whether it answers them with a stand-in. */
  mapAsks = 0;
  mapStandIn = false;

  override requestMap(extentM: Rect2, sizePx: Vec2): void {
    this.mapAsks += 1;
    if (!this.mapStandIn) {
      super.requestMap(extentM, sizePx);
      return;
    }
    const picture = StylePack.standIn(plainPicture(Math.max(sizePx.x, 1), Math.max(sizePx.y, 1), "#000000"));
    callDeferred(() => this.mapReady.emit(picture));
  }
}

/** A pack whose world never builds (tests/fixtures/broken_pack/pack.gd). */
class BrokenPack extends StylePack {
  override buildWorld(_manifest: Dict): boolean {
    return false;
  }
}

function fixtureStyle(dir: string): Dict {
  return JSON.parse(readFileSync(join(CITY, "godot", "tests", "fixtures", dir, "style.json"), "utf8"));
}

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function view(id: string, extra: Dict = {}): Dict {
  return {
    id,
    kind: { type: "GuildAgent" },
    display_name: id,
    role: "",
    badge: "Ai",
    appearance: {},
    seat: null,
    presence: { headline: "Working" },
    pos: { x: 100, z: 100 },
    ...extra,
  };
}

function modelWith(views: Dict[], minutes = 600): SceneModel {
  const m = new SceneModel();
  m.apply({ rooms: [{ id: "room:w", occupants: views, waiting: [] }], in_transit: [], time_of_day: minutes });
  return m;
}

/**
 * A host with the two fixture packs. They are registered the other way
 * round from their order, so `discover` is seen to sort them.
 */
async function host(): Promise<StyleHost> {
  // The catalogue's kinds, which the host reads for every pack it shows.
  await cityModule();
  const h = new StyleHost();
  h.register(BROKEN, () => new BrokenPack());
  h.register(FAKE, () => new FakePack());
  h.setStyle(BROKEN, fixtureStyle(BROKEN));
  h.setStyle(FAKE, fixtureStyle(FAKE));
  return h;
}

function fake(h: StyleHost): FakePack {
  return h.pack as FakePack;
}

/** A point as its two numbers, for comparing (a zero of either sign is zero). */
function xy(p: Vec2 | undefined): number[] | undefined {
  return p === undefined ? undefined : [p.x + 0, p.y + 0];
}

test("discover finds packs in order", async () => {
  const h = await host();
  expect(h.discover(), "ordered by style.json order").toEqual([FAKE, BROKEN]);
  // The packs of the styles folder (Godot's `discover()` with no folder
  // named, which every "for every pack" test loops over): the five 3D
  // packs, registered here the other way round, are found by their order.
  const styles = new StyleHost();
  const orders = new Map<string, number>();
  for (const dir of [...STYLES_3D].reverse()) {
    styles.register(dir, PACKS_3D[dir]);
    expect(styles.discover(), dir + " is not found before its style.json is read").not.toContain(dir);
    styles.setStyle(dir, styleJson(dir));
    orders.set(dir, Number(styleJson(dir).order));
  }
  const byOrder = [...STYLES_3D].sort((a, b) => (orders.get(a) as number) - (orders.get(b) as number));
  expect(styles.discover(), "the 3D packs, ordered by style.json order").toEqual(byOrder);
  expect(styles.discover(), "low-poly, voxel, anime, solarpunk, neon noir").toEqual(["lowpoly_tropical", "voxel", "anime_cel", "solarpunk", "neon_noir"]);
});

test("switch preserves occupants poses and states", async () => {
  const h = await host();
  const model = modelWith([view("a", { seat: "s" }), view("b", { presence: { headline: "Idle" } })]);
  const motion = new Motion();
  expect(h.activate(FAKE, manifest(), model, motion, 0.0), "first pack").toBe(true);
  expect(h.activate(FAKE, manifest(), model, motion, 0.0), "switched").toBe(true);
  const pack = fake(h);
  expect(pack.nodes.size, "both present").toBe(2);
  expect(Object.fromEntries(pack.poses), "poses re-applied").toEqual({ a: "sitting", b: "standing" });
  expect(Object.fromEntries(pack.presence), "presence re-applied").toEqual({ a: "Working", b: "Idle" });
  expect(pack.minutes, "time re-applied").toBe(600);
});

test("switch mid walk keeps interpolated position", async () => {
  const h = await host();
  const walker = view("w", { moving: true, pos: { x: 0, z: 0 }, path_ahead: [{ x: 100, z: 0 }] });
  const model = modelWith([walker]);
  const motion = new Motion();
  motion.setTrack("w", walker.pos, walker.path_ahead);
  h.activate(FAKE, manifest(), model, motion, 0.5);
  expect(xy(fake(h).places.get("w")), "placed mid-walk, not at a seat").toEqual([50, 0]);
});

test("failed build keeps previous pack", async () => {
  const h = await host();
  const model = modelWith([view("a")]);
  h.activate(FAKE, manifest(), model, new Motion(), 0.0);
  const before = fake(h);
  expect(h.activate(BROKEN, manifest(), model, new Motion(), 0.0), "refused").toBe(false);
  expect(h.pack === before && before.built, "previous pack still active").toBe(true);
  expect(h.lastError, "the error is reported").not.toBe("");
});

test("missing key renders placeholder and is logged", async () => {
  const h = await host();
  const human = view("h", { kind: { type: "Human", tier: "Registered" } });
  h.activate(FAKE, manifest(), modelWith([human]), new Motion(), 0.0);
  expect(fake(h).missing, "missing key logged").toContain("occupants/Human");
  expect(fake(h).resolve("occupants", "Human"), "placeholder entry").toEqual({ placeholder: true });
});

test("public viewer creates no node for hidden ids", async () => {
  const w = new CityWorld(await cityModule());
  w.load(districtManifest(), districtFeed(), 7, 0);
  // The story's hidden arrivals ride in: Asha's agent steps off east:1 at
  // the Square at 35, the observer guest off west:2 at 68.
  for (let i = 0; i < 70; i++) {
    w.step();
  }
  const h = await host();
  const everyone = new SceneModel();
  everyone.apply(JSON.parse(w.projectJson("public")));
  h.activate(FAKE, manifest(), everyone, new Motion(), 0.0);
  expect(fake(h).nodes.has("pa:asha-notes"), "no node for a private agent").toBe(false);
  expect(fake(h).nodes.has("person:guest"), "no node for an observer").toBe(false);
  const asha = new SceneModel();
  asha.apply(JSON.parse(w.projectJson("person:asha")));
  h.activate(FAKE, manifest(), asha, new Motion(), 0.0);
  expect(fake(h).nodes.has("pa:asha-notes"), "Asha sees her agent").toBe(true);
  w.free();
});

test("apply changes spawns moves and despawns", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(FAKE, manifest(), model, motion, 0.0);
  const p1 = { rooms: [{ id: "room:w", occupants: [view("a")], waiting: [] }], in_transit: [] };
  h.applyChanges(model.apply(p1), motion);
  expect(fake(h).nodes.has("a"), "spawned").toBe(true);
  h.applyChanges(model.apply({ rooms: [], in_transit: [] }), motion);
  expect(fake(h).nodes.has("a"), "despawned").toBe(false);
});

test("walkers replay what happened not what was planned", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(FAKE, manifest(), model, motion, 0.0);
  const at = (x: number, trail: Dict[], plan: Dict[]): Dict => ({
    rooms: [],
    in_transit: [view("w", { moving: true, pos: { x, z: 0 }, trail, path_ahead: plan })],
  });
  h.applyChanges(
    model.apply(
      at(
        0,
        [],
        [
          { x: 25, z: 0 },
          { x: 50, z: 0 },
        ],
      ),
    ),
    motion,
  );
  h.tickFrame(0.5, motion);
  expect(xy(fake(h).places.get("w")), "a plan alone does not move anyone").toEqual([0, 0]);
  h.applyChanges(
    model.apply(
      at(
        50,
        [
          { x: 25, z: 0 },
          { x: 50, z: 0 },
        ],
        [{ x: 75, z: 0 }],
      ),
    ),
    motion,
  );
  h.tickFrame(0.0, motion);
  expect(xy(fake(h).places.get("w")), "replay starts where it was").toEqual([0, 0]);
  h.tickFrame(1.0, motion);
  expect(xy(fake(h).places.get("w")), "and ends where it is").toEqual([50, 0]);
  h.applyChanges(model.apply(at(50, [], [{ x: 75, z: 0 }])), motion);
  h.tickFrame(0.5, motion);
  expect(xy(fake(h).places.get("w")), "a held-up walker stays put").toEqual([50, 0]);
});

// Walkers walk while they are shown moving and not a moment longer: the
// core's pose changes at the tick, but its last steps replay over the next.
test("the walk lasts exactly as long as the shown movement", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(FAKE, manifest(), model, motion, 0.0);
  const at = (x: number, trail: Dict[], extra: Dict): Dict => ({
    rooms: [],
    in_transit: [{ ...view("w", { moving: false, pos: { x, z: 0 }, trail }), ...extra }],
  });
  h.applyChanges(model.apply(at(0, [], {})), motion);
  h.applyChanges(
    model.apply(
      at(
        50,
        [
          { x: 25, z: 0 },
          { x: 50, z: 0 },
        ],
        { moving: true },
      ),
    ),
    motion,
  );
  h.tickFrame(0.5, motion, 2.0);
  expect(fake(h).poses.get("w"), "walking while the steps replay").toBe("walking");
  expect(fake(h).strides.get("w"), "at the pace shown: 50 cm a tick, two ticks a second").toBe(100.0);
  // It sits on arrival, but the last step is still being shown.
  h.applyChanges(model.apply(at(75, [{ x: 75, z: 0 }], { seat: "s" })), motion);
  h.tickFrame(0.0, motion, 2.0);
  expect(fake(h).poses.get("w"), "the last step is walked, not glided").toBe("walking");
  h.tickFrame(0.9, motion, 2.0);
  expect(fake(h).poses.get("w"), "to its end").toBe("walking");
  h.applyChanges(model.apply(at(75, [], { seat: "s" })), motion);
  h.tickFrame(0.0, motion, 2.0);
  expect(fake(h).poses.get("w"), "then it sits").toBe("sitting");
  // Held up mid-walk, the core still says moving, but nobody is shown moving.
  h.applyChanges(model.apply(at(75, [], { moving: true })), motion);
  h.tickFrame(0.5, motion, 2.0);
  expect(fake(h).poses.get("w"), "a held-up walker stands, not walks on the spot").toBe("standing");
});

// Standing people are placed once, not every frame: a crowd at rest costs
// nothing between ticks.
test("still walkers are not placed every frame", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(FAKE, manifest(), model, motion, 0.0);
  const p = { rooms: [{ id: "room:w", occupants: [view("a"), view("b", { pos: { x: 300, z: 100 } })], waiting: [] }], in_transit: [] };
  h.applyChanges(model.apply(p), motion);
  fake(h).places.clear();
  let n = 0;
  for (let f = 0; f < 30; f++) {
    fake(h).places.clear();
    h.tickFrame(f / 30.0, motion, 1.0, 1.0 / 60.0);
    n += fake(h).places.size;
  }
  expect(n, `two standing people placed at most once each over 30 frames: ${n}`).toBeLessThanOrEqual(2);
  // Someone who starts walking is placed every frame again.
  const walk = {
    rooms: [
      {
        id: "room:w",
        occupants: [
          view("a"),
          view("b", {
            moving: true,
            pos: { x: 350, z: 100 },
            trail: [
              { x: 325, z: 100 },
              { x: 350, z: 100 },
            ],
          }),
        ],
        waiting: [],
      },
    ],
    in_transit: [],
  };
  h.applyChanges(model.apply(walk), motion);
  let seen = 0;
  for (let f = 0; f < 10; f++) {
    fake(h).places.clear();
    h.tickFrame(f / 10.0, motion, 1.0, 1.0 / 60.0);
    if (fake(h).places.has("b")) {
      seen += 1;
    }
  }
  expect(seen, "a walker is placed every frame").toBe(10);
});

/** Someone standing at (300, 100), then the tick they walk on 50 cm. */
function walkerB(h: StyleHost, model: SceneModel, motion: Motion): void {
  h.applyChanges(model.apply({ rooms: [{ id: "room:w", occupants: [view("b", { pos: { x: 300, z: 100 } })], waiting: [] }], in_transit: [] }), motion);
  const walk = {
    rooms: [
      {
        id: "room:w",
        occupants: [
          view("b", {
            moving: true,
            pos: { x: 350, z: 100 },
            trail: [
              { x: 325, z: 100 },
              { x: 350, z: 100 },
            ],
          }),
        ],
        waiting: [],
      },
    ],
    in_transit: [],
  };
  h.applyChanges(model.apply(walk), motion);
}

test("walkers out of view are placed every fourth frame", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(FAKE, manifest(), model, motion, 0.0);
  walkerB(h, model, motion);
  fake(h).unseen.add("b");
  let placed = 0;
  for (let f = 0; f < 16; f++) {
    fake(h).places.clear();
    h.tickFrame(f / 16.0, motion, 1.0, 1.0 / 400.0);
    if (fake(h).places.has("b")) {
      placed += 1;
    }
  }
  expect(placed, "out of view: placed every fourth frame").toBe(4);
  fake(h).unseen.delete("b");
  placed = 0;
  for (let f = 0; f < 8; f++) {
    fake(h).places.clear();
    h.tickFrame(f / 8.0, motion, 1.0, 1.0 / 400.0);
    if (fake(h).places.has("b")) {
      placed += 1;
    }
  }
  expect(placed, "in view: every frame").toBe(8);
});

test("walkers small on screen are moved less often", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(FAKE, manifest(), model, motion, 0.0);
  walkerB(h, model, motion);
  fake(h).steps.set("b", 2);
  let placed = 0;
  for (let f = 0; f < 16; f++) {
    fake(h).places.clear();
    h.tickFrame(f / 16.0, motion, 1.0, 1.0 / 400.0);
    if (fake(h).places.has("b")) {
      placed += 1;
    }
  }
  expect(placed, "small on screen: moved every second frame").toBe(8);
});

// Not ported, the map's picture (the host's requestMap and mapReady come
// with the map, in a later phase):
//   test_the_map_picture_is_kept_until_the_size_or_the_style_changes
//   test_a_stand_in_map_picture_is_not_kept
//   test_a_kept_picture_at_least_as_large_answers_a_smaller_ask

/** The frame after: what was deferred has run (Godot's `await process_frame`). */
const nextFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

// The map's picture is kept (map spec section 4): the same request again
// is answered with the same picture, without the pack drawing it again,
// until the size or the style changes.
test("the map picture is kept until the size or the style changes", async () => {
  const h = await host();
  const m = manifest();
  expect(h.activate(FAKE, m, new SceneModel(), new Motion(), 0.0), "shown").toBe(true);
  const extent = CityGeometry.extent(m);
  const got: MapPicture[] = [];
  h.mapReady.connect((t) => got.push(t));
  h.requestMap(extent, new Vec2(320, 200));
  await nextFrame();
  expect(got.length, "answered").toBe(1);
  h.requestMap(extent, new Vec2(320, 200));
  await nextFrame();
  expect(got.length, "answered again").toBe(2);
  expect(got[1], "with the picture kept").toBe(got[0]);
  h.requestMap(extent, new Vec2(640, 400));
  await nextFrame();
  expect(got.length === 3 && got[2] !== got[1], "a new size is drawn anew").toBe(true);
  expect([got[2].width, got[2].height], "at that size").toEqual([640, 400]);
  h.activate(FAKE, m, new SceneModel(), new Motion(), 0.0);
  h.requestMap(extent, new Vec2(640, 400));
  await nextFrame();
  expect(got.length === 4 && got[3] !== got[2], "the style shown again draws it anew").toBe(true);
});

// A stand-in (a 3D pack given no picture to copy answers with the plain
// letterbox) is not kept: the next request asks the pack again.
test("a stand in map picture is not kept", async () => {
  const h = await host();
  const m = manifest();
  expect(h.activate(FAKE, m, new SceneModel(), new Motion(), 0.0), "shown").toBe(true);
  fake(h).mapStandIn = true;
  const extent = CityGeometry.extent(m);
  const got: MapPicture[] = [];
  h.mapReady.connect((t) => got.push(t));
  h.requestMap(extent, new Vec2(320, 200));
  await nextFrame();
  expect(got.length, "answered").toBe(1);
  h.requestMap(extent, new Vec2(320, 200));
  await nextFrame();
  expect(fake(h).mapAsks, "asked of the pack again").toBe(2);
  expect(got.length, "and answered").toBe(2);
});

// A kept picture at least as large as asked answers a smaller request; a
// larger one is drawn anew.
test("a kept picture at least as large answers a smaller ask", async () => {
  const h = await host();
  const m = manifest();
  expect(h.activate(FAKE, m, new SceneModel(), new Motion(), 0.0), "shown").toBe(true);
  const extent = CityGeometry.extent(m);
  const got: MapPicture[] = [];
  h.mapReady.connect((t) => got.push(t));
  h.requestMap(extent, new Vec2(640, 400));
  await nextFrame();
  h.requestMap(extent, new Vec2(320, 200));
  await nextFrame();
  expect(fake(h).mapAsks, "not drawn again").toBe(1);
  expect(got.length === 2 && got[1] === got[0], "answered with the larger picture kept").toBe(true);
  h.requestMap(extent, new Rect2(0, 0, 640, 401).size);
  await nextFrame();
  expect(fake(h).mapAsks, "a larger ask is drawn anew").toBe(2);
});
