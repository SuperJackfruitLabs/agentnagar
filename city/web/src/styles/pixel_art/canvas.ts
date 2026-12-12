// The parts of Godot's 2D canvas the pixel-art pack leans on: Node2D,
// Sprite2D, AnimatedSprite2D, Polygon2D, Line2D, a Label, PointLight2D,
// textures, and the order Godot draws them in. This file follows no GDScript
// file: it stands in for the engine's CanvasItem nodes and its canvas
// renderer's ordering (RendererCanvasCull), so pack.ts and townscape.ts can
// build the same tree pack.gd and townscape.gd build, and be tested the same
// way.
//
// Each node is a three.js Object3D, so the shared StylePack bookkeeping
// (its nodes, riders and vehicles) holds them as it holds a 3D pack's, but
// none is ever added to the three.js scene: `collect` walks the tree and
// gives what it draws, in Godot's order, to the pack's renderer (draw.ts).
//
// The order is Godot's (CanvasItem.z_index, y_sort_enabled):
//
// - Every item lands in the list of its z index (relative to its parent's
//   unless it says otherwise); lists are drawn lowest first, each in the
//   order its items came.
// - A node with y-sort on draws its descendants sorted by the y of their
//   origin, children of a y-sorted child among them (flattened), each other
//   child with all its own children as one unit at its origin. Two units
//   whose y Godot holds equal (Math::is_equal_approx) keep the order they
//   have in the tree.
// - Visibility and modulate pass down the tree whatever the order.

import { Object3D } from "three";
import { Vec2 } from "../../core/gd";

/** Bumped whenever the shape of a canvas tree changes (a child added or removed, a z index or y-sort set). */
export let structureRevision = 0;

export function touchStructure(): void {
  structureRevision += 1;
}

// ---- Textures ----

/** A picture of palette indices, one byte a pixel (0 is empty): a baked chunk, or a page of the kit's atlas. */
export class IndexImage {
  /** Bumped when its pixels change, so the renderer uploads them again. */
  version = 0;
  constructor(
    readonly width: number,
    readonly height: number,
    readonly data: Uint8Array = new Uint8Array(width * height),
  ) {}

  get(x: number, y: number): number {
    return this.data[y * this.width + x];
  }
}

/**
 * A texture as a sprite draws it: a rectangle of an index image. A kit
 * sprite's texture is a region of an atlas page; its night twin is the same
 * region drawn through the palette's night colours (`night`), which is
 * exactly what the twin's file holds (pixel_kit.ts). A baked chunk's is its
 * own image, drawn by day or night as its material says.
 */
export class Texture2D {
  constructor(
    /** The file it was loaded from, under the pack's folder; "" for one made in code. */
    readonly resourcePath: string,
    readonly image: IndexImage,
    readonly x: number,
    readonly y: number,
    readonly width: number,
    readonly height: number,
    /** Drawn in the palette's night colours. */
    readonly night = false,
  ) {}

  getWidth(): number {
    return this.width;
  }

  getHeight(): number {
    return this.height;
  }

  /** The index at (x, y) of this texture. */
  index(x: number, y: number): number {
    return this.image.get(this.x + x, this.y + y);
  }
}

/** A region of another texture (Godot's AtlasTexture): a frame of a character sheet. */
export class AtlasTexture extends Texture2D {
  constructor(
    readonly atlas: Texture2D,
    readonly region: { x: number; y: number; w: number; h: number },
  ) {
    super("", atlas.image, atlas.x + region.x, atlas.y + region.y, region.w, region.h, atlas.night);
  }
}

/** The palette-swap material the baked ground shares (palette_swap.gdshader's `night`). */
export class PaletteMaterial {
  night = false;
}

// ---- Nodes ----

