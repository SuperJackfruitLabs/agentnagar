// What Godot's Environment and Viewport do to a 3D pack's picture once it
// is drawn, for the packs that set a look of their own: multisampling,
// FXAA, glow, the tonemapper and the adjustments. This file follows no
// GDScript file: Godot has all of this in its renderer, set by properties
// (Pack3D._environment, each style's look.gd, on_shown); a page has to do
// it itself. The properties keep Godot's names, so a look reads as it does
// in the GDScript, and the arithmetic is Godot 4's own (its tonemap.glsl
// and blur_raster.glsl), so the same numbers give the same picture.
//
// A pack that keeps Pack3D's look is drawn straight to the page, tonemapped
// in its materials (core/lit.ts). A pack with its own gives its Viewport
// to the scene it is shown in (`attach`): the scene is then drawn to a
// picture of its own, in linear light and with the style's multisampling,
// and that picture is graded onto the page in one pass. A style may ink the
// picture on its way (the anime style's lines, which read how far each
// pixel is and which way its surface faces).
//
// Not done here: ambient occlusion and screen-space reflections (each
// style's notes say what that costs the picture).

import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NearestFilter,
  NoBlending,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector4,
  WebGLRenderTarget,
} from "three";
import type { Camera, IUniform, Object3D, Texture, WebGLRenderer } from "three";

export const TONE_MAPPER_LINEAR = 0;
export const TONE_MAPPER_REINHARDT = 1;
export const TONE_MAPPER_FILMIC = 2;
export const TONE_MAPPER_ACES = 3;

export const GLOW_BLEND_MODE_ADDITIVE = 0;
export const GLOW_BLEND_MODE_SCREEN = 1;
export const GLOW_BLEND_MODE_SOFTLIGHT = 2;

/**
 * Godot's Environment, as far as the packs set it: the values
 * Pack3D._environment gives it, which a style's look then tunes. Ambient
 * occlusion and screen-space reflections are kept as set and not drawn.
 */
export class Environment {
  tonemap_mode = TONE_MAPPER_ACES;
  tonemap_exposure = 0.95;
  tonemap_white = 6.0;
  ssao_enabled = true;
  ssao_radius = 1.4;
  ssao_intensity = 1.8;
  ssao_power = 1.4;
  ssil_enabled = false;
  ssr_enabled = false;
  ssr_max_steps = 64;
  ssr_fade_in = 0.15;
  ssr_fade_out = 2.0;
  ssr_depth_tolerance = 0.2;
  glow_enabled = true;
  glow_intensity = 0.55;
  glow_strength = 1.0;
  glow_bloom = 0.06;
  glow_hdr_threshold = 1.1;
  /** Godot's defaults: how far above the threshold glow comes in whole, and its cap. */
  glow_hdr_scale = 2.0;
  glow_hdr_luminance_cap = 12.0;
  glow_blend_mode = GLOW_BLEND_MODE_SOFTLIGHT;
  adjustment_enabled = true;
  adjustment_brightness = 1.0;
  adjustment_contrast = 1.05;
  adjustment_saturation = 1.12;
}

