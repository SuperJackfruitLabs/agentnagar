// Follows city/godot/core/ui/screens/rebind.gd.
//
// The rebinding screen, opened from the Controls page of the settings: one
// row per player action, with its key and its controller button. Choosing
// either waits for the next key or button press and binds it. Esc and B
// both cancel the wait, except that Esc is bound when waiting for the
// menu's key (Esc is its key), and B when waiting for Stop's button (B is
// its button); the hint says which cancels. A press another action already
// uses asks whether to swap the two. Bindings are saved to
// `controls/bindings` as `{action: {"key": physical keycode, "pad": button
// index}}` (-1 for none), the numbers Godot saves, and applied to the input
// map at once; the project's own map is kept from boot so "Reset to
// defaults" can restore it. A stick or trigger an action also has
// (walking, zooming) stays as it is.

import type { InputEvent, MapEvent } from "../../input_router";
import { AXIS, InputMap, JOY, KEY, isEcho, isPressed, keycodeString } from "../../input_router";
import type { Dict } from "../../gd";
import { InputGlyphs, KEY_SHORT_NAMES } from "../input_glyphs";
import { Screen, button, grabFocus, h, shown } from "../screen";
import type { Settings } from "../settings";
import type { UiTheme } from "../ui_theme";

export const ACTIONS = ["move_forward", "move_back", "move_left", "move_right", "interact", "interact_alt", "cancel", "menu", "map", "toggle_fpv", "zoom_in", "zoom_out", "names", "cycle_look"];
/** What each action is called on screen. */
export const LABELS: Record<string, string> = {
  move_forward: "Move forward",
  move_back: "Move back",
  move_left: "Move left",
  move_right: "Move right",
  interact: "Act",
  interact_alt: "More actions",
  cancel: "Stop",
  menu: "Menu",
  map: "Map",
  toggle_fpv: "First person",
  zoom_in: "Zoom in",
  zoom_out: "Zoom out",
  names: "Name tags",
  cycle_look: "Change look",
};
/** The label's width, and each binding button's. */
export const LABEL_WIDTH = 240.0;
export const BUTTON_WIDTH = 200.0;
/** How tall the list may grow before it scrolls. */
export const LIST_HEIGHT = 360.0;

type Kind = "key" | "pad";

/** action -> the project's own events for it, kept once at boot before any binding is applied. */
let defaults: Map<string, MapEvent[]> | null = null;

export class RebindScreen extends Screen {
  settings!: Settings;
  /** The action a press would swap with, while "Also used by …" is asked; "" otherwise. */
  conflict = "";
  /** action -> {key, pad} buttons. */
  rows = new Map<string, Record<Kind, HTMLButtonElement>>();
  title!: HTMLElement;
  /** What the screen is waiting for, or how to use it. */
  hint!: HTMLElement;
  backButton!: HTMLButtonElement;
  /** The swap question, over the list. */
  prompt!: HTMLElement;
  promptLabel!: HTMLElement;
  swapButton!: HTMLButtonElement;
  cancelButton!: HTMLButtonElement;
  /** The action and kind waiting for a press; "" when none. */
  private action = "";
  private kind: Kind | "" = "";
  /** The press waiting on the swap question. */
  private pending = -1;

  /** Keeps the project's input map for every action in ACTIONS, once. */
  static captureDefaults(): void {
    if (defaults !== null) {
      return;
    }
    defaults = new Map();
    for (const action of ACTIONS) {
      defaults.set(
        action,
        InputMap.actionGetEvents(action).map((e) => ({ ...e })),
      );
    }
  }

  /** Forgets the kept map (between tests, as each Godot test run starts a fresh engine). */
  static forgetDefaults(): void {
    defaults = null;
  }

