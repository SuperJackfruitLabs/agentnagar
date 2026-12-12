// Follows city/godot/core/ui/ui_theme.gd.
//
// Turns a visual style's `ui` block into the interface's skin. A style's
// `style.json` may leave the block out, or name only the keys it wants to
// change; `fromStyle` fills every gap from `DEFAULT`, so a new style has a
// usable, legible skin from day one.
//
// Where Godot builds a Theme of styleboxes, this builds the same figures as
// CSS custom properties (`vars`), set on the interface's root by `applyTo`;
// every screen's CSS (ui.css) reads only those. The fonts a block names
// are Godot font resources (a FontVariation over a font file at a weight,
// or a font file itself); `loadFonts` registers each with the page as a
// FontFace, and until it has, the skin falls back to the system's face, as
// Godot falls back to its own.

import type { Dict } from "../gd";

/**
 * The neutral skin, used whenever a style's `ui` block is missing a key.
 * These are the values given in spec section 7's example block.
 */
export const DEFAULT: Dict = {
  pixel_font: false,
  pixel_base: 10,
  text_size: 20,
  colours: {
    panel: "#F7F8FB",
    panel_edge: "#D5DAE6",
    ink: "#1F2433",
    ink_muted: "#5A6275",
    accent: "#2F6FD6",
    accent_ink: "#FFFFFF",
    focus: "#2F6FD6",
    scrim: "#0B0F1A99",
  },
  panel: { shape: "rounded", radius: 14, border: 1, shadow: 8 },
  button: { shape: "rounded", radius: 10, case: "title", height: 48 },
  focus: "ring",
  frame: null,
  // The station computer's monitor bezel: its `shape` (`plain`, `crt`,
  // `glass`, or a style's own, drawn plain), frame `colour`, corner
  // `radius` and the `margin` between the frame's edge and the screen.
  bezel: { shape: "plain", colour: "#2B303B", radius: 12, margin: 20 },
};

/** How far the `glow` focus halo reaches beyond the focused control, in pixels. */
export const GLOW_SPREAD = 8;
/** The halo's strength: the `focus` colour at this alpha. */
export const GLOW_ALPHA = 0.6;
/** Room between a frame button's text and its frame, left and right, beyond the frame's own margin. */
export const FRAME_BUTTON_PADDING = 10;

/** A colour as Godot keeps one: red, green, blue and alpha from 0 to 1. */
export class Color {
  constructor(
    readonly r: number,
    readonly g: number,
    readonly b: number,
    readonly a = 1.0,
  ) {}

  /** `#RGB`, `#RRGGBB` or `#RRGGBBAA` (Godot's `Color(hex)`); an unreadable one is black. */
  static hex(text: string): Color {
    let h = String(text).trim().replace(/^#/, "");
    if (h.length === 3 || h.length === 4) {
      h = [...h].map((c) => c + c).join("");
    }
    if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(h)) {
      return new Color(0, 0, 0, 1);
    }
    const n = (i: number): number => parseInt(h.slice(i, i + 2), 16) / 255;
    return new Color(n(0), n(2), n(4), h.length === 8 ? n(6) : 1.0);
  }

  get r8(): number {
    return Math.round(this.r * 255);
  }

  get g8(): number {
    return Math.round(this.g * 255);
  }

  get b8(): number {
    return Math.round(this.b * 255);
  }

  /** Godot's `lightened`: each channel a fraction of the way to white. */
  lightened(amount: number): Color {
    return new Color(this.r + (1 - this.r) * amount, this.g + (1 - this.g) * amount, this.b + (1 - this.b) * amount, this.a);
  }

  /** Godot's `darkened`: each channel a fraction of the way to black. */
  darkened(amount: number): Color {
    return new Color(this.r * (1 - amount), this.g * (1 - amount), this.b * (1 - amount), this.a);
  }

  lerp(to: Color, t: number): Color {
    return new Color(this.r + (to.r - this.r) * t, this.g + (to.g - this.g) * t, this.b + (to.b - this.b) * t, this.a + (to.a - this.a) * t);
  }

  withAlpha(a: number): Color {
    return new Color(this.r, this.g, this.b, a);
  }

  equals(o: Color): boolean {
    return this.r8 === o.r8 && this.g8 === o.g8 && this.b8 === o.b8 && Math.round(this.a * 255) === Math.round(o.a * 255);
  }

