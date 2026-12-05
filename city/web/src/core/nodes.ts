// How the ported packs read a scene made by Three.js as the GDScript reads
// one made by Godot. This file follows no GDScript file: it stands in for
// the parts of Node, Node3D and MeshInstance3D the packs lean on.
//
// A glTF mesh with several materials is one MeshInstance3D with several
// surfaces in Godot, and a Group of one Mesh a material in Three.js. The
// loader (assets.ts) marks which is which, so the packs can still ask for
// "the mesh nodes under this piece" and "this mesh node's surfaces".

import { Box3, Matrix4, Mesh, Object3D, Vector3 } from "three";
import type { Material } from "three";

/** The name a node was given in its file (the loader may add a suffix to `name`). */
export function nameOf(node: Object3D): string {
  const given = node.userData.name;
  return typeof given === "string" ? given : node.name;
}

/** Node.find_child(name, true, false): the first descendant so named, depth first. */
export function findChild(root: Object3D, name: string): Object3D | null {
  for (const child of root.children) {
    if (nameOf(child) === name) {
      return child;
    }
    const found = findChild(child, name);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** Whether `node` stands for a MeshInstance3D: a mesh, or the group of a mesh's surfaces. */
export function isMeshNode(node: Object3D): boolean {
  return node.userData.meshNode === true;
}

/** Marks `node` as a mesh node the code built itself (a batch's mesh, a box). */
export function markMeshNode<T extends Object3D>(node: T): T {
  node.userData.meshNode = true;
  return node;
}

/**
 * The mesh nodes under `root`, depth first; with `includeSelf`, `root`
 * first when it is one (find_children("*", "MeshInstance3D", true, false)).
 */
export function meshNodes(root: Object3D, includeSelf = false): Object3D[] {
  const out: Object3D[] = [];
  const visit = (node: Object3D): void => {
    for (const child of node.children) {
      if (child.userData.surface !== undefined) {
        continue;
      }
      if (isMeshNode(child)) {
        out.push(child);
      }
      visit(child);
    }
  };
  if (includeSelf && isMeshNode(root)) {
    out.push(root);
  }
  visit(root);
  return out;
}

/** A mesh node's surfaces: itself, or the meshes of its materials, in order. */
export function surfacesOf(meshNode: Object3D): Mesh[] {
  if ((meshNode as Mesh).isMesh === true) {
    return [meshNode as Mesh];
  }
  return meshNode.children.filter((c) => c.userData.surface !== undefined && (c as Mesh).isMesh === true) as Mesh[];
}

/**
 * The materials everything under `root` (itself included) draws with, each
 * once: its mesh nodes' surfaces', and those of the meshes drawn for them
 * (many copies at a time, or folded together).
 */
export function materialsUnder(root: Object3D): Material[] {
  const out = new Set<Material>();
  root.traverse((node) => {
    const material = (node as Mesh).isMesh === true ? (node as Mesh).material : null;
    if (Array.isArray(material)) {
      for (const m of material) {
        out.add(m);
      }
    } else if (material !== null) {
      out.add(material);
    }
  });
  return [...out];
}

/** A mesh node's bounds in its own frame (Mesh.get_aabb()). */
export function meshAabb(meshNode: Object3D): Box3 {
  const box = new Box3();
  for (const s of surfacesOf(meshNode)) {
    if (s.geometry.boundingBox === null) {
      s.geometry.computeBoundingBox();
    }
    box.union(s.geometry.boundingBox as Box3);
  }
  return box;
}

/** `node`'s own transform, from its position, rotation and scale as they stand. */
export function localMatrix(node: Object3D): Matrix4 {
  node.updateMatrix();
  return node.matrix;
}

/** `node`'s transform in `top`'s frame (`top` itself left out). */
export function matrixIn(node: Object3D, top: Object3D | null): Matrix4 {
  const m = localMatrix(node).clone();
  let p = node.parent;
  while (p !== null && p !== top) {
    m.premultiply(localMatrix(p));
    p = p.parent;
  }
  return m;
}

/** A node's transform in world space, whether or not it is in the scene. */
export function toWorld(node: Object3D): Matrix4 {
  return matrixIn(node, null);
}

/**
 * The box round every mesh under `node`, in the frame `node` sits in
 * transformed by `xform` (Pack3D._bounds); empty with no mesh.
 */
export function boundsOf(node: Object3D, xform: Matrix4 = new Matrix4()): Box3 {
  const here = xform.clone().multiply(localMatrix(node));
  const box = new Box3();
  if (isMeshNode(node)) {
    box.union(meshAabb(node).clone().applyMatrix4(here));
  }
  for (const child of node.children) {
    if (child.userData.surface === undefined) {
      box.union(boundsOf(child, here));
    }
  }
  return box;
}

/** Whether `node` and every node above it are shown. */
export function shown(node: Object3D): boolean {
  for (let n: Object3D | null = node; n !== null; n = n.parent) {
    if (!n.visible) {
      return false;
    }
  }
  return true;
}

/** Removes `node` from its parent (Node.free() for a node nothing else holds). */
export function free(node: Object3D | null | undefined): void {
  node?.removeFromParent();
}

export function v3(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, y, z);
}
