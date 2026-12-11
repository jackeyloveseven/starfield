/**
 * Five fleet formations as pure tactical modifiers + a frame-rate independent
 * flight integrator (no rendering, no three.js).
 *
 * game-feel rule that applies here: juice never changes the simulation. This
 * module is the simulation side only - every number below is a multiplier the
 * renderer/audio layer reads, and the integrator is analytic so juice code can
 * sample the same pose at any refresh rate without drift.
 *
 * Formation numbers are fixed by design:
 *   delta   fuel burn -12%          (fuelBurnMul 0.88)
 *   echelon sonar + tractor +25%    (sonarRangeMul/tractorRadiusMul 1.25)
 *   ring    shield damage -35%      (shieldDamageTakenMul 0.65)
 *   needle  gate width tolerance +20% (gateToleranceMul 1.20)
 *   phoenix slingshot boost & stardust +18% (1.18)
 */

export type FormationId = 'delta' | 'echelon' | 'ring' | 'needle' | 'phoenix';

export interface TacticModifiers {
  readonly fuelBurnMul: number;
  readonly sonarRangeMul: number;
  readonly tractorRadiusMul: number;
  readonly shieldDamageTakenMul: number;
  readonly gateToleranceMul: number;
  readonly slingshotBoostMul: number;
  readonly stardustMul: number;
}

export const NEUTRAL_MODIFIERS: TacticModifiers = {
  fuelBurnMul: 1,
  sonarRangeMul: 1,
  tractorRadiusMul: 1,
  shieldDamageTakenMul: 1,
  gateToleranceMul: 1,
  slingshotBoostMul: 1,
  stardustMul: 1,
};

export interface FormationDef {
  readonly id: FormationId;
  readonly index: number;
  readonly chineseName: string;
  readonly englishName: string;
  readonly effectText: string;
  readonly modifiers: TacticModifiers;
}

export const FORMATIONS: readonly FormationDef[] = [
  {
    id: 'delta', index: 0, chineseName: '楔形突防', englishName: 'DELTA V',
    effectText: '楔形突防：油耗 -12%',
    modifiers: { ...NEUTRAL_MODIFIERS, fuelBurnMul: 0.88 },
  },
  {
    id: 'echelon', index: 1, chineseName: '梯次雁行', englishName: 'ECHELON',
    effectText: '梯次雁行：声呐与牵引半径 +25%',
    modifiers: { ...NEUTRAL_MODIFIERS, sonarRangeMul: 1.25, tractorRadiusMul: 1.25 },
  },
  {
    id: 'ring', index: 2, chineseName: '双环护航', englishName: 'ORBITAL RING',
    effectText: '双环护航：护盾减伤 +35%',
    modifiers: { ...NEUTRAL_MODIFIERS, shieldDamageTakenMul: 0.65 },
  },
  {
    id: 'needle', index: 3, chineseName: '长蛇针列', englishName: 'TANDEM NEEDLE',
    effectText: '长蛇针列：共振门宽容 +20%',
    modifiers: { ...NEUTRAL_MODIFIERS, gateToleranceMul: 1.2 },
  },
  {
    id: 'phoenix', index: 4, chineseName: '银翼天鹏', englishName: 'PHOENIX WING',
    effectText: '银翼天鹏：弹弓加速与星尘 +18%',
    modifiers: { ...NEUTRAL_MODIFIERS, slingshotBoostMul: 1.18, stardustMul: 1.18 },
  },
];

export function formationByIndex(index: number): FormationDef {
  const normalized = ((Math.floor(index) % FORMATIONS.length) + FORMATIONS.length) % FORMATIONS.length;
  return FORMATIONS[normalized]!;
}

export function formationById(id: FormationId): FormationDef {
  for (let i = 0; i < FORMATIONS.length; i++) if (FORMATIONS[i]!.id === id) return FORMATIONS[i]!;
  throw new Error('formationById: unknown formation ' + id);
}

export function tacticModifiers(index: number): TacticModifiers {
  return formationByIndex(index).modifiers;
}

/** Cycle helper shared by the HUD button and the gameplay layer. */
export function nextFormationIndex(current: number): number {
  return (((Math.floor(current) + 1) % FORMATIONS.length) + FORMATIONS.length) % FORMATIONS.length;
}

