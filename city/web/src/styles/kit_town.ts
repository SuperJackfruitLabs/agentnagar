// Follows city/godot/styles/kit_town.gd.
//
// Assembles a style's kit (GLBs made by city/tools/styles/<style>) into
// buildings and scenery: single pieces turned to face a side, many copies
// of a piece drawn as one instanced mesh, and the bays along a side with a
// door bay on each opening. Collects the kit's glass and lamp materials so
// night can light them. A pack's townscape extends this with its own
// assembly.
//
// Godot draws many copies as a MultiMesh; here a "multimesh" is a group
// that carries what Godot's MultiMeshInstance3D carries (its instances'
// transforms and placement IDs, its centre) and holds one InstancedMesh for
// the piece's plain surfaces, coloured by vertex, and one for each surface
// a pack lights by hand.

import {
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  Vector3,
} from "three";
import type { Material, Mesh } from "three";
import { kinds } from "../core/catalogue";
import type { Dict, Rgb } from "../core/gd";
import { Rect2, Vec2, boundsOf as rectOf, clampf, colourHtml, hashString } from "../core/gd";
import type { SpringConstants } from "../core/lit";
import { colour, isPlain, lit, plainFor } from "../core/lit";
import { mergeColoured } from "../core/merge";
import { MeshBatch, material } from "../core/mesh_batch";
import { findChild, isMeshNode, localMatrix, meshAabb, meshNodes, nameOf, surfacesOf } from "../core/nodes";
import { unbatched } from "../core/static_batch";

/**
 * Tiled pieces are split into chunks this many metres a side, so the
 * renderer culls each on its own (off screen, outside the shadow's reach)
 * instead of drawing the whole district's planting in every pass.
 */
export const CHUNK_M = 32;

/**
 * The heights a piece is measured over for the walking band (spec §7:
 * 0.25-1.9 m above the ground), with a margin either side: the ground a
 * piece stands on is drawn a little above or below its feet.
 */
export const BAND_MEASURE = new Vec2(0.15, 2.2);
/**
 * What a leaf surface's material is called in the kits (as the collision
 * audit reads them, tools/collision_audit/solids_3d.gd).
 */
export const LEAF = /leaf|leaves|foliage|frond/;

/** How high and thick a block's garden wall stands. */
export const LOT_WALL_H = 1.1;
export const LOT_WALL_T = 0.2;
/** Its gate: the leaf's width, its posts' width and height. */
export const GATE_W = 1.2;
export const GATE_POST = 0.3;
export const GATE_POST_H = 1.35;

/** One surface group a tiled piece is drawn as. */
interface TileSurface {
  geometry: BufferGeometry;
  material: Material;
  /** The kit material a plain surface group stands in for (the first of them). */
  plainOf: MeshStandardMaterial | null;
}

/** A group standing for a MultiMeshInstance3D (see the file's comment). */
export function isMultimesh(node: Object3D): boolean {
  return node.userData.multimesh === true;
}

/** The multimeshes of a `tiles` result (one, or a node of chunks). */
export function chunksOf(node: Object3D): Object3D[] {
  if (isMultimesh(node)) {
    return [node];
  }
  const out: Object3D[] = [];
  node.traverse((n) => {
    if (n !== node && isMultimesh(n)) {
      out.push(n);
    }
  });
  return out;
}

export class KitTown {
  /** The river surface's height; the riverbed, quays and moored boats follow it. */
  waterY = -0.55;
  pal: Dict;
  /** Loads a kit GLB (a path under the pack) as a new node; set by the pack. */
  loadScene: (path: string) => Object3D;
  /** Where kit pieces named without a folder live, under the pack. */
  prefix: string;
  /** Every material that glows at night: window glass and lamps. */
  glassMaterials: MeshStandardMaterial[] = [];
  lampMaterials: MeshStandardMaterial[] = [];
  /** Neon tubes (a kit's `neon_*` colours), which a style lights by night. */
  neonMaterials: MeshStandardMaterial[] = [];
  /** The spring a swaying multimesh's material draws with (set by the pack). */
  spring: SpringConstants | null = null;
  /**
   * How the names of the materials rain wets begin (set by a pack whose
   * style has wet ground): each is drawn with itself, never folded in with
   * the kit's plain colours, so the pack can darken and gloss it.
   */
  wet: readonly string[] = [];

