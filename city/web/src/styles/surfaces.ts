// Follows city/godot/styles/surfaces.gd.
//
// What a display's surface says in the world at each level of detail
// (interactions spec section 2; integration plan section 4.1):
// - far: only its chip, the kind's name, and "Sample" for sample content;
// - within NEAR_M metres: its headlines, the first few items;
// - open: the overlay (PanelScreen) shows everything, and the surface keeps
//   its headlines.
// A surface never says anything the overlay lacks: every line here is one
// PanelScreen shows too. Packs draw the text; this says what it is.
//
// Below the port, `Label3D` stands in for Godot's node of that name, which
// the 3D packs draw a surface's text with: it follows no GDScript file.

import { CanvasTexture, FrontSide, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import type { Dict } from "../core/gd";
import { Vec2, degToRad, posmod, roundi } from "../core/gd";
import { point } from "../core/motion";

/** Within this many metres of the player (or the camera, with no player) a surface draws its headlines. */
export const NEAR_M = 8.0;
export const FAR = "far";
export const NEAR = "near";
export const OPEN = "open";
/** The mark sample content carries in every view. */
export const SAMPLE = "Sample";

/** A display's surface, as `ofLayout` gives it (with its panel, level and node once a pack has it). */
export interface Surface extends Dict {
  id: string;
  kind: string;
  name: string;
  /** The display anchor, ground cm. */
  pos: Vec2;
  /** The way its text faces, degrees. */
  facing: number;
  /** Cm above the ground. */
  height: number;
  size: { w: number; d: number };
}

/**
 * Where a point in a placement's own frame (cm) lies in the world, as the
 * core rotates it (city-core footprint::world_point): by `facing` with its
 * sine and cosine fixed to 2^16, rounding down. Interact.world_point, which
 * the player's port of interact.gd carries too.
 */
export function worldPoint(at: Vec2, facing: number, local: Vec2): Vec2 {
  const t = degToRad(posmod(facing, 360));
  const s = roundi(Math.sin(t) * 65536.0);
  const c = roundi(Math.cos(t) * 65536.0);
  const lx = Math.trunc(local.x);
  const lz = Math.trunc(local.y);
  return new Vec2(Math.trunc(at.x) + Math.floor((lx * c - lz * s) / 65536), Math.trunc(at.y) + Math.floor((lx * s + lz * c) / 65536));
}

export const Surfaces = {
  NEAR_M,
  FAR,
  NEAR,
  OPEN,
  SAMPLE,
  level,
  ofLayout,
  text,
  headlines,
};

/** The level of detail for a surface `distanceM` metres away, `open` while its overlay is shown. */
export function level(distanceM: number, open: boolean): string {
  if (open) {
    return OPEN;
  }
  return distanceM <= NEAR_M ? NEAR : FAR;
}

/**
 * Every display in `layout` (the core's layout): the placements whose
 * catalogue kind (`kinds`, StylePack.kinds()) has a display anchor, each
 * {id, kind, name (the kind's), pos (the display anchor, ground cm),
 * facing (the way its text faces, the surface's outward normal, degrees),
 * height (cm above the ground), size ({w, d}: its width and height, cm)},
 * in placement ID order. Their panels are added by the caller.
 */
export function ofLayout(layout: Dict, kinds: Readonly<Record<string, Dict>>): Surface[] {
  const out: Surface[] = [];
  for (const d of layout.city?.districts ?? []) {
    for (const p of d.placements ?? []) {
      const kind: Dict = kinds[String(p.kind)] ?? {};
      for (const a of kind.anchors ?? []) {
        if (a.type !== "display") {
          continue;
        }
        const facing = p.facing !== null && p.facing !== undefined ? Math.trunc(Number(p.facing)) : 0;
        const size: Dict = a.size ?? { w: 100, d: 100 };
        out.push({
          id: String(p.id),
          kind: String(kind.id),
          name: String(kind.name ?? kind.id),
          pos: worldPoint(point(p.at), facing, point(a.at)),
          facing: posmod(facing + Math.trunc(Number(a.facing ?? 0)), 360),
          height: Math.trunc(Number(a.height ?? 0)),
          size: { w: Math.trunc(Number(size.w)), d: Math.trunc(Number(size.d)) },
        });
        break;
      }
    }
  }
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

/**
 * What `surface` (see ofLayout, with its `panel`, {} when unbound) says at
 * `level_`: far, its chip; near or open, "Sample" for sample content, its
 * title (the kind's name when it shows nothing) and at most `maxLines`
 * headlines. A plaque's headline is its title alone; its text is for the
 * overlay.
 */
export function text(surface: Dict, level_: string, maxLines: number): string {
  const panel: Dict = surface.panel ?? {};
  const sample = panel.sample === true;
  const name = String(surface.name ?? "");
  if (level_ === FAR) {
    return name + (sample ? " · " + SAMPLE : "");
  }
  const lines: string[] = [];
  if (sample) {
    lines.push(SAMPLE);
  }
  lines.push(Object.keys(panel).length > 0 ? String(panel.title ?? name) : name);
  lines.push(...headlines(panel).slice(0, Math.max(0, maxLines)));
  return lines.join("\n");
}

/** A panel's headlines, one an item, as the overlay heads them: a notice's date and headline, a spine's title; none for a plaque. */
export function headlines(panel: Dict): string[] {
  switch (String(panel.type ?? "")) {
    case "Notices":
      return (panel.items ?? []).map((n: Dict) => `${n.date ?? ""} · ${n.headline ?? ""}`);
    case "Shelf":
      return (panel.spines ?? []).map((s: Dict) => String(s.title ?? ""));
    default:
      return [];
  }
}

// ---- Label3D ----

/** A canvas for measuring text, made once; null without a page. */
let measurer: CanvasRenderingContext2D | null | undefined;

function measuringContext(): CanvasRenderingContext2D | null {
  if (measurer === undefined) {
    measurer = null;
    if (typeof document !== "undefined") {
      try {
        measurer = document.createElement("canvas").getContext("2d");
      } catch {
        measurer = null;
      }
    }
  }
  return measurer;
}

/**
 * `line`'s width in CSS font `font` (as Font.get_string_size), and the
 * face's height; without a page that draws, reckoned at 0.55 of the size
 * a letter and 1.2 a line, `size` being the font's size in pixels.
 */
export function measureLine(line: string, font: string, size: number): Vec2 {
  const g = measuringContext();
  if (g === null) {
    return new Vec2(line.length * size * 0.55, Math.ceil(size * 1.2));
  }
  g.font = font;
  const m = g.measureText(line);
  const h = (m.fontBoundingBoxAscent ?? 0) + (m.fontBoundingBoxDescent ?? 0);
  return new Vec2(m.width, h > 0 ? Math.ceil(h) : Math.ceil(size * 1.2));
}

/**
 * Godot's Label3D, as the 3D packs draw a display's text with it: flat
 * text on a quad that reads from its +Z side, a pixel of its font
 * `pixelSize` metres, wrapped by word to `width` pixels (AUTOWRAP_WORD_SMART),
 * each line centred, its top edge at the node's origin (VERTICAL_ALIGNMENT_TOP),
 * in `modulate` over an outline of `outlineSize` pixels, unlit and drawn
 * on one side. Without a page (the unit tests) it keeps its text and
 * measures it by a rule of thumb, drawing nothing.
 */
export class Label3D extends Mesh<PlaneGeometry, MeshBasicMaterial> {
  /** CSS font family. */
  font = "system-ui, sans-serif";
  fontWeight = 400;
  fontSize = 32;
  /** Metres a pixel. */
  pixelSize = 0.01;
  /** The wrap width, in pixels. */
  width = 500;
  modulate = "#FFFFFF";
  outlineModulate = "rgba(0, 0, 0, 0.8)";
  outlineSize = 8;
  private shown = "";
  private drawnKey = "";

  constructor() {
    super(new PlaneGeometry(1, 1), new MeshBasicMaterial({ transparent: true, depthWrite: false, side: FrontSide, fog: false }));
    this.userData.noBatch = true;
    this.castShadow = false;
    this.receiveShadow = false;
    this.visible = false;
  }

  get text(): string {
    return this.shown;
  }

  set text(value: string) {
    this.shown = value;
    this.redraw();
  }

  /** The CSS font at `size` pixels. */
  cssFont(size: number): string {
    return `${this.fontWeight} ${size}px ${this.font}`;
  }

  /** The height of a line at `size` pixels: the face's ascent and descent. */
  lineHeight(size: number): number {
    const g = measuringContext();
    if (g === null) {
      return Math.ceil(size * 1.2);
    }
    g.font = this.cssFont(size);
    const m = g.measureText("Hg");
    const h = (m.fontBoundingBoxAscent ?? 0) + (m.fontBoundingBoxDescent ?? 0);
    return h > 0 ? Math.ceil(h) : Math.ceil(size * 1.2);
  }

  /** How wide `line` is at `size` pixels. */
  lineWidth(line: string, size: number): number {
    const g = measuringContext();
    if (g === null) {
      return line.length * size * 0.55;
    }
    g.font = this.cssFont(size);
    return g.measureText(line).width;
  }

  /**
   * `text` broken into the lines it shows at `size`: at each newline, and
   * between words where a line would be wider than `width`; a word wider
   * than that alone is broken where it must be (Godot's adaptive break).
   */
  wrap(text: string, size: number): string[] {
    const out: string[] = [];
    for (const paragraph of text.split("\n")) {
      const words = paragraph.split(" ").filter((w) => w !== "");
      if (words.length === 0) {
        out.push("");
        continue;
      }
      let line = "";
      for (const word of words) {
        const tried = line === "" ? word : `${line} ${word}`;
        if (this.lineWidth(tried, size) <= this.width || line === "") {
          line = tried;
        } else {
          out.push(line);
          line = word;
        }
        // A word too wide alone is cut, letter by letter.
        while (this.lineWidth(line, size) > this.width && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && this.lineWidth(line.slice(0, cut), size) > this.width) {
            cut -= 1;
          }
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
      out.push(line);
    }
    return out;
  }

  /** The size, in its own pixels, of `text` at `size` as it wraps it (Font.get_multiline_string_size). */
  textSize(text: string, size: number): Vec2 {
    const lines = this.wrap(text, size);
    let w = 0;
    for (const line of lines) {
      w = Math.max(w, this.lineWidth(line, size));
    }
    return new Vec2(Math.ceil(w), lines.length * this.lineHeight(size));
  }

  /** Draws the text again, as it is now; nothing when nothing changed, or without a page. */
  redraw(): void {
    const key = `${this.shown}|${this.fontSize}|${this.width}|${this.font}|${this.modulate}`;
    if (key === this.drawnKey) {
      return;
    }
    this.drawnKey = key;
    if (this.shown === "" || typeof document === "undefined") {
      this.visible = false;
      return;
    }
    const lines = this.wrap(this.shown, this.fontSize);
    const lineHeight = this.lineHeight(this.fontSize);
    const pad = Math.ceil(this.outlineSize / 2) + 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(this.width) + pad * 2);
    canvas.height = Math.max(1, lineHeight * lines.length + pad * 2);
    const g = canvas.getContext("2d");
    if (g === null) {
      this.visible = false;
      return;
    }
    g.font = this.cssFont(this.fontSize);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    for (let k = 0; k < lines.length; k++) {
      const y = pad + lineHeight * (k + 0.5);
      if (this.outlineSize > 0) {
        g.strokeStyle = this.outlineModulate;
        g.lineWidth = this.outlineSize;
        g.strokeText(lines[k], canvas.width / 2, y);
      }
      g.fillStyle = this.modulate;
      g.fillText(lines[k], canvas.width / 2, y);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = "srgb";
    // Seen from a few metres the text is drawn smaller than its pixels:
    // filtered down through its mipmaps, its strokes keep their weight.
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    this.material.map?.dispose();
    this.material.map = texture;
    this.material.needsUpdate = true;
    // The quad's top edge, less the outline's room, is at the origin.
    const w = canvas.width * this.pixelSize;
    const h = canvas.height * this.pixelSize;
    this.geometry.dispose();
    this.geometry = new PlaneGeometry(w, h);
    this.geometry.translate(0, -h / 2 + pad * this.pixelSize, 0);
    this.visible = true;
  }

  /** Forgets what it last drew, so the next text set is drawn even if the same (a face come in since). */
  forget(): void {
    this.drawnKey = "";
  }

  /** Lets go of its picture. */
  release(): void {
    this.material.map?.dispose();
    this.material.dispose();
    this.geometry.dispose();
  }
}
