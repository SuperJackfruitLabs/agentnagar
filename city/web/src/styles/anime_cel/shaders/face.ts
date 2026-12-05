// Follows city/godot/styles/anime_cel/shaders/face.gdshader.
//
// An anime face: one cell of the face atlas (expressions across, faces
// down), chosen per person, over the head's skin (the atlas is transparent
// where skin shows). Blinks on its own: a tenth of a second every four to
// six seconds, offset per person, so a crowd never blinks together and no
// script runs for it.
//
// The Godot shader is a whole material; here it is the client's lit
// material (core/lit.ts), toon for this style, with the atlas cell read in
// place of its picture. Godot gives each person's choices as instance
// uniforms of one material; a page has none, so each plate has a material
// of its own that shares the one program and the one atlas, and holds its
// four numbers. The inputs, under other names:
//
//   atlas                              -> the material's map
//   columns, rows, blink_column        -> cityFaceCells
//   expression, variant, blink_seed,
//   blinking (instance uniforms)       -> cityFace (x, y, z, w)
//   TIME                               -> cityFaceTime (the pack's clock)
//
// The lit styles' face (styles/lit/face.ts) is its twin, lit as the rest of
// the body is.

import { MeshStandardMaterial, Vector3, Vector4 } from "three";
import type { Texture, WebGLProgramParametersWithUniforms } from "three";
import { lit } from "../../../core/lit";

export const COLUMNS = 5.0;
export const ROWS = 4.0;
/** The atlas column that is the closed-eye blink. */
export const BLINK_COLUMN = 4.0;
export const ALPHA_SCISSOR_THRESHOLD = 0.5;

/** Seconds since the faces began to blink: Godot's TIME, moved on by the pack shown. */
export const faceClock = { value: 0 };

/** How a face blinks: its period (a base and a spread, by its seed), the seed's offset, and how long its eyes stay shut. */
export interface Blink {
  period: number;
  spread: number;
  rate: number;
  offset: number;
  shut: number;
}

export const BLINK: Blink = { period: 4.0, spread: 2.0, rate: 13.37, offset: 97.1, shut: 0.11 };

/** GLSL wants a decimal point on every float. */
function f(v: number): string {
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}

/** The shader's fragment(): the atlas cell in place of the material's picture. */
export function cellFragment(blink: Blink, rows: boolean): string {
  return /* glsl */ `
{
	float cityE = cityFace.x;
	float cityPeriod = ${f(blink.period)} + fract( cityFace.z * ${f(blink.rate)} ) * ${f(blink.spread)};
	float cityT = mod( cityFaceTime + cityFace.z * ${f(blink.offset)}, cityPeriod );
	if ( cityFace.w > 0.5 && cityE < 0.5 && cityT < ${f(blink.shut)} ) {
		cityE = cityFaceCells.z;
	}
	diffuseColor = texture2D( map, vMapUv + vec2( cityE, ${rows ? "cityFace.y" : "0.0"} ) / cityFaceCells.xy );
}
`;
}

export const CELL_PARS = /* glsl */ `
uniform vec4 cityFace;
uniform vec3 cityFaceCells;
uniform float cityFaceTime;
`;

/**
 * A face plate's material over `atlas`: toon or lit (`toon`), cut where the
 * atlas is clear. `choices` holds this plate's expression, variant, blink
 * seed and whether it blinks, and may be changed as it is drawn.
 */
export function faceMaterial(atlas: Texture | null, toon: boolean, choices: Vector4, roughness = 1.0, blink: Blink = BLINK): MeshStandardMaterial {
  const m = lit(new MeshStandardMaterial({ map: atlas, alphaTest: ALPHA_SCISSOR_THRESHOLD, roughness, metalness: 0 }), null, toon);
  // The edge of the cut is smoothed by the multisampling, where there is any.
  m.alphaToCoverage = true;
  m.name = "face";
  // The pack's own: never folded in with the kit's plain colours.
  m.userData.special = true;
  const litCompile = m.onBeforeCompile;
  const litKey = m.customProgramCacheKey;
  m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer): void => {
    litCompile.call(m, shader, renderer);
    shader.uniforms.cityFace = { value: choices };
    shader.uniforms.cityFaceCells = { value: new Vector3(COLUMNS, ROWS, BLINK_COLUMN) };
    shader.uniforms.cityFaceTime = faceClock;
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\n" + CELL_PARS).replace("#include <map_fragment>", cellFragment(blink, true));
  };
  m.customProgramCacheKey = (): string => litKey.call(m) + "|face";
  // Faded (an offline person, a rider at a portal), the plate is the same
  // face blended over what is behind it.
  m.userData.fade = (opacity: number): MeshStandardMaterial => {
    const f = faceMaterial(atlas, toon, choices, roughness, blink);
    f.alphaToCoverage = false;
    f.transparent = true;
    f.opacity = opacity;
    f.depthWrite = opacity > 0.5;
    return f;
  };
  return m;
}
