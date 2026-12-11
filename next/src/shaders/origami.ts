/**
 * origami.ts — 18 面立体折纸鹤 + 双翼尖柔光光带。
 *
 * 蓝本：starfield.html
 *   - CRANE_TRIS（18 个三角形）          L38666-L38675
 *   - updateCraneVertices 顶点/绕序      L38677-L38709
 *   - 翼尖局部坐标 ±34 与 flap 抬升      L38682 / L39894
 *   - TRAIL_VERT / TRAIL_FRAG（翼尖光带）L37919-L37945
 *   - 光带缓冲参数 28 点 / maxPts(≤26)   L39049-L39052 / L39897-L39899
 *   - 光带默认 uniform                   L39059-L39065
 *
 * 折纸鹤不是贴图也不是建模文件：18 个三角形共用 17 个命名顶点，每帧按 flap
 * 重算 wtl/wtr/fl/fr 四个翼点高度（其余顶点静止），面法线逐面由边叉积得到，
 * 所以双面平直着色（flatShading）能看出折痕。这里把纯数学部分抽成 TS 函数，
 * 不依赖 THREE，便于单测与复用到别的引擎。
 *
 * 翼尖光带用 Points + gl_PointSize 而不是 Line：aAge 逐点递减驱动尺寸与透明度，
 * 曲速档位把长度和点频一起拉长，形成"柔光拖尾"而不是硬折线。
 *
 * GLSL ES 1.00 合规修正：`smoothstep(0.5, 0.02, d)` 反序 → `1.0 - smoothstep(0.02, 0.5, d)`。
 */
import { stage, type ShaderProgram, type UniformScalar } from './common.ts';

export const CRANE_FACE_COUNT = 18;

/** 18 个三角形（顶点名索引），来自 CRANE_TRIS。 */
export const CRANE_TRIANGLES: readonly (readonly [string, string, string])[] = [
  ['nose', 'spineTop', 'wrl'], ['spineTop', 'spineBack', 'wrl'], ['spineBack', 'wtl', 'wrl'],
  ['nose', 'wrr', 'spineTop'], ['spineTop', 'wrr', 'spineBack'], ['spineBack', 'wrr', 'wtr'],
  ['nose', 'keelF', 'belly'], ['keelF', 'keelB', 'belly'],
  ['keelB', 'wrl', 'belly'], ['keelB', 'belly', 'wrr'],
  ['wtl', 'fl', 'wrl'], ['wtr', 'wrr', 'fr'],
  ['spineBack', 'finl', 'tail'], ['spineBack', 'tail', 'finr'],
  ['tail', 'hl', 'finl'], ['tail', 'finr', 'hr'],
  ['nose', 'belly', 'wrl'], ['nose', 'wrr', 'belly'],
];

export type CraneVec3 = readonly [number, number, number];
export type CraneVertices = Readonly<Record<string, CraneVec3>>;

/**
 * 某一帧的 17 个顶点（局部空间，+Z 前向在 three.js 里对应 -Z，见 L38678 注释）。
 * flap 为振翼相位，只抬 wtl/wtr（翼尖）与 fl/fr（翼中）。
 */
export function craneVertices(flap: number): CraneVertices {
  return {
    nose: [0, 0, -30], spineTop: [0, 5.2, -7], spineBack: [0, 4.2, 13], tail: [0, -1, 27],
    wrl: [-9, 1.2, -4], wrr: [9, 1.2, -4],
    wtl: [-34, flap * 11.5, 14], wtr: [34, flap * 11.5, 14],
    belly: [0, -5.0, -3], keelF: [0, -3.0, -15], keelB: [0, -3.0, 11],
    fl: [-21, flap * 8.2, 5], fr: [21, flap * 8.2, 5],
    finl: [-5, 8.2, 22], finr: [5, 8.2, 22], hl: [-13, 0, 19], hr: [13, 0, 19],
  };
}

/** 展开成 18 面 × 3 顶点 = 162 个 float 的 position 数组（与主文件 posArr 同序）。 */
export function cranePositions(flap: number): Float32Array {
  const v = craneVertices(flap);
  const out = new Float32Array(CRANE_TRIANGLES.length * 9);
  let o = 0;
  for (const tri of CRANE_TRIANGLES) {
    for (const name of tri) {
      const p = v[name];
      out[o] = p[0]; out[o + 1] = p[1]; out[o + 2] = p[2];
      o += 3;
    }
  }
  return out;
}

/** 逐面法线（叉积归一化，与 L38696-L38704 一致）。空心即退化面，法线给 (0,1,0)。 */
export function craneNormals(flap: number): Float32Array {
  const v = craneVertices(flap);
  const out = new Float32Array(CRANE_TRIANGLES.length * 9);
  let o = 0;
  for (const tri of CRANE_TRIANGLES) {
    const a = v[tri[0]], b = v[tri[1]], c = v[tri[2]];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    for (let k = 0; k < 3; k++) {
      out[o] = nx; out[o + 1] = ny; out[o + 2] = nz;
      o += 3;
    }
  }
  return out;
}

/** 翼尖局部坐标：side=0 左翼(-34)，side=1 右翼(+34)，y 随 flap 抬升。 */
export function wingTipLocal(side: 0 | 1, flap: number): CraneVec3 {
  return [side === 0 ? -34 : 34, flap * 11.5, 14];
}

export const TRAIL_POINT_COUNT = 28;

/** 曲速越低点越少，上限 26（L39897-L39899）。 */
export function trailMaxPoints(warp: number): number {
  return Math.min(14 + warp * 10, 26) | 0;
}

export const TRAIL_VERTEX_BODY = `attribute float aAge;
uniform float uSize;
uniform float uScale;
uniform float uWarp;
varying float vAge;
void main() {
  vAge = aAge;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float stretch = 1.0 + uWarp * 1.30;
  float ps = uSize * stretch * (1.0 - aAge * 0.72) * uScale / max(6.0, -mv.z);
  gl_PointSize = clamp(ps, 1.0, 42.0);
}`;

export const TRAIL_FRAGMENT_BODY = `uniform vec3 uColor;
uniform float uOpacity;
varying float vAge;
void main() {
  vec2 p = gl_PointCoord - vec2(0.5);
  float d = length(p);
  if (d > 0.5) discard;
  float a = (1.0 - smoothstep(0.02, 0.5, d)) * (1.0 - vAge * 0.88) * uOpacity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor * a, a);
}`;

export const TRAIL_DEFAULT_UNIFORMS: Readonly<Record<string, UniformScalar>> = {
  uSize: 1.10,          // L39060 领航鹤
  uScale: 430,          // L39061
  uWarp: 0,
  uColor: [0.973, 0.835, 0.494],  // L39063 0xf8d57e
  uOpacity: 0.92,                 // L39064
};

const stages = stage(TRAIL_VERTEX_BODY, TRAIL_FRAGMENT_BODY);

export const TRAIL_PROGRAM: ShaderProgram = {
  name: 'origami/wingtip-trail',
  vertex: stages.vertex,
  fragment: stages.fragment,
  uniforms: TRAIL_DEFAULT_UNIFORMS,
  notes: '翼尖柔光带：Points + additive，aAge 驱动尺寸与透明度衰减。',
};
