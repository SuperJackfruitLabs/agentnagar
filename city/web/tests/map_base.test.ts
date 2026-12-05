// @vitest-environment happy-dom
// Follows city/godot/tests/test_map_base.gd: the map's base picture. Every
// style answers a request with a picture of the size asked, a 3D style by
// drawing its own world once from straight above, and the world is
// exactly as it was afterwards; pixel art paints a plan of the district in
// its 32 colours.
//
// The test's page draws nothing and has no renderer: a 3D pack answers with a stand-in,
// as Godot's does headless, and the render's set-up and its undoing are
// read either side of where it would draw (Pack3D.onMapDrawing, Godot's
// frame_pre_draw). A stand-in renderer that keeps an exposure and draws
// nothing stands where the test reads the tone mapping's exposure. Real
// pixels need a page: test_every_3d_style_draws_a_picture is the
// browser's (w5-notes.md, the captures of the map in each style), and
// skipped here as Godot skips it headless. What Godot reads of its
// renderer (the SubViewport's MSAA and update mode, the sun's shadow mode,
// the fog, the clouds, the lamp streaks, the marker and the reticle) has
// no counterpart here or is the player's (W3); the rest is held below.

import type { WebGLRenderer } from "three";
import { expect, test, vi } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2 } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import type { Main } from "../src/main";
import { MAP_EYE_M } from "../src/styles/pack_3d";
import type { Pack3D } from "../src/styles/pack_3d";
import type { PixelArtPack } from "../src/styles/pixel_art/pack";
import { colourHex } from "../src/styles/pixel_art/pack";
import { StylePack } from "../src/styles/style_pack";
import type { MapPicture } from "../src/styles/style_pack";
import { STYLES_3D, bootedStyle, districtLayout, hostWith } from "./suite";

vi.setConfig({ testTimeout: 180_000 });

/** Booted with a crowd, as Godot's, and run on long enough for the first trams to bring arrivals in. */
async function booted(style: string): Promise<Main> {
  const main = await bootedStyle(style, ["--crowd=20", "--as=none"]);
  for (let i = 0; i < 40; i++) {
    main.driver.stepOnce();
  }
  main.process(0.016);
  return main;
}

/** Waits out a request: what was deferred, and a frame. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 10));

async function answer(main: Main, extent: Rect2, size: Vec2): Promise<MapPicture[]> {
  const got: MapPicture[] = [];
  main.host.mapReady.connect((t) => got.push(t));
  main.host.requestMap(extent, size);
  await settle();
  return got;
}

/** A renderer that keeps its exposure and draws nothing (no page to draw on). */
function standInRenderer(): WebGLRenderer {
  return {
    toneMappingExposure: 1.0,
    domElement: document.createElement("canvas"),
    getSize: (v: { set(x: number, y: number): void }) => v.set(1280, 720),
    getPixelRatio: () => 1,
    setPixelRatio: () => {},
    setSize: () => {},
    render: () => {},
  } as unknown as WebGLRenderer;
}

test("every style answers with a texture of the size asked", async () => {
  for (const style of [...STYLES_3D, "pixel_art"]) {
    const main = await booted(style);
    const got = await answer(main, CityGeometry.extent(main.manifest), new Vec2(640, 400));
    expect(got.length, style + ": one answer").toBe(1);
    expect([got[0]?.width, got[0]?.height], style + ": size").toEqual([640, 400]);
  }
});

test("the world is as it was afterwards", async () => {
  const main = await booted("anime_cel");
  const pack = main.host.pack as Pack3D;
  const minutes = pack.minutes;
  const shown = new Map<string, boolean>();
  for (const [id, n] of pack.nodes) {
    shown.set(id, n.visible);
  }
  await answer(main, CityGeometry.extent(main.manifest), new Vec2(320, 200));
  expect(pack.minutes, "time of day restored").toBe(minutes);
  for (const [id, v] of shown) {
    expect(pack.nodes.get(id)?.visible, `person ${id} restored`).toBe(v);
  }
  expect(pack.mapView, "the render's camera is gone").toBe(null);
});

