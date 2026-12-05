// Follows city/godot/core/station/monitor.gd, as far as this phase goes.
//
// The in-world monitor (interactions spec sections 4 and 5.3): what every
// workstation's screen shows in the city, drawn by the style pack. Every
// desk shows the style's dark "idle" screen, or its "in use" glow while its
// seat is occupied, as the projection says. That is all any viewer learns
// of a desk.
//
// The player's own desk, its live feed and the activity pulse come with the
// station computer, in a later phase.

import type { Dict } from "../gd";
import type { StylePack } from "../../styles/style_pack";

export const IDLE = "idle";
export const IN_USE = "in_use";

/** Every occupant view in a projection but the riders (Player.views_of). */
export function viewsOf(p: Dict): Dict[] {
  const out: Dict[] = [...(p.in_transit ?? [])];
  for (const room of p.rooms ?? []) {
    out.push(...(room.occupants ?? []));
    out.push(...(room.waiting ?? []));
  }
  return out;
}

/**
 * Who sits at or uses each thing in `p`: its target (a seat's or a
 * placement's ID) -> their view (Player.users_by_target). A view's `using`
 * says it, as the core shows it: a seat counts once its occupant is sat
 * there, not while they walk to it.
 */
export function usersByTarget(p: Dict): Map<string, Dict> {
  const out = new Map<string, Dict>();
  for (const v of viewsOf(p)) {
    const using = v.using;
    if (using !== null && typeof using === "object" && String(using.target ?? "") !== "" && !out.has(String(using.target))) {
      out.set(String(using.target), v);
    }
  }
  return out;
}

export class StationMonitor {
  /** The pack drawing the screens. */
  pack: StylePack | null = null;
  /** Desks whose seats are occupied, as of the last projection. */
  private occupied = new Set<string>();

  /**
   * Draws on `pack` from now on (a new style): every screen shows what the
   * last projection said.
   */
  setPack(pack: StylePack | null): void {
    this.pack = pack;
    this.showAll();
  }

  /**
   * Which desks are occupied (a set of seat and placement IDs, as `main`
   * reads them from each projection: anyone seated at a workstation or
   * using it). The monitor is given only that, never the world.
   */
  occupy(desks: ReadonlySet<string>): void {
    this.occupied = new Set(desks);
    this.showAll();
  }

  private showAll(): void {
    if (this.pack === null) {
      return;
    }
    for (const id of this.pack.screens.keys()) {
      this.pack.showScreen(id, this.occupied.has(id) ? IN_USE : IDLE);
    }
  }
}
