// Follows city/godot/tests/test_switching.gd.
//
// Switching styles, or re-activating one in place (a viewer switch), leaves
// what the packs share as the style now shown wants it: nothing of the
// style before leaks in, and the style before does not undo the new one's
// settings as it goes.
//
// Only the voxel pack exists here, so every switch is to voxel itself, in
// place: what a viewer switch does (Main.setViewer). Godot's shared settings
// are the viewport's and the renderer's; this client's are the uniforms
// every lit material reads (core/lit.ts) and the kit's materials, which
// every copy of a piece shares. Each test says what it keeps of Godot's and
// what it leaves: the lit styles' neon and room glass, the lamps' streaks
// on wet ground and the far bodies come with the styles that have them.

import type { MeshStandardMaterial } from "three";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { colourHtml } from "../src/core/gd";
import { colour, lamps, sway } from "../src/core/lit";
import { Motion } from "../src/core/motion";
import { findChild } from "../src/core/nodes";
import { SceneModel } from "../src/core/scene_model";
import type { StyleHost } from "../src/core/style_host";
import type { KitTown } from "../src/styles/kit_town";
import type { Pack3D } from "../src/styles/pack_3d";
import { districtManifest, voxelHost } from "./suite";

function manifest(): Dict {
  return JSON.parse(districtManifest());
}

function modelAt(minutes: number): SceneModel {
  const m = new SceneModel();
  m.apply({ rooms: [], in_transit: [], time_of_day: minutes });
  return m;
}

/**
 * What the pack now shown wants of what the packs share. Godot checks the
 * viewport's MSAA and screen-space antialiasing, which a page's renderer is
 * made with once and no pack sets (not ported), and the renderer's shadow
 * atlas, which is the sun's own shadow map here.
 */
function expectSettings(h: StyleHost, label: string): void {
  const pack = h.pack as Pack3D;
  expect(h.children.length === 1 && h.children[0] === pack, label + ": the pack shown is the only one under the host").toBe(true);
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

describe("switching", () => {
  // Godot switches through all its styles, some twice running. Here: voxel
  // to voxel, as a viewer switch re-activates the pack shown.
  test("every switch leaves the new style's settings", async () => {
    const h = await voxelHost();
    const viewers = ["public", "person:asha", "person:asha", "public"];
    let before: Pack3D | null = null;
    for (const viewer of viewers) {
      h.viewer = viewer;
      expect(h.activate("voxel", manifest(), modelAt(720), new Motion(), 0.0), "voxel builds").toBe(true);
      const pack = h.pack as Pack3D;
      expect(pack !== before && pack.viewer === viewer, `after switching to voxel for ${viewer}: a pack built for that viewer`).toBe(true);
      if (before !== null) {
        // The one before is gone, whole: it holds nothing the new one reads.
        expect(before.parent === null && before.world === null && before.children.length === 0, "the pack before is torn down").toBe(true);
      }
      expectSettings(h, `after switching to voxel for ${viewer}`);
      before = pack;
    }
  });

  // Follows test_re_activating_a_lit_style_keeps_its_glass_and_neon, which
  // holds a lit style's neon and room glass to their own night colours
  // however often the style is re-activated by day. Voxel has neither; what
  // it shares between activations in the same way is its kit's window glass
  // and lamp glow, which night lights and day puts out. Held here: after
  // re-activating by day, night lights each as it did the first night.
  test("re-activating a style keeps its glass and glow", async () => {
    const h = await voxelHost();
    h.activate("voxel", manifest(), modelAt(1320), new Motion(), 0.0);
    const lit = (pack: Pack3D): MeshStandardMaterial[] => [...(pack.town as KitTown).glassMaterials, ...(pack.town as KitTown).lampMaterials];
    const night = new Map<MeshStandardMaterial, { glow: string; energy: number }>();
    for (const m of lit(h.pack as Pack3D)) {
      night.set(m, { glow: m.emissive.getHexString(), energy: m.emissiveIntensity });
    }
    for (let k = 0; k < 3; k++) {
      h.activate("voxel", manifest(), modelAt(720), new Motion(), 0.0);
    }
    const pack = h.pack as Pack3D;
    const glass = (pack.town as KitTown).glassMaterials;
    expect(glass.length > 0, "the workshop and library have window glass").toBe(true);
    for (const m of glass) {
      expect(m.emissiveIntensity, `window glass is dark by day: ${m.userData.file} ${m.name}`).toBe(0);
    }
    pack.setTimeOfDay(1320);
    for (const m of lit(pack)) {
      const was = night.get(m);
      expect(was !== undefined, `the same glass and glow: ${m.userData.file} ${m.name}`).toBe(true);
      expect({ glow: m.emissive.getHexString(), energy: m.emissiveIntensity }, `lit at night in its own colour, as the first night: ${m.userData.file} ${m.name}`).toStrictEqual(was);
      expect(m.emissiveIntensity > 0, `and it does glow: ${m.userData.file} ${m.name}`).toBe(true);
    }
  });

  // Follows test_switching_at_night_in_steady_rain_shows_night_reflections
  // as far as this phase draws: the rain sets in, and the pack switched to
  // shows it at once, at night. Godot then looks at the lamps' streaks on
  // the wet ground (at their night strength, not the day's), which are not
  // drawn here yet: not ported.
  test("switching at night in steady rain shows the rain at once", async () => {
    const h = await voxelHost();
    const m = modelAt(1320);
    m.rain = 80;
    h.activate("voxel", manifest(), m, new Motion(), 0.0);
    for (let f = 0; f < 120; f++) {
      h.tickFrame(0.5, new Motion(), 1.0, 1.0 / 30.0);
    }
    expect(h.rain > 0.7, `the rain has set in (${h.rain.toFixed(2)})`).toBe(true);
    h.activate("voxel", manifest(), m, new Motion(), 0.0);
    const pack = h.pack as Pack3D;
    expect(pack.rain, "the pack switched to is told the rain as it stands").toBe(h.rain);
    expect(findChild(pack, "Rain")?.visible, "and shows it").toBe(true);
    expect(pack.minutes === 1320 && pack.lampsLit(), "at night, its lamps lit").toBe(true);
  });
});
