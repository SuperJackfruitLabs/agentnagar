// Follows city/godot/styles/anime_cel/face.gd.
//
// Anime faces: every character's face plate draws with one shared face
// shader over the atlas; per person only four numbers change (which face,
// which expression, when it blinks), so a crowd costs no extra programs or
// pictures. (Godot keeps those numbers as instance uniforms of one
// material; here each plate's material holds its own: see
// shaders/face.ts.)

import { Vector4 } from "three";
import type { MeshStandardMaterial, Object3D, Texture } from "three";
import { posmod } from "../../core/gd";
import { findChild, isMeshNode, surfacesOf } from "../../core/nodes";
import { faceMaterial } from "./shaders/face";

export const EXPRESSIONS = ["neutral", "smile", "talk", "surprised", "blink"];
/** Face variants in the atlas (rows); variant 0 is City Agent A1's. */
export const VARIANTS = 4;

/** What a dressed plate keeps (`userData.face`): its material, and its numbers by the shader's names. */
export interface Dressed {
  material: MeshStandardMaterial;
  atlas: Texture | null;
  choices: Vector4;
}

/** A plate's numbers: its expression, variant, blink seed and whether it blinks. */
export function choicesOf(plate: Object3D): { expression: number; variant: number; blink_seed: number; blinking: number } | null {
  const face = plate.userData.face as Dressed | undefined;
  if (face === undefined) {
    return null;
  }
  return { expression: face.choices.x, variant: face.choices.y, blink_seed: face.choices.z, blinking: face.choices.w };
}

/**
 * Gives `model`'s face plate the face material over `atlas`, face `variant`
 * and a blink offset from `seed`. Returns the plate, or null.
 */
export function dress(model: Object3D, atlas: Texture | null, variant: number, seed: number): Object3D | null {
  const face = findChild(model, "face");
  if (face === null || !isMeshNode(face)) {
    return null;
  }
  const choices = new Vector4(0.0, posmod(variant, VARIANTS), seed, 1.0);
  const material = faceMaterial(atlas, true, choices);
  for (const surface of surfacesOf(face)) {
    surface.material = material;
  }
  face.userData.face = { material, atlas, choices } satisfies Dressed;
  return face;
}

/**
 * Sets the face's expression by name ("neutral", "smile", "talk",
 * "surprised", "blink").
 */
export function express(face: Object3D, expression: string): void {
  const dressed = face.userData.face as Dressed | undefined;
  if (dressed !== undefined) {
    dressed.choices.x = Math.max(EXPRESSIONS.indexOf(expression), 0);
  }
}