/** A style's own stage of the grading pass: it may change `color` (linear, before the exposure) at `vUv`. */
export interface Stage {
  /** Declarations: its uniforms and functions. */
  pars: string;
  /** Statements run on `color`. */
  apply: string;
  uniforms: Record<string, IUniform>;
  /** Whether it reads the depth (`cityDepth`) and the surfaces' directions (`cityNormals`). */
  reads: boolean;
  /** Called before each frame is graded, with the camera it was drawn from. */
  update?: (camera: Camera, size: Vector2) => void;
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = position.xy * 0.5 + 0.5;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

// Godot's tonemappers (tonemap.glsl), white point and all.
const TONEMAP = /* glsl */ `
vec3 cityFilmic( vec3 color, float white ) {
	const float exposure_bias = 2.0;
	const float A = 0.22 * exposure_bias * exposure_bias;
	const float B = 0.30 * exposure_bias;
	const float C = 0.10;
	const float D = 0.20;
	const float E = 0.01;
	const float F = 0.30;
	vec3 mapped = ( ( color * ( A * color + C * B ) + D * E ) / ( color * ( A * color + B ) + D * F ) ) - E / F;
	float whiteMapped = ( ( white * ( A * white + C * B ) + D * E ) / ( white * ( A * white + B ) + D * F ) ) - E / F;
	return mapped / whiteMapped;
}
vec3 cityAces( vec3 color, float white ) {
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
	color = color * rgb_to_rrt;
	vec3 mapped = ( color * ( color + A ) - B ) / ( color * ( C * color + D ) + E );
	mapped = mapped * odt_to_rgb;
	white *= exposure_bias;
	float whiteMapped = ( white * ( white + A ) - B ) / ( white * ( C * white + D ) + E );
	return mapped / whiteMapped;
}
vec3 cityReinhard( vec3 color, float white ) {
	return ( white * color + color ) / ( color * white + white );
}
vec3 cityTonemap( vec3 color ) {
	color = max( color, vec3( 0.0 ) );
	if ( cityTone.x > 2.5 ) {
		color = cityAces( color, cityTone.z );
	} else if ( cityTone.x > 1.5 ) {
		color = cityFilmic( color, cityTone.z );
	} else if ( cityTone.x > 0.5 ) {
		color = cityReinhard( color, cityTone.z );
	}
	return clamp( color, 0.0, 1.0 );
}
vec3 cityToDisplay( vec3 color ) {
	return mix( pow( color, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), color * 12.92, vec3( lessThanEqual( color, vec3( 0.0031308 ) ) ) );
}
`;

// Godot's do_fxaa, on the linear picture before it is tonemapped.
const FXAA = /* glsl */ `
vec3 cityFxaa( vec3 color, vec2 uv ) {
	const float FXAA_REDUCE_MIN = ( 1.0 / 128.0 );
	const float FXAA_REDUCE_MUL = ( 1.0 / 8.0 );
	const float FXAA_SPAN_MAX = 8.0;
	float exposure = cityTone.y;
	vec3 rgbNW = textureLod( cityScene, uv + vec2( -0.5, -0.5 ) * cityPixel, 0.0 ).xyz * exposure;
	vec3 rgbNE = textureLod( cityScene, uv + vec2( 0.5, -0.5 ) * cityPixel, 0.0 ).xyz * exposure;
	vec3 rgbSW = textureLod( cityScene, uv + vec2( -0.5, 0.5 ) * cityPixel, 0.0 ).xyz * exposure;
	vec3 rgbSE = textureLod( cityScene, uv + vec2( 0.5, 0.5 ) * cityPixel, 0.0 ).xyz * exposure;
	vec3 rgbM = color * exposure;
	vec3 luma = vec3( 0.299, 0.587, 0.114 );
	float lumaNW = dot( rgbNW, luma );
	float lumaNE = dot( rgbNE, luma );
	float lumaSW = dot( rgbSW, luma );
	float lumaSE = dot( rgbSE, luma );
	float lumaM = dot( rgbM, luma );
	float lumaMin = min( lumaM, min( min( lumaNW, lumaNE ), min( lumaSW, lumaSE ) ) );
	float lumaMax = max( lumaM, max( max( lumaNW, lumaNE ), max( lumaSW, lumaSE ) ) );
	vec2 dir;
	dir.x = - ( ( lumaNW + lumaNE ) - ( lumaSW + lumaSE ) );
	dir.y = ( ( lumaNW + lumaSW ) - ( lumaNE + lumaSE ) );
	float dirReduce = max( ( lumaNW + lumaNE + lumaSW + lumaSE ) * ( 0.25 * FXAA_REDUCE_MUL ), FXAA_REDUCE_MIN );
	float rcpDirMin = 1.0 / ( min( abs( dir.x ), abs( dir.y ) ) + dirReduce );
	dir = min( vec2( FXAA_SPAN_MAX ), max( vec2( - FXAA_SPAN_MAX ), dir * rcpDirMin ) ) * cityPixel;
	vec3 rgbA = 0.5 * exposure * ( textureLod( cityScene, uv + dir * ( 1.0 / 3.0 - 0.5 ), 0.0 ).xyz + textureLod( cityScene, uv + dir * ( 2.0 / 3.0 - 0.5 ), 0.0 ).xyz );
	vec3 rgbB = rgbA * 0.5 + 0.25 * exposure * ( textureLod( cityScene, uv + dir * - 0.5, 0.0 ).xyz + textureLod( cityScene, uv + dir * 0.5, 0.0 ).xyz );
	float lumaB = dot( rgbB, luma );
	if ( ( lumaB < lumaMin ) || ( lumaB > lumaMax ) ) {
		return rgbA / max( exposure, 1e-4 );
	}
	return rgbB / max( exposure, 1e-4 );
}
`;

/**
 * The grading pass: Godot's tonemap.glsl in its order. The picture, FXAA
 * where the style has it, the style's own stage, the exposure, the
 * tonemapper, display colours, then the glow laid on in the style's blend
 * mode and the adjustments.
 */
function gradeFragment(stage: Stage | null, fxaa: boolean): string {
  return /* glsl */ `
uniform sampler2D cityScene;
uniform sampler2D cityGlowNear;
uniform sampler2D cityGlowFar;
uniform sampler2D cityDepth;
uniform sampler2D cityNormals;
uniform vec2 cityPixel;
uniform vec2 citySize;
// The tonemapper, the exposure and the white point.
uniform vec3 cityTone;
// Whether there is glow, its intensity and its blend mode.
uniform vec3 cityGlow;
// Brightness, contrast and saturation.
uniform vec3 cityAdjust;
varying vec2 vUv;
${TONEMAP}
${fxaa ? FXAA : ""}
${stage?.pars ?? ""}
void main() {
	vec3 color = textureLod( cityScene, vUv, 0.0 ).rgb;
	${fxaa ? "color = cityFxaa( color, vUv );" : ""}
	${stage?.apply ?? ""}
	// Brightness is applied to linear light, contrast and saturation to the
	// colour as it is shown (Godot's own order).
	color = cityToDisplay( cityTonemap( color * cityTone.y ) * cityAdjust.x );
	if ( cityGlow.x > 0.5 ) {
		// Two levels of the glow, gathered.
		vec3 glow = ( textureLod( cityGlowNear, vUv, 0.0 ).rgb + textureLod( cityGlowFar, vUv, 0.0 ).rgb ) * cityGlow.y;
		glow = cityToDisplay( cityTonemap( glow ) );
		if ( cityGlow.z < 0.5 ) {
			color += glow;
		} else if ( cityGlow.z < 1.5 ) {
			color = max( ( color + glow ) - ( color * glow ), vec3( 0.0 ) );
		} else {
			glow = glow * 0.5 + 0.5;
			color = mix(
				mix( color + ( 2.0 * glow - 1.0 ) * ( sqrt( color ) - color ), color + ( 2.0 * glow - 1.0 ) * ( 4.0 * color * ( 4.0 * color + 1.0 ) * ( color - 1.0 ) + 7.0 * color ), vec3( lessThanEqual( color, vec3( 0.25 ) ) ) ),
				color - ( 1.0 - 2.0 * glow ) * color * ( 1.0 - color ),
				vec3( lessThanEqual( glow, vec3( 0.5 ) ) ) );
		}
	}
	color = mix( vec3( 0.5 ), color, cityAdjust.y );
	color = mix( vec3( dot( vec3( 1.0 ), color ) * 0.33333 ), color, cityAdjust.z );
	gl_FragColor = vec4( clamp( color, 0.0, 1.0 ), 1.0 );
}
`;
}

// The glow's first step: what is brighter than the threshold, eased in
// over the scale above it, and a share of everything (`bloom`), halved in
// size.
//
// The picture is taken no brighter than white here. Left as it is drawn, a
// lit window (two and a half times white) would flood its surroundings,
// and the Godot client's own captures show no such thing: a lit window at
// night keeps its mullions crisp, and what glow there is is the bloom's
// share alone. Taking the picture as it is shown gives those captures;
// what Godot's desktop renderer does to come to the same was not read
// (see each style's notes).
const BRIGHT = /* glsl */ `
uniform sampler2D citySource;
// The exposure, the threshold, the scale above it, and the bloom.
uniform vec4 cityBright;
uniform float cityCap;
varying vec2 vUv;
void main() {
	vec3 color = min( textureLod( citySource, vUv, 0.0 ).rgb * cityBright.x, vec3( 1.0 ) );
	float luminance = max( color.r, max( color.g, color.b ) );
	float feedback = max( smoothstep( cityBright.y, cityBright.y + cityBright.z, luminance ), cityBright.w );
	gl_FragColor = vec4( min( color * feedback, vec3( cityCap ) ), 1.0 );
}
`;

// Godot's two glow kernels: seven taps across, reading the larger picture
// at half steps, then five down; each scaled by the glow's strength.
const BLUR = /* glsl */ `
uniform sampler2D citySource;
// One pixel of the picture written to, and the glow's strength.
uniform vec3 cityStep;
uniform float cityAcross;
varying vec2 vUv;
void main() {
	vec3 color;
	if ( cityAcross > 0.5 ) {
		vec2 pix = vec2( cityStep.x * 0.5, 0.0 );
		color = textureLod( citySource, vUv, 0.0 ).rgb * 0.174938;
		color += textureLod( citySource, vUv + pix, 0.0 ).rgb * 0.165569;
		color += textureLod( citySource, vUv + pix * 2.0, 0.0 ).rgb * 0.140367;
		color += textureLod( citySource, vUv + pix * 3.0, 0.0 ).rgb * 0.106595;
		color += textureLod( citySource, vUv - pix, 0.0 ).rgb * 0.165569;
		color += textureLod( citySource, vUv - pix * 2.0, 0.0 ).rgb * 0.140367;
		color += textureLod( citySource, vUv - pix * 3.0, 0.0 ).rgb * 0.106595;
	} else {
		vec2 pix = vec2( 0.0, cityStep.y );
		color = textureLod( citySource, vUv, 0.0 ).rgb * 0.288713;
		color += textureLod( citySource, vUv + pix, 0.0 ).rgb * 0.233062;
		color += textureLod( citySource, vUv + pix * 2.0, 0.0 ).rgb * 0.122581;
		color += textureLod( citySource, vUv - pix, 0.0 ).rgb * 0.233062;
		color += textureLod( citySource, vUv - pix * 2.0, 0.0 ).rgb * 0.122581;
	}
	gl_FragColor = vec4( color * cityStep.z, 1.0 );
}
`;

/**
 * How many levels the glow is blurred down through, and the two the grading
 * pass gathers. Godot's Environment names its third and fifth (an eighth
 * and a thirty-second of the picture); the Godot client's captures show
 * glow far tighter than those would lay it (a soft edge on what is lit, no
 * veil over the dark beside it), so the two finest are gathered here.
 */
const GLOW_LEVELS = 2;
const GLOW_NEAR = 0;
const GLOW_FAR = 1;

function pass(fragmentShader: string, uniforms: Record<string, IUniform>): ShaderMaterial {
  return new ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false, fog: false });
}

