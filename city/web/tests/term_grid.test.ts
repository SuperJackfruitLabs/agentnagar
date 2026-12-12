// Follows city/godot/tests/test_term_grid.gd, through the world module's
// city_term_* exports (src/core/term_grid.ts). The last test has no Godot
// counterpart: it feeds the sample station's own terminal recording through
// the module and holds the cells it shows, so a change to the parser or to
// the recording is seen here as well as in the Rust crates' tests.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { TermGrid } from "../src/core/term_grid";
import { CITY, cityModule } from "./suite";

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

/**
 * Bytes like an asciicast's first "o" (output) events: a green shell
 * prompt, a command, and an inverse-video status line, with the cursor left
 * where it landed.
 */
function firstFrames(): Uint8Array {
  return utf8("\u001b[32m$ \u001b[0mls\r\n" + "\u001b[1;7m README \u001b[0m\r\n");
}

/**
 * What the sample's recording leaves on an 80 by 24 screen, each row's text
 * with its trailing blanks cut: the second test run's end, then `git
 * status`. The wrapped line is the grid's own wrap at 80 columns.
 */
const LAST_SCREEN = [
  "     Running tests/count.rs (target/debug/deps/count-9c1f7a3e2b5d8064)",
  "",
  "running 7 tests",
  "test blank_lines_hold_no_words ... ok",
  "test counts_characters_not_bytes ... ok",
  "test counts_lines_by_their_newlines ... ok",
  "test counts_words_split_by_spaces ... ok",
  "test counts_words_split_by_tabs ... ok",
  "test empty_text_counts_nothing ... ok",
  "test text_that_is_not_utf8_still_counts ... ok",
  "",
  "test result: ok. 7 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; fini",
  "shed in 0.00s",
  "",
  "   Doc-tests tally",
  "",
  "running 0 tests",
  "",
  "test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; fini",
  "shed in 0.00s",
  "",
  "sample@sample-node:/workspace/tally$ git status --short",
  " M src/lib.rs",
  "sample@sample-node:/workspace/tally$",
];

async function grid(): Promise<TermGrid> {
  return new TermGrid(await cityModule());
}

function joined(t: TermGrid, row: number): string {
  return t
    .rowRuns(row)
    .map((r) => r.text)
    .join("");
}

