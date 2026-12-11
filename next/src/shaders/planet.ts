/**
 * planet.ts — 70 生态域扭曲行星。
 *
 * 蓝本：starfield.html
 *   - PLANET_VERT / PLANET_FRAG  L37741-L37916（sf-gpu-v3-native-engine，已上线）
 *   - 默认色板 / 太阳方向         L38493-L38498（Default pelagic ocean）+ L38720 sunDir
 *   - 类型重音色 T_ACCENT         L38511-L38519
 *
 * 覆盖的 5 个专题效果（全部来自 Build 212 第二波 A2 的实战返工）：
 *   - 海拔分段凹凸   L37821-L37826：低地 0.075 / 山脊 0.40，代替旧版全陆地 0.24 一刀切
 *   - 海岸焦散       L37858-L37861：水陆交界一圈的泡沫 + sin 波焦散
 *   - 云影           L37837-L37838 / L37906：云层沿太阳反方向平移采样，压暗受光面
 *   - 冰裂           L37874-L37878：冰壳细裂纹 + 受光面次表面散射
 *   - 夜面城网       L37894-L37898：fract 网格街道 + 灯团 hub + 网脉 web
 *
 * 生态域组合：uStyle 0..6 是 7 类星球（0 海洋 / 1 熔岩 / 2 森林 / 3 城市 / 4 冰原 /
 * 5 沙漠 / 6 气态），uStyle > 6.5 走恒星分支；uManif 0..7 再叠 9 种奇观特征，
 * 7 类 × 10 = 70 组（即 L37905 审计注释里的 "51/70 组"）。
 *
 * GLSL ES 1.00 合规修正：蓝本中 12 处抖序 smoothstep(e0>e1) 已改写为
 * 1.0 - smoothstep(升序)，语义按 GLSL 规范补齐（原写法属于未定义行为）。
 */
import { NOISE_GLSL, glsl, stage, type ShaderProgram, type UniformScalar } from './common.ts';

