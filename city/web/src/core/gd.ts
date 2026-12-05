// What GDScript gives the Godot client for free, written once for the web
// client: points and rectangles on the ground plane, the small maths
// helpers, and Godot's own hashes. This file follows no GDScript file; the
// ported files use it where the originals use Vector2, Rect2, hash() and
// the global maths functions.
//
// The hashes must give Godot's values exactly: the packs choose which tree,
// house or paving tile stands where, and how each is turned and sized, by
// them, and the two clients are held to the same picture.

/** A point or direction on the ground plane (x east, y = the world's z). */
export class Vec2 {
  constructor(
    public x = 0,
    public y = 0,
  ) {}

  static readonly ZERO = Object.freeze(new Vec2(0, 0)) as Vec2;

  clone(): Vec2 {
    return new Vec2(this.x, this.y);
  }
  add(o: Vec2): Vec2 {
    return new Vec2(this.x + o.x, this.y + o.y);
  }
  sub(o: Vec2): Vec2 {
    return new Vec2(this.x - o.x, this.y - o.y);
  }
  mul(s: number): Vec2 {
    return new Vec2(this.x * s, this.y * s);
  }
  div(s: number): Vec2 {
    return new Vec2(this.x / s, this.y / s);
  }
  dot(o: Vec2): number {
    return this.x * o.x + this.y * o.y;
  }
  cross(o: Vec2): number {
    return this.x * o.y - this.y * o.x;
  }
  length(): number {
    return Math.hypot(this.x, this.y);
  }
  lengthSquared(): number {
    return this.x * this.x + this.y * this.y;
  }
  distanceTo(o: Vec2): number {
    return Math.hypot(this.x - o.x, this.y - o.y);
  }
  distanceSquaredTo(o: Vec2): number {
    const dx = this.x - o.x;
    const dy = this.y - o.y;
    return dx * dx + dy * dy;
  }
  /** Zero stays zero, as in Godot. */
  normalized(): Vec2 {
    const l = this.length();
    return l === 0 ? new Vec2(0, 0) : new Vec2(this.x / l, this.y / l);
  }
  lerp(o: Vec2, t: number): Vec2 {
    return new Vec2(this.x + (o.x - this.x) * t, this.y + (o.y - this.y) * t);
  }
  equals(o: Vec2): boolean {
    return this.x === o.x && this.y === o.y;
  }
  isZero(): boolean {
    return this.x === 0 && this.y === 0;
  }
  /** Turned by `angle` radians, as Godot's Vector2.rotated. */
  rotated(angle: number): Vec2 {
    const s = Math.sin(angle);
    const c = Math.cos(angle);
    return new Vec2(this.x * c - this.y * s, this.x * s + this.y * c);
  }
}

export function v2(x: number, y: number): Vec2 {
  return new Vec2(x, y);
}

/** Godot's Rect2: a position and a size; the maximum edges are outside. */
export class Rect2 {
  constructor(
    public x = 0,
    public y = 0,
    public w = 0,
    public h = 0,
  ) {}

