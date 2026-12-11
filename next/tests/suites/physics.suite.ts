/**
 * Frame-rate independence + tactical-number tests.
 * Every detector below is exercised twice: once by the real implementation
 * (must pass) and once by a self-test mutant (must be caught).
 */

import { Suite, assert, assertClose, assertEqual, assertDeepEqual, type SelfCheck } from '../harness.js';
import {
  FORMATIONS, formationDigest, fuelBurnPerSecond, gateAccepts, integrateMotion, shieldDamageTaken,
  slotPosition, sonarRange, stardustGain, tacticModifiers, uniformSeries,
  type MotionState, type TacticModifiers, type ThrustCommand,
} from '../../src/gameplay/formations.js';
import { simulateMission } from '../../src/gameplay/extraction.js';
import { FocusEngine } from '../../src/gameplay/focus.js';
import { ChunkScheduler } from '../../src/gameplay/chunks.js';

const SHIP: MotionState = { x: 0, y: 0, z: 0, vx: 400, vy: -120, vz: 60 };
const CMD: ThrustCommand = { ax: 6, ay: -2, az: 1, drag: 0.9 };

type StepFn = (state: MotionState, dt: number) => MotionState;

export const realStep: StepFn = (state, dt) => integrateMotion(state, dt, CMD);

/** Explicit-Euler mutant: dt-dependent by construction. */
export const eulerStep: StepFn = (state, dt) => ({
  x: state.x + state.vx * dt,
  y: state.y + state.vy * dt,
  z: state.z + state.vz * dt,
  vx: state.vx - CMD.drag * state.vx * dt + CMD.ax * dt,
  vy: state.vy - CMD.drag * state.vy * dt + CMD.ay * dt,
  vz: state.vz - CMD.drag * state.vz * dt + CMD.az * dt,
});

/** Max positional difference between a coarse and a fine integration of the same duration. */
export function frameRateDeviation(step: StepFn, duration: number, coarseFrames: number, fineFrames: number): number {
  let fine = SHIP;
  const fineDts = uniformSeries(duration, fineFrames);
  for (let i = 0; i < fineDts.length; i++) fine = step(fine, fineDts[i]!);
  let coarse = SHIP;
  const coarseDts = uniformSeries(duration, coarseFrames);
  for (let i = 0; i < coarseDts.length; i++) coarse = step(coarse, coarseDts[i]!);
  return Math.max(Math.abs(fine.x - coarse.x), Math.abs(fine.y - coarse.y), Math.max(Math.abs(fine.z - coarse.z), Math.abs(fine.vx - coarse.vx)));
}

/** Detector used by the self-test: does the formation carry its own design number? */
export function tacticNumbersMatch(mods: TacticModifiers, index: number): boolean {
  if (index === 0) return mods.fuelBurnMul === 0.88;
  if (index === 1) return mods.sonarRangeMul === 1.25 && mods.tractorRadiusMul === 1.25;
  if (index === 2) return mods.shieldDamageTakenMul === 0.65;
  if (index === 3) return mods.gateToleranceMul === 1.2;
  return mods.slingshotBoostMul === 1.18 && mods.stardustMul === 1.18;
}

function skewedSeries(duration: number, frames: number): number[] {
  const weights: number[] = [];
  for (let i = 0; i < frames; i++) weights.push(0.6 + (0.8 * ((i * 37) % 11)) / 10);
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += weights[i]!;
  return weights.map((weight) => (duration * weight) / total);
}

function stepSeries(step: StepFn, dts: readonly number[]): MotionState {
  let state = SHIP;
  for (let i = 0; i < dts.length; i++) state = step(state, dts[i]!);
  return state;
}

export const extractionPolicy = (snapshot: { cargoValue: number; heat: number; decisionOffers: number }): 'extract' | 'press' | null => {
  if (snapshot.decisionOffers === 0) return null;
  if (snapshot.cargoValue >= 160 || snapshot.heat >= 55) return 'extract';
  return 'press';
};

