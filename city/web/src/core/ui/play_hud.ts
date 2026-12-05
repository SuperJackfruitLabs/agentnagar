// Follows city/godot/core/ui/play_hud.gd, as far as this phase goes.
//
// The quiet in-play HUD, as HTML over the canvas: the clock and weather
// (top right), the always-visible fixture notice (bottom left), short
// notices, and an error panel. Every part of it lets clicks through to the
// world. Each chip is anchored to its corner and grows away from it,
// inward, as its text grows.
//
// The context prompt, the crosshair and the input hints come with the
// player and the controls, in later phases. A notice here stays until it
// is dismissed where Godot's fades after four seconds: this phase uses
// them only to say which launch options it does not act on yet, which a
// reader must have time to read.

import type { Dict } from "../gd";

export const BANNER = "Fixture data — not real agent state";

/** The neutral skin's values this HUD reads (UiTheme.DEFAULT). */
const DEFAULT = { text_size: 20, panel: "#F7F8FB", ink: "#1F2433" };

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export class PlayHud {
  readonly root: HTMLElement;
  /** Always shown, even over the error panel or with controls hidden. */
  readonly fixture: HTMLElement;
  readonly clock: HTMLElement;
  readonly weatherIcon: HTMLImageElement;
  readonly errorLabel: HTMLElement;
  private readonly clockChip: HTMLElement;
  private readonly noticesBox: HTMLElement;
  private controls = true;
  private minutes = -1;
  /** Where the weather glyphs are served (core/ui/glyphs in the Godot project). */
  glyphsUrl = "glyphs";

  constructor(parent: HTMLElement) {
    const doc = parent.ownerDocument;
    this.root = doc.createElement("div");
    this.root.className = "hud";
    this.root.setAttribute("aria-live", "polite");
    parent.appendChild(this.root);

    this.fixture = doc.createElement("div");
    this.fixture.className = "hud-chip hud-fixture";
    this.fixture.textContent = BANNER;
    this.root.appendChild(this.fixture);

    this.clockChip = doc.createElement("div");
    this.clockChip.className = "hud-chip hud-clock";
    this.clockChip.hidden = true;
    this.weatherIcon = doc.createElement("img");
    this.weatherIcon.alt = "";
    this.weatherIcon.width = 20;
    this.weatherIcon.height = 20;
    this.clock = doc.createElement("span");
    this.clockChip.append(this.weatherIcon, this.clock);
    this.root.appendChild(this.clockChip);

    this.noticesBox = doc.createElement("div");
    this.noticesBox.className = "hud-notices";
    this.root.appendChild(this.noticesBox);

    this.errorLabel = doc.createElement("div");
    this.errorLabel.className = "hud-error";
    this.errorLabel.setAttribute("role", "alert");
    this.errorLabel.hidden = true;
    this.root.appendChild(this.errorLabel);
  }

  /**
   * Takes the skin of a style's `ui` block: a chip is the panel colour at
   * 85% alpha, its text the ink, in the body font at the text size.
   */
  restyle(ui: Dict | null, fontFamily: string | null): void {
    const colours: Dict = ui?.colours ?? {};
    const [r, g, b] = hexToRgb(String(colours.panel ?? DEFAULT.panel));
    const style = this.root.style;
    style.setProperty("--hud-panel", `rgba(${r}, ${g}, ${b}, 0.85)`);
    style.setProperty("--hud-ink", String(colours.ink ?? DEFAULT.ink));
    style.setProperty("--hud-size", `${Math.round(Number(ui?.text_size ?? DEFAULT.text_size))}px`);
    style.setProperty("--hud-font", fontFamily !== null ? `"${fontFamily}", system-ui, sans-serif` : "system-ui, sans-serif");
  }

  /**
   * The day's clock, and a sun, moon or rain icon: rain when `rain > 0.05`,
   * else a sun from 06:30 to 18:30, else a moon. Hidden when `minutes < 0`.
   */
  setClock(minutes: number, rain: number): void {
    this.minutes = minutes;
    if (minutes < 0) {
      this.clockChip.hidden = true;
      return;
    }
    this.clockChip.hidden = !this.controls;
    const text = `${String(Math.trunc(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    if (this.clock.textContent !== text) {
      this.clock.textContent = text;
    }
    const kind = PlayHud.weatherKind(minutes, rain);
    if (this.weatherIcon.dataset.kind !== kind) {
      this.weatherIcon.dataset.kind = kind;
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

  /** A short notice; it stays until it is dismissed (see the file's comment). */
  notify(text: string): void {
    const doc = this.root.ownerDocument;
    const n = doc.createElement("div");
    n.className = "hud-chip hud-notice";
    const body = doc.createElement("span");
    body.textContent = text;
    const close = doc.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", "Dismiss");
    close.addEventListener("click", () => n.remove());
    n.append(body, close);
    this.noticesBox.appendChild(n);
  }

  /**
   * Shows the error panel, and logs it too, so a run nobody watches still
   * reports why it did not boot.
   */
  showError(text: string): void {
    this.errorLabel.textContent = text;
    this.errorLabel.hidden = false;
    console.error("city: " + text.replaceAll("\n", " "));
  }

  /** Hides everything but the fixture notice (for `no-hud` captures). */
  showControls(on: boolean): void {
    this.controls = on;
    this.clockChip.hidden = !on || this.minutes < 0;
    this.noticesBox.hidden = !on;
    if (!on) {
      this.errorLabel.hidden = true;
    }
  }
}
