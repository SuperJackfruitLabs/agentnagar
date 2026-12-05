// Loads the built city-web module in Node with an empty import object, runs
// the district fixture (seed 7, a crowd of 60) for 600 ticks and prints the
// SHA-256 of the final public projection. Then it feeds the terminal byte
// streams of terminal_streams.json through the city_term_* exports, prints
// every cell at each dump step as examples/terminal.rs does, and prints the
// SHA-256 of that. No npm packages.
//
//   node crates/city-web/tests/smoke.mjs [module.wasm] [native-projection.json] [native-terminal.txt]
//
// The module defaults to web/wasm/city_web.wasm (scripts/build-web.sh). With
// a second argument, the projection the native build printed
// (`cargo run -q -p city-web --example projection`), it fails unless the two
// are the same bytes; with a third, the cells the native build printed
// (`cargo run -q -p city-web --example terminal`), likewise. An empty
// argument skips its check. Run from anywhere; paths are taken as given.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const city = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const wasmPath = process.argv[2] ?? join(city, "web", "wasm", "city_web.wasm");
const nativePath = process.argv[3];
const nativeTerminalPath = process.argv[4];
const district = join(city, "fixtures", "district");

const fail = (message) => {
  console.error(`city-web smoke: ${message}`);
  process.exit(1);
};

const module = new WebAssembly.Module(readFileSync(wasmPath));
const imports = WebAssembly.Module.imports(module);
if (imports.length !== 0) {
  fail(`the module imports ${imports.map((i) => `${i.module}.${i.name}`).join(", ")}`);
}
const { exports: wasm } = new WebAssembly.Instance(module, {});
const memory = wasm.memory;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

// Calls `fn(...args)` with each string argument copied into module memory
// as (ptr, len), and frees the copies afterwards.
const call = (fn, ...args) => {
  const owned = [];
  const flat = [];
  for (const arg of args) {
    if (typeof arg === "string") {
      const bytes = encoder.encode(arg);
      const ptr = wasm.city_alloc(bytes.length) >>> 0;
      if (ptr === 0) fail("city_alloc failed");
      new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
      owned.push([ptr, bytes.length]);
      flat.push(ptr, bytes.length);
    } else {
      flat.push(arg);
    }
  }
  try {
    return fn(...flat);
  } finally {
    for (const [ptr, len] of owned) wasm.city_free(ptr, len);
  }
};

// A result block's bytes (copied out), freeing the block.
const take = (ptr) => {
  ptr >>>= 0;
  const n = new DataView(memory.buffer).getUint32(ptr, true);
  const bytes = new Uint8Array(memory.buffer, ptr + 8, n).slice();
  wasm.city_free(ptr, n + 8);
  return bytes;
};
const takeString = (ptr) => decoder.decode(take(ptr));

const world = wasm.city_world_new();
const manifest = readFileSync(join(district, "manifest.json"), "utf8");
const feed = readFileSync(join(district, "feed.jsonl"), "utf8");
const loaded = JSON.parse(takeString(call(wasm.city_world_load, world, manifest, feed, 7n, 60n)));
if (loaded.ok !== true) fail(`the district did not load: ${JSON.stringify(loaded)}`);
let tick = -1n;
for (let i = 0; i < 600; i++) tick = wasm.city_world_step(world);
if (tick !== 600n) fail(`stepped to tick ${tick}, not 600`);

// The grid answers come back as a plain Int32Array view.
const answers = wasm.city_world_grid_answers(world) >>> 0;
const count = new DataView(memory.buffer).getUint32(answers, true) / 4;
const cells = new Int32Array(memory.buffer, answers + 8, count).length;
wasm.city_free(answers, count * 4 + 8);
if (cells === 0) fail("no grid answers");

const projection = take(call(wasm.city_world_project_json, world, "public"));
wasm.city_world_free(world);
const sha = createHash("sha256").update(projection).digest("hex");
console.log(`wasm   ${sha}  (public projection at tick ${tick}, ${projection.length} bytes, ${cells} grid cells)`);

