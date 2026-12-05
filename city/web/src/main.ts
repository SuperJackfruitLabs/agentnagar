// Follows city/godot/main.gd, as far as these phases go: boot into the
// title or straight into play as the launch options say, the projection's
// path into the scene, the frame, and the interface: the HUD, the screens
// (the title, the game menu, settings and rebinding, joining and the look,
// About, the style picker), the developer panel, and the router that sends
// keys, the mouse, controllers and touch to the top screen or to the world.
//
// One live district, simulated by the Rust world core in the page and drawn
// by the style pack shown. Every feed is a fixture, and the fixture notice
// says so on screen.
//
// The map opens over play, the game menu or the title, and the displays
// show their panels in the world at three distances and in the overlay.
//
// Not here yet, each with the phase that brings it: walking, first person
// and what the player does (W3: the player controller attaches at
// `attachPlayer`, and the HUD's prompt and hints are ready for it; a read
// the core confirms opens its overlay through `onReadBegan`). An option or
// a key that asks for it says so on screen. The station computer opens on
// the sample station, whose recording is fetched the first time a computer
// opens.

import "./core/ui/ui.css";
import { CustomToneMapping, PCFShadowMap, SRGBColorSpace, Scene, WebGLRenderer } from "three";
import * as CityArgs from "./core/args";
import { setCatalogue } from "./core/catalogue";
import * as CityGeometry from "./core/city_geometry";
import { kinds } from "./core/catalogue";
import { CityModule, CityWorld } from "./core/city_world";
import type { Dict } from "./core/gd";
import { Vec2 } from "./core/gd";
import type { InputEvent } from "./core/input_router";
import { InputRouter, KEY, PadReader, fromKeyboard, fromMouseButton } from "./core/input_router";
import { Motion } from "./core/motion";
import { MapModel } from "./core/map/map_model";
import { MapScreen } from "./core/map/map_screen";
import { MapTheme } from "./core/map/map_theme";
import { NavQuery } from "./core/nav_query";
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
import { StylePack } from "./styles/style_pack";
import * as Surfaces from "./styles/surfaces";
import { AnimeCelPack } from "./styles/anime_cel/pack";
import { LowpolyTropicalPack } from "./styles/lowpoly_tropical/pack";
import { NeonNoirPack } from "./styles/neon_noir/pack";
import { SolarpunkPack } from "./styles/solarpunk/pack";
import { VoxelPack } from "./styles/voxel/pack";
import { PixelArtPack } from "./styles/pixel_art/pack";

const BUILD_HINT = "The city's world module is not built.\nRun: city/scripts/build-web.sh\nthen reload this page.";
/** The sample panels the district's displays show, beside its manifest. */
const PANELS = ["panels/guild-hall.json", "panels/library-shelves.json", "panels/square-notices.json"];
/** The longest step of real time one frame takes: a page left in the background picks up where it was. */
const LONGEST_FRAME_S = 0.5;
/** How long the camera takes to fly down from the title (StylePack.FLIGHT_S). */
const FLIGHT_S = 1.2;
/** How long a spectator's view glides to a place the map's Go chose; calm mode cuts. */
const MAP_FLIGHT_S = 0.6;
/** What a later phase brings, said when it is asked for. */
const FIRST_PERSON_LATER = "First person is not in this build yet.";
/** What "Look at screen" says where the player may not watch. */
const WATCH_REFUSED = "You can't see this screen.";

/**
 * The player, as far as this phase needs one: who joined, how, and in what
 * look. The player controller (W3) takes over from here: it predicts and
 * steers the avatar, and feeds the HUD's prompt.
 */
export interface PlayerSlot {
  id: string;
  as: string;
  look: string;
  observer: boolean;
  /** The player's own view in the last projection ({} before it has one). */
  view: Dict;
  aboard: boolean;
}