  static fromPoints(position: Vec2, size: Vec2): Rect2 {
    return new Rect2(position.x, position.y, size.x, size.y);
  }
  get position(): Vec2 {
    return new Vec2(this.x, this.y);
  }
  get size(): Vec2 {
    return new Vec2(this.w, this.h);
  }
  get end(): Vec2 {
    return new Vec2(this.x + this.w, this.y + this.h);
  }
  get endX(): number {
    return this.x + this.w;
  }
  get endY(): number {
    return this.y + this.h;
  }
  clone(): Rect2 {
    return new Rect2(this.x, this.y, this.w, this.h);
  }
  center(): Vec2 {
    return new Vec2(this.x + this.w / 2, this.y + this.h / 2);
  }
  hasArea(): boolean {
    return this.w > 0 && this.h > 0;
  }
  isZero(): boolean {
    return this.x === 0 && this.y === 0 && this.w === 0 && this.h === 0;
  }
  hasPoint(p: Vec2): boolean {
    return p.x >= this.x && p.y >= this.y && p.x < this.x + this.w && p.y < this.y + this.h;
  }
  grow(by: number): Rect2 {
    return new Rect2(this.x - by, this.y - by, this.w + by * 2, this.h + by * 2);
  }
  growIndividual(left: number, top: number, right: number, bottom: number): Rect2 {
    return new Rect2(this.x - left, this.y - top, this.w + left + right, this.h + top + bottom);
  }
  merge(o: Rect2): Rect2 {
    const x0 = Math.min(this.x, o.x);
    const y0 = Math.min(this.y, o.y);
    const x1 = Math.max(this.x + this.w, o.x + o.w);
    const y1 = Math.max(this.y + this.h, o.y + o.h);
    return new Rect2(x0, y0, x1 - x0, y1 - y0);
  }
  expand(p: Vec2): Rect2 {
    const x0 = Math.min(this.x, p.x);
    const y0 = Math.min(this.y, p.y);
    const x1 = Math.max(this.x + this.w, p.x);
    const y1 = Math.max(this.y + this.h, p.y);
    return new Rect2(x0, y0, x1 - x0, y1 - y0);
  }
  /** Whether the two overlap by more than an edge. */
  intersects(o: Rect2): boolean {
    return !(this.x >= o.x + o.w || this.x + this.w <= o.x || this.y >= o.y + o.h || this.y + this.h <= o.y);
  }
  intersection(o: Rect2): Rect2 {
    if (!this.intersects(o)) {
      return new Rect2();
    }
    const x0 = Math.max(this.x, o.x);
    const y0 = Math.max(this.y, o.y);
    const x1 = Math.min(this.x + this.w, o.x + o.w);
    const y1 = Math.min(this.y + this.h, o.y + o.h);
    return new Rect2(x0, y0, x1 - x0, y1 - y0);
  }
  equals(o: Rect2): boolean {
    return this.x === o.x && this.y === o.y && this.w === o.w && this.h === o.h;
  }
}

/** A 2D rotation and translation, as Godot's Transform2D(rotation, origin). */
export class Xform2 {
  private readonly c: number;
  private readonly s: number;
  constructor(
    readonly angle: number,
    readonly origin: Vec2,
  ) {
    this.c = Math.cos(angle);
    this.s = Math.sin(angle);
  }
  apply(p: Vec2): Vec2 {
    return new Vec2(this.origin.x + p.x * this.c - p.y * this.s, this.origin.y + p.x * this.s + p.y * this.c);
  }
  applyInverse(p: Vec2): Vec2 {
    const dx = p.x - this.origin.x;
    const dy = p.y - this.origin.y;
    return new Vec2(dx * this.c + dy * this.s, -dx * this.s + dy * this.c);
  }
  /** The bounds of `r` turned and moved, as Transform2D * Rect2. */
  rect(r: Rect2): Rect2 {
    return boundsOf([r.position, new Vec2(r.endX, r.y), new Vec2(r.x, r.endY), r.end].map((p) => this.apply(p)));
  }
  rectInverse(r: Rect2): Rect2 {
    return boundsOf([r.position, new Vec2(r.endX, r.y), new Vec2(r.x, r.endY), r.end].map((p) => this.applyInverse(p)));
  }
}