if (nativePath) {
  const native = createHash("sha256").update(readFileSync(nativePath)).digest("hex");
  console.log(`native ${native}`);
  if (native !== sha) fail("the wasm projection differs from the native one");
  console.log("city-web smoke: identical");
}

// ---- The terminal grid: the same bytes give the same cells ----

// Feeds `bytes` (a Uint8Array) to terminal `h` through module memory.
const feedTerm = (h, bytes) => {
  const ptr = wasm.city_alloc(bytes.length) >>> 0;
  if (ptr === 0 && bytes.length > 0) fail("city_alloc failed");
  new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
  const fed = wasm.city_term_feed(h, ptr, bytes.length);
  wasm.city_free(ptr, bytes.length);
  if (fed !== 1) fail(`city_term_feed answered ${fed}`);
};
const ints = (ptr) => {
  const bytes = take(ptr);
  return Array.from(new Int32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4));
};
// Every output event's text of an asciicast v2 recording, in order.
const castOutput = (cast) =>
  cast
    .split("\n")
    .slice(1)
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line))
    .filter((event) => event[1] === "o")
    .map((event) => event[2]);

const dump = (h, label) => {
  const size = ints(wasm.city_term_size(h));
  const cursor = ints(wasm.city_term_cursor(h));
  const title = takeString(wasm.city_term_title(h));
  const changed = ints(wasm.city_term_changed_rows(h));
  let out = `== ${label}\n`;
  out += `size ${size[0]} ${size[1]}\n`;
  out += `cursor ${cursor[0]} ${cursor[1]} visible ${wasm.city_term_cursor_visible(h)}\n`;
  out += `modes alternate ${wasm.city_term_alternate_screen(h)} application ${wasm.city_term_application_cursor(h)} bracketed ${wasm.city_term_bracketed_paste(h)}\n`;
  out += `title ${JSON.stringify(title)}\n`;
  out += `scrollback ${wasm.city_term_scrollback_offset(h)}\n`;
  out += `changed ${changed.join(",")}\n`;
  for (let row = 0; row < size[1]; row++) {
    out += `row ${row} ${takeString(wasm.city_term_row_runs(h, row))}\n`;
  }
  return out;
};

const streams = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "terminal_streams.json"), "utf8"));
let dumped = "";
let term = 0;
for (const step of streams.steps) {
  const [[name, value]] = Object.entries(step);
  if (name === "stream") {
    if (term !== 0) wasm.city_term_free(term);
    term = wasm.city_term_new();
    dumped += `# ${value}\n`;
  } else if (name === "setup") {
    wasm.city_term_setup(term, value[0], value[1]);
  } else if (name === "resize") {
    wasm.city_term_resize(term, value[0], value[1]);
  } else if (name === "feed") {
    feedTerm(term, encoder.encode(value));
  } else if (name === "feed_bytes") {
    feedTerm(term, Uint8Array.from(value));
  } else if (name === "feed_cast") {
    for (const text of castOutput(readFileSync(join(city, value), "utf8"))) feedTerm(term, encoder.encode(text));
  } else if (name === "scrollback") {
    wasm.city_term_scrollback(term, value);
  } else if (name === "dump") {
    dumped += dump(term, value);
  } else {
    fail(`an unknown step: ${name}`);
  }
}
wasm.city_term_free(term);
const cellBytes = encoder.encode(dumped);
const cellSha = createHash("sha256").update(cellBytes).digest("hex");
console.log(`wasm   ${cellSha}  (terminal cells, ${cellBytes.length} bytes)`);

if (nativeTerminalPath) {
  const nativeCells = readFileSync(nativeTerminalPath);
  const native = createHash("sha256").update(nativeCells).digest("hex");
  console.log(`native ${native}`);
  if (native !== cellSha) {
    const ours = dumped.split("\n");
    const theirs = nativeCells.toString("utf8").split("\n");
    const at = ours.findIndex((line, i) => line !== theirs[i]);
    fail(`the wasm terminal cells differ from the native ones, first at line ${at + 1}:\n  wasm   ${ours[at]}\n  native ${theirs[at]}`);
  }
  console.log("city-web smoke: terminal cells identical");
}
