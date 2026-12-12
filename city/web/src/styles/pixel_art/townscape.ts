// Follows city/godot/styles/pixel_art/townscape.gd.
//
// Assembles the pixel city from the pre-rendered kit (city/tools/styles/pixel;
// the placement conventions are in assets/kit.json): buildings a façade
// metre at a time with corners, roofs and the dome; blocks fitted to their
// lots; the ground as 1 m cells (streets with kerbs, dashes, crossings and
// the transit lines' tracks, the river with its quays); the bridge in back
// and front slices; the tram in 1 m slices; railings.
//
// Every sprite stands on a ground point and y-sorts there, so people pass
// in front of and behind a building a metre at a time.

import * as CityGeometry from "../../core/city_geometry";
import type { Dict } from "../../core/gd";
import { Rect2, Vec2, clampf, hashString, isEqualApprox, posmod, roundi, snappedf } from "../../core/gd";
import { KitTown } from "../kit_town";
import { StylePack } from "../style_pack";
import { Node2D } from "./canvas";
import type { Sprite2D } from "./canvas";

/** Wall thickness behind every façade's outer face (kit.json WALL). */
export const WALL = 0.25;
/** Width of one sawtooth tooth, and the tram's length in slices. */
export const TOOTH = 4;
export const TRAM_SLICES = 20;
/** Lots for houses and shops, in metres; a house is 5 x 5, a shop 5 x 4. */
export const HOUSE_LOT = new Vec2(6, 6);
export const SHOP_LOT = new Vec2(6, 5);
export const TOWER = 12.0;
export const TOWER_BASE = 4.0;
export const TOWER_STOREY = 3.0;
/** The pixel lattice, metres: a ground point on a multiple lands exactly on a pixel. */
export const LATTICE = 0.125;
/** A block's garden wall (models.py GARDEN_WALL_T), and how far its middle runs inside the lot's edge. */
export const GARDEN_WALL_T = 0.2;
export const GARDEN_WALL_IN = LATTICE;
/** How far a building stands inside the lot's edge at the least: inside its wall. */
export const LOT_INSET = GARDEN_WALL_IN + GARDEN_WALL_T / 2;
/** How far a railing stands off the floor it edges, metres. */
export const FENCE_OFF = LATTICE;

/** What the townscape asks of the pack (pack.ts). */
export interface PixelPackLike {
  style: Dict;
  manifest: Dict;
  kitSprites: Record<string, Dict>;
  roomRects: Map<string, Dict>;
  resolve(section: string, key: string): Dict;
  sprite(path: unknown, at: Vec2, parent: Node2D, flip?: boolean, lift?: number): Sprite2D;
  bake(tiles: Map<string, string | null>, parent: Node2D, name: string, lift?: number, frameCount?: number, offset?: Vec2): Node2D;
  deckAt(p: Vec2): number;
}

/** iso(): one metre east is (+16, +8) px, one metre south (-16, +8), rounded as Godot rounds. */
export function iso(xM: number, zM: number): Vec2 {
  return new Vec2(roundi((xM - zM) * 16), roundi((xM + zM) * 8));
}

/** A ground cell's key in a tile map ("x,z"). */
export function cellKey(x: number, z: number): string {
  return `${x},${z}`;
}

export function cellOf(key: string): [number, number] {
  const [x, z] = key.split(",");
  return [Number(x), Number(z)];
}

/** {root, roof, near, low, far} for one building. */
export interface Shell {
  root: Node2D;
  roof: Node2D;
  near: Node2D[];
  low: Node2D[];
  far: Node2D[];
}

export class Townscape {
  constructor(readonly pack: PixelPackLike) {}

  static hash01(v: string): number {
    return (hashString(v) % 1000) / 1000;
  }

  // ---- Buildings ----

