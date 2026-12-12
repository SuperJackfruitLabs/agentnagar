// Follows city/godot/styles/pixel_art/pack.gd.
//
// 08 Pixel art: an isometric 2D district drawn from the pre-rendered kit
// (city/tools/styles/pixel: Blender models rendered orthographically,
// snapped to the 32-colour palette, outlined and dithered; placement
// conventions in assets/kit.json). One metre east is (+16, +8) px, one
// metre south (-16, +8), one metre up 16 px. Every sprite stands on a
// ground point and y-sorts there; every sprite has a night twin.
//
// The ground is 1 m cells baked into 16 x 16 m chunk images (the river in
// two shimmer frames), cropped to what they cover and stored as palette
// indices, one byte a pixel; a palette-swap shader draws them by day or,
// with the night twins' colours, after dark.
//
// The pack builds the same tree of 2D nodes pack.gd builds (canvas.ts) and
// a renderer of its own (draw.ts) draws it with three.js in Godot's order;
// what differs from Godot's renderer is said there.
//
// Pixel art shows no live feed: its screen is a handful of pixels, and
// glows instead (monitor.ts).

import { OrthographicCamera } from "three";
import type { Camera, Object3D } from "three";
import * as CityGeometry from "../../core/city_geometry";
import type { Dict } from "../../core/gd";
import { Rect2, Vec2, Xform2, clampf, colourHtml, degToRad, fposmod, hashString, hashVector2i, moveToward, posmod, radToDeg, roundi, smoothstep } from "../../core/gd";
import { point } from "../../core/motion";
import * as PlayerMarker from "../../core/player_marker";
import type { SpriteSoftSet } from "../../core/soft_contacts";
import { DOOR_S, MAP_LETTERBOX, STICK_DRAG_PX_PER_S, StylePack, callDeferred } from "../style_pack";
import type { MapPicture, ScreenShown } from "../style_pack";
import * as Surfaces from "../surfaces";
import { UiTheme } from "../../core/ui/ui_theme";
import type { Colour } from "./canvas";
import {
  AnimatedSprite2D,
  AtlasTexture,
  IndexImage,
  Label2D,
  Line2D,
  Node2D,
  PaletteMaterial,
  PointLight2D,
  Polygon2D,
  Sprite2D,
  SpriteFrames,
  Texture2D,
  colour,
} from "./canvas";
import { PixelDraw } from "./draw";
import { pixelFiles } from "./files";
import { PixelKit } from "./pixel_kit";
import type { Picture } from "./png";
import { RainOverlay } from "./rain_overlay";
import type { Shell } from "./townscape";
import { Townscape, cellKey, cellOf, iso } from "./townscape";

/** Seconds between the river's two shimmer frames. */
export const SHIMMER_S = 0.7;
/** Ground chunk size in cells. */
export const CHUNK = 16;
/** Height of a lamp's lantern above its ground point, in metres. */
export const LAMP_LIGHT_M = 3.4;
/** A catenary mast's width in pixels: 4 px is 25 cm. */
export const MAST_PX = 4.0;
/**
 * A pixel chip or label's z-index: above every world sprite (0, ground
 * -10, roads and rails -9), so a wall, a roof or a lamp in front of it in
 * the y-sort never cuts it. Chips and tags still order among themselves by
 * y, since they share this one index.
 */
export const LABEL_Z = 10;
/** The pixels between a display label's lines. */
export const SURFACE_LINE_GAP_PX = 2;
/** The widest line a display's label holds, in pixels: 22 of the pixel font's 8 px letters. */
export const LABEL_MAX_PX = 176.0;
/** The plate's border round its label, and the gap under it, over the face. */
export const SURFACE_MARGIN_PX = 4;
export const SURFACE_GAP_PX = 2;
/** Pixels a metre the map's plan is drawn at before it is scaled up: 4 (1 px is 25 cm). */
export const MAP_PX_PER_M = 4.0;
/** Palette name, by the plan's own vocabulary for what it paints. */
export const MAP_PALETTE: Readonly<Record<string, string>> = {
  lawn: "leaf_light",
  water: "water",
  water_bank: "water_light",
  street: "grey",
  kerb: "dark",
  tram_rail: "outline",
  bridge_deck: "sand_light",
  block: "stone",
  outline: "outline",
  tree_a: "leaf",
  tree_b: "leaf_dark",
  plaza: "sand_light",
  park: "leaf",
  path: "sand",
  planks: "wood",
  planks_seam: "wood_dark",
};
/** A building's roof colour on the plan, by its kind; any other reads as stone. */
export const MAP_ROOF: Readonly<Record<string, string>> = { "guild-hall": "brick", library: "night_blue2" };
export const MAP_DEFAULT_ROOF = "stone";
/** How far from its centre, in pixels, a tree's round crown reaches. */
export const MAP_TREE_RADIUS_PX = 3;
/** The kinds the plan shows as a tree's dot. */
export const MAP_TREE_KINDS = ["street-tree", "palm"];
/** A great tree draws at its real crown radius. */
export const MAP_ROOM_TREE_RADIUS_M = 4.6;

/** "rrggbb" of a colour of the canvas. */
export function colourHex(c: Colour): string {
  const b = (v: number): string => Math.round(clampf(v, 0, 1) * 255).toString(16).padStart(2, "0");
  return b(c.r) + b(c.g) + b(c.b);
}

/** A colour of the canvas from "#rrggbb". */
export function htmlColour(hex: string): Colour {
  const h = hex.replace("#", "");
  const n = (i: number): number => parseInt(h.slice(i, i + 2), 16) / 255;
  return colour(n(0), n(2), n(4), h.length >= 8 ? n(6) : 1);
}

/** The plan's picture: RGBA bytes, painted pixel by pixel (Godot's Image, as _map_paint uses it). */
export class PlanImage {
  readonly data: Uint8ClampedArray;

  constructor(
    readonly width: number,
    readonly height: number,
    fill: Colour | null = null,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
    if (fill !== null) {
      this.fillRect(new Rect2(0, 0, width, height), fill);
    }
  }

  set(x: number, y: number, c: Colour): void {
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) {
      const i = (y * this.width + x) * 4;
      this.data[i] = Math.round(c.r * 255);
      this.data[i + 1] = Math.round(c.g * 255);
      this.data[i + 2] = Math.round(c.b * 255);
      this.data[i + 3] = Math.round(c.a * 255);
    }
  }

  /** The colour at a pixel, as "rrggbb". */
  hexAt(x: number, y: number): string {
    const i = (y * this.width + x) * 4;
    return [0, 1, 2].map((k) => this.data[i + k].toString(16).padStart(2, "0")).join("");
  }

  fillRect(r: Rect2, c: Colour): void {
    const x0 = Math.max(0, r.x);
    const y0 = Math.max(0, r.y);
    const x1 = Math.min(this.width, r.x + r.w);
    const y1 = Math.min(this.height, r.y + r.h);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        this.set(x, y, c);
      }
    }
  }

  /** The 1 px border of `r` (clipped to the image). */
  outlineRect(r: Rect2, c: Colour): void {
    if (r.w <= 0 || r.h <= 0) {
      return;
    }
    for (let x = r.x; x < r.endX; x++) {
      this.set(x, r.y, c);
      this.set(x, r.endY - 1, c);
    }
    for (let y = r.y; y < r.endY; y++) {
      this.set(r.x, y, c);
      this.set(r.endX - 1, y, c);
    }
  }

  /** Scaled by nearest-neighbour to `w` by `h`, as Godot's Image.resize with INTERPOLATE_NEAREST. */
  resized(w: number, h: number): PlanImage {
    const out = new PlanImage(w, h);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(this.height - 1, Math.floor((y * this.height) / h));
      for (let x = 0; x < w; x++) {
        const sx = Math.min(this.width - 1, Math.floor((x * this.width) / w));
        const i = (sy * this.width + sx) * 4;
        out.data.set(this.data.subarray(i, i + 4), (y * w + x) * 4);
      }
    }
    return out;
  }
}

/** The plan as a map picture: on a canvas where the page has one, its pixels kept either way. */
function imagePicture(image: PlanImage): MapPicture {
  let canvas: HTMLCanvasElement | null = null;
  if (typeof document !== "undefined") {
    canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const g = canvas.getContext?.("2d") ?? null;
    if (g !== null && typeof ImageData !== "undefined") {
      g.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
    }
  }
  return { canvas, width: image.width, height: image.height, colour: "", standIn: false, plan: image };
}
/**
 * A sub-pixel nudge, back in the sort order, for a multi-piece perch's
 * piece drawn at the placement's own point (the fountain's front half), so
 * a sitter at depth 0 always sorts after it.
 */
export const FRONT_HALF_SORT_NUDGE_PX = 0.01;
/** Character sheets: one row per facing, one column per frame, 32 x 40 px. */
export const FRAME = new Vec2(32, 40);
export const DIRECTIONS = 8;
/** name -> [first column, frames, frames a second]. */
export const ANIMS: Readonly<Record<string, [number, number, number]>> = { walk: [0, 6, 7.0], sit: [6, 1, 1.0], idle: [7, 2, 1.2], typing: [9, 2, 5.0] };
/** Where the ground point is in a frame, as an offset from its centre: the feet standing, the seat seated. */
export const STAND_OFFSET = new Vec2(0, -14);
export const SEAT_OFFSET = new Vec2(0, -12);
/** How far the glow goes toward white at the top of the activity pulse. */
export const SCREEN_PULSE_LIGHT = 0.6;
/** How tall the glow over the top of a screen seen from behind is, in pixels. */
export const SCREEN_SPILL_PX = 1.5;
/** Where the view looks from, along the ground: the south-east. */
export const VIEW_FROM = new Vec2(1, 1);
/** The title's pan along the district, in screen pixels a second. */
export const DRIFT_PX_S = 8.0;
/** The clear colour by day and by night. */
export const DAY_CLEAR: Readonly<Colour> = colour(0.62, 0.8, 0.93);
export const NIGHT_CLEAR: Readonly<Colour> = colour(0.09, 0.11, 0.22);

/** A baked chunk: {sprite, tiles, origin, crop, size, day (a texture a frame), frames}. */
export interface Baked {
  sprite: Sprite2D;
  tiles: Map<string, string>;
  origin: Vec2;
  crop: Vec2;
  size: Vec2;
  day: Texture2D[];
  frames: number;
}

interface Meadow {
  sprites: Sprite2D[];
  points: Vec2[];
  id: string;
  reach: number;
}

interface Leaf {
  node: Node2D;
  rest: Vec2;
  near: boolean;
  plusX: boolean;
}

interface Tram {
  leaves: Leaf[];
  door: number;
  doorTo: number;
  side: number;
}

/** Godot's Camera2D, as far as the pack uses it: where it looks and its zoom. */
export class Camera2D {
  position = new Vec2();
  zoom = new Vec2(1, 1);
}

export class PixelArtPack extends StylePack {
  override readonly rawPictures = true;
  static readonly SHIMMER_S = SHIMMER_S;
  static readonly LABEL_Z = LABEL_Z;

  /** The pack's own canvas: the ground and the world under it (the pack node in Godot). */
  readonly canvas = new Node2D("PixelArt");
  world: Node2D | null = null;
  ground: Node2D | null = null;
  camera: Camera2D | null = null;
  kit: PixelKit = PixelKit.of(null);
  anchors: Record<string, [number, number]> = {};
  kitSprites: Record<string, Dict> = {};
  roomRects = new Map<string, Dict>();
  /** [sprite, day texture path] for everything that swaps at night. */
  swappable: [Sprite2D, string][] = [];
  lamps: PointLight2D[] = [];
  private frames = new Map<string, SpriteFrames>();
  night = false;
  zoom = 1;
  /** Whether a right-drag is panning the view (see endDrag). */
  dragging = false;
  /** The district's extent in metres, for the camera presets. */
  district = new Rect2();
  /** Everything placed, scenery included, which the widest framing shows. */
  whole = new Rect2();
  town: Townscape | null = null;
  shells = new Map<string, Shell>();
  footprints = new Map<string, CityGeometry.Building>();
  /** Occupant id -> the building its ground point stands inside now; "" outdoors. */
  private inBuilding = new Map<string, string>();
  /** The base ground: cell -> tile path. */
  cells = new Map<string, string>();
  baked: Baked[] = [];
  groundMaterial: PaletteMaterial | null = null;
  groundBaked = false;
  waterFrame = 0;
  shimmerClock = 0;
  /** Sprites that fell back to the magenta placeholder. */
  placeholders = 0;
  rainOverlay: RainOverlay | null = null;
  /** The clear colour (RenderingServer's default clear colour). */
  clearColour: Colour = { ...DAY_CLEAR };
  /** id -> the occupant's name tag (pack.gd's `labels`). */
  tags = new Map<string, Label2D>();
  /** How many device pixels a CSS pixel is, as the renderer last drew. */
  pixelRatio = 1;
  /** The renderer, made with the world. */
  draw: PixelDraw | null = null;
  private sceneryCells = new Map<number | string, Map<string, string | null>>();
  private sceneryItems: readonly Dict[] = [];
  private groundPlacements = new Map<string, string>();
  private perchSeats = new Map<string, Map<number, { pos: Vec2; facing: number }>>();
  private onPerch = new Map<string, { pos: Vec2; facing: number } | null>();
  private softMeadows: Meadow[] = [];
  private rustleLooks = new Map<string, [(Texture2D | null)[], (Texture2D | null)[], Vec2[]]>();
  private screenFaces = new Map<string, Polygon2D>();
  private trams = new Map<string, Tram>();
  private viewRest = new Vec2();
  drifting = false;
  private driftDir = 1;
  private driftX = 0;
  private flight: { from: Vec2; to: Vec2; seconds: number; elapsed: number } | null = null;
  private readonly threeCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private unlisten: (() => void) | null = null;

