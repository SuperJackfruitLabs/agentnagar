// Follows city/godot/core/interaction_controller.gd.
//
// Interaction orchestration, owned by main.ts (interactions spec section
// 2): what the player acts on and how (see Interact, which owns targeting
// and the verbs themselves), the overlay it opens (Inspect or Read), and
// the read that follows a walk to its anchor.
//
// main.ts wires this once, from its boot (see setup), then calls `frame`
// once a visual frame and reads `target` and `prompt`. `choice()` and
// `currentTarget()` stay ordinary, always-fresh calls (tests call them
// straight); `frame()` is the one call site main.ts's own per-frame readers
// (the prompt, the surface's target) share, so the walk along the
// crosshair is paid for once a frame.
//
// The overlay itself (PanelScreen) is the displays' phase's (W5). Where
// Godot pushes it, this hands over to main.ts (`panelOpener`, which is
// Main.onReadBegan), and closes it through the handle it gets back (which
// calls Main.onReadEnded); the rest of the flow, the read awaited until the
// core confirms it and closed when it ends, is here as Godot has it.

import type { CityWorld } from "./city_world";
import type { FpvCamera } from "./fpv_camera";
import type { Dict } from "./gd";
import { Vec2 } from "./gd";
import { Interact } from "./interact";
import type { Cell } from "./nav_query";
import type { NavQuery } from "./nav_query";
import { Player } from "./player";
import type { StyleHost } from "./style_host";
import type { TramTimes } from "./tram_times";
import { Signal } from "./ui/screen";
import type { ScreenStack } from "./ui/screen_stack";
import type { WorldDriver } from "./world_driver";
import { StylePack } from "../styles/style_pack";

/** An overlay opened on a target (W5's PanelScreen, or main.ts's stand-in for it). */
export interface PanelHandle {
  /** The placement or seat it shows. */
  readonly target: string;
  /** Whether it is still open (on the screen stack). */
  isOpen(): boolean;
  /** Takes it away. */
  close(): void;
}

/**
 * What opens the overlay: `target` read (or inspected), `panel` the panel
 * its placement shows ({} for none), `kind` its kind's catalogue entry,
 * `source` where its content comes from. Main.onReadBegan.
 */
export type PanelOpener = (target: Dict, reading: boolean, panel: Dict, kind: Dict, source: string) => PanelHandle | null;

export class InteractionController {
  /**
   * Fired once the core confirms a `Use` whose capability is neither `sit`
   * nor `read` (a workstation's desk): the target now in use (see
   * Interact.inUse), and its capability.
   */
  readonly use_began = new Signal<[Dict, string]>();
  /**
   * Fired when the using use_began announced has ended: the player stood
   * up, switched to sitting, or the core released or moved it. The target
   * is the one use_began carried. main.ts closes the station computer on it.
   */
  readonly use_ended = new Signal<[Dict]>();
  /**
   * Fired when the player chooses "Look at screen" behind a workstation
   * someone sits at (see Interact.candidateOf): the target, at its stand
   * anchor. Nothing is sent to the core; main.ts opens watch mode from it.
   */
  readonly watch_requested = new Signal<[Dict]>();

  host: StyleHost | null = null;
  nav: NavQuery | null = null;
  interact: Interact | null = null;
  stack: ScreenStack | null = null;
  driver: WorldDriver | null = null;
  manifest: Dict = {};
  trams: TramTimes | null = null;
  /** Bound to main.ts's tramPrompt(): the tram's own state stays main.ts's. */
  tramPromptFn: (() => Dict) | null = null;
  /** Bound to main.ts's captureMouse(): opening an overlay in first person lets go of the mouse. */
  captureMouseFn: ((on: boolean) => void) | null = null;
  /**
   * Bound to main.ts's mayWatch(target): whether the player's station
   * source lets it look at that desk's screen. "Look at screen" is offered
   * only where it says so; unset, wherever Interact offers it.
   */
  watchGate: ((target: Dict) => boolean) | null = null;
  /** Bound to Main.onReadBegan: opens the overlay (see PanelOpener). */
  panelOpener: PanelOpener | null = null;

