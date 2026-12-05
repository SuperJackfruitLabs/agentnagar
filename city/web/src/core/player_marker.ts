// Follows city/godot/core/player_marker.gd.
//
// The local player's "you" marker, made for any style pack: a ring on the
// ground round the avatar's feet in 3D, and an outlined arrow over its head
// in 2D. A pack picks the colours and size that suit its art.
//
// Godot projects the ring as a decal onto whatever floor lies within a
// quarter metre of the feet. WebGL has no decals: the ring here is a flat
// disc laid 2 cm over the feet, drawn after the floor without writing
// depth, which looks the same on the flat floors and decks a walker stands
// on.

import { DataTexture, DoubleSide, Mesh, MeshStandardMaterial, PlaneGeometry, RGBAFormat, SRGBColorSpace } from "three";
import type { Object3D } from "three";
import type { Rgb } from "./gd";
import { Vec2, clampf } from "./gd";

const SIZE = 64;

/** The ring's textures, drawn once: a band near the edge, as colour with alpha, and as light. */
let ringAlbedo: DataTexture | null = null;
let ringGlow: DataTexture | null = null;

/**
 * A ring `radiusM` metres out from the feet, glowing faintly at night;
 * `alpha` is the colour's own (the reticle's ring is three quarters
 * opaque).
 */
export function ring(colour: Rgb, radiusM = 0.45, alpha = 1.0): Object3D {
  drawRing();
  const material = new MeshStandardMaterial({
    color: 0xffffff,
    map: ringAlbedo,
    emissive: 0xffffff,
    emissiveMap: ringGlow,
    emissiveIntensity: 0.6,
    transparent: true,
    opacity: alpha,
    depthWrite: false,
    roughness: 1.0,
    metalness: 0.0,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  material.color.setRGB(colour.r, colour.g, colour.b, SRGBColorSpace);
  material.emissive.setRGB(colour.r, colour.g, colour.b, SRGBColorSpace);
  const mesh = new Mesh(new PlaneGeometry(radiusM * 2.0, radiusM * 2.0), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.02;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 1;
  mesh.userData.noBatch = true;
  return mesh;
}

/** A 2D arrow: polygons in pixels round the feet, filled and outlined, as a 2D pack draws them. */
export interface Arrow {
  edge: Vec2[];
  body: Vec2[];
  outline: Rgb;
  fill: Rgb;
}

/**
 * An arrow pointing down at the head, its tip `tipY` pixels above the
 * feet, filled with `fill` and outlined in `outline`, on whole pixels.
 */
export function arrow(fill: Rgb, outline: Rgb, tipY = -28): Arrow {
  return {
    edge: [new Vec2(-5, tipY - 7), new Vec2(5, tipY - 7), new Vec2(0, tipY + 1)],
    body: [new Vec2(-3, tipY - 6), new Vec2(3, tipY - 6), new Vec2(0, tipY - 1)],
    outline,
    fill,
  };
}

function drawRing(): void {
  if (ringAlbedo !== null) {
    return;
  }
  const albedo = new Uint8Array(SIZE * SIZE * 4);
  const glow = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const r = new Vec2(x + 0.5, y + 0.5).distanceTo(new Vec2(SIZE / 2, SIZE / 2)) / (SIZE / 2);
      // A band from 0.72 to 0.96 of the radius, softened over a pixel.
      const a = clampf(Math.min(((r - 0.72) * SIZE) / 2.0, ((0.96 - r) * SIZE) / 2.0), 0.0, 1.0);
      const k = (y * SIZE + x) * 4;
      albedo.set([255, 255, 255, Math.round(a * 255)], k);
      const g = Math.round(a * 255);
      glow.set([g, g, g, 255], k);
    }
  }
  ringAlbedo = new DataTexture(albedo, SIZE, SIZE, RGBAFormat);
  ringAlbedo.needsUpdate = true;
  ringGlow = new DataTexture(glow, SIZE, SIZE, RGBAFormat);
  ringGlow.needsUpdate = true;
}

/** The ring's band at texel (x, y), 0 to 1: for tests. */
export function ringBand(x: number, y: number): number {
  drawRing();
  return ((ringAlbedo as DataTexture).image.data as Uint8Array)[(y * SIZE + x) * 4 + 3] / 255;
}
