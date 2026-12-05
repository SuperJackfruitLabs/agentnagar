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
import { MemoryStore, Settings } from "../src/core/ui/settings";
import { Main } from "../src/main";
import { WorldDriver } from "../src/core/world_driver";
import { AnimeCelPack } from "../src/styles/anime_cel/pack";
import { LowpolyTropicalPack } from "../src/styles/lowpoly_tropical/pack";
import { NeonNoirPack } from "../src/styles/neon_noir/pack";
import { SolarpunkPack } from "../src/styles/solarpunk/pack";
import type { Pack3D } from "../src/styles/pack_3d";
import { StylePack } from "../src/styles/style_pack";
import { VoxelPack } from "../src/styles/voxel/pack";
import { PixelArtPack } from "../src/styles/pixel_art/pack";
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

/** Every style pack's folder, in no order (the Godot project's styles). */
export const STYLE_DIRS = ["voxel", "lowpoly_tropical", "anime_cel", "neon_noir", "solarpunk", "pixel_art"];

/**
 * main.ts booted in a page (a test's DOM: a file that uses this runs with
 * `// @vitest-environment happy-dom`) on the district with launch options
 * `args`, as main.gd's boot runs: settings kept in memory (`store`, empty
 * unless given), the interface built in the document's body, the world
 * started, and the rest of the boot (`begin`: joining, the title or play,
 * the menu). Every pack of `extraStyles` is registered too, with its own
 * style.json and the voxel pack standing in to draw it, so the screens
 * that list styles list them: its name, order and `ui` block over the voxel
 * pack's style.json, so the voxel pack can draw it.
 */
export async function bootedMainInPage(args: readonly string[], options: { store?: MemoryStore; forTool?: boolean; extraStyles?: readonly string[]; begin?: boolean } = {}): Promise<Main> {
  document.body.replaceChildren();
  const main = new Main(null, document.body);
  main.settings = new Settings(options.store ?? new MemoryStore());
  main.options = parse(args);
  main.forTool = options.forTool ?? false;
  main.startInterface();
  main.host.register("voxel", () => new VoxelPack());
  main.host.setStyle("voxel", styleJson("voxel"), assetsOf("voxel"));
  for (const dir of options.extraStyles ?? []) {
    main.host.register(dir, () => new VoxelPack());
    const own = styleJson(dir);
    main.host.setStyle(dir, { ...styleJson("voxel"), name: own.name, order: own.order, ui: own.ui }, assetsOf("voxel"));
  }
  await main.host.prepare("voxel");
  main.styles = main.host.discover();
  if (!main.startWorld(await cityModule(), districtManifest(), districtFeed())) {
    throw new Error("the world did not start");
  }
  if (options.begin !== false) {
    main.begin();
  }
  return main;
}

// ---- The pixel-art pack (W7) ----

/** A host with the pixel-art pack registered and its files loaded. */
export async function pixelHost(): Promise<StyleHost> {
  await cityModule();
  const host = new StyleHost();
  host.register("pixel_art", () => new PixelArtPack());
  host.setStyle("pixel_art", styleJson("pixel_art"), assetsOf("pixel_art"));
  await host.prepare("pixel_art");
  return host;
}

/** The pixel-art pack built on the district's layout, shown by a host. */
export async function pixelPack(): Promise<{ host: StyleHost; pack: PixelArtPack; model: SceneModel; motion: Motion; layout: Dict }> {
  const host = await pixelHost();
  const layout = await districtLayout();
  const model = new SceneModel();
  const motion = new Motion();
  model.apply({ rooms: [], in_transit: [], time_of_day: 720 });
  if (!host.activate("pixel_art", layout, model, motion, 0)) {
    throw new Error("the pixel-art pack was not shown: " + host.lastError);
  }
  return { host, pack: host.pack as PixelArtPack, model, motion, layout };
}

/** main.ts booted on the district with launch options `args` and the pixel-art pack shown, without a page (as bootedMain). */
export async function bootedPixelMain(args: readonly string[]): Promise<Main> {
  const main = new Main(null, standInPage());
  main.options = parse(args);
  main.host.register("pixel_art", () => new PixelArtPack());
  main.host.setStyle("pixel_art", styleJson("pixel_art"), assetsOf("pixel_art"));
  await main.host.prepare("pixel_art");
  if (!main.startWorld(await cityModule(), districtManifest(), districtFeed())) {
    throw new Error("the world did not start");
  }
  main.activate("pixel_art");
  if (main.host.packDir !== "pixel_art") {
    throw new Error("the pixel-art pack was not shown: " + main.host.lastError);
  }
  return main;
}

/**
 * The 3D packs this build has, by folder: what a Godot test that loops over
 * the styles loops over here (the pixel-art pack is not one of them).
 */
export const PACKS_3D: Readonly<Record<string, () => Pack3D>> = {
  lowpoly_tropical: () => new LowpolyTropicalPack(),
  voxel: () => new VoxelPack(),
  anime_cel: () => new AnimeCelPack(),
  solarpunk: () => new SolarpunkPack(),
  neon_noir: () => new NeonNoirPack(),
};

