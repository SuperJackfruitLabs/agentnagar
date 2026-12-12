// How the web client lights and grades what the packs draw, so it stands
// beside Godot's Forward+ picture. This file follows no GDScript file: it
// is the renderer difference of the design (section 2), kept in one place.
//
// - Lights carry Godot's energies. Godot shows a white surface lit head-on
//   by a light of energy 1 as white; Three.js divides a light by pi on its
//   way through the surface. `ENERGY` is that pi.
// - The tonemapper is Godot's ACES fit with its white point, and the
//   environment's contrast and saturation follow it in display space, as
//   Godot's adjustments do. Both go into Three.js's shader chunks once.
// - Aerial haze is Godot's depth fog: eased in between two depths and never
//   denser than its `density`, mixed in before the tonemapper.
// - Lamps are Godot's OmniLight3Ds. Forward+ sorts its lights into clusters
//   and shades each pixel by the few that reach it; WebGL has no clusters,
//   and forty lights looped over every pixel would cost the frame. So the
//   lamps go in a grid over the ground (LampGrid), twelve to a cell, read by
//   every lit material, with Godot's own falloff.
// - Surfaces that differ only in colour share one material and carry their
//   colours on their vertices (`plainMaterial`), so a building or a person
//   is a draw or two, not one a colour.
// - A style that shades toon (Godot's DIFFUSE_TOON and SPECULAR_TOON with a
//   rim, as styles/anime_cel/toon.gd sets them) has a toon twin of every lit
//   material: the same lights and lamps through Godot's toon steps, and the
//   surface's direction written to a second output for the ink lines.
// - The tonemapper and adjustments written into the shader chunks here are
//   Pack3D's own (ACES), for a pack drawn straight to the page. A pack with
//   a look of its own draws to a picture first and is graded there
//   (styles/viewport.ts), where these chunks leave the colour as it is.

import {
  Color,
  DataTexture,
  DoubleSide,
  FloatType,
  FrontSide,
  MeshStandardMaterial,
  NearestFilter,
  RGBAFormat,
  ShaderChunk,
  UnsignedByteType,
  Vector3,
  Vector4,
} from "three";
import type { Material, Side, WebGLProgramParametersWithUniforms } from "three";
import * as Sway from "../styles/shaders/sway";
import type { SpringConstants } from "../styles/shaders/sway";
import type { Rgb } from "./gd";

export type { SpringConstants } from "../styles/shaders/sway";

/** What a Godot light energy of one is as a Three.js intensity. */
export const ENERGY = Math.PI;

/** A Godot colour (sRGB components) as a Three.js colour (linear). */
export function colour(c: Rgb): Color {
  return new Color().setRGB(c.r, c.g, c.b, "srgb");
}

// ---- Tonemapping and adjustments ----

let lookInstalled = "";

/**
 * Puts Godot's ACES tonemapper (white point `white`) and its contrast and
 * saturation adjustments into Three.js's shader chunks. Call before any
 * material is compiled; the renderer's tone mapping must be CustomToneMapping.
 */
