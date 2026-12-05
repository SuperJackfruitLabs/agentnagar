// Follows city/godot/tests/test_looks.gd.
//
// A person's look — outfit k and hair style h — reads the same in every
// style: every style gives a backpack to the same outfits.
//
// Godot checks the backpacks in lowpoly_tropical and voxel; only the voxel
// pack exists here, so the test runs for voxel alone. Its other test, a
// sheet per outfit and hair style in pixel art, is not ported: that pack
// comes in a later phase.

import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { findChild } from "../src/core/nodes";
import { SceneModel } from "../src/core/scene_model";
import type { StylePack } from "../src/styles/style_pack";
import { districtManifest, voxelHost } from "./suite";

const BACKPACKS = [1, 5, 6];

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function person(k: number, h: number): Dict {
  return {
    id: `person:look-${k}-${h}`,
    kind: { type: "Human", tier: "Registered" },
    display_name: "L",
    appearance: { palette: String(k), hair: String(h) },
    pos: { x: 0, z: 0 },
  };
}

describe("looks", () => {
  test("backpacks go with the outfit in 3D", async () => {
    const h = await voxelHost();
    for (const dir of ["voxel"]) {
      expect(h.activate(dir, manifest(), new SceneModel(), new Motion(), 0.0), dir).toBe(true);
      const pack = h.pack as StylePack;
      for (let k = 0; k < 8; k++) {
        const v = person(k, 0);
        pack.spawn(v, "standing");
        const model = pack.nodes.get(v.id)?.children.find((c) => c.name === "Model");
        expect(model, `${dir}: outfit ${k}'s kit scene`).toBeDefined();
        if (model === undefined) {
          continue;
        }
        const backpack = findChild(model, "backpack");
        const hat = findChild(model, "hat_sun");
        // A part a person never shows is let go (Pack3D.trim).
        expect(backpack !== null && backpack.visible, `${dir} outfit ${k} backpack`).toBe(BACKPACKS.includes(k));
        expect(hat === null || !hat.visible, `${dir}: registered people wear no sun hat (pixel cannot draw one)`).toBe(true);
      }
    }
  });
});
