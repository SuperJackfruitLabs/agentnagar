// Follows city/godot/styles/lit/face.gdshader.
//
// A semi-realistic face for the lit styles (solarpunk, neon noir): one
// cell of the face atlas (expressions across, faces down) over the head's
// skin, lit like the rest of the body. Blinks on its own, offset per
// person. See styles/anime_cel/shaders/face.ts for the toon twin, whose
// atlas cell and blink this is; here the plate is lit as the client's
// other materials are, at the shader's own roughness. (Godot's SPECULAR of
// 0.3 has no counterpart on the material used here: the plate mirrors as
// any dull surface does.)

import type { MeshStandardMaterial, Texture, Vector4 } from "three";
import { BLINK, faceMaterial } from "../anime_cel/shaders/face";

export const ROUGHNESS = 0.62;
export const SPECULAR = 0.3;

/**
 * A face plate's material over `atlas`. `choices` holds this plate's
 * expression, variant, blink seed and whether it blinks.
 */
export function litFaceMaterial(atlas: Texture | null, choices: Vector4): MeshStandardMaterial {
  return faceMaterial(atlas, false, choices, ROUGHNESS, BLINK);
}
