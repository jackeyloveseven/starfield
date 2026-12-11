/**
 * Field-level repair rules used by the versioned save schema (12 dirty families).
 *
 * Ported from the rules in src/sf-save-manager.js (Build 213) into pure TS:
 *   - surgical repair: only the dirty field changes, sibling fields survive;
 *   - NaN -> default, +/-Infinity -> nearest legal bound, out-of-window ->
 *     nearest bound, a non-numeric string -> parsed when it is numeric;
 *   - a record that is absent is reported, never fabricated.
 * Every repair pushes a named reason into the caller's trace so a test can prove
 * which field was healed.
 */

export const SAVE_VERSION = 3;
export const MIN_SUPPORTED_VERSION = 1;

export type Encoding = 'json' | 'int' | 'float' | 'enum' | 'bool';
export type Trace = string[];

export const LIMITS = {
  CREDITS: 1000000000,
  FUEL: 400,
  TOTAL_FOCUS_MIN: 100000000,
  ROLLS: 1000000000,
  DRY_MIN: 1000000,
  STREAK: 1000000,
  CORES: 1000000,
  RANK_IDX: 8,
  COLLECTION: 200,
  ESCORTS: 3,
  ESCORT_ID_MAX: 15,
  HISTORY: 50,
  UPGRADE_MAX: 5,
  HUES: 360,
  TIERS: ['common', 'rare', 'epic', 'legend', 'myth'] as const,
  MINUTES: [15, 30, 60] as const,
  PROFILE: ['2k', 'balanced', 'powersave'] as const,
  FPS_MODE: ['uncapped', '60', '45'] as const,
  HISTORY_STATUS: ['SUCCESS', 'FAILED'] as const,
} as const;

export function isObj(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function inList<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).indexOf(value) >= 0;
}

/** Explicit legal-window number coercion with a named trace entry per repair. */
export function numIn(
  value: unknown,
  min: number,
  max: number,
  def: number,
  integer: boolean,
  trace: Trace,
  field: string,
): number {
  let v = value;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    const parsed = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(parsed)) {
      v = parsed;
      trace.push('field:' + field + ':parsed-string');
    }
  }
  if (typeof v !== 'number' || v !== v) {
    trace.push('field:' + field + ':default');
    return def;
  }
  if (!Number.isFinite(v)) {
    trace.push('field:' + field + ':infinity');
    return v > 0 ? max : min;
  }
  let x = integer ? Math.floor(v) : Math.round(v * 10) / 10;
  if (x < min) {
    trace.push('field:' + field + ':clamp-min');
    x = min;
  } else if (x > max) {
    trace.push('field:' + field + ':clamp-max');
    x = max;
  } else if (x !== v) {
    trace.push('field:' + field + (integer ? ':floor' : ':round'));
  }
  return x;
}