  private readonly meshes = new Map<string, Object3D>();
  private readonly tileSurfaces = new Map<string, TileSurface[]>();
  /** A kit material a pack lights by hand -> its swaying twin (see surfacesFor). */
  private readonly swayTwins = new Map<MeshStandardMaterial, MeshStandardMaterial>();
  private readonly bandBoxes = new Map<string, Rect2>();
  private readonly bandReaches = new Map<string, number>();

  constructor(palette: Dict, loader: (path: string) => Object3D, kitPrefix = "assets/") {
    this.pal = palette;
    this.loadScene = loader;
    this.prefix = kitPrefix;
  }

  c(key: string, fallback = "#FF00FF"): Rgb {
    return colourHtml(String(this.pal[key] ?? fallback));
  }

  mat(key: string, roughness = 0.85): MeshStandardMaterial {
    return material(this.c(key), roughness);
  }

  static hash01(s: string): number {
    return (hashString(s) % 1000) / 1000;
  }

  /** Turns local -Z (a module's front) toward the ground normal n. */
  static yawTo(n: Vec2): number {
    return Math.atan2(-n.x, -n.y);
  }

  /** The pack path of a kit piece: a bare name lives under `prefix`. */
  pathOf(name: string): string {
    return name.includes("/") ? name : `${this.prefix}${name}.glb`;
  }

  // ---- Kit pieces ----

  /** A kit piece at ground position `at` (metres), front turned to `facing`. */
  piece(parent: Object3D, name: string, at: Vector3, facing: Vec2 = new Vec2(0, -1), stretch: Vector3 = new Vector3(1, 1, 1)): Object3D {
    const n = this.loadScene(this.pathOf(name));
    n.userData.piece = name;
    n.position.copy(at);
    n.rotation.y = KitTown.yawTo(facing);
    n.scale.copy(stretch);
    parent.add(n);
    this.collect(n);
    return n;
  }

  /**
   * Where a piece's `light` part glows, in its parent's space (the middle
   * of its mesh, or 3 m up without one).
   */
  static lightPoint(n: Object3D): Vector3 {
    const l = findChild(n, "light");
    const at = new Vector3(0, 3, 0);
    if (l !== null && isMeshNode(l)) {
      meshAabb(l).getCenter(at).applyMatrix4(localMatrix(l));
      let p = l.parent;
      while (p !== null && p !== n) {
        at.applyMatrix4(localMatrix(p));
        p = p.parent;
      }
    }
    return at.applyMatrix4(localMatrix(n));
  }

  /** The mesh inside a kit piece (its first mesh node), for tiling it. */
  meshOf(name: string): Object3D {
    let found = this.meshes.get(name);
    if (found === undefined) {
      const n = this.loadScene(this.pathOf(name));
      const nodes = meshNodes(n, true);
      found = nodes.length > 0 ? nodes[0] : new Object3D();
      this.meshes.set(name, found);
      for (const m of nodes) {
        this.collect(m);
      }
    }
    return found;
  }

  /**
   * How the mesh of kit piece `name` is drawn many at a time: its plain
   * surfaces as one geometry coloured by vertex, and each of the others
   * with its own material.
   */
  private surfacesFor(name: string, swaying: boolean): TileSurface[] {
    const key = name + (swaying ? "|sway" : "");
    let out = this.tileSurfaces.get(key);
    if (out !== undefined) {
      return out;
    }
    out = [];
    const plain: Mesh[] = [];
    for (const s of surfacesOf(this.meshOf(name))) {
      if (isPlain(s.material as Material)) {
        plain.push(s);
      } else if (swaying && this.spring !== null && s.material instanceof MeshStandardMaterial) {
        // A surface the pack lights by hand sways too: its own twin, drawn
        // with the sway (Godot's sway material stands in for every surface).
        let twin = this.swayTwins.get(s.material);
        if (twin === undefined) {
          twin = lit(s.material.clone(), this.spring);
          twin.name = s.material.name;
          twin.userData = { ...s.material.userData, sway: s.material };
          this.swayTwins.set(s.material, twin);
        }
        out.push({ geometry: s.geometry, material: twin, plainOf: null });
      } else {
        out.push({ geometry: s.geometry, material: s.material as Material, plainOf: null });
      }
    }
    if (plain.length > 0) {
      const first = plain[0].material as MeshStandardMaterial;
      out.unshift({
        geometry: mergeColoured(plain),
        material: swaying && this.spring !== null ? plainFor(first, "sway", this.spring) : plainFor(first),
        plainOf: first,
      });
    }
    this.tileSurfaces.set(key, out);
    return out;
  }