  static iso = iso;

  override iso(xM: number, zM: number): Vec2 {
    return iso(xM, zM);
  }

  /** The ground point, in metres, a node stands on (its position in the world). */
  groundOf(n: Node2D): Vec2 {
    const p = n.globalPosition().sub(this.world?.globalPosition() ?? new Vec2());
    return new Vec2((p.x / 16 + p.y / 8) / 2, (p.y / 8 - p.x / 16) / 2);
  }

  override assetPaths(): string[] {
    return pixelFiles(this.style);
  }

  /** load(path) for one of the kit's pictures, or its night twin where it has one. */
  tex(path: string, atNight = false): Texture2D | null {
    let p = this.asset(path);
    if (atNight) {
      const n = p.replace(/\.png$/, "") + "_night.png";
      if (this.kit.exists(n)) {
        p = n;
      }
    }
    return this.kit.exists(p) ? this.kit.texture(p) : null;
  }

  private placeholderTex(): Texture2D {
    return new Texture2D("", new IndexImage(0, 0), 0, 0, 12, 12, false);
  }

  /** A sprite whose generated anchor (its ground point) sits at `at`, drawn `lift` metres up (it still sorts at `at`). */
  sprite(path: unknown, at: Vec2, parent: Node2D, flip = false, lift = 0): Sprite2D {
    const s = new Sprite2D();
    s.centered = false;
    const p = path === null || path === undefined ? null : String(path);
    let t = p !== null ? this.tex(p) : null;
    if (t === null) {
      t = this.placeholderTex();
      s.offset = new Vec2(-6, -12);
      s.userData.placeholder = true;
      this.placeholders += 1;
    } else {
      const a = this.anchors[(p as string).replace(/^assets\//, "")] ?? [t.width / 2, t.height];
      s.offset = new Vec2(-a[0], -a[1] - roundi(lift * 16));
      if (flip) {
        s.flipH = true;
        s.offset.x = -(t.width - a[0]);
      }
      this.swappable.push([s, p as string]);
    }
    s.texture = t;
    s.pos = at;
    parent.add(s);
    return s;
  }

  // ---- The ground, baked ----

  /** A tile's picture by day or night. */
  tileImage(path: string, atNight: boolean): Picture | null {
    const p = this.asset(path);
    const n = p.replace(/\.png$/, "") + "_night.png";
    return this.kit.picture(atNight && this.kit.exists(n) ? n : p);
  }

  /** The palette-swap material all ground chunks share. */
  paletteMaterial(): PaletteMaterial {
    if (this.groundMaterial === null) {
      this.groundMaterial = new PaletteMaterial();
      this.groundMaterial.night = this.night;
    }
    return this.groundMaterial;
  }

  /** A tile as palette indices, with its alpha as the mask to blit by. */
  tileIndices(path: string): [IndexImage, Picture] | [] {
    const idx = this.kit.indices(this.asset(path));
    const src = this.kit.picture(this.asset(path));
    return idx === null || src === null ? [] : [idx, src];
  }

  /**
   * Bakes `tiles` (cell -> tile path) into 16 x 16 m chunk sprites under
   * `parent`, `lift` metres up, shifted by `offset` px. With two frames, a
   * path naming frame 0 ("_0.png") also has a frame 1 (the river).
   */
  bake(tiles: Map<string, string | null>, parent: Node2D, name: string, lift = 0, frameCount = 1, offset = new Vec2()): Node2D {
    const node = new Node2D(name);
    parent.add(node);
    const material = this.paletteMaterial();
    const chunks = new Map<string, { k: [number, number]; tiles: Map<string, string> }>();
    for (const [c, tile] of tiles) {
      if (tile === null) {
        continue;
      }
      const [x, z] = cellOf(c);
      const k: [number, number] = [Math.floor(x / CHUNK), Math.floor(z / CHUNK)];
      const key = `${k[0]},${k[1]}`;
      let chunk = chunks.get(key);
      if (chunk === undefined) {
        chunk = { k, tiles: new Map() };
        chunks.set(key, chunk);
      }
      chunk.tiles.set(c, String(tile));
    }
    const keys = [...chunks.values()].sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1]);
    for (const chunk of keys) {
      const [kx, kz] = chunk.k;
      const origin = new Vec2((kx * CHUNK - kz * CHUNK - CHUNK) * 16, (kx * CHUNK + kz * CHUNK) * 8);
      // Crop the chunk to the tiles it holds.
      let box: Rect2 | null = null;
      for (const c of chunk.tiles.keys()) {
        const [x, z] = cellOf(c);
        const at = iso(x + 0.5, z + 0.5).sub(new Vec2(16, 8)).sub(origin);
        const r = new Rect2(at.x, at.y, 32, 16);
        box = box === null ? r : box.merge(r);
      }
      const b = box as Rect2;
      const s = new Sprite2D();
      s.centered = false;
      s.material = material;
      s.pos = origin.add(b.position).add(offset).sub(new Vec2(0, roundi(lift * 16)));
      const entry: Baked = { sprite: s, tiles: chunk.tiles, origin, crop: b.position, size: new Vec2(b.w, b.h), day: [], frames: frameCount };
      for (let f = 0; f < frameCount; f++) {
        entry.day.push(this.bakeChunk(entry, f));
      }
      s.texture = entry.day[0];
      node.add(s);
      this.baked.push(entry);
    }
    return node;
  }

  private bakeChunk(entry: Baked, frame: number): Texture2D {
    const w = entry.size.x;
    const h = entry.size.y;
    const img = new IndexImage(w, h);
    const origin = entry.origin.add(entry.crop);
    for (const [c, tile] of entry.tiles) {
      const path = frame > 0 ? tile.replace("_0.png", `_${frame}.png`) : tile;
      const pair = this.tileIndices(path);
      if (pair.length === 0) {
        continue;
      }
      const [idx, src] = pair;
      const [x, z] = cellOf(c);
      const at = iso(x + 0.5, z + 0.5).sub(new Vec2(16, 8)).sub(origin);
      // blit_rect_mask: the tile's indices where its own alpha is not clear.
      for (let ty = 0; ty < Math.min(16, idx.height); ty++) {
        const dy = at.y + ty;
        if (dy < 0 || dy >= h) {
          continue;
        }
        for (let tx = 0; tx < Math.min(32, idx.width); tx++) {
          const dx = at.x + tx;
          if (dx < 0 || dx >= w || src.data[(ty * src.width + tx) * 4 + 3] === 0) {
            continue;
          }
          img.data[dy * w + dx] = idx.data[ty * idx.width + tx];
        }
      }
    }
    return new Texture2D("", img, 0, 0, w, h, false);
  }

  private showBaked(): void {
    if (this.groundMaterial !== null) {
      this.groundMaterial.night = this.night;
    }
    for (const entry of this.baked) {
      entry.sprite.texture = entry.day[this.waterFrame % entry.day.length];
    }
  }

  paint(c: string, path: unknown): void {
    if (path !== null && path !== undefined) {
      this.cells.set(c, String(path));
    }
  }

  private variant(list: unknown[], x: number, y: number): string {
    return list.length > 0 ? String(list[hashVector2i(x, y) % list.length]) : "";
  }

  // ---- The world ----

