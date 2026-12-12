// Follows city/godot/main.gd, as far as these phases go: boot into the
// title or straight into play as the launch options say, the projection's
// path into the scene, the frame, and the interface: the HUD, the screens
// (the title, the game menu, settings and rebinding, joining and the look,
// About, the style picker), the developer panel, and the router that sends
// keys, the mouse, controllers and touch to the top screen or to the world.
// The player: its steering is predicted every frame and each tick's steps
// go to the core just before the tick is stepped; a click walks it (Go);
// the prompt says what A does (see InteractionController); it rides the
// tram, sits, reads and uses things, and looks round in first person.
//
// One live district, simulated by the Rust world core in the page and drawn
// by the style pack shown. Every feed is a fixture, and the fixture notice
// says so on screen.
//
// The map opens over play, the game menu or the title, and the displays
// show their panels in the world at three distances and in the overlay;
// reading one opens its overlay once the core has the player reading. Using
// a workstation opens the station computer on the sample station, whose
// recording is fetched the first time a computer opens.

import "./core/ui/ui.css";
import { CustomToneMapping, PCFShadowMap, SRGBColorSpace, Scene, Vector3, WebGLRenderer } from "three";
import * as CityArgs from "./core/args";
import { setCatalogue } from "./core/catalogue";
import * as CityGeometry from "./core/city_geometry";
import { CityModule, CityWorld } from "./core/city_world";
import { FpvCamera } from "./core/fpv_camera";
import type { Dict } from "./core/gd";
import { Vec2, degToRad, fposmod, radToDeg } from "./core/gd";
import type { InputEvent } from "./core/input_router";
import { InputRouter, KEY, PadReader, fromKeyboard, fromMouseButton } from "./core/input_router";
import { Interact } from "./core/interact";
import { InteractionController } from "./core/interaction_controller";
import { Motion } from "./core/motion";
import { MapModel } from "./core/map/map_model";
import { MapScreen } from "./core/map/map_screen";
import { MapTheme } from "./core/map/map_theme";
import { NavQuery } from "./core/nav_query";
import { Player } from "./core/player";
import * as CityPaths from "./core/paths";
import { SceneModel } from "./core/scene_model";
import { ComputerScreen } from "./core/station/computer_screen";
import type { Desk } from "./core/station/computer_screen";
import { StationMonitor, usersByTarget } from "./core/station/monitor";
import { SampleSource, TimerClock, loadSampleFiles } from "./core/station/sample_source";
import type { StationClock } from "./core/station/sample_source";
import { DESKTOP_ONLY_NOTE } from "./core/station/source";
import type { StationSource } from "./core/station/source";
import { StyleHost } from "./core/style_host";
import { TramTimes } from "./core/tram_times";
import { DevPanel } from "./core/ui/dev_panel";
import { InputGlyphs } from "./core/ui/input_glyphs";
import { PanelScreen } from "./core/ui/panel_screen";
import { PlayHud } from "./core/ui/play_hud";
import type { Screen } from "./core/ui/screen";
import { ScreenStack } from "./core/ui/screen_stack";
import { AboutScreen } from "./core/ui/screens/about";
import { GameMenu } from "./core/ui/screens/game_menu";
import { JoinScreen } from "./core/ui/screens/join";
import { RebindScreen } from "./core/ui/screens/rebind";
import { SettingsScreen } from "./core/ui/screens/settings_screen";
import { StylePicker } from "./core/ui/screens/style_picker";
import { TitleScreen } from "./core/ui/screens/title";
import { MemoryStore, Settings } from "./core/ui/settings";
import { UiTheme } from "./core/ui/ui_theme";
import { WorldDriver } from "./core/world_driver";
import { Pack3D } from "./styles/pack_3d";
import { StylePack, WALK_CM_S } from "./styles/style_pack";

const BUILD_HINT = "The city's world module is not built.\nRun: city/scripts/build-web.sh\nthen reload this page.";
/** The sample panels the district's displays show, beside its manifest. */
const PANELS = ["panels/guild-hall.json", "panels/library-shelves.json", "panels/square-notices.json"];
/** The longest step of real time one frame takes: a page left in the background picks up where it was. */
const LONGEST_FRAME_S = 0.5;
/** How long the camera takes to fly down from the title (StylePack.FLIGHT_S). */
const FLIGHT_S = 1.2;
/** How long a spectator's view glides to a place the map's Go chose; calm mode cuts. */
const MAP_FLIGHT_S = 0.6;
/** What asking for first person says in a style drawn in 2D. */
export const FPV_2D_NOTE = "First-person view is available in the 3D styles.";
/**
 * How long a player stands still on the platform it stepped onto before
 * the tram is offered there.
 */
export const OFFER_AFTER_S = 5.0;
/** The notice when the world steps the player off the rails, having stood in a tram's way five ticks. */
export const STEPPED_ASIDE_NOTICE = "You stepped off the tracks for the tram";
/** What "Look at screen" says where the player may not watch. */
export const WATCH_REFUSED = "You can't see this screen.";

export class Main {
  driver = new WorldDriver(null);
  model = new SceneModel();
  motion = new Motion();
  host = new StyleHost();
  /** The station computer while it is open, else null. */
  computer: ComputerScreen | null = null;
  /** What every workstation's screen shows in the city: idle, in use, or the player's own computer (see StationMonitor). */
  monitor = new StationMonitor();
  /**
   * Where the station computer's stations come from, as last chosen
   * (main.gd's `station_source`): Sample station, made once and kept so it
   * remembers what the player did to it; null until its recording is in.
   */
  stationSourceNow: StationSource | null = null;
  /**
   * Reads a file of the sample station's recording, by its path in the
   * Godot project (`sample_station/station.json`): fetched from beside the
   * page, never before the first computer opens. Tests give their own.
   */
  readStationFile: (path: string) => Promise<Uint8Array | null> = async (path) => {
    try {
      const r = await fetch(CityPaths.base() + path);
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    } catch {
      return null;
    }
  };
  /** The sample station's clock: the page's timers in play; tests step their own. */
  stationClock: StationClock = new TimerClock();
  /** How long the recording took to come, in milliseconds, and how many bytes it was (-1 until it has). */
  stationLoadMs = -1;
  stationLoadBytes = -1;
  settings: Settings;
  glyphs = new InputGlyphs();
  readonly stack: ScreenStack;
  readonly hud: PlayHud;
  readonly dev: DevPanel;
  ui: UiTheme;
  router = new InputRouter();
  readonly pads = new PadReader();
  player = new Player();
  /** The walkable grid the player's prediction steps on. */
  nav: NavQuery | null = null;
  /** What the player can act on, and how (see Interact); built from the layout. */
  interact: Interact | null = null;
  /**
   * The interaction orchestration Interact's targets and verbs go through:
   * what the player acts on now, the overlay, the read that follows a walk
   * (see InteractionController). Wired in startWorld.
   */
  interaction = new InteractionController();
  trams = new TramTimes();
  manifest: Dict = {};
  options: CityArgs.Options = CityArgs.parse([]);
  styles: string[] = [];
  booted = false;
  renderer: WebGLRenderer | null = null;
  readonly scene = new Scene();
  /** Milliseconds from the page's navigation to the first frame of the district drawn. */
  firstFrameMs = -1;
  /** Whether this boot is a tool's (a capture, a measurement): straight to play, on default settings. */
  forTool = false;
  /** The game menu open now, if any, whose header follows the player. */
  menu: GameMenu | null = null;
  /** The title, while it shows. */
  title: TitleScreen | null = null;
  /**
   * Whether first person aboard has turned the eye to look out on the
   * platform side yet (once a ride, and again each time first person is
   * entered).
   */
  private seatFaced = false;
  /**
   * The platform room the player last stepped onto from a tram (joining, or
   * getting off), where the tram is not offered until it has stood still
   * there OFFER_AFTER_S seconds; "" once it has, or has left that room.
   */
  private steppedOnto = "";
  /** Seconds the player has stood still on `steppedOnto`. */
  private stoodS = 0.0;
  /** Whether the player was on the ground as of the last projection. */
  private onGround = false;
  /** The last prompt given to the HUD, so it changes only when its text, button, "more" hint or device does. */
  private promptShown = "";
  /**
   * The room the player was last told it was turned away from at the door,
   * by the core or by its own prediction: each turning away is told once.
   */
  private turnedAwayTold = "";
  /** Whether a style's files are being fetched for a switch (one switch at a time). */
  private switching = false;
  /** The map while it is open, else null or closed. */
  map: MapScreen | null = null;
  /** The latest projection of the viewer shown, for the map's counts of people inside and for who sits at a desk. */
  lastProjection: Dict = {};
  /** Whether the main view draws no 3D (the map holds it off while it covers the window). */
  disable3d = false;

  // In play, a projection lands over frames (see WorldDriver.frame), one
  // stage a frame after it arrives: the model takes it, the scene takes the
  // changes, views refresh, the clock and the screens follow.
  private due: Dict | null = null;
  private changesDue: [Dict[], Dict] | null = null;
  private viewsDue: Dict | null = null;
  private observeDue: Dict | null = null;
  private last = 0;
  private lastDrawn = 0;
  private frames = 0;
  private wheel = 0;
  /** The view the computer's backdrop replaced (see StylePack.settleView). */
  private viewBeforeComputer: unknown = null;
  /** Watch mode's hold: where the watcher stood and who sat at the desk watched, as it opened; {} when not watching. */
  private watching: Dict = {};
  /** The player that left on Quit to title, still walking out; joining waits for them to go. */
  private departing = "";
  private joinWaiting = false;
  private waitedTick = -1;
  private flyWaiting = false;
  private wired = false;
  private readonly reducedMotion: MediaQueryList | null;
  /** How long the page's own work took each of the last frames, in milliseconds. */
  private readonly costs = new Float32Array(240);

  /**
   * `canvas` is where the city is drawn; without one (the unit tests) the
   * world and the scene run as they do, and nothing is drawn. The
   * interface is built in `uiParent`.
   */
  constructor(
    private readonly canvas: HTMLCanvasElement | null,
    uiParent: HTMLElement,
  ) {
    this.settings = new Settings(canvas === null ? new MemoryStore() : null);
    this.stack = new ScreenStack(uiParent);
    this.hud = new PlayHud();
    this.dev = new DevPanel(uiParent);
    this.stack.router = this.router;
    this.stack.changed.connect((top) => this.onScreenChanged(top));
    this.hud.glyphs = this.glyphs;
    this.ui = UiTheme.fromStyle({}, 1.0, CityPaths.stylesDir());
    this.stack.setTheme(this.ui);
    this.stack.push(this.hud);
    this.scene.add(this.host);
    this.reducedMotion = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  }

  /**
   * The settings, the bindings and the skin at the text size saved, as
   * `boot` starts with them (main.gd's boot, before the world loads).
   */
  startInterface(): void {
    if (this.forTool) {
      this.settings = new Settings(new MemoryStore());
    }
    this.settings.loadFile();
    this.settings.changed.connect((section, key) => this.onSettingChanged(section, key));
    // The project's input map is kept before the player's bindings go over it.
    RebindScreen.captureDefaults();
    RebindScreen.applyBindings(this.settings);
    this.host.qualityLow = this.settings.getValue("graphics", "quality") === "low";
    this.host.calm = this.calm();
    this.host.lookScale = this.settings.getValue("controls", "mouse_sensitivity");
    this.host.stickScale = this.settings.getValue("controls", "stick_sensitivity");
    this.host.invertY = this.settings.getValue("controls", "invert_y");
    this.glyphs.glyphsUrl = CityPaths.base() + "glyphs";
    this.hud.glyphsUrl = this.glyphs.glyphsUrl;
    this.ui = UiTheme.fromStyle({}, this.settings.textScale(), CityPaths.stylesDir());
    this.stack.setTheme(this.ui);
    this.hud.showHints();
    this.applyDeveloper();
    // Calm mode follows the reader's own wish for less motion, too.
    this.reducedMotion?.addEventListener?.("change", () => {
      this.host.setCalm(this.calm());
      this.drift();
    });
  }

