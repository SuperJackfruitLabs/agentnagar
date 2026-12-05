// Follows city/godot/core/input_router.gd, and carries what Godot's engine
// gives that file: the project's input map (project.godot's [input]
// section and Godot's own `ui_*` actions), input events, and the matching
// of an event to an action. A page has no input map, so it is kept here,
// with the keycodes and controller button numbers Godot uses, so a saved
// binding means the same in both clients.
//
// Events come from the page's keys and pointer (`fromKeyboard`,
// `fromMouseButton`) and from controllers through the Gamepad API
// (`PadReader`, which reads each pad once a frame and reports what changed
// as Godot's joypad events, in Godot's button and axis numbers).
//
// The router turns input events into intents through the named actions,
// so the keyboard, the mouse and game controllers all drive the same
// code. Presses fire once (a held key's repeats and a held trigger fire
// nothing more); steering and looking are held state, kept per device so
// unplugging a controller stops its steering at once.

import { Vec2 } from "./gd";
import { Signal } from "./ui/screen";

// ---- Keys, buttons and axes, as Godot numbers them ----

/** Godot's keycodes for the keys that are not a printable character. */
export const KEY = {
  NONE: 0,
  SPACE: 32,
  ESCAPE: 4194305,
  TAB: 4194306,
  BACKTAB: 4194307,
  BACKSPACE: 4194308,
  ENTER: 4194309,
  KP_ENTER: 4194310,
  INSERT: 4194311,
  DELETE: 4194312,
  HOME: 4194317,
  END: 4194318,
  LEFT: 4194319,
  UP: 4194320,
  RIGHT: 4194321,
  DOWN: 4194322,
  PAGEUP: 4194323,
  PAGEDOWN: 4194324,
  SHIFT: 4194325,
  CTRL: 4194326,
  META: 4194327,
  ALT: 4194328,
  CAPSLOCK: 4194329,
  F1: 4194332,
  KP_MULTIPLY: 4194433,
  KP_DIVIDE: 4194434,
  KP_SUBTRACT: 4194435,
  KP_PERIOD: 4194436,
  KP_ADD: 4194437,
  KP_0: 4194438,
  Q: 81,
  E: 69,
} as const;

/** Godot's `JoyButton`: the standard layout's buttons, numbered as Godot does. */
export const JOY = { A: 0, B: 1, X: 2, Y: 3, BACK: 4, GUIDE: 5, START: 6, LS: 7, RS: 8, LB: 9, RB: 10, UP: 11, DOWN: 12, LEFT: 13, RIGHT: 14 } as const;
/** Godot's `JoyAxis`. */
export const AXIS = { LEFT_X: 0, LEFT_Y: 1, RIGHT_X: 2, RIGHT_Y: 3, TRIGGER_LEFT: 4, TRIGGER_RIGHT: 5 } as const;

/** Godot's names for its keycodes (`OS.get_keycode_string`), for the keys that have one. */
const KEY_NAMES: Record<number, string> = {
  [KEY.SPACE]: "Space",
  [KEY.ESCAPE]: "Escape",
  [KEY.TAB]: "Tab",
  [KEY.BACKSPACE]: "Backspace",
  [KEY.ENTER]: "Enter",
  [KEY.KP_ENTER]: "Kp Enter",
  [KEY.INSERT]: "Insert",
  [KEY.DELETE]: "Delete",
  [KEY.HOME]: "Home",
  [KEY.END]: "End",
  [KEY.LEFT]: "Left",
  [KEY.UP]: "Up",
  [KEY.RIGHT]: "Right",
  [KEY.DOWN]: "Down",
  [KEY.PAGEUP]: "PageUp",
  [KEY.PAGEDOWN]: "PageDown",
  [KEY.SHIFT]: "Shift",
  [KEY.CTRL]: "Ctrl",
  [KEY.META]: "Meta",
  [KEY.ALT]: "Alt",
  [KEY.CAPSLOCK]: "CapsLock",
  [KEY.KP_MULTIPLY]: "Kp Multiply",
  [KEY.KP_DIVIDE]: "Kp Divide",
  [KEY.KP_SUBTRACT]: "Kp Subtract",
  [KEY.KP_PERIOD]: "Kp Period",
  [KEY.KP_ADD]: "Kp Add",
  39: "Apostrophe",
  43: "Plus",
  44: "Comma",
  45: "Minus",
  46: "Period",
  47: "Slash",
  59: "Semicolon",
  61: "Equal",
  91: "BracketLeft",
  92: "BackSlash",
  93: "BracketRight",
  96: "QuoteLeft",
};
for (let i = 0; i < 12; i++) {
  KEY_NAMES[KEY.F1 + i] = `F${i + 1}`;
}
for (let i = 0; i < 10; i++) {
  KEY_NAMES[KEY.KP_0 + i] = `Kp ${i}`;
}

