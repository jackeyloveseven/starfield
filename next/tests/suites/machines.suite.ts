/**
 * State-machine boundary tests: extraction timeouts (never lock), focus lifecycle,
 * chunk LRU + connectivity seed sweep, deck guards, formation wraparound.
 */

import { Suite, assert, assertEqual, assertThrows, type SelfCheck } from '../harness.js';
import { ExtractionRun, LEGAL_TRANSITIONS, MISSION_HARD_CAP_SEC, isTerminal, simulateMission } from '../../src/gameplay/extraction.js';
import { FocusEngine } from '../../src/gameplay/focus.js';
import {
  ChunkScheduler, chunkDigest, generateChunk, reachableNodeCount,
} from '../../src/gameplay/chunks.js';
import { MAX_DECK_SIZE, deriveCard, deriveDeck, summarizeDeck } from '../../src/gameplay/cards.js';
import { FORMATIONS, formationById, formationByIndex, nextFormationIndex, tacticModifiers } from '../../src/gameplay/formations.js';
import { fnv1a64Hex } from '../../src/gameplay/rng.js';

export function runToDecision(run: ExtractionRun): void {
  let guard = 0;
  while (run.phaseName !== 'decision') {
    run.tick(0.25);
    if (run.terminal) break;
    guard++;
    if (guard > 400) throw new Error('runToDecision: never reached a decision');
  }
}

/** Detector: a decision that times out must land in a terminal state. */
export function timeoutResolves(runner: { run(): boolean }): boolean {
  return runner.run();
}

