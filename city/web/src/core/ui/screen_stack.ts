// Follows city/godot/core/ui/screen_stack.gd, and carries the part of
// Godot's GUI that a page does not give in the same way: moving the focus
// by the neighbours each screen sets, and pressing the focused control
// with Accept (Enter, Space or A).
//
// The stack of open menu screens. The top screen owns all input; while any
// screen is open, the world (walking, the camera, and looking, driven by
// `InputRouter`'s intents) takes none, unless the top screen opts back in
// with `wantsWorldInput()`. Its element is the interface's root: the skin
// (UiTheme.applyTo) is set on it, so every screen in it takes the skin.
//
// An event reaches it in Godot's order (`dispatch` in main.ts): `input`
// (a screen that takes every key while it waits for one), then `guiInput`
// (the focused control, then focus moves and Accept), then
// `unhandledInput` (the top screen's own keys, then Back, then nothing
// falls through a menu to the world).

import type { InputEvent } from "../input_router";
import type { InputRouter } from "../input_router";
import { isActionPressed } from "../input_router";
import type { Links } from "./screen";
import { Screen, Signal, focusable, grabFocus, markFocus, shown } from "./screen";
import type { UiTheme } from "./ui_theme";

/** Above the game world and the HUD: a screen is always the topmost thing on screen. */
export const LAYER = 20;

/** Accept and the moves of the focus, each with the neighbour it follows. */
const MOVES: [string, keyof Links][] = [
  ["ui_up", "top"],
  ["ui_down", "bottom"],
  ["ui_left", "left"],
  ["ui_right", "right"],
  ["ui_focus_next", "next"],
  ["ui_focus_prev", "previous"],
];

export class ScreenStack {
  readonly root: HTMLElement;
  /** Bottom to top; the last is what the player sees and interacts with. */
  screens: Screen[] = [];
  /** Applied to every screen pushed, and reapplied to all of them by `setTheme`. */
  ui: UiTheme | null = null;
  /** Gated by the stack: enabled only when no screen is open, or the top screen asks to keep the world live. */
  router: InputRouter | null = null;
  /** Fires whenever the top screen changes, including to null when the stack empties. */
  readonly changed = new Signal<[Screen | null]>();
  /** The page's width, for each screen's narrow layout. */
  width = 0;
  /** A stick past its dead zone, per device and action, so a held stick moves the focus once. */
  private readonly sticks = new Map<string, boolean>();

  constructor(parent: HTMLElement) {
    // The page's own document; a stand-in parent (a test's) is only written to.
    const doc = typeof document !== "undefined" ? document : parent.ownerDocument;
    this.root = doc.createElement("div");
    this.root.className = "ui";
    this.root.style.zIndex = String(LAYER);
    parent.appendChild(this.root);
    // A dialog holds the focus: a click or Tab that would take it out of
    // the top screen brings it back.
    doc.addEventListener("focusin", (e) => this.onFocusIn(e));
    doc.addEventListener("focusout", (e) => {
      if (e.relatedTarget === null) {
        markFocus(null);
      }
    });
    // A click or a tap hides the focus ring until a key or the d-pad is
    // used again (see `guiInput`).
    doc.addEventListener("pointerdown", () => {
      this.root.dataset.pointer = "true";
    });
  }

  private onFocusIn(e: FocusEvent): void {
    const t = this.top();
    const target = e.target instanceof HTMLElement ? e.target : null;
    markFocus(target);
    for (const s of this.screens) {
      s.onFocusChanged(target);
    }
    if (t === null || t.wantsWorldInput() || target === null) {
      return;
    }
    // The developer panel keeps its own focus, as Godot's own layer does.
    if (!t.root.contains(target) && target.closest("[data-own-focus]") === null) {
      t.focusFirst();
    }
  }

  /**
   * Adds `s` above whatever is on top, builds it the first time it is
   * pushed, applies the current theme, focuses it, and updates the gate.
   * The screen it covers keeps its current focus so it can be restored.
   */
  push(s: Screen): void {
    const covered = this.top();
    if (covered !== null) {
      const owner = covered.focusOwner();
      if (owner !== null) {
        covered.lastFocus = owner;
      }
    }
    s.stack = this;
    this.screens.push(s);
    this.root.appendChild(s.root);
    s.width = this.width;
    if (!s.built) {
      s.build();
      s.built = true;
    }
    if (this.ui !== null) {
      s.applyTheme(this.ui);
    }
    this.markInert();
    s.focusFirst();
    this.updateGate();
    this.changed.emit(this.top());
  }

  /** Takes the top screen away and refocuses the screen it uncovers, if any. */
  pop(): void {
    const s = this.screens.pop();
    if (s === undefined) {
      return;
    }
    this.takeAway(s);
    this.uncover();
  }

  /** Takes `s` off the stack wherever it sits, refocusing the new top. */
  remove(s: Screen): void {
    const i = this.screens.indexOf(s);
    if (i < 0) {
      return;
    }
    this.screens.splice(i, 1);
    this.takeAway(s);
    this.uncover();
  }

  private takeAway(s: Screen): void {
    s.root.remove();
    s.freed();
    s.stack = null;
  }

  /**
   * The new top takes the focus once it has been told it is on top again:
   * a screen whose panel stepped aside for the one above shows it first.
   */
  private uncover(): void {
    const t = this.top();
    this.markInert();
    this.updateGate();
    this.changed.emit(t);
    if (t !== null) {
      t.focusFirst();
    }
  }

