// Reads the pixel kit's PNG pictures into their pixels. This file follows no
// GDScript file: it stands in for Godot's image importer, which decodes a
// PNG when the pack loads it.
//
// A pack builds the world in one step, as Godot's does, so a picture is
// decoded the moment the pack asks for it: the inflate here is synchronous,
// where the page's own decoders (an <img>, createImageBitmap,
// DecompressionStream) are not. It is also exact: the pack maps every pixel
// to its palette index, and a decoder that applied a colour profile or a
// gamma would move a colour off the palette.

/** A decoded picture: RGBA, a byte a channel, row by row. */
export interface Picture {
  width: number;
  height: number;
  data: Uint8Array;
}

// ---- Inflate (RFC 1950 and 1951) ----

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A canonical Huffman code: how many codes of each length, and the symbols in code order. */
interface Huffman {
  counts: Uint16Array;
  symbols: Uint16Array;
}

function huffman(lengths: ArrayLike<number>, n: number): Huffman {
  const counts = new Uint16Array(16);
  for (let i = 0; i < n; i++) {
    counts[lengths[i]] += 1;
  }
  counts[0] = 0;
  const offs = new Uint16Array(16);
  for (let i = 1; i < 16; i++) {
    offs[i] = offs[i - 1] + counts[i - 1];
  }
  const symbols = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    if (lengths[i] !== 0) {
      symbols[offs[lengths[i]]++] = i;
    }
  }
  return { counts, symbols };
}

let fixedLit: Huffman | null = null;
let fixedDist: Huffman | null = null;

function fixedCodes(): [Huffman, Huffman] {
  if (fixedLit === null || fixedDist === null) {
    const l = new Uint8Array(288);
    l.fill(8, 0, 144);
    l.fill(9, 144, 256);
    l.fill(7, 256, 280);
    l.fill(8, 280, 288);
    fixedLit = huffman(l, 288);
    fixedDist = huffman(new Uint8Array(30).fill(5), 30);
  }
  return [fixedLit, fixedDist];
}

class Bits {
  at = 0;
  private bit = 0;
  private bitCount = 0;
  constructor(private readonly src: Uint8Array) {}

  need(n: number): number {
    while (this.bitCount < n) {
      if (this.at >= this.src.length) {
        throw new Error("png: the compressed data ends early");
      }
      this.bit |= this.src[this.at++] << this.bitCount;
      this.bitCount += 8;
    }
    const v = this.bit & ((1 << n) - 1);
    this.bit >>>= n;
    this.bitCount -= n;
    return v;
  }

  /** Drops what is left of the byte being read. */
  align(): void {
    this.bit = 0;
    this.bitCount = 0;
  }

  decode(h: Huffman): number {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= this.need(1);
      const count = h.counts[len];
      if (code - count < first) {
        return h.symbols[index + (code - first)];
      }
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error("png: a bad Huffman code");
  }
}

