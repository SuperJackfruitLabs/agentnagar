// Follows city/godot/core/ui/panel_screen.gd.
//
// The overlay for Inspect and Read (interactions spec section 2): what a
// thing is, and what a display shows, over play or over the map. It is
// skinned by the style's `ui` block, as every screen is.
// - Inspect: the kind's name and description, what it can be used for, and
//   for a display bound to a panel, where its content comes from.
// - Read: the display's panel (Notices, Shelf or Plaque), or "Nothing to
//   read here yet" for a display that shows nothing.
// Sample content says "Sample" in both. The text scrolls: by the wheel, by
// the arrows, Page Up and Down or the d-pad, and by either stick. B, Esc or
// Close leave it.

import "./panel_screen.css";
import type { Dict } from "../gd";
import type { InputEvent } from "../input_router";
import { AXIS, JOY, KEY, isPressed } from "../input_router";
import * as Surfaces from "../../styles/surfaces";
import { Screen, button, h } from "./screen";
import type { UiTheme } from "./ui_theme";

/** The panel's width, in pixels, where the window has room for it. */
export const WIDTH = 560.0;
/** The most of the window's height the text takes before it scrolls. */
export const MAX_HEIGHT_SHARE = 0.6;
/** How far a press of an arrow or the d-pad scrolls, in pixels. */
export const SCROLL_STEP = 48.0;
/** How fast a stick held over scrolls, in pixels a second. */
export const STICK_SCROLL_PX_S = 900.0;
export const STICK_DEAD_ZONE = 0.2;
export const NOTHING_TO_READ = "Nothing to read here yet";

/** One line of the overlay: its role and its words. */
export interface Line {
  role: string;
  text: string;
}

/**
 * Each capability's verb, and where a kind names one its own way
 * (Interact.VERBS and KIND_VERBS, which the player's port of interact.gd
 * carries too).
 */
const VERBS: Readonly<Record<string, string>> = { sit: "Sit", read: "Read", use: "Use", board: "Board", enter: "Go in", inspect: "Inspect", watch: "Look at screen" };
const KIND_VERBS: Readonly<Record<string, Readonly<Record<string, string>>>> = { kiosk: { read: "Browse" }, workstation: { use: "Use computer" } };

/** A kind's capability names in catalogue order, `inspect` moved last (Interact.capabilities_of). */
export function capabilitiesOf(kind: Dict): string[] {
  const out: string[] = [];
  let inspect = false;
  for (const c of kind.capabilities ?? []) {
    if (c.name === "inspect") {
      inspect = true;
    } else {
      out.push(String(c.name));
    }
  }
  if (inspect) {
    out.push("inspect");
  }
  return out;
}

/** Capability `capability`'s verb on a thing of kind `kind` (Interact.verb). */
export function verb(kind: string, capability: string): string {
  return KIND_VERBS[kind]?.[capability] ?? VERBS[capability] ?? capability.charAt(0).toUpperCase() + capability.slice(1);
}

export class PanelScreen extends Screen {
  static readonly WIDTH = WIDTH;
  static readonly MAX_HEIGHT_SHARE = MAX_HEIGHT_SHARE;
  static readonly SCROLL_STEP = SCROLL_STEP;
  static readonly NOTHING_TO_READ = NOTHING_TO_READ;

  /** The placement or seat shown. */
  target = "";
  /** The panel it shows (a `Panel`: Notices, Shelf or Plaque), or {}. */
  panel: Dict = {};
  /** Its catalogue kind. */
  kind: Dict = {};
  /** Read (the panel), rather than Inspect (the card). */
  reading = false;
  /** Where a bound display's content comes from (its binding's `source`), "" for none. */
  source = "";

  scrim!: HTMLElement;
  frame!: HTMLElement;
  scroll!: HTMLElement;
  /** The lines shown, top to bottom, each an element with its role as `data-role` (see linesOf). */
  content!: HTMLElement;
  closeButton!: HTMLButtonElement;
  /** The stick's hold, for scrolling while it is held. */
  private stick = 0.0;
  /** Where the text is scrolled to, kept here as well, for a document that lays nothing out (the tests'). */
  private scrollPos = 0;

  /**
   * Shows `target_` (a placement or seat ID) of catalogue kind `kind_`,
   * with `panel_`, the content it displays ({} for none): read when
   * `reading_`, else inspected; `source_` is its binding's source. Call
   * after pushing.
   */
  open(target_: string, panel_: Dict, kind_: Dict, reading_ = false, source_ = ""): void {
    this.target = target_;
    this.panel = panel_;
    this.kind = kind_;
    this.reading = reading_;
    this.source = source_;
    if (this.content !== undefined) {
      this.fill();
    }
  }

