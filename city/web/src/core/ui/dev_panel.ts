// Follows city/godot/core/ui/dev_panel.gd.
//
// The developer panel: the developer controls (speed, pause and step, the
// viewer menu, open all, roofs, camera presets, the style list), behind F3
// and shown only when developer tools are on. Its skin is fixed (a dark
// translucent panel in a monospace face) and does not follow the style's
// `ui` block, so it never reads as part of the game in any style. It keeps
// its own focus: it is not a screen of the stack, and a menu open under it
// does not take the focus back from it.

import { Signal, option } from "./screen";

export const SPEEDS = [1, 2, 4, 8];

export class DevPanel {
  readonly style_requested = new Signal<[string]>();
  readonly viewer_requested = new Signal<[string]>();
  readonly pause_toggled = new Signal<[boolean]>();
  readonly step_requested = new Signal<[]>();
  readonly speed_changed = new Signal<[number]>();
  readonly open_all_toggled = new Signal<[boolean]>();
  /** Whether roofs now stay on (true) or lift off (false). */
  readonly roofs_toggled = new Signal<[boolean]>();
  readonly camera_requested = new Signal<[string]>();
  /** A short notice for the player; main forwards it to `PlayHud.notify`. */
  readonly note = new Signal<[string]>();

  /**
   * Whether developer tools are on, from the settings or `dev`. `toggle()`
   * shows or hides the panel, but only while this is true; the panel
   * starts hidden either way.
   */
  enabled = false;
  styleDirs: string[] = [];
  /** The style shown now, as an index into styleDirs. */
  styleIndex = 0;
  viewerIds: string[] = [];
  openAll = false;
  /** Roofs stay on when buildings open (C). */
  roofsOn = false;
  paused = false;
  speed = 1;

  readonly root: HTMLElement;
  /** The status line: tick, time, style, viewer and speed. */
  readonly status: HTMLElement;
  private readonly viewerMenu: HTMLSelectElement;
  private readonly styleMenu: HTMLSelectElement;
  private readonly openAllButton: HTMLInputElement;
  private readonly roofsButton: HTMLInputElement;

  constructor(parent: HTMLElement | null = null) {
    this.root = document.createElement("section");
    this.root.className = "dev-panel";
    this.root.setAttribute("aria-label", "Developer panel");
    this.root.dataset.ownFocus = "true";
    this.root.hidden = true;
    parent?.appendChild(this.root);

    this.status = document.createElement("div");
    this.status.className = "dev-status";
    this.root.appendChild(this.status);

    const transport = document.createElement("div");
    transport.className = "dev-row";
    const named: [string, string, () => void][] = [
      ["⏯", "Pause or resume", () => this.togglePause()],
      ["⏭", "Step one tick", () => this.requestStep()],
      ["−", "Slower", () => this.changeSpeed(-1)],
      ["+", "Faster", () => this.changeSpeed(1)],
    ];
    for (const [text, label, fn] of named) {
      transport.appendChild(this.button(text, fn, label));
    }
    this.root.appendChild(transport);

    this.viewerMenu = document.createElement("select");
    this.viewerMenu.setAttribute("aria-label", "Viewer");
    this.viewerMenu.addEventListener("change", () => this.viewer_requested.emit(this.viewerIds[this.viewerMenu.selectedIndex]));
    this.root.appendChild(this.viewerMenu);

    this.openAllButton = this.check("Open all", (on) => this.setOpenAll(on));
    this.roofsButton = this.check("Roofs", (on) => this.setRoofs(on));

    const cameras = document.createElement("div");
    cameras.className = "dev-row";
    for (const [text, preset] of [
      ["Top-down", "topdown"],
      ["Diagonal", "diagonal"],
      ["Street", "street"],
    ]) {
      cameras.appendChild(this.button(text, () => this.requestCamera(preset)));
    }
    this.root.appendChild(cameras);

    this.styleMenu = document.createElement("select");
    this.styleMenu.setAttribute("aria-label", "Style");
    this.styleMenu.addEventListener("change", () => this.requestStyle(this.styleMenu.selectedIndex));
    this.root.appendChild(this.styleMenu);
  }

