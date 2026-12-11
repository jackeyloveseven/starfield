/**
 * Determinism tests: pinned PRNG vectors, distribution sanity, seed derivation.
 * procedural-gen Check step 2/3: a shared seed is only useful if the numbers it
 * produces are pinned by a test.
 */

import { Suite, assert, assertClose, assertEqual, assertThrows, type SelfCheck } from '../harness.js';
import {
  SplitMix64, deriveSeed, fnv1a32, fnv1a64Hex, stableDigest, utf8Bytes, utf8Decode, weightedPick,
} from '../../src/gameplay/rng.js';

const PINNED_SPLITMIX0 = [0xe220a8397b1dcdafn, 0x6e789e6aa1b965f4n, 0x06c45d188009454fn];

export function register(suite: Suite): void {
  suite.add('rng.fnv1a-pinned-vectors', () => {
    assertEqual(fnv1a32(''), 0x811c9dc5, 'FNV-1a 32 of empty string');
    assertEqual(fnv1a32('a'), 0xe40c292c, 'FNV-1a 32 of a');
    assertEqual(fnv1a32('foobar'), 0xbf9cf968, 'FNV-1a 32 of foobar');
    assertEqual(fnv1a32('星场'), fnv1a32('星场'), 'FNV-1a 32 is stable for CJK');
  });

  suite.add('rng.splitmix64-pinned-vector', () => {
    const rng = new SplitMix64(0);
    for (let i = 0; i < PINNED_SPLITMIX0.length; i++) {
      assertEqual(rng.nextU64(), PINNED_SPLITMIX0[i]!, 'SplitMix64 seed 0 output ' + i);
    }
  });

  suite.add('rng.splitmix64-state-resume', () => {
    const a = new SplitMix64(42);
    a.nextU64();
    const resumed = new SplitMix64(a.snapshot);
    const b = new SplitMix64(42);
    b.nextU64();
    assertEqual(resumed.nextU64(), b.nextU64(), 'resuming from a snapshot replays the stream');
    const clone = b.clone();
    assertEqual(clone.nextU64(), b.nextU64(), 'clone advances independently from the same state');
  });

  suite.add('rng.below-is-in-range', () => {
    const rng = new SplitMix64(12345);
    for (let i = 0; i < 2000; i++) {
      const value = rng.below(7);
      assert(Number.isInteger(value) && value >= 0 && value < 7, 'below(7) returned ' + value);
    }
    assertThrows(() => rng.below(0), 'below(0) must throw');
    assertThrows(() => rng.below(-3), 'below(-3) must throw');
  });

  suite.add('rng.float-is-half-open-unit-interval', () => {
    const rng = new SplitMix64(777);
    let min = 1;
    let max = 0;
    let sum = 0;
    for (let i = 0; i < 20000; i++) {
      const value = rng.float();
      assert(value >= 0 && value < 1, 'float() out of [0,1): ' + value);
      if (value < min) min = value;
      if (value > max) max = value;
      sum += value;
    }
    assertClose(sum / 20000, 0.5, 0.01, 'float() mean');
    assert(max > 0.99 && min < 0.01, 'float() should cover both tails');
  });

  suite.add('rng.seed-derivation-is-system-scoped', () => {
    const base = 0x1234567890abcdefn;
    assertEqual(deriveSeed(base, 'chunk', 1, 2), deriveSeed(base, 'chunk', 1, 2), 'deriveSeed is deterministic');
    assert(deriveSeed(base, 'chunk', 1, 2) !== deriveSeed(base, 'card', 1, 2), 'systems get different child streams');
    assert(deriveSeed(base, 'chunk', 1, 2) !== deriveSeed(base, 'chunk', 1, 3), 'cell index reaches the stream');
  });

  suite.add('rng.weighted-pick-matches-weights', () => {
    const rng = new SplitMix64(999);
    const table = [
      { item: 'common', weight: 60 },
      { item: 'rare', weight: 25 },
      { item: 'epic', weight: 10 },
      { item: 'legend', weight: 4 },
      { item: 'myth', weight: 1 },
    ];
    const counts: Record<string, number> = {};
    const total = 40000;
    for (let i = 0; i < total; i++) {
      const picked = weightedPick(rng, table);
      counts[picked] = (counts[picked] ?? 0) + 1;
    }
    assertClose((counts.myth ?? 0) / total, 0.01, 0.004, 'myth weight 1%');
    assertClose((counts.legend ?? 0) / total, 0.04, 0.006, 'legend weight 4%');
    assertClose((counts.common ?? 0) / total, 0.6, 0.01, 'common weight 60%');
    assertThrows(() => weightedPick(new SplitMix64(1), [{ item: 'x', weight: 0 }]), 'all-zero table must throw');
  });

  suite.add('rng.utf8-roundtrip', () => {
    const samples = ['', 'ascii', '星场 Starfield', 'emoji ✨🚀', 'mixed 中文 and ASCII'];
    for (let i = 0; i < samples.length; i++) {
      const text = samples[i]!;
      assertEqual(utf8Decode(utf8Bytes(text)), text, 'utf8 roundtrip of ' + JSON.stringify(text));
    }
  });

  suite.add('rng.digest-format', () => {
    assertEqual(fnv1a64Hex('').length, 16, 'fnv1a64 hex is 16 chars');
    assertEqual(stableDigest({ a: 1, b: [2, 3] }), stableDigest({ a: 1, b: [2, 3] }), 'stableDigest is stable');
  });
}

/** Mutants: a PRNG whose pinned vector is wrong must be caught by the detector. */
export function selfTest(): SelfCheck[] {
  const checks: SelfCheck[] = [];

  const brokenSplitMixOutput = (): bigint[] => {
    // Same as SplitMix64 but with the final xorshift removed.
    let state = 0n;
    const mask = (1n << 64n) - 1n;
    const out: bigint[] = [];
    for (let i = 0; i < 3; i++) {
      state = (state + 0x9e3779b97f4a7c15n) & mask;
      let z = state;
      z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & mask;
      z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & mask;
      out.push(z);
    }
    return out;
  };
  const splitMixMismatch = brokenSplitMixOutput().some((value, index) => value !== PINNED_SPLITMIX0[index]);
  checks.push({
    name: 'rng.pinned-splitmix-detector',
    caught: splitMixMismatch,
    detail: 'mutant first output=' + brokenSplitMixOutput()[0]!.toString(16) + ' pinned=' + PINNED_SPLITMIX0[0]!.toString(16),
  });

  const brokenFnv = (text: string): number => {
    let hash = 0x811c9dc5;
    const bytes = utf8Bytes(text);
    for (let i = 0; i < bytes.length; i++) {
      hash = ((hash ^ bytes[i]!) * 0x01000193) >>> 0; // Math.imul missing on purpose
    }
    return hash >>> 0;
  };
  const fnvMismatch = brokenFnv('foobar') !== 0xbf9cf968;
  checks.push({
    name: 'rng.pinned-fnv-detector',
    caught: fnvMismatch,
    detail: 'mutant fnv(foobar)=' + brokenFnv('foobar').toString(16) + ' pinned=bf9cf968',
  });

  return checks;
}
