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

/** Where each address the page asks under is read from. */
export const ROOTS: Record<string, string> = {
  styles: join(CITY, "godot", "styles"),
  fixtures: join(CITY, "fixtures"),
  glyphs: join(CITY, "godot", "core", "ui", "glyphs"),
  wasm: join(web, "wasm"),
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
};

/** The weather glyphs the HUD shows. */
export const GLYPHS = ["sun.svg", "moon.svg", "rain.svg"];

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
  for (const [dir, pack] of Object.entries(PACKS)) {
    const style = JSON.parse(readFileSync(join(ROOTS.styles, dir, "style.json"), "utf8"));
    add("styles", `${dir}/style.json`);
    for (const path of packFiles(style, pack.prefix, pack.pieces)) {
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
      // A style names a font file itself, or a font resource that names one.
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
  add("wasm", "city_web.wasm");
  return [...out].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}
