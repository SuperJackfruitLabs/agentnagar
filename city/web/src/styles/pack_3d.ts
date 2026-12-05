// Follows city/godot/styles/pack_3d.gd.
//
// What the 3D style packs share: the world built from the layout (floors,
// partitions and seats, the placements of the catalogue's kinds, whole
// buildings from a KitTown, and the scenery), an orbit camera with
// presets, the cut-away with a fading roof, the transit lines' rails and
// the trams the projection runs on them with their riders inside, a keyed
// sky and day, and animated, recoloured characters. A pack supplies its
// town (makeTown) and its style.json; everything else follows the style's
// keys.
//
// Where the renderer differs from Godot's it is said where it happens; in
// short: one shadow map fitted to the view where Godot splits four; the
// lamps through a grid (core/lit.ts); no ambient occlusion; glow, the
// tonemapper and antialiasing only for a pack with a look of its own, drawn
// through a Viewport (styles/viewport.ts), and Pack3D's own look straight to
// the page without glow; what stands still drawn as a few merged meshes
// (core/static_batch.ts) and a person as one or two (core/merge.ts).
//

import {
  AdditiveBlending,
  AmbientLight,
  AnimationMixer,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Euler,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import type { AnimationAction, Camera, Material, Object3D, PerspectiveCamera, Texture } from "three";
import { kinds } from "../core/catalogue";
import * as CityGeometry from "../core/city_geometry";
import type { Dict, Rgb } from "../core/gd";
import {
  Rect2,
  Vec2,
  Xform2,
  clampf,
  colourDarkened,
  colourHtml,
  colourLerp,
  degToRad,
  hashInt,
  hashString,
  hashVector2i,
  idiv,
  inverseLerp,
  isEqualApprox,
  lerpf,
  moveToward,
  posmod,
  radToDeg,
  roundi,
} from "../core/gd";
import { ENERGY, LampGrid, colour, flatOut, haze, installLook, lit, sway } from "../core/lit";
import { drawMerged, opacityOf, setOpacity, shownSurfaces } from "../core/merge";
import { MeshBatch, material } from "../core/mesh_batch";
import { point } from "../core/motion";
import { boundsOf, findChild, free, isMeshNode, localMatrix, markMeshNode, materialsUnder, matrixIn, meshAabb, meshNodes, nameOf, surfacesOf, toWorld } from "../core/nodes";
import { OrbitRig, PRESETS } from "../core/orbit_rig";
import { Sky } from "../core/sky";
import { SPRING } from "../core/soft_contacts";
import { bake, batchOf, unbatched } from "../core/static_batch";
import { TextSprite } from "../core/text_sprite";
import { basisOf, rotY, scaled, xform } from "../core/xf";
import { KitTown, chunksOf } from "./kit_town";
import { Label3D } from "./surfaces";
import * as Surfaces from "./surfaces";
import { UiTheme } from "../core/ui/ui_theme";
import { packFiles } from "./pack_files";
import { RandomNumberGenerator } from "./random";
import { DOOR_S, MAP_LETTERBOX, SHADOW_ONLY_LAYER, STICK_DRAG_PX_PER_S, StylePack, callDeferred, plainPicture } from "./style_pack";
import type { MapPicture, ScreenShown } from "./style_pack";
import { Environment, Viewport } from "./viewport";
import { EYE_HEIGHT, SEATED_EYE } from "../core/fpv_camera";

export const WALL_HEIGHT = 2.4;
export const LOW_WALL = 0.45;
export const WALL_THICK = 0.15;
/** The kit's walk covers 1.1 m a cycle; people walk 1.25 m a second. */
export const WALK_SPEED_SCALE = 1.25 / 1.1;
/** A floor tile laid from a kit piece (a floor given as a .glb path). */
export const FLOOR_TILE = 2.0;
/** Crossfade between a character's clips. */
export const BLEND_S = 0.2;
/**
 * On-screen heights, in pixels, above which a person animates every frame
 * and every second frame; below the second, every fourth.
 */
export const ANIM_FULL_PX = 90.0;
export const ANIM_HALF_PX = 30.0;
/**
 * However fast the frames come, a skeleton is posed at most this often:
 * past it, more poses are work nobody sees.
 */
export const ANIM_MAX_HZ = 120.0;
/**
 * Riders cost only what can be seen of them (tram spec §1, criterion 4):
 * aboard, they cast no shadow (they sit in the tram's), they hold their
 * pose, seated or standing (posed once as they board), and with the roof
 * on they are hidden where they cannot be seen: from a camera further off
 * than RIDER_SEEN_M that looks down on the roof from RIDER_ROOF_DEG or
 * more above the horizontal (no side window in sight), or from further off
 * than RIDER_TINY_M.
 */
export const RIDER_FAR_M = 25.0;
export const RIDER_SEEN_M = 45.0;
export const RIDER_ROOF_DEG = 60.0;
export const RIDER_TINY_M = 150.0;
/**
 * How far apart a meadow's clumps are planted, metres, unless its skin
 * says (`spacing`), and what share of them flower (`flowers`, percent).
 */
export const MEADOW_SPACING = 0.25;
export const MEADOW_FLOWERS = 30;
/** The smallest and largest a meadow's clump is grown. */
export const MEADOW_SIZES = new Vec2(0.8, 1.15);
/**
 * Beyond this a meadow's chunk is not drawn: grass under a metre tall is a
 * few pixels there, and its cost stays with the meadows near the camera.
 */
export const MEADOW_RANGE_M = 60.0;
/**
 * The square round a sitter (metres, in its seat's frame) that its own
 * seat or chair may fill: the collision audit's protected square.
 */
export const SEAT_SQUARE = new Rect2(-0.25, -0.25, 0.5, 0.5);
/** The heights the first-person eye passes through, seated to standing and a little over: a wall counts where it stands across them. */
export const EYE_BAND = new Vec2(SEATED_EYE, EYE_HEIGHT + 0.4);
/** How far outside the walkable ground a fence's inner face stands. */
export const FENCE_CLEAR = 0.01;
/**
 * How near (metres) an overhead camera must come before the trams' roofs
 * fade away, so their riders show from above.
 */
export const ROOF_CUT_M = 45.0;
/**
 * How steeply (degrees; negative looks down) a view must look to count as
 * overhead: the diagonal and top-down do, the street view does not.
 */
export const ROOF_CUT_PITCH = -20.0;
/** How long a tram's roof takes to fade out or back in, in seconds. */
export const ROOF_FADE_S = 0.25;
/**
 * How opaque a tram's glass is: enough to read as glass, clear enough
 * that its riders show.
 */
export const TRAM_GLASS_ALPHA = 0.3;
/**
 * The lights inside a tram at night: how far each reaches (metres) and
 * how bright it is, as a share of the style's lamp energy.
 */
export const TRAM_GLOW_RANGE_M = 4.5;
export const TRAM_GLOW_SHARE = 0.35;
/** How far the lit face stands out from the screen the kit draws, metres. */
export const SCREEN_LIFT_M = 0.003;
/** How bright a screen in use shines. */
export const SCREEN_GLOW_ENERGY = 0.6;
/** The size of a workstation screen's live feed, in pixels. */
export const SCREEN_FEED_SIZE = new Vec2(256, 160);
/** How much brighter the feed is drawn at the top of the activity pulse. */
export const SCREEN_PULSE_GAIN = 0.35;
/** The station computer's backdrop: how far behind the chair the view settles, metres, and how steeply it looks down, degrees. */
export const COMPUTER_DISTANCE = 2.6;
export const COMPUTER_PITCH = -24.0;
/** How many streaks fall at full rain. */
export const RAIN_STREAKS = 6000;
/** Beyond this, people switch to their merged far body (a kit with one). */
export const FAR_M = 45.0;
/**
 * Beyond this, planting with a far version (the kit's `<piece>_far`: its
 * crown as solid lobes, no leaf cards) draws that instead.
 */
export const FAR_TREE_M = 90.0;
/**
 * A style's "wet_ground": its paving and street materials, which rain
 * turns glossy and dark, by how their names begin.
 */
export const WET_MATERIALS = ["paving", "asphalt", "kerb", "road", "path", "street"];
/** A person's small parts (the face plate, soles, eyes, badge) cast shadows nobody sees. */
export const SHADOWLESS_PARTS = ["face", "details", "eyes", "badge"];
/** Godot's DirectionalLight3D shadow modes, as a style's look sets them. */
export const SHADOW_ORTHOGONAL = 0;
export const SHADOW_PARALLEL_2_SPLITS = 1;
export const SHADOW_PARALLEL_4_SPLITS = 2;
/** Godot's Viewport.MSAA levels, as samples a pixel. */
export const MSAA_DISABLED = 0;
export const MSAA_2X = 2;
export const MSAA_4X = 4;

/**
 * What a style's look sets on the sun (Godot's DirectionalLight3D), by
 * Godot's names. Here its shadows are one map fitted to the view, so the
 * mode is kept as set and not drawn; the blur is the map's, and the angular
 * distance the sun's disc in the sky.
 */
export class SunLook {
  shadow_enabled = true;
  directional_shadow_mode = SHADOW_PARALLEL_4_SPLITS;
  directional_shadow_max_distance = 220.0;
  directional_shadow_blend_splits = true;
  shadow_blur = 1.4;
  light_angular_distance = 0.6;
}
/**
 * A surface's text, in metres a pixel of its font: 32 px lines are 6.4 cm
 * tall, for someone standing at the display to read. Text too tall for its
 * face is shrunk, down to 20 px (4 cm lines, still read from its stand
 * anchor), then loses its last headlines.
 */
export const SURFACE_PIXEL_M = 0.002;
export const SURFACE_FONT_PX = 32;
export const SURFACE_MIN_FONT_PX = 20;
/** Far away, the chip is drawn twice as large. */
export const SURFACE_FAR_SCALE = 2;
/** How far the text stands out from the display anchor, so it is drawn in front of the board rather than inside it. */
export const SURFACE_LIFT_M = 0.03;
/** How high over the ground the map's camera stands, in metres: above every roof, looking straight down. */
export const MAP_EYE_M = 200.0;
/** How far past the ground the map's camera sees, so the river below the ground is drawn too. */
export const MAP_SHADOW_BELOW_M = 40.0;
/**
 * The parts of a rider a kit with no far body drops in a far tram: seen
 * through the tram's glass from further off than RIDER_FAR_M they are a
 * few pixels at most.
 */
export const FAR_SHED = ["shoes", "backpack"];
/**
 * A dressed person's parts that stay hidden for good (the hair styles not
 * chosen, a hat, backpack or extra not worn): let go, since every part a
 * walker carries is moved with it each frame.
 */
export const TRIMMED_PARTS = ["hair_0", "hair_1", "hair_2", "hair_3", "hat_sun", "backpack", "apron", "jacket", "hood", "scarf"];

export interface Lamp {
  index: number;
  /** Whose it is: a placement's ID, a room's, a tram's, or the piece its hanging lights belong to. */
  of: string;
  /**
   * What it is: a placement's own light (Godot's meta `lamp_of`), a room's
   * glow, one of a tram's, or a style's glow under hanging lights
   * (`lights_of`).
   */
  kind: "placement" | "room" | "tram" | "lights";
  /** Godot's meta `energy_scale`. */
  scale: number;
  at: Vector3;
  range: number;
  /** Where it starts to fade with distance from the camera, in metres (0: it does not), and how far it has (1 whole). */
  fadeBegin: number;
  fade: number;
}

interface Shell {
  root: Object3D;
  roof: Object3D;
  sides: Record<string, { full: Object3D; low: Object3D; normal: Vec2 }>;
  centre: Vec2;
  roofShown: boolean;
  /** How opaque the roof is drawn now, and where its fade is heading. */
  alpha: number;
  alphaTo: number;
}

interface Leaf {
  node: Object3D;
  side: string;
  leaf: string;
  rest: Vector3;
  dir: Vector3;
}

interface Tram {
  body: Object3D;
  floor: number;
  leaves: Leaf[];
  /** The meshes drawn for its roof and ceiling lights, and for everything else. */
  roof: Mesh[];
  roofNodes: Object3D[];
  parts: Mesh[];
  /** Its lights inside: their lamps in the grid, and where each hangs in its own frame. */
  glows: number[];
  glowAt: Vector3[];
  door: number;
  doorTo: number;
  side: number;
  roofShown: number;
  opacity: number;
  key: number;
  inside: Box3;
  ridersShown: boolean;
  ridersFar: boolean | null;
}

/** One person's clips, as Godot's AnimationPlayer plays them. */
interface Player {
  mixer: AnimationMixer;
  actions: Map<string, AnimationAction>;
  current: string;
}

/**
 * One of a person's parts shown and hidden on its own: the node, the meshes
 * drawn for it, and what a style draws round them (an ink line).
 */
export interface Part {
  node: Object3D;
  drawn: Mesh[];
  lines: Mesh[];
}

export interface Person {
  model: Object3D;
  player: Player | null;
  /** The meshes drawn for its near parts (see core/merge.ts). */
  drawn: Mesh[];
  /** What a style draws round its near parts (an ink line); shown with them, and only while the body is whole. */
  lines: Mesh[];
  /** How opaque the body was last drawn (1 whole). */
  shown: number;
  /**
   * Its far body (a kit with one): the merged body drawn beyond FAR_M, where
   * the near parts give way. `farShown` says which of the two shows now, and
   * `aboard` how its tram's distance decides it while it rides (null off one).
   */
  far: Part | null;
  farShown: boolean;
  aboard: boolean | null;
  /** Its umbrella (a kit with one), furled until it rains outdoors. */
  umbrella: Part | null;
  icon: Sprite;
  glyph: TextSprite;
  /** How opaque its body is drawn for its own sake (an offline person fades). */
  own: number;
  castBefore: boolean[] | null;
}

function isValidInt(s: string): boolean {
  return /^[+-]?\d+$/.test(s);
}

function capitalised(kind: string): string {
  // String.capitalize().replace(" ", ""): underscores are word breaks,
  // each word's first letter goes up, and the breaks go ("low_wall" is
  // "LowWall"; a hyphen is no break, so "tram-shelter" is "Tram-shelter").
  return kind
    .split(/[_ ]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join("");
}

export class Pack3D extends StylePack {
  world: Group | null = null;
  rig: OrbitRig | null = null;
  camera: PerspectiveCamera | null = null;
  sun: DirectionalLight | null = null;
  ambient: AmbientLight | null = null;
  sky: Sky | null = null;
  /** Godot's Environment, as the pack and its look set it. */
  env = new Environment();
  /** What the style's look sets on the sun. */
  sunLook = new SunLook();
  /**
   * The viewport a pack with a look of its own is drawn through (its
   * antialiasing, glow, tonemapper and adjustments); null for a pack that
   * keeps Pack3D's, drawn straight to the page.
   */
  screen: Viewport | null = null;
  /** Godot's tonemap exposure, which the renderer is given while this pack shows. */
  exposure = 0.95;
  /**
   * The lamps (Godot's OmniLight3Ds): each one's number in the grid, whose
   * it is, where it hangs, how far it reaches, how its energy is scaled
   * (LitPack dims those near the ground), and whether it rides in a tram.
   */
  lampGrid: LampGrid | null = null;
  lamps: Lamp[] = [];
  clouds: Object3D[] = [];
  boats: Object3D[] = [];
  /** Where clouds drift, in metres: they wrap around this box. */
  skyBox = new Rect2();
  roomRects = new Map<string, Dict>();
  /** The pack's KitTown: whole buildings and scenery from its kit. */
  town: KitTown | null = null;
  /** facility id -> {root, roof, sides: {side: {full, low, normal}}, centre} */
  shells = new Map<string, Shell>();
  /** Footprints (metres) of buildings drawn as shells, for skipping room walls. */
  footprints = new Map<string, Rect2>();
  /** Kit scenes the pack asked for and did not find (drawn as placeholders). */
  missingScenes: string[] = [];
  /** The sun's turn, in degrees, as Godot's rotation_degrees gives it. */
  sunPitch = -58;
  sunYaw = 0;
  /** Whether the sun's shadows are drawn. */
  shadowsOn = true;
  /** The planting's multimeshes. */
  planting: Object3D[] = [];
  /** How many draws the still world came to when it was baked, and from how many meshes. */
  baked = { sources: 0, draws: 0 };

  /** Room ID -> the facility it belongs to, whose shell its walls are part of. */
  private readonly facilityOf = new Map<string, string>();
  /** Room ID -> its building's wall thickness (metres), its partitions'. */
  private readonly wallOf = new Map<string, number>();
  private readonly people = new Map<string, Person>();
  /**
   * The players advancePeople looks at every frame: everyone's but the
   * riders', who are posed once (poseOnce) and hold it.
   */
  private readonly live = new Set<string>();
  private readonly owed = new Map<string, number>();
  private animFrame = 0;
  /**
   * Who was in view when people were last animated (isSeen), and every
   * how many frames each is animated and moved (moveEvery).
   */
  private readonly seen = new Map<string, boolean>();
  private readonly stepOf = new Map<string, number>();
  /** The indoor rooms' rectangles (metres), made once. */
  private indoorRects: Rect2[] = [];
  /** The rain the sky was last greyed for. */
  private skyRain = 0;
  /** Kit piece path -> the node its tiled planting is drawn as. */
  private readonly planted = new Map<string, Object3D>();
  /** Where the planting's shadows were last fitted (the eye over the ground, metres). */
  private plantShadowAt = new Vec2(Infinity, Infinity);
  /** Where the first-person eye was when the open buildings' walls were last fitted to it. */
  private eyeAtRefresh = new Vec2(Infinity, Infinity);
  /**
   * Placement ID -> {anchor index -> the seat drawn at that sit anchor}, for
   * every perch: where its sitters are drawn (perched).
   */
  private readonly perchSeats = new Map<string, Map<number, Object3D>>();
  /** Occupant ID -> the perch seat its body was last placed on (null off one). */
  private readonly onPerch = new Map<string, Object3D | null>();
  /** The meadows' chunks, which sway (softInstances): [{multimesh, reach}]. */
  private softChunks: { multimesh: Object3D; reach: number }[] = [];
  /** id -> a tram's parts and how they are shown. */
  private readonly trams = new Map<string, Tram>();
  /** Workstation ID -> the face lit over its screen, hidden while idle. */
  private readonly screenFaces = new Map<string, Mesh>();
  private screenIdle: MeshStandardMaterial | null = null;
  private screenGlow: MeshStandardMaterial | null = null;
  /** The one live feed's material, made when first shown. */
  private screenLive: MeshBasicMaterial | null = null;
  /** Falling rain round the view, built when it first rains. */
  private rainNode: LineSegments | null = null;
  private rainClock = 0;
  /** Seconds the pack has been shown, for the boats' bobbing. */
  private bobClock = 0;
  /**
   * Whether umbrellas were last shown open, so easing rain re-checks them
   * only when it crosses the threshold (the clock in process follows people
   * in and out).
   */
  private umbrellasOpen = false;
  private umbrellaClock = 0;
  /**
   * Reflection streaks under the lamps on wet ground (a style's
   * "rain_streaks"), made when it first rains: where each lies, and the one
   * mesh they are drawn as.
   */
  streaks: Vector3[] = [];
  private streakNode: InstancedMesh | null = null;
  /** Whether the streaks show, and how see-through they are (Godot's transparency, 1 gone). */
  streaksShown = false;
  streakTransparency = 1;
  /**
   * A style's "wet_ground": its paving and street materials, with their dry
   * roughness and colour, which rain turns glossy and dark.
   */
  private readonly wet = new Map<MeshStandardMaterial, [number, Color]>();
  /** The planting's far versions, by the piece they stand for. */
  private readonly farPlanting: Object3D[] = [];
  /**
   * What is drawn only within a range of the camera (Godot's visibility
   * ranges): each node's `userData` holds `rangeBegin`, `rangeEnd` and their
   * margins, in metres.
   */
  private readonly ranged: Object3D[] = [];
  /** The presence icons' pictures, turned for a sprite, by path. */
  private readonly iconMaps = new Map<string, Texture>();
  /** The sun's reach as the style's look set it, before any quality change (-1 until first shown). */
  private fullReach = -1.0;
  /** Ambient occlusion and screen-space reflections as the look set them, before any quality change. */
  private fullEffects: { ssao: boolean; ssr: boolean } | null = null;
  private shadows: { atlas: number; filter: number } = { atlas: 4096, filter: 2 };
  private readonly frustum = new Frustum();
  private bakedOnce = false;

  // ---- Small helpers ----

  protected rgb(hex: string): Rgb {
    return colourHtml(hex);
  }

  protected box(size: Vector3, at: Vector3, c: Rgb, parent: Object3D): Mesh {
    const mesh = markMeshNode(new Mesh(new BoxGeometry(size.x, size.y, size.z), material(c, 0.9)));
    mesh.position.copy(at);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  /** A copy of the kit scene at `path`, or a placeholder where the pack has none. */
  scene(path: string): Object3D {
    const copy = this.assets?.scene(this.asset(path)) ?? null;
    if (copy === null) {
      if (!this.missingScenes.includes(path)) {
        this.missingScenes.push(path);
      }
      return this.placeholder();
    }
    return copy;
  }

  protected placeholder(): Object3D {
    const n = new Group();
    this.box(new Vector3(0.6, 0.6, 0.6), new Vector3(0, 0.3, 0), { r: 1, g: 0, b: 1 }, n);
    return n;
  }

  protected static m(p: Dict): Vector3 {
    return new Vector3(Number(p.x) / 100, 0, Number(p.z) / 100);
  }

  protected facingRotation(degrees: number): number {
    return -degToRad(degrees);
  }

  // ---- What each 3D pack supplies ----

  /** The pack's KitTown (see styles/kit_town.ts). */
  protected makeTown(): KitTown {
    return new KitTown(this.style.palette ?? {}, (path) => this.scene(path));
  }

  /** The kit pieces the pack's town asks for by name (see assetPaths). */
  protected townPieces(): readonly string[] {
    return [];
  }

  /**
   * Every file of the pack this class and its town load at run time, as
   * paths under the pack's folder: read from style.json's keys as the code
   * below reads them, and from the town's own list. The page fetches these
   * before the pack is built, and a build of the site copies them and no
   * others.
   */
  override assetPaths(): string[] {
    return packFiles(this.style, this.kitPrefix(), this.townPieces());
  }

  /** Where the town's kit pieces named without a folder live, under the pack. */
  protected kitPrefix(): string {
    return "assets/";
  }

  // ---- World ----

  override buildWorld(manifest: Dict): boolean {
    if (!("city" in manifest)) {
      return false;
    }
    const world = new Group();
    world.name = "World";
    this.world = world;
    this.add(world);
    this.town = this.makeTown();
    this.town.spring = SPRING;
    // What rain wets is drawn with its own materials, so it can.
    this.town.wet = this.style.wet_ground === true ? WET_MATERIALS : [];
    this.environment();
    for (const d of manifest.city.districts ?? []) {
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          if ((r.rect ?? null) === null) {
            return false;
          }
          this.roomRects.set(r.id, r);
          this.facilityOf.set(r.id, String(f.id));
        }
      }
    }
    const rooms = CityGeometry.drawnRooms(manifest);
    let bounds = new Rect2();
    for (const r of CityGeometry.framedRooms(manifest)) {
      const rr = CityGeometry.rectM(r.rect);
      bounds = bounds.w === 0 && bounds.h === 0 ? rr : bounds.merge(rr);
    }
    const buildings = CityGeometry.buildings(manifest, kinds());
    for (const b of buildings) {
      for (const r of b.rooms) {
        this.footprints.set(r.id, b.footprint);
        this.wallOf.set(r.id, b.wall);
      }
    }
    const extent = CityGeometry.extent(manifest);
    // The lamps' grid lies over everything the manifest lays out.
    this.lampGrid?.frame(extent.center().x, extent.center().y, Math.max(extent.w, extent.h) + 64);
    const floors = rooms.map((r) => CityGeometry.rectM(r.rect));
    world.add(this.town.ground(CityGeometry.ground(manifest, 400.0), floors, extent.grow(24.0)));
    for (const r of rooms) {
      this.room(r, rooms);
    }
    for (const b of buildings) {
      const shell = this.town.building(b as unknown as Dict) as unknown as Shell;
      shell.root.userData.building = String(b.id);
      shell.roofShown = true;
      shell.alpha = 1;
      shell.alphaTo = 1;
      world.add(shell.root);
      this.shells.set(b.id, shell);
      this.shellWalls(b, shell);
    }
    this.placements(manifest);
    this.makeCamera(bounds, extent);
    this.makeClouds(extent.grow(60.0));
    this.makeBoats(manifest);
    this.styleNode(world);
    this.swayMaterials();
    this.warmPeople();
    return true;
  }

  /**
   * Builds and dresses one of each kind of occupant and throws it away, so
   * their meshes are made while the style is built, not on the frame
   * someone first arrives.
   */
  private warmPeople(): void {
    for (const key of Object.keys(this.style.occupants ?? {})) {
      const id = "warm:" + key;
      const view = {
        id,
        kind: { type: key },
        display_name: "",
        role: "",
        badge: null,
        appearance: { palette: "0", hair: "0" },
        seat: null,
        presence: {},
        pos: { x: 0, z: 0 },
      };
      const node = this.makeOccupant(view);
      node.userData.occupant = id;
      this.trim(node);
      this.forget(id);
    }
  }

  protected override trim(node: Object3D): void {
    const model = node.children.find((c) => c.name === "Model");
    if (model === undefined) {
      return;
    }
    for (const part of TRIMMED_PARTS) {
      const n = findChild(model, part);
      if (n !== null && !n.visible) {
        free(n);
      }
    }
    // What is left is what shows: draw it as one mesh a kind of surface.
    const person = this.people.get(String(node.userData.occupant ?? ""));
    if (person !== undefined && person.drawn.length === 0) {
      this.drawPerson(person);
    }
  }

  /**
   * Draws `person` from the parts it shows now (see core/merge.ts): its
   * near parts as one mesh a kind of surface; its far body, where the pack
   * dressed one (dressFar), as another, shown in their place beyond FAR_M;
   * and its umbrella on its own, since rain opens and shuts it.
   */
  protected drawPerson(person: Person): void {
    const model = person.model;
    const kept = String(model.userData.scenePath ?? "person");
    const farNode = model.userData.farDressed === true ? findChild(model, "far") : null;
    const umbrellaNode = findChild(model, "umbrella");
    const near: Object3D[] = [];
    for (const n of meshNodes(model, true)) {
      if (!Pack3D.within(n, farNode) && !Pack3D.within(n, umbrellaNode)) {
        near.push(n);
      }
    }
    person.drawn = drawMerged(shownSurfaces(near), kept);
    if (farNode !== null) {
      const surfaces: Mesh[] = [];
      for (const n of meshNodes(farNode, true)) {
        surfaces.push(...surfacesOf(n));
      }
      person.far = { node: farNode, drawn: drawMerged(surfaces, kept + "|far"), lines: [] };
      this.showFar(person, person.farShown);
    }
    if (umbrellaNode !== null) {
      const surfaces: Mesh[] = [];
      for (const n of meshNodes(umbrellaNode, true)) {
        surfaces.push(...surfacesOf(n));
      }
      const open = umbrellaNode.visible;
      // The node stays in the scene; the meshes drawn for it are what is shown and hidden.
      person.umbrella = { node: umbrellaNode, drawn: drawMerged(surfaces, kept + "|umbrella"), lines: [] };
      this.showUmbrella(person, open);
    }
  }

  /** Every mesh drawn for `person`'s body: its near parts, its far body and its umbrella. */
  private static bodyOf(person: Person): Mesh[] {
    return [...person.drawn, ...(person.far?.drawn ?? []), ...(person.umbrella?.drawn ?? [])];
  }

  /**
   * Shows `person` by its far body (`far`) or by its near parts. A style
   * that draws more for a person (an ink line) shows and hides it here.
   */
  protected showFar(person: Person, far: boolean): void {
    person.farShown = far;
    for (const m of person.drawn) {
      m.visible = !far;
    }
    for (const m of person.far?.drawn ?? []) {
      m.visible = far;
    }
    // A faded body is drawn without its line; so is a far body behind a
    // far tram's glass, where the line is one nobody sees.
    const whole = person.shown >= 1;
    for (const m of person.lines) {
      m.visible = !far && whole;
    }
    for (const m of person.far?.lines ?? []) {
      m.visible = far && whole && person.aboard !== true;
    }
    // The umbrella is a near part: it gives way with them.
    for (const m of person.umbrella?.drawn ?? []) {
      m.visible = !far && person.umbrella?.node.userData.open === true;
    }
  }

  /** Opens or furls `person`'s umbrella. */
  private showUmbrella(person: Person, open: boolean): void {
    const umbrella = person.umbrella;
    if (umbrella === null) {
      return;
    }
    umbrella.node.userData.open = open;
    // The node is what the kit hides; the meshes drawn for it stand beside
    // or under it, so both are told.
    umbrella.node.visible = open;
    for (const m of umbrella.drawn) {
      m.visible = open && !person.farShown;
    }
  }

  /** Whether `id`'s umbrella is open (false without one). */
  umbrellaOpen(id: string): boolean {
    return this.people.get(id)?.umbrella?.node.userData.open === true;
  }

  /** Whether `id` is shown by its far body now (false for a kit without one). */
  farBodyShown(id: string): boolean {
    const person = this.people.get(id);
    return person !== undefined && person.far !== null && person.farShown;
  }

  /** The meshes drawn for `id`'s far body (none for a kit without one). */
  farBodyOf(id: string): Mesh[] {
    return this.people.get(id)?.far?.drawn ?? [];
  }

  /** Drops what the pack keeps about `id`. */
  protected override forget(id: string): void {
    this.people.delete(id);
    this.live.delete(id);
    this.owed.delete(id);
    this.seen.delete(id);
    this.stepOf.delete(id);
    this.onPerch.delete(id);
    this.labels.delete(id);
  }

  /**
   * Whether `node` is `top` or stands under it.
   */
  private static within(node: Object3D, top: Object3D | null): boolean {
    for (let n: Object3D | null = node; n !== null; n = n.parent) {
      if (n === top) {
        return true;
      }
    }
    return false;
  }

  /**
   * Draws every placement of the layout (CityGeometry.placements) in the
   * style's skin for its kind (style.json's `props`), where it stands and as
   * it faces, each tagged with its ID. Kinds skinned `tiled` (the planting,
   * by the hundred) are drawn a kit piece at a time as multimeshes: each
   * plant turned and sized a little by its ID, so no two rows repeat. So is
   * a meadow's grass (a skin's `meadow`), clump by clump over its lot.
   */
  private placements(m: Dict): void {
    const world = this.world as Group;
    const town = this.town as KitTown;
    this.perchSeats.clear();
    const tiled = new Map<string, { xforms: Matrix4[]; ids: string[]; kind: string }>();
    const meadows = new Map<string, { xforms: Matrix4[]; ids: string[] }>();
    for (const p of CityGeometry.placements(m)) {
      const id = p.id;
      const entry = this.resolve("props", p.kind);
      const at = new Vector3(p.pos.x, 0, p.pos.y);
      if ("meadow" in entry) {
        this.meadow(p, entry, meadows);
        continue;
      }
      if (entry.tiled === true) {
        const path = this.variant(entry, at);
        let set = tiled.get(path);
        if (set === undefined) {
          set = { xforms: [], ids: [], kind: p.kind };
          tiled.set(path, set);
        }
        const h = hashString(id);
        const turn = this.facingRotation(p.facing) + (h % 628) / 100.0;
        const size = 0.85 + (idiv(h, 11) % 35) / 100.0;
        let across = size;
        if (entry.fill !== undefined && entry.fill !== false) {
          across = this.plantedAcross(path, p.kind, size, entry.fill);
        }
        set.xforms.push(xform(scaled(rotY(turn), new Vector3(across, size, across)), at));
        set.ids.push(id);
        continue;
      }
      const node = this.placement(p, entry);
      world.add(node);
      this.tagPlacement(node, id);
      this.light(node, id);
      if (p.kind === "workstation") {
        this.addScreenTo(id, node, this.resolve("seats", String(entry.seat ?? "workstation")));
      }
    }
    for (const path of [...tiled.keys()].sort()) {
      const set = tiled.get(path) as { xforms: Matrix4[]; ids: string[] };
      this.plant(path, set.xforms, set.ids);
    }
    this.softChunks = [];
    for (const path of [...meadows.keys()].sort()) {
      const set = meadows.get(path) as { xforms: Matrix4[]; ids: string[] };
      const node = town.tiles(path, set.xforms, "Meadow", false, set.ids, true);
      world.add(node);
      const reach = this.reach(path) * MEADOW_SIZES.y;
      for (const n of chunksOf(node)) {
        this.tagPlacements(n, n.userData.placementIds ?? []);
        n.userData.rangeEnd = MEADOW_RANGE_M;
        n.userData.rangeEndMargin = 4.0;
        this.ranged.push(n);
        this.softChunks.push({ multimesh: n, reach });
      }
    }
  }

  /**
   * Plants sized soft ground `p` (a meadow) with its skin's `meadow` clumps
   * (kit pieces [grass, flowers]) into `into` (path -> {xforms, ids}): a
   * clump every `spacing` metres across its lot, each nudged, turned and
   * sized by a hash of where it is, and flowering by the same hash, every
   * one kept wholly inside the lot (its bounds' reach from its root, as
   * grown, whichever way it turns), where people walk through it and it
   * sways. The clumps are counted over the whole lot but planted over it
   * less the largest clump's reach, so the rows along its edges stand as
   * far apart as the rest rather than piling up where they were pushed back
   * inside.
   */
  private meadow(p: CityGeometry.Placement, entry: Dict, into: Map<string, { xforms: Matrix4[]; ids: string[] }>): void {
    const pieces: string[] = entry.meadow;
    const lot = CityGeometry.lot(p);
    const spacing = Number(entry.spacing ?? MEADOW_SPACING);
    const share = Math.trunc(entry.flowers ?? MEADOW_FLOWERS);
    const nx = Math.max(1, Math.floor(lot.w / spacing));
    const nz = Math.max(1, Math.floor(lot.h / spacing));
    let margin = 0;
    for (const piece of pieces) {
      margin = Math.max(margin, this.reach(String(piece)) * MEADOW_SIZES.y);
    }
    const inner = new Rect2(lot.x + margin, lot.y + margin, Math.max(lot.w - margin * 2, 0), Math.max(lot.h - margin * 2, 0));
    const step = new Vec2(inner.w / nx, inner.h / nz);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const h = hashString(`${p.id}:${i}:${j}`);
        const path = String(pieces[pieces.length > 1 && h % 100 < share ? 1 : 0]);
        const size = MEADOW_SIZES.x + (idiv(h, 100) % 36) / 100.0;
        // Nudged less than half a step: it stays inside the inset.
        const nudge = new Vec2((((idiv(h, 3600) % 21) - 10.0) / 10.0) * step.x * 0.3, (((idiv(h, 75600) % 21) - 10.0) / 10.0) * step.y * 0.3);
        const at = new Vec2(inner.x + step.x * (i + 0.5) + nudge.x, inner.y + step.y * (j + 0.5) + nudge.y);
        const turn = (idiv(h, 1587600) % 628) / 100.0;
        let set = into.get(path);
        if (set === undefined) {
          set = { xforms: [], ids: [] };
          into.set(path, set);
        }
        set.xforms.push(xform(scaled(rotY(turn), new Vector3(size, size, size)), new Vector3(at.x, 0, at.y)));
        set.ids.push(p.id);
      }
    }
  }

  /**
   * How far kit piece `path`'s bounds reach from its origin across the
   * ground: a copy turned any way stays within that of its root.
   */
  private reach(path: string): number {
    const box = meshAabb((this.town as KitTown).meshOf(path));
    if (box.isEmpty()) {
      return 0;
    }
    const x = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
    const z = Math.max(Math.abs(box.min.z), Math.abs(box.max.z));
    return Math.hypot(x, z);
  }

  /**
   * How much planted piece `path` of `kind` is widened, grown to `size`: to
   * its footprint's disc, where people walk, when that is its footprint (a
   * style's `fill`: "trunk" for a tree, whose leaves are left out, or true
   * for a bush), so a trunk or a bush is as wide as the ground it takes
   * whatever height it grows to; else as it grows.
   */
  private plantedAcross(path: string, kind: string, size: number, fill: unknown): number {
    const shapes: Dict[] = kinds()[kind]?.footprint ?? [];
    const reach = (this.town as KitTown).bandReach(path, String(fill) === "trunk");
    if (shapes.length !== 1 || !("r" in shapes[0]) || reach < 1e-3) {
      return size;
    }
    return Number(shapes[0].r) / 100.0 / reach;
  }

  /**
   * One placement's node, in world space: a block's lot of buildings, a
   * catenary pole, a run of modules along its footprint (a skin that `fit`s
   * one), a seat's furniture, or its kit piece (with a seat at each sit
   * anchor for a skin's `perch`).
   */
  private placement(p: CityGeometry.Placement, entry: Dict): Object3D {
    const town = this.town as KitTown;
    const at = new Vector3(p.pos.x, 0, p.pos.y);
    const facing = p.facing;
    if ("block" in entry) {
      const lot = CityGeometry.lot(p);
      return town.block(lot, String(entry.block), `${Math.trunc(lot.x)},${Math.trunc(lot.y)}`, this.heart(), CityGeometry.nearestStreet(this.manifest, lot.center()));
    }
    if ("pole" in entry) {
      return this.pole(new Vec2(at.x, at.z), entry);
    }
    if ("fit" in entry) {
      const rects = CityGeometry.footprintRects(kinds()[p.kind] ?? {}, p);
      if (rects.length > 0) {
        const run = new Group();
        run.name = capitalised(p.kind);
        let ob = rects[0];
        if (facing % 90 === 0 && this.walkableGrid().cols > 0) {
          ob = CityGeometry.drawnRect(this.walkableGrid(), ob);
        }
        this.fitProp(run, String(entry.scene ?? ""), ob, entry.fit, this.facingRotation(facing));
        return run;
      }
    }
    const path = "seat" in entry ? String(this.resolve("seats", String(entry.seat)).scene ?? "") : this.variant(entry, at);
    const piece = this.warnDrawnElsewhere(p.id, p.kind, entry) ? this.placeholder() : this.scene(path);
    piece.position.copy(at);
    piece.rotation.y = this.facingRotation(facing + Number(entry.turn ?? 0));
    if (entry.fill !== undefined && entry.fill !== false) {
      this.fillFootprint(piece, path, p, Number(entry.turn ?? 0));
    }
    town.collect(piece);
    if ("perch" in entry) {
      return this.perch(p, piece, String(entry.perch));
    }
    return piece;
  }

  /**
   * A perch (placement `p`, its body drawn as `body`) with a seat, kit
   * piece `seat`, at each of its kind's sit anchors, turned the way its
   * sitter faces. A perch's sit anchors lie just outside its body, and a
   * sitter's hips rest over the anchor, so each seat reaches from there back
   * into the body: it stands in the square round the sitter that the
   * collision audit leaves to a seat's own furniture.
   */
  private perch(p: CityGeometry.Placement, body: Object3D, seat: string): Object3D {
    const node = new Group();
    node.name = capitalised(p.kind);
    node.add(body);
    const kind: Dict = kinds()[p.kind] ?? {};
    const turn = new Xform2(degToRad(p.facing), p.pos);
    const anchors: Dict[] = kind.anchors ?? [];
    const seats = new Map<number, Object3D>();
    for (let index = 0; index < anchors.length; index++) {
      const a = anchors[index];
      if (a.type !== "sit") {
        continue;
      }
      const place = turn.apply(new Vec2(a.at.x / 100, a.at.z / 100));
      const piece = this.scene(seat);
      piece.position.set(place.x, 0, place.y);
      piece.rotation.y = this.facingRotation(p.facing + Number(a.facing ?? 0));
      node.add(piece);
      (this.town as KitTown).collect(piece);
      seats.set(index, piece);
    }
    this.perchSeats.set(p.id, seats);
    return node;
  }

  /**
   * The seat occupant `id` is drawn on, when its view says it sits on a
   * perch (its `using` a sit at one of a placement's sit anchors); else
   * null. The core keeps a perch's sitter at the middle of the anchor's
   * 25 cm cell, up to 15 cm from the anchor, while its seat stands at the
   * anchor itself, so the body is drawn on the seat instead.
   */
  private perched(id: string): Object3D | null {
    const using = this.views.get(id)?.using;
    if (using === null || typeof using !== "object" || using.capability !== "sit") {
      return null;
    }
    return this.perchSeats.get(String(using.target ?? ""))?.get(Math.trunc(using.anchor ?? -1)) ?? null;
  }

  // ---- Plants that sway ----

  /**
   * The meadows' clumps, which sway: each chunk, with how far its clumps
   * reach across the ground (see SoftContacts.bind).
   */
  override softInstances(): { multimesh: Object3D; reach: number }[] {
    return this.softChunks.filter((c) => c.multimesh.parent !== null);
  }

  override drawnGround(id: string): Vec2 | null {
    const n = this.nodes.get(id);
    return n === undefined ? null : new Vec2(n.position.x, n.position.z);
  }

  /**
   * The ground point the orbit camera looks at, the middle of the view (the
   * camera itself stands back from it, 17 m in the street view and farther
   * above).
   */
  override swayCentre(): Vec2 | null {
    if (this.fpv !== null) {
      return new Vec2(this.fpv.position.x, this.fpv.position.z);
    }
    return this.rig !== null ? new Vec2(this.rig.position.x, this.rig.position.z) : null;
  }

  /**
   * Every soft chunk draws its clumps through the sway shader (see
   * KitTown.tiles and styles/shaders/sway.ts), with the style's `sway`
   * block: how stiff its plants are (`stiffness`, 1 by default) and the
   * colour a bent blade shows (`tint`, none by default).
   */
  private swayMaterials(): void {
    const block: Dict = this.style.sway ?? {};
    sway.citySwayStiffness.value = Number(block.stiffness ?? 1.0);
    if ("tint" in block) {
      sway.citySwayTint.value.copy(colour(colourHtml(String(block.tint))));
      sway.citySwayTintShare.value = 1;
    } else {
      sway.citySwayTintShare.value = 0;
    }
  }

  // ---- Displays' surfaces ----

  /**
   * Draws a display's text as a Label3D on its display anchor: at the top
   * of the surface, facing the way the surface faces (the anchor's facing,
   * its outward normal), wrapped to its width, in the style's
   * `surfaces.near` colour over the overlay's body face. Where the style's
   * piece carries a `display` node (the middle of its drawn face, its -Z
   * the face's outward normal, its scale the face's size), the text mounts
   * there instead, so it lies on the face the style draws, wherever the
   * piece was fitted, within that face and the anchor's size both. The
   * text's top is 5% of the face below its top edge, and showSurface keeps
   * the text within the 90% below that (`textHeight`, metres).
   */
  override makeSurface(surface: Dict): Object3D | null {
    const near = this.resolve("surfaces", "near");
    const label = new Label3D();
    label.name = "Surface_" + String(surface.id).replaceAll(":", "_");
    label.userData.placementId = surface.id;
    if (this.surfaceFont === null) {
      const ui = UiTheme.fromStyle(this.style);
      this.surfaceFont = { family: ui.bodyFont, weight: ui.bodyWeight };
    }
    label.font = this.surfaceFont.family;
    label.fontWeight = this.surfaceFont.weight;
    label.modulate = String(near.colour ?? "#FFFFFF");
    label.outlineModulate = "rgba(0, 0, 0, 0.8)";
    label.outlineSize = 8;
    label.pixelSize = SURFACE_PIXEL_M;
    const size: Dict = surface.size;
    let width = Number(size.w) / 100.0;
    let height = Number(size.d) / 100.0;
    let facing = degToRad(Number(surface.facing));
    const at = (surface.pos as Vec2).div(100.0);
    let middle = new Vector3(at.x, Number(surface.height) / 100.0 + height / 2.0, at.y);
    const drawn = this.displayFace(String(surface.id));
    if (drawn !== null) {
      const bx = new Vector3();
      const by = new Vector3();
      const bz = new Vector3();
      drawn.extractBasis(bx, by, bz);
      const out = bz.clone().negate();
      facing = Math.atan2(out.x, -out.z);
      middle = new Vector3().setFromMatrixPosition(drawn);
      width = Math.min(width, bx.length());
      height = Math.min(height, by.length());
    }
    label.width = (width * 0.9) / SURFACE_PIXEL_M;
    label.userData.textHeight = height * 0.9;
    const mount = middle.clone().addScaledVector(new Vector3(0, 1, 0), height * 0.45);
    const normal = new Vector3(Math.sin(facing), 0.0, -Math.cos(facing));
    label.position.copy(mount.addScaledVector(normal, SURFACE_LIFT_M));
    // A Label3D reads from its +Z side: turned to face the normal.
    label.rotation.y = Math.PI - facing;
    (this.world as Group).add(label);
    this.surfaceFontsWatched();
    return label;
  }

  /** Where placement `id`'s piece draws its display's face (its `display` node), in world space; null when it draws none. */
  displayFace(id: string): Matrix4 | null {
    const node = this.placementNodes.get(id);
    if (node === undefined || node instanceof InstancedMesh) {
      return null;
    }
    const face = findChild(node, "display");
    if (face === null) {
      return null;
    }
    return toWorld(face);
  }

  /** The display's face, read once for all of its surfaces: the style's body face, as CSS. */
  private surfaceFont: { family: string; weight: number } | null = null;
  /** Whether the page's fonts are watched for the body face coming in. */
  private fontsWatched = false;

  /**
   * The face loads after the pack may have drawn and fitted its surfaces
   * in a stand-in: once a face comes in, each surface is fitted and drawn
   * again. (Godot has its fonts at once.)
   */
  private surfaceFontsWatched(): void {
    if (this.fontsWatched || typeof document === "undefined" || document.fonts === undefined) {
      return;
    }
    this.fontsWatched = true;
    document.fonts.addEventListener("loadingdone", () => {
      for (const [id, s] of this.surfaces) {
        if (s.level !== "" && s.node instanceof Label3D) {
          this.showSurface(id, String(s.level), true);
        }
      }
    });
  }

  /**
   * Shows surface `id`'s text at `level`, as large as it is drawn at that
   * level when it fits its face (makeSurface's `textHeight`), else shrunk to
   * fit, down to SURFACE_MIN_FONT_PX; text still too tall drops its last
   * headlines, one at a time. "Sample" and the title stay.
   */
  override showSurface(id: string, level: string, again = false): void {
    const label = this.surfaces.get(id)?.node;
    if (!(label instanceof Label3D)) {
      return;
    }
    const near = this.resolve("surfaces", "near");
    const scale = Math.max(1, Math.trunc(Number(near.font_scale ?? 1)));
    const largest = SURFACE_FONT_PX * scale * (level === Surfaces.FAR ? SURFACE_FAR_SCALE : 1);
    const least = SURFACE_MIN_FONT_PX * scale;
    const room = Number(label.userData.textHeight ?? Infinity) / SURFACE_PIXEL_M;
    let lines = Math.trunc(Number(near.max_lines ?? 3));
    for (;;) {
      const text = this.surfaceText(id, lines);
      let fontSize = largest;
      while (fontSize > least && Pack3D.textSize(label, text, fontSize).y > room) {
        fontSize -= 1;
      }
      if (lines <= 0 || Pack3D.textSize(label, text, fontSize).y <= room) {
        label.fontSize = fontSize;
        if (again) {
          label.forget();
        }
        label.text = text;
        return;
      }
      lines -= 1;
    }
  }

  /** The size, in `label`'s pixels, of `text` at `fontSize` as the label wraps it. */
  static textSize(label: Label3D, text: string, fontSize: number): Vec2 {
    return label.textSize(text, fontSize);
  }

  /**
   * Stretches `piece` (kit piece `path`, turned `turn` degrees within its
   * kind's frame, a right angle, for placement `p`) so its walking-band
   * slice fills what the grid blocks for its footprint exactly (drawnRect)
   * and `also` (a rectangle in the kind's frame, metres, such as a seat's
   * protected square): nothing walkable comes within the body clearance of
   * it, and nothing blocked stands clear of it (a style's `fill`).
   */
  private fillFootprint(piece: Object3D, path: string, p: { kind: string; pos: Vec2; facing: number }, turn: number, also: Rect2 = new Rect2()): void {
    let box = (this.town as KitTown).bandBox(path);
    let fp = this.drawnLocal(p);
    if (also.hasArea()) {
      fp = fp.hasArea() ? fp.merge(also) : also;
    }
    if ((fp.w === 0 && fp.h === 0) || box.w < 1e-3 || box.h < 1e-3) {
      return;
    }
    const quarter = idiv(posmod(roundi(turn), 360), 90);
    // The slice in the kind's frame, turned as the piece turns in it (a
    // quarter turn swaps its sides).
    box = new Xform2(degToRad(90.0 * quarter), new Vec2()).rect(box);
    const sx = fp.w / box.w;
    const sy = fp.h / box.h;
    const off = new Vec2(fp.center().x - box.center().x * sx, fp.center().y - box.center().y * sy);
    if (quarter % 2 === 1) {
      piece.scale.set(sy, 1.0, sx);
    } else {
      piece.scale.set(sx, 1.0, sy);
    }
    piece.position.add(new Vector3(off.x, 0, off.y).applyMatrix4(rotY(this.facingRotation(p.facing))));
  }

  /**
   * What placement `p`'s footprint's bounds become when drawn to the grid's
   * cells (CityGeometry.drawnRect), in its kind's frame (metres); its
   * bounds as they are when it is not turned by a right angle, and an empty
   * rectangle for a kind with no footprint.
   */
  private drawnLocal(p: { kind: string; pos: Vec2; facing: number }): Rect2 {
    const kind: Dict = kinds()[p.kind] ?? {};
    let local = new Rect2();
    let first = true;
    for (const sh of kind.footprint ?? []) {
      const radius = Number(sh.r ?? 0);
      const r = new Rect2(sh.x - radius, sh.z - radius, sh.w ?? 2.0 * radius, sh.d ?? 2.0 * radius);
      local = first ? r : local.merge(r);
      first = false;
    }
    if (first) {
      return new Rect2();
    }
    local = new Rect2(local.x / 100, local.y / 100, local.w / 100, local.h / 100);
    if (p.facing % 90 !== 0 || this.walkableGrid().cols === 0) {
      return local;
    }
    const turn = new Xform2(degToRad(p.facing), p.pos);
    return turn.rectInverse(CityGeometry.drawnRect(this.walkableGrid(), turn.rect(local)));
  }

  /**
   * Lights placement `id` when its kit piece has a `light` part (a lamp
   * post): a warm lamp there, lit from dusk.
   */
  private light(node: Object3D, id: string): void {
    if (findChild(node, "light") === null) {
      return;
    }
    this.addLamp(KitTown.lightPoint(node), 8.0, { r: 1.0, g: 0.85, b: 0.55 }, id, "placement");
  }

  /** One of Godot's OmniLight3Ds, as a lamp in the grid (see core/lit.ts). */
  protected addLamp(at: Vector3, range: number, c: Rgb, of: string, kind: Lamp["kind"] = "room"): number {
    const index = (this.lampGrid as LampGrid).add(at, range, colour(c));
    if (index >= 0) {
      this.lamps.push({ index, of, kind, scale: 1, at: at.clone(), range, fadeBegin: 0, fade: 1 });
    }
    return index;
  }

  /**
   * A catenary pole: a mast of the style's `height` (6 m unless it says) in
   * its palette colour `pole` (round, or square where the style's kit is),
   * and an arm at the top reaching `arm` metres (2 unless it says) out over
   * the nearest track, where the tram line's wire runs.
   */
  private pole(at: Vec2, entry: Dict): Object3D {
    const bt = new MeshBatch();
    const c = this.style.palette?.[String(entry.pole)] ?? String(entry.pole);
    const m = material(this.rgb(String(c)), 0.6);
    const height = Number(entry.height ?? 6.0);
    if (entry.square === true) {
      bt.box(new Vector3(0.2, height, 0.2), new Matrix4().makeTranslation(at.x, height / 2.0, at.y), m);
    } else {
      bt.cylinder(0.12, height, new Vector3(at.x, 0, at.y), m, 8);
    }
    const toward = CityGeometry.towardTrack(this.manifest, at.mul(100.0));
    if (!toward.isZero()) {
      const arm = Number(entry.arm ?? 2.0);
      const mid = at.add(toward.mul(arm / 2.0));
      const basis = basisOf(new Vector3(toward.x, 0, toward.y), new Vector3(0, 1, 0), new Vector3(-toward.y, 0, toward.x));
      bt.box(new Vector3(arm, 0.1, 0.1), xform(basis, new Vector3(mid.x, height - 0.2, mid.y)), m);
    }
    return bt.build("CatenaryPole");
  }

  /**
   * Plants `xforms` of kit piece `path` as one multimesh (or its chunks),
   * each instance tagged with its placement from `ids`; a piece with a far
   * version (`<piece>_far`: its crown as solid lobes, no leaf cards) swaps to
   * it beyond FAR_TREE_M.
   */
  private plant(path: string, xforms: Matrix4[], ids: string[]): void {
    const town = this.town as KitTown;
    const node = town.tiles(path, xforms, "Planting", true, ids);
    (this.world as Group).add(node);
    this.planted.set(path, node);
    const farPath = path.replace(/\.([^./]+)$/, "_far.$1");
    let farNode: Object3D | null = null;
    if (farPath !== path && this.assets?.has(this.asset(farPath)) === true) {
      farNode = town.tiles(farPath, xforms, "Planting", false, ids);
      (this.world as Group).add(farNode);
    }
    for (const n of chunksOf(node)) {
      this.planting.push(n);
      this.tagPlacements(n, n.userData.placementIds ?? []);
      if (farNode !== null) {
        n.userData.rangeEnd = FAR_TREE_M;
        n.userData.rangeEndMargin = 4.0;
        this.ranged.push(n);
      }
    }
    if (farNode !== null) {
      const piece = (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "");
      for (const n of chunksOf(farNode)) {
        n.userData.farOf = piece;
        n.userData.rangeBegin = FAR_TREE_M;
        n.userData.rangeBeginMargin = 4.0;
        this.farPlanting.push(n);
        this.ranged.push(n);
      }
    }
  }

  /** The planting's far versions' multimeshes (each `userData.farOf` the piece it stands for). */
  farPlantingChunks(): Object3D[] {
    return [...this.farPlanting];
  }

  /**
   * Casts shadows only from the planting chunks within the style's
   * "plant_shadow_m" of `eye` (a ground point): far trees' shadows cannot be
   * seen, and each costs its share of the shadow pass.
   */
  updatePlantShadows(eye: Vector3): void {
    const reach = Number(this.style.plant_shadow_m ?? 0.0);
    if (reach <= 0 || this.world === null) {
      return;
    }
    for (const n of this.planting) {
      const c = n.userData.centre as Vector3;
      const near = Math.hypot(c.x - eye.x, c.z - eye.z) <= reach;
      for (const mesh of n.children) {
        mesh.castShadow = near;
      }
      n.userData.castShadow = near;
    }
  }

  /** The river surface's height: the town's, or the kit default. */
  protected waterY(): number {
    return this.town !== null ? this.town.waterY : -0.55;
  }

  /**
   * A few of the style's `boat` moored along the river, bobbing: scatter of
   * the pack's own, so only where no one walks (see placeDecor).
   */
  private makeBoats(m: Dict): void {
    const boatPath = this.style.boat;
    if (boatPath === undefined || boatPath === null) {
      return;
    }
    const world = this.world as Group;
    for (const item of m.scenery ?? []) {
      if (item.kind !== "water") {
        continue;
      }
      const r = CityGeometry.rectM(item.rect);
      // Moorings keep clear of the bridges that cross the river.
      const crossings: [number, number][] = [];
      for (const sc of m.scenery ?? []) {
        if (sc.kind === "bridge") {
          const ends = CityGeometry.sceneryPoints(sc);
          crossings.push([(ends[0].y + ends[1].y) / 2.0, Number(sc.width ?? 400) / 200.0 + 5.0]);
        }
      }
      for (let k = 0; k < 5; k++) {
        const boat = unbatched(this.scene(String(boatPath)));
        const h = hashString(`boat${k}`);
        let z = r.y + (r.h * (k + 0.5)) / 5.0;
        for (const c of crossings) {
          if (Math.abs(z - c[0]) < c[1]) {
            z = c[0] + c[1] * (z >= c[0] ? 1.0 : -1.0);
          }
        }
        boat.position.set(r.x + r.w * (0.25 + (h % 50) / 100.0), this.waterY(), z);
        boat.rotation.y = Math.PI * (h % 2) + (h % 30) / 100.0 - 0.15;
        const hull = boundsOf(boat);
        if (!this.placeDecor(boat, new Rect2(hull.min.x, hull.min.z, hull.max.x - hull.min.x, hull.max.z - hull.min.z))) {
          continue;
        }
        boat.userData.scenery = "boat";
        // It bobs: drawn on its own, as one mesh a kind of surface.
        drawMerged(Pack3D.surfacesUnder(boat), String(boatPath));
        world.add(boat);
        this.boats.push(boat);
      }
    }
  }

  /** Every surface of every mesh node under `node`. */
  protected static surfacesUnder(node: Object3D): Mesh[] {
    const out: Mesh[] = [];
    for (const n of meshNodes(node, true)) {
      out.push(...surfacesOf(n));
    }
    return out;
  }

  /** The style's `clouds` drifting slowly east over the district. */
  private makeClouds(box: Rect2): void {
    this.skyBox = box;
    const kindsOfCloud: string[] = this.style.clouds ?? [];
    if (kindsOfCloud.length === 0) {
      return;
    }
    const rng = new RandomNumberGenerator(11);
    for (let k = 0; k < 12; k++) {
      const path = String(kindsOfCloud[k % kindsOfCloud.length]);
      const cloud = unbatched(this.scene(path));
      const x = rng.randfRange(box.x, box.endX);
      const y = rng.randfRange(48.0, 72.0);
      const z = rng.randfRange(box.y, box.endY);
      cloud.position.set(x, y, z);
      cloud.rotation.y = rng.randfRange(-0.4, 0.4);
      cloud.scale.setScalar(rng.randfRange(2.2, 3.6));
      // A cloud casts no shadow, and drifts: drawn on its own.
      drawMerged(Pack3D.surfacesUnder(cloud), path, false);
      (this.world as Group).add(cloud);
      this.clouds.push(cloud);
    }
  }

  /**
   * The pack's light and air (Godot's WorldEnvironment and sun): the values
   * every 3D pack starts from. A pack with a look of its own tunes `env`
   * and `sunLook` after this, and draws through a Viewport (`screen`).
   */
  protected environment(): void {
    const world = this.world as Group;
    // Godot's environment: ACES at a white of 6 and an exposure of 0.95,
    // contrast 1.05 and saturation 1.12, written into the materials for a
    // pack drawn straight to the page. Its ambient occlusion is not drawn,
    // nor, without a look of its own, its glow (see the file's comment).
    this.env = new Environment();
    this.sunLook = new SunLook();
    installLook(6.0, 1.05, 1.12);
    this.exposure = 0.95;
    this.sky = new Sky();
    this.sky.setSun(20.0, 0.12);
    world.add(this.sky);
    this.ambient = new AmbientLight(0xffffff, 0);
    world.add(this.ambient);
    // Aerial haze, so the towers and the far bank sit back.
    haze.cityFogRange.value.set(60.0, 320.0, 0.35);
    const sun = new DirectionalLight(0xffffff, 1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 1.4;
    // A body hidden in first person still casts its shadow (StylePack.fpvBody).
    sun.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
    unbatched(sun);
    world.add(sun);
    world.add(sun.target);
    this.sun = sun;
    this.lampGrid = new LampGrid();
    this.setTimeOfDay(720);
  }

  /**
   * Hands what the look set on the sun to the light and the sky: the
   * shadow's blur (none where the style asks for hard shadows) and the
   * sun's disc.
   */
  protected applySunLook(): void {
    if (this.sun !== null) {
      this.sun.shadow.radius = String(this.style.shadow_filter ?? "") === "hard" ? 0.0 : this.sunLook.shadow_blur;
    }
    this.sky?.setSunSize(this.sunLook.light_angular_distance);
    this.exposure = this.env.tonemap_exposure;
  }

  /**
   * The sun's shadow quality a style asks for: "shadow_atlas" (the shadow
   * map's size), "shadow_filter" (hard, very_low, low, medium),
   * "shadow_splits" (1 or 2) and "shadow_distance" (metres). Low quality
   * (`qualityLow`) halves the atlas and the shadows' reach. Here the
   * shadows are one map fitted to the view (fitShadow), which takes the
   * atlas's size; the splits and the reach are kept as asked, for what
   * reads them.
   */
  private shadowQuality(): void {
    let atlas = Math.trunc(this.style.shadow_atlas ?? 4096);
    if (this.qualityLow) {
      atlas = Math.trunc(atlas / 2);
    }
    const filters: Record<string, number> = { hard: 0, very_low: 1, low: 2, medium: 3 };
    this.shadows = { atlas, filter: filters[String(this.style.shadow_filter ?? "")] ?? 2 };
    if (this.fullReach < 0.0) {
      this.fullReach = this.sunLook.directional_shadow_max_distance;
    }
    const splits = Math.trunc(this.style.shadow_splits ?? 0);
    if (splits === 1) {
      this.sunLook.directional_shadow_mode = SHADOW_ORTHOGONAL;
    } else if (splits === 2) {
      this.sunLook.directional_shadow_mode = SHADOW_PARALLEL_2_SPLITS;
    }
    this.sunLook.directional_shadow_max_distance = this.shadowReach();
    // Ambient occlusion and screen-space reflections as the style's look
    // set them (a style may say "ssao" itself), and off at Low quality.
    // Neither is drawn here; the flags are kept as Godot keeps them.
    if (this.fullEffects === null) {
      this.fullEffects = { ssao: Boolean(this.style.ssao ?? this.env.ssao_enabled), ssr: this.env.ssr_enabled };
    }
    this.env.ssao_enabled = this.fullEffects.ssao && !this.qualityLow;
    this.env.ssr_enabled = this.fullEffects.ssr && !this.qualityLow;
    this.applySunLook();
  }

  /**
   * How far the sun's shadows reach, in metres: the style's
   * "shadow_distance", or its look's own reach, halved at Low quality.
   */
  shadowReach(): number {
    const reach = Number(this.style.shadow_distance ?? (this.fullReach >= 0.0 ? this.fullReach : 0.0));
    return this.qualityLow ? reach / 2.0 : reach;
  }

  /** The shadow map's size and filter as this style set them. */
  shadowSettings(): { atlas: number; filter: number } {
    return this.shadows;
  }

  /**
   * Whether the style smooths its edges with FXAA as well as MSAA; Low
   * quality then drops MSAA altogether.
   */
  usesFxaa(): boolean {
    return false;
  }

  /**
   * The viewport MSAA a style asks for ("msaa": 2 or 4; 4 by default). At
   * Low quality it is 2x, or none where the style asks for none ("msaa": 0)
   * or also uses FXAA.
   */
  msaaLevel(): number {
    const asked = Math.trunc(this.style.msaa ?? 4);
    if (this.qualityLow) {
      return asked === 0 || this.usesFxaa() ? MSAA_DISABLED : MSAA_2X;
    }
    return asked === 2 ? MSAA_2X : MSAA_4X;
  }

  /** The day's colours at minute `m`, blended between the style's keys. */
  private keyAt(m: number): Record<string, Rgb | number> | null {
    const keys: Dict[] = this.style.day_night?.keys ?? [];
    if (keys.length < 2) {
      return null;
    }
    for (let k = 1; k < keys.length; k++) {
      const a = keys[k - 1];
      const b = keys[k];
      if (m <= Number(b.m)) {
        const t = inverseLerp(Number(a.m), Number(b.m), m);
        const out: Record<string, Rgb | number> = {};
        for (const f of Object.keys(a)) {
          if (f === "m") {
            continue;
          }
          if (typeof a[f] === "string") {
            out[f] = colourLerp(this.rgb(a[f]), this.rgb(b[f]), t);
          } else {
            out[f] = lerpf(Number(a[f]), Number(b[f]), t);
          }
        }
        return out;
      }
    }
    return null;
  }

  private room(r: Dict, rooms: readonly Dict[]): void {
    const world = this.world as Group;
    const town = this.town as KitTown;
    const entry = this.resolve("rooms", String(r.template ?? ""));
    const rect: Dict = r.rect;
    const x0 = rect.x / 100.0;
    const z0 = rect.z / 100.0;
    const w = rect.w / 100.0;
    const d = rect.d / 100.0;
    const area = new Rect2(x0, z0, w, d);
    const floor = String(entry.floor ?? "#D9CBB0");
    if (entry.paving === true) {
      this.paving(area);
    } else if (entry.lawn === true) {
      const lawn = this.style.lawn;
      if (lawn !== null && typeof lawn === "object") {
        this.lay(area, String(lawn.tile), Number(lawn.size ?? 2.0), -0.02);
      } else {
        this.box(new Vector3(w, 0.1, d), new Vector3(x0 + w / 2, -0.07, z0 + d / 2), this.rgb(String(this.style.palette?.grass ?? "#6FA24A")), world);
      }
      this.paths(r, area);
    } else if (floor.endsWith(".glb")) {
      this.lay(area, floor, FLOOR_TILE, 0.0);
    } else {
      const floorColour = entry.placeholder === true ? { r: 1, g: 0, b: 1 } : this.rgb(floor);
      // Indoor floors are timber boards unless the style lays them plain.
      const boards = entry.outdoor !== true && this.style.floorboards !== false;
      // Under boards the floor is their dark gaps; plain, it is the floor,
      // its top at ground level, clear of the lawn below (at -0.02).
      const floorBox = this.box(
        new Vector3(w, 0.1, d),
        new Vector3(x0 + w / 2, boards ? -0.07 : -0.05, z0 + d / 2),
        boards ? colourDarkened(floorColour, 0.25) : floorColour,
        world,
      );
      floorBox.name = "Floor_" + String(r.id).replaceAll(":", "_");
      if (boards) {
        this.planks(area, floorColour);
      }
    }
    if (entry.outdoor !== true) {
      this.wallsOf(r, rooms);
      // Interiors glow at night, as lit windows would.
      this.addLamp(new Vector3(x0 + w / 2, 2.2, z0 + d / 2), Math.max(w, d) * 0.8, { r: 1.0, g: 0.82, b: 0.55 }, String(r.id));
    }
    for (const s of r.seats ?? []) {
      const seatKind = String(s.kind ?? "desk");
      const seatEntry = this.resolve("seats", seatKind);
      const seat = this.scene(String(seatEntry.scene ?? ""));
      const facing = Number(s.facing ?? 0);
      seat.position.copy(Pack3D.m(s.pos));
      seat.rotation.y = this.facingRotation(facing + Number(seatEntry.turn ?? 0));
      const placed = { kind: seatKind, pos: CityGeometry.ptM(s.pos), facing };
      const fills = seatEntry.fill !== undefined && seatEntry.fill !== false;
      if (fills && !("desk" in seatEntry)) {
        // The seat stands whole, fitted to its footprint: a bench or a
        // café chair is measured round its sitter, so it keeps its own
        // size; a desk's footprint is its top ahead, so its chair
        // stands in the square round the sitter.
        const around = this.drawnLocal(placed);
        const square = around.hasPoint(new Vec2()) ? new Rect2() : SEAT_SQUARE;
        this.fillFootprint(seat, String(seatEntry.scene ?? ""), placed, Number(seatEntry.turn ?? 0), square);
      }
      world.add(seat);
      town.collect(seat);
      // A seat is a placement of its furniture (its kind), so it is
      // tagged as one, under the seat's own ID.
      this.tagPlacement(seat, String(s.id));
      if (seatKind === "workstation") {
        this.addScreenTo(String(s.id), seat, seatEntry);
      }
      if ("desk" in seatEntry) {
        // A seat drawn as separate pieces: a desk ahead, a terminal on it.
        const ahead = new Vector3(Math.sin(degToRad(facing)), 0, -Math.cos(degToRad(facing))).multiplyScalar(0.65);
        const desk = this.scene(String(seatEntry.desk));
        desk.position.copy(seat.position).add(ahead);
        desk.rotation.y = this.facingRotation(facing);
        if (fills) {
          // The desk fills the seat's footprint; its chair stands as
          // it is in the square round the sitter.
          desk.position.copy(seat.position);
          this.fillFootprint(desk, String(seatEntry.desk), placed, 0.0);
        }
        desk.userData.placementId = String(s.id);
        world.add(desk);
        const terminal = this.scene(String(seatEntry.terminal ?? ""));
        const mount = findChild(desk, "terminal_mount");
        if (mount !== null) {
          mount.add(terminal);
          // A stretched desk carries its terminal at its own size.
          terminal.scale.set(1 / desk.scale.x, 1 / desk.scale.y, 1 / desk.scale.z);
        } else {
          terminal.position.copy(desk.position).add(new Vector3(0, 0.74, 0));
          terminal.rotation.y = desk.rotation.y;
          terminal.userData.placementId = String(s.id);
          world.add(terminal);
        }
      }
    }
  }

  // ---- Workstation screens ----

  /**
   * Gives workstation `id` (its piece `piece`, skinned `entry`) its screen:
   * the kit's `screen` drawn in the style's idle colour (`screen.idle`), and
   * a face on its `display` node, the drawn face's size, that shows the glow
   * (`screen.glow`). A piece without both is left as drawn.
   */
  private addScreenTo(id: string, piece: Object3D, entry: Dict): void {
    const screen = findChild(piece, "screen");
    const display = findChild(piece, "display");
    if (screen === null || !isMeshNode(screen) || display === null) {
      return;
    }
    const look: Dict = entry.screen ?? {};
    if (this.screenIdle === null) {
      this.screenIdle = lit(new MeshStandardMaterial({ color: colour(this.rgb(String(look.idle ?? "#10161D"))), roughness: 0.2 }));
      this.screenIdle.name = "screen_idle";
      // Drawn as the kit draws its own.
      const kit = surfacesOf(screen)[0]?.material as MeshStandardMaterial | undefined;
      if (kit !== undefined) {
        this.screenIdle.side = kit.side;
      }
      // The pack's own: never folded in with the kit's plain colours.
      this.screenIdle.userData.special = true;
    }
    for (const s of surfacesOf(screen)) {
      s.material = this.screenIdle;
    }
    if (this.screenGlow === null) {
      const glow = colour(this.rgb(String(look.glow ?? "#8FE8F0")));
      this.screenGlow = lit(new MeshStandardMaterial({ color: glow, emissive: glow, emissiveIntensity: SCREEN_GLOW_ENERGY }));
      this.screenGlow.name = "screen_glow";
      this.screenGlow.userData.special = true;
    }
    const face = unbatched(new Mesh(new PlaneGeometry(1, 1), this.screenGlow));
    face.name = "ScreenFace";
    // The quad faces +Z; the display node's face looks out along -Z.
    face.rotation.y = Math.PI;
    face.position.set(0, 0, -SCREEN_LIFT_M);
    face.castShadow = false;
    face.visible = false;
    display.add(face);
    this.screenFaces.set(id, face);
    this.addScreen(id);
  }

  protected override drawScreen(id: string, shown: ScreenShown): void {
    const face = this.screenFaces.get(id);
    if (face === undefined) {
      return;
    }
    face.visible = shown.state !== "idle";
    if (shown.state === "live" && shown.feed !== null) {
      if (this.screenLive === null) {
        // The computer's own pixels, as they are: unlit and not tone
        // mapped, so neither the sun nor the night changes them.
        this.screenLive = new MeshBasicMaterial({ toneMapped: false });
        this.screenLive.name = "screen_live";
        this.screenLive.userData.special = true;
      }
      if (this.screenLive.map !== shown.feed) {
        this.screenLive.map = shown.feed;
        this.screenLive.needsUpdate = true;
      }
      const bright = 1.0 + SCREEN_PULSE_GAIN * shown.pulse;
      this.screenLive.color.setRGB(bright, bright, bright);
      face.material = this.screenLive;
    } else {
      face.material = this.screenGlow as MeshStandardMaterial;
    }
  }

  override screenFeedSize(id: string): Vec2 {
    return this.screenFaces.has(id) ? SCREEN_FEED_SIZE : new Vec2(0, 0);
  }

  /** Where the screen's face stands, over the ground, in metres (Godot reads its display's transform; the face sits on it). */
  override screenPoint(id: string): Vec2 | null {
    const face = this.screenFaces.get(id);
    if (face === undefined) {
      return null;
    }
    const at = face.getWorldPosition(new Vector3());
    return new Vec2(at.x, at.z);
  }

  /** The face lit over workstation `id`'s screen, or null. */
  override screenOverlay(id: string): Mesh | null {
    return this.screenFaces.get(id) ?? null;
  }

  /** One of an entry's `scenes`, chosen by where it stands, or its `scene`. */
  private variant(entry: Dict, at: Vector3): string {
    const list: string[] = entry.scenes ?? [];
    if (list.length === 0) {
      return String(entry.scene ?? "");
    }
    return String(list[hashVector2i(roundi(at.x * 10), roundi(at.z * 10)) % list.length]);
  }

  /**
   * Lays copies of a module (`fit`: its length and depth) under `parent`
   * along a footprint's long side, each stretched so its walking-band slice
   * fills its share of the footprint exactly (three workbenches along the
   * 10 m bench), turned to `facing`, the way the placement faces.
   */
  private fitProp(parent: Object3D, path: string, ob: Rect2, fit: number[], facing: number): void {
    const town = this.town as KitTown;
    const alongX = ob.w >= ob.h;
    const length = alongX ? ob.w : ob.h;
    const depth = alongX ? ob.h : ob.w;
    const n = Math.max(1, Math.round(length / Number(fit[0])));
    let box = town.bandBox(path);
    if (box.w < 1e-3 || box.h < 1e-3) {
      box = new Rect2(-Number(fit[0]) / 2.0, -Number(fit[1]) / 2.0, Number(fit[0]), Number(fit[1]));
    }
    const sl = length / n / box.w;
    const sd = depth / box.h;
    const turn = rotY(facing);
    for (let k = 0; k < n; k++) {
      const t = ((k + 0.5) * length) / n;
      const at = alongX ? new Vector3(ob.x + t, 0, ob.center().y) : new Vector3(ob.center().x, 0, ob.y + t);
      const piece = this.scene(path);
      piece.position.copy(at).sub(new Vector3(box.center().x * sl, 0.0, box.center().y * sd).applyMatrix4(turn));
      piece.rotation.y = facing;
      piece.scale.set(sl, 1, sd);
      parent.add(piece);
      town.collect(piece);
    }
  }

  /**
   * Timber boards over an indoor floor: rows of planks of a few lengths in
   * two tones of the room's floor colour, staggered from row to row.
   */
  private planks(area: Rect2, base: Rgb): void {
    const bt = new MeshBatch();
    const tones = [
      material(base, 0.75),
      material(colourDarkened(base, 0.08), 0.75),
      material({ r: base.r + (1 - base.r) * 0.06, g: base.g + (1 - base.g) * 0.06, b: base.b + (1 - base.b) * 0.06 }, 0.75),
    ];
    const board = 0.24;
    let z = area.y;
    let row = 0;
    while (z < area.endY - 0.01) {
      let x = area.x - ((hashInt(row) % 100) / 100.0) * 1.2;
      let k = 0;
      while (x < area.endX - 0.01) {
        const length = 1.2 + (hashVector2i(row, k) % 3) * 0.6;
        const a = Math.max(x, area.x);
        const b = Math.min(x + length, area.endX);
        if (b - a > 0.05) {
          bt.box(new Vector3(b - a - 0.02, 0.04, board - 0.02), new Matrix4().makeTranslation((a + b) / 2.0, 0, z + board / 2.0), tones[hashVector2i(k, row) % 3]);
        }
        x += length;
        k += 1;
      }
      z += board;
      row += 1;
    }
    (this.world as Group).add(bt.build("Floorboards", false));
  }

  /**
   * Paving over an outdoor room from the style's `paving` tiles, each cell's
   * pattern chosen and turned by its hash, so the square never visibly
   * repeats.
   */
  private paving(area: Rect2): void {
    const world = this.world as Group;
    const paving: Dict = this.style.paving ?? {};
    const names: string[] = paving.tiles ?? [];
    if (names.length === 0) {
      return;
    }
    const size = Number(paving.size ?? 1.0);
    const byVariant = new Map<string, Matrix4[]>();
    for (const n of names) {
      byVariant.set(n, []);
    }
    const nx = Math.max(1, Math.round(area.w / size));
    const nz = Math.max(1, Math.round(area.h / size));
    for (let zi = 0; zi < nz; zi++) {
      for (let xi = 0; xi < nx; xi++) {
        const at = new Vec2(area.x + ((xi + 0.5) * area.w) / nx, area.y + ((zi + 0.5) * area.h) / nz);
        const h = hashVector2i(roundi(at.x * 2), roundi(at.y * 2));
        const turn = scaled(rotY((Math.PI / 2.0) * (h % 4)), new Vector3(area.w / nx / size, 1, area.h / nz / size));
        (byVariant.get(names[idiv(h, 4) % names.length]) as Matrix4[]).push(xform(turn, new Vector3(at.x, Number(paving.y ?? -0.062), at.y)));
      }
    }
    for (const name of names) {
      world.add((this.town as KitTown).tiles(name, byVariant.get(name) as Matrix4[], "Paving"));
    }
    this.box(
      new Vector3(area.w, 0.1, area.h),
      new Vector3(area.center().x, -0.12, area.center().y),
      this.rgb(String(this.style.palette?.paving_dark ?? "#CDB78F")),
      world,
    );
  }

  /**
   * Garden paths from each of a lawn room's doors to its centre, a metre
   * of path at a time, first across then along.
   */
  private paths(r: Dict, area: Rect2): void {
    const path: Dict = this.style.paths ?? { tile: "path", size: 1.0 };
    const size = Number(path.size ?? 1.0);
    const xf: Matrix4[] = [];
    const centre = new Vec2((Math.floor(area.center().x / size) + 0.5) * size, (Math.floor(area.center().y / size) + 0.5) * size);
    const cells = new Set<string>();
    for (const door of r.doors ?? []) {
      if ((door.pos ?? null) === null) {
        continue;
      }
      const p = CityGeometry.ptM(door.pos);
      const start = new Vec2(
        clampf((Math.floor(p.x / size) + 0.5) * size, area.x + size / 2.0, area.endX - size / 2.0),
        clampf((Math.floor(p.y / size) + 0.5) * size, area.y + size / 2.0, area.endY - size / 2.0),
      );
      const onXEdge = Math.abs(p.y - area.y) < 0.05 || Math.abs(p.y - area.endY) < 0.05;
      const corner = onXEdge ? new Vec2(start.x, centre.y) : new Vec2(centre.x, start.y);
      for (const [a, b] of [
        [start, corner],
        [corner, centre],
      ]) {
        const steps = Math.round(a.distanceTo(b) / size);
        for (let k = 0; k <= steps; k++) {
          const c = a.lerp(b, k / Math.max(steps, 1));
          const key = `${roundi((c.x * 2) / size)},${roundi((c.y * 2) / size)}`;
          if (cells.has(key)) {
            continue;
          }
          cells.add(key);
          const runsZ = Math.abs(b.x - a.x) < 0.01;
          xf.push(xform(rotY(runsZ ? 0.0 : Math.PI / 2.0), new Vector3(c.x, Number(path.y ?? -0.05), c.y)));
        }
      }
    }
    if (xf.length > 0) {
      (this.world as Group).add((this.town as KitTown).tiles(String(path.tile), xf, "Paths"));
    }
  }

  /**
   * Tiles a floor area with a kit piece of `size` metres, stretched a little
   * to fit exactly.
   */
  private lay(area: Rect2, piece: string, size: number, y: number): void {
    const nx = Math.max(1, Math.round(area.w / size));
    const nz = Math.max(1, Math.round(area.h / size));
    const sx = area.w / (nx * size);
    const sz = area.h / (nz * size);
    const xf: Matrix4[] = [];
    for (let zi = 0; zi < nz; zi++) {
      for (let xi = 0; xi < nx; xi++) {
        xf.push(xform(new Matrix4().makeScale(sx, 1, sz), new Vector3(area.x + (xi + 0.5) * size * sx, y, area.y + (zi + 0.5) * size * sz)));
      }
    }
    (this.world as Group).add((this.town as KitTown).tiles(piece, xf, "Floor"));
  }

  private outdoor(id: string): boolean {
    const r = this.roomRects.get(id);
    return r !== undefined && (r.outdoor === true || ["plaza", "outdoor"].includes(String(r.template ?? "")));
  }

  /**
   * Cut-away walls: full height on a room's north and west edges, low on its
   * south and east, with a gap as wide as every door. An edge two indoor
   * rooms share is drawn once, by the room with the lower ID, centred on
   * it and as thick as its building's wall (the core's partition, spec
   * §3); a building's outline is its shell's (town.building).
   */
  private wallsOf(r: Dict, rooms: readonly Dict[]): void {
    const rect: Dict = r.rect;
    const x0 = rect.x / 100.0;
    const z0 = rect.z / 100.0;
    const x1 = x0 + rect.w / 100.0;
    const z1 = z0 + rect.d / 100.0;
    const doors: { pos: Vector3; width: number }[] = [];
    for (const door of r.doors ?? []) {
      if ((door.pos ?? null) !== null) {
        doors.push({ pos: Pack3D.m(door.pos), width: CityGeometry.doorWidth(door, {}, false) });
      }
    }
    const edges: [string, Vector3, Vector3, number][] = [
      ["north", new Vector3(x0, 0, z0), new Vector3(x1, 0, z0), WALL_HEIGHT],
      ["west", new Vector3(x0, 0, z0), new Vector3(x0, 0, z1), WALL_HEIGHT],
      ["south", new Vector3(x0, 0, z1), new Vector3(x1, 0, z1), LOW_WALL],
      ["east", new Vector3(x1, 0, z0), new Vector3(x1, 0, z1), LOW_WALL],
    ];
    const c = this.rgb(String(this.style.palette?.limewash ?? "#EFE6D2"));
    const fp = this.footprints.get(r.id);
    for (const e of edges) {
      if (!this.drawsEdge(r, e[1], e[2], rooms)) {
        continue;
      }
      if (fp !== undefined && CityGeometry.onPerimeter(new Vec2(e[1].x, e[1].z), new Vec2(e[2].x, e[2].z), fp)) {
        continue;
      }
      this.wallSegment(e[1], e[2], e[3], doors, c, String(this.facilityOf.get(r.id) ?? ""), this.wallOf.get(r.id) ?? WALL_THICK);
    }
  }

  private drawsEdge(r: Dict, a: Vector3, b: Vector3, rooms: readonly Dict[]): boolean {
    for (const other of rooms) {
      if (other.id === r.id || this.outdoor(other.id)) {
        continue;
      }
      const o: Dict = other.rect;
      const ox0 = o.x / 100.0;
      const oz0 = o.z / 100.0;
      const ox1 = ox0 + o.w / 100.0;
      const oz1 = oz0 + o.d / 100.0;
      let shared = false;
      if (isEqualApprox(a.z, b.z)) {
        shared = (isEqualApprox(a.z, oz0) || isEqualApprox(a.z, oz1)) && Math.min(b.x, ox1) - Math.max(a.x, ox0) > 0.01;
      } else {
        shared = (isEqualApprox(a.x, ox0) || isEqualApprox(a.x, ox1)) && Math.min(b.z, oz1) - Math.max(a.z, oz0) > 0.01;
      }
      if (shared && String(other.id) < String(r.id)) {
        return false;
      }
    }
    return true;
  }

  private wallSegment(a: Vector3, b: Vector3, height: number, doors: readonly { pos: Vector3; width: number }[], c: Rgb, facility: string, thick = WALL_THICK): void {
    const along = b.clone().sub(a).normalize();
    const length = a.distanceTo(b);
    const cuts: [number, number][] = [];
    for (const door of doors) {
      const t = door.pos.clone().sub(a).dot(along);
      const off = door.pos.clone().sub(a.clone().addScaledVector(along, t)).length();
      if (off < 0.05 && t > 0 && t < length) {
        cuts.push([t - door.width / 2.0, t + door.width / 2.0]);
      }
    }
    cuts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    cuts.push([length, length]);
    let start = 0.0;
    for (const cut of cuts) {
      const end = Math.min(cut[0], length);
      if (end - start > 0.05) {
        const mid = a.clone().addScaledVector(along, (start + end) / 2.0);
        this.walls.push({
          a: new Vec2(a.x + along.x * start, a.z + along.z * start),
          b: new Vec2(a.x + along.x * end, a.z + along.z * end),
          half: thick / 2.0,
        });
        const size = isEqualApprox(a.z, b.z) ? new Vector3(end - start, height, thick) : new Vector3(thick, height, end - start);
        this.box(size, mid.add(new Vector3(0, height / 2.0, 0)), c, this.world as Group).userData.building = facility;
      }
      start = cut[1];
    }
  }

  /**
   * The walls of building `b` the first-person eye keeps clear of: each
   * side's solid runs between its doors, as deep as its pieces reach across
   * the side's line at the eye's height (outside the rooms, in the shell's
   * ring, where a town fits them there); door pieces, with their frames and
   * leaves, are left to the door's opening.
   */
  private shellWalls(b: CityGeometry.Building, shell: Shell): void {
    for (const s of b.sides) {
      const a = s.a;
      const run = a.distanceTo(s.b);
      const along = s.b.sub(a).div(run);
      const normal = s.normal;
      let lo = Infinity;
      let hi = -Infinity;
      const full = shell.sides[s.side]?.full;
      if (full !== undefined) {
        for (const mi of meshNodes(full)) {
          const piece = nameOf(mi.parent ?? mi);
          if (piece.includes("door") || piece.includes("entrance")) {
            continue;
          }
          const xf = toWorld(mi);
          for (const surface of surfacesOf(mi)) {
            for (const p of KitTown.bandPoints(KitTown.surfaceTriangles(surface, xf), EYE_BAND)) {
              const out = p.sub(a).dot(normal);
              lo = Math.min(lo, out);
              hi = Math.max(hi, out);
            }
          }
        }
      }
      if (lo > hi) {
        lo = -0.3;
        hi = 0.3;
      }
      const line = a.add(normal.mul((lo + hi) / 2.0));
      let start = 0.0;
      const cuts: [number, number][] = [];
      for (let k = 0; k < s.openings.length; k++) {
        cuts.push([s.openings[k] - s.widths[k] / 2.0, s.openings[k] + s.widths[k] / 2.0]);
      }
      cuts.push([run, run]);
      for (const c of cuts) {
        if (c[0] - start > 0.05) {
          this.walls.push({ a: line.add(along.mul(start)), b: line.add(along.mul(c[0])), half: (hi - lo) / 2.0 });
        }
        start = c[1];
      }
    }
  }

  // ---- Camera ----

  private makeCamera(bounds: Rect2, whole: Rect2): void {
    const rig = unbatched(new OrbitRig());
    (this.world as Group).add(rig);
    this.rig = rig;
    this.camera = rig.camera;
    const plaza = this.roomRects.get("room:plaza");
    let street = new Vector3(bounds.center().x, 0, bounds.center().y);
    if (plaza !== undefined) {
      const rc = plaza.rect;
      street = new Vector3((rc.x + rc.w / 2.0) / 100.0, 0, (rc.z + rc.d / 2.0) / 100.0);
    }
    rig.frame(bounds, street, whole);
  }

  override cameraPresets(): string[] {
    return [...PRESETS];
  }

  override setCameraPreset(name: string): boolean {
    const ok = this.rig !== null && this.rig.applyPreset(name);
    this.refreshOpen();
    return ok;
  }

  override activeCamera(): Camera | null {
    return this.fpv ?? this.camera;
  }

  /** The viewer's position over the ground, in centimetres: the eye in first person, else the orbit camera. */
  override cameraGroundPos(): Vec2 | null {
    if (this.fpv !== null) {
      return new Vec2(this.fpv.position.x, this.fpv.position.z).mul(100.0);
    }
    return this.rig !== null ? this.rig.groundPos() : null;
  }

  override endDrag(): void {
    if (this.rig !== null) {
      this.rig.dragging = false;
    }
  }

  /**
   * Overhead, the rig looks at the chair from close behind it, low, the way
   * its sitter faces (the rig's yaw is the negated compass bearing: at 0 it
   * looks north); in first person the eye turns (see StylePack).
   */
  override settleView(chairCm: Vec2, facing: number): unknown {
    if (this.rig === null) {
      return super.settleView(chairCm, facing);
    }
    const rig = this.rig;
    const saved = { rig: [rig.position.clone(), rig.yaw, rig.pitch, rig.distance] as [Vector3, number, number, number] };
    rig.pitch = COMPUTER_PITCH;
    rig.flyTo(new Vector3(chairCm.x, 0, chairCm.y).divideScalar(100.0), COMPUTER_DISTANCE, -facing, 0.0);
    this.refreshOpen();
    return saved;
  }

  override restoreView(saved: unknown): void {
    const was = (saved as { rig?: [Vector3, number, number, number] } | null)?.rig;
    if (was === undefined || this.rig === null) {
      super.restoreView(saved);
      return;
    }
    this.rig.pitch = was[2];
    this.rig.flyTo(was[0], was[3], was[1], 0.0);
    this.refreshOpen();
  }

  /** Hands the look settings to the orbit rig (see StylePack.applyLook). */
  override applyLook(): void {
    super.applyLook();
    if (this.rig !== null) {
      this.rig.lookScale = this.lookScale;
      this.rig.invertY = this.invertY;
    }
  }

  /**
   * The right stick turns the orbit rig directly, at the stick's own
   * sensitivity, where a drag of the mouse goes at the mouse's.
   */
  override orbit(v: Vec2, delta: number): void {
    if (this.fpv !== null || this.rig === null || v.isZero()) {
      super.orbit(v, delta);
      return;
    }
    this.rig.turn(v.mul(STICK_DRAG_PX_PER_S * delta * this.stickScale));
    this.refreshOpen();
  }

  override zoomStep(direction: number): void {
    this.rig?.wheel(direction);
    this.refreshOpen();
  }

  // The mouse and the keyboard, as the page hears them (Godot hands the
  // pack its unhandled input events; see OrbitRig).

  /** The right mouse button going down or up over the view. */
  pointerPress(down: boolean): void {
    this.rig?.press(down);
    this.refreshOpen();
  }

  /** The mouse moving by `relative` pixels. */
  pointerDrag(relative: Vec2): void {
    if (this.rig !== null && this.rig.dragging) {
      this.rig.drag(relative);
      this.refreshOpen();
    }
  }

  /** A double-click at `screenPos` (CSS pixels) re-centres the view there. */
  pointerDoubleClick(screenPos: Vec2): void {
    this.rig?.doubleClick((screenPos.x / this.viewSize.x) * 2 - 1, 1 - (screenPos.y / this.viewSize.y) * 2);
    this.refreshOpen();
  }

  keyDown(code: string): void {
    this.rig?.key(code);
    this.refreshOpen();
  }

  override pick(screenPos: Vec2): string {
    if (this.rig === null) {
      return "";
    }
    const hit = this.rig.groundHit((screenPos.x / this.viewSize.x) * 2 - 1, 1 - (screenPos.y / this.viewSize.y) * 2);
    if (hit === null) {
      return "";
    }
    let best = "";
    let bestD = 0.8;
    const at = new Vector3();
    for (const [id, node] of this.nodes) {
      node.getWorldPosition(at);
      const d = Math.hypot(at.x - hit.x, at.z - hit.z);
      if (d < bestD) {
        best = id;
        bestD = d;
      }
    }
    return best;
  }

  override shiftView(groundCm: Vec2): void {
    if (this.rig !== null) {
      this.rig.position.add(new Vector3(groundCm.x / 100.0, 0, groundCm.y / 100.0));
      this.rig.update();
    }
  }

  /**
   * Behind the title the camera circles the square's centre, a turn every
   * three minutes, at the diagonal preset's pitch and distance.
   */
  override titleDrift(on: boolean): void {
    if (this.rig === null || this.fpv !== null) {
      return;
    }
    if (on) {
      const heart = this.heart();
      this.rig.drift(new Vector3(heart.x, 0, heart.y));
      this.refreshOpen();
    } else {
      this.rig.stopDrift();
    }
  }

  /**
   * Flies the camera to look at `groundCm` from the current preset's
   * distance and heading (the diagonal's, from the south-east), turning the
   * short way from wherever the drift had got to; at 0 seconds it cuts.
   * With `keepView` it keeps the heading and distance it has, and only
   * slides.
   */
  override flyTo(groundCm: Vec2, seconds: number, keepView = false): void {
    if (this.rig === null) {
      return;
    }
    const yaw = keepView ? this.rig.yaw : this.rig.presetYaw();
    const distance = keepView ? this.rig.distance : this.rig.presetDistance();
    this.rig.flyTo(new Vector3(groundCm.x / 100.0, 0, groundCm.y / 100.0), distance, yaw, seconds);
    this.refreshOpen();
  }

  // ---- Occupants ----

  protected isAgent(view: Dict): boolean {
    return ["GuildAgent", "CityRoleAgent", "PersonalAgent"].includes(StylePack.occupantKey(view));
  }

  protected pickColour(list: readonly string[], key: number, fallback: string): Rgb {
    if (list.length === 0) {
      return this.rgb(fallback);
    }
    return this.rgb(String(list[key % list.length]));
  }

  override makeOccupant(view: Dict): Object3D {
    const id: string = view.id;
    const entry = this.resolve("occupants", StylePack.occupantKey(view));
    const root = unbatched(new Group());
    root.name = id.replaceAll(":", "_");
    const path = String(entry.by_id?.[id] ?? entry.scene ?? "");
    const model = entry.placeholder === true ? this.placeholder() : this.scene(path);
    model.name = "Model";
    root.add(model);
    const appearance: Dict = view.appearance ?? {};
    const h = hashString(id);
    model.scale.setScalar(Number(entry.scale ?? 1.0));
    if (this.isAgent(view)) {
      // The kit robot's shell and panels carry the agent's kind (guild
      // yellow, city teal, a smaller lavender personal agent); a pack's
      // own robots come ready-painted.
      if ("body" in entry) {
        this.paint(model, "shell", this.rgb(String(entry.body)));
      }
      if ("accent" in entry) {
        this.paint(model, "panel", this.rgb(String(entry.accent)));
      }
    } else {
      // Outfit k sets the whole look — top, trousers bottoms[(k + k/4) % 4],
      // skin[k % 4], hair colour hair_colours[(k + 1) % 4] — as the pixel
      // style draws it, so a person looks the same in every style.
      const paletteKey = String(appearance.palette ?? id);
      const k = isValidInt(paletteKey) ? parseInt(paletteKey, 10) : hashString(paletteKey);
      let outfit = this.pickColour(this.style.outfits ?? [], k, "#2F8C8C");
      let bottom = this.pickColour(this.style.bottoms ?? [], k + idiv(k, 4), "#3E5C7A");
      const skin = this.pickColour(this.style.skin ?? [], k, "#C98E6B");
      const hairColour = this.pickColour(this.style.hair_colours ?? [], k + 1, "#3A2A1E");
      if (entry.muted === true) {
        outfit = colourLerp(outfit, { r: 0.62, g: 0.62, b: 0.6 }, 0.55);
        bottom = colourLerp(bottom, { r: 0.5, g: 0.5, b: 0.5 }, 0.4);
      }
      this.paint(model, "top", outfit);
      this.paint(model, "bottom", bottom);
      this.paint(model, "skin", skin);
      const hairKey = String(appearance.hair ?? "0");
      const hair = isValidInt(hairKey) ? parseInt(hairKey, 10) : 0;
      for (let style = 0; style < 4; style++) {
        const node = findChild(model, `hair_${style}`);
        if (node !== null) {
          node.visible = style === hair % 4;
          this.paint(model, `hair_${style}`, hairColour);
        }
      }
      // A backpack goes with outfits 1, 5 and 6 in every style; sun hats
      // only on the background crowd, since pixel art has no room for one.
      this.show(model, "hat_sun", entry.muted === true && h % 4 === 0);
      this.show(model, "backpack", [1, 5, 6].includes(posmod(k, 8)));
    }
    // An umbrella, if the kit has one, stays furled until it rains outdoors.
    const umbrella = findChild(model, "umbrella");
    if (umbrella !== null) {
      umbrella.visible = false;
      this.paint(model, "umbrella", this.pickColour(this.style.umbrellas ?? [], h, "#E4513B"));
    }
    let player: Player | null = null;
    const clips = this.assets?.animations(this.asset(path)) ?? [];
    if (clips.length > 0) {
      const mixer = new AnimationMixer(model);
      const actions = new Map<string, AnimationAction>();
      for (const clip of clips) {
        // Every clip loops; the pack advances them by hand (advancePeople).
        actions.set(clip.name, mixer.clipAction(clip));
      }
      player = { mixer, actions, current: "" };
      this.live.add(id);
      // A phase of its own, so a crowd's poses fall on different frames.
      this.owed.set(id, (hashString(id) % 97) / 97.0 / ANIM_MAX_HZ);
    }
    // Presence shows as an icon, or as a glyph where a style has no icons.
    const icon = unbatched(new Sprite(flatOut(new SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, fog: false }), "over")));
    icon.name = "Icon";
    icon.position.set(0, 2.25, 0);
    icon.renderOrder = 10;
    icon.visible = false;
    root.add(icon);
    const glyph = new TextSprite({ fontSize: 64, outlineSize: 14, pixelSize: 0.006 });
    glyph.name = "Glyph";
    glyph.position.set(0, 2.25, 0);
    glyph.visible = false;
    root.add(glyph);
    const label = new TextSprite({ fontSize: 40, outlineSize: 10, pixelSize: 0.006 });
    label.name = "Label";
    label.position.set(0, 2.0, 0);
    label.visible = false;
    root.add(label);
    this.labels.set(id, label);
    this.people.set(id, { model, player, drawn: [], lines: [], shown: 1, far: null, farShown: false, aboard: null, umbrella: null, icon, glyph, own: 1, castBefore: null });
    return root;
  }

  /** The record the pack keeps of occupant `id` while it is drawn. */
  protected personOf(id: string): Person | undefined {
    return this.people.get(id);
  }

  protected paint(model: Object3D, part: string, c: Rgb): void {
    const n = findChild(model, part);
    if (n === null) {
      return;
    }
    const m = material(c, 0.85);
    for (const mi of meshNodes(n, true)) {
      for (const s of surfacesOf(mi)) {
        s.material = m;
      }
      // Godot's material_override: what the part is painted, whatever a
      // style then makes of it.
      mi.userData.override = true;
    }
    this.styleNode(n);
  }

  /** The material part `part` of `model` was painted (its override), or null. */
  protected static overrideOf(part: Object3D | null): Material | null {
    if (part === null || !isMeshNode(part) || part.userData.override !== true) {
      return null;
    }
    return (surfacesOf(part)[0]?.material as Material | undefined) ?? null;
  }

  /**
   * The far body takes the colours the near parts were painted, surface by
   * surface (its surfaces are named by role), and shows only beyond FAR_M,
   * where the near parts give way. Returns whether the model has one.
   */
  protected dressFar(model: Object3D): boolean {
    const far = findChild(model, "far");
    if (far === null || !isMeshNode(far)) {
      return false;
    }
    far.userData.rangeBegin = FAR_M;
    far.userData.rangeBeginMargin = 2.0;
    let hair = "";
    for (let k = 0; k < 4; k++) {
      const node = findChild(model, `hair_${k}`);
      if (node !== null && node.visible) {
        hair = `hair_${k}`;
      }
    }
    for (const surface of surfacesOf(far)) {
      // The kit's own name for the surface, kept when it is repainted.
      const role = String(surface.userData.role ?? (surface.material as Material).name);
      surface.userData.role = role;
      const source = Pack3D.overrideOf(findChild(model, role === "hair" ? hair : role));
      if (source !== null) {
        surface.material = source;
      }
    }
    model.userData.farDressed = true;
    return true;
  }

  /** Near parts give way to the far body at FAR_M. */
  protected nearPartsEnd(model: Object3D): void {
    for (const mi of meshNodes(model, true)) {
      if (nameOf(mi) !== "far") {
        mi.userData.rangeEnd = FAR_M;
        mi.userData.rangeEndMargin = 2.0;
      }
    }
  }

  /** Shows the umbrellas of people outdoors while it rains. */
  private updateUmbrellas(): void {
    this.umbrellasOpen = this.rain > 0.15;
    for (const [id, person] of this.people) {
      const node = this.nodes.get(id);
      if (person.umbrella === null || node === undefined) {
        continue;
      }
      const p = node.position;
      this.showUmbrella(person, this.rain > 0.15 && !this.indoors(new Vec2(p.x, p.z)) && this.poses.get(id) !== "sitting" && !this.riders.has(id));
    }
  }

  protected show(model: Object3D, part: string, on: boolean): void {
    const n = findChild(model, part);
    if (n !== null) {
      n.visible = on;
    }
  }

  private indoors(pM: Vec2): boolean {
    if (this.indoorRects.length === 0 && this.roomRects.size > 0) {
      for (const [id, r] of this.roomRects) {
        if (!this.outdoor(id)) {
          this.indoorRects.push(CityGeometry.rectM(r.rect));
        }
      }
    }
    return this.indoorRects.some((r) => r.hasPoint(pM));
  }

  /** Whether `pM` (metres) is under a roof: for rain, and a style's umbrellas. */
  isIndoors(pM: Vec2): boolean {
    return this.indoors(pM);
  }

  override place(id: string, posCm: Vec2, dir: Vec2): void {
    const root = this.nodes.get(id);
    if (root === undefined) {
      return;
    }
    const seat = this.perched(id);
    this.onPerch.set(id, seat);
    if (seat !== null) {
      const on = toWorld(seat);
      const origin = new Vector3().setFromMatrixPosition(on);
      const bz = new Vector3().setFromMatrixColumn(on, 2);
      root.position.set(origin.x, this.deckAt(new Vec2(origin.x, origin.z)), origin.z);
      // front = -basis.z; the body faces along it.
      root.rotation.y = Math.atan2(bz.x, bz.z);
      return;
    }
    root.position.x = posCm.x / 100.0;
    root.position.z = posCm.y / 100.0;
    root.position.y = this.deckAt(posCm.div(100.0));
    if (!dir.isZero()) {
      root.rotation.y = Math.atan2(-dir.x, -dir.y);
    } else {
      root.rotation.y = this.facingRotation(Number(this.views.get(id)?.facing ?? 0));
    }
  }

  override setPose(id: string, pose: string): void {
    super.setPose(id, pose);
    this.animate(id);
  }

  /**
   * A view that starts or ends a sit on a perch moves its body on or off
   * the seat (perched) at once: a sitter comes to rest before its use
   * lands, and nothing places it again while it rests.
   */
  override updateView(view: Dict): void {
    super.updateView(view);
    const id = String(view.id);
    const now = this.perched(id);
    if (now === (this.onPerch.get(id) ?? null) || !this.nodes.has(id) || this.riders.has(id)) {
      return;
    }
    if (now !== null) {
      this.place(id, new Vec2(), new Vec2());
    } else if ((view.pos ?? null) !== null) {
      this.place(id, point(view.pos), new Vec2());
    }
  }

  override setPresence(id: string, headline: string): void {
    super.setPresence(id, headline);
    const person = this.people.get(id);
    if (!this.nodes.has(id) || person === undefined) {
      return;
    }
    const entry = this.resolve("headlines", headline);
    const view: Dict = this.views.get(id) ?? {};
    const shows = this.isAgent(view) || id === this.selected;
    const iconShown = shows && "icon" in entry;
    const glyphShown = shows && !("icon" in entry) && "glyph" in entry;
    if (iconShown) {
      this.drawIcon(person.icon, String(entry.icon));
    }
    person.icon.visible = iconShown;
    if (glyphShown) {
      person.glyph.text = String(entry.glyph);
    }
    person.glyph.show(glyphShown);
    person.model.visible = true;
    // Offline people fade: per person, so shared materials are untouched.
    person.own = headline === "Offline" ? 0.45 : 1;
    this.fadeBody(person, person.own);
    // Riders show no icon, and fade with their tram.
    const ride = this.riders.get(id);
    if (ride !== undefined) {
      this.hideStatus(id);
      this.fadeRider(id, Math.max(0.0, this.trams.get(ride)?.opacity ?? 1.0));
    }
    this.animate(id);
  }

  /**
   * Gives `icon` the picture at `path` (a presence icon), a pixel of it
   * 6 mm in the world as Godot's Sprite3D draws it.
   */
  private drawIcon(icon: Sprite, path: string): void {
    if (icon.userData.icon === path) {
      return;
    }
    icon.userData.icon = path;
    let map = this.iconMaps.get(path);
    if (map === undefined) {
      const picture = this.assets?.texture(this.asset(path)) ?? null;
      if (picture === null) {
        return;
      }
      // A sprite reads a picture from its foot up; the kit's pictures are
      // kept head first.
      map = picture.clone();
      map.repeat.set(1, -1);
      map.offset.set(0, 1);
      map.needsUpdate = picture.image !== null && picture.image !== undefined;
      this.iconMaps.set(path, map);
    }
    icon.material.map = map;
    icon.material.needsUpdate = true;
    const image = map.image as { width?: number; height?: number } | null | undefined;
    icon.scale.set(Number(image?.width ?? 64) * 0.006, Number(image?.height ?? 64) * 0.006, 1);
  }

  /** The presence icon shown over `id` (its picture's path under the pack), or "" when none shows. */
  iconOf(id: string): string {
    const person = this.people.get(id);
    return person !== undefined && person.icon.visible ? String(person.icon.userData.icon ?? "") : "";
  }

  /**
   * Draws `person`'s body `opacity` opaque (see core/merge.ts). A style
   * that draws more for a person (an ink line) fades it here.
   */
  protected fadeBody(person: Person, opacity: number): void {
    setOpacity(Pack3D.bodyOf(person), opacity);
    person.shown = opacity;
    if (person.lines.length > 0 || (person.far?.lines.length ?? 0) > 0) {
      this.showFar(person, person.farShown);
    }
  }

  override setSelected(id: string): void {
    super.setSelected(id);
    for (const x of this.nodes.keys()) {
      this.setPresence(x, this.headlines.get(x) ?? "Unknown");
    }
  }

  private static walkScale(entry: Dict): number {
    return Number(entry.walk_scale ?? WALK_SPEED_SCALE);
  }

  /**
   * Plays the clip for a person's pose: walk while moving, typing when
   * seated at work, sit when seated, idle otherwise; clips crossfade.
   */
  private animate(id: string): void {
    const player = this.people.get(id)?.player ?? null;
    if (!this.nodes.has(id) || player === null) {
      return;
    }
    const pose = this.poses.get(id) ?? "standing";
    let clip = "idle";
    if (pose === "walking") {
      clip = "walk";
    } else if (pose === "sitting") {
      clip = this.headlines.get(id) === "Working" ? "typing" : "sit";
    }
    // A model may name its clips differently (the entry's `clips` maps the
    // kit's names to its own) and walk at its own pace.
    const entry = this.resolve("occupants", StylePack.occupantKey(this.views.get(id) ?? {}));
    player.mixer.timeScale = clip === "walk" ? Pack3D.walkScale(entry) * this.strideScale(id) : 1.0;
    clip = String(entry.clips?.[clip] ?? clip);
    const next = player.actions.get(clip);
    if (next === undefined || player.current === clip) {
      return;
    }
    const first = player.current === "";
    const was = player.actions.get(player.current);
    next.reset().play();
    if (was !== undefined) {
      was.crossFadeTo(next, BLEND_S, false);
    }
    player.current = clip;
    if (first) {
      // People nearby should not breathe in step.
      next.time = ((hashString(id) % 1000) / 1000.0) * next.getClip().duration;
      player.mixer.update(0);
    }
    if (this.riders.has(id)) {
      this.poseOnce(id);
    }
  }

  /** The clip `id` plays now, by the kit's own name for it ("" before any). */
  clipOf(id: string): string {
    return this.people.get(id)?.player?.current ?? "";
  }

  /** How fast `id`'s clips play (Godot's AnimationPlayer.speed_scale). */
  speedScaleOf(id: string): number {
    return this.people.get(id)?.player?.mixer.timeScale ?? 1;
  }

  protected override restride(id: string): void {
    const player = this.people.get(id)?.player ?? null;
    if (this.poses.get(id) !== "walking" || !this.nodes.has(id) || player === null) {
      return;
    }
    player.mixer.timeScale = Pack3D.walkScale(this.resolve("occupants", StylePack.occupantKey(this.views.get(id) ?? {}))) * this.strideScale(id);
  }

  /** What the pack does every frame (Godot's _process). */
  override process(delta: number): void {
    const rig = this.rig;
    // The title's drift, or Explore's flight down into play.
    if (rig !== null && (rig.drifting || rig.flying())) {
      rig.advance(delta);
      this.refreshOpen();
    }
    // In first person the walls that drop follow the eye as it moves.
    if (this.fpv !== null && this.openIds.size > 0) {
      const eye = new Vec2(this.fpv.position.x, this.fpv.position.z);
      if (eye.distanceTo(this.eyeAtRefresh) > 0.5) {
        this.eyeAtRefresh = eye;
        this.refreshOpen();
      }
    }
    // Haze starts beyond what the camera frames, so only the far city fades.
    if (rig !== null) {
      const reach = this.fpv === null ? rig.distance : 0.0;
      haze.cityFogRange.value.set(reach + 40.0, reach + 280.0, 0.35);
      // Godot keeps its depth to a precision WebGL's 24 bits do not have:
      // from above, a street and the lawn 2 cm under it would flicker
      // through each other. The near plane stands off with the view (still
      // well inside anything the overhead views look at), which gives the
      // depth back.
      const near = clampf(rig.distance * 0.02, 0.1, 4.0);
      if (Math.abs(rig.camera.near - near) > 1e-3) {
        rig.camera.near = near;
        rig.camera.updateProjectionMatrix();
      }
    }
    this.fadeRoofs(delta);
    this.bobClock += delta;
    // Planting casts shadows only near the eye (a style's "plant_shadow_m"):
    // fitted again once the camera has moved four metres.
    if (rig !== null && this.planting.length > 0) {
      const eye = this.fpv !== null ? this.fpv.position.clone() : rig.cameraPosition();
      if (Math.hypot(eye.x - this.plantShadowAt.x, eye.z - this.plantShadowAt.y) > 4.0) {
        this.plantShadowAt = new Vec2(eye.x, eye.z);
        this.updatePlantShadows(new Vector3(eye.x, 0, eye.z));
      }
    }
    this.advancePeople(delta);
    this.animateVehicles(delta);
    this.followRain(delta);
    this.umbrellaClock += delta;
    if (this.rain > 0.0 && this.umbrellaClock > 0.25) {
      this.umbrellaClock = 0.0;
      this.updateUmbrellas();
    }
    // Clouds would hide the city from a camera looking straight down.
    const skyShown = rig === null || rig.pitch > -62.0;
    for (let k = 0; k < this.boats.length; k++) {
      this.boats[k].position.y = this.waterY() + Math.sin(this.bobClock * 1.3 + k * 1.7) * 0.05;
    }
    for (const cloud of this.clouds) {
      cloud.visible = skyShown;
      cloud.position.x += delta * 0.9;
      if (cloud.position.x > this.skyBox.endX) {
        cloud.position.x = this.skyBox.x;
      }
    }
    this.showRanges();
    this.showBodies();
    this.fitShadow();
    this.lampGrid?.update();
  }

  /**
   * Shows what is drawn only within a range of the camera (a meadow's
   * chunk within MEADOW_RANGE_M, planting and its far version either side
   * of FAR_TREE_M): Godot's visibility ranges, measured to where the
   * chunk's pieces stand on average. Once shown or hidden, a chunk changes
   * only when the camera passes the range by its margin.
   */
  private showRanges(): void {
    if (this.rig === null || this.ranged.length === 0) {
      return;
    }
    const eye = this.fpv !== null ? this.fpv.position.clone() : this.rig.cameraPosition();
    for (const n of this.ranged) {
      const d = (n.userData.centre as Vector3).distanceTo(eye);
      const begin = Number(n.userData.rangeBegin ?? 0.0);
      const end = Number(n.userData.rangeEnd ?? Infinity);
      if (n.userData.ranged !== true) {
        n.userData.ranged = true;
        n.visible = d >= begin && d <= end;
      } else if (n.visible) {
        if (d > end + Number(n.userData.rangeEndMargin ?? 0.0) || d < begin - Number(n.userData.rangeBeginMargin ?? 0.0)) {
          n.visible = false;
        }
      } else if (d <= end - Number(n.userData.rangeEndMargin ?? 0.0) && d >= begin + Number(n.userData.rangeBeginMargin ?? 0.0)) {
        n.visible = true;
      }
    }
  }

  /**
   * Shows each walker by its near parts or, beyond FAR_M, by its far body
   * (a kit with one); riders are shown as their tram's distance says
   * (riderLod).
   */
  private showBodies(): void {
    const cam = this.fpv ?? this.camera;
    if (cam === null) {
      return;
    }
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const at = new Vector3();
    for (const [id, person] of this.people) {
      const node = this.nodes.get(id);
      if (person.far === null || person.aboard !== null || node === undefined) {
        continue;
      }
      const d = node.getWorldPosition(at).distanceTo(eye);
      if (person.farShown ? d < FAR_M - 2.0 : d > FAR_M + 2.0) {
        this.showFar(person, !person.farShown);
      }
    }
  }

  // ---- Time ----

  override setTimeOfDay(m: number): void {
    super.setTimeOfDay(m);
    if (this.sun === null || this.sky === null || this.ambient === null) {
      return;
    }
    const k = this.keyAt(m);
    if (k === null) {
      return;
    }
    const day = clampf(Math.sin(((m - 360.0) / 720.0) * Math.PI), 0.0, 1.0);
    this.setDaylight(m);
    // Rain greys the sky and the haze toward the style's overcast.
    const overcast = this.rgb(String(this.style.palette?.overcast ?? "#8A95A0"));
    const grey = this.skyRain * 0.65;
    const horizon = colourLerp(k.horizon as Rgb, overcast, grey);
    this.sky.skyTop.copy(colour(colourLerp(k.sky_top as Rgb, colourDarkened(overcast, 0.25), grey)));
    this.sky.skyHorizon.copy(colour(horizon));
    this.sky.groundHorizon.copy(colour(horizon));
    this.sky.groundBottom.copy(colour(colourDarkened(k.ambient as Rgb, 0.4)));
    this.ambient.color.copy(colour(k.ambient as Rgb));
    this.ambient.intensity = (k.ambient_energy as number) * (1.0 - 0.2 * this.skyRain) * ENERGY;
    haze.cityFogColor.value.copy(colour(colourLerp(k.fog as Rgb, overcast, grey)));
    const lit_ = this.lampsLit();
    if (this.streaks.length > 0) {
      this.shadeStreaks();
    }
    // A style whose glow is only for lit things (lamps, windows, neon) draws
    // the glow pass only while they are lit.
    if (this.style.glow_night_only === true) {
      this.env.glow_enabled = lit_;
    }
    const lampEnergy = Number(this.style.lamp_energy ?? 2.4);
    for (const lamp of this.lamps) {
      // A dark lamp costs nothing: it is left out of the grid.
      if (lamp.kind !== "tram") {
        this.lampGrid?.setEnergy(lamp.index, lit_ ? lampEnergy * lamp.scale * lamp.fade : 0.0);
      }
    }
    if (this.town !== null) {
      const windowEnergy = Number(this.style.window_energy ?? 2.5);
      // Glass glows warm after dark, unless the style lights only its
      // window panes (so lit and dark windows mix).
      const glassGlow = this.style.glass_glow === false ? 0.0 : 1.5;
      for (const glass of this.town.glassMaterials) {
        glass.emissiveIntensity = lerpf(glassGlow, 0.0, clampf(day * 3.0, 0.0, 1.0));
      }
      for (const lampMat of this.town.lampMaterials) {
        lampMat.emissiveIntensity = lit_ ? windowEnergy : 0.35;
      }
    }
    // The trams' insides light up with the lamps.
    for (const t of this.trams.values()) {
      this.lightTram(t);
    }
  }

  /**
   * The sun at `m` minutes past midnight, fractions included: its angle,
   * colour and strength. Called every frame so shadows sweep rather than
   * step; the sky, ambient light and lamps follow the whole minutes of each
   * tick.
   */
  override setDaylight(m: number): void {
    const sun = this.sun;
    if (sun === null) {
      return;
    }
    const k = this.keyAt(m);
    if (k === null) {
      return;
    }
    const day = clampf(Math.sin(((m - 360.0) / 720.0) * Math.PI), 0.0, 1.0);
    sun.color.copy(colour(k.sun as Rgb));
    // Cloud under rain dims the sun.
    const energy = (k.sun_energy as number) * (1.0 - 0.6 * this.rain);
    sun.intensity = energy * ENERGY;
    // A style may drop the sun's shadows when it is only a dim moon (or a
    // sun behind rain cloud): they are all but invisible, and cost a whole
    // shadow pass.
    const minSun = Number(this.style.shadow_min_sun ?? 0.0);
    this.shadowsOn = minSun > 0 ? energy >= minSun : true;
    sun.castShadow = this.shadowsOn;
    // East at sunrise, south at noon, west at sunset; the moon keeps a
    // shallow light from the south-west at night.
    this.sunYaw = day > 0.0 ? 90.0 - 180.0 * clampf((m - 360.0) / 720.0, 0.0, 1.0) : -35.0;
    this.sunPitch = day > 0.0 ? -lerpf(16.0, 58.0, day) : -40.0;
    if (this.sky !== null) {
      this.sky.sunDirection.copy(this.sunDirection()).negate();
      this.sky.sunColour.copy(sun.color).multiplyScalar(energy);
    }
  }

  /** The way the sun shines (Godot's light shines along its own -Z). */
  sunDirection(): Vector3 {
    return new Vector3(0, 0, -1).applyEuler(new Euler(degToRad(this.sunPitch), degToRad(this.sunYaw), 0, "YXZ"));
  }

  /**
   * Stands the sun's one shadow map over what the view shows: round the
   * ground point the rig looks at, wider as the view pulls back. (Godot
   * splits its shadows four ways out to 220 m from the camera; one map of
   * the same size, fitted to the view, keeps bench legs sharp from the
   * street and still reaches the whole district from above.)
   */
  private fitShadow(): void {
    const sun = this.sun;
    const rig = this.rig;
    if (sun === null || rig === null || !sun.castShadow) {
      return;
    }
    const size = this.shadows.atlas;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    // In first person the map stands round the eye, at its nearest reach.
    const reach = this.fpv !== null ? 60.0 : clampf(rig.distance * 1.25, 60.0, 190.0);
    const dir = this.sunDirection();
    // Stepped a texel at a time across the light's own frame, so the map's
    // edges do not crawl as the view slides.
    const right = new Vector3().crossVectors(dir, new Vector3(0, 1, 0)).normalize();
    const up = new Vector3().crossVectors(right, dir).normalize();
    const texel = (reach * 2) / size;
    const focus = this.fpv !== null ? new Vector3(this.fpv.position.x, 0, this.fpv.position.z) : new Vector3(rig.position.x, 0, rig.position.z);
    const fx = Math.round(focus.dot(right) / texel) * texel;
    const fy = Math.round(focus.dot(up) / texel) * texel;
    const fz = focus.dot(dir);
    focus.set(0, 0, 0).addScaledVector(right, fx).addScaledVector(up, fy).addScaledVector(dir, fz);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(dir, -(reach + 160));
    const cam = sun.shadow.camera;
    if (cam.right !== reach) {
      cam.left = -reach;
      cam.right = reach;
      cam.top = reach;
      cam.bottom = -reach;
      cam.near = 1;
      cam.far = reach * 2 + 320;
      cam.updateProjectionMatrix();
    }
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
  }

  // ---- Animation by how much it shows ----

  /**
   * Advances each person's animation as closely as they are seen: every
   * frame when tall on screen, every second or fourth frame (by the time
   * owed, so the same speed) when small, not at all out of view. Staggered
   * by id so the small ones never all update on one frame.
   */
  private advancePeople(delta: number): void {
    this.animFrame += 1;
    const cam = this.fpv ?? this.camera;
    if (cam === null) {
      return;
    }
    cam.updateMatrixWorld(true);
    this.frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const pxPerM = this.viewSize.y / (2.0 * Math.tan(degToRad(cam.fov) / 2.0));
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const at = new Vector3();
    const probe = new Vector3();
    for (const id of this.live) {
      const player = this.people.get(id)?.player ?? null;
      const node = this.nodes.get(id);
      if (node === undefined || player === null || !node.visible) {
        continue;
      }
      node.getWorldPosition(at);
      // Seen if any of feet, waist or head is in view: close up, one of
      // them alone can fill the screen.
      const seen =
        this.frustum.containsPoint(probe.set(at.x, at.y + 0.1, at.z)) ||
        this.frustum.containsPoint(probe.set(at.x, at.y + 1.0, at.z)) ||
        this.frustum.containsPoint(probe.set(at.x, at.y + 1.8, at.z));
      this.seen.set(id, seen);
      if (!seen) {
        continue;
      }
      const tall = (1.8 * pxPerM) / Math.max(eye.distanceTo(probe.set(at.x, at.y + 1.0, at.z)), 0.1);
      const step = tall >= ANIM_FULL_PX ? 1 : tall >= ANIM_HALF_PX ? 2 : 4;
      this.stepOf.set(id, step);
      const owed = (this.owed.get(id) ?? 0) + delta;
      if ((step === 1 || (this.animFrame + hashString(id)) % step === 0) && owed >= 1.0 / ANIM_MAX_HZ) {
        player.mixer.update(owed);
        this.owed.set(id, 0);
      } else {
        this.owed.set(id, owed);
      }
    }
  }

  /** Whether `id` was in view when people were last animated (unknown: yes). */
  override isSeen(id: string): boolean {
    return this.seen.get(id) ?? true;
  }

  /** Every how many frames `id` need be moved: as often as it is animated. */
  override moveEvery(id: string): number {
    return this.stepOf.get(id) ?? 1;
  }

  override despawn(id: string): void {
    this.forget(id);
    super.despawn(id);
  }

  // ---- Rain ----

  override setRain(amount: number): void {
    super.setRain(amount);
    if (amount > 0.001 && this.rainNode === null) {
      this.rainNode = this.makeRain();
    }
    if (this.rainNode !== null) {
      this.rainNode.geometry.setDrawRange(0, Math.round(this.rainParticles() * clampf(amount, 0.0, 1.0)) * 2);
      this.rainNode.visible = amount > 0.001;
    }
    // The sky greys in whole steps, so easing rain never re-lights it each
    // frame.
    if (Math.abs(amount - this.skyRain) > 0.02 || (amount === 0.0 && this.skyRain !== 0.0)) {
      this.skyRain = amount;
      if (this.minutes >= 0) {
        this.setTimeOfDay(this.minutes);
      }
    }
    if (this.style.rain_streaks === true) {
      if (amount > 0.001 && this.streaks.length === 0 && !this.calm) {
        this.makeStreaks();
      }
      this.shadeStreaks();
    }
    if (this.style.wet_ground === true) {
      this.wetGround(amount);
    }
    if (amount > 0.15 !== this.umbrellasOpen) {
      this.updateUmbrellas();
    }
  }

  /** Paving and streets darken and turn glossy as they wet. */
  private wetGround(amount: number): void {
    if (this.wet.size === 0 && this.world !== null && amount > 0.001) {
      for (const m of materialsUnder(this.world)) {
        if (m instanceof MeshStandardMaterial && !this.wet.has(m) && WET_MATERIALS.some((w) => m.name.startsWith(w))) {
          this.wet.set(m, [StylePack.original(m, "roughness", m.roughness), StylePack.original(m, "albedo", m.color.clone())]);
        }
      }
    }
    const k = clampf(amount, 0.0, 1.0);
    const dry = { r: 0, g: 0, b: 0 };
    for (const [m, was] of this.wet) {
      m.roughness = lerpf(was[0], 0.1, k);
      // Godot's Color.darkened, on the colour as the page shows it.
      was[1].getRGB(dry, "srgb");
      m.color.setRGB(dry.r * (1.0 - 0.3 * k), dry.g * (1.0 - 0.3 * k), dry.b * (1.0 - 0.3 * k), "srgb");
    }
  }

  /** The materials rain wets, once it has (their dry roughness and colour kept). */
  wetMaterials(): MeshStandardMaterial[] {
    return [...this.wet.keys()];
  }

  /** The streaks as strong as the rain, and stronger after dark. */
  private shadeStreaks(): void {
    const night = this.minutes >= 0 && (this.minutes >= 1080 || this.minutes < 390);
    this.streaksShown = this.rain > 0.1 && !this.calm;
    this.streakTransparency = 1.0 - clampf(this.rain, 0.0, 1.0) * (night ? 0.85 : 0.35);
    if (this.streakNode !== null) {
      this.streakNode.visible = this.streaksShown;
      (this.streakNode.material as ShaderMaterial).uniforms.cityStreak.value = 1.0 - this.streakTransparency;
    }
  }

  /**
   * A stretched glow on the ground under each lamp: the long reflection wet
   * paving throws, turned toward the camera. Godot draws a quad a lamp and
   * turns each every frame; here they are one instanced mesh, and each is
   * turned where it is drawn, from where the camera stands.
   */
  private makeStreaks(): void {
    const glow = colour(this.rgb(String(this.style.palette?.lamp_glow ?? "#FFE3A6")));
    const quad = new PlaneGeometry(0.5, 3.0);
    // Flat on the ground, its length along z (a QuadMesh facing up).
    quad.rotateX(-Math.PI / 2);
    const lamps = this.lamps.filter((lamp) => lamp.kind !== "tram");
    const bases = new Float32Array(lamps.length * 3);
    lamps.forEach((lamp, k) => {
      const base = new Vector3(lamp.at.x, 0.03, lamp.at.z);
      this.streaks.push(base);
      bases.set([base.x, base.y, base.z], k * 3);
    });
    quad.setAttribute("cityBase", new InstancedBufferAttribute(bases, 3));
    const m = flatOut(
      new ShaderMaterial({
        uniforms: { cityGlowColour: { value: glow }, cityStreak: { value: 0.0 } },
        vertexShader: /* glsl */ `
attribute vec3 cityBase;
varying vec2 vUv;
void main() {
	vUv = uv;
	// The streak runs from under the lamp toward the viewer.
	vec2 toCam = normalize( cameraPosition.xz - cityBase.xz );
	vec3 at = cityBase + vec3( toCam.x, 0.0, toCam.y ) * ( 1.5 + position.z ) + vec3( toCam.y, 0.0, - toCam.x ) * position.x;
	gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
}`,
        fragmentShader: /* glsl */ `
uniform vec3 cityGlowColour;
uniform float cityStreak;
varying vec2 vUv;
void main() {
	// A radial gradient from the middle: 0.9 there, nothing at the edge.
	float fade = 0.9 * ( 1.0 - clamp( distance( vUv, vec2( 0.5 ) ) / 0.5, 0.0, 1.0 ) );
	gl_FragColor = vec4( cityGlowColour, fade * cityStreak );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        fog: false,
      }),
    );
    const node = unbatched(new InstancedMesh(quad, m, lamps.length));
    node.name = "Streaks";
    node.frustumCulled = false;
    node.castShadow = false;
    node.renderOrder = 4;
    (this.world as Group).add(node);
    this.streakNode = node;
  }

  /**
   * How many streaks fall at full rain: RAIN_STREAKS, or a quarter of them
   * in calm mode.
   */
  rainParticles(): number {
    return this.calm ? Math.max(1, idiv(RAIN_STREAKS, 4)) : RAIN_STREAKS;
  }

  /**
   * Streaks falling through a box round the view: thin and upright, lit by
   * nothing, pale against dark and dark against sky. Godot draws each as a
   * narrow quad from a particle system; here each is a line 55 cm long,
   * placed by a number of its own and moved in the vertex shader, which a
   * line an 18 mm quad would be at these distances anyway.
   */
  private makeRain(): LineSegments {
    const count = this.rainParticles();
    const seeds = new Float32Array(count * 2 * 3);
    const ends = new Float32Array(count * 2);
    for (let k = 0; k < count; k++) {
      // The same three numbers at both ends of a streak, from its number.
      const a = (hashInt(k * 3 + 1) % 100000) / 100000;
      const b = (hashInt(k * 3 + 2) % 100000) / 100000;
      const c = (hashInt(k * 3 + 3) % 100000) / 100000;
      seeds.set([a, b, c, a, b, c], k * 6);
      ends.set([0, 1], k * 2);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(seeds, 3));
    g.setAttribute("end", new BufferAttribute(ends, 1));
    const c = colour(this.rgb(String(this.style.palette?.rain ?? "#C8D6E4")));
    const m = new LineBasicMaterial({ color: c, transparent: true, opacity: 0.38, depthWrite: false, fog: false });
    m.customProgramCacheKey = (): string => "city-rain";
    m.onBeforeCompile = (shader): void => {
      shader.uniforms.rainClock = this.rainUniforms.rainClock;
      shader.uniforms.rainBox = this.rainUniforms.rainBox;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float end;\nuniform float rainClock;\nuniform vec4 rainBox;")
        .replace(
          "#include <begin_vertex>",
          // A streak falls 16 to 20 m a second through 26 m, drifting a
          // little east, and starts over at the top.
          /* glsl */ `
          float speed = mix( 16.0, 20.0, position.z );
          float fall = mod( rainClock * speed + position.z * 26.0 + position.x * 7.0, 26.0 );
          vec3 transformed = vec3(
            rainBox.x + ( position.x * 2.0 - 1.0 ) * rainBox.w + fall * 0.08,
            rainBox.y - fall + end * 0.55,
            rainBox.z + ( position.y * 2.0 - 1.0 ) * rainBox.w + fall * 0.03 );
          `,
        );
    };
    const node = unbatched(new LineSegments(g, flatOut(m)));
    node.name = "Rain";
    node.frustumCulled = false;
    node.renderOrder = 5;
    this.add(node);
    return node;
  }

  /** The rain's clock, and the box it falls through: its middle (x, the top's y, z) and its half-width. */
  private readonly rainUniforms = { rainClock: { value: 0 }, rainBox: { value: new Vector4(0, 18, 0, 30) } };

  /**
   * Keeps the rain over what the camera sees: round the rig's focus, wider
   * as it pulls back.
   */
  private followRain(delta: number): void {
    if (this.rainNode === null || !this.rainNode.visible || this.rig === null) {
      return;
    }
    this.rainClock += delta;
    this.rainUniforms.rainClock.value = this.rainClock;
    const reach = clampf(this.rig.distance * 0.7, 20.0, 80.0);
    const box = this.rainUniforms.rainBox.value;
    box.x = this.rig.position.x;
    box.y = this.rig.position.y + 18;
    box.z = this.rig.position.z;
    box.w = reach;
  }

  // ---- The map's base picture ----

  /**
   * Draws the district from straight above (see StylePack.requestMap): the
   * page's renderer draws this pack's world once more, in the frame after
   * the ask, through an orthographic camera over `extentM`, at `sizePx`,
   * and the picture is copied off. For that one drawing the people, the
   * rain, its streaks, the clouds and the cut-aways go, the roofs are on, and the light is the
   * style's map time without rain, at its map exposure, with no haze and
   * the sun's shadow over the whole district; straight after, the world is
   * put back as it was. A request made while one waits replaces it; one
   * answer comes. Godot draws it in a SubViewport sharing the world; a page
   * has one canvas, which the map covers while it is open (the main view
   * draws nothing then: see MapScreen.hold3d), so the picture is drawn on
   * it and the canvas is given back its size.
   */
  override requestMap(extentM: Rect2, sizePx: Vec2): void {
    if (this.world === null || this.parent === null) {
      return;
    }
    const w = Math.max(Math.round(sizePx.x), 1);
    const h = Math.max(Math.round(sizePx.y), 1);
    const cam = new OrthographicCamera(-(extentM.h * (w / h)) / 2, (extentM.h * (w / h)) / 2, extentM.h / 2, -extentM.h / 2, 0.05, MAP_EYE_M + MAP_SHADOW_BELOW_M);
    cam.name = "MapCamera";
    cam.position.set(extentM.center().x, MAP_EYE_M, extentM.center().y);
    // Straight down, with -Z (north) at the top of the picture.
    cam.rotation.set(-Math.PI / 2, 0, 0);
    cam.updateMatrixWorld(true);
    this.mapView = { camera: cam, extent: extentM.clone() };
    if (this.mapAsked === null) {
      if (typeof requestAnimationFrame === "function") {
        this.mapFrame = requestAnimationFrame(() => this.drawMap());
      } else {
        callDeferred(() => this.drawMap());
      }
    }
    this.mapAsked = new Vec2(w, h);
  }

  /** Called with the world set up for the map, just before it is drawn (Godot's frame_pre_draw, for the tests). */
  onMapDrawing: (() => void) | null = null;
  /** The size of the map picture asked for and not yet drawn, or null. */
  mapAsked: Vec2 | null = null;
  /** The render's camera and extent while one waits. */
  mapView: { camera: OrthographicCamera; extent: Rect2 } | null = null;
  private mapFrame = 0;
  /** What the render changed, as it was, to put back straight after (see hideForMap). */
  private mapSaved: Dict | null = null;

  /** Whether a waiting render can still be drawn: the pack is shown and staying, with its world. */
  private mapLive(): boolean {
    return this.mapAsked !== null && this.parent !== null && this.world !== null && this.mapView !== null;
  }

  /** Lets go of a waiting render without drawing it or answering. */
  private dropMap(): void {
    if (this.mapFrame !== 0 && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.mapFrame);
    }
    this.mapFrame = 0;
    this.mapAsked = null;
    this.mapView = null;
    this.mapSaved = null;
  }

  /** The frame after the ask: the world set up for the map, drawn, copied, put back, and the answer given. */
  private drawMap(): void {
    this.mapFrame = 0;
    if (!this.mapLive()) {
      this.dropMap();
      return;
    }
    this.hideForMap();
    this.onMapDrawing?.();
    this.takeMap();
  }

  /** Records what the render changes and sets the world up for the map. */
  hideForMap(): void {
    const shown = new Map<Object3D, boolean>();
    const toHide: Object3D[] = [...this.nodes.values(), ...this.clouds];
    for (const extra of [this.rainNode, this.streakNode]) {
      if (extra !== null) {
        toHide.push(extra);
      }
    }
    for (const n of toHide) {
      shown.set(n, n.visible);
    }
    const roofs: Dict[] = [];
    for (const [id, shell] of this.shells) {
      if (!(this.openIds.has(id) || shell.alpha !== shell.alphaTo || shell.alpha < 1)) {
        continue;
      }
      roofs.push({
        shell,
        shown: shell.roof.visible,
        alpha: shell.alpha,
        sides: Object.values(shell.sides).map((side) => [side.full, side.full.visible, side.low, side.low.visible]),
      });
    }
    const sun = this.sun;
    this.mapSaved = {
      shown,
      roofs,
      minutes: this.minutes,
      rain: this.rain,
      skyRain: this.skyRain,
      sun: sun === null ? null : { pitch: this.sunPitch, yaw: this.sunYaw, colour: sun.color.clone(), intensity: sun.intensity, cast: sun.castShadow, shadowsOn: this.shadowsOn, position: sun.position.clone(), target: sun.target.position.clone(), shadow: [sun.shadow.camera.left, sun.shadow.camera.right, sun.shadow.camera.top, sun.shadow.camera.bottom, sun.shadow.camera.near, sun.shadow.camera.far] },
      sky: this.sky === null ? null : { direction: this.sky.sunDirection.clone(), colour: this.sky.sunColour.clone() },
      fog: haze.cityFogRange.value.clone(),
      exposure: this.renderer?.toneMappingExposure ?? this.exposure,
    };
    // The light first: the rain it would be dimmed by goes, then the time.
    this.setRain(0.0);
    this.setTimeOfDay(this.mapMinutes());
    for (const n of toHide) {
      n.visible = false;
    }
    for (const r of roofs) {
      const shell = r.shell as Shell;
      shell.roof.visible = true;
      shell.alpha = 1;
      this.drawRoof(shell);
      for (const side of r.sides as [Object3D, boolean, Object3D, boolean][]) {
        side[0].visible = true;
        side[2].visible = false;
      }
    }
    // The camera is far above: the haze that sets the far city back would
    // veil it all, and the sun's shadows reach over the whole district.
    haze.cityFogRange.value.z = 0;
    if (this.renderer !== null) {
      this.renderer.toneMappingExposure = this.exposure * this.mapExposure();
    }
    if (sun !== null && this.mapView !== null) {
      sun.castShadow = true;
      const extent = this.mapView.extent;
      const reach = Math.max(extent.w, extent.h) / 2 + 10;
      const dir = this.sunDirection();
      const focus = new Vector3(extent.center().x, 0, extent.center().y);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(dir, -(reach + MAP_EYE_M));
      const c = sun.shadow.camera;
      c.left = -reach;
      c.right = reach;
      c.top = reach;
      c.bottom = -reach;
      c.near = 1;
      c.far = reach * 2 + MAP_EYE_M + MAP_SHADOW_BELOW_M;
      c.updateProjectionMatrix();
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
    }
  }

  /** Draws the picture, copies it, puts the world back as it was, and answers. */
  takeMap(): void {
    if (!this.mapLive() || this.mapSaved === null) {
      this.dropMap();
      return;
    }
    const size = this.mapAsked as Vec2;
    const view = this.mapView as { camera: OrthographicCamera; extent: Rect2 };
    // Without a renderer nothing is drawn (the unit tests), and a canvas
    // may give back no picture: the answer is then a plain stand-in of the
    // size, which the host does not keep, so the next opening asks again.
    let picture: MapPicture | null = null;
    const renderer = this.renderer;
    if (renderer !== null && typeof document !== "undefined") {
      let root: Object3D = this;
      while (root.parent !== null) {
        root = root.parent;
      }
      const was = new Vector2();
      renderer.getSize(was);
      const ratio = renderer.getPixelRatio();
      renderer.setPixelRatio(1);
      renderer.setSize(size.x, size.y, false);
      renderer.render(root, view.camera);
      const canvas = document.createElement("canvas");
      canvas.width = size.x;
      canvas.height = size.y;
      const g = canvas.getContext("2d");
      if (g !== null) {
        g.drawImage(renderer.domElement, 0, 0, size.x, size.y, 0, 0, size.x, size.y);
        picture = { canvas, width: size.x, height: size.y, colour: "", standIn: false };
      }
      renderer.setPixelRatio(ratio);
      renderer.setSize(was.x, was.y, false);
    }
    if (picture === null) {
      picture = StylePack.standIn(plainPicture(size.x, size.y, String(this.style.map?.letterbox ?? MAP_LETTERBOX)));
    }
    this.restoreAfterMap();
    this.dropMap();
    this.mapReady.emit(picture);
  }

  /** Puts back everything hideForMap changed, as it was saved. */
  restoreAfterMap(): void {
    const saved = this.mapSaved;
    if (saved === null) {
      return;
    }
    this.setRain(saved.rain);
    this.skyRain = saved.skyRain;
    if (saved.minutes >= 0) {
      this.setTimeOfDay(saved.minutes);
    }
    const sun = this.sun;
    if (sun !== null && saved.sun !== null) {
      this.sunPitch = saved.sun.pitch;
      this.sunYaw = saved.sun.yaw;
      sun.color.copy(saved.sun.colour);
      sun.intensity = saved.sun.intensity;
      sun.castShadow = saved.sun.cast;
      this.shadowsOn = saved.sun.shadowsOn;
      sun.position.copy(saved.sun.position);
      sun.target.position.copy(saved.sun.target);
      const c = sun.shadow.camera;
      [c.left, c.right, c.top, c.bottom, c.near, c.far] = saved.sun.shadow;
      c.updateProjectionMatrix();
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
    }
    if (this.sky !== null && saved.sky !== null) {
      this.sky.sunDirection.copy(saved.sky.direction);
      this.sky.sunColour.copy(saved.sky.colour);
    }
    haze.cityFogRange.value.copy(saved.fog);
    if (this.renderer !== null) {
      this.renderer.toneMappingExposure = saved.exposure;
    }
    for (const r of saved.roofs as Dict[]) {
      const shell = r.shell as Shell;
      shell.roof.visible = r.shown;
      shell.alpha = r.alpha;
      this.drawRoof(shell);
      for (const side of r.sides as [Object3D, boolean, Object3D, boolean][]) {
        side[0].visible = side[1];
        side[2].visible = side[3];
      }
    }
    for (const [n, on] of saved.shown as Map<Object3D, boolean>) {
      n.visible = on;
    }
    this.mapSaved = null;
  }

  override teardown(): void {
    // What the pack made for drawing is let go with it: the merged meshes
    // of what stood still, and the instanced copies' own buffers. The kit's
    // meshes and materials are the loader's, shared by the next pack built.
    this.traverse((node) => {
      if (node instanceof InstancedMesh) {
        node.dispose();
      } else if (node.parent?.userData.batch === true && (node as Mesh).isMesh === true) {
        (node as Mesh).geometry.dispose();
      }
    });
    this.dropMap();
    this.lampGrid?.dispose();
    this.screen?.dispose();
    this.screen = null;
    for (const map of this.iconMaps.values()) {
      map.dispose();
    }
    this.iconMaps.clear();
    super.teardown();
    this.screenFaces.clear();
    this.screenIdle = null;
    this.screenGlow = null;
    this.screenLive = null;
    this.softChunks = [];
    this.people.clear();
    this.live.clear();
    this.owed.clear();
    this.rainNode = null;
    this.skyRain = 0;
    this.planting = [];
    this.planted.clear();
    this.plantShadowAt = new Vec2(Infinity, Infinity);
    this.indoorRects = [];
    this.umbrellasOpen = false;
    this.streaks = [];
    this.streakNode = null;
    this.streaksShown = false;
    this.streakTransparency = 1;
    for (const [m, was] of this.wet) {
      m.roughness = was[0];
      m.color.copy(was[1]);
    }
    this.wet.clear();
    this.clouds = [];
    this.boats = [];
    this.farPlanting.length = 0;
    this.ranged.length = 0;
    this.lamps = [];
    this.lampGrid?.clear();
    this.roomRects.clear();
    this.shells.clear();
    this.footprints.clear();
    this.facilityOf.clear();
    this.wallOf.clear();
    this.trams.clear();
    this.camera = null;
    this.rig = null;
    this.sun = null;
    this.ambient = null;
    this.sky = null;
    this.world = null;
    this.bakedOnce = false;
  }

  /**
   * Called once the pack is the one shown. The world is built by now, and
   * the scenery with it: what stands still is folded into a few meshes
   * (core/static_batch.ts) before the first frame.
   */
  override onShown(): void {
    if (!this.bakedOnce && this.world !== null) {
      this.bakedOnce = true;
      this.baked = bake(this);
    }
    this.shadowQuality();
    // A pack without antialiasing of its own draws at the project's, which
    // is none; a pack with its own sets it after this.
    if (this.screen !== null) {
      this.screen.msaa = MSAA_DISABLED;
      this.screen.fxaa = false;
      this.screen.attach(this);
    }
    this.applyLook();
  }

  // ---- Scenery and buildings ----

  override makeScenery(item: Dict): Object3D | null {
    const town = this.town as KitTown;
    let node: Object3D;
    const pts = CityGeometry.sceneryPoints(item);
    switch (String(item.kind ?? "")) {
      case "water":
        node = town.water(CityGeometry.rectM(item.rect));
        break;
      case "bridge":
        node = town.bridge(pts[0], pts[1], {
          width: Number(item.width ?? 400) / 100.0,
          height: Number(this.style.bridge_deck ?? 0.0),
          deck: this.roomUnder(pts[0].add(pts[1]).div(2.0)),
        });
        break;
      case "street":
        node = town.street(pts, Number(item.width ?? 400) / 100.0);
        break;
      case "fence":
        node = this.fence(pts);
        break;
      default:
        return null;
    }
    node.name = "Scenery_" + String(item.kind ?? "");
    return node;
  }

  /**
   * The rectangle (metres) of the room whose floor holds `p`, or an empty
   * one.
   */
  private roomUnder(p: Vec2): Rect2 {
    for (const id of [...this.roomRects.keys()].sort()) {
      const r = CityGeometry.rectM((this.roomRects.get(id) as Dict).rect);
      if (r.hasPoint(p)) {
        return r;
      }
    }
    return new Rect2();
  }

  /**
   * A railing along `pts` from the style's `railing` (two metres a module,
   * its post at the -x end) and `railing-post` props, batched. A fence runs
   * along the edge of the walkable ground, so it stands just off it, on the
   * side no room covers: its pieces' walking-band slice then keeps clear of
   * the floor's cells (spec §1).
   */
  private fence(pts: readonly Vec2[]): Object3D {
    const town = this.town as KitTown;
    const node = new Group();
    const f = CityGeometry.fence(pts, 2.0);
    const rail = String(this.resolve("props", "railing").scene ?? "");
    const post = String(this.resolve("props", "railing-post").scene ?? "");
    let depth = 0.0;
    for (const piece of [rail, post]) {
      const box = town.bandBox(piece);
      depth = Math.max(depth, Math.max(box.endY, -box.y));
    }
    const rails: Matrix4[] = [];
    const outs: Vec2[] = [];
    for (const m of f.modules) {
      const out = this.offTheFloor(m.centre, m.dir).mul(depth + FENCE_CLEAR);
      outs.push(out);
      const at = m.centre.add(out);
      const basis = scaled(rotY(Math.atan2(-m.dir.y, m.dir.x)), new Vector3(m.length / 2.0, 1, 1));
      rails.push(xform(basis, new Vector3(at.x, this.deckAt(at), at.y)));
    }
    // The end posts stand just inside the run's ends too, where its line
    // meets the floor it edges.
    const posts: Matrix4[] = [];
    for (let k = 0; k < f.posts.length; k++) {
      const m = f.modules[k === 0 ? 0 : f.modules.length - 1];
      const inward = m.dir.mul((depth + FENCE_CLEAR) * (k === 0 ? 1.0 : -1.0));
      const p = f.posts[k].add(k === 0 ? outs[0] : outs[outs.length - 1]).add(inward);
      posts.push(new Matrix4().makeTranslation(p.x, this.deckAt(p), p.y));
    }
    if (rails.length > 0) {
      node.add(town.tiles(rail, rails, "Railing", true));
    }
    if (posts.length > 0) {
      node.add(town.tiles(post, posts, "Posts", true));
    }
    return node;
  }

  /**
   * The unit way across a fence run through `p` along `dir` toward the side
   * no room's floor covers; zero when rooms (or none) lie either side.
   */
  private offTheFloor(p: Vec2, dir: Vec2): Vec2 {
    const across = new Vec2(-dir.y, dir.x);
    const left = !this.roomUnder(p.add(across.mul(0.3))).hasArea();
    const right = !this.roomUnder(p.sub(across.mul(0.3))).hasArea();
    if (left === right) {
      return new Vec2();
    }
    return left ? across : across.mul(-1);
  }

  /** The district's heart (the square's centre), which blocks face. */
  private heart(): Vec2 {
    const plaza = this.roomRects.get("room:plaza");
    return plaza !== undefined ? CityGeometry.rectM(plaza.rect).center() : new Vec2();
  }

  // ---- Transit: rails and trams ----

  /**
   * A track's rails (and catenary, where the town draws one), laid the way
   * its trams run, so the westbound track's poles stand south of it and the
   * eastbound's north: both outside the pair.
   */
  override makeTrack(line: Dict, index: number): Object3D | null {
    const points = CityGeometry.trackPoints(line, index).map((p) => p.div(100.0));
    if (points.length < 2) {
      return null;
    }
    if (index === 1) {
      points.reverse();
    }
    return (this.town as KitTown).tramLine(points);
  }

  /**
   * The kit's tram behind the node's origin (its front), running along the
   * node's x, fitted to the line's vehicle length at the kit's own width,
   * with its glass see-through, its doors, roof and lights found, and three
   * lights inside it for the night.
   */
  override makeVehicle(view: Dict): Object3D {
    const id: string = view.id;
    const root = unbatched(new Group());
    const body = (this.town as KitTown).tram();
    const length = Number(CityGeometry.lineOf(this.manifest, String(view.line ?? "")).vehicle?.length ?? 2050) / 100.0;
    const box = boundsOf(body);
    if (!box.isEmpty() && box.max.x - box.min.x > 0.0) {
      body.scale.x *= length / (box.max.x - box.min.x);
    }
    body.position.x = -length / 2.0;
    root.add(body);
    // The kit piece may stand a little up in its node (the voxel tram does).
    const lift = body.children.length > 0 ? body.children[0].position.y : 0.0;
    const floorM = Number(StylePack.tramLayout().floor_cm ?? 40) / 100.0 + lift;
    root.userData.floorM = floorM;
    const t: Tram = {
      body,
      floor: floorM,
      leaves: [],
      roof: [],
      roofNodes: [],
      parts: [],
      glows: [],
      glowAt: [],
      door: -1.0,
      doorTo: 0.0,
      side: 0,
      roofShown: 1.0,
      opacity: -1.0,
      key: -1.0,
      inside: new Box3(),
      ridersShown: true,
      ridersFar: null,
    };
    const slide = Number(StylePack.tramLayout().door_slide_cm ?? 60) / 100.0;
    const bodyMatrix = localMatrix(body).clone();
    for (const g of meshNodes(body)) {
      const name = nameOf(g);
      for (const s of surfacesOf(g)) {
        this.seeThrough(s.material as MeshStandardMaterial);
      }
      const drawn = drawMerged(surfacesOf(g), `tram|${name}`);
      if (name === "roof" || name === "lights") {
        t.roof.push(...drawn);
        t.roofNodes.push(g);
      } else {
        t.parts.push(...drawn);
      }
      if (name.startsWith("door_")) {
        const bits = name.split("_");
        t.leaves.push({ node: g, side: bits[1], leaf: bits[3], rest: g.position.clone(), dir: new Vector3(bits[3] === "fore" ? slide : -slide, 0, 0) });
      } else if (name !== "roof" && name !== "lights") {
        t.inside.union(meshAabb(g).applyMatrix4(bodyMatrix.clone().multiply(matrixIn(g, body))));
      }
    }
    for (let k = 0; k < 3; k++) {
      const at = new Vector3((-length * (1.0 + 2.0 * k)) / 6.0, floorM + 1.9, 0);
      t.glowAt.push(at);
      t.glows.push(this.addLamp(at, TRAM_GLOW_RANGE_M, { r: 1.0, g: 0.86, b: 0.64 }, id, "tram"));
    }
    this.trams.set(id, t);
    this.lightTram(t);
    return root;
  }

  /**
   * Makes a tram's glass see-through (once: the kit's material is shared).
   * At night it shows the lit inside rather than glowing itself, as a
   * building's windows do.
   */
  private seeThrough(m: MeshStandardMaterial): void {
    if (!(m instanceof MeshStandardMaterial) || !m.name.startsWith("glass")) {
      return;
    }
    // Each new tram's kit piece hands its glass to the night's list again.
    if (this.town !== null) {
      const at = this.town.glassMaterials.indexOf(m);
      if (at >= 0) {
        this.town.glassMaterials.splice(at, 1);
      }
    }
    m.emissiveIntensity = 0.0;
    if (m.userData.tramGlass === true) {
      return;
    }
    m.userData.tramGlass = true;
    m.userData.special = true;
    m.emissive.setRGB(0, 0, 0);
    m.transparent = true;
    m.opacity = TRAM_GLASS_ALPHA;
    m.depthWrite = false;
    m.needsUpdate = true;
  }

  override vehicleParent(): Object3D {
    return this.world ?? this;
  }

  override placeVehicle(id: string, posCm: Vec2, heading: number): void {
    super.placeVehicle(id, posCm, heading);
    const node = this.vehicleNodes.get(id);
    if (node === undefined) {
      return;
    }
    node.position.set(posCm.x / 100.0, this.deckAt(posCm.div(100.0)), posCm.y / 100.0);
    // Heading is clockwise from north; the node runs along its own x.
    node.rotation.y = degToRad(90.0 - heading);
    const t = this.trams.get(id);
    if (t !== undefined && this.lampGrid !== null) {
      const m = localMatrix(node);
      const at = new Vector3();
      for (let k = 0; k < t.glows.length; k++) {
        at.copy(t.glowAt[k]).applyMatrix4(m);
        this.lampGrid.move(t.glows[k], at.x, at.y, at.z);
      }
    }
    this.fadeTram(id);
  }

  override seatRider(id: string, localCm: Vec2): void {
    const node = this.nodes.get(id);
    if (node === undefined) {
      return;
    }
    // The vehicle's left is its -z; a person faces its own -z, so a quarter
    // turn faces them along the vehicle's x, the way it runs. They stand on
    // its floor.
    const t = this.trams.get(this.riders.get(id) ?? "");
    const floorM = t?.floor ?? Number(StylePack.tramLayout().floor_cm ?? 40) / 100.0;
    node.position.set(localCm.x / 100.0, floorM, -localCm.y / 100.0);
    node.rotation.set(0, -Math.PI / 2.0, 0);
    node.scale.set(1, 1, 1);
    // Nobody holds an umbrella up inside.
    const rider = this.people.get(id);
    if (rider !== undefined) {
      this.showUmbrella(rider, false);
    }
    this.hideStatus(id);
    this.rideCheaply(id, true);
    this.poseOnce(id);
    if (t !== undefined) {
      this.fadeRider(id, Math.max(0.0, t.opacity));
      node.visible = t.ridersShown;
      this.riderLod(id, t.ridersFar ?? false);
    }
  }

  override stepOff(id: string): void {
    const wasAboard = this.riders.has(id);
    super.stepOff(id);
    const node = this.nodes.get(id);
    if (node !== undefined) {
      if (wasAboard) {
        this.rideCheaply(id, false);
        this.riderLod(id, null);
        node.visible = true;
        if (this.people.get(id)?.player) {
          this.live.add(id);
          this.owed.set(id, 0.0);
        }
      }
      this.setPresence(id, this.headlines.get(id) ?? "Unknown");
    }
  }

  /**
   * Poses rider `id` in its clip now, the clip's blend run out, and takes it
   * off the per-frame list: aboard it holds that pose (see advancePeople).
   */
  private poseOnce(id: string): void {
    const player = this.people.get(id)?.player ?? null;
    if (player === null) {
      return;
    }
    this.live.delete(id);
    player.mixer.update(BLEND_S + (this.owed.get(id) ?? 0.0));
    this.owed.set(id, 0.0);
  }

  /**
   * Draws rider `id` with no shadow aboard (`on`), or casting shadows as a
   * walker again.
   */
  private rideCheaply(id: string, on: boolean): void {
    const person = this.people.get(id);
    if (person === undefined) {
      return;
    }
    const body = Pack3D.bodyOf(person);
    if (on && person.castBefore === null) {
      person.castBefore = body.map((m) => m.castShadow);
      for (const m of body) {
        m.castShadow = false;
      }
    } else if (!on && person.castBefore !== null) {
      body.forEach((m, k) => {
        m.castShadow = person.castBefore?.[k] ?? true;
      });
      person.castBefore = null;
    }
  }

  /**
   * Shows rider `id`, where its kit has a far body, by that body alone when
   * its tram is further off than RIDER_FAR_M (`far` true) or by its near
   * parts (`far` false), as animateVehicles finds the tram. With `far` null
   * (off the tram) it takes the walkers' rule again: its near parts up to
   * FAR_M, its far body beyond. A kit with no far body sheds the rider's
   * small parts (FAR_SHED) in a far tram instead.
   */
  private riderLod(id: string, far: boolean | null): void {
    const person = this.people.get(id);
    if (person === undefined) {
      return;
    }
    if (person.far !== null) {
      person.aboard = far;
      // Aboard, the far body shows from any distance its tram says; off it,
      // from FAR_M again.
      person.far.node.userData.rangeBegin = far !== null ? 0.0 : FAR_M;
      if (far !== null) {
        this.showFar(person, far);
      }
      return;
    }
    const shed = far === true;
    let changed = false;
    for (const part of FAR_SHED) {
      const g = findChild(person.model, part);
      if (g === null || !isMeshNode(g)) {
        continue;
      }
      if (shed && g.userData.shownNear === undefined) {
        g.userData.shownNear = g.visible;
        changed = changed || g.visible;
        g.visible = false;
      } else if (!shed && g.userData.shownNear !== undefined) {
        const was = Boolean(g.userData.shownNear);
        changed = changed || g.visible !== was;
        g.visible = was;
        delete g.userData.shownNear;
      }
    }
    if (changed) {
      this.redraw(id);
    }
  }

  /**
   * Draws `id` again from the parts it shows now (see core/merge.ts): the
   * merged meshes are made afresh, casting and faded as the old ones were.
   */
  private redraw(id: string): void {
    const person = this.people.get(id);
    if (person === undefined) {
      return;
    }
    const opacity = person.drawn.length > 0 ? opacityOf(person.drawn[0]) : 1;
    for (const m of Pack3D.bodyOf(person)) {
      if (m.userData.drawn === true) {
        m.removeFromParent();
      }
    }
    // What a style drew round the body goes with it, and is drawn anew.
    for (const m of [...person.lines, ...(person.far?.lines ?? [])]) {
      m.removeFromParent();
    }
    person.lines = [];
    for (const node of meshNodes(person.model, true)) {
      for (const surface of surfacesOf(node)) {
        surface.layers.set(0);
      }
    }
    const open = person.umbrella?.node.userData.open === true;
    if (person.umbrella !== null) {
      person.umbrella.node.visible = open;
    }
    person.far = null;
    person.umbrella = null;
    this.drawPerson(person);
    if (person.umbrella !== null) {
      this.showUmbrella(person, open);
    }
    const body = Pack3D.bodyOf(person);
    if (person.castBefore !== null) {
      // Riding: no shadow aboard, and casting again once off.
      person.castBefore = body.map(() => true);
      for (const m of body) {
        m.castShadow = false;
      }
    }
    if (opacity < 1) {
      this.fadeBody(person, opacity);
    }
  }

  /**
   * A rider's status glyph is drawn over everything, so it would show
   * through the tram's roof: it is hidden while it rides.
   */
  private hideStatus(id: string): void {
    const person = this.people.get(id);
    if (person !== undefined) {
      person.icon.visible = false;
      person.glyph.show(false);
    }
  }

  override setDoors(id: string, open: boolean): void {
    super.setDoors(id, open);
    const t = this.trams.get(id);
    if (t === undefined) {
      return;
    }
    t.doorTo = open ? 1.0 : 0.0;
    if (open || t.door < 0.0) {
      t.side = this.doorSide(id);
    }
    // A tram drawn with its doors already open or shut shows them so at once.
    if (t.door < 0.0) {
      t.door = t.doorTo;
      this.placeLeaves(t);
    }
  }

  override doorLeaves(id: string): Dict[] {
    return (this.trams.get(id)?.leaves ?? []) as unknown as Dict[];
  }

  override doorAmount(id: string): number {
    return Math.max(0.0, this.trams.get(id)?.door ?? 0.0);
  }

  /** How much of tram `id`'s roof is shown, 0 faded away to 1 whole. */
  roofShown(id: string): number {
    return this.trams.get(id)?.roofShown ?? 1.0;
  }

  /**
   * Whether a tram's roof is cut away: in an overhead view (pitched down
   * past ROOF_CUT_PITCH) within ROOF_CUT_M, or with the camera inside the
   * tram, unless roofs are kept on.
   */
  static roofCut(pitch: number, distance: number, cameraInside: boolean, keep: boolean): boolean {
    if (keep) {
      return false;
    }
    return cameraInside || (pitch <= ROOF_CUT_PITCH && distance <= ROOF_CUT_M);
  }

  override animateVehicles(delta: number): void {
    const rig = this.rig;
    const cam = rig !== null && this.fpv === null ? rig.cameraPosition() : null;
    // Where the picture is seen from, for hiding riders nobody could see.
    const eye = this.fpv !== null ? this.fpv.position.clone() : cam;
    for (const [id, t] of this.trams) {
      if (t.door >= 0.0 && t.door !== t.doorTo) {
        t.door = moveToward(t.door, t.doorTo, delta > 0.0 ? delta / DOOR_S : 0.0);
        this.placeLeaves(t);
      }
      let inside = false;
      const node = this.vehicleNodes.get(id);
      let local: Vector3 | null = null;
      if (eye !== null && node !== undefined) {
        local = eye.clone().applyMatrix4(localMatrix(node).clone().invert());
        inside = cam !== null && t.inside.clone().expandByScalar(0.1).containsPoint(local);
      }
      const cut = rig !== null && Pack3D.roofCut(rig.pitch, rig.distance, inside, this.keepRoofs || this.fpv !== null);
      const want = cut ? 0.0 : 1.0;
      if (t.roofShown !== want) {
        t.roofShown = moveToward(t.roofShown, want, delta > 0.0 ? delta / ROOF_FADE_S : 0.0);
        t.opacity = -1.0;
      }
      this.fadeTram(id);
      if (local !== null) {
        const seenFrom = Pack3D.seenFrom(t.inside, local);
        this.showRiders(id, t, Pack3D.ridersSeen(t.roofShown, seenFrom.x, seenFrom.y));
        const far = seenFrom.x > RIDER_FAR_M;
        if (t.ridersFar !== far) {
          t.ridersFar = far;
          for (const [rider, vehicle] of this.riders) {
            if (vehicle === id) {
              this.riderLod(rider, far);
            }
          }
        }
      }
    }
  }

  /**
   * Whether a tram's riders can be seen, `roof` being how much of its roof
   * is shown (0 to 1), from `distanceM` off, `elevationDeg` above the
   * horizontal: with the roof faded at all; within RIDER_SEEN_M (inside it,
   * or near enough to see in anyhow); or through its side windows, from
   * below RIDER_ROOF_DEG and within RIDER_TINY_M.
   */
  static ridersSeen(roof: number, distanceM: number, elevationDeg: number): boolean {
    if (roof < 1.0 || distanceM <= RIDER_SEEN_M) {
      return true;
    }
    return elevationDeg < RIDER_ROOF_DEG && distanceM <= RIDER_TINY_M;
  }

  /**
   * Where an eye at `local` (in the tram's own frame, metres) sees the box
   * `inside` from: x its distance from the box (0 inside it), y its
   * elevation above the horizontal from the box's middle, in degrees.
   */
  static seenFrom(inside: Box3, local: Vector3): Vec2 {
    const toEye = local.clone().sub(inside.getCenter(new Vector3()));
    const level = Math.hypot(toEye.x, toEye.z);
    return new Vec2(local.distanceTo(inside.clampPoint(local, new Vector3())), radToDeg(Math.atan2(toEye.y, level)));
  }

  /**
   * Shows or hides the riders of tram `id` (`t`, its parts) as `seen` says,
   * when that changes.
   */
  private showRiders(id: string, t: Tram, seen: boolean): void {
    if (t.ridersShown === seen) {
      return;
    }
    t.ridersShown = seen;
    for (const [rider, vehicle] of this.riders) {
      const node = this.nodes.get(rider);
      if (vehicle === id && node !== undefined) {
        node.visible = seen;
      }
    }
  }

  /**
   * Stands tram `t`'s door leaves as far open as its doors are, on the side
   * its platform is (both, at no known stop).
   */
  private placeLeaves(t: Tram): void {
    const amount = Math.max(0.0, t.door);
    for (const leaf of t.leaves) {
      const opens = t.side === 0 || t.side > 0 === (leaf.side === "left");
      leaf.node.position.copy(leaf.rest);
      if (opens) {
        leaf.node.position.addScaledVector(leaf.dir, amount);
      }
    }
  }

  /**
   * Shows tram `id` as faded as its place by the portals asks, and its roof
   * as far as it is shown; its riders fade with it.
   */
  private fadeTram(id: string): void {
    const t = this.trams.get(id);
    const node = this.vehicleNodes.get(id);
    if (t === undefined || node === undefined) {
      return;
    }
    const opacity = this.vehicleOpacity(id);
    const key = opacity * 2.0 + t.roofShown;
    if (t.opacity === opacity && t.key === key) {
      return;
    }
    t.opacity = opacity;
    t.key = key;
    node.visible = opacity > 0.001;
    setOpacity(t.parts, opacity);
    const roof = opacity * t.roofShown;
    setOpacity(t.roof, roof);
    for (const g of t.roofNodes) {
      g.visible = roof > 0.001;
    }
    for (const [rider, vehicle] of this.riders) {
      if (vehicle === id) {
        this.fadeRider(rider, opacity);
      }
    }
    this.lightTram(t);
  }

  private fadeRider(id: string, opacity: number): void {
    const person = this.people.get(id);
    if (person !== undefined) {
      // Godot shows the greater of its two transparencies: the lesser opacity.
      this.fadeBody(person, Math.min(person.own, opacity));
    }
  }

  /** How opaque `id`'s body is drawn now (1 whole). */
  bodyOpacity(id: string): number {
    const drawn = this.people.get(id)?.drawn ?? [];
    return drawn.length > 0 ? opacityOf(drawn[0]) : 1;
  }

  /** The meshes drawn for `id` (see core/merge.ts). */
  drawnFor(id: string): Mesh[] {
    return this.people.get(id)?.drawn ?? [];
  }

  /** Lights tram `t`'s inside at night, as the lamps are lit. */
  private lightTram(t: Tram): void {
    const on = this.lampsLit() && t.opacity !== 0;
    const energy = Number(this.style.lamp_energy ?? 2.4) * TRAM_GLOW_SHARE;
    for (const glow of t.glows) {
      this.lampGrid?.setEnergy(glow, on ? energy : 0.0);
    }
  }

  /** Whether the lamps are lit at the pack's minute. */
  lampsLit(): boolean {
    if (this.minutes < 0) {
      return false;
    }
    const dn: Dict = this.style.day_night ?? {};
    return this.minutes >= Math.trunc(dn.lamps_on_from ?? 1110) || this.minutes < Math.trunc(dn.lamps_off_at ?? 390);
  }

  override despawnVehicle(id: string): void {
    const t = this.trams.get(id);
    if (t !== undefined) {
      for (const glow of t.glows) {
        this.lampGrid?.remove(glow);
      }
      this.lamps = this.lamps.filter((lamp) => !t.glows.includes(lamp.index));
    }
    super.despawnVehicle(id);
    this.trams.delete(id);
  }

  /**
   * Open: the roof fades away and the façades facing the camera drop to low
   * walls. Closed: the whole building stands.
   */
  override applyOpen(id: string, open: boolean): void {
    const shell = this.shells.get(id);
    if (shell === undefined) {
      return;
    }
    const roofOn = !open || this.keepRoofs;
    const wasShown = shell.roofShown;
    shell.roofShown = roofOn;
    if (wasShown !== roofOn) {
      this.fadeRoof(shell, !roofOn);
    }
    const cam = this.cameraGroundPos();
    for (const side of Object.values(shell.sides)) {
      let near = false;
      if (open && cam !== null) {
        near = side.normal.dot(cam.div(100.0).sub(shell.centre)) > 0.0;
      }
      side.full.visible = !near;
      side.low.visible = near;
    }
  }

  /** Fades a roof out (then hides it) or back in over a quarter second. */
  private fadeRoof(shell: Shell, out: boolean): void {
    shell.alphaTo = out ? 0 : 1;
    // Not yet shown (a pack built and not yet on screen): at once.
    if (this.parent === null) {
      shell.alpha = shell.alphaTo;
      shell.roof.visible = !out;
      this.drawRoof(shell);
      return;
    }
    shell.roof.visible = true;
  }

  /** Moves every roof's fade on by `delta` seconds. */
  private fadeRoofs(delta: number): void {
    for (const shell of this.shells.values()) {
      if (shell.alpha === shell.alphaTo) {
        continue;
      }
      shell.alpha = moveToward(shell.alpha, shell.alphaTo, delta / ROOF_FADE_S);
      this.drawRoof(shell);
      if (shell.alpha <= 0) {
        shell.roof.visible = false;
      }
    }
  }

  private drawRoof(shell: Shell): void {
    const batch = batchOf(shell.roof);
    if (batch !== null) {
      setOpacity(batch.children as Mesh[], shell.alpha);
    }
  }

  /** How opaque building `id`'s roof is drawn now (1 whole, 0 gone). */
  roofAlpha(id: string): number {
    return this.shells.get(id)?.alpha ?? 1;
  }

  private refreshOpen(): void {
    for (const id of this.openIds) {
      this.applyOpen(id, true);
    }
  }

  override shellState(id: string): Dict {
    const shell = this.shells.get(id);
    if (shell === undefined) {
      return {};
    }
    return { roof: shell.roofShown };
  }
}
