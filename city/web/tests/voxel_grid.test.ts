// Follows city/godot/tests/test_voxel_grid.gd.
//
// Voxel grids emit only the faces nobody can see through.
//
// A cell is three whole numbers here where Godot has a Vector3i
// (`put(i, j, k, colour)`, `has(i, j, k)`), and a surface is one of the
// built node's meshes.

import type { Group, Mesh } from "three";
import { Vector3 } from "three";
import { describe, expect, test } from "vitest";
import type { Rgb } from "../src/core/gd";
import { VoxelGrid } from "../src/core/voxel_grid";

// Godot's named colours.
const RED: Rgb = { r: 1, g: 0, b: 0 };
const BLUE: Rgb = { r: 0, g: 0, b: 1 };

function triangles(root: Group): number {
  let n = 0;
  for (const child of root.children) {
    n += (child as Mesh).geometry.getAttribute("position").count / 3;
  }
  return n;
}

describe("voxel grid", () => {
  test("a lone voxel has six faces", () => {
    const g = new VoxelGrid(0.5);
    g.put(0, 0, 0, RED);
    const root = g.build("one", 0);
    expect(triangles(root), "six faces, twelve triangles").toBe(12);
  });

  test("touching voxels hide their shared faces", () => {
    const g = new VoxelGrid(1);
    g.fill(new Vector3(0, 0, 0), new Vector3(2, 1, 1), RED);
    expect(g.cells.size, "two voxels").toBe(2);
    const root = g.build("two", 0);
    expect(triangles(root), "ten outer faces").toBe(20);
  });

  test("fill snaps metres to cells", () => {
    const g = new VoxelGrid(0.5);
    g.fill(new Vector3(-1, 0, 0), new Vector3(0, 1, 0.5), BLUE);
    expect(g.cells.size, "a 2 x 2 x 1 block of half-metre voxels").toBe(4);
    expect(g.has(-2, 1, 0), "cells index from the floor of x / size").toBe(true);
  });

  test("shade varies without changing the hue much", () => {
    const g = new VoxelGrid(1);
    g.fill(new Vector3(0, 0, 0), new Vector3(8, 1, 8), { r: 0.8, g: 0.6, b: 0.2 });
    const root = g.build("floor", 0.06);
    expect(root.children.length, "jittered voxels use a few shades").toBeGreaterThan(1);
    expect(root.children.length, "but only a few").toBeLessThanOrEqual(3);
  });
});
