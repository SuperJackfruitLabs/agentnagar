// Follows city/godot/core/style_host.gd.
//
// Finds style packs, switches between them live, and forwards the scene
// model's changes to whichever pack is active: people, and the vehicles
// they ride, each vehicle eased along its line's track over the tick with
// its riders drawn inside it.
//
// Godot scans the styles folder and loads a pack when it is asked for. A
// page cannot list a folder or wait inside a call, so the packs this build
// has are registered by name (`register`, or `registerLoader` for a pack
// whose code is its own file of the build), and a pack's code, style.json
// and files are fetched before it is activated (`prepare`); `activate` is
// then the same one step it is in Godot.
//
// Not carried over yet: first person and the look settings' first-person
// half (W3).

import { Group } from "three";
import type { WebGLRenderer } from "three";
import { Assets } from "./assets";
import * as CityGeometry from "./city_geometry";
import type { Facility } from "./cutaway";
import { CutawayRule, facilitiesOf } from "./cutaway";
import type { Dict } from "./gd";
import { Rect2, Vec2, clampf, fposmod, hashString, moveToward, radToDeg } from "./gd";
import type { Motion } from "./motion";
import { point } from "./motion";
import type { SceneModel } from "./scene_model";
import { SoftContacts } from "./soft_contacts";
import { StylePack, WALK_CM_S, callDeferred } from "../styles/style_pack";
import type { MapPicture } from "../styles/style_pack";
import { Signal } from "./ui/screen";

export const DAY_EASE_MAX = 30.0;
/** How fast shown rain follows the world's, per second. */
export const RAIN_EASE = 0.5;

interface Registered {
  /** Builds the pack; null until its code is loaded (`registerLoader`). */
  make: (() => StylePack) | null;
  /** Loads the pack's code, for a pack registered by `registerLoader`. */
  load: (() => Promise<() => StylePack>) | null;
  style: Dict | null;
  assets: Assets | null;
}

export class StyleHost extends Group {
  pack: StylePack | null = null;
  packDir = "";
  lastError = "";
  namesOn = false;
  viewer = "public";
  openAll = false;
  /** Roofs stay on when buildings open (C). */
  roofsOn = false;
  cameraPreset = "";
  cutaway = new CutawayRule();
  /**
   * The local player's occupant: marked in every pack, and placed where the
   * player's prediction shows it rather than from its trail.
   */
  avatarId = "";
  /** Whether the view is first person; kept across style switches that can show it. */
  firstPerson = false;
  /** The first-person view carried across a style switch. */
  private fpvYaw = 0.0;
  private fpvPitch = -8.0;
  private fpvCaptured = false;
  /**
   * The player's Low graphics quality and calm mode, given to every pack
   * activated before it is built and shown (see StylePack).
   */
  qualityLow = false;
  calm = false;
  /** The player's look settings, given to every pack activated. */
  lookScale = 1.0;
  stickScale = 1.0;
  invertY = false;
  /**
   * How hard it rains now, 0 to 1, eased toward the world's rain so it
   * never jumps.
   */
  rain = 0.0;
  /** The plants that sway round people in the pack shown (see sway). */
  soft: SoftContacts | null = null;
  /** Where the styles folder is served (a pack's files are under it). */
  stylesUrl = "styles";
  /** The displays' surfaces with their panels (see Surfaces.ofLayout), given to every pack activated, which draws them. */
  surfaces: Dict[] = [];
  /** The renderer the page draws with, handed to the pack shown when it is asked for the map's picture. */
  renderer: WebGLRenderer | null = null;

  private readonly registered = new Map<string, Registered>();
  private facilities = new Map<string, Facility>();
  /**
   * The minutes daylight eases between over the current tick (-1 before the
   * first).
   */
  private dayFrom = -1.0;
  private dayTo = -1.0;
  private rainTarget = 0.0;
  /**
   * id -> the pose the core gives (people are shown walking only while their
   * replayed steps move them, and in this pose otherwise).
   */
  private readonly rest = new Map<string, string>();
  /** Ticks a second, for the pace walkers are shown at. */
  private rate = 1.0;
  /**
   * People placed at rest on their current track: not placed again until a
   * new track arrives, so a standing crowd costs nothing between ticks.
   */
  private readonly settled = new Set<string>();
  /** Frames drawn, to spread the moves of walkers out of view. */
  private frame = 0;
  /**
   * Each transit line's tracks, by line id: [east, west], in centimetres
   * (see CityGeometry.trackPoints), and its vehicle spec; from the manifest
   * the active pack was built from.
   */
  private readonly tracks = new Map<string, Vec2[][]>();
  private readonly vehicleSpecs = new Map<string, Dict>();
  /** Where people are drawn this frame, kept between frames. */
  private bodies: Vec2[] = [];