// A scene's hooks as the renderer calls them (the renderer, the scene, the
// camera, and before a frame the picture being drawn to).
type Hook = (renderer: WebGLRenderer, scene: Scene, camera: Camera, renderTarget: WebGLRenderTarget | null) => void;
type AfterHook = (renderer: WebGLRenderer, scene: Scene, camera: Camera) => void;
interface Hooked {
  onBeforeRender: Hook;
  onAfterRender: AfterHook;
}

export class Viewport {
  readonly environment: Environment;
  /** Viewport.msaa_3d, in samples a pixel (0, 2 or 4). */
  msaa = 0;
  /** Viewport.screen_space_aa: FXAA on or off. */
  fxaa = false;
  /** The style's own stage of the grading pass (its ink), or null. */
  stage: Stage | null = null;

  private scene: Scene | null = null;
  private before: Hook | null = null;
  private after: AfterHook | null = null;
  private target: WebGLRenderTarget | null = null;
  private targetKey = "";
  private glow: { across: WebGLRenderTarget; level: WebGLRenderTarget }[] = [];
  private drawing = false;
  private grading = false;
  private grade: ShaderMaterial | null = null;
  private gradeKey = "";
  private readonly bright = pass(BRIGHT, { citySource: { value: null }, cityBright: { value: new Vector4() }, cityCap: { value: 12 } });
  private readonly blur = pass(BLUR, { citySource: { value: null }, cityStep: { value: new Vector4() }, cityAcross: { value: 0 } });
  private readonly quad: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly passScene = new Scene();
  private readonly passCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly size = new Vector2();
  /** How many pictures were graded (a test, or a tool, may ask). */
  frames = 0;

