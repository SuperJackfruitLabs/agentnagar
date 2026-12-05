// Follows city/godot/styles/style_pack.gd.
//
// The interface every style pack implements, and the bookkeeping they
// share. A pack is a folder under the styles folder holding style.json and
// its assets, with a pack.ts here that extends this class. It draws only
// what it is given: the client passes it the viewer's projection, never the
// world.
//
// `original` reads a material's `userData` where Godot reads a resource's
// meta.

import { Group, Vector3 } from "three";
import type { Camera, Mesh, Object3D, Sprite, Texture, WebGLRenderer } from "three";
import type { Assets } from "../core/assets";
import { kinds as catalogueKinds } from "../core/catalogue";
import * as CityGeometry from "../core/city_geometry";
import { facilitiesOf } from "../core/cutaway";
import type { Dict } from "../core/gd";
import { Rect2, Vec2, clampf, degToRad } from "../core/gd";
import { point } from "../core/motion";
import { NavQuery } from "../core/nav_query";
import { FpvCamera } from "../core/fpv_camera";
import { free } from "../core/nodes";
import * as PlayerMarker from "../core/player_marker";
import type { TextSprite } from "../core/text_sprite";
import type { SpriteSoftSet } from "../core/soft_contacts";
import { Signal } from "../core/ui/screen";
import * as Surfaces from "./surfaces";

/**
 * Every semantic key the district can emit but the catalogue's kinds (see
 * required()); style.json maps each to an asset or treatment, or lists it
 * under declared_placeholders.
 */
/** What a workstation's screen shows (StylePack.screens). */
export interface ScreenShown {
  state: string;
  feed: Texture | null;
  pulse: number;
}

export const REQUIRED: Readonly<Record<string, readonly string[]>> = {
  occupants: ["GuildAgent", "CityRoleAgent", "PersonalAgent", "SimCitizen", "Human"],
  seats: ["desk", "workstation", "bench", "cafe-table", "reading-chair"],
  rooms: ["workshop", "commons", "reading-room", "cafe", "cafe-terrace", "plaza", "park", "tram-stop"],
  exteriors: ["guild-hall", "library", "cafe"],
  headlines: ["Working", "Waiting", "Queued", "Idle", "Done", "Present", "Offline", "Error", "Stale", "Unknown"],
  badges: ["Ai", "Simulation"],
  // How displays draw their panels at each level of detail (Surfaces):
  // `far` its `icon_key` (`chip`: the kind's name), `near` its headlines'
  // `colour`, `font_scale` and `max_lines`, and `open` the overlay.
  surfaces: ["far", "near", "open"],
};

/** How far a right stick held over drags the view, in pixels a second. */
export const STICK_DRAG_PX_PER_S = 400;
/** The name of the local player's marker under its occupant's node. */
export const PLAYER_MARKER = "YouMarker";
/** How fast a right stick held over turns the first-person view, in degrees a second. */
export const FPV_TURN_DEG_PER_S = 140.0;
/**
 * The layer a body hidden in first person is drawn on: the sun's shadow
 * camera sees it, the view does not, so it keeps only its shadow.
 */
export const SHADOW_ONLY_LAYER = 6;
/** The colour round the district on the map, and the plain picture a style without its own draws. */
export const MAP_LETTERBOX = "#F4F1EA";
/** Within this many metres of someone a display is the one in focus (Interact.OVERHEAD_REACH_M). */
export const OVERHEAD_REACH_M = 1.5;

/**
 * The map's base picture (Godot's Texture2D): the district from straight
 * above on a canvas, or, without a page, its size and colour alone; a
 * stand-in is never kept (see StylePack.standIn).
 */
export interface MapPicture {
  canvas: HTMLCanvasElement | null;
  width: number;
  height: number;
  /** The colour a plain picture is filled with; "" for a drawn one. */
  colour: string;
  standIn: boolean;
  /** Pixel art's plan, pixel for pixel (its pixels are read by the tests). */
  plan?: { width: number; height: number; hexAt(x: number, y: number): string };
}

/** A picture `width` by `height` of `colour` all over. */
export function plainPicture(width: number, height: number, colour: string): MapPicture {
  let canvas: HTMLCanvasElement | null = null;
  if (typeof document !== "undefined") {
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext?.("2d") ?? null;
    if (g !== null) {
      g.fillStyle = colour;
      g.fillRect(0, 0, width, height);
    }
  }
  return { canvas, width, height, colour, standIn: false };
}

/** Godot's `call_deferred`: `fn` runs once the work under way is done. */
export function callDeferred(fn: () => void): void {
  queueMicrotask(fn);
}
/** What someone using a thing is doing, on their name tag, by capability. */
export const USING_WORDS: Readonly<Record<string, string>> = { sit: "sitting", read: "reading", use: "at a workstation" };
/**
 * How far into the screen a walking avatar may go before the view
 * follows, as a fraction of its size from each edge.
 */
export const VIEW_MARGIN = 0.25;
/** How quickly the view catches up, per second. */
export const VIEW_FOLLOW_RATE = 4;
/** The walk clips are timed for this pace, in cm a second. */
export const WALK_CM_S = 125;
/** How long a tram's doors take to open or shut, in seconds. */
export const DOOR_S = 0.4;
/**
 * Trams fade over this last stretch before each portal (cm): gone with
 * their middle at the portal, whole this far inside.
 */
export const PORTAL_FADE_CM = 1000;

let tramLayoutShared: Dict = {};

export class StylePack extends Group {
  static readonly REQUIRED = REQUIRED;
  /** Whether the pack decodes its own pictures from their bytes (a 2D kit's sprites), where a 3D pack is given textures. */
  readonly rawPictures: boolean = false;
  static readonly WALK_CM_S = WALK_CM_S;
  static readonly DOOR_S = DOOR_S;
  static readonly PORTAL_FADE_CM = PORTAL_FADE_CM;