  /**
   * Makes the pack in folder `dir` (its name under the styles folder) one
   * this build can show; `make` builds its StylePack.
   */
  register(dir: string, make: () => StylePack): void {
    this.registered.set(dir, { make, load: null, style: null, assets: null });
  }

  /**
   * As `register`, with the pack's code loaded only when the pack is first
   * prepared: `load` (a dynamic import) gives what builds it. A page that
   * starts in one style downloads no other style's code until it is asked
   * for.
   */
  registerLoader(dir: string, load: () => Promise<() => StylePack>): void {
    this.registered.set(dir, { make: null, load, style: null, assets: null });
  }

  /**
   * Reads the style.json of every registered pack. `read` gives a file's
   * text by its address, or "" (see CityPaths.read). With `only` (a
   * registered pack's folder) just that pack's is read: a page asked for
   * one style fetches no other style's files until another is asked for.
   */
  async readStyles(read: (url: string) => Promise<string>, only = ""): Promise<void> {
    await Promise.all(
      [...this.registered].map(async ([dir, r]) => {
        if (r.style !== null || (only !== "" && this.registered.has(only) && dir !== only)) {
          return;
        }
        try {
          const parsed: unknown = JSON.parse(await read(`${this.stylesUrl}/${dir}/style.json`));
          r.style = parsed !== null && typeof parsed === "object" ? (parsed as Dict) : null;
        } catch {
          r.style = null;
        }
      }),
    );
  }

  /** A registered pack's style.json, given already (a test, or a build). */
  setStyle(dir: string, style: Dict, assets: Assets | null = null): void {
    const r = this.registered.get(dir);
    if (r !== undefined) {
      r.style = style;
      r.assets = assets ?? r.assets;
    }
  }

  /**
   * The registered packs that have a style.json, ordered by its "order" and
   * then by name.
   */
  discover(): string[] {
    const found: [number, string][] = [];
    for (const [dir, r] of this.registered) {
      if (r.style !== null) {
        found.push([Math.trunc(r.style.order ?? 99), dir]);
      }
    }
    found.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    return found.map((e) => e[1]);
  }

  /** The style.json of the pack in `dir`, or null before it is read. */
  styleOf(dir: string): Dict | null {
    return this.registered.get(dir)?.style ?? null;
  }

  styleName(dir: string): string {
    return String(this.registered.get(dir)?.style?.name ?? dir);
  }

  /**
   * Fetches what the pack in `dir` loads at run time (see
   * Pack3D.assetPaths), so `activate` can build it at once. Returns the
   * paths that could not be read, with why.
   */
  async prepare(dir: string): Promise<Map<string, string>> {
    const r = this.registered.get(dir);
    if (r === undefined || r.style === null) {
      return new Map();
    }
    if (r.make === null && r.load !== null) {
      try {
        r.make = await r.load();
      } catch (e) {
        return new Map([[`${dir} (the style's code)`, e instanceof Error ? e.message : String(e)]]);
      }
    }
    if (r.make === null) {
      return new Map();
    }
    if (r.assets === null) {
      r.assets = Assets.overHttp(`${this.stylesUrl}/${dir}`);
    }
    const probe = r.make();
    probe.setup(r.style);
    const paths = probe.assetPaths();
    await r.assets.preload(paths, probe.rawPictures);
    return r.assets.failed;
  }

  /** The files of the pack in `dir`, once prepared. */
  assetsOf(dir: string): Assets | null {
    return this.registered.get(dir)?.assets ?? null;
  }

  private fail(message: string): boolean {
    this.lastError = message;
    console.warn("style pack: " + message);
    return false;
  }

