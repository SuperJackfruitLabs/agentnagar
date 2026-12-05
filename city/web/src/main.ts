// Follows city/godot/main.gd, as far as this phase goes: boot, the
// projection's path into the scene, and the frame.
//
// One live district, simulated by the Rust world core in the page and drawn
// by the style pack shown. Every feed is a fixture, and the fixture notice
// says so on screen.
//
// Not here yet, each with the phase that brings it: the player and
// everything it does (W3); the title, menus, settings and the developer
// panel (W4); the map and the displays' panels (W5); the station computer
// (W6). An option that asks for one of them says so on screen
// (CityArgs.notSupported).

import { CustomToneMapping, PCFShadowMap, SRGBColorSpace, Scene, WebGLRenderer } from "three";
import * as CityArgs from "./core/args";
import { setCatalogue } from "./core/catalogue";
import { CityModule, CityWorld } from "./core/city_world";
import type { Dict } from "./core/gd";
import { Vec2 } from "./core/gd";
import { Motion } from "./core/motion";
import { NavQuery } from "./core/nav_query";
import * as CityPaths from "./core/paths";
import { SceneModel } from "./core/scene_model";
import { StationMonitor, usersByTarget } from "./core/station/monitor";
import { StyleHost } from "./core/style_host";
import { TramTimes } from "./core/tram_times";
import { PlayHud } from "./core/ui/play_hud";
import { SPEEDS, WorldDriver } from "./core/world_driver";
import { Pack3D } from "./styles/pack_3d";
import { StylePack } from "./styles/style_pack";
import { AnimeCelPack } from "./styles/anime_cel/pack";
import { LowpolyTropicalPack } from "./styles/lowpoly_tropical/pack";
import { NeonNoirPack } from "./styles/neon_noir/pack";
import { SolarpunkPack } from "./styles/solarpunk/pack";
import { VoxelPack } from "./styles/voxel/pack";

const BUILD_HINT = "The city's world module is not built.\nRun: city/scripts/build-web.sh\nthen reload this page.";
/** The sample panels the district's displays show, beside its manifest. */
const PANELS = ["panels/guild-hall.json", "panels/library-shelves.json", "panels/square-notices.json"];
/** The longest step of real time one frame takes: a page left in the background picks up where it was. */
const LONGEST_FRAME_S = 0.5;

export class Main {
  driver = new WorldDriver(null);
  model = new SceneModel();
  motion = new Motion();
  host = new StyleHost();
  monitor = new StationMonitor();
  hud: PlayHud;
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
  /** Whether the developer keys act (`?dev`). */
  devKeys = false;
  /** Whether a style's files are being fetched for a switch (one switch at a time). */
  private switching = false;

  // In play, a projection lands over frames (see WorldDriver.frame), one
  // stage a frame after it arrives: the model takes it, the scene takes the
  // changes, views refresh, the clock and the screens follow.
  private due: Dict | null = null;
  private changesDue: [Dict[], Dict] | null = null;
  private viewsDue: Dict | null = null;
  private observeDue: Dict | null = null;
  private last = 0;
  private frames = 0;
  private wheel = 0;
  /** How long the page's own work took each of the last frames (the scene's upkeep and the draw calls), in milliseconds. */
  private readonly costs = new Float32Array(240);

  /**
   * `canvas` is where the city is drawn; without one (the unit tests) the
   * world and the scene run as they do, and nothing is drawn.
   */
  constructor(
    private readonly canvas: HTMLCanvasElement | null,
    hudParent: HTMLElement,
  ) {
    this.hud = new PlayHud(hudParent);
    this.scene.add(this.host);
  }

