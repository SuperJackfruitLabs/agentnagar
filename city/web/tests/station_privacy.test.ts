// Follows city/godot/tests/test_station_privacy.gd, for what the web client
// has of it: the sample station, and the code. Live mode, its fake hub and
// its sign-in are the desktop app's (design, section 2), so the tests that
// drive them are not here; evidence/w6b-tests.md lists them. Godot scans
// its GDScript with comments and string literals taken out; here the
// TypeScript, by the same rules.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { Dict } from "../src/core/gd";
import { ComputerScreen } from "../src/core/station/computer_screen";
import { ManualClock, SampleSource } from "../src/core/station/sample_source";
import { DEFAULTS } from "../src/core/ui/settings";
import { StubSource } from "./station_stubs";
import { sampleFiles } from "./suite";

const SRC = join(import.meta.dirname, "..", "src");

/** A stub of a live source that may see only the stations listed. */
class SeeingStub extends StubSource {
  seen = new Set<string>();
  override maySee(stationId: string): boolean {
    return this.seen.has(stationId);
  }
}

test("look at screen is offered only where the source can see the station", () => {
  const mine = { target: "placement:bound-desk", binding: { source: "agentpod", ref: "stn_mine" } };
  const theirs = { target: "placement:their-desk", binding: { source: "agentpod", ref: "stn_theirs" } };
  const hot = { target: "seat:w1", binding: {} };
  // A live source's rule, as the computer asks it (the web client has the
  // sample alone; the rule is kept whole).
  const live = new SeeingStub();
  live.live = true;
  expect(ComputerScreen.mayWatch(mine, live, false) || ComputerScreen.mayWatch(theirs, live, false), "nothing listed yet: unknown, so not offered").toBe(false);
  expect(ComputerScreen.mayWatch(hot, live, true), "never a hot desk, live").toBe(false);
  live.seen.add("stn_mine");
  expect(ComputerScreen.mayWatch(mine, live, false), "the player's own station's desk").toBe(true);
  expect(ComputerScreen.mayWatch(theirs, live, false), "not a desk bound to a station the player cannot see").toBe(false);
  live.seen.clear();
  expect(ComputerScreen.mayWatch(mine, live, false), "forgotten: not offered").toBe(false);
  const sample = new SampleSource(sampleFiles(), new ManualClock());
  expect(ComputerScreen.mayWatch(hot, sample, true), "the sample: where an agent sits").toBe(true);
  expect(ComputerScreen.mayWatch(hot, sample, false) || ComputerScreen.mayWatch(mine, sample, false), "and nowhere else").toBe(false);
  expect(ComputerScreen.mayWatch(hot, null, true) && !ComputerScreen.mayWatch(hot, null, false), "before the recording is in, the sample's rule").toBe(true);
});

/** `text` with its comments taken out: `//` to the line's end and `/* … *\/`, outside strings. */
export function codeOf(text: string): string {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote !== "") {
      out += ch;
      if (ch === "\\") {
        out += text[i + 1] ?? "";
        i += 1;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") {
        i += 1;
      }
      out += "\n";
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const skipped = text.slice(i, end < 0 ? text.length : end + 2);
      out += skipped.replace(/[^\n]/g, "");
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    }
    out += ch;
  }
  return out;
}

const LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

/** `code` (comments already out) with every string literal emptied. */
export function withoutLiterals(code: string): string {
  return code.replace(LITERAL, '""');
}

/** The string literals in `code` (comments already out). */
function literalsOf(code: string): string[] {
  return [...code.matchAll(LITERAL)].map((m) => m[0]);
}

function scriptsUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      out.push(...scriptsUnder(path));
    } else if (name.endsWith(".ts")) {
      out.push(path);
    }
  }
  return out;
}

/**
 * What code may not do to reach the city, each with why: the world and
 * whatever holds it (main's driver, the player, the interaction path), and
 * the page's top, from which main could be found.
 */
const REACHING_THE_CITY: [RegExp, string][] = [
  [/\b(CityWorld|WorldDriver|InteractionController|Player|Main|CityModule)\b/g, "a class that holds or drives the world"],
  [/\b(world|driver|player|interaction)\b/g, "the world, or what holds it"],
  [/\b(window|globalThis|self)\s*\.\s*city\b|\bgetElementById\b/g, "the page's top, where main is"],
];

