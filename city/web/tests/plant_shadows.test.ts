// Follows city/godot/tests/test_plant_shadows.gd.
//
// Planting casts shadows only near the view: a style's "plant_shadow_m"
// keeps the shadow pass to the trees whose shadows can be seen, and its
// "msaa" sets the antialiasing it draws with.
//
// Godot runs the first and third tests in anime_cel and the second in the
// three styles with antialiasing of their own. Here each runs over every
// 3D style this client has, and says what a style that sets no reach, has
// no antialiasing of its own or has no far trees does instead: the voxel
// and low-poly styles set no "plant_shadow_m", so they are also handed
// anime_cel's own reach, since what limits the shadows is Pack3D's
// updatePlantShadows, which every 3D pack shares.
//
// Godot's cast_shadow of a chunk is here the chunk's own setting
// (`userData.castShadow`) and that of every mesh it is drawn as; its
// visibility range is kept on the chunk (`userData.rangeBegin`,
// `rangeEnd`), and the pack shows and hides the chunk by it each frame;
// and the viewport's MSAA is that of the viewport a pack with antialiasing
// of its own is drawn through (Pack3D.screen).

import type { InstancedMesh, Object3D } from "three";
import { Scene, Vector3 } from "three";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import type { StyleHost } from "../src/core/style_host";
import { CHUNK_M, isMultimesh } from "../src/styles/kit_town";
import type { Pack3D } from "../src/styles/pack_3d";
import { FAR_TREE_M, MSAA_2X } from "../src/styles/pack_3d";
import { STYLES_3D, hostWith, districtManifest, styleJson } from "./suite";

/** The styles Godot's antialiasing test names: those that set their own. */
const OWN_ANTIALIASING = ["anime_cel", "solarpunk", "neon_noir"];

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

/** The planting's multimeshes under the pack's world (Godot's find_children("Planting*", "MultiMeshInstance3D")). */
function plantingOf(pack: Pack3D): Object3D[] {
  const out: Object3D[] = [];
  pack.world?.traverse((n) => {
    if (isMultimesh(n) && n.name.startsWith("Planting")) {
      out.push(n);
    }
  });
  return out;
}

/** Whether a chunk casts shadows: its own setting, and every mesh it is drawn as. */
function casts(n: Object3D): boolean | null {
  const drawn = (n.children as InstancedMesh[]).map((mesh) => mesh.castShadow);
  const on = n.userData.castShadow === true;
  return drawn.every((c) => c === on) ? on : null;
}

/** Shows the pack in `dir` on the district, empty, and gives it back. */
function shown(h: StyleHost, dir: string): Pack3D {
  expect(h.activate(dir, manifest(), new SceneModel(), new Motion(), 0.0), h.lastError).toBe(true);
  return h.pack as Pack3D;
}

/**
 * With the view at the district's middle, the chunks well within `reach`
 * cast and those well beyond it do not (Godot's test, from its
 * update_plant_shadows on).
 */
function expectOnlyNearCasts(pack: Pack3D, reach: number, dir: string): void {
  pack.updatePlantShadows(new Vector3());
  let near = 0;
  let far = 0;
  for (const n of plantingOf(pack)) {
    if (n.userData.farOf !== undefined) {
      continue;
    }
    const c = n.userData.centre as Vector3;
    const d = Math.hypot(c.x, c.z);
    if (d < reach * 0.5) {
      near += 1;
      expect(casts(n), `${dir}: a near chunk casts`).toBe(true);
    } else if (d > reach + CHUNK_M) {
      far += 1;
      expect(casts(n), `${dir}: a far chunk does not`).toBe(false);
    }
  }
  expect(near > 0 && far > 0, `${dir}: both kinds present (${near} near, ${far} far)`).toBe(true);
}

