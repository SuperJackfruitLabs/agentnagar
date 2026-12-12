// Reads and writes PNG pictures (8 bits a channel, not interlaced) with
// Node's own zlib, so the evidence tools need no packages.
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** A picture as {width, height, data}: RGBA, a byte a channel, row by row. */
export function readPng(path) {
  const file = readFileSync(path);
  if (!file.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error(`${path} is not a PNG`);
  }
  let at = 8;
  let header = null;
  const packed = [];
  while (at < file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colour: body[9], interlace: body[12] };
    } else if (type === "IDAT") {
      packed.push(body);
    }
    at += 12 + length;
  }
  if (header === null || header.depth !== 8 || header.interlace !== 0 || CHANNELS[header.colour] === undefined) {
    throw new Error(`${path}: only 8-bit, non-interlaced grey, RGB and RGBA PNGs are read`);
  }
  const { width, height } = header;
  const n = CHANNELS[header.colour];
  const raw = inflateSync(Buffer.concat(packed));
  const stride = width * n;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left = x >= n ? rows[y * stride + x - n] : 0;
      const up = y > 0 ? rows[(y - 1) * stride + x] : 0;
      const corner = x >= n && y > 0 ? rows[(y - 1) * stride + x - n] : 0;
      let predicted = 0;
      if (filter === 1) {
        predicted = left;
      } else if (filter === 2) {
        predicted = up;
      } else if (filter === 3) {
        predicted = (left + up) >> 1;
      } else if (filter === 4) {
        const p = left + up - corner;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - corner);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      }
      rows[y * stride + x] = (line[x] + predicted) & 255;
    }
  }
  const data = Buffer.alloc(width * height * 4);
  for (let k = 0; k < width * height; k++) {
    const s = k * n;
    const grey = n <= 2;
    data[k * 4] = rows[s];
    data[k * 4 + 1] = grey ? rows[s] : rows[s + 1];
    data[k * 4 + 2] = grey ? rows[s] : rows[s + 2];
    data[k * 4 + 3] = n === 4 ? rows[s + 3] : n === 2 ? rows[s + 1] : 255;
  }
  return { width, height, data };
}

const crcTable = new Uint32Array(256).map((_, k) => {
  let c = k;
  for (let i = 0; i < 8; i++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Writes {width, height, data} (RGBA) as an RGB PNG. */
export function writePng(path, picture) {
  const { width, height, data } = picture;
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  const line = Buffer.alloc(stride);
  const above = Buffer.alloc(stride);
  const tries = [Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride)];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      line[x * 3] = data[s];
      line[x * 3 + 1] = data[s + 1];
      line[x * 3 + 2] = data[s + 2];
    }
    // Each row as it is, less the pixel to its left, or less the pixel
    // above: whichever leaves the least to pack.
    const sums = [0, 0, 0];
    for (let x = 0; x < stride; x++) {
      const left = x >= 3 ? line[x - 3] : 0;
      const values = [line[x], (line[x] - left) & 255, (line[x] - above[x]) & 255];
      for (let f = 0; f < 3; f++) {
        tries[f][x] = values[f];
        sums[f] += values[f] < 128 ? values[f] : 256 - values[f];
      }
    }
    const best = sums.indexOf(Math.min(...sums));
    raw[y * (stride + 1)] = best;
    tries[best].copy(raw, y * (stride + 1) + 1);
    line.copy(above);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  writeFileSync(path, Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}

/** `picture` scaled to `width` by `height`, each pixel the average of what it covers. */
export function resize(picture, width, height) {
  if (picture.width === width && picture.height === height) {
    return picture;
  }
  const data = Buffer.alloc(width * height * 4);
  const sx = picture.width / width;
  const sy = picture.height / height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      const y0 = Math.floor(y * sy);
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (let v = y0; v < Math.min(y1, picture.height); v++) {
        for (let u = x0; u < Math.min(x1, picture.width); u++) {
          const s = (v * picture.width + u) * 4;
          for (let c = 0; c < 4; c++) {
            sum[c] += picture.data[s + c];
          }
          n += 1;
        }
      }
      for (let c = 0; c < 4; c++) {
        data[(y * width + x) * 4 + c] = Math.round(sum[c] / Math.max(n, 1));
      }
    }
  }
  return { width, height, data };
}
