// The sky behind the 3D packs: Godot's ProceduralSkyMaterial, written out
// for WebGL. This file follows no GDScript file; Godot draws this sky
// itself, from the colours Pack3D gives it, and the web client has to bring
// its own. The curves and the sun's disc and halo are the ones of Godot 4's
// sky shader (scene/resources/3d/sky_material.cpp), so the same colours
// give the same sky.

import { BackSide, BoxGeometry, Color, Mesh, ShaderMaterial, Vector3 } from "three";
import { degToRad } from "./gd";
import { flatOut, skyColours } from "./lit";

const VERTEX = /* glsl */ `
varying vec3 vDirection;
void main() {
	vDirection = position;
	// Round the eye wherever it stands, and behind everything.
	vec4 at = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 );
	gl_Position = at.xyww;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 skyTop;
uniform vec3 skyHorizon;
uniform vec3 groundBottom;
uniform vec3 groundHorizon;
uniform vec3 sunDirection;
uniform vec3 sunColour;
uniform float sunSize;
uniform float sunAngleMax;
uniform float sunCurve;
uniform float skyCurve;
uniform float groundCurve;
varying vec3 vDirection;
const float HALF_PI = 1.5707963267948966;
void main() {
	vec3 eye = normalize( vDirection );
	float v_angle = acos( clamp( eye.y, -1.0, 1.0 ) );
	float c = 1.0 - v_angle / HALF_PI;
	vec3 sky = mix( skyHorizon, skyTop, clamp( 1.0 - pow( max( 1.0 - c, 0.0 ), 1.0 / skyCurve ), 0.0, 1.0 ) );
	float sun_angle = acos( clamp( dot( sunDirection, eye ), -1.0, 1.0 ) );
	if ( sun_angle < sunSize ) {
		sky = sunColour;
	} else if ( sun_angle < sunAngleMax ) {
		float c2 = ( sun_angle - sunSize ) / ( sunAngleMax - sunSize );
		sky = mix( sunColour, sky, clamp( 1.0 - pow( 1.0 - c2, 1.0 / sunCurve ), 0.0, 1.0 ) );
	}
	c = ( v_angle - HALF_PI ) / HALF_PI;
	vec3 ground = mix( groundHorizon, groundBottom, clamp( 1.0 - pow( max( 1.0 - c, 0.0 ), 1.0 / groundCurve ), 0.0, 1.0 ) );
	gl_FragColor = vec4( mix( ground, sky, step( 0.0, eye.y ) ), 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

export class Sky extends Mesh<BoxGeometry, ShaderMaterial> {
  constructor() {
    super(
      new BoxGeometry(2, 2, 2),
      new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          // The same colours every lit surface mirrors (core/lit.ts).
          skyTop: skyColours.citySkyTop,
          skyHorizon: skyColours.citySkyHorizon,
          groundBottom: skyColours.cityGroundBottom,
          groundHorizon: skyColours.cityGroundHorizon,
          sunDirection: { value: new Vector3(0, 1, 0) },
          sunColour: { value: new Color(1, 1, 1) },
          // The sun's disc, from the light's angular distance, in radians.
          sunSize: { value: degToRad(0.6) },
          sunAngleMax: { value: degToRad(30) },
          sunCurve: { value: 0.15 },
          // Godot's defaults for a ProceduralSkyMaterial.
          skyCurve: { value: 0.15 },
          groundCurve: { value: 0.02 },
        },
      }),
    );
    // Where a pack keeps its surfaces' directions, the sky faces the eye.
    flatOut(this.material, "whole");
    this.name = "Sky";
    this.frustumCulled = false;
    // After everything solid, so only the sky that shows is shaded.
    this.renderOrder = 1000;
    this.userData.noBatch = true;
    this.castShadow = false;
    this.receiveShadow = false;
  }

  get skyTop(): Color {
    return this.material.uniforms.skyTop.value as Color;
  }
  get skyHorizon(): Color {
    return this.material.uniforms.skyHorizon.value as Color;
  }
  get groundBottom(): Color {
    return this.material.uniforms.groundBottom.value as Color;
  }
  get groundHorizon(): Color {
    return this.material.uniforms.groundHorizon.value as Color;
  }
  get sunDirection(): Vector3 {
    return this.material.uniforms.sunDirection.value as Vector3;
  }
  get sunColour(): Color {
    return this.material.uniforms.sunColour.value as Color;
  }

  /** The sun's disc: the light's angular distance, in degrees (none at 0). */
  setSunSize(degrees: number): void {
    this.material.uniforms.sunSize.value = degToRad(degrees);
  }

  /** ProceduralSkyMaterial.sun_angle_max (degrees) and sun_curve. */
  setSun(angleMaxDeg: number, curve: number): void {
    this.material.uniforms.sunAngleMax.value = degToRad(angleMaxDeg);
    this.material.uniforms.sunCurve.value = curve;
  }
}
