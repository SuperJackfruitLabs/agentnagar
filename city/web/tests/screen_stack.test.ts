// @vitest-environment happy-dom
// Follows city/godot/tests/test_screen_stack.gd.
//
// The stack builds and focuses each screen it pushes, gates the world's
// input, asks the top screen about Back, gives the focus back to a screen
// it uncovers, reskins every screen, and keeps the world's input from
// falling through a menu. A screen is an element in the page: Godot's
// `get_node("First")` is the button named so, the focus owner is the
// document's active element, and Godot's `_unhandled_input` is
// `unhandledInput`. Where the Godot test lets the viewport deliver a key to
// the world, the port hands the event to main.ts's `dispatch`, which runs
// the stack and gives the router what it leaves, as the world's listener.
// The glow halo is the screen's `focusHalo`, an element beside the
// controls placed over `haloTarget`, rather than a Panel made a child of
// the focused control.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";
import { Vec2 } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { InputRouter, KEY } from "../src/core/input_router";
import { Screen, button, shown } from "../src/core/ui/screen";
import { ScreenStack } from "../src/core/ui/screen_stack";
import { GLOW_SPREAD, UiTheme } from "../src/core/ui/ui_theme";
import { Main } from "../src/main";

const UI_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "core", "ui", "ui.css"), "utf8");

class Probe extends Screen {
  builds = 0;
  backs = 0;
  eatBack = false;

  override build(): void {
    this.builds += 1;
    this.root.appendChild(button("First"));
    this.root.appendChild(button("Second"));
  }

  override onBack(): boolean {
    this.backs += 1;
    return this.eatBack;
  }

  node(name: string): HTMLButtonElement {
    return this.root.querySelector(`button[name='${name}']`) as HTMLButtonElement;
  }
}

/** A screen that keeps the world live underneath it, as the play HUD does. */
class WorldProbe extends Screen {
  override wantsWorldInput(): boolean {
    return true;
  }
}

function setup(): [ScreenStack, InputRouter] {
  const r = new InputRouter();
  const s = new ScreenStack(document.body);
  s.router = r;
  s.ui = UiTheme.fromStyle({});
  return [s, r];
}

function key(code: number, pressed = true): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo: false, shift: false };
}

