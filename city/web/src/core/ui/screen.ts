// Follows city/godot/core/ui/screen.gd.
//
// A single menu screen inside a `ScreenStack`: an element over the canvas
// that fills the page, takes the pointer so nothing behind it reacts, and
// builds its children lazily, the first time the stack pushes it. A screen
// that takes over is a dialog (`role="dialog"`, labelled by its heading)
// and holds the focus while it is on top. Under a skin whose focus is
// `glow`, it also draws a soft halo round whichever of its controls has the
// focus.
//
// Godot moves the focus between controls by their neighbours; a page by
// the order of its elements. Each screen here gives its controls the same
// neighbours its Godot screen does (`link`), and the stack moves the focus
// by them for the arrow keys, Tab and the d-pad (screen_stack.ts). A
// control's own input (a row that steps on left and right) is given with
// `onGuiInput`, as Godot's `gui_input`.
//
// `Signal` stands in for GDScript's signals: a list of callbacks.

import type { InputEvent } from "../input_router";
import type { ScreenStack } from "./screen_stack";
import type { UiTheme } from "./ui_theme";
import { GLOW_SPREAD } from "./ui_theme";

/** A GDScript signal: what is connected to it is called, in order, by `emit`. */
export class Signal<A extends unknown[] = []> {
  private readonly slots: ((...args: A) => void)[] = [];

  connect(fn: (...args: A) => void): void {
    this.slots.push(fn);
  }

  disconnect(fn: (...args: A) => void): void {
    const i = this.slots.indexOf(fn);
    if (i >= 0) {
      this.slots.splice(i, 1);
    }
  }

  isConnected(fn: (...args: A) => void): boolean {
    return this.slots.includes(fn);
  }

  emit(...args: A): void {
    for (const fn of [...this.slots]) {
      fn(...args);
    }
  }

  get connections(): number {
    return this.slots.length;
  }
}

/** A control's focus neighbours, as Godot's `focus_neighbor_*`, `focus_next` and `focus_previous`. */
export interface Links {
  top?: HTMLElement;
  bottom?: HTMLElement;
  left?: HTMLElement;
  right?: HTMLElement;
  next?: HTMLElement;
  previous?: HTMLElement;
}

/** Below this width, in pixels, a screen takes its narrow layout. */
export const NARROW_WIDTH = 900.0;

/** The elements the focus may rest on, in the page's order. */
const FOCUSABLE = "button, input, select, textarea, a[href], [tabindex]";

let nextId = 0;

/** A fresh id for an element a label or a dialog points to. */
export function uid(prefix: string): string {
  nextId += 1;
  return `${prefix}-${nextId}`;
}

/** A new element of `tag` with class `className` and text `text`. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className !== "") {
    e.className = className;
  }
  if (text !== "") {
    e.textContent = text;
  }
  return e;
}

/** An `option` of a list, showing `text`. */
export function option(text: string, value = text): HTMLOptionElement {
  const o = document.createElement("option");
  o.textContent = text;
  o.value = value;
  return o;
}

/** A button named `name` (Godot's node name, which tests find it by) showing `text`. */
export function button(name: string, text = name): HTMLButtonElement {
  const b = h("button", "", text);
  b.type = "button";
  b.name = name;
  return b;
}

/** Whether `el` is in the page and neither it nor anything round it is hidden: Godot's `is_visible_in_tree`. */
export function shown(el: Element | null | undefined): boolean {
  if (el === null || el === undefined || !el.isConnected) {
    return false;
  }
  for (let e: Element | null = el; e !== null; e = e.parentElement) {
    if ((e as HTMLElement).hidden) {
      return false;
    }
  }
  return true;
}

/** Whether the focus may rest on `el`: Godot's focus mode other than none. */
export function focusable(el: Element): el is HTMLElement {
  const h = el as HTMLElement;
  return h.matches?.(FOCUSABLE) === true && h.tabIndex >= 0 && !(h as HTMLButtonElement).disabled;
}

/** The control the focus ring is drawn on (`data-focused`), as Godot draws it whether or not the page has the system's focus. */
let marked: HTMLElement | null = null;