  constructor(environment: Environment) {
    this.environment = environment;
    const g = new BufferGeometry();
    // One triangle over the whole picture.
    g.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new Mesh(g, this.bright);
    this.quad.frustumCulled = false;
    this.passScene.add(this.quad);
  }

  /** Whether this viewport is the one its scene is drawn through. */
  get attached(): boolean {
    return this.scene !== null;
  }

  /**
   * Has the scene `node` stands in drawn through this viewport from now
   * on. Without a scene above it (a pack built and not shown on a page)
   * nothing changes.
   */
  attach(node: Object3D): void {
    let top: Object3D | null = node;
    while (top !== null && (top as Scene).isScene !== true) {
      top = top.parent;
    }
    if (top === null || this.scene === top) {
      return;
    }
    this.detach();
    this.scene = top as Scene;
    const scene = top as unknown as Hooked;
    this.before = scene.onBeforeRender;
    this.after = scene.onAfterRender;
    scene.onBeforeRender = (renderer, s, camera, renderTarget): void => {
      this.before?.call(scene, renderer, s, camera, renderTarget);
      // A picture someone else asked for (a map of the district) is theirs.
      if (renderTarget !== null || this.grading) {
        return;
      }
      this.begin(renderer);
    };
    scene.onAfterRender = (renderer, s, camera): void => {
      if (this.drawing) {
        this.drawing = false;
        this.end(renderer, camera);
      }
      this.after?.call(scene, renderer, s, camera);
    };
  }