  override buildWorld(manifest: Dict): boolean {
    if (!("city" in manifest)) {
      return false;
    }
    this.kit = PixelKit.of(this.assets);
    this.kit.preload(this.assetPaths());
    this.anchors = this.kit.anchors;
    this.kitSprites = this.kit.kit.sprites ?? {};
    this.ground = new Node2D("Ground");
    this.ground.zIndex = -10;
    this.canvas.add(this.ground);
    this.world = new Node2D("World");
    this.world.ySortEnabled = true;
    this.canvas.add(this.world);
    this.town = new Townscape(this);
    for (const d of manifest.city.districts ?? []) {
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          if ((r.rect ?? null) === null) {
            return false;
          }
          this.roomRects.set(r.id, r);
        }
      }
    }
    const rooms = CityGeometry.drawnRooms(manifest);
    let bounds = new Rect2();
    for (const r of CityGeometry.framedRooms(manifest)) {
      const rr = CityGeometry.rectM(r.rect);
      bounds = bounds.w === 0 && bounds.h === 0 ? rr : bounds.merge(rr);
    }
    const buildings = CityGeometry.buildings(manifest, StylePack.kinds());
    for (const b of buildings) {
      for (const r of b.rooms) {
        this.footprints.set(r.id, b);
      }
    }
    // Land: lawn everywhere but the water, then the rooms over it.
    const grass: string[] = this.style.ground?.grass ?? [];
    for (const g of CityGeometry.ground(manifest, 10.0)) {
      for (let z = Math.floor(g.y); z < Math.ceil(g.endY); z++) {
        for (let x = Math.floor(g.x); x < Math.ceil(g.endX); x++) {
          this.paint(cellKey(x, z), this.variant(grass, x, z));
        }
      }
    }
    for (const r of rooms) {
      this.room(r, rooms);
    }
    for (const b of buildings) {
      const shell = this.town.building(this.world, b);
      shell.root.setMeta("building", String(b.id));
      this.shells.set(b.id, shell);
    }
    this.placements(manifest);
    this.district = bounds;
    this.whole = CityGeometry.extent(manifest);
    this.camera = new Camera2D();
    this.camera.position = iso(bounds.center().x, bounds.center().y);
    this.camera.zoom = new Vec2(1, 1);
    this.clearColour = { ...DAY_CLEAR };
    this.draw = new PixelDraw(this);
    this.add(this.draw);
    return true;
  }

  private outdoor(id: string): boolean {
    const r = this.roomRects.get(id);
    return r !== undefined && (Boolean(r.outdoor ?? false) || ["plaza", "outdoor"].includes(String(r.template ?? "")));
  }

  /** The room id whose rect holds ground point `atM`; "" outdoors or between rooms. */
  roomAt(atM: Vec2): string {
    for (const [id, r] of this.roomRects) {
      if (CityGeometry.rectM(r.rect).hasPoint(atM)) {
        return id;
      }
    }
    return "";
  }

  /** The building whose room holds ground point `atM`; "" outdoors, in a room with no shell, or between rooms. */
  buildingAt(atM: Vec2): string {
    const b = this.footprints.get(this.roomAt(atM));
    return b !== undefined ? String(b.id) : "";
  }

  private room(r: Dict, rooms: Dict[]): void {
    const world = this.world as Node2D;
    const entry = this.resolve("rooms", String(r.template ?? ""));
    const area = CityGeometry.rectM(r.rect);
    const tiles: string[] = entry.tiles ?? ("tile" in entry ? [entry.tile] : []);
    for (let z = Math.floor(area.y); z < Math.ceil(area.endY); z++) {
      for (let x = Math.floor(area.x); x < Math.ceil(area.endX); x++) {
        if (tiles.length === 0) {
          this.sprite(null, iso(x + 0.5, z + 0.5), world);
        } else {
          this.paint(cellKey(x, z), this.variant(tiles, x, z));
        }
      }
    }
    if ("paths" in entry) {
      this.paths(r, area, String(entry.paths));
    }
    if (!Boolean(entry.outdoor ?? false)) {
      this.partitions(r, rooms);
      this.lamp(iso(area.center().x, area.center().y).add(new Vec2(0, -20)), 2.2);
    }
    for (const s of r.seats ?? []) {
      const seatEntry = this.resolve("seats", String(s.kind ?? "desk"));
      const seat = this.seat(seatEntry, Number(s.facing ?? 0), CityGeometry.ptM(s.pos), world);
      // A seat is a placement of its furniture (its kind), tagged under the seat's own ID.
      this.tagPlacement(seat, String(s.id));
      if (String(s.kind ?? "") === "workstation") {
        this.addScreenFace(String(s.id), seat, seatEntry);
      }
    }
  }

  /**
   * A seat's sprite at ground point `at` (metres) facing `facing`: the one
   * rendered at its facing (to the degree) where the kit has it, else the
   * nearest of its facings 45 degrees apart, or its front or back sprite,
   * mirrored for the facings between.
   */
  seat(entry: Dict, facing: number, at: Vec2, parent: Node2D): Sprite2D {
    const f = fposmod(facing, 360);
    const facings: Dict = entry.facings ?? {};
    if (Object.keys(facings).length > 0) {
      const own = String(posmod(roundi(f), 360));
      const nearest = String(posmod(roundi(f / 45) * 45, 360));
      const path = facings[own] ?? facings[nearest] ?? entry.sprite;
      return this.sprite(path, iso(at.x, at.y), parent);
    }
    const back = f < 45 || f >= 225;
    return this.sprite(back ? entry.back : entry.sprite, iso(at.x, at.y), parent, f >= 135 && f < 315);
  }

  // ---- Placements ----

  /** Draws every placement of the layout in the style's skin for its kind, standing on its point and tagged with its ID. */
  private placements(m: Dict): void {
    this.perchSeats.clear();
    this.softMeadows = [];
    for (const p of CityGeometry.placements(m)) {
      const id = p.id;
      const entry = this.resolve("props", p.kind);
      if ("meadow" in entry) {
        this.tagPlacement(this.meadow(p, entry.meadow), id);
        continue;
      }
      if ("ground" in entry) {
        const at = p.pos;
        const c = cellKey(Math.floor(at.x), Math.floor(at.y));
        this.paint(c, entry.ground);
        if (!p.size.isZero()) {
          const lot = CityGeometry.lot(p);
          for (let x = Math.floor(lot.x); x < Math.ceil(lot.endX); x++) {
            for (let z = Math.floor(lot.y); z < Math.ceil(lot.endY); z++) {
              if (lot.hasPoint(new Vec2(x + 0.5, z + 0.5))) {
                this.paint(cellKey(x, z), entry.ground);
              }
            }
          }
        }
        this.groundPlacements.set(id, c);
        continue;
      }
      const node = this.placement(p, entry);
      this.tagPlacement(node, id);
      if (p.kind === "workstation" && node instanceof Sprite2D) {
        this.addScreenFace(id, node, this.resolve("seats", String(entry.seat ?? "workstation")));
      }
    }
  }

  /** One placement's node in the world. */
  private placement(p: CityGeometry.Placement, entry: Dict): Node2D {
    const world = this.world as Node2D;
    const town = this.town as Townscape;
    const at = p.pos;
    const kind = p.kind;
    if ("block" in entry) {
      const lot = CityGeometry.lot(p);
      const block = town.block(lot, String(entry.block), `${Math.trunc(lot.x)},${Math.trunc(lot.y)}`, CityGeometry.nearestStreet(this.manifest, lot.center()));
      world.add(block);
      return block;
    }
    if ("pole" in entry) {
      return this.pole(at, entry);
    }
    if ("fit" in entry) {
      const rects = CityGeometry.footprintRects(StylePack.kinds()[kind] ?? {}, p);
      if (rects.length > 0) {
        const run = town.container(capitalize(kind));
        world.add(run);
        this.fit(entry, rects[0], run);
        return run;
      }
    }
    if ("seat" in entry) {
      return this.seat(this.resolve("seats", String(entry.seat)), p.facing, at, world);
    }
    if (this.warnDrawnElsewhere(p.id, kind, entry)) {
      return this.sprite(null, iso(at.x, at.y), world);
    }
    const list: string[] = entry.sprites ?? [];
    let path: unknown = list.length === 0 ? entry.sprite : this.variant(list, roundi(at.x * 10), roundi(at.y * 10));
    if ("facings" in entry) {
      // Rendered at the nearest of its facings, 90 degrees apart.
      const f = posmod(roundi(p.facing / 90) * 90, 360);
      path = entry.facings[String(f)] ?? path;
    }
    if ("light" in entry) {
      this.lamp(iso(at.x, at.y).add(new Vec2(0, -roundi(Number(entry.light) * 16))));
    }
    if ("perch" in entry) {
      return this.perch(p, entry.pieces ?? [path], this.resolve("seats", String(entry.perch)));
    }
    if (!("under" in entry)) {
      return this.sprite(path, iso(at.x, at.y), world);
    }
    const bed = town.container(capitalize(kind));
    world.add(bed);
    this.sprite(entry.under, iso(at.x, at.y), bed);
    this.sprite(path, iso(at.x, at.y), bed);
    return bed;
  }

  /**
   * A perch with a seat stone, the skin `seat`, at each of its kind's sit
   * anchors, turned the way its sitter faces, in a y-sorted node of its own.
   */
  private perch(p: CityGeometry.Placement, pieces: unknown[], seat: Dict): Node2D {
    const at = p.pos;
    const kind = p.kind;
    const node = (this.town as Townscape).container(capitalize(kind));
    (this.world as Node2D).add(node);
    for (const piece of pieces) {
      const origin: number[] = this.kitSprites[String(piece).replace(/^assets\//, "")]?.origin ?? [0, 0, 0];
      const o = at.add(new Vec2(Number(origin[0]), Number(origin[1])));
      const pos = iso(o.x, o.y);
      if (pieces.length > 1 && Number(origin[0]) === 0 && Number(origin[1]) === 0) {
        pos.y -= FRONT_HALF_SORT_NUDGE_PX;
      }
      this.sprite(piece, pos, node);
    }
    const facing = p.facing;
    const turn = new Xform2(degToRad(facing), at);
    const anchors: Dict[] = StylePack.kinds()[kind]?.anchors ?? [];
    const seats = new Map<number, { pos: Vec2; facing: number }>();
    for (let index = 0; index < anchors.length; index++) {
      const a = anchors[index];
      if (a.type !== "sit") {
        continue;
      }
      const place = turn.apply(new Vec2(a.at.x, a.at.z).div(100));
      const turned = fposmod(facing + Number(a.facing ?? 0), 360);
      this.seat(seat, turned, place, node);
      seats.set(index, { pos: place, facing: turned });
    }
    this.perchSeats.set(p.id, seats);
    return node;
  }

  /** The seat occupant `id` is drawn on, when its view says it sits on a perch; else null. */
  private perched(id: string): { pos: Vec2; facing: number } | null {
    const using = this.views.get(id)?.using;
    if (using === null || typeof using !== "object" || using.capability !== "sit") {
      return null;
    }
    return this.perchSeats.get(String(using.target ?? ""))?.get(Math.trunc(Number(using.anchor ?? -1))) ?? null;
  }

  /**
   * A meadow: a clump every `spacing` metres across its lot, each nudged by
   * a hash of its place, grass of one of the skin's cuts or, `flowering` of
   * the time, a flowering one, in a y-sorted node of its own; each clump
   * wholly inside the lot, carrying its three rustle frames.
   */
  private meadow(p: CityGeometry.Placement, spec: Dict): Node2D {
    const node = (this.town as Townscape).container("Meadow");
    (this.world as Node2D).add(node);
    const grass: string[][] = spec.grass ?? [];
    const flowers: string[][] = spec.flowers ?? [];
    let reach = 0;
    for (const variant of [...grass, ...flowers]) {
      for (const path of variant) {
        reach = Math.max(reach, this.clumpReach(String(path)));
      }
    }
    const lot = CityGeometry.lot(p).grow(-reach);
    if (lot.w <= 0 || lot.h <= 0 || grass.length === 0) {
      return node;
    }
    const spacing = Number(spec.spacing ?? 0.25);
    const nx = Math.max(1, Math.floor(lot.w / spacing));
    const nz = Math.max(1, Math.floor(lot.h / spacing));
    const step = new Vec2(lot.w / nx, lot.h / nz);
    const flowering = roundi(Number(spec.flowering ?? 0) * 100);
    const sprites: Sprite2D[] = [];
    const points: Vec2[] = [];
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const h = hashString(`${p.id}:${i}:${j}`);
        const nudge = new Vec2(((h % 61) / 60 - 0.5) * 0.4, ((Math.floor(h / 61) % 61) / 60 - 0.5) * 0.4);
        const at = lot.position.add(new Vec2((i + 0.5 + nudge.x) * step.x, (j + 0.5 + nudge.y) * step.y));
        const list = flowers.length > 0 && Math.floor(h / 3721) % 100 < flowering ? flowers : grass;
        const frames = list[Math.floor(h / 372100) % list.length];
        const s = this.sprite(frames[0], iso(at.x, at.y), node);
        s.setMeta("rustle", frames);
        s.setMeta("rustle_look", this.rustleLook(frames));
        // Its entry among the night swaps, which follows its rustle.
        if (this.swappable.length > 0 && this.swappable[this.swappable.length - 1][0] === s) {
          s.setMeta("swap", this.swappable.length - 1);
        }
        sprites.push(s);
        points.push(at);
      }
    }
    this.softMeadows.push({ sprites, points, id: p.id, reach });
    return node;
  }

  /** How a clump of rustle frames draws each: [day textures, night textures, offsets], made at planting. */
  private rustleLook(frames: string[]): [(Texture2D | null)[], (Texture2D | null)[], Vec2[]] {
    const key = frames.join("|");
    let look = this.rustleLooks.get(key);
    if (look === undefined) {
      const day: (Texture2D | null)[] = [];
      const night: (Texture2D | null)[] = [];
      const offsets: Vec2[] = [];
      for (const path of frames) {
        const t = this.tex(String(path));
        day.push(t);
        night.push(this.tex(String(path), true));
        const a = this.anchors[String(path).replace(/^assets\//, "")] ?? (t !== null ? [t.width / 2, t.height] : [0, 0]);
        offsets.push(new Vec2(-a[0], -a[1]));
      }
      look = [day, night, offsets];
      this.rustleLooks.set(key, look);
    }
    return look;
  }

  // ---- Plants that sway ----

  override softInstances(): SpriteSoftSet[] {
    return this.softMeadows
      .filter((m) => m.sprites.every((s) => s.parent !== null))
      .map((m) => ({ sprites: m.sprites, points: m.points, id: m.id, reach: m.reach, rustle: (s: unknown, f: number) => this.showRustle(s as Sprite2D, f) }));
  }

  /** Where occupant `id` stands: its node's point in the world, back from iso. */
  override drawnGround(id: string): Vec2 | null {
    const n = this.nodes.get(id);
    if (n === undefined) {
      return null;
    }
    const p = n.position;
    return new Vec2((p.x / 16 + p.y / 8) / 2, (p.y / 8 - p.x / 16) / 2);
  }

  /** The ground point under the middle of the view. */
  override swayCentre(): Vec2 | null {
    if (this.camera === null || this.world === null) {
      return null;
    }
    const p = this.camera.position;
    return new Vec2((p.x / 16 + p.y / 8) / 2, (p.y / 8 - p.x / 16) / 2);
  }

  /** Shows meadow clump `sprite` at rustle frame `frame`, in the time of day's colours, on its root. */
  showRustle(sprite: Sprite2D, frame: number): void {
    const look = sprite.getMeta<[(Texture2D | null)[], (Texture2D | null)[], Vec2[]]>("rustle_look");
    sprite.texture = look[this.night ? 1 : 0][frame];
    sprite.offset = look[2][frame];
    if (sprite.hasMeta("swap")) {
      this.swappable[sprite.getMeta<number>("swap")][1] = sprite.getMeta<string[]>("rustle")[frame];
    }
  }

  /** How far a kit sprite's clump reaches from its root in the walking band, metres; 0 for none. */
  clumpReach(path: string): number {
    const shapes: unknown[][] = this.kitSprites[path.replace(/^assets\//, "")]?.band_shapes ?? [];
    return shapes.length > 0 && shapes[0][0] === "disc" ? Number(shapes[0][1]) : 0;
  }

  // ---- Displays' surfaces (W5) ----

  /**
   * Where placement `id`'s sprite draws its display's face (the kit's
   * `display`, turned to the sprite's facing): {at, y, size, facing}; null
   * when it draws none.
   */
  displayFace(id: string): { at: Vec2; y: number; size: Vec2; facing: number } | null {
    const node = this.placementNodes.get(id);
    if (!(node instanceof Sprite2D) || node.texture === null) {
      return null;
    }
    const path = node.texture.resourcePath.replace(/^assets\//, "").replace("_night.png", ".png");
    const info: Dict = this.kitSprites[path] ?? {};
    if (!("display" in info)) {
      return null;
    }
    const d: Dict = info.display;
    const t = degToRad(Number(info.facing ?? 0));
    const local = new Vec2(Number(d.at[0]), Number(d.at[1]));
    const turned = new Vec2(local.x * Math.cos(t) - local.y * Math.sin(t), local.x * Math.sin(t) + local.y * Math.cos(t));
    return {
      at: this.groundOf(node).add(turned),
      y: Number(d.at[2]),
      size: new Vec2(Number(d.size[0]), Number(d.size[1])),
      facing: Number(info.facing ?? 0) + Number(d.facing ?? 0),
    };
  }

  /**
   * A display's text as a compact label on a plate standing over the face
   * its sprite draws (displayFace; else over the display anchor's top): a
   * label in the style's pixel font at a whole-number scale of its grid
   * (`surfaces.near.font` on `surfaces.near.grid`, which is `ui.pixel_base`
   * for the display face; else the overlay's body face on
   * `ui.pixel_base_body`), so every glyph is whole pixels, on a panel of
   * the interface's colours. At 16 px a metre a display's face is a handful
   * of pixels, with no room for headlines in the world, so showSurface
   * draws at most two lines, and those only for the display in focus; the
   * overlay and the map's List tab carry the rest. A display whose sprite
   * draws no face (a bookshelf) shows only its chip. Its root stands at
   * LABEL_Z, above every world sprite; it still y-sorts among other chips
   * and labels, which share that index.
   */
  override makeSurface(surface: Dict): Node2D | null {
    const near = this.resolve("surfaces", "near");
    const ui: Dict = this.style.ui ?? {};
    const colours: Dict = ui.colours ?? {};
    const root = new Node2D("Surface_" + String(surface.id).replaceAll(":", "_"));
    root.setMeta("placement_id", surface.id);
    root.zIndex = LABEL_Z;
    let at = (surface.pos as Vec2).div(100.0);
    const building = this.buildingAt(at);
    this.surfaceBuilding.set(String(surface.id), building);
    // A display inside a closed (or roofed) building starts hidden:
    // applyOpen shows it again once the cutaway opens that building and
    // lifts its roof. Outdoors it is always shown.
    root.visible = this.labelsShowIn(building);
    let top = (Number(surface.height) + Number(surface.size.d)) / 100.0;
    const face = this.displayFace(String(surface.id));
    if (face !== null) {
      at = face.at;
      top = face.y + face.size.y / 2.0;
    }
    root.setMeta("chip_only", face === null);
    root.pos = iso(at.x, at.y);
    // The face's top, in pixels above its ground point (16 a metre).
    root.setMeta("top_px", Math.round(top * 16.0));
    const plate = new Node2D("Plate");
    const edge = new Polygon2D("Edge");
    edge.color = htmlColour(String(colours.panel_edge ?? "#3E5AA8"));
    const fill = new Polygon2D("Fill");
    fill.color = htmlColour(String(colours.panel ?? "#141B33"));
    plate.add(edge);
    plate.add(fill);
    root.add(plate);
    const label = new Label2D("Text");
    const path = String(near.font ?? ui.font_body ?? "");
    const skin = UiTheme.fromStyle(this.style);
    const display = path === String(ui.font_display ?? "");
    label.font = display ? skin.displayFont : skin.bodyFont;
    label.setMeta("weight", display ? skin.displayWeight : skin.bodyWeight);
    const bodyGrid = Math.trunc(Number(ui.pixel_base_body ?? ui.pixel_base ?? 10));
    const grid = Math.trunc(Number(near.grid ?? (display ? (ui.pixel_base ?? 8) : bodyGrid)));
    root.setMeta("grid", grid);
    label.fontColor = htmlColour(String(near.colour ?? "#FFFFFF"));
    label.outlineColor = colour(0.09, 0.11, 0.19);
    label.outlineSize = 3;
    root.add(label);
    (this.world as Node2D).add(root);
    return root;
  }

  /** Placement ID -> the building its display stands in ("" outdoors). */
  private readonly surfaceBuilding = new Map<string, string>();

  /**
   * Shows surface `id` at `level` on its plate: for the display in focus
   * (surfaceFocus) near or open, its label (labelLines); for every other,
   * and far, its chip. The largest whole-number scale of the grid, up to
   * `surfaces.near.font_scale`, whose lines each fit LABEL_MAX_PX; the plate
   * hugs them, centred over the face and standing on its top.
   */
  override showSurface(id: string, level: string): void {
    const root = this.surfaces.get(id)?.node;
    if (!(root instanceof Node2D)) {
      return;
    }
    const label = root.getNode<Label2D>("Text") as Label2D;
    const lines = this.labelLines(id, level, label);
    const grid = Number(root.getMeta("grid"));
    let scale = Math.max(1, Math.trunc(Number(this.resolve("surfaces", "near").font_scale ?? 1)));
    while (scale > 1 && PixelArtPack.widest(label, lines, grid * scale) > LABEL_MAX_PX) {
      scale -= 1;
    }
    const size = grid * scale;
    label.fontSize = size;
    label.text = lines.join("\n");
    const lineHeight = PixelArtPack.fontHeight(label, size);
    label.lineHeight = lineHeight + SURFACE_LINE_GAP_PX;
    const need = new Vec2(Math.ceil(Math.min(PixelArtPack.widest(label, lines, size), LABEL_MAX_PX)), Math.ceil(lines.length * lineHeight + (lines.length - 1) * SURFACE_LINE_GAP_PX));
    label.size = need;
    label.pos = new Vec2(Math.round(-need.x / 2.0), Math.round(-Number(root.getMeta("top_px")) - SURFACE_GAP_PX - SURFACE_MARGIN_PX - need.y));
    const plate = root.getNode("Plate") as Node2D;
    const pw = need.x + SURFACE_MARGIN_PX * 2;
    const ph = need.y + SURFACE_MARGIN_PX * 2;
    plate.pos = label.pos.sub(new Vec2(SURFACE_MARGIN_PX, SURFACE_MARGIN_PX));
    const rect = (x: number, y: number, w: number, h: number): Vec2[] => [new Vec2(x, y), new Vec2(x + w, y), new Vec2(x + w, y + h), new Vec2(x, y + h)];
    (plate.getNode("Edge") as Polygon2D).polygon = rect(0, 0, pw, ph);
    (plate.getNode("Fill") as Polygon2D).polygon = rect(1, 1, pw - 2, ph - 2);
  }

  /**
   * What surface `id` says at `level` in pixel art (a deviation from
   * "within 8 m: headlines", for the style's resolution): far, not in
   * focus, or with no drawn face, its chip; else at most two lines:
   * "Sample" and the title for sample content, or the title and its first
   * headline where that fits on a line of `label`'s font at the grid's size.
   */
  labelLines(id: string, level: string, label: Label2D): string[] {
    const s = this.surfaces.get(id) as Dict;
    const root = s.node as Node2D;
    if (level === Surfaces.FAR || id !== this.surfaceFocus || root.getMeta<boolean>("chip_only", false) === true) {
      return [Surfaces.text(s, Surfaces.FAR, 0)];
    }
    const lines = Surfaces.text(s, Surfaces.NEAR, 1).split("\n");
    const headline = lines.length > 2 || (lines.length === 2 && lines[0] !== Surfaces.SAMPLE);
    const out = lines.slice(0, lines.length - (headline ? 1 : 0));
    if (headline && out.length < 2 && PixelArtPack.widest(label, [lines[lines.length - 1]], Number(root.getMeta("grid"))) <= LABEL_MAX_PX) {
      out.push(lines[lines.length - 1]);
    }
    return out.slice(0, 2);
  }

  /** The widest of `lines` in `label`'s font at `fontSize`, in pixels. */
  static widest(label: Label2D, lines: readonly string[], fontSize: number): number {
    let widest = 0.0;
    for (const line of lines) {
      widest = Math.max(widest, Surfaces.measureLine(line, `${Number(label.getMeta("weight", 400))} ${fontSize}px ${label.font}`, fontSize).x);
    }
    return widest;
  }

  /** The height of a line of `label`'s font at `fontSize` (Font.get_height). */
  static fontHeight(label: Label2D, fontSize: number): number {
    return Surfaces.measureLine("Hg", `${Number(label.getMeta("weight", 400))} ${fontSize}px ${label.font}`, fontSize).y;
  }

  // ---- The map's base picture ----
  // The isometric world has no top view, so the map is a fresh top-down
  // plan of the district, drawn straight from the layout and scenery (never
  // the sprites) in nothing but the style's 32-colour kit.

  /** What requestMap was last asked, while its deferred paint is still pending; null once answered. */
  private mapAskedPlan: { extent: Rect2; size: Vec2 } | null = null;

  /** The palette's 32 day colours, as lowercase "rrggbb" keys (the plan paints in nothing else). */
  paletteHexes(): Set<string> {
    const out = new Set<string>();
    for (const name of this.kit.palette.names) {
      out.add(colourHex(this.kitColour(name)));
    }
    return out;
  }

  private mapColour(key: string): Colour {
    return this.kitColour(MAP_PALETTE[key]);
  }

  /**
   * Paints the district's plan at MAP_PX_PER_M over `extentM`, scales it up
   * by nearest-neighbour to the smallest whole multiple that covers
   * `sizePx`, brings it to exactly `sizePx` (see mapScaled), and emits
   * `mapReady` a moment later; requests made before then share the one
   * answer, drawn as the latest asks.
   */
  override requestMap(extentM: Rect2, sizePx: Vec2): void {
    if (this.mapAskedPlan === null) {
      callDeferred(() => this.paintMap());
    }
    this.mapAskedPlan = { extent: extentM, size: sizePx };
  }

  private paintMap(): void {
    const asked = this.mapAskedPlan;
    if (asked === null) {
      return;
    }
    this.mapAskedPlan = null;
    const image = PixelArtPack.mapScaled(this.mapPaint(asked.extent), asked.size);
    this.mapReady.emit(imagePicture(image));
  }

  private mapPx(p: Vec2, e: Rect2): [number, number] {
    return [roundi((p.x - e.x) * MAP_PX_PER_M), roundi((p.y - e.y) * MAP_PX_PER_M)];
  }

  private mapPxRect(r: Rect2, e: Rect2): Rect2 {
    const [ax, ay] = this.mapPx(r.position, e);
    const [bx, by] = this.mapPx(r.end, e);
    return new Rect2(ax, ay, bx - ax, by - ay);
  }

  /**
   * A street's segment as a band across its width, with a darker kerb line
   * down each of its long edges (never its ends).
   */
  private mapStreet(img: PlanImage, e: Rect2, a: Vec2, b: Vec2, widthM: number): void {
    const alongX = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const rectM = alongX ? new Rect2(Math.min(a.x, b.x), a.y - widthM / 2.0, Math.abs(b.x - a.x), widthM) : new Rect2(a.x - widthM / 2.0, Math.min(a.y, b.y), widthM, Math.abs(b.y - a.y));
    const r = this.mapPxRect(rectM, e);
    img.fillRect(r, this.mapColour("street"));
    const kerb = this.mapColour("kerb");
    if (alongX) {
      for (let x = r.x; x < r.endX; x++) {
        img.set(x, r.y, kerb);
        img.set(x, r.endY - 1, kerb);
      }
    } else {
      for (let y = r.y; y < r.endY; y++) {
        img.set(r.x, y, kerb);
        img.set(r.endX - 1, y, kerb);
      }
    }
  }

  /** A track's segment as two parallel dark rows (its rails), a pixel off either side of its centre. */
  private mapTram(img: PlanImage, e: Rect2, a: Vec2, b: Vec2): void {
    const alongX = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const pa = this.mapPx(a, e);
    const pb = this.mapPx(b, e);
    const rail = this.mapColour("tram_rail");
    if (alongX) {
      for (let x = Math.min(pa[0], pb[0]); x < Math.max(pa[0], pb[0]); x++) {
        img.set(x, pa[1] - 1, rail);
        img.set(x, pa[1] + 1, rail);
      }
    } else {
      for (let y = Math.min(pa[1], pb[1]); y < Math.max(pa[1], pb[1]); y++) {
        img.set(pa[0] - 1, y, rail);
        img.set(pa[0] + 1, y, rail);
      }
    }
  }

  /** A tree's crown: a round blob `radius` px out from its centre, its two greens dithered in a checker, with a dark outline. */
  private mapTree(img: PlanImage, e: Rect2, at: Vec2, radius: number): void {
    const [cx, cy] = this.mapPx(at, e);
    const a = this.mapColour("tree_a");
    const b = this.mapColour("tree_b");
    const outline = this.mapColour("outline");
    const filled = new Set<string>();
    const offs: [number, number][] = [];
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius + 3) {
          filled.add(`${dx},${dy}`);
          offs.push([dx, dy]);
        }
      }
    }
    for (const [dx, dy] of offs) {
      img.set(cx + dx, cy + dy, posmod(dx + dy, 2) === 0 ? a : b);
    }
    for (const [dx, dy] of offs) {
      for (const [nx, ny] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!filled.has(`${dx + nx},${dy + ny}`)) {
          img.set(cx + dx + nx, cy + dy + ny, outline);
        }
      }
    }
  }

  /** A room's floor, by its template: the plaza paved, the café terrace in planks, the park a different green with its doors' paths across it. */
  private mapRoomFloor(img: PlanImage, e: Rect2): void {
    for (const r of CityGeometry.drawnRooms(this.manifest)) {
      const area = CityGeometry.rectM(r.rect);
      switch (String(r.template ?? "")) {
        case "plaza":
          img.fillRect(this.mapPxRect(area, e), this.mapColour("plaza"));
          break;
        case "cafe-terrace":
          this.mapPlanks(img, e, area);
          break;
        case "park":
          img.fillRect(this.mapPxRect(area, e), this.mapColour("park"));
          this.mapParkPaths(img, e, r, area);
          break;
        default:
          break;
      }
    }
  }

  /** The café terrace's floor: a plank colour with a 1 px seam every metre across it. */
  private mapPlanks(img: PlanImage, e: Rect2, area: Rect2): void {
    const r = this.mapPxRect(area, e);
    img.fillRect(r, this.mapColour("planks"));
    const seam = this.mapColour("planks_seam");
    for (let x = Math.ceil(area.x); x < area.endX; x++) {
      const px = this.mapPx(new Vec2(x, area.y), e)[0];
      for (let y = r.y; y < r.endY; y++) {
        img.set(px, y, seam);
      }
    }
  }

  /** The park's paths, as the pack lays them out in the world: from each door, across then along, to the room's centre, a metre at a time. */
  private mapParkPaths(img: PlanImage, e: Rect2, r: Dict, area: Rect2): void {
    const path = this.mapColour("path");
    const centre = new Vec2(Math.floor(area.center().x) + 0.5, Math.floor(area.center().y) + 0.5);
    for (const door of r.doors ?? []) {
      if (door.pos === null || door.pos === undefined) {
        continue;
      }
      const p = CityGeometry.ptM(door.pos);
      const start = new Vec2(clampf(Math.floor(p.x) + 0.5, area.x + 0.5, area.endX - 0.5), clampf(Math.floor(p.y) + 0.5, area.y + 0.5, area.endY - 0.5));
      const onXEdge = Math.abs(p.y - area.y) < 0.05 || Math.abs(p.y - area.endY) < 0.05;
      const corner = onXEdge ? new Vec2(start.x, centre.y) : new Vec2(centre.x, start.y);
      for (const [a, b] of [[start, corner], [corner, centre]]) {
        const steps = roundi(a.distanceTo(b));
        for (let k = 0; k <= steps; k++) {
          const c = a.lerp(b, k / Math.max(steps, 1));
          img.fillRect(this.mapPxRect(new Rect2(Math.floor(c.x), Math.floor(c.y), 1, 1), e), path);
        }
      }
    }
  }

  /**
   * The plan itself, at MAP_PX_PER_M: lawn everywhere but the water, each
   * room's own floor over that, streets with their kerbs and tram rows, the
   * water with its bank line, the bridge deck, the buildings in their roof
   * colour, the block lots, the trees and palms, and every great tree on
   * top of all of it.
   */
  mapPaint(e: Rect2): PlanImage {
    const w = Math.max(1, roundi(e.w * MAP_PX_PER_M));
    const h = Math.max(1, roundi(e.h * MAP_PX_PER_M));
    const img = new PlanImage(w, h, htmlColour(MAP_LETTERBOX));
    for (const land of CityGeometry.ground(this.manifest, 0.0)) {
      img.fillRect(this.mapPxRect(land, e), this.mapColour("lawn"));
    }
    this.mapRoomFloor(img, e);
    const scenery: Dict[] = this.manifest.scenery ?? [];
    for (const item of scenery) {
      if (String(item.kind ?? "") === "street") {
        const pts = CityGeometry.sceneryPoints(item);
        const widthM = Number(item.width ?? 400) / 100.0;
        for (let k = 1; k < pts.length; k++) {
          this.mapStreet(img, e, pts[k - 1], pts[k], widthM);
        }
      }
    }
    for (const track of this.tracks()) {
      for (let k = 1; k < track.points.length; k++) {
        this.mapTram(img, e, track.points[k - 1], track.points[k]);
      }
    }
    for (const item of scenery) {
      if (String(item.kind ?? "") === "water") {
        const r = this.mapPxRect(CityGeometry.rectM(item.rect), e);
        img.fillRect(r, this.mapColour("water"));
        img.outlineRect(r, this.mapColour("water_bank"));
      }
    }
    for (const item of scenery) {
      if (String(item.kind ?? "") === "bridge") {
        img.fillRect(this.mapPxRect(CityGeometry.sceneryBounds(item), e), this.mapColour("bridge_deck"));
      }
    }
    for (const b of CityGeometry.buildings(this.manifest, StylePack.kinds())) {
      const r = this.mapPxRect(b.footprint, e);
      img.fillRect(r, this.kitColour(MAP_ROOF[b.kind] ?? MAP_DEFAULT_ROOF));
      img.outlineRect(r, this.mapColour("outline"));
    }
    const placed = CityGeometry.placements(this.manifest);
    for (const p of placed) {
      if ("block" in this.resolve("props", String(p.kind))) {
        const r = this.mapPxRect(CityGeometry.lot(p), e);
        img.fillRect(r, this.mapColour("block"));
        img.outlineRect(r, this.mapColour("outline"));
      }
    }
    for (const p of placed) {
      if (MAP_TREE_KINDS.includes(String(p.kind))) {
        this.mapTree(img, e, p.pos, MAP_TREE_RADIUS_PX);
      }
    }
    const radius = roundi(MAP_ROOM_TREE_RADIUS_M * MAP_PX_PER_M);
    for (const p of placed) {
      if (String(p.kind) === "great-tree") {
        this.mapTree(img, e, p.pos, radius);
      }
    }
    return img;
  }

  /**
   * `image` scaled by nearest-neighbour to the smallest whole multiple that
   * covers `sizePx`, then down to exactly `sizePx`, still by nearest: the
   * whole extent over the whole picture, as the map's pins expect, and
   * never a colour outside the plan's.
   */
  static mapScaled(image: PlanImage, sizePx: Vec2): PlanImage {
    const wantW = Math.max(Math.round(sizePx.x), 1);
    const wantH = Math.max(Math.round(sizePx.y), 1);
    const k = Math.max(1, Math.max(Math.ceil(wantW / image.width), Math.ceil(wantH / image.height)));
    let scaled = image.resized(image.width * k, image.height * k);
    if (scaled.width !== wantW || scaled.height !== wantH) {
      scaled = scaled.resized(wantW, wantH);
    }
    return scaled;
  }

  // ---- Player marker ----

  /**
   * A lamp-yellow arrow over the local player's head (the figures are 32 px
   * to the top of the hair), outlined like the sprites; both colours are
   * the palette's, the same by day and night.
   */
  override makePlayerMarker(): Node2D | null {
    const shape = PlayerMarker.arrow(colourHtml("#ffd26e"), colourHtml("#181c30"), -35);
    const root = new Node2D();
    const edge = new Polygon2D();
    edge.polygon = shape.edge;
    edge.color = colour(shape.outline.r, shape.outline.g, shape.outline.b, 1);
    root.addChild(edge);
    const body = new Polygon2D();
    body.polygon = shape.body;
    body.color = colour(shape.fill.r, shape.fill.g, shape.fill.b, 1);
    root.addChild(body);
    return root;
  }

  /** The soft reticle in 2D: a small diamond outlined in lamp yellow (StylePack.make_reticle's 2D half). */
  override makeReticle(): Node2D {
    const n = new Polygon2D();
    n.polygon = [new Vec2(0, -6), new Vec2(12, 0), new Vec2(0, 6), new Vec2(-12, 0)];
    n.color = colour(1, 1, 1, 0.35);
    const edge = new Line2D();
    edge.points = [...n.polygon, n.polygon[0]];
    edge.width = 1.0;
    edge.defaultColor = colour(1, 0.82, 0.43, 1);
    n.addChild(edge);
    return n;
  }

  // ---- Workstation screens ----

  /**
   * Gives workstation `id` (its sprite `sprite`, skinned `entry`) a lit face
   * over the screen its sprite draws (the kit's `display`): hidden while
   * idle, the style's glow otherwise. A screen seen from behind glows as a
   * strip of light spilling over its top instead.
   */
  private addScreenFace(id: string, sprite: Sprite2D, entry: Dict): void {
    const face = this.displayFace(id);
    if (face === null) {
      return;
    }
    const out = new Vec2(Math.sin(degToRad(face.facing)), -Math.cos(degToRad(face.facing)));
    // Left to right as one faces the screen.
    const across = new Vec2(out.y, -out.x);
    const seen = out.dot(VIEW_FROM) > 0;
    const half = face.size.div(2);
    const mid = face.at;
    const y = face.y;
    const corners = [
      [-half.x, half.y],
      [half.x, half.y],
      [half.x, -half.y],
      [-half.x, -half.y],
    ];
    let points = corners.map((c) => isoExact(mid.add(across.mul(c[0]))).sub(new Vec2(0, (y + c[1]) * 16)).sub(sprite.pos));
    if (!seen) {
      // The top edge, and a strip of light over it.
      points = [points[0].sub(new Vec2(0, SCREEN_SPILL_PX)), points[1].sub(new Vec2(0, SCREEN_SPILL_PX)), points[1], points[0]];
    }
    const glow = new Polygon2D("ScreenFace");
    glow.polygon = points;
    glow.color = parseColour(String(entry.screen?.glow ?? "#78B4DC"));
    glow.setMeta("glow", { ...glow.color });
    glow.visible = false;
    sprite.add(glow);
    this.screenFaces.set(id, glow);
    this.addScreen(id);
  }

  protected override drawScreen(id: string, shown: ScreenShown): void {
    this.drawScreenShown(id, shown);
  }

  /** pack.gd _draw_screen: the glow shown while not idle, lighter at the top of the pulse. */
  drawScreenShown(id: string, shown: { state: string; pulse: number }): void {
    const glow = this.screenFaces.get(id);
    if (glow === undefined || glow.parent === null) {
      return;
    }
    glow.visible = shown.state !== "idle";
    const base = glow.getMeta<Colour>("glow");
    const t = SCREEN_PULSE_LIGHT * shown.pulse;
    glow.color = colour(base.r + (1 - base.r) * t, base.g + (1 - base.g) * t, base.b + (1 - base.b) * t, base.a + (1 - base.a) * t);
  }

  /** The screen glow drawn for workstation `id` (as screenOverlay gives it). */
  screenFace(id: string): Polygon2D | null {
    return this.screenFaces.get(id) ?? null;
  }

  override screenPoint(id: string): Vec2 | null {
    const face = this.screenFaces.has(id) ? this.displayFace(id) : null;
    return face !== null ? face.at : null;
  }

  /** pack.gd screen_overlay: the glow drawn over workstation `id`'s screen, or null. */
  override screenOverlay(id: string): Polygon2D | null {
    return this.screenFaces.get(id) ?? null;
  }

  // ---- Poles, runs, paths and lamps ----

  /** A catenary pole: a mast of the palette's `pole` colour, MAST_PX wide, and an arm over the nearest track. */
  private pole(at: Vec2, entry: Dict): Node2D {
    const pole = new Node2D("CatenaryPole");
    pole.pos = iso(at.x, at.y);
    (this.world as Node2D).add(pole);
    const c = this.kitColour(String(entry.pole));
    const top = new Vec2(0, -roundi(Number(entry.height ?? 6.0) * 16));
    const mast = new Line2D();
    mast.points = [new Vec2(), top];
    mast.width = MAST_PX;
    mast.defaultColor = c;
    pole.add(mast);
    const toward = CityGeometry.towardTrack(this.manifest, at.mul(100));
    if (!toward.isZero()) {
      const reach = toward.mul(Number(entry.arm ?? 2.0));
      const arm = new Line2D();
      const from = top.add(new Vec2(0, 3));
      arm.points = [from, from.add(iso(reach.x, reach.y))];
      arm.width = 1;
      arm.defaultColor = c;
      pole.add(arm);
    }
    return pole;
  }

  /** Copies of a prop laid along a footprint's long side, as many as fit. */
  private fit(prop: Dict, ob: Rect2, parent: Node2D): void {
    const alongX = ob.w >= ob.h;
    const length = alongX ? ob.w : ob.h;
    const n = Math.max(1, roundi(length / Number(prop.fit[0])));
    for (let k = 0; k < n; k++) {
      const t = ((k + 0.5) * length) / n;
      const at = alongX ? new Vec2(ob.x + t, ob.center().y) : new Vec2(ob.center().x, ob.y + t);
      this.sprite(prop.sprite, iso(at.x, at.y), parent);
    }
  }

  /** Garden paths from each of a lawn room's doors to its centre, a metre at a time, first across then along. */
  private paths(r: Dict, area: Rect2, tile: string): void {
    const centre = new Vec2(Math.floor(area.center().x) + 0.5, Math.floor(area.center().y) + 0.5);
    for (const door of r.doors ?? []) {
      if ((door.pos ?? null) === null) {
        continue;
      }
      const p = CityGeometry.ptM(door.pos);
      const start = new Vec2(clampf(Math.floor(p.x) + 0.5, area.x + 0.5, area.endX - 0.5), clampf(Math.floor(p.y) + 0.5, area.y + 0.5, area.endY - 0.5));
      const onXEdge = Math.abs(p.y - area.y) < 0.05 || Math.abs(p.y - area.endY) < 0.05;
      const corner = onXEdge ? new Vec2(start.x, centre.y) : new Vec2(centre.x, start.y);
      for (const [a, b] of [
        [start, corner],
        [corner, centre],
      ]) {
        const steps = roundi(a.distanceTo(b));
        for (let k = 0; k <= steps; k++) {
          const c = a.lerp(b, k / Math.max(steps, 1));
          this.paint(cellKey(Math.floor(c.x), Math.floor(c.y)), tile);
        }
      }
    }
  }

  private lamp(at: Vec2, scaleFactor = 1.0): void {
    const light = new PointLight2D("Lamp");
    light.textureScale = 1.5 * scaleFactor;
    light.pos = at;
    light.energy = 0;
    (this.world as Node2D).add(light);
    this.lamps.push(light);
  }

  private drawsEdge(r: Dict, a: Vec2, b: Vec2, rooms: Dict[]): boolean {
    for (const other of rooms) {
      if (other.id === r.id || this.outdoor(other.id)) {
        continue;
      }
      const o = CityGeometry.rectM(other.rect);
      let shared: boolean;
      if (approx(a.y, b.y)) {
        shared = (approx(a.y, o.y) || approx(a.y, o.endY)) && Math.min(b.x, o.endX) - Math.max(a.x, o.x) > 0.01;
      } else {
        shared = (approx(a.x, o.x) || approx(a.x, o.endX)) && Math.min(b.y, o.endY) - Math.max(a.y, o.y) > 0.01;
      }
      if (shared && String(other.id) < String(r.id)) {
        return false;
      }
    }
    return true;
  }

  /** Walls between rooms inside a building: low slices of its family, with a gap as wide as each door on it. */
  private partitions(r: Dict, rooms: Dict[]): void {
    const b = this.footprints.get(r.id);
    if (b === undefined) {
      return;
    }
    const folder = "assets/" + String(this.resolve("exteriors", String(b.kind)).folder ?? "buildings/hall");
    const area = CityGeometry.rectM(r.rect);
    const kind = StylePack.kinds()[String(b.kind)] ?? {};
    const doors: [Vec2, number][] = [];
    for (const door of r.doors ?? []) {
      if ((door.pos ?? null) !== null) {
        doors.push([CityGeometry.ptM(door.pos), CityGeometry.doorWidth(door, kind, false)]);
      }
    }
    const x0 = area.x;
    const z0 = area.y;
    const x1 = area.endX;
    const z1 = area.endY;
    for (const [a, e] of [
      [new Vec2(x0, z0), new Vec2(x1, z0)],
      [new Vec2(x0, z0), new Vec2(x0, z1)],
      [new Vec2(x0, z1), new Vec2(x1, z1)],
      [new Vec2(x1, z0), new Vec2(x1, z1)],
    ]) {
      if (!this.drawsEdge(r, a, e, rooms) || CityGeometry.onPerimeter(a, e, b.footprint)) {
        continue;
      }
      const gaps = doors.filter((d) => closestOnSegment(d[0], a, e).distanceTo(d[0]) < 0.05);
      (this.town as Townscape).partition(this.world as Node2D, folder, a, e, gaps, String(b.id), Number(b.wall ?? 0.25));
    }
  }

  // ---- Occupants ----

  override occupantParent(): Object3D {
    return this.world ?? this.canvas;
  }

  private isAgent(view: Dict): boolean {
    return ["GuildAgent", "CityRoleAgent", "PersonalAgent"].includes(StylePack.occupantKey(view));
  }

  sheetPath(view: Dict): string {
    const entry = this.resolve("occupants", StylePack.occupantKey(view));
    const outfits: string[] = entry.outfits ?? [];
    if (outfits.length > 0) {
      // Sheets run outfit by outfit, four hair styles each.
      const looks: Dict = view.appearance ?? {};
      const p = String(looks.palette ?? "");
      const k = /^[+-]?\d+$/.test(p) ? Number(p) : Math.abs(hashString(String(view.id)));
      const hs = String(looks.hair ?? "0");
      const hair = /^[+-]?\d+$/.test(hs) ? Math.trunc(Number(hs)) % 4 : 0;
      const styles = outfits.length % 4 === 0 ? 4 : 1;
      return String(outfits[posmod(k, Math.trunc(outfits.length / styles)) * styles + (styles === 4 ? hair : 0)]);
    }
    return String(entry.sheet ?? "");
  }

  /** A sheet's animations: per facing row, walk, sit, idle and typing. */
  framesOf(path: string, atNight: boolean): SpriteFrames {
    const key = path + (atNight ? "#night" : "");
    let sf = this.frames.get(key);
    if (sf !== undefined) {
      return sf;
    }
    sf = new SpriteFrames();
    const t = this.tex(path, atNight) ?? this.placeholderTex();
    const grid = t.width >= FRAME.x * 11 && t.height >= FRAME.y * DIRECTIONS;
    for (let row = 0; row < DIRECTIONS; row++) {
      for (const [anim, spec] of Object.entries(ANIMS)) {
        const name = `${anim}_${row}`;
        sf.addAnimation(name);
        sf.setAnimationSpeed(name, spec[2]);
        for (let f = 0; f < spec[1]; f++) {
          const region = grid ? { x: (spec[0] + f) * FRAME.x, y: row * FRAME.y, w: FRAME.x, h: FRAME.y } : { x: 0, y: 0, w: t.width, h: t.height };
          sf.addFrame(name, new AtlasTexture(t, region));
        }
      }
    }
    this.frames.set(key, sf);
    return sf;
  }

  override makeOccupant(view: Dict): Object3D {
    const id: string = view.id;
    const root = new Node2D(id.replaceAll(":", "_"));
    const body = new AnimatedSprite2D("Body");
    body.spriteFrames = this.framesOf(this.sheetPath(view), this.night);
    body.offset = STAND_OFFSET.clone();
    body.setMeta("sheet", this.sheetPath(view));
    root.add(body);
    body.play("idle_3");
    const icon = new Sprite2D();
    icon.name = "Icon";
    icon.pos = new Vec2(0, -44);
    icon.visible = false;
    root.add(icon);
    const label = new Label2D("Label");
    label.fontSize = 8;
    label.outlineColor = colour(0.09, 0.11, 0.19);
    label.outlineSize = 3;
    label.size = new Vec2(120, 24);
    label.pos = new Vec2(-60, -64);
    label.visible = false;
    // LABEL_Z: a wall, a roof or a lamp never cuts the name tag; it still y-sorts among the other tags.
    label.zIndex = LABEL_Z;
    root.add(label);
    this.tags.set(id, label);
    return root;
  }

  override place(id: string, posCm: Vec2, dir: Vec2): void {
    const root = this.nodes.get(id) as Node2D | undefined;
    if (root === undefined) {
      return;
    }
    const seat = this.perched(id);
    this.onPerch.set(id, seat);
    if (seat !== null) {
      // On its perch's seat stone, facing as the stone does.
      this.trackBuilding(id, seat.pos);
      root.pos = iso(seat.pos.x, seat.pos.y);
      this.lift(root, 0);
      root.setMeta("facing", seat.facing);
      this.animate(id);
      return;
    }
    this.trackBuilding(id, posCm.div(100));
    root.pos = iso(posCm.x / 100, posCm.y / 100);
    // On a bridge's deck the figure (not its ground point, which sorts it) rises 16 px a metre.
    this.lift(root, roundi(-16 * this.deckAt(posCm.div(100))));
    let facing: number;
    if (!dir.isZero()) {
      facing = fposmod(radToDeg(Math.atan2(dir.x, -dir.y)), 360);
    } else {
      facing = fposmod(Number(this.views.get(id)?.facing ?? 0), 360);
    }
    root.setMeta("facing", facing);
    this.animate(id);
  }

  /** Notes which building `id`'s ground point now stands inside, and refreshes its name tag only when that changed. */
  private trackBuilding(id: string, atM: Vec2): void {
    const b = this.buildingAt(atM);
    if ((this.inBuilding.get(id) ?? "") === b) {
      return;
    }
    this.inBuilding.set(id, b);
    this.refreshLabel(id);
  }

  /** As StylePack.labelVisible, but hidden while its building is closed or roofed. */
  override labelVisible(id: string): boolean {
    return super.labelVisible(id) && this.labelsShowIn(this.inBuilding.get(id) ?? "");
  }

  /** Whether chips and name tags inside `building` ("" outdoors) show: only once it is open with its roof off. */
  private labelsShowIn(building: string): boolean {
    return building === "" || (this.isOpen(building) && !this.keepRoofs);
  }

  override refreshLabel(id: string): void {
    const label = this.tags.get(id);
    if (label !== undefined) {
      label.text = this.labelText(id);
      label.visible = this.labelVisible(id);
    }
  }

  override setPose(id: string, pose: string): void {
    super.setPose(id, pose);
    this.animate(id);
  }

  /** A view that starts or ends a sit on a perch moves its body on or off the seat stone at once. */
  override updateView(view: Dict): void {
    super.updateView(view);
    const id = String(view.id);
    const now = this.perched(id);
    if (now === (this.onPerch.get(id) ?? null) || !this.nodes.has(id) || this.riders.has(id)) {
      return;
    }
    if (now !== null) {
      this.place(id, new Vec2(), new Vec2());
    } else if ((view.pos ?? null) !== null) {
      this.place(id, point(view.pos), new Vec2());
    }
  }

  override despawn(id: string): void {
    this.onPerch.delete(id);
    this.inBuilding.delete(id);
    this.tags.delete(id);
    super.despawn(id);
  }

  /** The sheet row for the occupant's facing and the clip for its pose. */
  private animate(id: string): void {
    const root = this.nodes.get(id) as Node2D | undefined;
    if (root === undefined) {
      return;
    }
    const body = root.getNode<AnimatedSprite2D>("Body") as AnimatedSprite2D;
    const f = root.getMeta<number>("facing", 135);
    const row = posmod(roundi(f / 45), DIRECTIONS);
    const pose = this.poses.get(id) ?? "standing";
    let anim = "idle";
    if (pose === "walking") {
      anim = "walk";
    } else if (pose === "sitting") {
      anim = (this.headlines.get(id) ?? "") === "Working" ? "typing" : "sit";
    }
    body.flipH = false;
    body.offset = anim === "sit" || anim === "typing" ? SEAT_OFFSET.clone() : STAND_OFFSET.clone();
    const name = `${anim}_${row}`;
    body.speedScale = anim === "walk" ? this.strideScale(id) : 1;
    if (body.animation !== name) {
      body.play(name);
    }
  }

  protected override restride(id: string): void {
    if (this.poses.get(id) === "walking" && this.nodes.has(id)) {
      ((this.nodes.get(id) as Node2D).getNode<AnimatedSprite2D>("Body") as AnimatedSprite2D).speedScale = this.strideScale(id);
    }
  }

  override setPresence(id: string, headline: string): void {
    super.setPresence(id, headline);
    const root = this.nodes.get(id) as Node2D | undefined;
    if (root === undefined) {
      return;
    }
    this.animate(id);
    const entry = this.resolve("headlines", headline);
    const icon = root.getNode<Sprite2D>("Icon") as Sprite2D;
    const shows = (this.isAgent(this.views.get(id) ?? {}) || id === this.selected) && !this.riders.has(id);
    icon.visible = shows && "icon" in entry;
    if (icon.visible) {
      icon.texture = this.tex(String(entry.icon));
    }
    root.modulate = headline === "Offline" ? colour(1, 1, 1, 0.5) : colour(1, 1, 1, 1);
  }

  override setSelected(id: string): void {
    super.setSelected(id);
    for (const x of this.nodes.keys()) {
      this.setPresence(x, this.headlines.get(x) ?? "Unknown");
    }
  }

  override pick(screenPos: Vec2): string {
    if (this.world === null) {
      return "";
    }
    const p = this.screenToCanvas(screenPos);
    let best = "";
    let bestD = 16;
    for (const [id, node] of this.nodes) {
      const building = this.inBuilding.get(id) ?? "";
      if (building !== "" && !this.isOpen(building)) {
        // Behind a closed wall: a click or a tap cannot reach them.
        continue;
      }
      const d = (node as Node2D).globalPosition().add(new Vec2(0, -16)).distanceTo(p);
      if (d < bestD) {
        best = id;
        bestD = d;
      }
    }
    return best;
  }

  // ---- Time ----

  override setTimeOfDay(m: number): void {
    super.setTimeOfDay(m);
    const dn: Dict = this.style.day_night ?? {};
    const isNight = m >= Number(dn.night_from ?? 1140) || m < Number(dn.day_from ?? 360);
    for (const lamp of this.lamps) {
      lamp.energy = isNight ? 0.85 : 0.0;
    }
    this.clearColour = { ...(isNight ? NIGHT_CLEAR : DAY_CLEAR) };
    if (isNight === this.night) {
      return;
    }
    this.night = isNight;
    this.showBaked();
    for (const pair of this.swappable) {
      if (pair[0].parent !== null) {
        pair[0].texture = this.tex(pair[1], this.night);
      }
    }
    for (const node of this.nodes.values()) {
      const body = (node as Node2D).getNode<AnimatedSprite2D>("Body") as AnimatedSprite2D;
      const anim = body.animation;
      body.spriteFrames = this.framesOf(String(body.getMeta("sheet")), this.night);
      body.play(anim);
    }
  }

  // ---- Camera ----

  /**
   * A fixed isometric view has no top-down or street angle; the presets are
   * framings instead: the whole city at half scale, the district at 1:1, and
   * the square close up at 2:1.
   */
  override cameraPresets(): string[] {
    return ["topdown", "diagonal", "street"];
  }

  override setCameraPreset(name: string): boolean {
    if (this.camera === null) {
      return false;
    }
    let at = this.district.center();
    let z = 1.0;
    switch (name) {
      case "topdown":
        z = 0.5;
        at = this.whole.center();
        break;
      case "diagonal":
        z = 1.0;
        break;
      case "street": {
        z = 2.0;
        const plaza = this.roomRects.get("room:plaza");
        if (plaza !== undefined) {
          const rc: Dict = plaza.rect;
          at = new Vec2((rc.x + rc.w / 2) / 100, (rc.z + rc.d * 0.6) / 100);
        }
        break;
      }
      default:
        return false;
    }
    this.zoom = Math.max(1, Math.trunc(z));
    this.camera.zoom = new Vec2(z, z);
    this.camera.position = iso(at.x, at.y);
    return true;
  }

  override shiftView(groundCm: Vec2): void {
    if (this.camera === null) {
      return;
    }
    const move = iso(groundCm.x / 100, groundCm.y / 100).sub(iso(0, 0)).add(this.viewRest);
    const whole = new Vec2(roundi(move.x), roundi(move.y));
    this.viewRest = move.sub(whole);
    this.camera.position = this.camera.position.add(whole);
  }

  /** Behind the title the view pans slowly along the district and back, at the diagonal framing. */
  override titleDrift(on: boolean): void {
    if (this.camera === null) {
      return;
    }
    this.drifting = on;
    if (on) {
      this.flight = null;
      this.setCameraPreset("diagonal");
      this.driftX = this.camera.position.x;
      this.driftDir = 1;
    }
  }

  /** The camera's x range for the title's pan: the district's width on screen, less half the view either side. */
  driftSpan(): Vec2 {
    const d = this.district;
    const xs = [d.position, d.end, new Vec2(d.x, d.endY), new Vec2(d.endX, d.y)].map((c) => iso(c.x, c.y).x);
    const half = this.viewSize.x / 2 / (this.camera as Camera2D).zoom.x;
    const left = Math.min(...xs) + half;
    const right = Math.max(...xs) - half;
    if (left > right) {
      const mid = (left + right) / 2;
      return new Vec2(mid - 64, mid + 64);
    }
    return new Vec2(left, right);
  }

  /** Moves the view to centre `groundCm`, a whole pixel at a time, easing over `seconds`; at 0 it cuts. */
  override flyTo(groundCm: Vec2, seconds: number, _keepView = false): void {
    if (this.camera === null) {
      return;
    }
    this.drifting = false;
    this.viewRest = new Vec2();
    const to = iso(groundCm.x / 100, groundCm.y / 100);
    this.flight = { from: this.camera.position.clone(), to, seconds: Math.max(seconds, 0), elapsed: 0 };
    this.advanceCamera(0);
  }

  /** Moves the title's pan or a flight on by `delta` seconds. */
  private advanceCamera(delta: number): void {
    const camera = this.camera as Camera2D;
    if (this.drifting) {
      const span = this.driftSpan();
      this.driftX += this.driftDir * DRIFT_PX_S * delta;
      if (this.driftX > span.y || this.driftX < span.x) {
        this.driftDir = -this.driftDir;
        this.driftX = clampf(this.driftX, span.x, span.y);
      }
      camera.position = new Vec2(roundi(this.driftX), camera.position.y);
    }
    const flight = this.flight;
    if (flight === null) {
      return;
    }
    flight.elapsed = Math.min(flight.elapsed + delta, flight.seconds);
    const t = flight.seconds <= 0 ? 1 : smoothstep(0, 1, flight.elapsed / flight.seconds);
    const l = flight.from.lerp(flight.to, t);
    const want = new Vec2(roundi(l.x), roundi(l.y));
    if (t >= 1) {
      this.flight = null;
    }
    const step = want.sub(camera.position);
    if (!step.isZero()) {
      // The screen step back to the ground, where shiftView takes it.
      this.shiftView(new Vec2(step.x / 16 + step.y / 8, step.y / 8 - step.x / 16).mul(50));
    }
  }

  override endDrag(): void {
    this.dragging = false;
  }

  /** pack.gd _unhandled_input: the right button drags the view, the wheel zooms by whole steps. */
  input(event: { button?: "right" | "wheel_up" | "wheel_down"; pressed?: boolean; relative?: Vec2 }): void {
    const camera = this.camera;
    if (camera === null) {
      return;
    }
    if (event.button !== undefined) {
      if (event.button === "right") {
        this.dragging = Boolean(event.pressed);
      } else if (event.button === "wheel_up" && event.pressed === true) {
        this.zoom = Math.min(3, this.zoom + 1);
      } else if (event.button === "wheel_down" && event.pressed === true) {
        this.zoom = Math.max(1, this.zoom - 1);
      }
      camera.zoom = new Vec2(this.zoom, this.zoom);
    } else if (event.relative !== undefined && this.dragging) {
      const p = camera.position.sub(event.relative.div(this.zoom));
      camera.position = new Vec2(roundi(p.x), roundi(p.y));
    }
  }

  override zoomStep(direction: number): void {
    this.input({ button: direction > 0 ? "wheel_up" : "wheel_down", pressed: true });
  }

  /** The right stick pans the view as a right-drag would, the other way round (a 2D pack). */
  override orbit(v: Vec2, delta: number): void {
    if (v.isZero()) {
      return;
    }
    const relative = v.mul(STICK_DRAG_PX_PER_S * delta * this.stickScale * -1);
    this.input({ button: "right", pressed: true });
    this.input({ relative });
    this.input({ button: "right", pressed: false });
  }

  /** Listens to the page's mouse for the right-drag, as Godot hands the pack its unhandled input. */
  listenTo(element: HTMLElement): void {
    if (this.unlisten !== null || typeof window === "undefined") {
      return;
    }
    const down = (e: MouseEvent): void => {
      if (e.button === 2) {
        this.input({ button: "right", pressed: true });
      }
    };
    const up = (e: MouseEvent): void => {
      if (e.button === 2) {
        this.input({ button: "right", pressed: false });
      }
    };
    const move = (e: MouseEvent): void => {
      if (this.dragging) {
        this.input({ relative: new Vec2(e.movementX, e.movementY) });
      }
    };
    element.addEventListener("mousedown", down);
    window.addEventListener("mouseup", up);
    window.addEventListener("mousemove", move);
    this.unlisten = () => {
      element.removeEventListener("mousedown", down);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("mousemove", move);
    };
  }

  override setRain(amount: number): void {
    super.setRain(amount);
    if (amount > 0.001 && this.rainOverlay === null) {
      this.rainOverlay = new RainOverlay();
      this.rainOverlay.colour = parseColour(String(this.style.palette?.rain ?? "#B8C8DC"));
    }
    if (this.rainOverlay !== null) {
      this.rainOverlay.zoom = this.zoom;
      this.rainOverlay.density = this.calm ? 0.25 : 1.0;
      this.rainOverlay.setAmount(amount);
    }
  }

  // ---- Between the screen and the ground ----

  /** Device pixels a world pixel: a whole number from 1 up, so the pixel grid stays crisp at any pixel ratio. */
  deviceScale(): number {
    const z = (this.camera?.zoom.x ?? 1) * this.pixelRatio;
    return z >= 1 ? Math.max(1, Math.round(z)) : z;
  }

  /** CSS pixels a world pixel, as drawn (the camera's zoom, but for the rounding at a fractional pixel ratio). */
  screenScale(): number {
    return this.deviceScale() / this.pixelRatio;
  }

  /** A screen position (CSS pixels) in the canvas's own pixels (the canvas transform's inverse). */
  screenToCanvas(screenPos: Vec2): Vec2 {
    const cam = this.camera?.position ?? new Vec2();
    return screenPos.sub(this.viewSize.div(2)).div(this.screenScale()).add(cam);
  }

  override groundAt(screenPos: Vec2): Vec2 | null {
    if (this.camera === null) {
      return null;
    }
    const p = this.screenToCanvas(screenPos);
    return new Vec2((p.x / 16 + p.y / 8) / 2, (p.y / 8 - p.x / 16) / 2).mul(100);
  }

  override screenAt(groundCm: Vec2): Vec2 | null {
    if (this.camera === null) {
      return null;
    }
    const p = isoExact(groundCm.div(100));
    return p.sub(this.camera.position).mul(this.screenScale()).add(this.viewSize.div(2));
  }

  override groundDirection(screenDir: Vec2): Vec2 {
    if (screenDir.isZero()) {
      return new Vec2();
    }
    if (this.camera === null) {
      return screenDir.normalized();
    }
    return new Vec2(screenDir.x / 16 + screenDir.y / 8, screenDir.y / 8 - screenDir.x / 16).normalized();
  }

  override activeCamera(): Camera | null {
    return this.camera === null ? null : this.threeCamera;
  }

  override teardown(): void {
    super.teardown();
    this.unlisten?.();
    this.unlisten = null;
    this.draw?.release();
    this.draw = null;
    this.rainOverlay = null;
    this.screenFaces.clear();
    this.swappable = [];
    this.softMeadows = [];
    this.rustleLooks.clear();
    this.lamps = [];
    this.roomRects.clear();
    this.kitSprites = {};
    this.frames.clear();
    this.camera = null;
    this.canvas.clear();
    this.world = null;
    this.ground = null;
    this.shells.clear();
    this.footprints.clear();
    this.baked = [];
    this.groundMaterial = null;
    this.cells.clear();
    this.groundBaked = false;
    this.groundPlacements.clear();
    this.tags.clear();
    this.trams.clear();
    this.inBuilding.clear();
    this.onPerch.clear();
    this.perchSeats.clear();
  }

  // ---- Scenery and buildings ----

  override sceneryParent(): Object3D {
    return this.world ?? this.canvas;
  }

  /** Paints every item's ground cells and the lines' tracks first; then draws the items and tracks; then bakes the base ground under them. */
  override buildScenery(items: readonly Dict[]): void {
    this.sceneryItems = items;
    this.sceneryCells = this.town !== null ? this.town.paintScenery(items, this.tracks()) : new Map();
    super.buildScenery(items);
    for (const own of this.sceneryCells.values()) {
      for (const [c, tile] of own) {
        this.cells.set(c, tile as string);
      }
    }
    this.bakeGround();
  }

  private bakeGround(): void {
    if (this.groundBaked || this.ground === null) {
      return;
    }
    this.groundBaked = true;
    const base = new Map<string, string | null>();
    for (const [c, tile] of this.cells) {
      let owned = false;
      for (const own of this.sceneryCells.values()) {
        if (own.has(c)) {
          owned = true;
          break;
        }
      }
      if (!owned) {
        base.set(c, tile);
      }
    }
    const land = this.bake(base, this.ground, "Land");
    // A kind painted into the ground is drawn by the chunk holding its cell.
    for (const chunk of land.children) {
      for (const entry of this.baked) {
        if (entry.sprite !== chunk) {
          continue;
        }
        const ids: string[] = [];
        for (const [id, c] of this.groundPlacements) {
          if (entry.tiles.has(c)) {
            ids.push(id);
          }
        }
        if (ids.length > 0) {
          chunk.userData.placementIds = ids;
          for (const id of ids) {
            this.placementNodes.set(id, chunk);
          }
        }
      }
    }
    if (this.night) {
      this.showBaked();
    }
  }

  override makeScenery(item: Dict): Object3D | null {
    const town = this.town as Townscape;
    const pts = CityGeometry.sceneryPoints(item);
    const index = this.sceneryItems.indexOf(item);
    const own = this.sceneryCells.get(index) ?? new Map<string, string | null>();
    let node: Node2D;
    switch (String(item.kind ?? "")) {
      case "water": {
        node = town.container("Water");
        const flat = this.bake(own, node, "River", 0, 2);
        flat.zIndex = -9;
        break;
      }
      case "bridge":
        node = town.bridge(pts[0], pts[1], Number(item.width ?? 400) / 100);
        break;
      case "street":
        node = town.container("Street");
        this.bake(own, node, "Asphalt").zIndex = -9;
        break;
      case "fence":
        node = town.fence(pts);
        break;
      default:
        return null;
    }
    node.name = "Scenery_" + String(item.kind ?? "");
    return node;
  }

  // ---- Transit: tracks and trams ----

  /** Every track of every line, as paintScenery takes them: {key, points} in metres. */
  private tracks(): { key: string; points: Vec2[] }[] {
    const out: { key: string; points: Vec2[] }[] = [];
    for (const line of this.manifest.lines ?? []) {
      for (let index = 0; index < (line.tracks ?? []).length; index++) {
        out.push({ key: `track:${line.id}:${index}`, points: CityGeometry.trackPoints(line, index).map((p) => p.div(100)) });
      }
    }
    return out;
  }

  override makeTrack(line: Dict, index: number): Object3D | null {
    const own = this.sceneryCells.get(`track:${line.id}:${index}`) ?? new Map<string, string | null>();
    const node = (this.town as Townscape).container("Track");
    this.bake(own, node, "Rails").zIndex = -9;
    return node;
  }

  /** The tram in its back and front halves' slices and its door leaves, drawn about its middle. */
  override makeVehicle(view: Dict): Object3D {
    const n = (this.town as Townscape).tram();
    const leaves: Leaf[] = [];
    for (const c of n.children as Node2D[]) {
      if (c.name.includes("Door_")) {
        leaves.push({ node: c, rest: c.pos, near: c.name.startsWith("Front"), plusX: c.name.endsWith("fore") });
      }
    }
    this.trams.set(String(view.id), { leaves, door: -1, doorTo: 0, side: 0 });
    return n;
  }

  override vehicleParent(): Object3D {
    return this.world ?? this.canvas;
  }

  /** The vehicle's length in metres, from its line. */
  private vehicleLengthM(id: string): number {
    const line = String(this.vehicleViews.get(id)?.line ?? "");
    return Number(CityGeometry.lineOf(this.manifest, line).vehicle?.length ?? 2000) / 100;
  }

  /** The sprite runs east-west and is drawn about its middle, faded by the portals. A turn re-seats its riders. */
  override placeVehicle(id: string, posCm: Vec2, heading: number): void {
    super.placeVehicle(id, posCm, heading);
    const node = this.vehicleNodes.get(id) as Node2D | undefined;
    if (node === undefined) {
      return;
    }
    const centre = posCm.div(100).sub(headingDir(heading).mul(this.vehicleLengthM(id) / 2));
    node.pos = iso(centre.x, centre.y);
    if (Math.abs(node.getMeta<number>("heading", heading) - heading) > 0.5) {
      for (const [rider, vehicle] of this.riders) {
        if (vehicle === id) {
          this.seatRider(rider, this.riderOffsets.get(rider) as Vec2);
        }
      }
    }
    node.setMeta("heading", heading);
    const opacity = this.vehicleOpacity(id);
    node.modulate = colour(1, 1, 1, opacity);
    node.visible = opacity > 0.001;
  }

  /** A rider sorts among the tram's slices at its own ground point, facing the way the tram runs, up on its floor, with no status icon. */
  override seatRider(id: string, localCm: Vec2): void {
    const node = this.nodes.get(id) as Node2D | undefined;
    const vehicleId = this.riders.get(id);
    if (node === undefined || vehicleId === undefined) {
      return;
    }
    const heading = this.vehiclePlaces.get(vehicleId)?.[1] ?? 90;
    const dir = headingDir(heading);
    const left = new Vec2(dir.y, -dir.x);
    const fromMiddle = dir.mul(localCm.x / 100 + this.vehicleLengthM(vehicleId) / 2).add(left.mul(localCm.y / 100));
    node.pos = iso(fromMiddle.x, fromMiddle.y);
    node.setMeta("facing", heading);
    this.lift(node, -roundi((16 * Number(StylePack.tramLayout().floor_cm ?? 40)) / 100));
    (node.getNode<Sprite2D>("Icon") as Sprite2D).visible = false;
    this.animate(id);
  }

  /** Raises everything drawn for `root` (not its ground point, which sorts it) by `lift` pixels (negative is up). */
  private lift(root: Node2D, lift: number): void {
    const was = root.getMeta<number>("lift", 0);
    if (lift === was) {
      return;
    }
    for (const c of root.children) {
      if (c instanceof Node2D) {
        c.position.y += lift - was;
      }
    }
    root.setMeta("lift", lift);
  }

  override stepOff(id: string): void {
    super.stepOff(id);
    const node = this.nodes.get(id) as Node2D | undefined;
    if (node !== undefined) {
      this.lift(node, 0);
      this.setPresence(id, this.headlines.get(id) ?? "Unknown");
    }
  }

  override setDoors(id: string, open: boolean): void {
    super.setDoors(id, open);
    const t = this.trams.get(id);
    if (t === undefined) {
      return;
    }
    t.doorTo = open ? 1 : 0;
    if (open || t.door < 0) {
      t.side = this.doorSide(id);
    }
    if (t.door < 0) {
      t.door = t.doorTo;
      this.placeLeaves(id);
    }
  }

  /** The leaves as the base class names them: the near (south) side is the right of an eastbound tram and the left of a westbound one. */
  override doorLeaves(id: string): Dict[] {
    const out: Dict[] = [];
    const east = headingDir(this.vehiclePlaces.get(id)?.[1] ?? 90).x >= 0;
    for (const leaf of this.trams.get(id)?.leaves ?? []) {
      out.push({ node: leaf.node, side: leaf.near === east ? "right" : "left", leaf: leaf.plusX === east ? "fore" : "aft" });
    }
    return out;
  }

  override doorAmount(id: string): number {
    return Math.max(0, this.trams.get(id)?.door ?? 0);
  }

  override animateVehicles(delta: number): void {
    for (const [id, t] of this.trams) {
      if (t.door >= 0 && t.door !== t.doorTo) {
        t.door = moveToward(t.door, t.doorTo, delta > 0 ? delta / DOOR_S : 0);
        this.placeLeaves(id);
      }
      const node = this.vehicleNodes.get(id) as Node2D | undefined;
      if (node !== undefined) {
        const opacity = this.vehicleOpacity(id);
        node.modulate = colour(1, 1, 1, opacity);
        node.visible = opacity > 0.001;
      }
    }
  }

  /** Slides tram `id`'s leaves on its platform side as far open as its doors are. */
  private placeLeaves(id: string): void {
    const t = this.trams.get(id);
    if (t === undefined) {
      return;
    }
    const amount = Math.max(0, t.door);
    const side = t.side;
    const slide = Number(StylePack.tramLayout().door_slide_cm ?? 60) / 100;
    for (const leaf of this.doorLeaves(id)) {
      const own = t.leaves.find((l) => l.node === leaf.node) as Leaf;
      const opens = side === 0 || side > 0 === (leaf.side === "left");
      const dx = opens ? slide * amount * (own.plusX ? 1 : -1) : 0;
      (leaf.node as Node2D).pos = own.rest.add(iso(dx, 0));
    }
  }

  override despawnVehicle(id: string): void {
    super.despawnVehicle(id);
    this.trams.delete(id);
  }

  override process(delta: number): void {
    if (this.camera !== null && (this.drifting || this.flight !== null)) {
      this.advanceCamera(delta);
    }
    this.animateVehicles(delta);
    if (!this.groundBaked && this.ground !== null) {
      this.bakeGround();
    }
    this.shimmerClock += delta;
    if (this.shimmerClock >= SHIMMER_S) {
      this.shimmerClock = this.shimmerClock % SHIMMER_S;
      this.waterFrame = (this.waterFrame + 1) % 2;
      for (const entry of this.baked) {
        if (entry.frames > 1 && entry.day.length > 1) {
          entry.sprite.texture = entry.day[this.waterFrame % entry.day.length];
        }
      }
    }
    // What Godot's nodes do for themselves each frame: the bodies' clips and the rain.
    for (const node of this.nodes.values()) {
      (node as Node2D).getNode<AnimatedSprite2D>("Body")?.advance(delta);
    }
    if (this.rainOverlay !== null) {
      this.rainOverlay.size = this.viewSize.clone();
      this.rainOverlay.process(delta);
    }
  }

  /** Open: the roof and dome come off and the south and east façades drop to their low twins; the far walls stay. */
  override applyOpen(id: string, open: boolean): void {
    const shell = this.shells.get(id);
    if (shell === undefined) {
      return;
    }
    shell.roof.visible = !open || this.keepRoofs;
    for (const n of shell.near) {
      n.visible = !open;
    }
    for (const n of shell.low) {
      n.visible = open;
    }
    // A surface inside this building draws at LABEL_Z, above the world,
    // so the y-sort no longer hides it behind the roof or the near walls
    // just toggled: show or hide it here instead (hidden under a kept roof
    // too).
    for (const [sid, b] of this.surfaceBuilding) {
      const node = this.surfaces.get(sid)?.node;
      if (b === id && node instanceof Node2D) {
        node.visible = open && !this.keepRoofs;
      }
    }
    // A name tag inside this building draws at LABEL_Z, above the world: show or hide it here instead.
    for (const [occ, b] of this.inBuilding) {
      if (b === id) {
        this.refreshLabel(occ);
      }
    }
  }

  override shellState(id: string): Dict {
    const shell = this.shells.get(id);
    return shell === undefined ? {} : { roof: shell.roof.visible };
  }

  /** The palette's day colour of `name` (magenta for a name it has not). */
  kitColour(name: string): Colour {
    const k = this.kit.palette.names.indexOf(name);
    return k >= 0 ? { ...this.kit.palette.day[k + 1] } : colour(1, 0, 1);
  }
}