/** Marks `el` as the one with the focus, for the ring (ui.css). */
export function markFocus(el: HTMLElement | null): void {
  if (marked === el) {
    return;
  }
  if (marked !== null) {
    delete marked.dataset.focused;
  }
  marked = el;
  if (el !== null) {
    el.dataset.focused = "true";
  }
}

/** Moves the focus to `el`, showing its ring as a key or the d-pad would. */
export function grabFocus(el: HTMLElement | null | undefined): void {
  if (el === null || el === undefined) {
    return;
  }
  try {
    el.focus({ focusVisible: true } as FocusOptions);
  } catch {
    el.focus();
  }
  markFocus(el);
}

export class Screen {
  /** The screen's element: it fills the page above the canvas. */
  readonly root: HTMLElement;
  /** The stack this screen belongs to, set by `ScreenStack.push` before `build()` runs. */
  stack: ScreenStack | null = null;
  /** The theme most recently applied by `applyTheme`. */
  ui: UiTheme | null = null;
  /** The control to refocus when this screen is uncovered again. */
  lastFocus: HTMLElement | null = null;
  /** The `glow` skin's halo, round the focused control; null under any other focus mode. */
  focusHalo: HTMLElement | null = null;
  /** The control the halo is round. */
  haloTarget: HTMLElement | null = null;
  /** Whether `build()` has already run. */
  built = false;
  /** Whether this screen is narrower than NARROW_WIDTH. */
  narrow = false;
  /** The page's width the layout was last made for. */
  width = 0;
  /** Each control's focus neighbours. */
  readonly links = new Map<HTMLElement, Links>();
  /** Each control's own input (Godot's `gui_input`): true when it took the event. */
  readonly guiInputs = new Map<HTMLElement, (event: InputEvent) => boolean>();

  constructor() {
    this.root = document.createElement("div");
    this.root.className = "screen";
  }

  /** Builds this screen's children. Virtual. Runs once, the first time the stack pushes this screen. */
  build(): void {}

  /** Makes this screen a dialog named by `label` (its heading): what a reader announces as it opens. */
  protected dialog(label: HTMLElement): void {
    if (label.id === "") {
      label.id = uid("screen-title");
    }
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-modal", "true");
    this.root.setAttribute("aria-labelledby", label.id);
  }

  /**
   * Called once per push, after `build()` has run at least once. Takes the
   * theme, adds or removes the focus halo to suit it, and asks the screen
   * to restyle itself.
   */
  applyTheme(t: UiTheme): void {
    this.ui = t;
    this.narrow = this.width > 0 && this.width < NARROW_WIDTH;
    this.root.dataset.narrow = String(this.narrow);
    if (t.focusMode() === "glow") {
      this.ensureHalo();
      const owner = this.root.ownerDocument.activeElement;
      this.onFocusChanged(owner instanceof HTMLElement ? owner : null);
    } else if (this.focusHalo !== null) {
      this.focusHalo.remove();
      this.focusHalo = null;
      this.haloTarget = null;
    }
    this.restyle();
  }

  /** The page's width changed: the narrow layout is taken or left, and the screen restyles. */
  resized(width: number): void {
    this.width = width;
    const now = width > 0 && width < NARROW_WIDTH;
    if (now !== this.narrow) {
      this.narrow = now;
      this.root.dataset.narrow = String(now);
      if (this.built && this.ui !== null) {
        this.restyle();
      }
    }
    this.placeHalo();
  }

  /** Makes the halo if there is none. */
  private ensureHalo(): void {
    if (this.focusHalo === null) {
      const halo = document.createElement("div");
      halo.className = "focus-halo";
      halo.setAttribute("aria-hidden", "true");
      halo.hidden = true;
      this.root.appendChild(halo);
      this.focusHalo = halo;
    }
    this.focusHalo.style.setProperty("--halo-radius", `${this.ui?.buttonRadius() ?? 0}px`);
  }

  /**
   * Puts the halo round `control` when it is one of this screen's own, and
   * hides it when the focus is elsewhere (another screen, or nothing).
   */
  onFocusChanged(control: HTMLElement | null): void {
    if (this.ui === null || this.ui.focusMode() !== "glow") {
      return;
    }
    this.ensureHalo();
    const halo = this.focusHalo as HTMLElement;
    if (control === null || control === this.root || !this.root.contains(control) || !focusable(control)) {
      halo.hidden = true;
      this.haloTarget = null;
      return;
    }
    this.haloTarget = control;
    halo.hidden = false;
    this.placeHalo();
  }

