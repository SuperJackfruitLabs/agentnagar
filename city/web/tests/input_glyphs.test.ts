// Follows city/godot/tests/test_input_glyphs.gd.
//
// The glyphs follow the device last touched and label each action for it,
// from the input map. Where Godot's `icon` gives a texture, the port gives
// the address of the glyph's SVG; it is checked to name a glyph file the
// Godot project has (core/ui/glyphs), which the build serves.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { InputEvent } from "../src/core/input_router";
import { AXIS, InputMap, JOY } from "../src/core/input_router";
import { InputGlyphs } from "../src/core/ui/input_glyphs";
import { CITY } from "./suite";

const KEY_W = 87;
const KEY_A = 65;
const KEY_K = 75;

function key(code: number): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed: true, echo: false, shift: false };
}

function pad(button: number): InputEvent {
  return { type: "joy_button", device: 0, button, pressed: true };
}

afterEach(() => {
  InputMap.reset();
});

test("labels follow the last device", () => {
  const g = new InputGlyphs();
  const seen: string[] = [];
  g.device_changed.connect((d) => seen.push(d));
  expect(g.label("toggle_fpv"), "keyboard first").toBe("F");
  g.note(pad(JOY.A));
  expect(g.device, "pad after a button").toBe("pad");
  expect(g.label("toggle_fpv"), "the pad's button for first person").toBe("Back");
  g.note(key(KEY_W));
  expect(seen, "announced each change once").toEqual(["pad", "keys"]);
});

test("small stick drift does not switch device", () => {
  const g = new InputGlyphs();
  g.note({ type: "joy_motion", device: 0, axis: AXIS.LEFT_X, value: 0.2 });
  expect(g.device, "drift ignored").toBe("keys");
});

// Godot checks the icon is a Texture2D; here it is the SVG's address, so
// the check is that it names a glyph file that exists.
test("pad actions have icons and keys do not", () => {
  const g = new InputGlyphs();
  g.note(pad(JOY.B));
  const icon = g.icon("cancel");
  expect(icon, "pad icon").not.toBeNull();
  expect(icon?.endsWith(".svg"), "pad icon").toBe(true);
  const file = (icon as string).slice(g.glyphsUrl.length + 1);
  expect(existsSync(join(CITY, "godot", "core", "ui", "glyphs", file)), `pad icon: ${file} is a glyph`).toBe(true);
  g.note(key(KEY_A));
  expect(g.icon("cancel"), "no icon for keys").toBeNull();
});

test("rebinding changes the label", () => {
  const g = new InputGlyphs();
  const old = InputMap.actionGetEvents("names");
  InputMap.actionEraseEvents("names");
  InputMap.actionAddEvent("names", { type: "key", keycode: KEY_K, physical: KEY_K });
  expect(g.label("names"), "follows the input map").toBe("K");
  InputMap.actionEraseEvents("names");
  for (const e of old) {
    InputMap.actionAddEvent("names", e);
  }
});

test("keys have short plain names", () => {
  const g = new InputGlyphs();
  expect(g.label("menu"), "Esc, not Escape").toBe("Esc");
  expect(g.label("cancel"), "Backspace").toBe("Backspace");
  expect(g.label("step"), "a symbol key shows its symbol").toBe(".");
  expect(g.label("speed_up"), "and so does = (not Equal)").toBe("=");
});