/** 顶点：把对象空间位置/法线与模型矩阵三轴都传下去（域扭曲梯度需要旋转坐标系）。 */
export const PLANET_VERTEX_BODY = `varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vRot0;
varying vec3 vRot1;
varying vec3 vRot2;
void main() {
  vObjPos = normalize(position);
  vRot0 = normalize(modelMatrix[0].xyz);
  vRot1 = normalize(modelMatrix[1].xyz);
  vRot2 = normalize(modelMatrix[2].xyz);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/**
 * 片元：单次求值的高程场 + 有限差分梯度（不用 dFdx，移动端稳）。
 * surfaceField 先做 domain warp 再叠 fbm6 大陆 + ridged4 山脊；气态行星走条带 + 大红斑。
 */
export const PLANET_FRAGMENT_BODY = `varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vRot0;
varying vec3 vRot1;
varying vec3 vRot2;
uniform float uTime;
uniform float uSeed;
uniform float uStyle;
uniform float uManif;
uniform float uSeaLevel;
uniform float uCloudCov;
uniform float uFade;
uniform vec3 uSunDir;
uniform vec3 uColDeep;
uniform vec3 uColShallow;
uniform vec3 uColLow;
uniform vec3 uColHigh;
uniform vec3 uColAtmo;
uniform vec3 uColNight;
float surfaceField(vec3 p, vec3 sOff, float style) {
  if (style > 5.5 && style < 6.5) {
    float turb = fbm6(p * 3.4 + sOff);
    float bands = sin(p.y * 20.0 + turb * 5.6) * 0.5 + 0.5;
    float eye = 1.0 - smoothstep(0.04, 0.24, length(p.xz - vec2(0.55, 0.25)) + abs(p.y + 0.20) * 1.45);
    return mix(bands * 0.72 + turb * 0.28, 0.96, eye);
  }
  vec3 warp = vec3(
    fbm4(p * 2.15 + sOff),
    fbm4(p * 2.15 + sOff + vec3(5.2, 1.3, 2.8)),
    fbm4(p * 2.15 + sOff + vec3(9.1, 4.7, 6.4))
  ) - 0.5;
  vec3 wp = p * 2.75 + warp * 0.68 + sOff;
  float cont = fbm6(wp);
  float ridge = ridged4(wp * 2.35 + 3.7);
  return cont * 0.74 + ridge * 0.32;
}
void main() {
  vec3 p = normalize(vObjPos);
  vec3 sOff = vec3(uSeed * 13.7, uSeed * 29.3, uSeed * 43.1);
  float h = surfaceField(p, sOff, uStyle);
  float eps = 0.0055;
  float hx = surfaceField(normalize(p + vec3(eps, 0.0, 0.0)), sOff, uStyle);
  float hy = surfaceField(normalize(p + vec3(0.0, eps, 0.0)), sOff, uStyle);
  float hz = surfaceField(normalize(p + vec3(0.0, 0.0, eps)), sOff, uStyle);
  vec3 gradObj = vec3(hx - h, hy - h, hz - h) / eps;
  vec3 gradW = vRot0 * gradObj.x + vRot1 * gradObj.y + vRot2 * gradObj.z;
  vec3 Nw = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  if (uStyle > 6.5) {
    float gran = fbm6(p * 9.0 + vec3(uTime * 0.06, -uTime * 0.04, uSeed));
    float limbDark = pow(max(0.04, dot(Nw, V)), 0.42);
    vec3 starCol = mix(uColDeep, uColHigh, smoothstep(0.28, 0.78, gran)) * (1.55 + gran * 0.95) * limbDark;
    gl_FragColor = vec4(starCol, uFade);
    return;
  }
  bool isGas = (uStyle > 5.5 && uStyle < 6.5);
  bool isOcean = (!isGas) && (h < uSeaLevel);
  // 海拔分段凹凸：低地柔和、山脊陡峭，地形才有层次。
  float elevN = clamp((h - uSeaLevel) / max(0.08, 1.0 - uSeaLevel), 0.0, 1.0);
  float bumpStrength = isGas ? 0.035 : (isOcean ? 0.014 : mix(0.075, 0.40, smoothstep(0.05, 0.88, elevN)));
  vec3 gradTan = gradW - Nw * dot(gradW, Nw);
  vec3 N = normalize(Nw - gradTan * bumpStrength);
  float NdotL = dot(N, L);
  float rawSun = dot(Nw, L);
  float day = smoothstep(-0.14, 0.22, NdotL);
  float twilight = exp(-pow((rawSun + 0.02) * 5.5, 2.0));
  float lat = abs(p.y);
  vec3 sunObj = normalize(vec3(dot(L, vRot0), dot(L, vRot1), dot(L, vRot2)));
  float cloudSwirl = fbm4(p * 3.6 + vec3(uTime * 0.012, 0.0, -uTime * 0.008) + sOff * 0.5);
  vec3 cp = p * 4.5 + vec3(cloudSwirl * 1.15 - uTime * 0.015, cloudSwirl * 0.45, uTime * 0.009);
  float cVal = fbm6(cp);
  float clouds = (uCloudCov > 0.01) ? smoothstep(0.54 - uCloudCov * 0.24, 0.80, cVal) * uCloudCov : 0.0;
  vec3 cpShadow = (p + sunObj * 0.022) * 4.5 + vec3(cloudSwirl * 1.15 - uTime * 0.015, cloudSwirl * 0.45, uTime * 0.009);
  float shadowCloud = (uCloudCov > 0.01) ? smoothstep(0.54 - uCloudCov * 0.24, 0.80, fbm4(cpShadow)) * uCloudCov : 0.0;
  vec3 albedo;
  float specMask = 0.08;
  float shininess = 28.0;
  vec3 emissive = vec3(0.0);
  if (isGas) {
    float fine = fbm6(p * 11.0 + vec3(h * 2.8, 0.0, uSeed * 4.0));
    albedo = mix(uColDeep, uColShallow, smoothstep(0.20, 0.58, h));
    albedo = mix(albedo, uColLow, smoothstep(0.52, 0.86, fine));
    albedo = mix(albedo, uColHigh, smoothstep(0.84, 0.98, h));
    specMask = 0.16; shininess = 24.0;
    if (lat > 0.76) {
      float aur = smoothstep(0.76, 0.92, lat) * (1.0 - smoothstep(0.86, 0.98, lat)) * (0.55 + 0.45 * sin(p.x * 16.0 + uTime * 1.6));
      emissive += uColAtmo * aur * 0.85;
    }
  } else if (isOcean) {
    float depthT = clamp((uSeaLevel - h) / max(0.06, uSeaLevel), 0.0, 1.0);
    float shelf = 1.0 - smoothstep(0.0, 0.22, depthT);
    albedo = mix(uColShallow, uColDeep, smoothstep(0.0, 0.72, depthT));
    albedo = mix(albedo, uColAtmo * 0.95, shelf * 0.42);
    // 海岸线泡沫 + 浅滩焦散：只在水陆交界一圈起作用。
    float shore = 1.0 - smoothstep(0.0, 0.075, abs(h - uSeaLevel - 0.004));
    float causticWave = sin(h * 210.0 - uTime * 1.6 + p.y * 9.0) * 0.5 + 0.5;
    albedo += uColShallow * shore * (0.42 + 0.58 * causticWave) * 0.55;
    specMask = 1.35; shininess = 190.0;
  } else {
    float elev = clamp((h - uSeaLevel) / max(0.08, 1.0 - uSeaLevel), 0.0, 1.0);
    float beach = (1.0 - smoothstep(0.0, 0.07, elev)) * step(0.05, uSeaLevel);
    albedo = mix(uColLow, uColHigh, smoothstep(0.14, 0.78, elev));
    albedo = mix(albedo, vec3(0.84, 0.78, 0.64), beach * 0.65);
    if (uStyle < 0.5 || (uStyle > 1.5 && uStyle < 4.5)) {
      float snow = smoothstep(0.76, 0.92, lat + elev * 0.42 - fbm4(p * 10.0) * 0.10);
      albedo = mix(albedo, vec3(0.94, 0.97, 1.0), snow * 0.86);
    }
    specMask = (uStyle > 3.5 && uStyle < 4.5) ? 0.88 : 0.14;
    shininess = (uStyle > 3.5 && uStyle < 4.5) ? 96.0 : 22.0;
    // 冰原冰裂：蓝色细裂纹沿冰壳蔓延，受光面更明显（次表面散射近似）。
    if (uStyle > 3.5 && uStyle < 4.5) {
      float iceCrack = 1.0 - smoothstep(0.008, 0.055, abs(fbm4(p * 9.5 + sOff * 1.7) - 0.50));
      emissive += vec3(0.30, 0.62, 1.00) * iceCrack * (0.05 + 0.95 * smoothstep(0.15, 0.85, NdotL)) * 0.55;
    }
  }
  if ((uStyle > 0.5 && uStyle < 1.5) || abs(uManif - 7.0) < 0.4) {
    float crack = 1.0 - smoothstep(0.004, 0.052, abs(fbm6(p * 6.5 + sOff * 1.4) - 0.50));
    emissive += vec3(2.4, 0.58, 0.08) * crack * (0.78 + 0.22 * sin(uTime * 2.4 + h * 15.0)) * (0.12 + 0.88 * day);
  }
  if (abs(uManif - 2.0) < 0.4 || abs(uManif - 3.0) < 0.4) {
    float vein = 1.0 - smoothstep(0.003, 0.038, abs(fbm4(p * 8.2 + sOff) - 0.49));
    emissive += uColNight * vein * 1.25;
  }
  if (!isGas && ((uStyle > 2.5 && uStyle < 3.5) || abs(uManif - 4.0) < 0.4 || abs(uManif - 5.0) < 0.4)) {
    float nightMask = 1.0 - smoothstep(-0.26, 0.10, rawSun);
    if (nightMask > 0.01) {
      float hub = smoothstep(0.56, 0.78, fbm4(p * 11.5 + sOff));
      float web = 1.0 - smoothstep(0.002, 0.024, abs(fbm4(p * 26.0 + sOff * 2.0) - 0.50));
      float coastal = 1.0 - smoothstep(0.02, 0.45, abs(h - uSeaLevel));
      // 夜面从随机散点升级为街道网格：fract 网格 + 灯团 + 网脉三层。
      vec2 cityUv = abs(fract(p.xz * 11.0 + vec2(uSeed * 0.37)) - 0.5);
      float gridStreets = smoothstep(0.44, 0.50, max(cityUv.x, cityUv.y));
      emissive += uColNight * (hub * 0.9 + web * 1.35 + gridStreets * 1.05) * (0.38 + 0.62 * coastal) * nightMask * (1.0 - clouds * 0.72) * (isOcean ? 0.25 : 1.0);
    }
  }
  vec3 H = normalize(L + V);
  float NdotH = max(0.0, dot(N, H));
  float spec = pow(NdotH, shininess) * specMask * smoothstep(-0.04, 0.25, NdotL) * (1.0 - clouds * 0.82);
  float broadSheen = isOcean ? pow(NdotH, 18.0) * 0.28 * smoothstep(0.0, 0.3, NdotL) : 0.0;
  vec3 sunTint = mix(vec3(1.0, 0.97, 0.92), vec3(1.0, 0.54, 0.26), twilight * 0.65);
  vec3 lit = albedo * (vec3(0.009, 0.013, 0.022) * ((uStyle > 3.5 && uStyle < 4.5) ? 0.25 : 1.0) + sunTint * day * 1.18 * (1.0 - shadowCloud * 0.52));
  lit += sunTint * (spec * 1.45 + broadSheen);
  vec3 cloudColor = mix(vec3(0.95, 0.98, 1.0), vec3(1.0, 0.62, 0.38), twilight * 0.72);
  float cloudLit = smoothstep(-0.18, 0.28, rawSun) * 1.12 + 0.02;
  lit = mix(lit, cloudColor * cloudLit, clouds * 0.88);
  float fresnel = pow(1.0 - max(0.0, dot(Nw, V)), 3.6);
  vec3 atmoRim = mix(uColAtmo, vec3(1.0, 0.58, 0.32), twilight * 0.55) * fresnel * (((uStyle > 3.5 && uStyle < 5.5) ? 0.045 : 0.16) + 0.92 * smoothstep(-0.28, 0.55, rawSun));
  vec3 finalCol = lit + emissive + atmoRim;
  gl_FragColor = vec4(max(finalCol, vec3(0.0)), uFade);
}`;

/** 7 类星球重音色（L38511-L38519 T_ACCENT），用于把奇观色板按类型调制 30%。 */
export const PLANET_TYPE_ACCENTS: readonly (readonly [number, number, number])[] = [
  [0.10, 0.36, 0.62], // 0 ocean   深海蓝
  [0.52, 0.16, 0.08], // 1 lava    熔岩红
  [0.14, 0.42, 0.22], // 2 forest  翠绿
  [0.18, 0.22, 0.30], // 3 city    赛博冷灰
  [0.56, 0.72, 0.88], // 4 ice     冰蓝
  [0.62, 0.46, 0.26], // 5 desert  沙黄
  [0.70, 0.54, 0.32], // 6 gas     气态棕
];

/** 默认 uniform = 主文件 Default pelagic ocean / Miller world（L38493-L38498）。 */
export const PLANET_DEFAULT_UNIFORMS: Readonly<Record<string, UniformScalar>> = {
  uTime: 0,
  uSeed: 0.42,
  uStyle: 0.0,
  uManif: 0.0,
  uSeaLevel: 0.68,
  uCloudCov: 0.54,
  uFade: 1.0,
  uSunDir: [0.74, 0.34, 0.58], // L38720 Engine.sunDir 归一化前原值
  uColDeep: [0.02, 0.12, 0.30],
  uColShallow: [0.06, 0.48, 0.66],
  uColLow: [0.16, 0.42, 0.24],
  uColHigh: [0.52, 0.50, 0.42],
  uColAtmo: [0.32, 0.72, 1.00],
  uColNight: [0.98, 0.78, 0.36],
};

const stages = stage(PLANET_VERTEX_BODY, glsl(NOISE_GLSL, PLANET_FRAGMENT_BODY));

export const PLANET_PROGRAM: ShaderProgram = {
  name: 'planet',
  vertex: stages.vertex,
  fragment: stages.fragment,
  uniforms: PLANET_DEFAULT_UNIFORMS,
  notes: '70 生态域行星：uStyle 选 7 类、uManif 叠奇观；默认 Miller 海洋世界。',
};
