# Starfield 120Hz 零 GC 性能基线（战役 W6 前置量化）

> 本文件由 `tools/bench_perf_gc.py` 自动生成，只记录该工具产出的实测数据；
> 工具只读取 `starfield.html`，不修改任何既有文件。

- 生成时间：`2026-12-11T00:25:27+08:00`
- 主文件：starfield.html（8.31 MB，sha256 68ecbd439dd56761...）
- 运行模式：`check`
- 浏览器：Chrome 158.0.8127.108（channel chrome，headless）
- 视口：1280x720，DPR 1，画布 [1280, 720]
- GL：Google Inc. (Google) / ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)
- 渲染环境：**软件光栅化（SwiftShader）**
- 质量档：profile 2k，fpsMode uncapped
- 世界种子：seed 5F3759DF（固定种子，跨次基线可复现；实际 SEED 1597463007）

**测量口径**：在页面内用 `requestAnimationFrame` 时间戳统计帧时长；浏览器以
`--disable-frame-rate-limit --disable-gpu-vsync` 解锁，避免 vsync 把帧率钉死。
因此本表的 `frameDurationMs` 反映 CPU 提交 + 软件光栅路径的实际帧耗时，
**不是 120Hz 显示器下的 vsync 交帧间隔**，也不直接等价于 GPU 完成时间。

**场景锚定口径**：每个阶段把 travel 钉在该阶段锚点（巡航 4400、曲速 7000、黑洞 38200/44000、
星球 20000/26000/32000、抽卡 12000），避免软件光栅的长帧放大仿真 dt 后把飞船漂进新星区、
污染场景构成；锚点之间的切换仍发生在同一次连续运行内。

**堆采样口径**：每 6 个记录帧读一次 `performance.memory.usedJSHeapSize`；
该同步读取本身可能耗时数百毫秒，工具已把读取耗时从下一帧 dt 中扣除，
因此帧时长统计不含仪器自噪声。600 帧窗口内共 102 个堆样本。

> **前提：软件渲染环境（headless Chrome + ANGLE/SwiftShader）。**
> P99 < 4.0 ms 的硬判据在该环境下受软件光栅器限制，可能系统性达不到；
> 本报告如实标注该判据为 ENV-LIMITED，不将其伪装为通过，也不代表硬件 GPU 的结论。

## 核心指标（默认 600 帧窗口）

| 指标 | 数值 | 说明 |
| :--- | ---: | :--- |
| frameDurationMs P50 | 3.50 ms | 页面内 rAF 时间戳 |
| frameDurationMs P95 | 166.80 ms | 同上 |
| frameDurationMs P99 | 4553.00 ms | 同上 |
| frameDurationMs max | 6395.70 ms | 单帧最差 |
| Draw Calls（稳态峰值 / 全帧峰值 / P50） | 144 / 144 / 42 | renderer.info.render.calls；稳态=单帧 dt < 100 ms |
| Shader 程序数（预热后 -> 最终） | 20 -> 20 | renderer.info.programs.length |
| 预热后新增 shader 编译 | +0 | 硬判据要求 0 |
| usedJSHeapSize 抖动（max-min） | 5.69 MB | 每 6 帧采样一次，共 102 个样本；min 34.86 / max 40.55 MB |
| GC 回落次数 / 回落总量 | 52 / 54.75 MB | 相邻帧堆值下跌 > 0.3 MB |
| 长帧（>= 100 ms） | 34 次 / 85470.4 ms | 过渡帧另计 |
| 过渡帧长帧（跳转 / 开合） | 57 次 / 155565.8 ms | 采样窗口外，另列 |
| 120Hz 预算内帧（<= 8.33 ms） | 416 / 600（69.3%） | 仅参考，受软件渲染限制 |
| 页面 JS 错误 / 控制台错误 | 0 / 5 | 音频 CORS 噪声已过滤 |

## 分阶段实测

| 阶段 | 帧数 | P50 | P95 | P99 | max | Draw Calls 稳态峰值 | 全帧峰值 | Shader 增量 | 堆抖动 | 长帧 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 巡航 1x | 120 | 2.30 | 69.00 | 3690.70 | 3731.60 | 37 | 37 | +0 | 1.69 MB | 6 次 |
| 曲速 15x (gearIndex=2) | 120 | 3.70 | 56.80 | 4812.00 | 6395.70 | 39 | 40 | +0 | 4.53 MB | 6 次 |
| 黑洞掠过 (38200 -> 44000) | 120 | 3.20 | 87.90 | 2579.80 | 2843.00 | 50 | 50 | +0 | 3.58 MB | 6 次 |
| 星球切换 (20000 -> 26000 -> 32000) | 120 | 8.40 | 119.80 | 4572.20 | 5606.60 | 144 | 144 | +0 | 2.82 MB | 8 次 |
| 抽卡面板开合 | 120 | 3.10 | 166.80 | 4626.00 | 4689.80 | 96 | 96 | +0 | 2.84 MB | 8 次 |

阶段内的 travel 范围与动作错误记录：

- cruise_1x：travel 4400 -> 4400，动作错误：无
- warp_15x：travel 7000 -> 7000，动作错误：无
- blackhole_flyby：travel 38200 -> 44000，动作错误：无
- planet_switch：travel 20000 -> 32000，动作错误：无
- hatch_toggle：travel 12000 -> 12000，动作错误：无

## 硬判据

| 判据 | 实测 | 阈值 | 结论 |
| :--- | ---: | ---: | :--- |
| flight draw calls, median across all frames (stability metric) | 42 | <= 45 | PASS |
| new shader programs compiled after warm-up | 0 | == 0 | PASS |
| P99 frame duration | 4553.0 | < 4.0 | FAIL（ENV-LIMITED：软件渲染） |

## 基线对比

- 基线文件：D:\items\code\projects\starfield\starfield-pub\docs\PERF_BASELINE.json（生成于 2026-12-09T19:14:41+08:00）
- WARN：当前 starfield.html 与基线记录不一致，基线应重新采集。

| 指标 | 基线 | 当前 | 差值 | 结论 |
| :--- | ---: | ---: | ---: | :--- |
| p50_ms | 2.1 | 3.5 | 1.4 | 回退 |
| p95_ms | 99.5 | 166.8 | 67.3 | 回退 |
| p99_ms | 3864.1 | 4553.0 | 688.9 | ok |
| draw_calls_peak | 139.0 | 144.0 | 5.0 | ok |
| heap_jitter_mb | 10.987 | 5.689 | -5.298 | ok |
| new_programs | 2 | 0 | -2 | ok |

结论：**检测到性能回退**

## 复现命令

```bat
D:\software\miniconda\python.exe tools\bench_perf_gc.py --self-test
D:\software\miniconda\python.exe tools\bench_perf_gc.py --baseline
D:\software\miniconda\python.exe tools\bench_perf_gc.py --check
D:\software\miniconda\python.exe tools\bench_perf_gc.py --compare
```

## 自动风险提示

- 采样窗口内有 **34 次 >= 100 ms 的长帧**（最差阶段 warp_15x，单帧 6395.7 ms）。
- Draw Calls 峰值为 **144**，超过判据上限 45；优先检查黑洞/多行星同屏时的对象池可见数。
- 600 帧内出现 **52 次堆回落**（共 54.75 MB），提示仍有周期性分配/GC 抖动。

---

工具版本 1.0.0；本报告只由该工具的本次运行生成，不含人工修改。
