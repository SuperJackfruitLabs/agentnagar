// Draws the pixel-art pack's canvas with three.js. This file follows no
// GDScript file: it is what Godot's 2D renderer does for pack.gd, written
// for the one WebGL renderer the client has.
//
// - Every sprite, line and polygon of the pack's canvas is a quad in one
//   vertex buffer, written each frame in Godot's order (canvas.ts) and drawn
//   in as few calls as there are textures in a row: the kit's atlas page,
//   then each baked ground chunk. Quads are in world pixels; the camera
//   sits on a whole world pixel and a world pixel is a whole number of
//   device pixels (PixelArtPack.deviceScale), so the grid is crisp at any
//   pixel ratio and does not shimmer as the view moves.
// - Textures are palette indices, one byte a pixel, drawn through the
//   palette-swap shader (palette_swap.ts), with nearest sampling.
// - The picture is drawn into a target of its own, then laid on the page
//   with the lamps: Godot's PointLight2D in its add mode adds the light's
//   colour times the lit item's own colour, so each pixel the canvas drew
//   is its colour times one plus the lamps' light there (each lamp's pool
//   its 128 x 64 radial gradient, scaled, sampled with linear filtering as
//   Godot samples a light); the clear colour round the district is not lit.
// - Rain (rain_overlay.ts) is drawn over that, in the page's own pixels, as
//   its CanvasLayer is over the world.
// - A name tag's text is drawn by the page's 2D canvas into a picture of
//   its own, with its outline, at the device pixels it is shown at.

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  GLSL3,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  NearestFilter,
  NormalBlending,
  OrthographicCamera,
  RawShaderMaterial,
  RedFormat,
  Scene,
  Sphere,
  Texture,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  CanvasTexture,
  DynamicDrawUsage,
} from "three";
import type { WebGLRenderer } from "three";
import type { Colour, DrawList, Label2D, Texture2D } from "./canvas";
import { CanvasOrder, IndexImage } from "./canvas";
import type { PixelArtPack } from "./pack";
import { MODE_DAY, MODE_NIGHT, MODE_SOLID, MODE_TEXT, PALETTE_SWAP_FRAGMENT, PALETTE_SWAP_VERTEX, paletteUniforms } from "./palette_swap";

/** Floats a vertex: position (2), texel (2), tint (4), mode (1). */
const STRIDE = 9;
/** The most lamps the light pass takes; the district has far fewer. */
export const MAX_LAMPS = 128;
/** The name tags' picture. */
const TEXT_PAGE = 2048;

/** One z index's quads for a frame, in the order they came. */
class Bucket implements DrawList {
  verts = new Float32Array(STRIDE * 4 * 256);
  images: (IndexImage | null)[] = [];
  count = 0;

  constructor(private readonly owner: PixelDraw) {}

  reset(): void {
    this.count = 0;
    this.images.length = 0;
  }

  private room(): number {
    const need = (this.count + 1) * STRIDE * 4;
    if (need > this.verts.length) {
      const bigger = new Float32Array(Math.max(need, this.verts.length * 2));
      bigger.set(this.verts);
      this.verts = bigger;
    }
    return this.count * STRIDE * 4;
  }

  private vertex(at: number, x: number, y: number, u: number, v: number, c: Colour, mode: number): void {
    const a = this.verts;
    a[at] = x;
    a[at + 1] = y;
    a[at + 2] = u;
    a[at + 3] = v;
    a[at + 4] = c.r;
    a[at + 5] = c.g;
    a[at + 6] = c.b;
    a[at + 7] = c.a;
    a[at + 8] = mode;
  }

