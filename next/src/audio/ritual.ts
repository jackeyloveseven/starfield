/**
 * M4 cinematic soundscape - tiered card-reveal harp.
 *
 * A card open ceremony plays a D-pentatonic harp glissando whose note count,
 * octave register and shimmer layers scale with the item tier
 * (common -> legendary). The reveal is beat-quantized and ducks the music bus
 * for its duration, so the ceremony reads as the loudest, most centred event.
 *
 * audio-design SKILL.md clauses honoured here:
 *  - pattern 2 ducking: dedicated duck bus, never the player music slider;
 *  - pattern 4 beat sync: reveal starts on the next beat boundary;
 *  - adaptive layers (workflow 6): tier -> note count / register / shimmer;
 *  - voices are capped and every pluck is released on ended (no leaks).
 */

import { AudioEngineContext } from './context.js';
import { D_GONG_PENTATONIC } from './pentatonic.js';

export type Tier = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export const TIER_ORDER: readonly Tier[] = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

export interface TierLayer {
  notes: number;
  scaleOffset: number;
  strumSeconds: number;
  shimmer: boolean;
  sub: boolean;
}

export const TIER_LAYERS: Record<Tier, TierLayer> = {
  common: { notes: 3, scaleOffset: 0, strumSeconds: 0.085, shimmer: false, sub: false },
  uncommon: { notes: 4, scaleOffset: 0, strumSeconds: 0.078, shimmer: false, sub: false },
  rare: { notes: 5, scaleOffset: 5, strumSeconds: 0.07, shimmer: true, sub: false },
  epic: { notes: 7, scaleOffset: 5, strumSeconds: 0.062, shimmer: true, sub: false },
  legendary: { notes: 9, scaleOffset: 10, strumSeconds: 0.055, shimmer: true, sub: true },
};

export interface DuckHook {
  begin(at: number): void;
  end(at: number): void;
}

export interface TierHarpOptions {
  bpm?: number;
  maxVoices?: number;
  duck?: DuckHook | null;
  level?: number;
}

export interface RevealOptions {
  when?: number;
  velocity?: number;
  quantizeBeat?: boolean;
}

