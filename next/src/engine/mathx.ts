// Frame-rate independent smoothing helpers. Every consumer (camera, loop, feel, demo) uses this
// one definition of "damp", so a feel change cannot drift between systems.
//
// 1 - exp(-rate * dt) is the exact fraction of the remaining gap to close in dt seconds at the
// given rate. A constant lerp factor (lerp(a, b, 0.1) every frame) changes speed with frame rate
// and is banned in this engine.

export const EPSILON = 1e-6;
export const TAU = Math.PI * 2;

/** Clamp a scalar into [lo, hi]. NaN-free by construction (NaN input yields lo). */
export function clamp(value: number, lo: number, hi: number): number {
  if (value !== value) return lo;
  return value < lo ? lo : value > hi ? hi : value;
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** The 1 - exp(-rate*dt) blend factor. rate is per second, dt is seconds. */
export function dampFactor(rate: number, dt: number): number {
  if (dt <= 0) return 0;
  return 1 - Math.exp(-rate * dt);
}

/** Frame-rate independent scalar follow. */
export function dampNumber(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * dampFactor(rate, dt);
}

/** Frame-rate independent vector follow. Writes into out and returns it (no allocation). */
export function dampVec3(out: Vec3, current: Vec3, target: Vec3, rate: number, dt: number): Vec3 {
  const t = dampFactor(rate, dt);
  out.x = current.x + (target.x - current.x) * t;
  out.y = current.y + (target.y - current.y) * t;
  out.z = current.z + (target.z - current.z) * t;
  return out;
}

/** Wrap an angle into (-PI, PI], used by the shake phase so long sessions stay bounded. */
export function wrapAngle(angle: number): number {
  const wrapped = angle % TAU;
  return wrapped > Math.PI ? wrapped - TAU : wrapped < -Math.PI ? wrapped + TAU : wrapped;
}

/**
 * Deterministic, allocation-free noise from summed incommensurable sines.
 * Two callers with different seeds get different-but-smooth signals; compared to a per-frame
 * Math.random() this reads as shake instead of static (game-feel: no random per-frame buzz).
 */
export function sineNoise(t: number, seed: number, a = 1.7, b = 2.9): number {
  return Math.sin(t * a + seed * 1.31) * 0.65 + Math.sin(t * b + seed * 2.73) * 0.35;
}
