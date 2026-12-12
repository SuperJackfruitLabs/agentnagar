// Follows city/godot/tests/test_mesh_batch.gd.
//
// Batched meshes face outward and cost one surface (here one mesh) per
// material.
//
// Godot's front faces wind clockwise and Three.js's anticlockwise
// (src/core/mesh_batch.ts lays its triangles the other way round), so where
// the Godot test holds each face "wound clockwise" (its geometric normal
// against the stored one), this one holds it wound anticlockwise: the
// geometric normal agrees with the stored normal, and both point outward.

import type { Group, Mesh } from "three";
import { Matrix4, Vector2, Vector3 } from "three";
import { describe, expect, test } from "vitest";
import type { Rgb } from "../src/core/gd";
import { MeshBatch } from "../src/core/mesh_batch";

// Godot's named colours.
const RED: Rgb = { r: 1, g: 0, b: 0 };
const GREEN: Rgb = { r: 0, g: 1, b: 0 };
const BLUE: Rgb = { r: 0, g: 0, b: 1 };
const ORANGE: Rgb = { r: 1, g: 0.647059, b: 0 };

interface Face {
  a: Vector3;
  b: Vector3;
  c: Vector3;
  n: Vector3;
}

function faces(root: Group): Face[] {
  const out: Face[] = [];
  for (const child of root.children) {
    const geometry = (child as Mesh).geometry;
    const v = geometry.getAttribute("position");
    const n = geometry.getAttribute("normal");
    for (let k = 0; k < v.count; k += 3) {
      out.push({
        a: new Vector3().fromBufferAttribute(v, k),
        b: new Vector3().fromBufferAttribute(v, k + 1),
        c: new Vector3().fromBufferAttribute(v, k + 2),
        n: new Vector3().fromBufferAttribute(n, k),
      });
    }
  }
  return out;
}

function checkOutward(root: Group, centre: Vector3, what: string): void {
  let ok = true;
  for (const f of faces(root)) {
    const mid = new Vector3().add(f.a).add(f.b).add(f.c).divideScalar(3);
    const geo = new Vector3().subVectors(f.b, f.a).cross(new Vector3().subVectors(f.c, f.a));
    // Godot: geo.dot(n) >= 0 is a fault (clockwise fronts); here it is <= 0.
    if (f.n.dot(mid.sub(centre)) <= 0 || geo.dot(f.n) <= 0) {
      ok = false;
    }
  }
  expect(ok, what + " faces outward, wound anticlockwise").toBe(true);
}

describe("mesh batch", () => {
  test("a box is twelve outward triangles", () => {
    const b = new MeshBatch();
    // Transform3D(Basis(Vector3.UP, 0.4), Vector3(1, 2, 3)).
    b.box(new Vector3(2, 1, 4), new Matrix4().makeRotationY(0.4).setPosition(1, 2, 3), MeshBatch.material(RED));
    const root = b.build("box");
    expect(root.children.length, "one material, one surface").toBe(1);
    expect(faces(root).length, "twelve triangles").toBe(12);
    checkOutward(root, new Vector3(1, 2, 3), "the box");
  });

  test("a prism of any winding faces outward", () => {
    for (const profile of [
      [new Vector2(-1, 0), new Vector2(1, 0), new Vector2(0, 1)],
      [new Vector2(0, 1), new Vector2(1, 0), new Vector2(-1, 0)],
    ]) {
      const b = new MeshBatch();
      b.prism(profile, 3, new Matrix4(), MeshBatch.material(BLUE));
      const root = b.build("prism");
      expect(faces(root).length, "three sides and two caps").toBe(8);
      checkOutward(root, new Vector3(0, 1 / 3, 0), "the prism");
    }
  });

  test("materials are shared by colour", () => {
    expect(MeshBatch.material(RED) === MeshBatch.material(RED), "same colour, same material").toBe(true);
    const b = new MeshBatch();
    b.box(new Vector3(1, 1, 1), new Matrix4(), MeshBatch.material(RED));
    b.box(new Vector3(1, 1, 1), new Matrix4().makeTranslation(3, 0, 0), MeshBatch.material(RED));
    b.box(new Vector3(1, 1, 1), new Matrix4(), MeshBatch.material(GREEN));
    const root = b.build("two");
    expect(root.children.length, "one surface per material").toBe(2);
  });

  test("hip roof and dome face outward", () => {
    const b = new MeshBatch();
    b.hipRoof(6, 4, 2, new Vector3(0, 0, 0), MeshBatch.material(ORANGE), 0);
    const roof = b.build("roof");
    checkOutward(roof, new Vector3(0, 0.3, 0), "the hip roof");
    b.dome(2, new Vector3(0, 0, 0), MeshBatch.material(GREEN));
    const dome = b.build("dome");
    checkOutward(dome, new Vector3(0, -0.01, 0), "the dome");
  });
});
