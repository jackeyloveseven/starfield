/**
 * sky.ts — 天空穹顶 + 5 大星域体积星云主色调。
 *
 * 蓝本：starfield.html
 *   - SKY_VERT / SKY_FRAG      L37673-L37701（sf-gpu-v3-native-engine，已上线）
 *   - 5 星域色板真值           L11711-L11717 `rawStyles`（sky / horizon / fog）
 *   - 星域权重                 L11736-L11747 `regionGeom()`（neb / bandS / bandG / cross）
 *   - 起航星域点色             L9251-L9255 intro <button class="destination" --dot>
 *
 * 相对蓝本只做了两件事，默认值下输出与原式逐像素一致：
 *   1) 把写死的星云带参数提成 uniform（uBandWidth=5.2 / uBandGain=1.0 / uDust=0.58），
 *      这样 5 个星域能各自塑形而不是只换颜色。
 *   2) 尘埃乘法加 clamp(…, 0.0, 1.0)，避免 uDust > 1 时颜色变负。
 *
 * GLSL ES 1.00：单一 precision 由 common.ts 前导提供；无 dFdx/dFdy；smoothstep 全升序。
 */
import { NOISE_GLSL, glsl, stage, type ShaderProgram, type UniformScalar } from './common.ts';

/** 顶点：世界方向直接由 position 归一化得到（球内相机，无需矩阵变换）。 */
export const SKY_VERTEX_BODY = `varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * 片元：银河带 `exp(-|gal.y| * w)` × 两层 fbm × 尘埃遮罩。
 * n1 慢速漂移给体积感，n2 高频做星云纤维，dust 层压出暗沙带。
 */
export const SKY_FRAGMENT_BODY = `varying vec3 vDir;
uniform float uTime;
uniform vec3 uSkyTint;
uniform vec3 uNebulaA;
uniform vec3 uNebulaB;
uniform float uBandWidth;   // 蓝本常数 5.2：越大带越窄
uniform float uBandGain;    // 星云总量增益，蓝本 1.0
uniform float uDust;        // 尘埃消光强度，蓝本 0.58
void main() {
  vec3 d = normalize(vDir);
  vec3 gal = normalize(vec3(d.x * 0.86 - d.y * 0.50, d.x * 0.50 + d.y * 0.86, d.z));
  float band = exp(-abs(gal.y) * uBandWidth);
  float n1 = fbm4(gal * 2.8 + vec3(0.0, 0.0, uTime * 0.002));
  float n2 = fbm4(gal * 6.4 - vec3(2.1, 1.4, 0.0));
  float dust = smoothstep(0.40, 0.72, fbm4(gal * 9.5 + 3.1));
  vec3 col = uSkyTint * 0.42;
  col += uNebulaA * band * n1 * 0.28 * uBandGain;
  col += uNebulaB * pow(band, 1.7) * smoothstep(0.35, 0.82, n2) * 0.24 * uBandGain;
  col *= clamp(1.0 - dust * band * uDust, 0.0, 1.0);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

/** 星域预设：颜色直接来自 rawStyles + intro 点色（十六进制已归一化到 0..1）。 */
export interface SkyRegionPreset {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly skyTint: readonly [number, number, number];
  readonly nebulaA: readonly [number, number, number];
  readonly nebulaB: readonly [number, number, number];
  readonly bandWidth: number;
  readonly bandGain: number;
  readonly dust: number;
  /** 取值出处：starfield.html 行号 + 字段。 */
  readonly source: string;
}

export const SKY_REGIONS: readonly SkyRegionPreset[] = [
  {
    id: 'near_stars',
    name: '近星海',
    subtitle: 'NEAR STARS',
    skyTint: [0.110, 0.169, 0.235],   // #1c2b3c rawStyles[0].sky
    nebulaA: [0.910, 0.851, 0.659],   // #e8d9a8 intro --dot
    nebulaB: [0.200, 0.282, 0.369],   // #33485e rawStyles[0].horizon
    bandWidth: 5.2,
    bandGain: 1.0,
    dust: 0.40,
    source: 'L11712 rawStyles[0] + L9251 dot + L37691 蓝本带系数',
  },
  {
    id: 'nebula_belt',
    name: '星云带',
    subtitle: 'NEBULA BELT',
    skyTint: [0.078, 0.102, 0.180],   // #141a2e rawStyles[1].sky
    nebulaA: [0.788, 0.561, 0.690],   // #c98fb0 intro --dot
    nebulaB: [0.169, 0.165, 0.306],   // #2b2a4e rawStyles[1].horizon
    bandWidth: 3.4,
    bandGain: 1.15,
    dust: 0.55,
    source: 'L11713 rawStyles[1] + L9252 dot + L11742 regionGeom.wash neb=1.35',
  },
  {
    id: 'meteor_belt',
    name: '陨石带',
    subtitle: 'METEOR BELT',
    skyTint: [0.055, 0.094, 0.133],   // #0e1822 rawStyles[2].sky
    nebulaA: [0.725, 0.698, 0.643],   // #b9b2a4 intro --dot
    nebulaB: [0.137, 0.267, 0.361],   // #23445c rawStyles[2].horizon
    bandWidth: 7.2,
    bandGain: 0.70,
    dust: 1.10,
    source: 'L11714 rawStyles[2] + L9253 dot + L11743 regionGeom.shimmer bandS=0.30',
  },
  {
    id: 'galactic_core',
    name: '星系核',
    subtitle: 'GALACTIC CORE',
    skyTint: [0.102, 0.086, 0.149],   // #1a1626 rawStyles[3].sky
    nebulaA: [0.949, 0.918, 0.839],   // #f2ead6 intro --dot
    nebulaB: [0.271, 0.227, 0.329],   // #453a54 rawStyles[3].horizon
    bandWidth: 4.6,
    bandGain: 1.30,
    dust: 0.35,
    source: 'L11715 rawStyles[3] + L9254 dot + L11742 regionGeom.co core neb=1.15',
  },
  {
    id: 'event_horizon',
    name: '事件视界',
    subtitle: 'EVENT HORIZON',
    skyTint: [0.016, 0.027, 0.047],   // #04070c rawStyles[4].sky
    nebulaA: [0.435, 0.545, 0.659],   // #6f8ba8 intro --dot
    nebulaB: [0.039, 0.071, 0.110],   // #0a121c rawStyles[4].horizon
    bandWidth: 6.4,
    bandGain: 0.42,
    dust: 1.35,
    source: 'L11716 rawStyles[4] + L9255 dot + L11743 regionGeom.void neb 下限 0.35',
  },
];

export function skyRegionById(id: string): SkyRegionPreset {
  const found = SKY_REGIONS.find((r) => r.id === id);
  if (!found) throw new Error('unknown sky region: ' + id);
  return found;
}

/** 把预设展开成 uniform 表；时间可由调用方每帧更新（原式只用 0.002 rad/s 漂移）。 */
export function skyUniforms(region: SkyRegionPreset, time = 0): Record<string, UniformScalar> {
  return {
    uTime: time,
    uSkyTint: region.skyTint,
    uNebulaA: region.nebulaA,
    uNebulaB: region.nebulaB,
    uBandWidth: region.bandWidth,
    uBandGain: region.bandGain,
    uDust: region.dust,
  };
}

const stages = stage(SKY_VERTEX_BODY, glsl(NOISE_GLSL, SKY_FRAGMENT_BODY));

export const SKY_PROGRAM: ShaderProgram = {
  name: 'sky',
  vertex: stages.vertex,
  fragment: stages.fragment,
  uniforms: skyUniforms(SKY_REGIONS[0]),
  notes: '天空穹顶 + 体积星云；默认近星海预设，可换成其余 4 个星域。',
};