export function installLook(white: number, contrast: number, saturation: number): void {
  const key = `${white}|${contrast}|${saturation}`;
  if (lookInstalled === key) {
    return;
  }
  if (lookInstalled === "") {
    originals.tonemapping = ShaderChunk.tonemapping_pars_fragment;
    originals.colorspace = ShaderChunk.colorspace_fragment;
  }
  lookInstalled = key;
  const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  // Godot 4's tonemap_aces (servers/rendering/renderer_rd/shaders/effects/tonemap.glsl).
  const aces = /* glsl */ `vec3 CustomToneMapping( vec3 color ) {
	const float exposure_bias = 1.8;
	const float A = 0.0245786;
	const float B = 0.000090537;
	const float C = 0.983729;
	const float D = 0.432951;
	const float E = 0.238081;
	const mat3 rgb_to_rrt = mat3(
		vec3( 0.59719, 0.35458, 0.04823 ) * exposure_bias,
		vec3( 0.07600, 0.90834, 0.01566 ) * exposure_bias,
		vec3( 0.02840, 0.13383, 0.83777 ) * exposure_bias );
	const mat3 odt_to_rgb = mat3(
		vec3( 1.60475, -0.53108, -0.07367 ),
		vec3( -0.10208, 1.10813, -0.00605 ),
		vec3( -0.00327, -0.07276, 1.07602 ) );
	color *= toneMappingExposure;
	color = color * rgb_to_rrt;
	vec3 mapped = ( color * ( color + A ) - B ) / ( color * ( C * color + D ) + E );
	mapped = mapped * odt_to_rgb;
	float white = ${f(white)} * exposure_bias;
	float white_mapped = ( white * ( white + A ) - B ) / ( white * ( C * white + D ) + E );
	return clamp( mapped / white_mapped, 0.0, 1.0 );
}`;
  ShaderChunk.tonemapping_pars_fragment = originals.tonemapping.replace("vec3 CustomToneMapping( vec3 color ) { return color; }", aces);
  if (!ShaderChunk.tonemapping_pars_fragment.includes("exposure_bias")) {
    throw new Error("three's tonemapping chunk has changed: Godot's tonemapper could not be installed");
  }
  // Godot's apply_bcs, after the conversion to display space.
  // Only where the material itself tonemaps: drawn to a picture for a
  // pack's own look, the colour stays linear and is graded there.
  ShaderChunk.colorspace_fragment =
    originals.colorspace +
    /* glsl */ `
#if defined( TONE_MAPPING )
gl_FragColor.rgb = mix( vec3( 0.5 ), gl_FragColor.rgb, ${f(contrast)} );
gl_FragColor.rgb = mix( vec3( dot( vec3( 1.0 ), gl_FragColor.rgb ) * 0.33333 ), gl_FragColor.rgb, ${f(saturation)} );
#endif
`;
}

const originals = { tonemapping: "", colorspace: "" };

// ---- The sky, mirrored ----

/**
 * The sky's colours, as the sky itself is drawn with them (core/sky.ts) and
 * as every lit surface mirrors them. Godot's environment takes its
 * reflections from the sky: a dull surface picks up a little of its blue,
 * and glass a good deal. Godot keeps a blurred picture of the sky for it;
 * a sky of four colours can be asked directly.
 */
export const skyColours = {
  citySkyTop: { value: new Color(0.1, 0.3, 0.8) },
  citySkyHorizon: { value: new Color(0.6, 0.8, 1) },
  cityGroundBottom: { value: new Color(0.2, 0.2, 0.2) },
  cityGroundHorizon: { value: new Color(0.6, 0.8, 1) },
};

// ---- Haze ----

/** The haze every lit material mixes in: its colour, and (begin, end, density). */
export const haze = {
  cityFogColor: { value: new Color(1, 1, 1) },
  cityFogRange: { value: new Vector3(60, 320, 0) },
};

// ---- Lamps ----

/** How many lamps the grid holds, and how many may reach one cell. */
export const MAX_LAMPS = 96;
const SLOTS = 12;
const GRID = 64;

interface Lamp {
  x: number;
  y: number;
  z: number;
  range: number;
  colour: Color;
  energy: number;
}

/**
 * Godot's OmniLight3Ds for the lit materials: where each lamp is, how far
 * it reaches, its colour and energy, and a grid over the ground saying
 * which lamps reach each cell.
 */
export class LampGrid {
  private readonly lamps: Lamp[] = [];
  /** Numbers of lamps taken out, to be given again. */
  private readonly spare: number[] = [];
  private readonly data = new Float32Array(MAX_LAMPS * 2 * 4);
  private readonly cells = new Uint8Array(GRID * SLOTS * GRID);
  private readonly dataTexture: DataTexture;
  private readonly cellTexture: DataTexture;
  private cellSize = 4;
  private originX = 0;
  private originZ = 0;
  private dirty = true;

  constructor() {
    this.dataTexture = new DataTexture(this.data, MAX_LAMPS, 2, RGBAFormat, FloatType);
    this.cellTexture = new DataTexture(this.cells, (GRID * SLOTS) / 4, GRID, RGBAFormat, UnsignedByteType);
    for (const t of [this.dataTexture, this.cellTexture]) {
      t.minFilter = NearestFilter;
      t.magFilter = NearestFilter;
      t.generateMipmaps = false;
    }
    lamps.cityLampData.value = this.dataTexture;
    lamps.cityLampCells.value = this.cellTexture;
  }