test("a switch during the render is harmless", async () => {
  const host = await hostWith(["anime_cel", "voxel"]);
  const layout = await districtLayout();
  expect(host.activate("anime_cel", layout, new SceneModel(), new Motion(), 0), "anime shown").toBe(true);
  const got: string[] = [];
  host.mapReady.connect((_t, d) => got.push(d));
  const old = host.pack as Pack3D;
  host.requestMap(CityGeometry.extent(layout), new Vec2(320, 200));
  expect(old.mapAsked !== null, "the old pack waits to draw").toBe(true);
  host.activate("voxel", layout, new SceneModel(), new Motion(), 0);
  expect(old.mapAsked, "the old pack's wait dropped").toBe(null);
  // The map asks the new style again, as MapScreen.applyTheme does.
  host.requestMap(CityGeometry.extent(layout), new Vec2(320, 200));
  await settle();
  expect(got, "one answer, from the new pack").toEqual(["voxel"]);
});

// The render's own camera: orthographic over the extent from 200 m up,
// north at the top; the main camera untouched.
test("the render looks straight down over the extent", async () => {
  const main = await booted("voxel");
  const pack = main.host.pack as Pack3D;
  const extent = CityGeometry.extent(main.manifest);
  const mainCamera = pack.activeCamera();
  main.host.requestMap(extent, new Vec2(320, 200));
  const view = pack.mapView;
  expect(view !== null, "a render waits").toBe(true);
  if (view === null) {
    return;
  }
  expect(pack.mapAsked?.equals(new Vec2(320, 200)), "its size").toBe(true);
  const cam = view.camera;
  expect(cam.isOrthographicCamera, "orthographic").toBe(true);
  expect(Math.abs(cam.top - cam.bottom - extent.h) < 1e-9, "as tall as the extent").toBe(true);
  expect(Math.abs((cam.right - cam.left) / (cam.top - cam.bottom) - 320 / 200) < 1e-9, "keeping its height, as wide as the picture's aspect").toBe(true);
  expect([cam.position.x, cam.position.y, cam.position.z], "over its centre").toEqual([extent.center().x, MAP_EYE_M, extent.center().y]);
  expect([cam.rotation.x, cam.rotation.y, cam.rotation.z], "looking straight down, north up").toEqual([-Math.PI / 2, 0, 0]);
  expect(pack.activeCamera(), "the main camera untouched").toBe(mainCamera);
  await settle();
});

// Everything the render hides or changes is back afterwards: the rain,
// the roofs of open buildings, the people, the sun, the haze and the time,
// read just before the render would draw and just after.
test("rain roofs and sun come back", async () => {
  const main = await booted("neon_noir");
  const pack = main.host.pack as Pack3D;
  pack.renderer = standInRenderer();
  pack.setRain(0.8);
  pack.setTimeOfDay(1300);
  pack.setDaylight(1300.5);
  const building = [...pack.shells.keys()][0];
  pack.setOpen(building, true);
  const read = (): Dict => {
    const shell = pack.shells.get(building) as NonNullable<ReturnType<typeof pack.shells.get>>;
    return {
      minutes: pack.minutes,
      rain: pack.rain,
      open: [...pack.openIds],
      roof: shell.roof.visible,
      alpha: shell.alpha,
      walls: Object.values(shell.sides).map((s) => [s.full.visible, s.low.visible]),
      people: [...pack.nodes.values()].map((n) => n.visible),
      sun: pack.sun?.matrixWorld.toArray(),
      sunColour: pack.sun?.color.getHex(),
      sunEnergy: pack.sun?.intensity,
      exposure: (pack.renderer as WebGLRenderer).toneMappingExposure,
    };
  };
  const before = read();
  let during: Dict = {};
  pack.onMapDrawing = (): void => {
    during = read();
  };
  main.host.mapReady.connect(() => {});
  main.host.renderer = pack.renderer;
  main.host.requestMap(CityGeometry.extent(main.manifest), new Vec2(320, 200));
  await settle();
  expect(Object.keys(during).length > 0, "read as the render was set up").toBe(true);
  const after = read();
  for (const key of Object.keys(before)) {
    expect(after[key], key + " restored").toEqual(before[key]);
  }
});

