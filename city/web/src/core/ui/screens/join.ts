// Follows city/godot/core/ui/screens/join.gd.
//
// The Join screen, opened by Explore on a first launch. It asks how to
// enter (Visitor, a registered player who takes a place like anyone else;
// Observer, an anonymous one who takes no seat; or Just watch, with no
// player at all), then, unless watching, for a look: one of eight outfits
// and four hair styles, shown on a figure turning in a small view of its
// own. Start says how and in what look with `done`. Opened from Settings
// with `lookOnly`, it asks for the look alone and keeps how you enter.
//
// The figure is the style's own person, made as Godot's
// `StylePack.preview_figure` makes it (`previewFigure` below, until the
// style packs carry it), lit in a scene of its own and drawn by a small
// renderer of its own into the preview's canvas.

import { AmbientLight, CustomToneMapping, DirectionalLight, Euler, MathUtils, PerspectiveCamera, SRGBColorSpace, Scene, Vector3, WebGLRenderer } from "three";
import type { AnimationAction, AnimationMixer, Object3D } from "three";
import type { InputEvent } from "../../input_router";
import { isActionPressed } from "../../input_router";
import type { Dict } from "../../gd";
import type { StylePack } from "../../../styles/style_pack";
import { Screen, Signal, button, grabFocus, h, shown } from "../screen";
import type { UiTheme } from "../ui_theme";

/** The ways in, in order: the button's text, what `done` carries, and a line saying what it means. */
export const WAYS: [string, string, string][] = [
  ["Visitor", "registered", "Take a place in the city, like anyone else."],
  ["Observer", "observer", "Walk about unseen. You take no seat."],
  ["Just watch", "none", "No player: the camera is yours."],
];
/** Player.OUTFITS and Player.HAIRS. */
export const OUTFITS = 8;
export const HAIRS = 4;
/** How fast the figure turns. */
export const TURN_RAD_S = 0.5;
/** The preview's size, in pixels. */
export const PREVIEW_SIZE = { x: 220, y: 280 };
export const VALUE_WIDTH = 160.0;
/** The id the figure is made under (StylePack.PREVIEW_ID). */
export const PREVIEW_ID = "person:preview";

/** A pack's person, as the pack keeps its clips (pack_3d.ts's Person). */
interface PackInternals {
  people?: Map<string, { player: { mixer: AnimationMixer; actions: Map<string, AnimationAction> } | null }>;
  trim(node: Object3D): void;
  styleNode(node: Object3D): void;
  forget(id: string): void;
}

/**
 * The Join screen's figure: a person in outfit `outfit` (0-7) and hair
 * `hair` (0-3), made by `makeOccupant` and finished as the crowd is, but
 * kept out of what the pack records about who is shown; with its clips.
 * Null when the pack makes no figure it can show.
 */
export function previewFigure(pack: StylePack, outfit: number, hair: number): { node: Object3D; mixer: AnimationMixer | null; actions: Map<string, AnimationAction> } | null {
  let node: Object3D;
  try {
    node = pack.makeOccupant({ id: PREVIEW_ID, kind: { type: "Human", tier: "Registered" }, appearance: { palette: String(outfit), hair: String(hair) } });
  } catch {
    return null;
  }
  const inner = pack as unknown as PackInternals;
  const player = inner.people?.get(PREVIEW_ID)?.player ?? null;
  inner.forget(PREVIEW_ID);
  if (node.children.length === 0) {
    return null;
  }
  inner.trim(node);
  inner.styleNode(node);
  return { node, mixer: player?.mixer ?? null, actions: player?.actions ?? new Map() };
}

