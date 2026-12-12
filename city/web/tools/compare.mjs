// Sets two captures side by side: the Godot client's on the left, the web
// client's on the right, the same size, with a thin gap between.
//
//   node tools/compare.mjs <godot.png> <web.png> <out.png> [x,y,w,h [zoom]]
//   node tools/compare.mjs --sample <godot.png> <web.png> x,y [x,y ...]
//
// Given a rectangle (in the left picture's pixels) only that part of each is
// set down, enlarged `zoom` times (whole pixels, 1 by default). With
// --sample it prints the colour of each picture at the points given
// (in the left picture's pixels, a 5 by 5 average) instead of writing one.
import { readPng, resize, writePng } from "./png.mjs";

const args = process.argv.slice(2);
if (args[0] === "--sample") {
  const left = readPng(args[1]);
  const right = resize(readPng(args[2]), left.width, left.height);
  const at = (p, x, y) => {
    const sum = [0, 0, 0];
    let n = 0;
    for (let v = y - 2; v <= y + 2; v++) {
      for (let u = x - 2; u <= x + 2; u++) {
        if (u >= 0 && v >= 0 && u < p.width && v < p.height) {
          for (let c = 0; c < 3; c++) {
            sum[c] += p.data[(v * p.width + u) * 4 + c];
          }
          n += 1;
        }
      }
    }
    return "#" + sum.map((s) => Math.round(s / n).toString(16).padStart(2, "0")).join("");
  };
  for (const point of args.slice(3)) {
    const [x, y] = point.split(",").map(Number);
    console.log(`${point.padEnd(10)} left ${at(left, x, y)}  right ${at(right, x, y)}`);
  }
} else {
  const [leftPath, rightPath, outPath] = args;
  if (outPath === undefined) {
    console.error("usage: node tools/compare.mjs <godot.png> <web.png> <out.png>");
    process.exit(2);
  }
  let left = readPng(leftPath);
  let right = resize(readPng(rightPath), left.width, left.height);
  if (args[3] !== undefined) {
    const [x, y, w, h] = args[3].split(",").map(Number);
    const zoom = Math.max(1, Math.round(Number(args[4] ?? "1")));
    const cut = (p) => {
      const data = Buffer.alloc(w * zoom * h * zoom * 4);
      for (let v = 0; v < h * zoom; v++) {
        for (let u = 0; u < w * zoom; u++) {
          p.data.copy(data, (v * w * zoom + u) * 4, ((y + Math.floor(v / zoom)) * p.width + x + Math.floor(u / zoom)) * 4, ((y + Math.floor(v / zoom)) * p.width + x + Math.floor(u / zoom)) * 4 + 4);
        }
      }
      return { width: w * zoom, height: h * zoom, data };
    };
    left = cut(left);
    right = cut(right);
  }
  const gap = 8;
  const width = left.width * 2 + gap;
  const data = Buffer.alloc(width * left.height * 4, 255);
  for (let y = 0; y < left.height; y++) {
    left.data.copy(data, y * width * 4, y * left.width * 4, (y + 1) * left.width * 4);
    right.data.copy(data, (y * width + left.width + gap) * 4, y * left.width * 4, (y + 1) * left.width * 4);
  }
  writePng(outPath, { width, height: left.height, data });
}