  async boot(args: readonly string[]): Promise<void> {
    this.booted = true;
    this.options = CityArgs.parse(args);
    this.startInterface();
    this.host.stylesUrl = CityPaths.stylesDir();
    // Each pack's code is its own file of the build, loaded when the pack is
    // first prepared: a page downloads only the style it shows.
    this.host.registerLoader("voxel", async () => {
      const { VoxelPack } = await import("./styles/voxel/pack");
      return () => new VoxelPack();
    });
    this.host.registerLoader("pixel_art", async () => {
      const { PixelArtPack } = await import("./styles/pixel_art/pack");
      return () => new PixelArtPack();
    });
    this.host.registerLoader("lowpoly_tropical", async () => {
      const { LowpolyTropicalPack } = await import("./styles/lowpoly_tropical/pack");
      return () => new LowpolyTropicalPack();
    });
    this.host.registerLoader("anime_cel", async () => {
      const { AnimeCelPack } = await import("./styles/anime_cel/pack");
      return () => new AnimeCelPack();
    });
    this.host.registerLoader("solarpunk", async () => {
      const { SolarpunkPack } = await import("./styles/solarpunk/pack");
      return () => new SolarpunkPack();
    });
    this.host.registerLoader("neon_noir", async () => {
      const { NeonNoirPack } = await import("./styles/neon_noir/pack");
      return () => new NeonNoirPack();
    });

    // Everything the page needs is asked for at once; the world loads while
    // the pack's pieces come down.
    const moduleLoading = CityModule.fromResponse(fetch(CityPaths.worldModule())).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    const manifestLoading = CityPaths.districtManifest();
    const feedLoading = CityPaths.districtFeed();
    const panelsLoading = Promise.all(PANELS.map((name) => CityPaths.read(`${CityPaths.districtDir()}/${name}`)));
    const tramLayoutLoading = CityPaths.read(`${CityPaths.stylesDir()}/tram_layout.json`);
    const stylesLoading = this.host.readStyles(CityPaths.read);

    await stylesLoading;
    this.styles = this.host.discover();
    for (const line of [...CityArgs.unknown(args).map((name) => `${name}: not an option this client knows`), ...CityArgs.notSupported(args, this.styles)]) {
      this.hud.notify(line);
    }
    if (this.styles.length === 0) {
      this.hud.showError("No style packs were found under " + CityPaths.stylesDir());
      return;
    }
    const chosen = this.chosenStyle();
    const preparing = this.host.prepare(chosen);
    this.loadFonts(chosen);

    const module = await moduleLoading;
    if (module instanceof Error) {
      this.hud.showError(BUILD_HINT + "\n(" + module.message + ")");
      fallback(BUILD_HINT + "\n(" + module.message + ")");
      return;
    }
    try {
      StylePack.setTramLayout(JSON.parse(await tramLayoutLoading));
    } catch {
      StylePack.setTramLayout(null);
    }
    const panels = await panelsLoading;
    const files = new Map<string, string>();
    PANELS.forEach((name, k) => files.set(name, panels[k]));
    if (!this.startWorld(module, await manifestLoading, await feedLoading, files)) {
      return;
    }

    const failed = await preparing;
    if (failed.size > 0) {
      // A piece that does not load is said, never drawn over in silence.
      this.hud.showError(
        "Some of the style's files did not load:\n" +
          [...failed]
            .slice(0, 8)
            .map(([path, why]) => `${path}: ${why}`)
            .join("\n"),
      );
    }
    if (!this.makeRenderer()) {
      return;
    }
    this.listen();
    this.resize();
    this.begin();
    await this.firstFrame();
    this.last = performance.now();
    requestAnimationFrame((now) => this.frame(now));
  }

  /** The style asked for, else the one last chosen, else the first by order. */
  chosenStyle(): string {
    const wanted = this.options.style !== "" ? this.options.style : String(this.settings.getValue("interface", "style"));
    return this.styles.includes(wanted) ? wanted : this.styles[0];
  }

  /**
   * Starts the world on the fixture given (the manifest, the feed, and the
   * sample panels by their names beside the manifest) with the launch
   * options held, and takes its layout: what `boot` does once the page has
   * fetched them, and all of it that needs no page. False, with the reason
   * on the HUD, if the world does not load.
   */
  startWorld(module: CityModule, manifestJson: string, feedJsonl: string, panels: ReadonlyMap<string, string> = new Map()): boolean {
    const options = this.options;
    this.driver = new WorldDriver(module);
    setCatalogue(new CityWorld(module).catalogueJson());
    let parsed: Dict = {};
    try {
      parsed = manifestJson !== "" ? JSON.parse(manifestJson) : {};
    } catch {
      parsed = {};
    }
    if (Object.keys(parsed).length === 0) {
      this.hud.showError("The district fixture was not found under city/fixtures/district.");
      return false;
    }
    this.driver.projected.push((p) => this.onProjected(p));
    const r = this.driver.start(manifestJson, feedJsonl, options.seed, options.crowd, options.operator);
    if (r.ok !== true) {
      this.hud.showError("The world did not load:\n" + JSON.stringify(r, null, 2));
      return false;
    }
    const world = this.driver.world as CityWorld;
    // Its displays' sample panels are read beside the manifest.
    for (const [name, text] of panels) {
      if (text !== "") {
        world.setFixtureFile(name, text);
      }
    }
    // Packs get the places only, from the core: no roster, no reservations.
    this.manifest = JSON.parse(world.layoutJson());
    this.nav = NavQuery.fromLayout(this.manifest);
    this.trams = TramTimes.fromLayout(this.manifest);
    this.interact = Interact.fromLayout(this.manifest, StylePack.kinds(), this.nav);
    this.interaction.setup(this.host, this.nav, this.interact, this.stack, this.driver, this.manifest, this.trams, () => this.tramPrompt(), (on) => this.captureMouse(on));
    this.interaction.player = this.player;
    this.interaction.use_began.connect((target, capability) => this.onUseBegan(target, capability));
    this.interaction.use_ended.connect((target) => this.onUseEnded(target));
    this.interaction.watch_requested.connect((target) => this.onWatchRequested(target));
    this.interaction.watchGate = (target): boolean => this.mayWatch(target);
    // Every style draws the displays' panels on their surfaces.
    this.host.surfaces = this.interaction.displays();
    this.driver.setSpeed(options.speed);
    return true;
  }

  /**
   * The rest of main.gd's boot, once the world runs: join as the options
   * say (unless the title opens first), the developer panel and the router
   * wired, the style shown, the options that set the view, the ticks run
   * ahead, and the title or the game menu opened. False, with the reason on
   * the HUD, if joining was refused.
   */
  begin(): boolean {
    const options = this.options;
    if (this.styles.length === 0) {
      this.styles = this.host.discover();
    }
    const title = CityArgs.showsTitle(options, this.forTool);
    if (!title && options.as !== "none" && !this.join()) {
      return false;
    }
    const viewers = this.driver.viewers();
    if (this.player.id !== "") {
      viewers.unshift(this.player.id);
    }
    this.dev.setup(
      this.styles.map((d) => ({ dir: d, name: this.host.styleName(d) })),
      viewers,
    );
    this.routeInput();
    this.driver.setSpeed(options.speed);
    this.dev.speed = this.driver.speed;
    this.host.setNames(this.settings.getValue("interface", "names"));
    if (this.styles.length === 0) {
      this.hud.showError("No style packs were found under " + CityPaths.stylesDir());
      return false;
    }
    this.activate(this.chosenStyle());
    if (options.camera !== "") {
      this.host.setCamera(options.camera);
    }
    if (options.open_all) {
      this.dev.toggleOpenAll();
    }
    if (options.no_hud) {
      this.hud.showControls(false);
      this.dev.visible = false;
    }
    if (options.viewer !== "") {
      this.setViewer(options.viewer);
      this.dev.showViewer(options.viewer);
    }
    for (let i = 0; i < options.ticks; i++) {
      this.driver.stepOnce();
    }
    if (title) {
      this.showTitle();
    } else if (options.fpv) {
      this.toggleFpv();
    }
    if (options.open_menu && !title) {
      this.openMenu();
    }
    if (options.map) {
      this.openMap(options.place);
    }
    return true;
  }

  /** The renderer, as the pack's light and look need it; false where WebGL 2 is not to be had. */
  private makeRenderer(): boolean {
    try {
      // The Godot project draws its 3D view without multisampling (the
      // voxel pack sets none of its own), so the page does too.
      this.renderer = new WebGLRenderer({ canvas: this.canvas as HTMLCanvasElement, antialias: false, powerPreference: "high-performance" });
    } catch (e) {
      fallback("This browser could not start WebGL 2 (" + (e instanceof Error ? e.message : String(e)) + ").");
      return false;
    }
    const renderer = this.renderer;
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = CustomToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.info.autoReset = false;
    this.host.renderer = renderer;
    return true;
  }

  /** The style's interface faces, loaded; the skin is made again once they are. */
  private loadFonts(dir: string): void {
    void UiTheme.loadFonts(this.host.styleOf(dir)?.ui ?? null, CityPaths.stylesDir(), CityPaths.read).then(() => {
      if (this.host.packDir === dir || this.host.packDir === "") {
        this.applySkin();
      }
    });
  }

  // ---- Settings ----

  /** Calm mode: the setting, or the reader's own wish for less motion. */
  calm(): boolean {
    return this.settings.calm() || this.reducedMotion?.matches === true;
  }

  /** Applies a setting the moment it changes (in the settings screen, or by a shortcut such as N that saves what it toggles). */
  private onSettingChanged(section: string, key: string): void {
    switch (`${section}/${key}`) {
      case "graphics/quality":
        this.host.setQualityLow(this.settings.getValue("graphics", "quality") === "low");
        break;
      case "interface/text_size":
        this.applySkin();
        break;
      case "interface/names": {
        const on: boolean = this.settings.getValue("interface", "names");
        if (on !== this.host.namesOn) {
          this.host.setNames(on);
        }
        break;
      }
      case "accessibility/calm":
        this.host.setCalm(this.calm());
        this.drift();
        break;
      case "developer/tools":
        this.applyDeveloper();
        break;
      case "controls/mouse_sensitivity":
      case "controls/stick_sensitivity":
      case "controls/invert_y":
        this.host.setLook(this.settings.getValue("controls", "mouse_sensitivity"), this.settings.getValue("controls", "stick_sensitivity"), this.settings.getValue("controls", "invert_y"));
        break;
      default:
        break;
    }
  }

  /** Developer tools from the settings or `dev`: the panel's shortcuts, and F3; turned off, an open panel closes. */
  private applyDeveloper(): void {
    this.dev.enabled = this.settings.developer() || this.options.dev;
    this.router.devShortcuts = this.dev.enabled;
    if (!this.dev.enabled) {
      this.dev.visible = false;
    }
  }

  /** N: name tags on or off, remembered for the next launch. */
  private toggleNames(): void {
    const on = !this.host.namesOn;
    this.host.setNames(on);
    this.settings.setValue("interface", "names", on);
  }

  // ---- Input ----