  /**
   * Lays the halo over its control; its glow reaches `GLOW_SPREAD` pixels
   * beyond it (ui.css draws it as a shadow, which falls outside the box).
   */
  placeHalo(): void {
    const halo = this.focusHalo;
    const target = this.haloTarget;
    if (halo === null || target === null || halo.hidden) {
      return;
    }
    const r = target.getBoundingClientRect();
    const o = this.root.getBoundingClientRect();
    halo.style.left = `${r.left - o.left}px`;
    halo.style.top = `${r.top - o.top}px`;
    halo.style.width = `${r.width}px`;
    halo.style.height = `${r.height}px`;
    halo.style.setProperty("--halo-spread", `${GLOW_SPREAD}px`);
  }

  /** Re-applies `ui` to this screen's children. Virtual. */
  restyle(): void {}

  /**
   * Focuses `lastFocus` when it is still in the page and shown, otherwise
   * the first control the focus may rest on.
   */
  focusFirst(): void {
    if (this.lastFocus !== null && shown(this.lastFocus) && this.root.contains(this.lastFocus)) {
      grabFocus(this.lastFocus);
      return;
    }
    const first = this.firstFocusable();
    if (first !== null) {
      grabFocus(first);
    }
  }

  /** The first control in the page's order the focus may rest on, or null. */
  firstFocusable(): HTMLElement | null {
    for (const el of this.root.querySelectorAll(FOCUSABLE)) {
      if (focusable(el) && shown(el)) {
        return el;
      }
    }
    return null;
  }

  /** The controls the focus may rest on, in the page's order. */
  focusables(): HTMLElement[] {
    return [...this.root.querySelectorAll(FOCUSABLE)].filter((el): el is HTMLElement => focusable(el) && shown(el));
  }

  /**
   * Called when the stack is about to pop this screen for Back. Virtual:
   * returns false by default, so the stack pops the screen. Returning true
   * means the screen handled the back itself and should stay on the stack.
   */
  onBack(): boolean {
    return false;
  }

  /**
   * Whether the world should keep receiving input while this screen is the
   * top of the stack. False by default; the play HUD overrides this.
   */
  wantsWorldInput(): boolean {
    return false;
  }

  /** Every event, before the controls see it (Godot's `_input`): true when the screen took it. Virtual. */
  input(_event: InputEvent): boolean {
    return false;
  }

  /** What the controls left (Godot's `_unhandled_input`): true when the screen took it. Virtual. */
  unhandledInput(_event: InputEvent): boolean {
    return false;
  }

  /** One frame (Godot's `_process`). Virtual. */
  process(_delta: number): void {}

  /** Sets `control`'s focus neighbours. */
  link(control: HTMLElement, links: Links): void {
    this.links.set(control, { ...(this.links.get(control) ?? {}), ...links });
  }

  /**
   * Up and down run through `list`, wrapping at either end; left and right
   * stay put. Tab and Shift-Tab follow up and down. What most screens'
   * `_link_focus` does.
   */
  linkColumn(list: readonly HTMLElement[]): void {
    const n = list.length;
    list.forEach((c, i) => {
      const top = list[(i - 1 + n) % n];
      const bottom = list[(i + 1) % n];
      this.links.set(c, { top, bottom, left: c, right: c, previous: top, next: bottom });
    });
  }

  /** Gives `control` its own input, as Godot's `gui_input`. */
  onGuiInput(control: HTMLElement, handler: (event: InputEvent) => boolean): void {
    this.guiInputs.set(control, handler);
  }

  /** The element with the focus, if it is one of this screen's. */
  focusOwner(): HTMLElement | null {
    const a = this.root.ownerDocument.activeElement;
    return a instanceof HTMLElement && a !== this.root && this.root.contains(a) ? a : null;
  }

  /** Called as the stack takes the screen away for good. Virtual. */
  freed(): void {}
}