export class JoinScreen extends Screen {
  readonly done = new Signal<[string, string]>();
  /** Only the look, as from Settings: the question is skipped and `done` carries `joinAs` as it is. */
  lookOnly = false;
  /** How you enter: "registered", "observer" or "none". */
  joinAs = "registered";
  outfit = 0;
  hair = 0;
  /** The style shown now, which makes the figure. */
  pack: StylePack | null = null;
  /** 1 while asking how to enter, 2 while choosing the look. */
  step = 1;
  title!: HTMLElement;
  choiceBox!: HTMLElement;
  /** The three ways in, as buttons, named as `WAYS` gives them. */
  choices: HTMLButtonElement[] = [];
  lookBox!: HTMLElement;
  /** The turning figure's view, or null when there is no figure to show. */
  preview: HTMLCanvasElement | null = null;
  /** The figure in the preview, or null. */
  figure: Object3D | null = null;
  outfitRow!: HTMLElement;
  hairRow!: HTMLElement;
  startButton!: HTMLButtonElement;
  private descriptions: HTMLElement[] = [];
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private renderer: WebGLRenderer | null = null;
  private mixer: AnimationMixer | null = null;
  /** How far the figure has turned, in radians. */
  turned = 0.0;

  /** Takes a look as the core does, "OUTFIT,HAIR"; anything unreadable is the first. */
  setLook(text: string): void {
    const parts = text.split(",");
    const whole = (s: string | undefined): number | null => (s !== undefined && /^[+-]?\d+$/.test(s.trim()) ? parseInt(s, 10) : null);
    const o = whole(parts[0]);
    const hr = whole(parts[1]);
    this.outfit = o !== null ? posmod(o, OUTFITS) : 0;
    this.hair = hr !== null ? posmod(hr, HAIRS) : 0;
  }

  /** The look as the core takes it, "OUTFIT,HAIR". */
  lookText(): string {
    return `${this.outfit},${this.hair}`;
  }

  override build(): void {
    this.root.classList.add("join-screen");
    const centre = h("div", "centre");
    this.root.appendChild(centre);
    const panel = h("div", "panel join-panel");
    centre.appendChild(panel);

    this.title = h("h1", "centred");
    this.title.dataset.name = "Title";
    panel.appendChild(this.title);
    this.dialog(this.title);

    this.choiceBox = h("div", "join-choices");
    this.choiceBox.dataset.name = "Choices";
    panel.appendChild(this.choiceBox);
    for (const [name, as, line] of WAYS) {
      const b = button(name);
      b.style.minWidth = "360px";
      const d = h("p", "centred muted", line);
      d.id = `join-way-${as}`;
      b.setAttribute("aria-describedby", d.id);
      b.addEventListener("click", () => this.choose(as));
      this.choiceBox.append(b, d);
      this.choices.push(b);
      this.descriptions.push(d);
    }
    this.linkColumn(this.choices);

    this.lookBox = h("div", "join-look");
    this.lookBox.dataset.name = "Look";
    panel.appendChild(this.lookBox);
    this.buildPreview();
    const rows = h("div", "join-rows");
    this.lookBox.appendChild(rows);
    this.outfitRow = this.row("outfit", "Outfit", (d) => this.stepOutfit(d));
    this.hairRow = this.row("hair", "Hair", (d) => this.stepHair(d));
    this.startButton = button("Start");
    this.startButton.style.minWidth = `${VALUE_WIDTH}px`;
    this.startButton.addEventListener("click", () => this.start());
    rows.append(this.outfitRow, this.hairRow, this.startButton);
    this.linkColumn([this.value(this.outfitRow), this.value(this.hairRow), this.startButton]);
    this.showLook();
    this.showStep(this.lookOnly ? 2 : 1);
  }

  /** A look row's value, which the d-pad focuses. */
  value(row: HTMLElement): HTMLButtonElement {
    return row.querySelector("button[name='Value']") as HTMLButtonElement;
  }

