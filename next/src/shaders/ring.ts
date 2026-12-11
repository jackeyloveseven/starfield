/**
 * ring.ts — 行星本影 3D 星环。
 *
 * 蓝本：starfield.html L37981-L38019（`RING_VERT` / `RING_FRAG`）。
 * 默认 uniform 取自 L38926-L38941（rMat.uniforms，uPlanetRadius=1000）。
 *
 * 本影（umbra）不是贴图，而是逐像素算的：
 *   把环上一点相对行星中心的向量 `rel` 投到太阳方向 L 上，得到沿光方向的投影 proj
 *   与垂直距离 perp；只有 proj < 0（点位于行星背光侧）且 perp 落在行星半径附近，
 *   才被判进本影。smoothstep(r*0.90, r*1.05, perp) 给 10% 半影过渡，避免硬边。
 * 环带细节：92 次 sin 主带 + 230 次 cos 细纹 + 卡西尼缝 / 恩克缝两条高斯缺口。
 *
 * GLSL ES 1.00 合规修正：原 `smoothstep(1.0, 0.86, t)` 反序，已改为
 * `1.0 - smoothstep(0.86, 1.0, t)`（原写法属规范外未定义行为）。
 */
import { stage, type ShaderProgram, type UniformScalar } from './common.ts';

export const RING_VERTEX_BODY = `varying vec3 vLocalPos;
varying vec3 vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const RING_FRAGMENT_BODY = `varying vec3 vLocalPos;
varying vec3 vWorldPos;
uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform vec3 uSunDir;
uniform vec3 uRingColA;
uniform vec3 uRingColB;
uniform float uFade;
void main() {
  float r = length(vLocalPos.xy);
  float t = clamp((r - 1.26) / (2.38 - 1.26), 0.0, 1.0);
  float bands = 0.55 + 0.45 * sin(t * 92.0 + sin(t * 23.0) * 2.2);
  float fine = 0.78 + 0.22 * cos(t * 230.0);
  float cassini = 1.0 - 0.88 * exp(-pow((t - 0.57) / 0.032, 2.0));
  float encke = 1.0 - 0.62 * exp(-pow((t - 0.83) / 0.014, 2.0));
  float edge = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.86, 1.0, t));
  vec3 rel = vWorldPos - uPlanetCenter;
  vec3 L = normalize(uSunDir);
  float proj = dot(rel, L);
  float perp = length(rel - L * proj);
  float shadow = (proj < 0.0) ? smoothstep(uPlanetRadius * 0.90, uPlanetRadius * 1.05, perp) : 1.0;
  vec3 col = mix(uRingColA, uRingColB, bands) * fine * (0.14 + 0.96 * shadow);
  float alpha = edge * cassini * encke * (0.26 + 0.56 * bands) * uFade;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
}`;

export const RING_DEFAULT_UNIFORMS: Readonly<Record<string, UniformScalar>> = {
  uPlanetCenter: [0, 0, 0],
  uPlanetRadius: 1000,              // L38935
  uSunDir: [0.74, 0.34, 0.58],      // L38720
  uRingColA: [0.86, 0.80, 0.68],    // L38937
  uRingColB: [0.46, 0.52, 0.60],    // L38938
  uFade: 1.0,
};

const stages = stage(RING_VERTEX_BODY, RING_FRAGMENT_BODY);

export const RING_PROGRAM: ShaderProgram = {
  name: 'ring',
  vertex: stages.vertex,
  fragment: stages.fragment,
  uniforms: RING_DEFAULT_UNIFORMS,
  notes: 'DoubleSide / AdditiveBlending / depthWrite=false；本影靠 proj+perp 逐像素判。',
};
