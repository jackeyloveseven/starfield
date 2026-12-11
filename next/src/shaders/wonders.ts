/**
 * wonders.ts — 脉冲星双极喷流 + 古戴森断环。
 *
 * 蓝本：starfield.html
 *   - DYSON_FRAG        L38026-L38107（1 槽 TorusGeometry(1, 0.020, 8, 150)）
 *   - PULSAR_JET_VERT   L38109-L38123
 *   - PULSAR_JET_FRAG   L38124-L38196（星体 + 6 张喷流叶片合一份 geometry，1 draw）
 *   - 默认 uniform      L39227-L39258（pMat / dMat.uniforms）
 *   - 几何参数          L38582 buildDysonGeometry / L38586-L38588 buildPulsarGeometry
 *
 * 两个奇观共用一套"角向断口"思路：
 *   戴森环用 atan 得到环向角，三段弧 (start, len) 合成 mask，断口处 discard；
 *   内缘按截面角判成供电导管（conduit），叠加沿环向疾驰的 surge 能量脉冲。
 *   喷流叶片用 (aPart, aUV) 把星体与喷流塞进同一个 draw：vPart>0.5 走喷流分支，
 *   横向 axisCore + sheath + 螺旋 helix + 双脉冲 pulse，纵向 tip/root 做收口。
 *
 * GLSL ES 1.00：两段 frag 原先各自内联一份 hash13/noise3/fbm3（L38039-L38060、
 * L38137-L38158），这里统一用 common.ts 的 NOISE_GLSL + FBM3_GLSL，数学一致、无重复定义；
 * smoothstep 均升序，无 dFdx/dFdy，无 #version。
 */
import { FBM3_GLSL, NOISE_GLSL, glsl, stage, type ShaderProgram, type UniformScalar } from './common.ts';