  /**
   * Every key, click and controller input arrives here as an intent. The
   * developer panel's shortcuts reach it only with developer tools on (the
   * router drops them otherwise).
   */
  private routeInput(): void {
    if (this.wired) {
      return;
    }
    this.wired = true;
    const r = this.router;
    const dev = this.dev;
    r.names.connect(() => this.toggleNames());
    r.open_all.connect(() => dev.toggleOpenAll());
    r.roofs.connect(() => dev.toggleRoofs());
    r.camera.connect((p) => dev.requestCamera(p));
    r.pause.connect(() => dev.togglePause());
    r.step.connect(() => dev.requestStep());
    r.speed.connect((d) => dev.changeSpeed(d));
    r.viewer_step.connect((d) => dev.stepViewer(d));
    r.style_pick.connect((i) => dev.pickStyle(i));
    r.style_step.connect((d) => dev.stepStyle(d));
    r.zoom.connect((d) => this.host.pack?.zoomStep(d));
    r.menu.connect(() => this.onMenu());
    r.map.connect(() => this.onMapIntent());
    r.dev_panel.connect(() => dev.toggle());
    r.toggle_fpv.connect(() => this.toggleFpv());
    r.walk_to.connect((at) => this.onWalkTo(at));
    r.interact.connect(() => this.interactNow());
    r.interact_alt.connect(() => this.nextVerb());
    r.cancel.connect(() => this.cancel());
    r.cycle_look.connect(() => {
      this.player.cycleLook();
      this.hud.setPlayer(this.player.status(), this.player.observer);
    });
    dev.style_requested.connect((d) => void this.switchStyle(d));
    dev.viewer_requested.connect((v) => this.setViewer(v));
    dev.pause_toggled.connect((p) => (p ? this.driver.pause() : this.driver.resume()));
    dev.step_requested.connect(() => this.driver.stepOnce());
    dev.speed_changed.connect((x) => this.driver.setSpeed(x));
    dev.open_all_toggled.connect((on) => (this.host.openAll = on));
    dev.roofs_toggled.connect((on) => this.host.setRoofsOn(on));
    dev.camera_requested.connect((p) => this.onCamera(p));
    dev.note.connect((text) => this.hud.notify(text));
  }

  /**
   * One input event, in Godot's order: the glyphs note the device; the top
   * screen's own wait (rebinding); the focused control and the focus
   * (screen_stack.ts); the top screen's keys and Back; then the router,
   * which gives the world its intents while no menu is open. True when a
   * screen took it.
   */
  dispatch(event: InputEvent): boolean {
    this.glyphs.note(event);
    if (this.stack.input(event) || this.stack.guiInput(event) || this.stack.unhandledInput(event)) {
      return true;
    }
    this.router.handle(event);
    return false;
  }

  /**
   * Esc / Start: in first person with the mouse held, Esc frees the mouse
   * and nothing else; otherwise it opens the game menu over the play view.
   * Start frees the mouse and opens the menu on the one press: a player on
   * a controller has no use for the mouse, and should not press twice. The
   * same press does not reach the stack as a Back and close it again
   * (dispatch stops at the router).
   */
  private onMenu(): void {
    const fromPad = this.router.lastSource.startsWith("joy:");
    const fpv = this.host.pack?.fpv ?? null;
    if (fpv !== null && fpv.captured) {
      this.captureMouse(false);
      if (fromPad && this.stack.top() === this.hud) {
        this.openMenu();
      }
    } else if (this.stack.top() === this.hud) {
      this.openMenu();
    }
  }

  /**
   * A screen that shuts the world out takes the mouse too: a drag of the
   * view held as it opens is let go. Back in play in first person, the
   * mouse is held again, however play resumed.
   */
  private onScreenChanged(top: Screen | null): void {
    if (!this.router.worldEnabled && this.host.pack !== null) {
      this.host.pack.endDrag();
    }
    if (top === this.hud && this.host.firstPerson) {
      this.captureMouse(true);
    }
  }

  /** A camera preset is an overhead view: asking for one leaves first person. */
  private onCamera(preset: string): void {
    if (this.host.firstPerson) {
      this.leaveFpv();
    }
    this.host.setCamera(preset);
  }

  // ---- Screens ----

  openMenu(): void {
    const menu = new GameMenu();
    this.menu = menu;
    menu.resume.connect(() => this.closeScreen(menu));
    menu.open_map.connect(() => this.openMap());
    menu.open_style.connect(() => this.openStylePicker());
    menu.open_settings.connect(() => this.openSettings());
    menu.open_about.connect(() => this.openAbout());
    menu.settingsAvailable = true;
    menu.titleAvailable = true;
    menu.quit_to_title.connect(() => this.quitToTitle());
    this.stack.push(menu);
    menu.header.textContent = this.who();
  }

  /** Who the player is, for the game menu's header. */
  who(): string {
    return this.player.id !== "" && this.hud.statusText !== "" ? this.hud.statusText : "Watching";
  }

  /** Takes `s` away if it is still on top. */
  private closeScreen(s: Screen): void {
    if (this.stack.top() === s) {
      this.stack.pop();
    }
  }

  /** Opens the settings, at `page` when one is named. */
  openSettings(page = ""): SettingsScreen {
    const screen = new SettingsScreen();
    screen.settings = this.settings;
    screen.startPage = page;
    screen.open_look.connect(() => this.openLook());
    // Disconnect and the console are live mode's, which signs in only in
    // the desktop app: the web says so, as the Godot client's web package does.
    screen.disconnect_requested.connect(() => this.hud.notify(DESKTOP_ONLY_NOTE));
    screen.console_requested.connect(() => this.hud.notify(DESKTOP_ONLY_NOTE));
    this.stack.push(screen);
    return screen;
  }

  /** The About screen: the version, the licence, the source and the third-party notices. */
  openAbout(): AboutScreen {
    const screen = new AboutScreen();
    this.stack.push(screen);
    return screen;
  }

  openStylePicker(): StylePicker {
    const picker = new StylePicker();
    picker.styles = this.styles.map((d) => ({ dir: d, name: this.host.styleName(d) }));
    picker.stylesUrl = CityPaths.stylesDir();
    picker.current = this.host.packDir;
    picker.chosen.connect((dir) => void this.chooseStyle(dir, picker));
    this.stack.push(picker);
    return picker;
  }

  /** A card chosen in the style picker: the style switches live, every open screen reskins, the picker keeps its focus, and the choice is saved. */
  async chooseStyle(dir: string, picker: StylePicker): Promise<void> {
    await this.switchStyle(dir);
    picker.current = this.host.packDir;
    if (this.host.packDir === dir) {
      this.settings.setValue("interface", "style", dir);
    }
  }

  /**
   * Shows the style in `dir`, fetching its files first if they are not
   * here yet (a page cannot load a pack's pieces as it builds, as Godot
   * does: see StyleHost.prepare).
   */
  async switchStyle(dir: string): Promise<void> {
    if (this.switching) {
      return;
    }
    this.switching = true;
    try {
      if (this.host.assetsOf(dir) === null && this.canvas !== null) {
        const failed = await this.host.prepare(dir);
        if (failed.size > 0) {
          this.hud.showError(
            "Some of the style's files did not load:\n" +
              [...failed]
                .slice(0, 8)
                .map(([path, why]) => `${path}: ${why}`)
                .join("\n"),
          );
        }
      }
      this.loadFonts(dir);
      this.activate(dir);
    } finally {
      this.switching = false;
    }
  }

  // ---- The title ----

  /** Shows the title over the hidden HUD, the camera drifting behind it. */
  showTitle(): void {
    this.hud.setVisible(false);
    const title = new TitleScreen();
    this.title = title;
    title.explore.connect(() => this.explore());
    title.map_and_read.connect(() => this.openMap());
    title.open_settings.connect(() => this.openSettings());
    title.open_about.connect(() => this.openAbout());
    this.stack.push(title);
    this.drift();
  }

  /** Behind the title the camera drifts, except in calm mode. */
  private drift(): void {
    if (this.title !== null && this.host.pack !== null) {
      this.host.pack.titleDrift(!this.calm());
    }
  }

  /** Explore: how to enter as last chosen, or, on a first launch, the Join screen asks. */
  explore(): void {
    const as: string = this.settings.getValue("interface", "join_as");
    if (as !== "") {
      this.enter(as, this.settings.getValue("interface", "look"));
      return;
    }
    const j = this.joinScreen(false);
    j.done.connect((a, look) => this.onJoinChosen(a, look, j));
    this.stack.push(j);
  }

  private joinScreen(lookOnly: boolean): JoinScreen {
    const j = new JoinScreen();
    j.lookOnly = lookOnly;
    const as: string = this.settings.getValue("interface", "join_as");
    j.joinAs = as !== "" ? as : "registered";
    j.setLook(this.settings.getValue("interface", "look"));
    j.pack = this.host.pack;
    return j;
  }

  /** The Join screen's answer, remembered for later launches. */
  private onJoinChosen(as: string, look: string, j: JoinScreen): void {
    this.settings.setValue("interface", "join_as", as);
    this.settings.setValue("interface", "look", look);
    this.stack.remove(j);
    this.enter(as, look);
  }

  /** Settings' Look row: the Join screen's look step alone. */
  private openLook(): void {
    const j = this.joinScreen(true);
    j.done.connect((_as, look) => {
      this.settings.setValue("interface", "look", look);
      this.stack.remove(j);
    });
    this.stack.push(j);
  }

  /**
   * From the title into play: joins as `as` in `look` (nobody for "none"),
   * shows the HUD, and flies the camera down to the player once they have
   * a place, or to the square when watching.
   */
  enter(as: string, look: string): void {
    this.options.as = as;
    this.options.look = look;
    this.host.pack?.titleDrift(false);
    if (this.title !== null) {
      this.stack.remove(this.title);
    }
    this.title = null;
    this.hud.setVisible(true);
    this.hud.showHints();
    this.flyWaiting = false;
    if (as === "none") {
      this.flyDown(this.squareCentre());
      return;
    }
    // By tram the player rides in to the Square's stop: the view waits
    // there.
    const stop = this.arrivalPlatform();
    if (stop !== "") {
      this.flyDown(this.roomCentre(stop));
    }
    if (this.departing !== "" && this.stillHere(this.departing)) {
      this.joinWaiting = true;
      this.flyWaiting = stop === "";
    } else {
      this.departing = "";
      const joined = this.join();
      this.flyWaiting = joined && stop === "";
      if (!joined && stop === "") {
        this.flyDown(this.squareCentre());
      }
    }
  }

  /** Flies the camera to `groundCm`; calm mode cuts. */
  private flyDown(groundCm: Vec2): void {
    this.host.pack?.flyTo(groundCm, this.calm() ? 0.0 : FLIGHT_S);
  }

  /** Joins once the visit a Quit to title left behind has walked out, looking once a tick. */
  private joinWhenGone(): void {
    const world = this.driver.world as CityWorld;
    const tick = world.tick();
    if (tick === this.waitedTick) {
      return;
    }
    this.waitedTick = tick;
    if (this.stillHere(this.departing)) {
      return;
    }
    this.joinWaiting = false;
    this.departing = "";
    if (!this.join()) {
      this.flyWaiting = false;
      this.flyDown(this.squareCentre());
    }
  }

  /** Whether occupant `id` is still in the city, as their own view shows. */
  private stillHere(id: string): boolean {
    try {
      const p = JSON.parse((this.driver.world as CityWorld).projectJson(id));
      return Object.keys(Main.ownView(p, id)).length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Quit to title: the player leaves the world (walking out, as anyone
   * does), every screen over the HUD closes, and the title returns with the
   * camera drifting behind it.
   */
  quitToTitle(): void {
    if (this.host.firstPerson) {
      this.leaveFpv();
    }
    if (this.player.id !== "") {
      (this.driver.world as CityWorld).leave();
      this.departing = this.player.id;
    }
    this.player = new Player();
    this.interaction.player = this.player;
    this.onGround = false;
    this.steppedOnto = "";
    this.joinWaiting = false;
    this.flyWaiting = false;
    this.host.setAvatar("");
    this.host.pack?.setPlayer("");
    this.host.setSelected("");
    this.hud.statusText = "";
    this.hud.showCrosshair(false);
    this.hud.dismissNotices();
    this.setPrompt("");
    if (this.driver.viewer !== "public") {
      this.followView("public");
    }
    while (this.stack.top() !== null && this.stack.top() !== this.hud) {
      this.stack.remove(this.stack.top() as Screen);
    }
    this.showTitle();
  }

  /** The platform a player joining by tram steps off onto, or "" when players do not arrive by tram. */
  arrivalPlatform(): string {
    if (String(this.manifest.city?.arrivals ?? "direct") !== "tram") {
      return "";
    }
    let first = "";
    for (const d of this.manifest.city?.districts ?? []) {
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          if (Object.keys(this.trams.platform(String(r.id)) ?? {}).length === 0) {
            continue;
          }
          if (String(r.template ?? "") === "tram-stop") {
            return String(r.id);
          }
          if (first === "") {
            first = String(r.id);
          }
        }
      }
    }
    return first;
  }

