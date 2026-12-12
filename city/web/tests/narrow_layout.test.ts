// @vitest-environment happy-dom
// Follows city/godot/tests/test_narrow_layout.gd.
//
// Every screen fits the window in every style: at 1280 x 720, and in the
// narrow layout at 800 x 900, where screens stack vertically (spec
// section 11). Godot shows each screen in a SubViewport of that size and
// measures where its controls land. A page here has no layout (happy-dom
// lays nothing out: every width and position reads 0), so what is asked is
// what the code decides for a window's width, given by the stack's
// `resized`: whether a screen takes the narrow layout, the picker's
// columns, the sizes the screens set, and where the HUD puts its hints.
// Whether every control then lies inside the window is the browser's to
// show, and is not asked here.

import { expect, test, afterEach } from "vitest";
import { InputMap, JOY } from "../src/core/input_router";
import type { InputEvent } from "../src/core/input_router";
import { InputGlyphs } from "../src/core/ui/input_glyphs";
import { PlayHud } from "../src/core/ui/play_hud";
import type { Screen } from "../src/core/ui/screen";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { AboutScreen } from "../src/core/ui/screens/about";
import { GameMenu } from "../src/core/ui/screens/game_menu";
import { JoinScreen } from "../src/core/ui/screens/join";
import { RebindScreen } from "../src/core/ui/screens/rebind";
import { NARROW_TAB_SIZE, SettingsScreen } from "../src/core/ui/screens/settings_screen";
import { StylePicker } from "../src/core/ui/screens/style_picker";
import { NAME_SIZE, NARROW_NAME_SIZE, TitleScreen } from "../src/core/ui/screens/title";
import { MemoryStore, Settings } from "../src/core/ui/settings";
import { UiTheme } from "../src/core/ui/ui_theme";
import { styleJson } from "./suite";

const STYLES = ["anime_cel", "solarpunk", "neon_noir", "pixel_art", "lowpoly_tropical", "voxel"];
const SIZES: [number, number][] = [
  [1280, 720],
  [800, 900],
];

afterEach(() => {
  InputMap.reset();
  RebindScreen.forgetDefaults();
  (document.activeElement as HTMLElement | null)?.blur?.();
  document.body.replaceChildren();
});

/** A stack in the page, `width` wide, skinned by `style`. */
function stage(width: number, style: string): ScreenStack {
  document.body.replaceChildren();
  const stack = new ScreenStack(document.body);
  stack.setTheme(UiTheme.fromStyle(styleJson(style)));
  stack.resized(width);
  return stack;
}

function allStyles(): { dir: string; name: string }[] {
  return STYLES.map((s) => ({ dir: s, name: s }));
}

function freshSettings(): Settings {
  return new Settings(new MemoryStore());
}

/** Each screen as a player meets it, ready to push. */
function screens(): Record<string, Screen> {
  const title = new TitleScreen();
  const join = new JoinScreen();
  const look = new JoinScreen();
  look.lookOnly = true;
  const menu = new GameMenu();
  menu.settingsAvailable = true;
  menu.titleAvailable = true;
  const picker = new StylePicker();
  picker.styles = allStyles();
  picker.current = "anime_cel";
  const settings = new SettingsScreen();
  settings.settings = freshSettings();
  const rebind = new RebindScreen();
  rebind.settings = settings.settings;
  const hud = new PlayHud();
  hud.glyphs = new InputGlyphs();
  const about = new AboutScreen();
  about.reader = async () => "";
  return { title, join, "join-look": look, menu, styles: picker, settings, rebind, hud, about };
}

function pad(button: number): InputEvent {
  return { type: "joy_button", device: 0, button, pressed: true };
}

// The part of Godot's test a page without layout can ask: each screen, in
// each style, takes the narrow layout below 900 px and the full one at
// 1280, and says so to ui.css (`data-narrow`), which stacks it. Not ported:
// that every shown control lies inside the window, which needs the page
// laid out.
test("every screen fits the window in every style", () => {
  for (const [width] of SIZES) {
    for (const style of STYLES) {
      const all = screens();
      for (const [name, screen] of Object.entries(all)) {
        const stack = stage(width, style);
        stack.push(screen);
        if (name === "join-look") {
          (screen as JoinScreen).choose("registered");
        }
        if (name === "menu") {
          (screen as GameMenu).header.textContent = "Visitor · walking";
        }
        const narrow = width < 900;
        expect(screen.narrow, `${style} ${name} at ${width}: the ${narrow ? "narrow" : "full"} layout`).toBe(narrow);
        expect(screen.root.dataset.narrow, `${style} ${name} at ${width}: said to the page`).toBe(String(narrow));
      }
    }
  }
});

