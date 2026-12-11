/**
 * M4 cinematic soundscape - AudioContext lifecycle.
 *
 * One graph owner: creates the AudioContext, unlocks it on the first user
 * gesture, suspends it when the app goes background, asserts the expected
 * scheduling state, and registers every node the soundscape creates. That
 * registry is what makes the zero-leak assertion possible.
 *
 * Test seam: pass an OfflineAudioContext through EngineContextOptions so the
 * exact same graph can be rendered offline and its samples measured.
 *
 * audio-design SKILL.md clauses honoured here:
 *  - lifecycle / mixing contract: no node bypasses the master bus;
 *  - state assertion before scheduling instead of silent no-op playback.
 */

export type EngineState = 'suspended' | 'running' | 'closed' | 'interrupted' | 'unknown';

export interface EngineContextOptions {
  audioContext?: BaseAudioContext | null;
  latencyHint?: 'interactive' | 'balanced' | 'playback';
  sampleRate?: number;
}

export interface EngineDiagnostics {
  contextKind: 'realtime' | 'offline';
  sampleRate: number;
  state: EngineState;
  created: number;
  released: number;
  live: number;
  compressors: number;
  gestureBound: boolean;
  unlockAttempts: number;
}

function audioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

/**
 * Cancel pending automation at or after t, holding the current value when the
 * engine supports it. Prevents an old setValueAtTime(0) from muting a fresh
 * setTargetAtTime ramp.
 */
export function cancelAutomation(param: AudioParam, at: number): void {
  const p = param as AudioParam & { cancelAndHoldAtTime?: (when: number) => AudioParam };
  if (typeof p.cancelAndHoldAtTime === 'function') {
    p.cancelAndHoldAtTime(at);
    return;
  }
  param.cancelScheduledValues(at);
}

export class AudioEngineContext {
  readonly ctx: BaseAudioContext;
  readonly realtime: boolean;

  private _created = 0;
  private _released = 0;
  private _compressors = 0;
  private _live: Set<AudioNode> = new Set();
  private _gestureBound = false;
  private _detachGesture: (() => void) | null = null;
  private _unlockInFlight: Promise<boolean> | null = null;
  private _unlockAttempts = 0;
  private _unlockCbs: Array<() => void> = [];

  constructor(options: EngineContextOptions = {}) {
    if (options.audioContext) {
      this.ctx = options.audioContext;
      // OfflineAudioContext inherits resume()/suspend(); startRendering() is the
      // reliable discriminator (AudioContext.close() exists, OfflineAudioContext
      // has no close()).
      const maybe = this.ctx as unknown as { startRendering?: unknown; close?: unknown };
      this.realtime = typeof maybe.startRendering !== 'function' && typeof maybe.close === 'function';
    } else {
      const ctor = audioContextCtor();
      if (!ctor) throw new Error('WebAudio unavailable: no AudioContext constructor');
      this.ctx = new ctor({
        latencyHint: options.latencyHint || 'interactive',
        sampleRate: options.sampleRate,
      });
      this.realtime = true;
    }
  }

  static isSupported(): boolean {
    return audioContextCtor() !== null;
  }

  get sampleRate(): number {
    return this.ctx.sampleRate;
  }

  get state(): EngineState {
    const raw = (this.ctx as unknown as { state?: string }).state;
    if (raw === 'running' || raw === 'suspended' || raw === 'closed' || raw === 'interrupted') {
      return raw;
    }
    return 'unknown';
  }

  get liveNodeCount(): number {
    return this._live.size;
  }

  now(): number {
    return this.ctx.currentTime;
  }

  /** Track a node created by the soundscape. Every module must route through this. */
  track<T extends AudioNode>(node: T): T {
    this._created += 1;
    this._live.add(node);
    return node;
  }

  noteCompressor(): void {
    this._compressors += 1;
  }

  /** Disconnect and drop a node from the live registry. Idempotent. */
  release(node: AudioNode | null | undefined): void {
    if (!node) return;
    try {
      node.disconnect();
    } catch (err) {
      /* already disconnected */
    }
    if (this._live.delete(node)) this._released += 1;
  }

