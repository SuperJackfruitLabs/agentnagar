// The pixel kit's pictures as the pack draws them. This file follows no
// GDScript file: it stands in for Godot's ResourceLoader and texture
// importer, for this pack alone.
//
// Every picture in the kit is drawn in the 32 colours of assets/palette.json
// and is fully opaque or fully clear, and every sprite but the status icons
// has a night twin (`<name>_night.png`) that is its day picture mapped
// through the palette's night colours, pixel for pixel. The tests hold the
// kit to all three (pixel_pack.test.ts). So the client decodes each day
// picture once into palette indices, packs them into atlas pages of one byte
// a pixel, and draws a sprite or its night twin from the same pixels through
// the palette-swap shader (palette_swap.ts), which is how pack.gd already
// draws the baked ground. The night twins are never fetched.

import type { Assets } from "../../core/assets";
import { IndexImage, Texture2D, colour } from "./canvas";
import type { Colour } from "./canvas";
import type { Picture } from "./png";
import { decodePng } from "./png";

/** The width and height of an atlas page, in pixels. */
export const PAGE = 4096;

/** Whether the kit has a night twin for day picture `path` (under the pack's folder). */
export function hasNightTwin(path: string): boolean {
  return path.endsWith(".png") && !path.endsWith("_night.png") && !path.startsWith("assets/icons/") && !path.startsWith("assets/ui/");
}

/** The day picture a night twin's path names, or null for a day path. */
export function dayOf(path: string): string | null {
  return path.endsWith("_night.png") ? path.slice(0, -"_night.png".length) + ".png" : null;
}

/** The palette: index 1 + each colour's name's place in sorted order; 0 is empty (pack.gd _palette_material). */
export class Palette {
  readonly names: string[];
  /** Day and night colours by index, as 0-1 components; index 0 is clear. */
  readonly day: Colour[] = [colour(0, 0, 0, 0)];
  readonly night: Colour[] = [colour(0, 0, 0, 0)];
  /** A day colour as 0xRRGGBB -> its index. */
  readonly index = new Map<number, number>();
  /** Day colour hex -> night colour hex (lowercase "#rrggbb"). */
  readonly raw: Record<string, [string, string]>;

  constructor(json: Record<string, [string, string]>) {
    this.raw = json;
    this.names = Object.keys(json).sort();
    for (let k = 0; k < this.names.length; k++) {
      const [d, n] = json[this.names[k]];
      const dc = parseHex(d);
      this.day.push(dc);
      this.night.push(parseHex(n));
      this.index.set(rgb24(d), k + 1);
    }
  }
}

function rgb24(hex: string): number {
  return parseInt(hex.replace("#", "").slice(0, 6), 16);
}

function parseHex(hex: string): Colour {
  const v = rgb24(hex);
  return colour(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, 1);
}

/** One atlas page being filled, shelf by shelf. */
class Page {
  readonly image = new IndexImage(PAGE, PAGE);
  private shelfY = 0;
  private shelfH = 0;
  private x = 0;

  /** Where a picture `w` by `h` goes, or null when the page is full. */
  place(w: number, h: number): [number, number] | null {
    if (w > PAGE) {
      return null;
    }
    if (this.x + w > PAGE) {
      this.shelfY += this.shelfH + 1;
      this.shelfH = 0;
      this.x = 0;
    }
    if (this.shelfY + h > PAGE) {
      return null;
    }
    const at: [number, number] = [this.x, this.shelfY];
    this.x += w + 1;
    this.shelfH = Math.max(this.shelfH, h);
    return at;
  }
}

/**
 * The kit of one pack folder: its palette, its anchors and sprite notes, and
 * its pictures as textures, made the first time each is asked for.
 */
export class PixelKit {
  readonly palette: Palette;
  readonly anchors: Record<string, [number, number]>;
  readonly kit: Record<string, any>;
  readonly pages: Page[] = [];
  private readonly textures = new Map<string, Texture2D | null>();
  private readonly pictures = new Map<string, Picture | null>();
  private readonly indexed = new Map<string, IndexImage | null>();

  private constructor(private readonly assets: Assets | null) {
    this.palette = new Palette(this.json("assets/palette.json") ?? {});
    this.anchors = this.json("assets/anchors.json") ?? {};
    this.kit = this.json("assets/kit.json") ?? {};
  }

  private static readonly made = new WeakMap<Assets, PixelKit>();

  /** The kit read from `assets` (one for each pack folder's files, kept between activations). */
  static of(assets: Assets | null): PixelKit {
    if (assets === null) {
      return new PixelKit(null);
    }
    let k = PixelKit.made.get(assets);
    if (k === undefined) {
      k = new PixelKit(assets);
      PixelKit.made.set(assets, k);
    }
    return k;
  }