/** Godot's name for keycode `code`, as `OS.get_keycode_string` gives it. */
export function keycodeString(code: number): string {
  if (code >= 65 && code <= 90) {
    return String.fromCharCode(code);
  }
  if (code >= 48 && code <= 57) {
    return String.fromCharCode(code);
  }
  return KEY_NAMES[code] ?? "";
}

/** A page key's place on the keyboard (`KeyboardEvent.code`) as Godot's physical keycode. */
const PHYSICAL: Record<string, number> = {
  Space: KEY.SPACE,
  Escape: KEY.ESCAPE,
  Tab: KEY.TAB,
  Backspace: KEY.BACKSPACE,
  Enter: KEY.ENTER,
  NumpadEnter: KEY.KP_ENTER,
  Insert: KEY.INSERT,
  Delete: KEY.DELETE,
  Home: KEY.HOME,
  End: KEY.END,
  ArrowLeft: KEY.LEFT,
  ArrowUp: KEY.UP,
  ArrowRight: KEY.RIGHT,
  ArrowDown: KEY.DOWN,
  PageUp: KEY.PAGEUP,
  PageDown: KEY.PAGEDOWN,
  ShiftLeft: KEY.SHIFT,
  ShiftRight: KEY.SHIFT,
  ControlLeft: KEY.CTRL,
  ControlRight: KEY.CTRL,
  MetaLeft: KEY.META,
  MetaRight: KEY.META,
  AltLeft: KEY.ALT,
  AltRight: KEY.ALT,
  CapsLock: KEY.CAPSLOCK,
  NumpadMultiply: KEY.KP_MULTIPLY,
  NumpadDivide: KEY.KP_DIVIDE,
  NumpadSubtract: KEY.KP_SUBTRACT,
  NumpadDecimal: KEY.KP_PERIOD,
  NumpadAdd: KEY.KP_ADD,
  Quote: 39,
  Comma: 44,
  Minus: 45,
  Period: 46,
  Slash: 47,
  Semicolon: 59,
  Equal: 61,
  BracketLeft: 91,
  Backslash: 92,
  BracketRight: 93,
  Backquote: 96,
};
for (let i = 0; i < 26; i++) {
  PHYSICAL[`Key${String.fromCharCode(65 + i)}`] = 65 + i;
}
for (let i = 0; i < 10; i++) {
  PHYSICAL[`Digit${i}`] = 48 + i;
  PHYSICAL[`Numpad${i}`] = KEY.KP_0 + i;
}
for (let i = 0; i < 12; i++) {
  PHYSICAL[`F${i + 1}`] = KEY.F1 + i;
}

/** The page's code for a Godot physical keycode (the capture tool presses keys by it). */
export function domCode(physical: number): string {
  for (const [code, k] of Object.entries(PHYSICAL)) {
    if (k === physical) {
      return code;
    }
  }
  return "";
}

// ---- Events ----

