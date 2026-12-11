/**
 * Pomodoro focus engine (pure logic; no DOM, no Date.now, no Math.random).
 *
 * Implements DESIGN-focus-loop.md: 15/30/60-minute voyages, the rarity ladder
 * common..myth, and the pity rule (8 short sessions without an epic+ forces the
 * next hatch to be epic or better). Determinism comes from FNV-1a over
 * (seed, completed-voyage index), so a shared seed replays the same hatches.
 *
 * Frame-rate independence: tick() only decrements the remaining time, so the
 * same 900-second session completes identically at 240 Hz, 30 Hz or from one
 * single 900-second call. A pause is a state, not a timer, so it cannot drift.
 */

import { fnv1a32, SplitMix64, weightedPick, type WeightedEntry } from './rng.js';

export type FocusMinutes = 15 | 30 | 60;
export type FocusPhase = 'idle' | 'focusing' | 'paused' | 'completed' | 'aborted';
export type HatchTier = 'common' | 'rare' | 'epic' | 'legend' | 'myth';

export const FOCUS_MINUTES: readonly FocusMinutes[] = [15, 30, 60];
export const PITY_THRESHOLD_MINUTES = 120;
export const PITY_CONSECUTIVE_SHORT = 8;
export const HISTORY_LIMIT = 50;

export const TIER_RANK: Readonly<Record<HatchTier, number>> = {
  common: 0, rare: 1, epic: 2, legend: 3, myth: 4,
};

export const TIER_LABELS: Readonly<Record<HatchTier, string>> = {
  common: '普通', rare: '稀有', epic: '史诗', legend: '传说', myth: '神话',
};

/** Design-doc distribution per voyage length (relative weights). */
export const HATCH_TABLES: Readonly<Record<FocusMinutes, readonly WeightedEntry<HatchTier>[]>> = {
  15: [
    { item: 'common', weight: 78 },
    { item: 'rare', weight: 20 },
    { item: 'epic', weight: 2 },
  ],
  30: [
    { item: 'common', weight: 40 },
    { item: 'rare', weight: 45 },
    { item: 'epic', weight: 13 },
    { item: 'legend', weight: 2 },
  ],
  60: [
    { item: 'rare', weight: 35 },
    { item: 'epic', weight: 45 },
    { item: 'legend', weight: 18 },
    { item: 'myth', weight: 2 },
  ],
};

/** Pity re-roll: only epic+ entries remain, weighted per voyage length. */
export const PITY_TABLES: Readonly<Record<FocusMinutes, readonly WeightedEntry<HatchTier>[]>> = {
  15: [
    { item: 'epic', weight: 70 },
    { item: 'legend', weight: 25 },
    { item: 'myth', weight: 5 },
  ],
  30: [
    { item: 'epic', weight: 55 },
    { item: 'legend', weight: 35 },
    { item: 'myth', weight: 10 },
  ],
  60: [
    { item: 'epic', weight: 40 },
    { item: 'legend', weight: 40 },
    { item: 'myth', weight: 20 },
  ],
};

export const REWARD_THRESHOLDS: Readonly<Record<'hull_titan' | 'trail_golden' | 'relic_focus', number>> = {
  hull_titan: 300,
  trail_golden: 900,
  relic_focus: 1800,
};

export function isEpicPlus(tier: HatchTier): boolean {
  return TIER_RANK[tier] >= TIER_RANK.epic;
}

export interface HatchRecord {
  readonly index: number;
  readonly minutes: FocusMinutes;
  readonly tier: HatchTier;
  readonly pity: boolean;
  readonly dryMinutesAfter: number;
}

export interface FocusRewards {
  hull_titan: boolean;
  trail_golden: boolean;
  relic_focus: boolean;
}

/** Shape mirrors the starfield_focus_v1 save record (+ dryMinutes = sf_dry_v1). */
export interface FocusStats {
  totalFocusMinutes: number;
  completedVoyages: number;
  failedVoyages: number;
  currentStreak: number;
  bestStreak: number;
  dryMinutes: number;
  history: HatchRecord[];
  unlockedRewards: FocusRewards;
}

export function freshStats(): FocusStats {
  return {
    totalFocusMinutes: 0,
    completedVoyages: 0,
    failedVoyages: 0,
    currentStreak: 0,
    bestStreak: 0,
    dryMinutes: 0,
    history: [],
    unlockedRewards: { hull_titan: false, trail_golden: false, relic_focus: false },
  };
}

export interface FocusSnapshot {
  readonly phase: FocusPhase;
  readonly minutes: FocusMinutes;
  readonly elapsedSec: number;
  readonly remainingSec: number;
  readonly sessionTotalSec: number;
  readonly seedKey: string;
}

export interface FocusTickResult {
  readonly completed: boolean;
  readonly hatch: HatchRecord | null;
}

export function isFocusMinutes(value: unknown): value is FocusMinutes {
  return value === 15 || value === 30 || value === 60;
}

export class FocusEngine {
  readonly seedKey: string;
  private phase: FocusPhase = 'idle';
  private minutes: FocusMinutes = 15;
  private elapsedSec = 0;
  private hatchIndex = 0;
  private readonly state: FocusStats = freshStats();

  constructor(seed: string | number | bigint, stats?: FocusStats) {
    this.seedKey = 'focus:' + String(seed);
    if (stats) this.adoptStats(stats);
  }

  get phaseName(): FocusPhase {
    return this.phase;
  }