describe("term grid", () => {
  test("extension loads", async () => {
    const m = await cityModule();
    expect(typeof m.wasm.city_term_new, "the module has the terminal grid; run city/scripts/build-web.sh").toBe("function");
  });

  test("setup reports its size", async () => {
    const t = await grid();
    t.setup(80, 24);
    expect(t.size(), "cols, then rows").toEqual({ x: 80, y: 24 });
    t.free();
  });

  test("feeding an asciicasts first frames reads back as runs", async () => {
    const t = await grid();
    t.setup(20, 3);
    t.feed(firstFrames());

    const promptRuns = t.rowRuns(0);
    expect(promptRuns.length, "the coloured prompt and the reset split into runs").toBeGreaterThanOrEqual(2);
    for (const key of ["text", "fg", "bg", "bold", "italic", "underline", "inverse"]) {
      expect(promptRuns[0], "a run carries every field").toHaveProperty(key);
    }
    expect(promptRuns[0]?.text, "the prompt itself").toBe("$ ");
    expect(promptRuns[0]?.fg, "its own colour, not the default").not.toEqual([0, 0, 0, 0]);

    const statusRuns = t.rowRuns(1);
    const line = statusRuns.map((r) => r.text).join("");
    expect(line.trim().startsWith("README"), `the status line: ${line}`).toBe(true);
    expect(statusRuns[0]?.inverse, "the status word is inverse video").toBe(true);
    t.free();
  });

  test("changed rows are reported once and then cleared", async () => {
    const t = await grid();
    t.setup(10, 2);
    expect(t.changedRows(), "the first paint is the whole blank screen").toEqual([0, 1]);
    expect(t.changedRows(), "nothing changed since the last read").toEqual([]);

    t.feed(utf8("hi"));
    expect(t.changedRows(), "only the row actually touched").toEqual([0]);
    t.free();
  });

  test("cursor visibility and the osc title", async () => {
    const t = await grid();
    t.setup(10, 2);
    t.feed(firstFrames());
    expect(t.cursorVisible(), "visible by default").toBe(true);

    t.feed(utf8("\u001b]0;Station Shell\u0007"));
    expect(t.title()).toBe("Station Shell");
    t.free();
  });

  test("setup and resize clamp invalid sizes without crashing", async () => {
    let t = await grid();
    t.setup(0, 24);
    t.feed(utf8("hi"));
    expect(t.size().x, "cols clamped to at least one").toBeGreaterThanOrEqual(1);

    t = await grid();
    t.setup(80, 0);
    t.feed(utf8("hi"));
    expect(t.size().y, "rows clamped to at least two").toBeGreaterThanOrEqual(2);

    t = await grid();
    t.setup(70000, 24);
    t.feed(utf8("hi"));
    expect(t.size().x, "cols clamped to u16::MAX").toBeLessThanOrEqual(65535);

    t = await grid();
    t.setup(10, 10);
    t.resize(0, 0);
    t.feed(utf8("more text than a single cell can hold"));
    expect(t.size().x >= 1 && t.size().y >= 2, "resize clamps too").toBe(true);

    t = await grid();
    t.setup(10, 10);
    t.resize(-5, -5);
    t.feed(utf8("more text than a single cell can hold"));
    expect(t.size().x >= 1 && t.size().y >= 2, "a negative resize clamps too").toBe(true);
  });

  test("row runs is empty for a row far out of range", async () => {
    const t = await grid();
    t.setup(10, 2);
    t.feed(utf8("hi"));

    expect(t.rowRuns(999999), "far beyond the grid's own row count").toEqual([]);
    expect(t.rowRuns(2147483647), "i32::MAX, not just a large row").toEqual([]);
    expect(t.rowRuns(-1), "still refused, as before").toEqual([]);
    expect(t.rowRuns(0).length, "an in-range row still works").toBeGreaterThan(0);
    t.free();
  });

  test("resize reports its new size and keeps content", async () => {
    const t = await grid();
    t.setup(10, 2);
    t.feed(utf8("hi"));
    t.resize(20, 4);
    expect(t.size()).toEqual({ x: 20, y: 4 });
    const line = joined(t, 0);
    expect(line.startsWith("hi"), `the resize kept the row's content: ${line}`).toBe(true);
    t.free();
  });

  test("the sample terminals recording shows the same cells", async () => {
    // Every output event of the recording, fed one by one as the sample's
    // stream sends them, onto the 80 by 24 grid the recording was made on.
    const cast = readFileSync(join(CITY, "godot", "sample_station", "terminal.cast"), "utf8");
    const t = await grid();
    t.setup(80, 24);
    for (const line of cast.split("\n").slice(1)) {
      if (line === "") {
        continue;
      }
      const event = JSON.parse(line) as [number, string, string];
      if (event[1] === "o") {
        t.feed(utf8(event[2]));
      }
    }
    const screen: string[] = [];
    for (let row = 0; row < 24; row++) {
      const runs = t.rowRuns(row);
      expect(
        runs.reduce((n, r) => n + r.cells, 0),
        `row ${row}'s runs cover it exactly`,
      ).toBe(80);
      screen.push(joined(t, row).trimEnd());
    }
    expect(screen, "the recording's last screen, cell for cell as Godot's TermGrid shows it").toEqual(LAST_SCREEN);
    expect(t.cursor(), "after the last prompt").toEqual({ x: 37, y: 23 });
    expect(t.cursorVisible()).toBe(true);
    expect(t.title()).toBe("");
    // The prompt: the user and node in bold green, the path in bold blue.
    const prompt = t.rowRuns(23);
    expect(prompt[0]).toMatchObject({ text: "sample@sample-node", bold: true, fg: [0, 205, 0, 255], bg: [0, 0, 0, 0] });
    expect(prompt[2]).toMatchObject({ text: "/workspace/tally", bold: true, fg: [0, 0, 238, 255] });
    t.scrollback(12);
    expect(t.scrollbackOffset(), "history to scroll back into").toBe(12);
    expect(t.cursorVisible(), "the live cursor hides in history").toBe(false);
    t.free();
  });
});
