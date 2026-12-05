// Follows city/godot/styles/lit/lit_pack.gd.
//
// The lit styles' pack (09 Solarpunk, 10 Neon noir): Pack3D's assembly of
// the kit under physically based light (each style's look), semi-real
// faces that blink, robot agents whose eyes glow, brighter by night, City
// Agent A1 as the sheets paint it, a distant crowd drawn simply, the
// style's extras worn by outfit (aprons, jackets, hoods, scarves), wet
// glossy ground and umbrellas in rain, neon lit from dusk, and street
// lamps as cheap warm lights that fade with distance.
//
// Screen-space reflections (a style's "ssr_in_rain") are kept as set and
// not drawn: wet ground here is glossier paving and lamp streaks.

import { Color, MeshStandardMaterial, Vector3 } from "three";
import type { Material, Mesh, Object3D } from "three";
import type { Dict } from "../../core/gd";
import { clampf, hashString, lerpf, posmod } from "../../core/gd";
import { colour } from "../../core/lit";
import { findChild, isMeshNode, materialsUnder, nameOf, surfacesOf, toWorld } from "../../core/nodes";
import type { KitTown } from "../kit_town";
import type { SunLook } from "../pack_3d";
import { Pack3D } from "../pack_3d";
import { StylePack } from "../style_pack";
import type { Environment } from "../viewport";
import { Viewport } from "../viewport";
import { faceClock } from "../anime_cel/shaders/face";
import * as LitFace from "./lit_face";
import { Townscape as LitTown } from "./townscape";

/** Robot eyes by day and by night. */
export const EYE_GLOW_DAY = 1.3;
export const EYE_GLOW_NIGHT = 2.4;
/**
 * The glazing of the buildings people walk into (the workshop's and the
 * library's pieces): see-through by day, so the rooms show from outside
 * and the day from inside, and lit from within after dark.
 */
export const ROOM_PIECES = ["/hall_", "/lib_"];
export const ROOM_GLASS_ALPHA = 0.3;
/** The atlases a lit kit keeps beside its pieces. */
export const FACE_ATLAS = "assets/face_atlas.png";
export const EYES_ATLAS = "assets/eyes_atlas.png";
/** How far a lamp's fade with distance runs, in metres (Godot's distance_fade_length). */
export const LAMP_FADE_LENGTH_M = 20.0;

function isValidInt(s: string): boolean {
  return /^[+-]?\d+$/.test(s);
}

export class LitPack extends Pack3D {
  private eyes: Object3D[] = [];
  /** The room glazing: material -> its own colour. */
  private readonly roomGlass = new Map<MeshStandardMaterial, Color>();
  /** Each neon material's own colour, which by day darkens to glass. */
  private readonly neonAlbedo = new Map<MeshStandardMaterial, Color>();

  protected override makeTown(): KitTown {
    return new LitTown(this.style.palette ?? {}, (path) => this.scene(path));
  }

  protected override environment(): void {
    super.environment();
    this.tune(this.env, this.sunLook);
    this.screen = new Viewport(this.env);
    this.applySunLook();
  }

  /** The style's light: its look's tuning of the environment and the sun. */
  protected tune(_env: Environment, _sun: SunLook): void {}

  /**
   * Registers the room glazing under `node` (see roomGlass), and sets the
   * leaf cards (tools/styles/shared/foliage.py, alpha-scissored
   * `<colour>_leaves`) to smooth their edges with the MSAA samples and to
   * take their light from the crown alone: a card tipped across the sun
   * would shadow itself in stripes.
   */
  protected override styleNode(node: Object3D): void {
    let leaves = false;
    for (const mat of materialsUnder(node)) {
      if (!(mat instanceof MeshStandardMaterial) || this.roomGlass.has(mat)) {
        continue;
      }
      const rn = mat.name;
      if (rn.endsWith("_leaves") && mat.alphaTest > 0) {
        mat.alphaToCoverage = true;
        mat.userData.shadowless = true;
        leaves = true;
        continue;
      }
      const file = String(mat.userData.file ?? "");
      if ((rn.startsWith("glass") || rn === "window_glow") && ROOM_PIECES.some((p) => file.includes(p))) {
        this.roomGlass.set(mat, StylePack.original(mat, "albedo", mat.color.clone()));
      }
    }
    if (leaves) {
      node.traverse((n) => {
        const mesh = n as Mesh;
        if (mesh.isMesh === true && (mesh.material as Material).userData?.shadowless === true) {
          mesh.receiveShadow = false;
        }
      });
    }
  }

  override onShown(): void {
    super.onShown();
    if (this.screen !== null) {
      // MSAA for geometry (the style's level), FXAA for the glints on glass
      // and metal.
      this.screen.msaa = this.msaaLevel();
      this.screen.fxaa = true;
    }
  }

  /** Lit styles smooth glints with FXAA over their MSAA. */
  override usesFxaa(): boolean {
    return true;
  }