  /**
   * Each of a building side's doorways, as [its first metre, its width in
   * metres], centred on the door; south and west measure from their far end.
   */
  static doorStarts(side: Dict, fp: Rect2): [number, number][] {
    const n = roundi(["north", "south"].includes(side.side) ? fp.w : fp.h);
    const widths: number[] = side.widths ?? [];
    const out: [number, number][] = [];
    const openings: number[] = side.openings ?? [];
    for (let k = 0; k < openings.length; k++) {
      let fromStart = openings[k];
      if (["south", "west"].includes(side.side)) {
        fromStart = n - fromStart;
      }
      const w = k < widths.length ? widths[k] : 2.0;
      const metres = Math.max(1, roundi(w));
      if (!isEqualApprox(w, metres)) {
        console.warn(`pixel art: a ${w.toFixed(2)} m doorway is drawn ${metres} m wide`);
      }
      out.push([clampf(roundi(fromStart - metres / 2), 0, Math.max(0, n - metres)), metres]);
    }
    return out;
  }

  /** Module names for a face `n` metres long with doorways `doors` ([first metre, width]). */
  static facadePlan(n: number, doors: [number, number][], banners: boolean): string[] {
    const names: (string | null)[] = new Array(n).fill(null);
    for (const [start, width] of doors) {
      for (let k = 0; k < width; k++) {
        names[start + k] = "door_m";
      }
      for (const [at, name] of [
        [start - 1, "door_l"],
        [start + width, "door_r"],
      ] as [number, string][]) {
        if (at >= 0 && at < n && names[at] === null) {
          names[at] = name;
        }
      }
      if (banners) {
        for (const b of [start - 2, start + width + 1]) {
          if (b >= 0 && b < n && names[b] === null) {
            names[b] = "banner";
          }
        }
      }
    }
    let k = 0;
    while (k < n) {
      if (names[k] === null) {
        if (k + 1 < n && names[k + 1] === null) {
          names[k] = "wall_0";
          names[k + 1] = "wall_1";
          k += 2;
          continue;
        }
        names[k] = "plain";
      }
      k += 1;
    }
    return names as string[];
  }

  /**
   * {root, roof, near, low, far} for one building: near façades (south and
   * east, and the corners on them) with their low twins for the cut-away
   * (a doorway's opening has none), far façades (north and west) and the
   * roof, which sorts at the footprint's south-east corner above every slice.
   */
  building(parent: Node2D, b: CityGeometry.Building & Dict): Shell {
    const pack = this.pack;
    const ext = pack.resolve("exteriors", String(b.kind));
    const folder = "assets/" + String(ext.folder ?? "buildings/hall");
    const fp = b.footprint;
    const x0 = roundi(fp.x);
    const z0 = roundi(fp.y);
    const x1 = roundi(fp.endX);
    const z1 = roundi(fp.endY);
    const root = new Node2D(String(b.id).replaceAll(":", "_"));
    root.ySortEnabled = true;
    parent.add(root);
    const shell: Shell = { root, roof: root, near: [], low: [], far: [] };
    const banners = Boolean(ext.banners ?? false);
    const w = Number(b.wall ?? WALL);
    for (const side of b.sides as Dict[]) {
      const s: string = side.side;
      const plan = Townscape.facadePlan(["north", "south"].includes(s) ? x1 - x0 : z1 - z0, Townscape.doorStarts(side, fp), banners);
      for (let k = 0; k < plan.length; k++) {
        let at: Vec2;
        const prefix = ["north", "south"].includes(s) ? "s_" : "e_";
        switch (s) {
          case "north":
            at = new Vec2(x0 + k + 1, z0);
            break;
          case "south":
            at = new Vec2(x0 + k + 1, z1 + w);
            break;
          case "west":
            at = new Vec2(x0, z0 + k + 1);
            break;
          default:
            at = new Vec2(x1 + w, z0 + k + 1);
            break;
        }
        const full = pack.sprite(`${folder}/${prefix}${plan[k]}.png`, iso(at.x, at.y), root);
        if (s === "south" || s === "east") {
          shell.near.push(full);
          if (plan[k] === "door_m") {
            continue;
          }
          const low = pack.sprite(`${folder}/${prefix}low.png`, iso(at.x, at.y), root);
          low.visible = false;
          shell.low.push(low);
        } else {
          shell.far.push(full);
        }
      }
    }
    const h = w / 2;
    for (const c of [new Vec2(x0 - h, z0 - h), new Vec2(x1 + h, z0 - h), new Vec2(x0 - h, z1 + h), new Vec2(x1 + h, z1 + h)]) {
      const pier = pack.sprite(`${folder}/corner.png`, iso(c.x, c.y), root);
      if (c.equals(new Vec2(x0 - h, z0 - h))) {
        shell.far.push(pier);
        continue;
      }
      shell.near.push(pier);
      const low = pack.sprite(`${folder}/corner_low.png`, iso(c.x, c.y), root);
      low.visible = false;
      shell.low.push(low);
    }
    shell.roof = this.roof(root, ext, folder, new Rect2(x0, z0, x1 - x0, z1 - z0), w);
    return shell;
  }

