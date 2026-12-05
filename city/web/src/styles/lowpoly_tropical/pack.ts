// Follows city/godot/styles/lowpoly_tropical/pack.gd.
//
// 11 Low-poly tropical diorama: a faceted model set with cut-away
// interiors. The district is assembled from the kit in assets/, generated
// by city/tools/styles/lowpoly; Pack3D does the rest from style.json.
//
// The player's marker (a jackfruit-yellow ring round the local player's
// feet) comes with the player, in a later phase.

import type { Object3D } from "three";
import { colourHtml } from "../../core/gd";
import * as PlayerMarker from "../../core/player_marker";
import type { KitTown } from "../kit_town";
import { Pack3D } from "../pack_3d";
import { KIT_PREFIX, PIECES } from "./pieces";
import { Townscape } from "./townscape";

export class LowpolyTropicalPack extends Pack3D {
  protected override makeTown(): KitTown {
    return new Townscape(this.style.palette ?? {}, (path) => this.scene(path));
  }

  protected override kitPrefix(): string {
    return KIT_PREFIX;
  }

  protected override townPieces(): readonly string[] {
    return PIECES;
  }

  // ---- Player marker ----

  /** A jackfruit-yellow ring round the local player's feet. */
  override makePlayerMarker(): Object3D | null {
    return PlayerMarker.ring(colourHtml(String(this.style.palette?.jackfruit ?? "#F2B632")), 0.45);
  }
}
