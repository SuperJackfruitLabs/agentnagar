// @vitest-environment happy-dom
// Follows city/godot/tests/test_play_hud.gd.
//
// The play HUD: the fixture notice that never goes, notices that fade, a
// prompt with the act button's glyph, the clock and its weather, hints
// that fade and come back, and the error panel. The HUD is a screen, so it
// is built by pushing it on a stack, as main.ts does. Godot's `visible`
// is the element's own `hidden`; a node's meta is the notice's record or
// the weather icon's `data-kind`; a hint's fade is its `data-faded`, which
// ui.css draws at no opacity.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test, vi } from "vitest";
import { JOY } from "../src/core/input_router";
import { InputGlyphs } from "../src/core/ui/input_glyphs";
import { PlayHud } from "../src/core/ui/play_hud";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { UiTheme } from "../src/core/ui/ui_theme";

const UI_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "core", "ui", "ui.css"), "utf8");

function hud(): PlayHud {
  const h = new PlayHud();
  h.glyphs = new InputGlyphs();
  const s = new ScreenStack(document.body);
  s.ui = UiTheme.fromStyle({});
  s.push(h);
  return h;
}

/** The declarations of the rule in ui.css whose selector is exactly `selector`, as a map. */
function cssRule(selector: string): Map<string, string> {
  const at = UI_CSS.indexOf(`\n${selector} {`);
  expect(at, `ui.css has a rule for ${selector}`).toBeGreaterThanOrEqual(0);
  const body = UI_CSS.slice(UI_CSS.indexOf("{", at) + 1, UI_CSS.indexOf("}", at));
  const out = new Map<string, string>();
  for (const decl of body.split(";")) {
    const i = decl.indexOf(":");
    if (i > 0) {
      out.set(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
    }
  }
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

test("the fixture notice is always shown", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const h = hud();
  expect(h.fixture.textContent, "exact text").toBe("Fixture data — not real agent state");
  h.showError("boom");
  h.showControls(false);
  expect(!h.fixture.hidden && !h.fixture.parentElement?.hidden, "still visible over an error and with controls hidden").toBe(true);
});

test("notices fade and at most two show", () => {
  const h = hud();
  h.notify("one");
  h.notify("two");
  h.notify("three");
  expect(h.notices.length, "two at most").toBe(2);
  expect(h.notices[0].text, "the oldest went").toBe("two");
  h.tick(4.1);
  expect(h.notices.length, "faded after 4 s").toBe(0);
});

test("a notice with a button waits for it", () => {
  const h = hud();
  const hit: number[] = [];
  h.notify("First person is 3D only", "Switch to low-poly", () => hit.push(1));
  h.tick(10.0);
  expect(h.notices.length, "kept").toBe(1);
  (h.notices[0].element.querySelector("button[name='Action']") as HTMLButtonElement).click();
  expect(hit, "ran the action").toEqual([1]);
  expect(h.notices.length, "and closed").toBe(0);
});

test("the prompt shows the action and hides when empty", () => {
  const h = hud();
  h.setPrompt("interact", "Sit");
  expect(h.prompt.hidden, "shown").toBe(false);
  expect(h.promptLabel.textContent, "text").toBe("Sit");
  h.setPrompt("interact", "");
  expect(h.prompt.hidden, "hidden").toBe(true);
});

// With other verbs to show, the prompt says which button shows the next:
// E on the keyboard, Y's glyph on a controller. Godot's texture is the
// glyph's address here.
test("the prompt hints at more verbs", () => {
  const h = hud();
  const moreKey = h["moreKey"] as HTMLElement;
  const moreIcon = h["moreIcon"] as HTMLImageElement;
  h.setPrompt("interact", "Read", true);
  expect(h.promptMore.hidden, "the hint shows").toBe(false);
  expect(moreKey.textContent, "E on the keyboard").toBe("E");
  h.glyphs?.note({ type: "joy_button", device: 0, button: JOY.Y, pressed: true });
  h.setPrompt("interact", "Read", true);
  expect(!moreIcon.hidden && moreIcon.getAttribute("src") === `${h.glyphs?.glyphsUrl}/y.svg`, "Y's glyph on a controller").toBe(true);
  h.setPrompt("interact", "Sit");
  expect(h.promptMore.hidden, "one verb: no hint").toBe(true);
  h.setPrompt("", "Waiting — tram in 12 s", true);
  expect(h.promptMore.hidden, "nothing to press: no hint").toBe(true);
});

test("clock and weather", () => {
  const h = hud();
  h.setClock(516, 0.0);
  expect(h.clock.textContent, "clock").toBe("08:36");
  expect(h.weatherIcon.dataset.kind, "day").toBe("sun");
  h.setClock(1300, 0.0);
  expect(h.weatherIcon.dataset.kind, "night").toBe("moon");
  h.setClock(1300, 0.5);
  expect(h.weatherIcon.dataset.kind, "rain").toBe("rain");
});

// Godot reads the hints' modulate; here a faded hint is marked, and ui.css
// draws it at no opacity.
test("hints fade after ten seconds and return on a device change", () => {
  const h = hud();
  expect(cssRule(`.hud-hints span[data-faded="true"]`).get("opacity"), "faded").toBe("0");
  h.tick(10.5);
  expect(h.hints.dataset.faded, "faded").toBe("true");
  h.glyphs?.note({ type: "joy_button", device: 0, button: JOY.A, pressed: true });
  expect(h.hints.dataset.faded, "back after the device changed").toBe("false");
});

test("errors are logged for headless runs", () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const h = hud();
  h.showError("The world did not load");
  expect(h.errorLabel.hidden, "shown").toBe(false);
  expect(logged.mock.calls.some((c) => String(c[0]).includes("The world did not load")), "logged").toBe(true);
});

