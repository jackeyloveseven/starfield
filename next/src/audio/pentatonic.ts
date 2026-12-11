/**
 * M4 cinematic soundscape - D-gong pentatonic combo echo.
 *
 * Combo hits land on a D gong pentatonic scale and feed a damped feedback
 * delay so successive hits build a musical tail. Safety rails:
 *  - feedback gain is clamped to [0.2, 0.55] and a lowpass sits inside the
 *    loop, so the delay line can never run away;
 *  - voices are capped (maxVoices) and every one-shot node is disconnected and
 *    released on ended, so repeated combos cannot pile up nodes;
 *  - repeated hits get small deterministic pitch/level variation instead of a
 *    machine-gun repeat.
 *
 * audio-design SKILL.md clauses honoured here:
 *  - pattern 3 SFX variation (pitch / volume offsets, no immediate repeat);
 *  - pattern 4 optional beat-grid quantization (next grid boundary);
 *  - gotcha: unbounded one-shot players leak -> voice cap + release on ended.
 */

import { AudioEngineContext } from './context.js';

/** D gong pentatonic from D4: D E F# A B, two octaves. */
export const D_GONG_PENTATONIC: readonly number[] = [
  293.66, 329.63, 369.99, 440.0, 493.88,
  587.33, 659.25, 739.99, 880.0, 987.77,
];

export const MIN_FEEDBACK = 0.2;
export const MAX_FEEDBACK = 0.55;
export const MIN_DELAY_SECONDS = 0.01;

export type Grid = 'beat' | 'eighth' | 'sixteenth' | 'none';

export interface EchoOptions {
  bpm?: number;
  feedback?: number;
  delayBeats?: number;
  dampingHz?: number;
  maxVoices?: number;
  wet?: number;
  dry?: number;
}

export interface ComboOptions {
  when?: number;
  velocity?: number;
  quantize?: Grid;
}

