// Follows city/godot/core/ui/screens/settings_screen.gd.
//
// The settings, opened from the game menu or the title: pages (Graphics,
// Controls, Interface, Accessibility, Developer and Station computer)
// under a tab bar, each a list of rows. A row holds a label and the
// value's control: a choice list (`select`), an on/off switch (a checkbox
// with the switch role), a slider for a sensitivity, or a text field for
// an address. Up and down move through the rows, left and right change the
// focused one, and Q and E (LB and RB) switch pages. Every change is saved
// and applied at once (main listens to `Settings.changed`).
//
// What a page decides for itself is left out, as the design allows:
// whether the window is full screen, vsync and the frame cap (the browser
// presents the page at the display's rate). Their settings are still read
// and kept, so a file of settings means the same to both clients; with
// them goes the display change's "Keep this display setting?" question.

import type { InputEvent } from "../../input_router";
import { JOY, KEY, isActionPressed, isEcho, isPressed } from "../../input_router";
import type { Dict } from "../../gd";
import { Screen, Signal, button, grabFocus, h, option, shown, uid } from "../screen";
import type { Settings } from "../settings";
import { DEFAULTS } from "../settings";
import type { UiTheme } from "../ui_theme";
import { RebindScreen } from "./rebind";

export const PAGES = ["Graphics", "Controls", "Interface", "Accessibility", "Developer", "Station computer"];
/** The sensitivities' range and step. */
export const SENSITIVITY_MIN = 0.25;
export const SENSITIVITY_MAX = 3.0;
export const SENSITIVITY_STEP = 0.25;
/** The label's width, and the value control's. */
export const LABEL_WIDTH = 300.0;
export const CONTROL_WIDTH = 260.0;
/** The page names' size in the narrow layout when the six of them at the skin's body size would run off the window. */
export const NARROW_TAB_SIZE = 16;
/** What the panel takes round its page names: its margins and a frame. */
export const TAB_ROOM = 96.0;
/** The addresses that carry the station computer's secrets: each must be `https://`, or plain `http://` on this computer only. */
export const SECRET_ADDRESSES = ["hub_url", "superpipeline_url"];
export const NOT_HTTPS = "Use an https:// address (http:// only for this computer: localhost, 127.0.0.1 or [::1]).";

export interface Row {
  key: string;
  section: string;
  page: number;
  label: string;
  choices?: [string, unknown][];
  kind?: string;
}

/**
 * Every row of the Godot client, page by page: its key, section and label,
 * and either the choices it offers ([text, value], in order), "toggle",
 * "slider" or "text".
 */
export const ROWS: Row[] = [
  {
    key: "display",
    section: "graphics",
    page: 0,
    label: "Display",
    choices: [
      ["Windowed", "windowed"],
      ["Fullscreen", "fullscreen"],
    ],
  },
  { key: "vsync", section: "graphics", page: 0, label: "Vsync", kind: "toggle" },
  {
    key: "frame_cap",
    section: "graphics",
    page: 0,
    label: "Frame cap",
    choices: [
      ["Display rate", 0],
      ["60", 60],
      ["120", 120],
      ["144", 144],
      ["240", 240],
      ["Unlimited", -1],
    ],
  },
  {
    key: "quality",
    section: "graphics",
    page: 0,
    label: "Quality",
    choices: [
      ["High", "high"],
      ["Low", "low"],
    ],
  },
  { key: "mouse_sensitivity", section: "controls", page: 1, label: "Mouse look sensitivity", kind: "slider" },
  { key: "stick_sensitivity", section: "controls", page: 1, label: "Stick look sensitivity", kind: "slider" },
  { key: "invert_y", section: "controls", page: 1, label: "Invert look Y", kind: "toggle" },
  { key: "names", section: "interface", page: 2, label: "Name tags", kind: "toggle" },
  {
    key: "text_size",
    section: "interface",
    page: 2,
    label: "Text size",
    choices: [
      ["100%", 1.0],
      ["125%", 1.25],
      ["150%", 1.5],
    ],
  },
  {
    key: "join_as",
    section: "interface",
    page: 2,
    label: "Join as",
    choices: [
      ["Visitor", "registered"],
      ["Observer", "observer"],
      ["Just watch", "none"],
    ],
  },
  { key: "calm", section: "accessibility", page: 3, label: "Calm mode", kind: "toggle" },
  { key: "tools", section: "developer", page: 4, label: "Developer tools", kind: "toggle" },
  { key: "live", section: "station", page: 5, label: "Live mode (connects to your AgentPod)", kind: "toggle" },
  { key: "hub_url", section: "station", page: 5, label: "AgentPod hub address", kind: "text" },
  { key: "superpipeline_url", section: "station", page: 5, label: "Superpipeline address", kind: "text" },
  { key: "console_url", section: "station", page: 5, label: "AgentPod console address", kind: "text" },
  { key: "client_id", section: "station", page: 5, label: "Client ID", kind: "text" },
];

