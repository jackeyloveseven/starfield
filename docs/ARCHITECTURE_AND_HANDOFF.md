# Starfield 架构与交接总纲（Architecture & Handoff Bible）

> **适用基线**：`v3.0.0.24`（Build 239，`master` 分支）  
> **核心入口**：[`starfield.html`](../starfield.html)（~9.27 MB 自包含单文件 WebGL2 引擎）  
> **兄弟文档**：设计愿景与数值/文案圣经见 [`VISION_AND_GAME_DESIGN.md`](VISION_AND_GAME_DESIGN.md)；日常构建命令、技能路由与硬性红线见 [`../AGENTS.md`](../AGENTS.md)

---

## 1. 核心美学原则与架构哲学

1. **《星际穿越》卡冈图雅（Gargantua）敬畏感**  
   黑洞不是二维贴图，而是基于广义相对论零测地线的实时着色器积分（540 步 Kick-Drift-Kick 辛积分）。视觉重心在于细锐的光子环、上下翘曲吸积盘透镜像与多普勒频移，以及极巨尺度的深空压迫感。
2. **NASA 极简遥测与无框电影字幕**  
   HUD 遵循“零重框、零信息轰炸”：航行态只保留极简遥测胶囊（`#toast` / 左上角状态）与无框电影字幕（`#comms-hud`），绝不在画面中央堆砌遮挡视线的暗色大弹窗。
3. **14 只折纸鹤编队与深邃深空**  
   以 14 只几何折纸飞船（升级为 18 三角面 + 双翼尖 `Points` 柔光带）沿解析时空曲线编队穿行，搭配深墨蓝纸底与克制星尘粒子，突出“纸上宇宙”的清冽质感。
4. **稀疏天体构图与纯球体美学**  
   天体之间保留充足留白（单帧聚焦单一主天体/奇观）；行星以纯球体（实时法线/大气散射/云层投影）与**炸毁裂解星**为主，拒绝低质 2D 贴片堆叠。
5. **移动端极简与 GPU-First**  
   手机端默认只展示必要引导与高对比触控轮盘；统一全屏原生 WebGL2 渲染管线吃满手机 GPU，同时提供 Focus Eco Guard（10 秒无操作自动降耗降温）。

---

## 2. 项目目录与构建管线

```text
starfield-pub/
├── starfield.html              # 主干单文件产物 (~9.27 MB, CRLF, 含内联 Three.js/GLB/基础音频)
├── AGENTS.md                   # AI 协作者速查手册（仓库地图、.agents/skills/ 路由、6 门禁 CI、硬性不变量）
├── src/                        # 18 个核心模块源码（17 .js + 1 .css，与 starfield.html 双向同步 + check-drift 守门）
│   ├── sf-gpu-v3-native-engine.js       # GPU v3 全屏 WebGL2/Three.js 渲染与编队引擎（init/renderFrame 已模块化拆解）
│   ├── sf-ui-v211-holographic-master.css # 全息 HUD、Safe Area、模态互斥与移动端响应式样式（已通过 equiv 零差异去重）
│   ├── sf-surface.js / sf-save-manager.js / sf-fleet-customizer.js / sf-gamepad-touch.js / sf-anomaly-scanner.js
│   ├── sf-living-planet-engine.js / sf-focus-engine.js / sf-hatch-*.js / sf-voyage-contracts.js / sf-hazard.js ...
│   └── data/                            # anomaly-chains.json, codex-280.json
├── assets/audio/               # 外置音频：narrator/ 旁白、scores/ 第 8–9 轨、sfx/ 10 枚离线音效采样
├── android/                    # Android WebView 离线壳工程（assets/ 须与根目录字节一致）
├── .agents/skills/             # 10 个项目级游戏开发专业 Skill（Shader/Three.js/UI/手感/优化等）
├── tools/                      # build_starfield.py / guard_starfield.py / verify_*.py / audit_*.py
├── docs/                       # 本文档、VISION_AND_GAME_DESIGN.md、工具绑定基线与 assets/
├── godot/                      # [实验/归档] Godot 4.3 原生 3D 工程
└── next/                       # [实验/归档] Next.js 实验工程
```

