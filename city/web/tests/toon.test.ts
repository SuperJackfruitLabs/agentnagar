// Follows city/godot/tests/test_toon.gd.
//
// The anime style's toon materials, outlines and line pass: every material
// under a node turns toon once, keeping its identity (so night glow still
// reaches glass), characters get an inverted-hull outline, and a viewport
// gets the full-screen line pass.
//
// Godot's toon material is a BaseMaterial3D with its diffuse and specular
// modes set to toon and a rim; here it is a lit material shaded toon
// (`isToon`, core/lit.ts), whose program has Godot's toon light and rim
// written in. Godot's hull is a next pass of the material it outlines; here
// it is a mesh of its own beside the surfaces it outlines, each vertex in
// its surface's ink. Godot's line pass rides a camera; here it is a stage
// of the viewport the pack is drawn through (styles/viewport.ts).

import { BackSide, BoxGeometry, Color, Group, InstancedMesh, Mesh, MeshStandardMaterial, ShaderLib, ShaderMaterial, SphereGeometry } from "three";
import type { Material, Object3D } from "three";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { colourHtml, isEqualApprox } from "../src/core/gd";
import { colour, isToon } from "../src/core/lit";
import { Motion } from "../src/core/motion";
import { markMeshNode } from "../src/core/nodes";
import { SceneModel } from "../src/core/scene_model";
import { linesStage } from "../src/styles/anime_cel/shaders/lines";
import { outlineMaterial } from "../src/styles/anime_cel/shaders/outline";
import * as Toon from "../src/styles/anime_cel/toon";
import type { Pack3D } from "../src/styles/pack_3d";
import { Environment, Viewport } from "../src/styles/viewport";
import { assetsOf, districtManifest, hostWith } from "./suite";

/**
 * A mesh with a material of its own, a mesh painted over (Godot's
 * material_override) under it, and a multimesh: a group of the instanced
 * meshes it is drawn as (KitTown.tiles).
 */
function tree(): Group {
  const root = new Group();
  const surface = new MeshStandardMaterial();
  surface.name = "glass_a";
  const a = markMeshNode(new Mesh(new BoxGeometry(), surface));
  root.add(a);
  const b = markMeshNode(new Mesh(new SphereGeometry(), new MeshStandardMaterial()));
  b.userData.override = true;
  a.add(b);
  const mm = new Group();
  mm.userData.multimesh = true;
  mm.add(new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 1));
  root.add(mm);
  return root;
}

/** The material of every mesh under `root` (itself included), in the scene's order. */
function allMaterials(root: Object3D): Material[] {
  const out: Material[] = [];
  root.traverse((n) => {
    const mesh = n as Mesh;
    if (mesh.isMesh === true) {
      out.push(...(Array.isArray(mesh.material) ? mesh.material : [mesh.material]));
    }
  });
  return out;
}

/**
 * The fragment program a lit material is compiled to, as far as the
 * material itself writes it: the standard shader's source after the
 * material's own onBeforeCompile (no WebGL is needed to read it).
 */
function fragmentOf(m: Material): string {
  const shader = { uniforms: {} as Dict, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader };
  (m.onBeforeCompile as unknown as (s: typeof shader, renderer: null) => void)(shader, null);
  return shader.fragmentShader;
}