  /**
   * Applies the saved bindings over the project's input map (run at boot).
   * A saved binding wins over a default: another action whose default is
   * the same key or button loses it, so nothing answers to one press twice.
   */
  static applyBindings(s: Settings): void {
    RebindScreen.captureDefaults();
    RebindScreen.restoreDefaults();
    const bindings = s.getValue("controls", "bindings");
    if (bindings === null || typeof bindings !== "object" || Array.isArray(bindings)) {
      return;
    }
    const isEntry = (v: unknown): v is Dict => v !== null && typeof v === "object" && !Array.isArray(v);
    for (const action of Object.keys(bindings)) {
      if (!ACTIONS.includes(action) || !isEntry(bindings[action])) {
        continue;
      }
      for (const kind of ["key", "pad"] as const) {
        if (Object.hasOwn(bindings[action], kind)) {
          RebindScreen.setEvent(action, kind, Math.trunc(Number(bindings[action][kind])));
        }
      }
    }
    for (const action of Object.keys(bindings)) {
      if (!ACTIONS.includes(action) || !isEntry(bindings[action])) {
        continue;
      }
      for (const kind of ["key", "pad"] as const) {
        if (!Object.hasOwn(bindings[action], kind)) {
          continue;
        }
        const code = Math.trunc(Number(bindings[action][kind]));
        for (const other of ACTIONS) {
          const saved = bindings[other];
          if (other !== action && !(isEntry(saved) && Object.hasOwn(saved, kind))) {
            RebindScreen.dropEvent(other, kind, code);
          }
        }
      }
    }
  }

  /** Takes key or controller button `code` off `action`, if it has it, leaving its other events. */
  private static dropEvent(action: string, kind: Kind, code: number): void {
    for (const e of InputMap.actionGetEvents(action)) {
      if ((kind === "key" && e.type === "key" && RebindScreen.keyCode(e) === code) || (kind === "pad" && e.type === "joy_button" && e.button === code)) {
        InputMap.actionEraseEvent(action, e);
      }
    }
  }

  /** Puts the project's input map back and forgets every saved binding. */
  static reset(s: Settings): void {
    RebindScreen.captureDefaults();
    RebindScreen.restoreDefaults();
    s.setValue("controls", "bindings", {});
  }

  private static restoreDefaults(): void {
    for (const [action, events] of defaults ?? []) {
      InputMap.actionEraseEvents(action);
      for (const e of events) {
        InputMap.actionAddEvent(action, { ...e });
      }
    }
  }

  /** The key (a physical keycode, or the keycode where the project gives only that) or controller button `action` answers to now; -1 for none. */
  static current(action: string, kind: Kind): number {
    for (const e of InputMap.actionGetEvents(action)) {
      if (kind === "key" && e.type === "key") {
        return RebindScreen.keyCode(e);
      }
      if (kind === "pad" && e.type === "joy_button") {
        return e.button;
      }
    }
    return -1;
  }

  private static keyCode(e: { physical?: number; keycode?: number }): number {
    return e.physical !== undefined && e.physical !== KEY.NONE ? e.physical : (e.keycode ?? 0);
  }

  /** Replaces `action`'s keys (or controller buttons) with `code`, or with none when `code` is negative. */
  static setEvent(action: string, kind: Kind, code: number): void {
    for (const e of InputMap.actionGetEvents(action)) {
      if ((kind === "key" && e.type === "key") || (kind === "pad" && e.type === "joy_button")) {
        InputMap.actionEraseEvent(action, e);
      }
    }
    if (code < 0 || (kind === "key" && code === KEY.NONE)) {
      return;
    }
    InputMap.actionAddEvent(action, kind === "key" ? { type: "key", physical: code } : { type: "joy_button", button: code });
  }

  /** Whether a press is awaited. */
  waiting(): boolean {
    return this.action !== "";
  }

  /** Waits for the next key (`kind` "key") or controller button ("pad") to bind to `action`. */
  begin(action: string, kind: Kind): void {
    this.action = action;
    this.kind = kind;
    this.conflict = "";
    this.refresh();
  }

