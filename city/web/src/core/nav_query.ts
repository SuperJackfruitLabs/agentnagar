// Follows city/godot/core/nav_query.gd.
//
// The client's copy of the core's walkable grid (city-core `nav.rs`),
// loaded from the `grid` the world's `layoutJson` carries, so prediction
// steps only where the core will accept a step. The core derives the cells
// (rooms less placements and building shells), the door spans and the seat
// cells; this copy only reads them, and follows the cells placement
// commands change (`applyChanges`). The step rules are the core's:
// - a step goes to one of the eight neighbours, never cuts a corner, and
//   crosses between rooms only within a door's span, except that outdoor
//   rooms (open ground) join along any shared edge;
// - a seat's cell is entered only as a walk's last cell, so a steered step
//   never lands on one.
// It also holds the cells other public occupants stand on, which a
// registered player may not step onto.

import type { Dict } from "./gd";
import { Vec2 } from "./gd";
import { point } from "./motion";

export const CELL = 25;

/** A grid cell: column i, row j. */
export interface Cell {
  x: number;
  y: number;
}

function key(c: Cell): string {
  return c.x + "," + c.y;
}

export class NavQuery {
  static readonly CELL = CELL;

  /** The grid's minimum corner, in centimetres. */
  origin: Cell = { x: 0, y: 0 };
  cols = 0;
  rows = 0;
  /** Every room's ID, in the core's order. */
  roomIds: string[] = [];
  /** Every seat: {id, pos (centimetres), room}. */
  seats: { id: string; pos: Vec2; room: string }[] = [];

  /** Whether each room (by number) is open ground. */
  private outdoor: boolean[] = [];
  /** Each cell's room, as an index into roomIds, or -1 off the floor. */
  private room = new Int32Array(0);
  /** cell -> the door spans (by number) it belongs to. */
  private readonly spans = new Map<string, number[]>();
  /** Cells holding a seat's point. */
  private readonly seatCells = new Set<string>();
  /** Cells other public occupants hold. */
  private readonly held = new Set<string>();
  /**
   * Rooms a registered player may not step into past their door span:
   * full, or queued for (the core's rule for steering).
   */
  private readonly closed = new Set<string>();

