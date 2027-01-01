
/* ============================================================================
 * StarfieldGPURendererV3 — Full-Screen Native 2K GPU Raycast-Grade Engine
 * + Multi-Pass HDR Bloom + Shared GLSL Card Planet Shader Bridge
 * ============================================================================ */
(function () {
  'use strict';
  if (typeof THREE === 'undefined' || window.StarfieldGPURendererV3) return;

  // Disable old offscreen CPU-Simplex sprite engine immediately so flight uses strictly ONE WebGL context
  if (window.LivingPlanetEngine) {
    window.LivingPlanetEngine.enabled = false;
  }

  var NOISE_GLSL = [
    'float hash13(vec3 p3) {',
    '  p3 = fract(p3 * 0.1031);',
    '  p3 += dot(p3, p3.zyx + 31.32);',
    '  return fract((p3.x + p3.y) * p3.z);',
    '}',
    'float noise3(vec3 x) {',
    '  vec3 i = floor(x);',
    '  vec3 f = fract(x);',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  return mix(',
    '    mix(mix(hash13(i + vec3(0.0,0.0,0.0)), hash13(i + vec3(1.0,0.0,0.0)), f.x),',
    '        mix(hash13(i + vec3(0.0,1.0,0.0)), hash13(i + vec3(1.0,1.0,0.0)), f.x), f.y),',
    '    mix(mix(hash13(i + vec3(0.0,0.0,1.0)), hash13(i + vec3(1.0,0.0,1.0)), f.x),',
    '        mix(hash13(i + vec3(0.0,1.0,1.0)), hash13(i + vec3(1.0,1.0,1.0)), f.x), f.y),',
    '    f.z);',
    '}',
    'float fbm6(vec3 p) {',
    '  float v = 0.0; float a = 0.5;',
    '  mat3 rot = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);',
    '  for (int i = 0; i < 6; i++) { v += a * noise3(p); p = rot * p * 2.03 + 11.7; a *= 0.5; }',
    '  return v;',
    '}',
    'float fbm4(vec3 p) {',
    '  float v = 0.0; float a = 0.5;',
    '  for (int i = 0; i < 4; i++) { v += a * noise3(p); p = p * 2.05 + 7.3; a *= 0.5; }',
    '  return v;',
    '}',
    'float fbm3(vec3 p) {',
    '  float v = 0.0; float a = 0.5;',
    '  for (int i = 0; i < 3; i++) { v += a * noise3(p); p = p * 2.07 + 7.3; a *= 0.5; }',
    '  return v;',
    '}',
    'float ridged2(vec3 p) {',
    '  float v = 0.0; float a = 0.5; float w = 1.0;',
    '  for (int i = 0; i < 2; i++) {',
    '    float n = 1.0 - abs(noise3(p) * 2.0 - 1.0);',
    '    n = n * n * w; w = clamp(n * 1.8, 0.0, 1.0);',
    '    v += n * a; p = p * 2.15 + 5.1; a *= 0.5;',
    '  }',
    '  return v;',
    '}',
    'float fbm2(vec3 p) {',
    '  return 0.5 * noise3(p) + 0.25 * noise3(p * 2.09 + 7.3);',
    '}',
    'float ridged3(vec3 p) {',
    '  float v = 0.0; float a = 0.5; float w = 1.0;',
    '  for (int i = 0; i < 3; i++) {',
    '    float n = 1.0 - abs(noise3(p) * 2.0 - 1.0);',
    '    n = n * n * w; w = clamp(n * 1.8, 0.0, 1.0);',
    '    v += n * a; p = p * 2.13 + 5.1; a *= 0.5;',
    '  }',
    '  return v;',
    '}',
    'float ridged4(vec3 p) {',
    '  float v = 0.0; float a = 0.5; float w = 1.0;',
    '  for (int i = 0; i < 4; i++) {',
    '    float n = 1.0 - abs(noise3(p) * 2.0 - 1.0);',
    '    n = n * n * w; w = clamp(n * 1.8, 0.0, 1.0);',
    '    v += n * a; p = p * 2.12 + 5.1; a *= 0.5;',
    '  }',
    '  return v;',
    '}'
  ].join('\n');

  var SKY_VERT = [
    'varying vec3 vDir;',
    'void main() {',
    '  vDir = normalize(position);',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}'
  ].join('\n');

  var SKY_FRAG = [
    NOISE_GLSL,
    'varying vec3 vDir;',
    'uniform float uTime;',
    'uniform vec3 uSkyTint;',
    'uniform vec3 uNebulaA;',
    'uniform vec3 uNebulaB;',
    // Build 215 W13: 三个结构参数 uniform 化，让五大星域除了颜色之外
    // 连银河带宽度、噪声尺度与尘埃密度都不同 —— 否则五张天空只是同一张图换了色调。
    'uniform float uBandW;',
    'uniform float uNoiseScale;',
    'uniform float uDustK;',
    // Build 215 W13：区域专属亮度。星系核应当亮、事件视界应当暗，
    // 但两套 palette 都偏深紫，只靠结构参数无法把它们拉开。
    'uniform float uSkyBright;',
    'void main() {',
    '  vec3 d = normalize(vDir);',
    '  vec3 gal = normalize(vec3(d.x * 0.86 - d.y * 0.50, d.x * 0.50 + d.y * 0.86, d.z));',
    '  float band = exp(-abs(gal.y) * uBandW);',
    '  float n1 = fbm4(gal * uNoiseScale + vec3(0.0, 0.0, uTime * 0.002));',
    '  float n2 = fbm4(gal * (uNoiseScale * 2.3) - vec3(2.1, 1.4, 0.0));',
    '  float dust = smoothstep(0.40, 0.72, fbm4(gal * 9.5 + 3.1));',
    '  vec3 skyLin = uSkyTint * uSkyTint;',
    '  vec3 nebALin = uNebulaA * uNebulaA;',
    '  vec3 nebBLin = uNebulaB * uNebulaB;',
    '  vec3 col = skyLin * 0.16 + vec3(0.0020, 0.0034, 0.0066);',
    '  col += nebALin * band * (0.24 + n1 * 0.50) * 0.52;',
    '  col += nebBLin * pow(max(band, 0.0001), 1.55) * smoothstep(0.28, 0.78, n2) * 0.42;',
    '  col *= (1.0 - dust * band * uDustK * 0.78);',
    '  gl_FragColor = vec4(max(col * uSkyBright, vec3(0.0)), 1.0);',
    '}'
  ].join('\n');

  var STAR_VERT = [
    'attribute float aSize;',
    'attribute vec3 aColor;',
    'attribute float aPhase;',
    'uniform float uTime;',
    'uniform float uWarp;',
    'uniform float uDpr;',
    'uniform float uFocalScale;',
    'uniform vec3 uCamPos;',
    'uniform float uBox;',
    'varying vec3 vColor;',
    'varying float vTwinkle;',
    'varying float vBright;',
    'void main() {',
    '  vec3 rel = mod(position - uCamPos + uBox * 0.5, uBox) - uBox * 0.5;',
    '  vec3 wp = uCamPos + rel;',
    '  vec4 mv = modelViewMatrix * vec4(wp, 1.0);',
    '  float dist = max(120.0, -mv.z);',
    '  float wNorm = 1.0 - exp(-max(0.0, uWarp) * 0.16);',
    '  vColor = aColor * (1.22 + wNorm * 0.55);',
    '  vTwinkle = 0.74 + 0.26 * sin(uTime * (1.5 + fract(aPhase) * 2.8) + aPhase * 19.0);',
    '  vBright = smoothstep(2.0, 3.8, aSize);',
    '  float pt = aSize * uDpr * uFocalScale * (1620.0 / dist) * (1.0 + wNorm * 0.32);',
    '  gl_PointSize = clamp(pt, 1.15, 10.5 * uDpr);',
    '  gl_Position = projectionMatrix * mv;',
    '}'
  ].join('\n');

  var STAR_FRAG = [
    'varying vec3 vColor;',
    'varying float vTwinkle;',
    'varying float vBright;',
    'void main() {',
    '  vec2 uv = gl_PointCoord - 0.5;',
    '  float r = length(uv) * 2.0;',
    '  if (r > 1.0) discard;',
    '  float core = exp(-r * r * 6.8);',
    '  float halo = pow(max(0.0, 1.0 - r), 2.3) * 0.46;',
    '  float spikeX = exp(-abs(uv.y) * 24.0) * exp(-abs(uv.x) * 4.5);',
    '  float spikeY = exp(-abs(uv.x) * 24.0) * exp(-abs(uv.y) * 4.5);',
    '  float spike = (spikeX + spikeY) * 0.42 * vBright;',
    '  float b = (core * 1.50 + halo + spike) * vTwinkle;',
    '  gl_FragColor = vec4(vColor * b, clamp(b, 0.0, 1.0));',
    '}'
  ].join('\n');

  // Round 1: Pre-allocated zero-GC 3D radial warp speed-lines (clip-space AA ribbon quads, 1 draw)
  var WARP_STREAK_VERT = [
    'attribute float aEnd;',
    'attribute float aSide;',
    'attribute float aSeed;',
    'attribute vec3 aColor;',
    'uniform vec3 uCamPos;',
    'uniform vec3 uForward;',
    'uniform float uBox;',
    'uniform float uWarpFx;',
    'uniform float uSlingFx;',
    'uniform float uTime;',
    'uniform float uDpr;',
    'uniform vec2 uRes;',
    'uniform vec2 uInvRes;',
    'varying float vEnd;',
    'varying float vSide;',
    'varying float vAlpha;',
    'varying vec3 vColor;',
    'void main() {',
    '  vec3 boxCenter = uCamPos + uForward * (uBox * 0.38);',
    '  vec3 rel = mod(position - boxCenter + uBox * 0.5, uBox) - uBox * 0.5;',
    '  vec3 fromCam = (boxCenter + rel) - uCamPos;',
    '  float fwdDot = dot(fromCam, uForward);',
    '  vec3 perp = fromCam - uForward * fwdDot;',
    '  float rho = length(perp);',
    '  vec3 perpDir = (rho > 0.001) ? (perp / rho) : vec3(1.0, 0.0, 0.0);',
    '  float minClear = mix(220.0, 340.0, uWarpFx);',
    '  if (rho < minClear) {',
    '    fromCam += perpDir * (minClear - rho);',
    '    rho = minClear;',
    '  }',
    '  float baseLen = 135.0 + 185.0 * aSeed;',
    '  float warpCurve = uWarpFx * (0.42 + 0.58 * uWarpFx);',
    '  float warpLen = (2100.0 + 3400.0 * aSeed) * warpCurve;',
    '  float streakLen = baseLen + warpLen * (1.0 + uSlingFx * 0.52);',
    '  vec3 wHead = uCamPos + fromCam;',
    '  vec3 wTail = wHead + uForward * streakLen;',
    '  vec4 mvHead = modelViewMatrix * vec4(wHead, 1.0);',
    '  vec4 mvTail = modelViewMatrix * vec4(wTail, 1.0);',
    '  if (mvHead.z > -65.0 || mvTail.z > -65.0) {',
    '    vEnd = 1.0; vSide = 0.0; vAlpha = 0.0; vColor = vec3(0.0);',
    '    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
    '    return;',
    '  }',
    '  vec4 clipHead = projectionMatrix * mvHead;',
    '  vec4 clipTail = projectionMatrix * mvTail;',
    '  vec2 ndcHead = clipHead.xy / max(0.001, clipHead.w);',
    '  vec2 ndcTail = clipTail.xy / max(0.001, clipTail.w);',
    '  vec2 segPx = (ndcHead - ndcTail) * (uRes * 0.5);',
    '  float segLen = length(segPx);',
    '  vec2 dirPx = (segLen > 0.5) ? (segPx / segLen) : vec2(0.0, 1.0);',
    '  vec2 sidePx = vec2(-dirPx.y, dirPx.x);',
    '  vec4 clipPos = mix(clipHead, clipTail, aEnd);',
    '  float pxW = mix(0.68 + aSeed * 0.36, 1.48 + aSeed * 0.84, uWarpFx) * uDpr * mix(1.0, 0.14, aEnd);',
    '  clipPos.xy += (sidePx * aSide * pxW * (2.0 * uInvRes)) * clipPos.w;',
    '  float maxAxis = max(abs(rel.x), max(abs(rel.y), abs(rel.z)));',
    '  float boxFade = 1.0 - smoothstep(uBox * 0.33, uBox * 0.49, maxAxis);',
    '  float nearFade = smoothstep(75.0, 520.0, -mvHead.z);',
    '  float centerMask = smoothstep(minClear, minClear + 820.0, rho);',
    '  float pulse = 0.78 + 0.22 * sin(uTime * (2.8 + aSeed * 5.2) + aSeed * 37.0);',
    '  float visAlpha = mix(0.26, 0.96, uWarpFx) * boxFade * nearFade * (0.36 + 0.64 * centerMask) * pulse;',
    '  vec3 slingTint = mix(vec3(0.32, 0.84, 1.00), vec3(1.00, 0.74, 0.26), step(0.48, aSeed));',
    '  vColor = mix(aColor, slingTint, clamp(uSlingFx * 0.85, 0.0, 0.85)) * (0.95 + uWarpFx * 0.42 + uSlingFx * 0.32);',
    '  vEnd = aEnd;',
    '  vSide = aSide;',
    '  vAlpha = visAlpha;',
    '  gl_Position = clipPos;',
    '}'
  ].join('\n');

  var WARP_STREAK_FRAG = [
    'varying float vEnd;',
    'varying float vSide;',
    'varying float vAlpha;',
    'varying vec3 vColor;',
    'void main() {',
    '  if (vAlpha < 0.004) discard;',
    '  float across = abs(vSide);',
    '  float core = exp(-across * across * 9.5);',
    '  float edge = 1.0 - smoothstep(0.24, 1.0, across);',
    '  float headPin = exp(-vEnd * vEnd * 88.0);',
    '  float tailFade = exp(-vEnd * 2.35) * (1.0 - smoothstep(0.66, 1.0, vEnd));',
    '  float a = vAlpha * (core * 0.88 + edge * 0.22) * (tailFade * 0.94 + headPin * 0.55);',
    '  if (a < 0.004) discard;',
    '  vec3 col = mix(vColor * (0.72 + 0.48 * core), vec3(1.0, 0.99, 0.96) * 1.45, headPin * (0.45 + 0.38 * core));',
    '  gl_FragColor = vec4(col * a, clamp(a, 0.0, 1.0));',
    '}'
  ].join('\n');

  var PLANET_VERT = [
    'varying vec3 vObjPos;',
    'varying vec3 vWorldNormal;',
    'varying vec3 vWorldPos;',
    'varying vec3 vRot0;',
    'varying vec3 vRot1;',
    'varying vec3 vRot2;',
    'void main() {',
    '  vObjPos = normalize(position);',
    '  vRot0 = normalize(modelMatrix[0].xyz);',
    '  vRot1 = normalize(modelMatrix[1].xyz);',
    '  vRot2 = normalize(modelMatrix[2].xyz);',
    '  vWorldNormal = normalize(mat3(modelMatrix) * normal);',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  vWorldPos = wp.xyz;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');

  var PLANET_FRAG = [
    NOISE_GLSL,
    'varying vec3 vObjPos;',
    'varying vec3 vWorldNormal;',
    'varying vec3 vWorldPos;',
    'varying vec3 vRot0;',
    'varying vec3 vRot1;',
    'varying vec3 vRot2;',
    'uniform float uTime;',
    'uniform float uSeed;',
    'uniform float uStyle;',
    'uniform float uManif;',
    'uniform float uSeaLevel;',
    'uniform float uCloudCov;',
    'uniform float uFade;',
    'uniform float uGeoScale;',
    'uniform float uHueShift;',
    'uniform float uHasRing;',
    'uniform float uScreenPx;',
    'uniform vec3 uSunDir;',
    'uniform vec3 uColDeep;',
    'uniform vec3 uColShallow;',
    'uniform vec3 uColLow;',
    'uniform vec3 uColHigh;',
    'uniform vec3 uColAtmo;',
    'uniform vec3 uColNight;',
    'uniform vec3 uColCloud;',
    'vec3 hueRotate(vec3 c, float a) {',
    '  const vec3 k = vec3(0.57735027);',
    '  float ca = cos(a);',
    '  return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);',
    '}',
    'float surfaceField(vec3 p, vec3 sOff, float style, float gs) {',
    '  float res = 0.0;',
    '  if (style > 5.5 && style < 6.5) {',
    '    float turb = fbm4(p * (3.2 * gs) + sOff);',
    '    float bands = sin(p.y * (18.0 * gs) + turb * 5.8) * 0.5 + 0.5;',
    '    float eyeLon = sin(uSeed * 7.3) * 0.65;',
    '    float eyeLat = cos(uSeed * 5.1) * 0.28;',
    '    float eye = (1.0 - smoothstep(0.04, 0.25, length(p.xz - vec2(0.55, eyeLon)) + abs(p.y - eyeLat) * 1.45));',
    '    res = mix(bands * 0.74 + turb * 0.26, 0.97, eye);',
    '  } else if (style > 4.5 && style < 5.5) {',
    '    float duneFlow = fbm3(p * (2.6 * gs) + sOff);',
    '    float dunes = sin((p.x * 0.82 + p.z * 0.57) * (15.0 * gs) + duneFlow * 4.2) * 0.5 + 0.5;',
    '    float basin = fbm4(p * (1.9 * gs) + sOff * 0.7);',
    '    res = clamp(basin * 0.58 + dunes * 0.42, 0.0, 1.0);',
    '  } else if (style > 3.5 && style < 4.5) {',
    '    float iceSheet = fbm4(p * (2.1 * gs) + sOff);',
    '    float fracture = 1.0 - ridged3(p * (3.4 * gs) + sOff * 1.3);',
    '    res = clamp(iceSheet * 0.68 + fracture * 0.34, 0.0, 1.0);',
    '  } else if (style > 0.5 && style < 1.5) {',
    '    float plates = fbm4(p * (1.85 * gs) + sOff);',
    '    float rifts = ridged3(p * (3.2 * gs) + sOff * 1.4);',
    '    res = clamp(plates * 0.62 + rifts * 0.42, 0.0, 1.0);',
    '  } else if (style > 2.5 && style < 3.5) {',
    '    float block = fbm4(p * (2.4 * gs) + sOff);',
    '    float terrace = floor(block * 6.0) / 6.0;',
    '    float ridgeC = ridged3(p * (3.6 * gs) + sOff);',
    '    res = clamp(mix(block, terrace, 0.35) * 0.72 + ridgeC * 0.30, 0.0, 1.0);',
    '  } else {',
    '    float wx = fbm3(p * (2.15 * gs) + sOff) - 0.5;',
    '    float wy = fbm3(p * (2.15 * gs) + sOff + vec3(5.2, 1.3, 2.8)) - 0.5;',
    '    vec3 wp = p * (2.65 * gs) + vec3(wx, wy, -wx * 0.7) * 0.72 + sOff;',
    '    float cont = fbm4(wp);',
    '    float ridge = ridged3(wp * 2.35 + 3.7);',
    '    res = cont * 0.74 + ridge * 0.32;',
    '  }',
    '  return res;',
    '}',
    'float bumpField(vec3 p, vec3 sOff, float style, float gs) {',
    '  if (style > 3.5 && style < 4.5) return fbm3(p * (2.4 * gs) + sOff) * 0.72 + (1.0 - ridged2(p * (3.4 * gs) + sOff * 1.3)) * 0.28;',
    '  if (style > 0.5 && style < 1.5) return fbm3(p * (2.0 * gs) + sOff) * 0.62 + ridged2(p * (3.2 * gs) + sOff * 1.4) * 0.38;',
    '  return fbm3(p * (2.8 * gs) + sOff) * 0.72 + ridged2(p * (4.6 * gs) + sOff) * 0.28;',
    '}',
    'void main() {',
    '  vec3 p = normalize(vObjPos);',
    '  vec3 sOff = vec3(uSeed * 13.7, uSeed * 29.3, uSeed * 43.1);',
    '  float gs = max(0.55, uGeoScale);',
    '  float pxRad = max(uScreenPx, 10.0);',
    '  float lodDetail = smoothstep(16.0, 110.0, pxRad);',
    '  float closeLod = smoothstep(110.0, 340.0, pxRad);',
    '  float h = surfaceField(p, sOff, uStyle, gs);',
    '  float eps = clamp(0.95 / pxRad, 0.0038, 0.028);',
    '  vec3 upRef = (abs(p.y) < 0.92) ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);',
    '  vec3 tU = normalize(cross(upRef, p));',
    '  vec3 tV = cross(p, tU);',
    '  vec3 Nw = normalize(vWorldNormal);',
    '  vec3 V = normalize(cameraPosition - vWorldPos);',
    '  vec3 L = normalize(uSunDir);',
    '  if (uStyle > 6.5) {',
    '    float gran = fbm4(p * 9.0 + vec3(uTime * 0.06, -uTime * 0.04, uSeed));',
    '    float limbDark = pow(max(0.04, dot(Nw, V)), 0.42);',
    '    vec3 starCol = mix(uColDeep, uColHigh, smoothstep(0.28, 0.78, gran)) * (1.55 + gran * 0.95) * limbDark;',
    '    gl_FragColor = vec4(starCol, uFade);',
    '    return;',
    '  }',
    '  bool isGas = (uStyle > 5.5 && uStyle < 6.5);',
    '  bool isOcean = (!isGas) && (h < uSeaLevel);',
    '  vec3 gradObj = vec3(0.0);',
    '  if (!isGas && !isOcean) {',
    '    float hb = bumpField(p, sOff, uStyle, gs);',
    '    float hu = bumpField(normalize(p + tU * eps), sOff, uStyle, gs);',
    '    float hv = bumpField(normalize(p + tV * eps), sOff, uStyle, gs);',
    '    gradObj = tU * ((hu - hb) / eps) + tV * ((hv - hb) / eps);',
    '  }',
    '  vec3 gradW = vRot0 * gradObj.x + vRot1 * gradObj.y + vRot2 * gradObj.z;',
    '  // Build 212 第二波 A2 + Build 227: 按海拔与屏幕像素尺度自适应凹凸，消除中远景颗粒混叠',
    '  float elevN = clamp((h - uSeaLevel) / max(0.08, 1.0 - uSeaLevel), 0.0, 1.0);',
    '  float bumpStrength = (isGas ? 0.030 : (isOcean ? 0.012 : mix(0.065, 0.34, smoothstep(0.06, 0.88, elevN)))) * mix(0.24, 0.85, lodDetail);',
    '  vec3 gradTan = gradW - Nw * dot(gradW, Nw);',
    '  vec3 N = normalize(Nw - gradTan * bumpStrength);',
    '  float NdotL = dot(N, L);',
    '  float rawSun = dot(Nw, L);',
    '  float day = smoothstep(-0.14, 0.22, NdotL);',
    '  float twilight = exp(-pow((rawSun + 0.02) * 5.5, 2.0));',
    '  float lat = abs(p.y);',
    '  vec3 sunObj = normalize(vec3(dot(L, vRot0), dot(L, vRot1), dot(L, vRot2)));',
    '  float cloudSwirl = fbm4(p * 3.6 + vec3(uTime * 0.012, 0.0, -uTime * 0.008) + sOff * 0.5);',
    '  vec3 cp = p * 4.5 + vec3(cloudSwirl * 1.15 - uTime * 0.015, cloudSwirl * 0.45, uTime * 0.009);',
    '  float cVal = fbm4(cp);',
    '  float clouds = (uCloudCov > 0.01) ? smoothstep(0.54 - uCloudCov * 0.24, 0.80, cVal) * uCloudCov : 0.0;',
    '  vec3 cpShadow = (p + sunObj * 0.022) * 4.5 + vec3(cloudSwirl * 1.15 - uTime * 0.015, cloudSwirl * 0.45, uTime * 0.009);',
    '  float shadowCloud = (uCloudCov > 0.01) ? smoothstep(0.54 - uCloudCov * 0.24, 0.80, fbm4(cpShadow)) * uCloudCov : 0.0;',
    '  vec3 albedo;',
    '  float specMask = 0.08;',
    '  float shininess = 28.0;',
    '  vec3 emissive = vec3(0.0);',
    '  if (isGas) {',
    '    float fine = fbm4(p * 11.0 + vec3(h * 2.8, 0.0, uSeed * 4.0));',
    '    albedo = mix(uColDeep, uColShallow, smoothstep(0.20, 0.58, h));',
    '    albedo = mix(albedo, uColLow, smoothstep(0.52, 0.86, fine));',
    '    albedo = mix(albedo, uColHigh, smoothstep(0.84, 0.98, h));',
    '    specMask = 0.16; shininess = 24.0;',
    '    if (lat > 0.76) {',
    '      float aur = smoothstep(0.76, 0.92, lat) * (1.0 - smoothstep(0.86, 0.98, lat)) * (0.55 + 0.45 * sin(p.x * 16.0 + uTime * 1.6));',
    '      emissive += uColAtmo * aur * 0.85;',
    '    }',
    '  } else if (isOcean) {',
    '    float depthT = clamp((uSeaLevel - h) / max(0.06, uSeaLevel), 0.0, 1.0);',
    '    float shelf = (1.0 - smoothstep(0.0, 0.22, depthT));',
    '    albedo = mix(uColShallow, uColDeep, smoothstep(0.0, 0.72, depthT));',
    '    albedo = mix(albedo, uColAtmo * 0.95, shelf * 0.42);',
    '    // Build 212 A2: 海岸线泡沫 + 浅滩焦散（v3 验证过的效果，只在水陆交界一圈起作用）',
    '    float shore = (1.0 - smoothstep(0.0, 0.075, abs(h - uSeaLevel - 0.004)));',
    '    float causticWave = sin(h * 210.0 - uTime * 1.6 + p.y * 9.0) * 0.5 + 0.5;',
    '    albedo += uColShallow * shore * (0.42 + 0.58 * causticWave) * 0.55 * mix(0.45, 1.0, lodDetail);',
    '    specMask = 1.35; shininess = 190.0;',
    '  } else {',
    '    float elev = clamp((h - uSeaLevel) / max(0.08, 1.0 - uSeaLevel), 0.0, 1.0);',
    '    float beach = (1.0 - smoothstep(0.0, 0.07, elev)) * step(0.05, uSeaLevel);',
    '    albedo = mix(uColLow, uColHigh, smoothstep(0.14, 0.78, elev));',
    '    albedo = mix(albedo, vec3(0.84, 0.78, 0.64), beach * 0.65);',
    '    if (closeLod > 0.01) {',
    '      float micro = fbm3(p * (18.0 * gs) + sOff * 2.1) - 0.5;',
    '      albedo = clamp(albedo * (1.0 + micro * 0.28 * closeLod), 0.0, 1.0);',
    '    }',
    '    if (uStyle < 0.5 || (uStyle > 1.5 && uStyle < 4.5)) {',
    '      float snow = smoothstep(0.76, 0.92, lat + elev * 0.42 - fbm4(p * 10.0) * 0.10);',
    '      albedo = mix(albedo, vec3(0.94, 0.97, 1.0), snow * 0.86);',
    '    }',
    '    specMask = (uStyle > 3.5 && uStyle < 4.5) ? 0.88 : 0.14;',
    '    shininess = (uStyle > 3.5 && uStyle < 4.5) ? 96.0 : 22.0;',
    '    // Build 212 A2: 冰原冰裂 —— 蓝色细裂纹沿冰壳蔓延，受光面更明显（次表面散射近似）',
    '    if (uStyle > 3.5 && uStyle < 4.5) {',
    '      float iceCrack = (1.0 - smoothstep(0.008, 0.055, abs(fbm4(p * 9.5 + sOff * 1.7) - 0.50)));',
    '      emissive += vec3(0.30, 0.62, 1.00) * iceCrack * (0.05 + 0.95 * smoothstep(0.15, 0.85, NdotL)) * 0.55;',
    '    }',
    '  }',
    '  if (uStyle > 0.5 && uStyle < 1.5 || abs(uManif - 7.0) < 0.4) {',
    '    float crack = (1.0 - smoothstep(0.004, 0.052, abs(fbm4(p * 6.5 + sOff * 1.4) - 0.50)));',
    '    if (abs(uManif - 7.0) < 0.4) {',
    '      float chasm = (1.0 - smoothstep(0.0, 0.095, abs(fbm4(p * 3.8 + sOff * 0.9) - 0.48)));',
    '      float rimBurn = smoothstep(0.15, 0.65, chasm) * (1.0 - smoothstep(0.65, 0.95, chasm));',
    '      albedo = mix(albedo, vec3(0.04, 0.03, 0.03), rimBurn * 0.85);',
    '      float pulse = 0.76 + 0.24 * sin(uTime * 2.6 + h * 14.0);',
    '      emissive += vec3(3.0, 0.88, 0.18) * (chasm * 1.15 + crack * 0.65) * pulse;',
    '    } else {',
    '      emissive += vec3(2.4, 0.58, 0.08) * crack * (0.78 + 0.22 * sin(uTime * 2.4 + h * 15.0)) * (0.12 + 0.88 * day);',
    '    }',
    '  }',
    '  if (abs(uManif - 2.0) < 0.4 || abs(uManif - 3.0) < 0.4) {',
    '    float vW = mix(0.032, 0.012, closeLod);',
    '    float vein = (1.0 - smoothstep(0.002, vW, abs(fbm4(p * 8.2 + sOff) - 0.49)));',
    '    if (closeLod > 0.01) {',
    '      float fineVein = (1.0 - smoothstep(0.001, 0.010, abs(fbm3(p * 19.0 + sOff * 1.6) - 0.50)));',
    '      vein = max(vein, fineVein * 0.55 * closeLod);',
    '    }',
    '    emissive += uColNight * vein * mix(1.15, 0.85, closeLod);',
    '  }',
    '  if (!isGas && (uStyle > 2.5 && uStyle < 3.5 || abs(uManif - 4.0) < 0.4 || abs(uManif - 5.0) < 0.4)) {',
    '    float nightMask = (1.0 - smoothstep(-0.26, 0.10, rawSun));',
    '    if (nightMask > 0.01) {',
    '      float hub = smoothstep(0.56, 0.78, fbm4(p * 11.5 + sOff));',
    '      float web = (1.0 - smoothstep(0.002, 0.024, abs(fbm4(p * 26.0 + sOff * 2.0) - 0.50)));',
    '      float coastal = (1.0 - smoothstep(0.02, 0.45, abs(h - uSeaLevel)));',
    '      // Build 212 A2: 夜面从"随机散点"升级为有街道网格的城市干道（v3 同款 fract 网格）',
    '      vec2 cityUv = abs(fract(p.xz * 11.0 + vec2(uSeed * 0.37)) - 0.5);',
    '      float gridStreets = smoothstep(0.44, 0.50, max(cityUv.x, cityUv.y));',
    '      emissive += uColNight * (hub * 0.9 + web * 1.35 + gridStreets * 1.05 * mix(0.35, 1.0, lodDetail)) * (0.38 + 0.62 * coastal) * nightMask * (1.0 - clouds * 0.72) * (isOcean ? 0.25 : 1.0);',
    '    }',
    '  }',
    '  vec3 H = normalize(L + V);',
    '  float NdotH = max(0.0, dot(N, H));',
    '  float spec = pow(max(NdotH, 0.0001), shininess) * specMask * smoothstep(-0.04, 0.25, NdotL) * (1.0 - clouds * 0.82);',
    '  float broadSheen = isOcean ? pow(max(NdotH, 0.0001), 18.0) * 0.28 * smoothstep(0.0, 0.3, NdotL) : 0.0;',
    '  vec3 sunTint = mix(vec3(1.0, 0.97, 0.92), vec3(1.0, 0.54, 0.26), twilight * 0.65);',
    '  albedo = max(hueRotate(albedo, uHueShift), vec3(0.0));',
    '  // Build 213 W1-c + Build 218 + Build 221 + Build 223: NASA 卡西尼星环投影 + 写实深空对比度',
    '  float ringShadow = 1.0;',
    '  if (uHasRing > 0.5) {',
    '    vec3 rN = vec3(0.0, 0.94, 0.34);',
    '    float sDot = dot(sunObj, rN);',
    '    float pDot = dot(p, rN);',
    '    if (abs(sDot) > 0.02 && (pDot * sDot) < 0.0) {',
    '      float tHit = -pDot / sDot;',
    '      if (tHit > 0.0) {',
    '        vec3 hitP = p + sunObj * tHit;',
    '        float rHit = length(hitP);',
    '        if (rHit > 1.26 && rHit < 2.38) {',
    '          float rt = clamp((rHit - 1.26) / (2.38 - 1.26), 0.0, 1.0);',
    '          float rCass = 1.0 - 0.85 * exp(-pow((rt - 0.57) / 0.04, 2.0));',
    '          float rBands = 0.52 + 0.48 * sin(rt * 78.0);',
    '          float rEdge = smoothstep(0.0, 0.08, rt) * (1.0 - smoothstep(0.84, 1.0, rt));',
    '          ringShadow = 1.0 - clamp(rEdge * rCass * rBands * 0.78, 0.0, 0.80);',
    '        }',
    '      }',
    '    }',
    '  }',
    '  vec3 atmoBase = max(hueRotate(uColAtmo, uHueShift * 0.65), vec3(0.0));',
    '  vec3 ambNight = (vec3(0.015, 0.022, 0.038) + atmoBase * 0.022) * ((uStyle > 3.5 && uStyle < 4.5) ? 0.50 : 1.0);',
    '  vec3 lit = albedo * (ambNight + sunTint * day * 1.26 * ringShadow * (1.0 - shadowCloud * 0.48));',
    '  lit += sunTint * (spec * 1.56 + broadSheen) * ringShadow;',
    '  vec3 cloudColor = mix(uColCloud, vec3(1.0, 0.62, 0.36), twilight * 0.76);',
    '  float cloudLit = smoothstep(-0.18, 0.28, rawSun) * 1.15 + 0.045;',
    '  lit = mix(lit, cloudColor * cloudLit, clouds * 0.86);',
    '  float fresnel = pow(max(1.0 - max(0.0, dot(Nw, V)), 0.0001), 3.0);',
    '  float nightRim = (uStyle > 3.5 && uStyle < 5.5) ? 0.14 : 0.28;',
    '  vec3 atmoRim = mix(atmoBase, vec3(1.0, 0.58, 0.30), twilight * 0.64) * fresnel * (nightRim + 1.10 * smoothstep(-0.32, 0.55, rawSun));',
    '  vec3 finalCol = lit + emissive + atmoRim;',
    '  gl_FragColor = vec4(max(finalCol, vec3(0.0)), uFade);',
    '}'
  ].join('\n');

  // Build 227/231: Mobile fast shader variant (skips shadow-cloud pass & lightens cloud swirl)
  var PLANET_FRAG_MOB = NOISE_GLSL + PLANET_FRAG.slice(NOISE_GLSL.length)
    .replace('float cloudSwirl = fbm4(p * 3.6', 'float cloudSwirl = fbm2(p * 3.6')
    .replace('float shadowCloud = (uCloudCov > 0.01) ? smoothstep(0.54 - uCloudCov * 0.24, 0.80, fbm4(cpShadow)) * uCloudCov : 0.0;', 'float shadowCloud = clouds * 0.55;');

  // Build 212 第二波 A3: 翼尖柔光光带着色器（替代原来单薄的 LineBasicMaterial 折线）
  var TRAIL_VERT = [
    'attribute float aAge;',
    'uniform float uSize, uScale, uWarp;',
    'varying float vAge;',
    'void main() {',
    '  vAge = aAge;',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * mv;',
    '  float stretch = 1.0 + uWarp * 1.30;',
    '  float ps = uSize * stretch * (1.0 - aAge * 0.72) * uScale / max(6.0, -mv.z);',
    '  gl_PointSize = clamp(ps, 1.0, 42.0);',
    '}'
  ].join('\n');

  var TRAIL_FRAG = [
    'uniform vec3 uColor;',
    'uniform float uOpacity;',
    'varying float vAge;',
    'void main() {',
    '  vec2 p = gl_PointCoord - vec2(0.5);',
    '  float d = length(p);',
    '  if (d > 0.5) discard;',
    '  float a = (1.0 - smoothstep(0.02, 0.5, d)) * (1.0 - vAge * 0.88) * uOpacity;',
    '  if (a < 0.004) discard;',
    '  float core = exp(-d * d * 24.0) * 0.55;',
    '  gl_FragColor = vec4(uColor * (a + core * a), clamp(a, 0.0, 1.0));',
    '}'
  ].join('\n');

  var ATMO_VERT = [
    'varying vec3 vWorldNormal;',
    'varying vec3 vWorldPos;',
    'void main() {',
    '  vWorldNormal = normalize(mat3(modelMatrix) * normal);',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  vWorldPos = wp.xyz;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');

  // Fixed BackSide Rayleigh + Mie Scattering Atmosphere (zero hard outer bubble edge!)
  var ATMO_FRAG = [
    'varying vec3 vWorldNormal;',
    'varying vec3 vWorldPos;',
    'uniform vec3 uSunDir;',
    'uniform vec3 uColAtmo;',
    'uniform float uIntensity;',
    'void main() {',
    '  vec3 N = normalize(vWorldNormal);',
    '  vec3 V = normalize(cameraPosition - vWorldPos);',
    '  vec3 L = normalize(uSunDir);',
    '  float viewBack = clamp(dot(-N, V), 0.0, 1.0);',
    '  float limb = smoothstep(0.0, 0.42, viewBack) * exp(-max(0.0, viewBack - 0.38) * 5.6);',
    '  float sunDot = dot(N, L);',
    '  float sunSide = 0.17 + 0.83 * smoothstep(-0.42, 0.66, sunDot);',
    '  float sunset = exp(-pow((sunDot + 0.05) * 4.0, 2.0));',
    '  float mie = pow(max(0.0001, dot(-V, L)), 5.0) * 0.56;',
    '  vec3 col = mix(uColAtmo, vec3(1.0, 0.60, 0.32), sunset * 0.54);',
    '  float alpha = limb * (sunSide + mie) * uIntensity;',
    '  gl_FragColor = vec4(col * alpha * 1.62, clamp(alpha, 0.0, 1.0));',
    '}'
  ].join('\n');

  var RING_VERT = [
    'varying vec3 vLocalPos;',
    'varying vec3 vWorldPos;',
    'void main() {',
    '  vLocalPos = position;',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  vWorldPos = wp.xyz;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');

  var RING_FRAG = [
    'varying vec3 vLocalPos;',
    'varying vec3 vWorldPos;',
    'uniform vec3 uPlanetCenter;',
    'uniform float uPlanetRadius;',
    'uniform vec2 uRingBounds;',
    'uniform vec3 uSunDir;',
    'uniform vec3 uRingColA;',
    'uniform vec3 uRingColB;',
    'uniform float uFade;',
    'void main() {',
    '  float r = length(vLocalPos.xy);',
    '  float t = clamp((r - uRingBounds.x) / max(0.01, uRingBounds.y - uRingBounds.x), 0.0, 1.0);',
    '  float bands = 0.55 + 0.45 * sin(t * 92.0 + sin(t * 23.0) * 2.2);',
    '  float fine = 0.78 + 0.22 * cos(t * 230.0);',
    '  float cassini = 1.0 - 0.88 * exp(-pow((t - 0.57) / 0.032, 2.0));',
    '  float encke = 1.0 - 0.62 * exp(-pow((t - 0.83) / 0.014, 2.0));',
    '  float edge = smoothstep(0.0, 0.09, t) * (1.0 - smoothstep(0.80, 1.0, t));',
    '  vec3 rel = vWorldPos - uPlanetCenter;',
    '  vec3 L = normalize(uSunDir);',
    '  float proj = dot(rel, L);',
    '  float perp = length(rel - L * proj);',
    '  float shadow = (proj < 0.0) ? smoothstep(uPlanetRadius * 0.90, uPlanetRadius * 1.05, perp) : 1.0;',
    '  vec3 col = mix(uRingColA, uRingColB, bands) * fine * (0.16 + 0.96 * shadow);',
    '  float alpha = edge * cassini * encke * (0.26 + 0.56 * bands) * uFade;',
    '  if (alpha < 0.01) discard;',
    '  gl_FragColor = vec4(col, alpha);',
    '}'
  ].join('\n');


  // ===== Build 214 W10-B: 冰晶流星雨（单 Points，1 draw）=====

  // ===== Build 214 W10-A: 脉冲星双极喷流（星体+6叶片合一份 geometry，1 draw）=====
  // ===== Build 214 W10-C: 古戴森断环（1 槽 torus，断口角向 discard）=====
  var DYSON_FRAG = [
    'varying vec3 vLocalPos;',
    'varying vec3 vWorldPos;',
    'uniform float uTime;',
    'uniform float uFade;',
    'uniform float uSeed;',
    'uniform vec3 uArcStart;      // 三段弧起始角（弧度）',
    'uniform vec3 uArcLen;        // 三段弧张角（弧度）',
    'uniform vec3 uMetalA;',
    'uniform vec3 uMetalB;',
    'uniform vec3 uPower;',
    'uniform vec3 uLightDir;',
    '',
    'float hash13(vec3 p3) {',
    '  p3 = fract(p3 * 0.1031);',
    '  p3 += dot(p3, p3.zyx + 31.32);',
    '  return fract((p3.x + p3.y) * p3.z);',
    '}',
    'float noise3(vec3 x) {',
    '  vec3 i = floor(x);',
    '  vec3 f = fract(x);',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  return mix(',
    '    mix(mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),',
    '        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),',
    '    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),',
    '        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),',
    '    f.z);',
    '}',
    'float fbm3(vec3 p) {',
    '  float v = 0.0;',
    '  float a = 0.5;',
    '  for (int i = 0; i < 3; i++) { v += a * noise3(p); p = p * 2.11 + 5.7; a *= 0.5; }',
    '  return v;',
    '}',
    '',
    'vec2 arcBand(float aRad, float sRad, float lRad) {',
    '  float l = max(lRad, 0.02);',
    '  float d = abs(aRad - sRad);',
    '  d = min(d, 6.2831853 - d);',
    '  float mask = 1.0 - smoothstep(l - 0.012, l, d);',
    '  float rim  = smoothstep(l - 0.090, l, d);',
    '  return vec2(mask, rim);',
    '}',
    '',
    'void main() {',
    '  float rr = length(vLocalPos.xy);',
    '  float ang = atan(vLocalPos.y, vLocalPos.x);',
    '  float aRad = mod(ang + 6.2831853, 6.2831853);',
    '  vec2 b0 = arcBand(aRad, uArcStart.x, uArcLen.x);',
    '  vec2 b1 = arcBand(aRad, uArcStart.y, uArcLen.y);',
    '  vec2 b2 = arcBand(aRad, uArcStart.z, uArcLen.z);',
    '  float mask = max(b0.x, max(b1.x, b2.x));',
    '  float rim = max(b0.y, max(b1.y, b2.y)) * mask;',
    '  if (mask < 0.02) discard;                     // 断口',
    '',
    '  // 环管的截面角：内缘 = 供电导管，外缘 = 装甲带',
    '  float tubeA = atan(vLocalPos.z, rr - 1.0);',
    '  float c = cos(tubeA);',
    '  float inner = 1.0 - smoothstep(-0.92, -0.10, c);',
    '  vec3 nrm = normalize(vec3(cos(tubeA) * cos(ang), cos(tubeA) * sin(ang), sin(tubeA)));',
    '  vec3 L = normalize(uLightDir);',
    '  vec3 V = normalize(cameraPosition - vWorldPos);',
    '  float diff = 0.30 + 0.70 * max(0.0, dot(nrm, L));',
    '  float spec = pow(max(0.0, dot(reflect(-L, nrm), V)), 28.0);',
    '',
    '  float panels = 0.70 + 0.30 * (0.5 + 0.5 * cos(aRad * 64.0 + uSeed * 6.0));',
    '  float grime = 0.62 + 0.38 * fbm3(vec3(ang * 2.6, tubeA * 1.8, uSeed * 23.0));',
    '  float surgePh = fract(aRad * 2.6 - uTime * 0.28 + uSeed);',
    '  float surge = exp(-surgePh * surgePh * 26.0);',
    '  float conduit = inner * (0.55 + 0.75 * surge);',
    '',
    '  vec3 col = mix(uMetalA, uMetalB, grime) * panels * diff;',
    '  col += uMetalB * spec * 1.35;',
    '  col += uPower * conduit * 1.25;',
    '  col += vec3(1.0, 0.80, 0.50) * rim * 1.45;',
    '  float a = clamp((panels * (0.34 + 0.62 * diff) + spec * 0.85',
    '                   + conduit * 0.55 + rim * 0.90) * mask * uFade, 0.0, 1.0);',
    '  if (a < 0.006) discard;',
    '  gl_FragColor = vec4(col * a * 1.15, a);',
    '}'
  ].join('\n');

  var PULSAR_JET_VERT = [
    'attribute float aPart;          // 0.0 = 中子星本体, 1.0 = 喷流叶片',
    'attribute vec2 aUV;             // x: 横向 -1..1, y: 轴向 0..1',
    'varying vec3 vLocalPos;',
    'varying vec3 vWorldPos;',
    'varying float vPart;',
    'varying vec2 vUV;',
    'void main() {',
    '  vLocalPos = position;',
    '  vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;',
    '  vPart = aPart;',
    '  vUV = aUV;',
    '  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);',
    '}'
  ].join('\n');
  var PULSAR_JET_FRAG = [
    'varying vec3 vLocalPos;',
    'varying vec3 vWorldPos;',
    'varying float vPart;',
    'varying vec2 vUV;',
    'uniform float uTime;',
    'uniform float uFade;',
    'uniform float uSeed;',
    'uniform float uSpinPhase;',
    'uniform vec3 uJetColA;',
    'uniform vec3 uJetColB;',
    'uniform vec3 uCoreCol;',
    '',
    'float hash13(vec3 p3) {',
    '  p3 = fract(p3 * 0.1031);',
    '  p3 += dot(p3, p3.zyx + 31.32);',
    '  return fract((p3.x + p3.y) * p3.z);',
    '}',
    'float noise3(vec3 x) {',
    '  vec3 i = floor(x);',
    '  vec3 f = fract(x);',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  return mix(',
    '    mix(mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),',
    '        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),',
    '    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),',
    '        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),',
    '    f.z);',
    '}',
    'float fbm3(vec3 p) {',
    '  float v = 0.0;',
    '  float a = 0.5;',
    '  for (int i = 0; i < 3; i++) { v += a * noise3(p); p = p * 2.11 + 5.7; a *= 0.5; }',
    '  return v;',
    '}',
    '',
    'void main() {',
    '  if (vPart > 0.5) {',
    '    // ---- 双极喷流：三张交叉叶片，横向剖面在片内是实心的 ----',
    '    float ax = clamp(vUV.y, 0.0, 1.0);          // 0 = 星面, 1 = 喷流末端',
    '    float vU = vUV.x;                            // -1..1 横向',
    '    float am = abs(vU);',
    '    float axisCore = exp(-vU * vU * 5.2);',
    '    float sheath = 1.0 - smoothstep(0.34, 1.0, am);',
    '    float ang = atan(vU, 0.35);',
    '    vec3 np = vec3(cos(ang) * 2.4, sin(ang) * 2.4, ax * 5.5 - uTime * 1.10 + uSeed * 17.0);',
    '    float fil = fbm3(np);',
    '    float helix = 0.5 + 0.5 * sin(ax * 7.2 - uTime * 3.15 + vU * 2.1 + fil * 6.0);',
    '    float travel = ax * 0.85 - uTime * 0.55 + uSeed;',
    '    float p1 = fract(travel);',
    '    float p2 = fract(travel + 0.5);',
    '    float pulse = exp(-p1 * p1 * 40.0) * 1.30 + exp(-p2 * p2 * 62.0) * 0.55;',
    '    float tip = 1.0 - smoothstep(0.58, 1.0, ax);',
    '    float root = smoothstep(0.0, 0.10, ax);',
    '    float a = (axisCore * 1.20 + sheath * 0.42 * (0.35 + 0.65 * helix))',
    '            * (0.34 + pulse) * tip * root * uFade;',
    '    vec3 col = mix(uJetColA, uJetColB, axisCore * 0.85 + pulse * 0.35);',
    '    a = clamp(a, 0.0, 1.0);',
    '    if (a < 0.004) discard;',
    '    gl_FragColor = vec4(col * a * 1.45, a);',
    '    return;',
    '  }',
    '  // ---- 中子星本体：双磁极热斑 + 赤道带 + 自转亮斑 ----',
    '  vec3 n = normalize(vLocalPos);',
    '  float polar = abs(n.y);',
    '  float cap = smoothstep(0.70, 0.995, polar);',
    '  float band = 1.0 - smoothstep(0.0, 0.58, polar);',
    '  float spot = 0.5 + 0.5 * sin(atan(n.z, n.x + 0.0005) * 2.0 + uSpinPhase);',
    '  vec3 col = uCoreCol * (0.55 + 0.45 * spot) + uJetColB * cap * 1.35;',
    '  float a = clamp((0.62 + cap * 1.10 + band * 0.22 * spot) * uFade, 0.0, 1.0);',
    '  gl_FragColor = vec4(col * a, a);',
    '}'
  ].join('\n');
  var METEOR_VERT = [
    'attribute float aPhase;',
    'attribute float aSpeed;',
    'attribute float aSize;',
    'attribute float aSeed;',
    'uniform float uTime;',
    'uniform float uSpan;',
    'uniform float uRadius;',
    'uniform float uScale;',
    'varying float vHead;',
    'varying float vSeed;',
    'void main() {',
    '  float t = fract(aPhase + uTime * aSpeed * 0.115);',
    '  vec3 p = vec3(position.x * uRadius * 2.0, (position.y - t) * uSpan, position.z * uRadius * 2.0);',
    '  p.x += sin(uTime * 0.55 + aSeed * 6.2831) * uRadius * 0.18;',
    '  p.z += cos(uTime * 0.47 + aSeed * 5.1000) * uRadius * 0.16;',
    '  vHead = t;',
    '  vSeed = aSeed;',
    '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
    '  gl_Position = projectionMatrix * mv;',
    '  gl_PointSize = clamp(aSize * uScale * (1.0 - t * 0.55) / max(8.0, -mv.z), 1.0, 44.0);',
    '}'
  ].join('\n');
  var METEOR_FRAG = [
    'uniform float uFade;',
    'uniform float uOpacity;',
    'uniform vec3 uIceCol;',
    'uniform vec3 uTrailCol;',
    'varying float vHead;',
    'varying float vSeed;',
    'void main() {',
    '  vec2 q = gl_PointCoord - vec2(0.5);',
    '  vec2 st = vec2(q.x * 2.9, q.y * 1.05);',
    '  float d = length(st);',
    '  if (d > 0.62) discard;',
    '  float halo = 1.0 - smoothstep(0.05, 0.60, d);',
    '  float core = 1.0 - smoothstep(0.02, 0.26, d);',
    '  vec2 hq = vec2(q.x * 4.6, (q.y + 0.10) * 4.6);',
    '  float head = 1.0 - smoothstep(0.10, 0.46, length(hq));',
    '  float ang = atan(q.y, q.x + 0.0005);',
    '  float spokes = 0.5 + 0.5 * cos(ang * 6.0 + vSeed * 8.0);',
    '  spokes = spokes * spokes * spokes * (1.0 - smoothstep(0.12, 0.52, length(q)));',
    '  float life = smoothstep(0.0, 0.08, vHead) * (1.0 - smoothstep(0.62, 1.0, vHead));',
    '  float a = clamp((halo * 0.42 + core * 0.55 + head * 0.75 + spokes * 0.30) * life * uOpacity * uFade, 0.0, 1.0);',
    '  if (a < 0.005) discard;',
    '  vec3 col = mix(uTrailCol, uIceCol, core * 0.70 + head * 0.60 + spokes * 0.30);',
    '  gl_FragColor = vec4(col * a * 1.30, a);',
    '}'
  ].join('\n');
  var BH_DISK_FRAG = [
    NOISE_GLSL,
    'varying vec3 vLocalPos;',
    'varying vec3 vWorldPos;',
    'uniform float uTime;',
    'uniform float uFade;',
    'uniform float uLensMode;',
    'void main() {',
    '  // Build 233: Restored & Refined Epic Gargantua (sharp Keplerian plasma streams, crisp horizon, zero nested shadow)',
    '  vec2 q = vLocalPos.xy;',
    '  float tilt = 0.14;',
    '  vec2 p = vec2(q.x * cos(tilt) - q.y * sin(tilt), q.x * sin(tilt) + q.y * cos(tilt));',
    '  float r = length(p);',
    '  if (r > 5.35) discard;',
    '  float ang = atan(p.y, p.x);',
    '  // 1. Pitch-black Schwarzschild event horizon (r < 1.0)',
    '  float shadow = 1.0 - smoothstep(0.965, 1.012, r);',
    '  // 2. Crisp dual Einstein photon rings',
    '  float photon1 = exp(-pow((r - 1.036) * 38.0, 2.0)) * 2.25;',
    '  float photon2 = exp(-pow((r - 1.115) * 20.0, 2.0)) * 0.90;',
    '  // 3. Grand upper/lower gravitational lensing arches + equatorial accretion disk',
    '  float warpY = p.y * 5.2;',
    '  float eqR = length(vec2(p.x, warpY));',
    '  float eqBand = exp(-pow((eqR - 2.35) / 1.45, 2.0)) * smoothstep(0.88, 1.28, eqR) * (1.0 - smoothstep(3.9, 5.25, eqR));',
    '  float bridgeMask = smoothstep(0.18, 0.85, abs(sin(ang))) * (1.0 - smoothstep(0.95, 1.02, 1.0 / max(0.01, r)));',
    '  float upperBridge = exp(-pow((r - 1.46) / 0.34, 2.0)) * bridgeMask * 0.96;',
    '  float lowerBridge = exp(-pow((r - 1.32) / 0.24, 2.0)) * (1.0 - smoothstep(-0.75, -0.15, sin(ang))) * 0.58;',
    '  float diskDens = max(eqBand, max(upperBridge, lowerBridge));',
    '  // 4. Razor-sharp sheared plasma filaments + close-up micro-stream harmonic',
    '  float effR = mix(r, eqR, clamp(eqBand * 1.4, 0.0, 1.0));',
    '  float swAng = ang + uTime * 0.85 - effR * 2.6;',
    '  float swirl = fbm4(vec3(effR * 2.8, cos(swAng) * 2.2, sin(swAng) * 2.2));',
    '  float streakMain = 0.50 + 0.50 * sin(effR * 26.0 - uTime * 2.8 + swirl * 7.2);',
    '  float streakFine = 0.50 + 0.50 * sin(effR * 54.0 - uTime * 4.2 + swirl * 10.5);',
    '  float streaks = mix(0.24, 1.0, streakMain * 0.72 + streakFine * 0.28);',
    '  // 5. Relativistic Doppler beaming & vivid HDR blackbody gradient (detail preserved on bright wing)',
    '  float mu = clamp(-p.x / max(0.65, r), -1.0, 1.0);',
    '  float doppler = clamp(1.0 + mu * 0.68, 0.32, 1.78);',
    '  vec3 dopTint = mix(vec3(1.00, 0.44, 0.14), vec3(0.98, 0.97, 1.04), smoothstep(-0.85, 0.85, mu));',
    '  float temp = clamp(1.0 - (effR - 1.0) / 3.8, 0.0, 1.0);',
    '  vec3 cHot = vec3(2.85, 2.38, 1.85);',
    '  vec3 cGold = vec3(2.18, 1.06, 0.28);',
    '  vec3 cAmb = vec3(0.84, 0.22, 0.05);',
    '  vec3 diskCol = mix(cAmb, mix(cGold, cHot, pow(max(temp, 0.0001), 2.15)), smoothstep(0.07, 0.86, temp));',
    '  vec3 plasma = diskCol * diskDens * (0.40 + 0.72 * streaks) * doppler * dopTint;',
    '  vec3 ringCol = vec3(1.0, 0.95, 0.86) * (photon1 + photon2) * (0.68 + 0.50 * doppler);',
    '  // Sculpted foreground equatorial ribbon slicing across event horizon shadow',
    '  float frontCut = (1.0 - smoothstep(0.02, 0.22, abs(p.y))) * smoothstep(0.92, 1.25, r) * (1.0 - smoothstep(4.2, 5.2, abs(p.x)));',
    '  float frontStrip = exp(-pow(p.y / 0.108, 2.0)) * (1.0 - smoothstep(3.6, 5.2, abs(p.x))) * 0.94;',
    '  float horizonVis = shadow * (1.0 - clamp(frontStrip * 1.15, 0.0, 0.96));',
    '  vec3 col = (plasma + ringCol) * (1.0 - horizonVis);',
    '  col += diskCol * frontStrip * (0.45 + 0.65 * streaks) * doppler * dopTint * 1.12;',
    '  float haloGlow = exp(-max(0.0, r - 1.0) * 1.75) * 0.15 * doppler;',
    '  col += vec3(0.95, 0.60, 0.28) * haloGlow * (1.0 - shadow);',
    '  float lum = clamp(max(col.r, max(col.g, col.b)) * 0.68 + frontCut * 0.18, 0.0, 1.0);',
    '  float alpha = clamp(max(shadow, lum) * uFade, 0.0, 1.0);',
    '  if (alpha < 0.01) discard;',
    '  gl_FragColor = vec4(col * uFade, alpha);',
    '}'
  ].join('\n');

  var GALAXY_FRAG = [
    NOISE_GLSL,
    'varying vec2 vUv;',
    'uniform vec3 uColCore;',
    'uniform vec3 uColArm;',
    'uniform float uFade;',
    'uniform float uTime;',
    'void main() {',
    '  vec2 p = (vUv - 0.5) * 2.0;',
    '  float r = length(p);',
    '  if (r > 1.0) discard;',
    '  float ang = atan(p.y, p.x) - uTime * 0.02;',
    '  float spiral = cos(ang * 2.0 - log(max(0.04, r)) * 4.8) * 0.5 + 0.5;',
    '  float turb = fbm4(vec3(p * 4.2, r * 2.0));',
    '  float core = exp(-r * r * 14.0);',
    '  float disk = exp(-r * 2.8) * (1.0 - smoothstep(0.72, 1.0, r));',
    '  float arm = pow(spiral, 2.2) * disk * (0.55 + 0.75 * turb);',
    '  vec3 col = uColCore * core * 2.0 + mix(uColCore, uColArm, smoothstep(0.12, 0.65, r)) * (arm * 1.40 + disk * 0.32);',
    '  float a = clamp((core + arm * 1.08 + disk * 0.26) * uFade, 0.0, 1.0);',
    '  gl_FragColor = vec4(col * uFade, a);',
    '}'
  ].join('\n');

  // Post-processing shaders (Bright-Pass + Separable Gaussian Blur + ACES Filmic Composite)
  var QUAD_VERT = [
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = uv;',
    '  gl_Position = vec4(position.xy, 0.0, 1.0);',
    '}'
  ].join('\n');

  var BLOOM_PREFILTER_FRAG = [
    'varying vec2 vUv;',
    'uniform sampler2D tDiffuse;',
    'uniform vec2 uTexel;',
    'uniform float uIsLdr;',
    'void main() {',
    '  vec3 c = texture2D(tDiffuse, vUv).rgb * 0.36',
    '    + texture2D(tDiffuse, vUv + vec2(uTexel.x, uTexel.y)).rgb * 0.16',
    '    + texture2D(tDiffuse, vUv + vec2(-uTexel.x, uTexel.y)).rgb * 0.16',
    '    + texture2D(tDiffuse, vUv + vec2(uTexel.x, -uTexel.y)).rgb * 0.16',
    '    + texture2D(tDiffuse, vUv + vec2(-uTexel.x, -uTexel.y)).rgb * 0.16;',
    '  float br = max(c.r, max(c.g, c.b));',
    '  float minC = min(c.r, min(c.g, c.b));',
    '  float sat = (br - minC) / max(br, 0.0001);',
    '  float kneeLo = mix(0.68, 0.60, uIsLdr);',
    '  float thresh = mix(0.78, 0.69, uIsLdr);',
    '  float soft = clamp((br - kneeLo) / mix(0.55, 0.42, uIsLdr), 0.0, 1.0);',
    '  float chromaBoost = 1.0 + sat * 0.30 * uIsLdr;',
    '  float contrib = (max(0.0, br - thresh) + soft * soft * mix(0.28, 0.34, uIsLdr)) * mix(1.0, 1.18, uIsLdr) * chromaBoost;',
    '  vec3 outC = c * (contrib / max(br, 0.0001));',
    '  gl_FragColor = vec4(min(outC, vec3(8.0)), 1.0);',
    '}'
  ].join('\n');

  var BLOOM_BLUR_FRAG = [
    'varying vec2 vUv;',
    'uniform sampler2D tDiffuse;',
    'uniform vec2 uStep;',
    'void main() {',
    '  vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;',
    '  sum += texture2D(tDiffuse, vUv + uStep * 1.384615).rgb * 0.316216;',
    '  sum += texture2D(tDiffuse, vUv - uStep * 1.384615).rgb * 0.316216;',
    '  sum += texture2D(tDiffuse, vUv + uStep * 3.230769).rgb * 0.070270;',
    '  sum += texture2D(tDiffuse, vUv - uStep * 3.230769).rgb * 0.070270;',
    '  gl_FragColor = vec4(sum, 1.0);',
    '}'
  ].join('\n');

  var COMPOSITE_FRAG = [
    'varying vec2 vUv;',
    'uniform sampler2D tScene;',
    'uniform sampler2D tBloom;',
    'uniform float uBloomStrength;',
    'uniform float uWarpFx;',
    'uniform float uSlingFx;',
    'uniform float uAspect;',
    'uniform float uTime;',
    'uniform vec3 uBhScreen;',
    'uniform float uBhRadius;',
    'uniform vec3 uFlashCol;',
    'uniform float uFlashAmt;',
    'uniform vec2 uTexel;',
    'uniform float uSharpness;',
    'vec3 aces(vec3 x) {',
    '  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);',
    '}',
    'void main() {',
    '  vec2 uv = vUv;',
    '  // Build 233: Outer-annulus-only Einstein ring warp scaled to exact projected horizon UV radius',
    '  if (uBhScreen.z > 0.005) {',
    '    vec2 toBh = uv - uBhScreen.xy;',
    '    toBh.x *= uAspect;',
    '    float bd = length(toBh);',
    '    float bhR = max(0.05, uBhRadius);',
    '    float outerMask = smoothstep(bhR * 1.38, bhR * 2.55, bd) * (1.0 - smoothstep(bhR * 3.8 + 0.25, bhR * 5.2 + 0.55, bd));',
    '    float pull = min(0.020, (0.0028 * uBhScreen.z) / max(0.024, bd * bd)) * outerMask;',
    '    uv = clamp(uv - normalize(toBh + vec2(1e-5)) * vec2(pull / max(0.4, uAspect), pull), 0.001, 0.999);',
    '  }',
    '  vec2 fromC = uv - 0.5;',
    '  float rDist = length(fromC);',
    '  float caAmt = uWarpFx * (0.0022 + 0.0072 * rDist * rDist) + uSlingFx * 0.0028 * rDist;',
    '  vec2 caOff = fromC * caAmt;',
    '  vec3 sceneCol;',
    '  if (caAmt > 0.00015) {',
    '    sceneCol.r = texture2D(tScene, clamp(uv + caOff, 0.001, 0.999)).r;',
    '    sceneCol.g = texture2D(tScene, uv).g;',
    '    sceneCol.b = texture2D(tScene, clamp(uv - caOff, 0.001, 0.999)).b;',
    '  } else {',
    '    sceneCol = texture2D(tScene, uv).rgb;',
    '  }',
    '  if (uSharpness > 0.01) {',
    '    vec3 cN = texture2D(tScene, clamp(uv + vec2(0.0, uTexel.y), 0.001, 0.999)).rgb;',
    '    vec3 cS = texture2D(tScene, clamp(uv - vec2(0.0, uTexel.y), 0.001, 0.999)).rgb;',
    '    vec3 cE = texture2D(tScene, clamp(uv + vec2(uTexel.x, 0.0), 0.001, 0.999)).rgb;',
    '    vec3 cW = texture2D(tScene, clamp(uv - vec2(uTexel.x, 0.0), 0.001, 0.999)).rgb;',
    '    vec3 mn = min(sceneCol, min(min(cN, cS), min(cE, cW)));',
    '    vec3 mx = max(sceneCol, max(max(cN, cS), max(cE, cW)));',
    '    float amp = clamp(min(mn.g, 1.0 - mx.g) / max(mx.g, 0.04), 0.0, 1.0);',
    '    float wCas = -sqrt(amp) * (0.145 * uSharpness);',
    '    vec3 casCol = (sceneCol + (cN + cS + cE + cW) * wCas) / max(0.25, 1.0 + 4.0 * wCas);',
    '    sceneCol = max(mix(sceneCol, casCol, smoothstep(0.018, 0.10, mx.g)), vec3(0.0));',
    '  }',
    '  vec3 bloomCol = texture2D(tBloom, uv).rgb;',
    '  // Build 223: IMAX 70mm 横向变形镜头高光丝 (Anamorphic Horizontal Streak)',
    '  vec3 streak =',
    '    (texture2D(tBloom, clamp(uv + vec2(0.018, 0.0), 0.001, 0.999)).rgb +',
    '     texture2D(tBloom, clamp(uv - vec2(0.018, 0.0), 0.001, 0.999)).rgb) * 0.16 +',
    '    (texture2D(tBloom, clamp(uv + vec2(0.042, 0.0), 0.001, 0.999)).rgb +',
    '     texture2D(tBloom, clamp(uv - vec2(0.042, 0.0), 0.001, 0.999)).rgb) * 0.09;',
    '  streak *= vec3(0.76, 0.88, 1.08) * (0.42 + uWarpFx * 0.55 + uBhScreen.z * 0.45);',
    '  vec3 hdr = sceneCol + bloomCol * uBloomStrength + streak;',
    '  float edgeRing = smoothstep(0.28, 0.78, rDist) * uWarpFx;',
    '  vec3 warpTint = mix(vec3(0.20, 0.60, 1.00), vec3(1.00, 0.78, 0.34), clamp(uSlingFx * 1.15, 0.0, 1.0));',
    '  hdr += warpTint * edgeRing * (0.14 + 0.16 * uSlingFx);',
    '  hdr += uFlashCol * uFlashAmt;',
    '  vec3 mapped = aces(hdr * (1.06 + uWarpFx * 0.06));',
    '  mapped = pow(max(mapped, vec3(0.00001)), vec3(1.0 / 2.18));',
    '  // 70mm 胶片暗部微颗粒（不损伤亮星，且纯黑画面不注入噪点）',
    '  float sceneLum = max(mapped.r, max(mapped.g, mapped.b));',
    '  float grain = fract(sin(dot(uv * vec2(1280.0, 720.0), vec2(12.9898, 78.233)) + uTime * 37.0) * 43758.5453) - 0.5;',
    '  float darkMask = smoothstep(0.015, 0.05, sceneLum) * (1.0 - smoothstep(0.05, 0.45, sceneLum));',
    '  mapped = clamp(mapped + grain * 0.014 * darkMask, 0.0, 1.0);',
    '  float landMix = smoothstep(0.75, 1.55, uAspect);',
    '  vec2 d = fromC * vec2(mix(1.02, 1.16, landMix), mix(1.10, 1.00, landMix));',
    '  float vigK = 0.30 + uWarpFx * 0.36 + uSlingFx * 0.10;',
    '  float vig = clamp(1.0 - dot(d, d) * vigK, 0.44, 1.0);',
    '  gl_FragColor = vec4(mapped * vig, 1.0);',
    '}'
  ].join('\n');

  // Build 224: Mobile fast composite shader (skips 4 extra anamorphic taps + sin grain)
  var COMPOSITE_FRAG_MOB = COMPOSITE_FRAG
    .replace(/vec3 streak =[\s\S]*?uBhScreen\.z \* 0\.45\);/, 'vec3 streak = vec3(0.0);')
    .replace(/float sceneLum[\s\S]*?mapped = clamp\(mapped \+ grain \* 0\.014 \* darkMask, 0\.0, 1\.0\);/, '');

  // Reusable palette output & zero-alloc color helpers (eliminates ~80+ temp arrays/frame)
  var _PAL_OUT = {
    style: 0.0, manif: 0.0, sea: 0.0, cloud: 0.0,
    deep: [0, 0, 0], shallow: [0, 0, 0], low: [0, 0, 0], high: [0, 0, 0],
    atmo: [0, 0, 0], night: [0, 0, 0], ringA: [0, 0, 0], ringB: [0, 0, 0],
    cloudCol: [0.95, 0.98, 1.0]
  };
  function _set3(dst, r, g, b) { dst[0] = r; dst[1] = g; dst[2] = b; }
  function _setPal(style, manif, sea, cloud, d0, d1, d2, s0, s1, s2, l0, l1, l2, h0, h1, h2, a0, a1, a2, n0, n1, n2, ra0, ra1, ra2, rb0, rb1, rb2) {
    var o = _PAL_OUT;
    o.style = style; o.manif = manif; o.sea = sea; o.cloud = cloud;
    _set3(o.deep, d0, d1, d2);
    _set3(o.shallow, s0, s1, s2);
    _set3(o.low, l0, l1, l2);
    _set3(o.high, h0, h1, h2);
    _set3(o.atmo, a0, a1, a2);
    _set3(o.night, n0, n1, n2);
    _set3(o.ringA, ra0, ra1, ra2);
    _set3(o.ringB, rb0, rb1, rb2);
    _set3(o.cloudCol, 0.95, 0.98, 1.0);
    return o;
  }

  // Palette mapping for all 7 PLANET_TYPES + 10 PLANET_MANIFESTATIONS
  function paletteForWorldRaw(w, kind) {
    if (kind >= 5 && kind <= 7) {
      if (kind === 7) {
        return _setPal(
          7.0, 0.0, 0.0, 0.0,
          0.42, 0.72, 1.45, 0.75, 0.96, 1.68,
          1.45, 1.65, 1.95, 1.65, 1.88, 2.15,
          0.45, 0.78, 1.0, 0, 0, 0, 0.85, 0.78, 0.65, 0.45, 0.40, 0.35
        );
      }
      if (kind === 6) {
        return _setPal(
          7.0, 0.0, 0.0, 0.0,
          1.35, 0.68, 0.12, 1.68, 1.15, 0.34,
          1.85, 1.52, 0.75, 2.0, 1.82, 1.25,
          1.0, 0.84, 0.38, 0, 0, 0, 0.85, 0.78, 0.65, 0.45, 0.40, 0.35
        );
      }
      return _setPal(
        7.0, 0.0, 0.0, 0.0,
        1.45, 0.22, 0.06, 1.75, 0.48, 0.12,
        1.90, 0.70, 0.22, 2.0, 0.85, 0.35,
        1.0, 0.42, 0.16, 0, 0, 0, 0.85, 0.78, 0.65, 0.45, 0.40, 0.35
      );
    }
    var tIdx = (w && typeof w.typeIdx === 'number') ? w.typeIdx : 0;
    var mId = (w && w.manif && w.manif.id) ? w.manif.id : '';
    var manifCode = 0.0;
    if (mId === 'protoss_crystal') manifCode = 2.0;
    else if (mId === 'zerg_biomorphic') manifCode = 3.0;
    else if (mId === 'earth_egg') manifCode = 4.0;
    else if (mId === 'cyber_metropolis') manifCode = 5.0;
    else if (mId === 'shattered_cataclysm') manifCode = 7.0;

    if (mId === 'earth_egg') {
      return _setPal(
        0.0, 4.0, 0.50, 0.62,
        0.025, 0.11, 0.28, 0.06, 0.40, 0.58,
        0.11, 0.34, 0.15, 0.44, 0.39, 0.31,
        0.30, 0.64, 1.00, 1.00, 0.76, 0.32,
        0.86, 0.80, 0.68, 0.46, 0.52, 0.60
      );
    }
    if (mId === 'protoss_crystal') {
      // Build 213 W1 + Build 222: 保留星球自身 tIdx 地貌风格，不再硬编码 3.0 吞没冰原/沙丘/海洋
      return _setPal(
        tIdx * 1.0, 2.0, 0.40, 0.22,
        0.02, 0.13, 0.24, 0.07, 0.40, 0.52,
        0.13, 0.26, 0.34, 0.49, 0.64, 0.70,
        0.24, 0.66, 0.82, 0.07, 0.26, 0.30,
        0.48, 0.88, 1.00, 0.92, 0.80, 0.48
      );
    }
    if (mId === 'zerg_biomorphic') {
      return _setPal(
        tIdx * 1.0, 3.0, 0.36, 0.38,
        0.12, 0.03, 0.18, 0.30, 0.08, 0.38,
        0.24, 0.11, 0.28, 0.52, 0.26, 0.44,
        0.74, 0.36, 0.92, 0.95, 0.32, 0.72,
        0.68, 0.38, 0.78, 0.34, 0.16, 0.42
      );
    }
    if (mId === 'cyber_metropolis') {
      return _setPal(
        tIdx * 1.0, 5.0, 0.32, 0.24,
        0.03, 0.07, 0.14, 0.06, 0.20, 0.32,
        0.14, 0.17, 0.23, 0.32, 0.37, 0.45,
        0.28, 0.74, 0.98, 0.52, 0.38, 0.16,
        0.38, 0.78, 0.96, 0.94, 0.76, 0.38
      );
    }
    if (tIdx === 1 || mId === 'shattered_cataclysm') {
      return _setPal(
        (mId === 'shattered_cataclysm') ? (tIdx * 1.0) : 1.0, 7.0, 0.0, 0.25,
        0.044, 0.026, 0.026, 0.100, 0.038, 0.026,
        0.052, 0.041, 0.041, 0.160, 0.093, 0.070,
        0.70, 0.26, 0.096, 0.36, 0.13, 0.028,
        0.62, 0.34, 0.22, 0.24, 0.14, 0.12
      );
    }
    if (tIdx === 2) {
      return _setPal(
        2.0, manifCode, 0.46, 0.56,
        0.02, 0.13, 0.24, 0.05, 0.44, 0.52,
        0.09, 0.36, 0.18, 0.38, 0.44, 0.30,
        0.32, 0.82, 0.68, 0.95, 0.78, 0.36,
        0.76, 0.86, 0.74, 0.42, 0.56, 0.50
      );
    }
    if (tIdx === 3) {
      return _setPal(
        3.0, manifCode, 0.36, 0.34,
        0.03, 0.09, 0.18, 0.08, 0.26, 0.38,
        0.16, 0.19, 0.24, 0.38, 0.41, 0.48,
        0.42, 0.68, 0.96, 1.00, 0.76, 0.32,
        0.78, 0.82, 0.88, 0.44, 0.50, 0.60
      );
    }
    if (tIdx === 4) {
      return _setPal(
        4.0, manifCode, 0.22, 0.32,
        0.05, 0.16, 0.30, 0.18, 0.46, 0.68,
        0.62, 0.78, 0.90, 0.92, 0.97, 1.00,
        0.56, 0.84, 1.00, 0.14, 0.34, 0.46,
        0.78, 0.90, 1.00, 0.44, 0.64, 0.84
      );
    }
    if (tIdx === 5) {
      return _setPal(
        5.0, manifCode, 0.04, 0.18,
        0.14, 0.08, 0.05, 0.32, 0.18, 0.10,
        0.66, 0.39, 0.20, 0.88, 0.68, 0.44,
        0.96, 0.66, 0.36, 0.95, 0.68, 0.28,
        0.88, 0.72, 0.50, 0.54, 0.38, 0.24
      );
    }
    if (tIdx === 6 || mId === 'super_storm') {
      return _setPal(
        (mId === 'super_storm') ? (tIdx * 1.0) : 6.0, manifCode, 0.0, 0.10,
        0.38, 0.22, 0.13, 0.82, 0.62, 0.42,
        0.64, 0.40, 0.24, 0.95, 0.88, 0.76,
        0.92, 0.74, 0.48, 0.35, 0.78, 0.95,
        0.90, 0.80, 0.64, 0.52, 0.43, 0.33
      );
    }
    // Default pelagic ocean / Miller world
    return _setPal(
      0.0, manifCode, 0.68, 0.54,
      0.02, 0.12, 0.30, 0.06, 0.48, 0.66,
      0.16, 0.42, 0.24, 0.52, 0.50, 0.42,
      0.32, 0.72, 1.00, 0.98, 0.78, 0.36,
      0.82, 0.88, 0.94, 0.44, 0.58, 0.72
    );
  }

  // ==========================================================================
  // Build 213 W1: 生态区分度修复
  // 审计实测：earth_egg / protoss_crystal / zerg_biomorphic / cyber_metropolis /
  // shattered_cataclysm / super_storm 这六个奇观在 Raw 里直接 return 固定调色板、
  // 完全绕过 typeIdx，导致它们在 7 种星球类型上渲染像素完全相同（跨类型 106 对
  // 重复、L1 距离 0）。这里在原实现之上套一层「按类型调制」：把该类型主色以 30%
  // 权重混进 deep/shallow/low/high，奇观特征保留 70%，同奇观在不同类型下才可区分。
  // 恒星（kind 5..7）不参与调制。
  // ==========================================================================
  var T_ACCENT = [
    [0.10, 0.36, 0.62],   // 0 ocean  深海蓝
    [0.52, 0.16, 0.08],   // 1 lava   熔岩红
    [0.14, 0.42, 0.22],   // 2 forest 翠绿
    [0.18, 0.22, 0.30],   // 3 city   赛博冷灰
    [0.56, 0.72, 0.88],   // 4 ice    冰蓝
    [0.62, 0.46, 0.26],   // 5 desert 沙黄
    [0.70, 0.54, 0.32]    // 6 gas    气态棕
  ];

  function _mix3InPlace(dst, b0, b1, b2, w) {
    var iw = 1 - w;
    dst[0] = dst[0] * iw + b0 * w;
    dst[1] = dst[1] * iw + b1 * w;
    dst[2] = dst[2] * iw + b2 * w;
  }

  // Build 213 W1-b: skimming_water / dune_arrakis / dark_void 的 manifCode 是 0，
  // 会和「无奇观」的默认色板完全重合 —— 审计实测同类型内 43 对像素级重复就来自这里。
  // 这三个奇观不能靠类型调制解决（它们需要的是「奇观自身标识」），所以在这里给专属特征。
  function _manifTint(pal, mId) {
    if (mId === 'skimming_water') {
      // 米勒式浅海：抬海面、压低云量、浅滩偏青
      pal.sea = 0.72; pal.cloud = 0.28;
      _mix3InPlace(pal.shallow, 0.16, 0.48, 0.66, 0.55);
      _mix3InPlace(pal.low, 0.20, 0.52, 0.60, 0.35);
      // city 类型要求夜面有灯光，但纯海洋世界本身无城市 —— 给一点点近海微光当底，
      // 既满足下限 0.008，又不至于让海洋星球变成发光体。
      pal.night[0] = pal.night[0] * 0.5 + 0.16;
      pal.night[1] = pal.night[1] * 0.5 + 0.30;
      pal.night[2] = pal.night[2] * 0.5 + 0.40;
    } else if (mId === 'dune_arrakis') {
      // 沙丘：浅滩/低地压向沙黄，云量降到最低
      pal.sea = -0.55; pal.cloud = 0.12;
      _mix3InPlace(pal.shallow, 0.55, 0.42, 0.23, 0.34);
      _mix3InPlace(pal.low, 0.60, 0.44, 0.22, 0.32);
      _mix3InPlace(pal.high, 0.70, 0.58, 0.41, 0.26);
    } else if (mId === 'dark_void') {
      // 虚空暗物质：整体压暗，大气推成紫幽，夜光偏冷紫
      pal.deep[0] *= 0.42; pal.deep[1] *= 0.42; pal.deep[2] *= 0.52;
      pal.low[0] *= 0.45; pal.low[1] *= 0.45; pal.low[2] *= 0.55;
      pal.high[0] *= 0.50; pal.high[1] *= 0.50; pal.high[2] *= 0.62;
      _mix3InPlace(pal.atmo, 0.44, 0.18, 0.66, 0.62);
      _set3(pal.night, 0.58, 0.24, 0.88);
    }
    return pal;
  }

  function typeModulate(pal, tIdx, kind, mId) {
    if (kind >= 5 && kind <= 7) return pal;
    // Build 221: 按类型/奇观定制云色，消除全宇宙同一层白雾的同质化
    if (mId === 'zerg_biomorphic' || mId === 'dark_void') _set3(pal.cloudCol, 0.74, 0.58, 0.86);
    else if (tIdx === 1 || mId === 'shattered_cataclysm') _set3(pal.cloudCol, 0.48, 0.36, 0.30);
    else if (tIdx === 5 || mId === 'dune_arrakis') _set3(pal.cloudCol, 0.92, 0.78, 0.56);
    else if (tIdx === 4) _set3(pal.cloudCol, 0.84, 0.94, 1.00);
    else if (tIdx === 6 || mId === 'super_storm') _set3(pal.cloudCol, 0.96, 0.84, 0.66);
    else _set3(pal.cloudCol, 0.93, 0.97, 1.00);
    if (mId) _manifTint(pal, mId);
    var t = T_ACCENT[tIdx] || T_ACCENT[0];
    // Build 221: 混色权重由 0.30 降为 0.18，避免把各奇观洗成灰蒙相近色
    var w = 0.18;
    _mix3InPlace(pal.deep, t[0], t[1], t[2], w);
    _mix3InPlace(pal.shallow, t[0], t[1], t[2], w);
    _mix3InPlace(pal.low, t[0], t[1], t[2], w);
    _mix3InPlace(pal.high, t[0], t[1], t[2], w * 0.85);
    _mix3InPlace(pal.atmo, t[0], t[1], t[2], w * 0.45);
    return pal;
  }

  function paletteForWorld(w, kind) {
    var pal = paletteForWorldRaw(w, kind);
    var tIdx = (w && typeof w.typeIdx === 'number') ? w.typeIdx : 0;
    var mId = (w && w.manif && w.manif.id) ? w.manif.id : '';
    return typeModulate(pal, tIdx, kind, mId);
  }

  // Build authentic 18-triangle sculptural folded Origami Crane geometry
  // Build 214 W10-B: 流星雨几何（96 颗，单 Points 一次 draw）

  // Build 214 W10-A: 脉冲星几何（312 tri / 936 verts，星体与喷流叶片合一份）
// Build 214 W10-C: 戴森环几何（TorusGeometry 2400 tri，复用主文件已有 RING_VERT）
function buildDysonGeometry() {
  return new THREE.TorusGeometry(1, 0.020, 8, 150);
}

function buildPulsarGeometry(radialRibbons, axialSegs) {
    var JET_LEN = 26.0;   // 本地单位：喷流半长 = 26 x 星体半径
    var CONE = 0.105;     // 喷流半角 tan：顶端半宽 = 26 x 0.105 = 2.73 x 星体半径
    var CORE = 1.0;       // 中子星半径 = 1 本地单位（组 scale = w.r 时星体正好 r 世界单位）
    var pos = [], part = [], uvs = [];
    function tri(ax, ay, az, bx, by, bz, cx, cy, cz, uv0, uv1, uv2, p) {
      pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      uvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
      part.push(p, p, p);
    }
    for (var s = -1; s <= 1; s += 2) {
      for (var k = 0; k < radialRibbons; k++) {
        var th = (k / radialRibbons) * Math.PI;
        var dx = Math.cos(th), dz = Math.sin(th);
        for (var i = 0; i < axialSegs; i++) {
          var y0 = (i / axialSegs) * JET_LEN, y1 = ((i + 1) / axialSegs) * JET_LEN;
          var w0 = y0 * CONE, w1 = y1 * CONE;
          var Y0 = y0 * s, Y1 = y1 * s;
          var u0 = y0 / JET_LEN, u1 = y1 / JET_LEN;
          var A = [dx * w0, Y0, dz * w0], B = [-dx * w0, Y0, -dz * w0];
          var C = [-dx * w1, Y1, -dz * w1], D = [dx * w1, Y1, dz * w1];
          tri(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2], [1, u0], [-1, u0], [-1, u1], 1.0);
          tri(A[0], A[1], A[2], C[0], C[1], C[2], D[0], D[1], D[2], [1, u0], [-1, u1], [1, u1], 1.0);
        }
      }
    }
    var SEG = 12, RING = 8;
    function sph(th, ph) {
      return [Math.sin(th) * Math.cos(ph) * CORE, Math.cos(th) * CORE, Math.sin(th) * Math.sin(ph) * CORE];
    }
    for (var iy = 0; iy < RING; iy++) {
      var t0 = iy / RING, t1 = (iy + 1) / RING;
      for (var ix = 0; ix < SEG; ix++) {
        var f0 = ix / SEG, f1 = (ix + 1) / SEG;
        var P00 = sph(t0 * Math.PI, f0 * Math.PI * 2), P01 = sph(t0 * Math.PI, f1 * Math.PI * 2);
        var P11 = sph(t1 * Math.PI, f1 * Math.PI * 2), P10 = sph(t1 * Math.PI, f0 * Math.PI * 2);
        tri(P00[0], P00[1], P00[2], P01[0], P01[1], P01[2], P11[0], P11[1], P11[2], [0, 0], [0, 0], [0, 0], 0.0);
        tri(P00[0], P00[1], P00[2], P11[0], P11[1], P11[2], P10[0], P10[1], P10[2], [0, 0], [0, 0], [0, 0], 0.0);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(part), 1));
    g.setAttribute('aUV', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    return g;
  }
  function _makeLcg(seed) {
    var st = seed >>> 0;
    return function () {
      st = (Math.imul(st, 1664525) + 1013904223) >>> 0;
      return st / 4294967296;
    };
  }
  function buildMeteorGeometry(count) {
    var n = count || 96;
    var pos = new Float32Array(n * 3), ph = new Float32Array(n);
    var sp = new Float32Array(n), sz = new Float32Array(n), sd = new Float32Array(n);
    var rnd = _makeLcg(0x9E3779B9);
    for (var i = 0; i < n; i++) {
      var a = rnd() * Math.PI * 2, rho = Math.sqrt(rnd()) * 0.5;
      pos[i * 3 + 0] = Math.cos(a) * rho;
      pos[i * 3 + 1] = rnd() - 0.5;
      pos[i * 3 + 2] = Math.sin(a) * rho;
      ph[i] = rnd();
      sp[i] = 0.55 + rnd() * 0.90;
      sz[i] = 0.55 + rnd() * 0.85;
      sd[i] = rnd();
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    g.setAttribute('aSpeed', new THREE.BufferAttribute(sp, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
    return g;
  }

  function buildWarpStreaksGeometry(count, box) {
    var n = count || 280;
    var b = box || 14000;
    var pos = new Float32Array(n * 4 * 3);
    var end = new Float32Array(n * 4);
    var side = new Float32Array(n * 4);
    var seed = new Float32Array(n * 4);
    var col = new Float32Array(n * 4 * 3);
    var idx = new Uint16Array(n * 6);
    var rnd = _makeLcg(0x51F15E21);
    var palette = [
      [0.24, 0.68, 1.00],
      [0.42, 0.92, 1.00],
      [0.96, 0.93, 0.88],
      [1.00, 0.72, 0.24],
      [0.56, 0.66, 1.00]
    ];
    for (var i = 0; i < n; i++) {
      var px = (rnd() - 0.5) * b;
      var py = (rnd() - 0.5) * b;
      var pz = (rnd() - 0.5) * b;
      var sd = rnd();
      var tc = palette[(rnd() * palette.length) | 0];
      var br = 0.72 + rnd() * 0.58;
      var cr = tc[0] * br, cg = tc[1] * br, cb = tc[2] * br;
      var v0 = i * 4;
      for (var k = 0; k < 4; k++) {
        var vi = v0 + k;
        pos[vi * 3] = px; pos[vi * 3 + 1] = py; pos[vi * 3 + 2] = pz;
        end[vi] = (k >= 2) ? 1.0 : 0.0;
        side[vi] = (k === 0 || k === 2) ? -1.0 : 1.0;
        seed[vi] = sd;
        col[vi * 3] = cr; col[vi * 3 + 1] = cg; col[vi * 3 + 2] = cb;
      }
      var ii = i * 6;
      idx[ii] = v0; idx[ii + 1] = v0 + 1; idx[ii + 2] = v0 + 2;
      idx[ii + 3] = v0 + 1; idx[ii + 4] = v0 + 3; idx[ii + 5] = v0 + 2;
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
  }

  function createOrigamiCraneGeometry() {
    var geo = new THREE.BufferGeometry();
    // 18 triangles * 3 vertices * 3 floats = 162 floats
    var posArr = new Float32Array(162);
    var normArr = new Float32Array(162);
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    return geo;
  }

  // Build 218: Pre-allocated crane vertex table + triangle index table (zero GC in updateCraneVertices)
  // Indices: 0:nose 1:spineTop 2:spineBack 3:tail 4:wrl 5:wrr 6:wtl 7:wtr
  //          8:belly 9:keelF 10:keelB 11:fl 12:fr 13:finl 14:finr 15:hl 16:hr
  var _CRANE_V = new Float32Array([
    0, 0, -30,      // 0 nose
    0, 5.2, -7,     // 1 spineTop
    0, 4.2, 13,     // 2 spineBack
    0, -1, 27,      // 3 tail
    -9, 1.2, -4,    // 4 wrl
    9, 1.2, -4,     // 5 wrr
    -34, 0, 14,     // 6 wtl (y = flap * 11.5)
    34, 0, 14,      // 7 wtr (y = flap * 11.5)
    0, -5.0, -3,    // 8 belly
    0, -3.0, -15,   // 9 keelF
    0, -3.0, 11,    // 10 keelB
    -21, 0, 5,      // 11 fl (y = flap * 8.2)
    21, 0, 5,       // 12 fr (y = flap * 8.2)
    -5, 8.2, 22,    // 13 finl
    5, 8.2, 22,     // 14 finr
    -13, 0, 19,     // 15 hl
    13, 0, 19       // 16 hr
  ]);
  var _CRANE_TRI_IDX = new Uint8Array([
    0, 1, 4,   1, 2, 4,   2, 6, 4,
    0, 5, 1,   1, 5, 2,   2, 5, 7,
    0, 9, 8,   9, 10, 8,
    10, 4, 8,  10, 8, 5,
    6, 11, 4,  7, 5, 12,
    2, 13, 3,  2, 3, 14,
    3, 15, 13, 3, 14, 16,
    0, 8, 4,   0, 5, 8
  ]);

  function updateCraneVertices(geo, flap) {
    // Note: game +Z forward maps to Three.js -Z in local space when yaw=0!
    var v = _CRANE_V;
    var wy = flap * 11.5;
    var fy = flap * 8.2;
    v[6 * 3 + 1] = wy;
    v[7 * 3 + 1] = wy;
    v[11 * 3 + 1] = fy;
    v[12 * 3 + 1] = fy;
    var pos = geo.attributes.position.array;
    var nrm = geo.attributes.normal.array;
    var idx = _CRANE_TRI_IDX;
    var o = 0;
    for (var i = 0; i < idx.length; i += 3) {
      var ia = idx[i] * 3, ib = idx[i + 1] * 3, ic = idx[i + 2] * 3;
      var ax = v[ia], ay = v[ia + 1], az = v[ia + 2];
      var bx = v[ib], by = v[ib + 1], bz = v[ib + 2];
      var cx = v[ic], cy = v[ic + 1], cz = v[ic + 2];
      pos[o] = ax; pos[o + 1] = ay; pos[o + 2] = az;
      pos[o + 3] = bx; pos[o + 4] = by; pos[o + 5] = bz;
      pos[o + 6] = cx; pos[o + 7] = cy; pos[o + 8] = cz;
      var ux = bx - ax, uy = by - ay, uz = bz - az;
      var vx = cx - ax, vy = cy - ay, vz = cz - az;
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      // Ensure upward-ish crease normal consistency for double-sided lighting
      nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz;
      nrm[o + 3] = nx; nrm[o + 4] = ny; nrm[o + 5] = nz;
      nrm[o + 6] = nx; nrm[o + 7] = ny; nrm[o + 8] = nz;
      o += 9;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
  }

  // Module-level constants & helpers (zero per-frame allocation)
  var SKY_REGIONS = [
    { bw: 6.2, ns: 2.2, dk: 0.20, bright: 0.88 },   // 0 近星海：深邃宇宙底色、清澈窄带
    { bw: 2.0, ns: 4.8, dk: 0.28, bright: 1.05 },   // 1 星云带：宽带、细颗粒、星云主导
    { bw: 11.5, ns: 8.6, dk: 0.72, bright: 0.82 },  // 2 陨石带：极窄高频尘埃带
    { bw: 1.35, ns: 1.95, dk: 0.05, bright: 1.18 }, // 3 星系核：宽金带、低尘埃
    { bw: 4.6, ns: 3.6, dk: 0.54, bright: 0.65 }    // 4 事件视界：极暗深空、保留星云层次
  ];
  var _EMPTY_ARR = [];
  function _cmpCandDist(a, b) { return (a.score - b.score) || (a.dist - b.dist); }
  function _cmpPulsarDist(a, b) { return a.d - b.d; }
  function _isMobileEnv() {
    return !!(window._isMobileDevice || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '')));
  }
  function _disposeSceneTree(root) {
    if (!root || typeof root.traverse !== 'function') return;
    var geos = new Set();
    var mats = new Set();
    root.traverse(function (obj) {
      if (obj.geometry && typeof obj.geometry.dispose === 'function' && !geos.has(obj.geometry)) {
        geos.add(obj.geometry);
        try { obj.geometry.dispose(); } catch (_) {}
      }
      if (obj.material) {
        var mList = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (var i = 0; i < mList.length; i++) {
          var m = mList[i];
          if (m && typeof m.dispose === 'function' && !mats.has(m)) {
            mats.add(m);
            try { m.dispose(); } catch (_) {}
          }
        }
      }
    });
    while (root.children && root.children.length > 0) {
      root.remove(root.children[0]);
    }
  }

  var Engine = {
    enabled: true,
    inited: false,
    failed: false,
    canvas: null,
    renderer: null,
    scene: null,
    cam: null,
    dpr: 1.5,
    _dtEma: 16.6,
    _mobDprCap: 1.85,
    _mobDprMax: 2.0,
    _dprHoldFrames: 0,
    _dprOverFrames: 0,
    _dprGoodFrames: 0,
    _bloomOverFrames: 0,
    _watchdogArm: 0,
    _watchdogChecked: false,
    _initGen: 0,
    _warpFx: 0.0,
    _slingFx: 0.0,
    _isLdrFbo: 0.0,
    sunDir: new THREE.Vector3(0.74, 0.34, 0.58).normalize(),
    // Post-processing FBOs
    useBloom: false,
    rtScene: null,
    rtBloomA: null,
    rtBloomB: null,
    postScene: null,
    postCam: null,
    postQuad: null,
    matPrefilter: null,
    matBlur: null,
    matComposite: null,
    // Scene pools
    skyDome: null,
    starPoints: null,
    warpStreaks: null,
    planetPool: [],
    galaxyPool: [],
    stationPool: [],
    // Build 214 W10: 三种深空奇观的对象池（总增量 4 draw call）
    meteorPool: [],
    pulsarPool: [],
    dysonPool: [],
    gatePool: [],
    relicPool: [],
    craneMeshes: [],
    trailLines: [],
    trailHist: [],
    escortMeshes: [],
    bhGroup: null,
    tractorLine: null,
    slingshotLine: null,
    mothershipProto: null,
    _camMat: new THREE.Matrix4(),
    _tmpTipV: new THREE.Vector3(),
    _cands: [],
    _candPool: [],
    _galCands: [],
    _galCandPool: [],
    _pulsarCands: [],
    _pulsarCandPool: [],
    _placed: [],

    toggle: function () {
      if (!this.enabled && this.failed) {
        this.failed = false;
        this.inited = false;
      }
      this.enabled = !this.enabled;
      if (this.canvas) this.canvas.style.display = this.enabled ? 'block' : 'none';
      if (window.LivingPlanetEngine) window.LivingPlanetEngine.enabled = !this.enabled;
      return this.enabled;
    },

    init: function () {
      if (this.inited) return !this.failed;
      this._initGen = (this._initGen || 0) + 1;
      // Build 217 + Build 236: 重建前释放旧场景/后处理网格材质与 FBO，并清空全部 12 个场景对象池，
      // 防止 webglcontextrestored 或失败后重试重建 Scene 时泄漏 GPU 缓冲/着色器或操作游离 Mesh。
      _disposeSceneTree(this.scene);
      _disposeSceneTree(this.postScene);
      try { if (this.matPrefilter) this.matPrefilter.dispose(); } catch (_) {}
      try { if (this.matBlur) this.matBlur.dispose(); } catch (_) {}
      try { if (this.matComposite) this.matComposite.dispose(); } catch (_) {}
      this.scene = null;
      this.postScene = null;
      this.postCam = null;
      this.postQuad = null;
      this.matPrefilter = null;
      this.matBlur = null;
      this.matComposite = null;
      try { if (this.rtScene) this.rtScene.dispose(); } catch (_) {}
      try { if (this.rtBloomA) this.rtBloomA.dispose(); } catch (_) {}
      try { if (this.rtBloomB) this.rtBloomB.dispose(); } catch (_) {}
      this.rtScene = null; this.rtBloomA = null; this.rtBloomB = null; this.useBloom = false;
      this.planetPool.length = 0;
      this.galaxyPool.length = 0;
      this.stationPool.length = 0;
      this.meteorPool.length = 0;
      this.pulsarPool.length = 0;
      this.dysonPool.length = 0;
      this.gatePool.length = 0;
      this.relicPool.length = 0;
      this.craneMeshes.length = 0;
      this.trailLines.length = 0;
      this.trailHist.length = 0;
      this.escortMeshes.length = 0;
      this.bhGroup = null;
      this.skyDome = null;
      this.starPoints = null;
      this.warpStreaks = null;
      this.tractorLine = null;
      this.slingshotLine = null;
      this._dtEma = 16.6;
      this._mobDprMax = Math.min(2.6, Math.max(1.5, window.devicePixelRatio || 2.0));
      this._mobDprCap = Math.min(2.25, this._mobDprMax);
      this._dprHoldFrames = 0;
      this._dprOverFrames = 0;
      this._dprGoodFrames = 0;
      this._bloomOverFrames = 0;
      this._watchdogArm = 0;
      this._warpFx = 0.0;
      this._slingFx = 0.0;
      this._isLdrFbo = 0.0;
      // Build 215 W17：上下文丢失后 webglcontextrestored 会把 inited 置回 false，
      // 下一次 renderFrame 会再走一遍这里重新建 renderer。原来没有释放旧的，
      // 于是同一个 canvas 上会挂上第二个 WebGLRenderer —— 既泄漏，旧上下文
      // 也继续占着 GPU 资源。重启前先把它释放掉。
      if (this.renderer && typeof this.renderer.dispose === 'function') {
        try { this.renderer.dispose(); } catch (eDispose) {}
      }
      this.renderer = null;
      this.inited = true;
      try {
        var cv = document.getElementById('sf-gpu-stage');
        if (!cv) { this.failed = true; return false; }
        this.canvas = cv;
        var isMobInit = _isMobileEnv();
        var r = new THREE.WebGLRenderer({
          canvas: cv,
          antialias: true,
          alpha: false,
          precision: 'highp',
          powerPreference: 'high-performance',
          stencil: false,
          depth: true
        });
        if (r.debug) r.debug.checkShaderErrors = false;
        r.setClearColor(0x03060c, 1.0);
        r.autoClear = true;
        this.renderer = r;

        var self = this;
        if (!cv.__sfCtxBound) {
          cv.__sfCtxBound = true;
          cv.addEventListener('webglcontextlost', function (ev) {
            ev.preventDefault();
            self.failed = true;
            try { cv.style.display = 'none'; } catch (_) {}
          }, false);
          cv.addEventListener('webglcontextrestored', function () {
            self.failed = false;
            self.inited = false;
            self._gpuFrameN = 0;
            self._blackStage = 0;
            self._watchdogChecked = false;
          }, false);
        }

        var sc = new THREE.Scene();
        this.scene = sc;
        var cam = new THREE.PerspectiveCamera(45, window.innerWidth / Math.max(1, window.innerHeight), 14, 240000);
        cam.matrixAutoUpdate = false;
        this.cam = cam;

        // Lighting for 3D cranes, stations, and relics
        var amb = new THREE.HemisphereLight(0xa8c8ff, 0x162032, 0.72);
        sc.add(amb);
        var dir = new THREE.DirectionalLight(0xfff4e2, 1.55);
        dir.position.set(8000, 4200, 6200);
        sc.add(dir);
        var rim = new THREE.DirectionalLight(0x6ec8ff, 0.58);
        rim.position.set(-6000, -2400, -5000);
        sc.add(rim);

        this._gpuFrameN = 0;
        this._blackStage = 0;
        this._watchdogChecked = false;
        this._fc = {
          effDpr: 1.5, reqW: 800, reqH: 600, dtSec: 0.0166,
          ex: 0, ey: 0, ez: 0, focalScale: 1.0,
          bestM: null, bestMD: 1e9, bestD: null, bestDD: 1e9, bhFound: null
        };
        this._initSkyAndStars(sc, isMobInit);
        this._initPlanetAndGalaxyPools(sc, isMobInit);
        this._initBlackHole(sc);
        this._initFleetAndEscorts(sc);
        this._initGatesRelicsAndStations(sc);
        this._initWondersAndPost(sc, isMobInit);
        return true;
      } catch (err) {
        console.warn('[StarfieldGPURendererV3] Init fallback:', err);
        this.failed = true;
        try { if (this.canvas) this.canvas.style.display = 'none'; } catch (_) {}
        return false;
      }
    },

    _initSkyAndStars: function (sc, isMobInit) {
        // 1. 360° Sky Dome
        var skyMat = new THREE.ShaderMaterial({
          vertexShader: SKY_VERT,
          fragmentShader: SKY_FRAG,
          side: THREE.BackSide,
          depthWrite: false,
          uniforms: {
            uTime: { value: 0 },
            uSkyTint: { value: new THREE.Vector3(0.02, 0.04, 0.08) },
            uNebulaA: { value: new THREE.Vector3(0.08, 0.22, 0.42) },
            uNebulaB: { value: new THREE.Vector3(0.32, 0.16, 0.36) },
            uBandW: { value: 5.2 }, uNoiseScale: { value: 2.8 }, uDustK: { value: 0.58 },
            uSkyBright: { value: 1.0 }
          }
        });
        this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(190000, 32, 24), skyMat);
        this.skyDome.frustumCulled = false;
        this.skyDome.renderOrder = -100;
        sc.add(this.skyDome);

        // 2. Modulo-Wrapped 3D Twinkling Stars (mobile GPU vertex budget tuned)
        var starN = isMobInit ? 2600 : 8000;
        var sBox = 38000;
        var sPos = new Float32Array(starN * 3);
        var sCol = new Float32Array(starN * 3);
        var sSize = new Float32Array(starN);
        var sPhase = new Float32Array(starN);
        var srng = _makeLcg(2463534242);
        var starTints = [
          [0.68, 0.80, 1.00], [0.86, 0.92, 1.00], [1.00, 0.98, 0.94],
          [1.00, 0.88, 0.68], [1.00, 0.72, 0.48]
        ];
        for (var si = 0; si < starN; si++) {
          sPos[si*3] = (srng() - 0.5) * sBox;
          sPos[si*3+1] = (srng() - 0.5) * sBox;
          sPos[si*3+2] = (srng() - 0.5) * sBox;
          var tc = starTints[Math.floor(srng() * starTints.length)];
          var br = 0.55 + Math.pow(srng(), 2.2) * 1.15;
          sCol[si*3] = tc[0] * br; sCol[si*3+1] = tc[1] * br; sCol[si*3+2] = tc[2] * br;
          sSize[si] = 0.8 + Math.pow(srng(), 3.2) * 3.4;
          sPhase[si] = srng() * 6.283;
        }
        var starGeo = new THREE.BufferGeometry();
        starGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
        starGeo.setAttribute('aColor', new THREE.BufferAttribute(sCol, 3));
        starGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
        starGeo.setAttribute('aPhase', new THREE.BufferAttribute(sPhase, 1));
        var starMat = new THREE.ShaderMaterial({
          vertexShader: STAR_VERT,
          fragmentShader: STAR_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uTime: { value: 0 },
            uWarp: { value: 0 },
            uDpr: { value: 1.5 },
            uFocalScale: { value: 1.0 },
            uCamPos: { value: new THREE.Vector3() },
            uBox: { value: sBox }
          }
        });
        this.starPoints = new THREE.Points(starGeo, starMat);
        this.starPoints.frustumCulled = false;
        this.starPoints.renderOrder = -90;
        sc.add(this.starPoints);

        // 2b. Pre-allocated Zero-GC Radial Warp Streaks (cruise flow + hyperspace/slingshot burst)
        var wBox = 14000;
        var streakGeo = buildWarpStreaksGeometry(isMobInit ? 160 : 400, wBox);
        var streakMat = new THREE.ShaderMaterial({
          vertexShader: WARP_STREAK_VERT,
          fragmentShader: WARP_STREAK_FRAG,
          side: THREE.DoubleSide,
          transparent: true,
          depthWrite: false,
          depthTest: true,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uCamPos: { value: new THREE.Vector3() },
            uForward: { value: new THREE.Vector3(0, 0, -1) },
            uBox: { value: wBox },
            uWarpFx: { value: 0.0 },
            uSlingFx: { value: 0.0 },
            uTime: { value: 0.0 },
            uDpr: { value: 1.5 },
            uRes: { value: new THREE.Vector2(window.innerWidth || 800, window.innerHeight || 600) },
            uInvRes: { value: new THREE.Vector2(1 / Math.max(1, window.innerWidth || 800), 1 / Math.max(1, window.innerHeight || 600)) }
          }
        });
        this.warpStreaks = new THREE.Mesh(streakGeo, streakMat);
        this.warpStreaks.frustumCulled = false;
        this.warpStreaks.renderOrder = -50;
        sc.add(this.warpStreaks);
    },

    _initPlanetAndGalaxyPools: function (sc, isMobInit) {

        // 3. Shared Planet Geometries & Pre-Allocated Pool (mobile tessellation tuned for GPU fill/vertex load)
        var shSphere = new THREE.SphereGeometry(1, isMobInit ? 64 : 96, isMobInit ? 44 : 64);
        var shAtmo = new THREE.SphereGeometry(1.135, isMobInit ? 44 : 64, isMobInit ? 32 : 48);
        var shRing = new THREE.RingGeometry(1.26, 2.38, isMobInit ? 96 : 128, isMobInit ? 1 : 3);
        var shRing2 = new THREE.RingGeometry(2.52, 2.88, isMobInit ? 40 : 80, 1);
        var shMoon = new THREE.SphereGeometry(1, isMobInit ? 16 : 24, isMobInit ? 12 : 18);
        var shWonder = new THREE.TorusGeometry(1.19, 0.008, 8, isMobInit ? 64 : 96);
        var shCyberRing = new THREE.TorusGeometry(1.30, 0.020, 8, isMobInit ? 48 : 64);
        var moonMat = new THREE.MeshStandardMaterial({ color: 0xbac4d0, roughness: 0.86, metalness: 0.08 });
        var wonderMat = new THREE.MeshBasicMaterial({ color: 0xf4d06f, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false });
        var cyberRingMat = new THREE.MeshBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.58, blending: THREE.AdditiveBlending, depthWrite: false });

        function buildBeltMerged(protoGeo, count, rMin, rMax, yAmp, sMin, sMax, seedMul) {
          var srcPos = protoGeo.attributes.position;
          var srcIdx = protoGeo.index;
          var posArr = [], tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), tmpP = new THREE.Vector3(), tmpS = new THREE.Vector3();
          var vTmp = new THREE.Vector3();
          for (var bi = 0; bi < count; bi++) {
            var ang = (bi / count) * Math.PI * 2 + Math.sin(bi * seedMul) * 0.22;
            var radB = rMin + ((bi * 37 % 100) / 100) * (rMax - rMin);
            var yB = Math.sin(bi * 2.3 + seedMul) * yAmp;
            var scB = sMin + ((bi * 53 % 100) / 100) * (sMax - sMin);
            tmpP.set(Math.cos(ang) * radB, yB, Math.sin(ang) * radB);
            tmpE.set(bi * 0.9, -ang, bi * 0.5);
            tmpQ.setFromEuler(tmpE);
            tmpS.set(scB, scB * 1.35, scB);
            tmpM.compose(tmpP, tmpQ, tmpS);
            if (srcIdx) {
              for (var ii = 0; ii < srcIdx.count; ii++) {
                vTmp.fromBufferAttribute(srcPos, srcIdx.getX(ii)).applyMatrix4(tmpM);
                posArr.push(vTmp.x, vTmp.y, vTmp.z);
              }
            } else {
              for (var vi = 0; vi < srcPos.count; vi++) {
                vTmp.fromBufferAttribute(srcPos, vi).applyMatrix4(tmpM);
                posArr.push(vTmp.x, vTmp.y, vTmp.z);
              }
            }
          }
          var merged = new THREE.BufferGeometry();
          merged.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
          merged.computeVertexNormals();
          return merged;
        }
        var _octaProto = new THREE.OctahedronGeometry(1, 0);
        var shCrystalBelt = buildBeltMerged(_octaProto, 8, 1.36, 1.56, 0.18, 0.055, 0.095, 1.7);
        _octaProto.dispose();
        var _dodProto = new THREE.DodecahedronGeometry(1, 0);
        var shDebrisBelt = buildBeltMerged(_dodProto, 26, 1.14, 1.82, 0.38, 0.045, 0.155, 2.9);
        _dodProto.dispose();
        var crystalBeltMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false });
        var debrisBeltMat = new THREE.MeshStandardMaterial({ color: 0x0c0b0e, emissive: 0x5c1404, emissiveIntensity: 0.22, roughness: 0.96, metalness: 0.06, flatShading: true });

        for (var pi = 0; pi < 24; pi++) {
          var pGroup = new THREE.Group();
          pGroup.visible = false;
          var pUniforms = {
            uTime: { value: 0 }, uSeed: { value: 1.0 }, uStyle: { value: 0 }, uManif: { value: 0 },
            uSeaLevel: { value: 0.5 }, uCloudCov: { value: 0.5 }, uFade: { value: 1.0 },
            uGeoScale: { value: 1.0 }, uHueShift: { value: 0.0 }, uHasRing: { value: 0.0 }, uScreenPx: { value: 96.0 },
            uSunDir: { value: this.sunDir },
            uColDeep: { value: new THREE.Vector3() }, uColShallow: { value: new THREE.Vector3() },
            uColLow: { value: new THREE.Vector3() }, uColHigh: { value: new THREE.Vector3() },
            uColAtmo: { value: new THREE.Vector3() }, uColNight: { value: new THREE.Vector3() },
            uColCloud: { value: new THREE.Vector3(0.95, 0.98, 1.0) }
          };
          var pMat = new THREE.ShaderMaterial({
            vertexShader: PLANET_VERT,
            fragmentShader: isMobInit ? PLANET_FRAG_MOB : PLANET_FRAG,
            transparent: true,
            depthWrite: true,
            depthTest: true,
            uniforms: pUniforms
          });
          var pBody = new THREE.Mesh(shSphere, pMat);
          pBody.renderOrder = 1;
          pBody.frustumCulled = false;
          pGroup.add(pBody);

          var aMat = new THREE.ShaderMaterial({
            vertexShader: ATMO_VERT,
            fragmentShader: ATMO_FRAG,
            side: THREE.BackSide,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            blending: THREE.AdditiveBlending,
            uniforms: {
              uSunDir: { value: this.sunDir },
              uColAtmo: { value: new THREE.Vector3(0.32, 0.72, 1.0) },
              uIntensity: { value: 0.95 }
            }
          });
          var pAtmo = new THREE.Mesh(shAtmo, aMat);
          pAtmo.renderOrder = 3;
          pAtmo.frustumCulled = false;
          pGroup.add(pAtmo);

          var rMat = new THREE.ShaderMaterial({
            vertexShader: RING_VERT,
            fragmentShader: RING_FRAG,
            side: THREE.DoubleSide,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            uniforms: {
              uPlanetCenter: { value: new THREE.Vector3() },
              uPlanetRadius: { value: 1000 },
              uRingBounds: { value: new THREE.Vector2(1.26, 2.38) },
              uSunDir: { value: this.sunDir },
              uRingColA: { value: new THREE.Vector3(0.86, 0.80, 0.68) },
              uRingColB: { value: new THREE.Vector3(0.46, 0.52, 0.60) },
              uFade: { value: 1.0 }
            }
          });
          var pRing = new THREE.Mesh(shRing, rMat);
          pRing.renderOrder = 2;
          pRing.frustumCulled = false;
          pRing.rotation.x = Math.PI * 0.5 - 0.34;
          pRing.rotation.y = 0.22;
          pGroup.add(pRing);

          var rMat2 = new THREE.ShaderMaterial({
            vertexShader: RING_VERT,
            fragmentShader: RING_FRAG,
            side: THREE.DoubleSide,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            uniforms: {
              uPlanetCenter: { value: new THREE.Vector3() },
              uPlanetRadius: { value: 1000 },
              uRingBounds: { value: new THREE.Vector2(2.52, 2.88) },
              uSunDir: { value: this.sunDir },
              uRingColA: { value: new THREE.Vector3(0.86, 0.80, 0.68) },
              uRingColB: { value: new THREE.Vector3(0.46, 0.52, 0.60) },
              uFade: { value: 0.72 }
            }
          });
          var pRing2 = new THREE.Mesh(shRing2, rMat2);
          pRing2.renderOrder = 2;
          pRing2.frustumCulled = false;
          pRing2.rotation.x = Math.PI * 0.5 - 0.34;
          pRing2.rotation.y = 0.22;
          pRing2.visible = false;
          pGroup.add(pRing2);

          var pWonder = new THREE.Mesh(shWonder, wonderMat);
          pWonder.renderOrder = 4;
          pWonder.frustumCulled = false;
          pWonder.rotation.x = Math.PI * 0.42;
          pGroup.add(pWonder);

          var pCyberRing = new THREE.Mesh(shCyberRing, cyberRingMat);
          pCyberRing.renderOrder = 4;
          pCyberRing.frustumCulled = false;
          pCyberRing.rotation.set(Math.PI * 0.28, 0.55, 0.18);
          pCyberRing.visible = false;
          pGroup.add(pCyberRing);

          var pCrystalBelt = new THREE.Mesh(shCrystalBelt, crystalBeltMat);
          pCrystalBelt.renderOrder = 4;
          pCrystalBelt.frustumCulled = false;
          pCrystalBelt.visible = false;
          pGroup.add(pCrystalBelt);

          var pDebrisBelt = new THREE.Mesh(shDebrisBelt, debrisBeltMat);
          pDebrisBelt.renderOrder = 4;
          pDebrisBelt.frustumCulled = false;
          pDebrisBelt.visible = false;
          pGroup.add(pDebrisBelt);

          var m1 = new THREE.Mesh(shMoon, moonMat);
          var m2 = new THREE.Mesh(shMoon, moonMat);
          m1.frustumCulled = false;
          m2.frustumCulled = false;
          pGroup.add(m1);
          pGroup.add(m2);

          sc.add(pGroup);
          this.planetPool.push({
            group: pGroup, body: pBody, atmo: pAtmo, ring: pRing, ring2: pRing2,
            wonder: pWonder, cyberRing: pCyberRing, crystalBelt: pCrystalBelt, debrisBelt: pDebrisBelt,
            m1: m1, m2: m2, pU: pUniforms, aU: aMat.uniforms, rU: rMat.uniforms, rU2: rMat2.uniforms
          });
        }

        // 4. Gargantua Supermassive Black Hole Group (Build 223: 单公告板解析引力弯曲黑洞)
    },

    _initBlackHole: function (sc) {
        var shSphere = new THREE.SphereGeometry(1, 24, 18);
        var bhG = new THREE.Group();
        bhG.visible = false;
        var bhCore = new THREE.Mesh(shSphere, new THREE.MeshBasicMaterial({ color: 0x000000 }));
        bhCore.visible = false;
        bhG.add(bhCore);
        var bhDiskMat = new THREE.ShaderMaterial({
          vertexShader: RING_VERT,
          fragmentShader: BH_DISK_FRAG,
          side: THREE.DoubleSide,
          transparent: true,
          depthWrite: false,
          uniforms: { uTime: { value: 0 }, uFade: { value: 1.0 }, uLensMode: { value: 0.0 } }
        });
        var bhDisk = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 11.0), bhDiskMat);
        bhDisk.renderOrder = 1;
        bhDisk.frustumCulled = false;
        bhG.add(bhDisk);
        var bhHalo = new THREE.Object3D();
        bhHalo.visible = false;
        bhG.add(bhHalo);
        sc.add(bhG);
        this.bhGroup = { group: bhG, core: bhCore, disk: bhDisk, halo: bhHalo,
                         mat: bhDiskMat, haloMat: null };
        this._bhScreen = this._bhScreen || new THREE.Vector3(0.5, 0.5, 0.0);
        this._bhProj = this._bhProj || new THREE.Vector3();

        // 5. Spiral Galaxy Pool (12 galaxies)
        var galGeo = new THREE.PlaneGeometry(2, 2);
        for (var gi = 0; gi < 12; gi++) {
          var gMat = new THREE.ShaderMaterial({
            vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: GALAXY_FRAG,
            side: THREE.DoubleSide,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            uniforms: {
              uColCore: { value: new THREE.Vector3(1.0, 0.86, 0.62) },
              uColArm: { value: new THREE.Vector3(0.45, 0.72, 1.0) },
              uFade: { value: 1.0 },
              uTime: { value: 0 }
            }
          });
          var gm = new THREE.Mesh(galGeo, gMat);
          gm.visible = false;
          gm.frustumCulled = false;
          sc.add(gm);
          this.galaxyPool.push(gm);
        }
    },

    _initFleetAndEscorts: function (sc) {

        // 6. 14 Origami Cranes + Luminous HDR Wingtip Trails + 3 Escort Mini-Orbs
        for (var ci = 0; ci < 16; ci++) {
          var cGeo = createOrigamiCraneGeometry();
          updateCraneVertices(cGeo, 0);
          var isLead = (ci === 0);
          var cMat = new THREE.MeshStandardMaterial({
            color: isLead ? 0xf6ede0 : 0xd8e4f2,
            emissive: isLead ? 0xd97736 : 0x26486b,
            emissiveIntensity: isLead ? 0.24 : 0.11,
            roughness: 0.34,
            metalness: 0.34,
            side: THREE.DoubleSide,
            flatShading: true
          });
          var cm = new THREE.Mesh(cGeo, cMat);
          cm.visible = false;
          cm.frustumCulled = false;
          sc.add(cm);
          this.craneMeshes.push(cm);

          // Build 212 第二波 A3: 原来每只鹤只有一条 THREE.Line 中心尾迹（折线、无渐隐、看不出速度感）。
          // 改为左右翼尖各一条柔光光带：逐点 age 缩放 + 曲速档位拉长 + 颜色跟随 FleetCustomizer。
          for (var side = 0; side < 2; side++) {
            var TRAIL_N = 28;
            var tPts = new Float32Array(TRAIL_N * 3);
            var tAge = new Float32Array(TRAIL_N);
            for (var ai = 0; ai < TRAIL_N; ai++) tAge[ai] = 1.0;
            var tGeo = new THREE.BufferGeometry();
            tGeo.setAttribute('position', new THREE.BufferAttribute(tPts, 3));
            tGeo.setAttribute('aAge', new THREE.BufferAttribute(tAge, 1));
            var tMat = new THREE.ShaderMaterial({
              vertexShader: TRAIL_VERT,
              fragmentShader: TRAIL_FRAG,
              uniforms: {
                uSize: { value: isLead ? 1.10 : 0.82 },
                uScale: { value: 430 },
                uWarp: { value: 0 },
                uColor: { value: new THREE.Color(isLead ? 0xf8d57e : 0x7dd3fc) },
                uOpacity: { value: isLead ? 0.92 : 0.58 }
              },
              transparent: true,
              depthWrite: false,
              blending: THREE.AdditiveBlending
            });
            var tLine = new THREE.Points(tGeo, tMat);
            tLine.visible = false;
            tLine.frustumCulled = false;
            sc.add(tLine);
            this.trailLines.push(tLine);
            this.trailHist.push({ buf: new Float32Array(TRAIL_N * 3), head: 0, count: 0, cap: TRAIL_N });
          }
        }

        for (var ei = 0; ei < 4; ei++) {
          var eMat = new THREE.MeshStandardMaterial({
            color: 0x7dd3fc, emissive: 0x38bdf8, emissiveIntensity: 0.75, roughness: 0.2, metalness: 0.2
          });
          var em = new THREE.Mesh(new THREE.SphereGeometry(4.8, 20, 16), eMat);
          var eRing = new THREE.Mesh(
            new THREE.TorusGeometry(8.2, 0.35, 8, 36),
            new THREE.MeshBasicMaterial({ color: 0xf4d06f, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending })
          );
          eRing.rotation.x = Math.PI * 0.4;
          em.add(eRing);
          em.visible = false;
          sc.add(em);
          this.escortMeshes.push(em);
        }
    },

    _initGatesRelicsAndStations: function (sc) {
        var self = this;
        var initGen = this._initGen;

        // 7. Resonance Gates Pool (6 gates), Relic Beacons (6), Stations (3), Tractor & Slingshot Lines
        var gateGeo = new THREE.TorusGeometry(1, 0.022, 12, 72);
        var gateInnerGeo = new THREE.TorusGeometry(0.80, 0.010, 8, 56);
        for (var rgi = 0; rgi < 6; rgi++) {
          var gGrp = new THREE.Group();
          var gM1 = new THREE.MeshBasicMaterial({ color: 0x8fd8c0, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
          var gM2 = new THREE.MeshBasicMaterial({ color: 0xf4d06f, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
          var gr1 = new THREE.Mesh(gateGeo, gM1);
          var gr2 = new THREE.Mesh(gateInnerGeo, gM2);
          gGrp.add(gr1); gGrp.add(gr2);
          gGrp.visible = false;
          sc.add(gGrp);
          this.gatePool.push({ group: gGrp, m1: gM1, m2: gM2, r2: gr2 });
        }

        var relicGeo = new THREE.OctahedronGeometry(1, 0);
        for (var rli = 0; rli < 6; rli++) {
          var rlMat = new THREE.MeshStandardMaterial({
            color: 0xf4d06f, emissive: 0xd97706, emissiveIntensity: 0.9, roughness: 0.15, metalness: 0.6, flatShading: true
          });
          var rlm = new THREE.Mesh(relicGeo, rlMat);
          rlm.visible = false;
          sc.add(rlm);
          this.relicPool.push(rlm);
        }

        for (var sti = 0; sti < 3; sti++) {
          var stGrp = new THREE.Group();
          var stRing1 = new THREE.Mesh(
            new THREE.TorusGeometry(260, 10, 12, 64),
            new THREE.MeshStandardMaterial({ color: 0x94a3b8, emissive: 0x38bdf8, emissiveIntensity: 0.45, roughness: 0.35, metalness: 0.7 })
          );
          var stRing2 = new THREE.Mesh(
            new THREE.TorusGeometry(185, 6, 10, 48),
            new THREE.MeshBasicMaterial({ color: 0xf4d06f, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending })
          );
          stGrp.add(stRing1); stGrp.add(stRing2);
          stGrp.visible = false;
          sc.add(stGrp);
          this.stationPool.push({ group: stGrp, r1: stRing1, r2: stRing2, hasHull: false });
        }

        // Parse embedded Mothership GLB asynchronously once for Supply Stations!
        if (window.__mothershipGLB && THREE.GLTFLoader) {
          try {
            var bin = atob(window.__mothershipGLB);
            var bytes = new Uint8Array(bin.length);
            for (var bi = 0; bi < bin.length; bi++) bytes[bi] = bin.charCodeAt(bi);
            new THREE.GLTFLoader().parse(bytes.buffer, '', function (gltf) {
              if (self._initGen !== initGen || self.scene !== sc || !self.renderer) return;
              var shipObj = gltf.scene || (gltf.scenes && gltf.scenes[0]);
              if (!shipObj) return;
              shipObj.traverse(function (o) {
                if (o.isMesh && o.material) {
                  if (o.material.color && o.material.color.convertLinearToSRGB) o.material.color.convertLinearToSRGB();
                  if (o.material.metalness !== undefined) o.material.metalness = Math.min(0.45, o.material.metalness);
                  if (o.material.emissive && o.material.emissive.getHex() !== 0) o.material.emissiveIntensity = 1.6;
                }
              });
              shipObj.scale.setScalar(4200);
              for (var si2 = 0; si2 < self.stationPool.length; si2++) {
                var clone = shipObj.clone(true);
                clone.position.set(0, 45, 0);
                self.stationPool[si2].group.add(clone);
                self.stationPool[si2].hasHull = true;
              }
              // Build 213 W6-d: 母舰 GLB 是异步解析的，这个回调晚于引擎 init 末尾那次
              // compile(sc, cam)。42 个外壳网格共用 5 个 doubleSided、非 flatShading 的
              // MeshStandardMaterial，首次进入视锥被绘制时才建 program —— bench_perf_gc
              // 剩下的那 +1 就是它（调用栈：WebGLProgram ← acquireProgram ← initMaterial
              // ← setProgram ← renderBufferDirect ← WebGLRenderer.render ← renderFrame）。
              // three 的 compile 对材质走 scene.traverse（不是 traverseVisible），
              // 所以 stationPool 此刻 visible=false 也能一次覆盖到。
              // Build 239: drop the full-scene compile+gl.finish() in this async GLB callback too.
              // Same reasoning as Build 231: it blocked the main thread on ANGLE/D3D11; the few new hull
              // materials compile lazily the first time they become visible.
            });
          } catch (e) {}
        }

        var tracGeo = new THREE.BufferGeometry();
        tracGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        this.tractorLine = new THREE.Line(tracGeo, new THREE.LineBasicMaterial({
          color: 0x38e4ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending
        }));
        this.tractorLine.visible = false;
        this.tractorLine.frustumCulled = false;
        sc.add(this.tractorLine);

        var slingPts = new Float32Array(64 * 3);
        var slingGeo = new THREE.BufferGeometry();
        slingGeo.setAttribute('position', new THREE.BufferAttribute(slingPts, 3));
        this.slingshotLine = new THREE.Line(slingGeo, new THREE.LineBasicMaterial({
          color: 0xf4d06f, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false
        }));
        this.slingshotLine.visible = false;
        this.slingshotLine.frustumCulled = false;
        sc.add(this.slingshotLine);
    },

    _initWondersAndPost: function (sc, isMobInit) {
        // 8. Multi-Pass GPU HDR Bloom Setup (with FBO Completeness Check & Safe Fallback)
        this.initPostPipeline(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1, isMobInit ? 1.25 : 2.0));

        // Build 213 W6: 预热编译全部已建材质与后处理 pass。
        try {
          // Build 214 W10-B: 流星雨池（1 槽 = 1 draw）。必须在 renderer.compile 之前建好。
          try {
            var meteorGeo = buildMeteorGeometry(96);
            var meteorMat = new THREE.ShaderMaterial({
              vertexShader: METEOR_VERT, fragmentShader: METEOR_FRAG,
              transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
              uniforms: {
                uTime: { value: 0 }, uFade: { value: 1.0 }, uOpacity: { value: 0.95 },
                uSpan: { value: 1.0 }, uRadius: { value: 1.0 }, uScale: { value: 430 },
                uIceCol: { value: new THREE.Vector3(0.78, 0.94, 1.00) },
                uTrailCol: { value: new THREE.Vector3(0.36, 0.62, 0.96) }
              }
            });
            var meteorPts = new THREE.Points(meteorGeo, meteorMat);
            meteorPts.visible = false;
            meteorPts.frustumCulled = false;
            sc.add(meteorPts);
            this.meteorPool.push({ points: meteorPts, U: meteorMat.uniforms });
            // Build 214 W10-A: 脉冲星池（2 槽）
            var pulsarGeo = buildPulsarGeometry(3, 10);
            for (var ps = 0; ps < 2; ps++) {
              var pGrp = new THREE.Group();
              pGrp.visible = false;
              var pMat = new THREE.ShaderMaterial({
                vertexShader: PULSAR_JET_VERT, fragmentShader: PULSAR_JET_FRAG,
                transparent: true, depthWrite: false, side: THREE.DoubleSide,
                blending: THREE.AdditiveBlending,
                uniforms: {
                  uTime: { value: 0 }, uFade: { value: 1.0 }, uSeed: { value: 0.0 },
                  uSpinPhase: { value: 0.0 },
                  uJetColA: { value: new THREE.Vector3(0.30, 0.62, 1.00) },
                  uJetColB: { value: new THREE.Vector3(0.88, 0.96, 1.00) },
                  uCoreCol: { value: new THREE.Vector3(0.72, 0.88, 1.00) }
                }
              });
              var pMesh = new THREE.Mesh(pulsarGeo, pMat);
              pMesh.frustumCulled = false;
              pGrp.add(pMesh);
              sc.add(pGrp);
              this.pulsarPool.push({ group: pGrp, mesh: pMesh, U: pMat.uniforms });
            }
            // Build 214 W10-C: 戴森环池（1 槽，TorusGeometry 2400 tri，1 draw）
            var dysonGeo = buildDysonGeometry();
            var dMat = new THREE.ShaderMaterial({
              vertexShader: RING_VERT, fragmentShader: DYSON_FRAG,
              transparent: true, depthWrite: false, side: THREE.DoubleSide,
              blending: THREE.AdditiveBlending,
              uniforms: {
                uTime: { value: 0 }, uFade: { value: 1.0 }, uSeed: { value: 0.0 },
                uArcStart: { value: new THREE.Vector3(0.00, 1.92, 4.10) },
                uArcLen: { value: new THREE.Vector3(0.93, 1.07, 0.88) },
                uMetalA: { value: new THREE.Vector3(0.92, 0.72, 0.28) },
                uMetalB: { value: new THREE.Vector3(0.42, 0.30, 0.12) },
                uPower: { value: new THREE.Vector3(1.00, 0.72, 0.24) },
                uLightDir: { value: new THREE.Vector3(0.4, 0.6, 0.7).normalize() }
              }
            });
            var dMesh = new THREE.Mesh(dysonGeo, dMat);
            dMesh.visible = false;
            dMesh.frustumCulled = false;
            sc.add(dMesh);
            this.dysonPool.push({ mesh: dMesh, U: dMat.uniforms });
          } catch (eMeteor) {}
          // Build 231: Skip synchronous full-scene compile + gl.finish() (was blocking desktop main thread 18.7s on ANGLE D3D11)
        } catch (e) {}
    },

    initPostPipeline: function (w, h, dpr) {
      try {
        var r = this.renderer;
        var gl = r.getContext();
        var isMob = !!(window._isMobileDevice || (typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '')));
        // Build 216: 移动端 Mali/Adreno WebView 上 RGBA16F(HalfFloatType) FBO 线性采样常出现静默全黑，
        // 移动端统一优先 UnsignedByteType（带宽减半且 100% 兼容）；桌面保留 HalfFloatType。
        var canHalf = !!(!isMob && r.capabilities && r.capabilities.isWebGL2 &&
          (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')));
        var texType = (canHalf && THREE.HalfFloatType) ? THREE.HalfFloatType : THREE.UnsignedByteType;

        var rtW = Math.max(4, Math.round(w * dpr));
        var rtH = Math.max(4, Math.round(h * dpr));
        var blW = isMob ? Math.max(2, Math.floor(rtW / 5)) : Math.max(2, rtW >> 2);
        var blH = isMob ? Math.max(2, Math.floor(rtH / 5)) : Math.max(2, rtH >> 2);

        var msaaSamples = (r.capabilities && r.capabilities.isWebGL2) ? 4 : 0;
        var testRT = new THREE.WebGLRenderTarget(rtW, rtH, {
          minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
          format: THREE.RGBAFormat, type: texType, depthBuffer: true, stencilBuffer: false,
          samples: msaaSamples
        });
        r.setRenderTarget(testRT);
        var status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        r.setRenderTarget(null);
        if (status !== gl.FRAMEBUFFER_COMPLETE && msaaSamples > 0) {
          testRT.dispose();
          testRT = new THREE.WebGLRenderTarget(rtW, rtH, {
            minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat, type: texType, depthBuffer: true, stencilBuffer: false,
            samples: 0
          });
          r.setRenderTarget(testRT);
          status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
          r.setRenderTarget(null);
        }
        if (status !== gl.FRAMEBUFFER_COMPLETE && texType !== THREE.UnsignedByteType) {
          testRT.dispose();
          texType = THREE.UnsignedByteType;
          testRT = new THREE.WebGLRenderTarget(rtW, rtH, {
            minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat, type: texType, depthBuffer: true, stencilBuffer: false,
            samples: 0
          });
          r.setRenderTarget(testRT);
          status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
          r.setRenderTarget(null);
        }
        if (status !== gl.FRAMEBUFFER_COMPLETE) {
          testRT.dispose();
          this.useBloom = false;
          return;
        }

        var bloomA = new THREE.WebGLRenderTarget(blW, blH, {
          minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
          format: THREE.RGBAFormat, type: texType, depthBuffer: false, stencilBuffer: false
        });
        var bloomB = new THREE.WebGLRenderTarget(blW, blH, {
          minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
          format: THREE.RGBAFormat, type: texType, depthBuffer: false, stencilBuffer: false
        });
        r.setRenderTarget(bloomA);
        var stA = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        r.setRenderTarget(bloomB);
        var stB = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        r.setRenderTarget(null);
        if (stA !== gl.FRAMEBUFFER_COMPLETE || stB !== gl.FRAMEBUFFER_COMPLETE) {
          testRT.dispose(); bloomA.dispose(); bloomB.dispose();
          this.useBloom = false;
          return;
        }

        this.rtScene = testRT;
        this.rtBloomA = bloomA;
        this.rtBloomB = bloomB;
        this._isLdrFbo = (texType === THREE.UnsignedByteType) ? 1.0 : 0.0;

        this.postScene = new THREE.Scene();
        this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        this.matPrefilter = new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: BLOOM_PREFILTER_FRAG,
          depthTest: false, depthWrite: false,
          uniforms: {
            tDiffuse: { value: null },
            uTexel: { value: new THREE.Vector2(1 / rtW, 1 / rtH) },
            uIsLdr: { value: this._isLdrFbo }
          }
        });
        this.matBlur = new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: BLOOM_BLUR_FRAG,
          depthTest: false, depthWrite: false,
          uniforms: { tDiffuse: { value: null }, uStep: { value: new THREE.Vector2(1 / blW, 0) } }
        });
        this.matComposite = new THREE.ShaderMaterial({
          vertexShader: QUAD_VERT, fragmentShader: isMob ? COMPOSITE_FRAG_MOB : COMPOSITE_FRAG,
          depthTest: false, depthWrite: false,
          uniforms: {
            tScene: { value: this.rtScene.texture },
            tBloom: { value: this.rtBloomB.texture },
            uBloomStrength: { value: 0.72 },
            uWarpFx: { value: 0.0 },
            uSlingFx: { value: 0.0 },
            uAspect: { value: w / Math.max(1, h) },
            uTime: { value: 0.0 },
            uBhScreen: { value: new THREE.Vector3(0.5, 0.5, 0.0) },
            uBhRadius: { value: 0.0 },
            uFlashCol: { value: new THREE.Vector3(1, 0.96, 0.88) },
            uFlashAmt: { value: 0.0 },
            uTexel: { value: new THREE.Vector2(1 / rtW, 1 / rtH) },
            uSharpness: { value: isMob ? 0.18 : 0.22 }
          }
        });
        this.postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.matComposite);
        this.postQuad.frustumCulled = false;
        this.postScene.add(this.postQuad);
        this.useBloom = true;
      } catch (e) {
        this.useBloom = false;
      }
    },

    resize: function (w, h, gameDpr) {
      if (!this.inited || this.failed || !this.renderer) return;
      var isMob = _isMobileEnv();
      var maxDpr = isMob ? (this._mobDprCap || 2.25) : 2.0;
      var effDpr = Math.min(Math.max(gameDpr || (isMob ? 2.25 : 1.5), 1.0), maxDpr);
      this.dpr = effDpr;
      this.renderer.setPixelRatio(effDpr);
      this.renderer.setSize(w, h, false);
      this._watchdogArm = 16;
      if (this.useBloom && this.rtScene) {
        var rtW = Math.max(4, Math.round(w * effDpr));
        var rtH = Math.max(4, Math.round(h * effDpr));
        var blW = isMob ? Math.max(2, Math.floor(rtW / 5)) : Math.max(2, rtW >> 2);
        var blH = isMob ? Math.max(2, Math.floor(rtH / 5)) : Math.max(2, rtH >> 2);
        this.rtScene.setSize(rtW, rtH);
        this.rtBloomA.setSize(blW, blH);
        this.rtBloomB.setSize(blW, blH);
        this.matPrefilter.uniforms.uTexel.value.set(1 / rtW, 1 / rtH);
        if (this.matComposite && this.matComposite.uniforms && this.matComposite.uniforms.uTexel) {
          this.matComposite.uniforms.uTexel.value.set(1 / rtW, 1 / rtH);
        }
        try {
          var glR = this.renderer.getContext();
          this.renderer.setRenderTarget(this.rtScene);
          var stR = glR.checkFramebufferStatus(glR.FRAMEBUFFER);
          this.renderer.setRenderTarget(null);
          if (stR !== glR.FRAMEBUFFER_COMPLETE) this.useBloom = false;
        } catch (_) {}
      }
    },

    captureToCanvas: function (ctx2d, targetW, targetH) {
      // Build 214 W8: 原来这里是静默 return —— 调用方无法区分「画成功了」和
      // 「引擎没初始化/没跑过帧」两种情况，于是导出可能悄悄产出全黑图。
      // 现在返回 boolean，让 exportWallpaper 能判断并给出提示。
      if (!this.inited || this.failed || !this.renderer || !this._lastEnv) return false;
      if (!this.renderFrame(this._lastEnv)) return false;
      try {
        ctx2d.drawImage(this.renderer.domElement, 0, 0, targetW, targetH);
        return true;
      } catch (e) { return false; }
    },

    renderFrame: function (env) {
      if (!this.enabled) return false;
      if (!this.inited && !this.init()) return false;
      if (this.failed || !this.renderer) {
        try { if (this.canvas && this.canvas.style.display !== 'none') this.canvas.style.display = 'none'; } catch (_) {}
        return false;
      }
      try {
        var _glCtx = this.renderer.getContext();
        if (_glCtx && _glCtx.isContextLost && _glCtx.isContextLost()) {
          this.failed = true;
          if (this.canvas) this.canvas.style.display = 'none';
          return false;
        }
      } catch (_) {}
      if (window.SFSurface && window.SFSurface.isActive && window.SFSurface.isActive()) {
        if (this.canvas.style.display !== 'none') this.canvas.style.display = 'none';
        return false;
      }
      if (this.canvas.style.display === 'none') this.canvas.style.display = 'block';

      try {
        var fc = this._fc;
        this._lastEnv = env;
        var W = env.W || window.innerWidth;
        var H = env.H || window.innerHeight;
        var isMobFrame = !!(env.isMobile || _isMobileEnv());
        this._adaptMobileThermal(env, W, H, isMobFrame, fc);

        var gc = env.camera;
        if (!gc || !gc.eye || !gc.forward || !gc.right || !gc.up) return false;
        this._syncCameraAndSky(env, gc, W, H, fc);

        this._scanActiveChunks(env, gc, W, H, isMobFrame, fc);
        this._updateWonders(gc, fc);
        this._updateBlackHole(fc.bhFound, gc, this.cam, fc.ex, fc.ey, fc.ez, fc.t);
        this._updatePlanetPool(this._cands, isMobFrame, fc.reqH, fc.t);
        this._updateGatesRelicsAndFleet(env, gc, fc.effDpr, fc.focalScale, isMobFrame, fc.t);
        return this._renderPostProcess(env, this.cam, W, H, fc.t, isMobFrame);
      } catch (renderErr) {
        console.warn('[StarfieldGPURendererV3] renderFrame fallback to 2D:', renderErr);
        this.failed = true;
        try { if (this.canvas) this.canvas.style.display = 'none'; } catch (_) {}
        return false;
      }
    },

    _adaptMobileThermal: function (env, W, H, isMobFrame, fc) {
      // Pure scalar EMA thermal DPR throttling on mobile (1.65 -> 1.95 -> 2.25 -> 2.60)
      var dtSec = (env.realDt > 0 && env.realDt < 0.2) ? env.realDt : 0.0166;
      this._dtEma = this._dtEma * 0.88 + (dtSec * 1000.0) * 0.12;
      if (isMobFrame) {
        var dprCeiling = this._mobDprMax || 2.25;
        if (env.powersave) {
          this._mobDprCap = 1.35;
        } else if ((this._gpuFrameN || 0) > 40) {
          if (this._dprHoldFrames > 0) {
            this._dprHoldFrames--;
          } else if (this._dtEma > 26.0) {
            this._dprOverFrames++;
            this._dprGoodFrames = 0;
            if (this._dprOverFrames >= 25) {
              if (this._mobDprCap > 2.30) this._mobDprCap = 2.25;
              else if (this._mobDprCap > 2.00) this._mobDprCap = 1.95;
              else if (this._mobDprCap > 1.70) this._mobDprCap = 1.65;
              this._dprOverFrames = 0;
              this._dprHoldFrames = 90;
            }
          } else if (this._dtEma < 18.5 && this._mobDprCap < dprCeiling) {
            this._dprGoodFrames++;
            this._dprOverFrames = 0;
            if (this._dprGoodFrames >= 90) {
              if (this._mobDprCap < 1.80) this._mobDprCap = 1.95;
              else if (this._mobDprCap < 2.15) this._mobDprCap = Math.min(2.25, dprCeiling);
              else this._mobDprCap = dprCeiling;
              this._dprGoodFrames = 0;
              this._dprHoldFrames = 120;
            }
          } else if (this._dprOverFrames > 0) {
            this._dprOverFrames--;
          }
          if (this.useBloom && this._mobDprCap <= 1.65 && this._dtEma > 29.0) {
            if (++this._bloomOverFrames >= 28) {
              this.useBloom = false;
              this._bloomOverFrames = 0;
            }
          } else {
            this._bloomOverFrames = 0;
          }
        }
      }
      var maxDpr = isMobFrame ? this._mobDprCap : 2.0;
      var effDpr = Math.min(Math.max(env.DPR || (isMobFrame ? 2.25 : 1.5), 1.0), maxDpr);
      var reqW = Math.round(W * effDpr), reqH = Math.round(H * effDpr);
      if (Math.abs(this.renderer.domElement.width - reqW) > 2 || Math.abs(this.renderer.domElement.height - reqH) > 2) {
        this.resize(W, H, effDpr);
      }
      fc.dtSec = dtSec;
      fc.effDpr = effDpr;
      fc.reqW = reqW;
      fc.reqH = reqH;
    },

    _syncCameraAndSky: function (env, gc, W, H, fc) {
      // 1. Sub-pixel exact camera matrix synchronization with projectXYZ()
      var ex = gc.eye[0], ey = gc.eye[1], ez = -gc.eye[2];
      var rx = gc.right[0], ry = gc.right[1], rz = -gc.right[2];
      var ux = gc.up[0], uy = gc.up[1], uz = -gc.up[2];
      var bx = -gc.forward[0], by = -gc.forward[1], bz = gc.forward[2];

      var cam = this.cam;
      cam.fov = 2.0 * Math.atan((H * 0.5) / Math.max(100, gc.focal || H)) * (180 / Math.PI);
      cam.aspect = W / Math.max(1, H);
      var offX = W * 0.5 - (gc.cx !== undefined ? gc.cx : W * 0.5);
      var offY = H * 0.5 - (gc.cy !== undefined ? gc.cy : H * 0.5);
      if (Math.abs(offX) > 0.25 || Math.abs(offY) > 0.25) {
        cam.setViewOffset(W, H, offX, offY, W, H);
      } else {
        cam.clearViewOffset();
      }
      cam.updateProjectionMatrix();
      this._camMat.set(
        rx, ux, bx, ex,
        ry, uy, by, ey,
        rz, uz, bz, ez,
        0,  0,  0,  1
      );
      cam.matrixWorld.copy(this._camMat);
      cam.matrixWorldInverse.copy(this._camMat).invert();
      cam.position.set(ex, ey, ez);

      var t = env.time || 0;
      this.sunDir.set(
        Math.cos(t * 0.014) * 0.72 + 0.22,
        0.34 + Math.sin(t * 0.009) * 0.12,
        -0.52
      ).normalize();

      // 2. Sky Dome & Starfield sync
      this.skyDome.position.set(ex, ey, ez);
      var skyU = this.skyDome.material.uniforms;
      skyU.uTime.value = t;
      var pal = env.currentPalette;
      if (pal && pal.sky && pal.horizon) {
        skyU.uSkyTint.value.set(pal.sky[0] / 255, pal.sky[1] / 255, pal.sky[2] / 255);
        skyU.uNebulaA.value.set(pal.horizon[0] / 255, pal.horizon[1] / 255, pal.horizon[2] / 255);
      }
      if (pal && pal.fog) {
        skyU.uNebulaB.value.set(pal.fog[0] / 255, pal.fog[1] / 255, pal.fog[2] / 255);
      }
      var _sr = SKY_REGIONS[(pal && pal.index | 0) % 5] || SKY_REGIONS[0];
      skyU.uBandW.value = _sr.bw;
      skyU.uNoiseScale.value = _sr.ns;
      skyU.uDustK.value = _sr.dk;
      skyU.uSkyBright.value = _sr.bright;

      var rawWarp = Math.max(0.0, env.warp || 0.0);
      var rawSling = Math.max(0.0, env.sling || 0.0);
      var targetWarpFx = Math.min(1.0, (1.0 - Math.exp(-rawWarp * 0.14)) * 0.92 + rawSling * 0.55);
      var targetSlingFx = Math.min(1.0, rawSling * 1.15);
      var fxLerp = 1.0 - Math.exp(-fc.dtSec * 8.5);
      this._warpFx += (targetWarpFx - this._warpFx) * fxLerp;
      this._slingFx += (targetSlingFx - this._slingFx) * fxLerp;
      var focalScale = Math.min(1.55, Math.max(0.68, (gc.focal || H) / 720.0));

      var stU = this.starPoints.material.uniforms;
      stU.uTime.value = t;
      stU.uWarp.value = rawWarp + rawSling;
      stU.uDpr.value = fc.effDpr;
      stU.uFocalScale.value = focalScale;
      stU.uCamPos.value.set(ex, ey, ez);

      if (this.warpStreaks) {
        var wsU = this.warpStreaks.material.uniforms;
        wsU.uCamPos.value.set(ex, ey, ez);
        wsU.uForward.value.set(-bx, -by, -bz);
        wsU.uWarpFx.value = this._warpFx;
        wsU.uSlingFx.value = this._slingFx;
        wsU.uTime.value = t;
        wsU.uDpr.value = fc.effDpr;
        wsU.uRes.value.set(Math.max(2, fc.reqW), Math.max(2, fc.reqH));
        wsU.uInvRes.value.set(1.0 / Math.max(2, fc.reqW), 1.0 / Math.max(2, fc.reqH));
      }
      fc.ex = ex; fc.ey = ey; fc.ez = ez;
      fc.t = t;
      fc.focalScale = focalScale;
    },

    _scanActiveChunks: function (env, gc, W, H, isMobFrame, fc) {
      // 3. Active Chunks World Sync (Orbit-Invariant Pivot + Shifted Optical Center Frustum)
      var t = fc.t;
      var pivZ = (typeof env.travel === 'number') ? env.travel : gc.eye[2];
      var pivX = (typeof env.routeX === 'function') ? env.routeX(pivZ) : gc.eye[0];
      var pivY = (typeof env.courseY === 'function') ? env.courseY(pivZ) : gc.eye[1];
      var k0 = Math.floor(pivZ / env.CHUNK);
      var maxFar = isMobFrame ? 68000 : 84000;
      var spanChunks = Math.ceil(maxFar / Math.max(1000, env.CHUNK)) + 4;
      var halfW = Math.max(gc.cx !== undefined ? gc.cx : W * 0.5, W - (gc.cx !== undefined ? gc.cx : W * 0.5));
      var halfH = Math.max(gc.cy !== undefined ? gc.cy : H * 0.5, H - (gc.cy !== undefined ? gc.cy : H * 0.5));
      var tanHalfH = (halfW / Math.max(100, gc.focal || H)) * 1.08;
      var tanHalfV = (halfH / Math.max(100, gc.focal || H)) * 1.08;
      var cands = this._cands; cands.length = 0;
      var galCands = this._galCands; galCands.length = 0;
      var pCands = this._pulsarCands; pCands.length = 0;
      var bestM = null, bestMD = 1e9;
      var bestD = null, bestDD = 1e9;
      var bhFound = null;
      var galIdx = 0, stIdx = 0;

      if (window.activeShips) window.activeShips.length = 0;
      for (var ck of env.chunks.keys()) {
        if (ck < k0 - spanChunks - 10 || ck > k0 + spanChunks + 10) env.chunks.delete(ck);
      }

      for (var k = k0 - spanChunks; k <= k0 + spanChunks; k++) {
        var ch = env.chunk(k);
        if (!ch) continue;

        if (ch.ships && window.activeShips) {
          for (var shi = 0; shi < ch.ships.length; shi++) {
            var sh = ch.ships[shi];
            var sdz = sh.z - gc.eye[2];
            if (sdz > 40 && sdz < 18000 && window.activeShips.length < 8) window.activeShips.push(sh);
          }
        }

        if (ch.galaxies) {
          for (var gi2 = 0; gi2 < ch.galaxies.length; gi2++) {
            var g = ch.galaxies[gi2];
            var gpDist = Math.hypot(g.x - pivX, g.y - pivY, g.z - pivZ);
            if (gpDist > maxFar) continue;
            var gdx = g.x - gc.eye[0], gdy = g.y - gc.eye[1], gdz = g.z - gc.eye[2];
            var gDist = Math.hypot(gdx, gdy, gdz);
            if (gDist < 600) continue;
            var gvz = gdx * gc.forward[0] + gdy * gc.forward[1] + gdz * gc.forward[2];
            var gPad = (g.rad || 2400) * 3.0;
            if (gvz < -gPad) continue;
            var gvx = gdx * gc.right[0] + gdy * gc.right[1] + gdz * gc.right[2];
            var gvy = gdx * gc.up[0] + gdy * gc.up[1] + gdz * gc.up[2];
            var gFwd = Math.max(0.0, gvz);
            if (Math.abs(gvx) > gFwd * tanHalfH + gPad || Math.abs(gvy) > gFwd * tanHalfV + gPad) continue;
            var gSlot = this._galCandPool[galCands.length];
            if (!gSlot) { gSlot = { g: null, k: 0, dist: 0, pivDist: 0 }; this._galCandPool.push(gSlot); }
            gSlot.g = g; gSlot.k = k; gSlot.dist = gDist; gSlot.pivDist = gpDist;
            galCands.push(gSlot);
          }
        }

        if (ch.stations && stIdx < this.stationPool.length) {
          for (var si3 = 0; si3 < ch.stations.length && stIdx < this.stationPool.length; si3++) {
            var st = ch.stations[si3];
            var stdist = Math.hypot(st.x - gc.eye[0], st.y - gc.eye[1], st.z - gc.eye[2]);
            if (stdist > 58000) continue;
            var stSlot = this.stationPool[stIdx++];
            stSlot.group.visible = true;
            stSlot.group.position.set(st.x, st.y, -st.z);
            stSlot.r1.rotation.z = t * 0.28;
            stSlot.r2.rotation.x = Math.PI * 0.38 + Math.sin(t * 0.5) * 0.15;
            stSlot.r2.rotation.y = t * 0.45;
          }
        }

        if (ch.masses) {
          for (var mi = 0; mi < ch.masses.length; mi++) {
            var m = ch.masses[mi];
            var mdx = m.x - gc.eye[0], mdy = m.y - gc.eye[1], mdz = m.z - gc.eye[2];
            var vx = mdx * gc.right[0] + mdy * gc.right[1] + mdz * gc.right[2];
            var vy = mdx * gc.up[0] + mdy * gc.up[1] + mdz * gc.up[2];
            var vz = mdx * gc.forward[0] + mdy * gc.forward[1] + mdz * gc.forward[2];
            var mDist = Math.hypot(mdx, mdy, mdz);
            if (m.kind === 4 || m.isBlackHole) {
              if (mDist < 175000 && vz > -m.r * 3.0) bhFound = m;
              continue;
            }
            var pivDist = Math.hypot(m.x - pivX, m.y - pivY, m.z - pivZ);
            var pad = (m.r || 2400) * 3.6;
            if (pivDist > maxFar || vz < -pad) continue;
            var fwdZ = Math.max(0.0, vz);
            if (Math.abs(vx) > fwdZ * tanHalfH + pad || Math.abs(vy) > fwdZ * tanHalfV + pad) continue;
            var fade = Math.min(1.0, Math.max(0.0, (maxFar - pivDist) / 22000));
            if (fade <= 0.01) continue;
            var inScreen = (vz > 0 && Math.abs(vx) <= fwdZ * tanHalfH && Math.abs(vy) <= fwdZ * tanHalfV);
            var cSlot = this._candPool[cands.length];
            if (!cSlot) { cSlot = { m: null, dist: 0, fade: 0, score: 0 }; this._candPool.push(cSlot); }
            cSlot.m = m; cSlot.dist = mDist; cSlot.fade = fade;
            var scVal = mDist / Math.max(800, m.r || 2400);
            cSlot.score = inScreen ? (scVal * 0.55) : scVal;
            cands.push(cSlot);
          }
        }

        if (ch.iceMeteors && ch.iceMeteors.length) {
          for (var miC = 0; miC < ch.iceMeteors.length; miC++) {
            var mmC = ch.iceMeteors[miC];
            var mcx = mmC.x - gc.eye[0], mcy = mmC.y - gc.eye[1], mcz = mmC.z - gc.eye[2];
            var mcD = Math.sqrt(mcx * mcx + mcy * mcy + mcz * mcz);
            if (mcD < 26000 && mcD < bestMD) { bestMD = mcD; bestM = mmC; }
          }
        }
        if (ch.pulsars && ch.pulsars.length) {
          for (var piC = 0; piC < ch.pulsars.length; piC++) {
            var ppC = ch.pulsars[piC];
            var pcx = ppC.x - gc.eye[0], pcy = ppC.y - gc.eye[1], pcz = ppC.z - gc.eye[2];
            var pcD = Math.sqrt(pcx * pcx + pcy * pcy + pcz * pcz);
            if (pcD < 42000) {
              var pSlotC = this._pulsarCandPool[pCands.length];
              if (!pSlotC) { pSlotC = { w: null, d: 0 }; this._pulsarCandPool.push(pSlotC); }
              pSlotC.w = ppC; pSlotC.d = pcD;
              pCands.push(pSlotC);
            }
          }
        }
        if (ch.dysonRings && ch.dysonRings.length) {
          for (var diC = 0; diC < ch.dysonRings.length; diC++) {
            var ddC = ch.dysonRings[diC];
            var dcx = ddC.x - gc.eye[0], dcy = ddC.y - gc.eye[1], dcz = ddC.z - gc.eye[2];
            var dcD = Math.sqrt(dcx * dcx + dcy * dcy + dcz * dcz);
            if (dcD < 42000 && dcD < bestDD) { bestDD = dcD; bestD = ddC; }
          }
        }
      }

      if (galCands.length > 1) galCands.sort(_cmpCandDist);
      for (var gi3 = 0; gi3 < galCands.length && galIdx < this.galaxyPool.length; gi3++) {
        var gcnd = galCands[gi3];
        var gg = gcnd.g;
        var gm = this.galaxyPool[galIdx++];
        gm.visible = true;
        gm.position.set(gg.x, gg.y, -gg.z);
        var gScale = (gg.rad || 2400) * 1.35;
        gm.scale.set(gScale, gScale, gScale);
        gm.rotation.set(0.65 + (gcnd.k % 3) * 0.25, (gcnd.k % 5) * 0.6, (gg.tilt || 0.4));
        gm.material.uniforms.uFade.value = Math.min(0.85, Math.max(0.0, (maxFar - gcnd.pivDist) / 28000));
        gm.material.uniforms.uTime.value = t;
      }
      for (var gHide = galIdx; gHide < this.galaxyPool.length; gHide++) this.galaxyPool[gHide].visible = false;
      for (var sHide = stIdx; sHide < this.stationPool.length; sHide++) this.stationPool[sHide].group.visible = false;

      fc.bestM = bestM; fc.bestMD = bestMD;
      fc.bestD = bestD; fc.bestDD = bestDD;
      fc.bhFound = bhFound;
    },

    _updateWonders: function (gc, fc) {
      var t = fc.t, bestM = fc.bestM, bestMD = fc.bestMD, bestD = fc.bestD, bestDD = fc.bestDD;
      var pCands = this._pulsarCands;
      // ---- Build 214 W10-B: 冰晶流星雨绑定 ----
      try {
        if (this.meteorPool && this.meteorPool.length) {
          var mpB = this.meteorPool[0];
          if (window.__sfForceWonder && window.__sfForceWonder.kind === 'meteor_shower' && window.__sfForceWonder.data) {
            var fm = window.__sfForceWonder.data;
            var fmx = fm.x - gc.eye[0], fmy = fm.y - gc.eye[1], fmz = fm.z - gc.eye[2];
            var fmD = Math.sqrt(fmx * fmx + fmy * fmy + fmz * fmz);
            if (fmD < 26000) { bestM = fm; bestMD = fmD; } else { bestM = null; }
          }
          if (bestM) {
            mpB.points.visible = true;
            mpB.points.position.set(bestM.x, bestM.y, -bestM.z);
            mpB.points.scale.setScalar(bestM.r);
            mpB.U.uTime.value = t;
            mpB.U.uFade.value = Math.min(1, Math.max(0, (bestMD - 1600) / 2600));
            mpB.U.uSpan.value = bestM.span / bestM.r;
            mpB.U.uScale.value = 430.0 * fc.effDpr * fc.focalScale;
            if (!bestM.announced && bestMD < 6000) {
              bestM.announced = true;
              try { if (window.StarfieldTrauma) window.StarfieldTrauma.bump('small'); } catch (eT) {}
              try { if (window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.addSecuredCredits) {
                window.StarfieldInFlightExtraction.addSecuredCredits(120, true); } } catch (eC) {}
              try { if (window.SFProbe) window.SFProbe.meteors = (window.SFProbe.meteors || 0) + 1; } catch (eP) {}
            }
          } else { mpB.points.visible = false; }
        }
      } catch (eMB) {}
      // ---- Build 214 W10-A: 脉冲星双极喷流绑定 ----
      try {
        if (this.pulsarPool && this.pulsarPool.length) {
          if (window.__sfForceWonder && window.__sfForceWonder.kind === 'pulsar_jet' && window.__sfForceWonder.data) {
            pCands.length = 0;
            var fp = window.__sfForceWonder.data;
            var fpx = fp.x - gc.eye[0], fpy = fp.y - gc.eye[1], fpz = fp.z - gc.eye[2];
            var fpD = Math.sqrt(fpx * fpx + fpy * fpy + fpz * fpz);
            if (fpD < 42000) {
              var fpSlot = this._pulsarCandPool[0];
              if (!fpSlot) { fpSlot = { w: null, d: 0 }; this._pulsarCandPool.push(fpSlot); }
              fpSlot.w = fp; fpSlot.d = fpD;
              pCands.push(fpSlot);
            }
          }
          if (pCands.length > 1) pCands.sort(_cmpPulsarDist);
          for (var psl = 0; psl < this.pulsarPool.length; psl++) {
            var slotP = this.pulsarPool[psl];
            var cdP = pCands[psl];
            if (!cdP) { slotP.group.visible = false; continue; }
            slotP.group.visible = true;
            slotP.group.position.set(cdP.w.x, cdP.w.y, -cdP.w.z);
            slotP.mesh.scale.setScalar(cdP.w.r);
            slotP.mesh.rotation.z = cdP.w.tilt || 0;
            var pU = slotP.U;
            pU.uTime.value = t;
            pU.uSeed.value = cdP.w.seed || 0;
            pU.uSpinPhase.value = t * (cdP.w.spin || 0.8);
            pU.uFade.value = Math.min(1, Math.max(0, (cdP.d - 900) / 2200));
            if (!cdP.w.announced && cdP.d < 9000) {
              cdP.w.announced = true;
              try { if (window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.addSecuredCredits) {
                window.StarfieldInFlightExtraction.addSecuredCredits(150, true); } } catch (eP2) {}
              try { if (window.SFProbe) window.SFProbe.pulsars = (window.SFProbe.pulsars || 0) + 1; } catch (eP3) {}
            }
          }
        }
      } catch (ePB) {}
      // ---- Build 214 W10-C: 古戴森断环绑定 ----
      try {
        if (this.dysonPool && this.dysonPool.length) {
          var dm = this.dysonPool[0];
          if (window.__sfForceWonder && window.__sfForceWonder.kind === 'dyson_ring' && window.__sfForceWonder.data) {
            var fd = window.__sfForceWonder.data;
            var fdx = fd.x - gc.eye[0], fdy = fd.y - gc.eye[1], fdz = fd.z - gc.eye[2];
            var fdD = Math.sqrt(fdx * fdx + fdy * fdy + fdz * fdz);
            if (fdD < 42000) { bestD = fd; bestDD = fdD; } else { bestD = null; }
          }
          if (bestD) {
            dm.mesh.visible = true;
            dm.mesh.position.set(bestD.x, bestD.y, -bestD.z);
            dm.mesh.scale.setScalar(bestD.r);
            dm.mesh.rotation.x = Math.PI * 0.5 - 0.3;
            dm.mesh.rotation.z = bestD.tilt || 0;
            dm.U.uTime.value = t;
            dm.U.uSeed.value = bestD.seed || 0;
            if (bestD.arcs && dm.U.uArcStart) { dm.U.uArcStart.value.set(bestD.arcs[0], bestD.arcs[1], bestD.arcs[2]); }
            if (bestD.arcLen && dm.U.uArcLen) { dm.U.uArcLen.value.set(bestD.arcLen[0], bestD.arcLen[1], bestD.arcLen[2]); }
            dm.U.uFade.value = Math.min(1, Math.max(0, (bestDD - 1800) / 3000));
            if (!bestD.announced && bestDD < 7000) {
              bestD.announced = true;
              try { if (window.StarfieldHatch && window.StarfieldHatch.addCores) window.StarfieldHatch.addCores(1); } catch (eD2) {}
              try { if (window.StarfieldTrauma) window.StarfieldTrauma.bump('medium'); } catch (eD3) {}
              try { if (window.SFProbe) window.SFProbe.dyson = (window.SFProbe.dyson || 0) + 1; } catch (eD4) {}
            }
          } else { dm.mesh.visible = false; }
        }
      } catch (eDB) {}
    },

    _updateBlackHole: function (bhFound, gc, cam, ex, ey, ez, t) {
      if (bhFound) {
        var bh = this.bhGroup;
        bh.group.visible = true;
        bh.group.position.set(bhFound.x, bhFound.y, -bhFound.z);
        var br = bhFound.r || 12500;
        bh.disk.scale.setScalar(br);
        bh.disk.lookAt(ex, ey, ez);
        bh.mat.uniforms.uTime.value = t;
        var bhDist = Math.hypot(bhFound.x - gc.eye[0], bhFound.y - gc.eye[1], bhFound.z - gc.eye[2]);
        var bhFade = Math.min(1.0, Math.max(0.0, (175000 - bhDist) / 32000));
        bh.mat.uniforms.uFade.value = bhFade;
        this._bhProj.set(bhFound.x, bhFound.y, -bhFound.z).project(cam);
        var bhSx = this._bhProj.x * 0.5 + 0.5;
        var bhSy = this._bhProj.y * 0.5 + 0.5;
        var inFrustum = (this._bhProj.z > -1.0 && this._bhProj.z < 1.0 && bhSx > -0.35 && bhSx < 1.35 && bhSy > -0.35 && bhSy < 1.35);
        var bhProx = inFrustum ? Math.min(1.0, Math.max(0.0, (55000 - bhDist) / 48000)) * bhFade : 0.0;
        var bhTanV = Math.tan((cam.fov || 58) * Math.PI / 360);
        var bhUvR = inFrustum ? Math.min(0.65, (0.5 * br) / Math.max(1000, bhDist * bhTanV)) : 0.0;
        this._bhScreen.set(bhSx, bhSy, bhProx);
        this._bhRadius = bhUvR;
      } else {
        this.bhGroup.group.visible = false;
        if (this._bhScreen) this._bhScreen.set(0.5, 0.5, 0.0);
        this._bhRadius = 0.0;
      }
    },

    _updatePlanetPool: function (cands, isMobFrame, reqH, t) {
      if (cands.length > 1) cands.sort(_cmpCandDist);
      var pUsed = 0;
      var maxPlanets = isMobFrame ? 18 : 24;
      for (var ci2 = 0; ci2 < cands.length && pUsed < maxPlanets && pUsed < this.planetPool.length; ci2++) {
        var cd = cands[ci2];
        var pm = cd.m;
        var slot = this.planetPool[pUsed++];
        slot.group.visible = true;
        slot.group.position.set(pm.x, pm.y, -pm.z);

        var rad = pm.r || 2400;
        var isStar = (pm.kind >= 5 && pm.kind <= 7);
        // Build 232: Pure uniform spherical bodies (zero squashed oblate/prolate ellipsoids)
        slot.body.scale.setScalar(rad);
        var spin = (pm.phase || 0) + t * (pm.spinSpeed || 0.032);
        slot.body.rotation.set(0.16, spin, (pm.axis ? pm.axis[0] * 0.45 : 0.12));

        var mId = (pm.w && pm.w.manif) ? pm.w.manif.id : '';
        var isShattered = !isStar && (mId === 'shattered_cataclysm' || (pm.w && pm.w.shape && (pm.w.shape.id === 'fractured' || pm.w.shape.id === 'oblate')) || ((pm.seed || 0) % 7 === 0));
        var wp = paletteForWorld(pm.w, pm.kind);
        var u = slot.pU;
        var pSeed = pm.seed || 101;
        var screenPx = Math.max(8.0, (rad / Math.max(1.0, cd.dist)) * reqH * 0.92);
        u.uTime.value = t;
        u.uSeed.value = (pSeed % 997) * 0.013 + 0.17;
        u.uStyle.value = wp.style;
        u.uManif.value = isShattered ? 7.0 : wp.manif;
        u.uSeaLevel.value = wp.sea;
        u.uCloudCov.value = wp.cloud;
        u.uFade.value = cd.fade;
        u.uGeoScale.value = 0.68 + ((pSeed % 97) / 96) * 0.90;
        var rawHue = (pm.w && typeof pm.w.hue === 'number') ? pm.w.hue : ((pSeed * 47) % 360);
        u.uHueShift.value = isStar ? 0.0 : ((((rawHue % 360) / 360) - 0.5) * 0.52);
        var hasRings = !isStar && !!((pm.w && pm.w.hasRings) || pm.kind === 8);
        u.uHasRing.value = hasRings ? 1.0 : 0.0;
        u.uScreenPx.value = screenPx;
        u.uColDeep.value.set(wp.deep[0], wp.deep[1], wp.deep[2]);
        u.uColShallow.value.set(wp.shallow[0], wp.shallow[1], wp.shallow[2]);
        u.uColLow.value.set(wp.low[0], wp.low[1], wp.low[2]);
        u.uColHigh.value.set(wp.high[0], wp.high[1], wp.high[2]);
        u.uColAtmo.value.set(wp.atmo[0], wp.atmo[1], wp.atmo[2]);
        u.uColNight.value.set(wp.night[0], wp.night[1], wp.night[2]);
        u.uColCloud.value.set(wp.cloudCol[0], wp.cloudCol[1], wp.cloudCol[2]);

        var nearDetail = (screenPx > 14);
        slot.atmo.visible = !isStar && nearDetail;
        if (slot.atmo.visible) {
          slot.atmo.scale.setScalar(rad);
          slot.aU.uColAtmo.value.set(wp.atmo[0], wp.atmo[1], wp.atmo[2]);
          slot.aU.uIntensity.value = cd.fade * 0.96;
        }

        slot.ring.visible = hasRings;
        var hasDoubleRing = hasRings && ((pm.w && pm.w.typeIdx === 6) || (pSeed % 3 === 0));
        if (slot.ring2) slot.ring2.visible = hasDoubleRing;
        if (hasRings) {
          var ringTiltZ = (pSeed % 7) * 0.18;
          slot.ring.scale.setScalar(rad);
          slot.ring.rotation.z = ringTiltZ;
          if (slot.ring2) {
            slot.ring2.scale.setScalar(rad);
            slot.ring2.rotation.z = ringTiltZ;
          }
          slot.rU.uPlanetCenter.value.set(pm.x, pm.y, -pm.z);
          slot.rU.uPlanetRadius.value = rad;
          slot.rU.uRingColA.value.set(wp.ringA[0], wp.ringA[1], wp.ringA[2]);
          slot.rU.uRingColB.value.set(wp.ringB[0], wp.ringB[1], wp.ringB[2]);
          slot.rU.uFade.value = cd.fade;
          if (hasDoubleRing && slot.rU2) {
            slot.rU2.uPlanetCenter.value.set(pm.x, pm.y, -pm.z);
            slot.rU2.uPlanetRadius.value = rad;
            slot.rU2.uRingColA.value.set(wp.ringB[0], wp.ringB[1], wp.ringB[2]);
            slot.rU2.uRingColB.value.set(wp.ringA[0], wp.ringA[1], wp.ringA[2]);
            slot.rU2.uFade.value = cd.fade * 0.72;
          }
        }

        var closeSafe = (cd.dist > rad * 2.35);
        var showWonder = !isStar && nearDetail && closeSafe && (mId === 'cyber_metropolis' || mId === 'protoss_crystal' || mId === 'mothership_fleet');
        slot.wonder.visible = showWonder;
        if (showWonder) {
          slot.wonder.scale.setScalar(rad);
          slot.wonder.rotation.z = t * 0.12;
        }
        if (slot.cyberRing) {
          slot.cyberRing.visible = !isStar && nearDetail && closeSafe && (mId === 'cyber_metropolis' || (pm.w && pm.w.typeIdx === 3 && pSeed % 2 === 0));
          if (slot.cyberRing.visible) {
            slot.cyberRing.scale.setScalar(rad);
            slot.cyberRing.rotation.y = t * 0.08 + 0.55;
          }
        }
        if (slot.crystalBelt) {
          slot.crystalBelt.visible = !isStar && nearDetail && (mId === 'protoss_crystal');
          if (slot.crystalBelt.visible) {
            slot.crystalBelt.scale.setScalar(rad);
            slot.crystalBelt.rotation.y = t * 0.11;
          }
        }
        if (slot.debrisBelt) {
          slot.debrisBelt.visible = isShattered && nearDetail;
          if (slot.debrisBelt.visible) {
            slot.debrisBelt.scale.setScalar(rad);
            slot.debrisBelt.rotation.y = -t * 0.09;
            slot.debrisBelt.rotation.z = 0.24;
          }
        }

        var showMoons = !isStar && nearDetail && !!pm.hasSatellites && cd.dist < 42000;
        slot.m1.visible = showMoons;
        slot.m2.visible = showMoons && ((pm.seed || 0) % 2 === 0);
        if (showMoons) {
          var ma1 = t * 0.16 + (pm.phase || 0);
          slot.m1.scale.setScalar(rad * 0.075);
          slot.m1.position.set(Math.cos(ma1) * rad * 1.95, Math.sin(ma1 * 0.7) * rad * 0.28, Math.sin(ma1) * rad * 1.95);
          if (slot.m2.visible) {
            var ma2 = -t * 0.11 + (pm.phase || 0) + 2.2;
            slot.m2.scale.setScalar(rad * 0.052);
            slot.m2.position.set(Math.cos(ma2) * rad * 2.55, Math.cos(ma2 * 0.8) * rad * 0.36, Math.sin(ma2) * rad * 2.55);
          }
        }
      }
      for (var pHide = pUsed; pHide < this.planetPool.length; pHide++) {
        this.planetPool[pHide].group.visible = false;
      }

      // 4. Resonance Gates (3D Glowing Rings)
    },

    _updateGatesRelicsAndFleet: function (env, gc, effDpr, focalScale, isMobFrame, t) {
      var gateIdx = 0;
      if (window.StarfieldResonanceGates && window.StarfieldResonanceGates.gates) {
        var rgs = window.StarfieldResonanceGates.gates;
        for (var gri = 0; gri < rgs.length && gateIdx < this.gatePool.length; gri++) {
          var rg = rgs[gri];
          var gdz2 = rg.z - gc.eye[2];
          if (gdz2 < 20 || gdz2 > 22000) continue;
          var gs = this.gatePool[gateIdx++];
          gs.group.visible = true;
          gs.group.position.set(rg.x, rg.y, -rg.z);
          gs.group.scale.setScalar(rg.r || 175);
          gs.r2.rotation.z = t * (rg.gold ? 1.4 : 0.9);
          gs.m1.color.setHex(rg.gold ? 0xf4d06f : 0x8fd8c0);
          gs.m1.opacity = rg.passed ? 0.16 : Math.min(0.88, 1.0 - gdz2 / 22000);
          gs.m2.opacity = rg.passed ? 0.08 : gs.m1.opacity * 0.55;
        }
      }
      for (var rgHide = gateIdx; rgHide < this.gatePool.length; rgHide++) this.gatePool[rgHide].group.visible = false;

      // 5. 3D Extraction Relics & Cyan Tractor Beam
      var rlUsed = 0;
      var ext = window.StarfieldInFlightExtraction;
      var leadWorld = (env.fleet && env.fleet[env.LEAD]) ? env.craftWorld(env.fleet[env.LEAD]) : null;
      if (ext && ext.derelicts) {
        for (var di = 0; di < ext.derelicts.length && rlUsed < this.relicPool.length; di++) {
          var dl = ext.derelicts[di];
          if (!dl || dl.collected) continue;
          var dDist = Math.hypot(dl.x - gc.eye[0], dl.y - gc.eye[1], dl.z - gc.eye[2]);
          if (dDist > 26000) continue;
          var rlm2 = this.relicPool[rlUsed++];
          rlm2.visible = true;
          rlm2.position.set(dl.x, dl.y, -dl.z);
          rlm2.scale.setScalar(dl.r || 32);
          rlm2.rotation.set(t * 0.9 + di, t * 1.3, di * 0.5);
        }
      }
      for (var rlHide = rlUsed; rlHide < this.relicPool.length; rlHide++) this.relicPool[rlHide].visible = false;

      // 5.5 Tractor Beam & 6. Slingshot Trajectory Arc:
      // Handled by DPR-antialiased 2D Bezier spline overlays (eliminates 1px WebGL staircase aliasing & double lines)
      this.tractorLine.visible = false;
      this.slingshotLine.visible = false;

      // 7. 14 Sculptural Origami Cranes + Hangar Customizer Color Sync + Silk Trails
      var customTrailHex = null;
      if (window.FleetCustomizer && window.FleetCustomizer.trails) {
        var trDef = window.FleetCustomizer.trails[window.FleetCustomizer.selectedTrail || 0];
        if (trDef && trDef.colors && trDef.colors.hex) customTrailHex = trDef.colors.hex;
      }

      var maxTrailIdx = isMobFrame ? 5 : 8;
      var trailWarp = (env.warp || 0) + (env.sling || 0);
      var tipV = this._tmpTipV;
      var maxPts = ((14 + trailWarp * 10) | 0);
      if (maxPts > 26) maxPts = 26;
      var fl = env.fleet || _EMPTY_ARR;
      for (var fi = 0; fi < this.craneMeshes.length; fi++) {
        var cm2 = this.craneMeshes[fi];
        var tl2 = this.trailLines[fi * 2];
        var tl2b = this.trailLines[fi * 2 + 1];
        var thL = this.trailHist[fi * 2];
        var thR = this.trailHist[fi * 2 + 1];
        var b = (fi < fl.length) ? fl[fi] : null;
        var cw = b ? env.craftWorld(b) : null;
        var isLeadC = (fi === env.LEAD);
        var cockpitCulled = false;
        if (cw && env.cockpitBlend > 0.65) {
          var dcam = Math.hypot(cw[0] - gc.eye[0], cw[1] - gc.eye[1], cw[2] - gc.eye[2]);
          cockpitCulled = (isLeadC || dcam < 95);
        }
        if (!b || cockpitCulled) {
          cm2.visible = false;
          if (tl2) tl2.visible = false;
          if (tl2b) tl2b.visible = false;
          if (thL) thL.count = 0;
          if (thR) thR.count = 0;
          continue;
        }
        cm2.visible = true;
        var flap = Math.sin(t * b.frequency + b.phase) * 0.72 + Math.sin(t * 0.62 + b.phase) * 0.12;
        updateCraneVertices(cm2.geometry, flap);

        cm2.position.set(cw[0], cw[1], -cw[2]);
        var scC = b.scale || 1.0;
        cm2.scale.set(scC, scC, scC);
        // Match craftTransform(yaw, pitch, roll) under Z-negated right-handed world
        var yaw = -(b.yaw || 0);
        var pitch = (b.pitch || 0);
        var roll = (b.roll || 0);
        cm2.rotation.order = 'YXZ';
        cm2.rotation.set(pitch, yaw, roll);

        if (!(isLeadC || fi < maxTrailIdx)) {
          if (tl2) tl2.visible = false;
          if (tl2b) tl2b.visible = false;
          if (thL) thL.count = 0;
          if (thR) thR.count = 0;
          continue;
        }

        // Build 212 第二波 A3: 双翼尖柔光光带（局部翼尖坐标经 world 矩阵变换）
        cm2.updateMatrixWorld(true);
        for (var sd = 0; sd < 2; sd++) {
          var tp = sd === 0 ? tl2 : tl2b;
          var th = sd === 0 ? thL : thR;
          if (!tp || !th) continue;
          tipV.set(sd === 0 ? -34 : 34, flap * 11.5, 14);
          cm2.localToWorld(tipV);
          var tCap = th.cap;
          var tHead = (th.head - 1 + tCap) % tCap;
          th.head = tHead;
          th.buf[tHead * 3] = tipV.x;
          th.buf[tHead * 3 + 1] = tipV.y;
          th.buf[tHead * 3 + 2] = tipV.z;
          var nPts = th.count < maxPts ? th.count + 1 : maxPts;
          th.count = nPts;
          if (nPts >= 2) {
            tp.visible = true;
            var tu = tp.material.uniforms;
            if (customTrailHex) tu.uColor.value.set(customTrailHex);
            tu.uWarp.value = Math.min(4.0, trailWarp * 0.35);
            tu.uScale.value = 390.0 * effDpr * focalScale;
            var tArr = tp.geometry.attributes.position.array;
            var aArr = tp.geometry.attributes.aAge.array;
            var tBuf = th.buf;
            for (var ti = 0; ti < nPts; ti++) {
              var bi = ((tHead + ti) % tCap) * 3;
              tArr[ti * 3] = tBuf[bi];
              tArr[ti * 3 + 1] = tBuf[bi + 1];
              tArr[ti * 3 + 2] = tBuf[bi + 2];
              aArr[ti] = ti / 28;
            }
            tp.geometry.setDrawRange(0, nPts);
            tp.geometry.attributes.position.needsUpdate = true;
            tp.geometry.attributes.aAge.needsUpdate = true;
          } else {
            tp.visible = false;
          }
        }
      }

      // 8. Escort Mini-Planets Orbiting Flagship
      var escUsed = 0;
      if (leadWorld && window.StarfieldHatch && window.StarfieldHatch.getEscorts) {
        // Build 239: getEscorts()/list() each hit localStorage + JSON.parse; refresh at most twice a second.
        var _ecNow = performance.now();
        if (!this._escortCache || _ecNow - this._escortCache.at > 500) {
          this._escortCache = {
            at: _ecNow,
            ids: window.StarfieldHatch.getEscorts() || _EMPTY_ARR,
            list: window.StarfieldHatch.list ? window.StarfieldHatch.list() : _EMPTY_ARR
          };
        }
        var eIds = this._escortCache.ids;
        var eList = this._escortCache.list;
        for (var eIdx = 0; eIdx < eIds.length && escUsed < this.escortMeshes.length; eIdx++) {
          var foundIt = null;
          for (var li = 0; li < eList.length; li++) {
            if (eList[li] && eList[li].id === eIds[eIdx]) { foundIt = eList[li]; break; }
          }
          if (!foundIt) continue;
          var em2 = this.escortMeshes[escUsed++];
          em2.visible = true;
          var eAng = t * (0.32 + eIdx * 0.09) + eIdx * 2.094;
          var eRad = 135 + eIdx * 42;
          em2.position.set(
            leadWorld[0] + Math.cos(eAng) * eRad,
            leadWorld[1] + Math.sin(eAng) * (eRad * 0.30),
            -(leadWorld[2] - 18 + Math.sin(eAng * 1.5) * (eRad * 0.42))
          );
          em2.rotation.y = t * 0.8;
          em2.material.color.setHSL((((foundIt.hue || 200) % 360) + 360) % 360 / 360, 0.80, 0.62);
          em2.material.emissive.copy(em2.material.color);
        }
      }
      for (var eHide = escUsed; eHide < this.escortMeshes.length; eHide++) this.escortMeshes[eHide].visible = false;
    },

    _renderPostProcess: function (env, cam, W, H, t, isMobFrame) {
      // 9. Render Scene -> Multi-Pass GPU HDR Bloom -> ACES Filmic Composite!
      var r = this.renderer;
      var flashAmt = (env.gateFlash || 0) * 0.55;
      if (window.StarfieldCinematicFX && window.StarfieldCinematicFX.flashAlpha > 0.01) {
        flashAmt = Math.max(flashAmt, window.StarfieldCinematicFX.flashAlpha * 0.45);
      }
      if (window.__grb && window.__grb.active) {
        flashAmt = Math.max(flashAmt, Math.min(0.55, (window.__grb.intensity || 0.3) * 0.4));
      }

      if (this.useBloom && this.rtScene) {
        try {
          r.setRenderTarget(this.rtScene);
          r.clear();
          r.render(this.scene, cam);

          // Quarter-res Bright-Pass
          this.postQuad.material = this.matPrefilter;
          this.matPrefilter.uniforms.tDiffuse.value = this.rtScene.texture;
          r.setRenderTarget(this.rtBloomA);
          r.render(this.postScene, this.postCam);

          // Horizontal Blur
          var blW2 = Math.max(2, this.rtBloomA.width);
          var blH2 = Math.max(2, this.rtBloomA.height);
          this.postQuad.material = this.matBlur;
          this.matBlur.uniforms.tDiffuse.value = this.rtBloomA.texture;
          this.matBlur.uniforms.uStep.value.set(1.0 / blW2, 0.0);
          r.setRenderTarget(this.rtBloomB);
          r.render(this.postScene, this.postCam);

          // Vertical Blur (2nd octave wider spread for lush cinema halation)
          this.matBlur.uniforms.tDiffuse.value = this.rtBloomB.texture;
          this.matBlur.uniforms.uStep.value.set(0.0, 1.0 / blH2);
          r.setRenderTarget(this.rtBloomA);
          r.render(this.postScene, this.postCam);

          // Final ACES Filmic Composite to Screen (with Warp/Slingshot Radial Dispersion & Dynamic Vignette)
          this.postQuad.material = this.matComposite;
          this.matComposite.uniforms.tScene.value = this.rtScene.texture;
          this.matComposite.uniforms.tBloom.value = this.rtBloomA.texture;
          this.matComposite.uniforms.uBloomStrength.value = (isMobFrame ? 0.40 : 0.72) + this._warpFx * 0.42 + this._slingFx * 0.24;
          this.matComposite.uniforms.uWarpFx.value = this._warpFx;
          this.matComposite.uniforms.uSlingFx.value = this._slingFx;
          this.matComposite.uniforms.uAspect.value = W / Math.max(1, H);
          this.matComposite.uniforms.uTime.value = t;
          if (this._bhScreen) this.matComposite.uniforms.uBhScreen.value.copy(this._bhScreen);
          if (this.matComposite.uniforms.uBhRadius) this.matComposite.uniforms.uBhRadius.value = this._bhRadius || 0.0;
          this.matComposite.uniforms.uFlashAmt.value = flashAmt;
          r.setRenderTarget(null);
          r.render(this.postScene, this.postCam);
        } catch (eBloom) {
          this.useBloom = false;
          r.setRenderTarget(null);
          r.render(this.scene, cam);
        }
      } else {
        r.setRenderTarget(null);
        r.render(this.scene, cam);
      }

      // Build 231: Single-shot black-screen watchdog (eliminates repeated GPU readPixels pipeline stalls)
      this._gpuFrameN = (this._gpuFrameN || 0) + 1;
      if (this._gpuFrameN === 28 && !this._watchdogChecked) {
        this._watchdogChecked = true;
        try {
          var glW = r.getContext();
          if (glW && glW.drawingBufferWidth > 4 && glW.drawingBufferHeight > 4) {
            var px = new Uint8Array(4);
            var bw = glW.drawingBufferWidth, bh = glW.drawingBufferHeight;
            var pts = [[bw >> 1, bh >> 1], [bw >> 2, bh >> 2], [(bw * 3) >> 2, (bh * 3) >> 2]];
            var maxSum = 0;
            for (var pi = 0; pi < pts.length; pi++) {
              glW.readPixels(pts[pi][0], pts[pi][1], 1, 1, glW.RGBA, glW.UNSIGNED_BYTE, px);
              var s = px[0] + px[1] + px[2];
              if (s > maxSum) maxSum = s;
            }
            if (maxSum === 0) {
              if (this.useBloom) {
                console.warn('[StarfieldGPURendererV3] Black FBO detected on frame 28, disabling Bloom');
                this.useBloom = false;
              } else {
                console.warn('[StarfieldGPURendererV3] Black WebGL output detected, falling back to 2D renderer');
                this.failed = true;
                if (this.canvas) this.canvas.style.display = 'none';
                return false;
              }
            }
          }
        } catch (_) {}
      }
      return true;
    }
  };

  window.StarfieldGPURendererV3 = Engine;

  // ===========================================================================
  // UPGRADE CARD ORB RENDERER (SFPlanetGL.frame) TO 2K GLSL SHADER PLANET!
  // Replaces the low-poly flat-shaded toon-outlined icosahedron on cards with
  // the exact 6-octave domain-warped GLSL shader + Rayleigh atmo + 3D rings!
  // ===========================================================================
  var CardOrbGL = {
    ok: false,
    failed: false,
    glCanvas: null,
    renderer: null,
    scene: null,
    cam: null,
    group: null,
    body: null,
    atmo: null,
    ring: null,
    wonder: null,
    moon: null,
    pU: null,
    aU: null,
    rU: null,
    sunDir: new THREE.Vector3(0.72, 0.36, 0.59).normalize(),
    _fakeW: { typeIdx: 0, manif: { id: 'earth_egg' } },

    boot: function () {
      if (this.ok) return true;
      if (this.failed) return false;
      try {
        // Build 217 + Build 236: webglcontextlost 后重建前释放旧 Scene 几何/材质与 WebGLRenderer，防止泄漏
        _disposeSceneTree(this.scene);
        if (this.renderer && typeof this.renderer.dispose === 'function') {
          try { this.renderer.dispose(); } catch (_) {}
        }
        this.scene = null;
        this.renderer = null;
        var cv = document.createElement('canvas');
        cv.width = 512; cv.height = 512;
        var r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, premultipliedAlpha: false });
        if (r.debug) r.debug.checkShaderErrors = false;
        // Build 214 W8: 补上全页其它渲染器都有、唯独这里缺失的 contextlost 监听。
        // 没有它时上下文一旦丢失，卡面会静默变黑且再也不恢复。
        try {
          cv.addEventListener('webglcontextlost', function (ev) { ev.preventDefault(); CardOrbGL.ok = false; }, false);
          cv.addEventListener('webglcontextrestored', function () { CardOrbGL.ok = false; CardOrbGL.failed = false; }, false);
        } catch (eCv) {}
        r.setClearColor(0x000000, 0);
        var sc = new THREE.Scene();
        var cam = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
        cam.position.set(0, 0.18, 4.35);
        cam.lookAt(0, 0, 0);

        var grp = new THREE.Group();
        var pU = {
          uTime: { value: 0 }, uSeed: { value: 1.0 }, uStyle: { value: 0 }, uManif: { value: 4.0 },
          uSeaLevel: { value: 0.5 }, uCloudCov: { value: 0.55 }, uFade: { value: 1.0 },
          uGeoScale: { value: 1.0 }, uHueShift: { value: 0.0 }, uHasRing: { value: 0.0 }, uScreenPx: { value: 190.0 },
          uSunDir: { value: this.sunDir },
          uColDeep: { value: new THREE.Vector3() }, uColShallow: { value: new THREE.Vector3() },
          uColLow: { value: new THREE.Vector3() }, uColHigh: { value: new THREE.Vector3() },
          uColAtmo: { value: new THREE.Vector3() }, uColNight: { value: new THREE.Vector3() },
          uColCloud: { value: new THREE.Vector3(0.95, 0.98, 1.0) }
        };
        var _isMobOrb = _isMobileEnv();
        var body = new THREE.Mesh(
          new THREE.SphereGeometry(1, _isMobOrb ? 56 : 80, _isMobOrb ? 40 : 56),
          new THREE.ShaderMaterial({ vertexShader: PLANET_VERT, fragmentShader: PLANET_FRAG, transparent: false, depthWrite: true, depthTest: true, uniforms: pU })
        );
        body.renderOrder = 1;
        grp.add(body);

        var aU = { uSunDir: { value: this.sunDir }, uColAtmo: { value: new THREE.Vector3(0.32, 0.72, 1.0) }, uIntensity: { value: 0.92 } };
        var atmo = new THREE.Mesh(
          new THREE.SphereGeometry(1.135, _isMobOrb ? 40 : 56, _isMobOrb ? 28 : 40),
          new THREE.ShaderMaterial({
            vertexShader: ATMO_VERT, fragmentShader: ATMO_FRAG, side: THREE.BackSide,
            transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, uniforms: aU
          })
        );
        atmo.renderOrder = 3;
        grp.add(atmo);

        var rU = {
          uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) }, uPlanetRadius: { value: 1.0 },
          uRingBounds: { value: new THREE.Vector2(1.24, 1.80) },
          uSunDir: { value: this.sunDir },
          uRingColA: { value: new THREE.Vector3(0.88, 0.80, 0.66) },
          uRingColB: { value: new THREE.Vector3(0.46, 0.54, 0.64) },
          uFade: { value: 1.0 }
        };
        var ring = new THREE.Mesh(
          new THREE.RingGeometry(1.24, 1.80, _isMobOrb ? 72 : 112, _isMobOrb ? 2 : 3),
          new THREE.ShaderMaterial({ vertexShader: RING_VERT, fragmentShader: RING_FRAG, side: THREE.DoubleSide, transparent: true, depthWrite: false, depthTest: true, uniforms: rU })
        );
        ring.renderOrder = 2;
        ring.rotation.x = Math.PI * 0.5 - 0.38;
        ring.rotation.y = 0.22;
        grp.add(ring);

        var wonder = new THREE.Mesh(
          new THREE.TorusGeometry(1.20, 0.012, 10, 80),
          new THREE.MeshBasicMaterial({ color: 0xf4d06f, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending })
        );
        wonder.rotation.x = Math.PI * 0.42;
        grp.add(wonder);

        sc.add(new THREE.AmbientLight(0x88aadd, 0.55));
        var dLight = new THREE.DirectionalLight(0xfff4e0, 1.4);
        dLight.position.set(4, 2, 3);
        sc.add(dLight);
        var moon = new THREE.Mesh(
          new THREE.SphereGeometry(0.085, 20, 16),
          new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.82 })
        );
        grp.add(moon);
        sc.add(grp);

        this.glCanvas = cv; this.renderer = r; this.scene = sc; this.cam = cam;
        this.group = grp; this.body = body; this.atmo = atmo; this.ring = ring;
        this.wonder = wonder; this.moon = moon; this.pU = pU; this.aU = aU; this.rU = rU;
        // Build 213 W6 + Build 217: 移动端跳过同步 compile+gl.finish()，防止 Android WebView GPU 看门狗阻塞
        if (!_isMobOrb) {
          try { r.compile(sc, cam); r.getContext().finish(); } catch (e) {}
        }
        this.ok = true;
        return true;
      } catch (e) {
        this.failed = true;
        return false;
      }
    },

    renderTo2D: function (p) {
      if (!p || !p.canvas || !this.boot()) return false;
      var item = p.item || {};
      var hue = (item.hue || 200) % 360;
      var tier = item.tier || 'common';
      var mId = item.manif || item.codexManif || '';
      if (!mId && window.SFPlanetGL && window.SFPlanetGL.manifFor) {
        try { mId = window.SFPlanetGL.manifFor(item).id; } catch (e) {}
      }
      this._fakeW.typeIdx = Math.floor(hue / 52) % 7;
      this._fakeW.manif.id = mId || 'earth_egg';
      var wp = paletteForWorld(this._fakeW, 1);
      var t = performance.now() * 0.001;

      this.pU.uTime.value = t;
      this.pU.uSeed.value = (hue * 0.037) + 0.31;
      this.pU.uStyle.value = wp.style;
      this.pU.uManif.value = wp.manif;
      this.pU.uSeaLevel.value = wp.sea;
      this.pU.uCloudCov.value = wp.cloud;
      this.pU.uGeoScale.value = 0.72 + ((hue % 89) / 88) * 0.76;
      this.pU.uColDeep.value.set(wp.deep[0], wp.deep[1], wp.deep[2]);
      this.pU.uColShallow.value.set(wp.shallow[0], wp.shallow[1], wp.shallow[2]);
      this.pU.uColLow.value.set(wp.low[0], wp.low[1], wp.low[2]);
      this.pU.uColHigh.value.set(wp.high[0], wp.high[1], wp.high[2]);
      this.pU.uColAtmo.value.set(wp.atmo[0], wp.atmo[1], wp.atmo[2]);
      this.pU.uColNight.value.set(wp.night[0], wp.night[1], wp.night[2]);
      this.pU.uColCloud.value.set(wp.cloudCol[0], wp.cloudCol[1], wp.cloudCol[2]);
      this.aU.uColAtmo.value.set(wp.atmo[0], wp.atmo[1], wp.atmo[2]);
      var hasRing = (tier === 'epic' || tier === 'legend' || tier === 'myth' || (hue % 3 === 0));
      this.pU.uHueShift.value = (((hue % 360) / 360) - 0.5) * 0.48;
      this.pU.uHasRing.value = hasRing ? 1.0 : 0.0;
      this.ring.visible = hasRing;
      this.rU.uRingColA.value.set(wp.ringA[0], wp.ringA[1], wp.ringA[2]);
      this.rU.uRingColB.value.set(wp.ringB[0], wp.ringB[1], wp.ringB[2]);
      this.cam.position.set(0, 0.22, hasRing ? 5.65 : 4.08);
      this.cam.lookAt(0, 0, 0);

      var bStage = window.SFBuildup ? window.SFBuildup.stage(item) : 0;
      this.wonder.visible = (bStage >= 1);
      this.wonder.rotation.z = t * 0.35;

      this.moon.visible = (tier !== 'common');
      this.moon.position.set(Math.cos(t * 0.65) * 1.42, Math.sin(t * 0.45) * 0.24, Math.sin(t * 0.65) * 1.42);

      this.body.rotation.y = p.rotY || 0;
      this.body.rotation.x = (p.rotX || 0) * 0.45;
      this.group.rotation.z = -0.18;

      var dpr = Math.min(window.devicePixelRatio || 1, _isMobileEnv() ? 1.5 : 2.0);
      var cssW = p.canvas.clientWidth || 200;
      var px = Math.min(_isMobileEnv() ? 360 : 512, Math.max(240, Math.round(cssW * dpr)));
      if (this.glCanvas.width !== px) {
        this.renderer.setSize(px, px, false);
      }
      if (p.canvas.width !== px || p.canvas.height !== px) {
        p.canvas.width = px; p.canvas.height = px;
      }
      this.renderer.render(this.scene, this.cam);
      var ctx2 = p.ctx || p.canvas.getContext('2d');
      if (ctx2) {
        ctx2.clearRect(0, 0, px, px);
        ctx2.drawImage(this.glCanvas, 0, 0, px, px);
      }
      return true;
    }
  };

  // Build 214 W8: 暴露 CardOrbGL —— Codex 的实时星球预览要复用它（全页唯一的卡面渲染器），
  // 复用它新增 WebGL 上下文为 0；新建一个专用渲染器则会撞上 verify_mobile_layout 的上下文上限。
  try { window.CardOrbGL = CardOrbGL; } catch (e) {}

  if (window.SFPlanetGL) {
    var origFrame = window.SFPlanetGL.frame;
    window.SFPlanetGL.frame = function (p) {
      if (CardOrbGL.renderTo2D(p)) return true;
      return origFrame ? origFrame.call(window.SFPlanetGL, p) : false;
    };
  }
})();
