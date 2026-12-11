// Single animation-loop driver, fixed-step simulation, frame-rate independent interpolation.
//
// One driver only: the loop calls renderer.setAnimationLoop exactly once when started and null
// when stopped, so no second rAF chain can exist (threejs-scene-setup: drive everything from
// setAnimationLoop, not a hand-rolled requestAnimationFrame).
//
// Time model:
//   real dt   = clamped wall-clock delta, in seconds (0.1 s cap by default; a stall is dropped
//               on purpose instead of being replayed)
//   sim dt    = real dt * timeScale (hit-stop slows the simulation, never the renderer)
//   fixed step = 1/60 s accumulator; at most maxSubSteps per frame, the backlog beyond that is
//               dropped and counted so a slow machine cannot spiral into catch-up frames
//   alpha     = accumulator / fixedStep, the interpolation factor for render-only transforms
//   smoothing = 1 - exp(-rate * dt), the only smoothing this engine accepts

import { clamp, dampFactor, dampNumber } from './mathx';

export interface LoopDriver {
  setAnimationLoop(callback: ((timeMs: number) => void) | null): void;
}

export interface LoopOptions {
  driver: LoopDriver;
  onFixed: (dt: number) => void;
  onRender: (alpha: number, realDt: number) => void;
  fixedStep?: number;
  maxSubSteps?: number;
  maxDelta?: number;
  getTimeScale?: () => number;
  now?: () => number;
  documentRef?: Document;
}

export interface LoopStats {
  running: boolean;
  frames: number;
  fixedTicks: number;
  simTime: number;
  realTime: number;
  frameMs: number;
  fps: number;
  alpha: number;
  lastRealDt: number;
  backlogDropped: number;
  maxSubStepsHit: number;
}

export class EngineLoop {
  private readonly driver: LoopDriver;
  private readonly onFixed: (dt: number) => void;
  private readonly onRender: (alpha: number, realDt: number) => void;
  private readonly fixedStep: number;
  private readonly maxSubSteps: number;
  private readonly maxDelta: number;
  private readonly getTimeScale?: () => number;
  private readonly now: () => number;
  private readonly documentRef?: Document;
  private readonly boundVisibility: () => void;
  private readonly boundTick: (timeMs: number) => void;

  private accumulator = 0;
  private lastNow = 0;
  private suppressDelta = true;
  private started = false;
  private frameMs = 0;
  private frames = 0;
  private fixedTicks = 0;
  private simTime = 0;
  private realTime = 0;
  private lastRealDt = 0;
  private lastAlpha = 0;
  private backlogDropped = 0;
  private maxSubStepsHit = 0;

  constructor(options: LoopOptions) {
    if (options.driver === null || options.driver === undefined) {
      throw new Error('EngineLoop requires a driver with setAnimationLoop');
    }
    this.driver = options.driver;
    this.onFixed = options.onFixed;
    this.onRender = options.onRender;
    this.fixedStep = clamp(options.fixedStep ?? 1 / 60, 1 / 240, 1 / 10);
    this.maxSubSteps = Math.max(1, Math.floor(options.maxSubSteps ?? 5));
    this.maxDelta = clamp(options.maxDelta ?? 0.1, 1 / 240, 1);
    this.getTimeScale = options.getTimeScale;
    this.now = options.now ?? (() => performance.now());
    this.documentRef = options.documentRef;
    this.boundTick = (timeMs: number) => this.tick(timeMs);
    this.boundVisibility = () => {
      if (this.documentRef !== undefined && this.documentRef.hidden) this.suppressDelta = true;
    };
    if (this.documentRef !== undefined) {
      this.documentRef.addEventListener('visibilitychange', this.boundVisibility, false);
    }
  }

  get running(): boolean {
    return this.started;
  }

  get stats(): LoopStats {
    return {
      running: this.started,
      frames: this.frames,
      fixedTicks: this.fixedTicks,
      simTime: this.simTime,
      realTime: this.realTime,
      frameMs: this.frameMs,
      fps: this.frameMs > 0 ? 1000 / this.frameMs : 0,
      alpha: this.lastAlpha,
      lastRealDt: this.lastRealDt,
      backlogDropped: this.backlogDropped,
      maxSubStepsHit: this.maxSubStepsHit,
    };
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.accumulator = 0;
    this.suppressDelta = true;
    this.lastNow = this.now();
    this.driver.setAnimationLoop(this.boundTick);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.driver.setAnimationLoop(null);
  }

  /** Drop the accumulated time and re-sample the clock (teleport / respawn hard cut). */
  resetClock(): void {
    this.accumulator = 0;
    this.lastNow = this.now();
    this.suppressDelta = true;
  }

  /** Static form of the frame-rate independent blend factor. */
  static interp(rate: number, dt: number): number {
    return dampFactor(rate, dt);
  }

  private tick(_timeMs: number): void {
    if (!this.started) return;
    const now = this.now();
    let realDt = (now - this.lastNow) / 1000;
    this.lastNow = now;
    if (!Number.isFinite(realDt) || realDt < 0) realDt = 0;
    if (this.suppressDelta) {
      realDt = 0;
      this.suppressDelta = false;
    }
    if (realDt > this.maxDelta) {
      this.backlogDropped += Math.floor((realDt - this.maxDelta) / this.maxDelta);
      realDt = this.maxDelta;
    }

    const scale = this.getTimeScale === undefined ? 1 : clamp(this.getTimeScale(), 0, 1);
    const simDt = realDt * scale;
    this.accumulator += simDt;
    let steps = 0;
    while (this.accumulator >= this.fixedStep && steps < this.maxSubSteps) {
      this.onFixed(this.fixedStep);
      this.accumulator -= this.fixedStep;
      this.simTime += this.fixedStep;
      this.fixedTicks += 1;
      steps += 1;
    }
    if (this.accumulator >= this.fixedStep) {
      const droppedTicks = Math.floor(this.accumulator / this.fixedStep);
      this.accumulator -= droppedTicks * this.fixedStep;
      this.backlogDropped += droppedTicks;
      this.maxSubStepsHit += 1;
    }

    const alpha = this.accumulator / this.fixedStep;
    this.lastAlpha = alpha;
    this.lastRealDt = realDt;
    this.realTime += realDt;
    this.frames += 1;
    if (realDt > 0) {
      this.frameMs = this.frameMs > 0 ? dampNumber(this.frameMs, realDt * 1000, 6, realDt) : realDt * 1000;
    }
    this.onRender(alpha, realDt);
  }

  dispose(): void {
    this.stop();
    if (this.documentRef !== undefined) {
      this.documentRef.removeEventListener('visibilitychange', this.boundVisibility, false);
    }
  }
}