export interface Colour {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function colour(r: number, g: number, b: number, a = 1): Colour {
  return { r, g, b, a };
}

export const WHITE: Readonly<Colour> = Object.freeze(colour(1, 1, 1, 1));

export class Node2D extends Object3D {
  private zIndexValue = 0;
  private ySortValue = false;
  /** Whether z_index adds to the parent's (Godot's default). */
  zAsRelative = true;
  /** CanvasItem.modulate: multiplies this node and everything under it. */
  modulate: Colour = colour(1, 1, 1, 1);

  constructor(name = "") {
    super();
    this.name = name;
  }

  get zIndex(): number {
    return this.zIndexValue;
  }

  set zIndex(z: number) {
    if (z !== this.zIndexValue) {
      this.zIndexValue = z;
      touchStructure();
    }
  }

  get ySortEnabled(): boolean {
    return this.ySortValue;
  }

  set ySortEnabled(on: boolean) {
    if (on !== this.ySortValue) {
      this.ySortValue = on;
      touchStructure();
    }
  }

  override add(...objects: Object3D[]): this {
    super.add(...objects);
    touchStructure();
    return this;
  }

  override remove(...objects: Object3D[]): this {
    super.remove(...objects);
    touchStructure();
    return this;
  }

  /** Node.add_child. */
  addChild(node: Node2D): void {
    this.add(node);
  }

  /** Its position in its parent, as a Vec2. */
  get pos(): Vec2 {
    return new Vec2(this.position.x, this.position.y);
  }

  set pos(p: Vec2) {
    this.position.x = p.x;
    this.position.y = p.y;
  }

  /** Its origin in the canvas (Godot's global_position): the sum of the positions down to it. */
  globalPosition(): Vec2 {
    let x = 0;
    let y = 0;
    for (let n: Object3D | null = this; n instanceof Node2D; n = n.parent) {
      x += n.position.x;
      y += n.position.y;
    }
    return new Vec2(x, y);
  }

  /** Whether it and every node above it are shown (is_visible_in_tree). */
  isVisibleInTree(): boolean {
    for (let n: Object3D | null = this; n !== null; n = n.parent) {
      if (!n.visible) {
        return false;
      }
    }
    return true;
  }

  /** Node.get_meta. */
  getMeta<T = unknown>(key: string, fallback?: T): T {
    return (key in this.userData ? this.userData[key] : fallback) as T;
  }

  setMeta(key: string, value: unknown): void {
    this.userData[key] = value;
  }

  hasMeta(key: string): boolean {
    return key in this.userData;
  }

  /** Node.get_node(name) for a direct child; null when there is none. */
  getNode<T extends Node2D = Node2D>(name: string): T | null {
    for (const c of this.children) {
      if (c.name === name) {
        return c as T;
      }
    }
    return null;
  }

