/**
 * Save-engine tests: 12 dirty-data families healed field by field, idempotence,
 * missing/unknown reporting, CRC32 envelope roundtrip and version gates.
 */

import { Suite, assert, assertDeepEqual, assertEqual, type SelfCheck } from '../harness.js';
import { SCHEMA } from '../../src/gameplay/save-schema.js';
import { REPAIR_FAMILIES, type RepairFamily } from '../../src/gameplay/save-schema.js';
import {
  IMPORT_ERRORS, base64Decode, canonicalStringify, crc32Text, encodeForStore, exportCode, importCode, validateAll,
} from '../../src/gameplay/save.js';
import type { HealReport } from '../../src/gameplay/save.js';

const dirtyCollection = JSON.stringify([
  { id: 'p1', name: '蓝环', tier: 'legend', minutes: 30, hue: 212, at: '2026-10-01' },
  { id: 'p1', name: 'dup', tier: 'rare', minutes: 15, hue: 10, at: '2026-10-02' },
  { name: 'no-id', tier: 'rare', minutes: 15, hue: 10, at: '2026-10-03' },
  { id: 'p2', name: '', tier: 'unknown-tier', minutes: 23, hue: 725, at: '2026-13-40' },
  'not-an-object',
]);

const dirtyFocusHistory = Array.from({ length: 55 }, (_, i) => ({
  tier: i % 3 === 0 ? 'epic' : 'bogus-tier',
  minutes: i % 4 === 0 ? 45 : 30,
  status: i % 2 === 0 ? 'SUCCESS' : 'nope',
  at: '2026-10-01',
}));

/** One dirty payload per schema key; together they cover all 12 repair families. */
export const DIRTY_STORE: Readonly<Record<string, string>> = {
  sf_secured_credits_v1: 'abc',
  sf_fuel_level_v1: '87.4567',
  sf_total_focus_v1: 'Infinity',
  sf_rolls_v1: '12.9',
  sf_dry_v1: '-12',
  sf_contract_streak_v1: '-5',
  sf_collection_v1: dirtyCollection,
  sf_pending_planet_v1: '"junk"',
  sf_ship_upgrades_v1: JSON.stringify({ engineSpeed: '3', fuelCapacity: 99, burnEfficiency: null, shieldHarmonics: 2 }),
  sf_escorts_v1: JSON.stringify({ 0: 1 }),
  sf_pilot_progression_v1: 'null',
  starfield_focus_v1: JSON.stringify({
    totalFocusMinutes: -10,
    completedVoyages: 12.7,
    failedVoyages: 3,
    currentStreak: 1e12,
    bestStreak: 2,
    unlockedRewards: { hull_titan: 'true', trail_golden: 1, relic_focus: 'off' },
    history: dirtyFocusHistory,
  }),
  sf_quality_profile: '"ultra"',
  sf_focus_eco: '"false"',
};

export function cleanStoreFrom(report: HealReport): Record<string, string> {
  const store: Record<string, string> = {};
  const keys = Object.keys(report.data);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    const schema = SCHEMA[key]!;
    store[key] = encodeForStore(schema.encoding, report.data[key]);
  }
  return store;
}

export interface HealSummary {
  readonly repairedKeys: number;
  readonly families: readonly string[];
  readonly failed: number;
}

/** Detector shared by the test and the self-test mutant. */
export function healSummary(validate: (store: Readonly<Record<string, string>>) => HealReport): HealSummary {
  const report = validate(DIRTY_STORE);
  const families = new Set<string>();
  for (let i = 0; i < report.repaired.length; i++) {
    const entry = report.repaired[i]!;
    for (let f = 0; f < entry.families.length; f++) families.add(entry.families[f]!);
  }
  return { repairedKeys: report.repaired.length, families: Array.from(families).sort(), failed: report.failed.length };
}