describe("toon", () => {
  test("every material turns toon and runtime materials are copied", () => {
    const root = tree();
    const before = allMaterials(root);
    expect(before.length, "three materials to convert").toBe(3);
    Toon.apply(root);
    const after = allMaterials(root);
    expect(after.length, "three materials still").toBe(3);
    for (let k = 0; k < after.length; k++) {
      expect(after[k] !== before[k], `runtime material ${k} is copied, not changed`).toBe(true);
      expect(isToon(before[k]), "the original stays as other styles use it").toBe(false);
      expect(isToon(after[k]), "toon diffuse").toBe(true);
      // Godot's SPECULAR_TOON and rim_enabled: the toon light (its step and
      // its highlight) and the rim, in the material's program.
      const program = fragmentOf(after[k]);
      expect(program.includes("RE_Direct_CityToon"), "toon specular").toBe(true);
      expect(program.includes("cityRim"), "a rim light").toBe(true);
      expect(fragmentOf(before[k]).includes("RE_Direct_CityToon"), "and the original's program has neither").toBe(false);
      expect(after[k].userData.toon, "marked converted").toBe(true);
    }
    const first = after[0] as MeshStandardMaterial;
    const rough = first.roughness;
    expect(rough, "the step is as crisp as the style sets it").toBe(Toon.STEP_ROUGHNESS);
    first.roughness = 0.99;
    Toon.apply(root);
    expect(allMaterials(root)[0] === first && isEqualApprox(first.roughness, 0.99), "a second pass leaves converted materials alone").toBe(true);
    first.roughness = rough;
  });

  test("the anime kits own materials turn in place", async () => {
    const assets = assetsOf("anime_cel");
    await assets.preload(["assets/hall_window_wall.glb"]);
    const model = assets.scene("assets/hall_window_wall.glb");
    expect(model !== null, "the kit piece is read").toBe(true);
    if (model === null) {
      return;
    }
    const before = allMaterials(model);
    Toon.apply(model);
    const after = allMaterials(model);
    expect(before.length > 0, "the kit piece has materials").toBe(true);
    expect(after.length, "as many materials after").toBe(before.length);
    for (let k = 0; k < after.length; k++) {
      expect(after[k] === before[k], `kit material ${k} keeps its identity (night glow holds it)`).toBe(true);
      expect(isToon(after[k]), "and turns toon").toBe(true);
    }
  });

  test("an outline is an inverted hull in ink", () => {
    const holder = new Group();
    const mi = markMeshNode(new Mesh(new SphereGeometry(), new MeshStandardMaterial({ color: colour(colourHtml("#2F63C8")) })));
    mi.userData.override = true;
    holder.add(mi);
    const hull = Toon.outline([mi], 1.5, "a sphere");
    expect(hull !== null && hull.parent === holder && hull.material instanceof ShaderMaterial, "a hull pass follows the surface").toBe(true);
    if (hull === null) {
      return;
    }
    const material = hull.material as ShaderMaterial;
    expect(material === outlineMaterial(1.5), "the outline shader").toBe(true);
    expect(material.side, "drawn inside out: its back faces only").toBe(BackSide);
    // The ink is each vertex's colour (linear, as the picture is drawn);
    // Godot's test reads it as the page shows it.
    const inks = hull.geometry.getAttribute("color");
    expect(inks.count, "the hull is the surface's own vertices").toBe(mi.geometry.getAttribute("position").count);
    const ink = new Color(inks.getX(0), inks.getY(0), inks.getZ(0)).getRGB({ r: 0, g: 0, b: 0 }, "srgb");
    const v = Math.max(ink.r, ink.g, ink.b);
    const text = `(${ink.r.toFixed(3)}, ${ink.g.toFixed(3)}, ${ink.b.toFixed(3)})`;
    expect(v < 0.5 && ink.b > ink.r, `ink is a dark, cool tone of the fill, never black: ${text}`).toBe(true);
    expect(v > 0.05, "not pure black").toBe(true);
    const want = Toon.inkFor(colourHtml("#2F63C8"));
    for (let k = 0; k < inks.count; k++) {
      const c = new Color(inks.getX(k), inks.getY(k), inks.getZ(k)).getRGB({ r: 0, g: 0, b: 0 }, "srgb");
      if (Math.abs(c.r - want.r) > 1e-3 || Math.abs(c.g - want.g) > 1e-3 || Math.abs(c.b - want.b) > 1e-3) {
        expect.fail(`vertex ${k} is not in the fill's ink: (${c.r}, ${c.g}, ${c.b})`);
      }
    }
    expect(material.uniforms.cityInkWidth.value, "its width").toBe(1.5);
    Toon.outline([mi], 1.5, "a sphere");
    expect(holder.children.filter((c) => c.name === "InkOutline").length, "outlining twice adds one hull").toBe(1);
  });

  // Godot hangs the pass on a camera; here it is the viewport's.
  test("a camera gets one line pass", () => {
    const viewport = new Viewport(new Environment());
    const pass = Toon.linePass(viewport);
    expect(viewport.stage === pass, "the pass rides the viewport").toBe(true);
    const lines = linesStage();
    expect(pass.pars === lines.pars && pass.apply === lines.apply && pass.reads, "the lines shader").toBe(true);
    expect(Toon.linePass(viewport) === pass, "asking again gives the same pass").toBe(true);
  });

  test("pack 3d offers a style hook the existing styles leave alone", async () => {
    const h = await hostWith(["lowpoly_tropical"]);
    expect(h.activate("lowpoly_tropical", JSON.parse(districtManifest()), new SceneModel(), new Motion(), 0.0), "builds").toBe(true);
    const pack = h.pack as Pack3D;
    expect(typeof (pack as unknown as { styleNode?: unknown }).styleNode, "the hook exists").toBe("function");
    let anyToon = false;
    for (const m of allMaterials(pack.world as Object3D)) {
      if (m instanceof MeshStandardMaterial && isToon(m)) {
        anyToon = true;
      }
    }
    expect(anyToon, "the low-poly style is untouched").toBe(false);
  });
});
