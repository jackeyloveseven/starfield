/**
 * M4 cinematic soundscape - gravity-tide drone.
 *
 * Two detuned oscillators (sine carrier + triangle edge) run through one
 * lowpass filter whose cutoff is modulated by a very slow LFO. Warp speed,
 * slingshot energy and the gravity tide drive frequency, brightness and level
 * through setTargetAtTime only: update() never allocates a node, so the drone
 * can run forever without leaking.
 *
 * Blueprint: StarfieldFlightAudio.ensureCtx() in starfield.html (single sine +
 * lowpass). Upgraded to a dual-oscillator pad with tide modulation.
 *
 * audio-design SKILL.md clauses honoured here:
 *  - adaptive ambience layer instead of one static loop (workflow 6);
 *  - no per-frame node churn, so the mix cannot accumulate sources.
 */

import { AudioEngineContext, cancelAutomation } from './context.js';

export const DRONE_BASE_HZ = 46;
export const DRONE_TONE_MIN = 0.012;
export const DRONE_TONE_MAX = 0.05;
export const DRONE_LFO_HZ = 0.042;

export interface FlightState {
  warp?: number;
  sling?: number;
  gravityTide?: number;
}

export interface DroneDiagnostics {
  enabled: boolean;
  freqA: number;
  freqB: number;
  cutoffHz: number;
  tone: number;
  tide: number;
  lfoHz: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export class GravityDrone {
  readonly engine: AudioEngineContext;
  readonly ctx: BaseAudioContext;
  readonly output: GainNode;
  readonly filter: BiquadFilterNode;
  private readonly _oscA: OscillatorNode;
  private readonly _oscB: OscillatorNode;
  private readonly _lfo: OscillatorNode;
  private readonly _lfoDepth: GainNode;
  private readonly _tone: GainNode;
  private _enabled = true;
  private _tide = 0;
  private _toneBase = 0.014;

  constructor(engine: AudioEngineContext, destination: AudioNode) {
    this.engine = engine;
    this.ctx = engine.ctx;
    const ctx = this.ctx;
    const track = engine.track.bind(engine);

    this.output = track(ctx.createGain());
    this.output.gain.value = 1;
    this.output.connect(destination);

    this._tone = track(ctx.createGain());
    this._tone.gain.value = 0;
    this._tone.connect(this.output);

    this.filter = track(ctx.createBiquadFilter());
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 130;
    this.filter.Q.value = 0.9;
    this.filter.connect(this._tone);

    this._oscA = track(ctx.createOscillator());
    this._oscA.type = 'sine';
    this._oscA.frequency.value = DRONE_BASE_HZ;
    this._oscA.connect(this.filter);

    this._oscB = track(ctx.createOscillator());
    this._oscB.type = 'triangle';
    this._oscB.frequency.value = DRONE_BASE_HZ * 1.0035;
    this._oscB.connect(this.filter);

    this._lfo = track(ctx.createOscillator());
    this._lfo.type = 'sine';
    this._lfo.frequency.value = DRONE_LFO_HZ;

    this._lfoDepth = track(ctx.createGain());
    this._lfoDepth.gain.value = 18;
    this._lfo.connect(this._lfoDepth);
    this._lfoDepth.connect(this.filter.frequency);

    this._oscA.start();
    this._oscB.start();
    this._lfo.start();
  }

  /**
   * Modulate the pad from flight state. Pure automation: zero node allocation.
   * @param state warp / sling / gravityTide, each 0..1-ish
   * @param timeConstant smoothing in seconds
   */
  update(state: FlightState = {}, timeConstant = 0.15): void {
    const now = this.engine.now();
    const tc = clamp(timeConstant, 0.02, 2);
    const warp = clamp(state.warp === undefined ? 0 : state.warp, 0, 1.6);
    const sling = clamp(state.sling === undefined ? 0 : state.sling, 0, 1);
    const tide = clamp(state.gravityTide === undefined ? this._tide : state.gravityTide, 0, 1);
    this._tide = tide;

    const speed = Math.min(1.5, warp * 0.06 + sling * 0.7);
    const freqA = DRONE_BASE_HZ + speed * 34 + tide * 4.5;
    const freqB = freqA * (1.0035 + tide * 0.006);
    const cutoff = 110 + speed * 180 + tide * 90;
    const tone = clamp(
      DRONE_TONE_MIN + Math.min(0.032, speed * 0.022) + tide * 0.008,
      DRONE_TONE_MIN,
      DRONE_TONE_MAX
    );
    this._toneBase = tone;

    cancelAutomation(this._oscA.frequency, now);
    this._oscA.frequency.setTargetAtTime(freqA, now, tc);
    cancelAutomation(this._oscB.frequency, now);
    this._oscB.frequency.setTargetAtTime(freqB, now, tc);
    cancelAutomation(this.filter.frequency, now);
    this.filter.frequency.setTargetAtTime(cutoff, now, tc);
    cancelAutomation(this._lfoDepth.gain, now);
    this._lfoDepth.gain.setTargetAtTime(12 + tide * 24, now, tc);
    cancelAutomation(this._tone.gain, now);
    this._tone.gain.setTargetAtTime(this._enabled ? tone : 0, now, tc);
  }

  setEnabled(enabled: boolean, at?: number): void {
    this._enabled = !!enabled;
    const now = this.engine.now();
    const when = clamp(at === undefined ? now : at, now, Number.MAX_SAFE_INTEGER);
    cancelAutomation(this._tone.gain, when);
    this._tone.gain.setTargetAtTime(enabled ? this._toneBase : 0, when, 0.18);
  }

  get enabled(): boolean {
    return this._enabled;
  }

  get tide(): number {
    return this._tide;
  }

  diagnostics(): DroneDiagnostics {
    return {
      enabled: this._enabled,
      freqA: this._oscA.frequency.value,
      freqB: this._oscB.frequency.value,
      cutoffHz: this.filter.frequency.value,
      tone: this._tone.gain.value,
      tide: this._tide,
      lfoHz: this._lfo.frequency.value,
    };
  }

  dispose(): void {
    try {
      this._oscA.stop();
    } catch (err) {
      /* already stopped */
    }
    try {
      this._oscB.stop();
    } catch (err) {
      /* already stopped */
    }
    try {
      this._lfo.stop();
    } catch (err) {
      /* already stopped */
    }
    this.engine.release(this._lfoDepth);
    this.engine.release(this._lfo);
    this.engine.release(this._oscB);
    this.engine.release(this._oscA);
    this.engine.release(this.filter);
    this.engine.release(this._tone);
    this.engine.release(this.output);
  }
}