  /**
   * Builds the pack in `dir` and, only if that works, replaces the active one
   * and rebuilds the scene from `model`, placing walkers where `motion` has
   * them at fraction `t` of the tick.
   */
  activate(dir: string, manifest: Dict, model: SceneModel, motion: Motion, t: number): boolean {
    this.settled.clear();
    const r = this.registered.get(dir);
    if (r === undefined) {
      return this.fail(`${dir} is not a style this build has`);
    }
    if (r.style === null) {
      return this.fail(`${dir} has no readable style.json`);
    }
    if (r.make === null) {
      return this.fail(`${dir}'s code is not loaded (StyleHost.prepare loads it)`);
    }
    const next = r.make();
    next.packDir = dir;
    next.manifest = manifest;
    next.assets = r.assets;
    next.setup(r.style);
    next.qualityLow = this.qualityLow;
    next.calm = this.calm;
    next.lookScale = this.lookScale;
    next.stickScale = this.stickScale;
    next.invertY = this.invertY;
    next.viewer = this.viewer;
    next.playerId = this.avatarId;
    next.name = dir;
    if (this.pack !== null) {
      next.viewSize = this.pack.viewSize;
    }
    this.add(next);
    if (!next.buildWorld(manifest)) {
      this.remove(next);
      return this.fail(`${dir} could not build the world`);
    }
    next.buildScenery(manifest.scenery ?? []);
    next.setSurfaces(this.surfaces);
    // The avatar's pose is drawn by the client each frame: carry it over.
    const avatarPose = this.pack !== null ? (this.pack.poses.get(this.avatarId) ?? null) : null;
    if (this.pack !== null) {
      if (this.pack.fpv !== null) {
        this.fpvYaw = this.pack.fpv.yaw;
        this.fpvPitch = this.pack.fpv.pitch;
        this.fpvCaptured = this.pack.fpv.captured;
      }
      this.pack.teardown();
      this.remove(this.pack);
    }
    const pack = next;
    this.pack = pack;
    this.packDir = dir;
    this.lastError = "";
    this.mapKept = null;
    pack.onShown();
    pack.applyLook();
    this.readLines(manifest);
    this.soft = SoftContacts.fromLayout(manifest, StylePack.kinds());
    this.soft.bind(pack.softInstances());
    // Vehicles first, so riders have them to ride in.
    for (const c of model.currentVehicles()) {
      const v: Dict = c.view;
      if (!motion.has(v.id)) {
        this.trackVehicle(v, motion);
      }
      pack.spawnVehicle(v);
      this.placeVehicle(v.id, motion, t);
    }
    for (const c of model.current()) {
      const view: Dict = c.occupant;
      pack.spawn(view, view.id === this.avatarId && avatarPose !== null ? avatarPose : c.pose);
      this.rest.set(view.id, this.restPose(view, c.pose));
      if ((view.vehicle ?? null) !== null) {
        this.board(view);
        continue;
      }
      this.place(view.id, view, motion, t);
      this.showPose(view.id, motion, t);
    }
    // The time first, then the rain as it stands (how rain looks depends on
    // whether it is night).
    if (model.time >= 0) {
      this.dayFrom = model.time;
      this.dayTo = model.time;
      pack.setTimeOfDay(model.time);
    }
    this.rainTarget = clampf(model.rain / 100.0, 0.0, 1.0);
    pack.setRain(this.rain);
    pack.showNames(this.namesOn);
    this.applyRoofs();
    this.facilities = facilitiesOf(manifest);
    this.cutaway = new CutawayRule();
    if (this.cameraPreset !== "") {
      pack.setCameraPreset(this.cameraPreset);
    }
    if (this.firstPerson) {
      this.firstPerson = pack.setFpv(true, this.fpvYaw);
      if (this.firstPerson && pack.fpv !== null) {
        pack.fpv.look(0.0, this.fpvPitch - pack.fpv.pitch);
        pack.fpv.captured = this.fpvCaptured;
      }
    }
    return true;
  }

  /** Low quality on or off, now and for every pack activated later. */
  setQualityLow(on: boolean): void {
    this.qualityLow = on;
    this.mapKept = null;
    if (this.pack !== null) {
      this.pack.qualityLow = on;
      this.pack.onShown();
      this.pack.setRain(this.pack.rain);
    }
  }

  /**
   * Calm mode on or off, now and for every pack activated later; the rain
   * shown is redrawn to match.
   */
  setCalm(on: boolean): void {
    this.calm = on;
    if (this.pack !== null) {
      this.pack.calm = on;
      this.pack.setRain(this.pack.rain);
    }
  }

