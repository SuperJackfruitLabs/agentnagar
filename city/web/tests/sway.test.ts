// Follows city/godot/tests/test_sway.gd.
//
// Plants that sway (interactions spec section 2): a soft shape's clumps
// part as people pass. SoftContacts finds, for the people within 15 m of
// the camera, the clumps their body circle overlaps, and writes a bend
// impulse (direction and strength) into each clump's instance data, which
// the sway shader springs back within a second.
//
// Godot runs these for each of its 3D styles, and names one of them
// (lowpoly_tropical, anime_cel, solarpunk) where one will do. Here the
// tests that take every 3D style take the same five, and a test Godot runs
// in one style runs in that style and in voxel, where phase W1 ran it. The
// pixel-art pack's rustle frames come with that pack and are not ported.

import { InstancedBufferAttribute, ShaderLib } from "three";
import type { InstancedMesh, Material, MeshStandardMaterial, Object3D } from "three";
import { describe, expect, test, vi } from "vitest";
import * as CityGeometry from "../src/core/city_geometry";
import type { Dict } from "../src/core/gd";
import { Rect2, Vec2, closestPointToSegment, colourHtml, roundi } from "../src/core/gd";
import { colour, isPlain, isToon, sway as swayUniforms } from "../src/core/lit";
import { surfacesOf } from "../src/core/nodes";
import {
  ATTACK_S,
  BODY_RADIUS_M,
  CLOCK_WRAP_S,
  HOLD_S,
  REACH_M,
  SETTLE_S,
  SPRING,
  SPRING_DECAY,
  SPRING_END_S,
  SPRING_FADE_S,
  SPRING_RATE,
  SoftContacts,
} from "../src/core/soft_contacts";
import type { KitTown } from "../src/styles/kit_town";
import { isMultimesh } from "../src/styles/kit_town";
import { vertexPars } from "../src/styles/shaders/sway";
import { driver, packOf } from "./suite";

// Each test here boots a client for every style it takes, one after
// another: more time than a test is given by default, on a busy machine.
vi.setConfig({ testTimeout: 180_000 });

const STYLES = ["lowpoly_tropical", "anime_cel", "solarpunk", "neon_noir", "voxel"];
const MEADOW = "placement:park-meadow-2";
const FRAME_S = 1.0 / 60.0;
/** A walker's pace, metres a second (StylePack.WALK_CM_S). */
const WALK_M_S = 1.25;

type Shown = Awaited<ReturnType<typeof packOf>>;

/**
 * The client as main.gd boots it with --crowd=0 --as=none --style=`style`:
 * the district's own people, no crowd and no player, shown by that style's
 * pack. The page's Main needs a canvas, so the world, the model and the
 * host are wired here as it wires them.
 */
async function booted(style: string): Promise<Shown & { soft: SoftContacts }> {
  const shown = await packOf(style);
  const { d } = await driver(false, 0);
  d.projected.length = 0;
  d.projected.push((p) => shown.host.applyChanges(shown.model.apply(p), shown.motion));
  d.project();
  expect(shown.host.soft, `booted: the host has the ${style} pack's soft ground`).not.toBeNull();
  return { ...shown, soft: shown.host.soft as SoftContacts };
}

function lotOf(layout: Dict, id: string): Rect2 {
  for (const p of CityGeometry.placements(layout)) {
    if (p.id === id) {
      return CityGeometry.lot(p);
    }
  }
  return new Rect2();
}

/**
 * Walks one body from `from` to `to` (metres) at a walker's pace, the
 * camera at `centre`, one frame at a time; returns, per clump, the most it
 * was bent on the way (in 32 bits, as Godot's PackedFloat32Array keeps it).
 */
function walk(soft: SoftContacts, centre: Vec2, from: Vec2, to: Vec2): Float32Array {
  const most = new Float32Array(soft.instanceCount());
  const bodies = [from];
  const steps = Math.ceil(from.distanceTo(to) / (WALK_M_S * FRAME_S));
  for (let k = 0; k < steps + 1; k++) {
    bodies[0] = from.lerp(to, k / steps);
    soft.update(centre, bodies, 1, FRAME_S);
    for (let i = 0; i < soft.instanceCount(); i++) {
      most[i] = Math.max(most[i], soft.bendOf(i));
    }
  }
  return most;
}