  sprite(t: Texture2D, x: number, y: number, flipH: boolean, night: boolean, m: Colour): void {
    if (t.image.width === 0) {
      // The magenta placeholder.
      this.solid(x, y, x + t.width, y, x + t.width, y + t.height, x, y + t.height, { r: m.r, g: 0, b: m.b, a: m.a });
      return;
    }
    const at = this.room();
    const mode = night ? MODE_NIGHT : MODE_DAY;
    const u0 = flipH ? t.x + t.width : t.x;
    const u1 = flipH ? t.x : t.x + t.width;
    const v0 = t.y;
    const v1 = t.y + t.height;
    this.vertex(at, x, y, u0, v0, m, mode);
    this.vertex(at + STRIDE, x + t.width, y, u1, v0, m, mode);
    this.vertex(at + STRIDE * 2, x + t.width, y + t.height, u1, v1, m, mode);
    this.vertex(at + STRIDE * 3, x, y + t.height, u0, v1, m, mode);
    this.images[this.count] = t.image;
    this.count += 1;
  }

  solid(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, c: Colour): void {
    const at = this.room();
    this.vertex(at, x0, y0, 0, 0, c, MODE_SOLID);
    this.vertex(at + STRIDE, x1, y1, 0, 0, c, MODE_SOLID);
    this.vertex(at + STRIDE * 2, x2, y2, 0, 0, c, MODE_SOLID);
    this.vertex(at + STRIDE * 3, x3, y3, 0, 0, c, MODE_SOLID);
    this.images[this.count] = null;
    this.count += 1;
  }

  label(label: Label2D, x: number, y: number, m: Colour): void {
    const slot = this.owner.textSlot(label);
    if (slot === null) {
      return;
    }
    const at = this.room();
    const left = x + slot.dx;
    const top = y + slot.dy;
    this.vertex(at, left, top, slot.x, slot.y, m, MODE_TEXT);
    this.vertex(at + STRIDE, left + slot.worldW, top, slot.x + slot.w, slot.y, m, MODE_TEXT);
    this.vertex(at + STRIDE * 2, left + slot.worldW, top + slot.worldH, slot.x + slot.w, slot.y + slot.h, m, MODE_TEXT);
    this.vertex(at + STRIDE * 3, left, top + slot.worldH, slot.x, slot.y + slot.h, m, MODE_TEXT);
    this.images[this.count] = null;
    this.count += 1;
  }
}

/** Where a name tag's picture is in the text page, and where it is drawn from the label's origin. */
interface TextSlot {
  x: number;
  y: number;
  w: number;
  h: number;
  worldW: number;
  worldH: number;
  scale: number;
  dx: number;
  dy: number;
  version: number;
  page: number;
}

export class PixelDraw extends Group {
  /** What the host renders the pack's group through (its own projection is in the shaders). */
  readonly order = new CanvasOrder();
  /** Quads drawn last frame, and draw calls, for the measuring tools. */
  quads = 0;
  calls = 0;
  private readonly buckets = new Map<number, Bucket>();
  private readonly batchScene = new Scene();
  private readonly batchCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private batchGeometry: BufferGeometry | null = null;
  private batchBuffer: InterleavedBuffer | null = null;
  private readonly batchMesh: Mesh;
  private capacity = 0;
  private readonly materials = new Map<IndexImage, RawShaderMaterial>();
  private readonly textures = new Map<IndexImage, { texture: DataTexture; version: number }>();
  private readonly shared: Record<string, { value: unknown }>;
  private readonly composite: Mesh;
  private readonly compositeMaterial: RawShaderMaterial;
  private readonly rainMesh: Mesh;
  private readonly rainGeometry: BufferGeometry;
  private rainCapacity = 0;
  private target: WebGLRenderTarget | null = null;
  /** The drawing buffer's size in device pixels and the pixel ratio, as last drawn. */
  private bufferSize = new Vector2(0, 0);
  private text: { canvas: HTMLCanvasElement | OffscreenCanvas; context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; texture: Texture } | null = null;
  private textShelf = { x: 0, y: 0, h: 0, page: 0 };
  private readonly empty = new DataTexture(new Uint8Array(1), 1, 1, RedFormat, UnsignedByteType);