  /**
   * The player this frame; main.ts hands it over each call to `frame`
   * (Quit to title replaces it with a new one) and keeps it synced
   * directly at that point too.
   */
  player = new Player();

  /** This call's target and prompt (see currentTarget, choice), set by `frame`. */
  target: Dict = {};
  prompt: Dict = {};

  /** How many times currentTarget's own computation has run; a test hook for the once-a-frame guarantee. */
  targetCalcCalls = 0;

  /** The read the player asked for, until the core has it reading (the overlay then opens) or refuses; {} for none. */
  private awaitedRead: Dict = {};
  /** The overlay open now (Inspect or Read), else null. */
  panel: PanelHandle | null = null;
  /** The overlay opened for the reading the core confirmed: it closes when that reading ends. */
  private readingPanel: PanelHandle | null = null;
  /** The using the player was last observed in, as "target|capability", for use_began's edge. */
  private usingKey = "";
  /** The target use_began last announced, until use_ended; {} for none. */
  private began: Dict = {};
  /**
   * The desk whose computer the player left while the core may still have
   * it using that desk: until the using ends, "Use computer" is offered
   * there again and reopens the computer. "" for none.
   */
  private reopen = "";

  /** Wires the controller to main.ts's collaborators, once, from its boot. */
  setup(host: StyleHost, nav: NavQuery, interact: Interact, stack: ScreenStack, driver: WorldDriver, manifest: Dict, trams: TramTimes, tramPromptFn: () => Dict, captureMouseFn: (on: boolean) => void): void {
    this.host = host;
    this.nav = nav;
    this.interact = interact;
    this.stack = stack;
    this.driver = driver;
    this.manifest = manifest;
    this.trams = trams;
    this.tramPromptFn = tramPromptFn;
    this.captureMouseFn = captureMouseFn;
  }

  /**
   * Once a visual frame, from main.ts's process: `player` for this call,
   * then the prompt (see choice), computed fresh, with `target` read back
   * out of it. Fires use_began when the core has newly confirmed a using
   * outside sit and read.
   */
  frame(_delta: number, viewState: Dict): void {
    this.player = viewState.player ?? this.player;
    this.prompt = this.choice();
    this.target = this.prompt.seen ?? {};
    this.checkUseBegan();
  }

  // ---- Targeting and the prompt (see Interact) ----

  /**
   * What the player acts on besides the tram: what it uses now; else in
   * first person what the crosshair rests on; else the target ahead within
   * reach (Interact.targets); {} for nothing. Always freshly computed.
   */
  currentTarget(): Dict {
    this.targetCalcCalls += 1;
    const interact = this.interact as Interact;
    let using = this.player.view.using;
    if (!isDict(using) && (this.player.view.seat ?? null) !== null) {
      using = { target: this.player.view.seat, capability: "sit", anchor: -1 };
    }
    if (isDict(using)) {
      const inUse = interact.inUse(using);
      if (this.reopen !== "" && inUse.target === this.reopen && inUse.using === "use") {
        inUse.reopen = true;
      }
      return inUse;
    }
    if ((this.host?.pack?.fpv ?? null) !== null) {
      const hit = this.fpvTarget();
      return hit.type === "none" ? {} : this.gateWatch(hit);
    }
    const nav = this.nav as NavQuery;
    const ahead = interact.targets({ view: "overhead", at: nav.centre(this.player.cell), facing: this.facingNow() });
    return ahead.length > 0 ? this.gateWatch(ahead[0]) : {};
  }

  /** What a tap at `ground` (cm) acts on (see Interact.targets' touch), {} for nothing. */
  tapTarget(ground: Vec2): Dict {
    const tapped = (this.interact as Interact).targets({ view: "touch", tap: ground });
    return tapped.length > 0 ? this.gateWatch(tapped[0]) : {};
  }

  /** `target` without "Look at screen" where watchGate refuses it. */
  private gateWatch(target: Dict): Dict {
    const capabilities: string[] = target.capabilities ?? [];
    if (capabilities.includes("watch") && this.watchGate !== null && !this.watchGate(target)) {
      capabilities.splice(capabilities.indexOf("watch"), 1);
    }
    return target;
  }