  /**
   * Takes a press while one is awaited: binds it, asks about a conflict, or
   * cancels the wait (Esc, unless waiting for the menu's key; B, unless
   * waiting for Stop's button). Releases, repeats and anything else are
   * ignored.
   */
  capture(event: InputEvent): void {
    if (this.action === "" || this.conflict !== "" || !isPressed(event) || isEcho(event)) {
      return;
    }
    let code = -1;
    if (event.type === "key") {
      const key = event.physical !== 0 ? event.physical : event.keycode;
      if (key === KEY.ESCAPE && (this.kind === "pad" || this.action !== "menu")) {
        this.stop();
        return;
      }
      if (this.kind !== "key") {
        return;
      }
      code = key;
    } else if (event.type === "joy_button") {
      if (event.button === JOY.B && (this.kind === "key" || this.action !== "cancel")) {
        this.stop();
        return;
      }
      if (this.kind !== "pad") {
        return;
      }
      code = event.button;
    } else {
      return;
    }
    const other = this.userOf(this.kind, code);
    if (other !== "" && other !== this.action) {
      this.conflict = other;
      this.pending = code;
      this.ask();
      return;
    }
    this.bind(this.action, this.kind, code);
    this.stop();
  }

  /** Answers the swap question: swap gives the action the press and the other action this one's old binding; cancel leaves both. */
  resolve(swap: boolean): void {
    if (this.conflict === "") {
      return;
    }
    const kind = this.kind as Kind;
    if (swap) {
      const mine = RebindScreen.current(this.action, kind);
      this.bind(this.action, kind, this.pending);
      this.bind(this.conflict, kind, mine);
    }
    this.conflict = "";
    this.pending = -1;
    if (this.prompt !== undefined) {
      this.prompt.hidden = true;
    }
    this.stop();
  }

  /** The other action in ACTIONS bound to `code`, or "". */
  private userOf(kind: Kind, code: number): string {
    for (const action of ACTIONS) {
      if (action !== this.action && RebindScreen.current(action, kind) === code) {
        return action;
      }
    }
    return "";
  }

  /** Saves and applies one binding. */
  private bind(action: string, kind: Kind, code: number): void {
    const saved = this.settings.getValue("controls", "bindings");
    const bindings: Dict = saved !== null && typeof saved === "object" && !Array.isArray(saved) ? structuredClone(saved) : {};
    const entry: Dict = { ...(bindings[action] ?? {}) };
    entry[kind] = code;
    bindings[action] = entry;
    RebindScreen.setEvent(action, kind, code);
    this.settings.setValue("controls", "bindings", bindings);
  }

  /** Stops waiting, and puts focus back on the button that started it. */
  private stop(): void {
    const was = this.action;
    const kind = this.kind;
    this.action = "";
    this.kind = "";
    this.refresh();
    const b = was !== "" && kind !== "" ? this.rows.get(was)?.[kind] : undefined;
    if (b !== undefined && shown(b)) {
      grabFocus(b);
    }
  }

  /**
   * While a press is awaited, every key and controller button goes to
   * `capture` before anything else sees it: the stack must not take Esc for
   * Back, nor a button its focus.
   */
  override input(event: InputEvent): boolean {
    if (this.action === "" || this.conflict !== "" || (this.stack !== null && this.stack.top() !== this)) {
      return false;
    }
    if (event.type === "key" || event.type === "joy_button") {
      this.capture(event);
      return true;
    }
    return false;
  }

  /** Back cancels a wait or the swap question before it closes the screen. */
  override onBack(): boolean {
    if (this.conflict !== "") {
      this.resolve(false);
      return true;
    }
    if (this.action !== "") {
      this.stop();
      return true;
    }
    return false;
  }