  /** Lays the grid over the square of ground centred on (x, z), `side` metres across. */
  frame(x: number, z: number, side: number): void {
    this.cellSize = side / GRID;
    this.originX = x - side / 2;
    this.originZ = z - side / 2;
    this.dirty = true;
  }

  clear(): void {
    this.lamps.length = 0;
    this.spare.length = 0;
    this.dirty = true;
  }

  /** Adds a lamp, dark until given an energy; returns its number. */
  add(position: Vector3, range: number, c: Color): number {
    const lamp = { x: position.x, y: position.y, z: position.z, range, colour: c.clone(), energy: 0 };
    this.dirty = true;
    const again = this.spare.pop();
    if (again !== undefined) {
      this.lamps[again] = lamp;
      return again;
    }
    if (this.lamps.length >= MAX_LAMPS) {
      console.warn("lamps: more than the grid holds; the rest stay dark");
      return -1;
    }
    this.lamps.push(lamp);
    return this.lamps.length - 1;
  }

  /** How many lamps there are (those taken out left out). */
  get count(): number {
    return this.lamps.length - this.spare.length;
  }

  energyOf(index: number): number {
    return this.lamps[index]?.energy ?? 0;
  }

  /** A lamp's energy, as Godot's light_energy (0 is dark, and costs nothing). */
  setEnergy(index: number, energy: number): void {
    const lamp = this.lamps[index];
    if (lamp !== undefined && lamp.energy !== energy) {
      lamp.energy = energy;
      this.dirty = true;
    }
  }

  /** A lamp's colour (linear). */
  setColour(index: number, c: Color): void {
    const lamp = this.lamps[index];
    if (lamp !== undefined && !lamp.colour.equals(c)) {
      lamp.colour.copy(c);
      this.dirty = true;
    }
  }

  /** How far a lamp reaches, in metres (Godot's omni_range). */
  setRange(index: number, range: number): void {
    const lamp = this.lamps[index];
    if (lamp !== undefined && lamp.range !== range) {
      lamp.range = range;
      this.dirty = true;
    }
  }

  rangeOf(index: number): number {
    return this.lamps[index]?.range ?? 0;
  }

  move(index: number, x: number, y: number, z: number): void {
    const lamp = this.lamps[index];
    if (lamp !== undefined && (lamp.x !== x || lamp.y !== y || lamp.z !== z)) {
      lamp.x = x;
      lamp.y = y;
      lamp.z = z;
      this.dirty = true;
    }
  }

  /** Takes a lamp out (a tram that left); its number is given to the next one added. */
  remove(index: number): void {
    if (index >= 0 && index < this.lamps.length && !this.spare.includes(index)) {
      this.setEnergy(index, 0);
      this.spare.push(index);
    }
  }

  /** Writes the lamps and the cells they reach to their textures, when anything changed. */
  update(): void {
    if (!this.dirty) {
      return;
    }
    this.dirty = false;
    this.cells.fill(255);
    const filled = new Uint8Array(GRID * GRID);
    for (let k = 0; k < this.lamps.length; k++) {
      const lamp = this.lamps[k];
      const e = lamp.energy * ENERGY;
      this.data.set([lamp.x, lamp.y, lamp.z, lamp.range], k * 4);
      this.data.set([lamp.colour.r * e, lamp.colour.g * e, lamp.colour.b * e, 0], (MAX_LAMPS + k) * 4);
      if (lamp.energy <= 0) {
        continue;
      }
      const i0 = Math.max(0, Math.floor((lamp.x - lamp.range - this.originX) / this.cellSize));
      const i1 = Math.min(GRID - 1, Math.floor((lamp.x + lamp.range - this.originX) / this.cellSize));
      const j0 = Math.max(0, Math.floor((lamp.z - lamp.range - this.originZ) / this.cellSize));
      const j1 = Math.min(GRID - 1, Math.floor((lamp.z + lamp.range - this.originZ) / this.cellSize));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          // The cell's nearest point to the lamp must lie within its reach.
          const nx = Math.min(Math.max(lamp.x, this.originX + i * this.cellSize), this.originX + (i + 1) * this.cellSize);
          const nz = Math.min(Math.max(lamp.z, this.originZ + j * this.cellSize), this.originZ + (j + 1) * this.cellSize);
          if ((nx - lamp.x) ** 2 + (nz - lamp.z) ** 2 > lamp.range * lamp.range) {
            continue;
          }
          const n = filled[j * GRID + i];
          if (n < SLOTS) {
            this.cells[(j * GRID + i) * SLOTS + n] = k;
            filled[j * GRID + i] = n + 1;
          }
        }
      }
    }
    lamps.cityLampFrame.value.set(this.originX, this.originZ, 1 / this.cellSize, GRID);
    this.dataTexture.needsUpdate = true;
    this.cellTexture.needsUpdate = true;
  }

  dispose(): void {
    this.dataTexture.dispose();
    this.cellTexture.dispose();
  }
}