export function register(suite: Suite): void {
  suite.add('saves.12-dirty-families-healed', () => {
    const report = validateAll(DIRTY_STORE);
    assertEqual(report.status, 'healed', 'dirty store is healed, not failed');
    assertEqual(report.failed.length, 0, 'no key fails to parse');
    assertEqual(report.repaired.length, 14, 'all 14 schema keys were repaired');
    const families = healSummary(validateAll).families as RepairFamily[];
    assertDeepEqual(families, [...REPAIR_FAMILIES].sort(), 'the corpus exercises all 12 repair families');
    console.log('  [saves] repaired=' + report.repaired.length + ' families=' + families.length + '/' + REPAIR_FAMILIES.length);
  });

  suite.add('saves.repaired-values-are-legal', () => {
    const data = validateAll(DIRTY_STORE).data;
    assertEqual(data.sf_secured_credits_v1, 0, 'credits NaN -> 0');
    assertEqual(data.sf_fuel_level_v1, 87.5, 'fuel rounds to one decimal');
    assertEqual(data.sf_total_focus_v1, 100000000, 'infinite focus clamps to the maximum');
    assertEqual(data.sf_rolls_v1, 12, 'fractional rolls floored');
    assertEqual(data.sf_dry_v1, 0, 'negative dry minutes clamped to 0');
    assertEqual(data.sf_contract_streak_v1, 0, 'negative streak clamped to 0');
    const collection = data.sf_collection_v1 as Record<string, unknown>[];
    assertEqual(collection.length, 2, 'duplicate and id-less items dropped');
    assertEqual(collection[0]!.tier, 'legend', 'valid tier kept');
    assertEqual(collection[1]!.tier, 'common', 'invalid tier -> common');
    assertEqual(collection[1]!.minutes, 15, 'invalid minutes -> 15');
    assertEqual(collection[1]!.hue, 5, 'hue 725 normalized to 5');
    assertEqual(collection[1]!.at, '', 'invalid date cleared');
    assertEqual(data.sf_pending_planet_v1, null, 'non-object pending planet dropped');
    const upgrades = data.sf_ship_upgrades_v1 as Record<string, number>;
    assertEqual(upgrades.engineSpeed, 3, 'upgrade numeric string parsed');
    assertEqual(upgrades.fuelCapacity, 5, 'upgrade above max clamped to 5');
    assertEqual(upgrades.burnEfficiency, 1, 'upgrade null -> default 1');
    assertEqual(upgrades.shieldHarmonics, 2, 'valid upgrade kept');
    const escorts = data.sf_escorts_v1 as number[];
    assertDeepEqual(escorts, [], 'non-array escorts rebuilt as empty list');
    const progression = data.sf_pilot_progression_v1 as Record<string, number>;
    assertEqual(progression.rankIdx, 1, 'rankIdx default 1');
    assertEqual(progression.xp, 0, 'xp default 0');
    const focus = data.starfield_focus_v1 as Record<string, unknown>;
    assertEqual(focus.totalFocusMinutes, 0, 'negative focus minutes clamped');
    assertEqual(focus.completedVoyages, 12, 'fractional voyage count floored');
    assertEqual(focus.currentStreak, 1000000000, 'streak clamped to the legal max');
    assertEqual((focus.history as unknown[]).length, 50, 'history capped at 50');
    const rewards = focus.unlockedRewards as Record<string, boolean>;
    assertEqual(rewards.hull_titan, true, 'bool "true" coerced');
    assertEqual(rewards.trail_golden, true, 'bool 1 coerced');
    assertEqual(rewards.relic_focus, false, 'bool "off" coerced');
    assertEqual(data.sf_quality_profile, 'balanced', 'invalid profile -> balanced');
    assertEqual(data.sf_focus_eco, false, 'bool "false" coerced');
  });

  suite.add('saves.heal-is-idempotent', () => {
    const first = validateAll(DIRTY_STORE);
    const clean = cleanStoreFrom(first);
    const second = validateAll(clean);
    assertEqual(second.status, 'ok', 'second pass finds nothing to repair');
    assertEqual(second.repaired.length, 0, 'no repair on the healed store');
    assertDeepEqual(second.data, first.data, 'healed values are stable');
  });

  suite.add('saves.missing-and-unknown-reported', () => {
    const partial = { sf_rolls_v1: '3', mystery_key_v9: 'whatever' };
    const report = validateAll(partial);
    assert(report.missing.length === 13, 'missing keys reported, got ' + report.missing.length);
    assertDeepEqual(report.unknown, ['mystery_key_v9'], 'unknown key reported');
    assert(!Object.prototype.hasOwnProperty.call(report.data, 'mystery_key_v9'), 'unknown key not stored');
    assert(!Object.prototype.hasOwnProperty.call(report.data, 'sf_fuel_level_v1'), 'missing key not fabricated');
    assertEqual(report.data.sf_rolls_v1, 3, 'present key still parsed');
  });

  suite.add('saves.json-garbage-is-a-failure-not-a-silent-reset', () => {
    const report = validateAll({ sf_collection_v1: '[{oops', sf_rolls_v1: '4' });
    assertEqual(report.status, 'failed', 'unparseable JSON is reported as failed');
    assertEqual(report.failed[0]!.key, 'sf_collection_v1', 'failure names the key');
    assertEqual(report.failed[0]!.reason, 'json-parse-failed', 'failure reason');
    assert(!Object.prototype.hasOwnProperty.call(report.data, 'sf_collection_v1'), 'failed key not written');
  });

  suite.add('saves.envelope-roundtrip-and-determinism', () => {
    const payload = {
      sf_secured_credits_v1: '1200',
      sf_collection_v1: JSON.stringify([{ id: 'p1', name: '蓝环星', tier: 'myth', minutes: 60, hue: 212, at: '2026-10-01' }]),
      sf_quality_profile: 'balanced',
      note: '星场存档 ✓',
    };
    const code = exportCode(payload);
    assert(code.length > 0 && base64Decode(code) !== null, 'code is valid base64');
    assertEqual(exportCode(payload), code, 'export is deterministic');
    const imported = importCode(code);
    assert(imported.ok, 'import accepted');
    assertEqual(imported.version, 3, 'imported envelope version');
    assertDeepEqual(imported.payload, JSON.parse(canonicalStringify(payload)), 'payload roundtrips');
    assertEqual(crc32Text('123456789'), 0xcbf43926, 'CRC32 IEEE check vector');
  });

  suite.add('saves.corrupted-code-rejected', () => {
    const code = exportCode({ sf_rolls_v1: '9', sf_fuel_level_v1: '200' });
    const index = Math.floor(code.length / 2);
    const flipped = code.slice(0, index) + (code[index] === 'A' ? 'B' : 'A') + code.slice(index + 1);
    const result = importCode(flipped);
    assert(!result.ok, 'tampered code is rejected');
    assertEqual(result.payload, null, 'no payload escapes a rejected code');
    assert(result.reason !== null && result.reason.indexOf('E_BAD') === 0, 'rejection uses an E_BAD reason, got ' + result.reason);
    assertEqual(importCode('not base64!!').reason, IMPORT_ERRORS.BASE64, 'invalid base64 rejected');
  });

  suite.add('saves.version-gates', () => {
    const future = importCode(exportCode({ sf_rolls_v1: '1' }, 99));
    assert(!future.ok, 'a newer save is rejected');
    assertEqual(future.reason, IMPORT_ERRORS.VERSION_NEW, 'newer version reason');
    const ancient = validateAll(cleanStoreFrom(validateAll(DIRTY_STORE)), 1);
    assertEqual(ancient.status, 'healed', 'old payload reports the migration as a heal');
    for (let i = 0; i < ancient.repaired.length; i++) {
      const reasons = ancient.repaired[i]!.reasons;
      assertEqual(reasons.length, 1, 'migration adds exactly one reason for ' + ancient.repaired[i]!.key);
      assert(reasons[0]!.indexOf('migrated:v1->v3:') === 0, 'reason is the migration marker, got ' + reasons[0]);
    }
    const oldDirty = validateAll({ sf_collection_v1: JSON.stringify([{ id: 'p1', name: 'x', minutes: 15 }]) }, 1);
    assert(oldDirty.repaired[0]!.reasons.indexOf('migrated:v1->v3:sf_collection_v1') >= 0, 'old payload is migrated');
  });
}

/** Self-test: an identity "validator" that never repairs must be caught. */
export function selfTest(): SelfCheck[] {
  const identity = (store: Readonly<Record<string, string>>): HealReport => ({
    status: 'ok',
    ok: [],
    repaired: [],
    failed: [],
    missing: [],
    unknown: Object.keys(store),
    data: {},
  });
  const real = healSummary(validateAll);
  const mutant = healSummary(identity);
  return [
    {
      name: 'saves.dirty-corpus-detector',
      caught: real.repairedKeys === 14 && real.families.length === REPAIR_FAMILIES.length && mutant.repairedKeys === 0,
      detail: 'real repaired=' + real.repairedKeys + ' families=' + real.families.length + '; identity mutant repaired=' + mutant.repairedKeys,
    },
    {
      name: 'saves.crc-detector',
      caught: crc32Text('123456789') === 0xcbf43926 && crc32Text('123456788') !== 0xcbf43926,
      detail: 'CRC32 pinned vector and single-byte sensitivity',
    },
  ];
}
