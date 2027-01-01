# AGENTS.md — Starfield AI 协作者速查指南

> 当前主干基线：**v3.0.0.24 (Build 239)** ｜ 核心产物：`starfield.html`（~9.27 MB，单文件自包含 WebGL2 纸上宇宙）  
> - 愿景、玩法闭环、词条经济公式与文案规范：[`docs/VISION_AND_GAME_DESIGN.md`](docs/VISION_AND_GAME_DESIGN.md)  
> - 深度架构、Build 185–239 踩坑铁律与四轨演进蓝图：[`docs/ARCHITECTURE_AND_HANDOFF.md`](docs/ARCHITECTURE_AND_HANDOFF.md)

---

## 1. 仓库地图（Repo Map）

| 路径 | 职责与定位 | 修改约束 |
| :--- | :--- | :--- |
| `starfield.html` | 唯一生产入口（Web / PWA / Android WebView OTA），含内联资源与 `src/` 注入块 | **不可低于 8 MB**；须保持严格 CRLF |
| `src/` | 主干已抽离的 **18 个核心源码模块**（17 `.js` + 1 `.css`）+ `src/data/`（`anomaly-chains.json`, `codex-280.json`） | 修改后须回写并同步 `starfield.html` 与 Android 镜像 |
| `src/sf-gpu-v3-native-engine.js` | 全屏 WebGL2/Three.js GPU v3 渲染管线（`PLANET_FRAG`, `BH_DISK_FRAG`, `COMPOSITE_FRAG`, 14 折纸鹤编队） | 注意 FXC 编译耗时与移动端 DPR/MSAA 契约 |
| `src/sf-ui-v211-holographic-master.css` | 统一全息 HUD、移动端触控轮盘、Safe Area 与模态互斥样式 | **严禁在注释外出现 `:has(`** |
| `src/sf-surface.js` | `SFSurface` 星球地表探索生命周期子系统 | 配合 `body.sf-surface-active` 互斥状态 |
| `src/sf-save-manager.js` | `localStorage` 原子存档与容错迁移 | 保持向后兼容与离线可用 |
| `android/app/src/main/assets/` | Android WebView 离线镜像（须与根目录 100% 字节一致） | 修改根资产后必须同步镜像 |
| `service-worker.js` / `version.json` / `manifest.json` / `planet_studio.html` | PWA 缓存、OTA 版本契约与 3D 星球调参台 | 4 处版本号必须严格自洽 |
| `.agents/skills/` | **10 个项目级游戏开发专业 Skill**（Shader / Three.js / UI / 手感 / 性能 / 音频等） | 动手前先按第 2 节路由加载对应 `SKILL.md` |
| `assets/audio/` | 外置音频资产：`narrator/` 旁白、`scores/track_08.mp3`、`scores/track_09_ambient.mp3`、`sfx/` 10 枚离线音效采样 | 按需 fetch + SW 缓存；`file://` 下必须静默降级，严禁发起外部 fetch |
| `tools/` | 无损拆装脚本（`build_starfield.py`）、护栏（`guard_starfield.py`）、CI/审计脚本 | 仅在维护工具链时修改 |
| `docs/` | 设计圣经（`VISION_AND_GAME_DESIGN.md`）、架构总纲（`ARCHITECTURE_AND_HANDOFF.md`）、工具绑定基线（`COPY_*.md`, `visual_baseline.json`）与 `assets/` | 根目录工具绑定文件勿随意移动 |
| `.github/workflows/` | GitHub Actions（`ci-verify.yml`, `pages.yml`, `build-apk.yml`） | **只读禁区：严禁擅自修改** |
| `godot/` / `next/` | Godot 4.3 原生实验端、Next.js 实验壳 | 非当前主干 Web 发布入口 |

---

## 2. 项目级专业技能（`.agents/skills/` — 修改前必读）

本仓库在 `.agents/skills/` 下内置了 **10 个游戏开发专项 Skill**。涉及对应领域改动时，**必须先读取对应 `SKILL.md`** 以遵循行业最佳实践，避免低级视觉/性能/手感回退：

