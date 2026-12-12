// Drives the installed Chrome over the DevTools protocol to capture and
// measure the web client: the page's own stats, a screenshot, frame times
// by requestAnimationFrame, and what was fetched before the first frame.
// No packages: Node 22 or later has fetch and WebSocket.
//
// Chrome must already be running with its GPU and a debugging port (see
// evidence/w1-notes.md for the command), since a headless or
// software-rendered frame rate is never a result:
//
//   node tools/capture.mjs <url> [options]
//     --shot=FILE         save a screenshot (PNG)
//     --size=WxH          draw at this size in CSS pixels (and --dpr=N);
//                         without it the window's own size and pixel ratio
//     --tick=N            wait until the world has reached tick N
//     --settle=MS         then wait this long (default 1500)
//     --measure=MS        then time frames for this long (default 0: none)
//     --pause             pause the world before the screenshot (the page's
//                         own driver), so a capture is of one tick
//     --eval=JS           run this in the page after it settles; its value is
//                         printed as `evaluated`
//     --before=FILE       save a screenshot (PNG) before --eval is run, so one
//                         run holds a picture either side of what it does
//     --hold              pause the world the moment the district is first
//                         drawn, so a capture with ticks=N is of tick N
//     --godot             the page is the Godot client's web package, not
//                         this client: wait for its engine to start instead
//     --port=N            Chrome's debugging port (default 9333)
//     --cold              clear the cache first, so every file is fetched
//     --steps=FILE        then drive the page by the steps in FILE (JSON):
//                         keys, synthetic controller buttons and sticks,
//                         taps, clicks, waits and screenshots, each logged
//                         with the interface's state after it (`steps`);
//                         a key held (`down`, then `up`) and the mouse
//                         moved (`move`: [x, y], over `by` steps); a click
//                         or tap on a ground point (`clickGround`,
//                         `tapGround`: [x, z] in cm); a wait for a condition
//                         (`until`: JS, `timeout`); a key pressed only
//                         `when` (JS) holds; and `log` (JS) run after any
//                         step
//     --pad               give the page a synthetic standard controller
//                         (navigator.getGamepads), which --steps presses
//     --touch             emulate a touch screen (and a phone's metrics
//                         with --size): taps are touches
//                         (steps also take "type": text typed key by key,
//                         and "wheelOn": a selector with "deltaY")
//     (steps also take dragOn: a selector and by: [dx, dy], a left-button
//     drag over that element)
//     --skin=DIR          once settled, skin the interface with the `ui`
//                         block of city/godot/styles/DIR/style.json, for a
//                         style whose pack this build does not draw
//
// Prints one line of JSON.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith("--"));
const opt = (name, fallback) => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.includes("=") ? hit.slice(hit.indexOf("=") + 1) : true;
};
if (url === undefined) {
  console.error("usage: node tools/capture.mjs <url> [--shot=FILE] [--size=WxH] [--dpr=N] [--tick=N] [--settle=MS] [--measure=MS] [--pause] [--cold]");
  process.exit(2);
}
const base = `http://127.0.0.1:${opt("port", "9333")}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const target = await (await fetch(`${base}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nextId = 0;
const pending = new Map();
const events = [];
ws.addEventListener("message", (m) => {
  const d = JSON.parse(m.data);
  if (d.id !== undefined && pending.has(d.id)) {
    pending.get(d.id)(d);
    pending.delete(d.id);
  } else {
    events.push(d);
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const id = ++nextId;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value;
};

await send("Page.enable");
await send("Network.enable");
await send("Runtime.enable");
await send("Log.enable");
if (opt("cold", false)) {
  await send("Network.clearBrowserCache");
}
await send("Network.setCacheDisabled", { cacheDisabled: Boolean(opt("cold", false)) });
const size = opt("size", "");
if (size !== "") {
  const [width, height] = size.split("x").map(Number);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: Number(opt("dpr", "1")), mobile: false });
}