  /**
   * One look row: its name, and its value between left and right arrows.
   * The value is what the d-pad focuses; left and right on it step, and the
   * arrows do the same for the mouse.
   */
  private row(name: string, text: string, stepper: (d: number) => void): HTMLElement {
    const row = h("div", "join-row");
    row.dataset.name = name;
    const label = h("span", "row-label", text);
    label.id = `join-${name}-label`;
    const less = button("Less", "‹");
    less.tabIndex = -1;
    less.setAttribute("aria-label", `Previous ${text.toLowerCase()}`);
    less.addEventListener("click", () => stepper(-1));
    const value = button("Value");
    value.style.minWidth = `${VALUE_WIDTH}px`;
    value.setAttribute("aria-describedby", label.id);
    this.onGuiInput(value, (e) => this.onValueInput(e, stepper));
    const more = button("More", "›");
    more.tabIndex = -1;
    more.setAttribute("aria-label", `Next ${text.toLowerCase()}`);
    more.addEventListener("click", () => stepper(1));
    row.append(label, less, value, more);
    return row;
  }

  /** Left and right on a look row's value step it, where the d-pad would otherwise move the focus. */
  private onValueInput(event: InputEvent, stepper: (d: number) => void): boolean {
    for (const [action, d] of [
      ["ui_left", -1],
      ["ui_right", 1],
    ] as const) {
      if (isActionPressed(event, action, true)) {
        stepper(d);
        return true;
      }
    }
    return false;
  }

  /** Shows the question (1) or the look (2), focusing its first control. */
  showStep(n: number): void {
    this.step = n;
    this.choiceBox.hidden = n !== 1;
    this.lookBox.hidden = n !== 2;
    this.title.textContent = n === 1 ? "How will you enter?" : "Your look";
    const first = n === 1 ? this.choices[0] : this.value(this.outfitRow);
    if (shown(first)) {
      grabFocus(first);
    }
  }

  /** A way in chosen: Just watch is done at once; the others go on to the look. */
  choose(as: string): void {
    this.joinAs = as;
    if (as === "none") {
      this.done.emit(this.joinAs, this.lookText());
    } else {
      this.showStep(2);
    }
  }

  start(): void {
    this.done.emit(this.joinAs, this.lookText());
  }

  stepOutfit(direction: number): void {
    this.outfit = posmod(this.outfit + direction, OUTFITS);
    this.showLook();
  }

  stepHair(direction: number): void {
    this.hair = posmod(this.hair + direction, HAIRS);
    this.showLook();
  }

  /** The numbers in the rows, and the figure dressed to match. */
  private showLook(): void {
    this.value(this.outfitRow).textContent = `${this.outfit + 1} of ${OUTFITS}`;
    this.value(this.hairRow).textContent = `${this.hair + 1} of ${HAIRS}`;
    this.dress();
  }

  /** Back from the look returns to the question; from the question, or from the look alone, it closes the screen. */
  override onBack(): boolean {
    if (this.step === 2 && !this.lookOnly) {
      this.showStep(1);
      return true;
    }
    return false;
  }

  // ---- The preview ----

  /** Takes `p` as the style shown now, and rebuilds the preview in it, in the look chosen so far. */
  setPack(p: StylePack | null): void {
    this.pack = p;
    if (!this.built) {
      return;
    }
    this.dropPreview();
    this.buildPreview();
    if (this.preview !== null) {
      this.lookBox.insertBefore(this.preview, this.lookBox.firstChild);
    }
  }

  private dropPreview(): void {
    this.preview?.remove();
    this.preview = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.figure = null;
    this.mixer = null;
  }

