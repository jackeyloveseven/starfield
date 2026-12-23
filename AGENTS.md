# AGENTS.md — Starfield AI 协作者速查指南

> 当前主干基线：**v3.0.0.19 (Build 234)** ｜ 核心产物：`starfield.html`（~9.27 MB，单文件自包含 WebGL2 纸上宇宙）  
> 深度架构、子系统边界与 Build 185–234 踩坑实录请直接阅读：[docs/ARCHITECTURE_AND_HANDOFF.md](docs/ARCHITECTURE_AND_HANDOFF.md)。

---

## 1. 仓库地图（Repo Map）

| 路径 | 职责与定位 | 修改约束 |
| :--- | :--- | :--- |
| `starfield.html` | 唯一生产入口（Web / PWA / Android WebView OTA），含内联资源与 `src/` 注入块 | **不可低于 8 MB**；须保持严格 CRLF |
| `src/` | 主干已抽离的 4 个核心源码模块 + `src/data/`（`anomaly-chains.json`, `codex-280.json`） | 修改后须回写并同步 `starfield.html` 与 Android 镜像 |
| `src/sf-gpu-v3-native-engine.js` | 全屏 WebGL2/Three.js GPU v3 渲染管线（`PLANET_FRAG`, `BH_DISK_FRAG`, `COMPOSITE_FRAG`, 14 折纸鹤编队） | 注意 FXC 编译耗时与移动端 DPR/MSAA 契约 |
| `src/sf-ui-v211-holographic-master.css` | 统一全息 HUD、移动端触控轮盘、Safe Area 与模态互斥样式 | **严禁在注释外出现 `:has(`** |
| `src/sf-surface.js` | `SFSurface` 星球地表探索生命周期子系统 | 配合 `body.sf-surface-active` 互斥状态 |
| `src/sf-save-manager.js` | `localStorage` 原子存档与容错迁移 | 保持向后兼容与离线可用 |
| `android/app/src/main/assets/` | Android WebView 离线镜像（须与根目录 100% 字节一致） | 修改根资产后必须同步镜像 |
| `service-worker.js` / `version.json` / `manifest.json` / `planet_studio.html` | PWA 缓存、OTA 版本契约与 3D 星球调参台 | 4 处版本号必须严格自洽 |
| `tools/` | 无损拆装脚本（`build_starfield.py`）、护栏（`guard_starfield.py`）、CI/审计脚本 | 仅在维护工具链时修改 |
| `docs/` | 活跃架构文档（`ARCHITECTURE_AND_HANDOFF.md`）、工具脚本绑定的根目录基线与 `archive/` 归档 | 根目录工具绑定文件勿随意移动 |
| `.github/workflows/` | GitHub Actions（`ci-verify.yml`, `pages.yml`, `build-apk.yml`） | **只读禁区：严禁擅自修改** |
| `godot/` / `next/` / `starfield-v3.html` | Godot 4.3 原生实验端、Next.js 实验壳与早期 v3 切片 | 非当前主干发布入口 |

---

## 2. 构建、同步与 5 门禁 CI 命令

### 2.1 无损拆装与构建（`tools/build_starfield.py`）

```bash
python tools/build_starfield.py verify           # 只读往返字节校验（零风险）
python tools/build_starfield.py list             # 列出 starfield.html 中所有可提取块
python tools/build_starfield.py build            # 使用 src/ 内容生成 starfield.built.html
```

### 2.2 一致性护栏与核心校验（推荐提交前本地执行）

```bash
# 1. 门禁一：单文件护栏（体积 > 8MB、base64 完整性、全 inline script node --check、契约符号）
python tools/guard_starfield.py starfield.html

# 2. 门禁二：5 处资产 SHA256 与 4 处版本号自洽校验
#    覆盖：starfield.html / service-worker.js / planet_studio.html / version.json 根目录 vs android/assets，
#    以及 version.json / service-worker CACHE_VERSION / #sf-version-tag / OTA localBuild
python tools/verify_assets_parity.py

# 3. 门禁三–五：CI 核心物理与渲染回归（对应 .github/workflows/ci-verify.yml）
python tools/verify_cores_and_ui.py
python tools/verify_dilation.py starfield.html
python tools/verify_skyevent.py starfield.html
python tools/verify_fps_and_telemetry.py
```

---

## 3. 硬性不变量（Hard Invariants — 违反即阻断）

1. **OTA 体积红线**：`starfield.html` 必须保持 `>= 8,000,000` 字节（当前 ~9.27 MB，硬底线 4.5 MB），禁止批量删除内联 Three.js / GLB / 核心音频块。
2. **换行符契约**：`starfield.html` 及核心文本资产保持 **严格 CRLF**，避免 diff 污染与字节校验异常。
3. **CSS `:has(` 零容忍**：`src/sf-ui-v211-holographic-master.css`（及主样式）中**注释外严禁使用 `:has(`**，以兼容旧版 Android WebView；所有弹窗/地表/飞行状态隔离一律通过 `body.sf-modal-open`、`body.sf-debrief-open`、`body.sf-surface-active`、`body.flying` 等显式类名完成。
4. **Android 资产与版本同步**：根目录的 `starfield.html`、`service-worker.js`、`planet_studio.html`、`version.json` 必须与 `android/app/src/main/assets/` 下对应文件保持 **100% 字节/SHA256 一致**（外加 `android/app/build.gradle` 版本号同步），改动后必跑 `python tools/verify_assets_parity.py`。
5. **CI 工作流只读**：`.github/workflows/*` 属于基础设施红线，除非用户明确指令，否则只读不改。
