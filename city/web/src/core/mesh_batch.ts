// Follows city/godot/core/mesh_batch.gd.
//
// Collects flat-shaded boxes, prisms and triangles, and builds them as one
// mesh per material: a whole building or a street of houses costs a few
// draw calls, not hundreds. Materials are shared by colour across batches,
// so a night change to one window material lights every window.
//
// Godot's front faces wind clockwise and Three.js's anticlockwise, so the
// triangles are laid the other way round here; they face the same way out.

import { BufferAttribute, BufferGeometry, Color, Group, Matrix4, Mesh, ShapeUtils, Vector2, Vector3 } from "three";
import type { MeshStandardMaterial } from "three";
import type { Rgb } from "./gd";
import { TAU, colourToHtml } from "./gd";
import { colour, standard } from "./lit";
import { markMeshNode } from "./nodes";

const materials = new Map<string, MeshStandardMaterial>();

/**
 * A shared material for this colour, roughness and emission (given, the
 * material may glow: it starts dark, and a pack sets its energy).
 */
export function material(c: Rgb, roughness = 0.85, emission: Rgb | null = null, metallic = 0): MeshStandardMaterial {
  const key = `${colourToHtml(c)}|${roughness.toFixed(2)}|${emission === null ? "00000000" : colourToHtml(emission)}|${metallic.toFixed(2)}`;
  let m = materials.get(key);
  if (m === undefined) {
    m = standard(colour(c), roughness, metallic);
    if (emission !== null) {
      m.emissive = colour(emission);
      m.emissiveIntensity = 0;
      m.userData.special = true;
    }
    m.name = key;
    materials.set(key, m);
  }
  return m;
}

/** Lets go of the shared materials (a test starting over). */
export function resetMaterials(): void {
  materials.clear();
}

interface Surface {
  positions: number[];
  normals: number[];
}

export class MeshBatch {
  static material = material;

  private readonly tools = new Map<MeshStandardMaterial, Surface>();

  private tool(m: MeshStandardMaterial): Surface {
    let s = this.tools.get(m);
    if (s === undefined) {
      s = { positions: [], normals: [] };
      this.tools.set(m, s);
    }
    return s;
  }

  isEmpty(): boolean {
    return this.tools.size === 0;
  }