export interface KeyEvent {
  type: "key";
  /** The key as typed (Godot's keycode): the character's upper case, or a named key's code. */
  keycode: number;
  /** Where the key sits (Godot's physical keycode). */
  physical: number;
  pressed: boolean;
  echo: boolean;
  shift: boolean;
}
export interface MouseButtonEvent {
  type: "mouse_button";
  /** Godot's MouseButton: 1 left, 2 right, 3 middle, 4 wheel up, 5 wheel down. */
  button: number;
  pressed: boolean;
  position: Vec2;
}
export interface MouseMotionEvent {
  type: "mouse_motion";
  relative: Vec2;
}
export interface JoyButtonEvent {
  type: "joy_button";
  device: number;
  button: number;
  pressed: boolean;
}
export interface JoyMotionEvent {
  type: "joy_motion";
  device: number;
  axis: number;
  value: number;
}
export interface TouchEvent {
  type: "touch";
  pressed: boolean;
  position: Vec2;
}
export type InputEvent = KeyEvent | MouseButtonEvent | MouseMotionEvent | JoyButtonEvent | JoyMotionEvent | TouchEvent;

/** One event an action answers to, as project.godot gives it. */
export type MapEvent =
  | { type: "key"; keycode?: number; physical?: number; shift?: boolean }
  | { type: "mouse_button"; button: number }
  | { type: "joy_button"; button: number }
  | { type: "joy_motion"; axis: number; value: number };

export interface Action {
  deadzone: number;
  events: MapEvent[];
}

const k = (keycode: number, shift = false): MapEvent => ({ type: "key", keycode, shift });
const pk = (physical: number): MapEvent => ({ type: "key", physical });
const jb = (button: number): MapEvent => ({ type: "joy_button", button });
const jm = (axis: number, value: number): MapEvent => ({ type: "joy_motion", axis, value });

/**
 * The project's input map: project.godot's [input] actions, then Godot's
 * own `ui_*` actions the menus use (the project overrides `ui_accept` and
 * `ui_cancel`), each with its dead zone.
 */
export function projectActions(): Map<string, Action> {
  const m = new Map<string, Action>();
  const add = (name: string, events: MapEvent[], deadzone = 0.5): void => {
    m.set(name, { deadzone, events });
  };
  add("ui_accept", [k(KEY.ENTER), k(KEY.KP_ENTER), k(KEY.SPACE), jb(JOY.A)]);
  add("ui_cancel", [k(KEY.ESCAPE), jb(JOY.B)]);
  add("walk_target", [{ type: "mouse_button", button: 1 }]);
  add("move_forward", [pk(87), jm(AXIS.LEFT_Y, -1.0)], 0.2);
  add("move_back", [pk(83), jm(AXIS.LEFT_Y, 1.0)], 0.2);
  add("move_left", [pk(65), jm(AXIS.LEFT_X, -1.0)], 0.2);
  add("move_right", [pk(68), jm(AXIS.LEFT_X, 1.0)], 0.2);
  add("look_x", [jm(AXIS.RIGHT_X, 1.0)], 0.2);
  add("look_y", [jm(AXIS.RIGHT_Y, 1.0)], 0.2);
  add("interact", [k(KEY.SPACE), jb(JOY.A)]);
  add("interact_alt", [k(69), jb(JOY.Y)]);
  add("cancel", [k(KEY.BACKSPACE), jb(JOY.B)]);
  add("names", [k(78), jb(JOY.X)]);
  add("open_all", [k(88)]);
  add("style_prev", [jb(JOY.LB)]);
  add("style_next", [jb(JOY.RB)]);
  for (let i = 1; i <= 9; i++) {
    add(`style_${i}`, [k(48 + i)]);
  }
  add("zoom_in", [jm(AXIS.TRIGGER_RIGHT, 1.0)]);
  add("zoom_out", [jm(AXIS.TRIGGER_LEFT, 1.0)]);
  add("speed_up", [k(61), k(43), k(KEY.KP_ADD), jb(JOY.UP)]);
  add("speed_down", [k(45), k(KEY.KP_SUBTRACT), jb(JOY.DOWN)]);
  add("viewer_prev", [jb(JOY.LEFT)]);
  add("viewer_next", [k(86), jb(JOY.RIGHT)]);
  add("toggle_fpv", [k(70), jb(JOY.BACK)]);
  add("pause", [k(80)]);
  add("step", [k(46)]);
  add("cam_topdown", [k(84)]);
  add("cam_diagonal", [k(71)]);
  add("cam_street", [k(89)]);
  add("cycle_look", [k(76)]);
  add("roofs", [k(67), jb(JOY.RS)]);
  add("menu", [k(KEY.ESCAPE), jb(JOY.START)]);
  add("map", [k(77), jb(JOY.LS)]);
  add("dev_panel", [k(KEY.F1 + 2)]);
  // Godot's own, for every menu.
  add("ui_focus_next", [k(KEY.TAB)]);
  add("ui_focus_prev", [k(KEY.TAB, true)]);
  add("ui_left", [k(KEY.LEFT), jb(JOY.LEFT), jm(AXIS.LEFT_X, -1.0)]);
  add("ui_right", [k(KEY.RIGHT), jb(JOY.RIGHT), jm(AXIS.LEFT_X, 1.0)]);
  add("ui_up", [k(KEY.UP), jb(JOY.UP), jm(AXIS.LEFT_Y, -1.0)]);
  add("ui_down", [k(KEY.DOWN), jb(JOY.DOWN), jm(AXIS.LEFT_Y, 1.0)]);
  add("ui_page_up", [k(KEY.PAGEUP)]);
  add("ui_page_down", [k(KEY.PAGEDOWN)]);
  return m;
}