  override build(): void {
    this.root.classList.add("panel-screen");
    this.scrim = h("div", "scrim");
    this.scrim.dataset.name = "Scrim";
    this.root.appendChild(this.scrim);
    const centre = h("div", "centre");
    this.root.appendChild(centre);
    this.frame = h("div", "panel panel-frame");
    this.frame.dataset.name = "Frame";
    centre.appendChild(this.frame);
    this.scroll = h("div", "panel-scroll");
    this.scroll.dataset.name = "Scroll";
    this.frame.appendChild(this.scroll);
    this.content = h("div", "panel-content");
    this.content.dataset.name = "Content";
    this.scroll.appendChild(this.content);
    this.closeButton = button("Close");
    this.closeButton.addEventListener("click", () => this.close());
    this.frame.appendChild(this.closeButton);
    // The close button holds the focus, so the scrolling keys reach it
    // first.
    this.onGuiInput(this.closeButton, (event) => this.handleKey(event));
    this.scroll.addEventListener("scroll", () => {
      this.scrollPos = this.scroll.scrollTop;
    });
    this.fill();
  }

  /**
   * The overlay's lines, top to bottom, as {role, text}. Roles: `name`,
   * `sample`, `description`, `verbs`, `source` (inspect); `title`,
   * `headline`, `body`, `empty` (read).
   */
  static linesOf(panel_: Dict, kind_: Dict, reading_: boolean, source_ = ""): Line[] {
    const out: Line[] = [{ role: "name", text: String(kind_.name ?? kind_.id ?? "") }];
    if (panel_.sample === true) {
      out.push({ role: "sample", text: Surfaces.SAMPLE });
    }
    if (!reading_) {
      if (String(kind_.description ?? "") !== "") {
        out.push({ role: "description", text: String(kind_.description) });
      }
      const verbs = capabilitiesOf(kind_).map((c) => verb(String(kind_.id ?? ""), c));
      if (verbs.length > 0) {
        out.push({ role: "verbs", text: "You can: " + verbs.join(", ") });
      }
      if (source_ !== "") {
        const shows = String(panel_.title ?? "");
        out.push({ role: "source", text: `Shows: ${shows !== "" ? shows + ", " : ""}from the ${source_} source` });
      }
      return out;
    }
    if (Object.keys(panel_).length === 0) {
      out.push({ role: "empty", text: NOTHING_TO_READ });
      return out;
    }
    out.push({ role: "title", text: String(panel_.title ?? "") });
    switch (String(panel_.type ?? "")) {
      case "Notices": {
        const headlines = Surfaces.headlines(panel_);
        const items: Dict[] = panel_.items ?? [];
        items.forEach((item, i) => {
          out.push({ role: "headline", text: headlines[i] });
          out.push({ role: "body", text: String(item.body ?? "") });
        });
        break;
      }
      case "Shelf":
        for (const spine of panel_.spines ?? []) {
          out.push({ role: "headline", text: String(spine.title ?? "") });
          if (String(spine.subtitle ?? "") !== "") {
            out.push({ role: "body", text: String(spine.subtitle) });
          }
        }
        break;
      case "Plaque":
        out.push({ role: "body", text: String(panel_.text ?? "") });
        break;
      default:
        break;
    }
    return out;
  }

  /** Everything the overlay says, a line each, for tests and for reading it out. */
  text(): string {
    return PanelScreen.linesOf(this.panel, this.kind, this.reading, this.source)
      .map((l) => l.text)
      .join("\n");
  }

  /** The element of the first line of `role`, or null. */
  line(role: string): HTMLElement | null {
    if (this.content === undefined) {
      return null;
    }
    for (const l of this.content.children) {
      if ((l as HTMLElement).dataset.role === role) {
        return l as HTMLElement;
      }
    }
    return null;
  }

  private fill(): void {
    this.content.replaceChildren();
    let named = false;
    for (const l of PanelScreen.linesOf(this.panel, this.kind, this.reading, this.source)) {
      const heading = ["name", "title", "headline"].includes(l.role);
      const el = h(l.role === "name" ? "h2" : heading ? "h3" : "p", "panel-line", l.text);
      el.dataset.role = l.role;
      el.dataset.name = l.role.charAt(0).toUpperCase() + l.role.slice(1);
      this.content.appendChild(el);
      if (!named) {
        // The dialog is named by what it shows.
        this.dialog(el);
        named = true;
      }
    }
    this.scrollPos = 0;
    this.scroll.scrollTop = 0;
    if (this.ui !== null) {
      this.restyle();
    }
  }

