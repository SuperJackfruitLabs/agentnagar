// Measures the built site against the design's budgets, style by style, in
// one command. No GDScript counterpart: Godot's bench is
// city/scripts/bench.sh.
//
// Chrome must already be running with its GPU and a debugging port, and
// dist/ must be served (README.md, "Measuring"). For each style it runs
// tools/capture.mjs, a new tab each time, in this order:
//
//   1. the empty-canvas baseline (tools/baseline.html) for 20 s: a run whose
//      baseline is under 59 frames a second is discarded and said so (the
//      window was throttled or the machine busy), and the style is tried
//      again, up to --tries times;
//   2. one load on a cleared cache with the list of files fetched before the
//      first frame, sized as sent, with gzip -9 and with brotli -q 9
//      (tools/sizes.mjs), and checked for any other style's files;
//   3. the time to the first frame on a cleared cache, --loads times;
//   4. frames a second over 20 s at a crowd of 60 from the start of the day
//      (the design's measurement), and at an afternoon crowd of 240
//      (tick 200, when the crowd is out), the public view.
//
// Prints a Markdown table, then one line of JSON a style.
//
//   node tools/measure.mjs http://127.0.0.1:8788/ [options]
//     --port=N        Chrome's debugging port (default 9333)
//     --dist=DIR      the built site the server serves (default dist), for
//                     the file sizes
//     --styles=a,b    the styles to measure (default all six)
//     --loads=N       cold loads timed to the first frame (default 5)
//     --seconds=N     how long each frame-rate run is (default 20)
//     --tries=N       runs of a style before it is given up (default 2)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const site = args.find((a) => !a.startsWith("--"));
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.slice(hit.indexOf("=") + 1);
};
if (site === undefined) {
  console.error("usage: node tools/measure.mjs <served dist/ url> [--port=N] [--dist=DIR] [--styles=a,b] [--loads=N] [--seconds=N] [--tries=N]");
  process.exit(2);
}
const STYLES = ["voxel", "lowpoly_tropical", "anime_cel", "neon_noir", "solarpunk", "pixel_art"];
const styles = opt("styles", STYLES.join(",")).split(",");
const port = opt("port", "9333");
const dist = opt("dist", "dist");
const loads = Number(opt("loads", "5"));
const measureMs = Number(opt("seconds", "20")) * 1000;
const tries = Number(opt("tries", "2"));
/** The design's targets (section 1). */
const BUDGET = { brotli: 6_000_000, firstFrameMs: 3000, fps: 55 };
/** A baseline under this means the window could not show what the client does. */
const BASELINE_MIN = 59;

const siteUrl = (query) => new URL(`?${query}`, site.endsWith("/") ? site : site + "/").href;
// The baseline is the same page whatever serves the site: given as a data
// address, it needs no file beside the build.
const baselineUrl = "data:text/html;base64," + readFileSync(join(here, "baseline.html")).toString("base64");

/** One run of capture.mjs: its line of JSON. */
function capture(url, ...options) {
  const out = execFileSync(process.execPath, [join(here, "capture.mjs"), url, `--port=${port}`, ...options], { encoding: "utf8", maxBuffer: 1 << 26 });
  return JSON.parse(out.trim().split("\n").pop());
}

/** A capture's file list, sized by sizes.mjs. */
function sized(run) {
  const out = execFileSync(process.execPath, [join(here, "sizes.mjs"), dist], { input: JSON.stringify(run), encoding: "utf8", maxBuffer: 1 << 26 });
  return JSON.parse(out);
}

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length === 0 ? null : s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * The files of a load that belong to another style: under its folder, or its
 * own script. Its style.json is counted apart: the page reads every style's
 * to list the styles, as Godot reads every pack's.
 */
function otherStyles(files, style) {
  const theirs = files
    .map((f) => f.path)
    .filter((path) => STYLES.some((other) => other !== style && (path.includes(`/styles/${other}/`) || path.includes(`/style-${other}-`))));
  return { files: theirs.filter((path) => !path.endsWith("/style.json")), styleJson: theirs.filter((path) => path.endsWith("/style.json")).length };
}