/**
 * The input map in use (Godot's `InputMap` singleton): the project's,
 * with the player's bindings applied over it (RebindScreen.applyBindings).
 */
export const InputMap = {
  actions: projectActions(),
  hasAction(action: string): boolean {
    return this.actions.has(action);
  },
  actionGetEvents(action: string): MapEvent[] {
    return [...(this.actions.get(action)?.events ?? [])];
  },
  actionEraseEvents(action: string): void {
    const a = this.actions.get(action);
    if (a !== undefined) {
      a.events = [];
    }
  },
  actionEraseEvent(action: string, e: MapEvent): void {
    const a = this.actions.get(action);
    if (a !== undefined) {
      a.events = a.events.filter((x) => x !== e);
    }
  },
  actionAddEvent(action: string, e: MapEvent): void {
    this.actions.get(action)?.events.push(e);
  },
  /** Back to the project's own map (between tests). */
  reset(): void {
    this.actions = projectActions();
  },
};

/** How strongly `event` presses `action` (0 to 1), and whether it is that action's at all. */
function match(event: InputEvent, action: string): { matched: boolean; strength: number } {
  const a = InputMap.actions.get(action);
  if (a === undefined) {
    return { matched: false, strength: 0 };
  }
  for (const e of a.events) {
    switch (event.type) {
      case "key":
        if (e.type === "key") {
          const hit = e.physical !== undefined && e.physical !== 0 ? e.physical === event.physical : e.keycode === event.keycode;
          // Only Tab tells Shift apart: Shift-Tab steps the focus back.
          const shiftOk = event.keycode !== KEY.TAB || Boolean(e.shift) === event.shift;
          if (hit && shiftOk) {
            return { matched: true, strength: event.pressed ? 1 : 0 };
          }
        }
        break;
      case "mouse_button":
        if (e.type === "mouse_button" && e.button === event.button) {
          return { matched: true, strength: event.pressed ? 1 : 0 };
        }
        break;
      case "joy_button":
        if (e.type === "joy_button" && e.button === event.button) {
          return { matched: true, strength: event.pressed ? 1 : 0 };
        }
        break;
      case "joy_motion":
        if (e.type === "joy_motion" && e.axis === event.axis) {
          // A stick's other half is the same axis: it matches, unpressed.
          const along = Math.sign(e.value) === Math.sign(event.value) ? Math.abs(event.value) : 0;
          const strength = along < a.deadzone ? 0 : Math.min(1, (along - a.deadzone) / (1 - a.deadzone));
          return { matched: true, strength };
        }
        break;
      default:
        break;
    }
  }
  return { matched: false, strength: 0 };
}

/** Whether `event` is one of `action`'s (pressed or not): Godot's `is_action`. */
export function isAction(event: InputEvent, action: string): boolean {
  return match(event, action).matched;
}

/**
 * Whether `event` presses `action`: Godot's `is_action_pressed`. A key's
 * repeat counts only with `allowEcho`.
 */
