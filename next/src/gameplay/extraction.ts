/**
 * Extraction ("search / fight / extract") cargo + risk state machine.
 *
 * Pure logic, deterministic: every random draw happens once in the constructor
 * or at a discrete decision, never per frame. Two hard rules are enforced here:
 *   - the 5-second decision prompt always resolves into a SAFE default that
 *     banks the cargo, so a distracted or AFK player can never soft-lock;
 *   - every phase has a deadline and the mission has a hard cap, so no state can
 *     persist forever, whatever dt arrives.
 *
 * Frame-rate independence: tick() splits any dt into <= MAX_SUBSTEP_SEC slices
 * and deadlines are driven by absolute mission time, so 240 Hz, 30 Hz and a
 * single 90-second tick produce the same outcome for the same seed and policy.
 */

import { fnv1a32, SplitMix64 } from './rng.js';

export const DECISION_TIMEOUT_SEC = 5;
export const EXTRACT_DURATION_SEC = 2;
export const MISSION_HARD_CAP_SEC = 90;
export const MAX_SUBSTEP_SEC = 0.25;
export const CARGO_CAPACITY = 8;
export const HEAT_LIMIT = 100;
export const MAX_SUBSTEPS = 4096;

export type Phase = 'approach' | 'looting' | 'decision' | 'extracting' | 'extracted' | 'lost';
export type DecisionAction = 'extract' | 'press';

export const LEGAL_TRANSITIONS: Readonly<Record<Phase, readonly Phase[]>> = {
  approach: ['looting', 'lost'],
  looting: ['decision', 'extracting', 'lost', 'extracted'],
  decision: ['looting', 'extracting', 'extracted', 'lost'],
  extracting: ['extracted', 'lost'],
  extracted: [],
  lost: [],
};

export function isTerminal(phase: Phase): boolean {
  return phase === 'extracted' || phase === 'lost';
}

export interface CargoItem {
  readonly id: string;
  readonly value: number;
  readonly mass: number;
}

export interface LootScheduleEntry {
  readonly at: number;
  readonly item: CargoItem;
}

export interface MissionConfig {
  readonly seed: string | number | bigint;
  readonly ingressSec?: number;
  readonly raidAtSec?: number;
}

export interface ExtractionSnapshot {
  readonly phase: Phase;
  readonly elapsed: number;
  readonly cargo: readonly CargoItem[];
  readonly cargoValue: number;
  readonly cargoMass: number;
  readonly heat: number;
  readonly decisionRemaining: number;
  readonly extractProgress: number;
  readonly raidAt: number;
  readonly decisions: number;
  readonly decisionOffers: number;
  readonly safeDefault: boolean;
  readonly terminal: boolean;
  readonly log: readonly string[];
}

function clampHeat(value: number): number { return Math.max(0, Math.min(HEAT_LIMIT, value)); }

export class ExtractionRun {
  readonly seedKey: string;
  readonly raidAt: number;
  private readonly ingressSec: number;
  private readonly schedule: LootScheduleEntry[] = [];
  private phase: Phase = 'approach';
  private elapsed = 0;
  private lootIndex = 0;
  private readonly cargo: CargoItem[] = [];
  private heat = 0;
  private decisionRemaining = 0;
  private extractProgress = 0;
  private decisions = 0;
  private decisionOffers = 0;
  private pendingDecision = false;
  private safeDefault = false;
  private readonly logLines: string[] = [];
  private readonly rng: SplitMix64;

  constructor(config: MissionConfig) {
    this.seedKey = 'mission:' + String(config.seed);
    const rng = new SplitMix64(BigInt(fnv1a32(this.seedKey)));
    this.rng = rng;
    this.ingressSec = config.ingressSec ?? 3 + rng.below(4);
    this.raidAt = config.raidAtSec ?? 16 + rng.below(34);
    const interval = 3 + rng.below(3);
    const ingress = this.ingressSec;
    for (let i = 0; i < CARGO_CAPACITY; i++) {
      const at = ingress + i * interval + rng.below(3) * 0.5;
      this.schedule.push({
        at,
        item: { id: 'L' + i, value: 40 + rng.below(60), mass: 1 + rng.below(3) },
      });
    }
    this.pushLog('mission-start:ingress=' + this.ingressSec + ',raid=' + this.raidAt);
  }

