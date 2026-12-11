/**
 * M4 cinematic soundscape - master bus, compressor and foreground mute.
 *
 * Bus layout (audio-design SKILL.md pattern 1):
 *
 *   music -> musicDuck --+
 *   sfx     -------------+--> mix -> DynamicsCompressor -> masterGain -> out
 *   ui      -------------+
 *   ambience ------------+
 *
 *  * slider -> gain uses slider^2 and dB reporting (pattern 1 / gotcha 1);
 *  * music ducking rides a dedicated musicDuck bus so the player slider is
 *    never overwritten (pattern 2 alternative, gotcha 3);
 *  * DynamicsCompressor is the master safety net, headroom is real: the
 *    master ceiling leaves 1.4 dB below the 0.95 linear peak limit
 *    (pattern 4 / gotcha 6);
 *  * foreground/background mute is a 150 ms setTargetAtTime ramp followed by
 *    an exact setValueAtTime(0) so the target truly is zero.
 */

import { AudioEngineContext, cancelAutomation } from './context.js';

export type BusName = 'music' | 'sfx' | 'ui' | 'ambience';
export const BUS_NAMES: readonly BusName[] = ['music', 'sfx', 'ui', 'ambience'];

/** Master trim. 0.85 linear = -1.4 dBFS, comfortably under the 0.95 peak gate. */
export const DEFAULT_CEILING = 0.85;
export const MUTE_RAMP_SECONDS = 0.15;
export const MUTE_TIME_CONSTANT = 0.03;
export const DUCK_ATTACK_TC = 0.01;
export const DUCK_RELEASE_TC = 0.12;
export const DUCK_DEPTH_DB = -9;

export interface CompressorSettings {
  thresholdDb: number;
  kneeDb: number;
  ratio: number;
  attackSeconds: number;
  releaseSeconds: number;
}

export const DEFAULT_COMPRESSOR: CompressorSettings = {
  thresholdDb: -18,
  kneeDb: 12,
  ratio: 4,
  attackSeconds: 0.003,
  releaseSeconds: 0.25,
};

export interface MasterOptions {
  ceiling?: number;
  bypassCompressor?: boolean;
  compressor?: Partial<CompressorSettings>;
}

export interface BusDiagnostics {
  slider: number;
  gain: number;
  db: number;
}