  override build(): void {
    this.root.classList.add("rebind-screen");
    const centre = h("div", "centre");
    this.root.appendChild(centre);
    const panel = h("div", "panel rebind-panel");
    centre.appendChild(panel);

    this.title = h("h1", "centred", "Controls");
    this.title.dataset.name = "Title";
    panel.appendChild(this.title);
    this.dialog(this.title);

    const table = h("div", "rebind-table");
    table.setAttribute("role", "table");
    table.setAttribute("aria-labelledby", this.title.id);
    const heading = h("div", "rebind-row rebind-heading");
    heading.setAttribute("role", "row");
    heading.dataset.name = "Heading";
    for (const text of ["", "Keyboard", "Controller"]) {
      const c = h("span", "", text);
      c.setAttribute("role", "columnheader");
      heading.appendChild(c);
    }
    table.appendChild(heading);
    const list = h("div", "rebind-list");
    list.dataset.name = "List";
    list.style.maxHeight = `${LIST_HEIGHT}px`;
    list.setAttribute("role", "rowgroup");
    for (const action of ACTIONS) {
      list.appendChild(this.row(action));
    }
    table.appendChild(list);
    panel.appendChild(table);

    this.hint = h("p", "centred muted");
    this.hint.dataset.name = "Hint";
    this.hint.setAttribute("aria-live", "polite");
    panel.appendChild(this.hint);

    this.backButton = button("Back");
    this.backButton.addEventListener("click", () => this.close());
    panel.appendChild(this.backButton);

    this.buildPrompt();
    this.linkFocus();
    this.refresh();
  }

  private row(action: string): HTMLElement {
    const row = h("div", "rebind-row");
    row.dataset.name = action;
    row.setAttribute("role", "row");
    const label = h("span", "row-label", LABELS[action] ?? action);
    label.dataset.name = "Label";
    label.setAttribute("role", "rowheader");
    label.id = `rebind-${action}`;
    row.appendChild(label);
    const buttons = {} as Record<Kind, HTMLButtonElement>;
    for (const kind of ["key", "pad"] as const) {
      const cell = h("span");
      cell.setAttribute("role", "cell");
      const b = button(kind === "key" ? "Key" : "Pad", "");
      b.addEventListener("click", () => this.begin(action, kind));
      b.setAttribute("aria-label", `${LABELS[action]}: ${kind === "key" ? "Keyboard" : "Controller"}`);
      cell.appendChild(b);
      row.appendChild(cell);
      buttons[kind] = b;
    }
    this.rows.set(action, buttons);
    return row;
  }

  /** "Also used by …. Swap?", with Swap and Cancel, over the list. */
  private buildPrompt(): void {
    this.prompt = h("div", "confirm");
    this.prompt.dataset.name = "Prompt";
    this.prompt.hidden = true;
    const scrim = h("div", "scrim");
    scrim.dataset.name = "Scrim";
    this.prompt.appendChild(scrim);
    const centre = h("div", "centre");
    this.prompt.appendChild(centre);
    const panel = h("div", "panel");
    panel.setAttribute("role", "alertdialog");
    centre.appendChild(panel);
    this.promptLabel = h("p", "centred");
    this.promptLabel.id = "rebind-swap-question";
    panel.setAttribute("aria-labelledby", this.promptLabel.id);
    panel.appendChild(this.promptLabel);
    const buttons = h("div", "button-row");
    this.swapButton = button("Swap");
    this.swapButton.addEventListener("click", () => this.resolve(true));
    this.cancelButton = button("Cancel");
    this.cancelButton.addEventListener("click", () => this.resolve(false));
    buttons.append(this.swapButton, this.cancelButton);
    panel.appendChild(buttons);
    this.root.appendChild(this.prompt);
    // The d-pad stays on the question until it is answered.
    for (const [b, other] of [
      [this.swapButton, this.cancelButton],
      [this.cancelButton, this.swapButton],
    ]) {
      this.link(b, { left: other, right: other, top: b, bottom: b, next: other, previous: other });
    }
  }

  private ask(): void {
    this.promptLabel.textContent = `Also used by ${LABELS[this.conflict] ?? this.conflict}. Swap?`;
    this.prompt.hidden = false;
    if (shown(this.swapButton)) {
      grabFocus(this.swapButton);
    }
  }