  /** A view of its own for the figure, lit, in a scene of its own. None when the style makes no figure. */
  private buildPreview(): void {
    const first = this.pack !== null ? previewFigure(this.pack, this.outfit, this.hair) : null;
    if (first === null) {
      return;
    }
    const canvas = h("canvas", "join-preview");
    canvas.dataset.name = "Preview";
    canvas.width = PREVIEW_SIZE.x;
    canvas.height = PREVIEW_SIZE.y;
    canvas.setAttribute("role", "img");
    this.preview = canvas;
    this.lookBox.insertBefore(canvas, this.lookBox.firstChild);
    const scene = new Scene();
    scene.add(new AmbientLight(0xffffff, 0.55 * Math.PI));
    const light = new DirectionalLight(0xffffff, Math.PI);
    light.name = "Light";
    // Godot's rotation of (-40°, 30°, 0): the light shines down its -Z.
    const dir = new Vector3(0, 0, -1).applyEuler(new Euler(MathUtils.degToRad(-40), MathUtils.degToRad(30), 0, "YXZ"));
    light.position.copy(dir.clone().multiplyScalar(-10));
    scene.add(light);
    const camera = new PerspectiveCamera(35, PREVIEW_SIZE.x / PREVIEW_SIZE.y, 0.05, 50);
    camera.name = "Camera";
    camera.position.set(0, 1.0, 3.4);
    camera.lookAt(0, 0.9, 0);
    this.scene = scene;
    this.camera = camera;
    try {
      const r = new WebGLRenderer({ canvas, alpha: true, antialias: true });
      r.setPixelRatio(typeof window !== "undefined" ? window.devicePixelRatio : 1);
      r.setSize(PREVIEW_SIZE.x, PREVIEW_SIZE.y, false);
      r.outputColorSpace = SRGBColorSpace;
      r.toneMapping = CustomToneMapping;
      r.toneMappingExposure = Number((this.pack as unknown as Dict).exposure ?? 1.0);
      r.setClearColor(0x000000, 0);
      this.renderer = r;
    } catch {
      // No WebGL here (a test without a page): the figure is kept, not drawn.
      this.renderer = null;
    }
    this.placeFigure(first);
  }

  /** Puts `fig` in the preview in place of the figure there, facing as far round as the last one had turned. */
  private placeFigure(fig: { node: Object3D; mixer: AnimationMixer | null; actions: Map<string, AnimationAction> }): void {
    if (this.figure !== null) {
      this.scene?.remove(this.figure);
    }
    this.figure = fig.node;
    this.mixer = fig.mixer;
    this.scene?.add(fig.node);
    this.preview?.setAttribute("aria-label", `Your figure: outfit ${this.outfit + 1} of ${OUTFITS}, hair ${this.hair + 1} of ${HAIRS}`);
    this.idle(fig.actions);
    this.turn(0.0);
  }

  /** A 3D figure breathes: its idle clip plays on its own, which the crowd's do only when the pack advances them. */
  private idle(actions: Map<string, AnimationAction>): void {
    if (this.pack === null || actions.size === 0) {
      return;
    }
    const clip = String(this.pack.resolve("occupants", "Human").clips?.idle ?? "idle");
    actions.get(clip)?.play();
  }

  /** Dresses the figure in the look now chosen. */
  private dress(): void {
    if (this.scene === null || this.pack === null) {
      return;
    }
    const fig = previewFigure(this.pack, this.outfit, this.hair);
    if (fig !== null) {
      this.placeFigure(fig);
    }
  }

  /** Turns the figure on by `delta` seconds, smoothly. */
  turn(delta: number): void {
    this.turned = (this.turned + TURN_RAD_S * delta) % (Math.PI * 2);
    if (this.figure !== null) {
      this.figure.rotation.y = this.turned;
    }
    this.mixer?.update(delta);
    if (this.renderer !== null && this.scene !== null && this.camera !== null) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  override process(delta: number): void {
    if (this.step === 2 && this.figure !== null && this.stack?.top() === this) {
      this.turn(delta);
    }
  }

  override freed(): void {
    this.dropPreview();
  }

  override restyle(): void {
    const ui = this.ui as UiTheme;
    this.title.style.fontSize = `${ui.displaySize(28)}px`;
    for (const b of this.choices) {
      b.textContent = ui.case(b.name);
    }
    this.startButton.textContent = ui.case("Start");
  }
}

function posmod(a: number, n: number): number {
  return ((a % n) + n) % n;
}
