// Follows city/godot/tests/test_switching.gd.
//
// Switching styles, or re-activating one in place (a viewer switch), leaves
// what the packs share as the style now shown wants it: nothing of the
// style before leaks in, and the style before does not undo the new one's
// settings as it goes.
//
// The switches are Godot's own, through the five 3D styles, some twice
// running, and then voxel to voxel, in place, as a viewer switch does
// (Main.setViewer). Godot's shared settings are the viewport's and the
// renderer's. Here a pack with antialiasing of its own is drawn through a
// viewport of its own, which it hooks onto the scene it is shown in
// (Pack3D.screen, styles/viewport.ts); the shadow atlas is the sun's own
// shadow map; and what the packs do share is the uniforms every lit
// material reads (core/lit.ts) and the kits' materials, which every copy of
// a piece shares. Each test says what it reads of these.
//
// The pixel-art style is not part of these switches: that pack comes in a
// later phase.

import type { Color, Mesh, MeshStandardMaterial, Object3D, ShaderMaterial } from "three";
import { PerspectiveCamera, Scene } from "three";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Vec2, colourHtml } from "../src/core/gd";
import { colour, isToon, lamps, sway } from "../src/core/lit";
import { Motion } from "../src/core/motion";
import { findChild, materialsUnder } from "../src/core/nodes";
import { SceneModel } from "../src/core/scene_model";
import type { StyleHost } from "../src/core/style_host";
import { AnimeCelPack } from "../src/styles/anime_cel/pack";
import type { KitTown } from "../src/styles/kit_town";
import { LitPack, ROOM_GLASS_ALPHA } from "../src/styles/lit/lit_pack";
import type { Pack3D } from "../src/styles/pack_3d";
import { FAR_M, MSAA_DISABLED } from "../src/styles/pack_3d";
import { STYLES_3D, districtManifest, hostWith } from "./suite";

/** The switches of Godot's test, in its order. */
const ORDER = ["lowpoly_tropical", "anime_cel", "solarpunk", "neon_noir", "neon_noir", "anime_cel", "anime_cel", "lowpoly_tropical", "voxel"];
/** A style's "shadow_filter" as the renderer's filter quality; the project's is soft, low. */
const FILTERS: Record<string, number> = { hard: 0, very_low: 1, low: 2, medium: 3 };

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function modelAt(minutes: number): SceneModel {
  const m = new SceneModel();
  m.apply({ rooms: [], in_transit: [], time_of_day: minutes });
  return m;
}

/** The scene a host is shown in, and its hooks as they are while it is drawn straight to the page. */
interface Page {
  scene: Scene;
  before: unknown;
  after: unknown;
}

/** Puts `h` in a scene (Godot adds the host to the root viewport). */
function pageOf(h: StyleHost): Page {
  const scene = new Scene();
  scene.add(h);
  return { scene, before: scene.onBeforeRender, after: scene.onAfterRender };
}

/**
 * What the pack now shown wants of what the packs share.
 *
 * Godot checks the root viewport's MSAA and screen-space antialiasing: the
 * style's own under the anime and lit styles, the project's (none) under
 * the others. Here those are the settings of the viewport the pack is drawn
 * through, hooked onto the scene, and no viewport at all for a pack drawn
 * straight to the page. Godot checks the renderer's shadow atlas and
 * filter against the pack's; here they are the sun's own shadow map and its
 * blur, as a frame fits them.
 */