  get phaseName(): Phase {
    return this.phase;
  }

  get terminal(): boolean {
    return isTerminal(this.phase);
  }

  get cargoValue(): number {
    let total = 0;
    for (let i = 0; i < this.cargo.length; i++) total += this.cargo[i]!.value;
    return total;
  }

  get cargoMass(): number {
    let total = 0;
    for (let i = 0; i < this.cargo.length; i++) total += this.cargo[i]!.mass;
    return total;
  }

  snapshot(): ExtractionSnapshot {
    return {
      phase: this.phase,
      elapsed: this.elapsed,
      cargo: this.cargo.slice(),
      cargoValue: this.cargoValue,
      cargoMass: this.cargoMass,
      heat: this.heat,
      decisionRemaining: this.decisionRemaining,
      extractProgress: this.extractProgress,
      raidAt: this.raidAt,
      decisions: this.decisions,
      decisionOffers: this.decisionOffers,
      safeDefault: this.safeDefault,
      terminal: this.terminal,
      log: this.logLines.slice(-12),
    };
  }

  private pushLog(line: string): void {
    this.logLines.push(line);
    if (this.logLines.length > 64) this.logLines.shift();
  }

  private transition(next: Phase, reason: string): void {
    const allowed = LEGAL_TRANSITIONS[this.phase];
    if (allowed.indexOf(next) < 0) {
      throw new Error('ExtractionRun: illegal transition ' + this.phase + ' -> ' + next + ' (' + reason + ')');
    }
    this.phase = next;
    this.pushLog(reason);
  }

  private enterDecision(reason: string): void {
    this.pendingDecision = false;
    this.decisionRemaining = DECISION_TIMEOUT_SEC;
    this.decisionOffers++;
    this.transition('decision', reason);
  }

  private collectLoot(): void {
    while (this.lootIndex < this.schedule.length) {
      const entry = this.schedule[this.lootIndex]!;
      if (entry.at > this.elapsed + 1e-9) break;
      this.lootIndex++;
      if (this.cargo.length >= CARGO_CAPACITY) {
        this.pushLog('cargo-full:skip:' + entry.item.id);
        continue;
      }
      this.cargo.push(entry.item);
      this.pendingDecision = true;
      this.pushLog('loot:' + entry.item.id + '=' + entry.item.value);
    }
  }

  /** Guaranteed terminal resolution: bank whatever cargo exists, never hang. */
  private forceResolve(reason: string): void {
    if (this.terminal) return;
    this.safeDefault = true;
    if (this.phase === 'approach') {
      this.transition('lost', 'force-resolve:' + reason);
      return;
    }
    this.transition('extracted', 'force-resolve:' + reason);
  }

  private step(dt: number): void {
    this.elapsed += dt;

    // 1. Decision deadline first: the safe default outranks every risk check, so
    //    a timeout tie can never turn into a hang or an unfair loss.
    if (this.phase === 'decision') {
      this.decisionRemaining -= dt;
      if (this.decisionRemaining <= 1e-9) {
        this.decisionRemaining = 0;
        this.decisions++;
        this.safeDefault = true;
        this.transition('extracted', 'timeout-banks-cargo');
        return;
      }
    }

    // 2. Extraction progress while the tractor is reeling the hold in.
    if (this.phase === 'extracting') {
      this.extractProgress += dt / EXTRACT_DURATION_SEC;
      if (this.extractProgress >= 1 - 1e-9) {
        this.extractProgress = 1;
        this.transition('extracted', 'extract-complete');
        return;
      }
    }

    // 3. Approach and loot pickups, driven by absolute mission time.
    if (this.phase === 'approach' && this.elapsed >= this.ingressSec - 1e-9) {
      this.transition('looting', 'ingress-complete');
    }
    if (this.phase === 'looting') {
      const before = this.cargo.length;
      this.collectLoot();
      if (this.pendingDecision && this.cargo.length > before) this.enterDecision('offered');
    }

    // 4. Heat pressure: heavier holds raise the chance of an interdiction.
    if (this.phase === 'looting' || this.phase === 'decision' || this.phase === 'extracting') {
      const multiplier = this.phase === 'extracting' ? 0.5 : 1;
      this.heat = clampHeat(this.heat + (0.6 + 0.22 * this.cargoMass) * multiplier * dt);
      if (this.heat >= HEAT_LIMIT - 1e-9) {
        this.heat = HEAT_LIMIT;
        this.transition('lost', 'heat-overload');
        return;
      }
    }

    // 5. Raid at an absolute scheduled time: dt slicing cannot dodge or rush it.
    if (this.elapsed >= this.raidAt - 1e-9) {
      this.transition('lost', 'raid-interdiction');
      return;
    }

    // 6. Hard cap: no mission may outlive MISSION_HARD_CAP_SEC.
    if (this.elapsed >= MISSION_HARD_CAP_SEC - 1e-9) this.forceResolve('hard-cap');
  }