  /** Room `id`'s centre, in centimetres (the square's without a rectangle). */
  roomCentre(id: string): Vec2 {
    const r = CityGeometry.roomOf(this.manifest, id);
    if (r.rect === null || r.rect === undefined) {
      return this.squareCentre();
    }
    return CityGeometry.rectM(r.rect).center().mul(100.0);
  }

  /** The square's centre, in centimetres: where Just watch looks. */
  squareCentre(): Vec2 {
    const plaza = CityGeometry.roomOf(this.manifest, "room:plaza");
    if (plaza.rect !== null && plaza.rect !== undefined) {
      return CityGeometry.rectM(plaza.rect).center().mul(100.0);
    }
    return CityGeometry.extent(this.manifest).center().mul(100.0);
  }

  // ---- The player ----

  /**
   * Joins as the local player, who is then the viewer; false (with the
   * reason shown) if the world refuses.
   */
  join(): boolean {
    const world = this.driver.world as CityWorld;
    const r = this.player.join(world, this.options.as, this.options.look);
    if (this.player.id === "") {
      this.hud.showError(`Could not join as ${this.options.as}: ${JSON.stringify(r.error ?? r)}`);
      return false;
    }
    this.host.setAvatar(this.player.id);
    this.host.pack?.setPlayer(this.player.id);
    if (!this.player.used.isConnected(this.onUsed)) {
      this.player.used.connect(this.onUsed);
    }
    // Anything a player before this one left untaken is not this one's.
    world.takePlayerEvents();
    if (!this.driver.aboutToStep.includes(this.submitPlayerTick)) {
      this.driver.aboutToStep.push(this.submitPlayerTick);
    }
    if (this.host.pack === null) {
      this.setViewer(this.player.id);
    } else {
      this.followView(this.player.id);
    }
    return true;
  }

  /** The read a Use sent at the end of its walk waits for (InteractionController.onUsed). */
  private readonly onUsed = (use: Dict): void => this.interaction.onUsed(use);

  /** Each tick's steered steps go to the core just before it is stepped. */
  private readonly submitPlayerTick = (): void => {
    this.player.submitTick();
  };

  /**
   * The desk a use or "Look at screen" target is (InteractionController's
   * `desk_of`): {target, kind, binding}, the binding a placement's own
   * from the manifest ({} for a hot desk).
   */
  deskOf(target: Dict): Desk {
    return this.interaction.deskOf(target) as Desk;
  }

  /**
   * The player stands up from the computer (Player.stop_using, then
   * InteractionController.offer_reopen for `target`): the player
   * controller's, from W3, which sends StopUsing through its own path.
   */
  stopUsingAt(target: string): void {
    this.player.stopUsing();
    this.interaction.offerReopen(target);
  }

  /**
   * Watches `v`'s view in the style shown now, without rebuilding it: the
   * title's public view and the player's own differ only by the player.
   */
  private followView(v: string): void {
    this.host.viewer = v;
    if (this.host.pack !== null) {
      this.host.pack.viewer = v;
    }
    this.driver.setViewer(v);
  }

  /** `who`'s own view in projection `p` (Player.ownView), or {} once it has left. */
  static ownView(p: Dict, who: string): Dict {
    return Player.ownView(p, who);
  }

  /**
   * Moves the prediction on a frame, steering by the router in screen
   * terms, and draws the avatar where it shows.
   */
  private showAvatar(delta: number): void {
    const pack = this.host.pack;
    const player = this.player;
    player.speed = this.driver.paused ? 0.0 : this.driver.speed;
    let steer = new Vec2();
    if (pack !== null && !this.router.steering.isZero()) {
      steer = this.host.firstPerson ? this.fpvSteer(this.router.steering) : pack.groundDirection(this.router.steering);
    }
    const trail = this.motion.has(player.id) ? this.motion.sample(player.id, this.shownTime()) : null;
    const at = player.predict(delta, steer, this.nav as NavQuery, trail !== null ? trail.pos : null);
    this.noticeTurnedAway();
    const dir = player.following && trail !== null ? trail.dir : player.heading;
    // It walks while it is shown moving: along the replayed trail when
    // following, else while the prediction steps.
    const walking = player.following ? this.motion.pace(player.id) > 0.0 : player.walking;
    const stride = player.following ? this.motion.pace(player.id) * player.speed : WALK_CM_S * player.speed;
    const rest: string = this.model.occupants.get(player.id)?.pose ?? "standing";
    this.host.placeAvatar(at, dir, walking ? "walking" : rest === "walking" ? "standing" : rest, stride);
    if (walking && pack !== null && !this.host.firstPerson) {
      pack.keepInView(at, delta);
    }
    this.hud.setPlayer(player.status(), player.observer);
    if (this.host.firstPerson) {
      pack?.fpvFollow(at);
    }
  }

  // ---- The map ----

  /**
   * Opens the map over whatever is on top (play, the game menu or the
   * title), with `placeId` (a facility or a room) selected when given. It
   * shows the latest projection's counts and where the player, or the
   * viewer followed, is now.
   */
  openMap(placeId = ""): void {
    if (this.host.pack === null || Object.keys(this.manifest).length === 0 || this.mapOpen()) {
      return;
    }
    if (this.host.firstPerson) {
      this.captureMouse(false);
    }
    const map = new MapScreen();
    this.map = map;
    map.model = MapModel.fromLayout(this.manifest);
    map.model.addThings(this.host.surfaces);
    map.host = this.host;
    map.glyphs = this.glyphs;
    map.themeMap = MapTheme.fromStyle(this.host.pack.style);
    map.projection = this.lastProjection;
    map.you = this.you();
    map.youFacing = this.youFacing();
    map.viewport = this;
    map.go.connect((id) => this.onMapGo(id));
    map.read.connect((id) => this.readFromMap(id));
    // Pushed before it opens: opening stops the main view's 3D.
    this.stack.push(map);
    map.open(placeId);
  }

  mapOpen(): boolean {
    return this.map !== null && this.stack.screens.includes(this.map);
  }

  /** M or the left-stick press in play opens the map. The press is used up here, so it cannot reach the map it opened and close it again. */
  private onMapIntent(): void {
    if (this.stack.top() === this.hud) {
      this.openMap();
    }
  }

  /** "You are here", in metres: the player where they show, else the viewer followed, else no one (main.gd's `_you`). */
  you(): Vec2 | null {
    if (this.player.present) {
      return this.player.shown.div(100.0);
    }
    if (this.player.aboard) {
      const place = this.riderPlace();
      if (place !== null) {
        return place.pos.div(100.0);
      }
    }
    const v = this.driver.viewer;
    if (v !== "" && v !== "public" && this.motion.has(v)) {
      return this.motion.sample(v, this.shownTime()).pos.div(100.0);
    }
    return null;
  }

  /**
   * Which way "you" face: the way the player walks, or at rest the way they
   * face; the viewer followed's direction of travel; zero for no one
   * (main.gd's `_you_facing`).
   */
  youFacing(): Vec2 {
    if (this.player.aboard) {
      return this.riderPlace()?.dir ?? new Vec2(0, 0);
    }
    if (this.player.present) {
      const heading = this.player.heading;
      if (!heading.isZero()) {
        return heading;
      }
      const facing = degToRad(Number(this.player.view.facing ?? 0));
      return new Vec2(Math.sin(facing), -Math.cos(facing));
    }
    const v = this.driver.viewer;
    if (v !== "" && v !== "public" && this.motion.has(v)) {
      return this.motion.sample(v, this.shownTime()).dir;
    }
    return new Vec2(0, 0);
  }

  /**
   * The map's Go for `placeId` (a facility). The map closes, and the game
   * menu under it. A player walks to its first room by the core's rules
   * (the player controller's `go_room`, through `playerIntent`). Watching,
   * the view glides there keeping its heading. From the title nobody
   * joins: the title's camera goes there, stops drifting, and the title
   * stays.
   */
  onMapGo(placeId: string): void {
    const map = this.map as MapScreen;
    const place = map.model.place(placeId);
    this.stack.remove(map);
    if (this.menu !== null && this.stack.top() === this.menu) {
      this.stack.remove(this.menu);
    }
    if (place === null) {
      return;
    }
    const centreCm = place.centre.mul(100.0);
    const seconds = this.calm() ? 0.0 : MAP_FLIGHT_S;
    if (this.title !== null) {
      this.host.pack?.titleDrift(false);
      this.host.pack?.flyTo(centreCm, seconds, true);
      return;
    }
    if (this.player.id === "") {
      if (this.host.firstPerson) {
        this.leaveFpv();
      }
      this.host.pack?.flyTo(centreCm, seconds, true);
      return;
    }
    if (place.rooms.length === 0) {
      return;
    }
    if (this.player.aboard) {
      // A ride can't be left between stops.
      this.hud.notify("Get off the tram first: A at the next stop.");
      return;
    }
    if (this.player.present && (this.player.view.seat ?? null) !== null) {
      this.player.stopUsing();
    }
    const r = this.player.goRoom(this.goRoom(place.rooms));
    if ("error" in r || r.ok === false) {
      this.hud.notify("Can't go there: " + Main.reason(r.error));
    }
  }

  /** A refusal's reason, in words. */
  static reason(error: unknown): string {
    if (error !== null && typeof error === "object") {
      const e = error as Dict;
      return String(e.message ?? e.code ?? "refused");
    }
    return error !== null && error !== undefined ? String(error) : "refused";
  }

  /**
   * Which of a place's `rooms` the map's Go walks to: at a tram stop, the
   * platform trams leave from, going on to another stop (at the Avenue, the
   * westbound one); otherwise the first room.
   */
  goRoom(rooms: readonly { id: string }[]): string {
    for (const r of rooms) {
      const at = this.trams.platform(String(r.id));
      if (at !== null && this.trams.runsOn(at.line, at.stop, at.direction)) {
        return String(r.id);
      }
    }
    return String(rooms[0].id);
  }

  /** Where the displays' level of detail is measured from: the player where it shows, else the camera's point on the ground (null for none). */
  surfaceFocus(): Vec2 | null {
    if (this.player.present) {
      return this.player.shown;
    }
    return this.host.pack !== null ? this.host.pack.cameraGroundPos() : null;
  }

  /** A display chosen on the map's List tab: its overlay, read, over the map. */
  readFromMap(id: string): void {
    let kind = "";
    for (const t of this.interact?.things ?? []) {
      if (t.target === id) {
        kind = t.kind;
      }
    }
    this.interaction.openPanel({ type: "placement", target: id, kind }, true);
  }

  // ---- The projection's path ----

  /**
   * Where in the tick the scene is shown: held at the end of the last one
   * until a new tick's changes are in the scene.
   */
  shownTime(): number {
    return this.due !== null || this.changesDue !== null ? 1.0 : this.driver.shownTime();
  }

  private onProjected(p: Dict): void {
    this.lastProjection = p;
    // Placement commands change the core's grid: the client's copy follows
    // it from this tick on.
    this.nav?.applyChanges(p.grid_changes ?? []);
    if (this.mapOpen()) {
      (this.map as MapScreen).projection = p;
    }
    // An older projection still landing goes first, whole, so ticks reach
    // the scene once each and in order.
    this.drain();
    if (this.driver.staged) {
      this.due = p;
      return;
    }
    this.host.applyChanges(this.model.apply(p), this.motion);
    this.refresh(p);
  }