/** The declarations of the first rule in ui.css whose selector is exactly `selector`. */
function cssRule(selector: string): string {
  const at = UI_CSS.indexOf(`\n${selector} {`);
  expect(at, `ui.css has a rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return UI_CSS.slice(at, UI_CSS.indexOf("}", at));
}

afterEach(() => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  document.body.replaceChildren();
});

test("push builds focuses and gates the world", () => {
  const [s, r] = setup();
  const p = new Probe();
  s.push(p);
  expect(p.builds, "built once").toBe(1);
  expect(document.activeElement, "first control focused").toBe(p.node("First"));
  expect(!r.worldEnabled, "world input off").toBe(true);
  s.pop();
  expect(r.worldEnabled, "world input back").toBe(true);
});

test("a key held when a screen opens stops and stays stopped", () => {
  const [s, r] = setup();
  r.handle(key(87));
  expect(!r.steering.equals(Vec2.ZERO), "walking").toBe(true);
  s.push(new Probe());
  expect(r.steering.x === 0 && r.steering.y === 0, "stopped when the menu opened").toBe(true);
  r.handle(key(87, false));
  s.pop();
  expect(r.steering.x === 0 && r.steering.y === 0, "not walking after the menu closes").toBe(true);
});

test("back asks the screen first", () => {
  const [s] = setup();
  const a = new Probe();
  const b = new Probe();
  s.push(a);
  s.push(b);
  b.eatBack = true;
  s.back();
  expect(s.top(), "screen handled back itself").toBe(b);
  b.eatBack = false;
  s.back();
  expect(s.top(), "popped to the one below").toBe(a);
});

test("focus is restored when a screen is uncovered", () => {
  const [s] = setup();
  const a = new Probe();
  s.push(a);
  a.node("Second").focus();
  s.push(new Probe());
  s.pop();
  expect(document.activeElement, "focus came back").toBe(a.node("Second"));
});

// Godot gives each screen the theme's Theme; here the screen keeps the
// UiTheme, and its figures are set on the stack's root, which every
// screen is inside.
test("a theme change reaches every screen", () => {
  const [s] = setup();
  const a = new Probe();
  s.push(a);
  const t = UiTheme.fromStyle({ ui: { colours: { panel: "#000000" } } });
  s.setTheme(t);
  expect(a.ui, "reskinned").toBe(t);
  expect(s.root.contains(a.root), "reskinned").toBe(true);
  expect(s.root.style.getPropertyValue("--ui-panel"), "reskinned").toBe(t.vars["--ui-panel"]);
});

test("back is left to the world under a screen that keeps it live", () => {
  const [s] = setup();
  const hud = new WorldProbe();
  s.push(hud);
  s.unhandledInput(key(KEY.ESCAPE));
  expect(hud.root.isConnected && s.screens.length === 1, "Esc over the play view is the world's (it opens the menu), not a Back").toBe(true);
  s.push(new Probe());
  s.unhandledInput(key(KEY.ESCAPE));
  expect(s.screens.length === 1 && s.top() === hud, "Esc over a menu closes it").toBe(true);
});

test("nothing falls through a menu to the world", () => {
  document.body.replaceChildren();
  const main = new Main(null, document.body);
  let seen = 0;
  const handle = main.router.handle.bind(main.router);
  main.router.handle = (event: InputEvent): void => {
    seen += 1;
    handle(event);
  };
  const s = main.stack;
  const hud = new WorldProbe();
  s.push(hud);
  main.dispatch(key(79));
  expect(seen, "the world takes keys under the play view").toBe(1);
  s.push(new Probe());
  main.dispatch(key(79));
  expect(seen, "but none under a menu").toBe(1);
});

test("a glow skin draws a halo behind the focused control", () => {
  const [s] = setup();
  const t = UiTheme.fromStyle({ ui: { focus: "glow", colours: { focus: "#35D6FF" } } });
  s.ui = t;
  const p = new Probe();
  s.push(p);
  const first = p.node("First");
  const halo = p.focusHalo;
  expect(halo !== null, "a halo exists under a glow skin").toBe(true);
  expect(p.haloTarget, "on the focused control").toBe(first);
  // Godot draws the halo behind its control; here the halo is a box with
  // no fill whose glow is a shadow outside it, so it never covers the
  // control it is laid over.
  const rule = cssRule(".focus-halo");
  expect(/\bbackground\b/.test(rule), "drawn behind it").toBe(false);
  expect(rule.includes("box-shadow: 0 0 var(--ui-glow-spread)"), "drawn behind it").toBe(true);
  expect(halo?.hidden, "shown").toBe(false);
  expect(shown(halo), "shown").toBe(true);
  expect(rule.includes("pointer-events: none"), "never takes a click").toBe(true);
  // Godot's offsets of 8 px round the control: the halo is laid over the
  // control's own box, and its glow reaches GLOW_SPREAD beyond it.
  const box = first.getBoundingClientRect();
  const root = p.root.getBoundingClientRect();
  expect([halo?.style.left, halo?.style.top, halo?.style.width, halo?.style.height], "8 px round the control").toEqual([
    `${box.left - root.left}px`,
    `${box.top - root.top}px`,
    `${box.width}px`,
    `${box.height}px`,
  ]);
  expect(GLOW_SPREAD, "8 px round the control").toBe(8);
  expect(t.vars["--ui-glow-spread"], "8 px round the control").toBe("8px");
  // The shared glow shader is the one .focus-halo rule, in the skin's glow colour.
  expect(t.vars["--ui-glow"], "the shared glow shader").toBe(t.glowColour().css());
  const colour = t.glowColour();
  expect(Math.abs(colour.a - 0.6) < 0.001 && colour.b8 === 0xff, "the focus colour at 60%").toBe(true);
  const second = p.node("Second");
  second.focus();
  expect(p.haloTarget, "follows the focus").toBe(second);
});

test("a ring skin has no halo and a switch removes it", () => {
  const [s] = setup();
  const p = new Probe();
  s.push(p);
  expect(p.focusHalo === null, "no halo under a ring skin").toBe(true);
  s.setTheme(UiTheme.fromStyle({ ui: { focus: "glow" } }));
  expect(p.focusHalo !== null, "a glow skin adds it").toBe(true);
  expect(p.haloTarget, "on the focused control at once").toBe(document.activeElement);
  const halo = p.focusHalo as HTMLElement;
  s.setTheme(UiTheme.fromStyle({}));
  expect(p.focusHalo === null, "and a ring skin takes it away").toBe(true);
  expect(!halo.isConnected, "nothing left behind").toBe(true);
});

test("the halo leaves a screen that loses the focus", () => {
  const [s] = setup();
  s.ui = UiTheme.fromStyle({ ui: { focus: "glow" } });
  const a = new Probe();
  s.push(a);
  const b = new Probe();
  s.push(b);
  expect(!shown(a.focusHalo), "the covered screen's halo is hidden").toBe(true);
  expect(shown(b.focusHalo), "the top screen's halo shows").toBe(true);
});
