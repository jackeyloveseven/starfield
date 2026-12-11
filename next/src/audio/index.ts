/**
 * M4 cinematic soundscape - public entry point.
 *
 * Wires the modules onto one mixing graph:
 *
 *   GravityDrone      -> music bus
 *   PentatonicEcho    -> sfx bus
 *   TierHarp (reveal)-> ui bus (and ducks music for the ceremony)
 *
 * The class is engine-agnostic: pass an OfflineAudioContext for sample-level
 * verification, or let it create a realtime AudioContext for the game.
 *
 * Blueprint: window.StarfieldFlightAudio in starfield.html (ensureCtx /
 * setLifecyclePaused / update(effWarp, sling) / playGateChime).
 */

import { AudioEngineContext } from './context.js';
import { AudioMaster, BUS_NAMES } from './master.js';
import type { BusName } from './master.js';
import { GravityDrone } from './drone.js';
import type { FlightState } from './drone.js';
import { PentatonicEcho } from './pentatonic.js';
import type { ComboOptions } from './pentatonic.js';
import { TierHarp } from './ritual.js';
import type { DuckHook, RevealOptions, Tier } from './ritual.js';

export { AudioEngineContext, cancelAutomation } from './context.js';
export type { EngineContextOptions, EngineDiagnostics, EngineState } from './context.js';
export { AudioMaster, BUS_NAMES, DEFAULT_CEILING } from './master.js';
export type { BusName, MasterOptions, MasterDiagnostics } from './master.js';
export { GravityDrone } from './drone.js';
export type { FlightState, DroneDiagnostics } from './drone.js';
export { PentatonicEcho, D_GONG_PENTATONIC } from './pentatonic.js';
export type { ComboOptions, EchoOptions, Grid } from './pentatonic.js';
export { TierHarp, TIER_ORDER, TIER_LAYERS } from './ritual.js';
export type { Tier, TierLayer, RevealOptions, DuckHook } from './ritual.js';

export const DEFAULT_BPM = 96;

export interface SoundscapeOptions {
  audioContext?: BaseAudioContext | null;
  ceiling?: number;
  bypassCompressor?: boolean;
  bpm?: number;
  autoUnlock?: boolean;
}

export interface SoundscapeDiagnostics {
  context: ReturnType<AudioEngineContext['diagnostics']>;
  master: ReturnType<AudioMaster['diagnostics']>;
  drone: ReturnType<GravityDrone['diagnostics']>;
  echo: ReturnType<PentatonicEcho['diagnostics']>;
  harp: ReturnType<TierHarp['diagnostics']>;
  paused: boolean;
}

export class FlightSoundscape {
  readonly engine: AudioEngineContext;
  readonly master: AudioMaster;
  readonly drone: GravityDrone;
  readonly echo: PentatonicEcho;
  readonly harp: TierHarp;
  private _paused = false;
  private _unbind: (() => void) | null = null;

  constructor(options: SoundscapeOptions = {}) {
    this.engine = new AudioEngineContext({ audioContext: options.audioContext || null });
    this.master = new AudioMaster(this.engine, {
      ceiling: options.ceiling,
      bypassCompressor: options.bypassCompressor,
    });
    this.drone = new GravityDrone(this.engine, this.master.getBus('music'));
    const bpm = options.bpm === undefined ? DEFAULT_BPM : options.bpm;
    this.echo = new PentatonicEcho(this.engine, this.master.getBus('sfx'), { bpm });
    const duck: DuckHook = {
      begin: (at: number): void => this.master.duckMusic(true, { at }),
      end: (at: number): void => this.master.duckMusic(false, { at }),
    };
    this.harp = new TierHarp(this.engine, this.master.getBus('ui'), { bpm, duck });

    if (this.engine.realtime) {
      // Never make noise before a gesture: stay muted, ramp up once unlocked.
      this.master.setForeground(false);
      this._unbind = this.engine.onUnlock(() => {
        if (!this._paused) this.master.setForeground(true);
      });
      if (options.autoUnlock !== false) this.engine.bindGestureUnlock();
    }
  }

  /** Drive the drone from flight state (warp, slingshot, gravity tide). */
  update(state: FlightState = {}): void {
    this.drone.update(state);
  }

  /** Combo chime; returns the scheduled context time or -1 when dropped. */
  combo(combo: number, options: ComboOptions = {}): number {
    return this.echo.playCombo(combo, options);
  }

  /** Card-reveal harp for a tier; returns the scheduled context time or -1. */
  reveal(tier: Tier, options: RevealOptions = {}): number {
    return this.harp.playReveal(tier, options);
  }

  /** Sonar ping (parity with StarfieldFlightAudio.playSonarPing). */
  ping(options: ComboOptions = {}): number {
    return this.echo.playPing(options);
  }

  /** Foreground/background transition: 150 ms smooth mute / unmute. */
  setForeground(active: boolean, at?: number): void {
    this._paused = !active;
    this.master.setForeground(active, at);
    if (active) {
      this.drone.setEnabled(true, at);
      void this.engine.resume();
    } else {
      this.drone.setEnabled(false, at);
    }
  }

  /** Player-facing category slider: 0..1 -> bus gain (slider squared). */
  setBusVolume(name: BusName, slider01: number): void {
    this.master.setBusVolume(name, slider01);
  }

  get busNames(): readonly BusName[] {
    return BUS_NAMES;
  }

  diagnostics(): SoundscapeDiagnostics {
    return {
      context: this.engine.diagnostics(),
      master: this.master.diagnostics(),
      drone: this.drone.diagnostics(),
      echo: this.echo.diagnostics(),
      harp: this.harp.diagnostics(),
      paused: this._paused,
    };
  }

  async dispose(): Promise<void> {
    if (this._unbind) {
      this._unbind();
      this._unbind = null;
    }
    this.harp.dispose();
    this.echo.dispose();
    this.drone.dispose();
    this.master.dispose();
    await this.engine.dispose();
  }
}

export function createSoundscape(options: SoundscapeOptions = {}): FlightSoundscape {
  return new FlightSoundscape(options);
}