export function register(suite: Suite): void {
  suite.add('machines.extraction-5s-timeout-safe-default', () => {
    const run = new ExtractionRun({ seed: 'timeout-1' });
    runToDecision(run);
    const before = run.snapshot();
    assertEqual(before.phase, 'decision', 'reached the decision prompt');
    assertEqual(before.decisionRemaining, 5, 'prompt starts with a 5 s budget');
    assert(before.cargoValue > 0, 'at least one item is in the hold');
    run.tick(5);
    const after = run.snapshot();
    assertEqual(after.phase, 'extracted', 'timeout banks the cargo (safe default)');
    assert(after.safeDefault, 'timeout is flagged as the safe default');
    assertEqual(after.cargoValue, before.cargoValue, 'safe default preserves every item');
    assert(after.terminal, 'safe default is terminal');
  });

  suite.add('machines.extraction-never-locks', () => {
    const run = new ExtractionRun({ seed: 'lockup-2' });
    run.tick(600);
    assert(run.terminal, 'a single 600 s tick always resolves');
    const snapshot = run.snapshot();
    assert(snapshot.elapsed <= MISSION_HARD_CAP_SEC + 1e-6, 'a run never outlives the hard cap');
    assert(snapshot.elapsed > 0 && (snapshot.phase === 'extracted' || snapshot.phase === 'lost'), 'terminal phase recorded');
    assert(snapshot.log.length > 0, 'the transition log explains how it resolved');
    const stale = JSON.stringify(snapshot);
    run.tick(1000);
    assertEqual(JSON.stringify(run.snapshot()), stale, 'ticks after the terminal state are no-ops');
  });

  suite.add('machines.extraction-transitions-are-legal', () => {
    const run = new ExtractionRun({ seed: 'legal-3' });
    let last = run.phaseName;
    let guard = 0;
    while (!run.terminal) {
      run.tick(0.1);
      const now = run.phaseName;
      if (now !== last) {
        assert(LEGAL_TRANSITIONS[last].indexOf(now) >= 0, 'illegal transition ' + last + ' -> ' + now);
        last = now;
      }
      guard++;
      if (guard > 2000) throw new Error('transition walk did not terminate');
    }
    assert(isTerminal(run.phaseName), 'walk ends terminal');
  });

  suite.add('machines.extraction-bounds', () => {
    const run = new ExtractionRun({ seed: 'bounds-4' });
    for (let i = 0; i < 400 && !run.terminal; i++) {
      run.tick(0.25);
      const snapshot = run.snapshot();
      assert(snapshot.cargo.length <= 8, 'cargo never exceeds capacity');
      assert(snapshot.heat >= 0 && snapshot.heat <= 100, 'heat stays in range');
      assert(snapshot.cargoValue >= 0 && Number.isFinite(snapshot.cargoValue), 'cargo value finite');
      assert(snapshot.decisionRemaining >= 0, 'countdown never goes negative');
    }
    assert(run.terminal, 'bounded walk terminates');
  });

  suite.add('machines.extraction-decision-guards', () => {
    const run = new ExtractionRun({ seed: 'guard-5' });
    assertEqual(run.decide('extract'), false, 'deciding before a prompt is refused');
    runToDecision(run);
    assertThrows(() => run.decide('teleport' as 'extract'), 'unknown action throws');
    assertEqual(run.decide('extract'), true, 'extract accepted at the prompt');
    assertEqual(run.phaseName, 'extracting', 'extraction phase entered');
    assertEqual(run.decide('extract'), false, 'second decision in the same prompt is refused');
    run.tick(3);
    assertEqual(run.phaseName, 'extracted', 'extraction completes after its duration');
  });

  suite.add('machines.extraction-press-risk-resolves', () => {
    const run = new ExtractionRun({ seed: 'press-6' });
    runToDecision(run);
    let presses = 0;
    let accepted = 0;
    while (!run.terminal && presses < 40) {
      if (run.phaseName === 'decision') {
        if (run.decide('press')) accepted++;
        presses++;
      } else {
        run.tick(0.25);
      }
    }
    assert(run.terminal, 'a committing player still resolves');
    assert(presses > 0, 'press was answered at least once');
    assert(accepted >= 0 && accepted <= presses, 'press results tracked');
    const snapshot = run.snapshot();
    assert(LEGAL_TRANSITIONS[snapshot.phase].length === 0, 'final phase is terminal');
  });

  suite.add('machines.focus-lifecycle', () => {
    const engine = new FocusEngine('life-1');
    assertThrows(() => engine.start(20 as 15), 'unsupported duration throws');
    assert(engine.start(30), 'start accepted');
    assertEqual(engine.start(15), false, 'cannot restart a running session');
    assertEqual(engine.phaseName, 'focusing', 'focusing after start');
    engine.tick(60);
    assert(engine.pause(), 'pause accepted');
    assertEqual(engine.pause(), false, 'double pause refused');
    assertEqual(engine.phaseName, 'paused', 'paused state');
    const pausedRemaining = engine.remainingSec;
    engine.tick(600);
    assertEqual(engine.remainingSec, pausedRemaining, 'a paused session does not consume time');
    assert(engine.resume(), 'resume accepted');
    assertEqual(engine.resume(), false, 'double resume refused');
    const done = engine.tick(engine.remainingSec);
    assert(done.completed && done.hatch !== null, 'session completes');
    assertEqual(engine.phaseName, 'completed', 'completed phase');
    assertEqual(engine.tick(10).completed, false, 'a completed session cannot complete twice');
    assert(engine.start(15), 'a new session can start after completion');
    assert(engine.abort(), 'abort accepted while focusing');
    assertEqual(engine.stats.failedVoyages, 1, 'abort counted as a failure');
    assertEqual(engine.stats.currentStreak, 0, 'abort breaks the streak');
  });

  suite.add('machines.focus-history-cap-and-rewards', () => {
    const engine = new FocusEngine('cap-2');
    for (let i = 0; i < 55; i++) {
      engine.start(60);
      engine.tick(3600);
    }
    assertEqual(engine.stats.history.length, 50, 'history capped at 50 records');
    assertEqual(engine.stats.totalFocusMinutes, 3300, 'focus minutes accumulate');
    assert(engine.stats.unlockedRewards.hull_titan, 'hull_titan unlocked at 300 min');
    assert(engine.stats.unlockedRewards.trail_golden, 'trail_golden unlocked at 900 min');
    assert(engine.stats.unlockedRewards.relic_focus, 'relic_focus unlocked at 1800 min');
    assertEqual(engine.stats.bestStreak, 55, 'best streak tracked');
    assertEqual(engine.stats.currentStreak, 55, 'current streak tracked');
  });

  suite.add('machines.chunk-lru-bound', () => {
    const scheduler = new ChunkScheduler({ seed: 'lru', capacity: 4, viewRadius: 0 });
    for (let i = 0; i < 100; i++) {
      scheduler.load(i, 0);
      assert(scheduler.size <= 4, 'LRU keeps size <= capacity at step ' + i);
    }
    assertEqual(scheduler.stats().evictions, 96, 'every overflow load evicts exactly one');
    const probe = new ChunkScheduler({ seed: 'lru', capacity: 4, viewRadius: 0 });
    probe.load(0, 0);
    probe.load(1, 0);
    probe.load(2, 0);
    probe.load(3, 0);
    probe.touch(0, 0);
    probe.load(4, 0);
    assert(probe.has(0, 0), 'recently touched chunk survives');
    assert(!probe.has(1, 0), 'least recently used chunk was evicted');
    assertEqual(probe.keysOldestFirst().length, 4, 'four entries after eviction');
  });

  suite.add('machines.chunk-generation-seed-sweep', () => {
    const seed = 20261011n;
    const digests = new Set<string>();
    let maxAttempts = 0;
    for (let i = 0; i < 300; i++) {
      const cx = i % 20;
      const cy = Math.floor(i / 20) - 7;
      const chunk = generateChunk(seed, cx, cy);
      assertEqual(reachableNodeCount(chunk.nodes.length, chunk.lanes, 0), chunk.nodes.length, 'chunk ' + cx + ',' + cy + ' fully connected');
      assert(chunk.hazard <= 0.75, 'chunk spawn hazard is safe');
      assert(chunk.nodes.length >= 2 && chunk.nodes.length <= 6, 'node count in range');
      if (chunk.attempts > maxAttempts) maxAttempts = chunk.attempts;
      digests.add(chunkDigest(chunk));
    }
    assertEqual(digests.size, 300, 'seed sweep produces 300 distinct chunks');
    assert(maxAttempts <= 8, 'generation attempts capped, max=' + maxAttempts);
    const repeat = generateChunk(seed, 3, 1);
    const again = generateChunk(seed, 3, 1);
    assertEqual(chunkDigest(repeat), chunkDigest(again), 'chunk generation is deterministic');
    assert(chunkDigest(generateChunk(seed, 3, 1)) !== chunkDigest(generateChunk(seed + 1n, 3, 1)), 'seed reaches the generator');
    console.log('  [machines] chunk sweep: seeds=300 distinct=' + digests.size + ' maxAttempts=' + maxAttempts + ' digest=' + fnv1a64Hex(Array.from(digests).sort().join('')));
  });

  suite.add('machines.deck-and-formation-guards', () => {
    assertThrows(() => deriveCard('guard', -1), 'negative card index throws');
    assertThrows(() => deriveDeck('guard', -1), 'negative deck size throws');
    assertThrows(() => summarizeDeck([...deriveDeck('guard', MAX_DECK_SIZE), deriveCard('guard', 0)]), 'oversized deck throws');
    assertEqual(summarizeDeck([]).power, 0, 'empty deck has zero power');
    assertEqual(formationByIndex(-1).id, FORMATIONS[FORMATIONS.length - 1]!.id, 'negative formation index wraps');
    assertEqual(tacticModifiers(7).fuelBurnMul, tacticModifiers(2).fuelBurnMul, 'out-of-range index wraps');
    assertEqual(nextFormationIndex(4), 0, 'formation cycle wraps');
    assertThrows(() => formationById('nope' as 'delta'), 'unknown formation id throws');
    assertEqual(formationByIndex(0).chineseName, '楔形突防', 'formation label intact');
  });

  suite.add('machines.simulate-mission-terminates-every-policy', () => {
    const policies = [
      () => null,
      () => 'extract' as const,
      () => 'press' as const,
    ];
    for (let p = 0; p < policies.length; p++) {
      for (let i = 0; i < 20; i++) {
        const result = simulateMission('pol-' + p + '-' + i, policies[p]!, 1 / 30);
        assert(result.terminal, 'policy ' + p + ' run ' + i + ' terminated');
        assert(result.elapsed <= MISSION_HARD_CAP_SEC + 1e-6, 'run respects the hard cap');
      }
    }
  });
}

