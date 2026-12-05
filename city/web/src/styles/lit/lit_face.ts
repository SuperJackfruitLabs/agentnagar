// Follows city/godot/styles/lit/lit_face.gd.
//
// Faces and robot eyes for the lit styles (solarpunk, neon noir): every
// person's face plate draws with one shared face shader per atlas, and
// every robot's eyes with one shared emissive shader; per character only a
// few numbers change (face, expression, blink offset, glow). (Godot keeps
// those as instance uniforms of one material; here each plate's material
// holds its own: see face.ts and robot_eyes.ts.)

import { Vector4 } from "three";
import type { Material, Object3D, Texture } from "three";
import { posmod } from "../../core/gd";
import { findChild, isMeshNode, surfacesOf } from "../../core/nodes";
import { litFaceMaterial } from "./face";
import { eyesMaterial } from "./robot_eyes";

export const EXPRESSIONS = ["neutral", "smile", "talk", "surprised", "blink"];
export const VARIANTS = 4;

/** What a dressed plate keeps (`userData.face` or `userData.eyes`): its material, its atlas and its numbers. */
export interface Dressed {
  material: Material;
  atlas: Texture | null;
  choices: Vector4;
}

/**
 * Gives `model`'s face plate (a person) the face material over `atlas`,
 * face `variant` and a blink offset. Returns it, or null.
 */
export function dress(model: Object3D, atlas: Texture | null, variant: number, seed: number): Object3D | null {
  const face = findChild(model, "face");
  if (face === null || !isMeshNode(face)) {
    return null;
  }
  // The shader's instance uniforms: expression, variant, blink_seed, blinking.
  const choices = new Vector4(0.0, posmod(variant, VARIANTS), seed, 1.0);
  const material = litFaceMaterial(atlas, choices);
  for (const surface of surfacesOf(face)) {
    surface.material = material;
  }
  face.userData.face = { material, atlas, choices } satisfies Dressed;
  return face;
}

/**
 * Gives `model`'s eyes plate (a robot) the emissive eye material over
 * `atlas`. Returns it, or null.
 */
export function lightEyes(model: Object3D, atlas: Texture | null, seed: number, glow = 1.6): Object3D | null {
  const eyes = findChild(model, "eyes");
  if (eyes === null || !isMeshNode(eyes)) {
    return null;
  }
  // The shader's instance uniforms: expression, blink_seed, blinking, glow.
  const choices = new Vector4(0.0, seed, 1.0, glow);
  const material = eyesMaterial(atlas, choices);
  for (const surface of surfacesOf(eyes)) {
    surface.material = material;
    surface.castShadow = false;
  }
  eyes.userData.eyes = { material, atlas, choices } satisfies Dressed;
  return eyes;
}

/** How brightly a robot's eyes shine (the shader's `glow`), or null for a plate that is not eyes. */
export function glowOf(eyes: Object3D): number | null {
  const dressed = eyes.userData.eyes as Dressed | undefined;
  return dressed !== undefined ? dressed.choices.w : null;
}

export function setGlow(eyes: Object3D, glow: number): void {
  const dressed = eyes.userData.eyes as Dressed | undefined;
  if (dressed !== undefined) {
    dressed.choices.w = glow;
  }
}

/** Sets a face's or eyes' expression by name. */
export function express(plate: Object3D, expression: string): void {
  const dressed = (plate.userData.face ?? plate.userData.eyes) as Dressed | undefined;
  if (dressed !== undefined) {
    dressed.choices.x = Math.max(EXPRESSIONS.indexOf(expression), 0);
  }
}
