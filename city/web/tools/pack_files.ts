// What the site serves beside its own script: the one copy of each file the
// client reads at run time, and where that copy lives in the repository.
// The dev server serves these folders as they are, and a build copies only
// the files listed here: never the .import, .uid, .gd or .md files beside
// them (design, section 3).
//
// A pack's files are worked out by the function the pack itself asks
// (styles/pack_files.ts), so the list cannot drift from what the pack loads.
// This file and what it imports are plain enough for Node to read as they
// are, which is how the build's own script is loaded.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { packFiles } from "../src/styles/pack_files.ts";
import * as Anime from "../src/styles/anime_cel/pieces.ts";
import * as Lit from "../src/styles/lit/pieces.ts";
import * as Lowpoly from "../src/styles/lowpoly_tropical/pieces.ts";
import { KIT_PREFIX, PIECES } from "../src/styles/voxel/pieces.ts";
import { pixelFiles } from "../src/styles/pixel_art/files.ts";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CITY = resolve(web, "..");

/**
 * The packs this build has, by folder name (main.ts registers the same):
 * where each keeps its kit, and the pieces its town asks for by name. A
 * test holds this list to what each pack says it loads.
 */
export const PACKS: Record<string, { prefix: string; pieces: readonly string[] }> = {
  voxel: { prefix: KIT_PREFIX, pieces: PIECES },
  lowpoly_tropical: { prefix: Lowpoly.KIT_PREFIX, pieces: Lowpoly.PIECES },
  anime_cel: { prefix: Anime.KIT_PREFIX, pieces: Anime.PIECES },
  solarpunk: { prefix: Lit.KIT_PREFIX, pieces: Lit.PIECES },
  neon_noir: { prefix: Lit.KIT_PREFIX, pieces: Lit.PIECES },
};

/** The 2D packs this build has, by folder name, and how each lists its files (the pack's own assetPaths). */
export const PACKS_2D: Record<string, (style: Record<string, any>) => string[]> = {
  pixel_art: pixelFiles,
};

/** Where each address the page asks under is read from. */
export const ROOTS: Record<string, string> = {
  styles: join(CITY, "godot", "styles"),
  fixtures: join(CITY, "fixtures"),
  glyphs: join(CITY, "godot", "core", "ui", "glyphs"),
  map: join(CITY, "godot", "core", "map", "icons"),
  wasm: join(web, "wasm"),
  sample_station: join(CITY, "godot", "sample_station"),
};

/**
 * The licence texts the site carries in `licenses/`, where the About screen
 * reads them (as a package stages them beside its executable): the
 * project's licence and the web build's third-party notices, which
 * city/scripts/third_party_notices.py --web writes.
 */
export const LICENCES: Record<string, string> = {
  "LICENSE.txt": join(CITY, "..", "LICENSE"),
  "THIRD-PARTY-NOTICES.txt": join(web, "THIRD-PARTY-NOTICES.txt"),
};

/** The file types the page may be served from those folders. */
export const SERVED: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".jsonl": "application/jsonl",
  ".ttf": "font/ttf",
  ".tres": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".cast": "text/plain; charset=utf-8",
  ".patch": "text/plain; charset=utf-8",
  ".toml": "text/plain; charset=utf-8",
  ".rs": "text/plain; charset=utf-8",
};

/**
 * The sample station's recording (core/station/sample_source.ts's
 * RECORDING_FILES, which a test holds this to): the station computer reads
 * it the first time a computer opens, with every workspace file its
 * `files.json` lists. Not its `tools/` or `README.md`.
 */
export const RECORDING_FILES = ["station.json", "health.json", "files.json", "changeset.json", "diff.patch", "logs.txt", "terminal.cast", "chat.json", "work.json"];

/** The workspace files the recording's `files.json` lists, by their paths under `files/`. */
export function recordingWorkspace(): string[] {
  const listings = JSON.parse(readFileSync(join(ROOTS.sample_station, "files.json"), "utf8")) as Record<string, { path: string; type: string }[]>;
  return Object.values(listings)
    .flat()
    .filter((e) => e.type === "file")
    .map((e) => `files/${e.path}`)
    .sort();
}

