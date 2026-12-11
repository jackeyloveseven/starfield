# M4 — 电影级 WebAudio 声景（next/src/audio）

星场 Wave 6 的音频模块：TypeScript 源码 + 零依赖构建 + 可复现的 headless 验收。
蓝本取自 starfield.html 的 `window.StarfieldFlightAudio`（ensureCtx /
setLifecyclePaused / update(effWarp, sling) / playGateChime），在其上扩展为
四总线混音图、反馈回声、品阶仪式与压缩器防削波。全部代码只写在 `next/` 内，
根目录 starfield.html / src/ / tools/ 既有文件均未改动。

## 文件清单与行数

| 文件 | 行数 | 职责 |
| --- | ---: | --- |
| `next/src/audio/context.ts` | 276 | AudioContext 生命周期、手势解锁、suspend/resume、state 断言、节点登记表 |
| `next/src/audio/master.ts` | 265 | 四总线、musicDuck、DynamicsCompressor、150 ms 前后台平滑静音 |
| `next/src/audio/drone.ts` | 192 | 双振荡器 + 低通 + LFO 的引力潮汐垫音 |
| `next/src/audio/pentatonic.ts` | 317 | D 宫五声音阶连击回声（有界反馈 + 声部上限） |
| `next/src/audio/ritual.ts` | 228 | 品阶开卡竖琴（tier 分层音高 + beat 量化 + 压音乐） |
| `next/src/audio/index.ts` | 158 | 公共入口 FlightSoundscape / createSoundscape |
| `next/src/audio/build.mjs` | 98 | 零依赖 TS 构建（node 22 stripTypeScriptTypes），同时校验 350 行预算 |
| `next/src/audio/verify/harness.ts` | 269 | 浏览器验收 harness（离线渲染 + 实时泄漏/生命周期） |
| `next/src/audio/verify/scenarios.ts` | 167 | 离线渲染场景与采样统计 |
| `next/src/audio/verify/page.html` | 29 | 最小验收页面（唯一依赖 dist/） |
| `next/tools/verify_audio.py` | 349 | 验收脚本，支持 `--self-test` / `--check` |

生成物（构建产生、非源码）：`next/src/audio/dist/*.js`、
`next/src/audio/verify/harness.js`、`next/src/audio/verify/scenarios.js`、
`next/src/audio/audio_report.json`。

## 混音图

```
music ──► musicDuck ──┐
sfx ──────────────────┼─► mix ─► DynamicsCompressor ─► masterGain(0.85) ─► destination
ui ───────────────────┤
ambience ─────────────┘
```

- 玩家滑块 → 总线 gain：`slider^2`，0 直接置 0（不是 -inf 自动化）；diag 里同时给 dB。
- musicDuck 是独立总线：仪式压音乐不会覆盖玩家的 music 滑块。
- 压缩器是安全网：threshold -18 dB / knee 12 / ratio 4 / attack 3 ms / release 250 ms。
- master 上限 0.85（-1.4 dBFS），低于 0.95 峰值红线；静音 = `setTargetAtTime(0, now, 0.03)`
  加 `setValueAtTime(0, now + 0.15)`，150 ms 后目标与实测值都精确为 0。

## audio-design SKILL.md 条款落实情况

| skill 条款 | 落实位置 | 验收证据 |
| --- | --- | --- |
| workflow 2 总线布局（Master ← Music/SFX/UI/Ambience） | master.ts 构造器 | `four buses`、`busCount=4` |
| workflow 3 滑块→dB：平方后换增益，0 静音 | master.ts `sliderToGain`/`setBusVolume` | `slider squared to gain`（0.5→0.25，-12.04 dB）、`slider 0 mutes the bus` |
| workflow 4 余量：真峰值 ≤ -1 dBTP，母线上限 | master.ts `DEFAULT_CEILING=0.85` | `sample peak <= 0.95`（实渲染峰值 0.177） |
| workflow 5 / pattern 2 侧链式压音乐 | master.ts `musicDuck` + `duckMusic`（attack τ=10 ms，release τ=120 ms，-9 dB） | `ducking dip and recovery`（0.355 → 1.0） |
| workflow 6 自适应音乐分层 | drone.ts 按 warp/sling/tide 调制；ritual.ts 按 tier 分层 | `drone` diagnostics、`revealAt` 落在 beat 网格 |
| pattern 3 重复音效变体（音高/音量偏移） | pentatonic.ts 确定性 PRNG ±8 cent、±10% 电平，音高按 combo 上行 | `echo/feedback`、`30-combo burst peak` |
| pattern 4 beat 量化 | ritual.ts 默认下一拍；pentatonic.ts 可选 beat/eighth/sixteenth | 正常渲染 `revealAt=1.875`（96 BPM，0.625 s/拍） |
| gotcha 削波 / 母线上限 | master.ts 压缩器 + 0.85 上限 | `compressor params sane` + 峰值判据 |
| gotcha one-shot 泄漏 | pentatonic/ritual 声部上限 + `onended` 断开并释放 | `100 toggles: zero tracked nodes`、`one-shots released`、全局 `globalCreated=0` |