/** The lamps' textures and frame, as every lit material reads them. */
export const lamps = {
  cityLampData: { value: null as DataTexture | null },
  cityLampCells: { value: null as DataTexture | null },
  cityLampFrame: { value: new Vector4(0, 0, 1, GRID) },
};

// ---- Plants that sway ----

/** The sway shader's clock and the style's `sway` block, shared by every swaying material. */
export const sway = {
  citySwayNow: { value: 0 },
  citySwayStiffness: { value: 1 },
  citySwayTint: { value: new Color(1, 1, 1) },
  citySwayTintShare: { value: 0 },
};

// ---- The lit material ----

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D cityLampData;
uniform sampler2D cityLampCells;
uniform vec4 cityLampFrame;
uniform vec3 cityFogColor;
uniform vec3 cityFogRange;
uniform vec3 citySkyTop;
uniform vec3 citySkyHorizon;
uniform vec3 cityGroundBottom;
uniform vec3 cityGroundHorizon;
`;

// What a surface mirrors of the sky: the sky's own colour the way the
// mirrored ray goes (its curves as core/sky.ts draws them), spread wider
// the rougher the surface, through Three.js's own measure of how much a
// surface of this roughness mirrors.
const FRAGMENT_SKY = /* glsl */ `
{
	vec3 cityMirror = reflect( - geometryViewDir, geometryNormal ) * mat3( viewMatrix );
	float citySpread = max( material.roughness * material.roughness, 0.02 );
	float cityUp = clamp( cityMirror.y + citySpread * 0.5, 0.0, 1.0 );
	vec3 cityAbove = mix( citySkyHorizon, citySkyTop, clamp( 1.0 - pow( 1.0 - cityUp, 1.0 / 0.15 ), 0.0, 1.0 ) );
	float cityDown = clamp( - cityMirror.y + citySpread * 0.5, 0.0, 1.0 );
	vec3 cityBelow = mix( cityGroundHorizon, cityGroundBottom, clamp( 1.0 - pow( 1.0 - cityDown, 1.0 / 0.02 ), 0.0, 1.0 ) );
	vec3 cityMirrored = mix( cityBelow, cityAbove, smoothstep( - citySpread, citySpread, cityMirror.y ) );
	// Godot dims what a surface mirrors where the ambient light is dim (its
	// specular occlusion: eight times the ambient light's luminance, no more
	// than one), and less so the more of a mirror the surface is.
	float cityDim = min( dot( ambientLightColor * RECIPROCAL_PI, vec3( 0.3, 0.59, 0.11 ) ) * 8.0, 1.0 );
	cityDim = max( min( ( 1.0 - roughnessFactor ) * metalnessFactor * cityDim * 10.0, 1.0 ), cityDim );
	reflectedLight.indirectSpecular += cityMirrored * CITY_MIRRORS * cityDim;
}
`;

// How much of the sky a surface mirrors. Lit as usual, Three.js's own
// measure for its roughness; shaded toon, Godot's simpler rule (its
// scene shader, under DIFFUSE_TOON): only metal mirrors, in its own colour.
const MIRRORS_LIT = "EnvironmentBRDF( geometryNormal, geometryViewDir, material.specularColor, material.specularF90, material.roughness )";
const MIRRORS_TOON = "( metalnessFactor * diffuseColor.rgb )";

// Godot's get_omni_attenuation with a decay of one, and its lights laid
// through Three.js's own surface model.
const FRAGMENT_LAMPS = /* glsl */ `
{
	vec3 cityWorld = cameraPosition + geometryPosition * mat3( viewMatrix );
	vec2 cityCell = ( cityWorld.xz - cityLampFrame.xy ) * cityLampFrame.z;
	if ( cityCell.x >= 0.0 && cityCell.y >= 0.0 && cityCell.x < cityLampFrame.w && cityCell.y < cityLampFrame.w ) {
		ivec2 cityAt = ivec2( cityCell );
		for ( int citySlot = 0; citySlot < ${SLOTS}; citySlot ++ ) {
			vec4 cityIds = texelFetch( cityLampCells, ivec2( cityAt.x * ${SLOTS / 4} + citySlot / 4, cityAt.y ), 0 ) * 255.0;
			int cityId = int( cityIds[ citySlot % 4 ] + 0.5 );
			if ( cityId >= ${MAX_LAMPS} ) break;
			vec4 cityPlace = texelFetch( cityLampData, ivec2( cityId, 0 ), 0 );
			vec3 cityTo = cityPlace.xyz - cityWorld;
			float cityDistance = length( cityTo );
			if ( cityDistance < cityPlace.w ) {
				float cityFall = cityDistance / cityPlace.w;
				cityFall *= cityFall;
				cityFall *= cityFall;
				cityFall = max( 1.0 - cityFall, 0.0 );
				cityFall *= cityFall;
				IncidentLight cityLight;
				cityLight.color = texelFetch( cityLampData, ivec2( cityId, 1 ), 0 ).rgb * cityFall / max( cityDistance, 0.0001 );
				cityLight.direction = normalize( mat3( viewMatrix ) * cityTo );
				cityLight.visible = true;
				RE_Direct( cityLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
			}
		}
	}
}
`;

const FRAGMENT_FOG = /* glsl */ `
gl_FragColor.rgb = mix( gl_FragColor.rgb, cityFogColor, smoothstep( cityFogRange.x, cityFogRange.y, length( vViewPosition ) ) * cityFogRange.z );
`;

// ---- Toon ----

/**
 * Godot's toon shading as the anime style sets it (Toon.to_toon): how soft
 * the light-to-shadow step is (toon diffuse reads roughness as the step's
 * softness), and the rim.
 */
export const TOON_STEP_ROUGHNESS = 0.32;
export const TOON_RIM = 0.25;
export const TOON_RIM_TINT = 0.6;

// The surface's direction, for a pass that inks creases (the anime style's
// lines): written beside the colour where the picture drawn to keeps it,
// and dropped where it does not.
const NORMAL_OUT_PARS = /* glsl */ `
layout( location = 1 ) out highp vec4 pc_cityNormal;
`;

// Godot's light_compute with DIFFUSE_TOON and SPECULAR_TOON
// (scene_forward_lights_inc.glsl): the diffuse step eased over the
// roughness either side of the terminator, and the highlight as a soft
// blob written to the diffuse light, so it takes the surface's colour.
// Three.js hands a light's colour over already multiplied by pi and by
// its shadow, as Godot's light_color times attenuation is; and the
// surface's colour less what its metal takes is `diffuseContribution`.
const TOON_PARS = /* glsl */ `
void RE_Direct_CityToon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float cityNdotL = dot( geometryNormal, directLight.direction );
	float cityStep = smoothstep( - roughness, max( roughness, 0.01 ), cityNdotL ) * RECIPROCAL_PI;
	vec3 cityR = normalize( - reflect( directLight.direction, geometryNormal ) );
	float cityMid = 1.0 - roughness;
	cityMid *= cityMid;
	float cityBlob = smoothstep( cityMid - roughness * 0.5, cityMid + roughness * 0.5, dot( cityR, geometryViewDir ) ) * cityMid;
	reflectedLight.directDiffuse += directLight.color * ( cityStep + cityBlob ) * material.diffuseContribution;
}
#undef RE_Direct
#define RE_Direct RE_Direct_CityToon
`;

// Godot's rim (LIGHT_RIM_USED): the sun's own colour, whatever shadow the
// surface lies in, at grazing angles.
const TOON_RIM_FRAGMENT = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{
	float cityRim = pow( max( 1e-4, 1.0 - max( dot( geometryNormal, geometryViewDir ), 1e-4 ) ), max( 0.0, ( 1.0 - roughness ) * 16.0 ) );
	reflectedLight.directDiffuse += cityRim * ${TOON_RIM} * mix( vec3( 1.0 ), diffuseColor.rgb, ${TOON_RIM_TINT} ) * directionalLights[ 0 ].color * material.diffuseContribution;
}
#endif
`;

