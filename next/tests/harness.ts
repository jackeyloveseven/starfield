/**
 * Zero-dependency assert harness for the gameplay kernel.
 * No test framework: node runs the compiled entry directly, so CI only needs node.
 */

export class AssertionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssertionError';
  }
}

export function assert(condition: unknown, message: string): void {
  if (!condition) throw new AssertionError(message);
}

export function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new AssertionError(message + ': expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
  }
}

export function assertClose(actual: number, expected: number, tolerance: number, message: string): void {
  if (!Number.isFinite(actual) || !Number.isFinite(expected) || Math.abs(actual - expected) > tolerance) {
    throw new AssertionError(message + ': expected ' + formatNumber(expected) + ' +/- ' + formatNumber(tolerance) + ', got ' + formatNumber(actual));
  }
}

export function assertDeepEqual(actual: unknown, expected: unknown, message: string): void {
  if (!deepEqual(actual, expected)) {
    throw new AssertionError(message + ': values differ\n  actual   = ' + preview(actual) + '\n  expected = ' + preview(expected));
  }
}

export function assertThrows(fn: () => unknown, message: string): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new AssertionError(message + ': expected a throw, nothing was thrown');
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number') return a !== a && b !== b;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const ka = Object.keys(left);
  const kb = Object.keys(right);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const key = ka[i]!;
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    if (!deepEqual(left[key], right[key])) return false;
  }
  return true;
}

export function preview(value: unknown): string {
  let text: string;
  if (typeof value === 'string') text = value;
  else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  return text.length > 160 ? text.slice(0, 157) + '...' : text;
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  return value.toExponential(6);
}

export interface CaseResult {
  readonly name: string;
  readonly passed: boolean;
  readonly error: string | null;
  readonly ms: number;
}

export class Suite {
  readonly name: string;
  private readonly cases: { name: string; fn: () => void }[] = [];

  constructor(name: string) {
    this.name = name;
  }

  add(name: string, fn: () => void): void {
    this.cases.push({ name, fn });
  }

  get size(): number {
    return this.cases.length;
  }

  run(): { suite: string; results: CaseResult[]; passed: number; failed: number } {
    const results: CaseResult[] = [];
    for (let i = 0; i < this.cases.length; i++) {
      const testCase = this.cases[i]!;
      const started = Date.now();
      try {
        testCase.fn();
        results.push({ name: testCase.name, passed: true, error: null, ms: Date.now() - started });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push({ name: testCase.name, passed: false, error: message, ms: Date.now() - started });
      }
    }
    let passed = 0;
    for (let i = 0; i < results.length; i++) if (results[i]!.passed) passed++;
    return { suite: this.name, results, passed, failed: results.length - passed };
  }
}

export interface SelfCheck {
  readonly name: string;
  readonly caught: boolean;
  readonly detail: string;
}