export interface EchoDiagnostics {
  bpm: number;
  beatSeconds: number;
  feedback: number;
  feedbackStable: boolean;
  delaySeconds: number;
  dampingHz: number;
  wet: number;
  dry: number;
  voices: number;
  maxVoices: number;
  notesPlayed: number;
  notesSkipped: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** Deterministic PRNG so pitch/level variation is reproducible in tests. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class PentatonicEcho {
  readonly engine: AudioEngineContext;
  readonly ctx: BaseAudioContext;
  readonly bpm: number;
  readonly beatSeconds: number;
  readonly input: GainNode;
  readonly delay: DelayNode;
  readonly damping: BiquadFilterNode;
  readonly feedback: GainNode;
  readonly wet: GainNode;
  readonly dry: GainNode;
  readonly maxVoices: number;
  private readonly _feedbackLevel: number;
  private readonly _delaySeconds: number;
  private readonly _dampingHz: number;
  private readonly _wetLevel: number;
  private readonly _dryLevel: number;
  private readonly _rng: () => number;
  private _voices = 0;
  private _notesPlayed = 0;
  private _notesSkipped = 0;

  constructor(engine: AudioEngineContext, destination: AudioNode, options: EchoOptions = {}) {
    this.engine = engine;
    this.ctx = engine.ctx;
    const ctx = this.ctx;
    const track = engine.track.bind(engine);

    this.bpm = clamp(options.bpm === undefined ? 96 : options.bpm, 40, 220);
    this.beatSeconds = 60 / this.bpm;
    this.maxVoices = Math.round(clamp(options.maxVoices === undefined ? 6 : options.maxVoices, 1, 24));
    this._feedbackLevel = clamp(
      options.feedback === undefined ? 0.42 : options.feedback,
      MIN_FEEDBACK,
      MAX_FEEDBACK
    );
    const delayBeats = clamp(options.delayBeats === undefined ? 0.75 : options.delayBeats, 0.125, 4);
    this._delaySeconds = Math.max(MIN_DELAY_SECONDS, this.beatSeconds * delayBeats);
    this._dampingHz = clamp(options.dampingHz === undefined ? 2400 : options.dampingHz, 300, 12000);
    this._wetLevel = clamp(options.wet === undefined ? 0.5 : options.wet, 0, 1);
    this._dryLevel = clamp(options.dry === undefined ? 0.85 : options.dry, 0, 1);
    this._rng = mulberry32(0x5f3a1d);

    this.input = track(ctx.createGain());
    this.input.gain.value = 1;
    this.input.connect(destination);

    this.dry = track(ctx.createGain());
    this.dry.gain.value = this._dryLevel;
    this.dry.connect(destination);
    this.input.connect(this.dry);

    this.delay = track(ctx.createDelay(4));
    this.delay.delayTime.value = this._delaySeconds;

    this.damping = track(ctx.createBiquadFilter());
    this.damping.type = 'lowpass';
    this.damping.frequency.value = this._dampingHz;
    this.damping.Q.value = 0.6;

    this.feedback = track(ctx.createGain());
    this.feedback.gain.value = this._feedbackLevel;

    this.wet = track(ctx.createGain());
    this.wet.gain.value = this._wetLevel;
    this.wet.connect(destination);

    this.input.connect(this.delay);
    this.delay.connect(this.damping);
    this.damping.connect(this.feedback);
    this.feedback.connect(this.delay);
    this.delay.connect(this.wet);
  }

  get feedbackLevel(): number {
    return this._feedbackLevel;
  }

  get delaySeconds(): number {
    return this._delaySeconds;
  }

  get voiceCount(): number {
    return this._voices;
  }

  /** Seconds until the next grid boundary (>= 0). */
  timeUntilGrid(grid: Grid = 'sixteenth'): number {
    const quantum = this._gridSeconds(grid);
    if (quantum <= 0) return 0;
    const now = this.engine.now();
    const phase = ((now % quantum) + quantum) % quantum;
    return quantum - phase;
  }

  private _gridSeconds(grid: Grid): number {
    if (grid === 'beat') return this.beatSeconds;
    if (grid === 'eighth') return this.beatSeconds / 2;
    if (grid === 'sixteenth') return this.beatSeconds / 4;
    return 0;
  }

  /** Next strictly-later grid boundary in absolute context time. */
  private _nextGridTime(base: number, grid: Grid): number {
    const quantum = this._gridSeconds(grid);
    if (quantum <= 0) return base;
    const snapped = base - (((base % quantum) + quantum) % quantum);
    return snapped + quantum;
  }

  private _scheduleTime(requested: number | undefined, grid: Grid): number {
    const now = this.engine.now();
    let base = now;
    if (requested !== undefined && Number.isFinite(requested)) {
      base = Math.max(requested, now);
    }
    if (grid === 'none') return base;
    return this._nextGridTime(base, grid);
  }

  /**
   * Fire one combo chime. Returns the scheduled absolute time, or -1 when the
   * voice cap is already saturated (the hit is dropped instead of stacking).
   */
  playCombo(combo: number, options: ComboOptions = {}): number {
    const index = Math.max(1, Math.floor(Number.isFinite(combo) ? combo : 1));
    const degree = (index - 1) % D_GONG_PENTATONIC.length;
    const freq = D_GONG_PENTATONIC[degree];
    const velocity = clamp(options.velocity === undefined ? 0.9 : options.velocity, 0.05, 1);
    const grid = options.quantize === undefined ? 'none' : options.quantize;
    const when = this._scheduleTime(options.when, grid);
    const detuneCents = (this._rng() - 0.5) * 16;
    const level = 0.045 * velocity * (0.9 + this._rng() * 0.2);
    const decay = 0.42 + Math.min(0.35, index * 0.02);
    return this._spawn(freq, when, level, decay, detuneCents, 0.22);
  }

  /** Two-tone sonar ping; shares the echo send so the tail stays musical. */
  playPing(options: ComboOptions = {}): number {
    const grid = options.quantize === undefined ? 'none' : options.quantize;
    const when = this._scheduleTime(options.when, grid);
    const first = this._spawn(880, when, 0.03, 0.45, 0, 0);
    this._spawn(1318.5, when + 0.09, 0.02, 0.45, 0, 0);
    return first;
  }

  private _spawn(
    freq: number,
    when: number,
    level: number,
    decay: number,
    detuneCents: number,
    partialGain: number
  ): number {
    if (this._voices >= this.maxVoices) {
      this._notesSkipped += 1;
      return -1;
    }
    const ctx = this.ctx;
    const track = this.engine.track.bind(this.engine);
    const voiceGain = track(ctx.createGain());
    const osc = track(ctx.createOscillator());
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, when);
    osc.detune.setValueAtTime(detuneCents, when);
    osc.connect(voiceGain);
    voiceGain.connect(this.input);

    let partial: OscillatorNode | null = null;
    let partialLevel: GainNode | null = null;
    if (partialGain > 0) {
      partial = track(ctx.createOscillator());
      partial.type = 'triangle';
      partial.frequency.setValueAtTime(freq * 2, when);
      partialLevel = track(ctx.createGain());
      partialLevel.gain.value = partialGain;
      partial.connect(partialLevel);
      partialLevel.connect(voiceGain);
      partial.start(when);
      partial.stop(when + decay + 0.05);
    }

    const attack = when + 0.012;
    const release = when + decay;
    voiceGain.gain.setValueAtTime(0.0001, when);
    voiceGain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), attack);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, release);
    osc.start(when);
    osc.stop(release + 0.05);

    this._voices += 1;
    this._notesPlayed += 1;
    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) return;
      cleaned = true;
      this._voices = Math.max(0, this._voices - 1);
      if (partial) this.engine.release(partial);
      if (partialLevel) this.engine.release(partialLevel);
      this.engine.release(osc);
      this.engine.release(voiceGain);
    };
    osc.onended = cleanup;
    if (partial) partial.onended = cleanup;
    return when;
  }

  diagnostics(): EchoDiagnostics {
    return {
      bpm: this.bpm,
      beatSeconds: this.beatSeconds,
      feedback: this._feedbackLevel,
      feedbackStable: this._feedbackLevel > 0 && this._feedbackLevel < 1,
      delaySeconds: this._delaySeconds,
      dampingHz: this._dampingHz,
      wet: this._wetLevel,
      dry: this._dryLevel,
      voices: this._voices,
      maxVoices: this.maxVoices,
      notesPlayed: this._notesPlayed,
      notesSkipped: this._notesSkipped,
    };
  }

  dispose(): void {
    this.engine.release(this.wet);
    this.engine.release(this.feedback);
    this.engine.release(this.damping);
    this.engine.release(this.delay);
    this.engine.release(this.dry);
    this.engine.release(this.input);
  }
}