  /** Lands whatever of earlier projections is still on its way, now, in order. */
  private drain(): void {
    if (this.due !== null) {
      this.changesDue = [this.model.apply(this.due), this.due];
      this.due = null;
    }
    if (this.changesDue !== null) {
      this.host.applyChanges(this.changesDue[0], this.motion);
      this.viewsDue = this.changesDue[1];
      this.changesDue = null;
    }
    if (this.viewsDue !== null) {
      this.host.refreshViews(this.model);
      this.observeDue = this.viewsDue;
      this.viewsDue = null;
    }
    if (this.observeDue !== null) {
      this.observe(this.observeDue);
      this.observeDue = null;
    }
  }

  /** Forgets projections still on their way (a new viewer's world replaces them). */
  private dropLanding(): void {
    this.due = null;
    this.changesDue = null;
    this.viewsDue = null;
    this.observeDue = null;
  }

  private refresh(p: Dict): void {
    this.host.refreshViews(this.model);
    this.observe(p);
  }

  private observe(p: Dict): void {
    this.trams.observe(p);
    this.monitor.occupy(Main.occupiedDesks(p));
    const player = this.player;
    if (player.id !== "" && this.nav !== null) {
      // The player always reads its own view, whoever is watching.
      let own = p;
      if (p.viewer?.id !== player.id) {
        try {
          own = JSON.parse((this.driver.world as CityWorld).projectJson(player.id));
        } catch {
          own = {};
        }
      }
      player.observe(own, this.nav);
      if (this.interact !== null) {
        this.interact.taken = player.takenAnchors();
      }
      if (!player.aboard) {
        this.seatFaced = false;
      }
      if (player.present && !this.onGround) {
        // Just stepped onto the ground: from a tram, or joining.
        this.steppedOnto = this.nav.roomAt(player.cell);
        this.stoodS = 0.0;
      }
      this.onGround = player.present;
      this.hud.setPlayer(player.status(), player.observer);
      this.takePlayerEvents();
      this.interaction.followReading();
      this.followWatch(own);
      if (this.flyWaiting && player.present) {
        this.flyWaiting = false;
        this.flyDown(Motion.point(player.view.pos));
      }
    }
    this.showStatus(Math.trunc(Number(p.tick ?? 0)));
  }

  /** The developer panel's status line, and the HUD's clock and weather. */
  private showStatus(tick: number): void {
    this.dev.setStatus(tick, this.model.time, this.driver.viewer, this.host.styleName(this.host.packDir));
    this.hud.setClock(this.model.time, this.host.rain);
  }

  activate(dir: string): void {
    const wasFirstPerson = this.host.firstPerson;
    if (this.host.activate(dir, this.manifest, this.model, this.motion, this.driver.tickTime)) {
      const pack = this.host.pack;
      this.monitor.setPack(pack);
      if (pack instanceof Pack3D && this.renderer !== null) {
        this.renderer.toneMappingExposure = pack.exposure;
      }
      this.dev.showStyle(dir);
      // An open Join screen dresses its figure in the style shown now.
      for (const s of this.stack.screens) {
        if (s instanceof JoinScreen) {
          s.setPack(this.host.pack);
        }
      }
      this.applySkin();
      this.drift();
      this.resize();
      this.showStatus(this.driver.world?.tick() ?? 0);
      if (wasFirstPerson && !this.host.firstPerson) {
        this.leaveFpv();
        this.hud.notify(FPV_2D_NOTE, "Switch to low-poly", () => this.toLowpolyFirstPerson());
      }
    } else {
      this.hud.showError("That style could not be shown: " + this.host.lastError);
    }
  }

  /** Reskins every open screen in the style now shown. */
  applySkin(): void {
    const style = this.host.packDir !== "" ? (this.host.styleOf(this.host.packDir) ?? {}) : {};
    this.ui = UiTheme.fromStyle(style, this.settings.textScale(), CityPaths.stylesDir());
    this.stack.setTheme(this.ui);
  }

  /**
   * The capture tool's hook for a skin whose pack this build does not
   * have: every screen takes `style`'s `ui` block, its faces loaded first.
   * The world stays as it is.
   */
  async previewSkin(style: Dict): Promise<void> {
    await UiTheme.loadFonts(style.ui ?? null, CityPaths.stylesDir(), CityPaths.read);
    this.ui = UiTheme.fromStyle(style, this.settings.textScale(), CityPaths.stylesDir());
    this.stack.setTheme(this.ui);
  }

  /**
   * A new viewer sees a different set of occupants, so the scene is rebuilt
   * from their projection alone.
   */
  setViewer(v: string): void {
    this.dropLanding();
    this.host.viewer = v;
    this.model = new SceneModel();
    this.motion = new Motion();
    if (this.driver.setViewer(v) && this.host.packDir !== "") {
      this.activate(this.host.packDir);
    } else if (!this.driver.viewers().includes(v) && !v.startsWith("person:")) {
      this.hud.notify(`viewer=${v}: not a viewer this world offers`);
    }
  }

  // ---- The frame ----

  /** Compiles what the scene draws, draws it once, and notes when. */
  private async firstFrame(): Promise<void> {
    const renderer = this.renderer;
    const camera = this.host.pack?.activeCamera() ?? null;
    if (renderer === null || camera === null) {
      return;
    }
    this.process(0);
    try {
      await renderer.compileAsync(this.scene, camera);
    } catch {
      // Compiled as it is drawn, then.
    }
    renderer.info.reset();
    renderer.render(this.scene, camera);
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    this.firstFrameMs = performance.now();
  }

  private frame(now: number): void {
    requestAnimationFrame((next) => this.frame(next));
    // `fps` caps the frames drawn a second (FramePacing.policy); the
    // browser presents at the display's rate otherwise.
    const cap = Settings.framePolicy(this.settings, -1, this.options.fps).max_fps;
    if (cap > 0 && now - this.lastDrawn < 1000 / cap - 1) {
      return;
    }
    this.lastDrawn = now;
    const delta = Math.min((now - this.last) / 1000, LONGEST_FRAME_S);
    this.last = now;
    const began = performance.now();
    for (const event of this.pads.poll()) {
      this.dispatch(event);
    }
    this.process(delta);
    // The driver's turn comes after the scene's, as its node's does in Godot:
    // a tick stepped on this frame is projected on the next.
    this.driver.frame(delta);
    const renderer = this.renderer;
    const camera = this.host.pack?.activeCamera() ?? null;
    if (renderer !== null && camera !== null && !this.disable3d) {
      renderer.info.reset();
      renderer.render(this.scene, camera);
    }
    this.costs[this.frames % this.costs.length] = performance.now() - began;
    this.frames += 1;
  }

  /** One frame's work before it is drawn (main.gd's _process, then the pack's); the driver's follows it (see `frame`). */
  process(delta: number): void {
    if (this.joinWaiting && this.driver.world !== null) {
      this.joinWhenGone();
    }
    // One stage of a landing tick a frame, latest first.
    if (this.observeDue !== null) {
      this.observe(this.observeDue);
      this.observeDue = null;
    }
    if (this.viewsDue !== null) {
      this.host.refreshViews(this.model);
      this.observeDue = this.viewsDue;
      this.viewsDue = null;
    }
    if (this.changesDue !== null) {
      this.host.applyChanges(this.changesDue[0], this.motion);
      this.viewsDue = this.changesDue[1];
      this.changesDue = null;
    }
    if (this.due !== null) {
      this.changesDue = [this.model.apply(this.due), this.due];
      this.due = null;
    }
    this.host.tickFrame(this.shownTime(), this.motion, this.driver.paused ? 0.0 : this.driver.speed, delta);
    this.showScreens(delta);
    this.stack.process(delta);
    this.trams.speed = this.driver.paused ? 0.0 : this.driver.speed;
    if (this.host.pack !== null && (this.router.looking.x !== 0 || this.router.looking.y !== 0)) {
      this.host.pack.orbit(this.router.looking, delta);
    }
    // Buildings open as the avatar steps in, before the core admits it.
    let avatarRoom: string | null = null;
    if (this.player.present && this.nav !== null) {
      this.showAvatar(delta);
      const room = this.nav.roomAt(this.player.cell);
      avatarRoom = room !== "" ? room : null;
      this.settleOnPlatform(room, delta);
    } else if (this.player.aboard) {
      this.ride(delta);
    }
    // Everyone is placed for the frame, the player too: plants part round them.
    this.host.sway(delta);
    this.host.updateCutaway(avatarRoom, this.roomOf(this.host.pack?.selected ?? ""));
    // What the player acts on now (see InteractionController.frame),
    // computed once here: the prompt and the surface in focus both read it.
    this.updatePrompt(delta);
    this.host.updateSurfaces(this.surfaceFocus(), this.interaction.panelOpen() ? (this.interaction.panel as PanelScreen).target : "", this.interaction.surfaceTarget());
    this.host.pack?.process(delta);
    // The world keeps running behind the game menu: its header keeps up.
    if (this.menu !== null && this.stack.screens.includes(this.menu)) {
      this.menu.header.textContent = this.who();
    }
    // And behind the map, where "you are here" moves live.
    if (this.mapOpen()) {
      const map = this.map as MapScreen;
      map.you = this.you();
      map.youFacing = this.youFacing();
      map.model.trams.speed = this.trams.speed;
    }
  }

  /** The room occupant `id` is in, or null. */
  private roomOf(id: string): string | null {
    return id === "" ? null : (this.model.occupants.get(id)?.room ?? null);
  }

  /**
   * Every frame: what A does now (see InteractionController.frame, which
   * this calls) on the prompt, the overhead reticle on the target it acts
   * on, and in first person the name tag of whoever the crosshair rests
   * on. Callers off the per-frame path may leave `delta` out.
   */
  updatePrompt(delta = 0.0): void {
    const pack = this.host.pack;
    if (pack === null) {
      return;
    }
    this.interaction.frame(delta, { player: this.player });
    const now = this.interaction.prompt;
    const target: Dict = now.target ?? {};
    let marked: Vec2 | null = null;
    if (!this.host.firstPerson && (target.type === "placement" || target.type === "seat") && !("using" in target)) {
      marked = target.pos;
    }
    pack.showReticle(marked);
    this.setPrompt(now.text, now.action ?? "", now.more ?? false);
    if (this.host.firstPerson) {
      const seen: Dict = now.seen ?? {};
      this.lookAt(seen.type === "person" ? String(seen.target) : "");
    }
  }

  /**
   * What the act button does now, on the HUD; not with `no-hud`. With no
   * `action` the prompt only says what is happening; `more` shows the hint
   * that E or Y cycles the target's other verbs.
   */
  setPrompt(text: string, action = "interact", more = false): void {
    if (this.options.no_hud) {
      return;
    }
    const shown = `${text}|${action}|${more}|${this.glyphs.device}`;
    if (shown === this.promptShown) {
      return;
    }
    this.promptShown = shown;
    this.hud.setPrompt(action, text, more);
  }

  /**
   * Keeps the tram from being offered on the platform the player stepped
   * onto (`steppedOnto`) until it has stood still there OFFER_AFTER_S
   * seconds; leaving that room ends the wait at once.
   */
  private settleOnPlatform(room: string, delta: number): void {
    if (this.steppedOnto === "") {
      return;
    }
    if (room !== this.steppedOnto) {
      this.steppedOnto = "";
    } else if (this.player.walking || this.player.following) {
      this.stoodS = 0.0;
    } else {
      this.stoodS += delta;
      if (this.stoodS >= OFFER_AFTER_S) {
        this.steppedOnto = "";
      }
    }
  }

  // ---- The tram ----

  /**
   * Whether the player is waiting to ride in: its join queued at a portal
   * (the core shows no one there), or the last visit still leaving.
   */
  private joining(): boolean {
    return this.joinWaiting || (this.player.id !== "" && Object.keys(this.player.view).length === 0 && !this.player.aboard);
  }

