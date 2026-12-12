// Follows city/godot/tests/test_input.gd.
//
// The input router: keyboard, mouse and controller events become the same
// intents through the named actions of the input map. Events are the
// router's plain objects in Godot's keycodes and button numbers; the
// router's signals are recorded as Godot's test records them, as
// [name, argument]. Godot's `Input.joy_connection_changed(device, false)`
// is `joyDisconnected(device)` here; a pad plugged in has no call on the
// router at all.

import { expect, test } from "vitest";
import { Vec2 } from "../src/core/gd";
import type { InputEvent } from "../src/core/input_router";
import { AXIS, InputMap, InputRouter, JOY, KEY } from "../src/core/input_router";
import { Signal } from "../src/core/ui/screen";

/** Every action the input map must define. */
const ACTIONS = [
  "walk_target",
  "move_forward",
  "move_back",
  "move_left",
  "move_right",
  "look_x",
  "look_y",
  "interact",
  "interact_alt",
  "cancel",
  "names",
  "open_all",
  "style_prev",
  "style_next",
  "zoom_in",
  "zoom_out",
  "speed_up",
  "speed_down",
  "viewer_prev",
  "viewer_next",
  "toggle_fpv",
  "pause",
  "step",
  "cam_topdown",
  "cam_diagonal",
  "cam_street",
  "cycle_look",
  "roofs",
  "menu",
  "map",
  "dev_panel",
];

const KEY_N = 78;
const KEY_E = 69;
const KEY_EQUAL = 61;
const KEY_MINUS = 45;
const KEY_V = 86;
const KEY_F = 70;
const KEY_M = 77;
const KEY_C = 67;
const KEY_W = 87;
const KEY_D = 68;
const KEY_P = 80;
const KEY_2 = 50;
const KEY_9 = 57;
const KEY_T = 84;
const KEY_G = 71;
const KEY_Y = 89;
const KEY_L = 76;
const KEY_X = 88;
const KEY_PERIOD = 46;
const KEY_F3 = KEY.F1 + 2;

type Entry = [string, unknown];

/**
 * Records every intent the router emits as [name, argument]. A vector is
 * kept with any -0 made 0, as GDScript's == takes them for the same.
 */
function record(r: InputRouter): Entry[] {
  const log: Entry[] = [];
  for (const [name, value] of Object.entries(r)) {
    if (value instanceof Signal) {
      (value as Signal<unknown[]>).connect((...args: unknown[]) => {
        const arg = args.length === 0 ? null : args[0];
        log.push([name, arg instanceof Vec2 ? new Vec2(arg.x + 0, arg.y + 0) : arg]);
      });
    }
  }
  return log;
}

function key(code: number, pressed = true, echo = false): InputEvent {
  return { type: "key", keycode: code, physical: code, pressed, echo, shift: false };
}

function button(index: number, pressed = true, device = 0): InputEvent {
  return { type: "joy_button", device, button: index, pressed };
}

function axis(which: number, value: number, device = 0): InputEvent {
  return { type: "joy_motion", device, axis: which, value };
}

function click(at: Vec2, index = 1, pressed = true): InputEvent {
  return { type: "mouse_button", button: index, pressed, position: at };
}

/** Taps each key or button: a press, then a release. */
function tapAll(r: InputRouter, events: InputEvent[]): void {
  for (const e of events) {
    r.handle(e);
    r.handle({ ...e, pressed: false } as InputEvent);
  }
}

/** assert_eq on two Vector2s: GDScript's ==. */
function expectVec(got: Vec2, want: Vec2, message: string): void {
  expect(got.x === want.x && got.y === want.y, `${message}: (${got.x}, ${got.y}) != (${want.x}, ${want.y})`).toBe(true);
}

test("the input map defines every action", () => {
  for (const a of ACTIONS) {
    expect(InputMap.hasAction(a), "the input map defines " + a).toBe(true);
  }
  for (let k = 0; k < 9; k++) {
    expect(InputMap.hasAction(`style_${k + 1}`), `a key picks style ${k + 1}`).toBe(true);
  }
});

test("keyboard and controller give identical intents", () => {
  const keys = new InputRouter();
  const pad = new InputRouter();
  keys.devShortcuts = true;
  pad.devShortcuts = true;
  const fromKeys = record(keys);
  const fromPad = record(pad);
  tapAll(keys, [key(KEY_N), key(KEY_E), key(KEY_EQUAL), key(KEY_MINUS), key(KEY_V), key(KEY.BACKSPACE), key(KEY_F), key(KEY.ESCAPE), key(KEY_M), key(KEY_C)]);
  tapAll(pad, [button(JOY.X), button(JOY.Y), button(JOY.UP), button(JOY.DOWN), button(JOY.RIGHT), button(JOY.B), button(JOY.BACK), button(JOY.START), button(JOY.LS), button(JOY.RS)]);
  expect(fromKeys, "the keyboard's intents").toEqual([
    ["names", null],
    ["interact_alt", null],
    ["speed", 1],
    ["speed", -1],
    ["viewer_step", 1],
    ["cancel", null],
    ["toggle_fpv", null],
    ["menu", null],
    ["map", null],
    ["roofs", null],
  ]);
  expect(fromPad, "the controller's are the same").toEqual(fromKeys);
});

