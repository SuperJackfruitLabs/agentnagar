// @vitest-environment happy-dom
// Follows city/godot/tests/test_ui_theme.gd.
//
// A style's `ui` block becomes the interface's skin, with every gap filled
// from the defaults, every style legible and each in its own faces. Where
// Godot builds a Theme of styleboxes, the port builds CSS custom
// properties (`vars`) and data attributes `applyTo` sets on the
// interface's root, which ui.css reads; each test that reads the Theme
// says what it reads instead. Godot's font resources are files under the
// styles folder (a .tres is a variation of a font file at a weight); the
// page registers them as it loads, so a test of a loaded font checks the
// files the style names instead.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { Color, FRAME_BUTTON_PADDING, UiTheme } from "../src/core/ui/ui_theme";
import { STYLES, styleJson } from "./suite";

const DIRS = ["anime_cel", "solarpunk", "neon_noir", "pixel_art", "lowpoly_tropical", "voxel"];
const UI_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "core", "ui", "ui.css"), "utf8");

function style(ui: Dict): Dict {
  return { name: "T", ui };
}

/** assert_eq on two Colors. */
function expectColour(got: Color, want: Color, message: string): void {
  expect(got.equals(want), `${message}: ${got.css()} != ${want.css()}`).toBe(true);
}

/** `res://styles/x` as a path under the styles folder. */
function resPath(res: string): string {
  expect(res.startsWith("res://styles/"), `${res} is under res://styles/`).toBe(true);
  return join(STYLES, res.slice("res://styles/".length));
}

/** A font resource read: the font file it draws from and its weight (a .tres names both). */
function fontOf(res: string): { file: string; weight: number } {
  if (!res.endsWith(".tres")) {
    return { file: resPath(res), weight: 400 };
  }
  const tres = readFileSync(resPath(res), "utf8");
  const path = /path="(res:\/\/styles\/[^"]+\.(?:ttf|otf))"/.exec(tres)?.[1];
  expect(path, `${res} names its font file`).toBeDefined();
  return { file: resPath(path as string), weight: Number(/2003265652:\s*(\d+)/.exec(tres)?.[1] ?? "400") };
}

/** Every rule in ui.css: its selectors and its declarations. */
function cssEntries(): { selectors: string[]; body: string }[] {
  const out: { selectors: string[]; body: string }[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(UI_CSS); m !== null; m = re.exec(UI_CSS)) {
    const selectors = m[1]
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split(",")
      .map((s) => s.trim());
    out.push({ selectors, body: m[2] });
  }
  return out;
}

/** The declarations of every rule in ui.css whose selector list includes `selector`. */
function cssRules(selector: string): string[] {
  return cssEntries()
    .filter((e) => e.selectors.includes(selector))
    .map((e) => e.body);
}

test("defaults fill a style without a ui block", () => {
  const t = UiTheme.fromStyle({ name: "Plain" });
  expectColour(t.colour("panel"), Color.hex("#F7F8FB"), "default panel");
  expect(t.focusMode(), "default focus").toBe("ring");
  // Godot's panel and focus styleboxes: the skin's panel figures, and the
  // focus colour the ring is drawn in.
  for (const v of ["--ui-panel", "--ui-panel-edge", "--ui-panel-radius", "--ui-panel-border", "--ui-panel-shadow"]) {
    expect(t.vars[v], `panel stylebox: ${v}`).toBeDefined();
  }
  expect(t.vars["--ui-focus"], "focus stylebox").toBe(Color.hex("#2F6FD6").css());
  expect(t.vars["--ui-focus-radius"], "focus stylebox").toBeDefined();
});

test("a style overrides only what it names", () => {
  const t = UiTheme.fromStyle(style({ colours: { accent: "#FF0000" }, button: { case: "upper" } }));
  expectColour(t.colour("accent"), Color.hex("#FF0000"), "accent overridden");
  expectColour(t.colour("ink"), Color.hex("#1F2433"), "ink kept from default");
  expect(t.case("resume game"), "upper case").toBe("RESUME GAME");
  expect(Math.trunc(Number(t.spec.button.radius)), "nested default kept").toBe(10);
});

test("contrast matches known ratios", () => {
  expect(Math.abs(UiTheme.contrast(new Color(0, 0, 0), new Color(1, 1, 1)) - 21.0) < 0.01, "black on white is 21").toBe(true);
  expect(Math.abs(UiTheme.contrast(Color.hex("#777777"), new Color(1, 1, 1)) - 4.48) < 0.02, "#777 on white is 4.48").toBe(true);
});