  /**
   * Many copies of one kit piece: one multimesh when they fit in one
   * chunk, else a node of them, one per chunk, all named `nodeName`'s.
   * Copies that are placements carry their IDs (`ids`, one per transform),
   * which each multimesh keeps in its instances' order as its
   * `placementIds`. Copies that sway (a soft kind's: a meadow's clumps)
   * carry `customData`, a push for the sway shader per instance (see
   * SoftContacts); nothing else pays for it.
   */
  tiles(name: string, xforms: readonly Matrix4[], nodeName: string, shadows = false, ids: readonly string[] = [], customData = false): Object3D {
    const cells = new Map<string, { key: [number, number]; xforms: Matrix4[]; ids: string[] }>();
    for (let k = 0; k < xforms.length; k++) {
      const e = xforms[k].elements;
      const cx = Math.floor(e[12] / CHUNK_M);
      const cz = Math.floor(e[14] / CHUNK_M);
      const key = `${cx},${cz}`;
      let cell = cells.get(key);
      if (cell === undefined) {
        cell = { key: [cx, cz], xforms: [], ids: [] };
        cells.set(key, cell);
      }
      cell.xforms.push(xforms[k]);
      if (ids.length > 0) {
        cell.ids.push(ids[k]);
      }
    }
    if (cells.size <= 1) {
      return this.multimesh(name, xforms, nodeName, shadows, ids, customData);
    }
    const root = unbatched(new Group());
    root.name = nodeName;
    const sorted = [...cells.values()].sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1]);
    for (const cell of sorted) {
      root.add(this.multimesh(name, cell.xforms, `${nodeName}_${cell.key[0]}_${cell.key[1]}`, shadows, cell.ids, customData));
    }
    return root;
  }

  private multimesh(name: string, xforms: readonly Matrix4[], nodeName: string, shadows: boolean, ids: readonly string[], customData: boolean): Object3D {
    const node = unbatched(new Group());
    node.name = nodeName;
    node.userData.multimesh = true;
    node.userData.piece = name;
    node.userData.instanceCount = xforms.length;
    node.userData.customData = customData;
    // Where its pieces stand on average.
    const centre = new Vector3();
    for (const x of xforms) {
      centre.x += x.elements[12];
      centre.y += x.elements[13];
      centre.z += x.elements[14];
    }
    node.userData.centre = centre.divideScalar(Math.max(1, xforms.length));
    // And each piece's transform, in instance order.
    node.userData.instanceXforms = [...xforms];
    if (ids.length > 0) {
      node.userData.placementIds = [...ids];
    }
    node.userData.castShadow = shadows;
    for (const surface of this.surfacesFor(name, customData)) {
      let geometry = surface.geometry;
      if (customData) {
        // Each multimesh has its own pushes: the same vertices, and an
        // instance attribute of its own.
        geometry = new BufferGeometry();
        for (const [attribute, value] of Object.entries(surface.geometry.attributes)) {
          geometry.setAttribute(attribute, value);
        }
        geometry.setIndex(surface.geometry.getIndex());
        const custom = new InstancedBufferAttribute(new Float32Array(xforms.length * 4), 4);
        // No push yet: a contact time long before the clock starts.
        for (let k = 0; k < xforms.length; k++) {
          custom.setXYZW(k, 0, 0, 0, -1e6);
        }
        geometry.setAttribute("instanceCustom", custom);
        node.userData.custom = custom;
      }
      const mesh = new InstancedMesh(geometry, surface.material, xforms.length);
      for (let k = 0; k < xforms.length; k++) {
        mesh.setMatrixAt(k, xforms[k]);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
      node.add(mesh);
    }
    return node;
  }

  /**
   * Registers the kit's glass, lamp and neon materials so night can light
   * them.
   */
  collect(n: Object3D): void {
    for (const mi of meshNodes(n, true)) {
      for (const s of surfacesOf(mi)) {
        const m = s.material;
        if (!(m instanceof MeshStandardMaterial)) {
          continue;
        }
        if (m.userData.lit === undefined) {
          lit(m);
        }
        const rn = m.name;
        if (this.wet.some((w) => rn.startsWith(w))) {
          m.userData.special = true;
        }
        if (rn.startsWith("glass") && !this.glassMaterials.includes(m)) {
          if (m.userData.tramGlass !== true) {
            m.emissive = colour(this.c("glass_glow", "#FFC47A"));
            m.emissiveIntensity = 0;
            m.userData.special = true;
            this.glassMaterials.push(m);
          }
        } else if ((rn === "lamp_glow" || rn === "window_glow" || rn === "fairy_glow" || rn === "light") && !this.lampMaterials.includes(m)) {
          m.userData.special = true;
          this.lampMaterials.push(m);
        } else if (rn.startsWith("neon") && !this.neonMaterials.includes(m)) {
          m.userData.special = true;
          this.neonMaterials.push(m);
        }
      }
    }
  }

  /**
   * Bays along a side: [{t0, t1, door}], a door bay centred on each
   * opening, as wide as its door (`widths`, metres, one per opening), and
   * the rest filled with bays of about `bay` metres.
   */
  static bays(length: number, openings: readonly number[], bay: number, widths: readonly number[]): { t0: number; t1: number; door: boolean }[] {
    const out: { t0: number; t1: number; door: boolean }[] = [];
    let cursor = 0;
    const marks: [number, number][] = openings.map((o, k) => [o, widths[k]]);
    marks.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const o of marks) {
      const d0 = clampf(o[0] - o[1] / 2, cursor, length);
      KitTown.fill(out, cursor, d0, bay);
      const d1 = Math.min(o[0] + o[1] / 2, length);
      out.push({ t0: d0, t1: d1, door: true });
      cursor = d1;
    }
    KitTown.fill(out, cursor, length, bay);
    return out;
  }

  private static fill(out: { t0: number; t1: number; door: boolean }[], t0: number, t1: number, bay: number): void {
    const span = t1 - t0;
    if (span < 0.05) {
      return;
    }
    const n = Math.max(1, Math.round(span / bay));
    for (let k = 0; k < n; k++) {
      out.push({ t0: t0 + (span * k) / n, t1: t0 + (span * (k + 1)) / n, door: false });
    }
  }

  // ---- Fitting pieces to their footprints ----

  /**
   * What kit piece `name` draws in the walking band, flattened: the (x, z)
   * bounds, in its own frame, of its faces cut to BAND_MEASURE.
   */
  bandBox(name: string): Rect2 {
    let box = this.bandBoxes.get(name);
    if (box === undefined) {
      box = KitTown.bandBoxOf(this.loadScene(this.pathOf(name)));
      this.bandBoxes.set(name, box);
    }
    return box;
  }

  /**
   * How far from its origin kit piece `name` draws in the walking band
   * (BAND_MEASURE), in its own frame: the radius of the disc its band slice
   * fits, which a planted piece is drawn to fill (a trunk, a bush). With
   * `trunk`, its leaves are left out, as the collision audit leaves out a
   * tree's: a trunk is what stands where people walk.
   */
  bandReach(name: string, trunk = false): number {
    const key = `${name}|${trunk}`;
    let reach = this.bandReaches.get(key);
    if (reach === undefined) {
      reach = 0;
      for (const p of KitTown.bandPointsOf(this.loadScene(this.pathOf(name)), BAND_MEASURE, trunk)) {
        reach = Math.max(reach, p.length());
      }
      this.bandReaches.set(key, reach);
    }
    return reach;
  }

  /**
   * The walking-band bounds of everything `root` draws, in its own frame
   * (see bandBox); an empty Rect2 with no face in the band.
   */
  static bandBoxOf(root: Object3D, band: Vec2 = BAND_MEASURE): Rect2 {
    return rectOf(KitTown.bandPointsOf(root, band));
  }

  /**
   * The (x, z) points, in `root`'s frame, of its visible faces cut to
   * heights band.x to band.y (see bandPoints), without its leaves' (LEAF)
   * when `leafless`.
   */
  static bandPointsOf(root: Object3D, band: Vec2 = BAND_MEASURE, leafless = false): Vec2[] {
    const out: Vec2[] = [];
    for (const mi of meshNodes(root, true)) {
      if (!mi.visible) {
        continue;
      }
      const xf = new Matrix4();
      let n: Object3D | null = mi;
      while (n !== null && n !== root) {
        xf.premultiply(localMatrix(n));
        n = n.parent;
      }
      for (const s of surfacesOf(mi)) {
        const m = s.material as Material;
        if (leafless && LEAF.test(m.name.toLowerCase())) {
          continue;
        }
        KitTown.bandPoints(KitTown.surfaceTriangles(s, xf), band, out);
      }
    }
    return out;
  }

  /** A surface's triangles as a soup of corners (x, y, z each), moved by `xf`. */
  static surfaceTriangles(surface: Mesh, xf: Matrix4 | null = null): Float32Array {
    const pos = surface.geometry.getAttribute("position");
    const index = surface.geometry.getIndex();
    const count = index !== null ? index.count : pos.count;
    const out = new Float32Array(count * 3);
    const v = new Vector3();
    for (let k = 0; k < count; k++) {
      v.fromBufferAttribute(pos, index !== null ? index.getX(k) : k);
      if (xf !== null) {
        v.applyMatrix4(xf);
      }
      out[k * 3] = v.x;
      out[k * 3 + 1] = v.y;
      out[k * 3 + 2] = v.z;
    }
    return out;
  }

  /**
   * The (x, z) points of triangle soup `verts` that lie between band.x and
   * band.y: vertices inside it and where edges cross its two heights.
   */
  static bandPoints(verts: Float32Array, band: Vec2, out: Vec2[] = []): Vec2[] {
    const triangles = Math.floor(verts.length / 9);
    for (let t = 0; t < triangles; t++) {
      for (let k = 0; k < 3; k++) {
        const p = t * 9 + k * 3;
        const q = t * 9 + ((k + 1) % 3) * 3;
        const py = verts[p + 1];
        const qy = verts[q + 1];
        if (py >= band.x && py <= band.y) {
          out.push(new Vec2(verts[p], verts[p + 2]));
        }
        if (py === qy) {
          continue;
        }
        for (const level of [band.x, band.y]) {
          const f = (level - py) / (qy - py);
          if (f > 0 && f < 1) {
            out.push(new Vec2(verts[p] + (verts[q] - verts[p]) * f, verts[p + 2] + (verts[q + 2] - verts[p + 2]) * f));
          }
        }
      }
    }
    return out;
  }

  /**
   * How near its middle (z = 0) kit piece `name`'s faces between heights
   * band.x and band.y come, across its z: the clear half-width a bridge
   * span's parapets leave; 0 when something crosses the middle.
   */
  clearHalfWidth(name: string, band: Vec2): number {
    const n = this.loadScene(this.pathOf(name));
    let inner = Infinity;
    for (const mi of meshNodes(n)) {
      const xf = new Matrix4();
      let node: Object3D | null = mi;
      while (node !== null && node !== n) {
        xf.premultiply(localMatrix(node));
        node = node.parent;
      }
      for (const s of surfacesOf(mi)) {
        const verts = KitTown.surfaceTriangles(s, xf);
        for (let t = 0; t + 9 <= verts.length; t += 9) {
          const pts = KitTown.bandPoints(verts.subarray(t, t + 9), band);
          if (pts.length === 0) {
            continue;
          }
          let z0 = Infinity;
          let z1 = -Infinity;
          for (const p of pts) {
            z0 = Math.min(z0, p.y);
            z1 = Math.max(z1, p.y);
          }
          inner = Math.min(inner, z0 < 0 && z1 > 0 ? 0 : Math.min(Math.abs(z0), Math.abs(z1)));
        }
      }
    }
    return inner;
  }

  /**
   * Kit piece `name` along a building's side: its band slice spanning
   * [u0, u1] along the side (from `origin`, along `along`) and [v0, v1] out
   * from it (along `normal`, which the piece's front faces), whatever the
   * piece's own proportions. With `nominal` > 0 the piece is stretched along
   * by (u1 - u0) / nominal about the middle instead: a bay keeps its trim at
   * its ends whatever its band slice spans. With `depthOf`, the piece is
   * fitted across as that piece is: a door bay, with nothing in the band,
   * keeps in line with the wall bays beside it.
   */
  fitted(
    parent: Object3D,
    name: string,
    origin: Vec2,
    along: Vec2,
    normal: Vec2,
    u0: number,
    u1: number,
    v0: number,
    v1: number,
    nominal = 0,
    depthOf = "",
  ): Object3D {
    let box = this.bandBox(name);
    if (depthOf !== "") {
      const like = this.bandBox(depthOf);
      box = new Rect2(box.x, like.y, box.w, like.h);
    }
    const sx = nominal > 0 ? (u1 - u0) / nominal : (u1 - u0) / Math.max(box.w, 1e-3);
    // A piece with nothing in the band keeps its own depth.
    const sz = box.h > 1e-3 ? (v1 - v0) / box.h : 1;
    // The piece's front (-z) faces out, so its least z lands on v1.
    const u = nominal > 0 ? (u0 + u1) / 2 : u0 - box.x * sx;
    const v = v1 + box.y * sz;
    const at = origin.add(along.mul(u)).add(normal.mul(v));
    return this.piece(parent, name, new Vector3(at.x, 0, at.y), normal, new Vector3(sx, 1, sz));
  }

  // ---- Trams and blocks ----

  /**
   * Stretches `body`, kit piece `name` (a tram running along its x), across
   * so it is as wide as the tram kind where people walk (250 cm, the width
   * the core keeps clear round the track) and centred on its track.
   */
  fitTramWidth(body: Object3D, name: string): void {
    const box = this.bandBox(name);
    const width = Number(kinds().tram?.width ?? 250) / 100;
    if (box.h > 1e-3) {
      body.scale.z = width / box.h;
      body.position.z = -box.center().y * body.scale.z;
    }
  }

  /**
   * A garden wall along the inside of `rect`'s edges, with a closed gate in
   * the side facing `street` (a point on the nearest street; none when it
   * is null), where the street the lot faces meets it.
   */
  lotWall(root: Object3D, rect: Rect2, street: Vec2 | null = null): void {
    const bt = new MeshBatch();
    const t = LOT_WALL_T;
    const inner = rect.grow(-t);
    const side = KitTown.sideToward(rect, street);
    const walls = [
      new Rect2(rect.x, rect.y, rect.w, t),
      new Rect2(rect.x, inner.endY, rect.w, t),
      new Rect2(rect.x, inner.y, t, inner.h),
      new Rect2(inner.endX, inner.y, t, inner.h),
    ];
    for (let k = 0; k < walls.length; k++) {
      const wall = walls[k];
      if (k === side && street !== null) {
        const gap = this.gate(root, wall, street);
        const axisX = k < 2;
        const before = wall.clone();
        const after = wall.clone();
        if (axisX) {
          before.w = gap.x - wall.x;
          after.x = gap.y;
          after.w = wall.endX - gap.y;
        } else {
          before.h = gap.x - wall.y;
          after.y = gap.y;
          after.h = wall.endY - gap.y;
        }
        for (const part of [before, after]) {
          if ((axisX ? part.w : part.h) > 0.01) {
            bt.block(new Vector3(part.x, 0, part.y), new Vector3(part.endX, LOT_WALL_H, part.endY), this.mat("limewash"));
          }
        }
        continue;
      }
      // One material: a block's wall is one draw, and there are many blocks.
      bt.block(new Vector3(wall.x, 0, wall.y), new Vector3(wall.endX, LOT_WALL_H, wall.endY), this.mat("limewash"));
    }
    root.add(bt.build("GardenWall"));
  }

  /**
   * Which side of `rect` faces `street` (a point): 0 north, 1 south, 2 west
   * or 3 east, the one it lies farthest beyond; -1 when it lies inside or
   * is null.
   */
  static sideToward(rect: Rect2, street: Vec2 | null): number {
    if (street === null) {
      return -1;
    }
    const beyond = [rect.y - street.y, street.y - rect.endY, rect.x - street.x, street.x - rect.endX];
    let best = -1;
    for (let k = 0; k < 4; k++) {
      if (beyond[k] > 0 && (best < 0 || beyond[k] > beyond[best])) {
        best = k;
      }
    }
    return best;
  }

  /**
   * A closed gate in garden wall `wall` (the side's strip), where `street`
   * comes nearest along it and clear of the corners: two stone posts and a
   * timber leaf, all within the wall's thickness, so the lot stays closed
   * where people walk. Returns the gap it fills along the wall's axis
   * (from, to).
   */
  private gate(root: Object3D, wall: Rect2, street: Vec2): Vec2 {
    const alongX = wall.w >= wall.h;
    const half = GATE_W / 2 + GATE_POST;
    const lo = (alongX ? wall.x : wall.y) + half + 0.3;
    const hi = (alongX ? wall.endX : wall.endY) - half - 0.3;
    const centre = wall.center();
    const at = lo <= hi ? clampf(alongX ? street.x : street.y, lo, hi) : alongX ? centre.x : centre.y;
    const across = alongX ? centre.y : centre.x;
    const t = alongX ? wall.h : wall.w;
    const bt = new MeshBatch();
    const box = (a0: number, a1: number, c0: number, c1: number, y0: number, y1: number, m: MeshStandardMaterial): void => {
      const p0 = alongX ? new Vector3(a0, y0, c0) : new Vector3(c0, y0, a0);
      const p1 = alongX ? new Vector3(a1, y1, c1) : new Vector3(c1, y1, a1);
      bt.block(p0, p1, m);
    };
    for (const s of [-1, 1]) {
      const innerEdge = at + (s * GATE_W) / 2;
      box(Math.min(innerEdge, innerEdge + s * GATE_POST), Math.max(innerEdge, innerEdge + s * GATE_POST), across - t / 2, across + t / 2, 0, GATE_POST_H, this.mat("sandstone"));
    }
    // The leaf, shut: boards across the gateway, a hand's width off the
    // ground.
    box(at - GATE_W / 2, at + GATE_W / 2, across - 0.03, across + 0.03, 0.06, 1.0, this.mat("wood"));
    root.add(bt.build("GardenGate"));
    return new Vec2(at - half, at + half);
  }

  // ---- What each townscape supplies ----
  // (Godot's KitTown leaves these to the pack's townscape; they are named
  // here so Pack3D can call them on any town.)

  ground(_rects: readonly Rect2[], _floors: readonly Rect2[], _near: Rect2): Object3D {
    return new Group();
  }
  building(_b: Dict): Dict {
    return {};
  }
  water(_rect: Rect2): Object3D {
    return new Group();
  }
  bridge(_a: Vec2, _b: Vec2, _opts: Dict = {}): Object3D {
    return new Group();
  }
  street(_points: readonly Vec2[], _width: number): Object3D {
    return new Group();
  }
  tramLine(_points: readonly Vec2[]): Object3D {
    return new Group();
  }
  tram(): Object3D {
    return new Group();
  }
  block(_rect: Rect2, _heightClass: string, _seed: string, _toward: Vec2 = new Vec2(), _street: Vec2 | null = null): Object3D {
    return new Group();
  }
}

/** The name a kit piece's node was loaded under (for logs). */
export function pieceName(node: Object3D): string {
  return String(node.userData.piece ?? nameOf(node));
}
