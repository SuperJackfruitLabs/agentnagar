// Transform3D and Basis as the GDScript packs build them, on Three.js's
// Matrix4. This file follows no GDScript file.

import { Matrix4, Vector3 } from "three";

/** Basis(Vector3.UP, angle): a turn about the upright axis. */
export function rotY(angle: number): Matrix4 {
  return new Matrix4().makeRotationY(angle);
}

/** Basis.scaled(v): the basis scaled along the outer axes (scale, then nothing else moves). */
export function scaled(basis: Matrix4, v: Vector3): Matrix4 {
  return new Matrix4().makeScale(v.x, v.y, v.z).multiply(basis);
}

/** Basis.scaled_local(v): the basis scaled along its own axes. */
export function scaledLocal(basis: Matrix4, v: Vector3): Matrix4 {
  return basis.clone().multiply(new Matrix4().makeScale(v.x, v.y, v.z));
}

/** Basis(x, y, z): the basis with these axes. */
export function basisOf(x: Vector3, y: Vector3, z: Vector3): Matrix4 {
  return new Matrix4().makeBasis(x, y, z);
}

/** Transform3D(basis, origin). */
export function xform(basis: Matrix4, origin: Vector3): Matrix4 {
  return basis.clone().setPosition(origin);
}

/** Transform3D(Basis(), origin). */
export function at(x: number, y: number, z: number): Matrix4 {
  return new Matrix4().makeTranslation(x, y, z);
}

/** A transform's origin. */
export function originOf(m: Matrix4): Vector3 {
  return new Vector3().setFromMatrixPosition(m);
}
