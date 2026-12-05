// Follows city/godot/core/station/monitor.gd.
//
// The in-world monitor (interactions spec sections 4 and 5.3): what every
// workstation's screen shows in the city, drawn by the style pack.
//
// - Every desk shows the style's dark "idle" screen, or its "in use" glow
//   while its seat is occupied, as the projection says. That is all any
//   viewer learns of a desk.
// - The player's own desk while seated at its computer, or a desk the
//   player watches from within WATCH_RANGE_M, is the player's own view
//   (`ownDesk`). Where the pack can show a feed there (the 3D styles, 256
//   x 160), it shows the computer's own screen, drawn into a texture
//   FEED_HZ times a second while the computer is on top of the screens,
//   and at no other time. Where it cannot, it shows the glow.
// - While the station's chat works, that screen pulses: only there, since
//   only the player's own computer knows the chat's status
//   (ComputerScreen.chatStatus).
//
// Nothing here leaves the client: the feed is the player's own computer,
// drawn again into a texture on the player's own screen.
//
// Godot draws the computer's canvas again into a SubViewport. A page cannot
// draw its own elements into a picture, so the feed is painted here from
// the computer's screen as laid out: each box's fill and edge, and each
// line of text in its own face and colour, scaled to the feed (`paint`).

import { CanvasTexture, SRGBColorSpace } from "three";
import type { Texture } from "three";
import type { Dict } from "../gd";
import { Vec2 } from "../gd";
import type { StylePack } from "../../styles/style_pack";
import type { ComputerScreen } from "./computer_screen";

export const IDLE = "idle";
export const IN_USE = "in_use";
export const LIVE = "live";
/** How often the feed renders, a second. */
export const FEED_HZ = 10.0;
/** How far a watcher may stand from the screen and still see it live. */
export const WATCH_RANGE_M = 4.0;
/** One rise and fall of the activity pulse, in seconds. */
export const PULSE_S = 1.0;

/** Every occupant view in a projection but the riders (Player.views_of). */
export function viewsOf(p: Dict): Dict[] {
  const out: Dict[] = [...(p.in_transit ?? [])];
  for (const room of p.rooms ?? []) {
    out.push(...(room.occupants ?? []));
    out.push(...(room.waiting ?? []));
  }
  return out;
}

/**
 * Who sits at or uses each thing in `p`: its target (a seat's or a
 * placement's ID) -> their view (Player.users_by_target). A view's `using`
 * says it, as the core shows it: a seat counts once its occupant is sat
 * there, not while they walk to it.
 */
export function usersByTarget(p: Dict): Map<string, Dict> {
  const out = new Map<string, Dict>();
  for (const v of viewsOf(p)) {
    const using = v.using;
    if (using !== null && typeof using === "object" && String(using.target ?? "") !== "" && !out.has(String(using.target))) {
      out.set(String(using.target), v);
    }
  }
  return out;
}

/** The feed: what it is painted on, and the texture the pack shows. */
export interface Feed {
  canvas: HTMLCanvasElement;
  texture: Texture;
  size: Vec2;
}

export class StationMonitor {
  static readonly IDLE = IDLE;
  static readonly IN_USE = IN_USE;
  static readonly LIVE = LIVE;
  static readonly FEED_HZ = FEED_HZ;
  static readonly WATCH_RANGE_M = WATCH_RANGE_M;
  static readonly PULSE_S = PULSE_S;

  /** The pack drawing the screens. */
  pack: StylePack | null = null;
  /** The station computer while it is open, else null. */
  computer: ComputerScreen | null = null;
  /** Where the player stands, metres (null when nowhere): a watcher farther than WATCH_RANGE_M from the screen sees no feed. */
  viewerAt: Vec2 | null = null;
  /** The player's own desk while there is one (see liveDesk), else "", and its feed where the pack can show one there. */
  ownDesk = "";
  feed: Feed | null = null;
  /** How many frames the feed was asked to render (the tests count them). */
  renders = 0;
  /** How long the last frame of the feed took to paint, in milliseconds. */
  paintMs = 0;

  /** Desks whose seats are occupied, as of the last projection. */
  private occupied = new Set<string>();
  /** Time since the feed last rendered, and on the pulse's clock. */
  private since = 0.0;
  private clock = 0.0;

  /**
   * Whether a desk's screen is fed: always for the player's own (not
   * `watching`), and for a watched one only when the viewer stands
   * (`viewer`, metres) within WATCH_RANGE_M of its screen (`screen`).
   */
  static feeds(watching: boolean, viewer: Vec2 | null, screen: Vec2 | null): boolean {
    if (screen === null) {
      return false;
    }
    if (!watching) {
      return true;
    }
    return viewer !== null && viewer.distanceTo(screen) <= WATCH_RANGE_M;
  }