### 2.1 无损拆装与多端同步链路

1. **单文件拆装**：[`tools/build_starfield.py`](../tools/build_starfield.py) 通过正则定位 36 个 `<style>`、39 个 `<script>` 与 76 个 raw 块，在不破坏超过 200 KB 的 base64 内联资源前提下，将 `src/` 模块注入生成 `starfield.built.html`，并提供 `verify` 字节级往返校验。
2. **Android WebView 同步与 W7 桥接契约**：
   - 根目录的 `starfield.html`、`service-worker.js`、`planet_studio.html`、`version.json` 必须与 `android/app/src/main/assets/` 下镜像 100% 字节一致，由 [`tools/verify_assets_parity.py`](../tools/verify_assets_parity.py) 强校验（同时核对 `CACHE_VERSION`、`#sf-version-tag`、`localBuild` 与 `android/app/build.gradle` 版本号；`build_apk.ps1` 会用根 `version.json` 覆盖 assets 副本，因此**必须先改根再打包**）。
   - `MainActivity.java` 暴露 **17 个 `@JavascriptInterface` 方法**（接口别名 `StarfieldNativeBridge` / `StarfieldNative`），对应页面侧 9 处 + 壳注入 9 处共 18 个调用点，静态审计为 0 断链、0 参数失配。
3. **音频体积治理**：历史版本的 247 条语音（15.52 MB）与长曲目（17.55 MB）曾使单体文件膨胀至 ~35.96 MB；当前主干已外置重型音频资源（按需加载 + Service Worker 缓存），将 `starfield.html` 控制在 ~9.27 MB（仍稳固高于 8 MB OTA 软红线）。

---

## 3. 核心子系统架构速查

### 3.1 GPU v3 渲染管线（`src/sf-gpu-v3-native-engine.js`）

- **唯一主上下文与副上下文**：主场景仅在 `Engine.init()` 创建 1 个 `WebGLRenderer`；卡片缩略预览统一复用私有单实例 `CardOrbGL`（420×420 离屏渲染后 `drawImage` 拷贝，绝不每张卡新建上下文）。
- **星球着色器（`PLANET_FRAG` / `PLANET_FRAG_MOB`）**：片元级过程噪声地表（`bumpField` 海拔分段起伏）、无分支通道 `uCaustic`/`uCrack`/`uSwirl`/`uCity`/`uIceTint`、大气边缘散射与云层地表投影；移动端通过宏/精简分支控制采样预算。
- **黑洞吸积盘着色器（`BH_DISK_FRAG`）**：卡冈图雅吸积盘平面（**81° 倾角**，55° 会压扁丢失透镜环）、真实相对论多普勒、ISCO 光子环与独立 `uLensMode` 材质；`bhDiskMat.depthWrite = false` 防止切出大气硬边。
- **色彩管线与全屏后处理（`COMPOSITE_FRAG`）**：`sceneRT.texture.encoding = sRGBEncoding`（避免二次 gamma 或显示空间直接套 ACES 压暗画面）；半分辨率 2-pass 分离高斯 Bloom + ACES 色调映射 + `uBhRadius` 严格对齐黑洞实体半径。

### 3.2 宇宙生成与调度（`chunk(k)`、`env.travel` 与对象池）

- **航道锚点**：以 `env.travel` 作为当前航行里程/摄像机 Z 轴核心锚点（注意 Three.js 相机朝向 `-Z`，绑定世界坐标时须 `position.set(x, y, -z)`），结合 `chunk(k)` 确定性分段生成星域。
- **互斥与隔离原则**：`horizon`（黑洞专属分支，`k === 14 || (k > 14 && (k - 14) % 45 === 0)`）与 `hasEncounter`（英雄星球）互斥；新增奇观必须使用**独立 `rng` 流**（如 `hash(k, 种子常量)`），禁止污染主 `r()` 流。
- **固定池复用**：运行时在 `init()` 中于 `renderer.compile(sc, cam)` 之前预分配固定对象池（星球池、星系池、空间站/光门/遗迹池等），运行期只修改 `visible / position / scale / uniforms`，确保 `new_programs == 0` 且零 GC 抖动。