/** 环状奇观共用顶点：把对象空间位置与世界位置都传给片元（本影/导管需要两者）。 */
export const DYSON_VERTEX_BODY = `varying vec3 vLocalPos;
varying vec3 vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const DYSON_FRAGMENT_BODY = `varying vec3 vLocalPos;
varying vec3 vWorldPos;
uniform float uTime;
uniform float uFade;
uniform float uSeed;
uniform vec3 uArcStart;      // 三段弧起始角（弧度）
uniform vec3 uArcLen;        // 三段弧张角（弧度）
uniform vec3 uMetalA;
uniform vec3 uMetalB;
uniform vec3 uPower;
uniform vec3 uLightDir;
vec2 arcBand(float aRad, float sRad, float lRad) {
  float l = max(lRad, 0.02);
  float d = abs(aRad - sRad);
  d = min(d, 6.2831853 - d);
  float mask = 1.0 - smoothstep(l - 0.012, l, d);
  float rim = smoothstep(l - 0.090, l, d);
  return vec2(mask, rim);
}
void main() {
  float rr = length(vLocalPos.xy);
  float ang = atan(vLocalPos.y, vLocalPos.x);
  float aRad = mod(ang + 6.2831853, 6.2831853);
  vec2 b0 = arcBand(aRad, uArcStart.x, uArcLen.x);
  vec2 b1 = arcBand(aRad, uArcStart.y, uArcLen.y);
  vec2 b2 = arcBand(aRad, uArcStart.z, uArcLen.z);
  float mask = max(b0.x, max(b1.x, b2.x));
  float rim = max(b0.y, max(b1.y, b2.y)) * mask;
  if (mask < 0.02) discard;                     // 断口
  // 环管截面角：内缘 = 供电导管，外缘 = 装甲带
  float tubeA = atan(vLocalPos.z, rr - 1.0);
  float c = cos(tubeA);
  float inner = 1.0 - smoothstep(-0.92, -0.10, c);
  vec3 nrm = normalize(vec3(cos(tubeA) * cos(ang), cos(tubeA) * sin(ang), sin(tubeA)));
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float diff = 0.30 + 0.70 * max(0.0, dot(nrm, L));
  float spec = pow(max(0.0, dot(reflect(-L, nrm), V)), 28.0);
  float panels = 0.70 + 0.30 * (0.5 + 0.5 * cos(aRad * 64.0 + uSeed * 6.0));
  float grime = 0.62 + 0.38 * fbm3(vec3(ang * 2.6, tubeA * 1.8, uSeed * 23.0));
  float surgePh = fract(aRad * 2.6 - uTime * 0.28 + uSeed);
  float surge = exp(-surgePh * surgePh * 26.0);
  float conduit = inner * (0.55 + 0.75 * surge);
  vec3 col = mix(uMetalA, uMetalB, grime) * panels * diff;
  col += uMetalB * spec * 1.35;
  col += uPower * conduit * 1.25;
  col += vec3(1.0, 0.80, 0.50) * rim * 1.45;
  float a = clamp((panels * (0.34 + 0.62 * diff) + spec * 0.85
                   + conduit * 0.55 + rim * 0.90) * mask * uFade, 0.0, 1.0);
  if (a < 0.006) discard;
  gl_FragColor = vec4(col * a * 1.15, a);
}`;

export const PULSAR_VERTEX_BODY = `attribute float aPart;          // 0.0 = 中子星本体, 1.0 = 喷流叶片
attribute vec2 aUV;             // x: 横向 -1..1, y: 轴向 0..1
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying float vPart;
varying vec2 vUV;
void main() {
  vLocalPos = position;
  vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vPart = aPart;
  vUV = aUV;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

export const PULSAR_FRAGMENT_BODY = `varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying float vPart;
varying vec2 vUV;
uniform float uTime;
uniform float uFade;
uniform float uSeed;
uniform float uSpinPhase;
uniform vec3 uJetColA;
uniform vec3 uJetColB;
uniform vec3 uCoreCol;
void main() {
  if (vPart > 0.5) {
    // 双极喷流：三张交叉叶片，横向剖面在片内是实心的
    float ax = clamp(vUV.y, 0.0, 1.0);          // 0 = 星面, 1 = 喷流末端
    float vU = vUV.x;                            // -1..1 横向
    float am = abs(vU);
    float axisCore = exp(-vU * vU * 5.2);
    float sheath = 1.0 - smoothstep(0.34, 1.0, am);
    float ang = atan(vU, 0.35);
    vec3 np = vec3(cos(ang) * 2.4, sin(ang) * 2.4, ax * 5.5 - uTime * 1.10 + uSeed * 17.0);
    float fil = fbm3(np);
    float helix = 0.5 + 0.5 * sin(ax * 7.2 - uTime * 3.15 + vU * 2.1 + fil * 6.0);
    float travel = ax * 0.85 - uTime * 0.55 + uSeed;
    float p1 = fract(travel);
    float p2 = fract(travel + 0.5);
    float pulse = exp(-p1 * p1 * 40.0) * 1.30 + exp(-p2 * p2 * 62.0) * 0.55;
    float tip = 1.0 - smoothstep(0.58, 1.0, ax);
    float root = smoothstep(0.0, 0.10, ax);
    float a = (axisCore * 1.20 + sheath * 0.42 * (0.35 + 0.65 * helix))
            * (0.34 + pulse) * tip * root * uFade;
    vec3 col = mix(uJetColA, uJetColB, axisCore * 0.85 + pulse * 0.35);
    a = clamp(a, 0.0, 1.0);
    if (a < 0.004) discard;
    gl_FragColor = vec4(col * a * 1.45, a);
    return;
  }
  // 中子星本体：双磁极热斑 + 赤道带 + 自转亮斑
  vec3 n = normalize(vLocalPos);
  float polar = abs(n.y);
  float cap = smoothstep(0.70, 0.995, polar);
  float band = 1.0 - smoothstep(0.0, 0.58, polar);
  float spot = 0.5 + 0.5 * sin(atan(n.z, n.x + 0.0005) * 2.0 + uSpinPhase);
  vec3 col = uCoreCol * (0.55 + 0.45 * spot) + uJetColB * cap * 1.35;
  float a = clamp((0.62 + cap * 1.10 + band * 0.22 * spot) * uFade, 0.0, 1.0);
  gl_FragColor = vec4(col * a, a);
}`;

/** 戴森环几何规格（L38582）：torus 主半径 1、截面半径 0.020、8x150 段。 */
export const DYSON_RING_SPEC = { majorRadius: 1, tube: 0.020, radialSegments: 8, tubularSegments: 150 } as const;

/** 脉冲星几何规格（L38586-L38588 / L39223）：3 张叶片 × 10 段，喷流半长 26 倍星体半径。 */
export const PULSAR_JET_SPEC = { radialRibbons: 3, axialSegments: 10, jetLength: 26.0, cone: 0.105, coreRadius: 1.0 } as const;

export const DYSON_DEFAULT_UNIFORMS: Readonly<Record<string, UniformScalar>> = {
  uTime: 0,
  uFade: 1.0,
  uSeed: 0.0,
  uArcStart: [0.00, 1.92, 4.10],    // L39252
  uArcLen: [0.93, 1.07, 0.88],      // L39253
  uMetalA: [0.92, 0.72, 0.28],      // L39254
  uMetalB: [0.42, 0.30, 0.12],      // L39255
  uPower: [1.00, 0.72, 0.24],       // L39256
  uLightDir: [0.398, 0.597, 0.696], // L39257 normalize(0.4, 0.6, 0.7)
};

export const PULSAR_DEFAULT_UNIFORMS: Readonly<Record<string, UniformScalar>> = {
  uTime: 0,
  uFade: 1.0,
  uSeed: 0.0,
  uSpinPhase: 0.0,
  uJetColA: [0.30, 0.62, 1.00],     // L39234
  uJetColB: [0.88, 0.96, 1.00],     // L39235
  uCoreCol: [0.72, 0.88, 1.00],     // L39236
};

const dysonStages = stage(DYSON_VERTEX_BODY, glsl(NOISE_GLSL, FBM3_GLSL, DYSON_FRAGMENT_BODY));
const pulsarStages = stage(PULSAR_VERTEX_BODY, glsl(NOISE_GLSL, FBM3_GLSL, PULSAR_FRAGMENT_BODY));

export const DYSON_PROGRAM: ShaderProgram = {
  name: 'wonders/dyson',
  vertex: dysonStages.vertex,
  fragment: dysonStages.fragment,
  uniforms: DYSON_DEFAULT_UNIFORMS,
  notes: '古戴森断环：三段弧 mask + 导管能量脉冲；DoubleSide / AdditiveBlending。',
};

export const PULSAR_PROGRAM: ShaderProgram = {
  name: 'wonders/pulsar',
  vertex: pulsarStages.vertex,
  fragment: pulsarStages.fragment,
  uniforms: PULSAR_DEFAULT_UNIFORMS,
  notes: '脉冲星双极喷流：星体+6 叶片同一 geometry，靠 aPart 分支；每槽 1 draw。',
};