if (opt("touch", false)) {
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  if (size !== "") {
    const [width, height] = size.split("x").map(Number);
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: Number(opt("dpr", "2")), mobile: true });
  }
}
if (opt("pad", false)) {
  // One standard-mapped controller, whose state the steps set; the page
  // reads it by polling, as it reads a real one.
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = { id: "Synthetic standard controller", index: 0, connected: true, mapping: "standard", timestamp: 0, buttons, axes: [0, 0, 0, 0], vibrationActuator: null };
      window.__pad = pad;
      navigator.getGamepads = () => [pad, null, null, null];
      addEventListener("load", () => {
        const e = new Event("gamepadconnected");
        Object.defineProperty(e, "gamepad", { value: pad });
        dispatchEvent(e);
      });
    })();`,
  });
}
await send("Page.navigate", { url });
// The page says when it has drawn the district: window.city.firstFrameMs.
const deadline = Date.now() + 90000;
let first = -1;
const godot = Boolean(opt("godot", false));
let godotStartedMs = null;
while (godot && Date.now() < deadline) {
  await sleep(50);
  // Its loading overlay is taken out of the page as the engine starts.
  if (await evaluate("document.readyState !== 'loading' && document.getElementById('status') === null")) {
    godotStartedMs = Math.round(await evaluate("performance.now()"));
    break;
  }
}
while (!godot && Date.now() < deadline) {
  await sleep(100);
  first = (await evaluate("window.city && window.city.firstFrameMs > 0 ? window.city.firstFrameMs : -1")) ?? -1;
  if (first > 0) {
    if (opt("hold", false)) {
      await evaluate("window.city.driver.pause()");
    }
    break;
  }
  const failed = await evaluate("(() => { const f = document.getElementById('fallback'); const e = document.querySelector('.hud-error'); return (f && !f.hidden ? f.innerText : '') + (e && !e.hidden ? e.innerText : ''); })()");
  if (failed) {
    break;
  }
}
// What was fetched up to that first frame, by kind.
const responses = new Map();
for (const e of events) {
  if (e.method === "Network.responseReceived") {
    responses.set(e.params.requestId, { url: e.params.response.url, mime: e.params.response.mimeType, encoding: e.params.response.headers["content-encoding"] ?? e.params.response.headers["Content-Encoding"] ?? "" });
  }
}
const kindOf = (r) => {
  const path = new URL(r.url).pathname;
  if (path.endsWith(".wasm")) return "module";
  if (path.endsWith(".glb")) return "models";
  if (/\.(png|jpg|jpeg|webp|ktx2|svg)$/.test(path)) return "textures";
  if (/\.(ttf|otf|woff2?)$/.test(path)) return "fonts";
  if (/\.(js|mjs|ts)$/.test(path) || r.mime.includes("javascript")) return "script";
  if (path.endsWith("/") || path.endsWith(".html")) return "page";
  return "data";
};
const fetched = [];
for (const e of events) {
  if (e.method === "Network.loadingFinished" && responses.has(e.params.requestId)) {
    const r = responses.get(e.params.requestId);
    fetched.push({ path: new URL(r.url).pathname, kind: kindOf(r), transferred: e.params.encodedDataLength, encoding: r.encoding });
  }
}
const byKind = {};
for (const f of fetched) {
  byKind[f.kind] = (byKind[f.kind] ?? 0) + f.transferred;
}

const wantTick = Number(opt("tick", "-1"));
while (wantTick >= 0 && Date.now() < deadline) {
  const tick = (await evaluate("window.city ? window.city.stats().tick : -1")) ?? -1;
  if (tick >= wantTick) {
    break;
  }
  await sleep(100);
}
await sleep(Number(opt("settle", "1500")));
const before = opt("before", "");
if (before !== "") {
  const s = await send("Page.captureScreenshot", { format: "png" });
  if (s.result?.data) {
    writeFileSync(String(before), Buffer.from(s.result.data, "base64"));
  }
}
const js = opt("eval", "");
let evaluated;
if (js !== "") {
  evaluated = await evaluate(String(js));
  await sleep(300);
}

const skin = opt("skin", "");
if (skin !== "") {
  const style = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "godot", "styles", String(skin), "style.json"), "utf8");
  await evaluate(`window.city.previewSkin(${style})`);
  await sleep(600);
}
const KEYS = {
  Escape: [27, "Escape"], Enter: [13, "Enter"], Space: [32, " "], Tab: [9, "Tab"], Backspace: [8, "Backspace"],
  ArrowUp: [38, "ArrowUp"], ArrowDown: [40, "ArrowDown"], ArrowLeft: [37, "ArrowLeft"], ArrowRight: [39, "ArrowRight"],
  PageUp: [33, "PageUp"], PageDown: [34, "PageDown"], F3: [114, "F3"], Period: [190, "."], Equal: [187, "="], Minus: [189, "-"],
};
// The station computer's own keys: F10 leaves it, Home and End move in a field.
Object.assign(KEYS, { F10: [121, "F10"], Home: [36, "Home"], End: [35, "End"], Delete: [46, "Delete"] });
/** A key named in a step ("KeyQ", "ArrowDown", "F3") as the page's code, key and virtual key code. */
const keyOf = (code) => {
  if (KEYS[code]) return { code, vk: KEYS[code][0], key: KEYS[code][1] };
  if (/^Key[A-Z]$/.test(code)) return { code, vk: code.charCodeAt(3), key: code[3].toLowerCase() };
  if (/^Digit\d$/.test(code)) return { code, vk: code.charCodeAt(5), key: code[5] };
  throw new Error("no such key: " + code);
};
const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, Back: 8, Start: 9, LS: 10, RS: 11, Up: 12, Down: 13, Left: 14, Right: 15 };
const uiState = () =>
  evaluate(`(() => { const s = window.city && window.city.stats ? window.city.stats().ui : null; const a = document.activeElement; return JSON.stringify({ ui: s, active: a ? (a.getAttribute("aria-label") || a.textContent || a.tagName).trim().slice(0, 50) : "", value: a && a.matches("input, select") ? (a.type === "checkbox" ? (a.checked ? "on" : "off") : a.tagName === "SELECT" ? a.options[a.selectedIndex]?.textContent : a.value) : undefined }); })()`);
const press = async (x, y, touch) => {
  if (touch) {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await sleep(60);
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  }
};
let steps;
// Where the last `move` step left the mouse.
let mouseAt = [0, 0];
const stepsFile = opt("steps", "");
if (stepsFile !== "") {
  steps = [];
  for (const step of JSON.parse(readFileSync(String(stepsFile), "utf8"))) {
    const pressKey = step["key"];
    // `when` (JS): the key is pressed only if it holds in the page then.
    const skip = pressKey && step.when ? !(await evaluate(String(step.when))) : false;
    if (skip) {
      step.skipped = true;
    } else if (pressKey) {
      const k = keyOf(pressKey);
      const modifiers = step.shift ? 8 : 0;
      const text = k.key.length === 1 ? k.key : undefined;
      await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers, text });
      await sleep(40);
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers });
    } else if (step.pad) {
      const i = PAD[step.pad];
      await evaluate(`(() => { const b = window.__pad.buttons[${i}]; b.pressed = true; b.value = 1; window.__pad.timestamp = performance.now(); })()`);
      // A button held ("hold": milliseconds), or pressed.
      await sleep(Number(step.hold ?? 120));
      await evaluate(`(() => { const b = window.__pad.buttons[${i}]; b.pressed = false; b.value = 0; window.__pad.timestamp = performance.now(); })()`);
    } else if (step.axis) {
      await evaluate(`(() => { window.__pad.axes[${step.axis[0]}] = ${step.axis[1]}; window.__pad.timestamp = performance.now(); })()`);
    } else if (step.tap || step.click) {
      const [x, y] = step.tap ?? step.click;
      await press(x, y, Boolean(step.tap));
    } else if (step.tapGround || step.clickGround) {
      // A click (or a tap) where a ground point (cm) is on screen now.
      const [gx, gz] = step.tapGround ?? step.clickGround;
      const at = JSON.parse((await evaluate(`JSON.stringify(window.city.host.pack.screenAt({ x: ${gx}, y: ${gz} }))`)) ?? "null");
      if (at === null) {
        steps.push({ ...step, missing: true });
        continue;
      }
      step.at = [Math.round(at.x), Math.round(at.y)];
      await press(at.x, at.y, Boolean(step.tapGround));
    } else if (step.until) {
      // Waits until `until` (JS) is true in the page, for at most `timeout` ms.
      const end = Date.now() + Number(step.timeout ?? 30000);
      step.met = false;
      while (Date.now() < end) {
        if (await evaluate(String(step.until))) {
          step.met = true;
          break;
        }
        await sleep(100);
      }
    } else if (step.tapOn || step.clickOn) {
      const at = JSON.parse(await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(step.tapOn || step.clickOn)}); if (!e) return "null"; e.scrollIntoView({ block: "center", inline: "center" }); const r = e.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`));
      if (at === null) {
        steps.push({ ...step, missing: true });
        continue;
      }
      await press(at[0], at[1], Boolean(step.tapOn));
    } else if (step.eval) {
      step.value = await evaluate(step.eval);
    } else if (step.type !== undefined) {
      // Text typed a key at a time, each a key down with its character and a
      // key up, as a keyboard sends it to whatever has the focus.
      for (const ch of String(step.type)) {
        const code = /^[a-z]$/i.test(ch) ? `Key${ch.toUpperCase()}` : /^\d$/.test(ch) ? `Digit${ch}` : ch === " " ? "Space" : "";
        const vk = ch.toUpperCase().charCodeAt(0);
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code, text: ch, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
        await sleep(20);
      }
    } else if (step.wheelOn) {
      // A mouse wheel turned over the element (deltaY: negative is up).
      const at = JSON.parse(await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(step.wheelOn)}); if (!e) return "null"; const r = e.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`));
      if (at !== null) {
        await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY: Number(step.deltaY ?? -100) });
      }
    } else if (step.down || step.up) {
      // A key held down (`down`) until a later step lets it go (`up`).
      const held = keyOf(step.down ?? step.up);
      const text = step.down && held.key.length === 1 ? held.key : undefined;
      await send("Input.dispatchKeyEvent", { type: step.up ? "keyUp" : text ? "keyDown" : "rawKeyDown", key: held.key, code: held.code, windowsVirtualKeyCode: held.vk, nativeVirtualKeyCode: held.vk, text });
    } else if (step.move) {
      // The mouse moved to [x, y] in `by` even steps (default 1), from where
      // the last move left it: the page hears each as a mouse motion.
      const [x, y] = step.move;
      const by = Math.max(1, Number(step.by ?? 1));
      const from = mouseAt;
      for (let n = 1; n <= by; n++) {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from[0] + ((x - from[0]) * n) / by, y: from[1] + ((y - from[1]) * n) / by });
        await sleep(Number(step.every ?? 16));
      }
      mouseAt = [x, y];
    } else if (step.dragOn) {
      // The left button held over the element's middle and moved by
      // `by` ([dx, dy] CSS pixels) in ten steps, then let go.
      const at = JSON.parse(await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(step.dragOn)}); if (!e) return "null"; const r = e.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`));
      if (at !== null) {
        const [dx, dy] = step.by ?? [100, 0];
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x: at[0], y: at[1], button: "left", buttons: 1, clickCount: 1 });
        for (let k = 1; k <= 10; k++) {
          await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0] + (dx * k) / 10, y: at[1] + (dy * k) / 10, button: "left", buttons: 1 });
          await sleep(16);
        }
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at[0] + dx, y: at[1] + dy, button: "left", buttons: 0, clickCount: 1 });
      }
    }
    await sleep(step.wait ?? 250);
    if (step.shot) {
      const s = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(String(step.shot), Buffer.from(s.result.data, "base64"));
    }
    if (step.log) {
      // What the page says of the player after the step, as `log` asks.
      step.logged = await evaluate(String(step.log));
    }
    steps.push({ ...step, after: JSON.parse((await uiState()) ?? "null") });
  }
}