  /** The d-pad moves up and down a column, and across between a row's key and controller button; down from the last row reaches Back. */
  private linkFocus(): void {
    const n = ACTIONS.length;
    ACTIONS.forEach((action, i) => {
      const row = this.rows.get(action) as Record<Kind, HTMLButtonElement>;
      for (const kind of ["key", "pad"] as const) {
        const b = row[kind];
        const other = row[kind === "key" ? "pad" : "key"];
        const top = i > 0 ? (this.rows.get(ACTIONS[i - 1]) as Record<Kind, HTMLButtonElement>)[kind] : b;
        const bottom = i < n - 1 ? (this.rows.get(ACTIONS[i + 1]) as Record<Kind, HTMLButtonElement>)[kind] : this.backButton;
        this.link(b, { left: other, right: other, top, bottom, previous: top, next: bottom });
      }
    });
    const first = (this.rows.get(ACTIONS[0]) as Record<Kind, HTMLButtonElement>).key;
    const last = (this.rows.get(ACTIONS[n - 1]) as Record<Kind, HTMLButtonElement>).key;
    this.link(this.backButton, { top: last, bottom: this.backButton, left: this.backButton, right: this.backButton, previous: last, next: first });
  }

  /** Every button's binding, the one waiting marked, and the hint. */
  private refresh(): void {
    if (this.rows.size === 0) {
      return;
    }
    for (const [action, row] of this.rows) {
      for (const kind of ["key", "pad"] as const) {
        const b = row[kind];
        if (action === this.action && kind === this.kind) {
          b.textContent = kind === "key" ? "Press a key…" : "Press a button…";
        } else {
          b.textContent = kind === "key" ? RebindScreen.keyName(action) : RebindScreen.padName(action);
        }
        b.setAttribute("aria-label", `${LABELS[action]}, ${kind === "key" ? "Keyboard" : "Controller"}: ${b.textContent}`);
      }
    }
    const label = LABELS[this.action] ?? this.action;
    if (this.action === "") {
      this.hint.textContent = "Choose a key or button to change it.";
    } else if (this.kind === "key") {
      this.hint.textContent = `Press the new key for ${label}. ${this.cancelText()}`;
    } else {
      this.hint.textContent = `Press the new button for ${label}. ${this.cancelText()}`;
    }
  }

  /** What cancels the wait now: Esc on the keyboard and B on a controller, less whichever of the two is being bound. */
  private cancelText(): string {
    const b = InputGlyphs.buttonName(JOY.B);
    if (this.kind === "key") {
      return this.action === "menu" ? `${b} cancels.` : `Esc or ${b} cancels.`;
    }
    return this.action === "cancel" ? "Esc cancels." : `${b} or Esc cancels.`;
  }

  /** The name of `action`'s key, or "—" when it has none. */
  static keyName(action: string): string {
    const code = RebindScreen.current(action, "key");
    if (code <= 0) {
      return "—";
    }
    const text = keycodeString(code);
    return KEY_SHORT_NAMES[text] ?? text;
  }

  /** The name of `action`'s controller button, else of its stick or trigger, or "—" when it has none. */
  static padName(action: string): string {
    const b = RebindScreen.current(action, "pad");
    if (b >= 0) {
      return InputGlyphs.buttonName(b);
    }
    for (const e of InputMap.actionGetEvents(action)) {
      if (e.type === "joy_motion") {
        switch (e.axis) {
          case AXIS.TRIGGER_LEFT:
            return "LT";
          case AXIS.TRIGGER_RIGHT:
            return "RT";
          case AXIS.LEFT_X:
            return "Left stick " + (e.value < 0 ? "left" : "right");
          case AXIS.LEFT_Y:
            return "Left stick " + (e.value < 0 ? "up" : "down");
          default:
            break;
        }
      }
    }
    return "—";
  }

  /** Closes the screen from its own Back button. */
  private close(): void {
    if (this.stack !== null && this.stack.top() === this) {
      this.stack.pop();
    }
  }

  override restyle(): void {
    const ui = this.ui as UiTheme;
    this.title.style.fontSize = `${ui.displaySize(28)}px`;
    this.title.textContent = ui.case("Controls");
    for (const b of [this.backButton, this.swapButton, this.cancelButton]) {
      b.textContent = ui.case(b.name);
    }
  }
}
