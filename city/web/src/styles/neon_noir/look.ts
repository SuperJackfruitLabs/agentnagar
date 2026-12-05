// Follows city/godot/styles/neon_noir/look.gd.
//
// 10 Neon noir's light and air: night-first — a low cool moon, bright
// glow from emissive windows, lamps and neon (threshold at emission, so
// only lit things bloom), filmic contrast, light occlusion, a navy haze,
// and screen-space reflections the pack turns on when the ground is wet.
// (The occlusion and the reflections are kept as set and not drawn here.)

import type { SunLook } from "../pack_3d";
import { SHADOW_PARALLEL_2_SPLITS } from "../pack_3d";
import type { Environment } from "../viewport";
import { GLOW_BLEND_MODE_SCREEN, TONE_MAPPER_FILMIC } from "../viewport";

export function tune(env: Environment, sun: SunLook): void {
  env.tonemap_mode = TONE_MAPPER_FILMIC;
  env.tonemap_exposure = 1.1;
  env.tonemap_white = 5.0;
  env.ssao_enabled = true;
  env.ssao_radius = 1.0;
  env.ssao_intensity = 1.2;
  env.ssil_enabled = false;
  env.glow_enabled = true;
  env.glow_intensity = 0.9;
  env.glow_strength = 1.1;
  env.glow_bloom = 0.08;
  env.glow_hdr_threshold = 1.0;
  env.glow_blend_mode = GLOW_BLEND_MODE_SCREEN;
  env.adjustment_enabled = true;
  env.adjustment_saturation = 1.12;
  env.adjustment_contrast = 1.08;
  env.ssr_enabled = false;
  env.ssr_max_steps = 48;
  env.ssr_fade_in = 0.15;
  env.ssr_fade_out = 2.0;
  env.ssr_depth_tolerance = 0.3;
  sun.shadow_enabled = true;
  sun.directional_shadow_mode = SHADOW_PARALLEL_2_SPLITS;
  sun.directional_shadow_max_distance = 120.0;
  sun.shadow_blur = 1.0;
}