  /** As CSS: `rgb(r g b / a)`. */
  css(): string {
    return `rgb(${this.r8} ${this.g8} ${this.b8} / ${+this.a.toFixed(3)})`;
  }
}

/** A font resource of a `ui` block, read: the family it is registered under and its weight. */
export interface LoadedFont {
  family: string;
  weight: number;
}

/** Fonts registered with the page, by resource path. */
const loadedFonts = new Map<string, LoadedFont>();
const loadingFonts = new Map<string, Promise<LoadedFont | null>>();

/** The face Godot falls back to; here, the system's. */
const FALLBACK_FACE = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

export class UiTheme {
  /** The style's `ui` block, deep-merged over `DEFAULT`. */
  spec: Dict = {};
  /** The skin as CSS custom properties, for `applyTo`. */
  vars: Record<string, string> = {};
  /** The display face (names and headings) as CSS, or the fallback before it is loaded. */
  displayFont = FALLBACK_FACE;
  /** The body face as CSS, or the fallback. */
  bodyFont = FALLBACK_FACE;
  displayWeight = 400;
  bodyWeight = 400;
  /** Where `res://styles/` is served (CityPaths.stylesDir). */
  stylesUrl = "styles";
  /** The interface text-size scale (from `Settings.textScale`), applied by `fontSize`. */
  textScale = 1.0;

  /** Deep-merges `style.ui` over `DEFAULT` and builds the skin. */
  static fromStyle(style: Dict, textScale = 1.0, stylesUrl = "styles"): UiTheme {
    const t = new UiTheme();
    t.textScale = textScale;
    t.stylesUrl = stylesUrl;
    t.spec = UiTheme.merge(DEFAULT, (style?.ui ?? {}) as Dict);
    const display = loadedFonts.get(String(t.spec.font_display ?? ""));
    const body = loadedFonts.get(String(t.spec.font_body ?? ""));
    if (display !== undefined) {
      t.displayFont = `"${display.family}", ${FALLBACK_FACE}`;
      t.displayWeight = display.weight;
    }
    if (body !== undefined) {
      t.bodyFont = `"${body.family}", ${FALLBACK_FACE}`;
      t.bodyWeight = body.weight;
    }
    t.vars = t.buildVars();
    return t;
  }