  override buildScenery(items: readonly Dict[]): void {
    super.buildScenery(items);
    const grid = this.lampGrid;
    const glowColour = colour(this.rgb(String(this.style.palette?.lamp_glow ?? "#FFD08A")));
    // The street lamps are the layout's placements, lit where their kit
    // piece has its light (Pack3D.light), in the style's own lamp colour.
    for (const lamp of this.lamps) {
      if (lamp.kind === "placement") {
        grid?.setColour(lamp.index, glowColour);
      }
    }
    // A style may light the ground under the hanging lights of the pieces
    // it names (the great tree's bulbs and lanterns): a lamp at their
    // `lights` node.
    const glowing: string[] = this.style.glow_lights ?? [];
    if (glowing.length > 0 && this.world !== null) {
      const found: Object3D[] = [];
      this.world.traverse((n) => {
        if (nameOf(n) === "lights") {
          found.push(n);
        }
      });
      for (const n of found) {
        // The piece the lights hang in: the kit scene they came with.
        let piece: Object3D | null = n.parent;
        while (piece !== null && piece.userData.scenePath === undefined) {
          piece = piece.parent;
        }
        const file = (String(piece?.userData.scenePath ?? "").split("/").pop() ?? "").replace(/\.[^.]+$/, "");
        const named = n.parent !== null ? nameOf(n.parent) : "";
        if (!glowing.includes(file) && !glowing.includes(named)) {
          continue;
        }
        const at = new Vector3().setFromMatrixPosition(toWorld(n));
        this.addLamp(at, Number(this.style.lamp_range ?? 9.0), this.rgb(String(this.style.palette?.lamp_glow ?? "#FFD08A")), file !== "" ? file : named, "lights");
      }
    }
    const fade = Number(this.style.lamp_fade_m ?? 0.0);
    for (const lamp of this.lamps) {
      if (lamp.kind === "tram") {
        continue;
      }
      lamp.range = Math.max(lamp.range, Number(this.style.lamp_range ?? 0.0));
      // A light near the ground (under a bench, in a planter) washes a
      // little paving, not the square: dimmer, and short, since a light
      // costs by its reach.
      if (lamp.at.y < 1.5 && lamp.kind !== "lights") {
        lamp.scale = 0.3;
        lamp.range = Math.min(lamp.range, 3.5);
      }
      grid?.setRange(lamp.index, lamp.range);
      if (fade > 0.0) {
        lamp.fadeBegin = fade;
      }
    }
    if (this.minutes >= 0) {
      this.setTimeOfDay(this.minutes);
    }
  }

  // ---- People ----

  override makeOccupant(view: Dict): Object3D {
    const root = super.makeOccupant(view);
    const model = root.children.find((c) => c.name === "Model") as Object3D;
    const id: string = view.id;
    const h = hashString(id);
    const seed = (h % 997) / 997.0;
    if (findChild(model, "eyes") !== null) {
      // A robot agent: the kind's colours (A1's own), eyes of light.
      const colours: Dict = id === String(this.style.a1 ?? "") ? (this.style.a1_look ?? {}) : (this.style.agent_colours?.[StylePack.occupantKey(view)] ?? {});
      for (const part of Object.keys(colours)) {
        this.paint(model, part, this.rgb(String(colours[part])));
      }
      const eyes = LitFace.lightEyes(model, this.assets?.texture(this.asset(EYES_ATLAS)) ?? null, seed, this.eyeGlow());
      if (eyes !== null) {
        eyes.userData.eyesOf = id;
        this.eyes.push(eyes);
      }
    } else {
      LitFace.dress(model, this.assets?.texture(this.asset(FACE_ATLAS)) ?? null, h % LitFace.VARIANTS, seed);
      this.wearExtras(model, view);
    }
    if (this.dressFar(model)) {
      this.nearPartsEnd(model);
      // A jacket over the shirt is what shows from afar.
      const jacket = findChild(model, "jacket");
      const worn = jacket !== null && jacket.visible ? Pack3D.overrideOf(jacket) : null;
      const far = findChild(model, "far");
      if (worn !== null && far !== null && isMeshNode(far)) {
        for (const surface of surfacesOf(far)) {
          if (String(surface.userData.role ?? "") === "top") {
            surface.material = worn;
          }
        }
      }
    }
    return root;
  }

  /**
   * The style's extras by outfit: each extra's "outfits" (outfit numbers,
   * 0-7) wear it, in its "colour" (a hood takes the jacket's; never over a
   * ponytail or a backpack).
   */
  private wearExtras(model: Object3D, view: Dict): void {
    const key = String(view.appearance?.palette ?? view.id);
    const k = isValidInt(key) ? parseInt(key, 10) : hashString(key);
    const extras: Dict = this.style.extras ?? {};
    for (const part of ["apron", "jacket", "hood", "scarf"]) {
      const node = findChild(model, part);
      if (node === null) {
        continue;
      }
      const rule: Dict = extras[part] ?? {};
      const outfits: number[] = (rule.outfits ?? []).map((x: unknown) => Math.trunc(Number(x)));
      node.visible = outfits.includes(posmod(k, 8));
      // A hood lies where a ponytail falls and a backpack rides.
      if (part === "hood" && node.visible) {
        for (const clash of ["hair_2", "backpack"]) {
          const other = findChild(model, clash);
          if (other !== null && other.visible) {
            node.visible = false;
          }
        }
      }
      const c = rule.colour ?? (part === "hood" ? extras.jacket?.colour : null) ?? null;
      if (node.visible && c !== null) {
        this.paint(model, part, this.rgb(String(c)));
      }
    }
  }

