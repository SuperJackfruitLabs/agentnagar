// Follows city/godot/core/ui/play_hud.gd.
//
// The quiet in-play HUD, as HTML over the canvas: a context prompt, a
// crosshair, the clock and weather, short fading notices, input hints, the
// always-visible fixture notice, and an error panel. Pushed as the stack's
// bottom screen while the player is walking around; hidden on the title,
// all but its error panel, which shows over every screen. Unlike a menu
// screen, it lets the world keep receiving input underneath it, and it
// never takes a click meant for the world: every part of it lets the
// pointer through except a notice's own button, which the mouse presses
// but the focus never reaches (see `focusFirst`). Each chip is anchored to
// its corner or edge and grows away from it, inward, as its text grows.

import type { InputGlyphs } from "./input_glyphs";
import { Screen } from "./screen";

/** How long an unattended notice stays up before it goes. */
export const NOTICE_S = 4.0;
/** How long the input hints stay up before they fade from disuse. */
export const HINTS_S = 10.0;
export const BANNER = "Fixture data — not real agent state";

/** A notice on screen, with how long it has been up. */
export interface Notice {
  element: HTMLElement;
  text: string;
  hasButton: boolean;
  elapsed: number;
}

export class PlayHud extends Screen {
  /** Labels input actions for the current device (keyboard/mouse or pad). Set by main before `build()` runs. */
  glyphs: InputGlyphs | null = null;
  /** Where the weather glyphs are served (core/ui/glyphs in the Godot project). */
  glyphsUrl = "glyphs";

  /** Always shown, even over the error panel or with controls hidden. */
  fixture!: HTMLElement;
  private fixtureChip!: HTMLElement;
  /** The context prompt: what the act button does now, and the "more" hint when the target has other verbs. */
  prompt!: HTMLElement;
  promptLabel!: HTMLElement;
  private promptIcon!: HTMLImageElement;
  private promptKey!: HTMLElement;
  /** The "more" hint: the cycling button's glyph or key, then "more". */
  promptMore!: HTMLElement;
  private moreIcon!: HTMLImageElement;
  private moreKey!: HTMLElement;
  /** First person only. */
  crosshair!: HTMLElement;
  clock!: HTMLElement;
  weatherIcon!: HTMLImageElement;
  clockChip!: HTMLElement;
  /** Bottom to top on screen; oldest first. At most two are kept. */
  notices: Notice[] = [];
  notesBox!: HTMLElement;
  hints!: HTMLElement;
  hintsChip!: HTMLElement;
  /** Seconds of play since the hints were last shown in full. */
  private hintsElapsed = 0.0;
  /** Over every screen, the title included, while the rest of the HUD hides. */
  errorLabel!: HTMLElement;
  /** "Visitor · walking" or "Observer · …", for the game menu's header. */
  statusText = "";
  /** Whether the HUD shows (not on the title); its error panel shows either way. */
  private shownHud = true;
  /** Whether the controls show (`no-hud` hides all but the fixture notice). */
  private controls = true;
  private clockOn = false;
  private promptOn = false;
  private crosshairOn = false;

  constructor() {
    super();
    this.root.classList.add("hud");
  }

  override build(): void {
    this.buildFixture();
    this.buildPrompt();
    this.buildCrosshair();
    this.buildClock();
    this.buildNotices();
    this.buildHints();
    this.buildError();
    this.glyphs?.device_changed.connect(() => this.showHints());
  }

  override restyle(): void {
    this.updateHintsText();
    this.placeHints();
  }

  /** The play HUD lets the world keep moving underneath it; it is not a blocking menu. */
  override wantsWorldInput(): boolean {
    return true;
  }

  /**
   * The HUD never holds the focus: with a control of its own focused, the
   * act button (Space or A) would press that control rather than reach the
   * world. A notice's button is for the mouse.
   */
  override focusFirst(): void {}

  override process(delta: number): void {
    this.tick(delta);
    // The fixture notice's height follows its text and the window: the
    // hints stay clear of it in the narrow layout.
    if (this.narrow) {
      this.placeHints();
    }
  }

  /** Advances every notice's fade timer and the hints' idle timer. */
  tick(delta: number): void {
    for (const n of [...this.notices]) {
      if (n.hasButton) {
        continue;
      }
      n.elapsed += delta;
      if (n.elapsed >= NOTICE_S) {
        this.closeNotice(n);
      }
    }
    if (this.hints !== undefined && this.hints.dataset.faded !== "true") {
      this.hintsElapsed += delta;
      if (this.hintsElapsed >= HINTS_S) {
        this.hints.dataset.faded = "true";
      }
    }
  }

  private chip(extra: string): HTMLElement {
    const c = document.createElement("div");
    c.className = `hud-chip ${extra}`;
    return c;
  }

  // ---- Fixture notice ----

  private buildFixture(): void {
    this.fixtureChip = this.chip("hud-fixture");
    this.fixture = document.createElement("span");
    this.fixture.textContent = BANNER;
    this.fixtureChip.appendChild(this.fixture);
    this.root.appendChild(this.fixtureChip);
  }

