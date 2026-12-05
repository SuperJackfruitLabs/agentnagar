// Follows city/godot/tools/collision_audit/audit.gd.
//
// The collision audit: where what a style draws and the core's walkable
// grid disagree (spec §1, success 1). It boots the client on the district
// fixture in one style, reads every solid the style draws in the walking
// band (solids_3d.ts), each named by the placement, seat, building or
// scenery it was drawn for, records a day (walk.ts), and counts:
// - `through`: walkable cells whose centre lies in a drawn solid;
// - `within_10cm`: walkable cells whose centre a solid comes within 10 cm
//   of (the body clearance), through cells included;
// - `walker_pass`: walkers' cell visits over the day that are through
//   cells, steps onto and off one's own seat left out;
// - `player_pass`: the same for the player walked along every street and
//   into every building;
// - `tram_overlap`: walkers ending a tick inside a drawn tram but outside
//   the core's tram footprint;
// - `reverse_blocked`: cells inside a room that the grid blocks although
//   nothing solid is drawn within 10 cm of them, within 3 m of walkable
//   floor. Such ground outside every room is reported
//   (`reverse_outside_rooms`) but not gated (spec §10).
// A seat's own furniture is exempt from `through` and `within_10cm` at the
// cells whose centres lie within its protected square: 25 cm either way of
// its point, in its own frame. A perch (a placement whose kind has sit
// anchors) has the same square round each sit anchor. `reverse_blocked`
// reads every solid. Soft ground (a meadow) is walked through.
//
// Each count comes with its offenders, {kind, placement_id or building and
// mesh or mesh, cell, depth_cm}.
//
// The web client runs in Node here: the module, the fixture and the
// style's files are read from where they live in the repository (as the
// tests read them), and the client boots with no page. Only the 3D styles
// are read (solids_2d.gd is the pixel-art pack's, W7).

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Assets } from "../../src/core/assets";
import { parse } from "../../src/core/args";
import * as CityGeometry from "../../src/core/city_geometry";
import { CityModule } from "../../src/core/city_world";
import type { Dict } from "../../src/core/gd";
import { Rect2, Vec2, degToRad, hashString } from "../../src/core/gd";
import type { Cell, NavQuery } from "../../src/core/nav_query";
import { CELL } from "../../src/core/nav_query";
import { Main } from "../../src/main";
import { Pack3D } from "../../src/styles/pack_3d";
import { StylePack } from "../../src/styles/style_pack";
import { AnimeCelPack } from "../../src/styles/anime_cel/pack";
import { LowpolyTropicalPack } from "../../src/styles/lowpoly_tropical/pack";
import { NeonNoirPack } from "../../src/styles/neon_noir/pack";
import { SolarpunkPack } from "../../src/styles/solarpunk/pack";
import { VoxelPack } from "../../src/styles/voxel/pack";
import type { Solid } from "./solid";
import { Solids3D } from "./solids_3d";
import type { Day } from "./walk";
import { day as recordDay, gridOf } from "./walk";

export const STYLES = ["anime_cel", "solarpunk", "neon_noir", "lowpoly_tropical", "voxel", "pixel_art"];
/** The styles this audit reads: the 3D ones (the pixel-art pack's sprites are read by solids_2d.gd, not ported). */
export const BUILT: Readonly<Record<string, () => StylePack>> = {
  anime_cel: () => new AnimeCelPack(),
  solarpunk: () => new SolarpunkPack(),
  neon_noir: () => new NeonNoirPack(),
  lowpoly_tropical: () => new LowpolyTropicalPack(),
  voxel: () => new VoxelPack(),
};
export const GATES = ["through", "within_10cm", "walker_pass", "player_pass", "tram_overlap", "reverse_blocked"];
/** The walking band, metres above the ground stood on (spec §1). */
export const BAND = new Vec2(0.25, 1.9);
/** The body clearance, metres (spec §3). */
export const CLEARANCE = 0.1;
/** The reverse problem looks this far (cells, 3 m) from walkable floor. */
export const REACH_CELLS = 12;
/** The spike's day: 600 ticks at crowd 60, on seed 7. Recorded once a run. */
export const DAY_TICKS = 600;
export const CROWD = 60;
/** Half the side of a seat's protected square, metres. */
export const SEAT_SQUARE = 0.25;
/** Own-seat steps: within this many ticks and cells of where one sat. */
export const SEAT_TICKS = 3;
export const SEAT_CELLS = 4;
/** The length a pack draws a tram whose line gives none, metres. */
export const DEFAULT_TRAM_LENGTH_M = 20.5;

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CITY = resolve(web, "..");

/** Recorded days, by what decides them (the day's length, the crowd and the layout). */
const days = new Map<string, Day>();