  /**
   * While the player waits to ride in, what the HUD says: "Your tram
   * reaches the Square in N s", N by the timetable; "" when players do not
   * arrive by tram.
   */
  joinPrompt(): string {
    const at = this.trams.platform(this.arrivalPlatform());
    if (at === null) {
      return "";
    }
    const n = this.trams.secondsToRideIn(at.line, at.stop, this.driver.tickTime);
    const name = this.trams.stopName(at.line, at.stop);
    return n >= 0 ? `Your tram reaches the ${name} in ${n} s` : `Your tram is on its way to the ${name}`;
  }

  /**
   * What the tram means for the act button now (tram spec section 5):
   * {text, act}, where `act` is what A does ("board" or "alight"), or ""
   * when the prompt only says what is happening; {} when the player is
   * nowhere near a tram.
   */
  tramPrompt(): Dict {
    const player = this.player;
    if (this.joining()) {
      const text = this.joinPrompt();
      return text === "" ? {} : { text, act: "" };
    }
    if (player.id === "") {
      return {};
    }
    if (player.aboard) {
      const v = this.trams.vehicle(String(player.view.vehicle ?? ""));
      if (v.doors_open === true) {
        return { text: "Get off here", act: "alight" };
      }
      const next = this.trams.nextStop(v);
      return Object.keys(next).length === 0 ? {} : { text: "Next: " + String(next.name ?? ""), act: "" };
    }
    if (!player.present || (player.view.seat ?? null) !== null) {
      return {};
    }
    const nav = this.nav as NavQuery;
    if (player.waiting) {
      const wait: Dict = player.view.waiting_for;
      const stop = String(wait.stop ?? "");
      const n = this.trams.secondsUntil(this.trams.lineOfStop(stop), stop, wait.direction === "west" ? 1 : 0, this.driver.tickTime);
      return { text: n >= 0 ? `Waiting — tram in ${n} s` : "Waiting for the tram", act: "" };
    }
    const room = nav.roomAt(player.cell);
    const at = this.trams.platform(room);
    if (at === null || room === this.steppedOnto) {
      return {};
    }
    if (!this.trams.runsOn(at.line, at.stop, at.direction)) {
      const other = 1 - at.direction;
      if (this.trams.runsOn(at.line, at.stop, other)) {
        return { text: `Trams ${TramTimes.DIRECTIONS[other]} leave from the other platform`, act: "" };
      }
      return {};
    }
    if (Object.keys(this.trams.standingOpen(at.line, at.stop, at.direction)).length > 0) {
      return { text: "Board", act: "board" };
    }
    return { text: "Wait for the tram", act: "board" };
  }

  /**
   * Where the player rides now: {pos (cm, over the ground), dir (the way
   * its tram runs), heading (degrees clockwise from north), vehicle (the
   * tram's view)}, the tram eased along its track as it is drawn; null
   * when not aboard a tram seen.
   */
  private riderPlace(): { pos: Vec2; dir: Vec2; heading: number; vehicle: Dict } | null {
    const vehicleId = String(this.player.view.vehicle ?? "");
    const v = this.trams.vehicle(vehicleId);
    if (!this.player.aboard || Object.keys(v).length === 0) {
      return null;
    }
    let front = Motion.point(v.pos ?? {});
    let dir = new Vec2();
    if (this.motion.has(vehicleId)) {
      const sample = this.motion.sample(vehicleId, this.shownTime());
      front = sample.pos;
      dir = sample.dir;
    }
    if (dir.isZero()) {
      const h = degToRad(Number(v.heading ?? 90));
      dir = new Vec2(Math.sin(h), -Math.cos(h));
    }
    const spec: Dict = this.trams.lines.get(v.line)?.vehicle ?? {};
    const local = CityGeometry.slotLocal(spec, this.player.view.slot ?? null);
    const left = new Vec2(dir.y, -dir.x);
    return { pos: front.add(dir.mul(local.x)).add(left.mul(local.y)), dir, heading: fposmod(radToDeg(Math.atan2(dir.x, -dir.y)), 360.0), vehicle: v };
  }

  /** Where the player rides over the ground now (cm), or zero when not aboard. */
  riderGround(): Vec2 {
    return this.riderPlace()?.pos ?? new Vec2();
  }

  /**
   * Aboard a tram, a frame: overhead the view keeps the tram in sight; in
   * first person the eye sits at the player's seat, turning with the tram,
   * and on first sitting looks out on the platform side. Nothing walks:
   * steering is not the rider's.
   */
  private ride(delta: number): void {
    const pack = this.host.pack;
    if (pack === null) {
      return;
    }
    const place = this.riderPlace();
    if (place === null) {
      return;
    }
    if (!this.host.firstPerson) {
      pack.keepInView(place.pos, delta);
      return;
    }
    pack.fpvSeat(this.seatEye(place), place.heading);
    if (!this.seatFaced) {
      this.seatFaced = true;
      const v = place.vehicle;
      const stop = this.trams.nextStop(v);
      const direction = v.direction === "west" ? 1 : 0;
      const side = this.trams.platformSide(String(v.line ?? ""), String(stop.id ?? ""), direction, place.pos, place.dir);
      const out = new Vec2(place.dir.y, -place.dir.x).mul(side);
      const fpv = pack.fpv as FpvCamera;
      fpv.look(FpvCamera.yawAlong(out) - fpv.yaw, -fpv.pitch);
    }
  }

  /**
   * The first-person eye aboard (metres): over the player's drawn body in
   * its slot, at a seated or a standing eye height as it is posed; over its
   * ground place where the body is not drawn in 3D.
   */
  private seatEye(place: { pos: Vec2 }): Vector3 {
    const pack = this.host.pack as StylePack;
    const body = pack.nodes.get(this.player.id);
    if (body !== undefined && body.parent !== null) {
      const sitting = pack.poses.get(this.player.id) === "sitting";
      const at = body.getWorldPosition(new Vector3());
      return at.add(new Vector3(0, sitting ? FpvCamera.SEATED_EYE : FpvCamera.EYE_HEIGHT, 0));
    }
    const at = place.pos.div(100.0);
    return new Vector3(at.x, FpvCamera.EYE_HEIGHT, at.y);
  }

  /** The player's own events since the last projection: notices for the tram's. */
  private takePlayerEvents(): void {
    const world = this.driver.world;
    if (world === null) {
      return;
    }
    let events: unknown;
    try {
      events = JSON.parse(world.takePlayerEvents());
    } catch {
      events = null;
    }
    if (Array.isArray(events) && events.length > 0) {
      this.noticeEvents(events);
    }
  }

  /**
   * Notices for the player's own events: a full tram leaving it behind, being
   * stepped off the rails for a tram it stood in the way of, and each
   * refusal of a Board or an Alight (or a Use boarding); a Use refused
   * because the anchor is taken, reserved or out of reach, or a room seat's
   * Go refused so with a Use waiting on it; and for full rooms, a steered
   * step refused at a full room's door, a Go queued for one, and a Go let
   * into the next room of the overflow chain. Other refusals are the
   * prediction's to correct.
   */
  noticeEvents(events: readonly unknown[]): void {
    const player = this.player;
    for (const e of events) {
      const kind: Dict = e !== null && typeof e === "object" ? ((e as Dict).kind ?? {}) : {};
      switch (kind.type) {
        case "LeftBehind": {
          const stop = String(kind.stop ?? "");
          // The way the player waits: its own wait, else its platform's.
          const wait = player.view.waiting_for;
          let direction = this.nav !== null ? (this.trams.platform(this.nav.roomAt(player.cell))?.direction ?? 0) : 0;
          if (wait !== null && typeof wait === "object" && (wait.direction ?? null) !== null) {
            direction = wait.direction === "west" ? 1 : 0;
          }
          const n = this.trams.secondsUntil(this.trams.lineOfStop(stop), stop, direction, this.driver.tickTime);
          this.hud.notify(n >= 0 ? `The tram is full — next one in ${n} s` : "The tram is full — wait for the next one");
          break;
        }
        case "SteppedAside":
          this.hud.notify(STEPPED_ASIDE_NOTICE);
          break;
        case "Waitlisted": {
          const room = this.roomName(String(kind.room ?? ""));
          if (Math.trunc(Number(kind.position ?? 1)) === 1) {
            this.hud.notify(`You're next in line for the ${room}.`);
          } else {
            this.hud.notify(`You're in line for the ${room}.`);
          }
          break;
        }
        case "Overflowed":
          this.hud.notify(`The ${this.roomName(String(kind.from ?? ""))} is full; you've been let into the ${this.roomName(String(kind.to ?? ""))}.`);
          break;
        case "Rejected": {
          const reason = kind.reason;
          const command = String(kind.command ?? "");
          if (command === "Use") {
            // A read refused never opens its overlay.
            this.interaction.clearAwaitedRead();
          }
          // A use waiting on a refused walk will not happen. A room seat is
          // reached by Go {Seat} first, so the loser of a race for it hears
          // here why its sit never came.
          let seatLost = "";
          if (command === "Go") {
            if (player.useWaiting() && (String(reason) === "SeatTaken" || String(reason) === "NotYourSeat")) {
              seatLost = String(reason) === "SeatTaken" ? "AnchorTaken" : "NotYourSeat";
            }
            player.forgetUse();
          }
          if (seatLost !== "") {
            this.hud.notify(Main.useNotice(seatLost));
          } else if (command === "Board" || command === "Alight" || (command === "Use" && player.lastUse === "board")) {
            this.hud.notify(Main.tramNotice(String(kind.reason ?? "")));
          } else if (reason !== null && typeof reason === "object" && "RoomFull" in reason) {
            this.turnedAwayTold = String(reason.RoomFull?.room ?? "");
            this.hud.notify(Main.roomFullNotice(this.roomName(this.turnedAwayTold)));
          } else if (command === "Use" && Main.useNotice(String(reason)) !== "") {
            // Sent from short of an anchor someone holds: the core checks
            // where the player stands first, but the reason is the one
            // holding it.
            const why = player.lastUseHeld && String(reason) === "NotAtAnchor" ? "AnchorTaken" : String(reason);
            this.hud.notify(Main.useNotice(why));
          }
          break;
        }
        default:
          break;
      }
    }
  }

  /** The notice for a Use the core refused, by its reason; "" for a refusal the player need not read. */
  static useNotice(reason: string): string {
    switch (reason) {
      case "AnchorTaken":
        return "Someone is already there.";
      case "NotYourSeat":
        return "That seat is reserved for someone else.";
      case "NotAtAnchor":
        return "Step up to it to use it.";
      default:
        return "";
    }
  }

  /**
   * Tells the player when its steering is turned away at a full room's door.
   * The prediction refuses that step as the core would, so no refusal comes
   * back from the core to raise the notice.
   */
  private noticeTurnedAway(): void {
    if (this.player.turnedAway === this.turnedAwayTold) {
      return;
    }
    this.turnedAwayTold = this.player.turnedAway;
    if (this.turnedAwayTold !== "") {
      this.hud.notify(Main.roomFullNotice(this.roomName(this.turnedAwayTold)));
    }
  }

  /** The notice for a steered step refused at the door of `room` (its name). */
  static roomFullNotice(room: string): string {
    return `The ${room} is full — choose Go in to queue.`;
  }

  /** A room's name as the layout gives it, or its ID when the layout has no such room. */
  roomName(id: string): string {
    for (const d of this.manifest.city?.districts ?? []) {
      for (const f of d.facilities ?? []) {
        for (const r of f.rooms ?? []) {
          if (String(r.id ?? "") === id) {
            return String(r.name ?? id);
          }
        }
      }
    }
    return id;
  }

  /** The notice for a Board or an Alight the core refused, by its reason. */
  static tramNotice(reason: string): string {
    switch (reason) {
      case "NotOnPlatform":
        return "Stand on a tram platform to wait for the tram.";
      case "VehicleFull":
        return "This tram is full — wait here for the next one.";
      case "NotYourDirection":
        return "No tram runs on from this platform — cross to the other one.";
      case "NotStanding":
        return "The doors are shut — get off at the next stop.";
      case "NotAboard":
        return "You are not on a tram.";
      default:
        return "The tram could not do that.";
    }
  }