  /**
   * The grid of a layout from the world's `layoutJson`: its `grid`, and
   * the seats of its rooms. A layout without a grid (no room has a
   * rectangle) gives an empty grid.
   */
  static fromLayout(layout: Dict): NavQuery {
    const nav = new NavQuery();
    nav.load(layout.grid ?? {});
    for (const d of layout.city?.districts ?? []) {
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          for (const seat of r.seats ?? []) {
            if ((seat.pos ?? null) !== null) {
              nav.seats.push({ id: String(seat.id), pos: point(seat.pos), room: String(r.id) });
            }
          }
        }
      }
    }
    return nav;
  }

  private load(grid: Dict): void {
    if (Object.keys(grid).length === 0) {
      return;
    }
    this.origin = { x: Math.trunc(grid.origin.x), y: Math.trunc(grid.origin.z) };
    this.cols = Math.trunc(grid.cols);
    this.rows = Math.trunc(grid.rows);
    for (const id of grid.rooms) {
      this.roomIds.push(String(id));
    }
    for (const open of grid.outdoor) {
      this.outdoor.push(Boolean(open));
    }
    // Only the ground level exists until rooftops arrive. Cells no run
    // reaches stay off the floor: a short grid never walks anyone onto a
    // room the core does not have there.
    this.room = new Int32Array(this.cols * this.rows).fill(-1);
    let k = 0;
    for (const run of grid.levels[0].rooms) {
      const room = Math.trunc(run[0]);
      const n = Math.trunc(run[1]);
      const upTo = Math.min(n, this.room.length - k);
      for (let m = 0; m < upTo; m++) {
        this.room[k + m] = room;
      }
      k += n;
    }
    if (k !== this.room.length) {
      console.error(`nav: the grid's runs cover ${k} cells of its ${this.cols} by ${this.rows}`);
    }
    let number = 0;
    for (const span of grid.spans) {
      for (const c of span.cells) {
        const at = Math.trunc(c[0]) + "," + Math.trunc(c[1]);
        const list = this.spans.get(at);
        if (list === undefined) {
          this.spans.set(at, [number]);
        } else {
          list.push(number);
        }
      }
      number += 1;
    }
    for (const c of grid.seats) {
      this.seatCells.add(Math.trunc(c[0]) + "," + Math.trunc(c[1]));
    }
  }

  /**
   * Takes the core's `grid_changes` from a projection: each names a cell
   * ({i, j}), whether it is walkable now, and for one that is, its room.
   */
  applyChanges(changes: readonly Dict[]): void {
    for (const change of changes) {
      const x = Math.trunc(change.i);
      const y = Math.trunc(change.j);
      if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) {
        continue;
      }
      this.room[y * this.cols + x] = change.walkable === true ? Math.trunc(change.room ?? -1) : -1;
    }
  }

  private roomIndex(c: Cell): number {
    if (c.x < 0 || c.y < 0 || c.x >= this.cols || c.y >= this.rows) {
      return -1;
    }
    return this.room[c.y * this.cols + c.x];
  }

  /** The cell holding a point in centimetres. */
  cellOf(posCm: Vec2): Cell {
    return { x: Math.floor((posCm.x - this.origin.x) / CELL), y: Math.floor((posCm.y - this.origin.y) / CELL) };
  }

  /** A cell's centre in centimetres: whole centimetres, as the core's. */
  centre(c: Cell): Vec2 {
    return new Vec2(this.origin.x + c.x * CELL + Math.trunc(CELL / 2), this.origin.y + c.y * CELL + Math.trunc(CELL / 2));
  }

  walkable(c: Cell): boolean {
    return this.roomIndex(c) >= 0;
  }

  /** The room a cell is floor of, or "". */
  roomAt(c: Cell): string {
    const n = this.roomIndex(c);
    return n >= 0 ? this.roomIds[n] : "";
  }

  inDoorSpan(c: Cell): boolean {
    return this.spans.has(key(c));
  }

  isSeatCell(c: Cell): boolean {
    return this.seatCells.has(key(c));
  }

  /**
   * Whether one step from `a` to its neighbour `b` is one the core allows.
   * A seat's cell is stepped onto only as the walk's `destination`; a
   * steered step onto one the core refuses.
   */
  canStep(a: Cell, b: Cell, destination = false): boolean {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if ((dx === 0 && dy === 0) || Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      return false;
    }
    if (!destination && this.seatCells.has(key(b))) {
      return false;
    }
    const ra = this.roomIndex(a);
    const rb = this.roomIndex(b);
    if (ra < 0 || rb < 0) {
      return false;
    }
    if (dx !== 0 && dy !== 0) {
      const s1 = this.roomIndex({ x: b.x, y: a.y });
      const s2 = this.roomIndex({ x: a.x, y: b.y });
      if (ra === rb && s1 === ra && s2 === ra) {
        return true;
      }
      return s1 >= 0 && s2 >= 0 && this.outdoor[ra] && this.outdoor[rb] && this.outdoor[s1] && this.outdoor[s2];
    }
    if (ra === rb || (this.outdoor[ra] && this.outdoor[rb])) {
      return true;
    }
    const sb = this.spans.get(key(b)) ?? [];
    for (const k of this.spans.get(key(a)) ?? []) {
      if (sb.includes(k)) {
        return true;
      }
    }
    return false;
  }

  /**
   * The walkable cell nearest `posCm` on the floor of one of `rooms`
   * (IDs), within `reach` cells of it, other than a seat's; null for none.
   */
  nearestFloor(posCm: Vec2, rooms: readonly string[], reach = 16): Cell | null {
    const around = this.cellOf(posCm);
    let best: Cell | null = null;
    let bestD = Infinity;
    for (let dj = -reach; dj <= reach; dj++) {
      for (let di = -reach; di <= reach; di++) {
        const c = { x: around.x + di, y: around.y + dj };
        if (!this.seatCells.has(key(c)) && rooms.includes(this.roomAt(c))) {
          const d = this.centre(c).distanceSquaredTo(posCm);
          if (d < bestD) {
            bestD = d;
            best = c;
          }
        }
      }
    }
    return best;
  }

  /** The cells other public occupants hold now. */
  setHeld(cells: readonly Cell[]): void {
    this.held.clear();
    for (const c of cells) {
      this.held.add(key(c));
    }
  }

  isHeld(c: Cell): boolean {
    return this.held.has(key(c));
  }

  /** Which rooms are closed to steering now, by ID. */
  setClosed(rooms: readonly string[]): void {
    this.closed.clear();
    for (const r of rooms) {
      this.closed.add(r);
    }
  }

  /**
   * Whether a step from `from` may end on `c`, as the core decides a
   * steer: anywhere in a room that is not closed; in a closed room only on
   * its door span, and only from its own floor. A step from outside onto a
   * closed room's span is refused (`RoomFull`): a steered entry never
   * queues, so the player stays at the threshold.
   */
  enterable(from: Cell, c: Cell): boolean {
    const room = this.roomAt(c);
    if (!this.closed.has(room)) {
      return true;
    }
    return this.inDoorSpan(c) && this.roomAt(from) === room;
  }

  /** Whether `room` is closed to steering now: full, or queued for. */
  isClosed(room: string): boolean {
    return this.closed.has(room);
  }
}
