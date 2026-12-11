/**
 * index.ts — 着色器库唯一出口 + 可验证程序清单。
 *
 * 9 个 program 覆盖 7 个模块（blackhole 与 wonders 各自有两个材质变体，
 * 对应主文件里两个独立 ShaderMaterial，需要分别验证链接）。
 *
 * verify_shaders.py 会逐个在真实 WebGL 里 compile + link + validate。
 */
import type { ShaderProgram } from './common.ts';
import { ATMO_PROGRAM } from './atmosphere.ts';
import { BH_DISK_PROGRAM, BH_LENS_PROGRAM } from './blackhole.ts';
import { TRAIL_PROGRAM } from './origami.ts';
import { PLANET_PROGRAM } from './planet.ts';
import { RING_PROGRAM } from './ring.ts';
import { SKY_PROGRAM } from './sky.ts';
import { DYSON_PROGRAM, PULSAR_PROGRAM } from './wonders.ts';

export { NOISE_GLSL, FBM3_GLSL, VERTEX_PREAMBLE, FRAGMENT_PREAMBLE, glsl, stage } from './common.ts';
export type { ShaderProgram, UniformScalar } from './common.ts';

export { SKY_PROGRAM, SKY_REGIONS, SKY_VERTEX_BODY, SKY_FRAGMENT_BODY, skyUniforms, skyRegionById } from './sky.ts';
export type { SkyRegionPreset } from './sky.ts';

export {
  PLANET_PROGRAM, PLANET_VERTEX_BODY, PLANET_FRAGMENT_BODY,
  PLANET_DEFAULT_UNIFORMS, PLANET_TYPE_ACCENTS,
} from './planet.ts';

export { ATMO_PROGRAM, ATMO_VERTEX_BODY, ATMO_FRAGMENT_BODY, ATMO_DEFAULT_UNIFORMS } from './atmosphere.ts';
export { RING_PROGRAM, RING_VERTEX_BODY, RING_FRAGMENT_BODY, RING_DEFAULT_UNIFORMS } from './ring.ts';
export {
  BH_DISK_PROGRAM, BH_LENS_PROGRAM, BH_DISK_VERTEX_BODY, BH_DISK_FRAGMENT_BODY,
  BH_DISK_DEFAULT_UNIFORMS, BH_LENS_DEFAULT_UNIFORMS,
} from './blackhole.ts';
export {
  DYSON_PROGRAM, PULSAR_PROGRAM, DYSON_VERTEX_BODY, DYSON_FRAGMENT_BODY,
  PULSAR_VERTEX_BODY, PULSAR_FRAGMENT_BODY, DYSON_DEFAULT_UNIFORMS, PULSAR_DEFAULT_UNIFORMS,
  DYSON_RING_SPEC, PULSAR_JET_SPEC,
} from './wonders.ts';
export {
  TRAIL_PROGRAM, TRAIL_VERTEX_BODY, TRAIL_FRAGMENT_BODY, TRAIL_DEFAULT_UNIFORMS,
  CRANE_TRIANGLES, CRANE_FACE_COUNT, craneVertices, cranePositions, craneNormals,
  wingTipLocal, TRAIL_POINT_COUNT, trailMaxPoints,
} from './origami.ts';
export type { CraneVec3, CraneVertices } from './origami.ts';

/** 全部可编译程序，顺序即验证表顺序。 */
export const SHADER_PROGRAMS: readonly ShaderProgram[] = [
  SKY_PROGRAM,
  PLANET_PROGRAM,
  ATMO_PROGRAM,
  RING_PROGRAM,
  BH_DISK_PROGRAM,
  BH_LENS_PROGRAM,
  PULSAR_PROGRAM,
  DYSON_PROGRAM,
  TRAIL_PROGRAM,
];