  // ---- First-person view ----

  /** F / View: into first person in a 3D style (a note in 2D), or out. */
  toggleFpv(): void {
    if (this.host.firstPerson) {
      this.leaveFpv();
      return;
    }
    const player = this.player;
    if (!player.present && !player.aboard) {
      this.hud.notify("Join as a player to walk in first person (launch with --as=registered).");
      return;
    }
    const pack = this.host.pack;
    if (pack === null || !pack.supportsFpv()) {
      // Per the fpv-in-2d setting: offer the nearest 3D style, or stay.
      if (this.options.fpv_in_2d === "stay") {
        this.hud.notify(FPV_2D_NOTE);
      } else {
        this.hud.notify(FPV_2D_NOTE, "Switch to low-poly", () => this.toLowpolyFirstPerson());
      }
      return;
    }
    const h = player.heading;
    if (this.host.setFpv(true, !h.isZero() ? radToDeg(Math.atan2(-h.x, -h.y)) : 0.0)) {
      this.resize();
      this.hud.dismissNotices();
      this.hud.showCrosshair(true);
      pack.fpvFollow(player.shown);
      this.captureMouse(true);
    }
  }

  leaveFpv(): void {
    this.seatFaced = false;
    this.captureMouse(false);
    if (this.host.pack !== null) {
      this.lookAt("");
    }
    this.host.setFpv(false);
    this.hud.showCrosshair(false);
  }

  private toLowpolyFirstPerson(): void {
    for (const d of this.styles) {
      if (d === "lowpoly_tropical") {
        void this.switchStyle(d).then(() => this.toggleFpv());
        return;
      }
    }
  }

  /**
   * Holds the mouse for looking round (or lets it go): the first-person
   * eye turns with it while held. In a page the pointer is locked to the
   * canvas, which the browser grants only on a press or a click; refused,
   * the eye still turns with the mouse as it moves.
   */
  captureMouse(on: boolean): void {
    const fpv = this.host.pack?.fpv ?? null;
    if (fpv !== null) {
      fpv.captured = on;
    }
    const canvas = this.canvas;
    if (canvas === null || typeof document === "undefined") {
      return;
    }
    if (on && document.pointerLockElement !== canvas) {
      try {
        const asked = canvas.requestPointerLock() as unknown;
        if (asked instanceof Promise) {
          asked.catch(() => {});
        }
      } catch {
        // Refused: no press or click to grant it.
      }
    } else if (!on && document.pointerLockElement === canvas) {
      document.exitPointerLock();
    }
  }

  /**
   * Mouse motion by `relative` pixels: looking round is the world's, and
   * stops with the rest of it while a screen has the input (main.gd's
   * _input).
   */
  private mouseMoved(relative: Vec2): void {
    if (!this.router.worldEnabled) {
      return;
    }
    this.host.pack?.fpv?.handle(relative);
  }

  /** A screen steer (x right, y down) as a ground direction in first person: up the screen walks where the eye faces, whatever its pitch. */
  fpvSteer(screenDir: Vec2): Vec2 {
    const ahead = (this.host.pack?.fpv as FpvCamera).forward();
    const right = new Vec2(-ahead.y, ahead.x);
    return right.mul(screenDir.x).sub(ahead.mul(screenDir.y)).normalized();
  }

  /** Shows the name tag of whoever the first-person view rests on. */
  private lookAt(id: string): void {
    const pack = this.host.pack as StylePack;
    if (pack.hovered === id) {
      return;
    }
    const was = pack.hovered;
    pack.hovered = id;
    pack.refreshLabel(was);
    pack.refreshLabel(id);
  }

  /**
   * A / Space, in every view, does what the prompt says (see
   * InteractionController.choice): aboard, step off at a stop; on a
   * platform, wait for the tram or board it; otherwise the verb shown for
   * what the player uses or faces (main.gd's _interact).
   */
  interactNow(): void {
    // Waiting, A does nothing (the prompt asks for nothing): acting on the
    // crosshair would walk the player off the platform and end the wait.
    if (this.player.waiting) {
      return;
    }
    const now = this.interaction.choice();
    if (now.tram?.act === "alight") {
      this.player.alight();
    } else if ("target" in now) {
      this.interaction.act(now.target, Math.trunc(now.verb ?? 0));
    }
  }

  /** E / Y: the prompt shows the target's next verb. */
  nextVerb(): void {
    if (this.interact !== null && "verb" in this.interaction.choice()) {
      this.interact.cycle();
    }
  }

  /** Backspace / B: stops a walk, and in first person frees the mouse too. */
  cancel(): void {
    const fpv = this.host.pack?.fpv ?? null;
    if (fpv !== null && fpv.captured) {
      this.captureMouse(false);
    }
    this.player.cancel();
  }

  /**
   * A click (or a tap) on someone selects them; on a placement or seat
   * that offers more than Inspect it acts with that target's first verb, so
   * a free seat is sat on and a noticeboard read; elsewhere on the ground,
   * and on something that offers only Inspect, it walks the player there
   * (Go, not predicted).
   */
  onWalkTo(screenPos: Vec2): void {
    const pack = this.host.pack;
    if (pack === null) {
      return;
    }
    if (this.host.firstPerson) {
      // In first person a click takes the mouse back; A / Space acts.
      this.captureMouse(true);
      return;
    }
    const who = pack.pick(screenPos);
    this.host.setSelected(who);
    if (who !== "" || !this.player.present) {
      return;
    }
    const ground = pack.groundAt(screenPos);
    if (ground === null) {
      return;
    }
    const tapped = this.interaction.tapTarget(ground);
    if (Object.keys(tapped).length > 0 && Interact.usable(tapped)) {
      this.interaction.act(tapped, 0);
    } else {
      this.player.goPoint(ground);
    }
  }

  // ---- The station computer ----

  /**
   * The station computer's source: Sample station, made once and kept
   * (main.gd's `_station_source`; live mode is the desktop app's). A page
   * cannot read the recording as it goes, so the first call fetches it and
   * answers null until it is in; `stationSourceReady` waits for it.
   */
  stationSource(): StationSource | null {
    if (this.stationSourceNow === null) {
      void this.stationSourceReady();
    }
    return this.stationSourceNow;
  }

  private sampleLoading: Promise<StationSource> | null = null;

  /** The station computer's source once its recording is in: fetched the first time it is asked for. */
  stationSourceReady(): Promise<StationSource> {
    if (this.sampleLoading === null) {
      const began = typeof performance !== "undefined" ? performance.now() : 0;
      let bytes = 0;
      this.sampleLoading = loadSampleFiles(async (path) => {
        const got = await this.readStationFile(path);
        bytes += got?.length ?? 0;
        return got;
      }).then((files) => {
        this.stationLoadMs = (typeof performance !== "undefined" ? performance.now() : 0) - began;
        this.stationLoadBytes = bytes;
        this.stationSourceNow = new SampleSource(files, this.stationClock);
        return this.stationSourceNow;
      });
    }
    return this.sampleLoading;
  }

  /**
   * The core confirmed the player using a workstation's computer: the
   * camera settles behind the chair and the computer opens.
   */
  onUseBegan(target: Dict, capability: string): void {
    if (capability !== "use" || target.kind !== "workstation" || this.computerOpen()) {
      return;
    }
    const chair = Main.chairOf(target);
    this.viewBeforeComputer = this.host.pack !== null ? this.host.pack.settleView(chair.pos, chair.facing) : null;
    this.openComputer(target, false);
  }

  /**
   * The using ended without the computer's Stand up: the core released or
   * moved the player (or it switched to sitting). The computer closes and
   * sends nothing more.
   */
  onUseEnded(target: Dict): void {
    if (this.computerOpen() && this.computer !== null && !this.computer.watch && this.computer.desk.target === String(target.target ?? "")) {
      this.stack.remove(this.computer);
    }
  }

  /**
   * "Look at screen": the computer in watch mode, where the source allows
   * it (see mayWatch). The prompt offers it nowhere else, so the refusal is
   * for a target chosen before the source changed.
   */
  onWatchRequested(target: Dict): void {
    if (this.computerOpen()) {
      return;
    }
    const desk = this.deskOf(target);
    if (!this.mayWatch(target)) {
      this.hud.notify(WATCH_REFUSED);
      return;
    }
    this.openComputer(target, true);
    this.watching = { at: JSON.stringify(this.player.cell), desk: desk.target, occupant: String(Main.occupantAt(this.lastProjection, desk.target).id ?? "") };
  }

  /**
   * Whether the player may look at the screen of `target`'s desk: in sample
   * mode only where an agent sits (and live only at a desk bound to a
   * station the player's source can see: ComputerScreen.mayWatch). The
   * interaction controller asks it before offering "Look at screen". Before
   * the recording is in, the sample's rule holds: it needs no source.
   */
  mayWatch(target: Dict): boolean {
    const desk = this.deskOf(target);
    const agentSits = StylePack.occupantKey(Main.occupantAt(this.lastProjection, desk.target)).endsWith("Agent");
    return ComputerScreen.mayWatch(desk, this.stationSourceNow, agentSits);
  }

  /**
   * Watch mode ends by itself, each projection: when the watcher is no
   * longer where it stood (it walked or was moved), or the one it watched
   * no longer sits at the desk.
   */
  followWatch(own: Dict): void {
    if (Object.keys(this.watching).length === 0 || !this.computerOpen() || this.computer === null || !this.computer.watch) {
      return;
    }
    const occupant = String(Main.occupantAt(own, this.watching.desk).id ?? "");
    if (!this.player.present || JSON.stringify(this.player.cell) !== this.watching.at || occupant !== this.watching.occupant) {
      this.stack.remove(this.computer);
    }
  }

  /** Opens the station computer on `target`'s desk, to use or to watch. */
  openComputer(target: Dict, watch: boolean): ComputerScreen {
    const computer = new ComputerScreen();
    this.computer = computer;
    computer.settings = this.settings;
    computer.glyphs = this.glyphs;
    computer.module = this.driver.module;
    computer.desk = this.deskOf(target);
    computer.watch = watch;
    computer.left.connect(() => this.onComputerLeft(computer));
    computer.settings_requested.connect((page) => this.openSettings(page));
    // Signing in and Disconnect are live mode's: the desktop app's.
    computer.sign_in_requested.connect(() => computer.showStationNote(DESKTOP_ONLY_NOTE));
    computer.disconnect_requested.connect(() => computer.showStationNote(DESKTOP_ONLY_NOTE));
    computer.closed.connect(() => this.onComputerClosed(computer));
    this.stack.push(computer);
    const source = this.stationSource();
    if (source !== null) {
      computer.open(computer.desk, source, watch);
    } else {
      // "Starting…" while the recording comes; the computer opens on it if
      // it is still open by then.
      void this.stationSourceReady().then((ready) => {
        if (this.computer === computer && this.computerOpen()) {
          computer.open(computer.desk, ready, watch);
        }
      });
    }
    this.monitor.computer = computer;
    return computer;
  }

  /**
   * The player left the computer: using it, that is standing up, sent
   * through the normal path; watching sent nothing to begin with.
   */
  private onComputerLeft(screen: ComputerScreen): void {
    if (!screen.watch) {
      this.stopUsingAt(String(screen.desk.target ?? ""));
    }
  }

  /** However the computer closed, the camera goes back. */
  private onComputerClosed(screen: ComputerScreen): void {
    if (screen !== this.computer) {
      return;
    }
    this.watching = {};
    if (this.host.pack !== null && this.viewBeforeComputer !== null) {
      this.host.pack.restoreView(this.viewBeforeComputer);
    }
    this.viewBeforeComputer = null;
    this.computer = null;
    this.monitor.computer = null;
  }

  /**
   * The seats and placements someone sits at or uses in `projection`, as a
   * set: every screen shows in use there and idle elsewhere. A seat taken
   * by someone still walking to it is not in use yet.
   */
  static occupiedDesks(projection: Dict): Set<string> {
    return new Set(usersByTarget(projection).keys());
  }

