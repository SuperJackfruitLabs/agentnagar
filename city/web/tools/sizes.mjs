// Adds up what the page fetched before its first frame, by kind, as it
// came (the server sends it unpacked) and as `gzip -9` and `brotli -q 9`
// would pack each file. Reads the `files` list tools/capture.mjs prints
// with --files (from standard input, the whole line of JSON), and the
// files themselves from the built site.
//
//   node tools/capture.mjs <url> --cold --files | node tools/sizes.mjs dist
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "dist";
const run = JSON.parse(readFileSync(0, "utf8"));
const kinds = {};
for (const f of run.files ?? []) {
  const path = join(root, f.path === "/" ? "index.html" : decodeURIComponent(f.path));
  let raw;
  try {
    raw = statSync(path).size;
  } catch {
    continue;
  }
  const packed = (tool, args) => execFileSync(tool, [...args, "-c", path], { maxBuffer: 1 << 28 }).length;
  const k = (kinds[f.kind] ??= { files: 0, raw: 0, gzip: 0, brotli: 0 });
  k.files += 1;
  k.raw += raw;
  k.gzip += packed("gzip", ["-9"]);
  k.brotli += packed("brotli", ["-q", "9"]);
}
const total = { files: 0, raw: 0, gzip: 0, brotli: 0 };
for (const k of Object.values(kinds)) {
  for (const key of Object.keys(total)) {
    total[key] += k[key];
  }
}
console.log(JSON.stringify({ url: run.url, firstFrameMs: run.firstFrameMs, transferred: run.transferred, kinds, total }, null, 1));
