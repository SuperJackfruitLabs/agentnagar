// Follows city/godot/styles/shaders/sway.gdshader.
//
// Plants that sway (interactions spec section 2), shared by the 3D styles:
// a soft kind's clump (an instance of a multimesh) bent by the push
// SoftContacts writes into its custom data, and sprung back from the moment
// of contact.
//
// The Godot shader is a whole material standing in for the clump's kit
// material. Here it is three pieces of GLSL laid into the client's own lit
// material (core/lit.ts), which already carries the kit's look: the same
// inputs under other names.
//
//   INSTANCE_CUSTOM          -> the instance attribute `instanceCustom`
//   UV2.x (the bend weight)  -> the vertex attribute `swayWeight`
//   now, stiffness, tint     -> citySwayNow, citySwayStiffness, citySwayTint
//   attack_s ... spring_fade -> written into the shader as constants, from
//                               SoftContacts' own (they never change)
//
// `citySwayTintShare` is 1 where the style gives a tint and 0 where it
// gives none: the Godot material then tints a bent blade with its own
// colour, which changes nothing.

/** A tip pushed right over leans LEAN / stiffness metres a metre of its height. */
export const LEAN = 0.8;
/** How much of the tint a blade bent right over shows. */
export const TINT_SHARE = 0.35;

/** SoftContacts' ease-in and spring (SoftContacts.spring: the same curve, the same constants). */
export interface SpringConstants {
  attack: number;
  hold: number;
  end: number;
  decay: number;
  rate: number;
  fade: number;
}

/** What the vertex shader declares: the inputs, and `spring`. */
export function vertexPars(c: SpringConstants): string {
  // GLSL wants a decimal point on every float.
  const g = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  const k = { attack: g(c.attack), hold: g(c.hold), end: g(c.end), decay: g(c.decay), rate: g(c.rate), fade: g(c.fade) };
  return /* glsl */ `
attribute vec4 instanceCustom;
attribute float swayWeight;
uniform float citySwayNow;
uniform float citySwayStiffness;
varying float vCityBent;
float citySpring( float age, float start ) {
	if ( age < 0.0 || age >= ${k.end} ) {
		return 0.0;
	}
	if ( age < ${k.attack} ) {
		return mix( start, 1.0, age / ${k.attack} );
	}
	if ( age < ${k.attack} + ${k.hold} ) {
		return 1.0;
	}
	float back = age - ${k.attack} - ${k.hold};
	return exp( - ${k.decay} * back ) * cos( ${k.rate} * back ) * ( 1.0 - smoothstep( ${k.fade}, ${k.end}, age ) );
}
`;
}

/**
 * The shader's vertex(): `transformed` is the vertex in the clump's own
 * frame, as VERTEX is.
 *
 * instanceCustom: the push in the clump's own frame (x, z; its direction
 * times its strength), the lean its ease-in starts from, and when it came
 * (SoftContacts' clock). swayWeight: how freely this part of the clump
 * bends, 0 at its root to 1 at its tip; lower down a blade bends less, so
 * it curves.
 */
export const VERTEX = /* glsl */ `
{
	float cityLean = citySpring( citySwayNow - instanceCustom.w, instanceCustom.z ) * ${LEAN} / max( citySwayStiffness, 0.05 );
	float cityHeight = max( transformed.y, 0.0 );
	float cityPush = length( instanceCustom.xy );
	transformed.xz += instanceCustom.xy * cityLean * swayWeight * cityHeight;
	transformed.y -= abs( cityLean ) * cityPush * swayWeight * swayWeight * cityHeight * 0.35;
	vCityBent = abs( cityLean ) * cityPush * swayWeight;
}
`;

export const FRAGMENT_PARS = /* glsl */ `
uniform vec3 citySwayTint;
uniform float citySwayTintShare;
varying float vCityBent;
`;

/** The shader's fragment(): a bent blade shows the tint as its side catches the light. */
export const FRAGMENT = /* glsl */ `
diffuseColor.rgb = mix( diffuseColor.rgb, citySwayTint, clamp( vCityBent * ${TINT_SHARE} / ${LEAN}, 0.0, ${TINT_SHARE} ) * citySwayTintShare );
`;