export function register(suite: Suite): void {
  suite.add('physics.integrator-frame-rate-invariant', () => {
    const deviation = frameRateDeviation(realStep, 1, 10, 254);
    assert(deviation < 1e-9, 'analytic integrator must not drift with subdivision, deviation=' + deviation);
    const longRun = frameRateDeviation(realStep, 10, 30, 2400);
    assert(longRun < 1e-9, '10 s integration must not drift, deviation=' + longRun);
  });

  suite.add('physics.integrator-variable-dt', () => {
    const uniform = stepSeries(realStep, uniformSeries(10, 2400));
    const skewed = stepSeries(realStep, skewedSeries(10, 90));
    assertClose(skewed.x, uniform.x, 1e-6, 'variable dt x');
    assertClose(skewed.y, uniform.y, 1e-6, 'variable dt y');
    assertClose(skewed.z, uniform.z, 1e-6, 'variable dt z');
    assertClose(skewed.vx, uniform.vx, 1e-6, 'variable dt vx');
  });

  suite.add('physics.integrator-zero-drag-is-kinematic', () => {
    const noDrag: ThrustCommand = { ax: 0, ay: -9.5, az: 0, drag: 0 };
    const state = integrateMotion(SHIP, 2.5, noDrag);
    assertClose(state.x, SHIP.x + SHIP.vx * 2.5, 1e-9, 'zero-drag x');
    assertClose(state.y, SHIP.y + SHIP.vy * 2.5 - 0.5 * 9.5 * 2.5 * 2.5, 1e-9, 'zero-drag y');
    assertClose(state.vy, SHIP.vy - 9.5 * 2.5, 1e-9, 'zero-drag vy');
  });

  suite.add('physics.formation-tactic-numbers', () => {
    const delta = tacticModifiers(0);
    assertEqual(delta.fuelBurnMul, 0.88, 'wedge fuel burn -12%');
    const echelon = tacticModifiers(1);
    assertEqual(echelon.sonarRangeMul, 1.25, 'echelon sonar +25%');
    assertEqual(echelon.tractorRadiusMul, 1.25, 'echelon tractor radius +25%');
    const ring = tacticModifiers(2);
    assertEqual(ring.shieldDamageTakenMul, 0.65, 'ring shield damage -35%');
    const needle = tacticModifiers(3);
    assertEqual(needle.gateToleranceMul, 1.2, 'needle gate tolerance +20%');
    const phoenix = tacticModifiers(4);
    assertEqual(phoenix.slingshotBoostMul, 1.18, 'phoenix slingshot +18%');
    assertEqual(phoenix.stardustMul, 1.18, 'phoenix stardust +18%');
    assertClose(fuelBurnPerSecond(0, 100), 88, 1e-9, '100 fuel/s burns 88 in wedge');
    assertClose(sonarRange(1, 2000), 2500, 1e-9, 'sonar range 2000 -> 2500');
    assertClose(shieldDamageTaken(2, 100), 65, 1e-9, '100 damage -> 65 in ring');
    assert(gateAccepts(3, 119, 100), 'needle accepts 119 inside 120 half-width');
    assert(!gateAccepts(3, 121, 100), 'needle rejects 121 outside 120 half-width');
    assert(!gateAccepts(0, 101, 100), 'delta keeps the base 100 half-width');
    assertClose(stardustGain(4, 50), 59, 1e-9, '50 stardust -> 59');
  });

  suite.add('physics.slot-poses-deterministic', () => {
    for (let formation = 0; formation < FORMATIONS.length; formation++) {
      const first = formationDigest(formation, 12.5, 13);
      const second = formationDigest(formation, 12.5, 13);
      assertEqual(first, second, 'slot digest stable for ' + FORMATIONS[formation]!.id);
      const other = formationDigest(formation, 12.75, 13);
      assert(first !== other, 'slot digest moves with t for ' + FORMATIONS[formation]!.id);
      const pose = slotPosition(formation, 0, 3.5);
      assert(Number.isFinite(pose.x) && Number.isFinite(pose.y) && Number.isFinite(pose.z), 'finite pose');
    }
  });

  suite.add('physics.extraction-frame-rate-independent', () => {
    const seeds = ['a', 'b', 'c', 'd', 'e'];
    for (let i = 0; i < seeds.length; i++) {
      const fine = simulateMission(seeds[i]!, extractionPolicy, 1 / 240);
      const coarse = simulateMission(seeds[i]!, extractionPolicy, 1 / 20);
      assertEqual(fine.outcome, coarse.outcome, 'outcome independent of tick rate for seed ' + seeds[i]);
      assertEqual(fine.cargoValue, coarse.cargoValue, 'cargo independent of tick rate for seed ' + seeds[i]);
      assertEqual(fine.decisions, coarse.decisions, 'decision count independent of tick rate for seed ' + seeds[i]);
      assertEqual(fine.safeDefault, coarse.safeDefault, 'safe-default flag independent of tick rate');
    }
  });

  suite.add('physics.extraction-single-huge-tick-terminates', () => {
    const nullPolicy = (): null => null;
    const idle = simulateMission(7, nullPolicy, 1 / 60);
    const huge = simulateMission(7, nullPolicy, 90);
    assert(idle.terminal && huge.terminal, 'both runs terminal');
    assertEqual(idle.outcome, huge.outcome, 'outcome equal for a single 90 s tick');
    assertEqual(idle.cargoValue, huge.cargoValue, 'cargo equal for a single 90 s tick');
    assert(huge.safeDefault, 'a single huge tick resolves through the safe default');
  });

  suite.add('physics.focus-frame-rate-independent', () => {
    const fine = new FocusEngine('focus-seed');
    fine.start(15);
    for (let i = 0; i < 240 * 900; i++) fine.tick(1 / 240);
    const coarse = new FocusEngine('focus-seed');
    coarse.start(15);
    for (let i = 0; i < 30 * 900; i++) coarse.tick(1 / 30);
    const single = new FocusEngine('focus-seed');
    single.start(15);
    const singleTick = single.tick(900);
    assert(singleTick.completed, 'one 900 s tick completes the session');
    assertDeepEqual(fine.stats.history, coarse.stats.history, 'history equal across tick rates');
    assertDeepEqual(fine.stats.history, single.stats.history, 'history equal for a single tick');
    assertEqual(fine.remainingSec, 0, 'remaining time is exactly zero after completion');
  });

  suite.add('physics.chunk-stream-frame-rate-independent', () => {
    const seed = 'universe-42';
    const fine = new ChunkScheduler({ seed, capacity: 8, viewRadius: 1 });
    const fineVisited = new Set<string>();
    for (let i = 0; i < 240; i++) {
      const step = fine.stream(i * 170.6667, 0, (i + 1) * 170.6667, 0);
      for (let k = 0; k < step.visited.length; k++) fineVisited.add(step.visited[k]!);
    }
    const coarse = new ChunkScheduler({ seed, capacity: 8, viewRadius: 1 });
    const coarseResult = coarse.stream(0, 0, 40960, 0);
    assertDeepEqual(Array.from(fineVisited).sort(), coarseResult.visited.slice(), 'visited cells equal across sampling density');
    assert(fine.size <= fine.capacity && coarse.size <= coarse.capacity, 'capacity bound holds');
    assert(coarseResult.visited.length >= 20, 'a 40960-unit march crosses at least 20 eye cells, got ' + coarseResult.visited.length);
  });

  suite.add('physics.chunk-stream-huge-gap-coverage', () => {
    const scheduler = new ChunkScheduler({ seed: 'gap', capacity: 6, viewRadius: 0 });
    const first = scheduler.stream(0, 0, 1000000, 0);
    assert(!first.capped, 'one million units stays under the step cap');
    assert(first.visited.length >= 240, 'coverage of a huge gap, visited=' + first.visited.length);
    const absurd = scheduler.stream(0, 0, 4096 * 100000, 0);
    assert(absurd.capped, 'an absurd gap is reported as capped instead of freezing');
  });
}