/* --------------------------------------------------------------------------
 * Scalar applications. Each helper takes the raw base value and returns the
 * formation-adjusted value, so a caller never re-implements the multiplier.
 * ------------------------------------------------------------------------ */

export function fuelBurnPerSecond(formationIndex: number, baseBurnPerSecond: number): number {
  if (!(baseBurnPerSecond >= 0)) throw new Error('fuelBurnPerSecond: base must be >= 0');
  return baseBurnPerSecond * tacticModifiers(formationIndex).fuelBurnMul;
}

export function sonarRange(formationIndex: number, baseRange: number): number {
  if (!(baseRange >= 0)) throw new Error('sonarRange: base must be >= 0');
  return baseRange * tacticModifiers(formationIndex).sonarRangeMul;
}

export function tractorRadius(formationIndex: number, baseRadius: number): number {
  if (!(baseRadius >= 0)) throw new Error('tractorRadius: base must be >= 0');
  return baseRadius * tacticModifiers(formationIndex).tractorRadiusMul;
}

export function shieldDamageTaken(formationIndex: number, rawDamage: number): number {
  if (!(rawDamage >= 0)) throw new Error('shieldDamageTaken: raw damage must be >= 0');
  return rawDamage * tacticModifiers(formationIndex).shieldDamageTakenMul;
}

/** Resonance gate: the spatial tolerance window for "locked on". */
export function gateHalfWidth(formationIndex: number, baseHalfWidth: number): number {
  if (!(baseHalfWidth >= 0)) throw new Error('gateHalfWidth: base must be >= 0');
  return baseHalfWidth * tacticModifiers(formationIndex).gateToleranceMul;
}

export function gateAccepts(formationIndex: number, offset: number, baseHalfWidth: number): boolean {
  return Math.abs(offset) <= gateHalfWidth(formationIndex, baseHalfWidth) + 1e-9;
}

export function slingshotBoost(formationIndex: number, baseRatio: number): number {
  if (!(baseRatio >= 0)) throw new Error('slingshotBoost: base must be >= 0');
  return baseRatio * tacticModifiers(formationIndex).slingshotBoostMul;
}

export function stardustGain(formationIndex: number, baseGain: number): number {
  if (!(baseGain >= 0)) throw new Error('stardustGain: base must be >= 0');
  return baseGain * tacticModifiers(formationIndex).stardustMul;
}

/* --------------------------------------------------------------------------
 * Flight integrator. Drag + constant thrust has an exact closed form:
 *   v(t) = v0*e^{-kt} + (a/k)(1-e^{-kt})
 *   x(t) = x0 + v0*(1-e^{-kt})/k + (a/k)(t - (1-e^{-kt})/k)
 * Integrating it analytically makes the result independent of how dt is sliced:
 * 60 fps, 240 fps and one 1-second step produce the same pose up to float noise.
 * (game-feel: the sim must not change when the frame rate changes.)
 * ------------------------------------------------------------------------ */

export interface MotionState {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
}

export interface ThrustCommand {
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly drag: number;
}

const DRAG_EPSILON = 1e-9;

function axialStep(dt: number, drag: number): { weightPositive: number; weightQuadratic: number; decay: number } {
  if (dt === 0) return { weightPositive: 0, weightQuadratic: 0, decay: 1 };
  if (drag <= DRAG_EPSILON) return { weightPositive: dt, weightQuadratic: 0.5 * dt * dt, decay: 1 };
  const decay = Math.exp(-drag * dt);
  const weightPositive = -Math.expm1(-drag * dt) / drag;
  const weightQuadratic = (dt - weightPositive) / drag;
  return { weightPositive, weightQuadratic, decay };
}

/** Advance one ship pose by dt with constant thrust and linear drag (analytic). */
export function integrateMotion(state: MotionState, dt: number, cmd: ThrustCommand): MotionState {
  if (!Number.isFinite(dt) || dt < 0) throw new Error('integrateMotion: dt must be finite and >= 0');
  if (![state.x, state.y, state.z, state.vx, state.vy, state.vz].every(Number.isFinite)) throw new Error('integrateMotion: state must be finite');
  if (![cmd.ax, cmd.ay, cmd.az, cmd.drag].every(Number.isFinite)) throw new Error('integrateMotion: command must be finite');
  if (cmd.drag < 0) throw new Error('integrateMotion: drag must be >= 0');
  const step = axialStep(dt, cmd.drag);
  return {
    x: state.x + state.vx * step.weightPositive + cmd.ax * step.weightQuadratic,
    y: state.y + state.vy * step.weightPositive + cmd.ay * step.weightQuadratic,
    z: state.z + state.vz * step.weightPositive + cmd.az * step.weightQuadratic,
    vx: state.vx * step.decay + cmd.ax * step.weightPositive,
    vy: state.vy * step.decay + cmd.ay * step.weightPositive,
    vz: state.vz * step.decay + cmd.az * step.weightPositive,
  };
}