  constructor(private readonly pack: PixelArtPack) {
    super();
    this.name = "PixelDraw";
    const pal = paletteUniforms(pack.kit.palette);
    this.empty.needsUpdate = true;
    this.shared = {
      uCam: { value: new Vector2() },
      uScale: { value: 1 },
      uHalf: { value: new Vector2() },
      uSize: { value: new Vector2(1, 1) },
      uText: { value: this.empty },
      day_c: { value: pal.day },
      night_c: { value: pal.night },
    };
    this.batchMesh = new Mesh(new BufferGeometry(), []);
    this.batchMesh.frustumCulled = false;
    this.batchScene.add(this.batchMesh);
    this.batchScene.matrixWorldAutoUpdate = false;

    // The page's pass: the canvas's picture, lit by the lamps, over the clear colour.
    const triangle = new BufferGeometry();
    triangle.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
    triangle.boundingSphere = new Sphere(new Vector3(), Infinity);
    this.compositeMaterial = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: COMPOSITE_VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      uniforms: {
        uScene: { value: null },
        uClear: { value: [0, 0, 0] },
        uLamps: { value: 0 },
        uLamp: { value: new Float32Array(MAX_LAMPS * 4) },
        uLampColour: { value: new Float32Array(MAX_LAMPS * 4) },
        uHeight: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: NormalBlending,
      side: DoubleSide,
    });
    this.compositeMaterial.forceSinglePass = true;
    this.composite = new Mesh(triangle, this.compositeMaterial);
    this.composite.frustumCulled = false;
    this.composite.renderOrder = 0;
    this.composite.onBeforeRender = (renderer) => this.drawCanvas(renderer);
    this.add(this.composite);

