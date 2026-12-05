// Follows city/godot/tests/test_vehicles.gd.
//
// Trams drawn from the projection: the host forwards each vehicle to the
// pack shown, interpolates it along its track over the tick, and carries
// its riders inside it. Every style draws the rails from the manifest's
// lines and keeps no tram clock of its own.
//
// The pack that records what it is asked is Godot's fixture
// (tests/fixtures/fake_pack), written out here and registered by name. The
// "every style" tests run for the five 3D packs `discover()` gives; the
// pixel-art pack is not in this client yet, and its half of each test is
// left out with it.

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { Group, MeshStandardMaterial, Vector3 } from "three";
import type { Mesh, Object3D } from "three";
import { expect, test } from "vitest";
import type { CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import { opacityOf } from "../src/core/merge";
import { Motion } from "../src/core/motion";
import { boundsOf, findChild, isMeshNode, meshNodes, nameOf, shown, surfacesOf, toWorld } from "../src/core/nodes";
import type { OrbitRig } from "../src/core/orbit_rig";
import { SceneModel } from "../src/core/scene_model";
import { HIDDEN_LAYER } from "../src/core/static_batch";
import { StyleHost } from "../src/core/style_host";
import type { WorldDriver } from "../src/core/world_driver";
import { KitTown, chunksOf } from "../src/styles/kit_town";
import { AnimeCelPack } from "../src/styles/anime_cel/pack";
import { FAR_M, Pack3D, RIDER_FAR_M } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { CITY, STYLES_3D, cityModule, districtManifest, driver, hostWith } from "./suite";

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
  presence = new Map<string, string>();
  places = new Map<string, Vec2>();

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

/** A host with the recording pack alone. */
async function host(): Promise<StyleHost> {
  await cityModule();
  return withFake(new StyleHost());
}

function fake(h: StyleHost): FakePack {
  return h.pack as FakePack;
}

function near(a: Vec2 | undefined, b: Vec2, within = 1.0): boolean {
  return a !== undefined && a.distanceTo(b) <= within;
}

/** A point as its two numbers, for comparing (a zero of either sign is zero). */
function xy(p: Vec2 | undefined): number[] | undefined {
  return p === undefined ? undefined : [p.x + 0, p.y + 0];
}

/** Where `node` stands in the world (Godot's global_position). */
function worldPosition(node: Object3D): Vector3 {
  return new Vector3().setFromMatrixPosition(toWorld(node));
}

/** The way `node`'s own x points in the world (Godot's global_basis.x). */
function worldX(node: Object3D): Vector3 {
  return new Vector3().setFromMatrixColumn(toWorld(node), 0);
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
 * The meshes `root` is drawn by now, `skip` and what is under it left out:
 * what a GeometryInstance3D is in Godot. A mesh folded into a merged one
 * (core/merge.ts) is moved to a layer no camera draws, and the merged mesh
 * stands beside it.
 */
function drawnMeshes(root: Object3D, skip: Object3D | null = null): Mesh[] {
  const out: Mesh[] = [];
  const visit = (n: Object3D): void => {
    if (n === skip) {
      return;
    }
    if ((n as Mesh).isMesh === true && n.layers.mask !== 1 << HIDDEN_LAYER) {
      out.push(n as Mesh);
    }
    for (const c of n.children) {
      visit(c);
    }
  };
  visit(root);
  return out;
}

/** The kit's name for the part a drawn mesh belongs to (its mesh node's). */
function partOf(mesh: Object3D): string {
  for (let n: Object3D | null = mesh; n !== null; n = n.parent) {
    if (isMeshNode(n)) {
      return nameOf(n);
    }
  }
  return nameOf(mesh);
}

/** How far a drawn mesh is faded, 0 whole to 1 gone (Godot's `transparency`). */
function transparency(mesh: Mesh): number {
  return 1 - opacityOf(mesh);
}

// ---- The host and a pack that records what it is asked ----

test("the host spawns moves and despawns a vehicle", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(FAKE, manifest(), model, motion, 0.0);
  h.applyChanges(model.apply(projection([vehicle(EAST, 1000)])), motion);
  expect(fake(h).vehicleNodes.has(EAST), "spawned").toBe(true);
  expect([xy(fake(h).vehiclePlaces.get(EAST)?.[0]), fake(h).vehiclePlaces.get(EAST)?.[1]], "placed at its front, heading east").toEqual([[-800, 1900], 90.0]);
  h.applyChanges(model.apply(projection([vehicle(EAST, 1700, { trail: [1000, 1700] })])), motion);
  h.tickFrame(0.0, motion);
  expect(near(fake(h).vehiclePlaces.get(EAST)?.[0], new Vec2(-800, 1900)), "the tick replays from where it was").toBe(true);
  h.tickFrame(0.5, motion);
  expect(near(fake(h).vehiclePlaces.get(EAST)?.[0], new Vec2(-450, 1900)), "half way along its track half way through").toBe(true);
  expect(fake(h).vehiclePlaces.get(EAST)?.[1], "heading the way it runs").toBe(90.0);
  h.tickFrame(1.0, motion);
  expect(near(fake(h).vehiclePlaces.get(EAST)?.[0], new Vec2(-100, 1900)), "and ends where it is").toBe(true);
  h.applyChanges(model.apply(projection([vehicle(EAST, 1700, { doors_open: true, status: "standing" })])), motion);
  expect(fake(h).doors.get(EAST), "its doors open").toBe(true);
  const node = fake(h).vehicleNodes.get(EAST) as Object3D;
  h.applyChanges(model.apply(projection([])), motion);
  expect(fake(h).vehicleNodes.size, "despawned").toBe(0);
  // A freed node is one taken out of the scene (see `free` in core/nodes.ts).
  expect(node.parent, "its node is gone").toBeNull();
  expect(motion.has(EAST), "and its track").toBe(false);
});

test("a standing vehicle is placed once not every frame", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(FAKE, manifest(), model, motion, 0.0);
  h.applyChanges(model.apply(projection([vehicle(EAST, AT_SQUARE, { status: "standing" })])), motion);
  let placed = 0;
  for (let f = 0; f < 20; f++) {
    fake(h).vehiclePlaces.clear();
    h.tickFrame(f / 20.0, motion);
    placed += fake(h).vehiclePlaces.size;
  }
  expect(placed, `a tram at rest costs nothing between ticks: ${placed}`).toBeLessThanOrEqual(1);
});

