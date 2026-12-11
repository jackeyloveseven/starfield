// Enforces the Wave 6 hard rule: a page owns exactly one WebGL2 context, one renderer.
// Installed before the renderer boots. It patches HTMLCanvasElement.prototype.getContext once and
//   * records every WebGL context creation (and who owns it),
//   * refuses to hand out a second WebGL context while a live one exists (returns null),
//   * exposes before-boot and after-boot assertions the renderer calls.
// The patch is idempotent and reversible, so a failed boot can be inspected from the console.

export class SingleContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SingleContextError';
  }
}

export interface ContextCreation {
  type: string;
  at: number;
  blocked: boolean;
}

export interface GuardState {
  installs: number;
  creations: number;
  live: number;
  violations: number;
  blockedRequests: number;
  lastViolation: string | null;
}

interface GuardRecord {
  state: GuardState;
  liveCanvases: Set<HTMLCanvasElement>;
  history: ContextCreation[];
  installed: boolean;
  restore: () => void;
}

const GUARD_KEY = '__STARFIELD_WS_CONTEXT_GUARD__';

function freshState(): GuardState {
  return { installs: 0, creations: 0, live: 0, violations: 0, blockedRequests: 0, lastViolation: null };
}

const WEBGL_IDS = ['webgl', 'webgl2', 'experimental-webgl', 'experimental-webgl2'];

export class ContextGuard {
  private readonly record: GuardRecord;

  private constructor(record: GuardRecord) {
    this.record = record;
  }

  /** Install the prototype patch (idempotent). Safe to call from several modules. */
  static install(scope: Window & typeof globalThis = window): ContextGuard {
    const store = scope as unknown as Record<string, unknown>;
    let record = store[GUARD_KEY] as GuardRecord | undefined;
    if (record === undefined) {
      record = {
        state: freshState(),
        liveCanvases: new Set<HTMLCanvasElement>(),
        history: [],
        installed: false,
        restore: () => {},
      };
      store[GUARD_KEY] = record;
    }
    if (!record.installed) {
      const proto = scope.HTMLCanvasElement.prototype;
      const original = proto.getContext;
      const patched = function (this: HTMLCanvasElement, contextId: string, options?: unknown) {
        const wantsWebgl = WEBGL_IDS.indexOf(contextId) >= 0;
        const canvas = this;
        if (wantsWebgl && record !== undefined) {
          const alreadyOwned = record.liveCanvases.has(canvas);
          if (!alreadyOwned && record.state.live >= 1) {
            record.state.blockedRequests += 1;
            record.state.violations += 1;
            record.state.lastViolation =
              'blocked second WebGL context (' + contextId + '); only one renderer may exist';
            record.history.push({ type: contextId, at: Date.now(), blocked: true });
            return null;
          }
          const context = original.call(canvas, contextId, options as never) as WebGL2RenderingContext | null;
          if (context !== null && !alreadyOwned) {
            record.liveCanvases.add(canvas);
            record.state.creations += 1;
            record.state.live += 1;
            record.history.push({ type: contextId, at: Date.now(), blocked: false });
          }
          return context;
        }
        return original.call(canvas, contextId, options as never);
      } as typeof proto.getContext;
      proto.getContext = patched;
      record.installed = true;
      record.state.installs += 1;
      record.restore = () => {
        proto.getContext = original;
        record.installed = false;
      };
    }
    return new ContextGuard(record);
  }

  get state(): GuardState {
    return this.record.state;
  }

  get history(): readonly ContextCreation[] {
    return this.record.history;
  }

  /** Throws unless no WebGL context existed before this boot. Call before creating the context. */
  assertCleanBeforeBoot(): void {
    const s = this.record.state;
    if (s.live !== 0 || s.creations !== 0) {
      throw new SingleContextError(
        'refusing to boot: ' + s.live + ' WebGL context(s) already live on this page'
      );
    }
    if (s.violations !== 0) {
      throw new SingleContextError('refusing to boot: earlier context violation recorded');
    }
  }

  /** Throws unless the guard sees exactly one live context and that context is this canvas. */
  claim(canvas: HTMLCanvasElement): void {
    const s = this.record.state;
    if (s.violations !== 0) {
      throw new SingleContextError('context violation during boot: ' + String(s.lastViolation));
    }
    if (s.creations !== 1 || s.live !== 1) {
      throw new SingleContextError(
        'expected exactly one WebGL context after boot, saw creations=' + s.creations + ' live=' + s.live
      );
    }
    if (!this.record.liveCanvases.has(canvas)) {
      throw new SingleContextError('the single live context does not belong to the engine canvas');
    }
  }

  release(canvas: HTMLCanvasElement): void {
    if (this.record.liveCanvases.delete(canvas)) {
      this.record.state.live = Math.max(0, this.record.state.live - 1);
    }
  }

  snapshot(): GuardState & { ownedCanvases: number } {
    const s = this.record.state;
    return {
      installs: s.installs,
      creations: s.creations,
      live: s.live,
      violations: s.violations,
      blockedRequests: s.blockedRequests,
      lastViolation: s.lastViolation,
      ownedCanvases: this.record.liveCanvases.size,
    };
  }

  /** Test hook: remove the prototype patch. */
  uninstall(): void {
    this.record.restore();
  }
}
