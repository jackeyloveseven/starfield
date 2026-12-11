/**
 * Headless test entry point.
 *
 *   node dist/tests/gameplay.test.js              run every suite
 *   node dist/tests/gameplay.test.js --self-test  first prove the detectors are not
 *                                                deaf (mutants MUST be caught), then
 *                                                run every suite
 *
 * stdout is English-only. Exit code 0 = pass, 1 = any failure.
 */

import { Suite, type SelfCheck } from './harness.js';
import * as economySuite from './suites/economy.suite.js';
import * as machinesSuite from './suites/machines.suite.js';
import * as physicsSuite from './suites/physics.suite.js';
import * as rngSuite from './suites/rng.suite.js';
import * as savesSuite from './suites/saves.suite.js';
import type { CaseResult } from './harness.js';

interface SuiteModule {
  register(suite: Suite): void;
  selfTest(): SelfCheck[];
}

const MODULES: readonly { readonly name: string; readonly mod: SuiteModule }[] = [
  { name: 'rng', mod: rngSuite },
  { name: 'physics', mod: physicsSuite },
  { name: 'economy', mod: economySuite },
  { name: 'saves', mod: savesSuite },
  { name: 'machines', mod: machinesSuite },
];

const SELF_TEST = process.argv.indexOf('--self-test') >= 0;

function runSelfTests(): { checks: number; caught: number; missed: SelfCheck[] } {
  const missed: SelfCheck[] = [];
  let checks = 0;
  let caught = 0;
  for (let i = 0; i < MODULES.length; i++) {
    const mod = MODULES[i]!;
    let results: SelfCheck[] = [];
    try {
      results = mod.mod.selfTest();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log('FAIL selftest ' + mod.name + ': threw ' + message);
      missed.push({ name: mod.name + '.threw', caught: false, detail: message });
      continue;
    }
    for (let c = 0; c < results.length; c++) {
      const check = results[c]!;
      checks++;
      if (check.caught) caught++;
      else missed.push(check);
      console.log((check.caught ? 'SELFTEST ok  ' : 'SELFTEST DEAF') + ' ' + check.name + ' :: ' + check.detail);
    }
  }
  return { checks, caught, missed };
}

function reportSuite(name: string, result: { results: CaseResult[]; passed: number; failed: number }): number {
  console.log('');
  console.log('SUITE ' + name + ': ' + result.passed + '/' + result.results.length + ' passed');
  const failures = result.results.filter((entry) => !entry.passed);
  for (let i = 0; i < failures.length; i++) {
    const failure = failures[i]!;
    console.log('  FAIL ' + failure.name + ': ' + (failure.error ?? 'unknown'));
  }
  return result.failed;
}

function main(): number {
  console.log('Starfield next/ gameplay kernel - headless test run');
  console.log('node ' + process.version + ' | suites=' + MODULES.length + ' | self-test=' + (SELF_TEST ? 'on' : 'off'));
  console.log('');

  let selfTestMissed = 0;
  let selfTestChecks = 0;
  if (SELF_TEST) {
    const selfResult = runSelfTests();
    selfTestChecks = selfResult.checks;
    selfTestMissed = selfResult.missed.length;
    console.log('SELFTEST summary: ' + selfResult.caught + '/' + selfResult.checks + ' mutants caught');
    if (selfTestMissed > 0) console.log('SELFTEST FAIL: ' + selfTestMissed + ' detector(s) did not catch their mutant');
  }

  let totalFailed = 0;
  let totalCases = 0;
  let totalPassed = 0;
  for (let i = 0; i < MODULES.length; i++) {
    const mod = MODULES[i]!;
    const suite = new Suite(mod.name);
    try {
      mod.mod.register(suite);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log('FAIL suite ' + mod.name + ' registration threw: ' + message);
      totalFailed++;
      continue;
    }
    const result = suite.run();
    totalCases += result.results.length;
    totalPassed += result.passed;
    totalFailed += reportSuite(mod.name, result);
  }

  console.log('');
  console.log('TOTAL: ' + totalPassed + ' passed, ' + totalFailed + ' failed, cases=' + totalCases
    + (SELF_TEST ? ', selftest=' + selfTestChecks + ' checks' : ''));
  if (SELF_TEST) {
    console.log('RESULT: ' + (totalFailed === 0 && selfTestMissed === 0 ? 'PASS' : 'FAIL'));
  } else {
    console.log('RESULT: ' + (totalFailed === 0 ? 'PASS' : 'FAIL'));
  }
  return totalFailed === 0 && selfTestMissed === 0 ? 0 : 1;
}

process.exit(main());
