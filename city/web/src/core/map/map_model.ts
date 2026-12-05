// Follows city/godot/core/map/map_model.gd.
//
// A pure, testable model of the district's places for the map screen:
// which facilities are places, their categories, the projection between
// metres and map pixels, filter and search, arrow-key selection, occupancy
// counted from a projection, non-overlapping label placement, the transit
// lines' routes, and when the next tram comes to a stop; and the displays
// to read in each place, which the List tab lists as text under it.
// Holds no elements and draws nothing.

import * as CityGeometry from "../city_geometry";
import type { Dict } from "../gd";
import { Rect2, Vec2, clampf, degToRad } from "../gd";
import { TramTimes } from "../tram_times";
import { Color } from "../ui/ui_theme";

/** The four categories, in the order the legend and sort show them. A place with none of these sorts after all of them. */
export const CATEGORIES = ["workshop", "library", "transit", "park"];
export const COLOURS: Readonly<Record<string, Color>> = {
  workshop: Color.hex("#E8731A"),
  library: Color.hex("#2F6FD6"),
  transit: Color.hex("#7A3FC2"),
  park: Color.hex("#3E9A4A"),
};

/** A pin's size on screen at zoom 1, so label placement can keep clear of it. */
export const PIN_PX = 40.0;
/** The gap kept between a label and whatever it is tried clear of: a pin's edge, in the below/above/right/left tries, or another label. */
export const LABEL_GAP = 18.0;
/** The cone, either side of the given direction, that step() searches. */
export const STEP_CONE_DEG = 60.0;

export interface Place {
  id: string;
  name: string;
  category: string;
  rooms: { id: string; name: string }[];
  /** Metres. */
  footprint: Rect2;
  /** Metres. */
  centre: Vec2;
}

/** A display to read: its placement, its kind's name, its panel's title ("" when it shows nothing), whether sample, and the facility it stands in. */
export interface Thing {
  id: string;
  name: string;
  title: string;
  sample: boolean;
  place: string;
}

export interface Route {
  id: string;
  name: string;
  points: Vec2[];
}

/** A row of the List tab: a place or a display. */
export type Row = Place | Thing;

/** Godot's `Vector2.angle_to`. */
function angleTo(a: Vec2, b: Vec2): number {
  return Math.atan2(a.cross(b), a.dot(b));
}

/** Godot's `Rect2.encloses`. */
export function encloses(outer: Rect2, inner: Rect2): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

export class MapModel {
  static readonly CATEGORIES = CATEGORIES;
  static readonly COLOURS = COLOURS;
  static readonly PIN_PX = PIN_PX;
  static readonly LABEL_GAP = LABEL_GAP;
  static readonly STEP_CONE_DEG = STEP_CONE_DEG;

  /** The whole district, in metres (CityGeometry.extent of the layout). */
  extent = new Rect2();
  /** One per facility with a room to draw, sorted by category order then by name. */
  places: Place[] = [];
  /** One per transit line, drawn in the Transit colour. */
  routes: Route[] = [];
  /** When the next tram comes to each stop, from the same layout; it takes in each projection the map is given. */
  trams = new TramTimes();

  /** A category to show, or "" for every place. */
  filter = "";
  /** A case-insensitive substring of a place's name; "" shows every place. The search is the List tab's: it narrows `visiblePlaces`, never the map's own places (`mapPlaces`). */
  query = "";
  /** The selected facility's ID (or on the List tab, a display's placement ID), or "" when nothing is selected. */
  selected = "";
  /** "You are here", in metres; where the first arrow press starts from. */
  origin = new Vec2(0, 0);
  /** The pins' shape (one of MapTheme.PINS), which says where a pin stands (see pinRect), so the labels keep clear of it. */
  pin = "badge";

  /** The displays to read, for the List tab, by placement ID. */
  things = new Map<string, Thing>();

  /** Facility ID or room ID -> its place. */
  private readonly byId = new Map<string, Place>();

