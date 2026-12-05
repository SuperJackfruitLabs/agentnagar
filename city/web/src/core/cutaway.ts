// Follows city/godot/core/cutaway.gd.
//
// When a building opens (roof faded, near walls dropped) so you can see in:
// when your avatar is inside, when the selected person is inside, when the
// camera is inside (with hysteresis, so it never flickers at the edge), or
// when "open all" is on. The same rule for every style pack.

import { buildingKind } from "./city_geometry";
import type { Dict } from "./gd";
import { Rect2, Vec2 } from "./gd";

/** How far outside a building the camera must go before it closes again. */
export const HYSTERESIS_CM = 150;

export interface Facility {
  rooms: string[];
  rects: Rect2[];
}

/** Buildings of a manifest (facilities with a building kind): id -> {rooms, rects}. */
export function facilitiesOf(manifest: Dict): Map<string, Facility> {
  const out = new Map<string, Facility>();
  for (const d of manifest.city?.districts ?? []) {
    for (const f of d.facilities ?? []) {
      if (buildingKind(f) === "") {
        continue;
      }
      const rooms: string[] = [];
      const rects: Rect2[] = [];
      for (const r of f.rooms ?? []) {
        rooms.push(r.id);
        const rc = r.rect ?? null;
        if (rc !== null) {
          rects.push(new Rect2(rc.x, rc.z, rc.w, rc.d));
        }
      }
      out.set(f.id, { rooms, rects });
    }
  }
  return out;
}

function distanceOutside(p: Vec2, rects: readonly Rect2[]): number {
  let best = Infinity;
  for (const r of rects) {
    const dx = Math.max(Math.max(r.x - p.x, 0), p.x - r.endX);
    const dz = Math.max(Math.max(r.y - p.y, 0), p.y - r.endY);
    best = Math.min(best, Math.hypot(dx, dz));
  }
  return best;
}

export class CutawayRule {
  static facilitiesOf = facilitiesOf;
  static readonly HYSTERESIS_CM = HYSTERESIS_CM;

  private readonly cameraOpen = new Set<string>();

  /**
   * The set of buildings to show open now. `cameraPos` is the camera's
   * ground position in centimetres, or null.
   */
  update(
    avatarRoom: string | null,
    selectedRoom: string | null,
    cameraPos: Vec2 | null,
    openAll: boolean,
    facilities: ReadonlyMap<string, Facility>,
  ): Set<string> {
    const open = new Set<string>();
    for (const [id, f] of facilities) {
      const insideRoom = (avatarRoom !== null && f.rooms.includes(avatarRoom)) || (selectedRoom !== null && f.rooms.includes(selectedRoom));
      let camera = false;
      if (cameraPos !== null) {
        const d = distanceOutside(cameraPos, f.rects);
        if (d <= 0) {
          this.cameraOpen.add(id);
        } else if (d > HYSTERESIS_CM) {
          this.cameraOpen.delete(id);
        }
        camera = this.cameraOpen.has(id);
      } else {
        this.cameraOpen.delete(id);
      }
      if (openAll || insideRoom || camera) {
        open.add(id);
      }
    }
    return open;
  }
}