/** Just enough of a page for the HUD to write to (tests/suite.ts's standInPage). */
function standInPage(): HTMLElement {
  const element: Dict = {
    className: "",
    textContent: "",
    hidden: false,
    dataset: {},
    style: { setProperty: (): void => {} },
    setAttribute: (): void => {},
    addEventListener: (): void => {},
    append: (): void => {},
    appendChild: (child: unknown): unknown => child,
    remove: (): void => {},
  };
  element.ownerDocument = { createElement: (): HTMLElement => standInPage() };
  return element as unknown as HTMLElement;
}

/** The client booted for a tool (Main.boot_for_tool): the district, `style`, a crowd of `crowd`, the player joined. */
export async function bootForTool(style: string, crowd = CROWD): Promise<Main> {
  const module = await CityModule.fromBytes(readFileSync(join(web, "wasm", "city_web.wasm")));
  // In a document (a test's, or the command's) the interface is built in
  // its body; without one, in a stand-in that keeps what it is given.
  const main = new Main(null, typeof document !== "undefined" ? document.body : standInPage());
  main.forTool = true;
  main.options = parse([`--crowd=${crowd}`, `--style=${style}`]);
  const make = BUILT[style];
  if (make !== undefined) {
    const stylesDir = join(CITY, "godot", "styles");
    main.host.register(style, make);
    main.host.setStyle(
      style,
      JSON.parse(readFileSync(join(stylesDir, style, "style.json"), "utf8")),
      new Assets(async (path) => {
        const b = readFileSync(join(stylesDir, style, path));
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
      }),
    );
    await main.host.prepare(style);
    StylePack.setTramLayout(JSON.parse(readFileSync(join(stylesDir, "tram_layout.json"), "utf8")));
  }
  main.styles = main.host.discover();
  const district = join(CITY, "fixtures", "district");
  main.startWorld(module, readFileSync(join(district, "manifest.json"), "utf8"), readFileSync(join(district, "feed.jsonl"), "utf8"));
  main.begin();
  return main;
}

export class CollisionAudit {
  static readonly STYLES = STYLES;
  static readonly GATES = GATES;
  static readonly DAY_TICKS = DAY_TICKS;

  main: Main | null = null;
  pack: StylePack | null = null;
  nav: NavQuery | null = null;
  style = "";
  /** The layout's transit lines. */
  lines: Dict[] = [];
  /** Placement or seat ID -> {kind, pos (metres), facing, size (metres, a sized kind's)}. */
  placed: Record<string, Dict> = {};
  solids: Solid[] = [];
  /** Per cell: the nearest solid's distance (metres; 0 or less inside) and which solid, every solid read. */
  nearest = new Float32Array(0);
  nearestSolid = new Int32Array(0);
  /** The same, leaving out a seat's own furniture within its protected square. */
  nearestGated = new Float32Array(0);
  nearestGatedSolid = new Int32Array(0);
  /** Per cell: 1 when inside a room's rectangle. */
  inRoom = new Uint8Array(0);
  /** Per cell: 1 when within REACH_CELLS of walkable floor. */
  near = new Uint8Array(0);
  private nearSum = new Int32Array(0);
  /** Per cell: 1 for a cell of the reverse problem, once counted. */
  private reached = new Uint8Array(0);
  /** Seat cell ("i,j") -> the seat's ID. */
  seatAt = new Map<string, string>();

  /**
   * Audits `style`. Options: `ticks` (the day's length; 0 records none),
   * `measure` (also measure every placement's silhouette in its kind's
   * frame, as `kinds`), `overlay` (also a picture of the grid, as
   * `overlay`: see `overlay()`). Returns {style, <gate>: {count,
   * offenders}, info}.
   */
  static async run(style: string, opts: Dict = {}): Promise<Dict> {
    const audit = new CollisionAudit();
    audit.style = style;
    const main = await bootForTool(style);
    audit.main = main;
    main.driver.pause();
    audit.pack = main.host.pack;
    if (audit.pack === null || main.host.packDir !== style) {
      console.error(`collision audit: style ${style} did not activate (${main.host.lastError || "not in this build"})`);
      return { style, error: "the style did not activate" };
    }
    const result = audit.audit(Math.trunc(Number(opts.ticks ?? DAY_TICKS)), Boolean(opts.measure ?? false));
    if (opts.overlay === true) {
      result.overlay = audit.overlay();
    }
    main.driver.world?.free();
    return result;
  }