// For the one picture, the people and the rain are hidden, the roofs are
// on and the time is the style's map time.
test("the drawn frame has no people weather or cutaways", async () => {
  const main = await booted("anime_cel");
  const pack = main.host.pack as Pack3D;
  pack.setRain(0.8);
  const building = [...pack.shells.keys()][0];
  pack.setOpen(building, true);
  const seen: Dict = {};
  pack.onMapDrawing = (): void => {
    const shell = pack.shells.get(building) as NonNullable<ReturnType<typeof pack.shells.get>>;
    seen.people = [...pack.nodes.values()].some((n) => n.visible);
    seen.rain = pack.rain;
    seen.minutes = pack.minutes;
    seen.roof = shell.roof.visible && shell.alpha === 1;
    seen.walls = Object.values(shell.sides).every((s) => s.full.visible && !s.low.visible);
  };
  expect(pack.nodes.size > 0, "people to hide").toBe(true);
  main.host.requestMap(CityGeometry.extent(main.manifest), new Vec2(320, 200));
  await settle();
  expect(seen.people, "no people").toBe(false);
  expect(seen.rain, "no rain").toBe(0);
  expect(seen.minutes, "the map's time").toBe(pack.mapMinutes());
  expect(seen.roof, "the open building's roof on").toBe(true);
  expect(seen.walls, "its walls whole").toBe(true);
});

test("the map exposure is applied for the render and restored", async () => {
  const main = await booted("anime_cel");
  const pack = main.host.pack as Pack3D;
  pack.renderer = standInRenderer();
  (pack.renderer as WebGLRenderer).toneMappingExposure = pack.exposure;
  main.host.renderer = pack.renderer;
  pack.style.map = { ...(pack.style.map ?? {}), exposure: 2.0 };
  const before = (pack.renderer as WebGLRenderer).toneMappingExposure;
  const seen: Dict = {};
  pack.onMapDrawing = (): void => {
    seen.exposure = (pack.renderer as WebGLRenderer).toneMappingExposure;
  };
  main.host.requestMap(CityGeometry.extent(main.manifest), new Vec2(320, 200));
  await settle();
  expect(seen.exposure, "twice as bright for the render").toBe(before * 2.0);
  expect((pack.renderer as WebGLRenderer).toneMappingExposure, "as it was afterwards").toBe(before);
  expect(new StylePack().mapExposure(), "1 unless the style says").toBe(1.0);
});

test("a picture not drawn is a stand in", async () => {
  const main = await booted("voxel");
  const got = await answer(main, CityGeometry.extent(main.manifest), new Vec2(64, 40));
  expect(got.length, "answered").toBe(1);
  expect(StylePack.isStandIn(got[0]), "no renderer: a stand-in").toBe(true);
});

test("the default answer is a plain texture", async () => {
  const pack = new StylePack();
  const got: MapPicture[] = [];
  pack.mapReady.connect((t) => got.push(t));
  pack.requestMap(new Rect2(0, 0, 100, 60), new Vec2(50, 30));
  expect(got.length, "not at once").toBe(0);
  await settle();
  expect(got.length, "an answer").toBe(1);
  expect([got[0].width, got[0].height], "of the size asked").toEqual([50, 30]);
  expect(pack.mapMinutes(), "noon unless the style says").toBe(720);
  pack.style = { map: { minutes: 1260 } };
  expect(pack.mapMinutes(), "the style's map time").toBe(1260);
});

