# Starfield 架构与交接总纲（Architecture & Handoff Bible）

> **适用基线**：`v3.0.0.19`（Build 234，`master` 分支）  
> **核心入口**：[`starfield.html`](../starfield.html)（~9.27 MB 自包含单文件 WebGL2 引擎）  
> **协作者速查**：日常构建命令与硬性红线见 [`AGENTS.md`](../AGENTS.md)

---

## 1. 核心愿景与美学原则

1. **《星际穿越》卡冈图雅（Gargantua）敬畏感**  
   黑洞不是二维贴图，而是基于广义相对论零测地线的实时着色器积分。视觉重心在于细锐的光子环、上下翘曲吸积盘透镜像，以及极巨尺度的深空压迫感。
2. **NASA 极简遥测与无框电影字幕**  
   HUD 遵循“零重框、零信息轰炸”：航行态只保留极简遥测胶囊（#toast / 左上角状态）与无框电影字幕（`#comms-hud`），绝不在画面中央堆砌遮挡视线的暗色大弹窗。
3. **14 只折纸鹤编队与深邃深空**  
   以 14 只几何折纸飞船沿解析时空曲线编队穿行，搭配深墨蓝/深空背景与克制的星尘粒子，突出“纸上宇宙”的清冽质感。
4. **稀疏天体构图与纯球体美学**  
   天体之间保留充足留白（稀疏间距，单帧聚焦单一主天体/奇观）；行星以纯球体（实时法线/大气散射/云层）与**炸毁裂解星**（冷冽暗黑火山黑曜石环绕碎块）为主，拒绝低质 2D 贴片堆叠。
5. **移动端极简与低信息轰炸**  
   手机端默认只展示必要引导与高对比触控轮盘；严禁多条 Toast、事件条与模态弹窗同时轰炸屏幕。

---

## 2. 项目目录与构建管线

```text
starfield-pub/
├── starfield.html              # 主干单文件产物 (~9.27 MB, CRLF, 含内联 Three.js/GLB/基础音频)
├── src/                        # 核心模块源码（与 starfield.html 双向同步）
│   ├── sf-gpu-v3-native-engine.js       # GPU v3 全屏 WebGL2/Three.js 渲染与编队引擎
│   ├── sf-ui-v211-holographic-master.css # 全息 HUD、Safe Area、模态互斥与移动端响应式样式
│   ├── sf-surface.js                    # SFSurface 地表探索生命周期管理
│   ├── sf-save-manager.js               # localStorage 原子存档与状态恢复
│   └── data/                            # anomaly-chains.json, codex-280.json
├── android/                    # Android WebView 离线壳工程（assets/ 须与根目录字节一致）
├── tools/                      # build_starfield.py / guard_starfield.py / verify_*.py / audit_*.py
├── docs/                       # 本文档、工具绑定基线（COPY_*.md, visual_baseline.json）及 archive/
├── godot/                      # [实验/归档] Godot 4.3 原生 3D 工程
├── next/                       # [实验/归档] Next.js 实验工程
└── starfield-v3.html           # [历史切片] 早期 GPU v3 独立垂直切片页
```

### 无损拆装与多端同步链路

1. **单文件拆装**：[`tools/build_starfield.py`](../tools/build_starfield.py) 通过正则定位 `<style>` / `<script>` 块，在不破坏超过 200 KB 的 base64 内联资源前提下，将 `src/` 模块注入生成 `starfield.built.html`，并提供 `verify` 字节级往返校验。
2. **Android WebView 同步**：根目录的 `starfield.html`、`service-worker.js`、`planet_studio.html`、`version.json` 必须与 `android/app/src/main/assets/` 下镜像 100% 字节一致，由 [`tools/verify_assets_parity.py`](../tools/verify_assets_parity.py) 强校验（同时核对 `CACHE_VERSION`、`#sf-version-tag` 与 `localBuild` 四处版本号）。
3. **音频体积治理**：历史版本的 247 条语音与长曲目曾使单体文件膨胀至 ~36 MB；当前主干已外置重型音频资源，将 `starfield.html` 控制在 ~9.27 MB（仍稳固高于 8 MB OTA 软红线）。

---

## 3. 核心子系统架构速查

### 3.1 GPU v3 渲染管线（`src/sf-gpu-v3-native-engine.js`）

- **星球着色器（`PLANET_FRAG` / `PLANET_FRAG_MOB`）**：片元级过程噪声地表（`bumpField`）、大气边缘散射与云层投影；桌面端与移动端共享核心数学逻辑，移动端通过宏/精简分支控制采样预算。
- **黑洞吸积盘着色器（`BH_DISK_FRAG`）**：卡冈图雅吸积盘平面与动态湍流，配合 `bhDiskMat` 的深度策略实现吸积盘与周边天体、大气的平滑融合。
- **全屏合成后处理（`COMPOSITE_FRAG` / `COMPOSITE_FRAG_MOB`）**：接收主渲染缓冲与 `uBhRadius` uniform，在屏幕空间计算黑洞引力透镜偏折、Bloom 泛光与 ACES 色调映射，保证透镜半径与黑洞实体几何严格对齐。

### 3.2 宇宙生成与调度（`chunk(k)`、`env.travel` 与对象池）

- **航道锚点**：以 `env.travel` 作为当前航行里程/摄像机 Z 轴核心锚点，结合 `chunk(k)` 确定性分段生成星域奇观，避免跨区块天体在视点堆叠。
- **固定池复用**：运行时维护 **24 星球池** 与 **12 星系池**，按视距与朝向动态回收复用 GPU 网格与 Uniform，避免飞行过程中的 GC 抖动与 WebGL 内存泄漏。