export interface HarpDiagnostics {
  tier: Tier | null;
  layer: TierLayer | null;
  voices: number;
  maxVoices: number;
  reveals: number;
  skipped: number;
  lastStart: number;
  lastEnd: number;
  ducked: boolean;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export class TierHarp {
  readonly engine: AudioEngineContext;
  readonly ctx: BaseAudioContext;
  readonly bpm: number;
  readonly beatSeconds: number;
  readonly maxVoices: number;
  private readonly _destination: AudioNode;
  private readonly _duck: DuckHook | null;
  private readonly _level: number;
  private _voices = 0;
  private _reveals = 0;
  private _skipped = 0;
  private _lastTier: Tier | null = null;
  private _lastStart = 0;
  private _lastEnd = 0;

  constructor(engine: AudioEngineContext, destination: AudioNode, options: TierHarpOptions = {}) {
    this.engine = engine;
    this.ctx = engine.ctx;
    this.bpm = clamp(options.bpm === undefined ? 96 : options.bpm, 40, 220);
    this.beatSeconds = 60 / this.bpm;
    this.maxVoices = Math.round(clamp(options.maxVoices === undefined ? 16 : options.maxVoices, 1, 48));
    this._level = clamp(options.level === undefined ? 1 : options.level, 0.05, 2);
    this._destination = destination;
    this._duck = options.duck || null;
  }

  layerFor(tier: Tier): TierLayer {
    return TIER_LAYERS[tier] || TIER_LAYERS.common;
  }

  /** Next strictly-later beat boundary in absolute context time. */
  private _nextBeat(base: number): number {
    const quantum = this.beatSeconds;
    const snapped = base - (((base % quantum) + quantum) % quantum);
    return snapped + quantum;
  }

  /**
   * Play the reveal for a tier. Returns the absolute start time (-1 when the
   * voice cap is saturated).
   */
  playReveal(tier: Tier, options: RevealOptions = {}): number {
    const layer = this.layerFor(tier);
    const now = this.engine.now();
    let start = now;
    if (options.when !== undefined && Number.isFinite(options.when)) {
      start = Math.max(options.when, now);
    }
    if (options.quantizeBeat === undefined || options.quantizeBeat) {
      start = this._nextBeat(start);
    }
    const velocity = clamp(options.velocity === undefined ? 1 : options.velocity, 0.05, 1);
    const duration = layer.strumSeconds * layer.notes + 0.8;
    this._lastTier = tier;
    this._lastStart = start;
    this._lastEnd = start + duration;

    if (this._duck) {
      this._duck.begin(Math.max(now, start - 0.06));
      this._duck.end(start + duration);
    }

    let scheduledNotes = 0;
    for (let i = 0; i < layer.notes; i += 1) {
      const step = layer.scaleOffset + i;
      const wrap = Math.floor(step / D_GONG_PENTATONIC.length);
      const freq = D_GONG_PENTATONIC[step % D_GONG_PENTATONIC.length] * Math.pow(2, wrap);
      const when = start + i * layer.strumSeconds;
      const result = this._pluck(freq, when, velocity * (1 - i * 0.045), 0.55 + i * 0.05, layer, i);
      if (result >= 0) scheduledNotes += 1;
    }
    this._reveals += 1;
    return scheduledNotes > 0 ? start : -1;
  }

  private _pluck(
    freq: number,
    when: number,
    velocity: number,
    decay: number,
    layer: TierLayer,
    index: number
  ): number {
    if (this._voices >= this.maxVoices) {
      this._skipped += 1;
      return -1;
    }
    const ctx = this.ctx;
    const track = this.engine.track.bind(this.engine);
    const voiceGain = track(ctx.createGain());
    const nodes: AudioNode[] = [voiceGain];
    const sources: OscillatorNode[] = [];

    const addTone = (type: OscillatorType, hz: number, gainValue: number, detune: number): void => {
      if (gainValue <= 0) return;
      const osc = track(ctx.createOscillator());
      osc.type = type;
      osc.frequency.setValueAtTime(hz, when);
      osc.detune.setValueAtTime(detune, when);
      const g = track(ctx.createGain());
      g.gain.value = gainValue;
      osc.connect(g);
      g.connect(voiceGain);
      osc.start(when);
      osc.stop(when + decay + 0.06);
      sources.push(osc);
      nodes.push(osc, g);
    };

    addTone('sine', freq, 1, (index % 3 - 1) * 3);
    addTone('triangle', freq * 2, 0.14, 0);
    if (layer.shimmer) addTone('sine', freq * 4, 0.05, 2);
    if (layer.sub && index === layer.notes - 1) addTone('sine', freq / 2, 0.22, 0);

    voiceGain.connect(this._destination);
    const level = Math.max(0.0002, 0.038 * velocity * this._level);
    voiceGain.gain.setValueAtTime(0.0001, when);
    voiceGain.gain.exponentialRampToValueAtTime(level, when + 0.008);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, when + decay);

    this._voices += 1;
    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) return;
      cleaned = true;
      this._voices = Math.max(0, this._voices - 1);
      for (const node of nodes) this.engine.release(node);
    };
    for (const osc of sources) osc.onended = cleanup;
    return when;
  }

  get lastTier(): Tier | null {
    return this._lastTier;
  }

  diagnostics(): HarpDiagnostics {
    return {
      tier: this._lastTier,
      layer: this._lastTier ? this.layerFor(this._lastTier) : null,
      voices: this._voices,
      maxVoices: this.maxVoices,
      reveals: this._reveals,
      skipped: this._skipped,
      lastStart: this._lastStart,
      lastEnd: this._lastEnd,
      ducked: this._duck !== null,
    };
  }

  dispose(): void {
    this._voices = 0;
  }
}