export function isActionPressed(event: InputEvent, action: string, allowEcho = false): boolean {
  const m = match(event, action);
  if (!m.matched || m.strength <= 0) {
    return false;
  }
  return !(event.type === "key" && event.echo && !allowEcho);
}

/** How far `event` presses `action`, from 0 to 1 past its dead zone: Godot's `get_action_strength`. */
export function getActionStrength(event: InputEvent, action: string): number {
  return match(event, action).strength;
}

/** Whether `event` is a press (a key or button going down, a stick past half way): Godot's `is_pressed`. */
export function isPressed(event: InputEvent): boolean {
  switch (event.type) {
    case "key":
    case "mouse_button":
    case "joy_button":
    case "touch":
      return event.pressed;
    case "joy_motion":
      return Math.abs(event.value) >= 0.5;
    default:
      return false;
  }
}

/** Whether `event` is a held key's repeat. */
export function isEcho(event: InputEvent): boolean {
  return event.type === "key" && event.echo;
}

/** A page key event as Godot's: the key typed and where it sits. */
export function fromKeyboard(e: KeyboardEvent, pressed: boolean): KeyEvent {
  const physical = PHYSICAL[e.code] ?? 0;
  let keycode = 0;
  const named: Record<string, number> = {
    " ": KEY.SPACE,
    Escape: KEY.ESCAPE,
    Tab: KEY.TAB,
    Backspace: KEY.BACKSPACE,
    Enter: e.code === "NumpadEnter" ? KEY.KP_ENTER : KEY.ENTER,
    ArrowLeft: KEY.LEFT,
    ArrowUp: KEY.UP,
    ArrowRight: KEY.RIGHT,
    ArrowDown: KEY.DOWN,
    PageUp: KEY.PAGEUP,
    PageDown: KEY.PAGEDOWN,
    Home: KEY.HOME,
    End: KEY.END,
    Delete: KEY.DELETE,
    Insert: KEY.INSERT,
  };
  if (e.code.startsWith("Numpad") && physical !== 0) {
    keycode = physical;
  } else if (named[e.key] !== undefined) {
    keycode = named[e.key];
  } else if (/^F\d+$/.test(e.key)) {
    keycode = KEY.F1 + Number(e.key.slice(1)) - 1;
  } else if (e.key.length === 1) {
    keycode = e.key.toUpperCase().charCodeAt(0);
  } else {
    keycode = physical;
  }
  return { type: "key", keycode, physical, pressed, echo: pressed && e.repeat, shift: e.shiftKey };
}

/** A page mouse button (0 left, 1 middle, 2 right) as Godot's MouseButton. */
export function fromMouseButton(e: MouseEvent, pressed: boolean): MouseButtonEvent {
  const button = e.button === 0 ? 1 : e.button === 1 ? 3 : e.button === 2 ? 2 : e.button + 1;
  return { type: "mouse_button", button, pressed, position: new Vec2(e.clientX, e.clientY) };
}

// ---- Controllers ----

/**
 * The Gamepad API's standard layout, button by button, as Godot's
 * JoyButton (its triggers, 6 and 7, are axes in Godot: see `PadReader`).
 */
const STANDARD_BUTTONS: Record<number, number> = {
  0: JOY.A,
  1: JOY.B,
  2: JOY.X,
  3: JOY.Y,
  4: JOY.LB,
  5: JOY.RB,
  8: JOY.BACK,
  9: JOY.START,
  10: JOY.LS,
  11: JOY.RS,
  12: JOY.UP,
  13: JOY.DOWN,
  14: JOY.LEFT,
  15: JOY.RIGHT,
  16: JOY.GUIDE,
};

/** A stick moves on when it has moved this far since it last did. */
const AXIS_EPSILON = 0.02;

/** What a pad looks like to `PadReader`: the Gamepad API's own shape, or a stand-in. */
export interface PadState {
  index: number;
  connected: boolean;
  mapping?: string;
  buttons: readonly { pressed: boolean; value: number }[];
  axes: readonly number[];
}

/**
 * Reads the controllers once a frame (the Gamepad API reports state, not
 * events) and gives what changed as Godot's joypad events: a button
 * pressed or let go, a stick or trigger moved. A pad that goes away lets
 * go of everything it held, and `disconnected` names it.
 */
