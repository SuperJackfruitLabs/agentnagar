// Follows city/godot/tests/test_tiles.gd.
//
// A kit piece tiled many times (KitTown.tiles) is split into chunks by
// ground cell, so the renderer can cull what is off screen and outside the
// shadow's reach, instead of drawing the whole district's planting in every
// pass. And the pieces a town fits to their ground: door bays as wide as
// their doors, and what a piece draws in the walking band.
//
// Godot's MultiMeshInstance3D is a "multimesh" here: a group carrying its
// instances' count and its shadow setting, holding the instanced meshes
// that are drawn.

import { BoxGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, SphereGeometry, Vector3 } from "three";
import type { BufferGeometry, Object3D } from "three";
import { describe, expect, test } from "vitest";
import { Vec2, isEqualApprox } from "../src/core/gd";
import type { Rect2 } from "../src/core/gd";
import { markMeshNode } from "../src/core/nodes";
import { CHUNK_M, KitTown, chunksOf, isMultimesh } from "../src/styles/kit_town";
import { DOOR_OPENING, modules } from "../src/styles/voxel/townscape";
import { assetsOf } from "./suite";

/** A kit piece made here: one mesh node (Godot's MeshInstance3D) a part, each with its geometry and where it stands. */
function pieceOf(parts: readonly [BufferGeometry, Vector3][]): Object3D {
  const n = new Group();
  for (const [geometry, at] of parts) {
    const mi = markMeshNode(new Mesh(geometry, new MeshStandardMaterial()));
    mi.position.copy(at);
    n.add(mi);
  }
  return n;
}

/** A box `size` across with its middle at `at`. */
function box(size: Vector3, at: Vector3 = new Vector3()): [BufferGeometry, Vector3] {
  return [new BoxGeometry(size.x, size.y, size.z), at];
}

/** A town whose every piece is a unit box (Godot's default BoxMesh). */
function town(): KitTown {
  return new KitTown({}, () => pieceOf([box(new Vector3(1, 1, 1))]));
}

function instances(n: Object3D): number {
  let total = 0;
  for (const c of chunksOf(n)) {
    total += Number(c.userData.instanceCount);
  }
  return total;
}

/** Whether a rectangle is at `x`, `y` and `w` by `h` across, as Godot's Vector2.is_equal_approx has it. */
function about(r: Rect2, x: number, y: number, w: number, h: number): boolean {
  return isEqualApprox(r.x, x) && isEqualApprox(r.y, y) && isEqualApprox(r.w, w) && isEqualApprox(r.h, h);
}