test("the picker has two columns below 900 pixels", () => {
  let stack = stage(800, "anime_cel");
  let picker = new StylePicker();
  picker.styles = allStyles();
  stack.push(picker);
  expect(picker.columns, "two columns at 800 wide").toBe(2);
  picker.cards[0].focus();
  stack.guiInput(pad(JOY.DOWN));
  expect(document.activeElement, "down a row of two").toBe(picker.cards[2]);
  stack = stage(1280, "anime_cel");
  picker = new StylePicker();
  picker.styles = allStyles();
  stack.push(picker);
  expect(picker.columns, "three columns at 1280 wide").toBe(3);
});

// Godot measures the two chips and finds them apart. The HUD's rule is
// that in the narrow layout the hints stand above the fixture notice (its
// height and a gap over it), and level with it otherwise; the chips' own
// sizes, and so whether they meet, are the browser's to show.
test("the hud chips stack rather than overlap when narrow", () => {
  for (const style of STYLES) {
    for (const width of [800, 1280]) {
      const stack = stage(width, style);
      const hud = new PlayHud();
      hud.glyphs = new InputGlyphs();
      stack.push(hud);
      const hints = hud.hints.parentElement as HTMLElement;
      const bottom = parseFloat(hints.style.bottom);
      if (width < 900) {
        expect(bottom > 12.0, `${style}: the hints stand above the fixture notice when narrow (${hints.style.bottom})`).toBe(true);
      } else {
        expect(bottom, `${style}: level with it otherwise`).toBe(12.0);
      }
    }
  }
});

test("the title fixture notice is legible in a pixel font", () => {
  // A 10 px pixel face cannot be read at half size: the notice takes the
  // next whole step of its grid, and other faces keep their 14 px.
  for (const style of ["pixel_art", "anime_cel"]) {
    const stack = stage(1920, style);
    const title = new TitleScreen();
    stack.push(title);
    expect(title.fixture.style.fontSize, style + " fixture notice size").toBe(style === "pixel_art" ? "20px" : "14px");
  }
});

test("the title name is smaller only in the narrow layout", () => {
  for (const width of [1280, 800]) {
    const stack = stage(width, "pixel_art");
    const title = new TitleScreen();
    stack.push(title);
    const want = width >= 900 ? NAME_SIZE : NARROW_NAME_SIZE;
    expect(title.nameLabel.style.fontSize, `the name at ${width}`).toBe(`${(stack.ui as UiTheme).displaySize(want)}px`);
  }
});

// Godot lays out neon's and pixel art's page names at 880 px and finds
// that only pixel art's would run off. Which skin's names fit is the
// browser's to measure; what is asked here is the screen's rule, with the
// names' width given as a page would measure it: in the narrow layout
// (880 px, below 900), names wider than the room the panel leaves shrink to
// NARROW_TAB_SIZE, and names that fit keep the skin's size.
test("page names shrink only when they would not fit", () => {
  const sizes: Record<string, string> = {};
  for (const [style, namesWide] of [
    ["pixel_art", 900],
    ["neon_noir", 700],
  ] as const) {
    const stack = stage(880, style);
    const settings = new SettingsScreen();
    settings.settings = freshSettings();
    stack.push(settings);
    Object.defineProperty(settings.tabs, "scrollWidth", { configurable: true, get: () => namesWide });
    settings.resized(880);
    sizes[style] = settings.tabs.style.fontSize;
  }
  expect(sizes, "pixel art's wide names shrink; neon's fit as they are").toEqual({
    pixel_art: `${UiTheme.fromStyle(styleJson("pixel_art")).fontSize(NARROW_TAB_SIZE)}px`,
    neon_noir: "",
  });
});