  /**
   * The mouse and stick look sensitivities and invert look Y, now and for
   * every pack activated later.
   */
  setLook(mouseScale: number, stick: number, invert: boolean): void {
    this.lookScale = mouseScale;
    this.stickScale = stick;
    this.invertY = invert;
    if (this.pack !== null) {
      this.pack.lookScale = mouseScale;
      this.pack.stickScale = stick;
      this.pack.invertY = invert;
      this.pack.applyLook();
    }
  }

  /** First person on (facing `yawDeg`) or off; true while on. */
  setFpv(on: boolean, yawDeg = 0.0): boolean {
    this.firstPerson = this.pack !== null && this.pack.setFpv(on, yawDeg);
    this.applyRoofs();
    return this.firstPerson;
  }

  setRoofsOn(on: boolean): void {
    this.roofsOn = on;
    this.applyRoofs();
  }

  /** Overhead, roofs lift unless C keeps them. */
  /**
   * Inside in first person the ceiling is overhead, so roofs stay; overhead
   * they lift unless C keeps them.
   */
  private applyRoofs(): void {
    this.pack?.setKeepRoofs(this.roofsOn || this.firstPerson);
  }

  /** Opens and closes buildings by the cut-away rule; call once a frame. */
  updateCutaway(avatarRoom: string | null, selectedRoom: string | null): void {
    const pack = this.pack;
    if (pack === null) {
      return;
    }
    const eye = pack.fpv !== null ? new Vec2(pack.fpv.position.x, pack.fpv.position.z).mul(100.0) : pack.cameraGroundPos();
    // In first person a building stays whole round you: roof and walls.
    const want = this.firstPerson && !this.openAll ? new Set<string>() : this.cutaway.update(avatarRoom, selectedRoom, eye, this.openAll, this.facilities);
    for (const id of this.facilities.keys()) {
      const open = want.has(id);
      if (open !== pack.isOpen(id)) {
        pack.setOpen(id, open);
      }
    }
  }

  setAvatar(id: string): void {
    this.avatarId = id;
    if (this.pack !== null) {
      this.pack.setPlayer(id);
    }
  }

  /**
   * Draws the local player's avatar at `pos`, stepping along `dir` (zero at
   * rest), in `pose`.
   */
  placeAvatar(pos: Vec2, dir: Vec2, pose: string, stride: number = WALK_CM_S): void {
    const pack = this.pack;
    if (pack === null || !pack.nodes.has(this.avatarId) || pack.riders.has(this.avatarId)) {
      return;
    }
    if (pack.poses.get(this.avatarId) !== pose) {
      pack.setPose(this.avatarId, pose);
    }
    if (pose === "walking") {
      pack.setStride(this.avatarId, stride);
    }
    pack.place(this.avatarId, pos, dir);
  }

  setCamera(preset: string): boolean {
    this.cameraPreset = preset;
    return this.pack !== null && this.pack.setCameraPreset(preset);
  }

  private place(id: string, view: Dict, motion: Motion, t: number): void {
    const pack = this.pack as StylePack;
    if (pack.riders.has(id)) {
      return;
    }
    if (motion.has(id)) {
      const s = motion.sample(id, t);
      pack.place(id, s.pos, s.dir);
    } else if ((view.pos ?? null) !== null) {
      pack.place(id, point(view.pos), new Vec2());
    }
  }

