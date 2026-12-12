// Follows city/godot/styles/anime_cel/toon.gd.
//
// The anime style's shading: Godot's own toon diffuse and specular with a
// soft rim (written out in core/lit.ts), converted in place so the
// materials night lighting drives stay the same objects; inverted-hull ink
// outlines for characters; and the full-screen line pass that inks the
// city.
//
// A Godot node draws with an override or its mesh's materials; here what is
// drawn is every mesh under a node: a kit surface, the many copies of a
// tiled piece, a person's parts folded together (core/merge.ts) or the
// still world baked (core/static_batch.ts). `apply` turns each one's
// material toon wherever it is.

import { Color, Mesh, MeshStandardMaterial, SkinnedMesh, Vector2 } from "three";
import type { BufferGeometry, Material, Object3D, WebGLRenderer } from "three";
import type { Rgb } from "../../core/gd";
import { clampf, lerpf } from "../../core/gd";
import { TOON_STEP_ROUGHNESS, isToon, lit, springOf, toonPlain } from "../../core/lit";
import { mergeColoured } from "../../core/merge";
import { materialsUnder } from "../../core/nodes";
import type { Viewport } from "../viewport";
import { linesStage } from "./shaders/lines";
import { outlineMaterial } from "./shaders/outline";

/**
 * A light-to-shadow step this crisp (toon diffuse reads roughness as the
 * step's softness).
 */
export const STEP_ROUGHNESS = TOON_STEP_ROUGHNESS;
/**
 * Glass in the buildings people walk into (the workshop's and the
 * library's kit pieces) shows the rooms and the day through it, as the
 * sheets draw it; other glass (towers, houses: no rooms behind) stays
 * opaque.
 */
export const SEE_THROUGH = ["/hall_", "/lib_"];
export const GLASS_ALPHA = 0.32;

/**
 * Toon copies of materials made at runtime, which other styles share
 * (MeshBatch caches them by colour): the material -> its copy.
 */
const copies = new Map<Material, MeshStandardMaterial>();

/** Whether `m` is one of the client's lit materials (not a sprite's, a line's or the sky's). */
function shaded(m: Material): m is MeshStandardMaterial {
  return m instanceof MeshStandardMaterial;
}

/**
 * Turns every lit material under `node` (itself included) toon, once. The
 * anime kit's own materials turn in place (night lighting holds them);
 * materials made at runtime are shared with other styles, so they are
 * swapped for toon copies where this node uses them.
 */
export function apply(node: Object3D): void {
  node.traverse((n) => {
    const mesh = n as Mesh;
    if (mesh.isMesh !== true || Array.isArray(mesh.material)) {
      return;
    }
    const t = toonOf(mesh.material);
    if (t !== mesh.material) {
      mesh.material = t;
    }
    // A leaf card takes its light from its crown alone.
    if (t.userData.shadowless === true) {
      mesh.receiveShadow = false;
    }
  });
}

/**
 * The materials everything under `n` draws with (itself included), each
 * once.
 */
export function materialsOf(n: Object3D): Material[] {
  return materialsUnder(n);
}

/** `m` turned toon: itself when it is the anime kit's own, else its copy. */
export function toonOf(m: Material): Material {
  if (!shaded(m) || isToon(m)) {
    return m;
  }
  // One of the shared materials the folded draws go through: its toon twin.
  if (m.userData.plain !== undefined) {
    return toonPlain(m, STEP_ROUGHNESS);
  }
  if (typeof m.userData.file === "string") {
    toToon(m);
    return m;
  }
  let copy = copies.get(m);
  if (copy === undefined) {
    copy = m.clone();
    copy.name = m.name;
    // A copy starts as the material it was made from, the way it is lit too.
    lit(copy, springOf(m), false);
    toToon(copy);
    copies.set(m, copy);
  }
  return copy;
}

export function toToon(m: Material): void {
  if (!shaded(m) || isToon(m)) {
    return;
  }
  m.roughness = STEP_ROUGHNESS;
  lit(m, springOf(m), true);
  const file = String(m.userData.file ?? "");
  if (m.name.startsWith("glass") && SEE_THROUGH.some((p) => file.includes(p))) {
    m.transparent = true;
    m.opacity = GLASS_ALPHA;
    m.depthWrite = false;
    m.userData.special = true;
  }
  // Leaf cards (tools/styles/shared/foliage.py: alpha-scissored, named
  // <colour>_leaves): edges smoothed by the MSAA samples, and lit by their
  // crown's normals alone, since a card tipped across the sun would
  // shadow itself in stripes.
  if (m.name.endsWith("_leaves") && m.alphaTest > 0) {
    m.alphaToCoverage = true;
    m.userData.shadowless = true;
  }
  m.needsUpdate = true;
}

/** Lets go of the toon copies kept (a test starting over). */
export function resetToon(): void {
  copies.clear();
}

