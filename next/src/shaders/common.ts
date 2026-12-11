/**
 * common.ts — Starfield 独立着色器库的公共 GLSL 块与类型。
 *
 * 蓝本来源（均取自 starfield.html，已实战验证）：
 *   - `NOISE_GLSL`      L37634-L37671  sf-gpu-v3-native-engine 内联常量
 *   - 顶点/片元前导      等价于 three.js ShaderMaterial 自动注入的前缀
 *
 * GLSL ES 1.00 约定（全库统一，见 .agents/skills/shader-programming/SKILL.md）：
 *   - 每个 stage 只出现一次 precision 声明；片元统一 precision highp float。
 *   - 不使用 dFdx/dFdy/fwidth、不使用 #version 300 es / in / out / texture()。
 *   - smoothstep 两端恒为升序；原本反序的写法改为 1.0 - smoothstep(lo, hi, x)。
 *
 * 本文件不含任何 GPU 逻辑，只放可复用字符串与类型，保持高内聚。
 */

/**
 * 顶点阶段前导：与 three.js ShaderMaterial 注入的顶点前缀等价。
 * 单独在真实 WebGL 里编译（verify_shaders.py）时由本库补齐；
 * 在 three.js 里使用时不要重复声明，three 会自己注入同样的符号。
 */
export const VERTEX_PREAMBLE = [
  'precision highp float;',
  'attribute vec3 position;',
  'attribute vec3 normal;',
  'attribute vec2 uv;',
  'uniform mat4 modelMatrix;',
  'uniform mat4 modelViewMatrix;',
  'uniform mat4 projectionMatrix;',
  'uniform mat4 viewMatrix;',
  'uniform mat3 normalMatrix;',
  'uniform vec3 cameraPosition;',
].join('\n');

/** 片元阶段前导：一次 precision + three.js 会注入的 cameraPosition。 */
export const FRAGMENT_PREAMBLE = [
  'precision highp float;',
  'uniform vec3 cameraPosition;',
].join('\n');

/**
 * 共享噪声：hash13 / noise3 / fbm6 / fbm4 / ridged4。
 * fbm6 用固定旋转矩阵 mat3 打散轴向，避免体素感；ridged4 供山脊地形。
 */
export const NOISE_GLSL = `float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm6(vec3 p) {
  float v = 0.0; float a = 0.5;
  mat3 rot = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
  for (int i = 0; i < 6; i++) { v += a * noise3(p); p = rot * p * 2.03 + 11.7; a *= 0.5; }
  return v;
}
float fbm4(vec3 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise3(p); p = p * 2.05 + 7.3; a *= 0.5; }
  return v;
}
float ridged4(vec3 p) {
  float v = 0.0; float a = 0.5; float w = 1.0;
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(noise3(p) * 2.0 - 1.0);
    n = n * n * w; w = clamp(n * 1.8, 0.0, 1.0);
    v += n * a; p = p * 2.12 + 5.1; a *= 0.5;
  }
  return v;
}`;

/**
 * fbm3：3 个八度版本，供脉冲星喷流 / 戴森环使用。
 * 蓝本 L38055-L38060 / L38153-L38158（原实现各自内联一份，这里只留一份）。
 */
export const FBM3_GLSL = `float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise3(p); p = p * 2.11 + 5.7; a *= 0.5; }
  return v;
}`;

/** uniform 取值：标量或向量，交给调用方包成 THREE 的 { value }。 */
export type UniformScalar = number | readonly number[];

/** 一段可编译的 shader 程序（vertex+fragment 均已带前导，可直接交给 three.js ShaderMaterial）。 */
export interface ShaderProgram {
  readonly name: string;
  readonly vertex: string;
  readonly fragment: string;
  readonly uniforms: Readonly<Record<string, UniformScalar>>;
  readonly notes: string;
}

/** 拼接 GLSL 片段，过滤空串，避免出现连续空行。 */
export function glsl(...chunks: string[]): string {
  return chunks.filter((c) => c.length > 0).join('\n');
}

/** 给顶点/片元体补上与 three.js 一致的前导。 */
export function stage(vertexBody: string, fragmentBody: string): { vertex: string; fragment: string } {
  return {
    vertex: glsl(VERTEX_PREAMBLE, vertexBody),
    fragment: glsl(FRAGMENT_PREAMBLE, fragmentBody),
  };
}