  /** Builds the model from a district layout (the manifest, parsed): its extent and its places, `facility:streets` left out. */
  static fromLayout(layout: Dict): MapModel {
    const m = new MapModel();
    m.extent = CityGeometry.extent(layout);
    const built: Place[] = [];
    for (const d of layout.city?.districts ?? []) {
      for (const f of d.facilities ?? []) {
        if (f.id === "facility:streets") {
          continue;
        }
        const rooms: Dict[] = f.rooms ?? [];
        let footprint = new Rect2();
        let hasRect = false;
        for (const r of rooms) {
          if (r.rect !== null && r.rect !== undefined) {
            const rc = CityGeometry.rectM(r.rect);
            footprint = hasRect ? footprint.merge(rc) : rc;
            hasRect = true;
          }
        }
        if (!hasRect) {
          continue;
        }
        built.push({
          id: String(f.id),
          name: String(f.name ?? f.id),
          category: String(f.category ?? ""),
          rooms: rooms.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id) })),
          footprint,
          centre: footprint.center(),
        });
      }
    }
    built.sort((a, b) => (MapModel.before(a, b) ? -1 : MapModel.before(b, a) ? 1 : 0));
    m.places = built;
    for (const line of layout.lines ?? []) {
      m.routes.push({ id: String(line.id), name: String(line.name ?? line.id), points: (line.points ?? []).map((p: Dict) => CityGeometry.ptM(p)) });
    }
    m.trams = TramTimes.fromLayout(layout);
    for (const p of built) {
      m.byId.set(p.id, p);
      for (const r of p.rooms) {
        m.byId.set(r.id, p);
      }
    }
    return m;
  }

  private static categoryRank(category: string): number {
    const i = CATEGORIES.indexOf(category);
    return i < 0 ? CATEGORIES.length : i;
  }

  /** Sorted by category order (the four, then ""), then by name. */
  private static before(a: Place, b: Place): boolean {
    const ra = MapModel.categoryRank(a.category);
    const rb = MapModel.categoryRank(b.category);
    if (ra !== rb) {
      return ra < rb;
    }
    return a.name < b.name;
  }

  private scale(sizePx: Vec2): number {
    if (this.extent.w <= 0.0 || this.extent.h <= 0.0) {
      return 1.0;
    }
    return Math.min(sizePx.x / this.extent.w, sizePx.y / this.extent.h);
  }

  /** The base picture is fitted to `sizePx` keeping the extent's aspect, letterboxed evenly on whichever axis has room left over. */
  private letterbox(sizePx: Vec2): Vec2 {
    const scale = this.scale(sizePx);
    return sizePx.sub(this.extent.size.mul(scale)).mul(0.5);
  }

  /** Metres to map pixels: north up, since the world's own z-south axis already runs the way pixel y does. */
  toMap(pM: Vec2, sizePx: Vec2): Vec2 {
    return pM.sub(this.extent.position).mul(this.scale(sizePx)).add(this.letterbox(sizePx));
  }

  fromMap(px: Vec2, sizePx: Vec2): Vec2 {
    const scale = this.scale(sizePx);
    return px.sub(this.letterbox(sizePx)).div(scale).add(this.extent.position);
  }

  /** A place by its own facility ID or any of its rooms' IDs, or a display's by its placement ID; null if unknown. */
  place(id: string): Place | null {
    const thing = this.things.get(id);
    if (thing !== undefined) {
      return this.byId.get(thing.place) ?? null;
    }
    return this.byId.get(id) ?? null;
  }

  /** Adds the displays to read (`surfaces`: Surfaces.ofLayout with panels), each in the place whose rooms it stands in, else the nearest place. */
  addThings(surfaces: readonly Dict[]): void {
    for (const s of surfaces) {
      const at: Vec2 = (s.pos as Vec2).div(100.0);
      let best = "";
      let bestDistance = Infinity;
      for (const p of this.places) {
        const distance = p.footprint.hasPoint(at) ? 0.0 : p.centre.sub(at).length();
        if (distance < bestDistance) {
          bestDistance = distance;
          best = p.id;
        }
      }
      const panel: Dict = s.panel ?? {};
      this.things.set(String(s.id), { id: String(s.id), name: String(s.name), title: String(panel.title ?? ""), sample: panel.sample === true, place: best });
    }
  }

  /** The displays in place `placeId`, by placement ID. */
  thingsIn(placeId: string): Thing[] {
    const ids = [...this.things.keys()].filter((id) => this.things.get(id)?.place === placeId);
    ids.sort();
    return ids.map((id) => this.things.get(id) as Thing);
  }

  /** The List tab's rows, top to bottom: each place shown (see visiblePlaces), then the displays in it. */
  listRows(): Row[] {
    const out: Row[] = [];
    for (const p of this.visiblePlaces()) {
      out.push(p);
      out.push(...this.thingsIn(p.id));
    }
    return out;
  }

  /** The places the Map tab shows: `places`, honouring `filter`. */
  mapPlaces(): Place[] {
    return this.places.filter((p) => this.filter === "" || p.category === this.filter);
  }

  /** The List tab's rows: `places`, honouring `filter` and `query`. */
  visiblePlaces(): Place[] {
    const q = this.query.toLowerCase();
    return this.mapPlaces().filter((p) => q === "" || p.name.toLowerCase().includes(q));
  }

  /** Selects `id`, if it names a known place, one of its rooms or a display; otherwise leaves the selection as it was. */
  select(id: string): void {
    if (this.things.has(id)) {
      this.selected = id;
      return;
    }
    const p = this.place(id);
    if (p !== null) {
      this.selected = p.id;
    }
  }

  /**
   * Moves the selection to the nearest place on the map whose direction from
   * the selected place's centre (or `origin`, with nothing selected) is
   * within 60 degrees of the screen direction `dir` (+y is south). Nothing
   * changes when there is no such place.
   */
  step(dir: Vec2): void {
    if (dir.x === 0 && dir.y === 0) {
      return;
    }
    let from = this.origin;
    const current = this.place(this.selected);
    if (current !== null) {
      from = current.centre;
    }
    const wanted = dir.normalized();
    const cone = degToRad(STEP_CONE_DEG);
    let best: Place | null = null;
    let bestDist = Infinity;
    for (const p of this.mapPlaces()) {
      if (p.id === this.selected) {
        continue;
      }
      const to = p.centre.sub(from);
      const dist = to.length();
      if (dist < 0.0001) {
        continue;
      }
      if (Math.abs(angleTo(to.normalized(), wanted)) > cone) {
        continue;
      }
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }
    if (best !== null) {
      this.selected = best.id;
    }
  }

  /** The next (`delta` 1) or previous (`delta` -1) row in `listRows()` order (a place or a display), clamped to its ends. */
  stepRow(delta: number): void {
    const list = this.listRows();
    if (list.length === 0) {
      return;
    }
    let idx = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === this.selected) {
        idx = i;
        break;
      }
    }
    this.selected = list[Math.trunc(clampf(idx + delta, 0, list.length - 1))].id;
  }

  /** The stop `place` is, {line, stop}, or null for a place that is none. */
  stopOf(place: Place | null): { line: string; stop: string } | null {
    if (place === null || place.category !== "transit") {
      return null;
    }
    return this.trams.stopAmong(place.rooms.map((r) => r.id));
  }

  /** A stop's card line, "East in 12 s · West in 27 s", or "" for a place that is no stop. */
  nextTrams(place: Place | null): string {
    const at = this.stopOf(place);
    return at === null ? "" : this.trams.cardLine(at.line, at.stop);
  }

  /** How many occupants are in `place`'s rooms, in the viewer's own projection. Never counts `waiting`: those are outside the room's door. */
  static occupancy(projection: Dict, place: Place | null): number {
    const roomIds = new Set<string>();
    for (const r of place?.rooms ?? []) {
      roomIds.add(r.id);
    }
    let total = 0;
    for (const room of projection?.rooms ?? []) {
      if (roomIds.has(room.id)) {
        total += (room.occupants ?? []).length;
      }
    }
    return total;
  }

  private static area(r: Rect2): number {
    return r.w * r.h;
  }

  private static clamped(r: Rect2, bounds: Vec2): Rect2 {
    const x = clampf(r.x, 0.0, Math.max(0.0, bounds.x - r.w));
    const y = clampf(r.y, 0.0, Math.max(0.0, bounds.y - r.h));
    return new Rect2(x, y, r.w, r.h);
  }

  /**
   * A pin's rectangle, `PIN_PX` square, for a place at `anchor` (map
   * pixels). A `drop` pin stands on its place: the middle of its foot, where
   * its point is, is on the place, and the pin rises above it. A badge or a
   * square is centred on the place.
   */
  static pinRect(anchor: Vec2, shape = "badge"): Rect2 {
    if (shape === "drop") {
      return new Rect2(anchor.x - PIN_PX / 2.0, anchor.y - PIN_PX, PIN_PX, PIN_PX);
    }
    return new Rect2(anchor.x - PIN_PX / 2.0, anchor.y - PIN_PX / 2.0, PIN_PX, PIN_PX);
  }

  private static blocked(r: Rect2, placed: readonly Rect2[], pins: readonly Rect2[]): boolean {
    return placed.some((pr) => r.intersects(pr)) || pins.some((pr) => r.intersects(pr));
  }

  /**
   * The centres of the below/above/right/left tries for a label `half` its
   * size, each kept `LABEL_GAP` clear of `box`: the place's own pin, or, for
   * a place with no pin, the empty rectangle at its spot.
   */
  private static sideTries(box: Rect2, half: Vec2): Vec2[] {
    const middle = box.center();
    return [
      new Vec2(middle.x, box.endY + LABEL_GAP + half.y),
      new Vec2(middle.x, box.y - LABEL_GAP - half.y),
      new Vec2(box.endX + LABEL_GAP + half.x, middle.y),
      new Vec2(box.x - LABEL_GAP - half.x, middle.y),
    ];
  }

  /**
   * The label rectangle of every place on the map (`mapPlaces`, so the
   * places a filter hides neither take a spot nor block one), in pixels,
   * keyed by facility ID; a place whose label cannot be placed without
   * overlap is left out. `measure(text)` gives a label's size for its text.
   */
  layoutLabels(sizePx: Vec2, measure: (text: string) => Vec2): Map<string, Rect2> {
    const shown = this.mapPlaces();
    const pins: Rect2[] = [];
    for (const p of shown) {
      if (p.category !== "") {
        pins.push(MapModel.pinRect(this.toMap(p.centre, sizePx), this.pin));
      }
    }
    // Godot's sort is not stable; neither order of two equal areas is
    // promised, and the district has none.
    const ordered = [...shown].sort((a, b) => MapModel.area(b.footprint) - MapModel.area(a.footprint));
    const placed: Rect2[] = [];
    const out = new Map<string, Rect2>();
    for (const p of ordered) {
      const anchor = this.toMap(p.centre, sizePx);
      const textSize = measure(p.name);
      const half = textSize.div(2.0);
      const hasPin = p.category !== "";
      // A place with its own pin starts below it, then tries the other
      // three sides; a place with no pin starts centred on itself, then
      // tries the same four sides (clearing only other places' pins).
      let tries = MapModel.sideTries(hasPin ? MapModel.pinRect(anchor, this.pin) : new Rect2(anchor.x, anchor.y, 0, 0), half);
      if (!hasPin) {
        tries = [anchor, ...tries];
      }
      for (const centre of tries) {
        const r = MapModel.clamped(new Rect2(centre.x - half.x, centre.y - half.y, textSize.x, textSize.y), sizePx);
        if (!MapModel.blocked(r, placed, pins)) {
          placed.push(r);
          out.set(p.id, r);
          break;
        }
      }
    }
    return out;
  }
}