| Skill 名称 | 路径 | 适用任务场景 |
| :--- | :--- | :--- |
| `shader-programming` | [`.agents/skills/shader-programming/SKILL.md`](.agents/skills/shader-programming/SKILL.md) | 编写或调试 GLSL/HLSL 着色器、Fresnel 边缘光、黑洞透镜、后处理、GLSL→Godot 移植 |
| `threejs-scene-setup` | [`.agents/skills/threejs-scene-setup/SKILL.md`](.agents/skills/threejs-scene-setup/SKILL.md) | `WebGLRenderer`、相机、`resize`、帧循环与 WebGPURenderer 后端演进 |
| `threejs-materials-lighting` | [`.agents/skills/threejs-materials-lighting/SKILL.md`](.agents/skills/threejs-materials-lighting/SKILL.md) | Three.js 材质、光照、HDR 环境光、色调映射与 `EffectComposer` 色彩空间 |
| `threejs-gltf-loading` | [`.agents/skills/threejs-gltf-loading/SKILL.md`](.agents/skills/threejs-gltf-loading/SKILL.md) | GLB/glTF 彩蛋/母舰模型加载、动画混合、骨架克隆与缩放/404 排查 |
| `procedural-gen` | [`.agents/skills/procedural-gen/SKILL.md`](.agents/skills/procedural-gen/SKILL.md) | `chunk(k)` 确定性分段生成、独立 `rng` 流隔离、噪声地形与词条/掉落表 |
| `camera-systems` | [`.agents/skills/camera-systems/SKILL.md`](.agents/skills/camera-systems/SKILL.md) | 航行跟随机位、轨道/地表视角切换、防穿模与帧率无关阻尼 |
| `game-feel` | [`.agents/skills/game-feel/SKILL.md`](.agents/skills/game-feel/SKILL.md) | `StarfieldTrauma` 屏幕震动、加速缓动、挤压拉伸与微操反馈打击感 |
| `game-ui-ux` | [`.agents/skills/game-ui-ux/SKILL.md`](.agents/skills/game-ui-ux/SKILL.md) | HUD 锚点、Safe Area、手柄焦点、状态互斥（非轮询驱动）与多视口无障碍 |
| `audio-design` | [`.agents/skills/audio-design/SKILL.md`](.agents/skills/audio-design/SKILL.md) | Web Audio 总线混音、dB 响度、压缩器防削波与自适应声景 |
| `performance-optimization` | [`.agents/skills/performance-optimization/SKILL.md`](.agents/skills/performance-optimization/SKILL.md) | Draw Call 预算控制、对象池零分配、GC 抖动排查与 120Hz/144Hz 性能基线 |

---

## 3. 构建、同步与 6 门禁 CI 命令

### 3.1 无损拆装与构建（`tools/build_starfield.py`）

```bash
python tools/build_starfield.py verify           # 只读往返字节校验（零风险）
python tools/build_starfield.py list             # 列出 starfield.html 中所有可提取块
python tools/build_starfield.py check-drift      # 检查 src/ 与 starfield.html 内联块是否漂移
python tools/build_starfield.py build            # 使用 src/ 内容生成 starfield.built.html
```

### 3.2 一致性护栏与 6 门禁校验（提交前本地执行）

```bash
# 门禁 1：单文件护栏（体积 > 8MB、base64 完整性、全 inline script node --check、契约符号）
python tools/guard_starfield.py starfield.html

# 门禁 2：5 处资产 SHA256 与 4 处版本号自洽校验
#        覆盖：starfield.html / service-worker.js / planet_studio.html / version.json 根目录 vs android/assets，
#        以及 version.json / service-worker CACHE_VERSION / #sf-version-tag / OTA localBuild
python tools/verify_assets_parity.py

# 门禁 3–6：CI 核心物理与渲染回归（对应 .github/workflows/ci-verify.yml）
python tools/verify_cores_and_ui.py
python tools/verify_dilation.py starfield.html
python tools/verify_skyevent.py starfield.html
python tools/verify_fps_and_telemetry.py
```

### 3.3 专项审计与布局/文案守门（按需执行）

```bash
python tools/verify_mobile_layout.py             # 三视口（412x915 / 915x412 / 1440x900）x 7 状态零遮挡巡检
python tools/verify_css_equiv.py                 # 11,760 组计算样式回归对比（改 CSS 必跑）
python tools/audit_copy.py --gate                # 文案字数阈值与 AI 套话黑名单守门
```

---

## 4. 硬性不变量（Hard Invariants — 违反即阻断）

1. **OTA 体积红线**：`starfield.html` 必须保持 `>= 8,000,000` 字节（当前 ~9.27 MB，硬底线 4.5 MB），禁止批量删除内联 Three.js / GLB / 核心音频块。
2. **换行符契约**：`starfield.html` 及核心文本资产保持 **严格 CRLF**，避免 diff 污染与字节校验异常。
3. **CSS `:has(` 零容忍**：`src/sf-ui-v211-holographic-master.css`（及主样式）中**注释外严禁使用 `:has(`**，以兼容旧版 Android WebView；所有弹窗/地表/飞行状态隔离一律通过 `body.sf-modal-open`、`body.sf-debrief-open`、`body.sf-surface-active`、`body.flying` 等显式类名完成。
4. **Android 资产与版本同步**：根目录的 `starfield.html`、`service-worker.js`、`planet_studio.html`、`version.json` 必须与 `android/app/src/main/assets/` 下对应文件保持 **100% 字节/SHA256 一致**（外加 `android/app/build.gradle` 版本号同步），改动后必跑 `python tools/verify_assets_parity.py`。
5. **CI 工作流只读**：`.github/workflows/*` 属于基础设施红线，除非用户明确指令，否则只读不改。