  /** Forwards scene-model changes to the active pack and keeps `motion` in step. */
  applyChanges(changes: readonly Dict[], motion: Motion): void {
    const pack = this.pack;
    const restyled = new Set<string>();
    for (const c of changes) {
      switch (c.type) {
        case "left":
          this.settled.delete(c.id);
          this.rest.delete(c.id);
          motion.clear(c.id);
          pack?.despawn(c.id);
          break;
        case "appeared": {
          const v: Dict = c.occupant;
          this.settled.delete(v.id);
          if ((v.pos ?? null) !== null) {
            motion.setTrack(v.id, v.pos, []);
          }
          this.rest.set(v.id, this.restPose(v, c.pose));
          restyled.add(v.id);
          if (pack !== null) {
            pack.spawn(v, c.pose);
            if ((v.vehicle ?? null) !== null) {
              this.board(v);
            } else {
              this.place(v.id, v, motion, 0.0);
            }
          }
          break;
        }
        case "aboard": {
          this.settled.delete(c.id);
          restyled.add(c.id);
          const held = pack?.views.get(c.id);
          if (pack !== null && held !== undefined) {
            const v: Dict = { ...held, vehicle: c.vehicle, slot: c.slot, pos: c.pos };
            pack.updateView(v);
            if (c.vehicle !== null) {
              this.board(v);
            } else {
              // Off at the doors: the same node, set down where it
              // stepped off.
              this.rest.set(c.id, "standing");
              pack.stepOff(c.id);
              if (c.pos !== null) {
                motion.setTrack(c.id, c.pos, []);
              }
              this.place(c.id, v, motion, 0.0);
            }
          }
          break;
        }
        case "pose": {
          const riding: Dict = pack?.views.get(c.id) ?? {};
          this.rest.set(c.id, this.restPose(riding, c.pose));
          restyled.add(c.id);
          break;
        }
        case "moved":
          this.settled.delete(c.id);
          restyled.add(c.id);
          if ((c.pos ?? null) !== null) {
            const trail: Dict[] = c.trail ?? [];
            const start = (c.from ?? null) !== null && trail.length > 0 ? c.from : c.pos;
            motion.setTrack(c.id, start, trail);
          }
          break;
        case "vehicle_appeared": {
          const v: Dict = c.view;
          this.settled.delete(v.id);
          this.trackVehicle(v, motion);
          if (pack !== null) {
            pack.spawnVehicle(v);
            this.placeVehicle(v.id, motion, 0.0);
          }
          break;
        }
        case "vehicle_moved":
          this.settled.delete(c.id);
          this.trackVehicle(c.view, motion);
          pack?.updateVehicle(c.view);
          break;
        case "doors":
          pack?.setDoors(c.id, c.open);
          break;
        case "vehicle_left":
          this.settled.delete(c.id);
          motion.clear(c.id);
          pack?.despawnVehicle(c.id);
          break;
        case "presence":
          pack?.setPresence(c.id, String(c.headline ?? "Unknown"));
          break;
        case "rain":
          this.rainTarget = clampf(Number(c.percent) / 100.0, 0.0, 1.0);
          break;
        case "time":
          this.easeDayTo(c.minutes);
          if (pack !== null) {
            pack.setTimeOfDay(c.minutes);
            // The sun eases from the last tick's minute: this frame
            // shows it there, not a tick ahead.
            pack.setDaylight(this.dayFrom);
          }
          break;
        default:
          break;
      }
    }
    // Poses follow the steps now being replayed, from the start of the tick.
    for (const id of restyled) {
      this.showPose(id, motion, 0.0);
    }
  }

  /** The lines' tracks and vehicle specs, from `manifest`. */
  private readLines(manifest: Dict): void {
    this.tracks.clear();
    this.vehicleSpecs.clear();
    for (const line of manifest.lines ?? []) {
      this.tracks.set(line.id, [CityGeometry.trackPoints(line, 0), CityGeometry.trackPoints(line, 1)]);
      this.vehicleSpecs.set(line.id, line.vehicle ?? {});
    }
  }

  /**
   * Sets the track vehicle view `v` is eased along this tick: its line's
   * track for its direction, over its trail. Without the line it stands at
   * its front.
   */
  private trackVehicle(v: Dict, motion: Motion): void {
    const tracks = this.tracks.get(v.line) ?? [];
    const index = v.direction === "west" ? 1 : 0;
    const track = index < tracks.length ? tracks[index] : [];
    motion.setVehicleTrack(v.id, track, v.trail ?? [], v.pos ?? null);
  }

  /**
   * Stands vehicle `id` where `motion` has it at fraction `t` of the tick,
   * facing the way it runs (its view's heading while it stands).
   */
  private placeVehicle(id: string, motion: Motion, t: number): void {
    const pack = this.pack as StylePack;
    const s = motion.sample(id, t);
    const dir = s.dir;
    const heading = !dir.isZero() ? fposmod(radToDeg(Math.atan2(dir.x, -dir.y)), 360.0) : Number(pack.vehicleViews.get(id)?.heading ?? 90);
    pack.placeVehicle(id, s.pos, heading);
  }

  /**
   * The pose `view` rests in: a rider sits in a seat row and stands by the
   * doors (CityGeometry.slotSeated); anyone else takes the core's pose.
   */
  private restPose(view: Dict, pose: string): string {
    if ((view.vehicle ?? null) === null) {
      return pose;
    }
    const line = this.pack?.vehicleViews.get(view.vehicle)?.line;
    return CityGeometry.slotSeated(this.vehicleSpecs.get(line) ?? {}, view.slot ?? null) ? "sitting" : "standing";
  }

