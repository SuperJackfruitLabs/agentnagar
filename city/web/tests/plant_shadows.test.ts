// Follows city/godot/tests/test_plant_shadows.gd.
//
// Planting casts shadows only near the view: a style's "plant_shadow_m"
// keeps the shadow pass to the trees whose shadows can be seen.
//
// Godot runs this in anime_cel, a style that sets the reach. Only the voxel
// pack exists here, and its style.json sets none, so the test hands the
// voxel pack anime_cel's own reach: what is checked is Pack3D's
// updatePlantShadows, which every 3D pack shares. As voxel's style stands,
// nothing is limited, which the test holds too.
//
// Not ported: the styles' antialiasing (a viewport's, and of styles not
// here) and the trees' far versions (the far trees come with the kits that
// have them).

import type { InstancedMesh, Object3D } from "three";
import { Vector3 } from "three";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import { CHUNK_M, isMultimesh } from "../src/styles/kit_town";
import type { Pack3D } from "../src/styles/pack_3d";
import { districtManifest, styleJson, voxelHost } from "./suite";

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

describe("plant shadows", () => {
  test("only planting near the view casts shadows", async () => {
    const h = await voxelHost();

    // The voxel style as it is sets no reach: every chunk goes on casting,
    // wherever the view is.
    expect(h.activate("voxel", manifest(), new SceneModel(), new Motion(), 0.0), h.lastError).toBe(true);
    let pack = h.pack as Pack3D;
    expect(Number(pack.style.plant_shadow_m ?? 0.0), "voxel sets no reach of its own").toBe(0);
    pack.updatePlantShadows(new Vector3());
    const unlimited = plantingOf(pack);
    expect(unlimited.length > 0, "the district is planted").toBe(true);
    for (const n of unlimited) {
      expect(casts(n), `without a reach, ${n.name} casts`).toBe(true);
    }

    // With the reach anime_cel's style.json sets, as Godot's test has it.
    const reach = Number(styleJson("anime_cel").plant_shadow_m ?? 0.0);
    expect(reach > 0.0, "the style limits plant shadows").toBe(true);
    h.setStyle("voxel", { ...styleJson("voxel"), plant_shadow_m: reach });
    expect(h.activate("voxel", manifest(), new SceneModel(), new Motion(), 0.0), h.lastError).toBe(true);
    pack = h.pack as Pack3D;
    expect(Number(pack.style.plant_shadow_m ?? 0.0), "the pack is built with the reach").toBe(reach);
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
        expect(casts(n), "a near chunk casts").toBe(true);
      } else if (d > reach + CHUNK_M) {
        far += 1;
        expect(casts(n), "a far chunk does not").toBe(false);
      }
    }
    expect(near > 0 && far > 0, `both kinds present (${near} near, ${far} far)`).toBe(true);
  });
});