  /** Gives the scene back as it was, and lets go of the pictures. */
  detach(): void {
    if (this.scene !== null) {
      const scene = this.scene as unknown as Hooked;
      scene.onBeforeRender = this.before as Hook;
      scene.onAfterRender = this.after as AfterHook;
    }
    this.scene = null;
    this.before = null;
    this.after = null;
    this.release();
  }

  private release(): void {
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.target = null;
    this.targetKey = "";
    for (const level of this.glow) {
      level.across.dispose();
      level.level.dispose();
    }
    this.glow = [];
  }

  dispose(): void {
    this.detach();
    this.grade?.dispose();
    this.bright.dispose();
    this.blur.dispose();
    this.quad.geometry.dispose();
  }

  /** The picture the scene is drawn to, made anew when its size or the style's sampling changes. */
  private begin(renderer: WebGLRenderer): void {
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(this.size.x));
    const h = Math.max(1, Math.floor(this.size.y));
    const reads = this.stage?.reads === true;
    const key = `${w}x${h}|${this.msaa}|${reads}`;
    if (this.targetKey !== key) {
      this.release();
      this.targetKey = key;
      const target = new WebGLRenderTarget(w, h, {
        count: reads ? 2 : 1,
        samples: this.msaa,
        type: HalfFloatType,
        format: RGBAFormat,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        wrapS: ClampToEdgeWrapping,
        wrapT: ClampToEdgeWrapping,
        generateMipmaps: false,
        depthBuffer: true,
        stencilBuffer: false,
        resolveDepthBuffer: reads,
      });
      if (reads) {
        // The surfaces' directions need no more than a byte a part.
        const normals = target.textures[1];
        normals.type = UnsignedByteType;
        normals.minFilter = NearestFilter;
        normals.magFilter = NearestFilter;
        const depth = new DepthTexture(w, h, UnsignedIntType);
        depth.minFilter = NearestFilter;
        depth.magFilter = NearestFilter;
        target.depthTexture = depth;
      }
      this.target = target;
      let gw = w;
      let gh = h;
      for (let k = 0; k < GLOW_LEVELS; k++) {
        gw = Math.max(1, gw >> 1);
        gh = Math.max(1, gh >> 1);
        const make = (): WebGLRenderTarget =>
          new WebGLRenderTarget(gw, gh, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false });
        this.glow.push({ across: make(), level: make() });
      }
    }
    this.drawing = true;
    renderer.setRenderTarget(this.target);
  }

  private draw(renderer: WebGLRenderer, material: ShaderMaterial, to: WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.passScene, this.passCamera);
  }

  /** Grades the picture just drawn onto the page. */
  private end(renderer: WebGLRenderer, camera: Camera): void {
    const target = this.target;
    if (target === null) {
      renderer.setRenderTarget(null);
      return;
    }
    const env = this.environment;
    this.grading = true;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    // Nothing glows where nothing is over the threshold and there is no bloom.
    const glowing = env.glow_enabled && (env.glow_bloom > 0.0 || env.glow_hdr_threshold < 1.0);
    if (glowing) {
      const bright = this.bright.uniforms;
      bright.citySource.value = target.textures[0];
      (bright.cityBright.value as Vector4).set(env.tonemap_exposure, env.glow_hdr_threshold, env.glow_hdr_scale, env.glow_bloom);
      bright.cityCap.value = env.glow_hdr_luminance_cap;
      let source: Texture | null = null;
      for (let k = 0; k < this.glow.length; k++) {
        const level = this.glow[k];
        const step = this.blur.uniforms.cityStep.value as Vector4;
        if (k === 0) {
          // The first level takes what glows, halved; then it is blurred like the rest.
          this.draw(renderer, this.bright, level.level);
          source = level.level.texture;
          step.set(1 / level.level.width, 1 / level.level.height, env.glow_strength, 0);
          this.blur.uniforms.citySource.value = source;
          this.blur.uniforms.cityAcross.value = 1;
          this.draw(renderer, this.blur, level.across);
        } else {
          // Across, reading the level above (twice the size), then down.
          step.set(1 / level.level.width, 1 / level.level.height, env.glow_strength, 0);
          this.blur.uniforms.citySource.value = source;
          this.blur.uniforms.cityAcross.value = 1;
          this.draw(renderer, this.blur, level.across);
        }
        this.blur.uniforms.citySource.value = level.across.texture;
        this.blur.uniforms.cityAcross.value = 0;
        this.draw(renderer, this.blur, level.level);
        source = level.level.texture;
      }
    }
    const gradeKey = `${this.fxaa}|${this.stage === null ? "" : this.stage.pars.length + this.stage.apply}`;
    if (this.grade === null || this.gradeKey !== gradeKey) {
      this.grade?.dispose();
      this.gradeKey = gradeKey;
      this.grade = pass(gradeFragment(this.stage, this.fxaa), {
        cityScene: { value: null },
        cityGlowNear: { value: null },
        cityGlowFar: { value: null },
        cityDepth: { value: null },
        cityNormals: { value: null },
        cityPixel: { value: new Vector2() },
        citySize: { value: new Vector2() },
        cityTone: { value: new Vector4() },
        cityGlow: { value: new Vector4() },
        cityAdjust: { value: new Vector4() },
        ...(this.stage?.uniforms ?? {}),
      });
    }
    const u = this.grade.uniforms;
    u.cityScene.value = target.textures[0];
    u.cityGlowNear.value = glowing ? this.glow[GLOW_NEAR].level.texture : null;
    u.cityGlowFar.value = glowing ? this.glow[GLOW_FAR].level.texture : null;
    u.cityDepth.value = target.depthTexture;
    u.cityNormals.value = target.textures.length > 1 ? target.textures[1] : null;
    (u.cityPixel.value as Vector2).set(1 / target.width, 1 / target.height);
    (u.citySize.value as Vector2).set(target.width, target.height);
    (u.cityTone.value as Vector4).set(env.tonemap_mode, env.tonemap_exposure, env.tonemap_white, 0);
    (u.cityGlow.value as Vector4).set(glowing ? 1 : 0, env.glow_intensity, env.glow_blend_mode, 0);
    if (env.adjustment_enabled) {
      (u.cityAdjust.value as Vector4).set(env.adjustment_brightness, env.adjustment_contrast, env.adjustment_saturation, 0);
    } else {
      (u.cityAdjust.value as Vector4).set(1, 1, 1, 0);
    }
    this.stage?.update?.(camera, this.size.set(target.width, target.height));
    this.draw(renderer, this.grade, null);
    renderer.autoClear = autoClear;
    this.grading = false;
    this.frames += 1;
  }
}