/**
 * Makes `m` one of the client's lit materials: lit by the lamps, hazed
 * with distance, and, given `spring`, swaying as sway.gdshader does (its
 * mesh then carries `instanceCustom` and `swayWeight`). With `toon` it is
 * shaded as Godot's toon modes shade (see the file's comment), and writes
 * the surface's direction for the ink lines.
 */
export function lit<T extends MeshStandardMaterial>(m: T, spring: SpringConstants | null = null, toon = false): T {
  m.fog = false;
  springs.set(m, spring);
  m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms): void => {
    Object.assign(shader.uniforms, lamps, haze, skyColours);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + FRAGMENT_PARS)
      .replace("#include <lights_fragment_begin>", "#include <lights_fragment_begin>\n" + FRAGMENT_LAMPS + (toon ? TOON_RIM_FRAGMENT : "") + FRAGMENT_SKY.replace("CITY_MIRRORS", toon ? MIRRORS_TOON : MIRRORS_LIT))
      .replace("#include <tonemapping_fragment>", FRAGMENT_FOG + "\n#include <tonemapping_fragment>");
    if (toon) {
      // What is blended over the picture leaves the directions under it be.
      const whole = m.transparent ? "0.0" : "1.0";
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\n" + NORMAL_OUT_PARS)
        .replace("#include <lights_physical_pars_fragment>", "#include <lights_physical_pars_fragment>\n" + TOON_PARS)
        .replace("#include <tonemapping_fragment>", `pc_cityNormal = vec4( normalize( normal ) * 0.5 + 0.5, ${whole} );\n#include <tonemapping_fragment>`);
    }
    if (spring !== null) {
      Object.assign(shader.uniforms, sway);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\n" + Sway.vertexPars(spring))
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n" + Sway.VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\n" + Sway.FRAGMENT_PARS)
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + Sway.FRAGMENT);
    }
  };
  m.customProgramCacheKey = (): string => "city-lit" + (spring !== null ? "-sway" : "") + (toon ? (m.transparent ? "-toon-over" : "-toon") : "");
  m.userData.lit = spring !== null ? "sway" : "plain";
  m.userData.toon = toon;
  return m;
}

