// Which of the pixel-art pack's files it loads at run time, read from its
// style.json as pack.ts and townscape.ts read it. This file follows no
// GDScript file: Godot loads a picture the moment the pack asks for it,
// and a page has to fetch them all before the pack is built (the pack's
// assetPaths), and a build of the site has to know which to copy
// (tools/pack_files.ts). Both ask here, so the two lists are one. It
// imports nothing, so the build's own script can read it.
//
// Only day pictures are listed: a night twin is drawn from its day picture
// through the palette (pixel_kit.ts), so it is never fetched.

/** The kit's own data: the anchors, the sprites' notes and the palette. */
export const KIT_DATA = ["assets/anchors.json", "assets/kit.json", "assets/palette.json"];

/** The façade modules a building's sides are laid from (townscape.gd facade_plan), and its corners. */
const FACADE = ["door_l", "door_m", "door_r", "low", "plain", "wall_0", "wall_1"];
/** The pieces of a sawtooth roof (townscape.gd _roof). */
const SAWTOOTH = ["roof_mid", "roof_n", "roof_s"];
/** The bridge's 1 m slices (townscape.gd bridge). */
const BRIDGE = ["end_e_0", "end_e_1", "end_w_0", "end_w_1", "span_0", "span_1", "span_2", "span_3"];

/** Every file of the pixel-art pack `style` loads at run time, as paths under its folder. */
export function pixelFiles(style: Record<string, any>): string[] {
  const out = new Set<string>(KIT_DATA);
  // Every picture style.json names, wherever it names it.
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      if (v.startsWith("assets/") && v.endsWith(".png")) {
        out.add(v);
      }
    } else if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (v !== null && typeof v === "object") {
      Object.values(v).forEach(walk);
    }
  };
  for (const key of ["occupants", "seats", "rooms", "exteriors", "props", "headlines", "badges", "ground", "scenery"]) {
    walk(style[key]);
  }
  // The pictures the townscape asks for by name in a folder style.json names.
  for (const ext of Object.values(style.exteriors ?? {}) as Record<string, any>[]) {
    if (typeof ext.folder !== "string") {
      continue;
    }
    const folder = `assets/${ext.folder}`;
    for (const prefix of ["s_", "e_"]) {
      for (const name of [...FACADE, ...(ext.banners === true ? ["banner"] : [])]) {
        out.add(`${folder}/${prefix}${name}.png`);
      }
    }
    out.add(`${folder}/corner.png`);
    out.add(`${folder}/corner_low.png`);
    if (ext.roof === "sawtooth") {
      for (const name of SAWTOOTH) {
        out.add(`${folder}/${name}.png`);
      }
    }
  }
  const bridge = style.scenery?.bridge?.folder;
  if (typeof bridge === "string") {
    for (const name of BRIDGE) {
      out.add(`assets/${bridge}/${name}_back.png`);
      out.add(`assets/${bridge}/${name}_front.png`);
    }
  }
  return [...out].sort();
}
