// Follows city/godot/tests/test_animation_lod.gd.
//
// People animate as closely as they are seen: every frame near the camera,
// a few frames at a time (the same speed on average) far away, and not at
// all out of view.
//
// Godot runs these in lowpoly_tropical; only the voxel pack exists here.
// A person's AnimationPlayer is a Three.js mixer here, which the pack keeps
// to itself: the tests look at it, and at the time the pack owes each
// person, where Godot's reach for `_player_of` and `_owed`.

import { PerspectiveCamera, Vector3 } from "three";
import type { AnimationAction, AnimationMixer } from "three";
import { describe, expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Vec2, fposmod } from "../src/core/gd";
import { Motion } from "../src/core/motion";
import { SceneModel } from "../src/core/scene_model";
import type { Pack3D } from "../src/styles/pack_3d";
import { districtManifest, voxelHost } from "./suite";

function person(id: string): Dict {
  return {
    id,
    kind: { type: "Human", tier: "Registered" },
    display_name: id,
    role: "",
    badge: null,
    appearance: { palette: "1", hair: "1" },
    seat: null,
    presence: { headline: "Present" },
    pos: { x: 0, z: 0 },
  };
}

/** What the pack keeps to itself about people's animation. */
interface Kept {
  people: Map<string, { player: { mixer: AnimationMixer; actions: Map<string, AnimationAction>; current: string } | null }>;
  owed: Map<string, number>;
}

function kept(pack: Pack3D): Kept {
  return pack as unknown as Kept;
}

/** The clip `id` is playing (Godot's AnimationPlayer with its current animation). */
function playing(pack: Pack3D, id: string): AnimationAction {
  const player = kept(pack).people.get(id)?.player ?? null;
  const action = player?.actions.get(player.current);
  if (action === undefined) {
    throw new Error(id + " plays no clip");
  }
  return action;
}

/** The voxel pack on the district, showing the people of `ids` in the square at noon, in a 1600 by 900 view. */
async function shown(ids: readonly string[]): Promise<Pack3D> {
  const h = await voxelHost();
  const m = new SceneModel();
  m.apply({ rooms: [{ id: "room:plaza", occupants: ids.map(person), waiting: [] }], in_transit: [], time_of_day: 720 });
  expect(h.activate("voxel", JSON.parse(districtManifest()), m, new Motion(), 0.0), "builds").toBe(true);
  const pack = h.pack as Pack3D;
  // Godot sizes the window; the pack is told its view's size here.
  pack.viewSize = new Vec2(1600, 900);
  // The frame Godot's test waits out before it looks.
  pack.process(1.0 / 60.0);
  return pack;
}

/** The ground under the street view's camera, and the way it looks along the ground. */
function streetView(pack: Pack3D): { ground: Vector3; ahead: Vector3 } {
  pack.setCameraPreset("street");
  const cam = pack.rig?.camera as PerspectiveCamera;
  cam.updateWorldMatrix(true, false);
  const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
  const back = new Vector3().setFromMatrixColumn(cam.matrixWorld, 2);
  return { ground: new Vector3(eye.x, 0, eye.z), ahead: new Vector3(-back.x, 0, -back.z).normalize() };
}

describe("animation lod", () => {
  test("animation follows distance and view", async () => {
    const pack = await shown(["p:near", "p:far", "p:behind"]);
    const { ground, ahead } = streetView(pack);
    const at: Record<string, Vector3> = {
      "p:near": ground.clone().addScaledVector(ahead, 12.0),
      "p:far": ground.clone().addScaledVector(ahead, 90.0),
      "p:behind": ground.clone().addScaledVector(ahead, -30.0),
    };
    for (const id of Object.keys(at)) {
      pack.place(id, new Vec2(at[id].x, at[id].z).mul(100.0), new Vec2());
    }
    // (Godot checks here that each player is set to be advanced by hand,
    // "advanced by the pack": a mixer moves only when it is updated, and
    // the pack alone holds it.)
    const start: Record<string, number> = {};
    for (const id of Object.keys(at)) {
      start[id] = playing(pack, id).time;
    }
    // A real frame's time may still be owed to the far one when this
    // starts, which a wall-clock budget took for a fault in Godot. It is
    // owed here on purpose, and the check measures the work, what was owed
    // and paid, rather than the frames' time alone.
    const owed = kept(pack).owed;
    owed.set("p:far", (owed.get("p:far") as number) + 0.15);
    const owedBefore = owed.get("p:far") as number;
    let nearMoves = 0;
    for (let f = 0; f < 24; f++) {
      const was = playing(pack, "p:near").time;
      pack.process(1.0 / 60.0);
      if (playing(pack, "p:near").time !== was) {
        nearMoves += 1;
      }
    }
    expect(nearMoves, "near: every frame").toBe(24);
    expect(pack.moveEvery("p:near"), "near: moved every frame").toBe(1);
    expect(pack.moveEvery("p:far") > 1, `far: moved less often (${pack.moveEvery("p:far")})`).toBe(true);
    const far = playing(pack, "p:far");
    const farRan = fposmod(far.time - start["p:far"], far.getClip().duration);
    const paid = owedBefore + 24.0 / 60.0 - (owed.get("p:far") as number);
    expect(Math.abs(farRan - paid) < 0.001, `far: ran exactly what it was owed and paid (${farRan.toFixed(3)} s of ${paid.toFixed(3)} s)`).toBe(true);
    expect(farRan - owedBefore > 0.2, `far: batched, about as far as near (${(farRan - owedBefore).toFixed(3)} s of 0.4 s)`).toBe(true);
    expect(playing(pack, "p:behind").time, "out of view: still").toBe(start["p:behind"]);
  });

  test("near animation advances at most 120 times a second", async () => {
    const pack = await shown(["p:near"]);
    const { ground, ahead } = streetView(pack);
    const at = ground.clone().addScaledVector(ahead, 12.0);
    pack.place("p:near", new Vec2(at.x, at.z).mul(100.0), new Vec2());
    pack.process(1.0 / 480.0);
    const start = playing(pack, "p:near").time;
    let moves = 0;
    for (let f = 0; f < 48; f++) {
      const was = playing(pack, "p:near").time;
      pack.process(1.0 / 480.0);
      if (playing(pack, "p:near").time !== was) {
        moves += 1;
      }
    }
    expect(moves >= 11 && moves <= 13, `at 480 fps, about every fourth frame: ${moves} of 48`).toBe(true);
    const near = playing(pack, "p:near");
    const ran = fposmod(near.time - start, near.getClip().duration);
    expect(Math.abs(ran - 0.1) < 1.0 / 120.0 + 0.001, `the same speed: ${ran.toFixed(3)} s of 0.1 s`).toBe(true);
  });

  test("someone whose legs fill the view is seen", async () => {
    const pack = await shown(["p:legs"]);
    pack.place("p:legs", new Vec2(0, 0), new Vec2());
    // A narrow view at knee height, 3 m off: the legs fill it, the waist
    // (1 m up) is just above it. Godot makes the camera the viewport's
    // current one; here the pack is seen through the camera it holds.
    const cam = new PerspectiveCamera(20.0, pack.viewSize.x / pack.viewSize.y, 0.05, 4000);
    cam.position.set(0, 0.3, 3.0);
    cam.lookAt(0, 0.3, 0);
    pack.camera = cam;
    pack.process(1.0 / 60.0);
    expect(pack.isSeen("p:legs"), "seen: their legs are in view").toBe(true);
  });
});