  /**
   * Draws on `pack` from now on (a new style): the player's own desk
   * starts over there, and every screen shows what the last projection
   * said.
   */
  setPack(pack: StylePack | null): void {
    this.endOwn();
    this.pack = pack;
    this.showAll();
  }

  /**
   * Which desks are occupied (a set of seat and placement IDs, as `main`
   * reads them from each projection: anyone seated at a workstation or
   * using it). The monitor is given only that, never the world.
   */
  occupy(desks: ReadonlySet<string>): void {
    this.occupied = new Set(desks);
    this.showAll();
  }

  /**
   * A frame: the player's own desk begins or ends as the computer and the
   * viewer say (a desk whose pack takes no feed is remembered, not asked
   * again each frame), its feed renders when due while the computer is on
   * top, and it pulses while the chat works.
   */
  advance(delta: number): void {
    const desk = this.liveDesk();
    if (desk !== this.ownDesk) {
      this.endOwn();
      this.beginOwn(desk);
    }
    const pack = this.pack;
    if (this.ownDesk === "" || pack === null) {
      return;
    }
    this.clock += delta;
    if (this.feed !== null) {
      this.since += delta;
      const period = 1.0 / FEED_HZ;
      // Six sixtieths of a second add up a hair under a tenth.
      if (this.since + 1e-6 >= period) {
        // A long frame renders once, not to catch up.
        this.since = this.since < 2.0 * period ? this.since - period : 0.0;
        // Covered by a screen of its own (Settings), the computer is not
        // what its screen shows: the feed holds its last frame.
        const computer = this.computer as ComputerScreen;
        if (computer.stack === null || computer.stack.top() === computer) {
          this.render();
        }
      }
      pack.showScreen(this.ownDesk, LIVE, this.feed.texture, this.pulse());
    } else {
      pack.showScreen(this.ownDesk, IN_USE, null, this.pulse());
    }
  }

  /** The player's own desk now, or "". */
  liveDesk(): string {
    const pack = this.pack;
    const computer = this.computer;
    if (pack === null || computer === null || computer.stack === null) {
      return "";
    }
    const id = String(computer.desk.target ?? "");
    if (!pack.screens.has(id) || !StationMonitor.feeds(computer.watch, this.viewerAt, pack.screenPoint(id))) {
      return "";
    }
    return id;
  }

  /** The activity pulse, 0 to 1: rising and falling once a PULSE_S while the chat works, else 0. */
  pulse(): number {
    if (this.computer === null || this.computer.chatStatus !== "working") {
      return 0.0;
    }
    return 0.5 - 0.5 * Math.cos((2 * Math.PI * this.clock) / PULSE_S);
  }

  /** What desk `id` shows when it is not the player's own. */
  stateOf(id: string): string {
    return this.occupied.has(id) ? IN_USE : IDLE;
  }

  private showAll(): void {
    const pack = this.pack;
    if (pack === null) {
      return;
    }
    for (const id of pack.screens.keys()) {
      if (id !== this.ownDesk) {
        pack.showScreen(id, this.stateOf(id));
      }
    }
  }

  /**
   * `desk` becomes the player's own: fed where the pack can show a feed
   * there (a picture of its size, painted only when asked), else glowing.
   */
  private beginOwn(desk: string): void {
    const pack = this.pack;
    if (desk === "" || pack === null) {
      return;
    }
    this.ownDesk = desk;
    this.since = 0.0;
    this.clock = 0.0;
    const size = pack.screenFeedSize(desk);
    if (size.x <= 0 || size.y <= 0) {
      pack.showScreen(this.ownDesk, IN_USE, null, this.pulse());
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = size.x;
    canvas.height = size.y;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.name = "Feed";
    this.feed = { canvas, texture, size };
    this.render();
    pack.showScreen(this.ownDesk, LIVE, texture, this.pulse());
  }

  /** Ends the player's own desk: its feed goes, and it shows idle or in use again. */
  private endOwn(): void {
    if (this.feed !== null) {
      this.feed.texture.dispose();
      this.feed = null;
    }
    const desk = this.ownDesk;
    this.ownDesk = "";
    if (desk !== "" && this.pack !== null) {
      this.pack.showScreen(desk, this.stateOf(desk));
    }
  }

  /** One frame of the feed: the computer's screen fitted to it, painted once. */
  private render(): void {
    const feed = this.feed as Feed;
    const panel = this.computer?.screenPanel ?? null;
    const began = typeof performance !== "undefined" ? performance.now() : 0;
    if (panel !== null) {
      paint(panel, feed.canvas);
      feed.texture.needsUpdate = true;
    }
    this.paintMs = (typeof performance !== "undefined" ? performance.now() : 0) - began;
    this.renders += 1;
  }

  /** Lets go of the feed (Godot's exit-tree). */
  free(): void {
    this.endOwn();
  }
}

// ---- Painting the computer's screen ----

/** Whether a computed colour shows at all. */
function opaque(colour: string): boolean {
  return colour !== "" && colour !== "transparent" && !/rgba?\([^)]*[,/]\s*0\s*\)$/.test(colour);
}

