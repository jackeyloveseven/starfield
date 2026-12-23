# Starfield 工具链与验证套件指南 (Tools & Verification Suite)

本目录包含 Starfield 作品的构建拆装、CI 门禁、布局与文案守门、性能基准、仿真压测以及 Android APK 打包工具。

This directory houses the build/split pipeline, CI verification gates, mobile layout & copy-gate auditors, performance benchmarks, simulations, and Android APK packaging scripts.

---

## 1. 构建、护栏与 CI 门禁 (Build, Guard & CI Gates)

| 脚本 (Script) | 用途与常用命令 (Purpose & Usage) |
| :--- | :--- |
| [`build_starfield.py`](build_starfield.py) | `starfield.html` 无损拆装与构建管线（`verify` / `list` / `extract` / `build` / `check-drift`）。 |
| [`guard_starfield.py`](guard_starfield.py) | 单命令只读护栏（体积下限、单一 meta、base64 资源数、内联 JS `node --check`、契约符号、`--ci` 串联 4 项 CI 探针）。 |
| [`verify_cores_and_ui.py`](verify_cores_and_ui.py) | **CI** · 天象馆列表展开、天体核心孵化状态机、徽章计数与自适应 UI 断言。 |
| [`verify_dilation.py`](verify_dilation.py) | **CI** · 广义相对论史瓦西度规引力时间膨胀 $d = \sqrt{1 - r_s / r}$ 与专注时钟折算断言。 |
| [`verify_skyevent.py`](verify_skyevent.py) | **CI** · 伽马射线暴（GRB）与行星掩星的确定性光学推演断言。 |
| [`verify_fps_and_telemetry.py`](verify_fps_and_telemetry.py) | **CI** · 120Hz/144Hz 高刷新率、性能 HUD 监视器与 Eco Cruise 巡航节能断言。 |

---

## 2. 布局、样式等价与文案守门 (Layout, CSS & Copy-Gate)

| 脚本 (Script) | 用途 (Purpose) |
| :--- | :--- |
| [`verify_mobile_layout.py`](verify_mobile_layout.py) | 移动端/桌面端三视口（412×915 / 915×412 / 1440×900）× 7 状态零遮挡、零越界、零控制台报错与 WebGL 上下文预算巡检。 |
| [`verify_css_equiv.py`](verify_css_equiv.py) | 计算样式级回归对比（280 选择器 × 42 属性），支持 `--ref` 与 `--self-test`。 |
| [`audit_copy.py`](audit_copy.py) | 世界观文案体检（航行手记 / 奇观 / 里程碑 / 语录），支持 `--gate` AI 套话黑名单守门模式。 |
| [`verify_assets_parity.py`](verify_assets_parity.py) | 根目录与 Android 镜像字节一致性、`service-worker.js` 双份一致、`version.json` 版本号三处自洽校验。 |
| [`verify_integrated_mechanics_adversarial.py`](verify_integrated_mechanics_adversarial.py) | 3D 撤离门、行星弹弓、深空探针、声呐锁定与狗斗集成机制对抗回归。 |

---

## 3. 审计、压测与仿真工具 (Audits, Benchmarks & Simulations)

- **只读审计 (Audits)**: [`audit_280_worlds.py`](audit_280_worlds.py)、[`audit_android_bridge.py`](audit_android_bridge.py)、[`audit_body_fonts.py`](audit_body_fonts.py)、[`audit_copy_280.py`](audit_copy_280.py)、[`audit_css.py`](audit_css.py)
- **性能与压测 (Perf & Stress)**: [`bench_perf_gc.py`](bench_perf_gc.py)、[`fuzz_chaos_monkey.py`](fuzz_chaos_monkey.py)、[`stress_long_voyage.py`](stress_long_voyage.py)、[`smoke.py`](smoke.py)
- **数值仿真 (Simulations)**: [`sim_economy.py`](sim_economy.py)、[`sim_formations.py`](sim_formations.py)

---

## 4. Android APK 打包 (Android APK Packaging)

| 工具 (Tool) | 说明 (Description) |
| :--- | :--- |
| [`build_apk.ps1`](build_apk.ps1) | 同步 Web 资源至 `android/app/src/main/assets` 并调用 Gradle 构建 Debug APK。 |