/** Ground point `p` (metres) on the screen, unrounded. */
export function isoExact(p: Vec2): Vec2 {
  return new Vec2((p.x - p.y) * 16, (p.x + p.y) * 8);
}

/** The unit ground direction of `heading` (degrees clockwise from north). */
export function headingDir(heading: number): Vec2 {
  return new Vec2(Math.sin(degToRad(heading)), -Math.cos(degToRad(heading)));
}

/** String.capitalize(), spaces then dropped, as the pack names a container after its kind ("great-tree" -> "Great-tree"). */
function capitalize(kind: string): string {
  return kind
    .replaceAll("_", " ")
    .toLowerCase()
    .split(" ")
    .filter((w) => w !== "")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");
}

function approx(a: number, b: number): boolean {
  if (a === b) {
    return true;
  }
  return Math.abs(a - b) < Math.max(0.00001 * Math.abs(a), 0.00001);
}

function closestOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = b.sub(a);
  const l2 = ab.lengthSquared();
  if (l2 < 1e-20) {
    return a.clone();
  }
  const t = clampf(p.sub(a).dot(ab) / l2, 0, 1);
  return a.add(ab.mul(t));
}

function parseColour(html: string): Colour {
  const h = html.replace("#", "");
  const v = parseInt(h.slice(0, 6), 16);
  const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return colour(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, a);
}
