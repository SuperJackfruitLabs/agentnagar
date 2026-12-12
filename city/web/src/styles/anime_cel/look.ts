// Follows city/godot/styles/anime_cel/look.gd.
//
// The anime style's light and air, shared by the pack and the asset preview
// tool: true-colour tonemapping (the palette is the lit colour), no ambient
// occlusion (cel shading has no soft dirt), glow only on lamps and lit
// windows, crisp shadows from the sun, 4x MSAA.

import type { Rgb } from "../../core/gd";
import { colourHtml } from "../../core/gd";
import type { SunLook } from "../pack_3d";
import { MSAA_4X, SHADOW_PARALLEL_2_SPLITS } from "../pack_3d";
import type { Environment, Viewport } from "../viewport";
import { GLOW_BLEND_MODE_ADDITIVE, TONE_MAPPER_LINEAR } from "../viewport";

export const SKY_TOP: Rgb = colourHtml("#4F9BE8");
export const HORIZON: Rgb = colourHtml("#CDE7F8");
/**
 * Shadowed faces take this: the sheets' cool lavender-indigo, not grey.
 * With the warm sun at SUN_ENERGY a lit face is about its own colour, a
 * little warm, and a shadowed one about half, tinted lavender: the sheets'
 * two tones. (The pack's day_night keys drive the game; these are noon's,
 * for the asset preview.)
 */
export const AMBIENT: Rgb = colourHtml("#A6ACE4");
export const AMBIENT_ENERGY = 0.78;
export const SUN_ENERGY = 0.56;
export const SUN: Rgb = colourHtml("#FFE4B8");

export function tune(env: Environment): void {
  env.tonemap_mode = TONE_MAPPER_LINEAR;
  env.tonemap_exposure = 1.0;
  env.ssao_enabled = false;
  env.ssil_enabled = false;
  env.glow_enabled = true;
  env.glow_intensity = 0.7;
  env.glow_bloom = 0.0;
  env.glow_hdr_threshold = 1.2;
  env.glow_blend_mode = GLOW_BLEND_MODE_ADDITIVE;
  env.adjustment_enabled = true;
  env.adjustment_saturation = 1.12;
  env.adjustment_contrast = 1.02;
}

export function tuneSun(sun: SunLook): void {
  sun.shadow_enabled = true;
  sun.shadow_blur = 0.35;
  sun.light_angular_distance = 0.0;
  sun.directional_shadow_mode = SHADOW_PARALLEL_2_SPLITS;
  sun.directional_shadow_max_distance = 140.0;
}

/** The style's multisampling and no screen-space antialiasing (Godot's tune_viewport; a page has no TAA to turn off). */
export function tuneViewport(vp: Viewport, msaa: number = MSAA_4X): void {
  vp.msaa = msaa;
  vp.fxaa = false;
}