export class PadReader {
  private readonly last = new Map<number, { buttons: boolean[]; axes: number[] }>();
  readonly disconnected = new Signal<[number]>();
  readonly connected = new Signal<[number]>();

  constructor(private readonly pads: () => readonly (PadState | null)[] = () => (typeof navigator !== "undefined" && navigator.getGamepads ? (navigator.getGamepads() as unknown as (PadState | null)[]) : [])) {}

  /** The events since the last call. */
  poll(): (JoyButtonEvent | JoyMotionEvent)[] {
    const out: (JoyButtonEvent | JoyMotionEvent)[] = [];
    const seen = new Set<number>();
    let list: readonly (PadState | null)[] = [];
    try {
      list = this.pads();
    } catch {
      list = [];
    }
    for (const pad of list) {
      if (pad === null || pad === undefined || !pad.connected) {
        continue;
      }
      const device = pad.index;
      seen.add(device);
      let was = this.last.get(device);
      if (was === undefined) {
        was = { buttons: [], axes: [0, 0, 0, 0, 0, 0] };
        this.last.set(device, was);
        this.connected.emit(device);
      }
      pad.buttons.forEach((b, i) => {
        const down = b.pressed;
        if (i === 6 || i === 7) {
          const axis = i === 6 ? AXIS.TRIGGER_LEFT : AXIS.TRIGGER_RIGHT;
          const value = b.value;
          if (Math.abs(value - (was.axes[axis] ?? 0)) > AXIS_EPSILON || (value === 0 && was.axes[axis] !== 0)) {
            was.axes[axis] = value;
            out.push({ type: "joy_motion", device, axis, value });
          }
          return;
        }
        const button = STANDARD_BUTTONS[i];
        if (button !== undefined && down !== (was.buttons[i] ?? false)) {
          was.buttons[i] = down;
          out.push({ type: "joy_button", device, button, pressed: down });
        }
      });
      for (let axis = 0; axis < Math.min(4, pad.axes.length); axis++) {
        const value = pad.axes[axis];
        if (Math.abs(value - was.axes[axis]) > AXIS_EPSILON || (Math.abs(value) < AXIS_EPSILON && was.axes[axis] !== 0)) {
          was.axes[axis] = Math.abs(value) < AXIS_EPSILON ? 0 : value;
          out.push({ type: "joy_motion", device, axis, value: was.axes[axis] });
        }
      }
    }
    for (const device of [...this.last.keys()]) {
      if (!seen.has(device)) {
        this.last.delete(device);
        this.disconnected.emit(device);
      }
    }
    return out;
  }
}

// ---- The router ----

const MOVES = ["move_forward", "move_back", "move_left", "move_right"];

/** Actions that fire once per press: action -> [intent, argument or null]. */
export const PRESSES: Record<string, [string, number | string | null]> = {
  cancel: ["cancel", null],
  names: ["names", null],
  open_all: ["open_all", null],
  style_prev: ["style_step", -1],
  style_next: ["style_step", 1],
  style_1: ["style_pick", 1],
  style_2: ["style_pick", 2],
  style_3: ["style_pick", 3],
  style_4: ["style_pick", 4],
  style_5: ["style_pick", 5],
  style_6: ["style_pick", 6],
  style_7: ["style_pick", 7],
  style_8: ["style_pick", 8],
  style_9: ["style_pick", 9],
  zoom_in: ["zoom", 1],
  zoom_out: ["zoom", -1],
  speed_up: ["speed", 1],
  speed_down: ["speed", -1],
  viewer_prev: ["viewer_step", -1],
  viewer_next: ["viewer_step", 1],
  toggle_fpv: ["toggle_fpv", null],
  step: ["step", null],
  cycle_look: ["cycle_look", null],
  roofs: ["roofs", null],
  cam_topdown: ["camera", "topdown"],
  cam_diagonal: ["camera", "diagonal"],
  cam_street: ["camera", "street"],
  interact: ["interact", null],
  interact_alt: ["interact_alt", null],
  pause: ["pause", null],
  menu: ["menu", null],
  map: ["map", null],
  dev_panel: ["dev_panel", null],
};
/** The developer panel's intents: emitted only while `devShortcuts` is on. */
export const DEV_INTENTS = ["style_step", "style_pick", "speed", "viewer_step", "pause", "step", "camera", "open_all", "roofs"];
/** How far the right stick must move before it looks. */
export const LOOK_DEAD_ZONE = 0.2;