  /** Every screen but the top is out of reach (inert), unless the top keeps the world live. */
  private markInert(): void {
    const t = this.top();
    for (const s of this.screens) {
      s.root.inert = t !== null && s !== t && !t.wantsWorldInput();
    }
  }

  /** The screen the player sees, or null when the stack is empty. */
  top(): Screen | null {
    return this.screens.length > 0 ? this.screens[this.screens.length - 1] : null;
  }

  /** Takes every screen away and empties the stack. */
  clear(): void {
    for (const s of this.screens) {
      this.takeAway(s);
    }
    this.screens = [];
    this.updateGate();
    this.changed.emit(null);
  }

  /** Re-applies `t` to every screen on the stack, keeping each one's current focus. */
  setTheme(t: UiTheme): void {
    this.ui = t;
    t.applyTo(this.root);
    for (const s of this.screens) {
      const owner = s.focusOwner();
      s.applyTheme(t);
      if (owner !== null && shown(owner)) {
        grabFocus(owner);
      }
    }
  }

  /** The page's width changed. */
  resized(width: number): void {
    this.width = width;
    for (const s of this.screens) {
      s.resized(width);
    }
  }

  /** Asks the top screen to handle Back itself; pops it when it declines. */
  back(): void {
    const t = this.top();
    if (t === null) {
      return;
    }
    if (!t.onBack()) {
      this.pop();
    }
  }

  /** One frame of every screen (Godot's `_process`). */
  process(delta: number): void {
    for (const s of [...this.screens]) {
      s.process(delta);
    }
    this.top()?.placeHalo();
  }

  /** Godot's `_input` for the top screen. */
  input(event: InputEvent): boolean {
    const t = this.top();
    return t !== null && t.input(event);
  }

  /**
   * The focused control's own input, then Godot's GUI: the arrow keys, Tab
   * and the d-pad move the focus to the neighbour the screen gave (or, with
   * none given, the next or previous control in order), and Accept presses
   * the focused control. Nothing here while the top screen keeps the world
   * live.
   */
  guiInput(event: InputEvent): boolean {
    if (event.type === "key" || event.type === "joy_button" || event.type === "joy_motion") {
      delete this.root.dataset.pointer;
    }
    const t = this.top();
    if (t === null || t.wantsWorldInput()) {
      return false;
    }
    const focused = t.focusOwner();
    if (focused !== null) {
      const own = t.guiInputs.get(focused);
      if (own !== undefined && own(event)) {
        return true;
      }
    }
    for (const [action, side] of MOVES) {
      if (this.pressedOnce(event, action)) {
        if (focused === null) {
          t.focusFirst();
          return true;
        }
        let to = t.links.get(focused)?.[side];
        if (to === undefined) {
          to = ScreenStack.inOrder(t, focused, side);
        }
        if (to !== undefined && to !== null && shown(to) && focusable(to)) {
          grabFocus(to);
        }
        return true;
      }
    }
    if (isActionPressed(event, "ui_accept") && focused !== null) {
      ScreenStack.accept(focused);
      return true;
    }
    return false;
  }

  /**
   * Whether `event` presses `action`, a key's repeat included; a stick
   * counts once as it passes its dead zone, not on every move after.
   */
  private pressedOnce(event: InputEvent, action: string): boolean {
    if (event.type !== "joy_motion") {
      return isActionPressed(event, action, true);
    }
    const key = `${event.device}|${event.axis}|${action}`;
    const down = isActionPressed(event, action);
    const was = this.sticks.get(key) ?? false;
    if (down !== was && (down || this.sticks.has(key))) {
      this.sticks.set(key, down);
    }
    return down && !was;
  }

  /** Where the focus goes from `from` with no neighbour given: the next or previous control in order, wrapping. */
  private static inOrder(t: Screen, from: HTMLElement, side: keyof Links): HTMLElement | undefined {
    const list = t.focusables();
    const i = list.indexOf(from);
    if (list.length === 0 || i < 0) {
      return undefined;
    }
    if (side === "bottom" || side === "next") {
      return list[(i + 1) % list.length];
    }
    if (side === "top" || side === "previous") {
      return list[(i - 1 + list.length) % list.length];
    }
    return from;
  }

  /** Presses the focused control, as Accept does in Godot: a button or switch, or a list opened. */
  static accept(control: HTMLElement): void {
    if (control instanceof HTMLSelectElement) {
      try {
        control.showPicker();
      } catch {
        control.focus();
      }
      return;
    }
    if (control instanceof HTMLInputElement && (control.type === "text" || control.type === "range" || control.type === "url")) {
      return;
    }
    control.click();
  }

  /**
   * Back (`ui_cancel`) closes the top screen, and so does the `menu` action
   * (Start, which opened the game menu, closes it again; deeper in, it
   * steps back one level as B does). A top screen that keeps the world live
   * (the play HUD) leaves the keys to the world instead, where Esc opens the
   * game menu and B stops a walk. Under any other screen nothing else the
   * screen left unhandled reaches the world either.
   */
  unhandledInput(event: InputEvent): boolean {
    const t = this.top();
    if (t === null || t.wantsWorldInput()) {
      return false;
    }
    if (t.unhandledInput(event)) {
      return true;
    }
    // Esc is both: it steps back once.
    if (isActionPressed(event, "ui_cancel") || isActionPressed(event, "menu")) {
      this.back();
    }
    return true;
  }

  /** The world takes input only when no screen is open, or the top screen wants the world to keep moving. */
  private updateGate(): void {
    if (this.router !== null) {
      const t = this.top();
      this.router.worldEnabled = t === null || t.wantsWorldInput();
    }
  }
}