  get sessionTotalSec(): number {
    return this.minutes * 60;
  }

  get remainingSec(): number {
    return Math.max(0, this.sessionTotalSec - this.elapsedSec);
  }

  get stats(): Readonly<FocusStats> {
    return this.state;
  }

  snapshot(): FocusSnapshot {
    return {
      phase: this.phase,
      minutes: this.minutes,
      elapsedSec: this.elapsedSec,
      remainingSec: this.remainingSec,
      sessionTotalSec: this.sessionTotalSec,
      seedKey: this.seedKey,
    };
  }

  statsClone(): FocusStats {
    return {
      totalFocusMinutes: this.state.totalFocusMinutes,
      completedVoyages: this.state.completedVoyages,
      failedVoyages: this.state.failedVoyages,
      currentStreak: this.state.currentStreak,
      bestStreak: this.state.bestStreak,
      dryMinutes: this.state.dryMinutes,
      history: this.state.history.slice(),
      unlockedRewards: { ...this.state.unlockedRewards },
    };
  }

  /** Start a voyage; refuses while one is already running instead of restarting it. */
  start(minutes: FocusMinutes): boolean {
    if (!isFocusMinutes(minutes)) throw new Error('FocusEngine.start: minutes must be one of 15/30/60');
    if (this.phase === 'focusing' || this.phase === 'paused') return false;
    this.minutes = minutes;
    this.elapsedSec = 0;
    this.phase = 'focusing';
    return true;
  }

  pause(): boolean {
    if (this.phase !== 'focusing') return false;
    this.phase = 'paused';
    return true;
  }

  resume(): boolean {
    if (this.phase !== 'paused') return false;
    this.phase = 'focusing';
    return true;
  }

  /** Aborting counts as a failed voyage and breaks the streak (never grants a hatch). */
  abort(): boolean {
    if (this.phase !== 'focusing' && this.phase !== 'paused') return false;
    this.phase = 'aborted';
    this.state.failedVoyages++;
    this.state.currentStreak = 0;
    return true;
  }

  /**
   * Advance the session clock. Only a claiming absence from idle/paused/completed
   * moves time; the completion test is a single >= comparison, so dt slicing only
   * changes how many calls happen, never the result.
   */
  tick(dt: number): FocusTickResult {
    if (!Number.isFinite(dt) || dt < 0) throw new Error('FocusEngine.tick: dt must be finite and >= 0');
    if (this.phase !== 'focusing') return { completed: false, hatch: null };
    this.elapsedSec += dt;
    if (this.elapsedSec + 1e-9 < this.sessionTotalSec) return { completed: false, hatch: null };
    this.elapsedSec = this.sessionTotalSec;
    const hatch = this.commit();
    this.phase = 'completed';
    return { completed: true, hatch };
  }

  pityProgress(): { dryMinutes: number; threshold: number; ratio: number } {
    return {
      dryMinutes: this.state.dryMinutes,
      threshold: PITY_THRESHOLD_MINUTES,
      ratio: Math.min(1, this.state.dryMinutes / PITY_THRESHOLD_MINUTES),
    };
  }

  private commit(): HatchRecord {
    const minutes = this.minutes;
    const pity = this.state.dryMinutes >= PITY_THRESHOLD_MINUTES;
    const hash = fnv1a32(this.seedKey + ':hatch:' + this.hatchIndex);
    const rng = new SplitMix64(BigInt(hash));
    const table = pity ? PITY_TABLES[minutes] : HATCH_TABLES[minutes];
    const tier = weightedPick(rng, table);
    this.hatchIndex++;

    this.state.completedVoyages++;
    this.state.totalFocusMinutes += minutes;
    this.state.currentStreak++;
    if (this.state.currentStreak > this.state.bestStreak) this.state.bestStreak = this.state.currentStreak;
    this.state.dryMinutes = isEpicPlus(tier) ? 0 : this.state.dryMinutes + minutes;

    const record: HatchRecord = {
      index: this.state.completedVoyages - 1,
      minutes,
      tier,
      pity,
      dryMinutesAfter: this.state.dryMinutes,
    };
    this.state.history.push(record);
    if (this.state.history.length > HISTORY_LIMIT) this.state.history.splice(0, this.state.history.length - HISTORY_LIMIT);
    this.applyRewards();
    return record;
  }

  private applyRewards(): void {
    const minutes = this.state.totalFocusMinutes;
    for (const key of Object.keys(REWARD_THRESHOLDS) as (keyof FocusRewards)[]) {
      if (minutes >= REWARD_THRESHOLDS[key]) this.state.unlockedRewards[key] = true;
    }
  }

  /** Tolerant adoption of a persisted record (the save engine still owns repair). */
  private adoptStats(stats: FocusStats): void {
    const s = this.state;
    const int = (value: number): number => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
    s.totalFocusMinutes = int(stats.totalFocusMinutes);
    s.completedVoyages = int(stats.completedVoyages);
    s.failedVoyages = int(stats.failedVoyages);
    s.currentStreak = int(stats.currentStreak);
    s.bestStreak = Math.max(int(stats.bestStreak), s.currentStreak);
    s.dryMinutes = int(stats.dryMinutes);
    s.unlockedRewards = { ...freshStats().unlockedRewards, ...stats.unlockedRewards };
    s.history = Array.isArray(stats.history) ? stats.history.slice(-HISTORY_LIMIT) : [];
    this.hatchIndex = s.completedVoyages;
    this.applyRewards();
  }
}