  /** The roof: one node at the wall ring's south-east corner, its pieces drawn back to front inside it. */
  private roof(root: Node2D, ext: Dict, folder: string, r: Rect2, wall: number): Node2D {
    const pack = this.pack;
    const roof = new Node2D("Roof");
    roof.pos = iso(r.endX + wall, r.endY + wall);
    root.add(roof);
    const lift = Number(ext.wall_top ?? 5.2);
    if (String(ext.roof ?? "") === "sawtooth") {
      for (let t = 0; t < Math.trunc(r.w / TOOTH); t++) {
        const xb = r.x + TOOTH * t + TOOTH;
        for (let k = r.y; k < r.endY; k++) {
          const piece = k === r.y ? "roof_n" : k === r.endY - 1 ? "roof_s" : "roof_mid";
          pack.sprite(`${folder}/${piece}.png`, iso(xb, k + 1).sub(roof.pos), roof, false, lift);
        }
      }
    } else {
      const tiles = new Map<string, string | null>();
      for (let z = r.y; z < r.endY; z++) {
        for (let x = r.x; x < r.endX; x++) {
          tiles.set(cellKey(x, z), String(ext.roof_tile ?? ""));
        }
      }
      pack.bake(tiles, roof, "RoofTiles", lift, 1, roof.pos.mul(-1));
    }
    if ((ext.dome ?? null) !== null) {
      const c = new Vec2(r.x + r.w / 2, r.y + r.h / 2);
      pack.sprite(String(ext.dome), iso(c.x, c.y).sub(roof.pos), roof, false, lift);
    }
    return roof;
  }

  /**
   * Partition walls inside a building: low slices of the building's family
   * straddling the rooms' shared edge a to b, `wall` thick; `gaps` are its
   * doorways, [centre, width] in metres, each left open exactly as wide as
   * its door.
   */
  partition(parent: Node2D, folder: string, a: Vec2, b: Vec2, gaps: [Vec2, number][], building: string, wall = WALL): void {
    const alongX = isEqualApprox(a.y, b.y);
    const lo = alongX ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const hi = alongX ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const cuts: [number, number][] = [];
    for (const [at, width] of gaps) {
      const t = alongX ? at.x : at.y;
      cuts.push([t - width / 2, t + width / 2]);
    }
    cuts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const runs: [number, number][] = [];
    let from = lo;
    for (const c of cuts) {
      runs.push([from, c[0]]);
      from = c[1];
    }
    runs.push([from, hi]);
    for (const run of runs) {
      const length = run[1] - run[0];
      if (length <= 0.01) {
        continue;
      }
      for (let k = 0; k < Math.ceil(length - 0.01); k++) {
        const end = Math.min(run[0] + k + 1, run[1]);
        const at = alongX ? new Vec2(end, a.y + wall / 2) : new Vec2(a.x + wall / 2, end);
        this.pack.sprite(`${folder}/${alongX ? "s_" : "e_"}low.png`, iso(at.x, at.y), parent).setMeta("building", building);
      }
    }
  }

  // ---- Blocks ----

