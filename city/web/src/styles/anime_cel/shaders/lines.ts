// Follows city/godot/styles/anime_cel/shaders/lines.gdshader.
//
// The city's ink lines: one full-screen pass that draws ink where depth or
// surface direction changes sharply (silhouettes, creases), fading out with
// distance so the far city never shimmers.
//
// Godot draws it on a quad stretched over the screen, among the scene's
// see-through things, reading the depth and the surfaces' directions the
// renderer keeps. Here it is a stage of the pass that grades the picture
// (styles/viewport.ts), reading the same two from the picture the scene was
// drawn to (the toon materials write each surface's direction beside its
// colour: core/lit.ts). The inputs are the shader's own, under other names;
// one thing is added, since the pass comes after everything here: what is
// drawn over the scene whatever stands in front (a name tag, a presence
// icon) is left without ink.
//
//   depth_texture, normal_texture -> cityDepth, cityNormals
//   INV_PROJECTION_MATRIX         -> cityInkUnproject
//   VIEWPORT_SIZE, SCREEN_UV      -> citySize, vUv
//   ink ... width_px              -> cityInk, cityInkEdges (depth_edge,
//                                    normal_edge), cityInkFade (fade_begin,
//                                    fade_end), cityInkWidth

import { Color, Matrix4, Vector2, Vector4 } from "three";
import type { Camera } from "three";
import type { Stage } from "../../viewport";

/** The shader's uniforms as it declares them. */
export const INK = { r: 0.17, g: 0.15, b: 0.3, a: 0.85 };
/** A depth step this fraction of the distance is an edge. */
export const DEPTH_EDGE = 0.06;
/** Normals this far apart (1 - cosine) are a crease. */
export const NORMAL_EDGE = 0.35;
export const FADE_BEGIN = 60.0;
export const FADE_END = 140.0;
export const WIDTH_PX = 1.0;

const PARS = /* glsl */ `
uniform vec4 cityInk;
uniform vec2 cityInkEdges;
uniform vec2 cityInkFade;
uniform float cityInkWidth;
uniform mat4 cityInkUnproject;
float cityViewDepth( vec2 uv ) {
	float d = textureLod( cityDepth, uv, 0.0 ).r;
	vec4 v = cityInkUnproject * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
	return - v.z / v.w;
}
vec3 cityViewNormal( vec2 uv ) {
	return normalize( textureLod( cityNormals, uv, 0.0 ).xyz * 2.0 - 1.0 );
}
`;

const APPLY = /* glsl */ `
{
	vec2 px = cityInkWidth / citySize;
	float d0 = cityViewDepth( vUv );
	vec3 n0 = cityViewNormal( vUv );
	// What is drawn over everything (a name tag, a presence icon) marks its
	// pixels with no direction at all: no line is inked across it.
	float over = 1.0 - step( 0.25, length( textureLod( cityNormals, vUv, 0.0 ).xyz * 2.0 - 1.0 ) );
	vec2 offs[ 4 ] = vec2[]( vec2( px.x, 0.0 ), vec2( - px.x, 0.0 ), vec2( 0.0, px.y ), vec2( 0.0, - px.y ) );
	float lap = - 4.0 * d0;
	float crease = 0.0;
	for ( int k = 0; k < 4; k ++ ) {
		lap += cityViewDepth( vUv + offs[ k ] );
		crease = max( crease, 1.0 - dot( n0, cityViewNormal( vUv + offs[ k ] ) ) );
	}
	float edge = max( step( cityInkEdges.x * d0, abs( lap ) ), step( cityInkEdges.y, crease ) );
	float fade = 1.0 - smoothstep( cityInkFade.x, cityInkFade.y, d0 );
	color = mix( color, cityInk.rgb, edge * fade * cityInk.a * ( 1.0 - over ) );
}
`;

/** The line pass as a stage of the grading pass (Toon.line_pass). */
export function linesStage(): Stage {
  // `ink` is a colour as the page shows it (source_color); the picture is linear.
  const ink = new Color().setRGB(INK.r, INK.g, INK.b, "srgb");
  const unproject = new Matrix4();
  return {
    pars: PARS,
    apply: APPLY,
    reads: true,
    uniforms: {
      cityInk: { value: new Vector4(ink.r, ink.g, ink.b, INK.a) },
      cityInkEdges: { value: new Vector2(DEPTH_EDGE, NORMAL_EDGE) },
      cityInkFade: { value: new Vector2(FADE_BEGIN, FADE_END) },
      cityInkWidth: { value: WIDTH_PX },
      cityInkUnproject: { value: unproject },
    },
    update: (camera: Camera): void => {
      unproject.copy(camera.projectionMatrixInverse);
    },
  };
}