  /**
   * Draws rider `view` inside its vehicle at its slot, in the pose its slot
   * gives. A rider whose vehicle is not drawn stands where its view says.
   */
  private board(view: Dict): void {
    const pack = this.pack as StylePack;
    const id: string = view.id;
    const vehicleId: string = view.vehicle;
    if (!pack.vehicleNodes.has(vehicleId)) {
      pack.stepOff(id);
      if ((view.pos ?? null) !== null) {
        pack.place(id, point(view.pos), new Vec2());
      }
      return;
    }
    const spec = this.vehicleSpecs.get(pack.vehicleViews.get(vehicleId)?.line) ?? {};
    pack.board(id, vehicleId, CityGeometry.slotLocal(spec, view.slot ?? null));
    const pose = this.restPose(view, "standing");
    this.rest.set(id, pose);
    if (pack.poses.get(id) !== pose) {
      pack.setPose(id, pose);
    }
  }

  /**
   * Daylight eases from the last tick's minute to this one's over the tick,
   * a tick behind the clock but never jumping. A leap longer than half an
   * hour (a restart, a jump in time) is taken at once.
   */
  private easeDayTo(minutes: number): void {
    this.dayFrom = this.dayTo < 0 || Math.abs(StyleHost.wrapped(minutes - this.dayTo)) > DAY_EASE_MAX ? minutes : this.dayTo;
    this.dayTo = minutes;
  }

  private daySpan(): number {
    return StyleHost.wrapped(this.dayTo - this.dayFrom);
  }

  /** A difference of minutes taken the short way round midnight. */
  static wrapped(d: number): number {
    return fposmod(d + 720.0, 1440.0) - 720.0;
  }

  /**
   * Refreshes the views behind name tags (summaries can change without any
   * other change).
   */
  refreshViews(model: SceneModel): void {
    const pack = this.pack;
    if (pack === null) {
      return;
    }
    for (const [id, held] of model.occupants) {
      if (pack.nodes.has(id)) {
        pack.updateView(held.view);
      }
    }
  }

  /**
   * Each display's level of detail, for someone at `focusCm` (ground cm, or
   * null), with the overlay open on `openId` and the player targeting
   * `targetId` (see StylePack.updateSurfaces).
   */
  updateSurfaces(focusCm: Vec2 | null, openId = "", targetId = ""): void {
    this.pack?.updateSurfaces(focusCm, openId, targetId);
  }

  /**
   * Places every walker but the avatar for fraction `t` of the current tick,
   * `rate` ticks a second (0 while paused), walking while shown moving.
   */
  tickFrame(t: number, motion: Motion, rate = 1.0, delta = 0.0): void {
    const pack = this.pack;
    if (pack === null) {
      return;
    }
    this.rate = rate;
    if (this.rain !== this.rainTarget) {
      this.rain = moveToward(this.rain, this.rainTarget, RAIN_EASE * delta);
      pack.setRain(this.rain);
    }
    if (this.dayTo >= 0) {
      pack.setDaylight(fposmod(this.dayFrom + this.daySpan() * clampf(t, 0.0, 1.0), 1440.0));
    }
    this.frame += 1;
    // Vehicles are few: each is eased along its track every frame it runs,
    // carrying its riders, who are never placed themselves.
    for (const id of pack.vehicleNodes.keys()) {
      if (!motion.has(id)) {
        continue;
      }
      if (motion.pace(id) === 0.0) {
        if (this.settled.has(id)) {
          continue;
        }
        this.settled.add(id);
      }
      this.placeVehicle(id, motion, t);
    }
    for (const id of pack.nodes.keys()) {
      if (pack.riders.has(id)) {
        continue;
      }
      if (motion.has(id) && id !== this.avatarId) {
        if (motion.pace(id) === 0.0) {
          if (this.settled.has(id)) {
            continue;
          }
          this.settled.add(id);
        } else {
          // Out of view, a walker is moved every fourth frame; small on
          // screen, as often as it is animated (each on its own frame).
          const every = !pack.isSeen(id) ? 4 : pack.moveEvery(id);
          if (every > 1 && (this.frame + hashString(id)) % every !== 0) {
            continue;
          }
        }
        const s = motion.sample(id, t);
        pack.place(id, s.pos, s.dir);
        this.showPose(id, motion, t);
      }
    }
  }