  /** Every descendant that is a `type`, depth first (find_children("*", type)). */
  findChildren<T extends Node2D>(type: abstract new (...args: never[]) => T): T[] {
    const out: T[] = [];
    const walk = (n: Object3D): void => {
      for (const c of n.children) {
        if (c instanceof type) {
          out.push(c);
        }
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  /** Node.is_ancestor_of. */
  isAncestorOf(node: Object3D): boolean {
    for (let n = node.parent; n !== null; n = n.parent) {
      if (n === this) {
        return true;
      }
    }
    return false;
  }

  /** What this node draws itself, at canvas position (x, y) and colour `m`; nothing for a plain Node2D. */
  drawSelf(_out: DrawList, _x: number, _y: number, _m: Colour): void {}
}

export class Sprite2D extends Node2D {
  texture: Texture2D | null = null;
  /** Godot's default is true; the pack sets every sprite it makes to false. */
  centered = true;
  offset = new Vec2();
  flipH = false;
  /** The ground's palette-swap material; null for a kit sprite (its texture says day or night). */
  material: PaletteMaterial | null = null;

  /** The top-left corner of the drawn texture, from the node's origin. */
  drawnOrigin(): Vec2 {
    const t = this.texture;
    if (t === null) {
      return this.offset.clone();
    }
    return this.centered ? new Vec2(this.offset.x - Math.floor(t.width / 2), this.offset.y - Math.floor(t.height / 2)) : this.offset.clone();
  }

  override drawSelf(out: DrawList, x: number, y: number, m: Colour): void {
    const t = this.texture;
    if (t === null) {
      return;
    }
    const o = this.drawnOrigin();
    const night = this.material !== null ? this.material.night : t.night;
    out.sprite(t, x + o.x, y + o.y, this.flipH, night, m);
  }
}

/** An animation's frames and pace (SpriteFrames). */
export class SpriteFrames {
  readonly animations = new Map<string, { speed: number; frames: Texture2D[] }>();

  addAnimation(name: string): void {
    this.animations.set(name, { speed: 5, frames: [] });
  }

  setAnimationSpeed(name: string, fps: number): void {
    const a = this.animations.get(name);
    if (a !== undefined) {
      a.speed = fps;
    }
  }

  addFrame(name: string, texture: Texture2D): void {
    this.animations.get(name)?.frames.push(texture);
  }

  hasAnimation(name: string): boolean {
    return this.animations.has(name);
  }

  getFrameCount(name: string): number {
    return this.animations.get(name)?.frames.length ?? 0;
  }

  getFrameTexture(name: string, index: number): Texture2D | null {
    return this.animations.get(name)?.frames[index] ?? null;
  }
}

/** AnimatedSprite2D: plays one animation of its SpriteFrames, looping, at its speed times `speedScale`. */
export class AnimatedSprite2D extends Node2D {
  spriteFrames: SpriteFrames | null = null;
  animation = "";
  frame = 0;
  frameProgress = 0;
  speedScale = 1;
  centered = true;
  offset = new Vec2();
  flipH = false;
  playing = false;

  /** Plays `name` from its first frame, or goes on with it when it is already the one playing. */
  play(name: string): void {
    if (name !== this.animation) {
      this.animation = name;
      this.frame = 0;
      this.frameProgress = 0;
    }
    this.playing = true;
  }

  /** Moves the animation on by `delta` seconds (the node's _process). */
  advance(delta: number): void {
    const a = this.spriteFrames?.animations.get(this.animation);
    if (!this.playing || a === undefined || a.frames.length === 0) {
      return;
    }
    this.frameProgress += a.speed * this.speedScale * delta;
    while (this.frameProgress >= 1) {
      this.frameProgress -= 1;
      this.frame = (this.frame + 1) % a.frames.length;
    }
  }

  currentTexture(): Texture2D | null {
    const a = this.spriteFrames?.animations.get(this.animation);
    if (a === undefined || a.frames.length === 0) {
      return null;
    }
    return a.frames[Math.min(this.frame, a.frames.length - 1)];
  }

  override drawSelf(out: DrawList, x: number, y: number, m: Colour): void {
    const t = this.currentTexture();
    if (t === null) {
      return;
    }
    const ox = this.centered ? this.offset.x - Math.floor(t.width / 2) : this.offset.x;
    const oy = this.centered ? this.offset.y - Math.floor(t.height / 2) : this.offset.y;
    out.sprite(t, x + ox, y + oy, this.flipH, t.night, m);
  }
}

/** A filled polygon of one colour (Polygon2D): four points at most here. */
export class Polygon2D extends Node2D {
  polygon: Vec2[] = [];
  color: Colour = colour(1, 1, 1, 1);

  override drawSelf(out: DrawList, x: number, y: number, m: Colour): void {
    const p = this.polygon;
    if (p.length < 3) {
      return;
    }
    const c = multiply(this.color, m);
    const q = p.length >= 4 ? p : [p[0], p[1], p[2], p[2]];
    out.solid(x + q[0].x, y + q[0].y, x + q[1].x, y + q[1].y, x + q[2].x, y + q[2].y, x + q[3].x, y + q[3].y, c);
  }
}

/** A line of a width and one colour, not antialiased (Line2D): each segment a quad. */
export class Line2D extends Node2D {
  points: Vec2[] = [];
  width = 1;
  defaultColor: Colour = colour(1, 1, 1, 1);

  override drawSelf(out: DrawList, x: number, y: number, m: Colour): void {
    const c = multiply(this.defaultColor, m);
    for (let k = 1; k < this.points.length; k++) {
      const a = this.points[k - 1];
      const b = this.points[k];
      const d = b.sub(a).normalized();
      const n = new Vec2(-d.y, d.x).mul(this.width / 2);
      out.solid(x + a.x + n.x, y + a.y + n.y, x + b.x + n.x, y + b.y + n.y, x + b.x - n.x, y + b.y - n.y, x + a.x - n.x, y + a.y - n.y, c);
    }
  }
}

/**
 * A name tag (Godot's Label, as make_occupant sets one up): its text
 * centred in a box `size` wide from `position`, in the font at `fontSize`
 * pixels, with an outline. The renderer draws its text into a picture.
 */
export class Label2D extends Node2D {
  private textValue = "";
  /** Bumped when what it shows changes, so its picture is drawn again. */
  version = 0;
  fontSize = 8;
  outlineSize = 3;
  /** Godot's default theme's label colour. */
  fontColor: Colour = colour(0.875, 0.875, 0.875, 1);
  outlineColor: Colour = colour(0, 0, 0, 1);
  size = new Vec2(120, 24);
  /** The font family the picture is drawn in. */
  font = "sans-serif";
  /** A line's height in pixels, the gap below it included; 0 for the renderer's own rule. */
  lineHeight = 0;

  get text(): string {
    return this.textValue;
  }

  set text(t: string) {
    if (t !== this.textValue) {
      this.textValue = t;
      this.version += 1;
    }
  }

  override drawSelf(out: DrawList, x: number, y: number, m: Colour): void {
    if (this.textValue !== "") {
      out.label(this, x, y, m);
    }
  }
}

/**
 * A light on the canvas (PointLight2D) as the pack makes its lamps: a
 * radial pool `texture_scale` times a 128 x 64 gradient, warm at its middle
 * and gone at its edge, added over what it shines on at `energy`. The
 * renderer lights the picture by it (draw.ts); it draws nothing itself.
 */
export class PointLight2D extends Node2D {
  energy = 1;
  textureScale = 1;
  /** The gradient texture's size, in pixels, before its scale. */
  textureSize = new Vec2(128, 64);
  color: Colour = colour(1, 0.66, 0.26, 1);
}

export function multiply(a: Colour, b: Colour): Colour {
  return colour(a.r * b.r, a.g * b.g, a.b * b.b, a.a * b.a);
}

// ---- What the canvas draws, in order ----

/** Takes what each node draws, in the order it is drawn; draw.ts writes it to the GPU. */
export interface DrawList {
  sprite(t: Texture2D, x: number, y: number, flipH: boolean, night: boolean, m: Colour): void;
  solid(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, c: Colour): void;
  label(label: Label2D, x: number, y: number, m: Colour): void;
}

/** One y-sorted unit: a node drawn with its children at its origin, and the y-sorted nodes between it and the sort's root. */
interface Unit {
  node: Node2D;
  chain: Node2D[];
  index: number;
  key: number;
}

const CMP_EPSILON = 0.00001;

/** Math::is_equal_approx. */
function equalApprox(a: number, b: number): boolean {
  if (a === b) {
    return true;
  }
  const tolerance = Math.max(CMP_EPSILON * Math.abs(a), CMP_EPSILON);
  return Math.abs(a - b) < tolerance;
}

/** Whether unit `a` draws before unit `b` (Godot's ItemYSort). */
function before(a: Unit, b: Unit): boolean {
  return equalApprox(a.key, b.key) ? a.index < b.index : a.key < b.key;
}

/**
 * Walks a canvas tree and hands what it draws to a DrawList in Godot's
 * order. The y-sort groups are found again only when the tree's shape
 * changes; each frame their units' places are read and their order is
 * mended from the last frame's (an insertion sort: few move far at once).
 */
export class CanvasOrder {
  private revision = -1;
  private readonly groups = new Map<Node2D, Unit[]>();
  private buckets = new Map<number, BucketList>();

  /** Draws `root` (and what is under it) into one list per z index; then calls `each` with the lists, lowest z first. */
  collect(root: Node2D, make: (z: number) => DrawList): number[] {
    if (this.revision !== structureRevision) {
      this.groups.clear();
      this.revision = structureRevision;
    }
    this.buckets.clear();
    this.visit(root, 0, 0, 0, WHITE, make);
    return [...this.buckets.keys()].sort((a, b) => a - b);
  }

  /** The list for z index `z` this frame. */
  private bucket(z: number, make: (z: number) => DrawList): BucketList {
    let b = this.buckets.get(z);
    if (b === undefined) {
      b = { list: make(z) };
      this.buckets.set(z, b);
    }
    return b;
  }

  private visit(node: Node2D, parentZ: number, px: number, py: number, pm: Colour, make: (z: number) => DrawList): void {
    if (!node.visible) {
      return;
    }
    const z = node.zAsRelative ? parentZ + node.zIndex : node.zIndex;
    const x = px + node.position.x;
    const y = py + node.position.y;
    const m = node.modulate === WHITE || isWhite(node.modulate) ? pm : multiply(pm, node.modulate);
    node.drawSelf(this.bucket(z, make).list, x, y, m);
    if (node.ySortEnabled) {
      const units = this.unitsOf(node);
      for (const u of units) {
        let ky = 0;
        for (const c of u.chain) {
          ky += c.position.y;
        }
        u.key = ky + u.node.position.y;
      }
      // Mend last frame's order (stable, and nearly sorted already).
      for (let i = 1; i < units.length; i++) {
        const u = units[i];
        let j = i - 1;
        while (j >= 0 && before(u, units[j])) {
          units[j + 1] = units[j];
          j -= 1;
        }
        units[j + 1] = u;
      }
      for (const u of units) {
        let cz = z;
        let cx = x;
        let cy = y;
        let cm = m;
        let shown = true;
        for (const c of u.chain) {
          if (!c.visible) {
            shown = false;
            break;
          }
          cz = c.zAsRelative ? cz + c.zIndex : c.zIndex;
          cx += c.position.x;
          cy += c.position.y;
          if (!isWhite(c.modulate)) {
            cm = multiply(cm, c.modulate);
          }
        }
        if (shown) {
          this.visit(u.node, cz, cx, cy, cm, make);
        }
      }
      return;
    }
    for (const c of node.children) {
      if (c instanceof Node2D) {
        this.visit(c, z, x, y, m, make);
      }
    }
  }

  /** The units y-sorted under `root`, in the order they were last drawn. */
  private unitsOf(root: Node2D): Unit[] {
    let units = this.groups.get(root);
    if (units === undefined) {
      units = [];
      let index = 0;
      const gather = (n: Node2D, chain: Node2D[]): void => {
        for (const c of n.children) {
          if (!(c instanceof Node2D)) {
            continue;
          }
          if (c.ySortEnabled) {
            gather(c, [...chain, c]);
          } else {
            (units as Unit[]).push({ node: c, chain, index: index++, key: 0 });
          }
        }
      };
      gather(root, []);
      this.groups.set(root, units);
    }
    return units;
  }
}

interface BucketList {
  list: DrawList;
}

function isWhite(c: Colour): boolean {
  return c.r === 1 && c.g === 1 && c.b === 1 && c.a === 1;
}