  /**
   * One triangle, wound so its front faces along `outward`; given none,
   * a-b-c is taken as it comes, anticlockwise seen from its front.
   */
  tri(a: Vector3, b: Vector3, c: Vector3, m: MeshStandardMaterial, outward: Vector3 | null = null): void {
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    if (n.lengthSq() < 1e-12) {
      return;
    }
    if (outward !== null && outward.lengthSq() > 0 && n.dot(outward) <= 0) {
      const t = b;
      b = c;
      c = t;
      n.negate();
    }
    n.normalize();
    const s = this.tool(m);
    for (const p of [a, b, c]) {
      s.positions.push(p.x, p.y, p.z);
      s.normals.push(n.x, n.y, n.z);
    }
  }

  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, m: MeshStandardMaterial, outward: Vector3): void {
    this.tri(a, b, c, m, outward);
    this.tri(a, c, d, m, outward);
  }

  /** A box of `size` centred on `xf`'s origin. */
  box(size: Vector3, xf: Matrix4, m: MeshStandardMaterial): void {
    const h = size.clone().multiplyScalar(0.5);
    const c: Vector3[] = [];
    for (let k = 0; k < 8; k++) {
      c.push(new Vector3(k & 1 ? h.x : -h.x, k & 2 ? h.y : -h.y, k & 4 ? h.z : -h.z).applyMatrix4(xf));
    }
    const bx = new Vector3();
    const by = new Vector3();
    const bz = new Vector3();
    xf.extractBasis(bx, by, bz);
    this.quad(c[1], c[3], c[7], c[5], m, bx);
    this.quad(c[0], c[4], c[6], c[2], m, bx.clone().negate());
    this.quad(c[2], c[6], c[7], c[3], m, by);
    this.quad(c[0], c[1], c[5], c[4], m, by.clone().negate());
    this.quad(c[4], c[5], c[7], c[6], m, bz);
    this.quad(c[0], c[2], c[3], c[1], m, bz.clone().negate());
  }

  /** An axis-aligned box from its minimum corner to its maximum. */
  block(from: Vector3, to: Vector3, m: MeshStandardMaterial): void {
    const size = new Vector3(Math.abs(to.x - from.x), Math.abs(to.y - from.y), Math.abs(to.z - from.z));
    this.box(size, new Matrix4().makeTranslation((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2), m);
  }

  /**
   * A polygon `profile` (x across, y up) extruded `length` along z, centred
   * on `xf`'s origin, with both ends capped.
   */
  prism(profile: readonly Vector2[], length: number, xf: Matrix4, m: MeshStandardMaterial, caps = true): void {
    // Anticlockwise, y up: what Godot's Geometry2D calls not clockwise.
    let p = [...profile];
    if (ShapeUtils.area(p) < 0) {
      p = p.reverse();
    }
    const hz = length / 2;
    const at = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z).applyMatrix4(xf);
    const dir = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z).transformDirection(xf);
    for (let k = 0; k < p.length; k++) {
      const u = p[k];
      const v = p[(k + 1) % p.length];
      this.quad(at(u.x, u.y, -hz), at(v.x, v.y, -hz), at(v.x, v.y, hz), at(u.x, u.y, hz), m, dir(v.y - u.y, u.x - v.x, 0));
    }
    if (caps) {
      for (const [ia, ib, ic] of ShapeUtils.triangulateShape(p, [])) {
        const a = p[ia];
        const b = p[ib];
        const c = p[ic];
        this.tri(at(a.x, a.y, hz), at(b.x, b.y, hz), at(c.x, c.y, hz), m, dir(0, 0, 1));
        this.tri(at(a.x, a.y, -hz), at(b.x, b.y, -hz), at(c.x, c.y, -hz), m, dir(0, 0, -1));
      }
    }
  }

  /**
   * A hip roof over a w × d rectangle centred on `at`, rising `h`; the
   * ridge runs along the longer side.
   */
  hipRoof(w: number, d: number, h: number, at: Vector3, m: MeshStandardMaterial, overhang = 0.3): void {
    const hw = w / 2 + overhang;
    const hd = d / 2 + overhang;
    const inset = Math.min(hw, hd);
    const o = (x: number, y: number, z: number): Vector3 => new Vector3(at.x + x, at.y + y, at.z + z);
    const c = [o(-hw, 0, -hd), o(hw, 0, -hd), o(hw, 0, hd), o(-hw, 0, hd)];
    if (hw >= hd) {
      const r0 = o(-hw + inset, h, 0);
      const r1 = o(hw - inset, h, 0);
      this.quad(c[0], c[1], r1, r0, m, new Vector3(0, 1, -1));
      this.quad(c[2], c[3], r0, r1, m, new Vector3(0, 1, 1));
      this.tri(c[1], c[2], r1, m, new Vector3(1, 1, 0));
      this.tri(c[3], c[0], r0, m, new Vector3(-1, 1, 0));
    } else {
      const r0 = o(0, h, -hd + inset);
      const r1 = o(0, h, hd - inset);
      this.quad(c[1], c[2], r1, r0, m, new Vector3(1, 1, 0));
      this.quad(c[3], c[0], r0, r1, m, new Vector3(-1, 1, 0));
      this.tri(c[0], c[1], r0, m, new Vector3(0, 1, -1));
      this.tri(c[2], c[3], r1, m, new Vector3(0, 1, 1));
    }
    this.quad(c[0], c[1], c[2], c[3], m, new Vector3(0, -1, 0));
  }

  /** A faceted dome (a hemisphere of `rings` × `segments`) on `at`. */
  dome(radius: number, at: Vector3, m: MeshStandardMaterial, segments = 16, rings = 5, squash = 1): void {
    const p = (a: number, b: number): Vector3 =>
      new Vector3(at.x + Math.cos(a) * Math.cos(b) * radius, at.y + Math.sin(a) * radius * squash, at.z + Math.cos(a) * Math.sin(b) * radius);
    for (let i = 0; i < rings; i++) {
      const a0 = ((Math.PI / 2) * i) / rings;
      const a1 = ((Math.PI / 2) * (i + 1)) / rings;
      for (let j = 0; j < segments; j++) {
        const b0 = (TAU * j) / segments;
        const b1 = (TAU * (j + 1)) / segments;
        const mid = p((a0 + a1) / 2, (b0 + b1) / 2).sub(at);
        if (i === rings - 1) {
          this.tri(p(a0, b0), p(a0, b1), p(a1, b0), m, mid);
        } else {
          this.quad(p(a0, b0), p(a0, b1), p(a1, b1), p(a1, b0), m, mid);
        }
      }
    }
  }

  /** A faceted upright cylinder from `at` up `h`. */
  cylinder(radius: number, h: number, at: Vector3, m: MeshStandardMaterial, segments = 16, top = true): void {
    const up = new Vector3(0, h, 0);
    for (let j = 0; j < segments; j++) {
      const b0 = (TAU * j) / segments;
      const b1 = (TAU * (j + 1)) / segments;
      const u = new Vector3(Math.cos(b0) * radius, 0, Math.sin(b0) * radius);
      const v = new Vector3(Math.cos(b1) * radius, 0, Math.sin(b1) * radius);
      const au = at.clone().add(u);
      const av = at.clone().add(v);
      this.quad(au, av, av.clone().add(up), au.clone().add(up), m, u.clone().add(v).multiplyScalar(0.5));
      if (top) {
        this.tri(at.clone().add(up), au.clone().add(up), av.clone().add(up), m, new Vector3(0, 1, 0));
      }
    }
  }

  /** Builds a node holding one mesh per material. */
  build(name: string, shadows = true): Group {
    const root = new Group();
    root.name = name;
    for (const [m, s] of this.tools) {
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(s.positions), 3));
      g.setAttribute("normal", new BufferAttribute(new Float32Array(s.normals), 3));
      const mesh = markMeshNode(new Mesh(g, m));
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      root.add(mesh);
    }
    this.tools.clear();
    return root;
  }
}

/** A colour as a Three.js one, for callers holding a hex string. */
export function hex(c: string): Color {
  return new Color(c);
}
