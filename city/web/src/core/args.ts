// Follows city/godot/core/args.gd.
//
// The launch options, given in the page's query string with the names and
// meanings the Godot client takes after `--`:
//   ?style=voxel&as=none&crowd=60&camera=street&ticks=330
// A flag with no value is given bare: `?dev`, `?open-all`. `--as` is who
// joins: `registered` (the default), `observer`, or `none` to watch without
// a player; `--look=OUTFIT,HAIR` is the player's look. `--viewer` defaults
// to the player's own view (public without a player). `play` is true when
// any of `--as`, `--look`, `--style`, `--camera`, `--fpv`, `--capture` or
// `--viewer` was given, which in Godot skips the title.
//
// `capture` is not a browser option (the capture tool drives the page), and
// the options of later phases are parsed but not yet acted on: `notSupported`
// names them, so the page can say so rather than ignore them silently.

export interface Options {
  style: string;
  viewer: string;
  operator: boolean;
  seed: number;
  crowd: number;
  ticks: number;
  capture: string;
  speed: number;
  camera: string;
  open_all: boolean;
  no_hud: boolean;
  fpv: boolean;
  fps: number;
  fpv_in_2d: string;
  as: string;
  look: string;
  dev: boolean;
  title: boolean;
  play: boolean;
  open_menu: boolean;
  map: boolean;
  place: string;
}

const FLAGS = ["operator", "open-all", "no-hud", "fpv", "dev", "title", "open-menu", "map"];
const NUMBERS = ["seed", "crowd", "ticks", "speed", "fps"];
const PLAY_VALUES = ["style", "viewer", "capture", "camera", "as", "look"];
const OTHER_VALUES = ["fpv-in-2d", "place"];

/** GDScript's int(String): the leading integer, or 0. */
function toInt(v: string): number {
  const m = /^\s*[+-]?\d+/.exec(v);
  return m ? parseInt(m[0], 10) : 0;
}

/**
 * Whether a launch with `options` opens on the title: `--title` forces it;
 * otherwise any play argument goes straight to play, and so do test runs
 * and tools (`testOrTool`), whatever they pass.
 */
export function showsTitle(options: Options, testOrTool: boolean): boolean {
  return options.title || !(options.play || testOrTool);
}

/** Parses `args` as the Godot client does its user arguments. */
export function parse(args: readonly string[]): Options {
  const o: Options = {
    style: "",
    viewer: "",
    operator: false,
    seed: 7,
    crowd: 60,
    ticks: 0,
    capture: "",
    speed: 1,
    camera: "",
    open_all: false,
    no_hud: false,
    fpv: false,
    fps: -1,
    fpv_in_2d: "offer",
    as: "registered",
    look: "0,0",
    dev: false,
    title: false,
    play: false,
    open_menu: false,
    map: false,
    place: "",
  };
  for (const a of args) {
    if (a === "--operator") {
      o.operator = true;
    } else if (a === "--open-all") {
      o.open_all = true;
    } else if (a === "--no-hud") {
      o.no_hud = true;
    } else if (a === "--fpv") {
      o.fpv = true;
      o.play = true;
    } else if (a === "--dev") {
      o.dev = true;
    } else if (a === "--title") {
      o.title = true;
    } else if (a === "--open-menu") {
      o.open_menu = true;
    } else if (a === "--map") {
      o.map = true;
    } else if (a.startsWith("--") && a.includes("=")) {
      const k = a.slice(2, a.indexOf("="));
      const v = a.slice(a.indexOf("=") + 1);
      if (k === "seed" || k === "crowd" || k === "ticks" || k === "speed" || k === "fps") {
        o[k] = toInt(v);
      } else if (k === "style" || k === "viewer" || k === "capture" || k === "camera" || k === "as" || k === "look") {
        o[k] = v;
        o.play = true;
      } else if (k === "fpv-in-2d") {
        o.fpv_in_2d = v;
      } else if (k === "place") {
        o.place = v;
        o.map = true;
      }
    }
  }
  if (o.camera === "fpv") {
    o.camera = "";
    o.fpv = true;
  }
  return o;
}

/**
 * A page's query string as the arguments `parse` takes: `?style=voxel&dev`
 * is `["--style=voxel", "--dev"]`.
 */
export function fromQuery(search: string): string[] {
  const out: string[] = [];
  const query = search.startsWith("?") ? search.slice(1) : search;
  for (const part of query.split("&")) {
    if (part === "") {
      continue;
    }
    const eq = part.indexOf("=");
    const decode = (s: string): string => {
      try {
        return decodeURIComponent(s.replace(/\+/g, " "));
      } catch {
        return s;
      }
    };
    out.push(eq < 0 ? "--" + decode(part) : "--" + decode(part.slice(0, eq)) + "=" + decode(part.slice(eq + 1)));
  }
  return out;
}

/** The arguments `parse` would pass over without a word: no option has that name or shape. */
export function unknown(args: readonly string[]): string[] {
  const out: string[] = [];
  for (const a of args) {
    const name = a.slice(2).split("=")[0];
    const valued = a.includes("=");
    const known = valued ? NUMBERS.includes(name) || PLAY_VALUES.includes(name) || OTHER_VALUES.includes(name) : FLAGS.includes(name);
    if (!a.startsWith("--") || !known) {
      out.push(a.startsWith("--") ? a.slice(2) : a);
    }
  }
  return out;
}

/**
 * What of `args` this phase of the web client parses but does not act on
 * yet, each as a line to show: the player, first person, the title, menus,
 * the map, the developer panel and the frame cap come in later phases, and
 * `capture` is the capture tool's work in a browser.
 */
export function notSupported(args: readonly string[], styles: readonly string[]): string[] {
  const out: string[] = [];
  for (const a of args) {
    if (!a.startsWith("--")) {
      continue;
    }
    const name = a.slice(2).split("=")[0];
    const value = a.includes("=") ? a.slice(a.indexOf("=") + 1) : "";
    switch (name) {
      case "as":
        if (value !== "none") {
          out.push(`as=${value}: joining as a player is not in this build yet; watching instead`);
        }
        break;
      case "look":
        out.push("look: the player's look is not in this build yet");
        break;
      case "fpv":
      case "fpv-in-2d":
        out.push(`${name}: first person is not in this build yet`);
        break;
      case "camera":
        if (value === "fpv") {
          out.push("camera=fpv: first person is not in this build yet");
        }
        break;
      case "capture":
        out.push("capture: not a browser option; the capture tool drives the page (tools/capture.mjs)");
        break;
      case "dev":
        out.push("dev: the developer panel is not in this build yet; its keys act (P pause, . step, + and - speed, T G Y cameras, X open all, C roofs, N names, V viewer)");
        break;
      case "title":
        out.push("title: the title screen is not in this build yet");
        break;
      case "open-menu":
        out.push("open-menu: the game menu is not in this build yet");
        break;
      case "map":
      case "place":
        out.push(`${name}: the map is not in this build yet`);
        break;
      case "fps":
        out.push("fps: a browser paces its own frames; the frame cap is not in this build");
        break;
      case "style":
        if (value !== "" && !styles.includes(value)) {
          out.push(`style=${value}: this build draws ${styles.join(", ")} only`);
        }
        break;
      default:
        break;
    }
  }
  return out;
}