let frames = null;
const measure = Number(opt("measure", "0"));
if (measure > 0) {
  frames = JSON.parse(
    await evaluate(`new Promise((done) => {
      const times = [];
      let last = performance.now();
      const end = last + ${measure};
      const step = (now) => {
        times.push(now - last);
        last = now;
        if (now < end) {
          requestAnimationFrame(step);
          return;
        }
        const sorted = times.slice().sort((a, b) => a - b);
        const total = times.reduce((a, b) => a + b, 0);
        const at = (q) => +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))].toFixed(2);
        done(JSON.stringify({ frames: times.length, fps: +((times.length * 1000) / total).toFixed(1), medianMs: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99), maxMs: +sorted[sorted.length - 1].toFixed(2), over33ms: times.filter((t) => t > 33.4).length }));
      };
      requestAnimationFrame(step);
    })`),
  );
}
if (opt("pause", false)) {
  await evaluate("window.city && window.city.driver.pause()");
  await sleep(200);
}
const page = JSON.parse(
  (await evaluate(`(() => {
    let gpu = "n/a";
    try {
      const g = document.createElement("canvas").getContext("webgl2");
      gpu = g.getParameter(g.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL);
    } catch (e) {}
    const c = document.querySelector("canvas");
    const error = document.querySelector(".hud-error");
    const fallback = document.getElementById("fallback");
    return JSON.stringify({
      stats: window.city ? window.city.stats() : null,
      gpu,
      canvas: c ? [c.width, c.height] : null,
      viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      visibility: document.visibilityState,
      notices: [...document.querySelectorAll(".hud-notice span")].map((n) => n.textContent),
      error: error && !error.hidden ? error.textContent : "",
      fallback: fallback && !fallback.hidden ? fallback.innerText : "",
      clock: document.querySelector(".hud-clock span")?.textContent ?? "",
      ua: navigator.userAgent,
    });
  })()`)) ?? "{}",
);
const shot = opt("shot", "");
if (shot !== "") {
  const s = await send("Page.captureScreenshot", { format: "png" });
  if (s.result?.data) {
    writeFileSync(String(shot), Buffer.from(s.result.data, "base64"));
  }
}
const problems = events
  .filter((e) => e.method === "Runtime.exceptionThrown" || (e.method === "Log.entryAdded" && e.params.entry.level === "error") || (e.method === "Runtime.consoleAPICalled" && (e.params.type === "error" || e.params.type === "warning")))
  .map((e) => (e.method === "Runtime.exceptionThrown" ? (e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text) : e.method === "Log.entryAdded" ? e.params.entry.text : e.params.args.map((a) => a.value ?? a.description).join(" ")))
  .slice(0, 12);
console.log(JSON.stringify({ url, steps, firstFrameMs: first > 0 ? Math.round(first) : null, godotStartedMs, requests: fetched.length, transferred: fetched.reduce((a, f) => a + f.transferred, 0), byKind, frames, ...page, evaluated, problems, files: opt("files", false) ? fetched : undefined }));
await fetch(`${base}/json/close/${target.id}`);
ws.close();
process.exit(0);