/** Integrate a whole dt series (a frame log) with the same command each frame. */
export function integrateSeries(state: MotionState, dtSeries: readonly number[], cmd: ThrustCommand): MotionState {
  let current = state;
  for (let i = 0; i < dtSeries.length; i++) current = integrateMotion(current, dtSeries[i]!, cmd);
  return current;
}

/** Split a duration into a uniform dt series of a given frame count. */
export function uniformSeries(duration: number, frames: number): number[] {
  if (!Number.isFinite(duration) || duration < 0) throw new Error('uniformSeries: duration must be finite and >= 0');
  if (!Number.isInteger(frames) || frames < 1) throw new Error('uniformSeries: frames must be a positive integer');
  const out: number[] = [];
  for (let i = 0; i < frames; i++) out.push(duration / frames);
  return out;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Closed-form slot pose for a follower ship. Time is absolute, so two callers
 * sampling the same t get the same answer no matter how they stepped there.
 */
export function slotPosition(formationIndex: number, slotIndex: number, tSeconds: number): Vec3 {
  if (!Number.isInteger(slotIndex) || slotIndex < 0) throw new Error('slotPosition: slotIndex must be a non-negative integer');
  if (!Number.isFinite(tSeconds)) throw new Error('slotPosition: t must be finite');
  const id = formationByIndex(formationIndex).id;
  const slot = slotIndex;
  const phase = slot * 0.7;

  if (id === 'delta') {
    const side = slot % 2 === 0 ? -1 : 1;
    const row = Math.floor(slot / 2) + 1;
    return {
      x: side * (row * 36 + Math.sin(tSeconds * 0.5 + phase) * 8),
      y: ((slot % 3) - 1) * 12 + Math.sin(tSeconds * 0.7 + phase) * 6,
      z: -row * 44 + Math.cos(tSeconds * 0.4 + phase) * 10,
    };
  }
  if (id === 'echelon') {
    const span = slot < 6 ? slot - 6 : slot - 5;
    return {
      x: span * 48 + Math.sin(tSeconds * 0.6 + phase) * 10,
      y: Math.sin(slot * 0.5 + tSeconds) * 16,
      z: -Math.abs(span) * 22 + Math.cos(tSeconds * 0.5 + phase) * 8,
    };
  }
  if (id === 'ring') {
    const outer = slot >= 7;
    const angle = outer
      ? ((slot - 7) / 6) * Math.PI * 2 + tSeconds * 0.18
      : (slot / 7) * Math.PI * 2 + tSeconds * 0.24;
    const radius = outer ? 240 : 160;
    const yOff = outer ? 16 : -12;
    const zBase = outer ? -105 : -35;
    return {
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * (radius * 0.45) + yOff,
      z: zBase + Math.sin(angle * 2) * 12,
    };
  }
  if (id === 'needle') {
    return {
      x: Math.sin(tSeconds * 1.2 + slot * 0.3) * 8,
      y: Math.cos(tSeconds * 0.9 + slot * 0.3) * 6,
      z: -(slot + 1) * 60,
    };
  }
  const span = slot < 6 ? slot - 6 : slot - 5;
  const curve = Math.abs(span) * 0.12;
  return {
    x: span * 56,
    y: Math.sin(tSeconds * 1.6 + Math.abs(span) * 0.4) * 24 - curve * 18,
    z: -curve * 32 + Math.cos(tSeconds * 1.2 + phase) * 10,
  };
}

/** Deterministic digest of every follower slot at time t (used by tests). */
export function formationDigest(formationIndex: number, tSeconds: number, slotCount: number): string {
  const poses: Vec3[] = [];
  for (let i = 0; i < slotCount; i++) poses.push(slotPosition(formationIndex, i, tSeconds));
  return JSON.stringify(poses);
}
