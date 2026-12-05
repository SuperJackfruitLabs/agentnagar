// Holds the build's list of files (tools/pack_files.ts) to what the packs
// load: there is one copy of every asset, read from the Godot project, and
// a build copies only what a pack loads at run time (design, section 3).
// This follows no GDScript test: Godot packs a whole project, and has no
// such list to keep.

import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { PACKS, siteFiles } from "../tools/pack_files.ts";
import { VoxelPack } from "../src/styles/voxel/pack";
import { styleJson, voxelPack } from "./suite";

test("the build copies exactly the pieces the voxel pack says it loads", () => {
  expect(Object.keys(PACKS), "the packs this build has").toEqual(["voxel"]);
  const pack = new VoxelPack();
  pack.setup(styleJson("voxel"));
  const copied = siteFiles()
    .map(([address]) => address)
    .filter((a) => a.startsWith("styles/voxel/") && a.endsWith(".glb"))
    .map((a) => a.slice("styles/voxel/".length));
  expect(copied).toEqual(pack.assetPaths());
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