  override restyle(): void {
    const ui = this.ui as UiTheme;
    const windowW = this.width > 0 ? this.width : typeof window !== "undefined" ? window.innerWidth : 0;
    const width = windowW > 0 ? Math.min(WIDTH, Math.max(windowW - 32.0, 240.0)) : WIDTH;
    this.frame.style.width = `${width}px`;
    const inner = width - 48.0;
    const textSize = Math.trunc(Number(ui.spec.text_size ?? 20));
    for (const l of this.content.children) {
      const label = l as HTMLElement;
      label.style.width = `${inner}px`;
      const role = String(label.dataset.role ?? "");
      const heading = ["name", "title", "headline"].includes(role);
      label.style.fontFamily = heading ? ui.displayFont : ui.bodyFont;
      label.style.fontWeight = String(heading ? ui.displayWeight : ui.bodyWeight);
      let size: number;
      switch (role) {
        case "name":
          size = ui.displaySize(textSize + 8);
          break;
        case "title":
          size = ui.displaySize(textSize + 4);
          break;
        case "headline":
          size = ui.displaySize(textSize);
          break;
        default:
          size = ui.fontSize(textSize);
          break;
      }
      label.style.fontSize = `${size}px`;
      const muted = ["verbs", "source", "empty"].includes(role);
      label.style.color = (role === "sample" ? ui.colour("accent") : ui.colour(muted ? "ink_muted" : "ink")).css();
    }
    this.closeButton.textContent = ui.case("Close");
    this.closeButton.style.minHeight = `${ui.buttonHeight()}px`;
    this.fitHeight();
  }

  /** The text takes the height it needs, up to MAX_HEIGHT_SHARE of the window; beyond that it scrolls. */
  private fitHeight(): void {
    const windowH = typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight : 720.0;
    this.scroll.style.maxHeight = `${Math.floor(windowH * MAX_HEIGHT_SHARE)}px`;
  }

  /** How far down the text is scrolled, in pixels. */
  scrolled(): number {
    return Math.trunc(this.scrollPos);
  }

  /** Scrolls the text by `pixels` (down when positive), no further than its ends. */
  scrollBy(pixels: number): void {
    let to = Math.trunc(this.scrollPos + pixels);
    const room = this.scroll.scrollHeight - this.scroll.clientHeight;
    // A document that lays nothing out has no ends to keep to, but the top.
    to = this.scroll.scrollHeight > 0 ? Math.max(0, Math.min(to, room)) : Math.max(0, to);
    this.scrollPos = to;
    this.scroll.scrollTop = to;
  }

  /** The keys and buttons that scroll: the arrows, Page Up and Down and the d-pad; the sticks are held (see process). True when used. */
  handleKey(event: InputEvent): boolean {
    if (event.type === "joy_motion") {
      if (event.axis === AXIS.LEFT_Y || event.axis === AXIS.RIGHT_Y) {
        this.stick = Math.abs(event.value) > STICK_DEAD_ZONE ? event.value : 0.0;
        return true;
      }
      return false;
    }
    if (!isPressed(event)) {
      return false;
    }
    const page = this.scroll.clientHeight > 0 ? this.scroll.clientHeight : SCROLL_STEP * 4.0;
    if (PanelScreen.isKey(event, KEY.DOWN) || PanelScreen.isButton(event, JOY.DOWN)) {
      this.scrollBy(SCROLL_STEP);
    } else if (PanelScreen.isKey(event, KEY.UP) || PanelScreen.isButton(event, JOY.UP)) {
      this.scrollBy(-SCROLL_STEP);
    } else if (PanelScreen.isKey(event, KEY.PAGEDOWN)) {
      this.scrollBy(page);
    } else if (PanelScreen.isKey(event, KEY.PAGEUP)) {
      this.scrollBy(-page);
    } else {
      return false;
    }
    return true;
  }

  override process(delta: number): void {
    if (this.stick !== 0.0 && this.scroll !== undefined) {
      this.scrollBy(this.stick * STICK_SCROLL_PX_S * delta);
    }
  }

  override unhandledInput(event: InputEvent): boolean {
    if (this.stack === null || this.stack.top() !== this) {
      return false;
    }
    return this.handleKey(event);
  }

  /** Refitted to every new window size. */
  override resized(width: number): void {
    super.resized(width);
    if (this.built && this.ui !== null) {
      this.restyle();
    }
  }

  close(): void {
    if (this.stack !== null && this.stack.top() === this) {
      this.stack.remove(this);
    }
  }

  private static isKey(event: InputEvent, code: number): boolean {
    return event.type === "key" && (event.keycode === code || event.physical === code);
  }

  private static isButton(event: InputEvent, button: number): boolean {
    return event.type === "joy_button" && event.button === button;
  }
}