export class InputRouter {
  /** Left-click on the world: walk to what is under the point. */
  readonly walk_to = new Signal<[Vec2]>();
  /** The steering vector changed: x right, y down the screen, length at most 1. */
  readonly steer = new Signal<[Vec2]>();
  /** Act on the target with the verb the prompt shows (Space or A). */
  readonly interact = new Signal<[]>();
  /** Show the target's next verb on the prompt (E or Y). */
  readonly interact_alt = new Signal<[]>();
  /** Stop a walk (Backspace or B). */
  readonly cancel = new Signal<[]>();
  /** Open the game menu (Esc or Start). */
  readonly menu = new Signal<[]>();
  /** Open the map (M or the left-stick press). */
  readonly map = new Signal<[]>();
  /** Show or hide the developer panel (F3). */
  readonly dev_panel = new Signal<[]>();
  readonly names = new Signal<[]>();
  readonly open_all = new Signal<[]>();
  readonly style_step = new Signal<[number]>();
  /** A number key: the style with that 1-based index. */
  readonly style_pick = new Signal<[number]>();
  readonly zoom = new Signal<[number]>();
  readonly speed = new Signal<[number]>();
  readonly viewer_step = new Signal<[number]>();
  readonly toggle_fpv = new Signal<[]>();
  readonly pause = new Signal<[]>();
  readonly step = new Signal<[]>();
  readonly camera = new Signal<[string]>();
  readonly cycle_look = new Signal<[]>();
  readonly roofs = new Signal<[]>();

  /**
   * Whether the developer panel's shortcuts act (number keys, T/G/Y, P,
   * `.`, `+`/`-`, X, C and the viewer and style steps): on only with
   * developer tools. Off, those keys emit nothing.
   */
  devShortcuts = false;
  /** Where the held movement keys and sticks steer: x right, y down the screen. */
  steering = Vec2.ZERO;
  /** Where the right sticks look or orbit, each axis -1 to 1. */
  looking = Vec2.ZERO;
  /** Where the event being handled came from: "keys", "pointer", or "joy:N" for controller N. */
  lastSource = "";
  private worldOn = true;
  private computer = false;
  private moves = new Map<string, Map<string, number>>();
  private looks = new Map<string, Vec2>();
  private held = new Map<string, boolean>();

  /**
   * True while the world (walking, the camera, and looking) takes input; a
   * `ScreenStack` sets this false while a screen is open. Setting it false
   * drops every source's held state at once, zeroing steering and looking.
   * Held false while `computerFocus` is on, whatever sets it.
   */
  get worldEnabled(): boolean {
    return this.worldOn;
  }

  set worldEnabled(value: boolean) {
    if (value && this.computer) {
      return;
    }
    if (this.worldOn === value) {
      return;
    }
    this.worldOn = value;
    if (!value) {
      this.forgetEverySource();
    }
  }

  /** Computer mode: while the station computer is open, the router emits nothing at all. */
  get computerFocus(): boolean {
    return this.computer;
  }

  set computerFocus(value: boolean) {
    this.computer = value;
    if (value) {
      this.worldEnabled = false;
    }
  }

  /** Keys released while the window is away never arrive: let go of them (Godot's focus-out). */
  windowBlurred(): void {
    this.forget("keys");
  }

  /** A controller went away: its steering stops at once. */
  joyDisconnected(device: number): void {
    this.forget(`joy:${device}`);
  }

