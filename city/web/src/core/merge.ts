// Draws a thing of many colours as one mesh, and fades what Godot fades by
// a GeometryInstance3D's transparency. This file follows no GDScript file;
// with static_batch.ts it is how the web client keeps its draws few.
//
// A kit person is a dozen meshes, one a colour, and a tram some forty.
// Each costs a draw every frame it is in view, and again in the shadow
// pass. Their plain surfaces are folded into one geometry coloured by
// vertex (lit.ts's plain materials), kept by what they were folded from,
// and the meshes they came from move to a layer no camera draws: the scene
// the packs read stays whole.

import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, SkinnedMesh } from "three";
import type { Material, Object3D } from "three";
import { colourToHtml } from "./gd";
import type { SpringConstants } from "./lit";
import { faded, isPlain, isToon, plainFor, plainKey, plainMaterial } from "./lit";
import { surfacesOf } from "./nodes";
import { HIDDEN_LAYER } from "./static_batch";

/**
 * The surfaces `plain` as one geometry, each vertex carrying its surface's
 * colour (linear), its bones where the surfaces are skinned, and its bend
 * weight where the kit gives one (its second UV's x, for the sway).
 */
export function mergeColoured(plain: readonly Mesh[]): BufferGeometry {
  let vertices = 0;
  let indices = 0;
  for (const s of plain) {
    vertices += s.geometry.getAttribute("position").count;
    indices += s.geometry.getIndex()?.count ?? s.geometry.getAttribute("position").count;
  }
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const tint = new Float32Array(vertices * 3);
  const skinned = plain.length > 0 && plain.every((s) => s.geometry.getAttribute("skinIndex") !== undefined);
  const skinIndex = skinned ? new Uint16Array(vertices * 4) : null;
  const skinWeight = skinned ? new Float32Array(vertices * 4) : null;
  const weights = plain.some((s) => s.geometry.getAttribute("uv1") !== undefined) ? new Float32Array(vertices) : null;
  const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  let v = 0;
  let i = 0;
  for (const s of plain) {
    const g = s.geometry;
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const uv1 = g.getAttribute("uv1");
    const c = (s.material as MeshStandardMaterial).color;
    // A kit baked to vertex colours carries them itself (linear, as glTF has them).
    const own = (s.material as MeshStandardMaterial).vertexColors ? g.getAttribute("color") : undefined;
    for (let k = 0; k < pos.count; k++) {
      const at = (v + k) * 3;
      position[at] = pos.getX(k);
      position[at + 1] = pos.getY(k);
      position[at + 2] = pos.getZ(k);
      normal[at] = nor !== undefined ? nor.getX(k) : 0;
      normal[at + 1] = nor !== undefined ? nor.getY(k) : 1;
      normal[at + 2] = nor !== undefined ? nor.getZ(k) : 0;
      tint[at] = own !== undefined ? c.r * own.getX(k) : c.r;
      tint[at + 1] = own !== undefined ? c.g * own.getY(k) : c.g;
      tint[at + 2] = own !== undefined ? c.b * own.getZ(k) : c.b;
      if (weights !== null) {
        weights[v + k] = uv1 !== undefined ? uv1.getX(k) : 0;
      }
    }
    if (skinIndex !== null && skinWeight !== null) {
      const si = g.getAttribute("skinIndex");
      const sw = g.getAttribute("skinWeight");
      for (let k = 0; k < pos.count; k++) {
        const at = (v + k) * 4;
        skinIndex[at] = si.getX(k);
        skinIndex[at + 1] = si.getY(k);
        skinIndex[at + 2] = si.getZ(k);
        skinIndex[at + 3] = si.getW(k);
        skinWeight[at] = sw.getX(k);
        skinWeight[at + 1] = sw.getY(k);
        skinWeight[at + 2] = sw.getZ(k);
        skinWeight[at + 3] = sw.getW(k);
      }
    }
    const gi = g.getIndex();
    const n = gi !== null ? gi.count : pos.count;
    for (let k = 0; k < n; k++) {
      index[i + k] = v + (gi !== null ? gi.getX(k) : k);
    }
    v += pos.count;
    i += n;
  }
  const out = new BufferGeometry();
  out.setAttribute("position", new BufferAttribute(position, 3));
  out.setAttribute("normal", new BufferAttribute(normal, 3));
  out.setAttribute("color", new BufferAttribute(tint, 3));
  if (skinIndex !== null && skinWeight !== null) {
    out.setAttribute("skinIndex", new BufferAttribute(skinIndex, 4));
    out.setAttribute("skinWeight", new BufferAttribute(skinWeight, 4));
  }
  if (weights !== null) {
    out.setAttribute("swayWeight", new BufferAttribute(weights, 1));
  }
  out.setIndex(new BufferAttribute(index, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

const geometries = new Map<string, BufferGeometry>();

/** Lets go of the merged geometries kept (a test starting over). */
export function resetMerged(): void {
  geometries.clear();
}

/** A drawn mesh's own material, as it is when nothing fades it. */
function solidOf(mesh: Mesh): MeshStandardMaterial {
  return (mesh.userData.solid ?? mesh.material) as MeshStandardMaterial;
}

/**
 * Folds the shown plain surfaces among `surfaces` into one mesh a material
 * kind (see lit.ts), added beside the first of each, and moves them to the
 * hidden layer. `kept` names what they are (a file and a part), so every
 * copy dressed the same shares one geometry. Returns every mesh now drawn
 * for them: the merged ones, and the surfaces left as they are (those a
 * pack lights or fades by hand).
 */
export function drawMerged(surfaces: readonly Mesh[], kept: string, shadows = true): Mesh[] {
  const drawn: Mesh[] = [];
  const groups = new Map<string, Mesh[]>();
  for (const s of surfaces) {
    const m = s.material as Material;
    if (!isPlain(m)) {
      s.castShadow = shadows && s.castShadow;
      drawn.push(s);
      continue;
    }
    const key = plainKey(m as MeshStandardMaterial);
    const list = groups.get(key);
    if (list === undefined) {
      groups.set(key, [s]);
    } else {
      list.push(s);
    }
  }
  for (const [key, list] of groups) {
    const first = list[0];
    const skinned = (first as SkinnedMesh).isSkinnedMesh === true;
    const signature = `${kept}|${key}|` + list.map((s) => `${s.name}:${colourToHtml(toRgb(s))}`).join(",");
    let geometry = geometries.get(signature);
    if (geometry === undefined) {
      geometry = mergeColoured(list);
      geometries.set(signature, geometry);
    }
    const material = plainFor(first.material as MeshStandardMaterial);
    let mesh: Mesh;
    if (skinned) {
      const source = first as SkinnedMesh;
      const skin = new SkinnedMesh(geometry, material);
      skin.bind(source.skeleton, source.bindMatrix);
      mesh = skin;
    } else {
      mesh = new Mesh(geometry, material);
    }
    mesh.name = "Drawn";
    mesh.userData.drawn = true;
    mesh.userData.noBatch = true;
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    // The same frame as the surfaces it stands for.
    mesh.position.copy(first.position);
    mesh.quaternion.copy(first.quaternion);
    mesh.scale.copy(first.scale);
    (first.parent as Object3D).add(mesh);
    for (const s of list) {
      s.layers.set(HIDDEN_LAYER);
    }
    drawn.push(mesh);
  }
  return drawn;
}

function toRgb(s: Mesh): { r: number; g: number; b: number } {
  const c = (s.material as MeshStandardMaterial).color;
  return { r: c.r, g: c.g, b: c.b };
}

/** Every surface of the mesh nodes `nodes` that is shown. */
export function shownSurfaces(nodes: readonly Object3D[]): Mesh[] {
  const out: Mesh[] = [];
  for (const node of nodes) {
    if (!node.visible) {
      continue;
    }
    for (const s of surfacesOf(node)) {
      if (s.visible) {
        out.push(s);
      }
    }
  }
  return out;
}

// ---- Fading ----

const fades = new Map<string, MeshStandardMaterial>();
/** Opacities are shown in sixteenths: a fade is a handful of materials, not one a frame. */
const STEPS = 16;

/**
 * Draws `meshes` `opacity` opaque (1 whole, 0 gone): what Godot does with a
 * GeometryInstance3D's `transparency`, which is 1 less this. Each mesh keeps
 * the material it is drawn with when whole.
 */
export function setOpacity(meshes: readonly Mesh[], opacity: number): void {
  const q = Math.round(Math.min(Math.max(opacity, 0), 1) * STEPS) / STEPS;
  for (const mesh of meshes) {
    const solid = solidOf(mesh);
    mesh.userData.solid = solid;
    mesh.userData.opacity = q;
    if (q >= 1) {
      mesh.material = solid;
      continue;
    }
    const key = `${solid.uuid}|${q}`;
    let m = fades.get(key);
    if (m === undefined) {
      // A material with a shader of its own says how it fades (a face plate).
      const own = solid.userData.fade as ((opacity: number) => MeshStandardMaterial) | undefined;
      m = typeof own === "function" ? own(solid.opacity * q) : faded(solid, solid.opacity * q);
      if (solid.vertexColors) {
        // A plain material is shared by its kind; its fade is too.
        m = plainMaterial(solid.roughness, solid.metalness, solid.side, `fade${q}`, null, isToon(solid));
        m.transparent = true;
        m.opacity = q;
        m.depthWrite = q > 0.5;
      }
      fades.set(key, m);
    }
    mesh.material = m;
  }
}

/** How opaque `mesh` was last drawn (1 before any fade). */
export function opacityOf(mesh: Mesh): number {
  return Number(mesh.userData.opacity ?? 1);
}

/** A spring's swaying twin of plain material `m` (see lit.ts). */
export function swayingFor(m: MeshStandardMaterial, spring: SpringConstants): MeshStandardMaterial {
  return plainFor(m, "sway", spring);
}