  // ---- Context prompt ----

  private buildPrompt(): void {
    this.prompt = this.chip("hud-prompt");
    this.prompt.hidden = true;
    const row = document.createElement("div");
    row.className = "hud-row";
    this.promptIcon = this.glyph();
    this.promptKey = this.keycap();
    this.promptLabel = document.createElement("span");
    this.promptMore = document.createElement("span");
    this.promptMore.className = "hud-row";
    this.promptMore.hidden = true;
    const dot = document.createElement("span");
    dot.textContent = " · ";
    this.moreIcon = this.glyph();
    this.moreKey = this.keycap();
    const more = document.createElement("span");
    more.textContent = "more";
    this.promptMore.append(dot, this.moreIcon, this.moreKey, more);
    row.append(this.promptIcon, this.promptKey, this.promptLabel, this.promptMore);
    this.prompt.appendChild(row);
    this.root.appendChild(this.prompt);
  }

  private glyph(): HTMLImageElement {
    const img = document.createElement("img");
    img.className = "hud-glyph";
    img.width = 24;
    img.height = 24;
    img.hidden = true;
    return img;
  }

  private keycap(): HTMLElement {
    const k = document.createElement("span");
    k.className = "hud-key";
    k.hidden = true;
    return k;
  }

  /**
   * An empty `text` hides the prompt. With no `action` it only says what is
   * happening ("Waiting — tram in 12 s"), with no button to press. With
   * `more`, the target has other verbs, and the hint says which button
   * shows the next (`interact_alt`: E, or Y on a controller).
   */
  setPrompt(action: string, text: string, more = false): void {
    this.promptLabel.textContent = text;
    this.promptOn = text !== "";
    this.prompt.hidden = !this.promptOn || !this.controls || !this.shownHud;
    this.promptMore.hidden = !(more && text !== "" && action !== "");
    if (text === "") {
      return;
    }
    this.showGlyph(action, this.promptIcon, this.promptKey);
    if (!this.promptMore.hidden) {
      this.showGlyph("interact_alt", this.moreIcon, this.moreKey);
    }
  }

  /** Shows `action`'s controller glyph, or its key's name on the keyboard; neither for no action. */
  private showGlyph(action: string, icon: HTMLImageElement, key: HTMLElement): void {
    if (action === "") {
      icon.hidden = true;
      key.hidden = true;
      return;
    }
    const src = this.glyphs?.icon(action) ?? null;
    if (src !== null) {
      icon.src = src;
      icon.alt = this.glyphs?.label(action) ?? "";
      icon.hidden = false;
      key.hidden = true;
    } else {
      key.textContent = this.glyphs?.label(action) ?? "";
      key.hidden = false;
      icon.hidden = true;
    }
  }

  // ---- Crosshair ----

  private buildCrosshair(): void {
    this.crosshair = document.createElement("div");
    this.crosshair.className = "hud-crosshair";
    this.crosshair.textContent = "+";
    this.crosshair.setAttribute("aria-hidden", "true");
    this.crosshair.hidden = true;
    this.root.appendChild(this.crosshair);
  }

  showCrosshair(on: boolean): void {
    this.crosshairOn = on;
    this.crosshair.hidden = !on || !this.controls || !this.shownHud;
  }

  // ---- Clock and weather ----

  private buildClock(): void {
    this.clockChip = this.chip("hud-clock");
    this.clockChip.hidden = true;
    this.weatherIcon = document.createElement("img");
    this.weatherIcon.alt = "";
    this.weatherIcon.width = 20;
    this.weatherIcon.height = 20;
    this.clock = document.createElement("span");
    this.clockChip.append(this.weatherIcon, this.clock);
    this.root.appendChild(this.clockChip);
  }