  handle(event: InputEvent): void {
    if (this.computer || !this.worldOn) {
      return;
    }
    const source = InputRouter.source(event);
    this.lastSource = source;
    this.trackMoves(event, source);
    this.trackLook(event, source);
    if (event.type === "mouse_button" && isActionPressed(event, "walk_target")) {
      this.walk_to.emit(event.position);
    }
    for (const action of Object.keys(PRESSES)) {
      if (this.pressed(event, source, action)) {
        const [intent, arg] = PRESSES[action];
        if (!this.devShortcuts && DEV_INTENTS.includes(intent)) {
          continue;
        }
        const signal = (this as unknown as Record<string, Signal<unknown[]>>)[intent];
        if (arg === null) {
          signal.emit();
        } else {
          signal.emit(arg);
        }
      }
    }
  }

  /** Keys share one source; each controller is its own, so it can be unplugged. */
  static source(event: InputEvent): string {
    if (event.type === "joy_button" || event.type === "joy_motion") {
      return `joy:${event.device}`;
    }
    if (event.type === "key") {
      return "keys";
    }
    return "pointer";
  }

  /** True on the event that starts a press of `action` from `source`. */
  private pressed(event: InputEvent, source: string, action: string): boolean {
    if (!isAction(event, action)) {
      return false;
    }
    const key = `${source}|${action}`;
    const down = isActionPressed(event, action, true);
    const was = this.held.get(key) ?? false;
    this.held.set(key, down);
    return down && !was;
  }

  private trackMoves(event: InputEvent, source: string): void {
    let changed = false;
    for (const action of MOVES) {
      if (isAction(event, action)) {
        let s = this.moves.get(source);
        if (s === undefined) {
          s = new Map();
          this.moves.set(source, s);
        }
        // The action's dead zone applies; a released key is 0.
        s.set(action, getActionStrength(event, action));
        changed = true;
      }
    }
    if (changed) {
      this.updateSteering();
    }
  }

  private trackLook(event: InputEvent, source: string): void {
    if (event.type !== "joy_motion") {
      return;
    }
    const v = this.looks.get(source) ?? Vec2.ZERO;
    let next: Vec2;
    if (isAction(event, "look_x")) {
      next = new Vec2(InputRouter.deadZone(event.value), v.y);
    } else if (isAction(event, "look_y")) {
      next = new Vec2(v.x, InputRouter.deadZone(event.value));
    } else {
      return;
    }
    this.looks.set(source, next);
    this.updateLooking();
  }

  static deadZone(value: number): number {
    if (Math.abs(value) < LOOK_DEAD_ZONE) {
      return 0.0;
    }
    return Math.sign(value) * ((Math.min(Math.abs(value), 1.0) - LOOK_DEAD_ZONE) / (1.0 - LOOK_DEAD_ZONE));
  }

  private updateSteering(): void {
    let x = 0;
    let y = 0;
    for (const s of this.moves.values()) {
      x += (s.get("move_right") ?? 0) - (s.get("move_left") ?? 0);
      y += (s.get("move_back") ?? 0) - (s.get("move_forward") ?? 0);
    }
    const v = limitLength(new Vec2(x, y), 1.0);
    if (v.x !== this.steering.x || v.y !== this.steering.y) {
      this.steering = v;
      this.steer.emit(v);
    }
  }

  private updateLooking(): void {
    let x = 0;
    let y = 0;
    for (const v of this.looks.values()) {
      x += v.x;
      y += v.y;
    }
    this.looking = limitLength(new Vec2(x, y), 1.0);
  }

  /** Drops everything every known source was holding. */
  private forgetEverySource(): void {
    const sources = new Set<string>([...this.moves.keys(), ...this.looks.keys()]);
    for (const key of this.held.keys()) {
      sources.add(key.split("|")[0]);
    }
    for (const source of sources) {
      this.forget(source);
    }
  }

  /** Drops everything `source` was holding. */
  private forget(source: string): void {
    this.moves.delete(source);
    this.looks.delete(source);
    for (const key of [...this.held.keys()]) {
      if (key.startsWith(source + "|")) {
        this.held.delete(key);
      }
    }
    this.updateSteering();
    this.updateLooking();
  }
}

function limitLength(v: Vec2, max: number): Vec2 {
  const len = Math.hypot(v.x, v.y);
  return len > max ? new Vec2((v.x / len) * max, (v.y / len) * max) : v;
}
