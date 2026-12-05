// Follows city/godot/tests/test_vehicles.gd: its pixel-art tests.
//
// Trams drawn from the projection in pixel art: the host forwards each
// vehicle to the pack, which draws it in back and front slices about its
// middle, carries its riders in its windows, opens its doors on the
// platform side and fades it at the portals. Godot's "every style" tests
// loop over the styles the host discovers; here the host has the pixel-art
// pack alone, so they run for pixel art and take the 2D half of each test.
// The recording pack (Godot's tests/fixtures/fake_pack) is written out
// again here for the rails test's city without a line.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Group } from "three";
import type { Object3D } from "three";
import { expect, test } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import type { StyleHost } from "../src/core/style_host";
import type { WorldDriver } from "../src/core/world_driver";
import { AnimatedSprite2D, Node2D, Sprite2D } from "../src/styles/pixel_art/canvas";
import { PixelArtPack } from "../src/styles/pixel_art/pack";
import { StylePack } from "../src/styles/style_pack";
import { CITY, assetsOf, driver, districtManifest, pixelHost, styleJson, voxelHost } from "./suite";

const FAKE = "fake_pack";
const EAST = "vehicle:boulevard:east:1";
const WEST = "vehicle:boulevard:west:1";
/**
 * Where an eastbound tram's front is when it stands at the Square: its
 * centre on the stop's `at` (1800 cm along), half its 2050 cm past it.
 */
const AT_SQUARE = 2825;

/** A pack that draws nothing and records what it was asked to show (tests/fixtures/fake_pack/pack.gd). */
class FakePack extends StylePack {
  built = false;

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
  }

  override place(_id: string, _posCm: Vec2, _dir: Vec2): void {}
}

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

/**
 * A vehicle as the core projects it on the district's straight line: the
 * eastbound track is 1.5 m north of the centreline (z 1900), the westbound
 * 1.5 m south (z 2200), both from x = -1800.
 */
function vehicle(id: string, along: number, extra: Dict = {}): Dict {
  const east = id.includes(":east:");
  return {
    id,
    line: "line:boulevard",
    direction: east ? "east" : "west",
    pos: { x: -1800 + along, z: east ? 1900 : 2200 },
    heading: east ? 90 : 270,
    along,
    trail: [],
    status: "running",
    doors_open: false,
    ...extra,
  };
}

function person(id: string, extra: Dict = {}): Dict {
  return {
    id,
    kind: { type: "Human", tier: "Registered" },
    display_name: id,
    role: "",
    badge: null,
    appearance: { palette: "1", hair: "1" },
    seat: null,
    presence: { headline: "Present" },
    pos: { x: 900, z: 1600 },
    ...extra,
  };
}

function rider(id: string, vehicleId: string, slot: number | null): Dict {
  return person(id, { vehicle: vehicleId, slot });
}

function projection(vehicles: Dict[], aboard: Dict[] = [], onPlatform: Dict[] = []): Dict {
  return { rooms: [{ id: "room:tram-stop", occupants: onPlatform, waiting: [] }], in_transit: [], vehicles, aboard, time_of_day: 720 };
}

/** Adds the recording pack to `h`, under its fixture's name and style.json. */
function withFake(h: StyleHost): StyleHost {
  h.register(FAKE, () => new FakePack());
  h.setStyle(FAKE, JSON.parse(readFileSync(join(CITY, "godot", "tests", "fixtures", FAKE, "style.json"), "utf8")));
  return h;
}

/** Adds the pixel-art pack to `h`, its files loaded. */
async function withPixelArt(h: StyleHost): Promise<StyleHost> {
  h.register("pixel_art", () => new PixelArtPack());
  h.setStyle("pixel_art", styleJson("pixel_art"), assetsOf("pixel_art"));
  await h.prepare("pixel_art");
  return h;
}

function near(a: Vec2 | undefined, b: Vec2, within = 1.0): boolean {
  return a !== undefined && a.distanceTo(b) <= within;
}

/** A Vector2 as Godot prints one. */
function shown(v: Vec2 | undefined): string {
  return v === undefined ? "<null>" : `(${v.x}, ${v.y})`;
}

function isAncestorOf(above: Object3D | undefined, node: Object3D | undefined): boolean {
  for (let n = node?.parent ?? null; n !== null; n = n.parent) {
    if (n === above) {
      return true;
    }
  }
  return false;
}