### 3.3 HUD 防重叠契约与双轨排版（`src/sf-ui-v211-holographic-master.css`）

- **状态互斥类**：严禁使用 `:has()`，统一由 `body.sf-modal-open`、`body.sf-debrief-open`、`body.sf-surface-active`、`body.flying` 控制图层显隐。
- **四层避让**：`#comms-hud`（无框字幕）、`#slingshot-toast`（引力弹弓/危险提示）、`#toast`（自动避让前两者）、`sf-fullscreen`（摄影/面板态彻底净化悬浮 UI）。
- **双轨字阶规范**：标签类微排版（badge/coords/specs/kbd/meta 等）下限 **`9.5px`**，正文类下限 **`11px`**；矮屏（高度 `<= 580px`）卡片星球舞台自动收束为 `84px` 防止底部动作按钮越界。

### 3.4 离线音频、地表探索与原子存档

- **点播台与音效**：9 轨典藏配乐——第 1–7 轨内联为 `data:` URL，第 8 轨 `assets/audio/scores/track_08.mp3` 与第 9 轨 `assets/audio/scores/track_09_ambient.mp3` 外置按需加载；主输出带压缩器防削波（峰值 `<= 0.95`）。10 枚离线音效采样位于 `assets/audio/sfx/`，由 `FlightAudio` 以 `fetch` + `decodeAudioData` 解码，缺失时回退 Web Audio 振荡器；新增曲目必须同步 `SCORES`、`originalTracks` 与 `.track-select-btn` 三处。
- **地表探索（`src/sf-surface.js`）**：`SFSurface` 管理 `IcosahedronGeometry(R, 12)` 地形 + 7 段海拔色带 + 海岸焦散，进出必须严格配对 `body.sf-surface-active` 互斥状态与资源释放（0 上下文泄漏）。
- **原子存档（`src/sf-save-manager.js`）**：`localStorage` 原子写入航行进度、图鉴、星核库存与设置；任何增量发现写入（如 `Codex.discover()`）必须先合并既有存储再落盘。

### 3.5 Godot 4.3 原生端坐标系差异（`godot/`）

若同步维护 Godot `.gdshader`，**不可直接照抄 WebGL 着色器**：
1. Godot 无内置 `cameraPosition`，须通过 `INV_VIEW_MATRIX` 提取相机世界坐标 `cam_pos`；
2. 吸积盘平面坐标系不同（Web 在 XY 平面，Godot 在 XZ 平面），切向速度向量 `(-dir.y, dir.x, 0)` 必须重解为 `(-dir.z, 0, dir.x)`。

---

## 4. 血泪踩坑与铁律清单（Build 185–239 全量实录）