  async boot(args: readonly string[]): Promise<void> {
    this.booted = true;
    this.options = CityArgs.parse(args);
    const options = this.options;
    this.hud.glyphsUrl = CityPaths.base() + "glyphs";
    this.hud.restyle(null, null);
    this.host.stylesUrl = CityPaths.stylesDir();
    this.host.register("voxel", () => new VoxelPack());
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
    const stylesLoading = this.host.readStyles(CityPaths.read, options.style);

    await stylesLoading;
    this.styles = this.host.discover();
    for (const line of [...CityArgs.unknown(args).map((name) => `${name}: not an option this client knows`), ...CityArgs.notSupported(args, this.styles)]) {
      this.hud.notify(line);
    }
    if (this.styles.length === 0) {
      this.hud.showError("No style packs were found under " + CityPaths.stylesDir());
      return;
    }
    // The style asked for, else the first by order.
    const chosen = this.styles.includes(options.style) ? options.style : this.styles[0];
    const preparing = this.host.prepare(chosen);
    this.loadFonts(chosen);

    const module = await moduleLoading;
    if (module instanceof Error) {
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
    this.activate(chosen);
    if (options.camera !== "") {
      this.host.setCamera(options.camera);
    }
    if (options.open_all) {
      this.host.openAll = true;
    }
    if (options.no_hud) {
      this.hud.showControls(false);
    }
    if (options.viewer !== "") {
      this.setViewer(options.viewer);
    }
    for (let i = 0; i < options.ticks; i++) {
      this.driver.stepOnce();
    }
    this.listen();
    this.resize();
    await this.firstFrame();
    this.last = performance.now();
    requestAnimationFrame((now) => this.frame(now));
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
    this.driver.setSpeed(options.speed);
    this.devKeys = options.dev;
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
    return true;
  }

  /** The style's interface fonts, from the font resources its `ui` block names. */
  private loadFonts(dir: string): void {
    void this.readFont(dir).then((family) => {
      this.hud.restyle(this.styleOf(dir)?.ui ?? null, family);
    });
    this.hud.restyle(this.styleOf(dir)?.ui ?? null, null);
  }

  private styleOf(dir: string): Dict | null {
    return this.host.styleOf(dir);
  }

  /**
   * Loads the body font a style names (a font file, or a Godot
   * FontVariation: a font file at a weight) and returns its family, or null
   * without one.
   */
  private async readFont(dir: string): Promise<string | null> {
    const res: unknown = this.styleOf(dir)?.ui?.font_body;
    const prefix = "res://styles/";
    if (typeof res !== "string" || !res.startsWith(prefix) || typeof FontFace === "undefined") {
      return null;
    }
    let file: string | undefined = res.slice(prefix.length);
    let weight = "400";
    // A style names a font file itself, or a font resource: a file at a weight.
    if (!/\.(?:ttf|otf)$/.test(file)) {
      const tres = await CityPaths.read(`${CityPaths.stylesDir()}/${file}`);
      file = /path="res:\/\/styles\/([^"]+\.(?:ttf|otf))"/.exec(tres)?.[1];
      // 2003265652 is the OpenType tag 'wght'.
      weight = /2003265652:\s*(\d+)/.exec(tres)?.[1] ?? "400";
    }
    if (file === undefined) {
      return null;
    }
    const family = `city-${dir}-body`;
    try {
      const face = new FontFace(family, `url("${CityPaths.stylesDir()}/${file}")`, { weight: "100 900" });
      document.fonts.add(await face.load());
      this.hud.root.style.fontWeight = weight;
      return family;
    } catch {
      return null;
    }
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
    // Placement commands change the core's grid: the client's copy follows
    // it from this tick on. The first projection lands before the grid is
    // loaded, and the loaded grid already holds its changes.
    this.nav?.applyChanges(p.grid_changes ?? []);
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
    this.monitor.occupy(new Set(usersByTarget(p).keys()));
    this.showStatus();
  }

  /** The HUD's clock and weather. */
  private showStatus(): void {
    this.hud.setClock(this.model.time, this.host.rain);
  }

  activate(dir: string): void {
    if (this.host.activate(dir, this.manifest, this.model, this.motion, this.driver.tickTime)) {
      const pack = this.host.pack;
      this.monitor.setPack(pack);
      if (pack instanceof Pack3D && this.renderer !== null) {
        this.renderer.toneMappingExposure = pack.exposure;
      }
      this.resize();
      this.showStatus();
    } else {
      this.hud.showError("That style could not be shown: " + this.host.lastError);
    }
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
    const delta = Math.min((now - this.last) / 1000, LONGEST_FRAME_S);
    this.last = now;
    const began = performance.now();
    this.process(delta);
    // The driver's turn comes after the scene's, as its node's does in Godot:
    // a tick stepped on this frame is projected on the next.
    this.driver.frame(delta);
    const renderer = this.renderer;
    const camera = this.host.pack?.activeCamera() ?? null;
    if (renderer !== null && camera !== null) {
      renderer.info.reset();
      renderer.render(this.scene, camera);
    }
    this.costs[this.frames % this.costs.length] = performance.now() - began;
    this.frames += 1;
    requestAnimationFrame((next) => this.frame(next));
  }

  /** One frame's work before it is drawn (main.gd's _process, then the pack's); the driver's follows it (see `frame`). */
  process(delta: number): void {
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
    this.trams.speed = this.driver.paused ? 0.0 : this.driver.speed;
    // Everyone is placed for the frame: plants part round them.
    this.host.sway(delta);
    this.host.updateCutaway(null, this.roomOf(this.host.pack?.selected ?? ""));
    this.host.pack?.process(delta);
  }

  /** The room occupant `id` is in, or null. */
  private roomOf(id: string): string | null {
    return id === "" ? null : (this.model.occupants.get(id)?.room ?? null);
  }

  // ---- The page ----

  private resize(): void {
    if (typeof window === "undefined") {
      return;
    }
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer?.setPixelRatio(window.devicePixelRatio);
    this.renderer?.setSize(w, h, false);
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
    return this.host.pack instanceof Pack3D ? this.host.pack : null;
  }

  /** The mouse, the wheel and the keys, handed to the pack as Godot hands it its input. */
  private listen(): void {
    const canvas = this.canvas as HTMLCanvasElement;
    window.addEventListener("resize", () => this.resize());
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("mousedown", (e) => {
      if (e.button === 2) {
        this.pack3d()?.pointerPress(true);
      }
    });
    window.addEventListener("mouseup", (e) => {
      if (e.button === 2) {
        this.pack3d()?.pointerPress(false);
      }
    });
    window.addEventListener("blur", () => this.host.pack?.endDrag());
    window.addEventListener("mousemove", (e) => this.pack3d()?.pointerDrag(new Vec2(e.movementX, e.movementY)));
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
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
    window.addEventListener("keydown", (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      this.pack3d()?.keyDown(e.code);
      if (this.devKeys) {
        this.devKey(e.code);
      }
    });
  }

  /**
   * The developer panel's shortcuts (Godot's F3 panel is not here yet;
   * with `?dev` its keys act): pause, step, speed, the camera presets,
   * Open all, Roofs, name tags, the next viewer, and 1 to 9 for a style.
   */
  private devKey(code: string): void {
    const driver = this.driver;
    switch (code) {
      case "KeyP":
        if (driver.paused) {
          driver.resume();
        } else {
          driver.pause();
        }
        break;
      case "Period":
        driver.stepOnce();
        break;
      case "Equal":
      case "NumpadAdd":
        driver.setSpeed(SPEEDS[Math.min(SPEEDS.indexOf(driver.speed) + 1, SPEEDS.length - 1)]);
        break;
      case "Minus":
      case "NumpadSubtract":
        driver.setSpeed(SPEEDS[Math.max(SPEEDS.indexOf(driver.speed) - 1, 0)]);
        break;
      case "KeyT":
        this.host.setCamera("topdown");
        break;
      case "KeyG":
        this.host.setCamera("diagonal");
        break;
      case "KeyY":
        this.host.setCamera("street");
        break;
      case "KeyX":
        this.host.openAll = !this.host.openAll;
        break;
      case "KeyC":
        this.host.setRoofsOn(!this.host.roofsOn);
        break;
      case "KeyN":
        this.host.setNames(!this.host.namesOn);
        break;
      case "KeyV": {
        const viewers = driver.viewers();
        this.setViewer(viewers[(viewers.indexOf(driver.viewer) + 1) % viewers.length]);
        break;
      }
      default:
        // 1 to 9: the style with that number, by the styles' order.
        if (/^Digit[1-9]$/.test(code)) {
          void this.pickStyle(Number(code.slice(5)));
        }
        break;
    }
  }

  /** The style with 1-based `index` among those this build has, if there is one (DevPanel.pick_style). */
  async pickStyle(index: number): Promise<void> {
    // Another style is asked for: every style's style.json is read now.
    await this.host.readStyles(CityPaths.read);
    this.styles = this.host.discover();
    if (index >= 1 && index <= this.styles.length) {
      await this.showStyle(this.styles[index - 1]);
    }
  }

  /**
   * Switches to the style in folder `dir` while the world runs: its files
   * are fetched, then the host swaps the packs (StyleHost.activate), which
   * keeps the camera's preset, the viewer and everyone on screen.
   */
  async showStyle(dir: string): Promise<void> {
    if (this.switching) {
      return;
    }
    this.switching = true;
    try {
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
      this.loadFonts(dir);
      this.activate(dir);
    } finally {
      this.switching = false;
    }
  }

  /** What the measuring and capture tools read (tools/capture.mjs). */
  stats(): Dict {
    const info = this.renderer?.info;
    const pack = this.pack3d();
    const costs = [...this.costs.subarray(0, Math.min(this.frames, this.costs.length))].sort((a, b) => a - b);
    const cost = (q: number): number => (costs.length > 0 ? Math.round(costs[Math.min(costs.length - 1, Math.floor(costs.length * q))] * 100) / 100 : 0);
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
if (typeof document !== "undefined") {
  start();
}