test("text size scales and pixel fonts snap", () => {
  expect(UiTheme.fromStyle({}, 1.25).fontSize(20), "scaled").toBe(25);
  const px = UiTheme.fromStyle(style({ pixel_font: true, pixel_base: 10 }), 1.25);
  expect(px.fontSize(20), "pixel font snaps to a whole multiple of 10").toBe(20);
  const px2 = UiTheme.fromStyle(style({ pixel_font: true, pixel_base: 10 }), 1.5);
  expect(px2.fontSize(20), "1.5x of 20 is 30, a whole multiple").toBe(30);
});

test("every style meets the contrast floors", () => {
  for (const dir of DIRS) {
    const t = UiTheme.fromStyle(styleJson(dir));
    expect(UiTheme.contrast(t.colour("ink"), t.colour("panel")) >= 4.5, dir + ": ink on panel").toBe(true);
    expect(UiTheme.contrast(t.colour("accent_ink"), t.colour("accent")) >= 4.5, dir + ": accent ink").toBe(true);
    expect(UiTheme.contrast(t.colour("focus"), t.colour("panel")) >= 3.0, dir + ": focus").toBe(true);
  }
});

test("every style has its own ui block", () => {
  for (const dir of DIRS) {
    const ui = styleJson(dir).ui;
    expect(ui !== null && typeof ui === "object" && !Array.isArray(ui), dir + " has a ui block").toBe(true);
  }
});

// Godot asks ResourceLoader whether each font resource exists; here each
// is a file under the styles folder, and a .tres variation's font file
// must exist too.
test("every style font loads", () => {
  for (const dir of DIRS) {
    const ui = styleJson(dir).ui;
    for (const k of ["font_display", "font_body"]) {
      expect(existsSync(resPath(ui[k])), `${dir} ${k} exists`).toBe(true);
      expect(existsSync(fontOf(ui[k]).file), `${dir} ${k} exists`).toBe(true);
    }
  }
});

// Godot compares the loaded fonts with its fallback font and with each
// other. Ported for what it means: each face is a font file of the
// style's own folder, and display and body are two faces (two files, or
// one variable file at two weights).
test("every style font is its own not the fallback", () => {
  for (const dir of DIRS) {
    const ui = styleJson(dir).ui;
    const display = fontOf(ui.font_display);
    const body = fontOf(ui.font_body);
    const own = join(STYLES, dir) + "/";
    expect(display.file.startsWith(own) && existsSync(display.file), dir + ": display font loaded").toBe(true);
    expect(body.file.startsWith(own) && existsSync(body.file), dir + ": body font loaded").toBe(true);
    expect(display.file !== body.file || display.weight !== body.weight, dir + ": two faces, display and body").toBe(true);
  }
});

// Godot checks the stylebox is a StyleBoxTexture with the frame's texture
// and margin; here the shape is a nine-slice (`applyTo`'s data attribute,
// which ui.css draws with the frame's border-image), the frame's address
// names a file that exists, and the slice is the frame's margin.
test("a nine shape draws the frame texture", () => {
  for (const [dir, part] of [
    ["solarpunk", "panel"],
    ["pixel_art", "panel"],
    ["pixel_art", "button"],
  ]) {
    const t = UiTheme.fromStyle(styleJson(dir));
    const root = document.createElement("div");
    t.applyTo(root);
    expect(t.isNine(t.spec[part]) && root.dataset[part] === "nine", `${dir} ${part} is a nine-slice`).toBe(true);
    const url = t.frameUrl();
    expect(url !== null && existsSync(join(STYLES, (url as string).slice(t.stylesUrl.length + 1))), `${dir} ${part} has its frame`).toBe(true);
    expect(t.vars["--ui-frame"], `${dir} ${part} has its frame`).toBe(`url("${url}")`);
    expect(t.frameMargin(), `${dir} ${part} margin`).toBe(Math.trunc(Number(t.spec.frame.margin)));
    expect(t.vars["--ui-frame-slice"], `${dir} ${part} margin`).toBe(String(Math.trunc(Number(t.spec.frame.margin))));
  }
});

