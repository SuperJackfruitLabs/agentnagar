// Captures the Godot client's web package in the pixel-art style with its
// view moved to a chosen ground point and zoom, as the Godot evidence's
// capture_views.gd does with its camera, but from outside: the package
// takes only launch options, so the view is moved the way a player moves
// it, by the mouse wheel (a whole zoom step a notch) and a right-drag
// (the camera moves by the drag over the zoom, on whole pixels).
//
//   node tools/w7_godot_view.mjs <url> --at=x,z --zoom=N --shot=FILE [--port=N] [--size=WxH] [--settle=MS]
//
// The camera starts on the district's middle (pack.gd build_world) at
// zoom 1; `--from=x,z` names that point when the launch options frame
// another one. No packages: Node 22 has fetch and WebSocket.
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith("--"));
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.slice(name.length + 3);
};
const base = `http://127.0.0.1:${opt("port", "9333")}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (x, z) => [Math.round((x - z) * 16), Math.round((x + z) * 8)];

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
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.result?.value;

await send("Page.enable");
await send("Runtime.enable");
const [width, height] = opt("size", "1280x662").split("x").map(Number);
await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url });
const deadline = Date.now() + 90000;
while (Date.now() < deadline) {
  await sleep(50);
  if (await evaluate("document.readyState !== 'loading' && document.getElementById('status') === null")) {
    break;
  }
}
await sleep(Number(opt("settle", "4000")));
const mouse = (type, x, y, button = "none", buttons = 0, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button, buttons, ...extra });
const cx = Math.floor(width / 2);
const cy = Math.floor(height / 2);
const zoom = Number(opt("zoom", "1"));
for (let k = 1; k < zoom; k++) {
  await mouse("mouseWheel", cx, cy, "none", 0, { deltaX: 0, deltaY: -120 });
  await sleep(120);
}
const from = opt("from", "");
const start = from !== "" ? iso(...from.split(",").map(Number)) : JSON.parse(opt("start", "null"));
const [ax, az] = opt("at", "0,0").split(",").map(Number);
const want = iso(ax, az);
// The drag that moves the camera from `start` to `want`: relative = (start - want) * zoom.
let [dx, dy] = [(start[0] - want[0]) * zoom, (start[1] - want[1]) * zoom];
while (dx !== 0 || dy !== 0) {
  // Each drag a whole number of zoom steps, so no drag leaves a fraction of a pixel to round.
  const mx = Math.floor(500 / zoom) * zoom;
  const my = Math.floor(250 / zoom) * zoom;
  const sx = Math.max(-mx, Math.min(mx, dx));
  const sy = Math.max(-my, Math.min(my, dy));
  const x0 = cx - Math.sign(sx) * 250;
  const y0 = cy - Math.sign(sy) * 125;
  await mouse("mouseMoved", x0, y0);
  await mouse("mousePressed", x0, y0, "right", 2, { clickCount: 1 });
  await sleep(30);
  await mouse("mouseMoved", x0 + sx, y0 + sy, "none", 2);
  await sleep(30);
  await mouse("mouseReleased", x0 + sx, y0 + sy, "right", 0, { clickCount: 1 });
  await sleep(60);
  dx -= sx;
  dy -= sy;
}
await mouse("mouseMoved", 2, 2);
await sleep(Number(opt("after", "600")));
const s = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(opt("shot", "godot-view.png"), Buffer.from(s.result.data, "base64"));
console.log(JSON.stringify({ url, at: [ax, az], zoom, start, want }));
await fetch(`${base}/json/close/${target.id}`);
ws.close();
process.exit(0);