  private button(text: string, fn: () => void, label = ""): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    if (label !== "") {
      b.setAttribute("aria-label", label);
    }
    b.addEventListener("click", fn);
    return b;
  }

  private check(text: string, fn: (on: boolean) => void): HTMLInputElement {
    const label = document.createElement("label");
    label.className = "dev-check";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.setAttribute("role", "switch");
    box.addEventListener("change", () => fn(box.checked));
    label.append(text, box);
    this.root.appendChild(label);
    return box;
  }

  /** Whether the panel shows. */
  get visible(): boolean {
    return !this.root.hidden;
  }

  set visible(on: boolean) {
    this.root.hidden = !on;
  }

  /** `styles` is [{dir, name}]; `viewers` the viewer IDs to offer. */
  setup(styles: { dir: string; name: string }[], viewers: string[]): void {
    this.styleDirs = styles.map((s) => s.dir);
    this.viewerIds = [...viewers];
    this.viewerMenu.replaceChildren(...this.viewerIds.map((v) => option(v, v)));
    this.styleMenu.replaceChildren(...styles.map((s) => option(s.name, s.dir)));
  }

  setStatus(tick: number, minutes: number, viewer: string, style: string): void {
    const clock = minutes < 0 ? "" : ` · ${String(Math.trunc(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    this.status.textContent = `tick ${tick}${clock} · ${style} · ${viewer} · ${this.speed}x${this.paused ? " · paused" : ""}`;
  }

  /** Shows or hides the panel; does nothing while `enabled` is false. */
  toggle(): void {
    if (this.enabled) {
      this.visible = !this.visible;
    }
  }

  /** Whether the panel's keyboard shortcuts should act: only while developer tools are on. */
  shortcutsActive(): boolean {
    return this.enabled;
  }

  // ---- Intents (from the input router) ----

  toggleOpenAll(): void {
    this.setOpenAll(!this.openAll);
  }

  private setOpenAll(on: boolean): void {
    this.openAll = on;
    this.openAllButton.checked = on;
    this.open_all_toggled.emit(this.openAll);
  }

  toggleRoofs(): void {
    this.setRoofs(!this.roofsOn);
  }

  private setRoofs(on: boolean): void {
    this.roofsOn = on;
    this.roofsButton.checked = on;
    this.note.emit(this.roofsOn ? "Roofs stay on: buildings open by their near walls (C to lift them)." : "Roofs lift off the building you are in (C to keep them on).");
    this.roofs_toggled.emit(this.roofsOn);
  }

  requestCamera(preset: string): void {
    this.camera_requested.emit(preset);
  }

  togglePause(): void {
    this.paused = !this.paused;
    this.pause_toggled.emit(this.paused);
  }

  requestStep(): void {
    this.step_requested.emit();
  }

  changeSpeed(direction: number): void {
    const k = Math.min(Math.max(SPEEDS.indexOf(this.speed) + direction, 0), SPEEDS.length - 1);
    if (SPEEDS[k] !== this.speed) {
      this.speed = SPEEDS[k];
      this.speed_changed.emit(this.speed);
    }
  }

  /** The style with 1-based `index`, if there is one. */
  pickStyle(index: number): void {
    if (index >= 1 && index <= this.styleDirs.length) {
      this.requestStyle(index - 1);
    }
  }

  /** The next (1) or previous (-1) style, wrapping round. */
  stepStyle(direction: number): void {
    if (this.styleDirs.length > 0) {
      this.requestStyle(posmod(this.styleIndex + direction, this.styleDirs.length));
    }
  }

  /** Notes the style now shown, so stepping starts from it. */
  showStyle(dir: string): void {
    this.styleIndex = Math.max(0, this.styleDirs.indexOf(dir));
    if (this.styleIndex < this.styleMenu.options.length) {
      this.styleMenu.selectedIndex = this.styleIndex;
    }
  }

  private requestStyle(k: number): void {
    this.styleIndex = k;
    this.style_requested.emit(this.styleDirs[k]);
  }

  /** Notes the viewer now shown, so cycling starts from it. */
  showViewer(viewer: string): void {
    if (this.viewerIds.includes(viewer)) {
      this.viewerMenu.selectedIndex = this.viewerIds.indexOf(viewer);
    }
  }

  /** The next (1) or previous (-1) viewer, wrapping round. */
  stepViewer(direction: number): void {
    if (this.viewerIds.length === 0) {
      return;
    }
    const k = posmod(this.viewerMenu.selectedIndex + direction, this.viewerIds.length);
    this.viewerMenu.selectedIndex = k;
    this.viewer_requested.emit(this.viewerIds[k]);
  }
}

function posmod(a: number, n: number): number {
  return ((a % n) + n) % n;
}