// Godot reads each state's StyleBoxTexture: its modulate and its content
// margins. Here the modulates are `frameModulates`, and the text's room is
// `--ui-frame-padding` on each side, beside the frame's own margin.
test("nine buttons show hover and press", () => {
  const t = UiTheme.fromStyle(styleJson("pixel_art"));
  const m = t.frameModulates();
  expect(!m.hover.equals(m.normal), "hover differs from normal").toBe(true);
  expect(!m.pressed.equals(m.normal), "pressed differs from normal").toBe(true);
  const padding = Number.parseInt(t.vars["--ui-frame-padding"], 10);
  const margin = Number.parseInt(t.vars["--ui-frame-margin"], 10);
  expect(padding >= margin + 10 && FRAME_BUTTON_PADDING >= 10, "text clear of the frame at the left").toBe(true);
  const rule = cssRules(`.ui[data-button="nine"] button:not(.tab):not(.style-card)`).join(";");
  expect(rule.includes("padding: 0 var(--ui-frame-padding)"), "and at the right").toBe(true);
});

test("neon and pixel art glow", () => {
  const modes: Record<string, string> = {};
  for (const dir of DIRS) {
    modes[dir] = UiTheme.fromStyle(styleJson(dir)).focusMode();
  }
  expect(modes.neon_noir, "neon glows").toBe("glow");
  expect(modes.pixel_art, "pixel art glows").toBe("glow");
  expect(modes.voxel, "voxel rings").toBe("ring");
});

test("the glow colour is the focus colour at sixty percent", () => {
  const t = UiTheme.fromStyle(style({ focus: "glow", colours: { focus: "#35D6FF" } }));
  const c = t.glowColour();
  expect(Math.abs(c.a - 0.6) < 0.001, "60% alpha").toBe(true);
  expect(c.r8 === 0x35 && c.g8 === 0xd6 && c.b8 === 0xff, "the focus colour").toBe(true);
});

// A state left unset takes the engine's light text, which vanishes on a
// light button (solarpunk's cream). Godot sets each state's font colour in
// the Theme; here the button's ink is `--ui-accent-ink`, which ui.css
// gives every button, and no hover, focus or press rule gives it another.
test("a button keeps its ink in every state", () => {
  const t = UiTheme.fromStyle(style({ colours: { accent: "#F3EEDF", accent_ink: "#123C3A" } }));
  expect(t.vars["--ui-accent-ink"], "font_color is the accent ink").toBe(Color.hex("#123C3A").css());
  expect(cssRules(".ui button").join(";").includes("color: var(--ui-accent-ink)"), "font_color set").toBe(true);
  // Every rule for a button's state (hover, press, focus), whether it
  // names buttons or every focused control.
  const states = new Map<string, string[]>([
    [":hover", []],
    [":active", []],
    ["focus", []],
  ]);
  for (const e of cssEntries()) {
    for (const sel of e.selectors) {
      const last = sel.split(/\s+/).pop() ?? "";
      const m = /^(?:button)?(:hover|:active|:focus|:focus-visible|\[data-focused\])$/.exec(last);
      if (m !== null) {
        states.get(m[1] === ":hover" || m[1] === ":active" ? m[1] : "focus")?.push(`${sel} {${e.body}}`);
      }
    }
  }
  for (const [state, rules] of states) {
    expect(rules.length, `ui.css draws a button's ${state}`).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(/(^|[{;\s])color\s*:/.test(rule), `${state} keeps the accent ink: ${rule}`).toBe(false);
    }
  }
});

test("each pixel font snaps to its own grid", () => {
  const t = UiTheme.fromStyle(style({ pixel_font: true, pixel_base: 8, pixel_base_body: 10 }));
  expect(t.displaySize(24), "display text on the display face's 8 px grid").toBe(24);
  expect(t.displaySize(72), "72 is nine steps of 8").toBe(72);
  expect(t.fontSize(24), "body text on the body face's 10 px grid").toBe(20);
  expect(t.fontSize(30), "30 is three steps of 10").toBe(30);
  // Godot's theme default font size is the skin's text size.
  expect(t.vars["--ui-text-size"], "the theme's body text on the body grid").toBe(`${t.fontSize(20)}px`);
  const shared = UiTheme.fromStyle(style({ pixel_font: true, pixel_base: 8 }));
  expect(shared.fontSize(24), "the body grid defaults to pixel_base").toBe(24);
  expect(UiTheme.fromStyle({}, 1.25).displaySize(20), "a smooth font scales the same either way").toBe(25);
});

test("pixel art draws each face on its grid", () => {
  const t = UiTheme.fromStyle(styleJson("pixel_art"));
  for (const base of [14, 20, 24, 28, 30, 72]) {
    expect(t.displaySize(base) % 8, `Press Start 2P at ${t.displaySize(base)} px`).toBe(0);
    expect(t.fontSize(base) % 10, `Pixelify Sans at ${t.fontSize(base)} px`).toBe(0);
  }
});
