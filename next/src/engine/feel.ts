// Trauma-based micro feedback (game-feel): three tiers, shake = trauma^2, real-time decay,
// summed sines instead of per-frame random buzz, and exact zero at rest.
//
// The tier table follows the skill's tiers: small 0.10-0.20 (no hit-stop), medium 0.30-0.50 with
// a 0.04-0.06 s hit-stop, large 0.70-1.00 with a 0.10-0.15 s hit-stop plus a zoom punch.
// Hit-stop is owned here because it is a feedback channel, but the loop consumes it through a
// plain () => number callback, so this module never imports the loop.
//
// tick(dt) returns a reused ShakeSample whose magnitude is exactly trauma^2; at trauma 0 the
// offset, roll and zoom are exactly zero (juice that never returns to rest stops reading).

import { clamp, clamp01, sineNoise } from './mathx';

export type FeelTier = 'small' | 'medium' | 'large';

export interface FeelTierConfig {
  trauma: number;
  hitStopSeconds: number;
  hitStopScale: number;
  zoom: number;
}

export const FEEL_TIERS: Readonly<Record<FeelTier, FeelTierConfig>> = {
  small: { trauma: 0.15, hitStopSeconds: 0, hitStopScale: 1, zoom: 0 },
  medium: { trauma: 0.4, hitStopSeconds: 0.05, hitStopScale: 0.12, zoom: 0.18 },
  large: { trauma: 0.85, hitStopSeconds: 0.12, hitStopScale: 0.05, zoom: 0.45 },
};

export interface ShakeSample {
  offset: Vec3;
  roll: number;
  zoom: number;
  trauma: number;
  shake: number;
}

export interface FeelOptions {
  decay?: number;
  maxOffset?: number;
  maxRoll?: number;
  strength?: number;
  frequency?: number;
  now?: () => number;
}

export class Feel {
  trauma = 0;
  strength = 1;
  readonly maxOffset: number;
  readonly maxRoll: number;
  readonly sample: ShakeSample;

  private readonly decay: number;
  private readonly frequency: number;
  private readonly now: () => number;
  private phase = 0;
  private zoomPulse = 0;
  private hitStopId = 0;
  private hitStopUntil = 0;
  private hitStopScale = 1;

  constructor(options: FeelOptions = {}) {
    this.decay = clamp(options.decay ?? 1.6, 0.05, 10);
    this.maxOffset = options.maxOffset ?? 0.025;
    this.maxRoll = options.maxRoll ?? 0.09;
    this.frequency = options.frequency ?? 1;
    this.strength = clamp01(options.strength ?? 1);
    this.now = options.now ?? (() => performance.now());
    this.sample = { offset: new THREE.Vector3(), roll: 0, zoom: 0, trauma: 0, shake: 0 };
  }

  /** Add trauma (hits add, they do not reset). Accepts a tier name or a 0..1 amount. */
  addTrauma(value: FeelTier | number, scale = 1): void {
    const amount = typeof value === 'number' ? value : FEEL_TIERS[value].trauma;
    this.trauma = clamp(this.trauma + amount * scale, 0, 1);
  }

  /** One call per event: trauma tier + hit-stop + zoom, sized by the tier table. */
  trigger(tier: FeelTier): void {
    const config = FEEL_TIERS[tier];
    this.addTrauma(config.trauma);
    this.zoomPulse = Math.max(this.zoomPulse, config.zoom);
    if (config.hitStopSeconds > 0) this.requestHitStop(config.hitStopSeconds, config.hitStopScale);
  }

  /** Slow the simulation for a real-time duration; only the newest request restores time. */
  requestHitStop(seconds: number, timeScale = 0.05): number {
    this.hitStopId += 1;
    this.hitStopScale = clamp(timeScale, 0.001, 1);
    this.hitStopUntil = this.now() + Math.max(0, seconds) * 1000;
    return this.hitStopId;
  }

  /** 1 when idle; the hit-stop scale until its real-time deadline, then exactly 1 again. */
  get timeScale(): number {
    if (this.hitStopUntil <= 0) return 1;
    if (this.now() >= this.hitStopUntil) {
      this.hitStopUntil = 0;
      this.hitStopScale = 1;
      return 1;
    }
    return this.hitStopScale;
  }

  /** Advance feedback by real seconds and return the reused trauma^2 displacement sample. */
  tick(dt: number): ShakeSample {
    const safeDt = dt > 0 ? Math.min(dt, 0.1) : 0;
    this.phase += safeDt * this.frequency;
    if (safeDt > 0) {
      this.trauma = Math.max(0, this.trauma - this.decay * safeDt);
      this.zoomPulse = Math.max(0, this.zoomPulse - this.decay * 2 * safeDt);
    }

    const shake = this.trauma * this.trauma;
    const gain = shake * this.strength;
    const offset = this.sample.offset;
    if (gain <= 0 && this.zoomPulse <= 0) {
      this.trauma = 0;
      offset.set(0, 0, 0);
      this.sample.roll = 0;
      this.sample.zoom = 0;
      this.sample.trauma = 0;
      this.sample.shake = 0;
      return this.sample;
    }
    offset.set(
      sineNoise(this.phase, 1.13, 1.7, 2.9) * gain,
      sineNoise(this.phase, 2.31, 2.3, 3.7) * gain,
      sineNoise(this.phase, 3.77, 1.1, 2.1) * gain * 0.35
    );
    this.sample.roll = sineNoise(this.phase, 4.71, 1.1, 2.3) * gain;
    this.sample.zoom = this.zoomPulse * this.strength;
    this.sample.trauma = this.trauma;
    this.sample.shake = shake;
    return this.sample;
  }

  /** Accessibility: 0 disables every feedback channel (reduce-shake setting). */
  setStrength(strength: number): void {
    this.strength = clamp01(strength);
  }

  reset(): void {
    this.trauma = 0;
    this.zoomPulse = 0;
    this.hitStopUntil = 0;
    this.hitStopScale = 1;
    this.phase = 0;
    this.sample.offset.set(0, 0, 0);
    this.sample.roll = 0;
    this.sample.zoom = 0;
    this.sample.trauma = 0;
    this.sample.shake = 0;
  }
}