  /**
   * Recursively merges `override` onto a copy of `base`; a dictionary value
   * merges key by key, anything else replaces the default outright.
   */
  static merge(base: Dict, override: Dict): Dict {
    const result: Dict = structuredClone(base);
    for (const key of Object.keys(override ?? {})) {
      const value = override[key];
      if (isDict(value) && isDict(result[key])) {
        result[key] = UiTheme.merge(result[key], value);
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  /** Whether a font resource is registered with the page yet. */
  static fontLoaded(res: unknown): boolean {
    return typeof res === "string" && loadedFonts.has(res);
  }

  /**
   * Registers the faces `ui` names with the page (a FontVariation is read
   * for its font file and weight), so a theme made after it resolves draws
   * in them. `read` gives a file's text by its address; resolves to
   * whether both faces were loaded.
   */
  static async loadFonts(ui: Dict | null, stylesUrl: string, read: (url: string) => Promise<string>): Promise<boolean> {
    const both = await Promise.all([ui?.font_display, ui?.font_body].map((res) => UiTheme.loadFont(res, stylesUrl, read)));
    return both.every((f) => f !== null);
  }

  static loadFont(res: unknown, stylesUrl: string, read: (url: string) => Promise<string>): Promise<LoadedFont | null> {
    const prefix = "res://styles/";
    if (typeof res !== "string" || !res.startsWith(prefix)) {
      return Promise.resolve(null);
    }
    const done = loadedFonts.get(res);
    if (done !== undefined) {
      return Promise.resolve(done);
    }
    let loading = loadingFonts.get(res);
    if (loading === undefined) {
      loading = (async (): Promise<LoadedFont | null> => {
        let file = res.slice(prefix.length);
        let weight = 400;
        if (file.endsWith(".tres")) {
          const tres = await read(`${stylesUrl}/${file}`);
          const path = /path="res:\/\/styles\/([^"]+\.(?:ttf|otf))"/.exec(tres)?.[1];
          if (path === undefined) {
            return null;
          }
          file = path;
          // 2003265652 is the OpenType tag 'wght'.
          weight = Number(/2003265652:\s*(\d+)/.exec(tres)?.[1] ?? "400");
        }
        if (typeof FontFace === "undefined" || typeof document === "undefined") {
          return null;
        }
        const family = "city-" + res.slice(prefix.length).replace(/[^A-Za-z0-9]+/g, "-");
        try {
          const face = new FontFace(family, `url("${stylesUrl}/${file}")`, { weight: "100 900" });
          document.fonts.add(await face.load());
        } catch {
          return null;
        }
        const font = { family, weight };
        loadedFonts.set(res, font);
        return font;
      })();
      loadingFonts.set(res, loading);
    }
    return loading;
  }

  /**
   * A named colour from the merged `colours` block. Hex strings may carry
   * alpha (`#RRGGBBAA`).
   */
  colour(name: string): Color {
    return Color.hex(String(this.spec.colours?.[name] ?? ""));
  }

  /**
   * The WCAG contrast ratio between two colours: `(L1 + 0.05) / (L2 + 0.05)`,
   * with L1 the lighter relative luminance and L2 the darker, both computed
   * with sRGB linearisation.
   */
  static contrast(a: Color, b: Color): number {
    const la = UiTheme.relativeLuminance(a);
    const lb = UiTheme.relativeLuminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  private static relativeLuminance(c: Color): number {
    return 0.2126 * UiTheme.linearise(c.r) + 0.7152 * UiTheme.linearise(c.g) + 0.0722 * UiTheme.linearise(c.b);
  }

  private static linearise(channel: number): number {
    return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  }

  /**
   * The size for body text (the body font): `round(base * textScale)`,
   * except for a pixel font, which only takes whole-number multiples of its
   * grid, `pixel_base_body` (default `pixel_base`, itself default 10):
   * rounding half down, so 125% of a 20 px face on a 10 px grid is still one
   * step (20 px), and 150% is two steps (30 px).
   */
  fontSize(base: number): number {
    return this.snap(base, Math.trunc(Number(this.spec.pixel_base_body ?? this.spec.pixel_base ?? 10)));
  }

  /**
   * The size for display text (the display font: names and headings), as
   * `fontSize`, but a pixel font snaps to `pixel_base`, the display face's
   * grid. Two pixel faces rarely share a grid.
   */
  displaySize(base: number): number {
    return this.snap(base, Math.trunc(Number(this.spec.pixel_base ?? 10)));
  }

  /**
   * The face display text at `base` is drawn in: the display face, except
   * in a pixel-font style where that face would come out at a single step
   * of its grid, too small to read, and the body face takes it.
   */
  headingFont(base: number): string {
    return this.headingFallsBack(base) ? this.bodyFont : this.displayFont;
  }

  /** The size display text at `base` is drawn at, in headingFont's face. */
  headingSize(base: number): number {
    return this.headingFallsBack(base) ? this.fontSize(base) : this.displaySize(base);
  }

  private headingFallsBack(base: number): boolean {
    return this.spec.pixel_font === true && this.displaySize(base) < 2 * Math.trunc(Number(this.spec.pixel_base ?? 10));
  }

  private snap(base: number, grid: number): number {
    if (this.spec.pixel_font === true) {
      const steps = Math.max(1, Math.floor((base * this.textScale) / grid + 0.49));
      return grid * steps;
    }
    // GDScript's round() rounds half away from zero.
    return Math.round(base * this.textScale);
  }

  /**
   * Applies `button.case`: `upper` shouts the text, anything else (`title`)
   * letters it the way the sheets do, one capital per word.
   */
  case(text: string): string {
    if (this.spec.button?.case === "upper") {
      return text.toUpperCase();
    }
    return capitalize(text);
  }

  /** The station computer's bezel, as `DEFAULT`'s `bezel` merged under the style's. */
  bezel(): Dict {
    return this.spec.bezel ?? DEFAULT.bezel;
  }

  /** `ring`, `glow` or `underline`, from the style's `focus` key. */
  focusMode(): string {
    return String(this.spec.focus ?? "ring");
  }

  /** The `glow` halo's colour: `focus` at `GLOW_ALPHA`. */
  glowColour(): Color {
    return this.colour("focus").withAlpha(GLOW_ALPHA);
  }

  /** The corner radius a button is drawn with: `button.radius` for a rounded button, otherwise square. */
  buttonRadius(): number {
    const cfg: Dict = this.spec.button ?? {};
    return (cfg.shape ?? "rounded") === "rounded" ? Math.trunc(Number(cfg.radius ?? 0)) : 0;
  }

  /** The button height a screen lays its buttons out at (`button.height`). */
  buttonHeight(): number {
    return Number(this.spec.button?.height ?? 48);
  }

  /** The `frame` block's texture, as an address the page can fetch, or null. */
  frameUrl(): string | null {
    const frame = this.spec.frame;
    const path = isDict(frame) ? frame.texture : null;
    const prefix = "res://styles/";
    return typeof path === "string" && path.startsWith(prefix) ? `${this.stylesUrl}/${path.slice(prefix.length)}` : null;
  }

  /** The `frame` block's margin, in pixels. */
  frameMargin(): number {
    return isDict(this.spec.frame) ? Math.trunc(Number(this.spec.frame.margin ?? 0)) : 0;
  }

  /**
   * The tint that turns a nine-slice frame's field (the `panel` colour)
   * into `accent`, channel by channel: a frame button lit up. Over 1 is
   * allowed, since a modulate brightens as well as darkens.
   */
  litModulate(): Color {
    const field = this.colour("panel");
    const accent = this.colour("accent");
    return new Color(accent.r / Math.max(field.r, 0.01), accent.g / Math.max(field.g, 0.01), accent.b / Math.max(field.b, 0.01));
  }

  /**
   * The modulate of a frame button in each state (Godot's StyleBoxTexture
   * modulate): hover lights it halfway to the accent, a press all the way,
   * and disabled dims it.
   */
  frameModulates(): Record<"normal" | "hover" | "pressed" | "disabled", Color> {
    const lit = this.litModulate();
    const white = new Color(1, 1, 1);
    return { normal: white, hover: white.lerp(lit, 0.5), pressed: lit, disabled: new Color(0.6, 0.6, 0.6) };
  }

  /** Whether a `panel`- or `button`-shaped block draws as the frame's nine-slice. */
  isNine(cfg: Dict | undefined): boolean {
    return cfg?.shape === "nine" && this.frameUrl() !== null;
  }

  /**
   * The skin as CSS custom properties: the colours, the faces and sizes,
   * the panel's and the button's shape (a nine-slice frame where the block
   * asks for one and names a texture; square where it asks and has none),
   * and the focus ring.
   */
  private buildVars(): Record<string, string> {
    const v: Record<string, string> = {};
    for (const name of Object.keys(this.spec.colours ?? {})) {
      v[`--ui-${name.replaceAll("_", "-")}`] = this.colour(name).css();
    }
    const accent = this.colour("accent");
    const panel = this.colour("panel");
    v["--ui-accent-hover"] = accent.lightened(0.12).css();
    v["--ui-accent-pressed"] = accent.darkened(0.12).css();
    v["--ui-option-hover"] = panel.darkened(0.05).css();
    v["--ui-option-pressed"] = panel.darkened(0.1).css();
    v["--ui-tab-unselected"] = panel.darkened(0.03).css();
    v["--ui-card-hover"] = panel.darkened(0.06).css();
    v["--ui-chip"] = panel.withAlpha(0.85).css();
    v["--ui-glow"] = this.glowColour().css();
    v["--ui-switch-off"] = this.colour("ink_muted").lerp(panel, 0.45).withAlpha(1).css();
    v["--ui-font-body"] = this.bodyFont;
    v["--ui-font-display"] = this.displayFont;
    v["--ui-weight-body"] = String(this.bodyWeight);
    v["--ui-weight-display"] = String(this.displayWeight);
    v["--ui-text-size"] = `${this.fontSize(Math.trunc(Number(this.spec.text_size ?? 20)))}px`;
    v["--ui-button-height"] = `${this.buttonHeight()}px`;
    v["--ui-focus-radius"] = this.buttonRadius() > 0 ? `${this.buttonRadius() + 2}px` : "0px";
    v["--ui-glow-spread"] = `${GLOW_SPREAD}px`;
    const frame = this.frameUrl();
    const margin = this.frameMargin();
    v["--ui-frame"] = frame !== null ? `url("${frame}")` : "none";
    v["--ui-frame-margin"] = `${margin}px`;
    v["--ui-frame-slice"] = String(margin);
    for (const part of ["panel", "button"] as const) {
      const cfg: Dict = this.spec[part] ?? {};
      const shape = String(cfg.shape ?? "rounded");
      const radius = shape === "rounded" ? Math.trunc(Number(cfg.radius ?? 0)) : 0;
      v[`--ui-${part}-radius`] = `${radius}px`;
      v[`--ui-${part}-border`] = `${Math.trunc(Number(cfg.border ?? 0))}px`;
      const shadow = Math.trunc(Number(cfg.shadow ?? 0));
      v[`--ui-${part}-shadow`] = shadow > 0 ? `0 0 ${shadow}px ${shadow / 2}px ${this.colour("scrim").css()}` : "none";
    }
    v["--ui-frame-padding"] = `${margin + FRAME_BUTTON_PADDING}px`;
    const m = this.frameModulates();
    for (const state of ["hover", "pressed", "disabled"] as const) {
      const c = m[state];
      v[`--ui-frame-${state}`] = `${c.r.toFixed(3)} 0 0 0 0  0 ${c.g.toFixed(3)} 0 0 0  0 0 ${c.b.toFixed(3)} 0 0  0 0 0 1 0`;
    }
    return v;
  }

  /**
   * Sets the skin on `root`: its custom properties, and data attributes for
   * what CSS picks a rule by (the focus mode, a nine-slice panel or button,
   * a pixel face).
   */
  applyTo(root: HTMLElement): void {
    for (const [k, value] of Object.entries(this.vars)) {
      root.style.setProperty(k, k === "--ui-frame" ? UiTheme.wholeUrl(value, root) : value);
    }
    root.dataset.focus = this.focusMode();
    root.dataset.panel = this.isNine(this.spec.panel) ? "nine" : String(this.spec.panel?.shape ?? "rounded") === "nine" ? "square" : String(this.spec.panel?.shape ?? "rounded");
    root.dataset.button = this.isNine(this.spec.button) ? "nine" : String(this.spec.button?.shape ?? "rounded") === "nine" ? "square" : String(this.spec.button?.shape ?? "rounded");
    root.dataset.pixel = this.spec.pixel_font === true ? "true" : "false";
    UiTheme.frameFilters(root, this);
  }

  /**
   * `url("…")` made whole against the page: a relative url() in a custom
   * property is read against the style sheet that uses it (under assets/ in
   * a build), not against the page, so the frame was not found there.
   */
  private static wholeUrl(value: string, root: HTMLElement): string {
    const m = /^url\("(.*)"\)$/.exec(value);
    const base = root.ownerDocument?.baseURI;
    return m === null || base === undefined || base === "" ? value : `url("${new URL(m[1], base).href}")`;
  }

  /**
   * Godot tints a frame button by a modulate; CSS has no multiply for an
   * image, so each state's tint is an SVG colour matrix the CSS points to
   * (ui.css, `filter: url(#ui-frame-hover)`).
   */
  private static frameFilters(root: HTMLElement, t: UiTheme): void {
    const doc = root.ownerDocument;
    if (doc === undefined || doc === null || typeof doc.createElementNS !== "function") {
      return;
    }
    const ns = "http://www.w3.org/2000/svg";
    let svg: Element | null = doc.getElementById("ui-frame-filters");
    if (svg === null) {
      const made = doc.createElementNS(ns, "svg");
      made.id = "ui-frame-filters";
      made.setAttribute("width", "0");
      made.setAttribute("height", "0");
      made.setAttribute("aria-hidden", "true");
      made.style.position = "absolute";
      doc.body?.appendChild(made);
      svg = made;
    }
    svg.replaceChildren();
    const m = t.frameModulates();
    for (const state of ["hover", "pressed", "disabled"] as const) {
      const filter = doc.createElementNS(ns, "filter");
      filter.id = `ui-frame-${state}`;
      filter.setAttribute("color-interpolation-filters", "sRGB");
      const matrix = doc.createElementNS(ns, "feColorMatrix");
      matrix.setAttribute("type", "matrix");
      const c = m[state];
      matrix.setAttribute("values", `${c.r} 0 0 0 0 0 ${c.g} 0 0 0 0 0 ${c.b} 0 0 0 0 0 1 0`);
      filter.appendChild(matrix);
      svg.appendChild(filter);
    }
  }
}

function isDict(v: unknown): v is Dict {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * GDScript's `String.capitalize`: words split at spaces, underscores and
 * a lower-case letter before an upper-case one, each word capitalised,
 * joined by single spaces. ("Map & read" is "Map & Read".)
 */
export function capitalize(text: string): string {
  const spaced = text.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
  return spaced
    .split(" ")
    .filter((w) => w !== "")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}