  /** A JSON file of the pack, parsed; null when it was not read. */
  json<T = any>(path: string): T | null {
    const bytes = this.assets?.bytes(path) ?? null;
    if (bytes === null) {
      return null;
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as T;
    } catch {
      return null;
    }
  }

  /** ResourceLoader.exists: the picture was read, or it is the night twin of one that was. */
  exists(path: string): boolean {
    const day = dayOf(path);
    if (day !== null) {
      return hasNightTwin(day) && this.exists(day);
    }
    return this.assets?.bytes(path) != null;
  }

  /** The picture at `path` (a day picture; a night twin is its day picture mapped through the palette), or null. */
  picture(path: string): Picture | null {
    if (!this.pictures.has(path)) {
      let pic: Picture | null = null;
      const day = dayOf(path);
      if (day !== null) {
        const d = this.exists(path) ? this.picture(day) : null;
        pic = d === null ? null : this.nightPicture(d);
      } else {
        const bytes = this.assets?.bytes(path) ?? null;
        if (bytes !== null) {
          try {
            pic = decodePng(bytes);
          } catch {
            pic = null;
          }
        }
      }
      this.pictures.set(path, pic);
    }
    return this.pictures.get(path) ?? null;
  }

  private nightPicture(d: Picture): Picture {
    const out = new Uint8Array(d.data.length);
    for (let i = 0; i < d.width * d.height; i++) {
      const s = i * 4;
      if (d.data[s + 3] === 0) {
        continue;
      }
      const k = this.palette.index.get((d.data[s] << 16) | (d.data[s + 1] << 8) | d.data[s + 2]) ?? 0;
      const c = k > 0 ? this.palette.night[k] : colour(d.data[s] / 255, d.data[s + 1] / 255, d.data[s + 2] / 255);
      out[s] = Math.round(c.r * 255);
      out[s + 1] = Math.round(c.g * 255);
      out[s + 2] = Math.round(c.b * 255);
      out[s + 3] = d.data[s + 3];
    }
    return { width: d.width, height: d.height, data: out };
  }

  /** A day picture as palette indices (alpha over half: its colour's index; else 0), or null. */
  indices(path: string): IndexImage | null {
    if (!this.indexed.has(path)) {
      const pic = this.picture(path);
      let img: IndexImage | null = null;
      if (pic !== null) {
        img = new IndexImage(pic.width, pic.height);
        for (let i = 0; i < pic.width * pic.height; i++) {
          const s = i * 4;
          if (pic.data[s + 3] > 127) {
            img.data[i] = this.palette.index.get((pic.data[s] << 16) | (pic.data[s + 1] << 8) | pic.data[s + 2]) ?? 0;
          }
        }
      }
      this.indexed.set(path, img);
    }
    return this.indexed.get(path) ?? null;
  }

  /**
   * The texture of the picture at `path` (load(path)): a day picture's
   * region of an atlas page, or a night twin drawn from its day picture's
   * region in the night colours; null when there is no such picture.
   */
  texture(path: string): Texture2D | null {
    if (!this.textures.has(path)) {
      let t: Texture2D | null = null;
      const day = dayOf(path);
      if (day !== null) {
        const d = this.exists(path) ? this.texture(day) : null;
        t = d === null ? null : new Texture2D(path, d.image, d.x, d.y, d.width, d.height, true);
      } else {
        const img = this.indices(path);
        if (img !== null) {
          const [page, x, y] = this.allocate(img.width, img.height);
          const dst = page.image;
          for (let row = 0; row < img.height; row++) {
            dst.data.set(img.data.subarray(row * img.width, (row + 1) * img.width), (y + row) * PAGE + x);
          }
          dst.version += 1;
          t = new Texture2D(path, dst, x, y, img.width, img.height, false);
        }
      }
      this.textures.set(path, t);
    }
    return this.textures.get(path) ?? null;
  }

  /** Loads every picture of `paths` at once, tallest first, so the atlas packs tightly. */
  preload(paths: Iterable<string>): void {
    const wanted = [...new Set(paths)].filter((p) => p.endsWith(".png") && !this.textures.has(p));
    const sized = wanted.map((p) => [p, this.indices(p)] as const).filter((e) => e[1] !== null);
    sized.sort((a, b) => (b[1] as IndexImage).height - (a[1] as IndexImage).height || (a[0] < b[0] ? -1 : 1));
    for (const [p] of sized) {
      this.texture(p);
    }
  }

  private allocate(w: number, h: number): [Page, number, number] {
    for (const page of this.pages) {
      const at = page.place(w, h);
      if (at !== null) {
        return [page, at[0], at[1]];
      }
    }
    const page = new Page();
    this.pages.push(page);
    const at = page.place(w, h) ?? [0, 0];
    return [page, at[0], at[1]];
  }
}