/** Lets `seconds` pass with nobody near. */
function idle(soft: SoftContacts, seconds: number): void {
  for (let k = 0; k < roundi(seconds / FRAME_S); k++) {
    soft.update(new Vec2(), [], 0, FRAME_S);
  }
}

/** The distance from `p` to the segment from `a` to `b`. */
function offPath(p: Vec2, a: Vec2, b: Vec2): number {
  return p.distanceTo(closestPointToSegment(p, a, b));
}

/** The multimeshes under `root` (Godot's find_children of MultiMeshInstance3D). */
function multimeshes(root: Object3D): Object3D[] {
  const out: Object3D[] = [];
  root.traverse((n) => {
    if (isMultimesh(n)) {
      out.push(n);
    }
  });
  return out;
}

/**
 * The program a lit material is compiled to, as far as the material itself
 * writes it: the standard shader's source and uniforms after the material's
 * own onBeforeCompile (no WebGL is needed to read it).
 */
function program(m: Material): { uniforms: Dict; vertexShader: string; fragmentShader: string } {
  const shader = { uniforms: {} as Dict, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader };
  (m.onBeforeCompile as unknown as (s: typeof shader, renderer: null) => void)(shader, null);
  return shader;
}

/** Custom data as Godot holds it, a Color of 32-bit floats, for comparing two of them. */
function sameCustom(a: readonly number[], b: readonly number[]): boolean {
  return a.every((v, k) => Math.fround(v) === Math.fround(b[k]));
}