/** Godot's Color.from_hsv and a colour's h, s and v, on the colour as the page shows it. */
function toHsv(c: Rgb): { h: number; s: number; v: number } {
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === c.r) {
      h = (c.g - c.b) / delta;
    } else if (max === c.g) {
      h = 2 + (c.b - c.r) / delta;
    } else {
      h = 4 + (c.r - c.g) / delta;
    }
    h /= 6;
    if (h < 0) {
      h += 1;
    }
  }
  return { h, s: max > 0 ? delta / max : 0, v: max };
}

function fromHsv(h: number, s: number, v: number): Rgb {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (((i % 6) + 6) % 6) {
    case 0:
      return { r: v, g: t, b: p };
    case 1:
      return { r: q, g: v, b: p };
    case 2:
      return { r: p, g: v, b: t };
    case 3:
      return { r: p, g: q, b: v };
    case 4:
      return { r: t, g: p, b: v };
    default:
      return { r: v, g: p, b: q };
  }
}

/** The ink for a fill: much darker and cooler, never black. */
export function inkFor(fill: Rgb): Rgb {
  const c = toHsv(fill);
  const hue = c.s > 0.08 ? lerpf(c.h, 0.72, 0.35) : 0.72;
  return fromHsv(hue, clampf(c.s * 0.5 + 0.25, 0.25, 0.7), clampf(c.v * 0.3, 0.1, 0.3));
}

const hullGeometries = new Map<string, BufferGeometry>();
const size = new Vector2();

/**
 * An ink line round `surfaces` (the inked parts of one person, each drawn
 * with one colour): a hull drawn after them, in a dark, cool tone of each
 * part's own colour, added beside the first of them. `kept` names what
 * they are, so every person dressed the same shares one hull's geometry.
 * Returns the hull, or null with nothing to ink.
 */
export function outline(surfaces: readonly Mesh[], widthPx: number, kept: string): Mesh | null {
  if (surfaces.length === 0) {
    return null;
  }
  const first = surfaces[0];
  // Outlined already: the one hull stands.
  const had = first.userData.inkHull as Mesh | undefined;
  if (had !== undefined && had.parent !== null) {
    return had;
  }
  const fill = new Color();
  const signature =
    kept +
    "|" +
    surfaces
      .map((s) => {
        fill.copy((s.material as MeshStandardMaterial).color);
        return `${s.name}:${fill.getHexString()}`;
      })
      .join(",");
  let geometry = hullGeometries.get(signature);
  if (geometry === undefined) {
    geometry = mergeColoured(surfaces);
    // Each vertex carries its part's fill; the hull is drawn in its ink.
    const colours = geometry.getAttribute("color");
    const inks = new Map<string, Color>();
    const out = new Color();
    for (let k = 0; k < colours.count; k++) {
      fill.setRGB(colours.getX(k), colours.getY(k), colours.getZ(k));
      const key = fill.getHexString();
      let ink = inks.get(key);
      if (ink === undefined) {
        const shown = fill.getRGB({ r: 0, g: 0, b: 0 }, "srgb");
        const inked = inkFor(shown);
        ink = new Color().setRGB(inked.r, inked.g, inked.b, "srgb");
        inks.set(key, ink);
      }
      out.copy(ink);
      colours.setXYZ(k, out.r, out.g, out.b);
    }
    hullGeometries.set(signature, geometry);
  }
  const material = outlineMaterial(widthPx);
  let hull: Mesh;
  if ((first as SkinnedMesh).isSkinnedMesh === true) {
    const source = first as SkinnedMesh;
    const skin = new SkinnedMesh(geometry, material);
    skin.bind(source.skeleton, source.bindMatrix);
    hull = skin;
  } else {
    hull = new Mesh(geometry, material);
  }
  hull.name = "InkOutline";
  hull.userData.noBatch = true;
  hull.castShadow = false;
  hull.receiveShadow = false;
  hull.position.copy(first.position);
  hull.quaternion.copy(first.quaternion);
  hull.scale.copy(first.scale);
  // The line is as many pixels wide as the picture it is drawn to is tall.
  hull.onBeforeRender = (renderer: WebGLRenderer): void => {
    const target = renderer.getRenderTarget();
    material.uniforms.cityInkViewport.value = target !== null ? target.height : renderer.getDrawingBufferSize(size).y;
  };
  first.parent?.add(hull);
  first.userData.inkHull = hull;
  return hull;
}

/** Lets go of the hulls' geometries kept (a test starting over). */
export function resetOutlines(): void {
  hullGeometries.clear();
}

/** The viewport's full-screen line pass, made once. */
export function linePass(viewport: Viewport): NonNullable<Viewport["stage"]> {
  if (viewport.stage === null) {
    viewport.stage = linesStage();
  }
  return viewport.stage;
}
