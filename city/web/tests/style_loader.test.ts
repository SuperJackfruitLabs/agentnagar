// No GDScript counterpart: Godot loads a pack's script when it is asked
// for. The web build keeps each pack's code in its own file, loaded the
// first time the pack is prepared (StyleHost.registerLoader, which main.ts
// uses for every pack), so a page that starts in one style downloads no
// other style's code. These hold the host to that.

import { expect, test } from "vitest";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import { StyleHost } from "../src/core/style_host";
import { VoxelPack } from "../src/styles/voxel/pack";
import { assetsOf, districtManifest, styleJson } from "./suite";

test("a pack's code is loaded when it is first prepared, and only once", async () => {
  const host = new StyleHost();
  let loads = 0;
  host.registerLoader("voxel", async () => {
    loads += 1;
    const { VoxelPack: Pack } = await import("../src/styles/voxel/pack");
    return () => new Pack();
  });
  host.registerLoader("pixel_art", async () => {
    throw new Error("the other style's code must not be loaded");
  });
  host.setStyle("voxel", styleJson("voxel"), assetsOf("voxel"));
  host.setStyle("pixel_art", styleJson("pixel_art"));
  expect(host.discover(), "both listed from their style.json alone").toEqual(expect.arrayContaining(["voxel", "pixel_art"]));
  expect(loads, "nothing loaded on registering").toBe(0);
  const manifest = JSON.parse(districtManifest());
  expect(host.activate("voxel", manifest, new SceneModel(), new Motion(), 0.0), "not before it is prepared").toBe(false);
  expect(host.lastError.includes("not loaded"), "and says why").toBe(true);
  expect((await host.prepare("voxel")).size, "prepared").toBe(0);
  await host.prepare("voxel");
  expect(loads, "loaded once").toBe(1);
  expect(host.activate("voxel", manifest, new SceneModel(), new Motion(), 0.0), "shown once prepared").toBe(true);
  expect(host.pack instanceof VoxelPack, "by its own pack").toBe(true);
});

test("a pack whose code cannot be loaded is reported, and the shown one stays", async () => {
  const host = new StyleHost();
  host.register("voxel", () => new VoxelPack());
  host.registerLoader("pixel_art", async () => {
    throw new TypeError("Failed to fetch dynamically imported module");
  });
  host.setStyle("voxel", styleJson("voxel"), assetsOf("voxel"));
  host.setStyle("pixel_art", styleJson("pixel_art"));
  await host.prepare("voxel");
  const manifest = JSON.parse(districtManifest());
  expect(host.activate("voxel", manifest, new SceneModel(), new Motion(), 0.0)).toBe(true);
  const failed = await host.prepare("pixel_art");
  expect([...failed.keys()], "the code named").toEqual(["pixel_art (the style's code)"]);
  expect(failed.get("pixel_art (the style's code)"), "with why").toContain("Failed to fetch");
  expect(host.activate("pixel_art", manifest, new SceneModel(), new Motion(), 0.0), "not shown").toBe(false);
  expect(host.packDir, "voxel still shown").toBe("voxel");
});
