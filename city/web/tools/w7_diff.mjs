// Holds two captures to each other pixel for pixel, for the pixel-art
// style, which is judged at the pixel: how many pixels of a rectangle are
// exactly the same colour in both, and a picture of where they differ
// (same pixels greyed, differing ones as the right picture has them,
// ringed in magenta when `--mark`).
//
//   node tools/w7_diff.mjs <left.png> <right.png> [x,y,w,h] [--out=FILE] [--zoom=N] [--shift=dx,dy]
//
// `--shift` moves the right picture by whole pixels before comparing, to
// tell a picture that is one pixel off from one that differs.
import { readPng, writePng } from "./png.mjs";

const args = process.argv.slice(2);
const plain = args.filter((a) => !a.startsWith("--"));
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.slice(name.length + 3);
};
const [leftPath, rightPath, rect] = plain;
const left = readPng(leftPath);
const right = readPng(rightPath);
const [x, y, w, h] = (rect ?? `0,0,${left.width},${left.height}`).split(",").map(Number);
const [sx, sy] = opt("shift", "0,0").split(",").map(Number);
const zoom = Math.max(1, Number(opt("zoom", "1")));
const px = (p, u, v) => {
  if (u < 0 || v < 0 || u >= p.width || v >= p.height) {
    return [0, 0, 0];
  }
  const s = (v * p.width + u) * 4;
  return [p.data[s], p.data[s + 1], p.data[s + 2]];
};
let same = 0;
const out = Buffer.alloc(w * zoom * h * zoom * 4);
for (let v = 0; v < h; v++) {
  for (let u = 0; u < w; u++) {
    const a = px(left, x + u, y + v);
    const b = px(right, x + u + sx, y + v + sy);
    const eq = a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    if (eq) {
      same += 1;
    }
    const g = Math.round((a[0] + a[1] + a[2]) / 3 / 3 + 170);
    const c = eq ? [g, g, g] : b;
    for (let dv = 0; dv < zoom; dv++) {
      for (let du = 0; du < zoom; du++) {
        const t = ((v * zoom + dv) * w * zoom + u * zoom + du) * 4;
        const ring = !eq && zoom >= 3 && (du === 0 || dv === 0);
        out[t] = ring ? 255 : c[0];
        out[t + 1] = ring ? 0 : c[1];
        out[t + 2] = ring ? 255 : c[2];
        out[t + 3] = 255;
      }
    }
  }
}
const file = opt("out", "");
if (file !== "") {
  writePng(file, { width: w * zoom, height: h * zoom, data: out });
}
console.log(JSON.stringify({ rect: [x, y, w, h], shift: [sx, sy], pixels: w * h, same, share: +(same / (w * h)).toFixed(4) }));
