// Follows city/godot/styles/pixel_art/palette_swap.gdshader.
//
// The baked ground stores one palette index per pixel (0 is empty); this
// draws each index in its day colour, or its night twin after dark, so
// nightfall re-bakes nothing. The same inputs as the Godot shader: `night`
// and the 33 day and night colours (index 0 clear).
//
// Here every kit sprite is drawn through it too, from the same one byte a
// pixel (see pixel_kit.ts: a sprite's night twin is its day picture mapped
// through these colours, which is what the twin's file holds), so `night`
// comes with each quad rather than once for the material: a sprite shows
// its twin, the ground its material's setting, a status icon (no twin) its
// day colours. The renderer's own quads ride along in the same draw: a flat
// colour (a catenary mast, a lit screen) and a name tag's picture.

import type { Palette } from "./pixel_kit";

/** How a quad is drawn (its `mode`). */
export const MODE_DAY = 0;
export const MODE_NIGHT = 1;
export const MODE_SOLID = 2;
export const MODE_TEXT = 3;

export const PALETTE_SWAP_VERTEX = /* glsl */ `
precision highp float;
precision highp int;
in vec2 position;
in vec2 tex;
in vec4 tint;
in float mode;
// The camera's centre in world pixels, device pixels a world pixel, where
// the centre lands in device pixels, and the target's size in them.
uniform vec2 uCam;
uniform float uScale;
uniform vec2 uHalf;
uniform vec2 uSize;
out vec2 vTex;
out vec4 vTint;
flat out int vMode;
void main() {
  vec2 d = (position - uCam) * uScale + uHalf;
  gl_Position = vec4(d.x / uSize.x * 2.0 - 1.0, 1.0 - d.y / uSize.y * 2.0, 0.0, 1.0);
  vTex = tex;
  vTint = tint;
  vMode = int(mode + 0.5);
}
`;

export const PALETTE_SWAP_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D uMap;
uniform sampler2D uText;
uniform vec4 day_c[33];
uniform vec4 night_c[33];
in vec2 vTex;
in vec4 vTint;
flat in int vMode;
out vec4 fragColor;
void main() {
  if (vMode == ${MODE_SOLID}) {
    fragColor = vTint;
    return;
  }
  if (vMode == ${MODE_TEXT}) {
    vec4 t = texelFetch(uText, ivec2(floor(vTex)), 0);
    if (t.a <= 0.0) {
      discard;
    }
    fragColor = t * vTint;
    return;
  }
  int i = int(round(texelFetch(uMap, ivec2(floor(vTex)), 0).r * 255.0));
  if (i <= 0 || i > 32) {
    discard;
  }
  fragColor = (vMode == ${MODE_NIGHT} ? night_c[i] : day_c[i]) * vTint;
}
`;

/** The shader's colour arrays from the palette, as flat RGBA. */
export function paletteUniforms(p: Palette): { day: Float32Array; night: Float32Array } {
  const day = new Float32Array(33 * 4);
  const night = new Float32Array(33 * 4);
  for (let i = 0; i < 33; i++) {
    const d = p.day[i];
    const n = p.night[i];
    if (d !== undefined) {
      day.set([d.r, d.g, d.b, d.a], i * 4);
    }
    if (n !== undefined) {
      night.set([n.r, n.g, n.b, n.a], i * 4);
    }
  }
  return { day, night };
}