/** Inflates a zlib stream (a PNG's joined IDAT chunks) to `expected` bytes. */
export function inflate(zlib: Uint8Array, expected: number): Uint8Array {
  let out = new Uint8Array(Math.max(expected, 1024));
  let n = 0;
  const grow = (k: number): void => {
    if (n + k > out.length) {
      const bigger = new Uint8Array(Math.max(out.length * 2, n + k));
      bigger.set(out.subarray(0, n));
      out = bigger;
    }
  };
  const bits = new Bits(zlib);
  bits.need(16); // the zlib header: method and window, no dictionary
  let last = 0;
  while (last === 0) {
    last = bits.need(1);
    const type = bits.need(2);
    if (type === 0) {
      bits.align();
      const at = bits.at;
      const len = zlib[at] | (zlib[at + 1] << 8);
      grow(len);
      out.set(zlib.subarray(at + 4, at + 4 + len), n);
      n += len;
      bits.at = at + 4 + len;
      continue;
    }
    let lit: Huffman;
    let dist: Huffman;
    if (type === 1) {
      [lit, dist] = fixedCodes();
    } else if (type === 2) {
      const hlit = bits.need(5) + 257;
      const hdist = bits.need(5) + 1;
      const hclen = bits.need(4) + 4;
      const cl = new Uint8Array(19);
      for (let i = 0; i < hclen; i++) {
        cl[CL_ORDER[i]] = bits.need(3);
      }
      const clh = huffman(cl, 19);
      const lengths = new Uint8Array(hlit + hdist);
      for (let i = 0; i < hlit + hdist; ) {
        const sym = bits.decode(clh);
        if (sym < 16) {
          lengths[i++] = sym;
        } else if (sym === 16) {
          const prev = lengths[i - 1];
          for (let r = 3 + bits.need(2); r > 0; r--) {
            lengths[i++] = prev;
          }
        } else if (sym === 17) {
          i += 3 + bits.need(3);
        } else {
          i += 11 + bits.need(7);
        }
      }
      lit = huffman(lengths.subarray(0, hlit), hlit);
      dist = huffman(lengths.subarray(hlit), hdist);
    } else {
      throw new Error("png: a bad block type");
    }
    for (;;) {
      const sym = bits.decode(lit);
      if (sym < 256) {
        grow(1);
        out[n++] = sym;
      } else if (sym === 256) {
        break;
      } else {
        const li = sym - 257;
        const len = LENGTH_BASE[li] + bits.need(LENGTH_EXTRA[li]);
        const di = bits.decode(dist);
        const d = DIST_BASE[di] + bits.need(DIST_EXTRA[di]);
        grow(len);
        for (let k = 0; k < len; k++) {
          out[n] = out[n - d];
          n++;
        }
      }
    }
  }
  return out.subarray(0, n);
}

// ---- PNG ----

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Decodes an 8-bit, non-interlaced PNG (grey, RGB, palette, grey and alpha, or RGBA) to RGBA. */
export function decodePng(file: Uint8Array): Picture {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (file[i] !== sig[i]) {
      throw new Error("png: not a PNG");
    }
  }
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colour = 0;
  let interlace = 0;
  let plte: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (at < file.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(file[at + 4], file[at + 5], file[at + 6], file[at + 7]);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      depth = body[8];
      colour = body[9];
      interlace = body[12];
    } else if (type === "PLTE") {
      plte = body;
    } else if (type === "tRNS") {
      trns = body;
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  const n = CHANNELS[colour];
  if (depth !== 8 || interlace !== 0 || n === undefined) {
    throw new Error("png: only 8-bit, non-interlaced pictures are read");
  }
  let joined: Uint8Array;
  if (idat.length === 1) {
    joined = idat[0];
  } else {
    joined = new Uint8Array(idat.reduce((s, b) => s + b.length, 0));
    let k = 0;
    for (const b of idat) {
      joined.set(b, k);
      k += b.length;
    }
  }
  const stride = width * n;
  const raw = inflate(joined, (stride + 1) * height);
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= n ? rows[dst + x - n] : 0;
      const b = y > 0 ? rows[dst - stride + x] : 0;
      const c = x >= n && y > 0 ? rows[dst - stride + x - n] : 0;
      let v = raw[src + x];
      switch (filter) {
        case 1:
          v += a;
          break;
        case 2:
          v += b;
          break;
        case 3:
          v += (a + b) >> 1;
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default:
          break;
      }
      rows[dst + x] = v & 255;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * n;
    const d = i * 4;
    switch (colour) {
      case 0:
        data[d] = data[d + 1] = data[d + 2] = rows[s];
        data[d + 3] = 255;
        break;
      case 2:
        data[d] = rows[s];
        data[d + 1] = rows[s + 1];
        data[d + 2] = rows[s + 2];
        data[d + 3] = 255;
        break;
      case 3: {
        const p = rows[s];
        const pal = plte as Uint8Array;
        data[d] = pal[p * 3];
        data[d + 1] = pal[p * 3 + 1];
        data[d + 2] = pal[p * 3 + 2];
        data[d + 3] = trns !== null && p < trns.length ? trns[p] : 255;
        break;
      }
      case 4:
        data[d] = data[d + 1] = data[d + 2] = rows[s];
        data[d + 3] = rows[s + 1];
        break;
      default:
        data[d] = rows[s];
        data[d + 1] = rows[s + 1];
        data[d + 2] = rows[s + 2];
        data[d + 3] = rows[s + 3];
        break;
    }
  }
  return { width, height, data };
}
