// What the ported tests share: the district fixture, the world's module
// and the voxel pack's files, each read from where it lives in the
// repository (tests/suite.gd and the fixtures the Godot tests read through
// CityPaths).

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Assets } from "../src/core/assets";
import { kinds, setCatalogue } from "../src/core/catalogue";
import { CityModule, CityWorld } from "../src/core/city_world";
import type { Dict } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import { StyleHost } from "../src/core/style_host";
import { parse } from "../src/core/args";
import { Main } from "../src/main";
import { WorldDriver } from "../src/core/world_driver";
import { StylePack } from "../src/styles/style_pack";
import { VoxelPack } from "../src/styles/voxel/pack";
import type { SampleFiles } from "../src/core/station/sample_source";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CITY = resolve(web, "..");
export const STYLES = join(CITY, "godot", "styles");
export const DISTRICT = join(CITY, "fixtures", "district");
export const MODULE = join(web, "wasm", "city_web.wasm");

export function districtManifest(): string {
  return readFileSync(join(DISTRICT, "manifest.json"), "utf8");
}

export function districtFeed(): string {
  return readFileSync(join(DISTRICT, "feed.jsonl"), "utf8");
}

let moduleOnce: Promise<CityModule> | null = null;

/** The world's module, instantiated once a test file. */
export function cityModule(): Promise<CityModule> {
  if (moduleOnce === null) {
    moduleOnce = CityModule.fromBytes(readFileSync(MODULE)).then((m) => {
      if (Object.keys(kinds()).length === 0) {
        setCatalogue(new CityWorld(m).catalogueJson());
      }
      StylePack.setTramLayout(JSON.parse(readFileSync(join(STYLES, "tram_layout.json"), "utf8")));
      return m;
    });
  }
  return moduleOnce;
}

/** A driver started on the district fixture, with what it projected. */
export async function driver(operator = false, crowd = 0, seed = 7): Promise<{ d: WorldDriver; projections: Dict[] }> {
  const d = new WorldDriver(await cityModule());
  const projections: Dict[] = [];
  d.projected.push((p) => projections.push(p));
  const r = d.start(districtManifest(), districtFeed(), seed, crowd, operator);
  if (r.ok !== true) {
    throw new Error("the driver did not start: " + JSON.stringify(r));
  }
  return { d, projections };
}

export function styleJson(dir: string): Dict {
  return JSON.parse(readFileSync(join(STYLES, dir, "style.json"), "utf8"));
}

const assetsByDir = new Map<string, Assets>();

/** A pack's files, read from the Godot project's styles folder. */
export function assetsOf(dir: string): Assets {
  let a = assetsByDir.get(dir);
  if (a === undefined) {
    a = new Assets(async (path) => {
      const b = readFileSync(join(STYLES, dir, path));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    });
    assetsByDir.set(dir, a);
  }
  return a;
}

/** The layout (the places, no people) of a world on the district fixture. */
export async function districtLayout(): Promise<Dict> {
  const { d } = await driver();
  const layout = JSON.parse((d.world as CityWorld).layoutJson());
  d.world?.free();
  return layout;
}

/** A host with the voxel pack registered and its files loaded. */
export async function voxelHost(): Promise<StyleHost> {
  await cityModule();
  const host = new StyleHost();
  host.register("voxel", () => new VoxelPack());
  const assets = assetsOf("voxel");
  host.setStyle("voxel", styleJson("voxel"), assets);
  await host.prepare("voxel");
  return host;
}

/** The voxel pack built on the district's layout, shown by a host. */
export async function voxelPack(): Promise<{ host: StyleHost; pack: VoxelPack; model: SceneModel; motion: Motion; layout: Dict }> {
  const host = await voxelHost();
  const layout = await districtLayout();
  const model = new SceneModel();
  const motion = new Motion();
  if (!host.activate("voxel", layout, model, motion, 0)) {
    throw new Error("the voxel pack was not shown: " + host.lastError);
  }
  return { host, pack: host.pack as VoxelPack, model, motion, layout };
}

/**
 * Just enough of a page for the HUD to write to: elements that keep what
 * they are given and draw nothing.
 */
export function standInPage(): HTMLElement {
  const element: Dict = {
    className: "",
    textContent: "",
    hidden: false,
    dataset: {},
    style: { setProperty: (): void => {} },
    setAttribute: (): void => {},
    addEventListener: (): void => {},
    append: (): void => {},
    appendChild: (child: unknown): unknown => child,
    remove: (): void => {},
  };
  element.ownerDocument = { createElement: (): HTMLElement => standInPage() };
  return element as unknown as HTMLElement;
}

/**
 * main.ts booted on the district with launch options `args` and the voxel
 * pack shown, without a page: no canvas, nothing drawn, the world, the
 * scene and the HUD's words as they are (Godot's tests boot main.gd so).
 */
export async function bootedMain(args: readonly string[]): Promise<Main> {
  const main = new Main(null, standInPage());
  main.options = parse(args);
  main.host.register("voxel", () => new VoxelPack());
  main.host.setStyle("voxel", styleJson("voxel"), assetsOf("voxel"));
  await main.host.prepare("voxel");
  if (!main.startWorld(await cityModule(), districtManifest(), districtFeed())) {
    throw new Error("the world did not start");
  }
  main.activate("voxel");
  if (main.host.packDir !== "voxel") {
    throw new Error("the voxel pack was not shown: " + main.host.lastError);
  }
  return main;
}

/** The Godot project's folder, where the sample station's recording is. */
export const GODOT = join(CITY, "godot");

/**
 * The sample station's recording, read from city/godot/ as Godot reads it
 * from its project: `sample_station/station.json` and the like, or null.
 */
export function sampleFiles(): SampleFiles {
  return {
    read: (path: string): Uint8Array | null => {
      try {
        return new Uint8Array(readFileSync(join(GODOT, path)));
      } catch {
        return null;
      }
    },
  };
}