/** The folders of the 3D packs, in the order the host finds them (by their `order`). */
export const STYLES_3D: readonly string[] = Object.keys(PACKS_3D);

/** A host with the 3D packs `dirs` registered and their files loaded. */
export async function hostWith(dirs: readonly string[] = STYLES_3D): Promise<StyleHost> {
  await cityModule();
  const host = new StyleHost();
  for (const dir of dirs) {
    host.register(dir, PACKS_3D[dir]);
    host.setStyle(dir, styleJson(dir), assetsOf(dir));
    await host.prepare(dir);
  }
  return host;
}

/** The 3D pack in folder `dir` built on the district's layout, shown by a host. */
export async function packOf(dir: string): Promise<{ host: StyleHost; pack: Pack3D; model: SceneModel; motion: Motion; layout: Dict }> {
  const host = await hostWith([dir]);
  const layout = await districtLayout();
  const model = new SceneModel();
  const motion = new Motion();
  if (!host.activate(dir, layout, model, motion, 0)) {
    throw new Error(`the ${dir} pack was not shown: ` + host.lastError);
  }
  return { host, pack: host.pack as Pack3D, model, motion, layout };
}

/** Every pack this build has, by folder: the 3D packs and the pixel-art pack. */
export const PACKS: Readonly<Record<string, () => StylePack>> = { ...PACKS_3D, pixel_art: () => new PixelArtPack() };

/**
 * main.ts booted in a page (as bootedMainInPage) with every pack of this
 * build registered under its own style.json and drawn by its own pack, and
 * the packs of `prepared` (by default the one `--style` names, else voxel)
 * loaded: what a Godot test that boots main.gd in a style boots.
 */
export async function bootedMainInStyle(args: readonly string[], options: { store?: MemoryStore; forTool?: boolean; prepared?: readonly string[]; begin?: boolean } = {}): Promise<Main> {
  document.body.replaceChildren();
  const main = new Main(null, document.body);
  main.settings = new Settings(options.store ?? new MemoryStore());
  main.options = parse(args);
  main.forTool = options.forTool ?? false;
  // The sample station's recording, read from the Godot project, as a
  // workstation's computer asks for it.
  main.readStationFile = async (path: string): Promise<Uint8Array | null> => sampleFiles().read(path);
  main.startInterface();
  for (const [dir, make] of Object.entries(PACKS)) {
    main.host.register(dir, make);
    main.host.setStyle(dir, styleJson(dir), assetsOf(dir));
  }
  await cityModule();
  for (const dir of options.prepared ?? [main.options.style !== "" ? main.options.style : "voxel"]) {
    await main.host.prepare(dir);
  }
  main.styles = main.host.discover();
  if (!main.startWorld(await cityModule(), districtManifest(), districtFeed())) {
    throw new Error("the world did not start");
  }
  if (options.begin !== false) {
    main.begin();
  }
  return main;
}

// ---- The displays' panels and the map (W5) ----

/** The district's sample panels by their names beside the manifest ("panels/square-notices.json"), as main.ts fetches them. */
export function districtPanels(): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of ["guild-hall.json", "library-shelves.json", "square-notices.json"]) {
    out.set(`panels/${name}`, readFileSync(join(DISTRICT, "panels", name), "utf8"));
  }
  return out;
}

/**
 * main.ts booted without a page on the district, its sample panels read,
 * with launch options `args` and style `style` shown (a 3D pack or pixel
 * art): as Godot's tests boot main.gd, the displays showing their panels.
 */
export async function bootedStyle(style: string, args: readonly string[] = ["--crowd=0", "--as=none"]): Promise<Main> {
  const main = new Main(null, standInPage());
  main.options = parse([...args, "--style=" + style]);
  main.host.register(style, style === "pixel_art" ? () => new PixelArtPack() : PACKS_3D[style]);
  main.host.setStyle(style, styleJson(style), assetsOf(style));
  await main.host.prepare(style);
  if (!main.startWorld(await cityModule(), districtManifest(), districtFeed(), districtPanels())) {
    throw new Error("the world did not start");
  }
  main.activate(style);
  if (main.host.packDir !== style) {
    throw new Error(`the ${style} pack was not shown: ` + main.host.lastError);
  }
  return main;
}

/**
 * main.ts booted in a page (a happy-dom test) on the district with its
 * sample panels read, style `style` shown and launch options `args`, as
 * `bootedMainInPage` boots it: settings in memory, the interface in the
 * body, and the rest of the boot run (`begin`).
 */
export async function bootedInPageWithPanels(args: readonly string[], style = "voxel"): Promise<Main> {
  document.body.replaceChildren();
  const main = new Main(null, document.body);
  main.settings = new Settings(new MemoryStore());
  main.options = parse([...args, "--style=" + style]);
  main.startInterface();
  main.host.register(style, style === "pixel_art" ? () => new PixelArtPack() : PACKS_3D[style]);
  main.host.setStyle(style, styleJson(style), assetsOf(style));
  await main.host.prepare(style);
  main.styles = main.host.discover();
  if (!main.startWorld(await cityModule(), districtManifest(), districtFeed(), districtPanels())) {
    throw new Error("the world did not start");
  }
  main.begin();
  return main;
}