describe("tiles", () => {
  test("a spread of pieces is chunked for culling", () => {
    const xf: Matrix4[] = [];
    for (let i = 0; i < 40; i++) {
      for (let j = 0; j < 40; j++) {
        xf.push(new Matrix4().makeTranslation(i * 5.0, 0, j * 5.0));
      }
    }
    const node = town().tiles("tree", xf, "Planting", true);
    expect(node.name, "named as asked").toBe("Planting");
    expect(instances(node), "every piece drawn once").toBe(1600);
    const chunks = chunksOf(node);
    expect(chunks.length > 1, `split into chunks (${chunks.length})`).toBe(true);
    const m = new Matrix4();
    const p = new Vector3();
    for (const c of chunks) {
      // The instances as they are drawn: the chunk's instanced meshes.
      const drawn = c.children as InstancedMesh[];
      expect(drawn.length > 0 && drawn.every((mesh) => mesh instanceof InstancedMesh && mesh.count === c.userData.instanceCount), "a chunk draws its instances").toBe(true);
      const lo = new Vector3(Infinity, Infinity, Infinity);
      const hi = new Vector3(-Infinity, -Infinity, -Infinity);
      for (let k = 0; k < drawn[0].count; k++) {
        drawn[0].getMatrixAt(k, m);
        p.setFromMatrixPosition(m);
        lo.min(p);
        hi.max(p);
      }
      expect(hi.x - lo.x < CHUNK_M && hi.z - lo.z < CHUNK_M, `a chunk's pieces lie in one cell: (${hi.x - lo.x}, ${hi.y - lo.y}, ${hi.z - lo.z})`).toBe(true);
      expect(c.userData.castShadow === true && drawn.every((mesh) => mesh.castShadow), "chunks keep the shadow setting").toBe(true);
    }
  });

  test("a small run stays one multimesh", () => {
    const xf = [new Matrix4(), new Matrix4().makeTranslation(2, 0, 0)];
    const node = town().tiles("kerb", xf, "Kerbs");
    expect(isMultimesh(node), "no chunking needed").toBe(true);
    expect(instances(node), "both drawn").toBe(2);
  });

  test("a door bay is as wide as its door", () => {
    const list = KitTown.bays(12.0, [4.0, 9.0], 4.0, [2.0, 3.0]);
    const doors = list.filter((b) => b.door);
    expect(doors.length, "a bay for each door").toBe(2);
    expect([doors[0].t0, doors[0].t1], "a 2 m door's bay").toStrictEqual([3.0, 5.0]);
    expect([doors[1].t0, doors[1].t1], "a 3 m door's bay").toStrictEqual([7.5, 10.5]);
    let covered = 0.0;
    for (const b of list) {
      covered += b.t1 - b.t0;
    }
    expect(covered, "the bays fill the side").toBe(12.0);
  });

  test("a voxel door bay opens as wide as its door", async () => {
    // Voxel's door pieces are drawn 4 m wide round a 2 m opening, clear
    // where people walk; a door's bay stretches the piece so the opening is
    // the door's width.
    const list = modules(20.0, [5.0, 14.0], [2.0, 3.0], 4.0, 2.0, ["wall"]);
    const doors = list.filter((m) => m.kind === "door");
    expect(
      doors.map((m) => [m.t - m.w / 2.0, m.t + m.w / 2.0]),
      "a 2 m door's bay is 4 m, a 3 m door's 6 m",
    ).toStrictEqual([
      [3.0, 7.0],
      [11.0, 17.0],
    ]);
    let covered = 0.0;
    for (const m of list) {
      covered += m.w;
    }
    expect(covered, "the modules fill the side").toBe(20.0);
    // The kit's own pieces, read from the pack's folder as the pack reads
    // them (Godot loads each .glb and instantiates it).
    const assets = assetsOf("voxel");
    const names = ["ws_door", "lib_entrance"];
    await assets.preload(names.map((name) => `assets/v2/${name}.glb`));
    for (const name of names) {
      const piece = assets.scene(`assets/v2/${name}.glb`);
      expect(piece, `${name} loads: ${assets.failed.get(`assets/v2/${name}.glb`) ?? ""}`).not.toBeNull();
      let inside = 0;
      let jambs = 0;
      for (const p of KitTown.bandPointsOf(piece as Object3D, new Vec2(0.25, 1.9))) {
        if (Math.abs(p.x) < DOOR_OPENING / 2.0 - 0.001) {
          inside += 1;
        } else if (Math.abs(p.x) < DOOR_OPENING / 2.0 + 0.1) {
          jambs += 1;
        }
      }
      expect(inside, `${name}'s opening is clear where people walk`).toBe(0);
      expect(jambs > 0, `${name}'s jambs stand at the opening's edges`).toBe(true);
    }
  });

  test("a fitted piece fills its ring in the walking band", () => {
    // A 2 m x 0.6 m block standing 3 m high, off-centre in its own frame.
    const fitting = new KitTown({}, () => pieceOf([box(new Vector3(2.0, 3.0, 0.6), new Vector3(0.3, 1.5, 0.1))]));
    const own = fitting.bandBox("wall");
    expect(about(own, -0.7, -0.2, 2.0, 0.6), `its band slice, in its own frame: ${JSON.stringify(own)}`).toBe(true);
    const root = new Group();
    // The east side of a room: along +z from (5, 0), facing +x.
    const n = fitting.fitted(root, "wall", new Vec2(5, 0), new Vec2(0, 1), new Vec2(1, 0), 1.0, 3.0, 0.0, 0.25);
    const placed = KitTown.bandBoxOf(root);
    expect(about(placed, 5.0, 1.0, 0.25, 2.0), `it fills x 5..5.25 (the ring outside the room), z 1..3: ${JSON.stringify(placed)}`).toBe(true);
    expect(n.parent, "the piece is placed under its parent").toBe(root);
  });

  test("a piece's band reach is its farthest point in the walking band", () => {
    // A 0.3 m trunk 3 m tall, and a 1 m crown above the band: the reach is
    // the trunk's, off its middle as the trunk stands off the origin. (The
    // trunk is as many-sided as Godot's CylinderMesh.)
    const planted = new KitTown({}, () =>
      pieceOf([
        [new CylinderGeometry(0.3, 0.3, 3.0, 64), new Vector3(0.1, 1.5, 0.0)],
        [new SphereGeometry(1.0), new Vector3(0, 4.0, 0)],
      ]),
    );
    expect(Math.abs(planted.bandReach("palm") - 0.4) < 1e-3, `the trunk's far side, 0.4 m out: ${planted.bandReach("palm")}`).toBe(true);
  });

  test("a span's clear half-width is how near its parapets come in the band", () => {
    // Parapets 0.9 m and 1.0 m off a bridge span's middle, and a kerb that
    // crosses the middle below the band: the clear half-width is the nearer
    // parapet's inner face. A beam across the middle in the band closes it.
    const parts: [Vector3, Vector3][] = [
      [new Vector3(4, 1.0, 0.2), new Vector3(0, 0.5, 1.0)],
      [new Vector3(4, 1.0, 0.2), new Vector3(0, 0.5, -1.1)],
      [new Vector3(4, 0.1, 2.4), new Vector3(0, 0.05, 0)],
    ];
    const townOf = (pieces: readonly [Vector3, Vector3][]): KitTown => new KitTown({}, () => pieceOf(pieces.map(([size, at]) => box(size, at))));
    const band = new Vec2(0.25, 1.9);
    const openSpan = townOf(parts);
    expect(Math.abs(openSpan.clearHalfWidth("span", band) - 0.9) < 1e-4, "the nearer parapet's inner face, 0.9 m out").toBe(true);
    const closed = townOf([...parts, [new Vector3(4, 0.2, 2.4), new Vector3(0, 1.0, 0)]]);
    expect(closed.clearHalfWidth("span", band), "a beam across the middle leaves none").toBe(0);
  });
});