describe("plant shadows", () => {
  test("only planting near the view casts shadows", async () => {
    const h = await hostWith(STYLES_3D);
    // Godot's test runs in a style that sets the reach.
    const animeReach = Number(styleJson("anime_cel").plant_shadow_m ?? 0.0);
    expect(animeReach > 0.0, "the style limits plant shadows").toBe(true);
    let limiting = 0;
    for (const dir of STYLES_3D) {
      let pack = shown(h, dir);
      const own = Number(pack.style.plant_shadow_m ?? 0.0);
      if (own > 0.0) {
        // As Godot's test has it, in each style that limits its plant shadows.
        limiting += 1;
        expectOnlyNearCasts(pack, own, dir);
        continue;
      }
      // The style as it is sets no reach: every chunk goes on casting,
      // wherever the view is.
      expect(own, `${dir} sets no reach of its own`).toBe(0);
      pack.updatePlantShadows(new Vector3());
      const unlimited = plantingOf(pack);
      expect(unlimited.length > 0, `${dir}: the district is planted`).toBe(true);
      for (const n of unlimited) {
        expect(casts(n), `${dir}: without a reach, ${n.name} casts`).toBe(true);
      }
      // With the reach anime_cel's style.json sets, as Godot's test has it.
      h.setStyle(dir, { ...styleJson(dir), plant_shadow_m: animeReach });
      pack = shown(h, dir);
      expect(Number(pack.style.plant_shadow_m ?? 0.0), `${dir}: the pack is built with the reach`).toBe(animeReach);
      expectOnlyNearCasts(pack, animeReach, dir);
      h.setStyle(dir, styleJson(dir));
    }
    expect(Number(styleJson("voxel").plant_shadow_m ?? 0.0), "voxel sets no reach of its own").toBe(0);
    expect(limiting, "anime_cel, solarpunk and neon_noir limit their plant shadows").toBe(3);
  });

  // Godot reads the root viewport's MSAA under each of the three styles.
  // Here each of them is drawn through a viewport of its own, with the
  // sampling it sets; the other two styles have none, and are drawn
  // straight to the page.
  test("a style sets its antialiasing", async () => {
    for (const dir of STYLES_3D) {
      const h = await hostWith([dir]);
      const scene = new Scene();
      scene.add(h);
      const page = scene.onBeforeRender;
      const pack = shown(h, dir);
      if (OWN_ANTIALIASING.includes(dir)) {
        expect(pack.screen !== null && pack.screen.attached && scene.onBeforeRender !== page, `${dir} is drawn through its own viewport`).toBe(true);
        expect(pack.screen?.msaa, `${dir} draws with 2x MSAA`).toBe(MSAA_2X);
        expect(pack.msaaLevel(), `${dir} asks for 2x MSAA`).toBe(MSAA_2X);
      } else {
        expect(pack.screen === null && scene.onBeforeRender === page, `${dir} sets none: it is drawn straight to the page`).toBe(true);
      }
    }
  });

  test("trees with a far version swap to it far off", async () => {
    const h = await hostWith(STYLES_3D);
    let kits = 0;
    for (const dir of STYLES_3D) {
      const pack = shown(h, dir);
      let near = 0;
      let far = 0;
      // A near chunk and its far twin hold the same trees: the same piece's, in the same square of ground.
      const nearBy = new Map<string, Object3D>();
      const farBy = new Map<string, Object3D>();
      for (const n of plantingOf(pack)) {
        if (n.userData.farOf !== undefined) {
          far += 1;
          expect(n.userData.rangeBegin, `${dir}: the far version from ${FAR_TREE_M} m`).toBe(FAR_TREE_M);
          expect(casts(n), `${dir}: no far shadows`).toBe(false);
          farBy.set(`${String(n.userData.farOf)}|${n.name}`, n);
        } else if (Number(n.userData.rangeEnd ?? 0.0) > 0.0) {
          near += 1;
          expect(n.userData.rangeEnd, `${dir}: the near version to there`).toBe(FAR_TREE_M);
          const piece = (String(n.userData.piece).split("/").pop() ?? "").replace(/\.[^.]+$/, "");
          nearBy.set(`${piece}|${n.name}`, n);
        }
      }
      if (pack.farPlantingChunks().length === 0) {
        // A kit with no far trees (voxel, low-poly) swaps nothing.
        expect(near === 0 && far === 0, `${dir}: no far versions, and no chunk gives way (${near} near, ${far} far)`).toBe(true);
        continue;
      }
      kits += 1;
      expect(near > 0 && far > 0 && near === far, `${dir}: each near chunk has its far twin (${near} near, ${far} far)`).toBe(true);
      expect(far, `${dir}: the pack's own list of its far chunks`).toBe(pack.farPlantingChunks().length);
      // Godot's renderer shows each by its range; here the pack does, each
      // frame, from where the camera stands.
      pack.process(0.0);
      const eye = pack.rig?.cameraPosition() ?? new Vector3();
      let swapped = 0;
      let kept = 0;
      for (const [key, n] of nearBy) {
        const twin = farBy.get(key);
        expect(twin !== undefined, `${dir}: ${key} has its far twin`).toBe(true);
        if (twin === undefined) {
          continue;
        }
        const d = (n.userData.centre as Vector3).distanceTo(eye);
        expect(n.visible, `${dir}: ${key}, ${d.toFixed(1)} m off, is drawn near only within ${FAR_TREE_M} m`).toBe(d <= FAR_TREE_M);
        expect(twin.visible, `${dir}: ${key}, ${d.toFixed(1)} m off, is drawn far only beyond ${FAR_TREE_M} m`).toBe(d >= FAR_TREE_M);
        if (twin.visible) {
          swapped += 1;
        } else {
          kept += 1;
        }
      }
      expect(swapped > 0 && kept > 0, `${dir}: from the opening view some trees are near and some far (${kept} near, ${swapped} far)`).toBe(true);
    }
    expect(kits, "anime_cel, solarpunk and neon_noir have far trees").toBe(3);
  });
});