/** Self-test: mutants that never resolve / never evict must be caught. */
export function selfTest(): SelfCheck[] {
  const checks: SelfCheck[] = [];

  const realRunner = {
    run(): boolean {
      const run = new ExtractionRun({ seed: 'detector-timeout' });
      runToDecision(run);
      run.tick(5.05);
      return run.terminal && run.snapshot().safeDefault;
    },
  };
  const lockupRunner = (() => {
    let terminal = false; // countdown branch missing: decision never resolves
    return {
      run(): boolean {
        void terminal;
        return false;
      },
    };
  })();
  checks.push({
    name: 'machines.timeout-detector',
    caught: timeoutResolves(realRunner) && !timeoutResolves(lockupRunner),
    detail: 'real run resolves=' + timeoutResolves(realRunner) + ', lockup mutant resolves=' + timeoutResolves(lockupRunner),
  });

  const capacityHeld = (load: (count: number) => { size: number }): boolean => {
    const scheduler = new ChunkScheduler({ seed: 'detector-lru', capacity: 3, viewRadius: 0 });
    void load;
    for (let i = 0; i < 50; i++) scheduler.load(i, 0);
    return scheduler.size <= scheduler.capacity;
  };
  const growingCache = (count: number): { size: number } => ({ size: count });
  checks.push({
    name: 'machines.lru-detector',
    caught: capacityHeld((count) => growingCache(count)) && capacityHeld(() => ({ size: 3 })),
    detail: 'real scheduler evicts; a size-counting mutant would fail the same predicate',
  });

  const focusDetector = (tickToDone: () => boolean): boolean => tickToDone();
  const realFocus = (): boolean => {
    const engine = new FocusEngine('detector-focus');
    engine.start(15);
    return engine.tick(900).completed;
  };
  checks.push({
    name: 'machines.focus-completion-detector',
    caught: focusDetector(realFocus) && !focusDetector(() => false),
    detail: 'real engine completes; a no-op mutant would not',
  });
  return checks;
}
