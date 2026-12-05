// @vitest-environment happy-dom
// Same bytes, same cells, on screen: the sample station's own terminal
// recording fed through the Terminal app (terminal_app.ts), a frame at a
// time as its stream would send it, and what the page shows held, cell for
// cell, against a `TermGrid` fed the same bytes on its own. This follows no
// GDScript test: Godot draws its rows itself, and term_grid.test.ts holds
// the grid alone; here the app's elements are read back as a reader would
// see them: each row's text, each run's column and width in cells, its
// colours, face and underline, and the cursor's cell, live and scrolled
// back.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { StationApp } from "../src/core/station/app";
import { LEGIBLE, TerminalApp } from "../src/core/station/apps/terminal_app";
import { TermGrid } from "../src/core/term_grid";
import type { UiTheme } from "../src/core/ui/ui_theme";
import { StubSource, close, frame, open, resetStepped, stationModule, stationRow } from "./station_stubs";
import { CITY } from "./suite";

beforeEach(() => resetStepped());

/** Holds every row the app shows against `grid`'s: text, cells, colours and faces. */
function expectSameCells(app: TerminalApp, grid: TermGrid, what: string): void {
  const ui = app.ui as UiTheme;
  const ink = ui.colour("ink");
  const paper = ui.colour("panel").withAlpha(1);
  const rows = grid.size().y;
  expect(app.rowViews.length, `${what}: a row element a grid row`).toBe(rows);
  for (let row = 0; row < rows; row++) {
    const runs = grid.rowRuns(row);
    const spans = [...app.rowViews[row].querySelectorAll("span")];
    expect(spans.length, `${what}, row ${row}: a span a run`).toBe(runs.length);
    expect(app.rowViews[row].textContent, `${what}, row ${row}: the text a reader selects`).toBe(runs.map((r) => r.text).join(""));
    let x = 0;
    runs.forEach((run, i) => {
      const span = spans[i];
      x += parseFloat(span.style.marginLeft || "0");
      const at = `${what}, row ${row}, column ${run.col}`;
      expect(span.textContent, `${at}: its text`).toBe(run.text);
      expect(x / app.cellSize.x, `${at}: where it starts`).toBeCloseTo(run.col, 6);
      const width = parseFloat(span.style.width);
      expect(width / app.cellSize.x, `${at}: its cells`).toBeCloseTo(run.cells, 6);
      x += width;
      const [fg, bg] = TerminalApp.runColours(run, ink, paper);
      expect(span.style.color, `${at}: its ink`).toBe(StationApp.legible(fg, bg, LEGIBLE).css());
      expect(span.style.background === "" ? paper.css() : span.style.background, `${at}: its paper`).toBe(bg.equals(paper) ? paper.css() : bg.css());
      expect(span.style.fontWeight === "bold", `${at}: bold`).toBe(run.bold);
      expect(span.style.fontStyle === "italic", `${at}: italic`).toBe(run.italic);
      expect(span.style.textDecoration === "underline", `${at}: underline`).toBe(run.underline);
    });
  }
  const cursor = grid.cursor();
  expect(app.cursorView.hidden, `${what}: the cursor shows as the grid says`).toBe(!grid.cursorVisible());
  expect(parseFloat(app.cursorView.style.left), `${what}: the cursor's column`).toBeCloseTo(cursor.x * app.cellSize.x, 6);
  expect(parseFloat(app.cursorView.style.top), `${what}: the cursor's row`).toBeCloseTo(cursor.y * app.cellSize.y, 6);
}

test("the sample terminal's recording shows the same cells on screen", async () => {
  const cast = readFileSync(join(CITY, "godot", "sample_station", "terminal.cast"), "utf8");
  const source = new StubSource();
  // Watching keeps the shell's 80 by 24, the size the recording was made at.
  const app = (await open("terminal", source, stationRow(), true)) as TerminalApp;
  const shell = source.terminals[0];
  shell.open();
  frame();
  const grid = new TermGrid(await stationModule());
  grid.setup(80, 24);
  let fed = 0;
  for (const line of cast.split("\n").slice(1)) {
    if (line === "") {
      continue;
    }
    const event = JSON.parse(line) as [number, string, string];
    if (event[1] !== "o") {
      continue;
    }
    const bytes = new TextEncoder().encode(event[2]);
    shell.data.emit(bytes);
    grid.feed(bytes);
    frame();
    fed += 1;
    if (fed % 25 === 0) {
      grid.changedRows();
      expectSameCells(app, grid, `after ${fed} writes`);
    }
  }
  grid.changedRows();
  expectSameCells(app, grid, "the recording's last screen");
  expect(app.screenText().includes("git status --short"), "the recording played to its end").toBe(true);

  // Scrolled back 12 lines, as the grid's own test reads it.
  for (let i = 0; i < 4; i++) {
    app.view.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, deltaMode: 0, cancelable: true }));
  }
  grid.scrollback(12);
  grid.changedRows();
  expect(app.scrollback, "four notches back").toBe(12);
  expectSameCells(app, grid, "scrolled back 12 lines");
  grid.free();
  close(app);
});