## 硬测判据（headless 下真实可测）

1. 离线渲染真实样本峰值 ≤ 0.95（OfflineAudioContext 渲染产品图，非代理量）。
2. master 链上存在 `DynamicsCompressorNode` 且参数合理。
3. 静音：调度目标为 0；实时 gain 200 ms 后为 0；渲染尾段样本严格为 0。
4. 100 次前后台开关：引擎登记表零新增、零存活增长；同时用 BaseAudioContext 原型探针
   做全局独立计数（同样 0）。
5. 40 次连击后声部归零、存活节点不增长；反馈 0.42 < 0.6。
6. 压音乐 -9 dB 并恢复；suspend/resume 与 state 断言生效。
7. 检测器活性：故意削波配置（无压缩器 + 1.65 上限 + 6 个 0.42 振幅振荡器）实测峰值
   1.89，被同一判据判 FAIL（`--self-test` 里断言这一点）。
8. 每个源文件 ≤ 350 行（脚本内自动检查）。

## ENV-LIMITED（本机 headless 无法测，不假装通过）

- 真实听感：扬声器/耳机试听（headless 无声卡端点）。
- 积分响度（LUFS）与 true peak：本机未安装 ffmpeg，无法跑 ebur128。
- 2–5 分钟整段捕获响度。
- TypeScript 编译期类型检查：本机无 tsc，仅用 node 内建 stripTypeScriptTypes 做类型擦除；
  运行时行为由上面 37 项硬测覆盖，但静态类型错误不会被抓。
- 实时 AudioContext 在本次会话实测为 `running`（`--autoplay-policy=no-user-gesture-required`），
  若换环境被挂起，脚本会把时钟/声部流失/压音乐三项自动降级标为 ENV-LIMITED，
  节点计数判据仍照常硬测。

## 构建与验收

```powershell
# 构建（type-strip → dist/，同时检查 350 行预算）
node next/src/audio/build.mjs
# 构建产物是否最新（CI 用）
node next/src/audio/build.mjs --check

# 验收：37 项硬判据
D:\software\miniconda\python.exe next\tools\verify_audio.py --check
# 自测：参考模型 + 真实削波渲染，检测器必须能报 FAIL
D:\software\miniconda\python.exe next\tools\verify_audio.py --self-test
```

## 生产接入（替换 FlightAudio 调用）

```js
import { createSoundscape } from './next/src/audio/dist/index.js';
const audio = createSoundscape();                 // 真实时 AudioContext，首次手势解锁
audio.setBusVolume('music', 0.8);                 // 0..1 滑块
audio.update({ warp: effWarp, sling: sling, gravityTide: tide });
audio.combo(combo);                               // 原 playGateChime(combo)
audio.ping();                                     // 原 playSonarPing()
audio.reveal('legendary');                        // 品阶开卡
document.addEventListener('visibilitychange', () => audio.setForeground(!document.hidden));
```

## 取舍说明

- 连击回声 `maxVoices=6`：超出直接丢弃而不是堆叠（宁可少一声，不泄漏节点）。
- 连击默认不量化（保持手感），仪式默认量化到下一拍（SKILL pattern 4）；两者都可显式传
  `quantize: 'beat' | 'eighth' | 'sixteenth' | 'none'`。
- 三件套均未引入 three.js：本模块是纯音频图，不依赖 libs/three.min.js 或 GLTFLoader；
  验收页面也不加载任何外网 CDN。