  /** Who sits at, or uses, `target` in `projection` (their view), or {} (InteractionController.occupant_at). */
  static occupantAt(projection: Dict, target: string): Dict {
    return usersByTarget(projection).get(target) ?? {};
  }

  /**
   * The workstations' screens for the frame, on the pack shown now: the
   * player's own computer fed to its desk while seated there or watching
   * close by (StationMonitor). Where the player stands is their own view's
   * place (main.gd's `_you`, which the player's and the map's phases carry).
   */
  private showScreens(delta: number): void {
    if (this.monitor.pack !== this.host.pack) {
      this.monitor.setPack(this.host.pack);
    }
    this.monitor.viewerAt = this.you();
    this.monitor.advance(delta);
  }

  computerOpen(): boolean {
    return this.computer !== null && this.stack.screens.includes(this.computer);
  }

  /**
   * Where the chair is (cm) and the way its sitter faces (degrees clockwise
   * from north), from a workstation target (see Interact.in_use).
   */
  static chairOf(target: Dict): { pos: Vec2; facing: number } {
    let facing = 0;
    for (const a of target.thing?.anchors ?? []) {
      if (a.type === "sit") {
        facing = Math.trunc(Number(a.facing ?? 0));
        break;
      }
    }
    const at = target.pos;
    const pos = at instanceof Vec2 ? at : at !== null && typeof at === "object" ? new Vec2(Number(at.x ?? 0), Number(at.z ?? at.y ?? 0)) : new Vec2(0, 0);
    return { pos, facing };
  }

  // ---- The page ----

  private resize(): void {
    if (typeof window === "undefined") {
      return;
    }
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.stack.resized(w);
    if (this.renderer === null) {
      return;
    }
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(w, h, false);
    const pack = this.host.pack;
    if (pack !== null) {
      pack.viewSize = new Vec2(w, h);
      if (pack instanceof Pack3D && pack.camera !== null) {
        pack.camera.aspect = w / h;
        pack.camera.updateProjectionMatrix();
      }
      if (pack.fpv !== null) {
        pack.fpv.aspect = w / h;
        pack.fpv.updateProjectionMatrix();
      }
    }
  }

  private pack3d(): Pack3D | null {
    return this.host.pack instanceof Pack3D && this.router.worldEnabled ? this.host.pack : null;
  }

  /**
   * The keys, the mouse, the wheel and touch, as Godot hands them to its
   * nodes: each key and click goes through `dispatch`; the pack takes the
   * pointer's drags, the wheel and its own keys while the world takes input.
   */
  private listen(): void {
    const canvas = this.canvas as HTMLCanvasElement;
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", (e) => this.onKey(e, true));
    window.addEventListener("keyup", (e) => this.onKey(e, false));
    window.addEventListener("blur", () => {
      this.router.windowBlurred();
      this.host.pack?.endDrag();
    });
    this.pads.disconnected.connect((device) => this.router.joyDisconnected(device));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("mousedown", (e) => {
      this.dispatch(fromMouseButton(e, true));
      if (e.button === 2) {
        this.pack3d()?.pointerPress(true);
      }
    });
    window.addEventListener("mouseup", (e) => {
      if (e.target === canvas) {
        this.dispatch(fromMouseButton(e, false));
      }
      if (e.button === 2) {
        this.host.pack instanceof Pack3D && this.host.pack.pointerPress(false);
      }
    });
    window.addEventListener("mousemove", (e) => {
      this.glyphs.note({ type: "mouse_motion", relative: new Vec2(e.movementX, e.movementY) });
      // Godot reports mouse motion in the window's own pixels, which on a
      // high-density screen are device pixels: the eye turns by those, so a
      // move of the hand turns it, and the orbit camera's right-drag, as far
      // in both clients.
      this.mouseMoved(new Vec2(e.movementX, e.movementY).mul(window.devicePixelRatio || 1));
      this.pack3d()?.pointerDrag(new Vec2(e.movementX, e.movementY).mul(window.devicePixelRatio || 1));
    });
    // The browser lets go of a locked pointer itself (Esc): the eye stops
    // turning with the mouse then, as Esc frees it in Godot.
    let locked = false;
    document.addEventListener("pointerlockchange", () => {
      const now = document.pointerLockElement === canvas;
      if (locked && !now) {
        const fpv = this.host.pack?.fpv ?? null;
        if (fpv !== null) {
          fpv.captured = false;
        }
      }
      locked = now;
    });
    window.addEventListener("touchstart", (e) => this.glyphs.note({ type: "touch", pressed: true, position: new Vec2(e.touches[0]?.clientX ?? 0, e.touches[0]?.clientY ?? 0) }), { passive: true });
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (this.pack3d() === null) {
          return;
        }
        // A notch of a mouse wheel is about a hundred of these; a trackpad
        // sends many small ones.
        this.wheel += e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * 33;
        while (Math.abs(this.wheel) >= 100) {
          this.host.pack?.zoomStep(this.wheel < 0 ? 1 : -1);
          this.wheel -= Math.sign(this.wheel) * 100;
        }
      },
      { passive: false },
    );
    canvas.addEventListener("dblclick", (e) => this.pack3d()?.pointerDoubleClick(new Vec2(e.clientX, e.clientY)));
    // On a touch screen the hints are the way to the game menu: a tap on
    // them opens it, as Esc or Start does.
    this.hud.hintsChip.addEventListener("click", () => this.onMenu());
  }

  /**
   * A key, down or up. Typing in a text field stays the field's; the
   * browser's own shortcuts (with Ctrl, Cmd or Alt) stay the browser's;
   * the developer panel's controls keep their own keys. Anything a screen
   * or the world takes does not also do what the page would.
   */
  private onKey(e: KeyboardEvent, pressed: boolean): void {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }
    const event = fromKeyboard(e, pressed);
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (target !== null && target.closest("[data-own-focus]") !== null && event.keycode !== KEY.F1 + 2) {
      return;
    }
    if (target instanceof HTMLInputElement && target.type === "text" && !Main.leavesTextField(event.keycode)) {
      return;
    }
    const took = this.dispatch(event);
    if (took || !this.router.worldEnabled || ([KEY.SPACE, KEY.TAB, KEY.UP, KEY.DOWN, KEY.LEFT, KEY.RIGHT, KEY.PAGEUP, KEY.PAGEDOWN] as number[]).includes(event.keycode)) {
      e.preventDefault();
    }
    if (pressed && !e.repeat && this.router.worldEnabled) {
      this.pack3d()?.keyDown(e.code);
    }
  }

  /** The keys that act from a text field: they move the focus or leave the screen, where any other types. */
  private static leavesTextField(keycode: number): boolean {
    return ([KEY.TAB, KEY.UP, KEY.DOWN, KEY.ESCAPE, KEY.ENTER, KEY.KP_ENTER] as number[]).includes(keycode);
  }

  /** What the measuring and capture tools read (tools/capture.mjs). */
  stats(): Dict {
    const info = this.renderer?.info;
    const pack = this.pack3d() ?? (this.host.pack instanceof Pack3D ? this.host.pack : null);
    const costs = [...this.costs.subarray(0, Math.min(this.frames, this.costs.length))].sort((a, b) => a - b);
    const cost = (q: number): number => (costs.length > 0 ? Math.round(costs[Math.min(costs.length - 1, Math.floor(costs.length * q))] * 100) / 100 : 0);
    const top = this.stack.top();
    const focused = typeof document !== "undefined" ? document.activeElement : null;
    return {
      workMs: { median: cost(0.5), p95: cost(0.95) },
      tick: this.driver.world?.tick() ?? -1,
      minutes: this.model.time,
      rain: this.host.rain,
      occupants: this.model.occupants.size,
      vehicles: this.model.vehicles.size,
      frames: this.frames,
      firstFrameMs: this.firstFrameMs,
      calls: info?.render.calls ?? 0,
      triangles: info?.render.triangles ?? 0,
      geometries: info?.memory.geometries ?? 0,
      programs: info?.programs?.length ?? 0,
      baked: pack?.baked ?? null,
      lamps: pack?.lampGrid?.count ?? 0,
      missing: pack?.missingScenes ?? [],
      unmapped: pack?.missing ?? [],
      camera: pack?.rig !== null && pack?.rig !== undefined ? { preset: pack.rig.preset, yaw: pack.rig.yaw, pitch: pack.rig.pitch, distance: pack.rig.distance } : null,
      speed: this.driver.speed,
      paused: this.driver.paused,
      viewer: this.driver.viewer,
      player: this.player.id,
      you:
        this.player.id === ""
          ? null
          : {
              status: this.player.status(),
              cell: this.player.cell,
              shown: { x: this.player.shown.x, z: this.player.shown.y },
              present: this.player.present,
              aboard: this.player.aboard,
              core: this.player.view.pos ?? null,
              room: this.nav?.roomAt(this.player.cell) ?? "",
              prompt: this.interaction.prompt.text ?? "",
              reading: this.interaction.panelOpen() ? (this.interaction.panel as PanelScreen).target : "",
              using: this.computerOpen() ? String(this.computer?.desk.target ?? "") : "",
              firstPerson: this.host.firstPerson,
              fpv: pack?.fpv !== null && pack?.fpv !== undefined ? { yaw: pack.fpv.yaw, pitch: pack.fpv.pitch, captured: pack.fpv.captured, eye: pack.fpv.position.toArray() } : null,
              locked: typeof document !== "undefined" && document.pointerLockElement !== null,
            },
      ui: {
        screens: this.stack.screens.map((s) => s.constructor.name),
        top: top?.constructor.name ?? "",
        dialog: top?.root.getAttribute("aria-labelledby") ? (document.getElementById(String(top.root.getAttribute("aria-labelledby")))?.textContent ?? "") : "",
        focus: focused instanceof HTMLElement ? (focused.getAttribute("aria-label") ?? focused.textContent ?? "").trim().slice(0, 60) || focused.tagName : "",
        device: this.glyphs.device,
        worldEnabled: this.router.worldEnabled,
        skin: this.ui.spec.colours?.panel ?? "",
      },
      station: {
        open: this.computerOpen(),
        state: this.computer?.state ?? "",
        app: this.computer?.app?.appName ?? "",
        loadMs: Math.round(this.stationLoadMs),
        loadBytes: this.stationLoadBytes,
        screens: this.host.pack !== null ? Object.fromEntries([...this.host.pack.screens].map(([id, shown]) => [id, shown.state])) : {},
        renders: this.monitor.renders,
        paintMs: Math.round(this.monitor.paintMs * 100) / 100,
      },
    };
  }
}

/** Shows the plain message the page falls back to, with its reason. */
function fallback(reason: string): void {
  const panel = document.getElementById("fallback");
  const text = document.getElementById("fallback-reason");
  if (text !== null) {
    text.textContent = reason;
    text.style.whiteSpace = "pre-line";
  }
  if (panel !== null) {
    panel.hidden = false;
  }
  console.error("city: " + reason.replaceAll("\n", " "));
}

function start(): void {
  const canvas = document.getElementById("view");
  const panel = document.getElementById("fallback");
  if (!(canvas instanceof HTMLCanvasElement)) {
    return;
  }
  if (typeof WebAssembly !== "object" || typeof WebGL2RenderingContext === "undefined") {
    fallback("This browser has no WebAssembly or no WebGL 2, and the city needs both.");
    return;
  }
  if (panel !== null) {
    panel.hidden = true;
  }
  const main = new Main(canvas, document.body);
  (window as unknown as { city: Main }).city = main;
  main.boot(CityArgs.fromQuery(window.location.search)).catch((e: unknown) => {
    fallback("The city could not start: " + (e instanceof Error ? e.message : String(e)));
  });
}

// Only in a page: the unit tests make a Main of their own.
if (typeof document !== "undefined" && document.getElementById("view") !== null) {
  start();
}
