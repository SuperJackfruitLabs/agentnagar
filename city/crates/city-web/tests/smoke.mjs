// Loads the built city-web module in Node with an empty import object, runs
// the district fixture (seed 7, a crowd of 60) for 600 ticks and prints the
// SHA-256 of the final public projection. No npm packages.
//
//   node crates/city-web/tests/smoke.mjs [module.wasm] [native-projection.json]
//
// The module defaults to web/wasm/city_web.wasm (scripts/build-web.sh). With
// a second argument, the projection the native build printed
// (`cargo run -q -p city-web --example projection`), it fails unless the two
// are the same bytes. Run from anywhere; paths are taken as given.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const city = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const wasmPath = process.argv[2] ?? join(city, "web", "wasm", "city_web.wasm");
const nativePath = process.argv[3];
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
