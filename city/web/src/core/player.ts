// Follows city/godot/core/player.gd.
//
// The local player. It joins the world as a registered person or an
// anonymous observer, and walks in two ways:
// - **Steering** (WASD, the left stick) is predicted. The avatar steps at
//   once, cell by cell, at the core's pace of five cells a tick, and only
//   where the core will accept the step: the same grid (NavQuery), and for
//   a registered player no cell another public occupant holds. Each tick's
//   cells go to the core as one `Steer` on the tick boundary.
// - **A click** sends `Go` and is not predicted: the avatar follows its
//   trail one tick behind, like everyone else.
// It rides the tram too: on a platform `board` waits for the next tram
// there, or boards one standing with its doors open, and aboard `alight`
// steps off at a stop. Aboard it is in the city but not on the ground.
// It uses things with one command, `Use` (see Interact): at once where it
// stands, or after a Go to the thing's anchor (`goThenUse`), sent when
// that walk ends; `stopUsing` ends a use.
// Every projection confirms or corrects the prediction. On a correction the
// prediction rebases on the core's cell and the display eases there over
// EASE_S, never jumping. Positions are ground-plane centimetres (x, z).

import type { Dict } from "./gd";
import { Vec2, isEqualApprox, lerpf, moveToward, roundi, snappedf } from "./gd";
import { point } from "./motion";
import type { Cell } from "./nav_query";
import { CELL, NavQuery } from "./nav_query";
import { Signal } from "./ui/screen";

/** The core's pace: a walker takes at most five cells a tick. */
export const STEPS_PER_TICK = 5;
/** A correction eases out over this many seconds. */
export const EASE_S = 0.25;
/**
 * How far off the steered line a step may slide round something in the
 * way: up to about 84°, so a walk slides along a wall or round a post it
 * meets at an angle, but one steered straight into a wall stops.
 */
export const SLIDE_COS = 0.1;
/** Steering that turns by more than 10° starts a new line. */
export const TURN_COS = 0.985;
/**
 * How long the drawn avatar takes to follow a sideways shift of its cells
 * while walking (the staircase is shorter-lived, so it is smoothed out).
 */
export const SIDE_TAU_S = 0.3;
/** How fast it settles sideways onto its cell at rest, in cm a second. */
export const SIDE_SETTLE_CM_S = 60.0;
/**
 * A steered walk waits at each tick boundary for the core to take its
 * steps; it stays in its walk that long rather than flickering to a stand.
 */
export const WALK_HOLD_S = 0.2;
/** Looks cycle through the crowd's eight outfits and four hair styles. */
export const OUTFITS = 8;
export const HAIRS = 4;
export const NEIGHBOURS: readonly Cell[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
];

/** What the world module answers a join, a command, a board and so on with. */
export interface PlayerWorld {
  join(as: string, look: string): string;
  command(json: string): string;
  board(): string;
  alight(): string;
  leave(): string;
}

/** A Use: {target, capability, anchor}. */
export interface UseOrder {
  target: string;
  capability: string;
  anchor: number;
}

interface Waiting {
  use: UseOrder;
  arrived: (c: Cell) => boolean;
  walked: boolean;
}