  /**
   * The day's clock, and a sun, moon or rain icon: rain when `rain > 0.05`,
   * else a sun from 06:30 to 18:30, else a moon. Hidden when `minutes < 0`.
   */
  setClock(minutes: number, rain: number): void {
    if (minutes < 0) {
      this.clockOn = false;
      this.clockChip.hidden = true;
      return;
    }
    this.clockOn = true;
    this.clockChip.hidden = !this.controls || !this.shownHud;
    const text = `${String(Math.trunc(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    if (this.clock.textContent !== text) {
      this.clock.textContent = text;
    }
    const kind = PlayHud.weatherKind(minutes, rain);
    if (this.weatherIcon.dataset.kind !== kind) {
      this.weatherIcon.dataset.kind = kind;
      this.weatherIcon.alt = kind;
      this.weatherIcon.src = `${this.glyphsUrl}/${kind}.svg`;
    }
  }

  static weatherKind(minutes: number, rain: number): string {
    if (rain > 0.05) {
      return "rain";
    }
    const dayStart = 6 * 60 + 30;
    const dayEnd = 18 * 60 + 30;
    return minutes >= dayStart && minutes <= dayEnd ? "sun" : "moon";
  }

  // ---- Notices ----

  private buildNotices(): void {
    this.notesBox = document.createElement("div");
    this.notesBox.className = "hud-notices";
    this.notesBox.setAttribute("role", "status");
    this.notesBox.setAttribute("aria-live", "polite");
    this.root.appendChild(this.notesBox);
  }

  /**
   * Adds a notice at the top centre. At most two show at once; a third
   * drops the oldest. One with a `button` stays until it is pressed or
   * `dismissNotices()` is called; one without goes after `NOTICE_S`
   * seconds.
   */
  notify(text: string, button = "", action: (() => void) | null = null): void {
    const element = this.chip("hud-notice");
    const label = document.createElement("span");
    label.textContent = text;
    element.appendChild(label);
    const n: Notice = { element, text, hasButton: button !== "", elapsed: 0 };
    if (button !== "") {
      const b = document.createElement("button");
      b.type = "button";
      b.name = "Action";
      b.textContent = button;
      // Clicked, never focused: see focusFirst.
      b.tabIndex = -1;
      b.addEventListener("click", () => {
        action?.();
        this.closeNotice(n);
      });
      element.appendChild(b);
    }
    this.notices.push(n);
    this.notesBox.appendChild(element);
    if (this.notices.length > 2) {
      this.closeNotice(this.notices[0]);
    }
  }

  private closeNotice(n: Notice): void {
    const i = this.notices.indexOf(n);
    if (i >= 0) {
      this.notices.splice(i, 1);
    }
    n.element.remove();
  }

  /** Closes every notice now shown, whether it has a button or not. */
  dismissNotices(): void {
    for (const n of [...this.notices]) {
      this.closeNotice(n);
    }
  }

  // ---- Hints ----

  private buildHints(): void {
    this.hintsChip = this.chip("hud-hints");
    this.hints = document.createElement("span");
    this.hintsChip.appendChild(this.hints);
    this.root.appendChild(this.hintsChip);
    this.updateHintsText();
  }

  /**
   * The hints sit at the bottom right, level with the fixture notice; in
   * the narrow layout they stack above it, since side by side the two can
   * meet.
   */
  private placeHints(): void {
    if (this.hintsChip === undefined) {
      return;
    }
    let bottom = 12.0;
    if (this.narrow) {
      bottom += this.fixtureChip.getBoundingClientRect().height + 8.0;
    }
    this.hintsChip.style.bottom = `${bottom}px`;
  }

  private updateHintsText(): void {
    if (this.hints === undefined || this.glyphs === null) {
      return;
    }
    this.hints.textContent = `${this.glyphs.label("menu")} Menu · ${this.glyphs.label("map")} Map`;
  }

  /** Brings the hints back in full and resets their idle timer; also when the device changes. */
  showHints(): void {
    this.hintsElapsed = 0.0;
    if (this.hints !== undefined) {
      this.hints.dataset.faded = "false";
    }
    this.updateHintsText();
  }

  // ---- Errors ----

  private buildError(): void {
    this.errorLabel = document.createElement("div");
    this.errorLabel.className = "hud-error";
    this.errorLabel.setAttribute("role", "alert");
    this.errorLabel.hidden = true;
    this.root.appendChild(this.errorLabel);
  }

  /** Shows the error panel, and logs it too, so a run nobody watches still reports why it did not boot. */
  showError(text: string): void {
    this.errorLabel.textContent = text;
    this.errorLabel.hidden = !this.controls;
    this.errorLabel.dataset.shown = "true";
    console.error("city: " + text.replaceAll("\n", " "));
  }

  /** Whether the error panel is up. */
  errorShown(): boolean {
    return this.errorLabel.dataset.shown === "true" && !this.errorLabel.hidden;
  }

  // ---- Player status (for the game menu's header) ----

  setPlayer(state: string, observer: boolean): void {
    this.statusText = `${observer ? "Observer" : "Visitor"} · ${state}`;
  }

  // ---- Shown or not ----

  /** The HUD on the title is hidden, all but its error panel (Godot's `visible`). */
  setVisible(on: boolean): void {
    this.shownHud = on;
    this.refreshShown();
  }

  isVisible(): boolean {
    return this.shownHud;
  }

  /** Hides everything but `fixture` (for `no-hud` captures). */
  showControls(on: boolean): void {
    this.controls = on;
    this.refreshShown();
    this.errorLabel.hidden = !on || this.errorLabel.dataset.shown !== "true";
  }

  private refreshShown(): void {
    const on = this.controls && this.shownHud;
    this.fixtureChip.hidden = !this.shownHud;
    this.prompt.hidden = !on || !this.promptOn;
    this.crosshair.hidden = !on || !this.crosshairOn;
    this.clockChip.hidden = !on || !this.clockOn;
    this.notesBox.hidden = !on;
    this.hintsChip.hidden = !on;
  }
}