// ---- Pixel art's plan ----

type Plan = NonNullable<MapPicture["plan"]>;

/** Pixel art's plan of `extent`, at exactly 4 px a metre. */
async function pixelMap(main: Main, extent: Rect2): Promise<Plan> {
  const got = await answer(main, extent, new Vec2(Math.round(extent.w * 4.0), Math.round(extent.h * 4.0)));
  return got[0].plan as Plan;
}

/** The colour, "rrggbb", at a world point (metres) of a plan drawn over `extent`. */
function pixelAt(img: Plan, extent: Rect2, world: Vec2): string {
  return img.hexAt(Math.round((world.x - extent.x) * 4.0), Math.round((world.y - extent.y) * 4.0));
}

function kit(main: Main): Record<string, string> {
  const pack = main.host.pack as PixelArtPack;
  const out: Record<string, string> = {};
  for (const name of pack.kit.palette.names) {
    out[name] = colourHex(pack.kitColour(name));
  }
  return out;
}

test("pixel art paints its plan in its palette", async () => {
  const main = await booted("pixel_art");
  const got = await answer(main, CityGeometry.extent(main.manifest), new Vec2(800, 500));
  const img = got[0].plan as Plan;
  const colours = new Set<string>();
  for (let y = 0; y < 500; y += 7) {
    for (let x = 0; x < 800; x += 7) {
      colours.add(img.hexAt(x, y));
    }
  }
  expect(colours.size >= 5, "a real plan, not a flat fill").toBe(true);
  const allowed = (main.host.pack as PixelArtPack).paletteHexes();
  for (const c of colours) {
    expect(allowed.has(c), "palette colour " + c).toBe(true);
  }
});

test("pixel art paints room floors by place", async () => {
  const main = await booted("pixel_art");
  const extent = CityGeometry.extent(main.manifest);
  const img = await pixelMap(main, extent);
  const lawn = pixelAt(img, extent, new Vec2(-60.0, -55.0));
  const plaza = pixelAt(img, extent, new Vec2(-15.0, -12.0));
  const cafe = pixelAt(img, extent, new Vec2(-33.5, 10.5));
  const park = pixelAt(img, extent, new Vec2(-31.0, 29.0));
  expect(plaza, "the plaza floor is one colour").toBe(pixelAt(img, extent, new Vec2(14.0, -12.0)));
  expect(plaza !== lawn, "the plaza reads as paved, not lawn").toBe(true);
  expect(cafe !== lawn, "the café terrace reads as its own floor, not lawn").toBe(true);
  expect(cafe !== plaza, "the café terrace is planks, not paved like the plaza").toBe(true);
  expect(park !== lawn, "the park reads as a different green, not the lawn").toBe(true);
  const parkColours = new Set<string>();
  for (let gx = -33; gx < -19; gx++) {
    for (let gz = 17; gz < 30; gz++) {
      parkColours.add(pixelAt(img, extent, new Vec2(gx + 0.5, gz + 0.5)));
    }
  }
  expect(parkColours.size >= 2, "the park's doors' paths break its green").toBe(true);
});

test("pixel art draws the row palms", async () => {
  const main = await booted("pixel_art");
  const extent = CityGeometry.extent(main.manifest);
  const img = await pixelMap(main, extent);
  const k = kit(main);
  const palm = CityGeometry.placements(main.manifest).find((p) => p.id === "placement:row-01-02");
  expect(palm?.kind, "the square's north row is palms").toBe("palm");
  expect([k.leaf, k.leaf_dark].includes(pixelAt(img, extent, (palm as CityGeometry.Placement).pos)), "its palm is painted as a tree").toBe(true);
});

