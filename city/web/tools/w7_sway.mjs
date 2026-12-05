// The pixel-art sway strip, as city/godot/tools/probes/capture_interact.gd's
// _sway_strip_2d takes it: someone walks north to south down the middle of
// the first meadow at a walker's pace, the view centred on the meadow at
// zoom 3, a frame every 0.25 s, the middle fifth of each enlarged five
// times, twelve frames four across. The Godot probe walks the player;
// a joined player is not in this build, so a stand-in occupant is walked
// instead, placed every frame as the player would be.
//
//   node tools/w7_sway.mjs <url> --shot=FILE [--port=N] [--size=WxH]
import { writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { writePng } from "./png.mjs";

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith("--"));
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.slice(name.length + 3);
};
const base = `http://127.0.0.1:${opt("port", "9333")}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const target = await (await fetch(`${base}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nextId = 0;
const pending = new Map();
ws.addEventListener("message", (m) => {
  const d = JSON.parse(m.data);
  if (d.id !== undefined && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const id = ++nextId;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const [width, height] = opt("size", "1280x800").split("x").map(Number);
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url });
for (let i = 0; i < 900; i++) {
  await sleep(100);
  if ((await evaluate("window.city && window.city.firstFrameMs > 0")) === true) {
    break;
  }
}
await evaluate("window.city.driver.pause()");
// The walker, and a loop that walks it at 1.25 m/s from 0.7 m north of the lot to 0.9 m south of it.
await evaluate(`(() => {
  const c = window.city, pack = c.host.pack, lot = c.host.soft ? null : null;
  const m = c.manifest.city.districts.flatMap((d) => d.placements ?? []).find((p) => p.id === "placement:park-meadow-1");
  const x = m.at.x / 100, z0 = m.at.z / 100 - m.size.d / 200 - 0.7, z1 = m.at.z / 100 + m.size.d / 200 + 0.9;
  pack.spawn({ id: "o:walker", kind: { type: "Human", tier: "Registered" }, display_name: "Walker", appearance: { palette: "2", hair: "1" }, presence: { headline: "Present" }, pos: { x: x * 100, z: z0 * 100 } }, "walking");
  pack.setTimeOfDay(630);
  pack.camera.zoom = pack.iso(0, 0).add({ x: 3, y: 3 });
  pack.zoom = 3;
  const mid = pack.iso(m.at.x / 100, m.at.z / 100);
  pack.camera.position = mid.add({ x: 0, y: -8 });
  window.__walk = { x, z: z0, z1, started: false };
  pack.place("o:walker", pack.iso(0, 0).add({ x: x * 100, y: z0 * 100 }), pack.iso(0, 0));
  let last = performance.now();
  const step = (now) => {
    const w = window.__walk, dt = (now - last) / 1000;
    last = now;
    if (w.started && w.z < w.z1) {
      w.z = Math.min(w.z1, w.z + 1.25 * dt);
      pack.place("o:walker", pack.iso(0, 0).add({ x: w.x * 100, y: w.z * 100 }), pack.iso(0, 0).add({ x: 0, y: 1 }));
    } else if (w.z >= w.z1) {
      pack.setPose("o:walker", "standing");
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return true;
})()`);
// At rest for a second and a half, then the walk.
await sleep(1500);
await evaluate("window.__walk.started = true; true");
const frames = [];
for (let k = 0; k < 12; k++) {
  const due = Date.now() + 250;
  await sleep(Math.max(0, due - Date.now()));
  const s = await send("Page.captureScreenshot", { format: "png" });
  frames.push(Buffer.from(s.result.data, "base64"));
}
// Decode (RGB or RGBA, filter types 0-4) and lay the enlarged middles out.
function decode(buf) {
  let at = 8;
  let w = 0;
  let h = 0;
  let ct = 6;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      ct = body[9];
    } else if (type === "IDAT") {
      idat.push(body);
    }
    at += 12 + len;
  }
  const n = ct === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * n;
  const rows = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const a = x >= n ? rows[y * stride + x - n] : 0;
      const b = y > 0 ? rows[(y - 1) * stride + x] : 0;
      const c = x >= n && y > 0 ? rows[(y - 1) * stride + x - n] : 0;
      let v = raw[y * (stride + 1) + 1 + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rows[y * stride + x] = v & 255;
    }
  }
  return { w, h, n, rows };
}
const times = 5;
const pics = frames.map(decode);
const cw = Math.floor(pics[0].w / times);
const ch = Math.floor(pics[0].h / times);
const ox = Math.floor((pics[0].w - cw) / 2);
const oy = Math.floor((pics[0].h - ch) / 2);
const across = 4;
const W = cw * times * across;
const H = ch * times * Math.ceil(pics.length / across);
const data = Buffer.alloc(W * H * 4, 255);
pics.forEach((p, k) => {
  const bx = (k % across) * cw * times;
  const by = Math.floor(k / across) * ch * times;
  for (let y = 0; y < ch * times; y++) {
    for (let x = 0; x < cw * times; x++) {
      const s = ((oy + Math.floor(y / times)) * p.w + ox + Math.floor(x / times)) * p.n;
      const d = ((by + y) * W + bx + x) * 4;
      data[d] = p.rows[s];
      data[d + 1] = p.rows[s + 1];
      data[d + 2] = p.rows[s + 2];
      data[d + 3] = 255;
    }
  }
});
writePng(opt("shot", "sway.png"), { width: W, height: H, data });
console.log(JSON.stringify({ url, frames: pics.length, size: [W, H] }));
await fetch(`${base}/json/close/${target.id}`);
ws.close();
process.exit(0);