/**
 * The weather glyphs the HUD shows, and the controller's buttons the
 * prompt and hints show (core/ui/input_glyphs.ts).
 */
export const GLYPHS = ["sun.svg", "moon.svg", "rain.svg", ...["a", "b", "x", "y", "back", "start", "ls", "rs", "lb", "rb", "dpad_up", "dpad_down", "dpad_left", "dpad_right", "lt", "rt", "dpad"].map((g) => `${g}.svg`)];

/** The map's four category icons and "you are here" (core/map/map_screen.ts), fetched as the map opens. */
export const MAP_ICONS = ["workshop.svg", "library.svg", "transit.svg", "park.svg", "you.svg"];

/** A font resource of a style's `ui` block as a path under the styles folder. */
function underStyles(res: unknown): string | null {
  const prefix = "res://styles/";
  return typeof res === "string" && res.startsWith(prefix) ? res.slice(prefix.length) : null;
}

/**
 * Every file a build copies, as [address under the site, file to copy].
 */
export function siteFiles(): [string, string][] {
  const out = new Map<string, string>();
  const add = (root: string, path: string): void => {
    out.set(`${root}/${path}`, join(ROOTS[root], path));
  };
  const listed: [string, (style: Record<string, any>) => string[]][] = [
    ...Object.entries(PACKS).map(([dir, pack]): [string, (style: Record<string, any>) => string[]] => [dir, (style) => packFiles(style, pack.prefix, pack.pieces)]),
    ...Object.entries(PACKS_2D),
  ];
  for (const [dir, files] of listed) {
    const style = JSON.parse(readFileSync(join(ROOTS.styles, dir, "style.json"), "utf8"));
    add("styles", `${dir}/style.json`);
    for (const path of files(style)) {
      add("styles", `${dir}/${path}`);
    }
    // The interface fonts: each font resource, the font file it names, and
    // the licence that travels beside the font.
    for (const key of ["font_display", "font_body"]) {
      const tres = underStyles(style.ui?.[key]);
      if (tres === null || !existsSync(join(ROOTS.styles, tres))) {
        continue;
      }
      add("styles", tres);
      // A face may be named as its font file itself, or as a resource over it.
      const font = /\.(?:ttf|otf)$/.test(tres) ? tres : underStyles(/path="([^"]+\.(?:ttf|otf))"/.exec(readFileSync(join(ROOTS.styles, tres), "utf8"))?.[1]);
      if (font !== null) {
        add("styles", font);
        for (const beside of readdirSync(dirname(join(ROOTS.styles, font)))) {
          if (beside.endsWith(".txt")) {
            add("styles", `${dirname(font)}/${beside}`);
          }
        }
      }
    }
  }
  for (const [dir] of listed) {
    const style = JSON.parse(readFileSync(join(ROOTS.styles, dir, "style.json"), "utf8"));
    // The style picker's preview, and the interface's frame (a nine-slice).
    if (existsSync(join(ROOTS.styles, dir, "assets", "preview.png"))) {
      add("styles", `${dir}/assets/preview.png`);
    }
    const frame = underStyles(style.ui?.frame?.texture);
    if (frame !== null && existsSync(join(ROOTS.styles, frame))) {
      add("styles", frame);
    }
  }
  add("styles", "tram_layout.json");
  add("fixtures", "district/manifest.json");
  add("fixtures", "district/feed.jsonl");
  for (const panel of readdirSync(join(ROOTS.fixtures, "district", "panels")).sort()) {
    if (panel.endsWith(".json")) {
      add("fixtures", `district/panels/${panel}`);
    }
  }
  for (const glyph of GLYPHS) {
    add("glyphs", glyph);
  }
  for (const icon of MAP_ICONS) {
    add("map", icon);
  }
  add("wasm", "city_web.wasm");
  for (const [name, file] of Object.entries(LICENCES)) {
    out.set(`licenses/${name}`, file);
  }
  for (const name of [...RECORDING_FILES, ...recordingWorkspace()]) {
    add("sample_station", name);
  }
  return [...out].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}