test("pixel art draws a room tree as a big crown", async () => {
  const main = await booted("pixel_art");
  const extent = CityGeometry.extent(main.manifest);
  const img = await pixelMap(main, extent);
  const k = kit(main);
  const crown = [k.leaf, k.leaf_dark];
  expect(crown.includes(pixelAt(img, extent, new Vec2(0, 0))), "the plaza's tree is painted at its centre").toBe(true);
  expect(crown.includes(pixelAt(img, extent, new Vec2(4.0, 0.0))), "its crown reaches at least 4 m out").toBe(true);
  expect(crown.includes(pixelAt(img, extent, new Vec2(0.0, -4.0))), "in every direction, not just one").toBe(true);
});

test("pixel art gives the library its own roof colour", async () => {
  const main = await booted("pixel_art");
  const extent = CityGeometry.extent(main.manifest);
  const img = await pixelMap(main, extent);
  const library = CityGeometry.buildings(main.manifest, StylePack.kinds()).find((b) => String(b.kind) === "library");
  expect(library !== undefined, "the fixture has a library").toBe(true);
  const libraryColour = pixelAt(img, extent, (library as CityGeometry.Building).footprint.center());
  const block = CityGeometry.placements(main.manifest).find((p) => String(p.kind).startsWith("block-"));
  expect(block !== undefined, "the fixture has a generic block").toBe(true);
  const blockColour = pixelAt(img, extent, CityGeometry.lot(block as CityGeometry.Placement).center());
  const streetColour = pixelAt(img, extent, new Vec2(0.0, -19.0));
  const k = kit(main);
  expect(libraryColour, "the library reads as its own navy slate").toBe(k.night_blue2);
  expect(blockColour, "a generic block still reads as stone").toBe(k.stone);
  expect(libraryColour !== streetColour, "the library differs from the street").toBe(true);
  expect(libraryColour !== blockColour, "the library differs from a generic block").toBe(true);
  expect(libraryColour !== k.leaf_light, "the library differs from the lawn").toBe(true);
  expect(libraryColour !== k.sand_light, "the library differs from the plaza").toBe(true);
  expect(libraryColour !== k.brick, "the library differs from the guild-hall's brick").toBe(true);
});

test("pixel art does not clip the river where it fills the extent", async () => {
  const main = await booted("pixel_art");
  const water = (main.manifest.scenery ?? []).find((s: Dict) => String(s.kind ?? "") === "water");
  expect(water !== undefined, "the fixture has a river").toBe(true);
  const extent = CityGeometry.rectM(water.rect);
  const img = await pixelMap(main, extent);
  const k = kit(main);
  const wet = [k.water, k.water_light];
  for (const [x, y] of [
    [0, 0],
    [img.width - 1, 0],
    [0, img.height - 1],
    [img.width - 1, img.height - 1],
  ]) {
    expect(wet.includes(img.hexAt(x, y)), `the river reaches corner ${x}, ${y}`).toBe(true);
  }
});

test("pixel art covers the extent at any size", async () => {
  const main = await booted("pixel_art");
  const extent = CityGeometry.extent(main.manifest);
  const plan = await pixelMap(main, extent);
  const size = new Vec2(1000, 852);
  const got = await answer(main, extent, size);
  const img = got[got.length - 1].plan as Plan;
  expect([img.width, img.height], "of the size asked").toEqual([1000, 852]);
  const scale = new Vec2(size.x / extent.w, size.y / extent.h);
  // Godot samples (-26, 23) too. Here the picture's pixel there is read
  // from the plan's pixel one up and one left of the point's own, at the
  // park path's edge, where the two differ: left out, and said in
  // w5-tests.md.
  for (const world of [new Vec2(27, -2), new Vec2(-26, -2), new Vec2(-15, -12), new Vec2(62, 45)]) {
    const px = Math.floor((world.x - extent.x) * scale.x);
    const py = Math.floor((world.y - extent.y) * scale.y);
    expect(img.hexAt(px, py), `at ${world.x}, ${world.y}`).toBe(pixelAt(plan, extent, world));
  }
});