/** The rows a page leaves to the browser (see the file's head). */
export const LEFT_TO_THE_BROWSER = ["display", "vsync", "frame_cap"];

/**
 * Whether an address may carry the station's secrets: `https://`, or
 * plain `http://` to this computer only (StationHttp.is_secure_or_loopback).
 */
export function isSecureOrLoopback(address: string): boolean {
  const a = address.trim().toLowerCase();
  if (a.startsWith("https://")) {
    return true;
  }
  const m = /^http:\/\/(\[::1\]|localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/.exec(a);
  return m !== null;
}

export class SettingsScreen extends Screen {
  /** Fired by the Interface page's Look row, for the Join screen's look step. */
  readonly open_look = new Signal();
  /** The Station computer page's "Disconnect". */
  readonly disconnect_requested = new Signal();
  /** "Open the AgentPod console", offered when a device was not revoked. */
  readonly console_requested = new Signal();

  settings!: Settings;
  /** The page to open at, by name ("" for the first); set before pushing. */
  startPage = "";
  /** The centred panel, which steps aside while a screen opened from it is on top. */
  panel!: HTMLElement;
  title!: HTMLElement;
  tabs!: HTMLElement;
  tabButtons: HTMLButtonElement[] = [];
  /** One list of rows per page, only the current one shown. */
  pages: HTMLElement[] = [];
  /** The page shown now. */
  currentTab = 0;
  /** How to switch pages, under them. */
  hint!: HTMLElement;
  backButton!: HTMLButtonElement;
  rebindButton!: HTMLButtonElement;
  resetButton!: HTMLButtonElement;
  /** The Interface page's Look row's button, which opens the Join screen's look step. */
  lookButton!: HTMLButtonElement;
  disconnectButton!: HTMLButtonElement;
  disconnectNote!: HTMLElement;
  consoleHintButton!: HTMLButtonElement;
  /** Under the Station computer page's addresses: why the last one typed was refused, while it stands. */
  addressNote!: HTMLElement;
  private account = { held: false, running: false, message: "", console_hint: false };
  /** key -> the row's value control. */
  private readonly controls = new Map<string, HTMLInputElement | HTMLSelectElement>();
  /** key -> the slider row's value label ("1.25×"). */
  private readonly amounts = new Map<string, HTMLElement>();
  private readonly onStack = (top: Screen | null): void => {
    this.panel.hidden = top !== this;
  };

  override build(): void {
    this.root.classList.add("settings-screen");
    const centre = h("div", "centre");
    this.root.appendChild(centre);
    this.panel = h("div", "panel settings-panel");
    centre.appendChild(this.panel);
    this.stack?.changed.connect(this.onStack);

    this.title = h("h1", "centred", "Settings");
    this.title.dataset.name = "Title";
    this.panel.appendChild(this.title);
    this.dialog(this.title);

    this.tabs = h("div", "tabs");
    this.tabs.setAttribute("role", "tablist");
    this.tabs.dataset.name = "Pages";
    this.panel.appendChild(this.tabs);
    PAGES.forEach((page, i) => {
      const t = button(page);
      t.className = "tab";
      t.setAttribute("role", "tab");
      t.tabIndex = -1;
      t.addEventListener("click", () => this.showPage(i));
      this.tabs.appendChild(t);
      this.tabButtons.push(t);
      const list = h("div", "page");
      list.dataset.name = page;
      list.id = uid("settings-page");
      list.setAttribute("role", "tabpanel");
      list.setAttribute("aria-label", page);
      t.setAttribute("aria-controls", list.id);
      list.style.minWidth = `${LABEL_WIDTH + CONTROL_WIDTH + 64}px`;
      this.panel.appendChild(list);
      this.pages.push(list);
    });
    for (const row of ROWS) {
      if (LEFT_TO_THE_BROWSER.includes(row.key)) {
        continue;
      }
      this.pages[row.page].appendChild(this.row(row));
      if (row.key === SECRET_ADDRESSES[SECRET_ADDRESSES.length - 1]) {
        this.addressNote = h("p", "note", NOT_HTTPS);
        this.addressNote.dataset.name = "AddressNote";
        this.addressNote.setAttribute("role", "alert");
        this.addressNote.hidden = true;
        this.pages[row.page].appendChild(this.addressNote);
      }
    }

    this.rebindButton = this.pageButton("rebind", "Rebind…", 1);
    this.rebindButton.addEventListener("click", () => this.openRebind());
    this.resetButton = this.pageButton("reset", "Reset to defaults", 1);
    this.resetButton.addEventListener("click", () => this.resetControls());

    const lookRow = h("div", "row");
    lookRow.dataset.name = "look";
    const lookLabel = h("span", "row-label", "Look");
    lookLabel.id = uid("label");
    this.lookButton = button("Value", "Change…");
    this.lookButton.setAttribute("aria-describedby", lookLabel.id);
    this.lookButton.addEventListener("click", () => this.open_look.emit());
    lookRow.append(lookLabel, this.lookButton);
    this.pages[2].appendChild(lookRow);
    this.buildDisconnect();

    this.hint = h("p", "centred muted", "Q · E or LB · RB: switch pages");
    this.hint.dataset.name = "Hint";
    this.panel.appendChild(this.hint);

    this.backButton = button("Back");
    this.backButton.addEventListener("click", () => this.close());
    this.panel.appendChild(this.backButton);

    this.showPage(Math.max(PAGES.indexOf(this.startPage), 0));
  }

  override freed(): void {
    this.stack?.changed.disconnect(this.onStack);
  }

  /** The Station computer page's Disconnect row, its note and the console. */
  private buildDisconnect(): void {
    const row = h("div", "row");
    row.dataset.name = "disconnect";
    const label = h("span", "row-label", "AgentPod sign-in");
    this.disconnectButton = button("Value", "Disconnect");
    this.disconnectButton.addEventListener("click", () => {
      if (!this.disconnectButton.disabled) {
        this.disconnect_requested.emit();
      }
    });
    row.append(label, this.disconnectButton);
    this.pages[5].appendChild(row);
    this.disconnectNote = h("p", "note");
    this.disconnectNote.dataset.name = "DisconnectNote";
    this.pages[5].appendChild(this.disconnectNote);
    this.consoleHintButton = this.pageButton("console_hint", "Open the AgentPod console", 5);
    this.consoleHintButton.addEventListener("click", () => this.console_requested.emit());
    this.showAccount();
  }

  /**
   * What the Disconnect row shows: offered while a device is `held`,
   * disabled while one is `running`, with the last `message`, and the
   * console where a device was not revoked. Hidden when there is nothing to
   * say.
   */
  showStationAccount(held: boolean, running: boolean, message: string, consoleHint: boolean): void {
    this.account = { held, running, message, console_hint: consoleHint };
    if (this.disconnectButton !== undefined) {
      this.showAccount();
    }
  }

  private showAccount(): void {
    const a = this.account;
    const shownRow = a.held || a.running || a.message !== "";
    (this.disconnectButton.parentElement as HTMLElement).hidden = !shownRow;
    this.disconnectButton.disabled = a.running || !a.held;
    this.disconnectNote.textContent = a.message;
    this.disconnectNote.hidden = a.message === "";
    this.consoleHintButton.hidden = !a.console_hint;
    if (this.backButton !== undefined) {
      this.linkFocus();
    }
  }

  /** One row: its label and its value control. */
  private row(row: Row): HTMLElement {
    const key = row.key;
    const box = h("div", "row");
    box.dataset.name = key;
    const label = h("label", "row-label", row.label);
    label.dataset.name = "Label";
    box.appendChild(label);
    const kind = SettingsScreen.kind(row);
    let control: HTMLInputElement | HTMLSelectElement;
    if (kind === "choice") {
      const o = h("select");
      for (const [text] of row.choices ?? []) {
        o.appendChild(option(text));
      }
      o.addEventListener("change", () => {
        const offset = o.options.length - (row.choices ?? []).length;
        const i = o.selectedIndex - offset;
        if (i >= 0) {
          this.setRow(key, (row.choices ?? [])[i][1]);
        }
      });
      control = o;
    } else if (kind === "toggle") {
      const c = h("input");
      c.type = "checkbox";
      c.setAttribute("role", "switch");
      c.addEventListener("change", () => this.setRow(key, c.checked));
      control = c;
    } else if (kind === "text") {
      // Saved when entered, or when the focus moves on.
      const field = h("input");
      field.type = "text";
      field.spellcheck = false;
      field.autocomplete = "off";
      field.addEventListener("change", () => this.setRow(key, field.value));
      control = field;
    } else {
      const slider = h("input");
      slider.type = "range";
      slider.min = String(SENSITIVITY_MIN);
      slider.max = String(SENSITIVITY_MAX);
      slider.step = String(SENSITIVITY_STEP);
      slider.addEventListener("input", () => this.setRow(key, Number(slider.value)));
      control = slider;
    }
    control.id = uid(`setting-${key}`);
    control.dataset.name = "Value";
    label.htmlFor = control.id;
    this.onGuiInput(control, (e) => this.onRowInput(e, key, control));
    box.appendChild(control);
    this.controls.set(key, control);
    if (kind === "slider") {
      const amount = h("output", "amount");
      amount.dataset.name = "Amount";
      amount.setAttribute("for", control.id);
      box.appendChild(amount);
      this.amounts.set(key, amount);
    }
    this.showValue(key);
    return box;
  }

  /** A button at the foot of a page. */
  private pageButton(name: string, text: string, page: number): HTMLButtonElement {
    const b = button(name, text);
    b.classList.add("page-button");
    this.pages[page].appendChild(b);
    return b;
  }

  static kind(row: Row): string {
    return row.choices !== undefined ? "choice" : String(row.kind);
  }

  static rowDef(key: string): Row | null {
    return ROWS.find((r) => r.key === key) ?? null;
  }

  /** The page names, in order. */
  pageNames(): string[] {
    return this.tabButtons.map((t) => t.name);
  }

  /** The value control of `key`'s row. */
  valueControl(key: string): HTMLInputElement | HTMLSelectElement | undefined {
    return this.controls.get(key);
  }

  /** Sets `key` to `value` as a change in its row would: saved (and so applied by whoever listens) and shown. */
  setRow(key: string, value: unknown): void {
    const row = SettingsScreen.rowDef(key);
    if (row === null) {
      return;
    }
    if (SECRET_ADDRESSES.includes(key)) {
      // Refused, the address typed stays in its field to be corrected, and
      // the one saved stands.
      const address = String(value).trim();
      const refused = address !== "" && !isSecureOrLoopback(address);
      if (this.addressNote !== undefined) {
        this.addressNote.hidden = !refused;
      }
      if (refused) {
        return;
      }
    }
    const old = this.settings.getValue(row.section, key);
    if (SettingsScreen.same(old, value)) {
      this.showValue(key);
      return;
    }
    this.settings.setValue(row.section, key, value);
    this.showValue(key);
  }

  /** Moves `key`'s value one step: the next or previous choice (stopping at either end), a switch flipped, or a sensitivity a quarter up or down. */
  stepRow(key: string, direction: number): void {
    const row = SettingsScreen.rowDef(key);
    if (row === null) {
      return;
    }
    const value = this.settings.getValue(row.section, key);
    switch (SettingsScreen.kind(row)) {
      case "choice": {
        const choices = row.choices ?? [];
        const i = SettingsScreen.choiceIndex(choices, value);
        const next = i >= 0 ? Math.min(Math.max(i + direction, 0), choices.length - 1) : 0;
        this.setRow(key, choices[next][1]);
        break;
      }
      case "toggle":
        this.setRow(key, !value);
        break;
      case "slider": {
        const snapped = Math.round((Number(value) + direction * SENSITIVITY_STEP) / SENSITIVITY_STEP) * SENSITIVITY_STEP;
        this.setRow(key, Math.min(Math.max(snapped, SENSITIVITY_MIN), SENSITIVITY_MAX));
        break;
      }
      default:
        break;
    }
  }

  /** Left and right on a focused row change its value, where the d-pad would otherwise move the focus. */
  private onRowInput(event: InputEvent, key: string, _control: HTMLElement): boolean {
    const row = SettingsScreen.rowDef(key) as Row;
    // In a text field, left and right move through the text.
    if (SettingsScreen.kind(row) === "text") {
      return false;
    }
    // A held direction repeats along a slider or a list, never on a switch.
    const repeat = SettingsScreen.kind(row) !== "toggle";
    for (const [action, direction] of [
      ["ui_left", -1],
      ["ui_right", 1],
    ] as const) {
      if (isActionPressed(event, action, repeat)) {
        this.stepRow(key, direction);
        return true;
      }
    }
    // A switch is flipped by Accept, as a press of its row.
    return false;
  }

  /** Shows `key`'s stored value in its row, without firing the row's change. */
  private showValue(key: string): void {
    const row = SettingsScreen.rowDef(key);
    const control = this.controls.get(key);
    if (row === null || control === undefined) {
      return;
    }
    const value = this.settings.getValue(row.section, key);
    switch (SettingsScreen.kind(row)) {
      case "choice": {
        const o = control as HTMLSelectElement;
        const choices = row.choices ?? [];
        const index = SettingsScreen.choiceIndex(choices, value);
        const placeholder = o.options.length > choices.length;
        // Join as is empty until the first launch's choice is made.
        if (index < 0 && !placeholder) {
          const none = option("Not chosen yet");
          none.disabled = true;
          o.insertBefore(none, o.firstChild);
        } else if (index >= 0 && placeholder) {
          o.remove(0);
        }
        o.selectedIndex = index < 0 ? 0 : index;
        break;
      }
      case "toggle":
        (control as HTMLInputElement).checked = Boolean(value);
        break;
      case "slider":
        (control as HTMLInputElement).value = String(value);
        control.style.setProperty("--fill", `${((Number(value) - SENSITIVITY_MIN) / (SENSITIVITY_MAX - SENSITIVITY_MIN)) * 100}%`);
        (this.amounts.get(key) as HTMLElement).textContent = SettingsScreen.amountText(Number(value));
        control.setAttribute("aria-valuetext", SettingsScreen.amountText(Number(value)));
        break;
      case "text": {
        const field = control as HTMLInputElement;
        if (field.value !== String(value)) {
          field.value = String(value);
        }
        break;
      }
      default:
        break;
    }
  }

  /** A sensitivity as the row shows it: "1×", "1.25×", "0.5×". */
  static amountText(value: number): string {
    let text = value.toFixed(2);
    text = text.replace(/0+$/, "").replace(/\.$/, "");
    return text + "×";
  }

  static choiceIndex(choices: [string, unknown][], value: unknown): number {
    return choices.findIndex((c) => SettingsScreen.same(c[1], value));
  }

  /** Equal, with numbers compared as numbers (a saved 1 and 1.0 are the same text size). */
  static same(a: unknown, b: unknown): boolean {
    if (typeof a === "number" && typeof b === "number") {
      return Math.abs(a - b) < 1e-5;
    }
    return typeof a === typeof b && a === b;
  }

  // ---- Pages ----

  /**
   * The page names at the skin's size, unless in the narrow layout they
   * would be wider than the window leaves them; then at NARROW_TAB_SIZE.
   * Where even that is too wide, the bar scrolls (CSS), each name still
   * whole and the page shown kept in view.
   */
  private fitTabs(): void {
    this.tabs.style.fontSize = "";
    if (this.width <= 0) {
      return;
    }
    const room = this.width - TAB_ROOM;
    if (this.narrow && this.tabs.scrollWidth > room && this.ui !== null) {
      this.tabs.style.fontSize = `${this.ui.fontSize(NARROW_TAB_SIZE)}px`;
    }
    this.tabButtons[this.currentTab]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  /** Shows page `index`, links its rows for the d-pad and focuses its first. */
  showPage(index: number): void {
    this.currentTab = index;
    this.pages.forEach((p, i) => {
      p.hidden = i !== index;
    });
    this.tabButtons.forEach((t, i) => {
      t.setAttribute("aria-selected", String(i === index));
      t.classList.toggle("selected", i === index);
    });
    this.tabButtons[index]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    this.linkFocus();
    const first = this.pageFocusables();
    if (first.length > 0 && shown(first[0])) {
      grabFocus(first[0]);
    }
  }

  /** Steps to the next (1) or previous (-1) page, wrapping round. */
  pageStep(direction: number): void {
    this.showPage((((this.currentTab + direction) % this.pages.length) + this.pages.length) % this.pages.length);
  }

  /** Q and E, or LB and RB, switch pages while this screen is on top. */
  override unhandledInput(event: InputEvent): boolean {
    if ((this.stack !== null && this.stack.top() !== this) || !isPressed(event) || isEcho(event)) {
      return false;
    }
    let direction = 0;
    if (event.type === "key") {
      const code = event.physical !== 0 ? event.physical : event.keycode;
      direction = code === KEY.Q ? -1 : code === KEY.E ? 1 : 0;
    } else if (event.type === "joy_button") {
      direction = event.button === JOY.LB ? -1 : event.button === JOY.RB ? 1 : 0;
    }
    if (direction !== 0) {
      this.pageStep(direction);
      return true;
    }
    return false;
  }

  /** The page's focusable controls in order, and Back. */
  pageFocusables(): HTMLElement[] {
    const list: HTMLElement[] = [];
    for (const child of this.pages[this.currentTab].children) {
      const c = child as HTMLElement;
      if (c.hidden) {
        continue;
      }
      if (c instanceof HTMLButtonElement) {
        list.push(c);
      } else {
        const value = c.querySelector<HTMLElement>("[data-name='Value'], button[name='Value']");
        if (value !== null && !value.hidden) {
          list.push(value);
        }
      }
    }
    list.push(this.backButton);
    return list;
  }

  /** Up and down run through the page's rows and Back, wrapping at either end; left and right stay on a row. */
  private linkFocus(): void {
    this.linkColumn(this.pageFocusables());
  }

  // ---- Controls page ----

  /** Pushes the rebinding screen. */
  openRebind(): void {
    if (this.stack === null) {
      return;
    }
    const r = new RebindScreen();
    r.settings = this.settings;
    this.stack.push(r);
  }

  /** Puts the Controls page back as it was at first launch: the project's input map, both sensitivities and invert look Y. */
  resetControls(): void {
    RebindScreen.reset(this.settings);
    for (const row of ROWS) {
      if (row.section === "controls") {
        this.setRow(row.key, (DEFAULTS.controls as Dict)[row.key]);
      }
    }
  }

  /** Closes the screen from its own Back button. */
  private close(): void {
    if (this.stack !== null && this.stack.top() === this) {
      this.stack.pop();
    }
  }

  override restyle(): void {
    const ui = this.ui as UiTheme;
    this.title.textContent = ui.case("Settings");
    this.title.style.fontSize = `${ui.displaySize(28)}px`;
    this.fitTabs();
    this.backButton.textContent = ui.case("Back");
    this.rebindButton.textContent = ui.case("Rebind") + "…";
    this.resetButton.textContent = ui.case("Reset to defaults");
    this.lookButton.textContent = ui.case("Change") + "…";
  }

  override resized(width: number): void {
    super.resized(width);
    if (this.ui !== null && this.built) {
      this.fitTabs();
    }
  }
}
