// Follows city/godot/tools/collision_audit.gd.
//
// The collision audit, run by hand (tools/collision_audit/audit.ts is the
// library; tests/collision_audit.test.ts gates every style this build
// draws with it):
//   node tools/collision_audit.mjs [options]
// Options:
//   --audit-style=<style>   one style (default: every style this build draws)
//   --audit-ticks=<n>       the day's length (default 600, the spike's day,
//                           which the test runs too)
//   --audit-out=<dir>       where each style's report.json and overlay.png go
//                           (default ~/.cache/agentnagar-collision-web)
//   --measure-kinds         measure every kind's walking-band silhouette and
//                           write kind-sizes.json in the out folder (no day;
//                           not with --write-budget)
//   --write-budget          write the counts as budget.json in the out folder
// The Godot client writes its budget and kind sizes into its own evidence;
// city/godot is read, never written, from here, so these go to the out
// folder. Neither is written when a multimesh's pieces could not be placed.
// The overlay draws each cell 4 px: walkable floor green, blocked grey, seat
// cells yellow, within 10 cm orange, through red, and blocked cells that
// look open blue.
//
// The library is TypeScript that imports the client: Vite's own loader runs
// it in Node, and happy-dom gives the client the document it builds its
// interface in.

import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";
import { resize, writePng } from "./png.mjs";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (key, fallback) => {
  for (const a of process.argv.slice(2)) {
    if (a.startsWith(`--${key}=`)) return a.slice(key.length + 3);
    if (a === `--${key}`) return "true";
  }
  return fallback;
};

const page = new Window({ width: 1280, height: 720 });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLCanvasElement", "Event", "KeyboardEvent", "MouseEvent", "FocusEvent", "localStorage", "getComputedStyle", "requestAnimationFrame"]) {
  if (globalThis[name] === undefined && page[name] !== undefined) {
    Object.defineProperty(globalThis, name, { value: page[name], configurable: true, writable: true });
  }
}

const server = await createServer({ root: web, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
let code = 0;
try {
  const { CollisionAudit, BUILT, DAY_TICKS, GATES } = await server.ssrLoadModule("/tools/collision_audit/audit.ts");
  const one = arg("audit-style", "");
  let styles = one !== "" ? [one] : Object.keys(BUILT);
  const measure = arg("measure-kinds", "") !== "";
  const budget = arg("write-budget", "") !== "";
  if (measure && budget) {
    // Measuring reads no day, and a budget written without one would hold
    // no passes.
    throw new Error("--measure-kinds and --write-budget are separate runs");
  }
  if (measure || budget) {
    styles = Object.keys(BUILT);
  }
  let ticks = Number(arg("audit-ticks", String(DAY_TICKS)));
  if (budget) ticks = DAY_TICKS;
  if (measure) ticks = 0;
  const out = arg("audit-out", join(homedir(), ".cache", "agentnagar-collision-web"));
  const counts = {};
  const sizes = {};
  const results = {};
  for (const style of styles) {
    const t0 = Date.now();
    const dir = join(out, style);
    mkdirSync(dir, { recursive: true });
    const result = await CollisionAudit.run(style, { ticks, measure, overlay: true });
    if (result.error !== undefined) {
      throw new Error(`${style}: ${result.error}`);
    }
    const picture = result.overlay;
    delete result.overlay;
    writeFileSync(join(dir, "report.json"), JSON.stringify(result, null, 1));
    if (picture !== undefined) {
      const { width, height, rgb } = picture;
      const data = new Uint8Array(width * height * 4);
      for (let k = 0; k < width * height; k++) {
        data.set([rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2], 255], k * 4);
      }
      writePng(join(dir, "overlay.png"), resize({ width, height, data }, width * 4, height * 4));
    }
    counts[style] = Object.fromEntries(GATES.map((g) => [g, result[g].count]));
    console.log(`collision audit: ${style} in ${Date.now() - t0} ms: ${JSON.stringify(counts[style])}; reverse outside rooms ${result.info.reverse_outside_rooms} -> ${dir}`);
    if (measure) sizes[style] = result.kinds;
    results[style] = { info: result.info };
  }
  const why = CollisionAudit.unwritable(results);
  if ((measure || budget) && why !== "") {
    throw new Error("nothing written: " + why);
  }
  if (measure) {
    writeFileSync(join(out, "kind-sizes.json"), JSON.stringify(CollisionAudit.kindSizes(sizes), null, 2) + "\n");
    console.log("collision audit: kind sizes -> " + join(out, "kind-sizes.json"));
  }
  if (budget) {
    writeFileSync(join(out, "budget.json"), JSON.stringify(counts, null, 2) + "\n");
    console.log("collision audit: budget -> " + join(out, "budget.json"));
  }
} catch (e) {
  console.error("collision audit: " + (e instanceof Error ? e.message : String(e)));
  code = 1;
} finally {
  await server.close();
  await page.happyDOM.close();
}
process.exit(code);