### 3.3 HUD 防重叠契约（`src/sf-ui-v211-holographic-master.css`）

- **状态互斥类**：不依赖 `:has()`，统一由 `body.sf-modal-open`、`body.sf-debrief-open`、`body.sf-surface-active`、`body.flying` 控制图层显隐。
- **四层避让**：
  - `#comms-hud`：无框电影字幕条，模态打开或地表探索时自动隐藏；
  - `#slingshot-toast`：引力弹弓与危险提示，非飞行态或模态态隐藏；
  - `#toast`：桌面端自动避让 `#comms-hud` 与 `#slingshot-toast`，实测重叠清零；
  - `sf-fullscreen`：全屏摄影/面板态下彻底净化冗余悬浮 UI。

### 3.4 离线音频与存档（`src/sf-save-manager.js`）

- 前 6 首古典名曲由 Web Audio API 纯数学物理合成（零外部采样依赖）；
- `localStorage` 原子写入航行进度、星球图鉴命名、星核库存与设置状态。

---

## 4. 血泪踩坑与铁律清单（Build 185–234）

| 编号 | 踩坑现象 | 根因与修复铁律（禁止回退） |
| :--- | :--- | :--- |
| **1. 桌面端 18.75s 编译冻结** | 首次进入场景卡死近 19 秒 | Windows ANGLE/D3D11 下 HLSL FXC 编译器对重型内联噪声展开耗时爆炸。**铁律**：必须保持 `bumpField` 拆分与有限步长/分支精简（Build 231 修复），改动 `PLANET_FRAG` 后必测冷启动着色器编译时间。 |
| **2. 移动端 MSAA / DPR 棘轮退化** | 手机端星球边缘锯齿或越飞越糊 | 动态降分辨率棘轮误触发或 DPR 被压低。**铁律**：维持移动端 1.85x–2.0x DPR、片元 `uScreenPx` 抗锯齿与轻量 CAS 锐化（Build 227/231），禁止用粗暴降 DPR 换帧率。 |
| **3. 卡冈图雅套娃与大气硬边** | 黑洞透镜出现重影套娃，或吸积盘切出大气硬边接缝 | `COMPOSITE_FRAG` 与实体球半径未对齐；`bhDiskMat.depthWrite` 写入深度缓冲遮挡后方大气。**铁律**：严格同步 `uBhRadius`（Build 233），并保持 `bhDiskMat.depthWrite = false` 与外移米勒伴星出主锥面（Build 234）。 |
| **4. 拖拽视角时星球突然消失** | 旋转镜头或拖拽时近景/侧翼星球闪烁消失 | 视锥剔除或世界坐标投影矩阵在旋转时未考虑包围球余量。**铁律**：保留相机转向剔除余量与对象池同步逻辑（Build 228/232）。 |
| **5. `Escape` 键状态粘滞误弹抽屉** | 按 `Escape` 关闭模态框时同时弹出系统设置抽屉并拦截点击 | 键盘事件冒泡与模态关闭状态未做单次消费互斥。**铁律**：`Escape` 优先关闭顶层模态/面板并阻断穿透（Build 234）。 |
| **6. `file://` 本地协议外链音频 CORS 报错** | 双击打开 `starfield.html` 时控制台刷屏 CORS 错误 | 本地 `file://` 协议下 `fetch` / Audio 请求外部 `.mp3` 被浏览器同源策略拦截。**铁律**：检测 `file://` 协议时静默降级或跳过外链旁白拉取（Build 234）。 |
| **7. `#intro` 启动遮罩手机端幽灵残影** | 开屏后触摸仍被半透明遮罩或缓慢淡出动画拦截 | `#intro` 淡出动画过长且未及时脱离交互流。**铁律**：保持 `#intro` 0.36s 快速退场并立即释放 pointer-events（Build 234）。 |
| **8. CSS `:has()` 导致旧版 Android WebView 失效** | 部分安卓机面板互斥完全失效 | 旧版系统 WebView 内核不支持 CSS `:has()` 选择器。**铁律**：`src/sf-ui-v211-holographic-master.css` 注释外**零 `:has(`**，一律使用 JS 切换 `body` 状态类。 |

---

## 5. 面向未来更强模型的演进路线图

1. **WebGPU 与真光线步进黑洞**：在支持 WebGPU 的设备上提供可选 Compute/Raymarching 渲染后端，将卡冈图雅吸积盘体积散射与多体引力透镜统一至单一管线。
2. **深度玩法闭环（舰队遗物 + 地表探索）**：打通 [`src/sf-surface.js`](../src/sf-surface.js) 地表探索与局外星图卡牌/舰队遗物词条的数值反哺，让“探索 → 孵化 → 改装 → 深域”形成长期驱动。
3. **渐进式 `src/` 模块化**：依托 `tools/build_starfield.py` 的无损拆装能力，继续将 `starfield.html` 中剩余的音频、图鉴与合约逻辑安全抽离至 `src/`，同时保持最终单文件分发形态不变。
4. **接入 `web-infra-dev/midscene` 视觉回归与横竖屏交互升级**：利用多模态 UI 自动化（Midscene）替代脆弱的纯坐标脚本，对手机横竖屏切换、HUD 零重叠、暗/强光背景可读性及手势轮盘进行端到端视觉验收。