test("wasd and the left stick steer alike", () => {
  const keys = new InputRouter();
  const pad = new InputRouter();
  const fromKeys = record(keys);
  const fromPad = record(pad);
  keys.handle(key(KEY_W));
  keys.handle(key(KEY_W, true, true));
  keys.handle(key(KEY_W, false));
  keys.handle(key(KEY_D));
  keys.handle(key(KEY_D, false));
  pad.handle(axis(AXIS.LEFT_Y, -1.0));
  pad.handle(axis(AXIS.LEFT_Y, 0.0));
  pad.handle(axis(AXIS.LEFT_X, 1.0));
  pad.handle(axis(AXIS.LEFT_X, 0.0));
  const want: Entry[] = [
    ["steer", new Vec2(0, -1)],
    ["steer", Vec2.ZERO],
    ["steer", new Vec2(1, 0)],
    ["steer", Vec2.ZERO],
  ];
  expect(fromKeys, "W then D, each held and released; a held key's repeats change nothing").toEqual(want);
  expect(fromPad, "the stick pushed up, then right").toEqual(want);
  keys.handle(key(KEY_W));
  keys.handle(key(KEY_D));
  const diagonal = new Vec2(1, -1).normalized();
  expect(Math.abs(keys.steering.x - diagonal.x) < 1e-5 && Math.abs(keys.steering.y - diagonal.y) < 1e-5, "two keys steer diagonally at walking pace").toBe(true);
});

test("a resting stick does not steer", () => {
  const r = new InputRouter();
  const log = record(r);
  r.handle(axis(AXIS.LEFT_X, 0.1));
  r.handle(axis(AXIS.LEFT_Y, -0.15));
  expect(log, "inside the dead zone").toEqual([]);
  expectVec(r.steering, Vec2.ZERO, "no steering");
});

test("hot plug mid steer zeroes steering at once", () => {
  const r = new InputRouter();
  const log = record(r);
  r.handle(axis(AXIS.LEFT_X, 1.0, 1));
  r.handle(axis(AXIS.RIGHT_X, 1.0, 1));
  expectVec(r.steering, new Vec2(1, 0), "pad 1 steers east");
  expect(r.looking.x > 0.9, "and looks").toBe(true);
  r.joyDisconnected(1);
  expectVec(r.steering, Vec2.ZERO, "unplugged: it stops at once");
  expectVec(r.looking, Vec2.ZERO, "and stops looking");
  expect(log, "the stop is an intent").toEqual([
    ["steer", new Vec2(1, 0)],
    ["steer", Vec2.ZERO],
  ]);
  r.handle(key(KEY_W));
  r.handle(axis(AXIS.LEFT_X, 1.0, 0));
  r.joyDisconnected(0);
  expectVec(r.steering, new Vec2(0, -1), "another device's steering stays");
  // A pad plugged in: the router has nothing to be told.
  expectVec(r.steering, new Vec2(0, -1), "plugging a pad in changes nothing");
});

test("a click walks and a on the pad interacts", () => {
  const r = new InputRouter();
  const log = record(r);
  r.handle(click(new Vec2(320, 200)));
  r.handle(click(new Vec2(320, 200), 1, false));
  r.handle(click(new Vec2(10, 10), 2));
  tapAll(r, [button(JOY.A)]);
  expect(log, "left-click walks; A interacts").toEqual([
    ["walk_to", new Vec2(320, 200)],
    ["interact", null],
  ]);
});

test("space always interacts and p pauses", () => {
  const r = new InputRouter();
  r.devShortcuts = true;
  const log = record(r);
  tapAll(r, [key(KEY.SPACE), key(KEY_P), button(JOY.START)]);
  expect(log, "Space acts, P pauses, Start opens the menu").toEqual([
    ["interact", null],
    ["pause", null],
    ["menu", null],
  ]);
});

test("developer shortcuts are silent while off", () => {
  const r = new InputRouter();
  const log = record(r);
  tapAll(r, [key(KEY_2), key(KEY_T), key(KEY_P), key(KEY_PERIOD), key(KEY_EQUAL), key(KEY_MINUS), key(KEY_X), key(KEY_C), key(KEY_V), button(JOY.RB)]);
  expect(log, "number keys, cameras, pause, step, speed, open all, roofs, viewers and styles: nothing").toEqual([]);
  tapAll(r, [key(KEY_N), key(KEY.SPACE), key(KEY_L), key(KEY.ESCAPE), key(KEY_F3)]);
  expect(log, "the player's keys still act, and F3 still asks for the panel").toEqual([
    ["names", null],
    ["interact", null],
    ["cycle_look", null],
    ["menu", null],
    ["dev_panel", null],
  ]);
});

test("styles zoom cameras and steps", () => {
  const r = new InputRouter();
  r.devShortcuts = true;
  const log = record(r);
  tapAll(r, [key(KEY_2), key(KEY_9), button(JOY.LB), button(JOY.RB), key(KEY_T), key(KEY_G), key(KEY_Y), key(KEY_PERIOD), key(KEY_L), button(JOY.LEFT)]);
  // A trigger pulled and held zooms once; released and pulled again, once more.
  for (const v of [0.3, 0.8, 1.0, 0.9, 0.0, 1.0]) {
    r.handle(axis(AXIS.TRIGGER_RIGHT, v));
  }
  r.handle(axis(AXIS.TRIGGER_LEFT, 1.0));
  expect(log, "every other action").toEqual([
    ["style_pick", 2],
    ["style_pick", 9],
    ["style_step", -1],
    ["style_step", 1],
    ["camera", "topdown"],
    ["camera", "diagonal"],
    ["camera", "street"],
    ["step", null],
    ["cycle_look", null],
    ["viewer_step", -1],
    ["zoom", 1],
    ["zoom", 1],
    ["zoom", -1],
  ]);
});

test("a held key fires once", () => {
  const r = new InputRouter();
  const log = record(r);
  r.handle(key(KEY_N));
  r.handle(key(KEY_N, true, true));
  r.handle(key(KEY_N, true, true));
  r.handle(key(KEY_N, false));
  expect(log, "repeats are ignored").toEqual([["names", null]]);
});
