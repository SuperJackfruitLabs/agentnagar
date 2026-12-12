// Draws what stands still as few meshes as it can. This file follows no
// GDScript file: Godot's renderer takes a scene of thousands of small
// meshes in its stride, and a WebGL page pays for each draw in script, so
// the web client folds a built scene's still meshes together before it is
// shown.
//
// The scene the packs build stays as it is (every piece a node, with its
// own meshes and materials, as in Godot), for the code and the tests that
// read it. `bake` then copies its meshes, in place, into one mesh a
// material for each owner (the world, or a part that is shown, hidden or
// faded on its own: a building's side, a roof), and moves the originals to
// a layer no camera draws. Surfaces that differ only in colour go through
// a shared material with their colours on their vertices (lit.ts).

import { BufferAttribute, BufferGeometry, Group, InstancedMesh, Matrix3, Matrix4, Mesh, MeshStandardMaterial, Vector3 } from "three";
import type { Material, Object3D } from "three";
import { isPlain, plainFor, plainKey } from "./lit";

/** The layer baked meshes are moved to: no camera draws it. */
export const HIDDEN_LAYER = 5;
/** The side of the squares the world's still meshes are gathered by, metres. */
export const BATCH_CHUNK_M = 64;

/** Marks `node` as an owner: what is baked under it is drawn as its own meshes. */
export function batchOwner<T extends Object3D>(node: T): T {
  node.userData.batchOwner = true;
  return node;
}

/** Keeps `node` and everything under it out of the bake (it moves, or is drawn many at a time). */
export function unbatched<T extends Object3D>(node: T): T {
  node.userData.noBatch = true;
  return node;
}

class Accumulator {
  positions: number[] = [];
  normals: number[] = [];
  colours: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];
  /**
   * `plain`: drawn through a shared material, each vertex carrying its
   * surface's colour. Otherwise the material is the surface's own, and its
   * vertices carry what it reads: their colours where it is coloured by
   * vertex (`coloured`), their place in its picture where it has one
   * (`mapped`).
   */
  constructor(
    readonly material: Material,
    readonly plain: boolean,
    readonly coloured: boolean,
    readonly mapped: boolean,
    readonly castShadow: boolean,
    readonly receiveShadow: boolean,
  ) {}
}

const scratch = new Vector3();

function append(acc: Accumulator, mesh: Mesh, matrix: Matrix4, source: MeshStandardMaterial): void {
  const g = mesh.geometry;
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  if (pos === undefined) {
    return;
  }
  const base = acc.positions.length / 3;
  const normalMatrix = new Matrix3().getNormalMatrix(matrix);
  // A kit baked to vertex colours carries them itself (linear, as glTF has them).
  const own = source.vertexColors ? g.getAttribute("color") : undefined;
  const uv = acc.mapped ? g.getAttribute("uv") : undefined;
  for (let k = 0; k < pos.count; k++) {
    scratch.fromBufferAttribute(pos, k).applyMatrix4(matrix);
    acc.positions.push(scratch.x, scratch.y, scratch.z);
    if (nor !== undefined) {
      scratch.fromBufferAttribute(nor, k).applyMatrix3(normalMatrix).normalize();
      acc.normals.push(scratch.x, scratch.y, scratch.z);
    } else {
      acc.normals.push(0, 1, 0);
    }
    if (acc.plain) {
      if (own !== undefined) {
        acc.colours.push(source.color.r * own.getX(k), source.color.g * own.getY(k), source.color.b * own.getZ(k));
      } else {
        acc.colours.push(source.color.r, source.color.g, source.color.b);
      }
    } else if (acc.coloured) {
      if (own !== undefined) {
        acc.colours.push(own.getX(k), own.getY(k), own.getZ(k));
      } else {
        acc.colours.push(1, 1, 1);
      }
    }
    if (acc.mapped) {
      if (uv !== undefined) {
        acc.uvs.push(uv.getX(k), uv.getY(k));
      } else {
        acc.uvs.push(0, 0);
      }
    }
  }
  // A mirrored piece (a negative scale) turns its faces inside out.
  const flip = matrix.determinant() < 0;
  const index = g.getIndex();
  const count = index !== null ? index.count : pos.count;
  for (let k = 0; k + 2 < count; k += 3) {
    const a = index !== null ? index.getX(k) : k;
    const b = index !== null ? index.getX(k + 1) : k + 1;
    const c = index !== null ? index.getX(k + 2) : k + 2;
    if (flip) {
      acc.indices.push(base + a, base + c, base + b);
    } else {
      acc.indices.push(base + a, base + b, base + c);
    }
  }
}