    this.rainGeometry = new BufferGeometry();
    this.rainGeometry.boundingSphere = new Sphere(new Vector3(), Infinity);
    this.rainMesh = new Mesh(
      this.rainGeometry,
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: RAIN_VERTEX,
        fragmentShader: RAIN_FRAGMENT,
        uniforms: { uSize: { value: new Vector2(1, 1) } },
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: NormalBlending,
        side: DoubleSide,
      }),
    );
    (this.rainMesh.material as RawShaderMaterial).forceSinglePass = true;
    this.rainMesh.frustumCulled = false;
    this.rainMesh.renderOrder = 1;
    this.rainMesh.visible = false;
    this.add(this.rainMesh);
  }

  /** Called by the host's render as it starts (the scene's matrices are brought up to date): the frame is written here. */
  override updateMatrixWorld(force?: boolean): void {
    super.updateMatrixWorld(force);
    this.prepare();
  }

  /** The drawing buffer's size this frame: as last drawn, or the view's size at the pixel ratio before the first. */
  private size(): Vector2 {
    if (this.bufferSize.x > 0) {
      return this.bufferSize;
    }
    const dpr = this.pack.pixelRatio;
    return new Vector2(Math.floor(this.pack.viewSize.x * dpr), Math.floor(this.pack.viewSize.y * dpr));
  }

  /** Writes the frame: the canvas's quads in order, the lamps and the rain. */
  prepare(): void {
    const pack = this.pack;
    const camera = pack.camera;
    if (camera === null) {
      return;
    }
    const size = this.size();
    const s = pack.deviceScale();
    const half = new Vector2(Math.floor(size.x / 2), Math.floor(size.y / 2));
    const cam = camera.position;
    (this.shared.uCam.value as Vector2).set(cam.x, cam.y);
    this.shared.uScale.value = s;
    (this.shared.uHalf.value as Vector2).copy(half);
    (this.shared.uSize.value as Vector2).copy(size);

    // The canvas, in Godot's order.
    for (const b of this.buckets.values()) {
      b.reset();
    }
    const zs = this.order.collect(pack.canvas, (z) => {
      let b = this.buckets.get(z);
      if (b === undefined) {
        b = new Bucket(this);
        this.buckets.set(z, b);
      }
      return b;
    });
    let total = 0;
    for (const z of zs) {
      total += (this.buckets.get(z) as Bucket).count;
    }
    this.ensureCapacity(total);
    const buffer = this.batchBuffer as InterleavedBuffer;
    const array = buffer.array as Float32Array;
    const geometry = this.batchGeometry as BufferGeometry;
    geometry.clearGroups();
    const materials: RawShaderMaterial[] = [];
    const used = new Map<RawShaderMaterial, number>();
    let at = 0;
    let runStart = 0;
    let runImage: IndexImage | null = null;
    const close = (end: number): void => {
      if (end <= runStart) {
        return;
      }
      const m = this.materialFor(runImage);
      let index = used.get(m);
      if (index === undefined) {
        index = materials.length;
        materials.push(m);
        used.set(m, index);
      }
      geometry.addGroup(runStart * 6, (end - runStart) * 6, index);
      runStart = end;
    };
    for (const z of zs) {
      const b = this.buckets.get(z) as Bucket;
      array.set(b.verts.subarray(0, b.count * STRIDE * 4), at * STRIDE * 4);
      for (let k = 0; k < b.count; k++) {
        const img = b.images[k];
        if (img !== null && img !== runImage) {
          if (runImage !== null) {
            close(at + k);
          }
          runImage = img;
        }
      }
      at += b.count;
    }
    close(at);
    this.quads = at;
    this.calls = geometry.groups.length;
    buffer.needsUpdate = true;
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0, at * STRIDE * 4);
    geometry.setDrawRange(0, at * 6);
    this.batchMesh.material = materials;

    // The lamps, in the target's own pixels, y up.
    const uniforms = this.compositeMaterial.uniforms;
    const lamps = uniforms.uLamp.value as Float32Array;
    const colours = uniforms.uLampColour.value as Float32Array;
    let n = 0;
    for (const lamp of pack.lamps) {
      if (n >= MAX_LAMPS || lamp.energy <= 0 || !lamp.isVisibleInTree()) {
        continue;
      }
      const g = lamp.globalPosition();
      lamps[n * 4] = (g.x - cam.x) * s + half.x;
      lamps[n * 4 + 1] = (g.y - cam.y) * s + half.y;
      lamps[n * 4 + 2] = lamp.textureScale * s;
      lamps[n * 4 + 3] = lamp.textureScale * s;
      // The gradient's colour as its texture holds it (a byte a channel), times the energy.
      colours[n * 4] = (Math.floor(lamp.color.r * 255) / 255) * lamp.energy;
      colours[n * 4 + 1] = (Math.floor(lamp.color.g * 255) / 255) * lamp.energy;
      colours[n * 4 + 2] = (Math.floor(lamp.color.b * 255) / 255) * lamp.energy;
      colours[n * 4 + 3] = 1;
      n += 1;
    }
    uniforms.uLamps.value = n;
    uniforms.uClear.value = [pack.clearColour.r, pack.clearColour.g, pack.clearColour.b];
    uniforms.uHeight.value = size.y;

    this.prepareRain(size);
  }

  private ensureCapacity(quads: number): void {
    if (quads <= this.capacity && this.batchGeometry !== null) {
      return;
    }
    const capacity = Math.max(1024, Math.ceil(quads * 1.25));
    this.batchGeometry?.dispose();
    const buffer = new InterleavedBuffer(new Float32Array(capacity * 4 * STRIDE), STRIDE);
    buffer.setUsage(DynamicDrawUsage);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new InterleavedBufferAttribute(buffer, 2, 0));
    geometry.setAttribute("tex", new InterleavedBufferAttribute(buffer, 2, 2));
    geometry.setAttribute("tint", new InterleavedBufferAttribute(buffer, 4, 4));
    geometry.setAttribute("mode", new InterleavedBufferAttribute(buffer, 1, 8));
    const index = new Uint32Array(capacity * 6);
    for (let q = 0; q < capacity; q++) {
      index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
    }
    geometry.setIndex(new BufferAttribute(index, 1));
    // Never culled, and never measured (its positions are 2D).
    geometry.boundingSphere = new Sphere(new Vector3(), Infinity);
    this.batchGeometry = geometry;
    this.batchBuffer = buffer;
    this.batchMesh.geometry = geometry;
    this.capacity = capacity;
  }

  /** The material that draws quads from `image` (an atlas page or a chunk); null for flat quads alone. */
  private materialFor(image: IndexImage | null): RawShaderMaterial {
    const key = image ?? this.emptyImage;
    let m = this.materials.get(key);
    if (m === undefined) {
      m = new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: PALETTE_SWAP_VERTEX,
        fragmentShader: PALETTE_SWAP_FRAGMENT,
        uniforms: { ...this.shared, uMap: { value: image === null ? this.empty : this.textureOf(image) } },
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: NormalBlending,
        side: DoubleSide,
      });
      m.forceSinglePass = true;
      this.materials.set(key, m);
    } else if (image !== null) {
      m.uniforms.uMap.value = this.textureOf(image);
    }
    return m;
  }

  private readonly emptyImage = new IndexImage(0, 0);

  private textureOf(image: IndexImage): DataTexture {
    let t = this.textures.get(image);
    if (t === undefined) {
      const texture = new DataTexture(image.data, image.width, image.height, RedFormat, UnsignedByteType);
      texture.magFilter = NearestFilter;
      texture.minFilter = NearestFilter;
      texture.generateMipmaps = false;
      texture.unpackAlignment = 1;
      texture.needsUpdate = true;
      t = { texture, version: image.version };
      this.textures.set(image, t);
    } else if (t.version !== image.version) {
      t.texture.needsUpdate = true;
      t.version = image.version;
    }
    return t.texture;
  }

  /** Renders the canvas into the target, before the page's pass lays it on screen. */
  private drawCanvas(renderer: WebGLRenderer): void {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const ratio = renderer.getPixelRatio();
    if (ratio !== this.pack.pixelRatio || !size.equals(this.bufferSize)) {
      // The view changed: drawn this frame as it was written, right from the next.
      this.pack.pixelRatio = ratio;
      this.bufferSize.copy(size);
    }
    const canvas = renderer.domElement;
    if (canvas !== undefined) {
      this.pack.listenTo(canvas);
    }
    if (this.target === null || this.target.width !== size.x || this.target.height !== size.y) {
      this.target?.dispose();
      this.target = new WebGLRenderTarget(size.x, size.y, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false, generateMipmaps: false });
    }
    if (this.text !== null) {
      this.shared.uText.value = this.text.texture;
    }
    const before = renderer.getRenderTarget();
    const clearAlpha = renderer.getClearAlpha();
    const clearColour = renderer.getClearColor(new Color());
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.batchScene, this.batchCamera);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(before);
    renderer.setClearColor(clearColour, clearAlpha);
    this.compositeMaterial.uniforms.uScene.value = this.target.texture;
  }

  // ---- Rain ----

  private prepareRain(size: Vector2): void {
    const rain = this.pack.rainOverlay;
    if (rain === null || !rain.visible) {
      this.rainMesh.visible = false;
      return;
    }
    const dpr = this.pack.pixelRatio;
    const rects: number[] = [];
    // The shade over everything, then the streaks.
    const sh = rain.shade;
    pushRect(rects, 0, 0, size.x, size.y, sh.r, sh.g, sh.b, sh.a);
    const c = rain.colour;
    rain.drawDrops((x, y, side) => {
      const dx = Math.round(x * dpr);
      const dy = Math.round(y * dpr);
      const d = Math.max(1, Math.round(side * dpr));
      pushRect(rects, dx, dy, d, d, c.r, c.g, c.b, c.a);
    });
    const quads = rects.length / 32;
    if (quads > this.rainCapacity) {
      this.rainCapacity = Math.ceil(quads * 1.5);
      const index = new Uint32Array(this.rainCapacity * 6);
      for (let q = 0; q < this.rainCapacity; q++) {
        index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
      }
      this.rainGeometry.setIndex(new BufferAttribute(index, 1));
      const buffer = new InterleavedBuffer(new Float32Array(this.rainCapacity * 4 * 8), 8);
      buffer.setUsage(DynamicDrawUsage);
      this.rainGeometry.setAttribute("position", new InterleavedBufferAttribute(buffer, 2, 0));
      this.rainGeometry.setAttribute("tint", new InterleavedBufferAttribute(buffer, 4, 4));
    }
    const attr = this.rainGeometry.getAttribute("position") as InterleavedBufferAttribute;
    (attr.data.array as Float32Array).set(rects);
    attr.data.needsUpdate = true;
    this.rainGeometry.setDrawRange(0, quads * 6);
    ((this.rainMesh.material as RawShaderMaterial).uniforms.uSize.value as Vector2).copy(size);
    this.rainMesh.visible = true;
  }

  // ---- Name tags ----

  /** The name tag's picture, drawn into the text page when its words changed; null where there is no page to draw on. */
  textSlot(label: Label2D): TextSlot | null {
    // Drawn at the device pixels it shows at, as Godot draws a label's
    // glyphs at the canvas's scale.
    const scale = this.pack.deviceScale();
    const had = label.userData.textSlot as TextSlot | undefined;
    if (had !== undefined && had.version === label.version && had.page === this.textShelf.page && had.scale === scale && this.text !== null) {
      return had;
    }
    const text = this.textPage();
    if (text === null) {
      return null;
    }
    const ctx = text.context;
    ctx.font = `${label.fontSize * scale}px ${label.font}`;
    const lines = label.text.split("\n");
    // In world pixels: the outline's reach round the glyphs, and a line's height.
    const pad = Math.ceil(label.outlineSize / 2) + 1;
    const lineH = label.lineHeight > 0 ? label.lineHeight : Math.ceil(label.fontSize * 1.4);
    const widths = lines.map((l) => ctx.measureText(l).width / scale);
    const boxW = Math.max(label.size.x, Math.ceil(Math.max(...widths, 0)));
    const w = Math.ceil((boxW + pad * 2) * scale);
    const h = Math.ceil((lineH * lines.length + pad * 2) * scale);
    let shelf = this.textShelf;
    if (shelf.x + w > TEXT_PAGE) {
      shelf.x = 0;
      shelf.y += shelf.h;
      shelf.h = 0;
    }
    if (shelf.y + h > TEXT_PAGE) {
      // The page is full: start it again (every tag is drawn again as it is next shown).
      ctx.clearRect(0, 0, TEXT_PAGE, TEXT_PAGE);
      this.textShelf = { x: 0, y: 0, h: 0, page: shelf.page + 1 };
      shelf = this.textShelf;
    }
    const x = shelf.x;
    const y = shelf.y;
    shelf.x += w;
    shelf.h = Math.max(shelf.h, h);
    ctx.clearRect(x, y, w, h);
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = label.outlineSize * scale;
    ctx.strokeStyle = css(label.outlineColor);
    ctx.fillStyle = css(label.fontColor);
    lines.forEach((line, k) => {
      const lx = x + Math.round((pad + (boxW - widths[k]) / 2) * scale);
      const ly = y + Math.round((pad + k * lineH + (lineH - label.fontSize) / 2) * scale);
      ctx.strokeText(line, lx, ly);
      ctx.fillText(line, lx, ly);
    });
    text.texture.needsUpdate = true;
    const slot: TextSlot = { x, y, w, h, worldW: w / scale, worldH: h / scale, dx: -pad, dy: -pad, version: label.version, page: shelf.page, scale };
    label.userData.textSlot = slot;
    return slot;
  }

  private textPage(): { context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; texture: Texture } | null {
    if (this.text === null) {
      let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
      if (typeof OffscreenCanvas !== "undefined") {
        canvas = new OffscreenCanvas(TEXT_PAGE, TEXT_PAGE);
      } else if (typeof document !== "undefined") {
        canvas = document.createElement("canvas");
        canvas.width = TEXT_PAGE;
        canvas.height = TEXT_PAGE;
      }
      const context = canvas?.getContext("2d") ?? null;
      if (canvas === null || context === null) {
        return null;
      }
      const texture = new CanvasTexture(canvas as HTMLCanvasElement);
      texture.flipY = false;
      texture.magFilter = NearestFilter;
      texture.minFilter = NearestFilter;
      texture.generateMipmaps = false;
      this.text = { canvas, context: context as CanvasRenderingContext2D, texture };
    }
    return this.text;
  }

  release(): void {
    this.batchGeometry?.dispose();
    for (const m of this.materials.values()) {
      m.dispose();
    }
    for (const t of this.textures.values()) {
      t.texture.dispose();
    }
    this.materials.clear();
    this.textures.clear();
    this.compositeMaterial.dispose();
    this.composite.geometry.dispose();
    this.rainGeometry.dispose();
    (this.rainMesh.material as RawShaderMaterial).dispose();
    this.target?.dispose();
    this.text?.texture.dispose();
    this.empty.dispose();
  }
}