  /**
   * Advance the machine. Any dt is split into <= MAX_SUBSTEP_SEC slices, which
   * is what makes the outcome independent of the caller's frame rate.
   */
  tick(dt: number): this {
    if (!Number.isFinite(dt) || dt < 0) throw new Error('ExtractionRun.tick: dt must be finite and >= 0');
    let remaining = dt;
    let guard = 0;
    while (remaining > 1e-12 && !this.terminal) {
      const step = Math.min(remaining, MAX_SUBSTEP_SEC);
      this.step(step);
      remaining -= step;
      if (++guard > MAX_SUBSTEPS) {
        this.forceResolve('substep-guard');
        break;
      }
    }
    if (!this.terminal && this.elapsed >= MISSION_HARD_CAP_SEC - 1e-9) this.forceResolve('hard-cap');
    return this;
  }

  /** Player answer to the 5-second prompt. Returns false when it loses the run. */
  decide(action: DecisionAction): boolean {
    if (action !== 'extract' && action !== 'press') throw new Error('ExtractionRun.decide: unknown action ' + String(action));
    if (this.phase !== 'decision') return false;
    this.decisions++;
    if (action === 'extract') {
      this.extractProgress = 0;
      this.transition('extracting', 'player-extract');
      return true;
    }
    const riskChance = Math.min(95, 18 + Math.floor(this.heat / 2) + this.decisions * 3);
    const roll = this.rng.below(100);
    if (roll < riskChance) {
      this.transition('lost', 'press-failed:roll=' + roll + '<' + riskChance);
      return false;
    }
    this.heat = clampHeat(this.heat - 12);
    this.pendingDecision = false;
    this.transition('looting', 'press-ok:roll=' + roll + '>=' + riskChance);
    return true;
  }
}

export type MissionPolicy = (snapshot: ExtractionSnapshot) => DecisionAction | null;

export interface MissionResult {
  readonly seed: string;
  readonly outcome: 'extracted' | 'lost';
  readonly cargoValue: number;
  readonly cargoCount: number;
  readonly heat: number;
  readonly elapsed: number;
  readonly decisions: number;
  readonly safeDefault: boolean;
  readonly terminal: boolean;
}

/** Headless full-mission runner shared by the economy sweep and boundary tests. */
export function simulateMission(
  seed: string | number | bigint,
  policy: MissionPolicy,
  stepSec: number = 1 / 60,
): MissionResult {
  if (!Number.isFinite(stepSec) || stepSec <= 0) throw new Error('simulateMission: stepSec must be > 0');
  const run = new ExtractionRun({ seed });
  let answeredOffers = 0;
  let guard = 0;
  while (!run.terminal) {
    const snap = run.snapshot();
    if (snap.phase === 'decision' && snap.decisionOffers > answeredOffers) {
      answeredOffers = snap.decisionOffers;
      const action = policy(snap);
      if (action) run.decide(action);
    }
    run.tick(stepSec);
    guard++;
    if (guard > 1000000) throw new Error('simulateMission: state machine failed to terminate');
  }
  const final = run.snapshot();
  return {
    seed: run.seedKey,
    outcome: final.phase === 'extracted' ? 'extracted' : 'lost',
    cargoValue: final.cargoValue,
    cargoCount: final.cargo.length,
    heat: final.heat,
    elapsed: final.elapsed,
    decisions: final.decisions,
    safeDefault: final.safeDefault,
    terminal: final.terminal,
  };
}
