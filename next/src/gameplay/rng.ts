/**
 * Deterministic PRNG core (zero dependencies, zero rendering).
 *
 * procedural-gen Pattern 1/2: we own the randomness, so one seed reproduces one
 * world on every runtime. SplitMix64 is implemented by hand (bigint, 64-bit) so
 * the sequence cannot drift with an engine/library update, and child streams are
 * derived per system ("chunk", "card", "mission") so adding one roll to one
 * system never reshuffles another.
 */

export const MASK64 = (1n << 64n) - 1n;
const SPLITMIX_GOLDEN = 0x9e3779b97f4a7c15n;

/** UTF-8 bytes of a JS string (lone surrogates are encoded as U+FFFD). */
export function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    else if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

/** UTF-8 bytes back to a string; unpaired continuation bytes become U+FFFD. */
export function utf8Decode(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i]!;
    let cp: number;
    let len: number;
    if (b0 < 0x80) { cp = b0; len = 1; }
    else if (b0 < 0xe0) { cp = b0 & 0x1f; len = 2; }
    else if (b0 < 0xf0) { cp = b0 & 0x0f; len = 3; }
    else { cp = b0 & 0x07; len = 4; }
    if (i + len > bytes.length) { out += '\ufffd'; break; }
    for (let k = 1; k < len; k++) cp = (cp << 6) | (bytes[i + k]! & 0x3f);
    out += String.fromCodePoint(cp > 0x10ffff ? 0xfffd : cp);
    i += len;
  }
  return out;
}

export const FNV_OFFSET_32 = 0x811c9dc5;
export const FNV_PRIME_32 = 0x01000193;

/** FNV-1a 32 over UTF-8 bytes. Stable, order independent of locale. */
export function fnv1a32(text: string, basis: number = FNV_OFFSET_32): number {
  let h = basis >>> 0;
  const bytes = utf8Bytes(String(text));
  for (let i = 0; i < bytes.length; i++) {
    h = (h ^ bytes[i]!) >>> 0;
    h = Math.imul(h, FNV_PRIME_32) >>> 0;
  }
  return h >>> 0;
}

/** FNV-1a 64 as hex, for digests that must survive a 32-bit collision. */
export function fnv1a64Hex(text: string): string {
  let h = 0xcbf29ce484222325n;
  const bytes = utf8Bytes(String(text));
  for (let i = 0; i < bytes.length; i++) {
    h = (h ^ BigInt(bytes[i]!)) & MASK64;
    h = (h * 0x100000001b3n) & MASK64;
  }
  return h.toString(16).padStart(16, '0');
}

export function hex32(n: number): string {
  return (n >>> 0).toString(16).padStart(8, '0');
}

/**
 * SplitMix64. Pinned first outputs for seed 0 (see tests):
 * E220A8397B1DCDAF, 6E789E6AA1B965F4, 06C45D188009454F.
 */
export class SplitMix64 {
  private state: bigint;

  constructor(seed: bigint | number) {
    this.state = (typeof seed === 'bigint' ? seed : BigInt(Math.trunc(seed))) & MASK64;
  }

  get snapshot(): bigint {
    return this.state;
  }

  clone(): SplitMix64 {
    return new SplitMix64(this.state);
  }

  nextU64(): bigint {
    this.state = (this.state + SPLITMIX_GOLDEN) & MASK64;
    let z = this.state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
    return (z ^ (z >> 31n)) & MASK64;
  }

  /** Uniform integer in [0, n), rejection sampled so there is no modulo bias. */
  below(n: number): number {
    if (!Number.isInteger(n) || n <= 0) throw new Error('SplitMix64.below(n): n must be a positive integer');
    const N = BigInt(n);
    const limit = MASK64 - ((MASK64 + 1n) % N);
    let x = this.nextU64();
    while (x > limit) x = this.nextU64();
    return Number(x % N);
  }

  /** Uniform integer in [min, max). */
  int(min: number, max: number): number {
    const span = Math.floor(max) - Math.ceil(min);
    if (span <= 0) return Math.ceil(min);
    return Math.ceil(min) + this.below(span);
  }

  /** Uniform float in [0, 1) with 53 bits of precision. */
  float(): number {
    return Number(this.nextU64() >> 11n) / 9007199254740992;
  }
}

/** Derive a child stream seed from a base seed and system tags. */
export function deriveSeed(base: bigint, ...parts: (string | number | bigint)[]): bigint {
  let h = 0xcbf29ce484222325n;
  for (let p = 0; p < parts.length; p++) {
    const bytes = utf8Bytes(String(parts[p]));
    for (let i = 0; i < bytes.length; i++) {
      h = (h ^ BigInt(bytes[i]!)) & MASK64;
      h = (h * 0x100000001b3n) & MASK64;
    }
    h = (h ^ 0x9e3779b97f4a7c15n) & MASK64;
  }
  const rng = new SplitMix64(base);
  return (h ^ rng.nextU64()) & MASK64;
}

export interface WeightedEntry<T> {
  item: T;
  weight: number;
}

/** Weighted pick with a deterministic roll; zero-weight entries are never returned. */
export function weightedPick<T>(rng: SplitMix64, table: readonly WeightedEntry<T>[]): T {
  let total = 0;
  for (let i = 0; i < table.length; i++) {
    const w = table[i]!.weight;
    if (w > 0) total += w;
  }
  if (total <= 0) throw new Error('weightedPick: table has no positive weight');
  const roll = rng.float() * total;
  let upto = 0;
  for (let i = 0; i < table.length; i++) {
    const e = table[i]!;
    if (e.weight <= 0) continue;
    upto += e.weight;
    if (roll < upto) return e.item;
  }
  for (let i = table.length - 1; i >= 0; i--) {
    const e = table[i]!;
    if (e.weight > 0) return e.item;
  }
  throw new Error('weightedPick: unreachable');
}

/** Index version of weightedPick, used where the caller wants the roll recorded. */
export function weightedPickIndex(rng: SplitMix64, weights: readonly number[]): number {
  let total = 0;
  for (let i = 0; i < weights.length; i++) {
    if (weights[i]! > 0) total += weights[i]!;
  }
  if (total <= 0) throw new Error('weightedPickIndex: no positive weight');
  const roll = rng.float() * total;
  let upto = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i]!;
    if (w <= 0) continue;
    upto += w;
    if (roll < upto) return i;
  }
  return weights.length - 1;
}

/** Stable JSON-ish digest used by tests and debug pages. */
export function stableDigest(value: unknown): string {
  return fnv1a64Hex(JSON.stringify(value));
}
