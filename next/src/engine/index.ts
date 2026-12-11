// Public surface of the M1 engine base. Everything is a named export so a future app bundle can
// tree-shake; nothing here touches the DOM at import time except the context guard's patch,
// which only runs when EngineRenderer boots.

export { EngineRenderer, EngineWebGLError } from './renderer';
export type {
  ContextState,
  EngineRendererOptions,
  FrameSample,
  RendererCapabilities,
} from './renderer';
export { BloomPipeline, DEFAULT_BLOOM_OPTIONS } from './bloom';
export type { BloomOptions, BloomPassStats } from './bloom';
export { ContextGuard, SingleContextError } from './context-guard';
export type { ContextCreation, GuardState } from './context-guard';
export { EngineLoop } from './loop';
export type { LoopDriver, LoopOptions, LoopStats } from './loop';
export { EnginePools, Pool, PoolExhaustedError, PoolOwnershipError, poolChurn } from './pools';
export type { EnginePoolOptions, PoolStats, PoolsSnapshot } from './pools';
export { CameraRig } from './camera';
export type { CameraRigOptions, CameraShakeInput } from './camera';
export { Feel, FEEL_TIERS } from './feel';
export type { FeelOptions, FeelTier, FeelTierConfig, ShakeSample } from './feel';
export { clamp, clamp01, dampFactor, dampNumber, dampVec3, EPSILON, lerp, sineNoise, TAU, wrapAngle } from './mathx';