test("the station code names no city server and never reaches the world", () => {
  const station = join(SRC, "core", "station");
  const paths = scriptsUnder(station);
  expect(paths.length >= 25, `every station script is read: ${paths.length}`).toBe(true);
  const addresses = /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|localhost/;
  const allowed = ['"http://"', '"https://"', '"ws://"', '"wss://"', '"://"', '"127.0.0.1"', '"::1"', '"localhost"'];
  for (const path of paths) {
    const file = path.slice(path.lastIndexOf("/") + 1);
    let code = codeOf(readFileSync(path, "utf8"));
    expect(code.trim().length > 0, `${path} reads`).toBe(true);
    // The terminal's grid runs in the world's module, by its own exports
    // only (term_grid.ts, which this holds below): the computer is handed
    // the module for it and for nothing else.
    if (file === "computer_screen.ts" || file === "terminal_app.ts") {
      code = code.replace(/\bCityModule\b/g, "TermModule");
    }
    const bare = withoutLiterals(code);
    for (const [pattern, why] of REACHING_THE_CITY) {
      for (const found of bare.matchAll(pattern)) {
        expect.fail(`${file} reaches for ${why}: ${found[0]}`);
      }
    }
    for (const literal of literalsOf(code)) {
      for (const name of ["CityWorld", "WorldDriver", "window.city"]) {
        expect(literal.includes(name), `${file} names ${name} in a literal`).toBe(false);
      }
      // The game's own files (res://, user://) are no address.
      if (literal.startsWith('"res://') || literal.startsWith('"user://')) {
        continue;
      }
      if (literal.includes("://") || addresses.test(literal)) {
        expect(allowed.includes(literal), `${file} names an address: ${literal}`).toBe(true);
      }
    }
    for (const found of code.matchAll(/getValue\(\s*"(\w+)"/g)) {
      expect(found[1], `${file} reads only the station settings`).toBe("station");
    }
  }
  // The terminal's grid reaches the module by its terminal exports alone.
  const grid = codeOf(readFileSync(join(SRC, "core", "term_grid.ts"), "utf8"));
  for (const found of grid.matchAll(/\.wasm\.(\w+)/g)) {
    expect(found[1].startsWith("city_term_"), `term_grid.ts calls only the terminal's exports: ${found[1]}`).toBe(true);
  }
  for (const found of grid.matchAll(/\.call\(\s*"(\w+)"/g)) {
    expect(found[1].startsWith("city_term_"), `term_grid.ts calls only the terminal's exports: ${found[1]}`).toBe(true);
  }
  // The rule itself catches what it should.
  const bad = withoutLiterals(codeOf('const w = window.city.driver.world;\n'));
  let caught = 0;
  for (const [pattern] of REACHING_THE_CITY) {
    if (new RegExp(pattern.source).test(bad)) {
      caught += 1;
    }
  }
  expect(caught, "the rules catch a reach for main through the page").toBe(2);
  expect(withoutLiterals(codeOf('label.textContent = "the player\'s world"; // the world\n')).includes("world"), "and not a player's word in a label, nor a comment").toBe(false);
  for (const [section, keys] of Object.entries(DEFAULTS)) {
    for (const key of Object.keys(keys as Dict)) {
      expect(key.toLowerCase().includes("server"), `no setting names a server: ${section}/${key}`).toBe(false);
    }
  }
  expect(Object.keys(DEFAULTS.station), "the station's addresses: the hub, Superpipeline and the console").toEqual(["live", "hub_url", "superpipeline_url", "console_url", "client_id"]);

  // main.ts: the station computer's section, and every handler main
  // connects to the computer.
  const mainText = readFileSync(join(SRC, "main.ts"), "utf8");
  const header = mainText.indexOf("// ---- The station computer ----");
  expect(header > 0, "main's station section").toBe(true);
  const end = mainText.indexOf("\n  // ---- ", header + 1);
  const section = withoutLiterals(codeOf(mainText.slice(header, end)));
  for (const handler of ["onUseBegan", "onUseEnded", "onWatchRequested", "mayWatch", "followWatch", "openComputer", "onComputerLeft", "onComputerClosed", "showScreens"]) {
    expect(new RegExp(`\\b${handler}\\(`).test(section), `main's ${handler} is checked`).toBe(true);
  }
  const callsTheWorld = /\bdriver\b(?!\s*\.\s*module\b)|\bworld\b|\bplayer\s*\.\s*(\w+)\s*\(|\binteraction\b/g;
  for (const found of section.matchAll(callsTheWorld)) {
    expect.fail(`main's station section calls the world: ${found[0]}`);
  }
  // The module handed to the computer, for the terminal's grid, once.
  expect((section.match(/\bdriver\s*\.\s*module\b/g) ?? []).length, "the world's module, for the terminal's grid alone").toBe(1);
  expect((section.match(/\bstopUsingAt\(/g) ?? []).length, "the one call towards the world: standing up, as the computer is left").toBe(1);
});