| 编号 | 踩坑现象 | 根因与修复铁律（禁止回退） |
| :--- | :--- | :--- |
| **1. 桌面端 18.75s 编译冻结** | 首次进入场景卡死近 19 秒 | Windows ANGLE/D3D11 下 HLSL FXC 编译器对重型内联噪声展开耗时爆炸。**铁律**：保持 `bumpField` 拆分与有限步长/分支精简（Build 231 修复），改动 `PLANET_FRAG` 后必测冷启动编译耗时。 |
| **2. 移动端 MSAA / DPR 棘轮退化** | 手机端星球边缘锯齿或越飞越糊 | 动态降分辨率棘轮误触发或 DPR 被压低。**铁律**：维持移动端 1.85x–2.0x DPR、片元 `uScreenPx` 抗锯齿与轻量 CAS 锐化（Build 227/231），禁止用粗暴降 DPR 换帧率。 |
| **3. 卡冈图雅套娃、硬边与糊屏** | 透镜重影套娃、吸积盘切出大气硬边、或起航帧整屏纯黑 | `uBhRadius` 未对齐；`bhDiskMat.depthWrite` 写入深度遮挡大气；旧 `r=6800` 导致视界张角 83° 糊满竖屏。**铁律**：同步 `uBhRadius`（Build 233），保持 `depthWrite = false`、81° 倾角、`r=1300` 及外移米勒水星（Build 212/234）。 |
| **4. 拖拽视角时星球突然消失** | 旋转镜头或拖拽时近景/侧翼星球闪烁消失 | 视锥剔除或投影矩阵未考虑包围球余量。**铁律**：保留相机转向剔除余量与对象池同步逻辑（Build 228/232）。 |
| **5. `Escape` 键状态粘滞误弹抽屉** | 按 `Escape` 关闭模态框时同时弹出系统抽屉并拦截点击 | 键盘事件冒泡与模态关闭状态未做单次消费互斥。**铁律**：`Escape` 优先关闭顶层模态/面板并阻断穿透（Build 234）。 |
| **6. `file://` 协议外链音频 CORS 报错** | 双击打开 `starfield.html` 时控制台刷屏 CORS 错误 | 本地 `file://` 协议下 `fetch` 请求外部 `.mp3` 被同源策略拦截。**铁律**：检测 `file://` 协议时静默降级或跳过外链音频拉取（Build 234 旁白、Build 239 SFX 采样）；`_loadSample()` 同样必须持有守卫，不能只在 `_preloadSamples()` 提前返回。 |
| **7. `#intro` 启动遮罩手机端幽灵残影** | 开屏后触摸仍被半透明遮罩或缓慢淡出动画拦截 | `#intro` 淡出动画过长且未及时脱离交互流。**铁律**：保持 `#intro` 0.36s 快速退场并立即释放 `pointer-events`（Build 234）。 |
| **8. CSS `:has()` 破坏旧版 Android WebView** | 部分安卓机面板互斥完全失效 | 旧版系统 WebView 不支持 CSS `:has()`。**铁律**：主样式注释外**零 `:has(`**，一律用 JS 切换 `body` 状态类。 |
| **9. 色彩管线二次 Gamma 压暗** | 画面过暗或高光死白 | 显示空间直接套 ACES 或 RT 编码错配。**铁律**：保持 `sceneRT.texture.encoding = sRGBEncoding`，Bloom 与 ACES 仅在最终合成 pass 执行。 |
| **10. `Codex.init()` 延迟触发覆盖存档** | 玩家重开后已解锁图鉴丢失（W9 假绿根因） | 开场渲染先走 `discover()`，而 `Codex.init()` 在点 BEGIN 后才跑，导致旧存档被空表覆盖。**铁律**：`discover()` 写回前必须先读取并合并既有 `localStorage`。 |
| **11. `renderer.info` 多 pass 重置陷阱** | Draw Calls 验收永远读到 `1`（假通过） | Three.js 每次 `r.render()` 开头都会 reset `renderer.info.render.calls`，帧末只能读到最后一个 composite pass。**铁律**：统计 Draw Calls 必须在 `r.render` 外包一层记录单帧所有 pass 的 `max`。 |
| **12. CRLF 破坏与 `src/` 块过期回滚** | `git diff` 出现 38,000 行全量冲突，或 `build` 后改动静默消失 | Python 默认按 LF 写回破坏 CRLF；只改 `starfield.html` 未同步 `src/`。**铁律**：读写主文件必须保留原始 CRLF；改 `src/` 或主文件后必跑 `build_starfield.py check-drift` / `verify`。 |
| **13. GLSL 字符串换行与降序 `smoothstep`** | `node --check` 报未闭合字符串，或着色器跨驱动黑屏 | JS 内联 GLSL 写入真实换行或跨行注释误删代码；GLSL ES 1.00 中 `smoothstep(1.0, 0.5, t)`（edge0 ≥ edge1）属未定义行为。**铁律**：转义 `\n`、单行注释、`smoothstep` 一律升序。 |
| **14. 全文件正则改 CSS 误伤 JS / `!important` 覆盖隐藏** | CSS 批改脚本破坏 JS 花括号，或隐藏按钮突然可见 | 正则跨出 `<style>` 块；在 `.sc-act-btn` 写 `display: inline-flex !important` 盖掉 `#sf-contract-*-btn` 的 `display: none`。**铁律**：按 `<style>` 块边界遍历，撑热区用 `padding` 不用 `display !important`。 |
| **15. `POEMS` 数组误调 `.replace()` 与测试假象** | 点开「航行手记」必崩；SwiftShader 下误报 `slow_step` / 音频静音故障 | `POEMS` 元素是行数组 `['行1','行2']`；无头 Chrome 下 `ctx.state === 'suspended'` 冻结音频时钟，软件光栅拉高单步往返耗时。**铁律**：手记渲染前先 `.join('\n')`；性能/音频绝对值标明 `ENV-LIMITED`，以真机为准。 |
| **16. 生态暗面亮度不随色板变化** | W1 审计 10 组星球压暗 `uCol` 仍过亮 | 暗面亮度由 `PLANET_FRAG` 中 `atmoRim`、云层暗面透射率与 `emissive` 分支主导，与调色板无关。**铁律**：调整明暗对比须从着色器光照分支入手。 |
| **17. 点播台 SCORES / originalTracks / 按钮三处脱节** | 第 9 轨（`track_09_ambient`）切到时标题不更新、无激活按钮，`N` 键切歌提示缺失 | Build 238 只向 `SCORES` 追加音频源，未补 `originalTracks` 元数据与设置抽屉 `data-track="8"` 按钮。**铁律**：新增曲目必须三处同步且下标一致（Build 239）。 |