export function cellEq(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

function cellAdd(a: Cell, b: Cell): Cell {
  return { x: a.x + b.x, y: a.y + b.y };
}

function asCell(v: Cell): Vec2 {
  return new Vec2(v.x, v.y);
}

function parse(json: string): Dict | null {
  try {
    const r = JSON.parse(json);
    return r !== null && typeof r === "object" && !Array.isArray(r) ? r : null;
  } catch {
    return null;
  }
}

function isDict(v: unknown): v is Dict {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export class Player {
  static readonly STEPS_PER_TICK = STEPS_PER_TICK;
  static readonly EASE_S = EASE_S;
  static readonly OUTFITS = OUTFITS;
  static readonly HAIRS = HAIRS;

  /** A Use sent as the Go walking to its anchor ended (see `goThenUse`). */
  readonly used = new Signal<[UseOrder]>();

  /** The world joined. */
  world: PlayerWorld | null = null;
  /** Our occupant's city ID once joined, else "". */
  id = "";
  /** "registered" or "observer". */
  as = "registered";
  /** "OUTFIT,HAIR". */
  look = "";
  /** Ticks per real second: the driver's speed, or 0 while paused. */
  speed = 1.0;
  /**
   * The fewest cells a press of a steering key walks, so a tap is a 1 m
   * nudge in the overhead views; 0 for none.
   */
  nudgeCells = 4;
  /** The grid prediction walks on. */
  nav: NavQuery = new NavQuery();
  /** Our occupant's latest view in our own projection, or {} when absent. */
  view: Dict = {};
  /** True while the core has us in the city with a position on the ground. */
  present = false;
  /**
   * True while we ride a tram (the projection's `aboard`): still in the
   * city, but not on the ground.
   */
  aboard = false;
  /** True while we wait on a platform for a tram (our view's `waiting_for`). */
  waiting = false;
  /** The room the last `goRoom` asked for, for tests; "" before any. */
  lastGoRoom = "";
  /** The cell the prediction stands on, or is stepping to. */
  cell: Cell = { x: 0, y: 0 };
  /**
   * The room the last steered step would have gone into but for the room
   * being closed to the player (full, or queued for by others), as the core
   * refuses it (`RoomFull`); "" when the step ahead was not that.
   */
  turnedAway = "";
  /** Following a Go walk's trail rather than predicting. */
  following = false;
  /** Where the avatar is shown now. */
  shown = new Vec2();

  /** The centre of the cell the current step leaves, and how far along it is. */
  private from = new Vec2();
  private progress = 1.0;
  /** Cells stepped since the last tick boundary, not yet sent. */
  private pending: Cell[] = [];
  /**
   * A Go (or a Board) asked for while steered steps were unsent: it goes
   * once they have been walked, so it starts where the avatar is shown.
   */
  private goLater: Dict = {};
  /** Seconds the prediction has stood between steps. */
  private stillS = 0.0;
  /** A correction still being eased out, and how fast (cm a second). */
  private offset = new Vec2();
  private easeRate = 0.0;
  /**
   * Steering follows a line from where it began, so any angle is walked
   * faithfully on the grid of eight directions.
   */
  private anchor = new Vec2();
  private anchorDir = new Vec2();
  private steering = false;
  private nudgeDir = new Vec2();
  private side = new Vec2();
  private sideQ = 0.0;
  private lastDrawn = new Vec2();
  private drawnOnce = false;
  private nudgeLeft = 0;
  /** The look to join again with once the avatar has left, or "". */
  private nextLookPending = "";
  /** Seats someone holds or that are reserved, from the last projection. */
  private readonly unavailable = new Set<string>();
  /**
   * Anchors others use, as "<target>#<anchor>", from the last projection.
   */
  private readonly heldAnchors = new Set<string>();
  /**
   * The Use to send once the Go to its anchor has walked there, or null
   * (see goThenUse).
   */
  private useOnArrival: Waiting | null = null;
  /** The capability of the last Use sent, for a refusal's notice. */
  lastUse = "";
  /**
   * Whether the last Use was sent from short of its anchor because someone
   * else holds it: the core, checking where the player stands before who
   * holds the anchor, refuses it as NotAtAnchor, and the notice says the
   * anchor is taken.
   */
  lastUseHeld = false;

  get observer(): boolean {
    return this.as === "observer";
  }

  /** Whether the avatar is walking now, predicted or on a trail. */
  get walking(): boolean {
    return this.following ? this.onTrail() : this.progress < 1.0 || (this.steering && this.stillS < WALK_HOLD_S);
  }

  /**
   * The way the avatar walks now, or zero at rest: the way it is steered
   * (the grid's staircase of steps would turn it 45° at every step).
   */
  get heading(): Vec2 {
    if (this.following || !this.walking) {
      return new Vec2();
    }
    if (!this.nudgeDir.isZero()) {
      return this.nudgeDir.clone();
    }
    return this.nav.centre(this.cell).sub(this.from).normalized();
  }

  /**
   * Joins `world` as `as` ("registered" or "observer") with `look`
   * ("OUTFIT,HAIR"). Returns the bridge's answer: {ok, id} or {error}.
   */
  join(world: PlayerWorld, as: string, look: string): Dict {
    this.world = world;
    this.as = as;
    this.look = look;
    const r = parse(world.join(this.as, this.look));
    if (r === null) {
      return { error: { code: "bad-reply", message: "the bridge did not answer in JSON" } };
    }
    if (r.ok === true) {
      this.id = String(r.id);
    }
    return r;
  }

  /**
   * Takes in our own projection: where the core has us, and (for a
   * registered player) which cells other public occupants hold.
   */
  observe(p: Dict, nav: NavQuery): void {
    this.nav = nav;
    this.view = Player.ownView(p, this.id);
    this.aboard = Player.isAboard(p, this.id);
    this.waiting = (this.view.waiting_for ?? null) !== null;
    this.unavailable.clear();
    for (const room of p.rooms ?? []) {
      for (const seat of room.seats ?? []) {
        if (seat.reserved === true) {
          this.unavailable.add(String(seat.id));
        }
      }
    }
    this.heldAnchors.clear();
    for (const v of Player.viewsOf(p)) {
      if ((v.seat ?? null) !== null && v.id !== this.id) {
        this.unavailable.add(String(v.seat));
      }
      const using = v.using;
      if (isDict(using) && v.id !== this.id && Player.holdsCells(v)) {
        this.heldAnchors.add(`${using.target}#${Math.trunc(Number(using.anchor))}`);
      }
    }
    if (this.nextLookPending !== "" && Object.keys(this.view).length === 0) {
      this.joinAgain();
    }
    const held: Cell[] = [];
    if (!this.observer) {
      for (const v of Player.viewsOf(p)) {
        if (v.id !== this.id && (v.pos ?? null) !== null && Player.holdsCells(v)) {
          held.push(nav.cellOf(point(v.pos)));
        }
      }
    }
    nav.setHeld(held);
    nav.setClosed(this.observer ? [] : Player.closedRooms(p, this.id));
    if (Object.keys(this.view).length === 0 || (this.view.pos ?? null) === null || this.aboard) {
      this.present = false;
      this.pending = [];
      this.goLater = {};
      this.useOnArrival = null;
      return;
    }
    const wasFollowing = this.following;
    // The steps that end a Go walk are still replayed over the next tick: it
    // follows them to the end rather than gliding on without steps.
    this.following = (Boolean(this.view.moving ?? false) || (wasFollowing && this.onTrail())) && !this.steering;
    this.reconcile(point(this.view.pos));
    if (wasFollowing && !this.following) {
      this.takeOver();
    }
    this.useIfArrived();
  }

  /**
   * Once the walk to a waiting Use's anchor is over (seen under way and
   * now stopped, or never needed), sends the Use when the player stands
   * where the anchor asks. Stopped short, it is dropped, unless someone
   * else holds the anchor: then it goes, for the core's refusal to tell the
   * player why.
   */
  private useIfArrived(): void {
    if (this.useOnArrival === null || Object.keys(this.goLater).length > 0) {
      return;
    }
    if (this.onTrail()) {
      this.useOnArrival.walked = true;
      return;
    }
    const there = this.useOnArrival.arrived(this.cell);
    if (!there && !this.useOnArrival.walked) {
      return;
    }
    const use = this.useOnArrival.use;
    this.useOnArrival = null;
    // Held: another's use of the anchor, or a seat taken or reserved.
    const taken = this.takenAnchors();
    const held = (!there && taken.has(`${use.target}#${Math.trunc(use.anchor)}`)) || (!there && taken.has(use.target));
    if (there || held) {
      this.use(use.target, use.capability, Math.trunc(use.anchor));
      this.lastUseHeld = held;
      if (there) {
        this.used.emit(use);
      }
    }
  }

  /** Confirms or corrects the prediction with the core's position. */
  reconcile(corePos: Vec2): void {
    const c = this.nav.cellOf(corePos);
    if (!this.present) {
      this.present = true;
      this.restOn(c);
      this.shown = this.nav.centre(c);
      return;
    }
    if (cellEq(c, this.cell)) {
      return;
    }
    this.restOn(c);
    if (!this.following) {
      // The core disagreed: whatever the last press still owed is dropped.
      this.nudgeLeft = 0;
      this.takeOver();
    }
  }

  /**
   * Moves the prediction on by `delta` real seconds, steering along the
   * ground direction `steer` (zero for none), and returns where to show the
   * avatar. While following a Go walk it shows `trailPos`, where the trail
   * replay has the avatar now, when given.
   */
  predict(delta: number, steer: Vec2, nav: NavQuery, trailPos: Vec2 | null = null): Vec2 {
    this.nav = nav;
    if (!this.present) {
      return this.shown;
    }
    const steering = !steer.isZero() && this.nextLookPending === "";
    if (!steering) {
      steer = new Vec2();
    }
    if (steering && !this.steering) {
      this.nudgeLeft = this.nudgeCells;
      // Steering again takes over from a Go still waiting to be sent, and
      // from a use waiting on a walk.
      this.goLater = {};
      this.useOnArrival = null;
    }
    if (steering) {
      this.nudgeDir = steer.normalized();
    }
    this.steering = steering;
    if (this.following) {
      if (!steering) {
        if (trailPos !== null) {
          this.shown = trailPos;
        }
        return this.shown;
      }
      this.following = false;
      this.takeOver();
    }
    const wasProgress = this.progress;
    this.walk(delta * this.speed, steer.normalized());
    this.stillS = this.progress < 1.0 || this.progress !== wasProgress ? 0.0 : this.stillS + delta;
    this.offset = moveTowardVec(this.offset, new Vec2(), this.easeRate * delta);
    this.shown = this.onLine(this.from.lerp(this.nav.centre(this.cell), this.progress), delta).add(this.offset);
    return this.shown;
  }

  /**
   * A steered walk is drawn smoothly across the line it follows: the grid
   * walks an off-axis line as a staircase of straight and diagonal steps, so
   * the drawn avatar keeps its place along the walk exactly but eases its
   * sideways position, which irons out the staircase and glides round
   * anything it slides past; at rest it settles onto its cell.
   */
  private onLine(raw: Vec2, delta: number): Vec2 {
    const along = this.anchorDir.normalized();
    if (!along.isZero()) {
      const n = new Vec2(-along.y, along.x);
      if (!(isEqualApprox(n.x, this.side.x) && isEqualApprox(n.y, this.side.y))) {
        // A new heading starts from where the avatar is drawn.
        this.side = n;
        this.sideQ = (this.drawnOnce ? this.lastDrawn : raw).dot(n);
      }
    } else {
      this.side = new Vec2();
    }
    if (this.side.isZero()) {
      this.lastDrawn = raw;
      this.drawnOnce = true;
      return raw;
    }
    const q = raw.dot(this.side);
    if (this.steering || this.nudgeLeft > 0 || this.progress < 1.0) {
      this.sideQ = lerpf(this.sideQ, q, 1.0 - Math.exp(-delta / SIDE_TAU_S));
    } else {
      this.sideQ = moveToward(this.sideQ, q, SIDE_SETTLE_CM_S * delta);
    }
    this.lastDrawn = raw.add(this.side.mul(this.sideQ - q));
    this.drawnOnce = true;
    return this.lastDrawn;
  }

  /** Drops the sideways smoothing when the prediction is re-based. */
  private forgetSide(): void {
    this.side = new Vec2();
    this.drawnOnce = false;
  }

  /** The cells stepped since the last tick boundary; clears them. */
  cellsThisTick(): Cell[] {
    const out = [...this.pending];
    this.pending = [];
    return out;
  }

  /** On a tick boundary: sends this tick's cells as one Steer, and returns them. */
  submitTick(): Cell[] {
    const cells = this.cellsThisTick();
    if (cells.length > 0 && this.id !== "" && this.nextLookPending === "") {
      this.command({ type: "Steer", occupant: this.id, cells: cells.map((c) => Player.pointOf(this.nav.centre(c))) });
    } else if (Object.keys(this.goLater).length > 0) {
      const go = this.goLater;
      this.goLater = {};
      this.command(go);
    }
    return cells;
  }

  /** Walks to a ground point (Go, not predicted). */
  goPoint(posCm: Vec2): Dict {
    return this.go({ type: "Point", pos: Player.pointOf(posCm) });
  }

  /** Walks to a seat and sits (Go, not predicted). */
  goSeat(seat: string): Dict {
    return this.go({ type: "Seat", seat });
  }

  /** Walks into a room, through its admission (Go, not predicted). */
  goRoom(room: string): Dict {
    this.lastGoRoom = room;
    return this.go({ type: "Room", room });
  }

  /** Stops a Go walk where it has got to. */
  cancel(): void {
    this.nudgeLeft = 0;
    this.goLater = {};
    this.useOnArrival = null;
    if (this.following && this.view.moving === true) {
      this.command({ type: "Steer", occupant: this.id, cells: [] });
    }
  }

  /**
   * A on a tram platform: waits there for the next tram, or boards the one
   * standing there with its doors open (the core decides which). Steps not
   * yet sent go first, so the core boards the player where it is shown.
   * Returns the bridge's answer.
   */
  board(): Dict {
    if (this.world === null || this.id === "") {
      return { error: { code: "not-joined", message: "join first" } };
    }
    this.nudgeLeft = 0;
    this.useOnArrival = null;
    if (this.pending.length > 0) {
      this.goLater = { type: "Board", occupant: this.id };
      return { ok: true, deferred: true };
    }
    this.goLater = {};
    return Player.reply(this.world.board());
  }

  /** A aboard a tram standing at a stop with its doors open: steps off there. */
  alight(): Dict {
    if (this.world === null || this.id === "") {
      return { error: { code: "not-joined", message: "join first" } };
    }
    return Player.reply(this.world.alight());
  }

  /**
   * Uses `capability` at anchor `anchor` of `target` (a placement, seat,
   * room or line ID) now: the core checks the player stands where the
   * anchor asks. Steps not yet sent go first, as for a Go, so the use
   * begins where the avatar is shown. Returns the bridge's answer.
   */
  use(target: string, capability: string, anchor: number): Dict {
    if (this.world === null || this.id === "") {
      return { error: { code: "not-joined", message: "join first" } };
    }
    this.nudgeLeft = 0;
    this.useOnArrival = null;
    this.lastUse = capability;
    this.lastUseHeld = false;
    if (capability === "enter") {
      this.lastGoRoom = target;
    }
    const command = { type: "Use", occupant: this.id, target, capability, anchor };
    if (this.pending.length > 0) {
      // A Steer after it in the same tick would move the player off.
      this.goLater = command;
      return { ok: true, deferred: true };
    }
    this.goLater = {};
    return this.command(command);
  }

  /**
   * Walks to `go` (a Go target: a seat, or an anchor's point) and, once the
   * walk ends where the anchor asks, sends `use`: acting on something out
   * of reach. `arrived` says whether a cell is where the anchor asks
   * (Interact.atAnchor); by default, the Go's own cell. Steering,
   * cancelling, another Go or Use, a refused Go, changing look and leaving
   * the ground drop it.
   */
  goThenUse(go: Dict, use: UseOrder, arrived: ((c: Cell) => boolean) | null = null): Dict {
    const r = this.go(go);
    let goal = "pos" in go ? point(go.pos) : new Vec2();
    if (go.type === "Seat") {
      for (const s of this.nav.seats) {
        if (s.id === go.seat) {
          goal = s.pos;
        }
      }
    }
    const goalCell = this.nav.cellOf(goal);
    this.useOnArrival = { use, arrived: arrived ?? ((c: Cell): boolean => cellEq(c, goalCell)), walked: false };
    return r;
  }

  /** Drops a Use still waiting on a walk (its Go was refused). */
  forgetUse(): void {
    this.useOnArrival = null;
  }

  /** Whether a Use waits on a walk to its anchor. */
  useWaiting(): boolean {
    return this.useOnArrival !== null;
  }

  /** Ends what the player uses: stands up from a seat, stops reading. */
  stopUsing(): Dict {
    // Seated or using, it is sent even while the player is not shown
    // present for a moment: held back, it would strand them at the desk.
    const engaged = (this.view.seat ?? null) !== null || isDict(this.view.using);
    if (this.id === "" || !(this.present || engaged) || this.nextLookPending !== "") {
      return {};
    }
    this.useOnArrival = null;
    return this.command({ type: "StopUsing", occupant: this.id });
  }

  /** Seats taken or reserved as of the last projection. */
  unavailableSeats(): Set<string> {
    return this.unavailable;
  }

  /**
   * What others hold as of the last projection, for Interact.taken: the
   * seats taken or reserved (seat IDs) and the anchors others use
   * ("<target>#<anchor>").
   */
  takenAnchors(): Set<string> {
    return new Set([...this.unavailable, ...this.heldAnchors]);
  }

  /**
   * What the player is doing, for the HUD: joining, aboard (a tram),
   * waiting for the tram, walking, queued at N, sitting, reading, standing,
   * or changing look.
   */
  status(): string {
    if (this.nextLookPending !== "") {
      return "changing look";
    }
    if (Object.keys(this.view).length === 0) {
      return "joining";
    }
    if (this.aboard) {
      return "aboard";
    }
    if (this.waiting) {
      return "waiting for the tram";
    }
    const queue = this.view.queue ?? null;
    if (queue !== null) {
      return `queued at ${Math.trunc(Number(queue.position))}`;
    }
    const using = this.view.using;
    if ((this.view.seat ?? null) !== null || (isDict(using) && using.capability === "sit")) {
      return "sitting";
    }
    if (isDict(using) && using.capability === "read") {
      return "reading";
    }
    return this.walking ? "walking" : "standing";
  }

  /**
   * L: joins again with the next look. The core cannot restyle an occupant
   * who is present, so the avatar leaves, and joins again once it is gone.
   */
  cycleLook(): void {
    if (this.id === "" || this.nextLookPending !== "" || this.world === null) {
      return;
    }
    const r = parse(this.world.leave());
    if (r !== null && r.ok === true) {
      this.nextLookPending = Player.nextLook(this.look);
      this.pending = [];
      this.goLater = {};
      this.useOnArrival = null;
      this.nudgeLeft = 0;
    }
  }

  /** The look after `current` ("OUTFIT,HAIR"): the next hair, then the next outfit. */
  static nextLook(current: string): string {
    const parts = current.split(",");
    const valid = (s: string | undefined): boolean => s !== undefined && /^[+-]?\d+$/.test(s.trim());
    let outfit = valid(parts[0]) ? parseInt(parts[0], 10) : 0;
    let hair = valid(parts[1]) ? parseInt(parts[1], 10) : 0;
    hair += 1;
    if (hair >= HAIRS) {
      hair = 0;
      outfit = (outfit + 1) % OUTFITS;
    }
    return `${outfit},${hair}`;
  }

  private joinAgain(): void {
    const r = this.world !== null ? parse(this.world.join(this.as, this.nextLookPending)) : null;
    if (r !== null && r.ok === true) {
      this.look = this.nextLookPending;
    } else {
      console.warn(`player: could not join again: ${JSON.stringify(r)}`);
    }
    this.nextLookPending = "";
    this.present = false;
  }

  // ---- Projections ----

  /**
   * Who sits at or uses each thing in `p`: its target (a seat's or a
   * placement's ID) -> their view. A view's `using` says it, as the core
   * shows it: a seat counts once its occupant is sat there, not while they
   * walk to it (`seat` is set from the moment the seat is taken).
   */
  static usersByTarget(p: Dict): Map<string, Dict> {
    const out = new Map<string, Dict>();
    for (const v of Player.viewsOf(p)) {
      const using = v.using;
      if (isDict(using) && String(using.target ?? "") !== "" && !out.has(String(using.target))) {
        out.set(String(using.target), v);
      }
    }
    return out;
  }

  /** Every occupant view in a projection. */
  static viewsOf(p: Dict): Dict[] {
    const out: Dict[] = [...(p.in_transit ?? [])];
    for (const room of p.rooms ?? []) {
      out.push(...(room.occupants ?? []), ...(room.waiting ?? []));
    }
    return out;
  }

  /**
   * `who`'s own view: on the ground, queued at a door, walking between
   * rooms, or aboard a tram (the projection's `aboard`). Empty once it has
   * left the city, or while it waits beyond the city for its tram in.
   */
  static ownView(p: Dict, who: string): Dict {
    const all = Player.viewsOf(p);
    all.push(...(p.aboard ?? []));
    return all.find((v) => v.id === who) ?? {};
  }

  /**
   * Whether `who` is aboard a tram in `p`: still in the city, but not on
   * the ground. Riders are listed apart from every room (`aboard`).
   */
  static isAboard(p: Dict, who: string): boolean {
    return (p.aboard ?? []).some((v: Dict) => v.id === who);
  }

  /**
   * Whether an occupant holds its cell: everyone public does; private
   * personal agents and anonymous observers are overlays and hold nothing.
   */
  static holdsCells(v: Dict): boolean {
    const kind: Dict = v.kind ?? {};
    return kind.type !== "PersonalAgent" && !(kind.type === "Human" && kind.tier === "Observer");
  }

  // ---- Stepping ----

  private walk(ticks: number, steer: Vec2): void {
    let left = ticks;
    while (left > 0.0) {
      if (this.progress < 1.0) {
        const rest = (1.0 - this.progress) / STEPS_PER_TICK;
        if (left < rest) {
          this.progress += left * STEPS_PER_TICK;
          return;
        }
        left -= rest;
        this.progress = 1.0;
      }
      const dir = !steer.isZero() ? steer : this.nudgeLeft > 0 ? this.nudgeDir : new Vec2();
      if (dir.isZero() || this.pending.length >= STEPS_PER_TICK) {
        return;
      }
      const next = this.nextCell(dir);
      if (next === null) {
        this.nudgeLeft = 0;
        return;
      }
      this.from = this.nav.centre(this.cell);
      this.cell = next;
      this.pending.push(next);
      this.progress = 0.0;
      this.nudgeLeft = Math.max(0, this.nudgeLeft - 1);
    }
  }

  /**
   * The neighbour to step to along `dir`, or null. It keeps to the line the
   * steering began on. When that step is not allowed it takes, in this
   * order, and starts the line again from there:
   * - a step into a doorway: through the door into the next room, or onto
   *   its threshold from where walking straight on goes through. So a walk
   *   that meets a doorway at an angle, or at its very jamb, goes in rather
   *   than sliding along the threshold or the wall and on past it (a
   *   diagonal between rooms is never allowed);
   * - pushed straight into the wall one cell beside a doorway, a side step
   *   in front of it, as the jamb would guide in a body that wide;
   * - a slide up to about 84° off, round what is in the way.
   */
  private nextCell(dir: Vec2): Cell | null {
    const nav = this.nav;
    // A new direction, or one that has left the line by more than a cell,
    // starts a new line here; a stick's small wobbles only turn the line.
    if (this.anchorDir.isZero() || this.anchorDir.dot(dir) < TURN_COS || Math.abs(dir.cross(nav.centre(this.cell).sub(this.anchor))) > CELL) {
      this.anchor = nav.centre(this.cell);
    }
    this.anchorDir = dir;
    const ranked: [number, number, number][] = [];
    for (let k = 0; k < NEIGHBOURS.length; k++) {
      const off = NEIGHBOURS[k];
      const ahead = asCell(off).normalized().dot(dir);
      if (ahead < SLIDE_COS) {
        continue;
      }
      const away = Math.abs(dir.cross(nav.centre(cellAdd(this.cell, off)).sub(this.anchor)));
      ranked.push([snappedf(away, 0.01), -ahead, k]);
    }
    ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    // The prediction refuses a step into a closed room itself, so the core
    // never sends back why: the room is kept here for the notice whenever a
    // step the walk would have taken instead is refused only because the
    // room is closed. That is any step ranked ahead of every allowed slide,
    // and any step through a doorway, which goes before a slide.
    this.turnedAway = "";
    let slide: Cell | null = null;
    for (let n = 0; n < ranked.length; n++) {
      const step = NEIGHBOURS[ranked[n][2]];
      const c = cellAdd(this.cell, step);
      const allowed = this.mayStep(this.cell, c);
      if (allowed && n === 0) {
        return c;
      }
      let closed = this.closedThroughDoor(this.cell, step);
      if (closed === "" && slide === null && this.refusedAsClosed(this.cell, c)) {
        closed = nav.roomAt(c);
      }
      if (closed !== "") {
        this.turnedAway = closed;
      }
      if (!allowed) {
        continue;
      }
      if (this.leadsThroughDoor(this.cell, step)) {
        this.anchor = nav.centre(c);
        return c;
      }
      if (slide === null) {
        slide = c;
      }
    }
    const beside = this.besideDoorway(dir);
    if (beside !== null) {
      this.anchor = nav.centre(beside);
      return beside;
    }
    if (slide !== null) {
      this.anchor = nav.centre(slide);
    }
    return slide;
  }

  /**
   * Whether a steered step from `a` to its neighbour `b` is one the core
   * takes: on the grid, onto no cell someone holds, and into no room
   * closed to the player past its door span.
   */
  private mayStep(a: Cell, b: Cell): boolean {
    return this.nav.canStep(a, b) && !this.nav.isHeld(b) && this.nav.enterable(a, b);
  }

  /** Whether the step from `a` to its neighbour `b` is refused only because `b` lies in a room closed to the player. */
  private refusedAsClosed(a: Cell, b: Cell): boolean {
    return this.nav.canStep(a, b) && !this.nav.isHeld(b) && !this.nav.enterable(a, b);
  }

  /**
   * The closed room that walking straight on from `from` by `step` would go
   * into through a door, were it open; else "".
   */
  private closedThroughDoor(from: Cell, step: Cell): string {
    const nav = this.nav;
    let at = from;
    // A span reaches two cells either side of its door.
    for (let k = 0; k < 4; k++) {
      const next = cellAdd(at, step);
      if (!nav.inDoorSpan(next) || !nav.canStep(at, next) || nav.isHeld(next)) {
        return "";
      }
      if (!nav.enterable(at, next)) {
        return nav.roomAt(next);
      }
      if (nav.roomAt(next) !== nav.roomAt(at)) {
        return "";
      }
      at = next;
    }
    return "";
  }

  /**
   * When the walk along `dir` is pushed straight into a wall, the side step
   * that brings it in front of a doorway one cell away, from where walking
   * on along `dir` goes through the door; else null.
   */
  private besideDoorway(dir: Vec2): Cell | null {
    const nav = this.nav;
    const into: Cell = Math.abs(dir.x) >= Math.abs(dir.y) ? { x: Math.sign(dir.x), y: 0 } : { x: 0, y: Math.sign(dir.y) };
    if (nav.canStep(this.cell, cellAdd(this.cell, into))) {
      return null;
    }
    for (let k = 0; k < 4; k++) {
      const side = NEIGHBOURS[k];
      // Only a sideways step: never back from where the walk heads.
      if (Math.abs(asCell(side).dot(dir)) >= SLIDE_COS) {
        continue;
      }
      const front = cellAdd(this.cell, side);
      if (nav.roomAt(front) !== nav.roomAt(this.cell) || !this.mayStep(this.cell, front)) {
        continue;
      }
      if (this.leadsThroughDoor(front, into)) {
        return front;
      }
      const closed = this.closedThroughDoor(front, into);
      if (closed !== "") {
        this.turnedAway = closed;
      }
    }
    return null;
  }

  /**
   * Whether walking straight on from `from` by `step` goes through a door
   * into another room, every cell of the way on its span and allowed.
   */
  private leadsThroughDoor(from: Cell, step: Cell): boolean {
    const nav = this.nav;
    let at = from;
    // A span reaches two cells either side of its door.
    for (let k = 0; k < 4; k++) {
      const next = cellAdd(at, step);
      if (!nav.inDoorSpan(next) || !this.mayStep(at, next)) {
        return false;
      }
      if (nav.roomAt(next) !== nav.roomAt(at)) {
        return true;
      }
      at = next;
    }
    return false;
  }

  /**
   * The rooms `me` may not steer into, from outside onto their door span
   * or past it, as the core decides a steer: every room it is not admitted
   * to that it queues for, or that has no space for it (its visible public
   * occupants and unclaimed reserved seats fill its capacity) or a queue it
   * would overtake. The prompt shows these as "Full".
   */
  static closedRooms(p: Dict, me: string): string[] {
    const out: string[] = [];
    for (const room of p.rooms ?? []) {
      const occupants: Dict[] = room.occupants ?? [];
      if (occupants.some((v) => v.id === me)) {
        continue;
      }
      const waiting: Dict[] = room.waiting ?? [];
      const queued = waiting.some((v) => v.id === me);
      const present = occupants.filter((v) => Player.holdsCells(v)).length;
      const sat = new Set<string>();
      for (const v of occupants) {
        if ((v.seat ?? null) !== null) {
          sat.add(String(v.seat));
        }
      }
      const unclaimed = (room.seats ?? []).filter((s: Dict) => s.reserved === true && !sat.has(String(s.id))).length;
      if (queued || waiting.length > 0 || present + unclaimed >= Math.trunc(Number(room.capacity ?? 0))) {
        out.push(String(room.id));
      }
    }
    return out;
  }

  /** Whether the core walked it last tick or is walking it on. */
  private onTrail(): boolean {
    return Boolean(this.view.moving ?? false) || (this.view.trail ?? []).length > 0;
  }

  /** Stands the prediction on `c`, with nothing in flight. */
  private restOn(c: Cell): void {
    this.forgetSide();
    this.cell = c;
    this.from = this.nav.centre(c);
    this.progress = 1.0;
    this.pending = [];
    this.anchorDir = new Vec2();
  }

  /**
   * Makes the prediction the display from here on, easing from where the
   * avatar is shown now.
   */
  private takeOver(): void {
    this.forgetSide();
    this.offset = this.shown.sub(this.from.lerp(this.nav.centre(this.cell), this.progress));
    this.easeRate = this.offset.length() / EASE_S;
  }

  // ---- Commands ----

  private go(target: Dict): Dict {
    this.nudgeLeft = 0;
    this.useOnArrival = null;
    const go = { type: "Go", occupant: this.id, to: target };
    if (this.pending.length > 0) {
      // A Steer applies after a Go in the same tick and would cancel it:
      // the steps already walked are sent at the boundary, and the Go the
      // tick after, from where the avatar stands.
      if (this.world === null || this.id === "") {
        return { error: { code: "not-joined", message: "join first" } };
      }
      this.goLater = go;
      return { ok: true, deferred: true };
    }
    this.goLater = {};
    return this.command(go);
  }

  private command(c: Dict): Dict {
    if (this.world === null || this.id === "") {
      return { error: { code: "not-joined", message: "join first" } };
    }
    const r = parse(this.world.command(JSON.stringify(c)));
    if (r === null || "error" in r) {
      console.warn(`player: ${c.type} refused: ${JSON.stringify(r)}`);
      return r ?? {};
    }
    return r;
  }

  private static reply(json: string): Dict {
    return parse(json) ?? { error: { code: "bad-reply", message: "the bridge did not answer in JSON" } };
  }

  static pointOf(p: Vec2): { x: number; z: number } {
    return { x: roundi(p.x), z: roundi(p.y) };
  }
}

/** Vector2.move_toward. */
function moveTowardVec(from: Vec2, to: Vec2, delta: number): Vec2 {
  const d = to.sub(from);
  const len = d.length();
  return len <= delta || len < 1e-5 ? to.clone() : from.add(d.div(len).mul(delta));
}