  /** currentTarget(), guarded as choice() has always guarded it: {} while waiting or with no player or catalogue yet. */
  private computedTarget(): Dict {
    if (this.player.present && !this.player.waiting && this.interact !== null) {
      return this.currentTarget();
    }
    return {};
  }

  /** The way the player faces on the ground: the way it walks, else the way the core has it face. */
  private facingNow(): Vec2 {
    const heading = this.player.heading;
    if (!heading.isZero()) {
      return heading;
    }
    const facing = (Number(this.player.view.facing ?? 0) * Math.PI) / 180;
    return new Vec2(Math.sin(facing), -Math.cos(facing));
  }

  /**
   * What the crosshair rests on, as a target (see Interact.targets): a
   * placement or seat within reach, a building, the ground or a person;
   * {type: "none"} for nothing.
   */
  fpvTarget(): Dict {
    const pack = this.host?.pack ?? null;
    if (pack === null || pack.fpv === null || this.interact === null) {
      return { type: "none" };
    }
    const people: { id: string; pos: Vec2 }[] = [];
    for (const [id, n] of pack.nodes) {
      if (id !== this.player.id) {
        n.updateWorldMatrix(true, false);
        const at = n.matrixWorld.elements;
        people.push({ id, pos: new Vec2(at[12], at[14]) });
      }
    }
    const hit = this.interact.targets({ view: "first_person", camera: pack.fpv as FpvCamera, people });
    return hit.length > 0 ? hit[0] : { type: "none" };
  }

  /**
   * What A does now, as the prompt says it: {text, action ("interact", or
   * "" when the prompt only says what is happening), more (the target has
   * other verbs), seen (what the player faces: the crosshair's rest in
   * first person, else the target ahead; {} for nothing)}, with either
   * `target` and `verb` (which of its verbs is shown), or `tram` (see
   * main.ts's tramPrompt), and for a tram to board, `target` the tram.
   * - Something the player uses, or can use, comes first, as a seat did;
   * - else the tram's prompt, when tramFirst says so;
   * - else the target's verb (Inspect, Go in, Walk here);
   * - else the tram's prompt, if any.
   */
  choice(): Dict {
    const tram = this.tramPromptFn !== null ? this.tramPromptFn() : {};
    return this.buildChoice(this.computedTarget(), tram);
  }

  private buildChoice(forTarget: Dict, tram: Dict): Dict {
    const out: Dict = { text: "", seen: forTarget };
    const interact = this.interact;
    const verbs = interact === null ? [] : interact.verbs(forTarget);
    if (verbs.length > 0 && !this.tramFirst(tram, forTarget)) {
      const i = (interact as Interact).shownVerb(forTarget);
      Object.assign(out, { text: (interact as Interact).promptText(forTarget, verbs[i]), action: "interact", more: verbs.length > 1, target: forTarget, verb: i });
      return out;
    }
    if (Object.keys(tram).length === 0) {
      return out;
    }
    Object.assign(out, { text: tram.text, action: tram.act !== "" ? "interact" : "", tram });
    if (tram.act === "board") {
      out.target = this.tramTarget();
    }
    return out;
  }

  /** The tram to board from the platform the player stands on, as a target of Interact's shape. */
  private tramTarget(): Dict {
    const at = (this.trams as TramTimes).platform((this.nav as NavQuery).roomAt(this.player.cell));
    return { type: "tram", target: String(at?.line ?? ""), kind: "tram", anchor: 0, capabilities: ["board"], pos: this.player.shown };
  }