  /**
   * Sways the plants round people (see SoftContacts) where the pack draws
   * them this frame: everyone on the ground (riders are inside their
   * vehicles), near the camera. Called every frame, once everyone is
   * placed.
   */
  sway(delta: number): void {
    const pack = this.pack;
    const soft = this.soft;
    if (pack === null || soft === null || soft.instanceCount() === 0) {
      return;
    }
    const centre = pack.swayCentre();
    let count = 0;
    if (centre !== null) {
      for (const id of pack.nodes.keys()) {
        if (pack.riders.has(id)) {
          continue;
        }
        const at = pack.drawnGround(id);
        if (at !== null) {
          this.bodies[count] = at;
          count += 1;
        }
      }
    }
    soft.update(centre ?? new Vec2(), this.bodies, count, delta);
  }

  /**
   * Shows `id` walking, at the pace of its replayed steps, exactly while they
   * move it; otherwise in the core's pose, standing where that says walking
   * (held up, or its last steps already shown).
   */
  private showPose(id: string, motion: Motion, t: number): void {
    const pack = this.pack;
    if (pack === null || id === this.avatarId || !pack.nodes.has(id)) {
      return;
    }
    const pace = motion.pace(id);
    const moving = pace > 0.0 && t < 1.0;
    const rest = this.rest.get(id) ?? "standing";
    const pose = moving ? "walking" : rest === "walking" ? "standing" : rest;
    if (pack.poses.get(id) !== pose) {
      pack.setPose(id, pose);
    }
    if (moving) {
      pack.setStride(id, pace * this.rate);
    }
  }

  /** The map's base picture from the pack shown, with the folder of the pack that drew it. */
  readonly mapReady = new Signal<[MapPicture, string]>();

  /**
   * The last picture the pack shown drew, and what it was asked for, or
   * null. Kept until another pack is shown (a style switch, or the same
   * style shown anew) or the quality changes. A stand-in (StylePack.standIn:
   * nothing could be drawn) is never kept.
   */
  private mapKept: { dir: string; extent: Rect2; size: Vec2; picture: MapPicture } | null = null;
  /** What the waiting request asks for. */
  private mapWanted: { extent: Rect2; size: Vec2 } | null = null;
  /** The pack whose answer is listened for, and the listener. */
  private mapListening: { pack: StylePack; fn: (picture: MapPicture) => void } | null = null;

  /**
   * Asks the pack shown for the district from straight above (see
   * StylePack.requestMap); its answer comes as `mapReady`. The pack's
   * signal is listened to once per request, so a pack switched away never
   * answers for the one after it. The picture is kept (map spec section 4):
   * the same extent again, at the size it was drawn at or smaller, is
   * answered with it, a moment later, and the pack draws nothing. A larger
   * size (the window grew past it) is drawn anew.
   */
  requestMap(extentM: Rect2, sizePx: Vec2): void {
    const pack = this.pack;
    if (pack === null) {
      return;
    }
    const kept = this.mapKept;
    if (kept !== null && kept.dir === this.packDir && kept.extent.equals(extentM) && kept.size.x >= sizePx.x && kept.size.y >= sizePx.y) {
      const dir = this.packDir;
      callDeferred(() => this.mapReady.emit(kept.picture, dir));
      return;
    }
    // Requests still waiting share the one answer the pack gives them all.
    if (this.mapListening === null || this.mapListening.pack !== pack) {
      const dir = this.packDir;
      const fn = (picture: MapPicture): void => {
        pack.mapReady.disconnect(fn);
        if (this.mapListening?.fn === fn) {
          this.mapListening = null;
        }
        this.forwardMap(picture, dir);
      };
      pack.mapReady.connect(fn);
      this.mapListening = { pack, fn };
    }
    this.mapWanted = { extent: extentM.clone(), size: sizePx };
    pack.renderer = this.renderer;
    pack.requestMap(extentM, sizePx);
  }

  private forwardMap(picture: MapPicture, dir: string): void {
    // The pack draws the latest request; its answer is kept for it.
    if (dir === this.packDir && this.mapWanted !== null && !StylePack.isStandIn(picture)) {
      this.mapKept = { dir, extent: this.mapWanted.extent, size: this.mapWanted.size, picture };
    }
    this.mapReady.emit(picture, dir);
  }

  setNames(on: boolean): void {
    this.namesOn = on;
    this.pack?.showNames(on);
  }

  setSelected(id: string): void {
    this.pack?.setSelected(id);
  }
}
