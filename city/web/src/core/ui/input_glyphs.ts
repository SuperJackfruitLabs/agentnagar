// Follows city/godot/core/ui/input_glyphs.gd.
//
// Tracks whether the player last touched the keyboard and mouse or a game
// controller, and labels input actions for whichever device is current.
// The HUD asks it for a key's name or a controller icon rather than hard
// coding either; call `note` with every input event the client sees, and
// its `device` (and the events it later reports through `label` and
// `icon`) follow along. A touch counts as the keyboard and mouse: the
// hints name keys, as Godot's do on a touch screen.
//
// An icon here is the address of the glyph's SVG (core/ui/glyphs in the
// Godot project, served at `glyphsUrl`), where Godot returns the texture.

import type { InputEvent } from "../input_router";
import { AXIS, InputMap, keycodeString } from "../input_router";
import { Signal } from "./screen";

/** A path swipe or stick tilt this small is noise, not a device switch. */
export const MOUSE_MOTION_PIXELS = 4.0;
export const STICK_MOTION_THRESHOLD = 0.5;

/**
 * Shorter or plainer names for keys whose Godot name is long or spelled
 * out: "Esc", not "Escape"; ".", not "Period".
 */
export const KEY_SHORT_NAMES: Record<string, string> = {
  Escape: "Esc",
  PageUp: "Page Up",
  PageDown: "Page Down",
  Period: ".",
  Comma: ",",
  Equal: "=",
  Minus: "-",
  Slash: "/",
  BracketLeft: "[",
  BracketRight: "]",
  QuoteLeft: "`",
};

/** Godot's `JoyButton` indices 0-14, in order. */
export const BUTTON_NAMES = ["A", "B", "X", "Y", "Back", "Guide", "Start", "LS", "RS", "LB", "RB", "D-pad Up", "D-pad Down", "D-pad Left", "D-pad Right"];

/**
 * The glyph file (under `glyphs/`, without the extension) for each of the
 * same indices. Index 5 (Guide) has no glyph; the button is not bound to
 * anything in this game.
 */
export const BUTTON_GLYPHS = ["a", "b", "x", "y", "back", "", "start", "ls", "rs", "lb", "rb", "dpad_up", "dpad_down", "dpad_left", "dpad_right"];

/** Every glyph file the hints and prompt may show, for the build to copy. */
export const GLYPH_FILES = [...BUTTON_GLYPHS.filter((g) => g !== ""), "lt", "rt", "dpad"];

export class InputGlyphs {
  /** "keys" or "pad". */
  device = "keys";
  /** Fires once, after `device` changes, naming the new value. */
  readonly device_changed = new Signal<[string]>();
  /** Where the glyphs are served. */
  glyphsUrl = "glyphs";

  /**
   * Reads one input event and updates `device` when it clearly comes from
   * a keyboard/mouse or a controller. A key press, a mouse click, a touch or
   * a mouse move past `MOUSE_MOTION_PIXELS` means "keys"; a joypad button,
   * or joypad motion past `STICK_MOTION_THRESHOLD`, means "pad". Anything
   * smaller (a twitch of stick drift) or unrecognised is left alone.
   */
  note(event: InputEvent): void {
    const target = InputGlyphs.deviceFor(event);
    if (target !== "" && target !== this.device) {
      this.device = target;
      this.device_changed.emit(this.device);
    }
  }

  private static deviceFor(event: InputEvent): string {
    switch (event.type) {
      case "key":
      case "mouse_button":
      case "touch":
        return "keys";
      case "mouse_motion":
        return Math.hypot(event.relative.x, event.relative.y) > MOUSE_MOTION_PIXELS ? "keys" : "";
      case "joy_button":
        return "pad";
      case "joy_motion":
        return Math.abs(event.value) > STICK_MOTION_THRESHOLD ? "pad" : "";
      default:
        return "";
    }
  }

  /**
   * The name of `action`'s first event for the current device: a key's
   * printable name (its Godot name, shortened by `KEY_SHORT_NAMES`) for
   * "keys", or the pressed button's name for "pad". "" when the action has
   * no matching event.
   */
  label(action: string): string {
    const events = InputMap.actionGetEvents(action);
    if (this.device === "pad") {
      for (const e of events) {
        if (e.type === "joy_button") {
          const name = InputGlyphs.buttonName(e.button);
          if (name !== "") {
            return name;
          }
        } else if (e.type === "joy_motion") {
          const trigger = e.axis === AXIS.TRIGGER_LEFT ? "LT" : e.axis === AXIS.TRIGGER_RIGHT ? "RT" : "";
          if (trigger !== "") {
            return trigger;
          }
        }
      }
      return "";
    }
    for (const e of events) {
      if (e.type === "key") {
        const code = e.physical !== undefined && e.physical !== 0 ? e.physical : (e.keycode ?? 0);
        if (code !== 0) {
          const name = keycodeString(code);
          return KEY_SHORT_NAMES[name] ?? name;
        }
      } else if (e.type === "mouse_button") {
        return InputGlyphs.mouseButtonLabel(e.button);
      }
    }
    return "";
  }

  private static mouseButtonLabel(button: number): string {
    switch (button) {
      case 1:
        return "Click";
      case 2:
        return "Right Click";
      case 3:
        return "Middle Click";
      case 4:
        return "Scroll Up";
      case 5:
        return "Scroll Down";
      default:
        return `Mouse ${button}`;
    }
  }

  /**
   * The glyph for `action`'s first pad-shaped event, or null on the
   * keyboard/mouse (those are drawn as a keycap of `label`'s text instead)
   * or when the action has no such event.
   */
  icon(action: string): string | null {
    if (this.device !== "pad") {
      return null;
    }
    for (const e of InputMap.actionGetEvents(action)) {
      if (e.type === "joy_button") {
        const file = e.button >= 0 && e.button < BUTTON_GLYPHS.length ? BUTTON_GLYPHS[e.button] : "";
        if (file !== "") {
          return `${this.glyphsUrl}/${file}.svg`;
        }
      } else if (e.type === "joy_motion") {
        const file = e.axis === AXIS.TRIGGER_LEFT ? "lt" : e.axis === AXIS.TRIGGER_RIGHT ? "rt" : "";
        if (file !== "") {
          return `${this.glyphsUrl}/${file}.svg`;
        }
      }
    }
    return null;
  }

  /**
   * The name of `JoyButton` index `index`: A, B, X, Y, Back, Guide, Start,
   * LS, RS, LB, RB, or "D-pad Up" and the other three directions. "" when
   * `index` is out of range.
   */
  static buttonName(index: number): string {
    return index >= 0 && index < BUTTON_NAMES.length ? BUTTON_NAMES[index] : "";
  }
}