  /**
   * Whether the tram's prompt `tram` is what A does, over `target`:
   * something the player uses or can use comes first, except that a tram
   * standing with its doors open ("Board") outranks a passive use, under
   * way or offered: sitting on a perch or reading. A room seat keeps Stand
   * up first (seated, no tram is offered). Otherwise aboard, waiting, or
   * with a tram's doors open, always; "Wait for the tram" only while the
   * target is not a building or ground off the platform, where A goes
   * instead.
   */
  private tramFirst(tram: Dict, target: Dict): boolean {
    if (Object.keys(tram).length === 0) {
      return false;
    }
    const doorsOpen = tram.act === "board" && tram.text !== "Wait for the tram";
    if (doorsOpen && InteractionController.passive(target)) {
      return true;
    }
    if ((target.type === "placement" || target.type === "seat") && ("using" in target || Interact.usable(target))) {
      return false;
    }
    if (tram.text !== "Wait for the tram") {
      return true;
    }
    const nav = this.nav as NavQuery;
    switch (String(target.type)) {
      case "building":
        return false;
      case "ground":
        return nav.roomAt(nav.cellOf(target.pos)) === nav.roomAt(this.player.cell);
      default:
        return true;
    }
  }

  /** Whether `target` is a passive use of a placement, under way or offered first: sitting on a perch or reading. */
  static passive(target: Dict): boolean {
    if (target.type !== "placement") {
      return false;
    }
    if ("using" in target) {
      return target.using === "sit" || target.using === "read";
    }
    return Interact.usable(target) && (target.capabilities[0] === "sit" || target.capabilities[0] === "read");
  }

  /** The target in focus for the displays (main.ts's updateSurfaces): the cache `frame()` set. */
  surfaceTarget(): string {
    return String(this.target.target ?? "");
  }

  // ---- Acting (see Interact.action) ----

  /**
   * Does `target`'s verb `verb`: a walk, standing up or stopping, the
   * overlay, looking at a screen (watch_requested), or a Use, after a Go to
   * the anchor when it is out of reach. Reading opens the overlay once the
   * core confirms it (see followReading); reading what the player already
   * reads opens it again with nothing sent.
   */
  act(target: Dict, verb: number): void {
    const interact = this.interact as Interact;
    const act = interact.action(target, verb, this.player.cell);
    this.awaitedRead = {};
    switch (act.do) {
      case "walk":
        this.player.goPoint(act.pos);
        break;
      case "stop":
        this.player.stopUsing();
        break;
      case "inspect":
        this.openPanel(target);
        break;
      case "watch":
        this.watch_requested.emit(target);
        break;
      case "use": {
        const use = act.use;
        if (target.reopen === true && use.capability === target.using) {
          // The core has the player using it still: nothing to send.
          this.reopen = "";
          this.began = target;
          this.use_began.emit(target, "use");
          return;
        }
        if (act.overlay === true && target.using === "read") {
          this.readingPanel = this.openPanel(target, true);
        } else if (act.go !== null) {
          const thing: Dict = target.thing;
          const anchor = Math.trunc(use.anchor);
          this.player.goThenUse(act.go, use, (c: Cell) => interact.atAnchor(thing, anchor, c));
        } else {
          this.player.use(use.target, use.capability, Math.trunc(use.anchor));
          if (act.overlay === true) {
            this.awaitedRead = target;
          }
        }
        break;
      }
      default:
        break;
    }
  }

  /** A Use sent as the walk to its anchor ended: a read waits for the core. Connected to the player's `used` from main.ts's join. */
  onUsed(use: Dict): void {
    if (use.capability === "read" && this.interact !== null) {
      this.awaitedRead = this.interact.inUse(use);
    }
  }

  /**
   * Each projection: the overlay opens once the core has the player reading
   * what it asked to read, and the overlay of a reading closes once the
   * player reads it no longer (it stepped away, stopped, or was moved).
   * Called from main.ts's observe.
   */
  followReading(): void {
    const using = this.player.view.using;
    const reading = isDict(using) && using.capability === "read" ? String(using.target ?? "") : "";
    if (Object.keys(this.awaitedRead).length > 0 && reading === String(this.awaitedRead.target)) {
      const toOpen = this.awaitedRead;
      this.awaitedRead = {};
      this.readingPanel = this.openPanel(toOpen, true);
    } else if (this.readingPanel !== null && this.readingPanel.isOpen() && reading !== this.readingPanel.target) {
      this.readingPanel.close();
      this.readingPanel = null;
    }
  }

  /** A read's Use the core refused never opens its overlay. Called from main.ts's noticeEvents on a refused Use. */
  clearAwaitedRead(): void {
    this.awaitedRead = {};
  }

