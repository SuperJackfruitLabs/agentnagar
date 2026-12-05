// Follows city/godot/styles/lit/robot_eyes.gdshader.
//
// A robot agent's eyes: one cell of the eye atlas (one row of expressions,
// light on black) added over the dark visor as light, so black leaves the
// glass as it is. `glow` dims them by day; blinks like the faces, offset
// per robot.
//
// Godot gives each robot's choices as instance uniforms of one material; a
// page has none, so each pair of eyes has a material of its own that shares
// the one program and the one atlas. The inputs, under other names:
//
//   atlas                         -> cityEyes
//   columns, blink_column         -> cityEyeCells
//   tint                          -> cityEyeTint
//   expression, blink_seed,
//   blinking, glow (instance)     -> cityEye (x, y, z, w)
//   TIME                          -> cityFaceTime (the pack's clock)

import { AdditiveBlending, Color, ShaderMaterial, Vector2 } from "three";
import type { Texture, Vector4 } from "three";
import { flatOut } from "../../core/lit";
import { faceClock } from "../anime_cel/shaders/face";

export const COLUMNS = 5.0;
export const BLINK_COLUMN = 4.0;

const VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec2 vUv;
void main() {
	vUv = uv;
	#include <skinbase_vertex>
	#include <begin_vertex>
	#include <skinning_vertex>
	gl_Position = projectionMatrix * modelViewMatrix * vec4( transformed, 1.0 );
}
`;

// Unshaded, added over what is behind it, and out of the haze.
const FRAGMENT = /* glsl */ `
uniform sampler2D cityEyes;
uniform vec2 cityEyeCells;
uniform vec3 cityEyeTint;
uniform vec4 cityEye;
uniform float cityFaceTime;
varying vec2 vUv;
void main() {
	float e = cityEye.x;
	float period = 4.5 + fract( cityEye.y * 7.31 ) * 2.5;
	float t = mod( cityFaceTime + cityEye.y * 53.9, period );
	if ( cityEye.z > 0.5 && e < 0.5 && t < 0.12 ) {
		e = cityEyeCells.y;
	}
	vec3 c = texture2D( cityEyes, vUv + vec2( e / cityEyeCells.x, 0.0 ) ).rgb;
	gl_FragColor = vec4( c * cityEyeTint * cityEye.w, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

/**
 * A pair of eyes' material over `atlas`. `choices` holds this robot's
 * expression, blink seed, whether it blinks and its glow, and may be
 * changed as it is drawn.
 */
export function eyesMaterial(atlas: Texture | null, choices: Vector4): ShaderMaterial {
  const m = new ShaderMaterial({
    name: "robot_eyes",
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      cityEyes: { value: atlas },
      cityEyeCells: { value: new Vector2(COLUMNS, BLINK_COLUMN) },
      cityEyeTint: { value: new Color(1, 1, 1) },
      cityEye: { value: choices },
      cityFaceTime: faceClock,
    },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  return flatOut(m);
}
