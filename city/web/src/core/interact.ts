// Follows city/godot/core/interact.gd.
//
// Using things: the one way the player acts on anything in the city (spec
// section 2). It knows every placement's and room seat's anchors and
// capabilities from the layout and the catalogue, chooses the one target
// the player acts on in each view, names that target's verbs (the first on
// the act button, the others a press of E or Y away, Inspect always last),
// and says what acting does: a `Use` sent at once, or a `Go` to the anchor
// first when it is out of reach and the `Use` on arrival; "Go in" and
// boarding as a `Use` too; a walk for the ground; and the overlay for
// Inspect and Read.
//
// A target is {type, target, kind, anchor, capabilities, pos}:
// - `type`: "placement", "seat", "building", "ground" or "person";
// - `target`: what a `Use` names (a placement or seat ID, the room behind
//   a building's door), or a person's ID, "" for the ground;
// - `kind`: the catalogue kind's ID, or "ground" or "person";
// - `anchor`: the index of the anchor among its kind's, -1 for none;
// - `capabilities`: the capability names it offers now, `inspect` last;
// - `pos`: where it is, in ground centimetres (a walk's end for the
//   ground).
// One in use carries `using`, the capability under way.

import { Vector3 } from "three";
import * as CityGeometry from "./city_geometry";
import type { FpvCamera } from "./fpv_camera";
import { REACH, aabb } from "./fpv_camera";
import type { AimEntry, AimHit } from "./fpv_camera";
import type { Dict } from "./gd";
import { Rect2, Vec2, clampf, closestPointToSegment, degToRad, deepEqual, posmod, radToDeg, roundi } from "./gd";
import { point } from "./motion";
import type { Cell } from "./nav_query";
import { NavQuery } from "./nav_query";

/** First person: the crosshair targets a placement whose anchor lies within this many metres of the eye. */
export const FIRST_PERSON_REACH_M = 3.0;
/** Overhead and in pixel art: the nearest anchor within this many metres... */
export const OVERHEAD_REACH_M = 1.5;
/** ...and within this many degrees of the way the player faces. */
export const OVERHEAD_HALF_ANGLE = 60.0;
/**
 * A tap this near a sit or use anchor targets it, in centimetres (a tap
 * elsewhere targets a placement only on its solid footprint, so a tap on
 * open ground still walks).
 */
export const TAP_PICK_CM = 35.0;
/**
 * "Go in" enters the room behind a door whose span lies within this many
 * metres of the crosshair's hit on the building.
 */
export const GO_IN_REACH_M = 3.0;
/**
 * The spatial hash's bucket, in centimetres: every reach above fits in
 * the bucket round the player and its eight neighbours.
 */
export const BUCKET_CM = 400.0;

/** Each capability's verb. */
export const VERBS: Readonly<Record<string, string>> = {
  sit: "Sit",
  read: "Read",
  use: "Use",
  board: "Board",
  enter: "Go in",
  inspect: "Inspect",
  watch: "Look at screen",
};
/** Where a kind names a capability its own way: a kiosk is browsed, and a workstation's computer used. */
export const KIND_VERBS: Readonly<Record<string, Record<string, string>>> = { kiosk: { read: "Browse" }, workstation: { use: "Use computer" } };
/**
 * What ends a use under way, by its capability. A workstation's `use` is
 * its seat, so leaving the computer is standing up.
 */
export const STOP_VERBS: Readonly<Record<string, string>> = { sit: "Stand up", read: "Stop reading", use: "Stand up" };
export const WALK_HERE = "Walk here";
/**
 * Capabilities the core keeps with a `Use`; anything else (inspect, and
 * watch, looking over a workstation user's shoulder) changes nothing, and
 * the client does it alone.
 */
export const KEPT = ["sit", "read", "use", "board", "enter"];