  style: Dict = {};
  /** The places this pack was built from (the manifest without its people). */
  manifest: Dict = {};
  /** The pack's files, loaded before it is built (see Assets). */
  assets: Assets | null = null;
  /** Buildings currently shown open. */
  openIds = new Set<string>();
  /** When true, an open building keeps its roof and only its near walls drop. */
  keepRoofs = false;
  /** Nodes drawn for scenery items. */
  sceneryNodes: Object3D[] = [];
  /**
   * Placement ID -> the node drawn for it: its own, or for a kind drawn many
   * at a time, the multimesh holding it (whose `placementIds` lists its
   * instances' placements in order). See tagPlacement.
   */
  placementNodes = new Map<string, Object3D>();
  /**
   * What the pack scatters of its own beyond the placements (moored boats,
   * clutter): [{node, rectCm}], each rect the ground it stands on. None may
   * lie within 10 cm of a walkable cell (CityGeometry.clearOfWalkable).
   */
  decor: { node: Object3D; rectCm: Rect2 }[] = [];
  /** The pack's folder's name, as its style is asked for. */
  packDir = "";
  /** id -> the occupant's name tag; refreshLabel keeps its text and visibility current. */
  labels = new Map<string, TextSprite>();
  /** Keys this pack was asked for but has no mapping for, as "section/key". */
  missing: string[] = [];
  /** id -> the occupant's root node. */
  nodes = new Map<string, Object3D>();
  /** id -> the occupant's latest view from the projection. */
  views = new Map<string, Dict>();
  namesOn = false;
  selected = "";
  hovered = "";
  /** The viewer the projection was made for: "public" or a person's city ID. */
  viewer = "public";
  /** The local player's occupant; "" for none. */
  playerId = "";
  /**
   * What the pack was last told, recorded the same way by every pack (packs
   * call super in their overrides).
   */
  poses = new Map<string, string>();
  /** id -> the pace someone is shown walking at, in cm a second. */
  strides = new Map<string, number>();
  headlines = new Map<string, string>();
  minutes = -1;
  /**
   * The player's Low graphics quality: a pack that can draw more cheaply
   * does so while this is on.
   */
  qualityLow = false;
  /** Calm mode: the view cut rather than eased when it follows the avatar. */
  calm = false;
  /** The player's look settings, handed to the cameras by `applyLook`. */
  lookScale = 1;
  stickScale = 1;
  invertY = false;
  /** How hard it rains, 0 to 1, as the host eases it; a pack draws it. */
  rain = 0;
  /** The size of the view the pack is drawn in, in CSS pixels. */
  viewSize = new Vec2(1280, 720);

  /** Nodes drawn for the transit lines' tracks, in the manifest's order. */
  trackNodes: Object3D[] = [];
  /** Bridges walkers cross: {a, b, width} in metres. */
  bridges: CityGeometry.Bridge[] = [];
  /** Wall runs the first-person eye keeps clear of: {a, b, half} in metres. */
  walls: CityGeometry.Wall[] = [];

  /**
   * Every workstation drawn with a screen the in-world monitor lights
   * (StationMonitor): its seat's or placement's ID -> {state, feed, pulse}
   * as last shown. `state` is "idle" (the style's dark screen), "in_use"
   * (its glow) or "live" (`feed`, a texture of the station computer); a
   * `pulse` from 0 to 1 brightens it while the station's chat works.
   */
  screens = new Map<string, ScreenShown>();

  // ---- Vehicles and their riders ----

  /** id -> a vehicle's root node, drawn from the projection's vehicles. */
  vehicleNodes = new Map<string, Object3D>();
  /** id -> the vehicle's latest view. */
  vehicleViews = new Map<string, Dict>();
  /** id -> [front (cm), heading (degrees)] it was last stood at. */
  vehiclePlaces = new Map<string, [Vec2, number]>();
  /** id -> whether its doors are shown open. */
  doors = new Map<string, boolean>();
  /**
   * Occupant id -> the vehicle it rides inside, and its place there (cm,
   * in the vehicle's frame; see seatRider).
   */
  riders = new Map<string, string>();
  riderOffsets = new Map<string, Vec2>();

  /** The walkable grid the layout carries, made when first asked for. */
  private walkable: NavQuery | null = null;
  /**
   * Each line's tracks as vehicleOpacity measures them, made once:
   * "<line id>:<direction index>" -> {track (cm points), length (cm)}.
   */
  private readonly opacityTracks = new Map<string, { track: Vec2[]; length: number } | null>();

  setup(s: Dict): void {
    this.style = s;
  }