  private audit(ticks: number, measure: boolean): Dict {
    const main = this.main as Main;
    this.nav = main.nav;
    this.lines = main.manifest.lines ?? [];
    this.places();
    this.rooms();
    this.nearFloor();
    const wanted = (r: Rect2): boolean => measure || this.wanted(r);
    const pack = this.pack as Pack3D;
    const reader = new Solids3D();
    for (const id of Object.keys(this.placed)) {
      reader.kinds[id] = this.placed[id].kind;
    }
    reader.soft = this.softGround();
    reader.band = BAND;
    reader.nav = this.nav;
    this.solids = reader.collect(pack, wanted);
    this.nearestAll();
    const result: Dict = { style: this.style };
    result.through = this.through();
    result.within_10cm = this.within();
    const tram = reader.tramHalfWidth(pack);
    const room = gridOf(this.nav as NavQuery).room;
    const info: Dict = {
      walkable_cells: room.filter((r) => r >= 0).length,
      solids: this.solids.length,
      day_ticks: ticks,
      tram_drawn_half_width_m: tram.half_width ?? 0.0,
      unmeasured_sprites: {},
      unplaced_multimeshes: reader.unplaced,
    };
    const reverse = this.reverse();
    result.reverse_blocked = reverse.gated;
    info.reverse_outside_rooms = reverse.outside;
    if (ticks > 0) {
      const key = `${ticks}|${CROWD}|${hashString(JSON.stringify(main.manifest))}`;
      if (!days.has(key)) {
        days.set(key, recordDay(main, ticks));
      }
      const d = days.get(key) as Day;
      const own = this.ownSeatSteps(d);
      result.walker_pass = this.walkerPass(d, own);
      result.player_pass = this.playerPass(d);
      result.tram_overlap = this.tramOverlap(d, own, tram);
      info.own_seat_steps = own.size;
      info.player_waypoints = d.player.waypoints.length;
    } else {
      for (const gate of ["walker_pass", "player_pass", "tram_overlap"]) {
        result[gate] = CollisionAudit.gate([]);
      }
    }
    result.info = info;
    if (measure) {
      result.kinds = this.measure();
    }
    return result;
  }

  // ---- The places ----

