/**
 * blackhole.ts — 真实多普勒 + ISCO 光子环 + 上下透镜弧。
 *
 * 蓝本：starfield.html L38246-L38291（`BH_DISK_FRAG`）+
 *       顶点复用 L37981 `RING_VERT`（几何是 RingGeometry 平面环）。
 * 默认 uniform：吸积盘 L38970-L38978（uLensMode=0）/ 透镜弧 L38988-L38996（uLensMode=1）。
 *
 * 三层结构（L38981-L38984 的实测结论：81° 倾角时三层最完整）：
 *   1) 赤道吸积盘：exp(-t*3.1) 热流 + 38 次 sin 条纹 + alpha 内缘渐隐
 *   2) ISCO 光子环：exp(-((r-1.24)*26)^2) 极细亮环，只在视界内缘
 *   3) 透镜弧（uLensMode=1 独立材质）：被引力抬到视界上下的背面盘薄弧，
 *      用 |sin(ang)| 做上下权重，左右被视界遮住
 *
 * 相对论多普勒（L38262-L38268）：不用局部 x 近似，而是
 *   取盘上切向速度 vel = (-dir.y, dir.x, 0)、视线 toCam = normalize(camera - worldPos)，
 *   mu = dot(vel, toCam)，doppler = clamp(1 + mu*0.85, 0.34, 1.85)，
 *   同时把版色调从暖橙 (1,0.52,0.22) 混到冷蓝 (0.80,0.90,1.0) —— 迎向侧亮且偏蓝白。
 *
 * GLSL ES 1.00 合规修正：`smoothstep(1.0, 0.55, t)` 反序 → `1.0 - smoothstep(0.55, 1.0, t)`。
 */
import { NOISE_GLSL, glsl, stage, type ShaderProgram, type UniformScalar } from './common.ts';

export const BH_DISK_VERTEX_BODY = `varying vec3 vLocalPos;
varying vec3 vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const BH_DISK_FRAGMENT_BODY = `varying vec3 vLocalPos;
varying vec3 vWorldPos;
uniform float uTime;
uniform float uFade;
uniform float uLensMode;   // 0 = 赤道吸积盘, 1 = 上下引力透镜薄弧
void main() {
  float r = length(vLocalPos.xy);
  float t = (r - 1.18) / (4.6 - 1.18);
  if (uLensMode < 0.5) { if (t < 0.0 || t > 1.0) discard; }
  else { if (r < 1.02 || r > 2.35) discard; }
  float ang = atan(vLocalPos.y, vLocalPos.x);
  float swirl = fbm4(vec3(r * 3.2, sin(ang * 3.0 + uTime * 1.3 - r * 3.8), cos(ang * 3.0 + uTime * 1.3 - r * 3.8)));
  float streaks = 0.55 + 0.45 * sin(r * 38.0 - uTime * 3.2 + swirl * 6.5);
  float heat = exp(-t * 3.1) * smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.55, 1.0, t));
  vec3 dir = vec3(cos(ang), sin(ang), 0.0);
  vec3 vel = vec3(-dir.y, dir.x, 0.0);
  vec3 toCam = normalize(cameraPosition - vWorldPos);
  float mu = dot(normalize(vel), toCam);
  float doppler = clamp(1.0 + mu * 0.85, 0.34, 1.85);
  vec3 dopTint = mix(vec3(1.0, 0.52, 0.22), vec3(0.80, 0.90, 1.0), smoothstep(-0.9, 0.9, mu));
  vec3 cHot = vec3(2.8, 2.4, 1.9);
  vec3 cMid = vec3(1.8, 0.78, 0.24);
  vec3 cOut = vec3(0.55, 0.12, 0.03);
  vec3 col = mix(cOut, mix(cMid, cHot, exp(-t * 4.4)), smoothstep(0.0, 0.78, 1.0 - t));
  float photonRing = exp(-pow((r - 1.24) * 26.0, 2.0)) * 2.2;
  col += vec3(0.95, 0.98, 1.00) * photonRing * doppler;
  if (uLensMode > 0.5) {
    float upDown = abs(sin(ang));
    float lensBand = smoothstep(0.32, 0.985, upDown);
    float arcT = exp(-pow((r - 1.62) * 5.0, 2.0));
    float arcAlpha = clamp(lensBand * arcT * uFade * 0.88 * doppler, 0.0, 1.0);
    vec3 arcCol = mix(vec3(0.62, 0.78, 1.00), vec3(0.98, 0.94, 0.88), 0.38);
    gl_FragColor = vec4(arcCol * arcAlpha * 1.20, arcAlpha);
    return;
  }
  float alpha = clamp(heat * (0.52 + 0.52 * streaks) * uFade + photonRing * 0.35, 0.0, 1.0);
  gl_FragColor = vec4(col * dopTint * doppler * alpha * 1.35, alpha);
}`;

export const BH_DISK_DEFAULT_UNIFORMS: Readonly<Record<string, UniformScalar>> = {
  uTime: 0,
  uFade: 1.0,
  uLensMode: 0.0,   // L38977
};

export const BH_LENS_DEFAULT_UNIFORMS: Readonly<Record<string, UniformScalar>> = {
  uTime: 0,
  uFade: 1.0,
  uLensMode: 1.0,   // L38995
};

const stages = stage(BH_DISK_VERTEX_BODY, glsl(NOISE_GLSL, BH_DISK_FRAGMENT_BODY));

export const BH_DISK_PROGRAM: ShaderProgram = {
  name: 'blackhole/disk',
  vertex: stages.vertex,
  fragment: stages.fragment,
  uniforms: BH_DISK_DEFAULT_UNIFORMS,
  notes: '赤道吸积盘：RingGeometry(1.18, 4.6, 128, 3)，rotation.x = PI*0.5 - 0.16。',
};

export const BH_LENS_PROGRAM: ShaderProgram = {
  name: 'blackhole/lens',
  vertex: stages.vertex,
  fragment: stages.fragment,
  uniforms: BH_LENS_DEFAULT_UNIFORMS,
  notes: '引力透镜薄弧：RingGeometry(1.02, 2.35, 128, 2)，uLensMode=1 分支。',
};
