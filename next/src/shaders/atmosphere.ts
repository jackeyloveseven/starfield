/**
 * atmosphere.ts — 瑞利 + 米氏大气壳。
 *
 * 蓝本：starfield.html L37947-L37978（`ATMO_VERT` / `ATMO_FRAG`，BackSide 球壳）。
 * 默认 uniform 取自 L38908-L38921（aMat.uniforms）。
 *
 * 做法：BackSide 球壳上算反射率近似而不是体积积分 ——
 *   limb  = 视线掠过壳层的厚度项（`exp(-max(0, viewBack - 0.38) * 5.6)` 做外缘软化，
 *           所以没有硬气泡边；这是 L37958 注释 "zero hard outer bubble edge" 的由来）
 *   sunSide = 瑞利型太阳侧散射（黄昏时分被 sunset 项染成橙）
 *   mie    = pow(max(0, dot(-V, L)), 6) 之前向散射尖峰
 * 加法混合、depthWrite=false，由 `alpha` 同时驱动颜色与不透明度，避免亮壳压住行星。
 *
 * GLSL ES 1.00：smoothstep 均升序，无 dFdx/dFdy，无 #version。
 */
import { stage, type ShaderProgram, type UniformScalar } from './common.ts';

export const ATMO_VERTEX_BODY = `varying vec3 vWorldNormal;
varying vec3 vWorldPos;
void main() {
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const ATMO_FRAGMENT_BODY = `varying vec3 vWorldNormal;
varying vec3 vWorldPos;
uniform vec3 uSunDir;
uniform vec3 uColAtmo;
uniform float uIntensity;
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  float viewBack = clamp(dot(-N, V), 0.0, 1.0);
  float limb = smoothstep(0.0, 0.42, viewBack) * exp(-max(0.0, viewBack - 0.38) * 5.6);
  float sunDot = dot(N, L);
  float sunSide = 0.10 + 0.90 * smoothstep(-0.36, 0.68, sunDot);
  float sunset = exp(-pow((sunDot + 0.05) * 4.2, 2.0));
  float mie = pow(max(0.0, dot(-V, L)), 6.0) * 0.45;
  vec3 col = mix(uColAtmo, vec3(1.0, 0.60, 0.34), sunset * 0.48);
  float alpha = limb * (sunSide + mie) * uIntensity;
  gl_FragColor = vec4(col * alpha * 1.45, clamp(alpha, 0.0, 1.0));
}`;

export const ATMO_DEFAULT_UNIFORMS: Readonly<Record<string, UniformScalar>> = {
  uSunDir: [0.74, 0.34, 0.58],      // L38720 Engine.sunDir
  uColAtmo: [0.32, 0.72, 1.00],     // L38918
  uIntensity: 0.95,                 // L38919
};

const stages = stage(ATMO_VERTEX_BODY, ATMO_FRAGMENT_BODY);

export const ATMO_PROGRAM: ShaderProgram = {
  name: 'atmosphere',
  vertex: stages.vertex,
  fragment: stages.fragment,
  uniforms: ATMO_DEFAULT_UNIFORMS,
  notes: 'BackSide 瑞利+米氏壳；配合 side=BackSide / AdditiveBlending / depthWrite=false。',
};
