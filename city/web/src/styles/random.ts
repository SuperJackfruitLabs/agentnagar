// Godot's RandomNumberGenerator, as far as the packs use it: seeded, then
// asked for floats in a range. This file follows no GDScript file; it is
// the engine's own generator (core/math/random_pcg.h: PCG32 with Godot's
// default increment, and its float from two draws), so a pack that scatters
// by a fixed seed scatters the same here.

const MASK64 = (1n << 64n) - 1n;
const MULTIPLIER = 6364136223846793005n;
/** PCG_DEFAULT_INC_64. */
const DEFAULT_INC = 1442695040888963407n;

export class RandomNumberGenerator {
  private state = 0n;
  private inc = (DEFAULT_INC << 1n) | 1n;

  constructor(seed = 0) {
    this.seed = seed;
  }

  /** pcg32_srandom_r(seed, the default increment). */
  set seed(value: number) {
    this.state = 0n;
    this.inc = ((DEFAULT_INC << 1n) | 1n) & MASK64;
    this.randi();
    this.state = (this.state + BigInt.asUintN(64, BigInt(Math.trunc(value)))) & MASK64;
    this.randi();
  }

  /** The next 32 bits (pcg32_random_r). */
  randi(): number {
    const old = this.state;
    this.state = (old * MULTIPLIER + this.inc) & MASK64;
    const xorshifted = Number((((old >> 18n) ^ old) >> 27n) & 0xffffffffn);
    const rot = Number(old >> 59n);
    return ((xorshifted >>> rot) | (xorshifted << (-rot & 31))) >>> 0;
  }

  /** A float from 0 to 1 (RandomPCG::randf: an exponent from one draw, a significand from the next). */
  randf(): number {
    const proto = this.randi();
    if (proto === 0) {
      return 0;
    }
    const significand = Math.fround((this.randi() | 0x80000001) >>> 0);
    return Math.fround(significand * 2 ** (-32 - Math.clz32(proto)));
  }

  /** RandomPCG::random(from, to), in single precision as Godot's is. */
  randfRange(from: number, to: number): number {
    return Math.fround(Math.fround(this.randf() * Math.fround(to - from)) + from);
  }
}