test("riders ride inside their vehicle seated or standing", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  model.apply(projection([vehicle(EAST, AT_SQUARE, { status: "standing" })], [rider("r0", EAST, 0), rider("r6", EAST, 6), rider("hidden", EAST, null)]));
  h.activate(FAKE, manifest(), model, motion, 0.0);
  const pack = fake(h);
  const tram = pack.vehicleNodes.get(EAST) as Object3D;
  for (const id of ["r0", "r6", "hidden"]) {
    expect(pack.nodes.get(id)?.parent, id + " rides inside the tram's node").toBe(tram);
    expect(pack.riders.get(id), id + " is known to ride it").toBe(EAST);
  }
  expect(xy(pack.riderOffsets.get("r0")), "slot 0: the front row, left of travel").toEqual([-51, 50]);
  expect(xy(pack.riderOffsets.get("r6")), "slot 6: the row by the first door").toEqual([-358, 50]);
  expect(xy(pack.riderOffsets.get("hidden")), "a rider with no slot rides in the middle").toEqual([-1025, 0]);
  expect(pack.poses.get("r0"), "a seat row sits").toBe("sitting");
  expect(pack.poses.get("r6"), "by the doors they stand").toBe("standing");
  expect(pack.poses.get("hidden"), "so does a rider with no slot").toBe("standing");
  // The tram moves; its riders go with it and are never placed themselves.
  h.applyChanges(
    model.apply(projection([vehicle(EAST, 3525, { trail: [AT_SQUARE, 3525] })], [rider("r0", EAST, 0), rider("r6", EAST, 6), rider("hidden", EAST, null)])),
    motion,
  );
  for (let f = 0; f < 5; f++) {
    pack.places.clear();
    h.tickFrame(f / 5.0, motion);
    expect(!pack.places.has("r0") && !pack.places.has("r6"), "riders are not placed each frame").toBe(true);
  }
  expect(pack.poses.get("r0"), "still seated as it runs").toBe("sitting");
});

test("a rider steps off onto the platform without a pop", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  const standing = vehicle(EAST, AT_SQUARE, { status: "standing", doors_open: true });
  model.apply(projection([standing], [rider("r0", EAST, 0)]));
  h.activate(FAKE, manifest(), model, motion, 0.0);
  const pack = fake(h);
  const node = pack.nodes.get("r0") as Object3D;
  h.applyChanges(model.apply(projection([standing], [], [person("r0", { pos: { x: 610, z: 1780 } })])), motion);
  expect(node.parent !== null && pack.nodes.get("r0") === node, "the same node, never despawned").toBe(true);
  expect(node.parent, "back among the people on the ground").toBe(pack.occupantParent());
  expect(pack.riders.has("r0"), "no longer riding").toBe(false);
  expect(xy(pack.places.get("r0")), "standing where it stepped off").toEqual([610, 1780]);
  expect(pack.poses.get("r0"), "on its feet").toBe("standing");
  // And boards again: the same node goes back inside.
  h.applyChanges(model.apply(projection([standing], [rider("r0", EAST, 7)])), motion);
  expect(pack.nodes.get("r0"), "still the same node").toBe(node);
  expect(node.parent, "inside the tram again").toBe(pack.vehicleNodes.get(EAST));
});

test("a vehicle going never takes a node with it", async () => {
  const h = await host();
  const model = new SceneModel();
  const motion = new Motion();
  model.apply(projection([vehicle(EAST, 5000)], [rider("r0", EAST, 0)]));
  h.activate(FAKE, manifest(), model, motion, 0.0);
  const pack = fake(h);
  const node = pack.nodes.get("r0") as Object3D;
  pack.despawnVehicle(EAST);
  expect(node.parent, "a rider still aboard is set down, not freed").not.toBeNull();
  expect(node.parent, "among the people on the ground").toBe(pack.occupantParent());
});

// ---- Every style ----

test("the 3d styles draw their trams as wide as the tram kind", async () => {
  // The core blocks the tram kind's width (250 cm) round its track; the
  // fitted styles draw the body that wide where people walk, no wider.
  const h = await hostWith();
  const width = Number(StylePack.kinds().tram.width) / 100.0;
  for (const style of ["lowpoly_tropical", "anime_cel", "solarpunk", "neon_noir", "voxel"]) {
    expect(h.activate(style, manifest(), new SceneModel(), new Motion(), 0.0), style + " builds: " + h.lastError).toBe(true);
    const body = ((h.pack as Pack3D).town as KitTown).tram();
    const band = KitTown.bandBoxOf(body, new Vec2(0.25, 1.9));
    expect(Math.abs(band.h - width), `${style} draws its tram ${band.h.toFixed(3)} m wide where people walk`).toBeLessThan(0.005);
    expect(Math.abs(band.center().y), `${style} centres it on its track (${band.center().y.toFixed(3)})`).toBeLessThan(0.005);
  }
});