function measureStyle(style) {
  const log = (what) => process.stderr.write(`measure: ${style}: ${what}\n`);
  for (let attempt = 1; attempt <= tries; attempt++) {
    log(`baseline (try ${attempt})`);
    const baseline = capture(baselineUrl, "--godot", "--settle=3000", `--measure=${measureMs}`).frames;
    if (baseline === undefined || baseline.fps < BASELINE_MIN) {
      log(`discarded: the empty canvas ran at ${baseline?.fps ?? "?"} frames a second, under ${BASELINE_MIN}`);
      continue;
    }
    log("download before the first frame");
    const load = capture(siteUrl(`style=${style}&as=none&crowd=60`), "--cold", "--files", "--settle=0");
    const sizes = sized(load);
    const firstFrames = [];
    for (let i = 0; i < loads; i++) {
      log(`first frame, cold load ${i + 1} of ${loads}`);
      const r = capture(siteUrl(`style=${style}&as=none&crowd=60`), "--cold", "--settle=0");
      if (r.firstFrameMs !== null) {
        firstFrames.push(r.firstFrameMs);
      }
    }
    const frames = {};
    for (const [name, query] of [
      ["crowd60", `style=${style}&as=none&crowd=60`],
      ["afternoon240", `style=${style}&as=none&crowd=240&ticks=200`],
    ]) {
      log(`frames, ${name}`);
      const r = capture(siteUrl(query), "--settle=3000", `--measure=${measureMs}`, "--eval=window.city.host.packDir");
      frames[name] = { ...r.frames, drawCalls: r.stats?.calls, triangles: r.stats?.triangles, occupants: r.stats?.occupants, shown: r.evaluated ?? null, problems: r.problems?.length ?? 0 };
    }
    const result = {
      style,
      baselineFps: baseline.fps,
      requests: load.requests,
      transferred: load.transferred,
      raw: sizes.total.raw,
      gzip: sizes.total.gzip,
      brotli: sizes.total.brotli,
      script: sizes.kinds.script ?? null,
      otherStyles: otherStyles(load.files ?? [], style),
      firstFrameMs: { loads: firstFrames, median: median(firstFrames), max: firstFrames.length > 0 ? Math.max(...firstFrames) : null },
      fps: frames,
      gpu: load.gpu,
      canvas: load.canvas,
      problems: load.problems ?? [],
    };
    if (frames.crowd60.shown !== style || frames.afternoon240.shown !== style) {
      log(`the page showed ${frames.crowd60.shown} and ${frames.afternoon240.shown}, not ${style}`);
    }
    result.met = {
      brotli: result.brotli <= BUDGET.brotli,
      firstFrame: result.firstFrameMs.max !== null && result.firstFrameMs.max <= BUDGET.firstFrameMs,
      fps: (frames.crowd60.fps ?? 0) >= BUDGET.fps,
      ownFilesOnly: result.otherStyles.files.length === 0,
    };
    return result;
  }
  return { style, discarded: true, why: `the empty canvas stayed under ${BASELINE_MIN} frames a second in ${tries} tries` };
}

const results = styles.map(measureStyle);

const mb = (n) => (n / 1e6).toFixed(2);
const yes = (ok) => (ok ? "met" : "**not met**");
const lines = [
  "| Style | Baseline fps | Files | As sent MB | gzip MB | brotli MB | Script brotli kB | Other styles' files | First frame ms (median, max) | fps crowd 60 | fps afternoon 240 | Budgets |",
  "|---|---|---|---|---|---|---|---|---|---|---|---|",
];
for (const r of results) {
  if (r.discarded) {
    lines.push(`| ${r.style} | discarded: ${r.why} | | | | | | | | | | |`);
    continue;
  }
  const budgets = `brotli ${yes(r.met.brotli)}, first frame ${yes(r.met.firstFrame)}, fps ${yes(r.met.fps)}`;
  lines.push(
    `| ${r.style} | ${r.baselineFps} | ${r.requests} | ${mb(r.raw)} | ${mb(r.gzip)} | ${mb(r.brotli)} | ${r.script === null ? "" : (r.script.brotli / 1000).toFixed(1)} | ${r.otherStyles.files.length === 0 ? "none" : r.otherStyles.files.length} (style.json: ${r.otherStyles.styleJson}) | ${r.firstFrameMs.median}, ${r.firstFrameMs.max} | ${r.fps.crowd60.fps} | ${r.fps.afternoon240.fps} | ${budgets} |`,
  );
}
console.log(lines.join("\n"));
console.log("");
for (const r of results) {
  console.log(JSON.stringify(r));
}