  private places(): void {
    const main = this.main as Main;
    for (const p of CityGeometry.placements(main.manifest)) {
      this.addPlacement(p.id, p.kind, p.pos, p.facing, p.size);
    }
    for (const d of main.manifest.city?.districts ?? []) {
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          for (const s of r.seats ?? []) {
            if ((s.pos ?? null) === null) {
              continue;
            }
            this.addSeat(String(s.id), String(s.kind ?? ""), CityGeometry.ptM(s.pos), Number(s.facing ?? 0.0));
          }
        }
      }
    }
  }

  /**
   * Records placement `id` of `kind` at `pos` (metres) facing `facing`,
   * `size` its size when sized. A placement of a kind with sit anchors keeps
   * each sit anchor's place (metres) and facing (`sits`).
   */
  addPlacement(id: string, kind: string, pos: Vec2, facing: number, size: Vec2 = new Vec2()): void {
    this.placed[id] = { kind, pos, facing, size };
    const t = degToRad(facing);
    const sits: Dict[] = [];
    for (const a of StylePack.kinds()[kind]?.anchors ?? []) {
      if (a.type === "sit") {
        const local = new Vec2(Number(a.at.x), Number(a.at.z)).div(100.0);
        sits.push({ pos: pos.add(local.rotated(t)), facing: facing + Number(a.facing ?? 0) });
      }
    }
    if (sits.length > 0) {
      this.placed[id].sits = sits;
    }
  }

  /** The district's soft ground: each placement of a kind with no footprint and soft shapes (a meadow) -> its lot, metres. */
  softGround(): Map<string, Rect2> {
    const out = new Map<string, Rect2>();
    const kinds = StylePack.kinds();
    for (const p of CityGeometry.placements((this.main as { manifest: Dict }).manifest)) {
      const kind: Dict = kinds[p.kind] ?? {};
      if ((kind.footprint ?? []).length === 0 && (kind.soft ?? []).length > 0 && !p.size.isZero()) {
        out.set(p.id, CityGeometry.lot(p));
      }
    }
    return out;
  }

  /** Records seat `id` of `kind` at `pos` (metres) facing `facing`: its seat cell. */
  addSeat(id: string, kind: string, pos: Vec2, facing: number): void {
    this.placed[id] = { kind, pos, facing, size: new Vec2(), seat: true };
    const c = (this.nav as NavQuery).cellOf(pos.mul(100.0));
    this.seatAt.set(`${c.x},${c.y}`, id);
  }

  /** Whether world point `p` (metres) lies within seat `seat`'s protected square, turned as its footprint turns. */
  static inSeatSquare(seat: Dict, p: Vec2): boolean {
    const t = degToRad(Number(seat.facing));
    const d = p.sub(seat.pos);
    const local = new Vec2(d.x * Math.cos(t) + d.y * Math.sin(t), -d.x * Math.sin(t) + d.y * Math.cos(t));
    return Math.max(Math.abs(local.x), Math.abs(local.y)) <= SEAT_SQUARE + 1e-4;
  }

  /** Whether world point `p` lies within a protected square of `place`: a seat's own, or one round any sit anchor of a perch. */
  static inOwnSquare(place: Dict, p: Vec2): boolean {
    if (place.seat === true) {
      return CollisionAudit.inSeatSquare(place, p);
    }
    for (const sit of place.sits ?? []) {
      if (CollisionAudit.inSeatSquare(sit, p)) {
        return true;
      }
    }
    return false;
  }

  private centreM(c: Cell): Vec2 {
    return (this.nav as NavQuery).centre(c).div(100.0);
  }

  /** Cells whose centres a room's rectangle holds (minimum edges in, maximum out). */
  private rooms(): void {
    const nav = this.nav as NavQuery;
    this.inRoom = new Uint8Array(nav.cols * nav.rows);
    for (const d of (this.main as Main).manifest.city?.districts ?? []) {
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          if ((r.rect ?? null) === null) {
            continue;
          }
          const rc = r.rect;
          const half = Math.trunc(CELL / 2);
          const i0 = Math.ceil((Number(rc.x) - nav.origin.x - half) / CELL);
          const j0 = Math.ceil((Number(rc.z) - nav.origin.y - half) / CELL);
          const i1 = Math.ceil((Number(rc.x) + Number(rc.w) - nav.origin.x - half) / CELL);
          const j1 = Math.ceil((Number(rc.z) + Number(rc.d) - nav.origin.y - half) / CELL);
          for (let j = Math.max(0, j0); j < Math.min(nav.rows, j1); j++) {
            for (let i = Math.max(0, i0); i < Math.min(nav.cols, i1); i++) {
              this.inRoom[j * nav.cols + i] = 1;
            }
          }
        }
      }
    }
  }

  /** Cells within REACH_CELLS steps of walkable floor, and a summed table of them. */
  private nearFloor(): void {
    const nav = this.nav as NavQuery;
    const room = gridOf(nav).room;
    const n = nav.cols * nav.rows;
    this.near = new Uint8Array(n);
    let frontier: number[] = [];
    for (let k = 0; k < n; k++) {
      if (room[k] >= 0) {
        this.near[k] = 1;
        frontier.push(k);
      }
    }
    for (let step = 0; step < REACH_CELLS; step++) {
      const next: number[] = [];
      for (const k of frontier) {
        for (const nb of this.neighbours(k)) {
          if (nb >= 0 && this.near[nb] === 0) {
            this.near[nb] = 1;
            next.push(nb);
          }
        }
      }
      frontier = next;
    }
    const w = nav.cols + 1;
    this.nearSum = new Int32Array(w * (nav.rows + 1));
    for (let j = 0; j < nav.rows; j++) {
      let row = 0;
      for (let i = 0; i < nav.cols; i++) {
        row += this.near[j * nav.cols + i];
        this.nearSum[(j + 1) * w + i + 1] = this.nearSum[j * w + i + 1] + row;
      }
    }
  }

  private neighbours(k: number): number[] {
    const nav = this.nav as NavQuery;
    const i = k % nav.cols;
    const j = Math.floor(k / nav.cols);
    return [i > 0 ? k - 1 : -1, i < nav.cols - 1 ? k + 1 : -1, j > 0 ? k - nav.cols : -1, j < nav.rows - 1 ? k + nav.cols : -1];
  }

  /** The cells whose centres lie within the clearance of world rectangle `r` (metres): [i0, j0, i1, j1], inclusive, clipped to the grid. */
  private cellsOf(r: Rect2): [number, number, number, number] {
    const nav = this.nav as NavQuery;
    const g = r.grow(CLEARANCE + 0.01);
    const a = nav.cellOf(g.position.mul(100.0));
    const b = nav.cellOf(g.end.mul(100.0));
    return [Math.max(0, a.x), Math.max(0, a.y), Math.min(nav.cols - 1, b.x), Math.min(nav.rows - 1, b.y)];
  }

  private wanted(r: Rect2): boolean {
    const c = this.cellsOf(r);
    if (c[2] < c[0] || c[3] < c[1]) {
      return false;
    }
    const w = (this.nav as NavQuery).cols + 1;
    const s = this.nearSum;
    return s[(c[3] + 1) * w + c[2] + 1] - s[c[1] * w + c[2] + 1] - s[(c[3] + 1) * w + c[0]] + s[c[1] * w + c[0]] > 0;
  }

  // ---- Solids against cells ----

  /**
   * For every cell near the floor, the nearest solid within the clearance:
   * every solid (`nearest`), and all but a seat's own, or a perch's, within
   * its protected squares (`nearestGated`). (Godot's `_nearest`.)
   */
  nearestAll(): void {
    const nav = this.nav as NavQuery;
    const n = nav.cols * nav.rows;
    this.nearest = new Float32Array(n).fill(Infinity);
    this.nearestSolid = new Int32Array(n).fill(-1);
    this.nearestGated = new Float32Array(n).fill(Infinity);
    this.nearestGatedSolid = new Int32Array(n).fill(-1);
    for (let s = 0; s < this.solids.length; s++) {
      const solid = this.solids[s];
      const own: Dict = this.placed[String(solid.owner.placement_id ?? "")] ?? {};
      const c = this.cellsOf(solid.bounds);
      for (let j = c[1]; j <= c[3]; j++) {
        for (let i = c[0]; i <= c[2]; i++) {
          const k = j * nav.cols + i;
          if (this.near[k] === 0) {
            continue;
          }
          const centre = this.centreM({ x: i, y: j });
          const d = solid.probe(centre, CLEARANCE);
          if (d < this.nearest[k]) {
            this.nearest[k] = d;
            this.nearestSolid[k] = s;
          }
          if (d < this.nearestGated[k] && !CollisionAudit.inOwnSquare(own, centre)) {
            this.nearestGated[k] = d;
            this.nearestGatedSolid[k] = s;
          }
        }
      }
    }
  }

  /** Cell `k`'s nearest solid, as the gates read it, as an offender. */
  private offender(k: number, extra: Dict = {}): Dict {
    const cols = (this.nav as NavQuery).cols;
    const solid = this.solids[this.nearestGatedSolid[k]];
    return { ...solid.owner, cell: [k % cols, Math.floor(k / cols)], depth_cm: Math.ceil((CLEARANCE - this.nearestGated[k]) * 100.0 - 0.01), ...extra };
  }

  /** A gate's result: its count (cells, or visits where offenders carry them), its offenders, and the count by the offenders' kind. */
  static gate(offenders: Dict[]): Dict {
    let count = 0;
    const byKind: Record<string, number> = {};
    for (const o of offenders) {
      const n = Math.trunc(Number(o.visits ?? 1));
      count += n;
      byKind[o.kind] = (byKind[o.kind] ?? 0) + n;
    }
    return { count, offenders, by_kind: byKind };
  }

  through(): Dict {
    const room = gridOf(this.nav as NavQuery).room;
    const out: Dict[] = [];
    for (let k = 0; k < this.nearestGated.length; k++) {
      if (room[k] >= 0 && this.nearestGated[k] <= 0.0) {
        out.push(this.offender(k));
      }
    }
    return CollisionAudit.gate(out);
  }

  within(): Dict {
    const room = gridOf(this.nav as NavQuery).room;
    const out: Dict[] = [];
    for (let k = 0; k < this.nearestGated.length; k++) {
      if (room[k] >= 0 && this.nearestGated[k] < CLEARANCE - 1e-4) {
        out.push(this.offender(k));
      }
    }
    return CollisionAudit.gate(out);
  }

  /**
   * Blocked cells with nothing solid within the clearance, reached from
   * walkable floor within REACH_CELLS steps through such cells: those in a
   * room gated, the rest reported.
   */
  private reverse(): { gated: Dict; outside: number } {
    const nav = this.nav as NavQuery;
    const room = gridOf(nav).room;
    const n = nav.cols * nav.rows;
    const reached = new Uint8Array(n);
    let frontier: number[] = [];
    for (let k = 0; k < n; k++) {
      if (room[k] >= 0) {
        frontier.push(k);
      }
    }
    for (let step = 0; step < REACH_CELLS; step++) {
      const next: number[] = [];
      for (const k of frontier) {
        for (const nb of this.neighbours(k)) {
          if (nb >= 0 && reached[nb] === 0 && room[nb] < 0 && this.nearest[nb] >= CLEARANCE) {
            reached[nb] = 1;
            next.push(nb);
          }
        }
      }
      frontier = next;
    }
    this.reached = reached;
    const gated: Dict[] = [];
    let outside = 0;
    const blockers = this.blockers(reached);
    for (let k = 0; k < n; k++) {
      if (reached[k] === 0) {
        continue;
      }
      if (this.inRoom[k] === 0) {
        outside += 1;
        continue;
      }
      gated.push({ ...(blockers.get(k) ?? { kind: "grid" }), cell: [k % nav.cols, Math.floor(k / nav.cols)], depth_cm: 0 });
    }
    const result = CollisionAudit.gate(gated);
    const byPlacement: Record<string, number> = {};
    for (const o of gated) {
      const whose = String(o.placement_id ?? o.building ?? o.kind);
      byPlacement[whose] = (byPlacement[whose] ?? 0) + 1;
    }
    result.by_placement = byPlacement;
    return { gated: result, outside };
  }

  /** What blocks each of `cells` (a mask): the placement or seat whose footprint, grown by the clearance, holds its centre, or the building whose shell does. */
  private blockers(cells: Uint8Array): Map<number, Dict> {
    const nav = this.nav as NavQuery;
    const out = new Map<number, Dict>();
    const kinds = StylePack.kinds();
    const ids = Object.keys(this.placed).sort();
    for (const id of ids) {
      const p = this.placed[id];
      const kind: Dict = kinds[p.kind] ?? {};
      let shapes: Dict[] = [];
      if (!(p.size as Vec2).isZero()) {
        shapes = [{ x: -p.size.x * 50.0, z: -p.size.y * 50.0, w: p.size.x * 100.0, d: p.size.y * 100.0 }];
      } else {
        shapes = kind.footprint ?? [];
      }
      if (shapes.length === 0) {
        continue;
      }
      let reach = 0.0;
      for (const sh of shapes) {
        const far = new Vec2(Math.abs(sh.x) + Number(sh.w ?? 0.0), Math.abs(sh.z) + Number(sh.d ?? 0.0)).length() + Number(sh.r ?? 0.0);
        reach = Math.max(reach, far / 100.0);
      }
      const c = this.cellsOf(new Rect2(p.pos.x, p.pos.y, 0, 0).grow(reach));
      for (let j = c[1]; j <= c[3]; j++) {
        for (let i = c[0]; i <= c[2]; i++) {
          const k = j * nav.cols + i;
          if (cells[k] === 0 || out.has(k)) {
            continue;
          }
          if (CollisionAudit.covers(shapes, p, this.centreM({ x: i, y: j }).mul(100.0))) {
            out.set(k, { kind: p.kind, placement_id: id });
          }
        }
      }
    }
    for (const b of CityGeometry.buildings((this.main as Main).manifest, kinds)) {
      const wall = Number(kinds[b.kind]?.wall ?? 25) / 100.0;
      for (const r of b.rooms) {
        if ((r.rect ?? null) === null) {
          continue;
        }
        const shell = CityGeometry.rectM(r.rect).grow(wall + CLEARANCE);
        const c = this.cellsOf(shell);
        for (let j = c[1]; j <= c[3]; j++) {
          for (let i = c[0]; i <= c[2]; i++) {
            const k = j * nav.cols + i;
            if (cells[k] === 1 && !out.has(k) && shell.hasPoint(this.centreM({ x: i, y: j }))) {
              out.set(k, { kind: "building", building: String(b.id) });
            }
          }
        }
      }
    }
    return out;
  }

  /** Whether `shapes` (a kind's footprint, centimetres in its frame) placed as `p` and grown by the clearance hold `q` (centimetres). */
  static covers(shapes: readonly Dict[], p: Dict, q: Vec2): boolean {
    const t = degToRad(Number(p.facing));
    const d = q.sub((p.pos as Vec2).mul(100.0));
    const local = new Vec2(d.x * Math.cos(t) + d.y * Math.sin(t), -d.x * Math.sin(t) + d.y * Math.cos(t));
    const m = CLEARANCE * 100.0;
    for (const sh of shapes) {
      if ("r" in sh) {
        if (local.distanceTo(new Vec2(sh.x, sh.z)) < Number(sh.r) + m) {
          return true;
        }
      } else if (new Rect2(sh.x, sh.z, sh.w, sh.d).grow(m).hasPoint(local)) {
        return true;
      }
    }
    return false;
  }

  // ---- The day ----

  /** Indices (into the day's visits) of steps onto and off one's own seat: within SEAT_TICKS ticks and SEAT_CELLS cells of where one sat. */
  ownSeatSteps(d: Day): Set<number> {
    const sat = new Map<string, [number, number]>();
    const s = d.seated;
    for (let r = 0; r < Math.floor(s.length / 4); r++) {
      sat.set(`${s[r * 4 + 1]}@${s[r * 4]}`, [s[r * 4 + 2], s[r * 4 + 3]]);
    }
    const own = new Set<number>();
    const v = d.visits;
    for (let r = 0; r < Math.floor(v.length / 5); r++) {
      for (let dt = -SEAT_TICKS; dt <= SEAT_TICKS; dt++) {
        const at = sat.get(`${v[r * 5 + 1]}@${v[r * 5] + dt}`);
        if (at !== undefined && Math.abs(at[0] - v[r * 5 + 2]) <= SEAT_CELLS && Math.abs(at[1] - v[r * 5 + 3]) <= SEAT_CELLS) {
          own.add(r);
          break;
        }
      }
    }
    return own;
  }

  private inGrid(i: number, j: number): boolean {
    const nav = this.nav as NavQuery;
    return i >= 0 && j >= 0 && i < nav.cols && j < nav.rows;
  }

  /** Visits, grouped by cell, as offenders carrying their visit count. */
  private visitsAt(cells: Map<number, number>): Dict {
    return CollisionAudit.gate([...cells.keys()].sort((a, b) => a - b).map((k) => this.offender(k, { visits: cells.get(k) })));
  }

  walkerPass(d: Day, own: Set<number>): Dict {
    const nav = this.nav as NavQuery;
    const room = gridOf(nav).room;
    const cells = new Map<number, number>();
    const v = d.visits;
    for (let r = 0; r < Math.floor(v.length / 5); r++) {
      const i = v[r * 5 + 2];
      const j = v[r * 5 + 3];
      if (own.has(r) || !this.inGrid(i, j)) {
        continue;
      }
      const k = j * nav.cols + i;
      if (this.nearestGated[k] <= 0.0 && room[k] >= 0) {
        cells.set(k, (cells.get(k) ?? 0) + 1);
      }
    }
    return this.visitsAt(cells);
  }

  playerPass(d: Day): Dict {
    const nav = this.nav as NavQuery;
    const room = gridOf(nav).room;
    const cells = new Map<number, number>();
    const v = d.player.visits;
    for (let r = 0; r < Math.floor(v.length / 4); r++) {
      const i = v[r * 4 + 1];
      const j = v[r * 4 + 2];
      if (!this.inGrid(i, j)) {
        continue;
      }
      const k = j * nav.cols + i;
      if (this.nearestGated[k] <= 0.0 && room[k] >= 0) {
        cells.set(k, (cells.get(k) ?? 0) + 1);
      }
    }
    return this.visitsAt(cells);
  }

  /**
   * Walkers ending a tick inside a drawn tram body (its line's vehicle
   * length back from its front, the drawn half width either side) but
   * outside the core's (the tram kind's width).
   */
  tramOverlap(d: Pick<Day, "vehicles" | "vehicle_lines" | "visits">, own: Set<number>, tram: Dict): Dict {
    const nav = this.nav as NavQuery;
    const drawn = Number(tram.half_width ?? 0.0) + Math.abs(Number(tram.centre ?? 0.0));
    const core = Number(StylePack.kinds().tram?.width ?? 250) / 200.0;
    const lengths = new Map<string, number>();
    for (const line of this.lines) {
      lengths.set(String(line.id), Number(line.vehicle?.length ?? DEFAULT_TRAM_LENGTH_M * 100.0) / 100.0);
    }
    const bodies = new Map<number, [Vec2, Vec2, number][]>();
    const vs = d.vehicles;
    for (let r = 0; r < Math.floor(vs.length / 5); r++) {
      const h = degToRad(vs[r * 5 + 4]);
      const lineId = d.vehicle_lines[Math.trunc(vs[r * 5 + 1])];
      if (!lengths.has(lineId)) {
        // Counted still, at the default length, so the gate is not silently
        // switched off.
        console.error(`collision audit: a tram runs on ${lineId}, which the layout does not hold`);
        lengths.set(lineId, DEFAULT_TRAM_LENGTH_M);
      }
      const tick = Math.trunc(vs[r * 5]);
      const list = bodies.get(tick) ?? [];
      list.push([new Vec2(vs[r * 5 + 2], vs[r * 5 + 3]).div(100.0), new Vec2(Math.sin(h), -Math.cos(h)), lengths.get(lineId) as number]);
      bodies.set(tick, list);
    }
    const cells = new Map<number, number>();
    const depth = new Map<number, number>();
    const v = d.visits;
    for (let r = 0; r < Math.floor(v.length / 5); r++) {
      if (v[r * 5 + 4] !== 1 || own.has(r) || !bodies.has(v[r * 5])) {
        continue;
      }
      const c = { x: v[r * 5 + 2], y: v[r * 5 + 3] };
      const p = this.centreM(c);
      for (const b of bodies.get(v[r * 5]) as [Vec2, Vec2, number][]) {
        const rel = p.sub(b[0]);
        const along = -rel.dot(b[1]);
        const across = Math.abs(rel.cross(b[1]));
        if (along >= 0.0 && along <= b[2] && across <= drawn && across > core) {
          const k = c.y * nav.cols + c.x;
          cells.set(k, (cells.get(k) ?? 0) + 1);
          depth.set(k, Math.ceil((drawn - across) * 100.0));
        }
      }
    }
    const out = [...cells.keys()]
      .sort((a, b) => a - b)
      .map((k) => ({ kind: "tram", mesh: "vehicle", cell: [k % nav.cols, Math.floor(k / nav.cols)], depth_cm: depth.get(k), visits: cells.get(k) }));
    return CollisionAudit.gate(out);
  }

  // ---- Measuring kinds ----

  /** Every placement's (and seat's) band silhouette in its kind's frame (centimetres, facing 0 = north). */
  private measure(): Dict {
    const out: Record<string, Dict> = {};
    for (const solid of this.solids) {
      const id = String(solid.owner.placement_id ?? "");
      if (id === "" || !(id in this.placed)) {
        continue;
      }
      const p = this.placed[id];
      const t = degToRad(Number(p.facing));
      const unturn = (w: Vec2): Vec2 => {
        const d = w.sub(p.pos).mul(100.0);
        return new Vec2(d.x * Math.cos(t) + d.y * Math.sin(t), -d.x * Math.sin(t) + d.y * Math.cos(t));
      };
      const entry = (out[p.kind] ??= { count: 0, ids: new Set<string>(), box: [Infinity, Infinity, -Infinity, -Infinity], reach: 0.0, parts: new Set<string>() });
      entry.ids.add(id);
      const box: number[] = entry.box;
      for (const w of solid.worldPoints()) {
        const q = unturn(w);
        box[0] = Math.min(box[0], q.x);
        box[1] = Math.min(box[1], q.y);
        box[2] = Math.max(box[2], q.x);
        box[3] = Math.max(box[3], q.y);
        entry.reach = Math.max(entry.reach, q.length());
      }
      for (const c of solid.contours) {
        let part = [Infinity, Infinity, -Infinity, -Infinity];
        for (const w of solid.toWorld.applyAll(c)) {
          const q = unturn(w);
          part = [Math.min(part[0], q.x), Math.min(part[1], q.y), Math.max(part[2], q.x), Math.max(part[3], q.y)];
        }
        entry.parts.add(`${Math.floor(part[0] / 5.0) * 5},${Math.floor(part[1] / 5.0) * 5},${Math.ceil(part[2] / 5.0) * 5},${Math.ceil(part[3] / 5.0) * 5}`);
      }
    }
    for (const kind of Object.keys(out)) {
      const e = out[kind];
      e.count = e.ids.size;
      delete e.ids;
      e.parts = [...e.parts].sort();
    }
    return out;
  }

  // ---- Reporting ----

  /**
   * A picture of the grid, a pixel a cell, as RGB bytes (see
   * tools/collision_audit.ts): walkable floor green, blocked grey, seat
   * cells yellow, within 10 cm orange, through red, and blocked cells that
   * look open blue.
   */
  overlay(): { width: number; height: number; rgb: Uint8Array } {
    const nav = this.nav as NavQuery;
    const room = gridOf(nav).room;
    const rgb = new Uint8Array(nav.cols * nav.rows * 3);
    const c = (r: number, g: number, b: number): number[] => [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
    for (let k = 0; k < this.nearest.length; k++) {
      const cell = `${k % nav.cols},${Math.floor(k / nav.cols)}`;
      let colour = c(0.93, 0.93, 0.93);
      if (room[k] >= 0) {
        colour = c(0.62, 0.85, 0.62);
        if (this.seatAt.has(cell)) {
          colour = c(1.0, 0.9, 0.2);
        } else if (this.nearestGated[k] <= 0.0) {
          colour = c(0.85, 0.1, 0.1);
        } else if (this.nearestGated[k] < CLEARANCE - 1e-4) {
          colour = c(1.0, 0.6, 0.1);
        }
      } else if (this.reached.length > 0 && this.reached[k] === 1) {
        colour = this.inRoom[k] === 1 ? c(0.15, 0.35, 0.95) : c(0.6, 0.75, 1.0);
      } else if (this.nearest[k] <= 0.0) {
        colour = c(0.35, 0.35, 0.38);
      } else if (this.inRoom[k] === 1) {
        colour = c(0.72, 0.72, 0.72);
      }
      rgb.set(colour, k * 3);
    }
    return { width: nav.cols, height: nav.rows, rgb };
  }

  /** Measurements from several styles' `kinds`, per kind: each style's box, reach and parts, and the widest across the styles. */
  static kindSizes(byStyle: Record<string, Record<string, Dict>>): Dict {
    const kinds = StylePack.kinds();
    const out: Record<string, Dict> = {};
    for (const style of Object.keys(byStyle)) {
      for (const kind of Object.keys(byStyle[style])) {
        const m = byStyle[style][kind];
        const box: number[] = m.box;
        const x0 = Math.floor(box[0] / 5.0 + 1e-6) * 5;
        const z0 = Math.floor(box[1] / 5.0 + 1e-6) * 5;
        const rect = { x: x0, z: z0, w: Math.ceil(box[2] / 5.0 - 1e-6) * 5 - x0, d: Math.ceil(box[3] / 5.0 - 1e-6) * 5 - z0 };
        const entry = (out[kind] ??= { catalogue: kinds[kind]?.footprint ?? [], styles: {} });
        entry.styles[style] = { placements: m.count, rect, r: Math.ceil(m.reach / 5.0 - 1e-6) * 5, parts: m.parts };
      }
    }
    for (const kind of Object.keys(out)) {
      const e = out[kind];
      const discs = e.catalogue.length > 0 && e.catalogue.every((sh: Dict) => "r" in sh);
      let r = 0;
      let b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const style of Object.keys(e.styles)) {
        const s = e.styles[style];
        r = Math.max(r, s.r);
        b = [Math.min(b[0], s.rect.x), Math.min(b[1], s.rect.z), Math.max(b[2], s.rect.x + s.rect.w), Math.max(b[3], s.rect.z + s.rect.d)];
      }
      e.widest = discs ? [{ x: 0, z: 0, r }] : [{ x: Math.trunc(b[0]), z: Math.trunc(b[1]), w: Math.trunc(b[2] - b[0]), d: Math.trunc(b[3] - b[1]) }];
    }
    return out;
  }

  /** Why `results` (style -> run's result) may not be written as kind sizes or a budget, or "". */
  static unwritable(results: Record<string, Dict>): string {
    const why: string[] = [];
    for (const style of Object.keys(results)) {
      const unplaced: Dict = results[style].info?.unplaced_multimeshes ?? {};
      if (Object.keys(unplaced).length > 0) {
        why.push(`${style} left out ${JSON.stringify(unplaced)}`);
      }
    }
    return why.join("; ");
  }
}