test("every style spawns moves and despawns a tram with its riders", async () => {
  const h = await hostWith();
  expect(h.discover(), "the 3D packs this client has").toEqual(STYLES_3D);
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    expect(h.activate(dir, manifest(), model, motion, 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as StylePack;
    const standing = vehicle(EAST, AT_SQUARE, { status: "standing", doors_open: true });
    h.applyChanges(model.apply(projection([standing, vehicle(WEST, 4000)], [rider("r0", EAST, 0), rider("r6", EAST, 6)])), motion);
    expect(pack.vehicleNodes.size, dir + " draws both trams").toBe(2);
    const tram = pack.vehicleNodes.get(EAST) as Object3D;
    for (const id of ["r0", "r6"]) {
      expect(isAncestorOf(tram, pack.nodes.get(id)), `${dir} carries ${id} inside the tram`).toBe(true);
    }
    // Every pack here is a 3D one: the 2D half of Godot's test (the pixel
    // pack's `iso` and `ground_of`) has nothing to read.
    expect(worldPosition(tram).distanceTo(new Vector3(10.25, 0, 19.0)), dir + " puts the front at the stop's far end").toBeLessThan(0.01);
    expect(worldX(tram).distanceTo(new Vector3(1, 0, 0)), dir + " runs it east").toBeLessThan(0.01);
    const r0 = worldPosition(pack.nodes.get("r0") as Object3D);
    expect(new Vec2(r0.x, r0.z).distanceTo(new Vec2(9.74, 18.5)), `${dir} seats slot 0 at the front on the left: ${r0.x}, ${r0.z}`).toBeLessThan(0.05);
    const west = pack.vehicleNodes.get(WEST) as Object3D;
    expect(worldX(west).distanceTo(new Vector3(-1, 0, 0)), dir + " runs the other one west").toBeLessThan(0.01);
    // The body fills the line's 20.5 m behind the front at the kit's
    // own width (ruling: the tracks are 3 m apart, so trams passing
    // clear each other unsqueezed; it was fitted to 2 m).
    const box = boundsOf(tram.children[0]);
    expect(Math.abs(box.min.x + 20.5) < 0.05 && Math.abs(box.max.x) < 0.05, `${dir} fits the tram to its length: ${box.min.x} to ${box.max.x}`).toBe(true);
    const across = box.max.z - box.min.z;
    expect(across > 2.3 && across < 2.65, `${dir} keeps the tram's modelled width: ${across}`).toBe(true);
    // It runs on 7 m, drawn half way at half the tick.
    h.applyChanges(
      model.apply(projection([vehicle(EAST, 3525, { trail: [AT_SQUARE, 3525] }), vehicle(WEST, 4000)], [rider("r0", EAST, 0), rider("r6", EAST, 6)])),
      motion,
    );
    h.tickFrame(0.5, motion);
    expect(Math.abs(worldPosition(tram).x - 13.75), `${dir} moves the tram smoothly: ${worldPosition(tram).x}`).toBeLessThan(0.01);
    expect(isAncestorOf(tram, pack.nodes.get("r0")), dir + " and its riders with it").toBe(true);
    // Its riders step off, and it leaves.
    h.applyChanges(model.apply(projection([], [], [person("r0"), person("r6", { pos: { x: 700, z: 1600 } })])), motion);
    expect(pack.vehicleNodes.size, dir + " despawns the trams").toBe(0);
    for (const id of ["r0", "r6"]) {
      expect(pack.nodes.get(id)?.parent, `${dir} sets ${id} down on the ground`).toBe(pack.occupantParent());
    }
  }
});

function sources(root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      out.push(...sources(path));
    } else if (entry.name.endsWith(".ts")) {
      out.push(path);
    }
  }
  return out;
}

test("no pack keeps its own tram clock", () => {
  // Godot reads its core, its styles and main.gd; the same files here are
  // everything under src. Each word is looked for as GDScript spells it and
  // as it would be spelt here.
  const found: string[] = [];
  const src = join(CITY, "web", "src");
  for (const path of sources(src)) {
    const text = readFileSync(path, "utf8");
    for (const word of ["tram_clock", "tramClock", "_move_trams", "moveTrams", "tram_at(", "tramAt(", '"tram-line"']) {
      if (text.includes(word)) {
        found.push(`${relative(src, path)}: ${word}`);
      }
    }
  }
  expect(found, "trams come from the projection alone").toEqual([]);
});