export function normHue(value: unknown, trace: Trace): number {
  const n = numIn(value, -1e9, 1e9, 0, true, trace, 'hue');
  return ((n % LIMITS.HUES) + LIMITS.HUES) % LIMITS.HUES;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

export function repairCredits(value: unknown, trace: Trace): number {
  return numIn(value, 0, LIMITS.CREDITS, 0, true, trace, 'credits');
}

export function repairFuel(value: unknown, trace: Trace): number {
  return numIn(value, 0, LIMITS.FUEL, 100, false, trace, 'fuel');
}

export function repairTotalFocus(value: unknown, trace: Trace): number {
  return numIn(value, 0, LIMITS.TOTAL_FOCUS_MIN, 0, true, trace, 'totalFocus');
}

export function repairRolls(value: unknown, trace: Trace): number {
  return numIn(value, 0, LIMITS.ROLLS, 0, true, trace, 'rolls');
}

export function repairDryMinutes(value: unknown, trace: Trace): number {
  return numIn(value, 0, LIMITS.DRY_MIN, 0, true, trace, 'dryMinutes');
}

export function repairStreak(value: unknown, trace: Trace): number {
  return numIn(value, 0, LIMITS.STREAK, 0, true, trace, 'streak');
}

export function repairQualityProfile(value: unknown, trace: Trace): string {
  if (inList(LIMITS.PROFILE, value)) return value;
  trace.push('enum:quality');
  return LIMITS.PROFILE[1];
}

export const UPGRADE_KEYS = ['engineSpeed', 'fuelCapacity', 'burnEfficiency', 'shieldHarmonics', 'deepRadar', 'tractorBeam'] as const;
export const PROGRESSION_KEYS = [
  'xp', 'rankIdx', 'totalScans', 'totalSlings', 'totalRelics', 'totalEvades', 'totalContracts', 'totalUpgrades', 'totalHatched',
] as const;
export const FOCUS_STAT_KEYS = ['totalFocusMinutes', 'completedVoyages', 'failedVoyages', 'currentStreak', 'bestStreak'] as const;
export const REWARD_KEYS = ['hull_titan', 'trail_golden', 'relic_focus'] as const;

export function isFocusMinutesValue(value: unknown): boolean {
  return value === 15 || value === 30 || value === 60;
}

/** Booleans arrive as true/false, 1/0 or "true"/"false"/"on"/"off". */
export function repairFocusEco(value: unknown, trace: Trace): boolean {
  if (value === true || value === false) return value;
  if (value === 1 || value === 'true' || value === 'on') {
    trace.push('bool:focusEco:coerced-true');
    return true;
  }
  if (value === 0 || value === 'false' || value === 'off') {
    trace.push('bool:focusEco:coerced-false');
    return false;
  }
  trace.push('bool:focusEco:default');
  return false;
}

function repairCollectionItem(item: unknown, trace: Trace, index: number): Record<string, unknown> | null {
  if (!isObj(item)) {
    trace.push('collection[' + index + ']:drop-non-object');
    return null;
  }
  if (typeof item.id !== 'string' || item.id.trim() === '') {
    trace.push('collection[' + index + ']:drop-missing-id');
    return null;
  }
  const out: Record<string, unknown> = { ...item };
  if (!inList(LIMITS.TIERS, out.tier)) {
    trace.push('collection[' + index + ']:enum-default-tier');
    out.tier = LIMITS.TIERS[0];
  }
  if (typeof out.name !== 'string' || out.name.trim() === '') {
    trace.push('collection[' + index + ']:enum-default-name');
    out.name = '未知星体';
  }
  if (!isFocusMinutesValue(out.minutes)) {
    trace.push('collection[' + index + ']:enum-default-minutes');
    out.minutes = 15;
  }
  const hue = normHue(out.hue, trace);
  if (hue !== out.hue) trace.push('collection[' + index + ']:hue-normalized');
  out.hue = hue;
  if (out.at !== '' && !isIsoDate(out.at)) {
    trace.push('collection[' + index + ']:date-default');
    out.at = '';
  }
  return out;
}

export function repairCollection(value: unknown, trace: Trace): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    trace.push('collection:array-rebuild');
    return [];
  }
  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < value.length; i++) {
    const fixed = repairCollectionItem(value[i], trace, i);
    if (!fixed) continue;
    const id = fixed.id as string;
    if (seen.has(id)) {
      trace.push('collection[' + i + ']:drop-duplicate-id');
      continue;
    }
    seen.add(id);
    out.push(fixed);
    if (out.length >= LIMITS.COLLECTION) {
      if (i < value.length - 1) trace.push('collection:list-cap');
      break;
    }
  }
  return out;
}

export function repairPendingPlanet(value: unknown, trace: Trace): Record<string, unknown> | null {
  if (value === null || typeof value === 'undefined') return null;
  if (!isObj(value)) {
    trace.push('pending:object-rebuild-null');
    return null;
  }
  const out: Record<string, unknown> = { ...value };
  if (typeof out.name !== 'string' || out.name.trim() === '') {
    trace.push('pending:enum-default-name');
    out.name = '未知星体';
  }
  const hue = normHue(out.hue, trace);
  if (hue !== out.hue) trace.push('pending:hue-normalized');
  out.hue = hue;
  if (!inList(LIMITS.TIERS, out.tier)) {
    trace.push('pending:enum-default-tier');
    out.tier = LIMITS.TIERS[0];
  }
  if (out.discoveredAt !== '' && !isIsoDate(out.discoveredAt)) {
    trace.push('pending:date-default');
    out.discoveredAt = '';
  }
  return out;
}