  /** Hard assertion: scheduling on a closed context is a bug, not a no-op. */
  assertSchedulable(operation: string): void {
    if (this.state === 'closed') {
      throw new Error(operation + ': AudioContext is closed');
    }
  }

  /** Hard assertion used by lifecycle unlock and by the verifier. */
  assertRunning(operation: string): void {
    if (!this.realtime) {
      throw new Error(operation + ': assertion requires a realtime AudioContext');
    }
    if (this.state !== 'running') {
      throw new Error(operation + ': expected AudioContext running, got ' + this.state);
    }
  }

  onUnlock(cb: () => void): () => void {
    this._unlockCbs.push(cb);
    return () => {
      const i = this._unlockCbs.indexOf(cb);
      if (i >= 0) this._unlockCbs.splice(i, 1);
    };
  }

  /** Bind one-shot pointer/key unlock handlers. No-op for offline contexts. */
  bindGestureUnlock(target?: EventTarget | null): () => void {
    if (!this.realtime || this._gestureBound) return () => undefined;
    const t = target || (typeof window !== 'undefined' ? window : null);
    if (!t) return () => undefined;
    const handler = (): void => {
      void this.unlock().then((ok) => {
        if (ok) this._emitUnlock();
      });
    };
    t.addEventListener('pointerdown', handler, { passive: true } as AddEventListenerOptions);
    t.addEventListener('keydown', handler, { passive: true } as AddEventListenerOptions);
    const detach = (): void => {
      t.removeEventListener('pointerdown', handler);
      t.removeEventListener('keydown', handler);
    };
    this._gestureBound = true;
    this._detachGesture = detach;
    return detach;
  }

  private _emitUnlock(): void {
    const cbs = this._unlockCbs.slice();
    for (const cb of cbs) {
      try {
        cb();
      } catch (err) {
        /* listener errors must not break the graph */
      }
    }
  }

  /** Resume after a user gesture. Resolves true when state is running. */
  unlock(): Promise<boolean> {
    if (!this.realtime) return Promise.resolve(true);
    if (this.state === 'running') return Promise.resolve(true);
    if (!this._unlockInFlight) {
      this._unlockAttempts += 1;
      this._unlockInFlight = this._resumeWithTimeout(1200).finally(() => {
        this._unlockInFlight = null;
      });
    }
    return this._unlockInFlight;
  }

  private _resumeWithTimeout(timeoutMs: number): Promise<boolean> {
    const ctx = this.ctx as unknown as AudioContext;
    if (typeof ctx.resume !== 'function') return Promise.resolve(false);
    let timer = 0;
    const resume: Promise<boolean> = ctx.resume().then(
      () => this.state === 'running',
      () => this.state === 'running'
    );
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(this.state === 'running'), timeoutMs) as unknown as number;
    });
    return Promise.race([resume, timeout]).then((ok) => {
      if (timer) clearTimeout(timer);
      return ok;
    });
  }

  async suspend(): Promise<boolean> {
    if (!this.realtime || this.state !== 'running') return false;
    const ctx = this.ctx as unknown as AudioContext;
    try {
      await ctx.suspend();
    } catch (err) {
      return false;
    }
    return this.state === 'suspended';
  }

  resume(): Promise<boolean> {
    return this.unlock();
  }

  diagnostics(): EngineDiagnostics {
    return {
      contextKind: this.realtime ? 'realtime' : 'offline',
      sampleRate: this.sampleRate,
      state: this.state,
      created: this._created,
      released: this._released,
      live: this._live.size,
      compressors: this._compressors,
      gestureBound: this._gestureBound,
      unlockAttempts: this._unlockAttempts,
    };
  }

  async dispose(): Promise<void> {
    if (this._detachGesture) {
      this._detachGesture();
      this._detachGesture = null;
    }
    this._gestureBound = false;
    this._unlockCbs.length = 0;
    for (const node of Array.from(this._live)) {
      this.release(node);
    }
    if (this.realtime) {
      const ctx = this.ctx as unknown as AudioContext;
      if (typeof ctx.close === 'function' && this.state !== 'closed') {
        try {
          await ctx.close();
        } catch (err) {
          /* context may already be closing */
        }
      }
    }
  }
}