test("every style draws the rails from the lines", async () => {
  const h = await hostWith();
  const m = manifest();
  for (const item of m.scenery) {
    expect(item.kind, "the district has no tram-line scenery: its track is a line").not.toBe("tram-line");
  }
  for (const dir of h.discover()) {
    expect(h.activate(dir, m, new SceneModel(), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as StylePack;
    expect(pack.trackNodes.length, dir + " draws both of the line's tracks").toBe(2);
    for (const node of pack.trackNodes) {
      expect(node.userData.line ?? "", dir + " from the boulevard line").toBe("line:boulevard");
    }
    for (let k = 0; k < 2; k++) {
      const z = k === 0 ? 19.0 : 22.0;
      let pieces = 0;
      const xs: number[] = [];
      // Each chunk of track pieces records where they stand on
      // average (instance transforms stay with a renderer).
      for (const mmi of chunksOf(pack.trackNodes[k])) {
        if (!mmi.name.startsWith("Track")) {
          continue;
        }
        pieces += Number(mmi.userData.instanceCount);
        const at = (mmi.userData.centre as Vector3).clone().applyMatrix4(toWorld(mmi));
        expect(Math.abs(at.z - z), `${dir} lays track ${k} along z ${z}: ${at.z}`).toBeLessThan(0.01);
        xs.push(at.x);
      }
      expect(pieces, `${dir} lays track ${k} in 2 m pieces over its 86 m`).toBe(43);
      expect(xs.length > 0 && Math.min(...xs) < -5.0 && Math.max(...xs) > 60.0, `${dir} lays track ${k} from portal to portal: ${xs}`).toBe(true);
    }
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
  const h = await hostWith();
  const m = manifest();
  const avenue = new Rect2(52, 15, 16, 11);
  for (const dir of h.discover()) {
    h.activate(dir, m, new SceneModel(), new Motion(), 0.0);
    const rig = (h.pack as Pack3D).rig as OrbitRig;
    const framed = rig.bounds;
    expect([framed.x, framed.y, framed.w, framed.h], dir + " frames the district as before the line").toEqual([-34, -14, 70, 44]);
    const whole = rig.whole;
    // Rect2.encloses.
    const encloses = avenue.x >= whole.x && avenue.y >= whole.y && avenue.endX <= whole.endX && avenue.endY <= whole.endY;
    expect(encloses, dir + " still takes in the Avenue platforms from overhead").toBe(true);
  }
});

// ---- Switching mid-line (Review Focus 4) ----

/**
 * The client's wiring between the driver, the model and the host. Godot's
 * tests boot main.gd; src/main.ts needs a page and a canvas, so what it
 * does with a projection, a style and a viewer is done here by hand.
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

/** A new viewer's scene is rebuilt from their projection alone (main's setViewer). */
function setViewer(c: Client, v: string): void {
  c.host.viewer = v;
  c.model = new SceneModel();
  c.motion = new Motion();
  if (c.d.setViewer(v) && c.host.packDir !== "") {
    activate(c, c.host.packDir);
  }
}

/**
 * The client run on the district (a crowd of 20, no player) in `style`
 * (Godot starts in its anime style) until a tram is running with riders
 * aboard, shown half way through its tick.
 */
async function runningWithRiders(style = "anime_cel"): Promise<Client> {
  const h = withFake(await hostWith());
  const { d } = await driver(false, 20);
  const c: Client = { d, host: h, model: new SceneModel(), motion: new Motion(), layout: JSON.parse((d.world as CityWorld).layoutJson()) };
  d.projected.length = 0;
  d.projected.push((p) => {
    c.host.applyChanges(c.model.apply(p), c.motion);
    c.host.refreshViews(c.model);
  });
  d.project();
  activate(c, style);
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
    expect(near(at, expected), `${label}: ${id} half way through its tick: ${at?.x}, ${at?.y}, not ${expected.x}, ${expected.y}`).toBe(true);
    expect(isAncestorOf(c.host, pack.vehicleNodes.get(id)), `${label}: ${id} is drawn`).toBe(true);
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

// Godot switches anime, pixel art, low-poly. The pixel-art pack is not here,
// so the recording pack stands where it does: each pack is built from the
// model as it stands mid-line. After Godot's three, the switch goes on
// through the other 3D styles (voxel, where phase W1 ran this, among them).
test("a style switch mid line draws each tram where it is with its riders", async () => {
  const c = await runningWithRiders();
  const id = ridingVehicle(c);
  expect(id, "a tram is running with riders aboard").not.toBe("");
  expectTramsDrawn(c, "anime");
  const old = (c.host.pack as StylePack).vehicleNodes.get(id) as Object3D;
  activate(c, FAKE);
  expect(isAncestorOf(c.host, old), "the old style's tram is gone").toBe(false);
  expectTramsDrawn(c, "the recording pack");
  activate(c, "lowpoly_tropical");
  expectTramsDrawn(c, "low-poly");
  // And the trams keep in step with the world after it.
  for (let i = 0; i < 40; i++) {
    c.d.advance(1.0);
  }
  c.d.tickTime = 0.5;
  c.host.tickFrame(0.5, c.motion);
  expectTramsDrawn(c, "low-poly, 40 ticks on", false);
  for (const dir of ["voxel", "solarpunk", "neon_noir", "anime_cel"]) {
    activate(c, dir);
    c.host.tickFrame(0.5, c.motion);
    expectTramsDrawn(c, dir + ", switched to in turn", false);
  }
});

// Godot: from its anime style.
test("a viewer switch mid line rebuilds the trams and riders", async () => {
  for (const style of ["anime_cel", "voxel"]) {
    const c = await runningWithRiders(style);
    expect(ridingVehicle(c), style + ": a tram is running with riders aboard").not.toBe("");
    setViewer(c, "person:asha");
    expectTramsDrawn(c, style + ": Asha's view");
    setViewer(c, "public");
    expectTramsDrawn(c, style + ": the public view again");
  }
});

// ---- Doors, riders, roofs, portals and night (Task 9) ----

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

function flat(v: Vector3): Vec2 {
  return new Vec2(v.x, v.z);
}

// Every style opens its tram's doors on the platform side over 0.4 s,
// the two leaves of each door sliding apart, and shuts them likewise.
test("every style opens its tram doors on the platform side over 0.4 s", async () => {
  const h = await hostWith();
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    expect(h.activate(dir, manifest(), model, motion, 0.0), dir + " builds: " + h.lastError).toBe(true);
    const pack = h.pack as StylePack;
    h.applyChanges(model.apply(projection([atSquare()])), motion);
    const leaves = pack.doorLeaves(EAST);
    expect(leaves.length, dir + " draws two leaves a door, three doors a side").toBe(12);
    const rest = leaves.map((leaf) => (leaf.node as Object3D).position.clone());
    expect(pack.doorAmount(EAST), dir + " starts with its doors shut").toBe(0.0);
    h.applyChanges(model.apply(projection([atSquare({ doors_open: true })])), motion);
    pack.animateVehicles(0.2);
    expect(Math.abs(pack.doorAmount(EAST) - 0.5), `${dir} is half open at 0.2 s: ${pack.doorAmount(EAST)}`).toBeLessThan(0.01);
    pack.animateVehicles(0.25);
    expect(pack.doorAmount(EAST), dir + " is open by 0.4 s").toBe(1.0);
    const moved: Record<string, Vec2> = {};
    for (let k = 0; k < leaves.length; k++) {
      const leaf = leaves[k];
      const node = leaf.node as Object3D;
      const d = flat(node.position.clone().sub(rest[k]));
      if (leaf.side === "left") {
        expect(d.length(), `${dir} slides ${nameOf(node)} open: ${d.x}, ${d.y}`).toBeGreaterThan(0.5);
        moved[leaf.leaf] = (moved[leaf.leaf] ?? new Vec2()).add(d);
      } else {
        expect(d.length(), `${dir} keeps ${nameOf(node)} shut, away from the platform`).toBeLessThan(0.001);
      }
    }
    expect(moved.fore.dot(moved.aft), dir + " slides each door's leaves apart").toBeLessThan(0.0);
    h.applyChanges(model.apply(projection([atSquare()])), motion);
    pack.animateVehicles(0.45);
    expect(pack.doorAmount(EAST), dir + " shuts them again").toBe(0.0);
    for (let k = 0; k < leaves.length; k++) {
      expect(flat((leaves[k].node as Object3D).position.clone().sub(rest[k])).length(), dir + " back where it was").toBeLessThan(0.001);
    }
  }
});

// Riders sit and stand inside the tram in every style: within its body,
// on its floor (in pixel art, which is not here, within its footprint).
test("every style draws its riders inside the tram", async () => {
  const h = await hostWith();
  const layout = StylePack.tramLayout();
  const floorM = Number(layout.floor_cm) / 100.0;
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    h.activate(dir, manifest(), model, motion, 0.0);
    const pack = h.pack as StylePack;
    h.applyChanges(model.apply(projection([atSquare()], [rider("r0", EAST, 0), rider("r7", EAST, 7), rider("r39", EAST, 39), rider("r22", EAST, 22)])), motion);
    const tram = pack.vehicleNodes.get(EAST) as Object3D;
    for (const id of ["r0", "r7", "r39", "r22"]) {
      const node = pack.nodes.get(id) as Object3D;
      const local = worldPosition(node).applyMatrix4(toWorld(tram).invert());
      const box = boundsOf(tram.children[0]);
      expect(
        local.x > box.min.x + 0.2 && local.x < box.max.x - 0.2 && Math.abs(local.z) < 1.1,
        `${dir} draws ${id} inside the tram: ${local.x}, ${local.y}, ${local.z} in ${box.min.x} to ${box.max.x}`,
      ).toBe(true);
      const floor = Number(tram.userData.floorM ?? -1.0);
      expect(Math.abs(local.y - floor) < 0.001 && Math.abs(floor - floorM) < 0.11, `${dir} stands ${id} on the tram's floor: ${local.y}`).toBe(true);
    }
    expect(pack.poses.get("r7"), dir + " by the doors, standing").toBe("standing");
    expect(pack.poses.get("r22"), dir + " in the seats, sitting").toBe("sitting");
  }
});

// A rider's status icon, drawn over everything, is hidden while it rides,
// so it never pokes through the tram's roof; it shows again once off.
test("a riders status icon is hidden aboard", async () => {
  const h = await hostWith();
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    h.activate(dir, manifest(), model, motion, 0.0);
    const pack = h.pack as StylePack;
    h.applyChanges(model.apply(projection([atSquare({ doors_open: true })], [], [agent("agent:kai")])), motion);
    // A style shows the icon, or a glyph where it has none.
    const marks = (): boolean => {
      const node = pack.nodes.get("agent:kai");
      return node?.children.find((c) => c.name === "Icon")?.visible === true || node?.children.find((c) => c.name === "Glyph")?.visible === true;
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
  const h = await hostWith();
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
    const pack = h.pack as StylePack;
    for (const [id, along, want] of cases) {
      h.applyChanges(model.apply(projection([vehicle(id, along)], [rider("r0", id, 0)])), motion);
      pack.animateVehicles(0.0);
      const got = pack.vehicleOpacity(id);
      expect(Math.abs(got - want), `${dir} ${id} with its front ${along} cm along: opacity ${got}, not ${want}`).toBeLessThan(0.01);
      const tram = pack.vehicleNodes.get(id) as Object3D;
      let checked = 0;
      for (const g of drawnMeshes(tram, pack.nodes.get("r0") ?? null)) {
        if (!shown(g)) {
          continue;
        }
        checked += 1;
        const faded = transparency(g);
        expect(
          Math.abs(faded - (1.0 - want)) < 0.01 || (["roof", "lights"].includes(partOf(g)) && faded >= 1.0 - want - 0.01),
          `${dir} fades ${partOf(g)} to ${want}: ${faded}`,
        ).toBe(true);
      }
      // A tram that shows is drawn by something (the check above read it).
      expect(checked > 0, `${dir} draws ${id} by meshes that can be read`).toBe(want > 0.0);
      expect(tram.visible, dir + " hides a tram faded right out").toBe(want > 0.0);
      h.applyChanges(model.apply(projection([])), motion);
    }
  }
});

// The 3D trams' roofs fade away in the overhead views up close, the way
// the buildings' roofs cut away, so their riders show from above; the
// street view keeps them unless the camera is inside the tram.
test("the tram roof fades overhead up close and stays in the street view", async () => {
  expect(Pack3D.roofCut(-89.0, 30.0, false, false), "top-down up close: cut").toBe(true);
  expect(Pack3D.roofCut(-36.0, 40.0, false, false), "the diagonal up close: cut").toBe(true);
  expect(Pack3D.roofCut(-36.0, 66.0, false, false), "the diagonal far off: kept").toBe(false);
  expect(Pack3D.roofCut(4.4, 17.0, false, false), "the street view: kept").toBe(false);
  expect(Pack3D.roofCut(4.4, 17.0, true, false), "the camera inside the tram: cut").toBe(true);
  expect(Pack3D.roofCut(-89.0, 30.0, false, true), "roofs kept on (C): kept").toBe(false);
  const h = await hostWith();
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    h.activate(dir, manifest(), model, motion, 0.0);
    const pack = h.pack as Pack3D;
    const rig = pack.rig;
    if (rig === null) {
      continue;
    }
    h.applyChanges(model.apply(projection([atSquare()], [rider("r0", EAST, 0)])), motion);
    const roof = findChild(pack.vehicleNodes.get(EAST) as Object3D, "roof") as Object3D;
    expect(roof, dir + " has a roof to fade").not.toBeNull();
    rig.applyPreset("topdown");
    rig.position.set(0, 0, 19);
    rig.distance = 30.0;
    rig.update();
    pack.animateVehicles(0.1);
    expect(pack.roofShown(EAST) > 0.0 && pack.roofShown(EAST) < 1.0, dir + " fades it rather than popping").toBe(true);
    pack.animateVehicles(1.0);
    expect(pack.roofShown(EAST), dir + " cuts it away top-down up close").toBe(0.0);
    expect(roof.visible, dir + " and hides it once faded").toBe(false);
    rig.distance = 90.0;
    rig.update();
    pack.animateVehicles(1.0);
    expect(pack.roofShown(EAST), dir + " keeps it top-down far off").toBe(1.0);
    rig.applyPreset("street");
    pack.animateVehicles(1.0);
    expect(pack.roofShown(EAST), dir + " keeps it in the street view").toBe(1.0);
    const drawn = drawnMeshes(roof);
    expect(roof.visible && drawn.length > 0 && drawn.every((g) => transparency(g) === 0.0), dir + " whole").toBe(true);
    // The camera inside the tram, looking along it.
    rig.position.set(0, 1.7, 19);
    rig.distance = 0.5;
    rig.update();
    pack.animateVehicles(1.0);
    expect(pack.roofShown(EAST), dir + " cuts it with the camera inside").toBe(0.0);
  }
});

/** How the body under `node` (a person's root) is posed: where each of its parts and bones is set and turned. */
function poseOf(node: Object3D): number[] {
  const out: number[] = [];
  node.children
    .find((c) => c.name === "Model")
    ?.traverse((n) => {
      out.push(...n.position.toArray(), ...n.quaternion.toArray());
    });
  return out;
}

/**
 * How far `id`'s clips have been played (what Godot reads as its
 * AnimationPlayer's current_animation_position, through the pack's own
 * books, as Godot's test does through `_player_of`).
 */
function played(pack: Pack3D, id: string): number {
  return pack["people"].get(id)?.player?.mixer.time ?? -1;
}

/**
 * The pack with a tram standing at the Square, one rider standing by a
 * door (r7) and one seated (r22), and a walker on the platform, seen from
 * close overhead: where the riders' test below starts.
 */
function withRidersAboard(h: StyleHost, dir: string): { pack: Pack3D; rig: OrbitRig; model: SceneModel; motion: Motion } | null {
  const model = new SceneModel();
  const motion = new Motion();
  h.activate(dir, manifest(), model, motion, 0.0);
  const pack = h.pack;
  if (!(pack instanceof Pack3D) || pack.rig === null) {
    return null;
  }
  // Godot sizes its window 1600 by 900 for this test, and lets a frame pass.
  pack.viewSize = new Vec2(1600, 900);
  pack.process(1.0 / 60.0);
  const rig = pack.rig;
  // Up close over the Square, the roof faded: the riders show.
  rig.applyPreset("topdown");
  rig.position.set(10, 0, 19);
  rig.distance = 20.0;
  rig.update();
  h.applyChanges(model.apply(projection([atSquare()], [rider("r7", EAST, 7), rider("r22", EAST, 22)], [person("walker")])), motion);
  return { pack, rig, model, motion };
}

// Riders cost only what can be seen of them (tram spec section 1,
// criterion 4): aboard, no part of them casts a shadow, seated or standing
// they hold their pose (posed once, never advanced again), a kit's far
// body takes over from RIDER_FAR_M, and with the roof on they are hidden
// from a camera looking down on it from afar. Stepping off undoes it all.
//
// A person here is drawn as merged meshes: its near parts (`drawnFor`),
// which is where a shadow is cast from, and, for a kit with a far body, that
// body (`farBodyOf`); one or the other is shown, where Godot leaves both
// nodes visible and lets their ranges choose. The anime style's ink line is
// a hull of its own round each (`outlinesOf`), where Godot's is a next pass
// of the body's materials. What a kit with no far body does instead, a
// rider's shoes shed far off, is the test after this one.
test("riders cast no shadow hold their pose and go far early in every 3d style", async () => {
  const h = await hostWith();
  const farKits: string[] = [];
  for (const dir of h.discover()) {
    const started = withRidersAboard(h, dir);
    if (started === null) {
      continue;
    }
    const { pack, rig, model, motion } = started;
    expect([pack.poses.get("r7"), pack.poses.get("r22")], dir + ": one standing, one seated").toEqual(["standing", "sitting"]);
    for (const id of ["r7", "r22"]) {
      expect(pack.drawnFor(id).length, `${dir}: ${id} is drawn`).toBeGreaterThan(0);
      // Everything drawn for it: its near parts and, for a kit with them,
      // its far body, its umbrella and its ink lines.
      const body = drawnMeshes(pack.nodes.get(id) as Object3D);
      expect(
        [...pack.drawnFor(id), ...pack.farBodyOf(id)].every((g) => body.includes(g)),
        `${dir}: ${id}'s near parts and far body are among what is drawn for it`,
      ).toBe(true);
      const cast = body.filter((g) => g.castShadow);
      expect(cast.length, `${dir}: ${id} casts no shadow aboard: ${cast.map((g) => partOf(g)).join(", ")}`).toBe(0);
    }
    expect(
      pack.drawnFor("walker").some((g) => g.castShadow),
      dir + ": a walker does",
    ).toBe(true);
    pack.process(1.0 / 60.0);
    const held = [played(pack, "r22"), poseOf(pack.nodes.get("r22") as Object3D)];
    const stood = [played(pack, "r7"), poseOf(pack.nodes.get("r7") as Object3D)];
    const clips = [pack.clipOf("r22"), pack.clipOf("r7")];
    expect(held[0], dir + ": the seated rider has clips to play").toBeGreaterThanOrEqual(0);
    for (let f = 0; f < 60; f++) {
      pack.process(1.0 / 60.0);
    }
    expect([played(pack, "r22"), poseOf(pack.nodes.get("r22") as Object3D)], dir + ": the seated rider holds its pose").toEqual(held);
    expect([played(pack, "r7"), poseOf(pack.nodes.get("r7") as Object3D)], dir + ": and so does the standing one").toEqual(stood);
    expect(clips.includes(""), dir + ": each plays a clip").toBe(false);
    expect([pack.clipOf("r22"), pack.clipOf("r7")], dir + ": each in its own clip").toEqual(clips);
    expect(!pack["live"].has("r22") && !pack["live"].has("r7"), dir + ": neither looked at each frame").toBe(true);
    // Up close each rider shows its near parts; further off than 25 m
    // (the diagonal view), a kit's far body alone, the rest hidden.
    const far = findChild(pack.nodes.get("r22") as Object3D, "far");
    const nearShown = (): boolean => pack.drawnFor("r22").some((g) => g.visible);
    const farShown = (): boolean => pack.farBodyOf("r22").some((g) => g.visible);
    const farWhole = (): boolean => pack.farBodyOf("r22").length > 0 && pack.farBodyOf("r22").every((g) => g.visible);
    const inked = pack instanceof AnimeCelPack ? pack : null;
    if (far !== null) {
      farKits.push(dir);
      expect(pack.farBodyOf("r22").length, dir + ": the kit's far body is drawn for the rider").toBeGreaterThan(0);
      expect(nearShown() && !farShown() && !pack.farBodyShown("r22"), dir + ": near parts up close").toBe(true);
    } else {
      expect(pack.farBodyOf("r22").length, dir + ": no far body is drawn for a kit without one").toBe(0);
    }
    if (inked !== null) {
      const lines = inked.outlinesOf("r22");
      expect(lines.near.length > 0 && lines.far.length > 0, dir + ": the rider has an ink line round its near parts and one round its far body").toBe(true);
      expect(lines.near.every((g) => g.visible) && lines.far.every((g) => !g.visible), dir + ": the near parts' ink line up close").toBe(true);
    }
    // The roof on, looking down on it from far off: hidden; through the
    // windows from the diagonal view: shown; near again: shown.
    rig.distance = 90.0;
    rig.update();
    pack.animateVehicles(1.0);
    expect(!pack.nodes.get("r22")?.visible && !pack.nodes.get("r7")?.visible, dir + ": hidden under the roof from 90 m above").toBe(true);
    rig.applyPreset("diagonal");
    rig.position.set(10, 0, 19);
    rig.update();
    pack.animateVehicles(1.0);
    expect(pack.nodes.get("r22")?.visible, `${dir}: seen through the windows from the diagonal view, ${rig.distance.toFixed(0)} m off`).toBe(true);
    if (far !== null) {
      expect(farWhole() && pack.farBodyShown("r22") && !nearShown(), `${dir}: by the far body alone from ${rig.distance.toFixed(0)} m (beyond ${RIDER_FAR_M} m)`).toBe(true);
      // Aboard, the far body is drawn from no distance at all (Godot's
      // visibility_range_begin, 0 while it rides): its tram's distance
      // decides, not a walker's. Read softly, so the rest is held whatever
      // this says.
      expect.soft(far.userData.rangeBegin, `${dir}: the far body's range begins at 0 m aboard`).toBe(0.0);
      // And so it is drawn: looked at from nearer than a walker's far body
      // shows (FAR_M, less its margin) but beyond RIDER_FAR_M, a frame on,
      // it is still the far body alone.
      const diagonal = rig.distance;
      const seat = worldPosition(pack.nodes.get("r22") as Object3D);
      rig.position.set(seat.x, 0, seat.z);
      rig.distance = (RIDER_FAR_M + FAR_M) / 2.0;
      rig.update();
      pack.process(1.0 / 60.0);
      const off = rig.cameraPosition().distanceTo(seat);
      expect(off, `${dir}: the camera is nearer the rider than a walker's far body shows`).toBeLessThan(FAR_M - 2.0);
      expect(
        farWhole() && pack.farBodyShown("r22") && !nearShown(),
        `${dir}: by the far body alone from ${off.toFixed(0)} m, where a walker shows its near parts (within ${FAR_M} m)`,
      ).toBe(true);
      rig.position.set(10, 0, 19);
      rig.distance = diagonal;
      rig.update();
      pack.animateVehicles(1.0);
      if (inked !== null) {
        const lines = inked.outlinesOf("r22");
        expect(
          lines.far.every((g) => !g.visible) && lines.near.every((g) => !g.visible),
          dir + ": the far body without its ink outline",
        ).toBe(true);
      }
    }
    rig.applyPreset("topdown");
    rig.position.set(10, 0, 19);
    rig.distance = 20.0;
    rig.update();
    pack.animateVehicles(1.0);
    expect(pack.nodes.get("r22")?.visible, dir + ": shown up close again").toBe(true);
    // Off the tram, a walker again.
    rig.distance = 90.0;
    rig.update();
    pack.animateVehicles(1.0);
    h.applyChanges(model.apply(projection([atSquare({ doors_open: true })], [rider("r7", EAST, 7)], [person("walker"), person("r22")])), motion);
    expect(pack.nodes.get("r22")?.visible, dir + ": shown once off").toBe(true);
    expect(pack["live"].has("r22"), dir + ": animated again once off").toBe(true);
    expect(
      pack.drawnFor("r22").some((g) => g.castShadow),
      dir + ": casting shadows again",
    ).toBe(true);
    const shoesOff = findChild(pack.nodes.get("r22") as Object3D, "shoes");
    expect(shoesOff === null || shoesOff.visible, dir + ": its shoes back on once off").toBe(true);
    if (far !== null) {
      expect(far.userData.rangeBegin, `${dir}: the far body from ${FAR_M} m again`).toBe(FAR_M);
      // Near parts back, the walkers' distances deciding: from 90 m above
      // the far body, a frame on; from 20 m the near parts.
      pack.process(1.0 / 60.0);
      expect(farWhole() && !nearShown(), `${dir}: a walker again, by its far body from 90 m`).toBe(true);
      if (inked !== null) {
        const lines = inked.outlinesOf("r22");
        expect(lines.far.length > 0 && lines.far.every((g) => g.visible), dir + ": and the far body's own ink line back").toBe(true);
      }
      rig.distance = 20.0;
      rig.update();
      pack.process(1.0 / 60.0);
      expect(nearShown() && !farShown() && !pack.farBodyShown("r22"), dir + ": near parts back, the walkers' distances deciding").toBe(true);
      if (inked !== null) {
        const lines = inked.outlinesOf("r22");
        expect(lines.near.length > 0 && lines.near.every((g) => g.visible) && lines.far.every((g) => !g.visible), dir + ": and the near parts' own ink line back").toBe(true);
      }
    }
    h.applyChanges(model.apply(projection([])), motion);
  }
  expect(farKits, "the kits with a far body").toEqual(["anime_cel", "solarpunk", "neon_noir"]);
});

// The rest of Godot's test above, kept apart: a kit with no far body sheds
// a rider's shoes and backpack (FAR_SHED) once its tram is further off than
// RIDER_FAR_M. Here a rider is drawn as one or two merged meshes, which are
// made again without those parts.
test("riders cast no shadow hold their pose and go far early in every 3d style: a rider's shoes are shed in a far tram", async () => {
  const h = await hostWith();
  const shed: string[] = [];
  for (const dir of h.discover()) {
    const started = withRidersAboard(h, dir);
    if (started === null) {
      continue;
    }
    const { pack, rig } = started;
    rig.applyPreset("diagonal");
    rig.position.set(10, 0, 19);
    rig.update();
    pack.animateVehicles(1.0);
    expect(rig.distance, dir + ": the diagonal view is beyond where riders go far").toBeGreaterThan(RIDER_FAR_M);
    // A kit with a far body shows that instead (the test before this one).
    if (findChild(pack.nodes.get("r22") as Object3D, "far") !== null) {
      continue;
    }
    shed.push(dir);
    const shoes = findChild(pack.nodes.get("r22") as Object3D, "shoes");
    expect(shoes !== null && !shoes.visible, `${dir}: with no far body, its shoes shed from ${rig.distance.toFixed(0)} m`).toBe(true);
  }
  expect(shed, "the kits with no far body").toEqual(["lowpoly_tropical", "voxel"]);
});

// At night the tram's ceiling lights glow at the style's window energy,
// as lit windows do, and light its inside; by day they are out. Its glass
// is see-through, so its riders show.
test("a trams inside is lit at night as windows are", async () => {
  const h = await hostWith();
  for (const dir of h.discover()) {
    const model = new SceneModel();
    const motion = new Motion();
    h.activate(dir, manifest(), model, motion, 0.0);
    const pack = h.pack as Pack3D;
    if (pack.rig === null || pack.lampGrid === null) {
      continue;
    }
    h.applyChanges(model.apply(projection([atSquare()])), motion);
    const tram = pack.vehicleNodes.get(EAST) as Object3D;
    const lights = findChild(tram, "lights") as Object3D;
    expect(lights !== null && isMeshNode(lights), dir + " has ceiling lights").toBe(true);
    const mat = surfacesOf(lights)[0].material as MeshStandardMaterial;
    // The lights inside it are lamps in the pack's grid (Godot's OmniLight3Ds).
    const glows = pack.lamps.filter((lamp) => lamp.of === EAST);
    expect(glows.length, dir + " lights its inside").toBeGreaterThan(0);
    pack.setTimeOfDay(22 * 60);
    const windowEnergy = Number(pack.style.window_energy ?? 2.5);
    expect(Math.abs(mat.emissiveIntensity - windowEnergy), `${dir} glows at the window energy by night: ${mat.emissiveIntensity}`).toBeLessThan(0.001);
    for (const g of glows) {
      expect(pack.lampGrid.energyOf(g.index), dir + " with its inside lit").toBeGreaterThan(0.0);
    }
    pack.setTimeOfDay(12 * 60);
    for (const g of glows) {
      expect(pack.lampGrid.energyOf(g.index), dir + " and dark by day").toBe(0);
    }
    let glass = 0;
    for (const mi of meshNodes(tram)) {
      for (const s of surfacesOf(mi)) {
        const m = s.material;
        if (m instanceof MeshStandardMaterial && m.name.startsWith("glass")) {
          glass += 1;
          expect(m.transparent && m.opacity < 0.6, `${dir} sees through ${nameOf(mi)}'s glass`).toBe(true);
        }
      }
    }
    expect(glass, dir + " has glass").toBeGreaterThan(0);
  }
});

// Not ported: test_pixel_trams_side_by_side_sort_as_units_with_riders_in_their_windows.
// It is the pixel art pack's own, and that pack is not here.