/**
 * Paints `panel`, as the page lays it out, onto `canvas`, fitted to it:
 * each element's fill and edge, then its lines of text, clipped where an
 * element clips (a scrolled list, the terminal), in the page's order.
 * Nothing is read but what is already on the player's own screen.
 */
export function paint(panel: HTMLElement, canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return;
  }
  const area = panel.getBoundingClientRect();
  if (area.width <= 0 || area.height <= 0) {
    return;
  }
  const sx = canvas.width / area.width;
  const sy = canvas.height / area.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(sx, 0, 0, sy, -area.left * sx, -area.top * sy);
  const view = panel.ownerDocument.defaultView as Window;
  paintBox(ctx, view, panel, area, true);
}

function paintBox(ctx: CanvasRenderingContext2D, view: Window, el: Element, clip: DOMRect, first = false): void {
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0 && el.childElementCount === 0) {
    return;
  }
  if (r.right < clip.left || r.left > clip.right || r.bottom < clip.top || r.top > clip.bottom) {
    // Wholly outside what shows: only a box that overflows could reach in.
    if (!first && view.getComputedStyle(el).position !== "absolute") {
      return;
    }
  }
  const cs = view.getComputedStyle(el);
  if (cs.display === "none" || cs.visibility === "hidden") {
    return;
  }
  const bg = cs.backgroundColor;
  if (opaque(bg)) {
    ctx.fillStyle = bg;
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    ctx.beginPath();
    ctx.roundRect(r.left, r.top, r.width, r.height, radius);
    ctx.fill();
  } else if (first) {
    // The screen's own nine-slice frame draws no fill: the panel colour.
    ctx.fillStyle = view.getComputedStyle(el).getPropertyValue("--ui-panel") || "#ffffff";
    ctx.fillRect(r.left, r.top, r.width, r.height);
  }
  const edge = parseFloat(cs.borderTopWidth) || 0;
  if (edge > 0 && opaque(cs.borderTopColor) && cs.borderTopStyle !== "none") {
    ctx.strokeStyle = cs.borderTopColor;
    ctx.lineWidth = edge;
    ctx.strokeRect(r.left + edge / 2, r.top + edge / 2, r.width - edge, r.height - edge);
  }
  let inner = clip;
  const clips = cs.overflowX !== "visible" || cs.overflowY !== "visible";
  if (clips) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.left, r.top, r.width, r.height);
    ctx.clip();
    const left = Math.max(clip.left, r.left);
    const top = Math.max(clip.top, r.top);
    inner = new DOMRect(left, top, Math.max(0, Math.min(clip.right, r.right) - left), Math.max(0, Math.min(clip.bottom, r.bottom) - top));
  }
  let font = "";
  for (const child of el.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      paintBox(ctx, view, child as Element, inner);
    } else if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? "";
      if (text.trim() === "") {
        continue;
      }
      if (font === "") {
        font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        ctx.font = font;
        ctx.fillStyle = cs.color;
        ctx.textBaseline = "alphabetic";
      }
      paintText(ctx, child as Text, text, cs, inner);
    }
  }
  if (clips) {
    ctx.restore();
  }
}

/**
 * One text's lines: each line box the page gave it, filled with as much
 * of the text as fits its width (the page does not say where it broke a
 * line, so the words are measured again here).
 */
function paintText(ctx: CanvasRenderingContext2D, node: Text, text: string, cs: CSSStyleDeclaration, clip: DOMRect): void {
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  const lines = [...range.getClientRects()].filter((r) => r.width > 0 && r.bottom >= clip.top && r.top <= clip.bottom);
  if (lines.length === 0) {
    return;
  }
  const size = parseFloat(cs.fontSize) || 16;
  const pre = cs.whiteSpace.startsWith("pre");
  if (lines.length === 1) {
    const r = lines[0];
    ctx.fillText(pre ? text : text.replace(/\s+/g, " ").trim(), r.left, r.top + (r.height + size * 0.7) / 2);
    return;
  }
  // Several lines: the words laid into each line box in turn.
  const words = (pre ? text.replace(/\n/g, " \n ") : text.replace(/\s+/g, " ").trim()).split(" ");
  let at = 0;
  for (const r of lines) {
    let line = "";
    while (at < words.length) {
      const word = words[at];
      if (word === "\n") {
        at += 1;
        if (line !== "") {
          break;
        }
        continue;
      }
      const next = line === "" ? word : `${line} ${word}`;
      if (line !== "" && ctx.measureText(next).width > r.width + 1) {
        break;
      }
      line = next;
      at += 1;
    }
    ctx.fillText(line, r.left, r.top + (r.height + size * 0.7) / 2);
  }
}
