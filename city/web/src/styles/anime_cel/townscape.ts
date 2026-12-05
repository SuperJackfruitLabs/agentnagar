// Follows city/godot/styles/anime_cel/townscape.gd.
//
// The cel-shaded anime city: the low-poly townscape's assembly (bays along
// each side, a door bay at each opening, the sawtooth roof, blocks on their
// lots, streets, water, bridge, tram) with the anime kit's pieces, and the
// library under the sheets' silver barrel vault instead of a dome.

import { Vector3 } from "three";
import type { Object3D } from "three";
import type { Dict } from "../../core/gd";
import { Rect2, Vec2 } from "../../core/gd";
import { free } from "../../core/nodes";
import { KitTown } from "../kit_town";
import { LIB_H, Townscape as LowpolyTownscape } from "../lowpoly_tropical/townscape";

export class Townscape extends LowpolyTownscape {
  constructor(palette: Dict, loader: (path: string) => Object3D, kitPrefix = "assets/") {
    super(palette, loader, kitPrefix);
    // The river runs lower between its quays, so the bridge's arches stand
    // clear of the water as the sheets draw them.
    this.waterY = -2.0;
  }

  /**
   * The barrel vault over the whole library, its glazed arched end to the
   * west over the entrance, fitted to the footprint.
   */
  protected override libraryRoof(roof: Object3D, fp: Rect2): void {
    const sx = (fp.w + 0.4) / 20.4;
    const sz = (fp.h + 0.4) / 18.4;
    this.piece(roof, "lib_vault", new Vector3(fp.center().x, LIB_H, fp.center().y), new Vec2(0, -1), new Vector3(sx, 1.0, sz));
  }

  /**
   * Blocks as the low-poly city lays them, with the anime kit's third house
   * and second tower for variety.
   */
  override block(rect: Rect2, heightClass: string, seed: string, toward: Vec2 = new Vec2(), street: Vec2 | null = null): Object3D {
    const root = super.block(rect, heightClass, seed, toward, street);
    for (const n of [...root.children]) {
      const name = String(n.userData.piece ?? "");
      // A piece's place among the block's children as they stand now: one
      // swapped before it has moved to the end.
      if (name === "house_b" && KitTown.hash01(seed + String(root.children.indexOf(n))) < 0.4) {
        this.swap(n, "house_c");
      } else if (name === "tower_a" && KitTown.hash01(seed) < 0.5) {
        this.swap(n, "tower_b");
      }
    }
    return root;
  }

  private swap(n: Object3D, name: string): void {
    const parent = n.parent as Object3D;
    const fresh = this.piece(parent, name, n.position, new Vec2(0, -1), n.scale);
    fresh.position.copy(n.position);
    fresh.quaternion.copy(n.quaternion);
    fresh.scale.copy(n.scale);
    free(n);
  }
}