/** String.capitalize, as Godot has it for a capability with no verb of its own. */
function capitalize(s: string): string {
  return s
    .replaceAll("_", " ")
    .split(" ")
    .filter((w) => w !== "")
    .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

function bucketKey(i: number, j: number): string {
  return i + "," + j;
}

export class Interact {
  static readonly FIRST_PERSON_REACH_M = FIRST_PERSON_REACH_M;
  static readonly OVERHEAD_REACH_M = OVERHEAD_REACH_M;
  static readonly TAP_PICK_CM = TAP_PICK_CM;
  static readonly VERBS = VERBS;
  static readonly WALK_HERE = WALK_HERE;

  /** The catalogue's kinds by ID. */
  kinds: Readonly<Record<string, Dict>> = {};
  nav: NavQuery | null = null;
  /**
   * Everything a player can act on in the world: every placement whose kind
   * offers a capability, and every room seat. Each is {type, target, kind,
   * pos (cm), anchors: [{index, type, pos (cm), facing}], capabilities,
   * boxes: [{rect (metres), solid}], height (metres)}.
   */
  things: Dict[] = [];
  /**
   * The buildings, each {id, kind, footprint (metres), rooms (IDs), height,
   * doors: [{room, a, b}] (metres)}, for "Go in".
   */
  buildings: Dict[] = [];
  /**
   * Anchors someone else holds, and seats taken or reserved, as of the last
   * projection: "<target>#<anchor>" and seat IDs.
   */
  taken = new Set<string>();

  /** bucket -> the things reaching into it. */
  private readonly buckets = new Map<string, Dict[]>();
  /**
   * The target whose verbs are being cycled ("<type>|<target>|<verbs>"),
   * and which of them is shown.
   */
  private shown = "";
  private index = 0;

  /** Reads every thing to act on from `layout` (the core's layout) and `kinds` (StylePack.kinds()). */
  static fromLayout(layout: Dict, kinds: Readonly<Record<string, Dict>>, nav: NavQuery | null): Interact {
    const it = new Interact();
    it.kinds = kinds;
    it.nav = nav;
    for (const d of layout.city?.districts ?? []) {
      for (const p of d.placements ?? []) {
        const kind: Dict = kinds[String(p.kind)] ?? {};
        if ((kind.capabilities ?? []).length === 0) {
          continue;
        }
        const facing = (p.facing ?? null) !== null ? Math.trunc(Number(p.facing)) : 0;
        it.add(it.thing("placement", String(p.id), kind, point(p.at), facing, p.size ?? null));
      }
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          for (const s of r.seats ?? []) {
            if ((s.pos ?? null) !== null) {
              it.add(it.seat(s));
            }
          }
        }
      }
    }
    for (const b of CityGeometry.buildings(layout, kinds)) {
      it.buildings.push({
        id: b.id,
        kind: b.kind,
        footprint: b.footprint,
        rooms: b.rooms.map((r) => r.id),
        height: b.roof === "sawtooth" ? 5.2 : 4.0 * b.storeys,
        doors: Interact.doorSpans(b, kinds),
      });
    }
    return it;
  }

  /**
   * A thing of `kind` at `at` (cm) turned to `facing`: its anchors placed in
   * the world as the core places them (city-core footprint.rs), and its
   * solid footprint (a sized kind with no solid part, a meadow, gives its
   * lot as a soft box).
   */
  thing(type: string, id: string, kind: Dict, at: Vec2, facing: number, size: Dict | null = null): Dict {
    const anchors: Dict[] = [];
    const list: Dict[] = kind.anchors ?? [];
    for (let k = 0; k < list.length; k++) {
      const a = list[k];
      anchors.push({
        index: k,
        type: String(a.type),
        pos: Interact.worldPoint(at, facing, point(a.at)),
        facing: posmod(facing + Math.trunc(Number(a.facing ?? 0)), 360),
      });
    }
    const boxes: Dict[] = [];
    for (const shape of kind.footprint ?? []) {
      if ("r" in shape) {
        const c = Interact.worldPoint(at, facing, new Vec2(Number(shape.x), Number(shape.z))).div(100.0);
        const r = Number(shape.r) / 100.0;
        boxes.push({ rect: new Rect2(c.x - r, c.y - r, r * 2.0, r * 2.0), solid: true });
      }
    }
    for (const rect of CityGeometry.footprintRects(kind, { pos: at.div(100.0), facing })) {
      boxes.push({ rect, solid: true });
    }
    if (boxes.length === 0 && size !== null && typeof size === "object" && (kind.soft ?? []).length > 0) {
      const lot = new Vec2(Number(size.w), Number(size.d)).div(100.0);
      const c = at.div(100.0);
      boxes.push({ rect: new Rect2(c.x - lot.x / 2.0, c.y - lot.y / 2.0, lot.x, lot.y), solid: false });
    }
    return {
      type,
      target: id,
      kind: String(kind.id ?? ""),
      pos: at,
      anchors,
      capabilities: Interact.capabilitiesOf(kind),
      boxes,
      height: Number(kind.height ?? 100) / 100.0,
    };
  }

  /**
   * A room seat: its furniture's kind, placed at the seat, with the seat as
   * its first anchor (the one the seat names, else the kind's first sit
   * anchor). A workstation's chair is also where its computer is used, and
   * one may stand behind it to look on, so the seat carries its furniture's
   * `use` anchors at the seat's own point and its `stand` anchors too (its
   * display is no place to stand). A seat with no furniture offers only
   * sitting.
   */
  seat(s: Dict): Dict {
    const kind: Dict = this.kinds[String(s.kind ?? "")] ?? {};
    const at = point(s.pos);
    const thing = this.thing("seat", String(s.id), kind, at, Math.trunc(Number(s.facing ?? 0)));
    const list: Dict[] = kind.anchors ?? [];
    let index = (s.anchor ?? null) !== null ? Math.trunc(Number(s.anchor)) : -1;
    if (index < 0) {
      index = 0;
      for (let k = 0; k < list.length; k++) {
        if (list[k].type === "sit") {
          index = k;
          break;
        }
      }
    }
    const anchors: Dict[] = [{ index, type: "sit", pos: at, facing: Math.trunc(Number(s.facing ?? 0)) }];
    for (const a of thing.anchors) {
      const ownPoint = index < list.length && deepEqual(list[a.index].at, list[index].at);
      if (a.type === "use" && ownPoint) {
        anchors.push({ index: a.index, type: "use", pos: at, facing: a.facing });
      } else if (a.type === "stand") {
        anchors.push(a);
      }
    }
    thing.anchors = anchors;
    if (Object.keys(kind).length === 0) {
      thing.kind = "seat";
      thing.capabilities = ["sit"];
    }
    return thing;
  }

  /** Files `thing` under every bucket its anchors, point and boxes reach. */
  private add(thing: Dict): void {
    this.things.push(thing);
    const pos: Vec2 = thing.pos;
    let area = new Rect2(pos.x, pos.y, 0, 0);
    for (const a of thing.anchors) {
      area = area.expand(a.pos);
    }
    for (const b of thing.boxes) {
      const r: Rect2 = b.rect;
      area = area.merge(new Rect2(r.x * 100.0, r.y * 100.0, r.w * 100.0, r.h * 100.0));
    }
    const lo = { x: Math.floor(area.x / BUCKET_CM), y: Math.floor(area.y / BUCKET_CM) };
    const hi = { x: Math.floor(area.endX / BUCKET_CM), y: Math.floor(area.endY / BUCKET_CM) };
    for (let j = lo.y; j <= hi.y; j++) {
      for (let i = lo.x; i <= hi.x; i++) {
        const key = bucketKey(i, j);
        const list = this.buckets.get(key);
        if (list === undefined) {
          this.buckets.set(key, [thing]);
        } else {
          list.push(thing);
        }
      }
    }
  }

  /** The things filed near `at` (cm), each once. */
  private near(at: Vec2): Dict[] {
    const out: Dict[] = [];
    const seen = new Set<string>();
    const cx = Math.floor(at.x / BUCKET_CM);
    const cy = Math.floor(at.y / BUCKET_CM);
    for (let dj = -1; dj < 2; dj++) {
      for (let di = -1; di < 2; di++) {
        for (const thing of this.buckets.get(bucketKey(cx + di, cy + dj)) ?? []) {
          if (!seen.has(thing.target)) {
            seen.add(thing.target);
            out.push(thing);
          }
        }
      }
    }
    return out;
  }

  /** A kind's capability names in catalogue order, `inspect` moved last. */
  static capabilitiesOf(kind: Dict): string[] {
    const out: string[] = [];
    let inspect = false;
    for (const c of kind.capabilities ?? []) {
      if (c.name === "inspect") {
        inspect = true;
      } else {
        out.push(String(c.name));
      }
    }
    if (inspect) {
      out.push("inspect");
    }
    return out;
  }

  /**
   * Where a point in a placement's own frame (cm) lies in the world, as the
   * core rotates it (city-core footprint::world_point): by `facing` with
   * its sine and cosine fixed to 2^16, rounding down.
   */
  static worldPoint(at: Vec2, facing: number, local: Vec2): Vec2 {
    const t = degToRad(posmod(facing, 360));
    const s = roundi(Math.sin(t) * 65536.0);
    const c = roundi(Math.cos(t) * 65536.0);
    const lx = Math.trunc(local.x);
    const lz = Math.trunc(local.y);
    return new Vec2(Math.trunc(at.x) + Math.floor((lx * c - lz * s) / 65536), Math.trunc(at.y) + Math.floor((lx * s + lz * c) / 65536));
  }

  // ---- Targeting ----

  /**
   * The candidate targets in reach, the one to act on first. `viewState`:
   * - view: "first_person", "overhead" (pixel art too) or "touch";
   * - overhead: `at`, where the player stands (cm), and `facing`, the way it
   *   faces (a unit ground direction): the anchors within 1.5 m and 60° of
   *   it, nearest first, those the player can use now before those it can
   *   only inspect, one per thing;
   * - first person: `camera` (FpvCamera) and `people` ({id, pos (metres)}):
   *   whatever the crosshair rests on, a placement or seat only with an
   *   anchor within 3 m (buildings and the ground as far as it reaches);
   * - touch: `tap`, the ground point tapped (cm): the sit or use anchor
   *   within TAP_PICK_CM of it, else the placement whose solid footprint it
   *   falls on.
   */
  targets(viewState: Dict): Dict[] {
    switch (String(viewState.view ?? "")) {
      case "first_person":
        return this.firstPerson(viewState.camera, viewState.people ?? []);
      case "touch":
        return this.touched(viewState.tap);
      default:
        return this.overhead(viewState.at, viewState.facing ?? new Vec2());
    }
  }

  private overhead(at: Vec2, facing: Vec2): Dict[] {
    const reach = OVERHEAD_REACH_M * 100.0;
    const ranked: Dict[] = [];
    for (const thing of this.near(at)) {
      let best: Dict | null = null;
      for (const spot of this.spots(thing, at)) {
        const p: Vec2 = spot.point;
        const d = p.distanceTo(at);
        // Standing on an anchor's cell counts as ahead, whichever way one
        // faces: `at` is the cell's centre, and the anchor (behind a
        // workstation's chair, say) may lie a few centimetres off it.
        const onIt = this.nav !== null && cellEq(this.nav.cellOf(p), this.nav.cellOf(at));
        if (d > reach || !(onIt || Interact.ahead(p.sub(at), facing))) {
          continue;
        }
        const candidate = this.candidateOf(thing, spot.anchor);
        const rank = { usable: Interact.usable(candidate), d, candidate };
        if (best === null || Interact.before(rank, best)) {
          best = rank;
        }
      }
      if (best !== null) {
        ranked.push(best);
      }
    }
    // Godot's sort_custom is not stable; ties are equal by both keys, so
    // the order among them follows the things' own order here.
    ranked.sort((a, b) => (Interact.before(a, b) ? -1 : Interact.before(b, a) ? 1 : 0));
    return ranked.map((r) => r.candidate);
  }

  /**
   * The order of overhead targets: one the player can use (sit, read) before
   * one it can only inspect, so a street tree or a lamp never takes the
   * prompt from a bench beside it; then the nearest.
   */
  static before(a: Dict, b: Dict): boolean {
    if (a.usable !== b.usable) {
      return a.usable;
    }
    return a.d < b.d;
  }

  /**
   * Where `thing` can be reached from `from` (cm): each anchor, or, with
   * none, the nearest point of its footprint (its own point when it has
   * none), as {anchor, point}.
   */
  private spots(thing: Dict, from: Vec2): { anchor: number; point: Vec2 }[] {
    if (thing.anchors.length > 0) {
      return thing.anchors.map((a: Dict) => ({ anchor: a.index, point: a.pos }));
    }
    let p: Vec2 = thing.pos;
    let best = Infinity;
    for (const b of thing.boxes) {
      const r: Rect2 = b.rect;
      const q = new Vec2(clampf(from.x / 100.0, r.x, r.endX), clampf(from.y / 100.0, r.y, r.endY)).mul(100.0);
      if (q.distanceTo(from) < best) {
        best = q.distanceTo(from);
        p = q;
      }
    }
    return [{ anchor: -1, point: p }];
  }

  /** Whether `to` lies within OVERHEAD_HALF_ANGLE of `facing`; standing on it counts. */
  static ahead(to: Vec2, facing: Vec2): boolean {
    if (to.length() < 1.0 || facing.isZero()) {
      return true;
    }
    return radToDeg(Math.abs(Math.atan2(facing.cross(to), facing.dot(to)))) <= OVERHEAD_HALF_ANGLE + 0.01;
  }

  /** Whether acting on `candidate` would do more than inspect it. */
  static usable(candidate: Dict): boolean {
    const caps: string[] = candidate.capabilities ?? [];
    return caps.length > 0 && caps[0] !== "inspect";
  }

  private firstPerson(camera: FpvCamera, people: readonly Dict[]): Dict[] {
    const eye = new Vec2(camera.position.x, camera.position.z).mul(100.0);
    const reach = FIRST_PERSON_REACH_M * 100.0;
    // What the crosshair may rest on: sit and use anchors on the floor, and
    // the solid shapes (and a meadow's lot) of whatever is in reach. Things
    // further along the line of sight still stand in its way: resting on
    // one offers a walk to it.
    const aimed: [Dict, number | null, boolean][] = [];
    const entries: AimEntry[] = [];
    for (const thing of this.along(eye, camera)) {
      let inReach = false;
      for (const spot of this.spots(thing, eye)) {
        if (spot.point.distanceTo(eye) <= reach) {
          inReach = true;
        }
      }
      if (inReach) {
        for (const a of thing.anchors) {
          if ((a.type === "sit" || a.type === "use") && (a.pos as Vec2).distanceTo(eye) <= reach) {
            entries.push({ id: thing.target, pos: (a.pos as Vec2).div(100.0) });
            aimed.push([thing, a.index, true]);
          }
        }
      }
      const boxes = [];
      for (const b of thing.boxes) {
        const r: Rect2 = b.rect;
        boxes.push(aabb(new Vector3(r.x, 0.0, r.y), new Vector3(r.w, thing.height, r.h)));
      }
      if (boxes.length > 0) {
        entries.push({ id: thing.target, boxes });
        aimed.push([thing, null, inReach]);
      }
    }
    const hit: AimHit = camera.aim(entries, this.buildings as { id: string; footprint: Rect2; height?: number }[], people as { id: string; pos: Vec2 }[]);
    const at = hit.point.mul(100.0);
    switch (hit.kind) {
      case "anchor": {
        const pair = aimed[hit.index as number];
        let anchor = pair[1];
        if (anchor === null) {
          anchor = Interact.nearestAnchor(pair[0], eye);
        }
        if (!pair[2]) {
          // Beyond reach: a walk to it, to its nearest anchor.
          let to = at;
          for (const a of pair[0].anchors) {
            if (a.index === anchor) {
              to = a.pos;
            }
          }
          return [{ type: "ground", target: "", kind: "ground", anchor: -1, capabilities: [], pos: to }];
        }
        return [this.candidateOf(pair[0], anchor)];
      }
      case "building": {
        const room = this.goInRoom(hit);
        let building: Dict = {};
        for (const b of this.buildings) {
          if (b.id === hit.id) {
            building = b;
          }
        }
        if (room === "") {
          return [];
        }
        return [{ type: "building", target: room, kind: String(building.kind ?? ""), anchor: 0, capabilities: ["enter", "inspect"], pos: at, building: hit.id }];
      }
      case "ground":
        return [{ type: "ground", target: "", kind: "ground", anchor: -1, capabilities: [], pos: this.walkHere(hit) }];
      case "person":
        return [{ type: "person", target: hit.id, kind: "person", anchor: -1, capabilities: [], pos: at }];
      default:
        return [];
    }
  }

  /**
   * The things filed along the crosshair's line of sight seen from above,
   * from the eye (`eye`, cm) as far as it reaches: to where it meets the
   * ground, or the camera's reach.
   */
  private along(eye: Vec2, camera: FpvCamera): Dict[] {
    const ahead = camera.forward();
    let length = REACH * Math.cos(degToRad(camera.pitch));
    if (camera.pitch < -0.01) {
      length = Math.min(length, camera.position.y / Math.tan(degToRad(-camera.pitch)));
    }
    const out: Dict[] = [];
    const seen = new Set<string>();
    const step = BUCKET_CM / 2.0;
    const n = Math.trunc(Math.ceil((length * 100.0) / step)) + 1;
    for (let k = 0; k < n; k++) {
      for (const thing of this.near(eye.add(ahead.mul(Math.min(k * step, length * 100.0))))) {
        if (!seen.has(thing.target)) {
          seen.add(thing.target);
          out.push(thing);
        }
      }
    }
    return out;
  }

  /** The anchor of `thing` nearest `from` (cm), or -1 when it has none. */
  static nearestAnchor(thing: Dict, from: Vec2): number {
    let best = -1;
    let bestD = Infinity;
    for (const a of thing.anchors) {
      const d = (a.pos as Vec2).distanceTo(from);
      if (d < bestD) {
        bestD = d;
        best = a.index;
      }
    }
    return best;
  }

  private touched(tap: Vec2): Dict[] {
    let best: Dict | null = null;
    let bestD = TAP_PICK_CM;
    for (const thing of this.near(tap)) {
      for (const a of thing.anchors) {
        const d = (a.pos as Vec2).distanceTo(tap);
        if ((a.type === "sit" || a.type === "use") && d <= bestD) {
          bestD = d;
          best = this.candidateOf(thing, a.index);
        }
      }
    }
    if (best !== null) {
      return [best];
    }
    for (const thing of this.near(tap)) {
      for (const b of thing.boxes) {
        if (b.solid && (b.rect as Rect2).hasPoint(tap.div(100.0))) {
          return [this.candidateOf(thing, Interact.nearestAnchor(thing, tap))];
        }
      }
    }
    return [];
  }

  /**
   * `thing` as a target at anchor `anchor`: its capabilities less sitting
   * or using where someone else holds the anchor it would happen at. A room
   * seat's sit and use anchors are one place (a workstation's chair), so a
   * seat taken, reserved or held by another offers neither, from any of its
   * anchors; so are a placement's sit and use anchors at one point (a
   * placed workstation's chair), from any anchor, its stand anchor behind
   * the chair too. Looking at the screen (`watch`) is offered only from a
   * stand anchor, and only while someone sits there.
   */
  candidateOf(thing: Dict, anchor: number): Dict {
    const caps: string[] = [...thing.capabilities];
    const erase = (c: string): void => {
      const i = caps.indexOf(c);
      if (i >= 0) {
        caps.splice(i, 1);
      }
    };
    const type = Interact.anchorType(thing, anchor);
    let pos: Vec2 = thing.pos;
    for (const a of thing.anchors) {
      if (a.index === anchor) {
        pos = a.pos;
      }
    }
    if (thing.type === "seat") {
      if (this.taken.has(thing.target) || this.occupied(thing)) {
        erase("sit");
        erase("use");
      }
    } else {
      for (const capability of ["sit", "use"]) {
        if (caps.includes(capability) && this.heldByAnother(thing, this.anchorFor(thing, capability, anchor, pos))) {
          erase(capability);
        }
      }
    }
    if (caps.includes("watch") && !(type === "stand" && this.occupied(thing))) {
      erase("watch");
    }
    return { type: thing.type, target: thing.target, kind: thing.kind, anchor, capabilities: caps, pos, thing };
  }

  /**
   * Whether someone else holds `thing`'s sit or use anchor `anchor`, or a
   * sit or use anchor at its point: the core holds anchors at one point as
   * one place.
   */
  private heldByAnother(thing: Dict, anchor: number): boolean {
    let at: Vec2 | null = null;
    for (const a of thing.anchors) {
      if (a.index === anchor && (a.type === "sit" || a.type === "use")) {
        at = a.pos;
      }
    }
    if (at === null) {
      return false;
    }
    for (const a of thing.anchors) {
      if ((a.type === "sit" || a.type === "use") && (a.pos as Vec2).equals(at) && this.taken.has(`${thing.target}#${a.index}`)) {
        return true;
      }
    }
    return false;
  }

  /** What the player is using now (`using`, the projection's {target, capability, anchor}), as a target that carries it. */
  inUse(using: Dict): Dict {
    const target = String(using.target ?? "");
    const capability = String(using.capability ?? "");
    for (const thing of this.things) {
      if (thing.target === target) {
        // A seat is its own one anchor, whatever the use names.
        const anchor = thing.type === "seat" ? Math.trunc(thing.anchors[0].index) : Math.trunc(Number(using.anchor ?? 0));
        const candidate = this.candidateOf(thing, anchor);
        candidate.using = capability;
        return candidate;
      }
    }
    // Something not in the layout (moved or removed since): it can still be
    // stopped.
    return { type: "placement", target, kind: "", anchor: Math.trunc(Number(using.anchor ?? 0)), capabilities: [], pos: new Vec2(), using: capability };
  }

  /**
   * Whether someone else sits at `thing` or uses it: holds one of its sit
   * or use anchors, as of the last projection (not a seat only reserved, or
   * walked to).
   */
  private occupied(thing: Dict): boolean {
    for (const a of thing.anchors) {
      if ((a.type === "sit" || a.type === "use") && this.taken.has(`${thing.target}#${a.index}`)) {
        return true;
      }
    }
    return false;
  }

  static anchorType(thing: Dict, anchor: number): string {
    for (const a of thing.anchors) {
      if (a.index === anchor) {
        return a.type;
      }
    }
    return "";
  }

  // ---- Verbs ----

  /**
   * The verbs for `target`, the act button's first and Inspect last: in use,
   * what ends the use first (reading can open again what is read, and a
   * room seat's chair switches between sitting and using without getting
   * up); the ground's "Walk here"; nothing for a person.
   */
  verbs(target: Dict): string[] {
    const out: string[] = [];
    if (Object.keys(target).length === 0) {
      return out;
    }
    if (target.type === "ground") {
      out.push(WALK_HERE);
      return out;
    }
    const using = String(target.using ?? "");
    if (using !== "") {
      out.push(STOP_VERBS[using] ?? "Stop");
    }
    for (const c of target.capabilities as string[]) {
      const switching = target.type === "seat" && (using === "sit" || using === "use") && c !== using;
      // A computer left while the core still has the player at it is
      // offered again (see InteractionController.offerReopen).
      const reopen = c === using && target.reopen === true;
      if (using !== "" && (c === "sit" || c === "use") && !switching && !reopen) {
        continue;
      }
      out.push(Interact.verb(target.kind, c));
    }
    return out;
  }

  /** Capability `capability`'s verb on a thing of kind `kind`. */
  static verb(kind: string, capability: string): string {
    return KIND_VERBS[kind]?.[capability] ?? VERBS[capability] ?? capitalize(capability);
  }

  /**
   * Which of `target`'s verbs the prompt shows: the first, until E or Y
   * cycles; a new target, or new verbs for it, start again at the first.
   */
  shownVerb(target: Dict): number {
    // The verbs are part of the key: starting to use the target (or someone
    // taking its anchor) changes them, and the prompt starts again at the
    // first.
    const key = `${target.type ?? ""}|${target.target ?? ""}|${this.verbs(target).join(",")}`;
    if (key !== this.shown) {
      this.shown = key;
      this.index = 0;
    }
    const n = this.verbs(target).length;
    return n > 0 ? this.index % n : 0;
  }

  /** E or Y: the prompt moves on to the next verb. */
  cycle(): void {
    this.index += 1;
  }

  /**
   * The prompt's text for `verb` on `target`: "Go in" says "Full" beside it
   * at a room closed to the player (full, or queued for by others), where
   * Go in queues.
   */
  promptText(target: Dict, verb: string): string {
    if (verb === VERBS.enter && this.nav !== null && this.nav.isClosed(String(target.target ?? ""))) {
      return verb + " · Full";
    }
    return verb;
  }

  // ---- Acting ----

  /**
   * What acting on `target` with its verb `index` does, for a player
   * standing on `cell`:
   * - {do: "walk", pos}: walk to a ground point (cm);
   * - {do: "stop"}: end the use under way;
   * - {do: "inspect"}: open the overlay;
   * - {do: "watch"}: look at a workstation's screen from behind its chair
   *   (the client's alone: nothing is sent);
   * - {do: "use", use: {target, capability, anchor}, go, overlay}: send a
   *   Use, after `go` (a Go target: the seat, or the anchor's point) when
   *   the player is not yet where the anchor asks; `overlay` for reading.
   */
  action(target: Dict, index: number, cell: Cell): Dict {
    const names = this.verbs(target);
    if (names.length === 0) {
      return {};
    }
    const verb = names[index % names.length];
    if (target.type === "ground") {
      return { do: "walk", pos: target.pos };
    }
    if (Object.values(STOP_VERBS).includes(verb) && "using" in target) {
      return { do: "stop" };
    }
    let capability = "";
    for (const c of target.capabilities as string[]) {
      if (Interact.verb(target.kind, c) === verb) {
        capability = c;
      }
    }
    if (capability === "watch") {
      return { do: "watch" };
    }
    if (capability === "" || !KEPT.includes(capability)) {
      return { do: "inspect" };
    }
    const use = { target: target.target, capability, anchor: target.anchor };
    const out: Dict = { do: "use", use, go: null, overlay: capability === "read" };
    if (target.type !== "placement" && target.type !== "seat") {
      return out;
    }
    const thing: Dict = target.thing;
    // From the place aimed at, as `candidateOf` chose what to offer, so
    // acting uses the anchor offered, not one nearer the player.
    const anchor = this.anchorFor(thing, capability, target.anchor, target.pos);
    use.anchor = anchor;
    if ((target.using ?? "") === capability || this.atAnchor(thing, anchor, cell)) {
      return out;
    }
    if (thing.type === "seat") {
      out.go = { type: "Seat", seat: thing.target };
    } else {
      const nav = this.nav as NavQuery;
      out.go = { type: "Point", pos: Interact.pointOf(this.goTo(thing, anchor, nav.centre(cell))) };
    }
    return out;
  }

  /**
   * The anchor where `capability` happens on `thing`: `preferred` when it is
   * of the capability's anchor type and no one else holds it, else the
   * nearest to `from` (cm) that is and is free (a fountain rim's free
   * place); with none free, `preferred` or the nearest of the type, which
   * `candidateOf` then does not offer. A room seat is sat on at its own
   * anchor (the seat rules decide who may), and a workstation's computer
   * used at its use anchor, at the same point.
   */
  anchorFor(thing: Dict, capability: string, preferred: number, from: Vec2): number {
    let type = "";
    for (const c of this.kinds[thing.kind]?.capabilities ?? []) {
      if (c.name === capability && (c.at ?? null) !== null) {
        type = String(c.at);
      }
    }
    if (thing.type === "seat") {
      for (const a of thing.anchors) {
        if (a.type === type) {
          return a.index;
        }
      }
      return thing.anchors[0].index;
    }
    if (Interact.anchorType(thing, preferred) === type && !this.heldByAnother(thing, preferred)) {
      return preferred;
    }
    let nearest = -1;
    let nearestD = Infinity;
    let free = -1;
    let freeD = Infinity;
    for (const a of thing.anchors) {
      if (a.type !== type) {
        continue;
      }
      const d = (a.pos as Vec2).distanceTo(from);
      if (d < nearestD) {
        nearestD = d;
        nearest = a.index;
      }
      if (d < freeD && !this.heldByAnother(thing, a.index)) {
        freeD = d;
        free = a.index;
      }
    }
    if (free >= 0) {
      return free;
    }
    if (Interact.anchorType(thing, preferred) === type || nearest < 0) {
      return preferred;
    }
    return nearest;
  }

  /** Where the player walks to use `thing`'s anchor `anchor` (cm): a display's nearest stand anchor, else the anchor itself. */
  goTo(thing: Dict, anchor: number, from: Vec2): Vec2 {
    let at: Vec2 = thing.pos;
    for (const a of thing.anchors) {
      if (a.index === anchor) {
        at = a.pos;
      }
    }
    if (Interact.anchorType(thing, anchor) !== "display") {
      return at;
    }
    let best = Infinity;
    let stand = at;
    for (const a of thing.anchors) {
      if (a.type === "stand" && (a.pos as Vec2).distanceTo(from) < best) {
        best = (a.pos as Vec2).distanceTo(from);
        stand = a.pos;
      }
    }
    return stand;
  }

  /**
   * Whether a player on `cell` is where `thing`'s anchor `anchor` asks, as
   * the core decides (city-core interact::at_anchor): on a sit or use
   * anchor's own cell; for a display, on one of its stand anchors or a
   * walkable neighbour of it within 45° of its outward normal; on a stand
   * anchor's cell.
   */
  atAnchor(thing: Dict, anchor: number, cell: Cell): boolean {
    const nav = this.nav as NavQuery;
    for (const a of thing.anchors) {
      if (a.index !== anchor) {
        continue;
      }
      const at = nav.cellOf(a.pos);
      if (a.type === "display") {
        for (const s of thing.anchors) {
          if (s.type === "stand" && cellEq(nav.cellOf(s.pos), cell)) {
            return true;
          }
        }
        const d = { x: cell.x - at.x, y: cell.y - at.y };
        if (Math.max(Math.abs(d.x), Math.abs(d.y)) !== 1 || !nav.walkable(cell)) {
          return false;
        }
        const off = posmod(roundi(radToDeg(Math.atan2(d.x, -d.y))) - Math.trunc(a.facing), 360);
        return Math.min(off, 360 - off) <= 45;
      }
      return cellEq(cell, at);
    }
    return false;
  }

  static pointOf(p: Vec2): { x: number; z: number } {
    return { x: roundi(p.x), z: roundi(p.y) };
  }

  // ---- Buildings and the ground ----

  /**
   * A building's doors out of it (CityGeometry.buildings), each as its room
   * and the ends of its span along the wall, in metres.
   */
  static doorSpans(b: CityGeometry.Building, kinds: Readonly<Record<string, Dict>>): Dict[] {
    const fp = b.footprint;
    const ids = b.rooms.map((r) => r.id);
    const out: Dict[] = [];
    for (const r of b.rooms) {
      for (const door of r.doors ?? []) {
        if ((door.pos ?? null) === null || ids.includes(door.to)) {
          continue;
        }
        const at = CityGeometry.ptM(door.pos);
        const half = CityGeometry.doorWidth(door, kinds[b.kind] ?? {}, true) / 2.0;
        // A door on the footprint's west or east side runs north to south.
        const along = Math.abs(at.x - fp.x) < 0.01 || Math.abs(at.x - fp.endX) < 0.01 ? new Vec2(0, 1) : new Vec2(1, 0);
        out.push({ room: String(r.id), a: at.sub(along.mul(half)), b: at.add(along.mul(half)) });
      }
    }
    return out;
  }

  /**
   * The room "Go in" enters for a building `hit` (FpvCamera.aim's): the room
   * behind the door whose span is nearest the hit's point, within
   * GO_IN_REACH_M; with no door that near, the building's first room; ""
   * for none.
   */
  goInRoom(hit: Dict): string {
    for (const b of this.buildings) {
      if (b.id !== hit.id || b.rooms.length === 0) {
        continue;
      }
      let room = String(b.rooms[0]);
      const p = hit.point;
      if (p instanceof Vec2) {
        let nearest = Infinity;
        for (const door of b.doors) {
          const d = p.distanceTo(closestPointToSegment(p, door.a, door.b));
          if (d <= GO_IN_REACH_M && d < nearest) {
            nearest = d;
            room = door.room;
          }
        }
      }
      return room;
    }
    return "";
  }

  /**
   * Where "Walk here" walks for a ground `hit`: its point, or from inside a
   * building the nearest cell of that building's own floor, never ground
   * beyond its walls. Centimetres.
   */
  walkHere(hit: Dict): Vec2 {
    const at = (hit.point as Vec2).mul(100.0);
    for (const b of this.buildings) {
      if (b.id === hit.inside && this.nav !== null) {
        const c = this.nav.nearestFloor(at, b.rooms);
        if (c !== null) {
          return this.nav.centre(c);
        }
      }
    }
    return at;
  }
}

function cellEq(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}
