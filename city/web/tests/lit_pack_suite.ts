// Follows city/godot/tests/lit_pack_suite.gd.
//
// What every lit style (09 Solarpunk, 10 Neon noir) must do, run against
// each pack by its own test file: lit, not toon; robot agents whose eyes
// glow; City Agent A1 by id; semi-real faces; glass alight at night; rain
// that wets the ground and opens umbrellas outdoors only; and a viewport
// and environment left as found when the style is switched away.
//
// Godot's suite is a class the two packs' test files extend. Here it is a
// function each calls with its pack's folder (`litPackSuite`), which adds
// these tests to that file, beside the pack's own.
//
// Where this client keeps something another way than Godot does, the test
// that reads it says how it is asked here: a face or a pair of eyes has a
// material of its own over the pack's one atlas (`userData.face`,
// `userData.eyes`), a visibility range is kept on the node
// (`userData.rangeEnd`, `rangeBegin`), a painted part is marked
// `userData.override`, and a pack with antialiasing of its own is drawn
// through its own viewport (Pack3D.screen).

import { AdditiveBlending, MeshStandardMaterial, Scene, ShaderMaterial, Vector4 } from "three";
import type { Color, Object3D } from "three";
import { expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { colourHtml, colourToHtml } from "../src/core/gd";
import { isToon } from "../src/core/lit";
import { Motion } from "../src/core/motion";
import { findChild, surfacesOf } from "../src/core/nodes";
import { SceneModel } from "../src/core/scene_model";
import type { StyleHost } from "../src/core/style_host";
import * as Toon from "../src/styles/anime_cel/toon";
import type { KitTown } from "../src/styles/kit_town";
import { ROUGHNESS, litFaceMaterial } from "../src/styles/lit/face";
import * as LitFace from "../src/styles/lit/lit_face";
import type { LitPack } from "../src/styles/lit/lit_pack";
import { EYES_ATLAS, FACE_ATLAS } from "../src/styles/lit/lit_pack";
import { eyesMaterial } from "../src/styles/lit/robot_eyes";
import type { Pack3D } from "../src/styles/pack_3d";
import { FAR_M } from "../src/styles/pack_3d";
import { assetsOf, districtManifest, hostWith } from "./suite";

export function manifest(): Dict {
  return JSON.parse(districtManifest());
}

export function person(id: string, kind: Dict, x: number, z: number, palette = "3"): Dict {
  return {
    id,
    kind,
    display_name: id,
    role: "",
    badge: null,
    appearance: { palette, hair: "2" },
    seat: null,
    presence: { headline: "Present" },
    pos: { x, z },
  };
}

export function modelWith(views: readonly Dict[], minutes = 720): SceneModel {
  const m = new SceneModel();
  m.apply({ rooms: [{ id: "room:plaza", occupants: views, waiting: [] }], in_transit: [], time_of_day: minutes });
  return m;
}

/** A host showing the pack in `dir` on the district, with `views` in the square at `minutes`. */
export async function host(dir: string, views: readonly Dict[] = [], minutes = 720): Promise<StyleHost> {
  const h = await hostWith([dir]);
  expect(h.activate(dir, manifest(), modelWith(views, minutes), new Motion(), 0.0), "the style builds: " + h.lastError).toBe(true);
  return h;
}

/** The pack a host shows, as the lit pack it is. */
export function lit(h: StyleHost): LitPack {
  return h.pack as LitPack;
}

/** Occupant `id`'s kit scene (Godot's nodes[id].get_node("Model")). */
export function modelOf(pack: Pack3D, id: string): Object3D {
  const model = pack.nodes.get(id)?.children.find((c) => c.name === "Model");
  if (model === undefined) {
    throw new Error(id + " has no model");
  }
  return model;
}

/** What the pack keeps to itself, which Godot's tests reach for by name (`_wet`): each wet material's dry roughness and colour. */
interface Kept {
  wet: Map<MeshStandardMaterial, [number, Color]>;
}

function kept(pack: Pack3D): Kept {
  return pack as unknown as Kept;
}

/** Adds the lit styles' shared tests for the pack in `dir` to the file that calls it. */
export function litPackSuite(dir: string): void {
  // Godot goes through the world node by node; here the materials
  // everything under the world draws with, each once (Toon.materialsOf).
  test("nothing is toon", async () => {
    const h = await host(dir);
    const pack = lit(h);
    let toon = 0;
    let seen = 0;
    for (const m of Toon.materialsOf(pack.world as Object3D)) {
      if (m instanceof MeshStandardMaterial) {
        seen += 1;
        if (isToon(m)) {
          toon += 1;
        }
      }
    }
    expect(seen > 50, `the city has materials (${seen})`).toBe(true);
    expect(toon, "lit, not toon").toBe(0);
    // Godot's ink is a quad on the overhead camera; here it would be a
    // stage of the pack's viewport.
    expect(pack.rig !== null && (pack.screen?.stage ?? null) === null, "no ink pass").toBe(true);
  });

  test("agents are robots whose eyes glow", async () => {
    const h = await host(dir, [person("agent:g", { type: "GuildAgent" }, 0, 0)]);
    const model = modelOf(lit(h), "agent:g");
    const eyes = findChild(model, "eyes");
    expect(eyes !== null, "a robot with an eyes plate").toBe(true);
    if (eyes === null) {
      return;
    }
    // Godot: the plate's override is the shared material of the eyes
    // shader. Here the plate has a material of its own with that shader's
    // program over the pack's eye atlas, added over the visor as light.
    const dressed = eyes.userData.eyes as LitFace.Dressed | undefined;
    const own = eyesMaterial(null, new Vector4());
    const atlas = assetsOf(dir).texture(EYES_ATLAS);
    expect(atlas !== null, "the pack has its eye atlas").toBe(true);
    const material = dressed?.material;
    expect(
      material instanceof ShaderMaterial &&
        surfacesOf(eyes).length > 0 &&
        surfacesOf(eyes).every((s) => s.material === material) &&
        material.fragmentShader === own.fragmentShader &&
        material.vertexShader === own.vertexShader &&
        material.blending === AdditiveBlending &&
        material.uniforms.cityEyes.value === atlas &&
        dressed?.atlas === atlas,
      "drawn as light",
    ).toBe(true);
    expect(findChild(model, "visor") !== null, "behind a visor").toBe(true);
    expect(findChild(model, "face"), "no human face").toBe(null);
  });

  test("eyes glow brighter at night", async () => {
    const h = await host(dir, [person("agent:g", { type: "GuildAgent" }, 0, 0)], 720);
    const pack = lit(h);
    const eyes = findChild(modelOf(pack, "agent:g"), "eyes") as Object3D;
    const noon = LitFace.glowOf(eyes) ?? -1;
    pack.setTimeOfDay(1320);
    const night = LitFace.glowOf(eyes) ?? -1;
    expect(noon > 0.5, `readable by day: ${noon}`).toBe(true);
    expect(night > noon && night < 4.0, `brighter at night, not blown out: ${night}`).toBe(true);
  });

  test("a1 is the style agent by id", async () => {
    const h = await host(dir, [person("city:librarian", { type: "CityRoleAgent" }, 0, 0), person("agent:c", { type: "CityRoleAgent" }, 200, 0)]);
    const pack = lit(h);
    const a1 = modelOf(pack, "city:librarian");
    const other = modelOf(pack, "agent:c");
    expect(findChild(a1, "eyes") !== null, "A1 is a robot").toBe(true);
    const a1Look: Dict = pack.style.a1_look ?? {};
    expect(Object.keys(a1Look).length > 0, "the style says how A1 looks").toBe(true);
    for (const part of Object.keys(a1Look)) {
      const n = findChild(a1, part);
      expect(n !== null && n.userData.override === true && surfacesOf(n).length > 0, `A1's ${part} is painted`).toBe(true);
      if (n === null || surfacesOf(n).length === 0) {
        continue;
      }
      expect((surfacesOf(n)[0].material as MeshStandardMaterial).color.getHexString(), `A1's ${part}`).toBe(colourToHtml(colourHtml(String(a1Look[part]))));
    }
    expect(findChild(other, "eyes") !== null, "other agents are robots too").toBe(true);
  });

  test("people have semi real faces and a far body", async () => {
    const h = await host(dir, [person("person:a", { type: "Human", tier: "Registered" }, 0, 0)]);
    const model = modelOf(lit(h), "person:a");
    const face = findChild(model, "face") as Object3D;
    // Godot: the plate's override is the shared material of the lit face
    // shader. Here the plate has a material of its own with that shader's
    // program (lit, not toon, at the shader's roughness) over the pack's
    // face atlas.
    const dressed = face.userData.face as LitFace.Dressed | undefined;
    const material = dressed?.material;
    const atlas = assetsOf(dir).texture(FACE_ATLAS);
    expect(atlas !== null, "the pack has its face atlas").toBe(true);
    expect(
      material instanceof MeshStandardMaterial &&
        surfacesOf(face).length > 0 &&
        surfacesOf(face).every((s) => s.material === material) &&
        material.customProgramCacheKey() === litFaceMaterial(null, new Vector4()).customProgramCacheKey() &&
        !isToon(material) &&
        material.roughness === ROUGHNESS &&
        material.map === atlas &&
        dressed?.atlas === atlas,
      "the lit face",
    ).toBe(true);
    expect((findChild(model, "top") as Object3D).userData.rangeEnd, "near parts give way").toBe(FAR_M);
    expect((findChild(model, "far") as Object3D).userData.rangeBegin, "to the far body").toBe(FAR_M);
  });

  test("windows glow at night", async () => {
    const h = await host(dir, [], 1320);
    const pack = lit(h);
    const town = pack.town as KitTown;
    const glass = town.glassMaterials.filter((g) => g.emissiveIntensity > 0.5);
    const panes = town.lampMaterials.filter((m) => m.name === "window_glow" && m.emissiveIntensity > 0.5);
    expect(glass.length > 0 || panes.length > 0, "windows glow after dark").toBe(true);
    if (pack.style.glass_glow === false) {
      expect(glass.length, "only the lit panes: plain glass stays dark").toBe(0);
    }
  });

  test("rain wets the ground and opens umbrellas outdoors only", async () => {
    const h = await host(dir, [person("person:out", { type: "Human", tier: "Registered" }, 0, 800), person("person:in", { type: "Human", tier: "Registered" }, -2600, -800)], 1250);
    const pack = lit(h);
    pack.setRain(0.8);
    const outUmbrella = findChild(modelOf(pack, "person:out"), "umbrella") as Object3D;
    const inUmbrella = findChild(modelOf(pack, "person:in"), "umbrella") as Object3D;
    expect(outUmbrella.visible && pack.umbrellaOpen("person:out"), "an umbrella in the square").toBe(true);
    expect(!inUmbrella.visible && !pack.umbrellaOpen("person:in"), "none in the workshop").toBe(true);
    const wet = pack.wetMaterials();
    expect(wet.length > 0, "the paving wets").toBe(true);
    if (wet.length === 0) {
      return;
    }
    const m = wet[0];
    const dry = (kept(pack).wet.get(m) as [number, Color])[0];
    expect(m.roughness < dry, "glossier when wet").toBe(true);
    pack.setRain(0.0);
    expect(!outUmbrella.visible && !pack.umbrellaOpen("person:out"), "furled when it stops").toBe(true);
    expect(Math.abs(m.roughness - dry) < 0.001, "dry again").toBe(true);
  });

  // Godot reads the root viewport's MSAA and screen-space antialiasing,
  // which a style sets while it is shown and gives back as it goes. Here a
  // pack with antialiasing of its own is drawn through its own viewport,
  // which it hooks onto the scene it is shown in; a pack without one is
  // drawn straight to the page, which has neither.
  test("leaving the style restores the viewport", async () => {
    const h = await hostWith([dir, "anime_cel", "lowpoly_tropical"]);
    const scene = new Scene();
    scene.add(h);
    const page = { before: scene.onBeforeRender, after: scene.onAfterRender };
    h.activate(dir, manifest(), new SceneModel(), new Motion(), 0.0);
    const shown = lit(h);
    const screen = shown.screen;
    expect(screen !== null && screen.attached && scene.onBeforeRender !== page.before, "the scene is drawn through the style's viewport").toBe(true);
    expect(screen?.msaa, "the style's MSAA while lit").toBe(shown.msaaLevel());
    h.activate("anime_cel", manifest(), new SceneModel(), new Motion(), 0.0);
    const between = h.pack as Pack3D;
    const betweenScreen = between.screen;
    h.activate("lowpoly_tropical", manifest(), new SceneModel(), new Motion(), 0.0);
    const last = h.pack as Pack3D;
    expect(last.screen, "the last style has no viewport of its own").toBe(null);
    expect(
      screen?.attached === false && shown.screen === null && betweenScreen?.attached === false && between.screen === null,
      "the viewports of the styles before are let go",
    ).toBe(true);
    // Drawn straight to the page again, which has neither.
    expect(scene.onBeforeRender === page.before && scene.onAfterRender === page.after, "the project's MSAA and the project's screen-space AA").toBe(true);
  });

  test("every piece the city places is in the kit", async () => {
    const h = await host(dir);
    expect(lit(h).missingScenes, "no placeholders in the city").toEqual([]);
  });

  test("the sun casts no shadow when it is only a dim moon", async () => {
    const h = await host(dir, [], 1320);
    const pack = lit(h);
    expect(pack.sun?.castShadow, "no moon shadows at night (invisible, and a whole shadow pass)").toBe(false);
    pack.setTimeOfDay(720);
    pack.setDaylight(720.0);
    expect(pack.sun?.castShadow, "the sun casts shadows by day").toBe(true);
  });
}