---

## 5. 四轨未来演进蓝图（Future-Model Upgrade Blueprint）

### Track 1：WebGPU / 真光线步进 Kerr 黑洞 + 3D 深空三奇观
- **Kerr 黑洞与统一管线**：在支持 WebGPU 的设备上提供可选 Compute/Raymarching 后端，将吸积盘体积散射、克尔自旋拖曳与多体引力透镜统一至单一渲染通道。
- **合入 W10 3D 深空三奇观**：在 `chunk(k)` 挂载 `pulsars` / `iceMeteors` / `dysonRings` 兄弟数组（独立 `rng` 流，避开 `horizon` 与 `hasEncounter`），在 `src/sf-gpu-v3-native-engine.js` 预分配 3 个共享几何对象池，以 **`+4` Draw Calls** 预算实现脉冲星双极喷流、冰晶流星柔光拖尾与古戴森断环遗迹。

### Track 2：玩法与「先看见再挣到」领地宇宙闭环
- **地表 × 卡牌反哺**：打通 [`src/sf-surface.js`](../src/sf-surface.js) 地表奇观采集与星图卡牌词条（6 类词条 + 同系羁绊）的双向数值链路。
- **领地宇宙上线**：按 [`VISION_AND_GAME_DESIGN.md`](VISION_AND_GAME_DESIGN.md) 落地「探索遇见待孵化轮廓 → 15/30/60min 专注（8+1 保底 + 盲盒揭晓）→ 3:4 三层实体卡 → 自动排列 + 引力预算领地巡查」。

### Track 3：渐进式 `src/` 模块化与 CSS 债务清算（视觉基线先行）
- **现状债务**：`starfield.html` 内仍残留 36 个 `<style>` 块（`tools/audit_css.py` 扫描 37 个匹配块：1,478 条规则、2,850 处 `!important`、114 个跨块重复选择器，见 [`CSS_CONSOLIDATION_PLAN.md`](CSS_CONSOLIDATION_PLAN.md)）及未抽离的音频/图鉴/合约脚本。
- **铁律路线**：
  1. **先锁视觉基线**：任何 CSS 合并/重排前，必须先跑通全状态截图哈希基线（`docs/visual_baseline.json`）与 `tools/verify_css_equiv.py`（11,760 组计算样式对比），严禁在无基线时一次性重排 36 个 `<style>` 块顺序；
  2. **按风险分批**：先合并同块高 `!important` 重复声明，再合并 `card-actions` / `card-bottom`，最后处理高特异性 `body #sf-hatch`；
  3. **逐步抽离 `src/`**：依托 `tools/build_starfield.py` 将剩余模块迁入 `src/` 并保持单文件产物等价。

### Track 4：`web-infra-dev/midscene` VLM 自动化视觉回归 QA
- 引入多模态视觉语言模型（Midscene）替代脆弱的纯坐标自动化脚本，对手机横竖屏切换、灵动岛/手势条 Safe Area、暗/强光背景 HUD 可读性、触控轮盘热区及 3D 星球开卡仪式进行语义级端到端视觉验收。