function css(c: Colour): string {
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a})`;
}

function pushRect(out: number[], x: number, y: number, w: number, h: number, r: number, g: number, b: number, a: number): void {
  for (const [px, py] of [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]) {
    out.push(px, py, 0, 0, r, g, b, a);
  }
}

const COMPOSITE_VERTEX = /* glsl */ `
precision highp float;
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D uScene;
uniform vec3 uClear;
uniform int uLamps;
// Each lamp: its middle (device pixels, from the top left) and device pixels a texel of its light.
uniform vec4 uLamp[${MAX_LAMPS}];
uniform vec4 uLampColour[${MAX_LAMPS}];
uniform float uHeight;
out vec4 fragColor;
// A texel of GradientTexture2D's radial fill: its offset from (x / (w - 1),
// y / (h - 1)) to the middle, its alpha stored in a byte.
float gradient(vec2 t) {
  vec2 uv = clamp(t, vec2(0.0), vec2(127.0, 63.0)) / vec2(127.0, 63.0);
  return floor(clamp(1.0 - length(uv - 0.5) / 0.5, 0.0, 1.0) * 255.0 + 0.5) / 255.0;
}
void main() {
  vec4 s = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0);
  vec2 at = vec2(gl_FragCoord.x, uHeight - gl_FragCoord.y);
  vec3 light = vec3(0.0);
  for (int k = 0; k < ${MAX_LAMPS}; k++) {
    if (k >= uLamps) {
      break;
    }
    // The light's 128 x 64 gradient, centred on the lamp, sampled with
    // linear filtering, as Godot samples a light's texture.
    vec2 f = (at - uLamp[k].xy) / uLamp[k].zw + vec2(63.5, 31.5);
    if (f.x < -0.5 || f.y < -0.5 || f.x > 127.5 || f.y > 63.5) {
      continue;
    }
    vec2 i0 = floor(f);
    vec2 w = f - i0;
    float a = mix(mix(gradient(i0), gradient(i0 + vec2(1.0, 0.0)), w.x), mix(gradient(i0 + vec2(0.0, 1.0)), gradient(i0 + vec2(1.0, 1.0)), w.x), w.y);
    light += uLampColour[k].rgb * a;
  }
  fragColor = vec4(s.rgb * (1.0 + light) + uClear * (1.0 - s.a), 1.0);
}
`;

const RAIN_VERTEX = /* glsl */ `
precision highp float;
in vec2 position;
in vec4 tint;
uniform vec2 uSize;
out vec4 vTint;
void main() {
  gl_Position = vec4(position.x / uSize.x * 2.0 - 1.0, 1.0 - position.y / uSize.y * 2.0, 0.0, 1.0);
  vTint = tint;
}
`;

const RAIN_FRAGMENT = /* glsl */ `
precision highp float;
in vec4 vTint;
out vec4 fragColor;
void main() {
  fragColor = vTint;
}
`;