  /**
   * Houses and shops in a grid of lots across the block, each centred in its
   * lot; a tower centred on the block with a storey count of its own; all
   * inside a garden wall with a closed gate in the side facing `street`.
   */
  block(r: Rect2, heightClass: string, seed: string, street: Vec2 | null = null): Node2D {
    const pack = this.pack;
    const root = this.container("Block");
    const sc: Dict = pack.style.scenery ?? {};
    this.gardenWall(root, r, street);
    const inner = r.grow(-LOT_INSET);
    if (heightClass === "tower") {
      const t: Dict = sc.tower ?? {};
      const se = Townscape.inside(r.center().add(new Vec2(TOWER / 2, TOWER / 2)), this.band(t.base), inner);
      const mids = 3 + (hashString(seed) % 3);
      const at = iso(se.x, se.y);
      pack.sprite(t.base, at, root);
      for (let k = 0; k < mids; k++) {
        pack.sprite(t.mid, at, root, false, TOWER_BASE + k * TOWER_STOREY);
      }
      pack.sprite(t.top, at, root, false, TOWER_BASE + mids * TOWER_STOREY);
      return root;
    }
    const shop = heightClass === "shop";
    const lot = shop ? SHOP_LOT : HOUSE_LOT;
    const size = shop ? new Vec2(5, 4) : new Vec2(5, 5);
    const nx = Math.max(1, Math.trunc(r.w / lot.x));
    const nz = Math.max(1, Math.trunc(r.h / lot.y));
    const cell = new Vec2(r.w / nx, r.h / nz);
    const list: string[] = sc[shop ? "shops" : "houses"] ?? [];
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const centre = r.position.add(new Vec2((ix + 0.5) * cell.x, (iz + 0.5) * cell.y));
        // Neighbouring lots never repeat a house; the block's seed turns the sequence.
        const pick = list.length > 0 ? list[posmod(ix + 2 * iz + hashString(seed), list.length)] : null;
        const se = Townscape.inside(centre.add(size.div(2)), this.band(pick), inner);
        pack.sprite(pick, iso(se.x, se.y), root);
      }
    }
    return root;
  }

  /** Where a building whose band outline about its south-east corner is `band` stands with that corner nearest `se`, on the lattice, inside `inner`. */
  static inside(se: Vec2, band: number[], inner: Rect2): Vec2 {
    const out = [se.x, se.y];
    const lo0 = [inner.x, inner.y];
    const hi0 = [inner.endX, inner.endY];
    for (let axis = 0; axis < 2; axis++) {
      let lo = lo0[axis] - Number(band[2 * axis]);
      let hi = hi0[axis] - Number(band[2 * axis + 1]);
      lo = Math.ceil(lo / LATTICE - 1e-6) * LATTICE;
      hi = Math.floor(hi / LATTICE + 1e-6) * LATTICE;
      out[axis] = lo <= hi ? clampf(snappedf(out[axis], LATTICE), lo, hi) : snappedf((lo + hi) / 2, LATTICE);
    }
    return new Vec2(out[0], out[1]);
  }

  /** A block sprite's band outline about its south-east corner (kit.json `band`), or none. */
  band(path: unknown): number[] {
    const info: Dict = this.pack.kitSprites[String(path).replace(/^assets\//, "")] ?? {};
    return info.band ?? [0, 0, 0, 0];
  }

  /** A garden wall a metre at a time along the inside of lot `r`'s edges, with a closed gate facing `street`. */
  gardenWall(root: Node2D, r: Rect2, street: Vec2 | null): void {
    const sc: Dict = this.pack.style.scenery?.garden ?? {};
    const side = KitTown.sideToward(r, street);
    const x0 = roundi(r.x);
    const z0 = roundi(r.y);
    const x1 = roundi(r.endX);
    const z1 = roundi(r.endY);
    const sides: [boolean, number, number, number][] = [
      [true, z0 + GARDEN_WALL_IN, x0, x1],
      [true, z1 - GARDEN_WALL_IN, x0, x1],
      [false, x0 + GARDEN_WALL_IN, z0, z1],
      [false, x1 - GARDEN_WALL_IN, z0, z1],
    ];
    for (let k = 0; k < sides.length; k++) {
      const [alongX, line, lo, hi] = sides[k];
      const gated = k === side && hi - lo >= 4;
      const s = street ?? new Vec2();
      const gate = gated ? clampf(roundi(alongX ? s.x : s.y), lo + 2, hi - 2) : 0;
      let m = lo;
      while (m < hi) {
        if (gated && m === gate - 1) {
          const g = alongX ? new Vec2(gate, line) : new Vec2(line, gate);
          this.pack.sprite(sc[alongX ? "gate_x" : "gate_z"], iso(g.x, g.y), root);
          m += 2;
          continue;
        }
        const at = alongX ? new Vec2(m + 0.5, line) : new Vec2(line, m + 0.5);
        this.pack.sprite(sc[alongX ? "wall_x" : "wall_z"], iso(at.x, at.y), root);
        m += 1;
      }
    }
  }

  container(name: string): Node2D {
    const n = new Node2D(name);
    n.ySortEnabled = true;
    return n;
  }

  // ---- Ground: streets, the track and the river as cells ----

  /**
   * Paints the ground cells of every water and street item and of every
   * track in `tracks` ({key, points}, points in metres); returns item index
   * (or a track's key) -> {cell: tile}. Tracks win their cells from the
   * streets under them.
   */
  paintScenery(items: readonly Dict[], tracks: { key: string; points: Vec2[] }[] = []): Map<number | string, Map<string, string | null>> {
    const g: Dict = this.pack.style.ground ?? {};
    const owned = new Map<number | string, Map<string, string | null>>();
    const streetCells = new Map<string, number[]>();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      switch (String(item.kind ?? "")) {
        case "water":
          owned.set(i, this.water(CityGeometry.rectM(item.rect), g));
          break;
        case "street": {
          const mine = new Map<string, string | null>();
          owned.set(i, mine);
          const pts = CityGeometry.sceneryPoints(item);
          const w = Number(item.width ?? 400) / 100;
          for (let k = 1; k < pts.length; k++) {
            this.street(pts[k - 1], pts[k], w, g, mine, streetCells, i);
          }
          break;
        }
        default:
          break;
      }
    }
    // Junctions are plain asphalt; zebra crossings on either side of them.
    for (const [i, mine] of owned) {
      const item = items[i as number];
      if (String(item.kind) !== "street") {
        continue;
      }
      for (const c of mine.keys()) {
        if ((streetCells.get(c) ?? []).length > 1) {
          mine.set(c, g.street ?? null);
        }
      }
      this.crossings(items, i as number, owned, streetCells, g);
    }
    for (const track of tracks) {
      const key = String(track.key);
      const mine = new Map<string, string | null>();
      owned.set(key, mine);
      const pts = track.points;
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1];
        const b = pts[k];
        const alongX = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
        const steps = roundi(a.distanceTo(b));
        for (let s = 0; s < steps; s++) {
          const p = a.lerp(b, (s + 0.5) / steps);
          // A track whose middle runs along a cell edge is laid half in each row beside it.
          const across = alongX ? p.y : p.x;
          const laid = new Map<string, string | null>();
          if (Math.abs(across - roundi(across)) < 0.25) {
            const edge = roundi(across);
            if (alongX) {
              laid.set(cellKey(Math.floor(p.x), edge - 1), g.track_x_s ?? null);
              laid.set(cellKey(Math.floor(p.x), edge), g.track_x_n ?? null);
            } else {
              laid.set(cellKey(edge - 1, Math.floor(p.y)), g.track_z_e ?? null);
              laid.set(cellKey(edge, Math.floor(p.y)), g.track_z_w ?? null);
            }
          } else {
            laid.set(cellKey(Math.floor(p.x), Math.floor(p.y)), g[alongX ? "track_x" : "track_z"] ?? null);
          }
          for (const [c, tile] of laid) {
            mine.set(c, tile);
            for (const [j, other] of owned) {
              if (String(j) !== key) {
                other.delete(c);
              }
            }
          }
        }
      }
    }
    return owned;
  }

  private water(r: Rect2, g: Dict): Map<string, string | null> {
    const out = new Map<string, string | null>();
    const water: string[] = g.water ?? [];
    for (let z = Math.floor(r.y); z < Math.ceil(r.endY); z++) {
      for (let x = Math.floor(r.x); x < Math.ceil(r.endX); x++) {
        let tile: string | null = water.length > 0 ? water[0] : null;
        if (x === Math.floor(r.x)) {
          tile = g.quay_w ?? null;
        } else if (x === Math.ceil(r.endX) - 1) {
          tile = g.quay_e ?? null;
        }
        out.set(cellKey(x, z), tile);
      }
    }
    return out;
  }

  private street(a: Vec2, b: Vec2, w: number, g: Dict, out: Map<string, string | null>, all: Map<string, number[]>, index: number): void {
    const alongX = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const lo = alongX ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const hi = alongX ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const centre = alongX ? a.y : a.x;
    const rows: number[] = [];
    for (let q = Math.floor(centre - w / 2); q < Math.ceil(centre + w / 2); q++) {
      if (q + 0.5 > centre - w / 2 && q + 0.5 < centre + w / 2) {
        rows.push(q);
      }
    }
    const dashRow = rows.length >= 5 ? rows[Math.trunc(rows.length / 2)] : -99999;
    for (let s = Math.floor(lo); s < Math.ceil(hi); s++) {
      if (s + 0.5 < lo || s + 0.5 > hi) {
        continue;
      }
      for (const q of rows) {
        const c = alongX ? cellKey(s, q) : cellKey(q, s);
        let tile: string | null = g.street ?? null;
        if (q === rows[0]) {
          tile = g[alongX ? "kerb_n" : "kerb_w"] ?? null;
        } else if (q === rows[rows.length - 1]) {
          tile = g[alongX ? "kerb_s" : "kerb_e"] ?? null;
        } else if (q === dashRow && posmod(s, 4) < 2) {
          tile = g[alongX ? "dash_x" : "dash_z"] ?? null;
        }
        out.set(c, tile);
        let list = all.get(c);
        if (list === undefined) {
          list = [];
          all.set(c, list);
        }
        if (!list.includes(index)) {
          list.push(index);
        }
      }
    }
  }

  /** Zebra crossings on a street just outside each junction with another. */
  private crossings(items: readonly Dict[], i: number, owned: Map<number | string, Map<string, string | null>>, all: Map<string, number[]>, g: Dict): void {
    const mine = owned.get(i) as Map<string, string | null>;
    const pts = CityGeometry.sceneryPoints(items[i]);
    const last = pts[pts.length - 1];
    const alongX = Math.abs(last.x - pts[0].x) >= Math.abs(last.y - pts[0].y);
    const junction = new Set<number>();
    for (const c of mine.keys()) {
      if ((all.get(c) ?? []).length > 1) {
        const [x, z] = cellOf(c);
        junction.add(alongX ? x : z);
      }
    }
    for (const s of junction) {
      for (const step of [-1, 1]) {
        const t = s + step;
        if (junction.has(t)) {
          continue;
        }
        for (const [c, tile] of mine) {
          const [x, z] = cellOf(c);
          const along = alongX ? x : z;
          if (along !== t) {
            continue;
          }
          if (String(tile).includes("kerb") || (all.get(c) ?? []).length > 1) {
            continue;
          }
          mine.set(c, g[alongX ? "crossing_x" : "crossing_z"] ?? null);
        }
      }
    }
  }

  // ---- The bridge ----

  /** Back halves (deck, north parapet) sort at the north edge, front halves at the south edge, so walkers on the deck pass between. */
  bridge(a: Vec2, b: Vec2, width: number): Node2D {
    const root = this.container("Bridge");
    const folder = "assets/" + String(this.pack.style.scenery?.bridge?.folder ?? "scenery/bridge");
    const x0 = roundi(Math.min(a.x, b.x));
    const n = roundi(Math.abs(b.x - a.x));
    const z = (a.y + b.y) / 2;
    for (let k = 0; k < n; k++) {
      let name: string;
      if (k < 2) {
        name = `end_w_${k}`;
      } else if (k >= n - 2) {
        name = `end_e_${k - (n - 2)}`;
      } else {
        name = `span_${(k - 2) % 4}`;
      }
      this.pack.sprite(`${folder}/${name}_back.png`, iso(x0 + k + 1, z - width / 2), root);
      this.pack.sprite(`${folder}/${name}_front.png`, iso(x0 + k + 1, z + width / 2), root);
    }
    return root;
  }

  // ---- The tram ----

  /**
   * The tram about its middle under one y-sorted node: its back half's 1 m
   * slices sorting behind its riders, its front half's in front of them, and
   * a leaf sprite for each half of each door on both sides (named
   * Back/FrontDoor_<k>_<fore|aft>), which the pack slides open.
   */
  tram(): Node2D {
    const n = this.container("Tram");
    const spec: Dict = this.pack.style.scenery?.tram ?? {};
    for (const half of ["back", "front"]) {
      const list: string[] = spec[half] ?? [];
      const z = Number(spec[half + "_z"] ?? (half === "back" ? -1.3 : 1.3));
      for (let i = 0; i < list.length; i++) {
        const s = this.pack.sprite(list[i], iso(i + 0.5 - list.length / 2, z), n);
        s.name = `${half[0].toUpperCase()}${half.slice(1)}_${String(i).padStart(2, "0")}`;
      }
    }
    const layout = StylePack.tramLayout();
    const leafZ = Number(spec.leaf_z ?? 1.22);
    const leaf = Number(layout.door_width_cm ?? 130) / 400;
    const doorsCm: number[] = layout.doors_cm ?? [];
    for (let k = 0; k < doorsCm.length; k++) {
      const mid = Number(layout.length_cm) / 200 - Number(doorsCm[k]) / 100;
      for (const half of ["Back", "Front"]) {
        for (const [part, d] of [
          ["fore", leaf],
          ["aft", -leaf],
        ] as [string, number][]) {
          const z = half === "Back" ? -leafZ : leafZ;
          const s = this.pack.sprite(spec.door, iso(mid + d, z), n);
          s.name = `${half}Door_${k}_${part}`;
        }
      }
    }
    return n;
  }

  // ---- Railings ----

  /**
   * A railing along `pts`, a metre-long slice at a time so each sorts at its
   * own ground point, with a post at each open end, FENCE_OFF off the floor
   * it edges on the side no room covers, on the lattice.
   */
  fence(pts: Vec2[]): Node2D {
    const root = this.container("Fence");
    const rail: Dict = this.pack.style.scenery?.railing ?? {};
    const f = CityGeometry.fence(pts, 1.0);
    const outs: Vec2[] = [];
    const snap = (p: Vec2): Vec2 => new Vec2(snappedf(p.x, LATTICE), snappedf(p.y, LATTICE));
    for (const m of f.modules) {
      const alongX = Math.abs(m.dir.x) >= Math.abs(m.dir.y);
      const out = this.offTheFloor(m.centre, m.dir).mul(FENCE_OFF);
      outs.push(out);
      const at = snap(m.centre.add(out));
      this.pack.sprite(rail[alongX ? "x" : "z"], iso(at.x, at.y).add(new Vec2(0, -16 * this.pack.deckAt(at))), root);
    }
    for (let k = 0; k < f.posts.length; k++) {
      const m = f.modules[k === 0 ? 0 : f.modules.length - 1];
      const inward = m.dir.mul(FENCE_OFF * (k === 0 ? 1 : -1));
      const p = snap(f.posts[k].add(k === 0 ? outs[0] : outs[outs.length - 1]).add(inward));
      this.pack.sprite(rail.post, iso(p.x, p.y).add(new Vec2(0, -16 * this.pack.deckAt(p))), root);
    }
    return root;
  }

  /** The unit way across a fence run through `p` along `dir` toward the side no room's floor covers; zero when rooms (or none) lie either side. */
  private offTheFloor(p: Vec2, dir: Vec2): Vec2 {
    const across = new Vec2(-dir.y, dir.x);
    const left = !this.onAFloor(p.add(across.mul(0.3)));
    const right = !this.onAFloor(p.sub(across.mul(0.3)));
    if (left === right) {
      return new Vec2();
    }
    return left ? across : across.mul(-1);
  }

  onAFloor(p: Vec2): boolean {
    for (const r of this.pack.roomRects.values()) {
      if (CityGeometry.rectM(r.rect).hasPoint(p)) {
        return true;
      }
    }
    return false;
  }
}