/**
 * Whether `node` is in the tree the host shows (Godot's is_inside_tree): under
 * the host, or on the canvas of the pixel-art pack the host shows, which
 * the pack draws itself rather than adding to the three.js scene.
 */
function insideTree(h: StyleHost, node: Object3D | undefined): boolean {
  if (isAncestorOf(h, node)) {
    return true;
  }
  const pack = h.pack;
  return pack instanceof PixelArtPack && pack.parent === h && isAncestorOf(pack.canvas, node);
}

function node2d(pack: StylePack, id: string): Node2D {
  return pack.nodes.get(id) as Node2D;
}

// ---- Every style, run for pixel art ----

test("every style spawns moves and despawns a tram with its riders", async () => {
  const h = await pixelHost();
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    expect(h.activate(dir, manifest(), model, motion, 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as PixelArtPack;
    const standing = vehicle(EAST, AT_SQUARE, { status: "standing", doors_open: true });
    h.applyChanges(model.apply(projection([standing, vehicle(WEST, 4000)], [rider("r0", EAST, 0), rider("r6", EAST, 6)])), motion);
    expect(pack.vehicleNodes.size, dir + " draws both trams").toBe(2);
    const tram = pack.vehicleNodes.get(EAST) as Node2D;
    for (const id of ["r0", "r6"]) {
      expect(tram.isAncestorOf(node2d(pack, id)), `${dir} carries ${id} inside the tram`).toBe(true);
    }
    expect(tram instanceof Node2D, dir + " draws a 2D tram").toBe(true);
    expect(tram.pos.equals(pack.iso(0.0, 19.0)), `${dir} centres the tram on the stop: ${shown(tram.pos)}`).toBe(true);
    const r0 = pack.groundOf(node2d(pack, "r0"));
    expect(r0.distanceTo(new Vec2(9.74, 18.5)), `${dir} puts slot 0 at the front on the left: ${shown(r0)}`).toBeLessThan(0.1);
    const west = pack.vehicleNodes.get(WEST) as Node2D;
    expect(west.pos.equals(pack.iso(32.25, 22.0)), `${dir} a westbound tram trails east of its front: ${shown(west.pos)}`).toBe(true);
    // It runs on 7 m, drawn half way at half the tick.
    h.applyChanges(
      model.apply(projection([vehicle(EAST, 3525, { trail: [AT_SQUARE, 3525] }), vehicle(WEST, 4000)], [rider("r0", EAST, 0), rider("r6", EAST, 6)])),
      motion,
    );
    h.tickFrame(0.5, motion);
    expect(tram.pos.equals(pack.iso(3.5, 19.0)), `${dir} moves the tram smoothly: ${shown(tram.pos)}`).toBe(true);
    expect(tram.isAncestorOf(node2d(pack, "r0")), dir + " and its riders with it").toBe(true);
    // Its riders step off, and it leaves.
    h.applyChanges(model.apply(projection([], [], [person("r0"), person("r6", { pos: { x: 700, z: 1600 } })])), motion);
    expect(pack.vehicleNodes.size, dir + " despawns the trams").toBe(0);
    for (const id of ["r0", "r6"]) {
      expect(pack.nodes.get(id)?.parent, `${dir} sets ${id} down on the ground`).toBe(pack.occupantParent());
    }
  }
});

test("every style draws the rails from the lines", async () => {
  const h = await pixelHost();
  const m = manifest();
  for (const item of m.scenery) {
    expect(item.kind, "the district has no tram-line scenery: its track is a line").not.toBe("tram-line");
  }
  for (const dir of h.discover()) {
    expect(h.activate(dir, m, new SceneModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as PixelArtPack;
    expect(pack.trackNodes.length, dir + " draws both of the line's tracks").toBe(2);
    for (const node of pack.trackNodes) {
      expect(node.userData.line ?? "", dir + " from the boulevard line").toBe("line:boulevard");
    }
    expect(pack.trackNodes[0] instanceof Node2D, dir + " lays its track on the ground's cells").toBe(true);
    // Each track runs on a cell edge (z 19 and 22), so it is laid in the
    // two rows either side, half a track in each.
    const ground: Dict = pack.style.ground;
    for (let x = -18; x < 68; x++) {
      for (const [row, key] of [
        [18, "track_x_s"],
        [19, "track_x_n"],
        [21, "track_x_s"],
        [22, "track_x_n"],
      ] as [number, string][]) {
        expect(String(pack.cells.get(`${x},${row}`)), `${dir} lays half a track in row ${row} at ${x}`).toBe(String(ground[key]));
      }
    }
    expect(String(pack.cells.get("0,20")).includes("track"), dir + " leaves the gap between the tracks").toBe(false);
  }
  // A city without a line draws no rails.
  const bare = manifest();
  delete bare.lines;
  withFake(h).activate(FAKE, bare, new SceneModel(), new Motion(), 0.0);
  expect(h.packDir, "the recording pack is shown").toBe(FAKE);
  expect((h.pack as StylePack).trackNodes.length, "no line, no rails").toBe(0);
});

// The opening views (diagonal and street) frame the district as they did
// before the line: its outlying platforms are left out; top-down still
// frames everything placed.
test("the opening views leave the outlying platforms out", async () => {
  const h = await pixelHost();
  const m = manifest();
  const avenue = new Rect2(52, 15, 16, 11);
  for (const dir of h.discover()) {
    h.activate(dir, m, new SceneModel(), new Motion(), 0.0);
    const pack = h.pack as PixelArtPack;
    const framed = pack.district;
    expect([framed.x, framed.y, framed.w, framed.h], dir + " frames the district as before the line").toEqual([-34, -14, 70, 44]);
    const whole = pack.whole;
    // Rect2.encloses.
    const encloses = avenue.x >= whole.x && avenue.y >= whole.y && avenue.endX <= whole.endX && avenue.endY <= whole.endY;
    expect(encloses, dir + " still takes in the Avenue platforms from overhead").toBe(true);
  }
});

// ---- Switching mid-line (Review Focus 4) ----

/**
 * The client's wiring between the driver, the model and the host, as
 * vehicles.test.ts wires it: what src/main.ts does with a projection and a
 * style, done by hand.
 */
interface Client {
  d: WorldDriver;
  host: StyleHost;
  model: SceneModel;
  motion: Motion;
  /** The places, from the core: what a pack is built from. */
  layout: Dict;
}

function activate(c: Client, dir: string): void {
  expect(c.host.activate(dir, c.layout, c.model, c.motion, c.d.tickTime), dir + " is shown: " + c.host.lastError).toBe(true);
}

/**
 * The client run on the district (a crowd of 20, no player) until a tram
 * is running with riders aboard, shown half way through its tick. Godot
 * starts in its anime style; a 3D style here is voxel.
 */
async function runningWithRiders(): Promise<Client> {
  const h = await withPixelArt(await voxelHost());
  const { d } = await driver(false, 20);
  const c: Client = { d, host: h, model: new SceneModel(), motion: new Motion(), layout: JSON.parse((d.world as CityWorld).layoutJson()) };
  d.projected.length = 0;
  d.projected.push((p) => {
    c.host.applyChanges(c.model.apply(p), c.motion);
    c.host.refreshViews(c.model);
  });
  d.project();
  activate(c, "voxel");
  for (let i = 0; i < 150; i++) {
    d.advance(1.0);
    if (ridingVehicle(c) !== "") {
      break;
    }
  }
  d.tickTime = 0.5;
  h.tickFrame(0.5, c.motion);
  return c;
}

function ridingVehicle(c: Client): string {
  for (const [id, v] of c.model.vehicles) {
    const trail: number[] = v.trail ?? [];
    if (trail.length < 2 || trail[0] === trail[trail.length - 1]) {
      continue;
    }
    for (const o of c.model.occupants.values()) {
      if ((o.view.vehicle ?? null) === id) {
        return id;
      }
    }
  }
  return "";
}

/**
 * Checks the pack shown draws exactly the model's trams, each where it is
 * half way through the tick, with every rider inside its own tram.
 */
function expectTramsDrawn(c: Client, label: string, withRiders = true): void {
  const pack = c.host.pack as StylePack;
  const want = [...c.model.vehicles.keys()].sort();
  const have = [...pack.vehicleNodes.keys()].sort();
  expect(have, label + ": the trams the world has, and no others").toEqual(want);
  for (const id of want) {
    const v = c.model.vehicles.get(id) as Dict;
    const trail: number[] = v.trail ?? [];
    const along = trail.length < 2 ? Number(v.along) : (Number(trail[0]) + Number(trail[trail.length - 1])) / 2.0;
    const expected = new Vec2(-1800 + along, v.direction === "east" ? 1900 : 2200);
    const at = pack.vehiclePlaces.get(id)?.[0];
    expect(near(at, expected), `${label}: ${id} half way through its tick: ${shown(at)}, not ${shown(expected)}`).toBe(true);
    expect(insideTree(c.host, pack.vehicleNodes.get(id)), `${label}: ${id} is drawn`).toBe(true);
  }
  let riders = 0;
  for (const [oid, held] of c.model.occupants) {
    const vid = held.view.vehicle ?? null;
    if (vid === null) {
      expect(pack.riders.has(oid), `${label}: ${oid} is on the ground`).toBe(false);
      continue;
    }
    riders += 1;
    expect(pack.riders.get(oid), `${label}: ${oid} rides ${vid}`).toBe(vid);
    expect(isAncestorOf(pack.vehicleNodes.get(vid), pack.nodes.get(oid)), `${label}: ${oid} is drawn inside it`).toBe(true);
  }
  if (withRiders) {
    expect(riders, label + ": with riders aboard").toBeGreaterThan(0);
  }
  expect(c.host.children.length, label + ": one pack shown, none left behind").toBe(1);
}

// Godot switches anime, pixel art, low-poly. Here the 3D style either side
// of pixel art is voxel.
test("a style switch mid line draws each tram where it is with its riders", async () => {
  const c = await runningWithRiders();
  const id = ridingVehicle(c);
  expect(id, "a tram is running with riders aboard").not.toBe("");
  expectTramsDrawn(c, "voxel");
  const old = (c.host.pack as StylePack).vehicleNodes.get(id) as Object3D;
  activate(c, "pixel_art");
  expect(insideTree(c.host, old), "the old style's tram is gone").toBe(false);
  expectTramsDrawn(c, "pixel art");
  activate(c, "voxel");
  expectTramsDrawn(c, "voxel again");
  // And the trams keep in step with the world after it.
  for (let i = 0; i < 40; i++) {
    c.d.advance(1.0);
  }
  c.d.tickTime = 0.5;
  c.host.tickFrame(0.5, c.motion);
  expectTramsDrawn(c, "voxel again, 40 ticks on", false);
});

// ---- Doors, riders, portals ----

/**
 * A standing eastbound tram at the Square: its doors face the north
 * platform, on its left.
 */
function atSquare(extra: Dict = {}): Dict {
  return { ...vehicle(EAST, AT_SQUARE, { status: "standing", stop: "stop:square" }), ...extra };
}

function agent(id: string, extra: Dict = {}): Dict {
  return { ...person(id, { kind: { type: "GuildAgent" }, presence: { headline: "Working" } }), ...extra };
}

// Every style opens its tram's doors on the platform side over 0.4 s,
// the two leaves of each door sliding apart, and shuts them likewise.
test("every style opens its tram doors on the platform side over 0.4 s", async () => {
  const h = await pixelHost();
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    expect(h.activate(dir, manifest(), model, motion, 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as PixelArtPack;
    h.applyChanges(model.apply(projection([atSquare()])), motion);
    const leaves = pack.doorLeaves(EAST);
    expect(leaves.length, dir + " draws two leaves a door, three doors a side").toBe(12);
    const rest = leaves.map((leaf) => (leaf.node as Node2D).pos);
    expect(pack.doorAmount(EAST), dir + " starts with its doors shut").toBe(0.0);
    h.applyChanges(model.apply(projection([atSquare({ doors_open: true })])), motion);
    pack.animateVehicles(0.2);
    expect(Math.abs(pack.doorAmount(EAST) - 0.5), `${dir} is half open at 0.2 s: ${pack.doorAmount(EAST)}`).toBeLessThan(0.01);
    pack.animateVehicles(0.25);
    expect(pack.doorAmount(EAST), dir + " is open by 0.4 s").toBe(1.0);
    const moved: Record<string, Vec2> = {};
    for (let k = 0; k < leaves.length; k++) {
      const leaf = leaves[k];
      const node = leaf.node as Node2D;
      const d = node.pos.sub(rest[k]);
      if (leaf.side === "left") {
        expect(node instanceof Node2D, dir + " slides 2D leaves").toBe(true);
        expect(d.length(), `${dir} slides ${node.name} open: ${shown(d)}`).toBeGreaterThan(4.0);
        moved[leaf.leaf] = (moved[leaf.leaf] ?? new Vec2()).add(d);
      } else {
        expect(d.length(), `${dir} keeps ${node.name} shut, away from the platform`).toBeLessThan(0.001);
      }
    }
    expect(moved.fore.dot(moved.aft), dir + " slides each door's leaves apart").toBeLessThan(0.0);
    h.applyChanges(model.apply(projection([atSquare()])), motion);
    pack.animateVehicles(0.45);
    expect(pack.doorAmount(EAST), dir + " shuts them again").toBe(0.0);
    for (let k = 0; k < leaves.length; k++) {
      expect((leaves[k].node as Node2D).pos.sub(rest[k]).length(), dir + " back where it was").toBeLessThan(0.001);
    }
  }
});

// Riders sit and stand inside the tram in every style: in pixel art within
// its footprint, lifted onto its floor.
test("every style draws its riders inside the tram", async () => {
  const h = await pixelHost();
  const layout = StylePack.tramLayout();
  const floorM = Number(layout.floor_cm) / 100.0;
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    h.activate(dir, manifest(), model, motion, 0.0);
    const pack = h.pack as PixelArtPack;
    h.applyChanges(model.apply(projection([atSquare()], [rider("r0", EAST, 0), rider("r7", EAST, 7), rider("r39", EAST, 39), rider("r22", EAST, 22)])), motion);
    expect(pack.vehicleNodes.get(EAST) instanceof Node2D, dir + " draws a 2D tram").toBe(true);
    for (const id of ["r0", "r7", "r39", "r22"]) {
      const node = node2d(pack, id);
      const ground = pack.groundOf(node);
      expect(ground.x > -10.25 && ground.x < 10.25 && Math.abs(ground.y - 19.0) < 1.0, `${dir} draws ${id} inside the tram's footprint: ${shown(ground)}`).toBe(true);
      expect((node.getNode("Body") as Node2D).position.y, `${dir} lifts ${id} onto the floor`).toBe(-Math.round(16.0 * floorM));
    }
    expect(pack.poses.get("r7"), dir + " by the doors, standing").toBe("standing");
    expect(pack.poses.get("r22"), dir + " in the seats, sitting").toBe("sitting");
  }
});

// A rider's status icon, drawn over everything, is hidden while it rides,
// so it never pokes through the tram's roof; it shows again once off.
test("a riders status icon is hidden aboard", async () => {
  const h = await pixelHost();
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    h.activate(dir, manifest(), model, motion, 0.0);
    const pack = h.pack as PixelArtPack;
    h.applyChanges(model.apply(projection([atSquare({ doors_open: true })], [], [agent("agent:kai")])), motion);
    // A style shows the icon, or a glyph where it has none.
    const marks = (): boolean => {
      const node = node2d(pack, "agent:kai");
      return node.getNode("Icon")?.visible === true || node.getNode("Glyph")?.visible === true;
    };
    expect(marks(), dir + " shows a working agent's icon on the ground").toBe(true);
    h.applyChanges(model.apply(projection([atSquare({ doors_open: true })], [agent("agent:kai", { vehicle: EAST, slot: 3 })])), motion);
    expect(marks(), dir + " hides it while the agent rides").toBe(false);
    pack.setPresence("agent:kai", "Working");
    expect(marks(), dir + " and keeps it hidden when its presence changes aboard").toBe(false);
    h.applyChanges(model.apply(projection([atSquare({ doors_open: true })], [], [agent("agent:kai")])), motion);
    expect(marks(), dir + " shows it again once the agent steps off").toBe(true);
  }
});

// Trams fade over the last 10 m at each portal: gone with their middle at
// the portal, half there 5 m in, whole 10 m in; riders fade with them.
test("every style fades its trams over the last 10 m at each portal", async () => {
  const h = await pixelHost();
  const length = 8600;
  const cases: [string, number, number][] = [
    [EAST, 1025, 0.0],
    [EAST, 1525, 0.5],
    [EAST, 2025, 1.0],
    [EAST, 5000, 1.0],
    [EAST, length + 1025, 0.0],
    [EAST, length + 525, 0.5],
    [WEST, -1025, 0.0],
    [WEST, -525, 0.5],
    [WEST, length - 1025 - 1000, 1.0],
  ];
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    h.activate(dir, manifest(), model, motion, 0.0);
    const pack = h.pack as PixelArtPack;
    for (const [id, along, want] of cases) {
      h.applyChanges(model.apply(projection([vehicle(id, along)], [rider("r0", id, 0)])), motion);
      pack.animateVehicles(0.0);
      const got = pack.vehicleOpacity(id);
      expect(Math.abs(got - want), `${dir} ${id} with its front ${along} cm along: opacity ${got}, not ${want}`).toBeLessThan(0.01);
      const tram = pack.vehicleNodes.get(id) as Node2D;
      expect(tram instanceof Node2D, dir + " draws a 2D tram").toBe(true);
      expect(Math.abs(tram.modulate.a - want), `${dir} fades the sprites to ${want}: ${tram.modulate.a}`).toBeLessThan(0.01);
      h.applyChanges(model.apply(projection([])), motion);
    }
  }
});

// ---- Pixel art ----

/** [its tram, its rect on screen, its global y, its index in the tram]. */
type Item = [Node2D, Rect2, number, number];

function drawsBefore(a: Item, b: Item): boolean {
  return a[2] < b[2] || (a[2] === b[2] && a[0] === b[0] && a[3] < b[3]);
}

/** What a tram's child covers on screen: a sprite's texture, or a rider's body frame. */
function rectOf(n: Node2D): Rect2 {
  const body = n.getNode("Body");
  const s = body !== null ? body : n;
  let r = new Rect2();
  if (s instanceof Sprite2D && s.texture !== null) {
    r = new Rect2(s.offset.x, s.offset.y, s.texture.getWidth(), s.texture.getHeight());
  } else if (s instanceof AnimatedSprite2D) {
    r = new Rect2(s.offset.x - 16, s.offset.y - 34, 32, 40);
  }
  // A 2D node's global transform here is its global position: nothing is
  // turned or scaled.
  const at = s.globalPosition();
  return new Rect2(r.x + at.x, r.y + at.y, r.w, r.h);
}

// Pixel art: two trams standing side by side each sort as a unit, the
// nearer (south) one over the farther wherever they overlap, and each
// rider is drawn in its tram's windows: over the far side and the floor
// behind and beside it, under the near side. (A back slice further along
// holds nearer seats, which may hide a far rider's legs, as the near side
// does anyway.)
test("pixel trams side by side sort as units with riders in their windows", async () => {
  const h = await pixelHost();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate("pixel_art", manifest(), model, motion, 0.0);
  const pack = h.pack as PixelArtPack;
  const westAt = vehicle(WEST, AT_SQUARE - 2050, { status: "standing", stop: "stop:square" });
  h.applyChanges(
    model.apply(
      projection(
        [atSquare(), westAt],
        [rider("e0", EAST, 0), rider("e11", EAST, 11), rider("e30", EAST, 30), rider("w0", WEST, 0), rider("w13", WEST, 13)],
      ),
    ),
    motion,
  );
  const north = pack.vehicleNodes.get(EAST) as Node2D;
  const south = pack.vehicleNodes.get(WEST) as Node2D;
  const items = new Map<Node2D, Item>();
  for (const tram of [north, south]) {
    tram.children.forEach((c, index) => {
      if (c instanceof Node2D) {
        items.set(c, [tram, rectOf(c), c.globalPosition().y, index]);
      }
    });
  }
  const wrong: string[] = [];
  for (const [a, ia] of items) {
    for (const [b, ib] of items) {
      if (ia[0] !== north || ib[0] !== south || !ia[1].intersects(ib[1])) {
        continue;
      }
      if (!drawsBefore(ia, ib)) {
        wrong.push(`${a.name} over ${b.name}`);
      }
    }
  }
  expect(wrong, "the far tram never draws over the near one").toEqual([]);
  for (const id of ["e0", "e11", "e30", "w0", "w13"]) {
    const riderNode = node2d(pack, id);
    const tram = riderNode.parent as Node2D;
    const mine = items.get(riderNode) as Item;
    expect(mine, `${id} is drawn in its tram`).toBeDefined();
    // The slice the rider stands in, counting from the tram's -x end.
    const slice = Math.floor(pack.groundOf(riderNode).x - pack.groundOf(tram).x + 10.5);
    for (const [c, ic] of items) {
      if (ic[0] !== tram || c === riderNode || !ic[1].intersects(mine[1])) {
        continue;
      }
      if (c.name.startsWith("Back_") && Number.parseInt(c.name.split("_")[1], 10) <= slice) {
        expect(drawsBefore(ic, mine), `${id} draws over ${c.name}, the far side`).toBe(true);
      } else if (c.name.startsWith("Front")) {
        expect(drawsBefore(mine, ic), `${id} draws under ${c.name}, the near side`).toBe(true);
      }
    }
  }
});