  protected override forget(id: string): void {
    super.forget(id);
    this.eyes = this.eyes.filter((e) => e.userData.eyesOf !== id);
  }

  /** The eye plates of the robots drawn now. */
  eyePlates(): Object3D[] {
    return [...this.eyes];
  }

  // ---- Time and weather ----

  private daylight(m: number): number {
    return clampf(Math.sin(((m - 360.0) / 720.0) * Math.PI), 0.0, 1.0);
  }

  private eyeGlow(): number {
    return this.minutes >= 0 ? lerpf(EYE_GLOW_NIGHT, EYE_GLOW_DAY, clampf(this.daylight(this.minutes) * 3.0, 0.0, 1.0)) : EYE_GLOW_DAY;
  }

  override setTimeOfDay(m: number): void {
    super.setTimeOfDay(m);
    if (this.sun === null) {
      return;
    }
    const glow = this.eyeGlow();
    for (const eyes of this.eyes) {
      LitFace.setGlow(eyes, glow);
    }
    if (this.town === null) {
      return;
    }
    const lit = this.lampsLit();
    // Room glazing: clear glass by day, lit panes at night.
    const tint = colour(this.rgb(String(this.style.day_window ?? "#9FC4CC")));
    for (const [mat, own] of this.roomGlass) {
      if (!mat.transparent) {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.needsUpdate = true;
      }
      mat.color.copy(lit ? own : tint);
      mat.opacity = lit ? 0.92 : ROOM_GLASS_ALPHA;
      if (!lit) {
        mat.emissiveIntensity = 0.0;
      }
    }
    // Fairy lights hang dark by day (a faint glow would read as specks).
    for (const mat of this.town.lampMaterials) {
      if (mat.name === "fairy_glow" && !lit) {
        mat.emissiveIntensity = 0.0;
      }
    }
    // Neon lights with the lamps; by day the tubes are dark glass.
    const energy = Number(this.style.neon_energy ?? 4.0);
    const shown = { r: 0, g: 0, b: 0 };
    for (const mat of this.town.neonMaterials) {
      let own = this.neonAlbedo.get(mat);
      if (own === undefined) {
        own = StylePack.original(mat, "albedo", mat.color.clone());
        this.neonAlbedo.set(mat, own);
      }
      mat.emissive.copy(own);
      mat.emissiveIntensity = lit ? energy : 0.0;
      if (lit) {
        mat.color.copy(own);
      } else {
        // Godot's Color.darkened, on the colour as the page shows it.
        own.getRGB(shown, "srgb");
        mat.color.setRGB(shown.r * (1.0 - 0.72), shown.g * (1.0 - 0.72), shown.b * (1.0 - 0.72), "srgb");
      }
    }
  }

  /** The room glazing's materials (see roomGlass). */
  roomGlassMaterials(): MeshStandardMaterial[] {
    return [...this.roomGlass.keys()];
  }

  override setRain(amount: number): void {
    super.setRain(amount);
    // Reflections on the wet ground, where the style can afford them.
    if (this.style.ssr_in_rain === true) {
      this.env.ssr_enabled = amount > 0.3 && !this.qualityLow;
    }
  }

  /** Street lamps fade with distance from the camera (a style's "lamp_fade_m"). */
  override process(delta: number): void {
    // The faces' and eyes' clock (the shaders' TIME).
    faceClock.value += delta;
    const rig = this.rig;
    if (rig !== null && this.lampsLit()) {
      const eye = rig.cameraPosition();
      const energy = Number(this.style.lamp_energy ?? 2.4);
      for (const lamp of this.lamps) {
        if (lamp.fadeBegin <= 0.0 || lamp.kind === "tram") {
          continue;
        }
        // In sixteenths, so a still camera changes nothing.
        const fade = Math.round((1.0 - clampf((lamp.at.distanceTo(eye) - lamp.fadeBegin) / LAMP_FADE_LENGTH_M, 0.0, 1.0)) * 16) / 16;
        if (fade !== lamp.fade) {
          lamp.fade = fade;
          this.lampGrid?.setEnergy(lamp.index, energy * lamp.scale * fade);
        }
      }
    }
    super.process(delta);
  }

  override teardown(): void {
    this.eyes = [];
    for (const [mat, own] of this.neonAlbedo) {
      mat.color.copy(own);
    }
    this.neonAlbedo.clear();
    for (const [mat, own] of this.roomGlass) {
      mat.color.copy(own);
      mat.opacity = 1.0;
      mat.transparent = false;
      mat.depthWrite = true;
      mat.needsUpdate = true;
    }
    this.roomGlass.clear();
    super.teardown();
  }
}