  /** Whether a read waits for the core to confirm it. */
  awaitingRead(): string {
    return String(this.awaitedRead.target ?? "");
  }

  /**
   * Opens the overlay on `target` (see Interact), read or inspected: its
   * kind, and the panel its placement shows when it is bound to one.
   */
  openPanel(target: Dict, reading = false): PanelHandle | null {
    const id = String(target.target);
    if ((this.host?.pack?.fpv ?? null) !== null && this.captureMouseFn !== null) {
      this.captureMouseFn(false);
    }
    const panel = target.type === "placement" ? this.panelOf(id) : {};
    const handle = this.panelOpener !== null ? this.panelOpener(target, reading, panel, StylePack.kinds()[target.kind] ?? {}, this.sourceOf(id)) : null;
    this.panel = handle;
    return handle;
  }

  /** Whether the overlay `openPanel` opened is still open. */
  panelOpen(): boolean {
    return this.panel !== null && this.panel.isOpen();
  }

  /** The panel placement `id` shows (see city-contracts Panel), or {} when it is bound to none. */
  panelOf(id: string): Dict {
    const world = (this.driver?.world ?? null) as CityWorld | null;
    if (world === null) {
      return {};
    }
    try {
      const shown = JSON.parse(world.panelJson(id));
      return isDict(shown) && !("error" in shown) ? shown : {};
    } catch {
      return {};
    }
  }

  /** Where placement `id`'s content comes from (its binding's source), or "" for one bound to none. */
  sourceOf(id: string): string {
    for (const d of this.manifest.city?.districts ?? []) {
      for (const p of d.placements ?? []) {
        if (p.id === id && isDict(p.binding)) {
          return String(p.binding.source ?? "");
        }
      }
    }
    return "";
  }

  /**
   * Fires use_began the moment the core confirms a using whose capability
   * is neither sit nor read (a workstation's): the target in use, and its
   * capability. Only on the transition into a new one. When that using
   * changes or ends, whoever ended it, fires use_ended first.
   */
  private checkUseBegan(): void {
    const using = this.player.view.using;
    let key = "";
    if (isDict(using)) {
      key = `${String(using.target ?? "")}|${String(using.capability ?? "")}`;
    }
    if (key === this.usingKey) {
      return;
    }
    this.reopen = "";
    if (Object.keys(this.began).length > 0) {
      const ended = this.began;
      this.began = {};
      this.use_ended.emit(ended);
    }
    if (isDict(using)) {
      const capability = String(using.capability ?? "");
      if (capability !== "sit" && capability !== "read" && this.interact !== null) {
        this.began = this.interact.inUse(using);
        this.use_began.emit(this.began, capability);
      }
    }
    this.usingKey = key;
  }

  /**
   * The desk `target` is, for the station computer: {target, kind,
   * binding}. A placed workstation carries its placement's binding; a room
   * seat has none in the layout, so it is a hot desk.
   */
  deskOf(target: Dict): Dict {
    const id = String(target.target ?? "");
    let binding: Dict = {};
    if (target.type === "placement") {
      for (const d of this.manifest.city?.districts ?? []) {
        for (const p of d.placements ?? []) {
          if (p.id === id && isDict(p.binding)) {
            binding = p.binding;
          }
        }
      }
    }
    return { target: id, kind: String(target.kind ?? ""), binding };
  }

  /**
   * After the player left the computer at desk `target`: should the core
   * keep it using the desk, "Use computer" reopens the computer there. The
   * offer ends with the using.
   */
  offerReopen(target: string): void {
    this.reopen = target;
    this.began = {};
  }

  /** Whether an agent sits at, or uses, `target` in `projection`. */
  static agentSitsAt(projection: Dict, target: string): boolean {
    return StylePack.occupantKey(InteractionController.occupantAt(projection, target)).endsWith("Agent");
  }

  /** Who sits at, or uses, `target` in `projection` (their view), or {}. */
  static occupantAt(projection: Dict, target: string): Dict {
    return Player.usersByTarget(projection).get(target) ?? {};
  }
}

function isDict(v: unknown): v is Dict {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