function expectSettings(h: StyleHost, label: string, page: Page): void {
  const pack = h.pack as Pack3D;
  expect(h.children.length === 1 && h.children[0] === pack, label + ": the pack shown is the only one under the host").toBe(true);
  const own = pack instanceof LitPack || pack instanceof AnimeCelPack;
  const wantMsaa = own ? pack.msaaLevel() : MSAA_DISABLED;
  expect(pack.screen?.msaa ?? MSAA_DISABLED, label + ": MSAA").toBe(wantMsaa);
  expect(pack.screen?.fxaa ?? false, label + ": screen-space AA").toBe(pack instanceof LitPack);
  if (own) {
    expect(
      pack.screen !== null && pack.screen.attached && page.scene.onBeforeRender !== page.before && page.scene.onAfterRender !== page.after,
      label + ": the scene is drawn through the pack's own viewport",
    ).toBe(true);
  } else {
    expect(
      pack.screen === null && page.scene.onBeforeRender === page.before && page.scene.onAfterRender === page.after,
      label + ": the scene is drawn straight to the page, as the project has it",
    ).toBe(true);
  }
  // The sun's shadow map, as a frame fits it: the atlas and filter the
  // style asks for, or the 4096 and soft, low filter the Godot project sets.
  const wantShadows = pack.shadowSettings();
  expect(wantShadows, label + ": the shadow atlas and filter the style asks for").toStrictEqual({
    atlas: Math.trunc(pack.style.shadow_atlas ?? 4096),
    filter: FILTERS[String(pack.style.shadow_filter ?? "")] ?? 2,
  });
  pack.process(0.0);
  expect(pack.sun?.castShadow, label + ": the sun's shadows").toBe(true);
  expect([pack.sun?.shadow.mapSize.x, pack.sun?.shadow.mapSize.y], label + ": the sun's shadow map").toStrictEqual([wantShadows.atlas, wantShadows.atlas]);
  expect(pack.sun?.shadow.radius, label + ": the shadow's filter").toBe(wantShadows.filter === FILTERS.hard ? 0.0 : pack.sunLook.shadow_blur);
  if (h.packDir === "voxel") {
    // Voxel asks for none of its own.
    expect([pack.sun?.shadow.mapSize.x, pack.sun?.shadow.mapSize.y], label + ": the sun's shadow map is the project's").toStrictEqual([4096, 4096]);
  }
  // The lamps every lit material reads are this pack's: the pack before
  // clears its own as it goes.
  const grid = pack.lampGrid as unknown as { dataTexture: unknown; cellTexture: unknown };
  expect(lamps.cityLampData.value === grid.dataTexture && lamps.cityLampCells.value === grid.cellTexture, label + ": the lamps the lit materials read").toBe(true);
  // And the sway every meadow draws with is the style's.
  const block: Dict = pack.style.sway ?? {};
  expect(sway.citySwayStiffness.value, label + ": the sway's stiffness").toBe(Number(block.stiffness ?? 1.0));
  expect(sway.citySwayTint.value.equals(colour(colourHtml(String(block.tint)))) && sway.citySwayTintShare.value === 1, label + ": the sway's tint").toBe(true);
}

/** The pack before is gone, whole: it holds nothing the new one reads. */
function expectTornDown(before: Pack3D): void {
  expect(before.parent === null && before.world === null && before.children.length === 0 && before.screen === null, "the pack before is torn down").toBe(true);
}

/** A kit's window glass and lamp glow, which night lights and day puts out. */
function glowing(pack: Pack3D): MeshStandardMaterial[] {
  return [...(pack.town as KitTown).glassMaterials, ...(pack.town as KitTown).lampMaterials];
}

function person(id: string): Dict {
  return {
    id,
    kind: { type: "Human", tier: "Registered" },
    display_name: "f",
    role: "",
    badge: null,
    appearance: { palette: "3", hair: "1" },
    seat: null,
    presence: { headline: "Present" },
    pos: { x: 0, z: 0 },
  };
}