const springs = new WeakMap<Material, SpringConstants | null>();

/** The spring `m` sways with (see `lit`), or null. */
export function springOf(m: Material): SpringConstants | null {
  return springs.get(m) ?? null;
}

/** Whether `m` is shaded toon (see `lit`). */
export function isToon(m: Material): boolean {
  return m.userData.toon === true;
}

/**
 * Gives a material that is not lit here (a sprite, a line, the sky) the
 * second output the toon materials write: a picture that keeps the
 * surfaces' directions is then never left with one unwritten. By `mode`
 * the output is left as it is under what is drawn ("under": rain, light
 * added over the picture), set as facing the eye ("whole": the sky), or
 * marked as something no line is to be inked over ("over": a name tag, a
 * presence icon, as far as it covers what is behind it).
 */
export function flatOut<T extends Material>(m: T, mode: "under" | "whole" | "over" = "under"): T {
  const before = m.onBeforeCompile;
  const out = mode === "whole" ? "vec4( 0.5, 0.5, 1.0, 1.0 )" : mode === "over" ? "vec4( 0.5, 0.5, 0.5, gl_FragColor.a )" : "vec4( 0.5, 0.5, 1.0, 0.0 )";
  m.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer): void => {
    before.call(m, shader, renderer);
    const at = shader.fragmentShader.lastIndexOf("}");
    shader.fragmentShader = shader.fragmentShader.slice(0, at).replace("void main()", NORMAL_OUT_PARS + "void main()") + `\tpc_cityNormal = ${out};\n}` + shader.fragmentShader.slice(at + 1);
  };
  const key = m.customProgramCacheKey;
  m.customProgramCacheKey = (): string => key.call(m) + "|flat-" + mode;
  return m;
}

