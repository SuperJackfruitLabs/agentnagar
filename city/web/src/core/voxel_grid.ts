// Follows city/godot/core/voxel_grid.gd.
//
// A sparse grid of coloured voxels that meshes to only its exposed faces,
// each voxel a touch lighter or darker than its colour so surfaces read as
// blocks. Cell (i, j, k) covers [i, i + 1) × [j, j + 1) × [k, k + 1) cells
// of `size` metres.

import type { Group, MeshStandardMaterial } from "three";
import { Vector3 } from "three";
import type { Rgb } from "./gd";
import { colourDarkened, colourLightened, hashVector3i } from "./gd";
import { MeshBatch, material } from "./mesh_batch";

const DIRS: readonly [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function key(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export class VoxelGrid {
  size: number;
  /** "i,j,k" -> the voxel's cell and colour. */
  cells = new Map<string, { at: [number, number, number]; colour: Rgb }>();

  constructor(cellSize = 0.5) {
    this.size = cellSize;
  }

  cellOf(p: Vector3): [number, number, number] {
    return [Math.floor(p.x / this.size + 0.001), Math.floor(p.y / this.size + 0.001), Math.floor(p.z / this.size + 0.001)];
  }

  has(x: number, y: number, z: number): boolean {
    return this.cells.has(key(x, y, z));
  }

  put(x: number, y: number, z: number, c: Rgb): void {
    this.cells.set(key(x, y, z), { at: [x, y, z], colour: c });
  }

  erase(x: number, y: number, z: number): void {
    this.cells.delete(key(x, y, z));
  }

  /** Fills the box from `from` to `to` (metres; `to` exclusive). */
  fill(from: Vector3, to: Vector3, c: Rgb): void {
    const a = this.cellOf(from);
    const b = this.cellOf(to);
    for (let i = a[0]; i < Math.max(b[0], a[0] + 1); i++) {
      for (let j = a[1]; j < Math.max(b[1], a[1] + 1); j++) {
        for (let k = a[2]; k < Math.max(b[2], a[2] + 1); k++) {
          this.put(i, j, k, c);
        }
      }
    }
  }

  /**
   * One node with a surface per shade, holding only the faces with no voxel
   * beside them. `jitter` is how far a voxel's shade may stray.
   */
  build(name: string, jitter = 0.05, shadows = true): Group {
    const batch = new MeshBatch();
    for (const { at, colour: c } of this.cells.values()) {
      const shade = (hashVector3i(at[0], at[1], at[2]) % 3) - 1;
      const m = material(shade > 0 ? colourLightened(c, jitter) : shade < 0 ? colourDarkened(c, jitter) : c, 0.9);
      const o = new Vector3(at[0], at[1], at[2]).multiplyScalar(this.size);
      for (const d of DIRS) {
        if (this.cells.has(key(at[0] + d[0], at[1] + d[1], at[2] + d[2]))) {
          continue;
        }
        this.face(batch, o, d, m);
      }
    }
    return batch.build(name, shadows);
  }

  private face(batch: MeshBatch, o: Vector3, d: readonly [number, number, number], m: MeshStandardMaterial): void {
    const s = this.size;
    const n = new Vector3(d[0], d[1], d[2]);
    const c = o
      .clone()
      .addScalar(s / 2)
      .addScaledVector(n, s / 2);
    let u: Vector3;
    let w: Vector3;
    if (d[0] !== 0) {
      u = new Vector3(0, s / 2, 0);
      w = new Vector3(0, 0, s / 2);
    } else if (d[1] !== 0) {
      u = new Vector3(s / 2, 0, 0);
      w = new Vector3(0, 0, s / 2);
    } else {
      u = new Vector3(s / 2, 0, 0);
      w = new Vector3(0, s / 2, 0);
    }
    batch.quad(c.clone().sub(u).sub(w), c.clone().add(u).sub(w), c.clone().add(u).add(w), c.clone().sub(u).add(w), m, n);
  }
}