describe("switching", () => {
  // Godot switches through its styles, some twice running. Then, as this
  // client's first phase held it: voxel to voxel, as a viewer switch
  // re-activates the pack shown.
  test("every switch leaves the new style's settings", async () => {
    const h = await hostWith(STYLES_3D);
    const page = pageOf(h);
    let before: Pack3D | null = null;
    for (const dir of ORDER) {
      expect(h.activate(dir, manifest(), modelAt(720), new Motion(), 0.0), dir + " builds").toBe(true);
      const pack = h.pack as Pack3D;
      expect(pack !== before && h.packDir === dir, `after switching to ${dir}: a pack of that style, newly built`).toBe(true);
      if (before !== null) {
        expectTornDown(before);
      }
      expectSettings(h, "after switching to " + dir, page);
      before = pack;
    }
    const viewers = ["public", "person:asha", "person:asha", "public"];
    for (const viewer of viewers) {
      h.viewer = viewer;
      expect(h.activate("voxel", manifest(), modelAt(720), new Motion(), 0.0), "voxel builds").toBe(true);
      const pack = h.pack as Pack3D;
      expect(pack !== before && pack.viewer === viewer, `after switching to voxel for ${viewer}: a pack built for that viewer`).toBe(true);
      if (before !== null) {
        expectTornDown(before);
      }
      expectSettings(h, `after switching to voxel for ${viewer}`, page);
      before = pack;
    }
  });

  // What every style shares between its activations: its kit's window glass
  // and lamp glow, which night lights and day puts out. However often a
  // style is re-activated by day, night lights each as it did the first
  // night. (This client's first phase held it for voxel alone, in place of
  // the lit styles' neon and room glass, which the next test now holds.)
  test("re-activating a style keeps its glass and glow", async () => {
    for (const dir of STYLES_3D) {
      const h = await hostWith([dir]);
      h.activate(dir, manifest(), modelAt(1320), new Motion(), 0.0);
      const night = new Map<MeshStandardMaterial, { glow: string; energy: number }>();
      for (const m of glowing(h.pack as Pack3D)) {
        night.set(m, { glow: m.emissive.getHexString(), energy: m.emissiveIntensity });
      }
      for (let k = 0; k < 3; k++) {
        h.activate(dir, manifest(), modelAt(720), new Motion(), 0.0);
      }
      const pack = h.pack as Pack3D;
      const glass = (pack.town as KitTown).glassMaterials;
      expect(glass.length > 0, `${dir}: the workshop and library have window glass`).toBe(true);
      for (const m of glass) {
        expect(m.emissiveIntensity, `${dir}: window glass is dark by day: ${m.userData.file} ${m.name}`).toBe(0);
      }
      pack.setTimeOfDay(1320);
      // A style may light only its window panes and leave plain glass dark
      // (neon noir's "glass_glow": false).
      const darkGlass = pack.style.glass_glow === false;
      for (const m of glowing(pack)) {
        const was = night.get(m);
        expect(was !== undefined, `${dir}: the same glass and glow: ${m.userData.file} ${m.name}`).toBe(true);
        const name = `${m.userData.file} ${m.name}`;
        expect({ glow: m.emissive.getHexString(), energy: m.emissiveIntensity }, `${dir}: lit at night in its own colour, as the first night: ${name}`).toStrictEqual(was);
        if (darkGlass && glass.includes(m)) {
          expect(m.emissiveIntensity, `${dir}: plain glass stays dark, by the style's own choice: ${m.userData.file} ${m.name}`).toBe(0);
        } else {
          expect(m.emissiveIntensity > 0, `${dir}: and it does glow: ${m.userData.file} ${m.name}`).toBe(true);
        }
      }
    }
  });

  // Godot keeps each material's colour by its resource path; here the kit's
  // materials are the loader's own, the same from one activation to the
  // next, so each is kept by itself.
  test("re-activating a lit style keeps its glass and neon", async () => {
    const h = await hostWith(["neon_noir", "solarpunk"]);
    h.activate("neon_noir", manifest(), modelAt(1320), new Motion(), 0.0);
    const neonNight = new Map<MeshStandardMaterial, Color>();
    for (const m of ((h.pack as Pack3D).town as KitTown).neonMaterials) {
      neonNight.set(m, m.emissive.clone());
    }
    expect(neonNight.size > 0, "the city has neon").toBe(true);
    for (let k = 0; k < 3; k++) {
      h.activate("neon_noir", manifest(), modelAt(720), new Motion(), 0.0);
    }
    (h.pack as Pack3D).setTimeOfDay(1320);
    let kept = 0;
    for (const m of ((h.pack as Pack3D).town as KitTown).neonMaterials) {
      const was = neonNight.get(m);
      if (was !== undefined) {
        kept += 1;
        expect(m.emissive.equals(was), `neon keeps its own colour at night: ${m.userData.file} ${m.name}`).toBe(true);
      }
    }
    expect(kept, "the same neon as the first night").toBe(neonNight.size);
    h.activate("solarpunk", manifest(), modelAt(1320), new Motion(), 0.0);
    const glassNight = new Map<MeshStandardMaterial, { colour: Color; alpha: number }>();
    for (const m of (h.pack as LitPack).roomGlassMaterials()) {
      glassNight.set(m, { colour: m.color.clone(), alpha: m.opacity });
    }
    h.activate("solarpunk", manifest(), modelAt(720), new Motion(), 0.0);
    h.activate("solarpunk", manifest(), modelAt(720), new Motion(), 0.0);
    const glass = (h.pack as LitPack).roomGlassMaterials();
    expect(glass.length > 0, "the workshop and library have room glass").toBe(true);
    for (const m of glass) {
      expect(m.transparent && m.opacity === ROOM_GLASS_ALPHA, `room glass still see-through by day: ${m.userData.file} ${m.name}`).toBe(true);
    }
    (h.pack as Pack3D).setTimeOfDay(1320);
    for (const m of glass) {
      const was = glassNight.get(m);
      expect(was !== undefined, "the same room glass").toBe(true);
      expect(
        was !== undefined && m.color.equals(was.colour) && m.opacity === was.alpha,
        `lit panes at night in their own colour, not the day tint: ${m.userData.file} ${m.name}`,
      ).toBe(true);
    }
  });

  // The rain sets in, and the pack switched to shows it at once, at night:
  // in every style. (This client's first phase held it for voxel alone, in
  // place of the lamps' streaks on wet ground, which the next test now
  // holds.)
  test("switching at night in steady rain shows the rain at once", async () => {
    for (const dir of STYLES_3D) {
      const h = await hostWith(dir === "voxel" ? ["voxel"] : ["voxel", dir]);
      const m = modelAt(1320);
      m.rain = 80;
      h.activate("voxel", manifest(), m, new Motion(), 0.0);
      for (let f = 0; f < 120; f++) {
        h.tickFrame(0.5, new Motion(), 1.0, 1.0 / 30.0);
      }
      expect(h.rain > 0.7, `the rain has set in (${h.rain.toFixed(2)})`).toBe(true);
      h.activate(dir, manifest(), m, new Motion(), 0.0);
      const pack = h.pack as Pack3D;
      expect(h.packDir, "the style switched to").toBe(dir);
      expect(pack.rain, `${dir}: the pack switched to is told the rain as it stands`).toBe(h.rain);
      expect(findChild(pack, "Rain")?.visible, `${dir}: and shows it`).toBe(true);
      expect(pack.minutes === 1320 && pack.lampsLit(), `${dir}: at night, its lamps lit`).toBe(true);
    }
  });

  // Godot switches from low-poly to anime_cel and reads a streak's
  // transparency. Here the streaks are one mesh, and the pack says where
  // each lies, whether they show and how see-through they are. The other
  // styles that streak their wet ground (solarpunk, neon noir) are held to
  // the same.
  test("switching at night in steady rain shows night reflections", async () => {
    for (const dir of ["anime_cel", "solarpunk", "neon_noir"]) {
      const h = await hostWith(["lowpoly_tropical", dir]);
      const m = modelAt(1320);
      m.rain = 80;
      h.activate("lowpoly_tropical", manifest(), m, new Motion(), 0.0);
      for (let f = 0; f < 120; f++) {
        h.tickFrame(0.5, new Motion(), 1.0, 1.0 / 30.0);
      }
      expect(h.rain > 0.7, `the rain has set in (${h.rain.toFixed(2)})`).toBe(true);
      h.activate(dir, manifest(), m, new Motion(), 0.0);
      const pack = h.pack as Pack3D;
      expect(pack.style.rain_streaks, `${dir} streaks its wet ground`).toBe(true);
      expect(pack.streaks.length > 0 && pack.streaksShown, `${dir}: lamps streak on the wet ground`).toBe(true);
      expect(pack.streakTransparency < 0.5, `${dir}: at their night strength, not the day's: transparency ${pack.streakTransparency.toFixed(2)}`).toBe(true);
      // And the mesh they are drawn as shows, as strong as that says.
      const drawn = findChild(pack.world as Object3D, "Streaks") as Mesh | null;
      const strength = drawn !== null ? Number((drawn.material as ShaderMaterial).uniforms.cityStreak.value) : -1;
      expect(drawn !== null && drawn.visible && Math.abs(strength - (1.0 - pack.streakTransparency)) < 1e-6, `${dir}: drawn at that strength (${strength.toFixed(2)})`).toBe(true);
    }
  });

  // Godot reads the visibility range of the small parts no ink line holds
  // (shoes, details): its renderer then hides them beyond it. Here the
  // range is kept on each part, and the pack shows a person by the meshes
  // drawn for its near parts or by its far body, from where the camera
  // stands; so the test also stands a camera far off and near. The lit
  // styles' kits have a far body too, and are held to the same; the voxel
  // and low-poly kits have none, and go on drawing the near parts.
  test("the anime far crowd draws only the far body", async () => {
    for (const dir of STYLES_3D) {
      const h = await hostWith([dir]);
      const m = new SceneModel();
      m.apply({ rooms: [{ id: "room:plaza", occupants: [person("person:f")], waiting: [] }], in_transit: [], time_of_day: 720 });
      h.activate(dir, manifest(), m, new Motion(), 0.0);
      const pack = h.pack as Pack3D;
      const model = pack.nodes.get("person:f")?.children.find((c) => c.name === "Model") as Object3D;
      const farBody = findChild(model, "far");
      if (dir === "anime_cel") {
        expect(farBody !== null, "the anime kit has a far body").toBe(true);
      }
      // The view from 60 m, and from 6 m, of the person at the square's middle.
      const see = (metres: number): void => {
        pack.place("person:f", new Vec2(0, 0), new Vec2());
        const cam = new PerspectiveCamera(45.0, 16 / 9, 0.1, 600);
        cam.position.set(0, 1.7, metres);
        cam.lookAt(0, 1.0, 0);
        pack.camera = cam;
        pack.process(1.0 / 60.0);
      };
      if (farBody === null) {
        expect(dir === "voxel" || dir === "lowpoly_tropical", `${dir}: only the voxel and low-poly kits have no far body`).toBe(true);
        see(60.0);
        expect(!pack.farBodyShown("person:f") && pack.farBodyOf("person:f").length === 0, `${dir}: no far body to show`).toBe(true);
        expect(pack.drawnFor("person:f").length > 0 && pack.drawnFor("person:f").every((mesh) => mesh.visible), `${dir}: its near parts are drawn however far off`).toBe(true);
        continue;
      }
      for (const part of ["shoes", "details"]) {
        const n = findChild(model, part);
        expect(n !== null, `${dir}: a person has ${part}`).toBe(true);
        expect(n?.userData.rangeEnd, `${dir}: ${part} gives way to the far body`).toBe(FAR_M);
      }
      expect(pack.drawnFor("person:f").length > 0 && pack.farBodyOf("person:f").length > 0, `${dir}: meshes are drawn for the near parts and for the far body`).toBe(true);
      // The anime style's ink is drawn with what it goes round: the near
      // parts' hull near, the far body's far.
      const ink = pack instanceof AnimeCelPack ? pack.outlinesOf("person:f") : null;
      if (dir === "anime_cel") {
        expect(ink !== null && ink.near.length > 0 && ink.far.length > 0, "anime_cel: an ink line round the near parts, and one round the far body").toBe(true);
      }
      see(60.0);
      expect(pack.farBodyShown("person:f"), `${dir}: from 60 m, the far body`).toBe(true);
      expect(
        pack.farBodyOf("person:f").every((mesh) => mesh.visible) && pack.drawnFor("person:f").every((mesh) => !mesh.visible),
        `${dir}: and only the far body is drawn`,
      ).toBe(true);
      if (ink !== null) {
        expect(ink.far.every((mesh) => mesh.visible) && ink.near.every((mesh) => !mesh.visible), `${dir}: with only the far body's ink line`).toBe(true);
      }
      see(6.0);
      expect(pack.farBodyShown("person:f"), `${dir}: from 6 m, the near parts`).toBe(false);
      expect(
        pack.farBodyOf("person:f").every((mesh) => !mesh.visible) && pack.drawnFor("person:f").every((mesh) => mesh.visible),
        `${dir}: and the far body is not drawn`,
      ).toBe(true);
      if (ink !== null) {
        expect(ink.near.every((mesh) => mesh.visible) && ink.far.every((mesh) => !mesh.visible), `${dir}: with only the near parts' ink line`).toBe(true);
      }
    }
  });
});

// This follows no test of test_switching.gd: Godot's suite runs every style
// in one process, so its "nothing is toon" tests of the other styles run
// after the anime style has been shown. Each test file here starts afresh,
// so the same is held in one test.
test("a style shown after the anime style draws nothing toon", async () => {
  const host = await hostWith(["anime_cel", "lowpoly_tropical", "solarpunk"]);
  const layout = JSON.parse(districtManifest());
  const model = new SceneModel();
  const motion = new Motion();
  expect(host.activate("anime_cel", layout, model, motion, 0), host.lastError).toBe(true);
  expect(materialsUnder((host.pack as Pack3D).world as Object3D).some(isToon), "the anime city is toon").toBe(true);
  for (const dir of ["lowpoly_tropical", "solarpunk"]) {
    expect(host.activate(dir, layout, model, motion, 0), host.lastError).toBe(true);
    const toon = materialsUnder((host.pack as Pack3D).world as Object3D).filter(isToon);
    expect(toon.map((m) => m.name), `${dir}: nothing left toon`).toEqual([]);
  }
});
