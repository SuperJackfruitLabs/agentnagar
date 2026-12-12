// Follows city/godot/styles/anime_cel/shaders/outline.gdshader.
//
// A character's ink line: the surface drawn again, back faces only, pushed
// out along its normals by `width_px` screen pixels at its distance (so
// the line stays as thin from overhead as close up), in the ink colour.
//
// Godot draws it as a next pass of each inked material, with that
// material's ink as a uniform. Here a person's inked parts are one mesh
// (core/merge.ts), so the hull is one mesh too and each vertex carries its
// part's ink (the attribute `color`). The inputs are the shader's own:
//
//   width_px, min_grow, max_grow -> cityInkWidth, cityInkGrow (min, max)
//   VIEWPORT_SIZE.y              -> cityInkViewport
//   ink                          -> the vertex colour

import { BackSide, ShaderMaterial, Vector2 } from "three";

/** Never thinner or thicker than this in metres. */
export const MIN_GROW = 0.002;
export const MAX_GROW = 0.02;

const VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform float cityInkWidth;
uniform vec2 cityInkGrow;
uniform float cityInkViewport;
varying vec3 vInk;
varying vec3 vFacing;
void main() {
	vInk = color;
	#include <beginnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <begin_vertex>
	#include <skinning_vertex>
	vec4 view = modelViewMatrix * vec4( transformed, 1.0 );
	vec3 n = normalize( ( modelViewMatrix * vec4( objectNormal, 0.0 ) ).xyz );
	float px_metres = 2.0 * max( - view.z, 0.05 ) / ( projectionMatrix[ 1 ][ 1 ] * cityInkViewport );
	view.xyz += n * clamp( cityInkWidth * px_metres, cityInkGrow.x, cityInkGrow.y );
	vFacing = n;
	gl_Position = projectionMatrix * view;
}
`;

// Unshaded: the ink as it is. Where the picture keeps the surfaces'
// directions (the line pass reads them) the hull writes its own, as Godot's
// opaque hull does.
const FRAGMENT = /* glsl */ `
layout( location = 1 ) out highp vec4 pc_cityNormal;
varying vec3 vInk;
varying vec3 vFacing;
void main() {
	gl_FragColor = vec4( vInk, 1.0 );
	pc_cityNormal = vec4( normalize( vFacing ) * 0.5 + 0.5, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

const hulls = new Map<number, ShaderMaterial>();

/** The hull material for lines `widthPx` wide: one for every character. */
export function outlineMaterial(widthPx: number): ShaderMaterial {
  let m = hulls.get(widthPx);
  if (m === undefined) {
    m = new ShaderMaterial({
      name: "ink_outline",
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        cityInkWidth: { value: widthPx },
        cityInkGrow: { value: new Vector2(MIN_GROW, MAX_GROW) },
        // The height of the picture drawn to, in pixels; set as it is drawn.
        cityInkViewport: { value: 720 },
      },
      vertexColors: true,
      side: BackSide,
      fog: false,
    });
    hulls.set(widthPx, m);
  }
  return m;
}