export interface MasterDiagnostics {
  foreground: boolean;
  targetGain: number;
  gain: number;
  ceiling: number;
  hasCompressor: boolean;
  compressor: CompressorSettings | null;
  duckGain: number;
  ducked: boolean;
  buses: Record<BusName, BusDiagnostics>;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export class AudioMaster {
  readonly engine: AudioEngineContext;
  readonly ctx: BaseAudioContext;
  readonly ceiling: number;
  readonly masterGain: GainNode;
  readonly musicDuck: GainNode;
  readonly buses: Record<BusName, GainNode>;
  readonly compressor: DynamicsCompressorNode | null;
  readonly compressorSettings: CompressorSettings;

  private readonly _mix: GainNode;
  private _foreground = false;
  private _targetGain = 0;
  private _ducked = false;
  private _sliders: Record<BusName, number> = { music: 1, sfx: 1, ui: 1, ambience: 1 };

  constructor(engine: AudioEngineContext, options: MasterOptions = {}) {
    this.engine = engine;
    this.ctx = engine.ctx;
    this.ceiling = clamp(options.ceiling === undefined ? DEFAULT_CEILING : options.ceiling, 0.05, 2);
    this.compressorSettings = {
      thresholdDb: options.compressor && options.compressor.thresholdDb !== undefined
        ? options.compressor.thresholdDb : DEFAULT_COMPRESSOR.thresholdDb,
      kneeDb: options.compressor && options.compressor.kneeDb !== undefined
        ? options.compressor.kneeDb : DEFAULT_COMPRESSOR.kneeDb,
      ratio: options.compressor && options.compressor.ratio !== undefined
        ? options.compressor.ratio : DEFAULT_COMPRESSOR.ratio,
      attackSeconds: options.compressor && options.compressor.attackSeconds !== undefined
        ? options.compressor.attackSeconds : DEFAULT_COMPRESSOR.attackSeconds,
      releaseSeconds: options.compressor && options.compressor.releaseSeconds !== undefined
        ? options.compressor.releaseSeconds : DEFAULT_COMPRESSOR.releaseSeconds,
    };

    const ctx = this.ctx;
    const track = engine.track.bind(engine);

    this.masterGain = track(ctx.createGain());
    this.masterGain.gain.value = 0;
    this.masterGain.connect(ctx.destination);

    this._mix = track(ctx.createGain());
    this._mix.gain.value = 1;

    this.musicDuck = track(ctx.createGain());
    this.musicDuck.gain.value = 1;
    this.musicDuck.connect(this._mix);

    this.buses = {
      music: track(ctx.createGain()),
      sfx: track(ctx.createGain()),
      ui: track(ctx.createGain()),
      ambience: track(ctx.createGain()),
    };
    for (const name of BUS_NAMES) {
      this.buses[name].gain.value = 1;
      const target = name === 'music' ? this.musicDuck : this._mix;
      this.buses[name].connect(target);
    }

    if (options.bypassCompressor) {
      this.compressor = null;
      this._mix.connect(this.masterGain);
    } else {
      const comp = track(ctx.createDynamicsCompressor());
      comp.threshold.value = this.compressorSettings.thresholdDb;
      comp.knee.value = this.compressorSettings.kneeDb;
      comp.ratio.value = this.compressorSettings.ratio;
      comp.attack.value = this.compressorSettings.attackSeconds;
      comp.release.value = this.compressorSettings.releaseSeconds;
      this._mix.connect(comp);
      comp.connect(this.masterGain);
      engine.noteCompressor();
      this.compressor = comp;
    }
  }

  /** audio-design pattern 1: square the 0..1 slider before mapping to gain. */
  static sliderToGain(slider01: number): number {
    const s = clamp01(slider01);
    return s * s;
  }

  static gainToDb(gain: number): number {
    return gain <= 0 ? -Infinity : 20 * Math.log10(gain);
  }

  getBus(name: BusName): GainNode {
    return this.buses[name];
  }

  /** Slider 0..1 -> bus gain. Exactly 0 mutes the bus instead of leaving -inf automation. */
  setBusVolume(name: BusName, slider01: number, at?: number): void {
    const slider = clamp01(slider01);
    const gain = AudioMaster.sliderToGain(slider);
    this._sliders[name] = slider;
    const param = this.buses[name].gain;
    const now = this.engine.now();
    const when = clamp(at === undefined ? now : at, now, Number.MAX_SAFE_INTEGER);
    cancelAutomation(param, when);
    if (gain <= 0) {
      param.setValueAtTime(0, when);
      return;
    }
    param.setTargetAtTime(gain, when, 0.05);
  }

  getSlider(name: BusName): number {
    return this._sliders[name];
  }

  /**
   * Foreground mute. 150 ms smooth ramp via setTargetAtTime, then an exact zero
   * so the scheduled target really is 0 (not just asymptotic). Unmuting cancels
   * the pending zero and ramps up from the held value.
   */
  setForeground(active: boolean, at?: number): void {
    this._foreground = !!active;
    this._targetGain = active ? this.ceiling : 0;
    const now = this.engine.now();
    const when = clamp(at === undefined ? now : at, now, Number.MAX_SAFE_INTEGER);
    const param = this.masterGain.gain;
    cancelAutomation(param, when);
    if (active) {
      param.setTargetAtTime(this.ceiling, when, MUTE_TIME_CONSTANT);
      return;
    }
    param.setTargetAtTime(0, when, MUTE_TIME_CONSTANT);
    param.setValueAtTime(0, when + MUTE_RAMP_SECONDS);
  }

  get foreground(): boolean {
    return this._foreground;
  }

  get targetMasterGain(): number {
    return this._targetGain;
  }

  /** Duck the music bus under a ceremony / voice-like event without touching sliders. */
  duckMusic(active: boolean, options: { duckDb?: number; at?: number } = {}): void {
    this._ducked = !!active;
    const depth = options.duckDb === undefined ? DUCK_DEPTH_DB : options.duckDb;
    const target = active ? dbToGain(depth) : 1;
    const now = this.engine.now();
    const when = clamp(options.at === undefined ? now : options.at, now, Number.MAX_SAFE_INTEGER);
    const param = this.musicDuck.gain;
    cancelAutomation(param, when);
    param.setTargetAtTime(target, when, active ? DUCK_ATTACK_TC : DUCK_RELEASE_TC);
  }

  diagnostics(): MasterDiagnostics {
    const buses = {} as Record<BusName, BusDiagnostics>;
    for (const name of BUS_NAMES) {
      const gain = this.buses[name].gain.value;
      buses[name] = { slider: this._sliders[name], gain, db: AudioMaster.gainToDb(gain) };
    }
    return {
      foreground: this._foreground,
      targetGain: this._targetGain,
      gain: this.masterGain.gain.value,
      ceiling: this.ceiling,
      hasCompressor: this.compressor !== null,
      compressor: this.compressor ? { ...this.compressorSettings } : null,
      duckGain: this.musicDuck.gain.value,
      ducked: this._ducked,
      buses,
    };
  }

  dispose(): void {
    for (const name of BUS_NAMES) {
      this.engine.release(this.buses[name]);
    }
    this.engine.release(this.musicDuck);
    this.engine.release(this._mix);
    if (this.compressor) this.engine.release(this.compressor);
    this.engine.release(this.masterGain);
  }
}