/** A lit standard material of one colour (linear), as a kit's would be. */
export function standard(c: Color, roughness: number, metalness = 0, side: Side = FrontSide): MeshStandardMaterial {
  return lit(new MeshStandardMaterial({ color: c, roughness, metalness, side }));
}

/**
 * Whether `m` differs from its neighbours only in colour, so its surfaces
 * may be drawn through a shared material with their colour on their
 * vertices: opaque, unlit by itself, untextured, and not one a pack lights
 * or fades by hand (those carry `userData.special`).
 */
export function isPlain(m: Material): boolean {
  if (!(m instanceof MeshStandardMaterial) || m.userData.special === true) {
    return false;
  }
  return !m.transparent && m.opacity >= 1 && m.map === null && m.emissive.r + m.emissive.g + m.emissive.b === 0;
}

const plains = new Map<string, MeshStandardMaterial>();

/** What tells one shared plain material from another. */
export function plainKey(m: MeshStandardMaterial): string {
  return `${m.roughness.toFixed(2)}|${m.metalness.toFixed(2)}|${m.side === DoubleSide ? 2 : m.side}${isToon(m) ? "|toon" : ""}`;
}

/**
 * The shared material drawing every plain surface of this roughness, metal
 * and side by its vertex colours; `variant` keeps apart those drawn another
 * way ("sway", or a fade's opacity), and `toon` those shaded toon.
 */
export function plainMaterial(roughness: number, metalness: number, side: Side, variant = "", spring: SpringConstants | null = null, toon = false): MeshStandardMaterial {
  const key = `${roughness.toFixed(2)}|${metalness.toFixed(2)}|${side}|${variant}${toon ? "|toon" : ""}`;
  let m = plains.get(key);
  if (m === undefined) {
    m = lit(new MeshStandardMaterial({ vertexColors: true, roughness, metalness, side }), spring, toon);
    m.name = "plain " + key;
    m.userData.plain = { roughness, metalness, side, variant, spring };
    plains.set(key, m);
  }
  return m;
}

/** The plain material standing in for kit material `m`. */
export function plainFor(m: MeshStandardMaterial, variant = "", spring: SpringConstants | null = null): MeshStandardMaterial {
  return plainMaterial(m.roughness, m.metalness, m.side, variant, spring, isToon(m));
}

/**
 * The toon twin of shared plain material `m` (one `plainMaterial` made),
 * stepped as `roughness` says; `m` itself when it is no plain material or
 * is toon already.
 */
export function toonPlain(m: MeshStandardMaterial, roughness: number): MeshStandardMaterial {
  const p = m.userData.plain as { metalness: number; side: Side; variant: string; spring: SpringConstants | null } | undefined;
  if (p === undefined || isToon(m)) {
    return m;
  }
  return plainMaterial(roughness, p.metalness, p.side, p.variant, p.spring, true);
}

/**
 * A copy of `m` drawn `opacity` opaque (Godot's GeometryInstance3D
 * transparency is 1 less this), blended over what is behind it.
 */
export function faded(m: MeshStandardMaterial, opacity: number): MeshStandardMaterial {
  const copy = m.clone();
  lit(copy, null, isToon(m));
  copy.transparent = true;
  copy.opacity = opacity;
  copy.depthWrite = opacity > 0.5;
  copy.userData.special = true;
  return copy;
}

/** Lets go of the shared materials (a test starting over). */
export function resetLit(): void {
  plains.clear();
}
