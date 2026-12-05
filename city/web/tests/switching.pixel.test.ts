// Follows city/godot/tests/test_switching.gd: its pixel-art test.
//
// Switching styles leaves what the packs share as the style now shown
// wants it: nothing of the style before leaks in, and the style before
// does not undo the new one's settings as it goes. Godot switches through
// its 3D styles, some twice running, and holds each to its viewport and
// renderer settings, a 2D style to the project's own. Here the host has the
// voxel and pixel-art packs, as main registers them, and switches between
// the two, each twice running. What the packs share in this client is the
// uniforms every lit material reads (core/lit.ts) and the sun's shadow map,
// which only a 3D pack sets; a 2D pack is held to being the one pack shown.

import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { colourHtml } from "../src/core/gd";
import { colour, lamps, sway } from "../src/core/lit";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import type { StyleHost } from "../src/core/style_host";
import { Pack3D } from "../src/styles/pack_3d";
import { PixelArtPack } from "../src/styles/pixel_art/pack";
import type { StylePack } from "../src/styles/style_pack";
import { assetsOf, districtManifest, styleJson, voxelHost } from "./suite";

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function modelAt(minutes: number): SceneModel {
  const m = new SceneModel();
  m.apply({ rooms: [], in_transit: [], time_of_day: minutes });
  return m;
}

/** A host with the voxel and pixel-art packs registered and their files loaded. */
async function bothHost(): Promise<StyleHost> {
  const h = await voxelHost();
  h.register("pixel_art", () => new PixelArtPack());
  h.setStyle("pixel_art", styleJson("pixel_art"), assetsOf("pixel_art"));
  await h.prepare("pixel_art");
  return h;
}

/** What the pack now shown wants of what the packs share (switching.test.ts's, for a 3D pack). */
function expectSettings(h: StyleHost, label: string): void {
  const pack = h.pack as StylePack;
  expect(h.children.length === 1 && h.children[0] === pack, label + ": the pack shown is the only one under the host").toBe(true);
  if (!(pack instanceof Pack3D)) {
    return;
  }
  // The sun's shadow map, as a frame fits it: voxel asks for none of its
  // own, so the 4096 the Godot project sets, at High quality.
  pack.process(0.0);
  expect(pack.sun?.castShadow, label + ": the sun's shadows").toBe(true);
  expect([pack.sun?.shadow.mapSize.x, pack.sun?.shadow.mapSize.y], label + ": the sun's shadow map").toStrictEqual([4096, 4096]);
  // The lamps every lit material reads are this pack's: the pack before
  // clears its own as it goes.
  const grid = pack.lampGrid as unknown as { dataTexture: unknown; cellTexture: unknown };
  expect(lamps.cityLampData.value === grid.dataTexture && lamps.cityLampCells.value === grid.cellTexture, label + ": the lamps the lit materials read").toBe(true);
  // And the sway every meadow draws with is the style's.
  const block: Dict = pack.style.sway ?? {};
  expect(sway.citySwayStiffness.value, label + ": the sway's stiffness").toBe(Number(block.stiffness ?? 1.0));
  expect(sway.citySwayTint.value.equals(colour(colourHtml(String(block.tint)))) && sway.citySwayTintShare.value === 1, label + ": the sway's tint").toBe(true);
}

describe("switching (pixel art)", () => {
  test("every switch leaves the new style's settings", async () => {
    const h = await bothHost();
    const order = ["voxel", "pixel_art", "pixel_art", "voxel", "voxel", "pixel_art", "voxel"];
    let before: StylePack | null = null;
    for (const dir of order) {
      expect(h.activate(dir, manifest(), modelAt(720), new Motion(), 0.0), dir + " builds: " + h.lastError).toBe(true);
      const pack = h.pack as StylePack;
      expect(pack !== before && h.packDir === dir, `after switching to ${dir}: a pack of that style built`).toBe(true);
      if (before !== null) {
        // The one before is gone, whole: it holds nothing the new one reads.
        expect(before.parent === null && before.children.length === 0, "the pack before is torn down").toBe(true);
      }
      expectSettings(h, "after switching to " + dir);
      before = pack;
    }
  });
});