describe("sway", () => {
  test("a walker through a meadow parts the grass and it settles within a second", async () => {
    for (const style of STYLES) {
      const { soft, layout } = await booted(style);
      expect(soft.instanceCount() > 0, `${style}: the meadows' clumps are soft`).toBe(true);
      const lot = lotOf(layout, MEADOW);
      // From outside the meadow to its middle, where the walker stops.
      const from = new Vec2(lot.center().x, lot.position.y - 1.0);
      const to = lot.center();
      const most = walk(soft, lot.center(), from, to);
      let near = 0;
      let far = 0;
      for (let i = 0; i < soft.instanceCount(); i++) {
        const at = soft.instancePoint(i);
        const off = offPath(at, from, to);
        if (off < 0.15) {
          near += 1;
          expect(most[i] > 0.5, `${style}: the clump at (${at.x}, ${at.y}), on the walker's path, bent (${most[i].toFixed(2)})`).toBe(true);
        } else if (off > 1.0) {
          far += 1;
          expect(most[i], `${style}: the clump at (${at.x}, ${at.y}), a metre off the path, stays still`).toBe(0);
        }
      }
      expect(near > 5 && far > 5, `${style}: clumps on and off the path (${near}, ${far})`).toBe(true);
      // The walker goes (out of view): half a second on, the grass is still
      // swinging; a second on, all of it stands still again.
      idle(soft, 0.5);
      let moving = 0;
      for (let i = 0; i < soft.instanceCount(); i++) {
        if (soft.bendOf(i) !== 0.0) {
          moving += 1;
        }
      }
      expect(moving > 0, `${style}: the grass springs back rather than snapping (${moving} still moving)`).toBe(true);
      idle(soft, 0.5);
      for (let i = 0; i < soft.instanceCount(); i++) {
        expect(soft.bendOf(i), `${style}: clump ${i} settled within a second`).toBe(0);
      }
    }
  });

  // Godot: in lowpoly_tropical.
  test("a clump bends away from whoever brushes it", async () => {
    for (const style of ["lowpoly_tropical", "voxel"]) {
      const { soft, layout } = await booted(style);
      const lot = lotOf(layout, MEADOW);
      const body = lot.center();
      // Past the push's ease-in.
      for (let k = 0; k < 6; k++) {
        soft.update(body, [body], 1, FRAME_S);
      }
      let touched = 0;
      for (let i = 0; i < soft.instanceCount(); i++) {
        const at = soft.instancePoint(i);
        if (soft.bendOf(i) <= 0.0) {
          continue;
        }
        touched += 1;
        expect(soft.pushDirection(i).dot(at.sub(body)) > 0.0, `${style}: the clump at (${at.x}, ${at.y}) leans away from the body`).toBe(true);
        expect(at.distanceTo(body) < BODY_RADIUS_M + soft.reachOf(i) + 1e-3, `${style}: only clumps the body circle overlaps`).toBe(true);
      }
      expect(touched > 2, `${style}: a body stood in the grass touches the clumps round it (${touched})`).toBe(true);
    }
  });

  // Godot: in anime_cel.
  test("clumps beyond 15 m of the camera are untouched", async () => {
    for (const style of ["anime_cel", "voxel"]) {
      const { soft, layout } = await booted(style);
      const near = lotOf(layout, "placement:park-meadow-1");
      const beyond = lotOf(layout, "placement:park-meadow-3");
      // The camera west of the park: the first meadow within 15 m, the third
      // beyond it.
      const centre = new Vec2(near.center().x - 7.0, near.center().y);
      expect(centre.distanceTo(near.center()) < REACH_M - 1.0, "the first meadow is within reach").toBe(true);
      expect(centre.distanceTo(beyond.position) > REACH_M + 1.0, "the third is beyond it").toBe(true);
      const bodies = [near.center(), beyond.center()];
      for (let k = 0; k < 10; k++) {
        soft.update(centre, bodies, 2, FRAME_S);
      }
      let bentNear = 0;
      for (let i = 0; i < soft.instanceCount(); i++) {
        const at = soft.instancePoint(i);
        if (beyond.hasPoint(at)) {
          expect(soft.bendOf(i), `${style}: the clump at (${at.x}, ${at.y}), beyond 15 m, is untouched`).toBe(0);
        } else if (near.hasPoint(at) && soft.bendOf(i) > 0.0) {
          bentNear += 1;
        }
      }
      expect(bentNear > 0, `${style}: the walker within reach parts the grass`).toBe(true);
    }
  });

  // Each 3D style's meadow clumps carry per-instance data for the push, and
  // draw with the sway shader standing in for their kit material: the same
  // colour, with the style's stiffness and tint. Only soft kinds'
  // multimeshes carry the data.
  //
  // In Godot the sway shader is a material of its own, with the kit's
  // colour, stiffness and tint as its parameters. Here it is laid into the
  // client's lit material: a meadow's plain surfaces are drawn as one mesh
  // through the shared plain material's swaying twin, the kit's colours
  // (and its own vertex colours, where the kit paints by vertex) on its
  // vertices; a surface a pack lights by hand is drawn through a swaying
  // twin of its own material; the push is in the instance attribute
  // `instanceCustom`, and the stiffness and tint in the uniforms every
  // swaying material reads. Godot's last check is that the shader shades
  // toon where the kit's material does: in the anime style, whose pack
  // turns its kit's materials toon (Toon.apply), and in no other. Here the
  // anime pack turns toon what it draws, which a clump's kit material is
  // not, so the check is of the swaying material, toon in that style alone.
  test("meadow clumps draw with the sway shader", async () => {
    for (const style of STYLES) {
      const { pack } = await booted(style);
      const block: Dict = pack.style.sway ?? {};
      expect("stiffness" in block && "tint" in block, `${style}: style.json has a sway block`).toBe(true);
      const all = multimeshes(pack.world as Object3D);
      const chunks = all.filter((n) => n.name.includes("Meadow"));
      expect(chunks.length > 0, `${style}: meadow chunks`).toBe(true);
      const toon = style === "anime_cel";
      for (const n of chunks) {
        const custom = n.userData.custom as InstancedBufferAttribute | undefined;
        expect(n.userData.customData === true && custom instanceof InstancedBufferAttribute, `${style}: a meadow's clumps carry their push`).toBe(true);
        expect(custom?.count, `${style}: a push for each clump`).toBe(n.userData.instanceCount);
        // The kit's own surfaces, which the swaying meshes stand in for: the
        // plain ones folded into the first mesh, then one mesh for each other.
        const kit = surfacesOf((pack.town as KitTown).meshOf(String(n.userData.piece)));
        const plain = kit.filter((surface) => isPlain(surface.material as Material));
        const lit = kit.filter((surface) => !isPlain(surface.material as Material));
        const meshes = n.children as InstancedMesh[];
        expect(meshes.length > 0, `${style}: the chunk is drawn`).toBe(true);
        expect(meshes.length, `${style}: every surface of the kit's clump sways`).toBe((plain.length > 0 ? 1 : 0) + lit.length);
        for (let s = 0; s < meshes.length; s++) {
          const m = meshes[s].material as MeshStandardMaterial;
          const drawn = program(m);
          expect(m.userData.lit === "sway" && drawn.vertexShader.includes("instanceCustom"), `${style}: surface ${s} draws with the sway shader`).toBe(true);
          expect(meshes[s].geometry.getAttribute("instanceCustom") === custom, `${style}: surface ${s} reads its chunk's pushes`).toBe(true);
          expect(drawn.uniforms.citySwayStiffness.value === Number(block.stiffness ?? 1.0), `${style}: the style's stiffness`).toBe(true);
          expect(
            drawn.uniforms.citySwayTint.value.equals(colour(colourHtml(String(block.tint ?? "#FFFFFF")))) && drawn.uniforms.citySwayTintShare.value === 1,
            `${style}: the style's tint`,
          ).toBe(true);
          expect([isToon(m), drawn.fragmentShader.includes("RE_Direct_CityToon")], `${style}: surface ${s} is shaded toon where the style's kit is`).toStrictEqual([toon, toon]);
        }
        // The kit's own colour, and its vertex colours as the kit's: each
        // plain surface's colour is on its vertices of the swaying mesh,
        // times the kit's own vertex colours where its material uses them.
        if (plain.length > 0) {
          const material = meshes[0].material as MeshStandardMaterial;
          const tint = meshes[0].geometry.getAttribute("color");
          expect(material.vertexColors, `${style}: the swaying mesh is coloured by its vertices`).toBe(true);
          let v = 0;
          for (const surface of plain) {
            const kitMaterial = surface.material as MeshStandardMaterial;
            const c = kitMaterial.color;
            const count = surface.geometry.getAttribute("position").count;
            if (kitMaterial.vertexColors) {
              const own = surface.geometry.getAttribute("color");
              expect(own !== undefined && own.count === count, `${style}: the kit paints ${kitMaterial.name} by vertex`).toBe(true);
              for (const k of [0, count - 1]) {
                expect([tint.getX(v + k), tint.getY(v + k), tint.getZ(v + k)], `${style}: the kit's own colour and its vertex colours as the kit's (${kitMaterial.name})`).toStrictEqual(
                  [c.r * own.getX(k), c.g * own.getY(k), c.b * own.getZ(k)].map(Math.fround),
                );
              }
            } else {
              for (const k of [0, count - 1]) {
                expect([tint.getX(v + k), tint.getY(v + k), tint.getZ(v + k)], `${style}: the kit's own colour, with no vertex colours of the kit's (${kitMaterial.name})`).toStrictEqual(
                  [c.r, c.g, c.b].map(Math.fround),
                );
              }
            }
            v += count;
          }
          expect(v, `${style}: every vertex of the kit's plain surfaces is drawn`).toBe(tint.count);
        }
        lit.forEach((surface, k) => {
          const kitMaterial = surface.material as MeshStandardMaterial;
          const m = meshes[(plain.length > 0 ? 1 : 0) + k].material as MeshStandardMaterial;
          expect(m.userData.sway === kitMaterial && m.color.equals(kitMaterial.color), `${style}: the kit's own colour (${kitMaterial.name})`).toBe(true);
          expect(m.vertexColors, `${style}: its vertex colours as the kit's (${kitMaterial.name})`).toBe(kitMaterial.vertexColors);
        });
      }
      for (const n of all) {
        if (!n.name.includes("Meadow")) {
          const carries =
            n.userData.customData === true ||
            n.userData.custom !== undefined ||
            (n.children as InstancedMesh[]).some((mesh) => mesh.geometry.getAttribute("instanceCustom") !== undefined || (mesh.material as Material).userData.lit === "sway");
          expect(carries, `${style}: ${n.name} (not soft) carries no push`).toBe(false);
        }
      }
    }
  });

  // The host sways the grass round people where they are drawn: someone the
  // pack draws in the meadow, near the camera, parts it; a rider, inside a
  // vehicle, never does.
  //
  // Godot: in solarpunk and pixel art. The pixel-art pack is not here.
  test("the host parts the grass round people where they are drawn", async () => {
    for (const style of ["solarpunk", "voxel"]) {
      const { host, pack, soft, layout } = await booted(style);
      const lot = lotOf(layout, MEADOW);
      const view = {
        id: "person:walker",
        kind: { type: "Human", tier: "Registered" },
        display_name: "w",
        role: "",
        badge: null,
        appearance: { palette: "3", hair: "2" },
        seat: null,
        presence: { headline: "Present" },
        pos: { x: lot.center().x * 100.0, z: lot.center().y * 100.0 },
      };
      pack.spawn(view, "walking");
      pack.place("person:walker", lot.center().mul(100.0), new Vec2(1, 0));
      pack.flyTo(lot.center().mul(100.0), 0.0);
      pack.rig?.position.set(lot.center().x, 0.0, lot.center().y);
      for (let k = 0; k < 3; k++) {
        host.sway(FRAME_S);
      }
      let bent = 0;
      for (let i = 0; i < soft.instanceCount(); i++) {
        if (soft.bendOf(i) > 0.0) {
          bent += 1;
        }
      }
      expect(bent > 0, `${style}: the person drawn in the meadow parts it (${bent} clumps)`).toBe(true);
    }
  });

  // The clock starts over every CLOCK_WRAP_S (so a shader's times stay
  // exact): grass touched just before it goes on springing back across it,
  // its contact time moved back with the clock, and comes to rest within a
  // second of the touch.
  //
  // Godot: in lowpoly_tropical. The sway material's `now` is the uniform
  // every swaying material reads, which the contacts keep as `shaderNow`.
  test("grass touched just before the clock starts over springs back across it", async () => {
    for (const style of ["lowpoly_tropical", "voxel"]) {
      const { soft, layout } = await booted(style);
      const body = lotOf(layout, MEADOW).center();
      soft.clock = CLOCK_WRAP_S - 0.05 - 6.0 * FRAME_S;
      for (let k = 0; k < 6; k++) {
        soft.update(body, [body], 1, FRAME_S);
      }
      const touched: number[] = [];
      const times = new Map<number, number>();
      for (let i = 0; i < soft.instanceCount(); i++) {
        if (soft.bendOf(i) > 0.0) {
          touched.push(i);
          times.set(i, soft.customDataOf(i)[3]);
        }
      }
      expect(touched.length > 0, `${style}: the body in the grass pushes it`).toBe(true);
      const at = soft.clock;
      expect(Math.abs(at - (CLOCK_WRAP_S - 0.05)) < 1e-6, `${style}: touched 0.05 s before the clock starts over`).toBe(true);
      let wrapped = false;
      let elapsed = 0.0;
      while (elapsed < 1.0) {
        soft.update(body, [], 0, FRAME_S);
        elapsed += FRAME_S;
        if (!wrapped && soft.clock < 1.0) {
          wrapped = true;
          expect(
            Math.abs(swayUniforms.citySwayNow.value - soft.clock) < 1e-6 && Math.abs(soft.shaderNow - soft.clock) < 1e-6,
            `${style}: the shader's clock starts over with it (${swayUniforms.citySwayNow.value}, ${soft.clock})`,
          ).toBe(true);
          for (const i of touched) {
            const custom = soft.customDataOf(i);
            const was = times.get(i) as number;
            expect(
              Math.abs(custom[3] - (was - CLOCK_WRAP_S)) < 1e-4 && custom[3] < 0.0,
              `${style}: clump ${i}'s contact time moved back with the clock (${custom[3].toFixed(4)}, was ${was.toFixed(4)})`,
            ).toBe(true);
          }
        }
        if (elapsed > 0.2 && elapsed < 0.25) {
          const moving = touched.filter((i) => soft.bendOf(i) > 0.0);
          expect(moving.length > 0, `${style}: the grass is still springing back after the clock starts over`).toBe(true);
        }
      }
      expect(wrapped, `${style}: the clock started over`).toBe(true);
      for (const i of touched) {
        expect(soft.bendOf(i), `${style}: clump ${i} is upright within a second of the touch`).toBe(0);
      }
    }
  });

  // The sway shader's own defaults are SoftContacts' curve, as the packs
  // set it.
  //
  // Godot's shader declares each constant of the spring as a uniform with a
  // default, which the test reads out of its code. Here the shader has no
  // such uniforms: its spring is written out with the constants it is given
  // (vertexPars), and the packs give it SoftContacts' own (SPRING). So the
  // test reads each constant out of the code as written with SPRING.
  test("the sway shader's defaults are SoftContacts' curve", () => {
    const code = vertexPars(SPRING);
    const number = "([0-9.]+)";
    const want: [string, number, RegExp][] = [
      ["attack_s", ATTACK_S, new RegExp(`if \\( age < ${number} \\) \\{`)],
      ["hold_s", HOLD_S, new RegExp(`if \\( age < [0-9.]+ \\+ ${number} \\) \\{`)],
      ["spring_end_s", SPRING_END_S, new RegExp(`age >= ${number} \\)`)],
      ["spring_decay", SPRING_DECAY, new RegExp(`exp\\( - ${number} \\* back \\)`)],
      ["spring_rate", SPRING_RATE, new RegExp(`cos\\( ${number} \\* back \\)`)],
      ["spring_fade_s", SPRING_FADE_S, new RegExp(`smoothstep\\( ${number}, [0-9.]+, age \\)`)],
    ];
    for (const [name, value, pattern] of want) {
      const m = pattern.exec(code);
      expect(m !== null, `the shader is written with ${name}`).toBe(true);
      if (m !== null) {
        expect(Number(m[1]), `${name}'s value`).toBe(value);
      }
    }
    // Each constant wherever the curve uses it: the hold starts where the
    // attack ends, and the fade ends where the spring does.
    expect(code.includes(`age < ${ATTACK_S} + ${HOLD_S}`) && code.includes(`age - ${ATTACK_S} - ${HOLD_S}`), "the hold follows the attack").toBe(true);
    expect(code.includes(`smoothstep( ${SPRING_FADE_S}, ${SPRING_END_S}, age )`), "the fade runs out where the spring ends").toBe(true);
  });

  // Grass touched long before the clock starts over, and long since still,
  // stays still after it: the shader's `now` restarts from 0, so a clump
  // left with its old contact time and push would bend again as that time
  // comes round. At the wrap every touched clump's custom data is written
  // again, a settled clump's with no push. (SoftContacts keeps what it
  // wrote, as in Godot, where the MultiMesh's own data cannot be read back.)
  //
  // Godot: in lowpoly_tropical.
  test("grass long settled when the clock starts over is given no push", async () => {
    for (const style of ["lowpoly_tropical", "voxel"]) {
      const { soft, layout } = await booted(style);
      soft.recordWrites = true;
      const body = lotOf(layout, MEADOW).center();
      soft.clock = CLOCK_WRAP_S - 30.0;
      for (let k = 0; k < 6; k++) {
        soft.update(body, [body], 1, FRAME_S);
      }
      const settled = [...soft.written.keys()];
      expect(settled.length > 0, `${style}: the body in the grass pushes it`).toBe(true);
      idle(soft, 2.0);
      for (const i of settled) {
        expect(soft.bendOf(i), `${style}: clump ${i} has settled`).toBe(0);
      }
      soft.clock = CLOCK_WRAP_S - FRAME_S * 0.5;
      soft.update(body, [], 0, FRAME_S);
      expect(soft.clock < 1.0, `${style}: the clock started over`).toBe(true);
      for (const i of settled) {
        const custom = soft.written.get(i) as [number, number, number, number];
        expect(custom[3] <= soft.clock, `${style}: clump ${i}'s contact time moved back with the clock (${custom[3].toFixed(4)}, now ${soft.clock.toFixed(4)})`).toBe(true);
        expect(custom[0] === 0 && custom[1] === 0, `${style}: clump ${i} is given no push`).toBe(true);
      }
    }
  });

  // A clump someone brushes again while it swings back never jumps: the new
  // push takes it on from where it is drawn, toward the new push (a lean
  // across it, which a clump has only when the push comes from a new side,
  // is let go). The clock is held still over the push, so any change is the
  // push's alone.
  //
  // Godot: in lowpoly_tropical.
  test("a clump pushed again mid-swing moves on from where it is", async () => {
    for (const style of ["lowpoly_tropical", "voxel"]) {
      const { soft, layout } = await booted(style);
      const body = lotOf(layout, MEADOW).center();
      for (let k = 0; k < 10; k++) {
        soft.update(body, [body], 1, FRAME_S);
      }
      const near: number[] = [];
      for (let i = 0; i < soft.instanceCount(); i++) {
        if (soft.bendOf(i) > 0.3) {
          near.push(i);
        }
      }
      expect(near.length > 0, `${style}: clumps pushed over`).toBe(true);
      // Let the clumps swing back, then brush them again from a little
      // farther along, at each stage of the swing.
      let pushedAgain = 0;
      for (const wait of [0.1, 0.2, 0.25, 0.3, 0.4, 0.5]) {
        for (let k = 0; k < 10; k++) {
          soft.update(body, [body], 1, FRAME_S);
        }
        for (let k = 0; k < roundi(wait / FRAME_S); k++) {
          soft.update(body, [], 0, FRAME_S);
        }
        const before = new Map<number, Vec2>();
        const custom = new Map<number, number[]>();
        for (const i of near) {
          before.set(i, soft.pushDirection(i).mul(soft.signedBendOf(i, soft.pushDirection(i))));
          custom.set(i, soft.customDataOf(i));
        }
        // Twice, so the body is looked at (every other frame).
        for (let k = 0; k < 2; k++) {
          soft.update(body, [body.add(new Vec2(0.05, 0.0))], 1, 0.0);
        }
        for (const i of near) {
          if (sameCustom(soft.customDataOf(i), custom.get(i) as number[])) {
            continue;
          }
          pushedAgain += 1;
          const toward = soft.pushDirection(i);
          const was = (before.get(i) as Vec2).dot(toward);
          const now = soft.signedBendOf(i, toward);
          expect(Math.abs(now - was) < 0.01, `${style}: ${wait.toFixed(2)} s into its swing, clump ${i} moves on from ${was.toFixed(2)}, not jumping to ${now.toFixed(2)}`).toBe(true);
        }
      }
      expect(pushedAgain > 10, `${style}: clumps were pushed again mid-swing (${pushedAgain})`).toBe(true);
    }
  });

  // Grass eases into a push: someone already standing in it as it comes
  // within reach bends it over a few frames, not in one.
  //
  // Godot: in lowpoly_tropical.
  test("grass eases into a push", async () => {
    for (const style of ["lowpoly_tropical", "voxel"]) {
      const { soft, layout } = await booted(style);
      const body = lotOf(layout, MEADOW).center();
      const far = body.add(new Vec2(REACH_M + 5.0, 0.0));
      soft.update(far, [body], 1, FRAME_S);
      for (let i = 0; i < soft.instanceCount(); i++) {
        expect(soft.bendOf(i), `${style}: beyond reach, clump ${i} stands`).toBe(0);
      }
      const steps: number[] = [];
      for (let k = 0; k < 8; k++) {
        soft.update(body, [body], 1, FRAME_S);
        let frameMost = 0.0;
        for (let i = 0; i < soft.instanceCount(); i++) {
          frameMost = Math.max(frameMost, soft.bendOf(i));
        }
        steps.push(frameMost);
      }
      expect(steps[0] < 0.2, `${style}: the first frame in reach barely bends it (${steps[0].toFixed(2)})`).toBe(true);
      for (let k = 1; k < steps.length; k++) {
        expect(steps[k] - steps[k - 1] < 0.35, `${style}: no frame jumps (${steps.join(", ")})`).toBe(true);
      }
      expect(steps[steps.length - 1] > 0.8, `${style}: and it is bent right over by ${steps.length} frames (${steps[steps.length - 1].toFixed(2)})`).toBe(true);
      expect(SoftContacts.spring(0.0) === 0.0 && SoftContacts.spring(ATTACK_S) === 1.0, `${style}: the spring eases in from upright`).toBe(true);
      expect(SoftContacts.spring(SETTLE_S - 0.01), `${style}: and is upright again within a second`).toBe(0);
    }
  });
});
