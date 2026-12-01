const MULTIPLIER = 0x5deece66dn;
const MASK = (1n << 48n) - 1n;
const LOW_MASK = 0xffff;
const LOW_MULTIPLIER = Number(MULTIPLIER & 0xffffn);
const HIGH_MULTIPLIER = Number(MULTIPLIER >> 16n);
const MULTIPLIER_32 = Number(BigInt.asIntN(32, MULTIPLIER));

/** A framework-independent implementation of java.util.Random's seeded stream. */
export class JavaRandom {
  private high: number;
  private low: number;

  constructor(seed: bigint | number) {
    if (typeof seed === 'number' && !Number.isSafeInteger(seed)) {
      throw new RangeError('Numeric seeds must be safe integers; use bigint for 64-bit seeds.');
    }

    const state = Number((BigInt(seed) ^ MULTIPLIER) & MASK);
    this.high = Math.floor(state / 0x10000) | 0;
    this.low = state & LOW_MASK;
  }

  next(bits: number): number {
    if (!Number.isInteger(bits) || bits < 1 || bits > 32) {
      throw new RangeError('bits must be an integer from 1 through 32.');
    }

    // Java's 48-bit LCG modulo 2^48. The low 16-bit product and its carry fit in 32 bits.
    // Only the low 32 bits of each cross-product contribute to the high word.
    const lowProduct = this.low * LOW_MULTIPLIER + 11;
    this.high = (Math.imul(this.high, MULTIPLIER_32) + Math.imul(this.low, HIGH_MULTIPLIER) + (lowProduct >>> 16)) | 0;
    this.low = lowProduct & LOW_MASK;
    return this.high >>> (32 - bits);
  }

  nextInt(bound?: number): number {
    if (bound === undefined) {
      return this.next(32) | 0;
    }
    if (!Number.isInteger(bound) || bound <= 0 || bound > 0x7fffffff) {
      throw new RangeError('bound must be a positive 32-bit signed integer.');
    }

    if ((bound & -bound) === bound) {
      return Math.floor(this.next(31) * (bound / 0x80000000));
    }

    let bits: number;
    let value: number;
    do {
      bits = this.next(31);
      value = bits % bound;
    } while (bits - value + (bound - 1) >= 0x80000000);

    return value;
  }

  nextLong(): bigint {
    const high = BigInt.asIntN(32, BigInt(this.next(32)));
    const low = BigInt.asIntN(32, BigInt(this.next(32)));
    return BigInt.asIntN(64, (high << 32n) + low);
  }

  nextBoolean(): boolean {
    return this.next(1) !== 0;
  }

  nextDouble(): number {
    const high = this.next(26);
    const low = this.next(27);
    return (high * 134217728 + low) / 9007199254740992;
  }
}