  /**
   * The mapping for `key` in `section`, or {placeholder: true} after noting
   * the gap. A pack never borrows another pack's art.
   */
  resolve(section: string, key: string): Dict {
    const entry = this.style[section]?.[key];
    if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) {
      return entry;
    }
    const name = section + "/" + key;
    if (!this.missing.includes(name)) {
      this.missing.push(name);
    }
    return { placeholder: true };
  }

  /** Required keys neither mapped nor declared as placeholders. */
  static unmapped(s: Dict): string[] {
    const declared: string[] = s.declared_placeholders ?? [];
    const out: string[] = [];
    const keys = StylePack.required();
    for (const section of Object.keys(keys)) {
      for (const key of keys[section]) {
        const name = section + "/" + key;
        if (!(key in (s[section] ?? {})) && !declared.includes(name)) {
          out.push(name);
        }
      }
    }
    return out;
  }

  /** The catalogue's kinds by ID, in its order, as the core carries them. */
  static kinds(): Readonly<Record<string, Dict>> {
    return catalogueKinds();
  }

  /**
   * Every key style.json maps: REQUIRED, and under "props" every kind of the
   * catalogue, which a style skins as a placement of it. A kind drawn from
   * another section says which: {"seat": key} (the seats section's art),
   * {"building": key} (the exteriors'), {"block": height class} (the
   * townscape's lots) or {"vehicle": true} (the trams the projection runs).
   */
  static required(): Record<string, readonly string[]> {
    return { ...REQUIRED, props: Object.keys(StylePack.kinds()) };
  }

  static occupantKey(view: Dict): string {
    return String(view.kind?.type ?? "Unknown");
  }

  /**
   * The text of an occupant's name tag: name, badge, what it is using
   * ("reading", "sitting"), and the task summary only when the projection
   * carries one.
   */
  labelText(id: string): string {
    const v: Dict = this.views.get(id) ?? {};
    const parts = [String(v.display_name ?? id)];
    const kind: Dict = v.kind ?? {};
    if (kind.type === "PersonalAgent" && kind.owner === this.viewer) {
      parts.push("· your agent");
    } else if (v.badge === "Ai") {
      parts.push("· AI");
    } else if (v.badge === "Simulation") {
      parts.push("· simulation");
    }
    const using = v.using;
    if (using !== null && typeof using === "object") {
      const capability = String(using.capability ?? "");
      parts.push("· " + (USING_WORDS[capability] ?? capability));
    }
    let text = parts.join(" ");
    if ((v.task_summary ?? null) !== null) {
      text += "\n" + String(v.task_summary);
    }
    return text;
  }

  labelVisible(id: string): boolean {
    return this.namesOn || id === this.selected || id === this.hovered;
  }

  // ---- Scenery, buildings and cameras (shared bookkeeping) ----

  /**
   * Draws every scenery item (packs implement makeScenery()), then the
   * rails of every transit line in the manifest, a node a track (packs
   * implement makeTrack()).
   */
  buildScenery(items: readonly Dict[]): void {
    for (const item of items) {
      const kind = String(item.kind ?? "");
      if (kind === "bridge") {
        const ends = CityGeometry.sceneryPoints(item);
        this.bridges.push({ a: ends[0], b: ends[1], width: Number(item.width ?? 400) / 100 });
      }
      const node = this.makeScenery(item);
      if (node !== null) {
        this.styleNode(node);
        node.userData.kind = kind;
        node.userData.scenery = kind;
        this.sceneryParent().add(node);
        this.sceneryNodes.push(node);
      }
    }
    for (const line of this.manifest.lines ?? []) {
      const count = (line.tracks ?? []).length;
      for (let index = 0; index < count; index++) {
        const node = this.makeTrack(line, index);
        if (node !== null) {
          this.styleNode(node);
          node.name = `Track_${String(line.id).replaceAll(":", "_")}_${index}`;
          node.userData.line = String(line.id);
          node.userData.scenery = "track";
          this.sceneryParent().add(node);
          this.trackNodes.push(node);
        }
      }
    }
  }

  /**
   * Warns of a placement whose kind is drawn from elsewhere, naming the
   * kind and the section its art is in: a building stands as a facility and
   * a vehicle runs on a line, never as a district placement. True when it
   * is one (the pack then marks its spot with a placeholder).
   */
  warnDrawnElsewhere(id: string, kind: string, entry: Dict): boolean {
    let section = "";
    if ("building" in entry) {
      section = `the exteriors section (${entry.building}), drawn for a facility`;
    } else if ("vehicle" in entry) {
      section = "the vehicle a line's projection runs";
    }
    if (section === "") {
      return false;
    }
    console.warn(`${id} is a ${kind} placement, but a ${kind}'s art is ${section}; a placeholder marks it`);
    return true;
  }

  /**
   * Records `node` as what was drawn for placement `id`, tagged with its ID
   * so tools can tell whose it is.
   */
  tagPlacement(node: Object3D, id: string): void {
    node.userData.placementId = id;
    this.placementNodes.set(id, node);
  }

  /**
   * Records a multimesh drawing several placements, one an instance, tagged
   * with their IDs in instance order.
   */
  tagPlacements(node: Object3D, ids: readonly string[]): void {
    node.userData.placementIds = [...ids];
    for (const id of ids) {
      this.placementNodes.set(id, node);
    }
  }

  // ---- Workstation screens ----

  /** Records the screen drawn for workstation `id`, idle, for the monitor. */
  addScreen(id: string): void {
    this.screens.set(id, { state: "idle", feed: null, pulse: 0.0 });
  }

  /**
   * Shows workstation `id`'s screen as `state`, with `feed` when live and
   * `pulse`; nothing for a desk drawn without a screen, and nothing drawn
   * again when nothing changed.
   */
  showScreen(id: string, state: string, feed: Texture | null = null, pulse = 0.0): void {
    const was = this.screens.get(id);
    if (was === undefined) {
      return;
    }
    const shown: ScreenShown = { state, feed: state === "live" ? feed : null, pulse };
    if (shown.state === was.state && shown.feed === was.feed && shown.pulse === was.pulse) {
      return;
    }
    this.screens.set(id, shown);
    this.drawScreen(id, shown);
  }

  /** Draws what showScreen recorded for `id`; the pack's own. */
  protected drawScreen(_id: string, _shown: ScreenShown): void {}

  /**
   * The size of the feed workstation `id`'s screen shows, in pixels; zero
   * where it can show none (no screen, or a face the view never sees).
   */
  screenFeedSize(_id: string): Vec2 {
    return new Vec2(0, 0);
  }

  /** Where workstation `id`'s screen stands on the ground, metres; null for a desk drawn with none. */
  screenPoint(_id: string): Vec2 | null {
    return null;
  }

  /** What the pack lights over workstation `id`'s screen, or null. */
  screenOverlay(_id: string): Object3D | null {
    return null;
  }

  /**
   * The walkable grid the layout carries (see NavQuery.fromLayout), for
   * keeping the pack's own scatter off walkable ground; an empty grid when
   * the manifest has none.
   */
  walkableGrid(): NavQuery {
    if (this.walkable === null) {
      this.walkable = NavQuery.fromLayout(this.manifest);
    }
    return this.walkable;
  }

  /**
   * Whether scatter of the pack's own may stand on `rectM` (metres): no
   * walkable cell's centre within 10 cm of it. Recorded in `decor` when it
   * may.
   */
  placeDecor(node: Object3D, rectM: Rect2): boolean {
    const x = Math.floor(rectM.x * 100);
    const y = Math.floor(rectM.y * 100);
    const rectCm = new Rect2(x, y, Math.ceil(rectM.w * 100), Math.ceil(rectM.h * 100));
    if (!CityGeometry.clearOfWalkable(this.walkableGrid(), rectCm)) {
      return false;
    }
    this.decor.push({ node, rectCm });
    return true;
  }

  /**
   * How high the ground a walker stands on is at `pM` (metres): a bridge's
   * deck, by the style's `bridge_deck` and `bridge_ramp`; 0 elsewhere.
   */
  deckAt(pM: Vec2): number {
    return CityGeometry.deckHeight(this.bridges, pM, Number(this.style.bridge_deck ?? 0), Number(this.style.bridge_ramp ?? 0));
  }

  /**
   * A style's finishing touch on everything it builds (the world, each
   * scenery item, each person, each repaint); none by default.
   */
  protected styleNode(_node: Object3D): void {}

  /** Where scenery nodes go (a 2D pack sorts them with its world). */
  sceneryParent(): Object3D {
    return this;
  }

  sceneryCount(): number {
    return this.sceneryNodes.length;
  }

  /** Buildings this pack draws as whole volumes. */
  facilityIds(): string[] {
    return [...facilitiesOf(this.manifest).keys()];
  }

  setOpen(id: string, open: boolean): void {
    if (open) {
      this.openIds.add(id);
    } else {
      this.openIds.delete(id);
    }
    this.applyOpen(id, open);
  }

  /** Keeps roofs on open buildings (or lets them lift), re-showing those open. */
  setKeepRoofs(on: boolean): void {
    if (this.keepRoofs === on) {
      return;
    }
    this.keepRoofs = on;
    for (const id of this.openIds) {
      this.applyOpen(id, true);
    }
  }

  isOpen(id: string): boolean {
    return this.openIds.has(id);
  }

  /** Where the camera is over the ground, in centimetres, or null (2D packs). */
  cameraGroundPos(): Vec2 | null {
    return null;
  }

  // ---- Plants that sway (see SoftContacts) ----

  /**
   * The clumps the pack drew on soft ground, as SoftContacts.bind takes
   * them; packs that draw any say.
   */
  softInstances(): ({ multimesh: Object3D; reach: number } | SpriteSoftSet)[] {
    return [];
  }

  /**
   * Where occupant `id` (one of `nodes`) is drawn on the ground now, in
   * metres; null when the pack cannot say.
   */
  drawnGround(_id: string): Vec2 | null {
    return null;
  }

  /**
   * The ground point, in metres, that plants sway round (people farther
   * than SoftContacts.REACH_M from it part nothing): the middle of the
   * camera's view, or null with none. Packs say where theirs is.
   */
  swayCentre(): Vec2 | null {
    return null;
  }

  cameraPresets(): string[] {
    return [];
  }

  /** How a building is drawn now: {roof: shown}. Empty if it has no shell. */
  shellState(_id: string): Dict {
    return {};
  }

  setCameraPreset(_name: string): boolean {
    return false;
  }

  /**
   * Zooms one notch in (1) or out (-1). The controller's triggers reach the
   * pack as the wheel notch it already handles, so both zoom the same way.
   */
  zoomStep(_direction: number): void {}

  /**
   * Orbits a 3D view or pans a 2D one by the right stick's `v` over `delta`
   * seconds, as a right-drag of the mouse does: the stick pushed right turns
   * or pans the view to the right. In first person it turns the eye.
   */
  orbit(v: Vec2, delta: number): void {
    if (v.isZero()) {
      return;
    }
    if (this.fpv !== null) {
      const turn = v.mul(FPV_TURN_DEG_PER_S * delta * this.stickScale);
      this.fpv.look(-turn.x, this.invertY ? turn.y : -turn.y);
    }
  }

  /** The camera the pack is seen through now, or null (2D packs). */
  activeCamera(): Camera | null {
    return null;
  }

  /**
   * Overhead, eases the view after a walking avatar at `posCm` once it
   * leaves the middle of the screen, so it never walks off it; it moves
   * the view only as far as brings the avatar back to that middle's edge.
   */
  keepInView(posCm: Vec2, delta: number): void {
    if (this.fpv !== null) {
      return;
    }
    const s = this.screenAt(posCm);
    if (s === null) {
      return;
    }
    const rect = new Rect2(0, 0, this.viewSize.x, this.viewSize.y);
    const inner = rect.grow(0).growIndividual(-rect.w * VIEW_MARGIN, -rect.h * VIEW_MARGIN, -rect.w * VIEW_MARGIN, -rect.h * VIEW_MARGIN);
    if (inner.hasPoint(s)) {
      return;
    }
    // Calm mode never swings the view: it cuts once, putting the avatar
    // back in the middle of the screen.
    if (this.calm) {
      const middle = this.groundAt(rect.center());
      if (middle !== null) {
        this.shiftView(posCm.sub(middle));
      }
      return;
    }
    const edge = this.groundAt(new Vec2(clampf(s.x, inner.x, inner.endX), clampf(s.y, inner.y, inner.endY)));
    if (edge === null) {
      return;
    }
    this.shiftView(posCm.sub(edge).mul(1 - Math.exp(-VIEW_FOLLOW_RATE * delta)));
  }

  /** Moves the overhead view by `groundCm` over the ground. */
  shiftView(_groundCm: Vec2): void {}

  // ---- The title's camera ----

  /**
   * Behind the title the view drifts slowly (on), or holds where it is
   * (off). None by default.
   */
  titleDrift(_on: boolean): void {}

  /**
   * Moves the view to `groundCm` over `seconds`, as Explore does from the
   * title down into play; at 0 it cuts. With `keepView` the view only
   * slides there, keeping the heading and the distance it has. None by
   * default.
   */
  flyTo(_groundCm: Vec2, _seconds: number, _keepView = false): void {}

  /**
   * Settles the view behind a chair at `chairCm`, whose sitter faces
   * `facing` degrees clockwise from north: the backdrop of the station
   * computer. Returns what `restoreView` needs to put the view back. In
   * first person the eye turns to face the desk; a pack with no camera to
   * move (the 2D styles) keeps its view and returns null.
   */
  settleView(_chairCm: Vec2, facing: number): unknown {
    if (this.fpv === null) {
      return null;
    }
    const saved = { fpv: [this.fpv.yaw, this.fpv.pitch] };
    const ahead = new Vec2(Math.sin(degToRad(facing)), -Math.cos(degToRad(facing)));
    this.fpv.look(FpvCamera.yawAlong(ahead) - this.fpv.yaw, -this.fpv.pitch);
    return saved;
  }

  /** Puts back the view `settleView` saved. */
  restoreView(saved: unknown): void {
    const was = saved as Dict | null;
    if (was !== null && typeof was === "object" && "fpv" in was && this.fpv !== null) {
      this.fpv.look(was.fpv[0] - this.fpv.yaw, was.fpv[1] - this.fpv.pitch);
    }
  }

  /**
   * Lets go of a mouse drag of the view, as if its button had been
   * released. Nothing to let go of by default.
   */
  endDrag(): void {}

  // ---- Between the screen and the ground ----

  /** The ground point, in centimetres, under a screen position (CSS pixels), or null. */
  groundAt(screenPos: Vec2): Vec2 | null {
    const cam = this.activeCamera();
    if (cam === null) {
      return null;
    }
    cam.updateMatrixWorld(true);
    const origin = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const ray = new Vector3((screenPos.x / this.viewSize.x) * 2 - 1, 1 - (screenPos.y / this.viewSize.y) * 2, 0.5).unproject(cam).sub(origin).normalize();
    if (ray.y > -0.0001) {
      return null;
    }
    const hit = origin.addScaledVector(ray, -origin.y / ray.y);
    return new Vec2(hit.x * 100, hit.z * 100);
  }

  /** Where a ground point, in centimetres, is on screen (CSS pixels), or null. */
  screenAt(groundCm: Vec2): Vec2 | null {
    const cam = this.activeCamera();
    if (cam === null) {
      return null;
    }
    cam.updateMatrixWorld(true);
    const p = new Vector3(groundCm.x / 100, 0, groundCm.y / 100);
    // Behind the camera it is on no screen.
    if (p.clone().applyMatrix4(cam.matrixWorldInverse).z > 0) {
      return null;
    }
    p.project(cam);
    return new Vec2(((p.x + 1) / 2) * this.viewSize.x, ((1 - p.y) / 2) * this.viewSize.y);
  }

  /**
   * A direction on screen (x right, y down) as a unit direction on the
   * ground (x east, y south): up the screen is away from a 3D camera.
   * Without a view, screen up is north.
   */
  groundDirection(screenDir: Vec2): Vec2 {
    if (screenDir.isZero()) {
      return new Vec2();
    }
    const cam = this.activeCamera();
    if (cam !== null) {
      cam.updateMatrixWorld(true);
      const bx = new Vector3();
      const by = new Vector3();
      const bz = new Vector3();
      cam.matrixWorld.extractBasis(bx, by, bz);
      const right = new Vec2(bx.x, bx.z);
      // Away from the camera: its view direction and its up, each laid
      // flat, never both vanish.
      const ahead = new Vec2(-bz.x, -bz.z).add(new Vec2(by.x, by.z));
      return right.normalized().mul(screenDir.x).sub(ahead.normalized().mul(screenDir.y)).normalized();
    }
    return screenDir.normalized();
  }

  // ---- The map's base picture ----

  /** A request's answer: the district from straight above, its picture the pack's to keep. */
  readonly mapReady = new Signal<[MapPicture]>();
  /** The renderer the page draws with, for a pack that draws its map picture (given by the host as it asks); null without a page. */
  renderer: WebGLRenderer | null = null;

  /** The size of the plain picture asked for and not yet given, or null. */
  private plainMapAsked: Vec2 | null = null;

  /**
   * Draws the district from straight above, north up, over `extentM`
   * (metres, x east and y south) at `sizePx` pixels, and emits `mapReady`
   * with it. Requests made before the answer share one answer, drawn as the
   * latest asks. By default the picture is plain: the style's
   * `map.letterbox` colour all over, a moment later, as a drawn one would
   * come.
   */
  requestMap(_extentM: Rect2, sizePx: Vec2): void {
    if (this.plainMapAsked === null) {
      callDeferred(() => this.answerPlainMap());
    }
    this.plainMapAsked = sizePx;
  }

  private answerPlainMap(): void {
    const sizePx = this.plainMapAsked ?? new Vec2(1, 1);
    this.plainMapAsked = null;
    this.mapReady.emit(plainPicture(Math.max(sizePx.x, 1), Math.max(sizePx.y, 1), String(this.style.map?.letterbox ?? MAP_LETTERBOX)));
  }

  /** The time of day the map is drawn at: the style's `map.minutes`, else noon. */
  mapMinutes(): number {
    return Math.trunc(Number(this.style.map?.minutes ?? 720));
  }

  /**
   * How much brighter the map is drawn than the world is shown: the style's
   * `map.exposure`, else 1. A 3D pack scales its tone mapping's exposure by
   * it for the one frame the picture is drawn.
   */
  mapExposure(): number {
    return Number(this.style.map?.exposure ?? 1.0);
  }

  /**
   * Marks `picture` as a stand-in: one given when nothing could be drawn
   * (no renderer, or it gave back no picture), which the host does not
   * keep, so the next opening asks again.
   */
  static standIn(picture: MapPicture): MapPicture {
    picture.standIn = true;
    return picture;
  }

  static isStandIn(picture: MapPicture | null): boolean {
    return picture !== null && picture.standIn;
  }

  // ---- The soft reticle: what A would act on (overhead views) ----

  /** The reticle node while one has been shown, and where it stands (cm). */
  reticle: Object3D | null = null;
  private reticleAt = new Vec2();

  /** Shows the reticle on ground point `posCm`, or hides it for null. */
  showReticle(posCm: Vec2 | null): void {
    if (posCm === null) {
      if (this.reticle !== null) {
        this.reticle.visible = false;
      }
      return;
    }
    if (this.reticle === null || this.reticle.parent === null) {
      this.reticle = this.makeReticle();
      this.reticle.name = "Reticle";
      this.occupantParent().add(this.reticle);
    }
    this.reticleAt = posCm;
    const at = posCm.div(100.0);
    const flat = this.iso(at.x, at.y);
    if (flat !== null) {
      this.reticle.position.set(flat.x, flat.y, 0.0);
    } else {
      this.reticle.position.set(at.x, 0.0, at.y);
    }
    this.reticle.visible = true;
  }

  reticleGroundPos(): Vec2 {
    return this.reticleAt;
  }

  reticleScreenPos(): Vec2 | null {
    return this.reticle !== null && this.reticle.visible ? this.screenAt(this.reticleAt) : null;
  }

  /**
   * A 2D pack's ground projection: where ground point (`xM`, `zM`, metres)
   * is in its occupant layer, in pixels; null in 3D (StylePack._iso).
   */
  iso(_xM: number, _zM: number): Vec2 | null {
    return null;
  }

  /** A soft white ring (3D); a pack may draw its own, and a 2D pack does. */
  makeReticle(): Object3D {
    return PlayerMarker.ring({ r: 1, g: 1, b: 1 }, 0.35, 0.75);
  }

  // ---- The local player ----

  /**
   * Makes the local player's "you" marker, a child of its occupant's node
   * so it goes where the avatar goes: a ring in 3D, an arrow in 2D (see
   * PlayerMarker). Null for none.
   */
  makePlayerMarker(): Object3D | null {
    return null;
  }

  /** Marks `id` as the local player's occupant, moving the marker to it; "" marks nobody. */
  setPlayer(id: string): void {
    const marker = this.playerMarker();
    if (marker !== null) {
      free(marker);
    }
    this.playerId = id;
    this.markPlayer();
  }

  /** The marker on the local player's occupant, or null. */
  playerMarker(): Object3D | null {
    const node = this.nodes.get(this.playerId);
    return node !== undefined ? (node.children.find((c) => c.name === PLAYER_MARKER) ?? null) : null;
  }

  protected markPlayer(): void {
    const node = this.nodes.get(this.playerId);
    if (node === undefined || this.playerMarker() !== null) {
      return;
    }
    const marker = this.makePlayerMarker();
    if (marker !== null) {
      marker.name = PLAYER_MARKER;
      node.add(marker);
    }
  }

  /**
   * The world records a look's outfit as `outfit`; packs choose clothes by
   * `palette`, as the crowd's profiles give it. An outfit stands in for a
   * missing palette.
   */
  protected static dressed(view: Dict): Dict {
    const looks: Dict = view.appearance ?? {};
    if (!("outfit" in looks) || "palette" in looks) {
      return view;
    }
    return { ...view, appearance: { ...looks, palette: looks.outfit } };
  }

  // ---- First-person view (3D packs) ----

  /** The first-person camera while the view is on, else null. */
  fpv: FpvCamera | null = null;
  private fpvHidden: Object3D | null = null;

  supportsFpv(): boolean {
    return this.style.dimension === "3d";
  }

  /** Turns the first-person view on (facing `yawDeg`) or off; true while on. */
  setFpv(on: boolean, yawDeg = 0.0): boolean {
    if (on === (this.fpv !== null)) {
      return on;
    }
    if (on) {
      if (!this.supportsFpv()) {
        return false;
      }
      const fpv = new FpvCamera();
      fpv.aspect = this.viewSize.x / Math.max(this.viewSize.y, 1);
      fpv.updateProjectionMatrix();
      this.fpv = fpv;
      this.add(fpv);
      this.applyLook();
      fpv.look(yawDeg, -8.0);
      return true;
    }
    this.fpvBody(true);
    this.remove(this.fpv as FpvCamera);
    this.fpv = null;
    return false;
  }

  /** How far the eye keeps from a wall's surface: past the near plane's reach, so it never looks through one. */
  static readonly EYE_CLEAR = 0.12;

  /** Stands the eye over the avatar at `posCm`, its body hidden but for its shadow. */
  fpvFollow(posCm: Vec2): void {
    if (this.fpv === null) {
      return;
    }
    this.fpv.follow(CityGeometry.clearOfWalls(posCm.div(100.0), this.walls, StylePack.EYE_CLEAR));
    this.fpv.position.y += this.deckAt(posCm.div(100.0));
    this.fpvBody(false);
  }

  /**
   * Aboard a tram, sits the first-person eye at `eyeM` (metres, at eye
   * height over the rider's seat) in a vehicle heading `headingDeg`, the
   * avatar's body hidden but for its shadow (see FpvCamera.sit).
   */
  fpvSeat(eyeM: Vector3, headingDeg: number): void {
    if (this.fpv === null) {
      return;
    }
    this.fpv.sit(eyeM, headingDeg);
    this.fpvBody(false);
  }

  /**
   * Shows the avatar's body, or keeps only its shadow (and hides its marker
   * and name tag), so the eye does not look out through its own head. The
   * body's meshes go to SHADOW_ONLY_LAYER, which the sun's shadow camera
   * sees and the view does not.
   */
  protected fpvBody(show: boolean): void {
    const node = this.nodes.get(this.playerId) ?? null;
    if (!show && node === null) {
      return;
    }
    // Hidden already, it is hidden again each time: a pack may draw the
    // body anew (a rider's far and near meshes, core/merge.ts), and its new
    // meshes must keep to the shadows too. Godot hides parts, never makes
    // new ones, and stops here.
    const target = !show ? node : this.fpvHidden;
    if (target === null || (show && target.parent === null)) {
      this.fpvHidden = null;
      return;
    }
    if (!show && this.fpvHidden !== null && this.fpvHidden !== target) {
      this.fpvBody(true);
    }
    target.traverse((g) => {
      if ((g as Mesh).isMesh === true) {
        if (show) {
          g.layers.set(0);
        } else {
          g.layers.set(SHADOW_ONLY_LAYER);
        }
      } else if (!show && (g as Sprite).isSprite === true) {
        g.visible = false;
      }
    });
    const marker = target.children.find((c) => c.name === PLAYER_MARKER) ?? null;
    if (marker !== null) {
      marker.visible = show;
    }
    this.fpvHidden = show ? null : target;
    if (show) {
      // The tag and presence icon follow their own rules again.
      this.refreshLabel(this.playerId);
      this.setPresence(this.playerId, this.headlines.get(this.playerId) ?? "Unknown");
    }
  }

  /** Whether the avatar's body is hidden but for its shadow now. */
  bodyHidden(): boolean {
    return this.fpvHidden !== null;
  }

  // ---- What each pack implements ----

  /** Makes the node for one scenery item (water, bridge, street or fence). */
  makeScenery(_item: Dict): Object3D | null {
    return null;
  }

  /**
   * Makes the rails of track `index` (0 east, 1 west) of transit line
   * `line` (see CityGeometry.trackPoints), or null to draw none.
   */
  makeTrack(_line: Dict, _index: number): Object3D | null {
    return null;
  }

  /**
   * Makes the node for one vehicle from its view: its front at the node's
   * origin, running along the node's own x. A pack draws its own tram; by
   * default there is nothing to see.
   */
  makeVehicle(_view: Dict): Object3D {
    return new Group();
  }

  /** Where vehicle nodes go; by default with the people. */
  vehicleParent(): Object3D {
    return this.occupantParent();
  }

  /**
   * Stands vehicle `id`'s node with its front at `posCm`, heading
   * `heading` degrees clockwise from north. Packs call super.
   */
  placeVehicle(id: string, posCm: Vec2, heading: number): void {
    this.vehiclePlaces.set(id, [posCm, heading]);
  }

  /**
   * Puts rider `id`'s node, now a child of its vehicle's node, at `localCm`
   * in the vehicle's own frame (x ahead of its front, y to the left of the
   * way it runs), facing the way it runs.
   */
  seatRider(_id: string, _localCm: Vec2): void {}

  /** Shows a building open (roof faded, near walls down) or closed. */
  applyOpen(_id: string, _open: boolean): void {}

  /** Builds the static world from the manifest; false if it cannot. */
  buildWorld(_manifest: Dict): boolean {
    return true;
  }

  /** Makes the node for one occupant. */
  makeOccupant(_view: Dict): Object3D {
    return new Group();
  }

  /** Drops what the pack keeps about `id` beyond its node. */
  protected forget(id: string): void {
    this.labels.delete(id);
  }

  /** Where occupant nodes go. */
  occupantParent(): Object3D {
    return this;
  }

  place(_id: string, _posCm: Vec2, _dir: Vec2): void {}

  setPose(id: string, pose: string): void {
    this.poses.set(id, pose);
  }

  /**
   * Sets the pace `id` is shown walking at, so feet keep to the ground: a
   * short tick's steps or a faster clock quicken or slow the walk cycle.
   */
  setStride(id: string, cmS: number): void {
    const was = this.strides.get(id);
    if (was !== undefined && Math.abs(was - cmS) < 0.5) {
      return;
    }
    this.strides.set(id, cmS);
    this.restride(id);
  }

  /** How fast `id`'s walk cycle plays, as a multiple of its timed pace. */
  strideScale(id: string): number {
    return Math.max(0, this.strides.get(id) ?? WALK_CM_S) / WALK_CM_S;
  }

  /** Applies a changed stride to `id`'s walk cycle. */
  protected restride(_id: string): void {}

  setPresence(id: string, headline: string): void {
    this.headlines.set(id, headline);
  }

  setTimeOfDay(m: number): void {
    this.minutes = m;
  }

  setRain(amount: number): void {
    this.rain = amount;
  }

  /**
   * Whether `id` is in view (a pack that knows may say not, and is then
   * moved less often).
   */
  isSeen(_id: string): boolean {
    return true;
  }

  /**
   * Every how many frames `id` need be moved: 1 when it shows large, more
   * when it is small on screen (a pack that knows says).
   */
  moveEvery(_id: string): number {
    return 1;
  }

  /**
   * The light at `m` minutes past midnight, fractions included, eased every
   * frame between ticks. Packs whose light only switches at dusk and dawn
   * leave it alone.
   */
  setDaylight(_m: number): void {}

  /** Shows or hides one occupant's name tag, per labelVisible(). */
  refreshLabel(id: string): void {
    const label = this.labels.get(id);
    if (label !== undefined) {
      label.text = this.labelText(id);
      label.show(this.labelVisible(id));
    }
  }

  /**
   * Every file of the pack it loads at run time, as paths under its folder:
   * what the page fetches before the pack is built, and what a build of the
   * site copies. None by default.
   */
  assetPaths(): string[] {
    return [];
  }

  /** A path inside this pack's folder (they are asked of `assets` as they are). */
  asset(path: string): string {
    return path;
  }

  /** The occupant under a screen position, or "". */
  pick(_screenPos: Vec2): string {
    return "";
  }

  // ---- Displays' surfaces ----

  /**
   * The displays' surfaces by placement ID (see Surfaces.ofLayout), each
   * with its `panel` ({} when unbound), the `level` it shows and the `node`
   * the pack drew it with (null for a pack that draws none).
   */
  surfaces = new Map<string, Dict>();

  /**
   * Draws each display's surface (`list`, see Surfaces.ofLayout, with
   * panels): packs implement makeSurface and showSurface. Each starts at no
   * level; updateSurfaces sets it.
   */
  setSurfaces(list: readonly Dict[]): void {
    for (const s of list) {
      const entry: Dict = { ...s };
      entry.level = "";
      entry.node = null;
      this.surfaces.set(entry.id, entry);
      entry.node = this.makeSurface(entry);
    }
  }

  /**
   * The display in focus: the one the player targets (updateSurfaces'
   * `targetId`), else the nearest within Interact.OVERHEAD_REACH_M of
   * someone; "" for none. A pack with little room for text (pixel art)
   * draws more for it than for the rest.
   */
  surfaceFocus = "";

  /**
   * Sets each surface's level of detail for someone at `focusCm` (ground
   * cm; null for no one, when every surface is far), with the overlay open
   * on `openId` ("" for none) and the player targeting `targetId` (""
   * for nothing, or something not a display), and the display in focus
   * (surfaceFocus). A surface is drawn again only when its level or the
   * focus changes, so this is cheap to call every frame.
   */
  updateSurfaces(focusCm: Vec2 | null, openId = "", targetId = ""): void {
    let focus = "";
    let nearest = OVERHEAD_REACH_M;
    for (const [id, s] of this.surfaces) {
      const distance = focusCm === null ? Infinity : focusCm.sub(s.pos as Vec2).length() / 100.0;
      if (distance <= nearest) {
        nearest = distance;
        focus = id;
      }
      const now = Surfaces.level(distance, id === openId);
      if (now !== s.level) {
        s.level = now;
        this.showSurface(id, now);
      }
    }
    if (this.surfaces.has(targetId)) {
      focus = targetId;
    }
    if (focus !== this.surfaceFocus) {
      const was = this.surfaceFocus;
      this.surfaceFocus = focus;
      for (const id of [was, focus]) {
        const s = this.surfaces.get(id);
        if (s !== undefined && s.level !== "") {
          this.showSurface(id, s.level);
        }
      }
    }
  }

  /**
   * The text surface `id` shows now, in the style's `surfaces` block, with
   * at most `maxLines` headlines when given (a pack whose face has no room
   * for them all).
   */
  surfaceText(id: string, maxLines = -1): string {
    const s = this.surfaces.get(id);
    if (s === undefined || s.level === "") {
      return "";
    }
    const most = Math.trunc(Number(this.resolve("surfaces", "near").max_lines ?? 3));
    return Surfaces.text(s, s.level, maxLines < 0 ? most : Math.min(maxLines, most));
  }

  /** Draws one display's surface (see setSurfaces); null for a pack that draws none. */
  makeSurface(_surface: Dict): Object3D | null {
    return null;
  }

  /** Shows surface `id` at `level` (Surfaces.FAR, NEAR or OPEN). */
  showSurface(_id: string, _level: string): void {}

  // ---- Shared bookkeeping ----

  spawn(view: Dict, pose: string): void {
    const id: string = view.id;
    if (this.nodes.has(id)) {
      this.despawn(id);
    }
    view = StylePack.dressed(view);
    this.views.set(id, view);
    const node = this.makeOccupant(view);
    node.userData.occupant = id;
    this.trim(node);
    this.styleNode(node);
    this.occupantParent().add(node);
    this.nodes.set(id, node);
    this.setPose(id, pose);
    this.setPresence(id, String(view.presence?.headline ?? "Unknown"));
    this.refreshLabel(id);
    if (id === this.playerId) {
      this.markPlayer();
    }
  }

  /**
   * Hands `lookScale` and `invertY` to the cameras that turn with the
   * mouse: the first-person eye here, and a 3D pack's orbit rig. The
   * stick's own sensitivity is applied in `orbit`.
   */
  applyLook(): void {
    if (this.fpv !== null) {
      this.fpv.lookScale = this.lookScale;
      this.fpv.invertY = this.invertY;
    }
  }

  /**
   * Called once the pack is the one shown: after the pack before it has
   * been torn down, so settings made here are not undone by the one going.
   */
  onShown(): void {}

  /**
   * A shared resource's value before any pack changed it: recorded on the
   * resource the first time a pack asks, so a pack built while another still
   * holds the resource changed never takes that change for the original.
   */
  static original<T>(res: { userData: Record<string, unknown> }, key: string, current: T): T {
    const meta = "original_" + key;
    if (!(meta in res.userData)) {
      res.userData[meta] = current;
    }
    return res.userData[meta] as T;
  }

  /**
   * Drops what a dressed occupant will never show (a pack that builds
   * people from kits says what).
   */
  protected trim(_node: Object3D): void {}

  updateView(view: Dict): void {
    this.views.set(view.id, StylePack.dressed(view));
    this.refreshLabel(view.id);
  }

  despawn(id: string): void {
    this.riders.delete(id);
    this.riderOffsets.delete(id);
    free(this.nodes.get(id));
    this.nodes.delete(id);
    this.views.delete(id);
    this.labels.delete(id);
    this.poses.delete(id);
    this.strides.delete(id);
    this.headlines.delete(id);
  }

  // ---- Vehicles and their riders ----

  /** Draws a vehicle from its view, standing where the view has it. */
  spawnVehicle(view: Dict): void {
    const id: string = view.id;
    if (this.vehicleNodes.has(id)) {
      this.despawnVehicle(id);
    }
    this.vehicleViews.set(id, view);
    const node = this.makeVehicle(view);
    node.name = "Vehicle_" + id.replaceAll(":", "_");
    node.userData.vehicle = id;
    this.styleNode(node);
    this.vehicleParent().add(node);
    this.vehicleNodes.set(id, node);
    this.setDoors(id, Boolean(view.doors_open ?? false));
    this.placeVehicle(id, point(view.pos ?? {}), Number(view.heading ?? 90));
  }

  /** Keeps vehicle `id`'s latest view; the host eases it along its track. */
  updateVehicle(view: Dict): void {
    this.vehicleViews.set(view.id, view);
  }

  /** Shows vehicle `id`'s doors open or shut. Packs call super. */
  setDoors(id: string, open: boolean): void {
    this.doors.set(id, open);
  }

  /**
   * Removes vehicle `id`. Anyone still drawn inside it is set down among
   * the people first, never freed with it.
   */
  despawnVehicle(id: string): void {
    for (const [rider, vehicle] of [...this.riders]) {
      if (vehicle === id) {
        this.stepOff(rider);
      }
    }
    free(this.vehicleNodes.get(id));
    this.vehicleNodes.delete(id);
    this.vehicleViews.delete(id);
    this.vehiclePlaces.delete(id);
    this.doors.delete(id);
  }

  /**
   * Draws occupant `id` inside vehicle `vehicleId` at `localCm` (see
   * seatRider): its node becomes a child of the vehicle's, so it rides
   * along with no placing of its own.
   */
  board(id: string, vehicleId: string, localCm: Vec2): void {
    const node = this.nodes.get(id);
    const vehicle = this.vehicleNodes.get(vehicleId);
    if (node === undefined || vehicle === undefined) {
      return;
    }
    if (node.parent !== vehicle) {
      vehicle.add(node);
    }
    this.riders.set(id, vehicleId);
    this.riderOffsets.set(id, localCm);
    this.seatRider(id, localCm);
  }

  /**
   * Sets occupant `id` down among the people where it is shown, the same
   * node, out of the vehicle it rode; the host then places it.
   */
  stepOff(id: string): void {
    this.riders.delete(id);
    this.riderOffsets.delete(id);
    const node = this.nodes.get(id);
    if (node !== undefined && node.parent !== this.occupantParent()) {
      // Kept where it is shown: reparent(..., true) in Godot.
      this.occupantParent().attach(node);
    }
  }

  // ---- Tram doors and portals ----

  /**
   * The shared tram layout the kits build to (tools/styles/shared/
   * tram_layout.py): length, doors, floor and slots. Read once, with the
   * pack's files.
   */
  static tramLayout(): Dict {
    return Object.keys(tramLayoutShared).length > 0 ? tramLayoutShared : { floor_cm: 40, door_slide_cm: 60 };
  }

  static setTramLayout(layout: Dict | null): void {
    tramLayoutShared = layout ?? {};
  }

  /**
   * Track `index` (0 east, 1 west) of line `lineId` and its vehicles'
   * length, from the manifest the first time they are asked for.
   */
  private opacityTrack(lineId: string, index: number): { track: Vec2[]; length: number } | null {
    const key = `${lineId}:${index}`;
    if (!this.opacityTracks.has(key)) {
      const line = CityGeometry.lineOf(this.manifest, lineId);
      this.opacityTracks.set(
        key,
        Object.keys(line).length === 0 ? null : { track: CityGeometry.trackPoints(line, index), length: Number(line.vehicle?.length ?? 2050) },
      );
    }
    return this.opacityTracks.get(key) ?? null;
  }

  /**
   * How visible vehicle `id` is where it was last stood: 1 inside the line,
   * fading to 0 as its middle reaches a portal (PORTAL_FADE_CM). Called for
   * every tram every frame, so the track comes from opacityTrack.
   */
  vehicleOpacity(id: string): number {
    const view: Dict = this.vehicleViews.get(id) ?? {};
    const place = this.vehiclePlaces.get(id);
    const index = String(view.direction ?? "east") === "east" ? 0 : 1;
    const line = this.opacityTrack(String(view.line ?? ""), index);
    if (place === undefined || line === null) {
      return 1;
    }
    const heading = degToRad(place[1]);
    const middle = place[0].sub(new Vec2(Math.sin(heading), -Math.cos(heading)).mul(line.length / 2));
    return clampf(CityGeometry.insidePortals(line.track, middle) / PORTAL_FADE_CM, 0, 1);
  }

  /**
   * Which side vehicle `id`'s doors open on: 1 its left, -1 its right, 0
   * both (it stands at no stop the manifest names).
   */
  doorSide(id: string): number {
    return CityGeometry.platformSide(this.manifest, this.vehicleViews.get(id) ?? {});
  }

  /**
   * Vehicle `id`'s door leaves as the pack draws them: [{node, side: "left"
   * or "right", leaf: "fore" or "aft"}]. Packs with doors say.
   */
  doorLeaves(_id: string): Dict[] {
    return [];
  }

  /** How far open vehicle `id`'s doors are shown, 0 shut to 1 open. */
  doorAmount(id: string): number {
    return this.doors.get(id) === true ? 1 : 0;
  }

  /**
   * Moves vehicles' doors, roofs and fades on by `delta` seconds; packs that
   * animate them say. Called every frame.
   */
  animateVehicles(_delta: number): void {}

  /** What the pack does every frame (Godot's _process). */
  process(_delta: number): void {}

  showNames(on: boolean): void {
    this.namesOn = on;
    for (const id of this.nodes.keys()) {
      this.refreshLabel(id);
    }
  }

  setSelected(id: string): void {
    const previous = this.selected;
    this.selected = id;
    for (const x of [previous, id]) {
      if (this.nodes.has(x)) {
        this.refreshLabel(x);
      }
    }
  }

  teardown(): void {
    this.opacityTracks.clear();
    this.walls.length = 0;
    this.bridges.length = 0;
    this.sceneryNodes.length = 0;
    this.placementNodes.clear();
    this.screens.clear();
    this.decor.length = 0;
    this.walkable = null;
    this.trackNodes.length = 0;
    this.openIds.clear();
    for (const id of [...this.nodes.keys()]) {
      this.despawn(id);
    }
    for (const id of [...this.vehicleNodes.keys()]) {
      this.despawnVehicle(id);
    }
    this.clear();
  }
}
