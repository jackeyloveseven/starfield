/**
 * Versioned save schema: key -> encoding / defaults / repair, the 12 named dirty
 * families the repairs cover, and the version migration gate.
 * Field-level repair implementations live in save-repairs.ts.
 */

import {
  LIMITS, SAVE_VERSION, MIN_SUPPORTED_VERSION, type Encoding, type Trace,
  repairCollection, repairCredits, repairDryMinutes, repairEscorts, repairFocusEco, repairFocusStats,
  repairFuel, repairPendingPlanet, repairProgression, repairQualityProfile, repairRolls, repairStreak,
  repairTotalFocus, repairUpgrades,
} from './save-repairs.js';

/** The 12 dirty-data families every save is checked against (see tests). */
export const REPAIR_FAMILIES = [
  'nan-default',
  'infinity-clamp',
  'range-clamp',
  'fraction-floor',
  'float-round',
  'numeric-string',
  'enum-default',
  'bool-coerce',
  'object-rebuild',
  'array-rebuild',
  'item-drop',
  'list-cap',
] as const;
export type RepairFamily = (typeof REPAIR_FAMILIES)[number];

/** Map one trace reason onto its family (order matters: enum before generic default). */
export function familyOfReason(reason: string): RepairFamily | null {
  if (reason.indexOf('enum-default') >= 0) return 'enum-default';
  if (reason.indexOf('bool:') >= 0) return 'bool-coerce';
  if (reason.indexOf(':not-object') >= 0 || reason.indexOf('object-rebuild') >= 0) return 'object-rebuild';
  if (reason.indexOf('array-rebuild') >= 0) return 'array-rebuild';
  if (reason.indexOf(':drop-') >= 0) return 'item-drop';
  if (reason.indexOf('list-cap') >= 0) return 'list-cap';
  if (reason.indexOf(':default') >= 0) return 'nan-default';
  if (reason.indexOf('infinity') >= 0) return 'infinity-clamp';
  if (reason.indexOf('clamp') >= 0 || reason.indexOf('hue') >= 0) return 'range-clamp';
  if (reason.indexOf(':floor') >= 0) return 'fraction-floor';
  if (reason.indexOf(':round') >= 0) return 'float-round';
  if (reason.indexOf('parsed-string') >= 0) return 'numeric-string';
  return null;
}

export interface KeySchema {
  readonly key: string;
  readonly encoding: Encoding;
  readonly version: number;
  readonly defaults: () => unknown;
  readonly repair: (value: unknown, trace: Trace) => unknown;
}

function entry(
  key: string,
  encoding: Encoding,
  defaults: () => unknown,
  repair: (value: unknown, trace: Trace) => unknown,
): KeySchema {
  return { key, encoding, version: SAVE_VERSION, defaults, repair };
}

function upgradeDefaults(): Record<string, number> {
  return { engineSpeed: 1, fuelCapacity: 1, burnEfficiency: 1, shieldHarmonics: 1, deepRadar: 1, tractorBeam: 1 };
}

function progressionDefaults(): Record<string, number> {
  return {
    xp: 0, rankIdx: 1, totalScans: 0, totalSlings: 0, totalRelics: 0,
    totalEvades: 0, totalContracts: 0, totalUpgrades: 0, totalHatched: 0,
  };
}

function focusDefaults(): Record<string, unknown> {
  return {
    totalFocusMinutes: 0,
    completedVoyages: 0,
    failedVoyages: 0,
    currentStreak: 0,
    bestStreak: 0,
    unlockedRewards: { hull_titan: false, trail_golden: false, relic_focus: false },
    history: [],
  };
}

/** Every key the gameplay layer owns; mirrors src/sf-save-manager.js SCHEMA. */
export const SCHEMA: Readonly<Record<string, KeySchema>> = {
  sf_secured_credits_v1: entry('sf_secured_credits_v1', 'int', () => 0, repairCredits),
  sf_fuel_level_v1: entry('sf_fuel_level_v1', 'float', () => 100, repairFuel),
  sf_total_focus_v1: entry('sf_total_focus_v1', 'int', () => 0, repairTotalFocus),
  sf_rolls_v1: entry('sf_rolls_v1', 'int', () => 0, repairRolls),
  sf_dry_v1: entry('sf_dry_v1', 'int', () => 0, repairDryMinutes),
  sf_contract_streak_v1: entry('sf_contract_streak_v1', 'int', () => 0, repairStreak),
  sf_collection_v1: entry('sf_collection_v1', 'json', () => [], repairCollection),
  sf_pending_planet_v1: entry('sf_pending_planet_v1', 'json', () => null, repairPendingPlanet),
  sf_ship_upgrades_v1: entry('sf_ship_upgrades_v1', 'json', upgradeDefaults, repairUpgrades),
  sf_escorts_v1: entry('sf_escorts_v1', 'json', () => [], repairEscorts),
  sf_pilot_progression_v1: entry('sf_pilot_progression_v1', 'json', progressionDefaults, repairProgression),
  starfield_focus_v1: entry('starfield_focus_v1', 'json', focusDefaults, repairFocusStats),
  sf_quality_profile: entry('sf_quality_profile', 'enum', () => LIMITS.PROFILE[1], repairQualityProfile),
  sf_focus_eco: entry('sf_focus_eco', 'bool', () => false, repairFocusEco),
};

export const SCHEMA_KEYS: readonly string[] = Object.keys(SCHEMA);

export interface MigrationOutcome {
  readonly ok: boolean;
  readonly value: unknown;
  readonly reason: string | null;
}

/**
 * Version gate + migration. A payload from the future is rejected (never
 * silently downgraded); an old payload is repaired field by field, which also
 * performs the additive migrations (new fields appear from defaults).
 */
export function migrateRecord(key: string, fromVersion: number, value: unknown, trace: Trace): MigrationOutcome {
  if (!Number.isInteger(fromVersion) || fromVersion < MIN_SUPPORTED_VERSION) {
    return { ok: false, value: null, reason: 'E_VERSION_TOO_OLD' };
  }
  if (fromVersion > SAVE_VERSION) return { ok: false, value: null, reason: 'E_VERSION_NEW' };
  const schema = SCHEMA[key];
  if (!schema) return { ok: true, value, reason: null };
  if (fromVersion < SAVE_VERSION) trace.push('migrated:v' + fromVersion + '->v' + SAVE_VERSION + ':' + key);
  return { ok: true, value: schema.repair(value, trace), reason: null };
}