function noPlayer(): PlayerSlot {
  return { id: "", as: "", look: "0,0", observer: false, view: {}, aboard: false };
}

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
  player: PlayerSlot = noPlayer();
  nav: NavQuery | null = null;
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
  /** Whether a style's files are being fetched for a switch (one switch at a time). */
  private switching = false;
  /** The map while it is open, else null or closed. */
  map: MapScreen | null = null;
  /** The latest projection of the viewer shown, for the map's counts of people inside and for who sits at a desk. */
  lastProjection: Dict = {};
  /** Whether the main view draws no 3D (the map holds it off while it covers the window). */
  disable3d = false;
  /** The overlay open now (Inspect or Read), else null or closed (InteractionController._panel). */
  panel: PanelScreen | null = null;
  /** The overlay opened for a reading the core confirmed: it closes when that reading ends (InteractionController._reading_panel). */
  readingPanel: PanelScreen | null = null;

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
    this.host.register("voxel", () => new VoxelPack());
    this.host.register("pixel_art", () => new PixelArtPack());
    this.host.register("lowpoly_tropical", () => new LowpolyTropicalPack());
    this.host.register("anime_cel", () => new AnimeCelPack());
    this.host.register("solarpunk", () => new SolarpunkPack());
    this.host.register("neon_noir", () => new NeonNoirPack());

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
    // Every style draws the displays' panels on their surfaces.
    this.host.surfaces = this.displays();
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
    r.toggle_fpv.connect(() => this.hud.notify(FIRST_PERSON_LATER));
    // Walking, acting and the look: the player controller's (W3).
    r.walk_to.connect((at) => this.playerIntent("walk_to", at));
    r.interact.connect(() => this.playerIntent("interact"));
    r.interact_alt.connect(() => this.playerIntent("interact_alt"));
    r.cancel.connect(() => this.playerIntent("cancel"));
    r.cycle_look.connect(() => this.playerIntent("cycle_look"));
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
   * Esc / Start: opens the game menu over the play view. The same press
   * does not reach the stack as a Back and close it again (dispatch stops
   * at the router).
   */
  private onMenu(): void {
    if (this.stack.top() === this.hud) {
      this.openMenu();
    }
  }

  /** A screen that shuts the world out takes the mouse too: a drag of the view held as it opens is let go. */
  private onScreenChanged(_top: Screen | null): void {
    if (!this.router.worldEnabled && this.host.pack !== null) {
      this.host.pack.endDrag();
    }
  }

  /** A camera preset is an overhead view. */
  private onCamera(preset: string): void {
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
    if (this.player.id !== "") {
      (this.driver.world as CityWorld).leave();
      this.departing = this.player.id;
    }
    this.player = noPlayer();
    this.joinWaiting = false;
    this.flyWaiting = false;
    this.host.setAvatar("");
    this.host.setSelected("");
    this.hud.statusText = "";
    this.hud.showCrosshair(false);
    this.hud.dismissNotices();
    this.hud.setPrompt("", "");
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

  // ---- The player (W3 attaches here) ----

  /**
   * Joins as the local player, who is then the viewer; false (with the
   * reason shown) if the world refuses. The world is asked as Godot's
   * Player.join asks it.
   */
  join(): boolean {
    const world = this.driver.world as CityWorld;
    const as = this.options.as;
    const look = this.options.look;
    let r: Dict;
    try {
      r = JSON.parse(world.join(as, look));
    } catch {
      r = { error: { code: "bad-reply", message: "the bridge did not answer in JSON" } };
    }
    if (r.ok !== true) {
      this.hud.showError(`Could not join as ${as}: ${JSON.stringify(r.error ?? r)}`);
      return false;
    }
    this.player = { id: String(r.id), as, look, observer: as === "observer", view: {}, aboard: false };
    this.host.setAvatar(this.player.id);
    // Anything a player before this one left untaken is not this one's.
    world.takePlayerEvents();
    if (this.host.pack === null) {
      this.setViewer(this.player.id);
    } else {
      this.followView(this.player.id);
    }
    this.attachPlayer(this.player.id);
    return true;
  }

  /**
   * Where the player controller attaches (W3): with a player joined as
   * `id`, it takes the router's steering, `playerIntent`'s acts, and the
   * HUD's prompt (`hud.setPrompt`), as main.gd's Player and
   * InteractionController do. Until it does, the avatar is drawn where the
   * core has it (`showAvatar`).
   */
  attachPlayer(_id: string): void {}

  /**
   * An act of the player's (walk to, act, more, stop, change look; the
   * map's Go: `stop_using`, then `go_room` with the room to walk to): the
   * player controller's, from W3.
   */
  playerIntent(_intent: string, _at: Vec2 | null = null, _room = ""): void {}

  /**
   * The desk a use or "Look at screen" target is (InteractionController's
   * `desk_of`): {target, kind, binding}, the binding a placement's own
   * from the manifest ({} for a hot desk).
   */
  deskOf(target: Dict): Desk {
    const id = String(target.target ?? "");
    let binding: Dict = {};
    if (target.type === "placement") {
      for (const d of this.manifest.city?.districts ?? []) {
        for (const p of d.placements ?? []) {
          if (p.id === id && p.binding !== null && typeof p.binding === "object") {
            binding = p.binding;
          }
        }
      }
    }
    return { target: id, kind: String(target.kind ?? ""), binding };
  }

  /**
   * The player stands up from the computer (Player.stop_using, then
   * InteractionController.offer_reopen for `target`): the player
   * controller's, from W3, which sends StopUsing through its own path.
   */
  stopUsingAt(_target: string): void {}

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

  /** `who`'s own view in projection `p` (Player.own_view), or {} once it has left. */
  static ownView(p: Dict, who: string): Dict {
    const all: Dict[] = [...(p.in_transit ?? [])];
    for (const room of p.rooms ?? []) {
      all.push(...(room.occupants ?? []), ...(room.waiting ?? []));
    }
    all.push(...(p.aboard ?? []));
    return all.find((v) => v.id === who) ?? {};
  }

  /**
   * What the player is doing, for the game menu's header (Player.status,
   * as far as the core's own view tells it: walking is the controller's).
   */
  static playerStatus(view: Dict, aboard: boolean): string {
    if (Object.keys(view).length === 0) {
      return "joining";
    }
    if (aboard) {
      return "aboard";
    }
    if (view.waiting_for !== null && view.waiting_for !== undefined) {
      return "waiting for the tram";
    }
    if (view.queue !== null && view.queue !== undefined) {
      return `queued at ${Math.trunc(Number(view.queue.position))}`;
    }
    const using = view.using;
    if ((view.seat !== null && view.seat !== undefined) || (using?.capability === "sit")) {
      return "sitting";
    }
    if (using?.capability === "read") {
      return "reading";
    }
    return view.pos !== null && view.pos !== undefined && view.dest !== null && view.dest !== undefined ? "walking" : "standing";
  }

  /** The player's own view from projection `p`, and the HUD's status from it. */
  private observePlayer(p: Dict): void {
    if (this.player.id === "") {
      return;
    }
    let own = p;
    if (p.viewer?.id !== this.player.id) {
      try {
        own = JSON.parse((this.driver.world as CityWorld).projectJson(this.player.id));
      } catch {
        own = {};
      }
    }
    this.player.view = Main.ownView(own, this.player.id);
    this.player.aboard = (own.aboard ?? []).some((v: Dict) => v.id === this.player.id);
    this.hud.setPlayer(Main.playerStatus(this.player.view, this.player.aboard), this.player.observer);
    this.followWatch(own);
    const present = this.player.view.pos !== null && this.player.view.pos !== undefined && !this.player.aboard;
    if (this.flyWaiting && present) {
      this.flyWaiting = false;
      this.flyDown(Motion.point(this.player.view.pos));
    }
  }

  /** The avatar drawn where the core's replayed trail has it (until the controller predicts it: W3). */
  private showAvatar(): void {
    const id = this.player.id;
    if (id === "" || !this.motion.has(id)) {
      return;
    }
    const trail = this.motion.sample(id, this.shownTime());
    const walking = this.motion.pace(id) > 0.0;
    const rest: string = this.model.occupants.get(id)?.pose ?? "standing";
    this.host.placeAvatar(trail.pos, trail.dir, walking ? "walking" : rest === "walking" ? "standing" : rest, this.motion.pace(id) * this.driver.speed);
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

  /**
   * "You are here", in metres: the player where they show, else the viewer
   * followed, else no one. (The player is shown where the core's trail has
   * them until the player controller predicts them: W3.)
   */
  you(): Vec2 | null {
    const v = this.player.id !== "" ? this.player.id : this.driver.viewer;
    if (v !== "" && v !== "public" && this.motion.has(v)) {
      return this.motion.sample(v, this.shownTime()).pos.div(100.0);
    }
    return null;
  }

  /** Which way "you" face: the way the player or the viewer followed goes, or at rest the way they face; zero for no one. */
  youFacing(): Vec2 {
    const v = this.player.id !== "" ? this.player.id : this.driver.viewer;
    if (v === "" || v === "public" || !this.motion.has(v)) {
      return new Vec2(0, 0);
    }
    const dir = this.motion.sample(v, this.shownTime()).dir;
    if (!dir.isZero() || this.player.id === "") {
      return dir;
    }
    const facing = Number(this.player.view.facing ?? 0) * (Math.PI / 180);
    return new Vec2(Math.sin(facing), -Math.cos(facing));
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
    if (this.player.view.seat !== null && this.player.view.seat !== undefined) {
      this.playerIntent("stop_using");
    }
    this.playerIntent("go_room", null, this.goRoom(place.rooms));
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
    const id = this.player.id;
    if (id !== "" && !this.player.aboard && this.motion.has(id)) {
      return this.motion.sample(id, this.shownTime()).pos;
    }
    return this.host.pack !== null ? this.host.pack.cameraGroundPos() : null;
  }

  /** A display chosen on the map's List tab: its overlay, read, over the map. */
  readFromMap(id: string): void {
    const placement = CityGeometry.placements(this.manifest).find((p) => p.id === id);
    this.openPanel({ type: "placement", target: id, kind: placement?.kind ?? "" }, true);
  }

  /**
   * The core has the player reading `target` ({type, target, kind}, as
   * Interact gives a target): its overlay opens, read. The player
   * controller calls this once the core confirms the read it asked for
   * (InteractionController._follow_reading), and `onReadEnded` once the
   * player reads it no longer.
   */
  onReadBegan(target: Dict): PanelScreen {
    this.readingPanel = this.openPanel(target, true);
    return this.readingPanel;
  }

  /** The player reads no longer (stepped away, stopped, or moved): the overlay of that reading closes. */
  onReadEnded(): void {
    if (this.readingPanel !== null && this.stack.screens.includes(this.readingPanel)) {
      this.stack.remove(this.readingPanel);
    }
    this.readingPanel = null;
  }

  /** Opens the overlay on `target`, read or inspected: its kind, and the panel its placement shows when it is bound to one (InteractionController._open_panel). */
  openPanel(target: Dict, reading = false): PanelScreen {
    const id = String(target.target);
    const screen = new PanelScreen();
    this.stack.push(screen);
    const panel = target.type === "placement" ? this.panelOf(id) : {};
    screen.open(id, panel, kinds()[String(target.kind)] ?? {}, reading, this.sourceOf(id));
    this.panel = screen;
    return screen;
  }

  /** Whether the overlay `openPanel` opened is still on the stack. */
  panelOpen(): boolean {
    return this.panel !== null && this.stack.screens.includes(this.panel);
  }

  /** The panel placement `id` shows (see city-contracts Panel), or {} when it is bound to none (InteractionController.panel_of). */
  panelOf(id: string): Dict {
    const world = this.driver.world;
    if (world === null) {
      return {};
    }
    try {
      const shown = JSON.parse(world.panelJson(id));
      return shown !== null && typeof shown === "object" && !Array.isArray(shown) && !("error" in shown) ? shown : {};
    } catch {
      return {};
    }
  }

  /** Where placement `id`'s content comes from (its binding's source), or "" for one bound to none (InteractionController.source_of). */
  sourceOf(id: string): string {
    for (const d of this.manifest.city?.districts ?? []) {
      for (const p of d.placements ?? []) {
        if (p.id === id && p.binding !== null && typeof p.binding === "object") {
          return String(p.binding.source ?? "");
        }
      }
    }
    return "";
  }

  /** The displays, each with the panel it shows (InteractionController.displays). */
  displays(): Dict[] {
    const out: Dict[] = Surfaces.ofLayout(this.manifest, StylePack.kinds());
    for (const s of out) {
      s.panel = this.panelOf(s.id);
    }
    return out;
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
    this.observePlayer(p);
    this.showStatus(Math.trunc(Number(p.tick ?? 0)));
  }

  /** The developer panel's status line, and the HUD's clock and weather. */
  private showStatus(tick: number): void {
    this.dev.setStatus(tick, this.model.time, this.driver.viewer, this.host.styleName(this.host.packDir));
    this.hud.setClock(this.model.time, this.host.rain);
  }

  activate(dir: string): void {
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
    this.showAvatar();
    // Everyone is placed for the frame: plants part round them.
    this.host.sway(delta);
    this.host.updateCutaway(null, this.roomOf(this.host.pack?.selected ?? ""));
    this.host.updateSurfaces(this.surfaceFocus(), this.panelOpen() ? (this.panel as PanelScreen).target : "", "");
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
    this.watching = { at: JSON.stringify(this.player.view.pos ?? null), desk: desk.target, occupant: String(Main.occupantAt(this.lastProjection, desk.target).id ?? "") };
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
    const present = this.player.view.pos !== null && this.player.view.pos !== undefined && !this.player.aboard;
    if (!present || JSON.stringify(this.player.view.pos ?? null) !== this.watching.at || occupant !== this.watching.occupant) {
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
    const pos = this.player.view.pos;
    this.monitor.viewerAt = pos !== null && pos !== undefined && !this.player.aboard ? Motion.point(pos).mul(0.01) : null;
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
      this.pack3d()?.pointerDrag(new Vec2(e.movementX, e.movementY));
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
