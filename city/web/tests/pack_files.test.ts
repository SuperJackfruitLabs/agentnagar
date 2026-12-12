// Holds the build's list of files (tools/pack_files.ts) to what the packs
// load: there is one copy of every asset, read from the Godot project, and
// a build copies only what a pack loads at run time (design, section 3).
// This follows no GDScript test: Godot packs a whole project, and has no
// such list to keep.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { PACKS, siteFiles } from "../tools/pack_files.ts";
import { VoxelPack } from "../src/styles/voxel/pack";
import { PACKS_3D, STYLES_3D, STYLES, packOf, styleJson, voxelPack } from "./suite";

test("the build copies exactly the pieces the voxel pack says it loads", () => {
  expect(Object.keys(PACKS).sort(), "the packs this build has").toEqual([...STYLES_3D].sort());
  const pack = new VoxelPack();
  pack.setup(styleJson("voxel"));
  const copied = siteFiles()
    .map(([address]) => address)
    .filter((a) => a.startsWith("styles/voxel/") && a.endsWith(".glb"))
    .map((a) => a.slice("styles/voxel/".length));
  expect(copied).toEqual(pack.assetPaths());
});

test("the build copies exactly the models and pictures every 3D pack says it loads", () => {
  for (const dir of STYLES_3D) {
    const style = styleJson(dir);
    const pack = PACKS_3D[dir]();
    pack.setup(style);
    // The interface's own pictures are copied beside the pack's: the style
    // picker's preview and the skin's frame. The pack loads neither.
    const forInterface = new Set(["assets/preview.png", String(style.ui?.frame?.texture ?? "").replace(`res://styles/${dir}/`, "")]);
    const copied = siteFiles()
      .map(([address]) => address)
      .filter((a) => a.startsWith(`styles/${dir}/`) && (a.endsWith(".glb") || a.endsWith(".png")))
      .map((a) => a.slice(`styles/${dir}/`.length))
      .filter((a) => !forInterface.has(a));
    expect(copied, dir).toEqual(pack.assetPaths());
  }
});

test("a pack loads the far version of every tiled piece its kit has one of, and no other", () => {
  for (const dir of STYLES_3D) {
    const style = styleJson(dir);
    const pack = PACKS_3D[dir]();
    pack.setup(style);
    const loaded = pack.assetPaths();
    for (const entry of Object.values(style.props ?? {}) as Record<string, any>[]) {
      if (entry.tiled !== true) {
        continue;
      }
      for (const path of [entry.scene, ...(entry.scenes ?? [])].filter((v) => typeof v === "string") as string[]) {
        const far = path.replace(/\.glb$/, "_far.glb");
        expect(loaded.includes(far), `${dir}: ${far}`).toBe(existsSync(join(STYLES, dir, far)));
      }
    }
  }
});

test("every 3D pack builds the district from its files alone", async () => {
  for (const dir of STYLES_3D) {
    const { pack } = await packOf(dir);
    expect(pack.missingScenes, `${dir}: no placeholder scenes`).toEqual([]);
    expect(pack.missing, `${dir}: no unmapped keys`).toEqual([]);
  }
});

test("every file the build copies is there, and none is a Godot-only file", () => {
  for (const [address, file] of siteFiles()) {
    // The world's module is built, not kept: see city/scripts/build-web.sh.
    if (!address.endsWith(".wasm")) {
      expect(existsSync(file), address).toBe(true);
    }
    expect(/\.(import|uid|gd|md)$/.test(address), address).toBe(false);
  }
});

test("the voxel pack builds the district from those pieces alone", async () => {
  const { pack } = await voxelPack();
  // A piece asked for and not loaded is drawn as a magenta placeholder.
  expect(pack.missingScenes, "no placeholder scenes").toEqual([]);
  expect(pack.missing, "no unmapped keys").toEqual([]);
});
