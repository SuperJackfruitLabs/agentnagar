// Follows city/godot/core/map/map_theme.gd.
//
// What only the map needs from a style, read from its `style.json`'s `map`
// block: the time its base picture is drawn at, the colour round that
// picture, the pins' shape, the label plates' colours and case, whether a
// scale bar shows, whether pins and plates glow, and the exposure the
// picture is drawn at (StylePack.mapExposure reads it). Any key a style
// leaves out takes its value from `DEFAULT`. The panels, buttons and fonts
// round the map come from the style's `ui` skin (UiTheme), not from here,
// and the four category colours and icons never change with a style.

import type { Dict } from "../gd";
import { Color, capitalize } from "../ui/ui_theme";

/** The pin shapes a style may ask for: a round badge, a teardrop, or a pixel-grid square (pixel art's). */
export const PINS = ["badge", "drop", "square"];

/** The map block a style without one gets (spec section 6's example). */
export const DEFAULT: Dict = {
  minutes: 720,
  letterbox: "#F4F1EA",
  pin: "badge",
  plate: { fill: "#FFFFFF", ink: "#2B2B33", case: "upper", radius: 4 },
  scale_bar: false,
  glow: false,
  exposure: 1.0,
};

export class MapTheme {
  static readonly PINS = PINS;
  static readonly DEFAULT = DEFAULT;

  /** The style's block, merged over `DEFAULT`. */
  spec: Dict = {};
  /** The minute of the day the base picture is drawn at. */
  minutes = 720;
  /** The colour round the base picture, and behind it while none has come. */
  letterbox = Color.hex("#F4F1EA");
  /** One of `PINS`. */
  pin = "badge";
  /** The label plates' merged block: fill, ink, case and radius as written. */
  plate: Dict = {};
  plateFill = new Color(1, 1, 1, 1);
  plateInk = Color.hex("#2B2B33");
  /** `upper`, `lower` or `title`; anything else leaves a name as it is. */
  plateCase = "upper";
  /** The plates' corner radius, in pixels. */
  plateRadius = 4;
  /** Whether a 50 m scale bar shows. */
  scaleBar = false;
  /** Whether pins and plates have a soft halo (neon's). */
  glow = false;
  /** How much brighter than the world the base picture is drawn. */
  exposure = 1.0;

  /** The theme from a style's whole `style.json` (its `map` block, if any). */
  static fromStyle(style: Dict): MapTheme {
    const t = new MapTheme();
    t.spec = structuredClone(DEFAULT);
    const block: Dict = style?.map ?? {};
    for (const key of Object.keys(block)) {
      const value = block[key];
      if (key === "plate" && value !== null && typeof value === "object" && !Array.isArray(value)) {
        t.spec.plate = { ...t.spec.plate, ...value };
      } else {
        t.spec[key] = value;
      }
    }
    t.minutes = Math.trunc(Number(t.spec.minutes));
    t.letterbox = Color.hex(String(t.spec.letterbox));
    t.pin = PINS.includes(String(t.spec.pin)) ? String(t.spec.pin) : "badge";
    t.plate = t.spec.plate;
    t.plateFill = Color.hex(String(t.plate.fill));
    t.plateInk = Color.hex(String(t.plate.ink));
    t.plateCase = String(t.plate.case);
    t.plateRadius = Math.trunc(Number(t.plate.radius));
    t.scaleBar = Boolean(t.spec.scale_bar);
    t.glow = Boolean(t.spec.glow);
    t.exposure = Number(t.spec.exposure);
    return t;
  }

  /** A place's name as the plates letter it. */
  plateText(text: string): string {
    switch (this.plateCase) {
      case "upper":
        return text.toUpperCase();
      case "lower":
        return text.toLowerCase();
      case "title":
        return capitalize(text);
      default:
        return text;
    }
  }
}