function build(acc: Accumulator): Mesh {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(acc.positions), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(acc.normals), 3));
  if (acc.plain || acc.coloured) {
    // Linear colours in 16 bits: 8 would band the kit's darkest tones.
    const packed = new Uint16Array(acc.colours.length);
    for (let k = 0; k < packed.length; k++) {
      packed[k] = Math.round(Math.min(Math.max(acc.colours[k], 0), 1) * 65535);
    }
    g.setAttribute("color", new BufferAttribute(packed, 3, true));
  }
  if (acc.mapped) {
    g.setAttribute("uv", new BufferAttribute(new Float32Array(acc.uvs), 2));
  }
  const count = acc.positions.length / 3;
  g.setIndex(new BufferAttribute(count > 65535 ? new Uint32Array(acc.indices) : new Uint16Array(acc.indices), 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  const mesh = new Mesh(g, acc.material);
  mesh.castShadow = acc.castShadow;
  mesh.receiveShadow = acc.receiveShadow;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Whether `node` is one the bake leaves alone, with everything under it. */
function skipped(node: Object3D): boolean {
  return node.userData.noBatch === true || node.userData.batch === true;
}

/**
 * Bakes every still mesh under `root` (see the file's comment). Owners
 * under it get their own meshes; what belongs to `root` itself is gathered
 * by squares of BATCH_CHUNK_M, so the renderer can leave out those out of
 * view. Returns how many meshes were folded in and how many are drawn.
 */
export function bake(root: Object3D): { sources: number; draws: number } {
  let sources = 0;
  let draws = 0;
  const owners = new Map<Object3D, Map<string, Accumulator>>();
  const visit = (node: Object3D, owner: Object3D, matrix: Matrix4): void => {
    for (const child of node.children) {
      if (skipped(child)) {
        continue;
      }
      child.updateMatrix();
      if (child.userData.batchOwner === true) {
        visit(child, child, new Matrix4());
        continue;
      }
      if (!child.visible) {
        continue;
      }
      const m = matrix.clone().multiply(child.matrix);
      const mesh = child as Mesh;
      if (mesh.isMesh === true && !(mesh instanceof InstancedMesh) && (mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh !== true) {
        const material = mesh.material as Material;
        if (material instanceof MeshStandardMaterial && mesh.layers.mask !== 1 << HIDDEN_LAYER) {
          const plain = isPlain(material);
          let key = (plain ? "P" + plainKey(material) : material.uuid) + (mesh.castShadow ? "|s" : "|n") + (mesh.receiveShadow ? "" : "|u");
          if (owner === root) {
            mesh.geometry.computeBoundingBox();
            mesh.geometry.boundingBox?.getCenter(scratch).applyMatrix4(m);
            key += `|${Math.floor(scratch.x / BATCH_CHUNK_M)},${Math.floor(scratch.z / BATCH_CHUNK_M)}`;
          }
          let accs = owners.get(owner);
          if (accs === undefined) {
            accs = new Map();
            owners.set(owner, accs);
          }
          let acc = accs.get(key);
          if (acc === undefined) {
            acc = new Accumulator(plain ? plainFor(material) : material, plain, material.vertexColors, material.map !== null, mesh.castShadow, mesh.receiveShadow);
            accs.set(key, acc);
          }
          append(acc, mesh, m, material);
          mesh.layers.set(HIDDEN_LAYER);
          sources += 1;
        }
      }
      visit(child, owner, m);
    }
  };
  root.updateMatrix();
  visit(root, root, new Matrix4());
  for (const [owner, accs] of owners) {
    const group = new Group();
    group.name = "Batch";
    group.userData.batch = true;
    group.matrixAutoUpdate = false;
    for (const acc of accs.values()) {
      if (acc.indices.length > 0) {
        group.add(build(acc));
        draws += 1;
      }
    }
    owner.add(group);
  }
  return { sources, draws };
}

/** The batch `bake` drew for owner `node`, or null before it is baked. */
export function batchOf(node: Object3D): Group | null {
  for (const child of node.children) {
    if (child.userData.batch === true) {
      return child as Group;
    }
  }
  return null;
}