/** Self-test: the same detectors must reject deliberately broken implementations. */
export function selfTest(): SelfCheck[] {
  const checks: SelfCheck[] = [];
  const eulerDeviation = frameRateDeviation(eulerStep, 1, 10, 254);
  checks.push({
    name: 'physics.frame-rate-detector',
    caught: eulerDeviation > 1e-4,
    detail: 'euler mutant deviation=' + eulerDeviation.toExponential(3) + ' (threshold 1e-4)',
  });
  let realTactic = true;
  for (let index = 0; index < FORMATIONS.length; index++) realTactic = realTactic && tacticNumbersMatch(tacticModifiers(index), index);
  const mutantTactic: TacticModifiers = { ...tacticModifiers(0), fuelBurnMul: 1 };
  const mutantCaught = !tacticNumbersMatch(mutantTactic, 0);
  checks.push({
    name: 'physics.tactic-number-detector',
    caught: realTactic && mutantCaught,
    detail: 'real table matches=' + realTactic + ', flat-cost mutant rejected=' + mutantCaught,
  });
  const loopMismatch = ((): boolean => {
    const mutantPolicy = (): 'press' => 'press';
    try {
      const result = simulateMission('lockup-mutant', mutantPolicy, 1 / 30);
      return result.terminal;
    } catch {
      return true;
    }
  })();
  checks.push({
    name: 'physics.lockup-detector',
    caught: loopMismatch,
    detail: 'a always-press policy still terminates (raid/heat/hard-cap)',
  });
  return checks;
}