export function repairUpgrades(value: unknown, trace: Trace): Record<string, number> {
  const src: Record<string, unknown> = isObj(value) ? value : {};
  if (!isObj(value)) trace.push('upgrades:object-rebuild');
  const out: Record<string, number> = {};
  for (let i = 0; i < UPGRADE_KEYS.length; i++) {
    const key = UPGRADE_KEYS[i]!;
    out[key] = numIn(src[key], 1, LIMITS.UPGRADE_MAX, 1, true, trace, key);
  }
  return out;
}

export function repairEscorts(value: unknown, trace: Trace): number[] {
  if (!Array.isArray(value)) {
    trace.push('escorts:array-rebuild');
    return [];
  }
  const out: number[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < value.length; i++) {
    const id = numIn(value[i], 0, LIMITS.ESCORT_ID_MAX, -1, true, trace, 'escorts[' + i + ']');
    if (id < 0) continue;
    if (seen.has(id)) {
      trace.push('escorts[' + i + ']:drop-duplicate-id');
      continue;
    }
    seen.add(id);
    out.push(id);
    if (out.length >= LIMITS.ESCORTS) {
      if (i < value.length - 1) trace.push('escorts:list-cap');
      break;
    }
  }
  return out;
}

export function repairProgression(value: unknown, trace: Trace): Record<string, number> {
  const src: Record<string, unknown> = isObj(value) ? value : {};
  if (!isObj(value)) trace.push('progression:object-rebuild');
  const out: Record<string, number> = {};
  for (let i = 0; i < PROGRESSION_KEYS.length; i++) {
    const key = PROGRESSION_KEYS[i]!;
    out[key] = key === 'rankIdx'
      ? numIn(src[key], 0, LIMITS.RANK_IDX, 1, true, trace, key)
      : numIn(src[key], 0, 1000000000, 0, true, trace, key);
  }
  return out;
}

export function repairFocusStats(value: unknown, trace: Trace): Record<string, unknown> {
  const src: Record<string, unknown> = isObj(value) ? value : {};
  if (!isObj(value)) trace.push('focusStats:object-rebuild');
  const out: Record<string, unknown> = {};
  for (let i = 0; i < FOCUS_STAT_KEYS.length; i++) {
    const key = FOCUS_STAT_KEYS[i]!;
    out[key] = numIn(src[key], 0, 1000000000, 0, true, trace, key);
  }
  const rewardSrc: Record<string, unknown> = isObj(src.unlockedRewards) ? src.unlockedRewards : {};
  if (!isObj(src.unlockedRewards)) trace.push('focusStats:object-rebuild-rewards');
  const rewards: Record<string, boolean> = {};
  for (let i = 0; i < REWARD_KEYS.length; i++) {
    const key = REWARD_KEYS[i]!;
    rewards[key] = repairFocusEco(rewardSrc[key], trace);
  }
  out.unlockedRewards = rewards;

  const history = Array.isArray(src.history) ? src.history : [];
  if (!Array.isArray(src.history)) trace.push('focusStats:array-rebuild-history');
  const fixedHistory: Record<string, unknown>[] = [];
  for (let i = 0; i < history.length; i++) {
    const entry = history[i];
    if (!isObj(entry)) {
      trace.push('history[' + i + ']:drop-non-object');
      continue;
    }
    const fixed: Record<string, unknown> = { ...entry };
    if (!inList(LIMITS.TIERS, fixed.tier)) {
      trace.push('history[' + i + ']:enum-default-tier');
      fixed.tier = LIMITS.TIERS[0];
    }
    if (!isFocusMinutesValue(fixed.minutes)) {
      trace.push('history[' + i + ']:enum-default-minutes');
      fixed.minutes = 15;
    }
    if (!inList(LIMITS.HISTORY_STATUS, fixed.status)) {
      trace.push('history[' + i + ']:enum-default-status');
      fixed.status = LIMITS.HISTORY_STATUS[0];
    }
    fixedHistory.push(fixed);
    if (fixedHistory.length >= LIMITS.HISTORY) {
      if (i < history.length - 1) trace.push('focusStats:list-cap-history');
      break;
    }
  }
  out.history = fixedHistory;
  return out;
}