export function boundsOf(points: Vec2[]): Rect2 {
  if (points.length === 0) {
    return new Rect2();
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return new Rect2(x0, y0, x1 - x0, y1 - y0);
}

// ---- Maths ----

export const TAU = Math.PI * 2;

export function clampf(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerpf(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function inverseLerp(a: number, b: number, v: number): number {
  return (v - a) / (b - a);
}

export function degToRad(d: number): number {
  return (d * Math.PI) / 180;
}

export function radToDeg(r: number): number {
  return (r * 180) / Math.PI;
}

/** Godot's fposmod: the remainder with the sign of `b`. */
export function fposmod(a: number, b: number): number {
  const r = a % b;
  return (r < 0 && b > 0) || (r > 0 && b < 0) ? r + b : r;
}

/** Godot's posmod for integers. */
export function posmod(a: number, b: number): number {
  return fposmod(Math.trunc(a), Math.trunc(b));
}

/** Godot's round: halves away from zero (JavaScript's go up). */
export function roundi(v: number): number {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

/** Godot's integer division: toward zero. */
export function idiv(a: number, b: number): number {
  return Math.trunc(a / b);
}

export function smoothstep(from: number, to: number, v: number): number {
  if (from === to) {
    return v < from ? 0 : 1;
  }
  const t = clampf((v - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

export function moveToward(from: number, to: number, delta: number): number {
  return Math.abs(to - from) <= delta ? to : from + Math.sign(to - from) * delta;
}

export function wrapf(v: number, lo: number, hi: number): number {
  const range = hi - lo;
  return range === 0 ? lo : v - range * Math.floor((v - lo) / range);
}

/** Godot's snappedf. */
export function snappedf(v: number, step: number): number {
  return step === 0 ? v : Math.floor(v / step + 0.5) * step;
}

export function signf(v: number): number {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

/** Godot's is_equal_approx for floats. */
export function isEqualApprox(a: number, b: number): boolean {
  if (a === b) {
    return true;
  }
  const tolerance = Math.max(0.00001 * Math.abs(a), 0.00001);
  return Math.abs(a - b) < tolerance;
}

/** The point of segment a-b nearest `p` (Geometry2D.get_closest_point_to_segment). */
export function closestPointToSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = b.sub(a);
  const l2 = ab.lengthSquared();
  if (l2 < 1e-20) {
    return a.clone();
  }
  const t = p.sub(a).dot(ab) / l2;
  return t <= 0 ? a.clone() : t >= 1 ? b.clone() : a.add(ab.mul(t));
}

// ---- Godot's hashes ----

/** hash(String): djb2 over the code points, as an unsigned 32-bit value. */
export function hashString(s: string): number {
  let h = 5381;
  for (const ch of s) {
    h = (Math.imul(h, 33) + (ch.codePointAt(0) as number)) >>> 0;
  }
  return h >>> 0;
}

const MURMUR3_SEED = 0x7f07c65;

function rotl32(x: number, r: number): number {
  return ((x << r) | (x >>> (32 - r))) >>> 0;
}

function murmur3One32(value: number, seed: number): number {
  let k = Math.imul(value >>> 0, 0xcc9e2d51) >>> 0;
  k = rotl32(k, 15);
  k = Math.imul(k, 0x1b873593) >>> 0;
  let h = (seed ^ k) >>> 0;
  h = rotl32(h, 13);
  return (Math.imul(h, 5) + 0xe6546b64) >>> 0;
}

function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** hash(Vector2i(x, y)). */
export function hashVector2i(x: number, y: number): number {
  return fmix32(murmur3One32(y | 0, murmur3One32(x | 0, MURMUR3_SEED)));
}

/** hash(Vector3i(x, y, z)). */
export function hashVector3i(x: number, y: number, z: number): number {
  return fmix32(murmur3One32(z | 0, murmur3One32(y | 0, murmur3One32(x | 0, MURMUR3_SEED))));
}

/** hash(int): Godot's 64-bit integer mix, cut to 32 bits. */
export function hashInt(value: number): number {
  const mask = (1n << 64n) - 1n;
  let v = BigInt.asUintN(64, BigInt(Math.trunc(value)));
  v = (~v + (v << 18n)) & mask;
  v = v ^ (v >> 31n);
  v = (v * 21n) & mask;
  v = v ^ (v >> 11n);
  v = (v + (v << 6n)) & mask;
  v = v ^ (v >> 22n);
  return Number(v & 0xffffffffn);
}

// ---- Colours ----

/** A colour as Godot holds one: sRGB components from 0 to 1. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Color.html: "#RRGGBB" (an alpha, if any, is dropped). */
export function colourHtml(hex: string): Rgb {
  const h = hex.replace("#", "");
  const n = (i: number): number => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4) };
}

export function colourLerp(a: Rgb, b: Rgb, t: number): Rgb {
  return { r: lerpf(a.r, b.r, t), g: lerpf(a.g, b.g, t), b: lerpf(a.b, b.b, t) };
}

/** Color.darkened: each component scaled down by `amount`. */
export function colourDarkened(c: Rgb, amount: number): Rgb {
  return { r: c.r * (1 - amount), g: c.g * (1 - amount), b: c.b * (1 - amount) };
}

/** Color.lightened: each component moved `amount` of the way to white. */
export function colourLightened(c: Rgb, amount: number): Rgb {
  return { r: c.r + (1 - c.r) * amount, g: c.g + (1 - c.g) * amount, b: c.b + (1 - c.b) * amount };
}

/** Color.to_html(false): lower-case "rrggbb". */
export function colourToHtml(c: Rgb): string {
  const n = (v: number): string =>
    Math.round(clampf(v, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");
  return n(c.r) + n(c.g) + n(c.b);
}

// ---- JSON as the projection carries it ----

/** A JSON object, as the core's projections and the manifest give them. */
export type Dict = Record<string, any>;

/** Compares as GDScript's == does two parsed JSON values: by value, deeply. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null || a === undefined || b === undefined) {
    return (a ?? null) === (b ?? null);
  }
  if (typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every((k) => deepEqual((a as Dict)[k], (b as Dict)[k]));
}