// A page has no layout under test, so where Godot measures each chip
// inside a screen-sized viewport, the port checks what ui.css lays them out
// by: every chip is placed on the screen, anchored to an edge or corner (or
// centred on one) and no wider than the screen less its margins, so it
// grows inward as its text grows.
test("every chip stays on screen as its text grows", () => {
  const h = hud();
  h.setClock(8 * 60 + 36, 0.0);
  h.setPrompt("interact", "Walk to the library and sit on the long bench");
  h.showHints();
  const chip = cssRule(".hud-chip");
  expect(chip.get("position"), "a chip is placed on the screen").toBe("absolute");
  expect(chip.get("max-width"), "no wider than the screen").toBe("calc(100% - 24px)");
  expect(chip.get("box-sizing"), "its padding inside that width").toBe("border-box");
  const chips: [string, HTMLElement][] = [
    ["hud-fixture", h["fixtureChip"] as HTMLElement],
    ["hud-clock", h.clockChip],
    ["hud-hints", h.hintsChip],
    ["hud-prompt", h.prompt],
  ];
  for (const [name, c] of chips) {
    expect(c.classList.contains("hud-chip") && c.classList.contains(name), `${name} is a chip`).toBe(true);
    expect(!c.hidden && c.parentElement === h.root, `${name} is shown on the HUD`).toBe(true);
    const rule = cssRule(`.${name}`);
    const horizontal = ["left", "right"].filter((side) => rule.has(side));
    const vertical = ["top", "bottom"].filter((side) => rule.has(side));
    expect(horizontal.length, `${name} is anchored left or right`).toBe(1);
    expect(vertical.length, `${name} is anchored top or bottom`).toBe(1);
    expect(/^\d+px$/.test(rule.get(vertical[0]) ?? ""), `${name} sits inside the screen's ${vertical[0]} edge`).toBe(true);
    const across = rule.get(horizontal[0]) ?? "";
    if (across === "50%") {
      expect(rule.get("transform"), `${name} is centred on the screen`).toBe("translateX(-50%)");
    } else {
      expect(/^\d+px$/.test(across), `${name} sits inside the screen's ${horizontal[0]} edge`).toBe(true);
    }
  }
});
