// Follows city/godot/styles/lit/townscape.gd.
//
// The lit styles' city (solarpunk, neon noir): the anime townscape's
// assembly (the low-poly bays, blocks with a third house and a second
// tower, the lower river) with the style kit's pieces, and the library
// under the kit's lib_roof, fitted to its footprint: solarpunk's glass and
// solar dome on a planted rim, neon noir's lit drum and dome.

import { Vector3 } from "three";
import type { Object3D } from "three";
import type { Rect2 } from "../../core/gd";
import { Vec2 } from "../../core/gd";
import { Townscape as AnimeTownscape } from "../anime_cel/townscape";
import { LIB_H } from "../lowpoly_tropical/townscape";

export class Townscape extends AnimeTownscape {
  protected override libraryRoof(roof: Object3D, fp: Rect2): void {
    const sx = (fp.w + 0.4) / 20.4;
    const sz = (fp.h + 0.4) / 18.4;
    this.piece(roof, "lib_roof", new Vector3(fp.center().x, LIB_H, fp.center().y), new Vec2(0, -1), new Vector3(sx, 1.0, sz));
  }
}
