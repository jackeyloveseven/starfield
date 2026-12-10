# Starfield // Godot 4.3 Native Edition 🌌✨

[![Godot Engine](https://img.shields.io/badge/Godot-4.3--Stable-478CBF?logo=godotengine&logoColor=white)](https://godotengine.org/)
[![Platform](https://img.shields.io/badge/Platform-Android%20%7C%20Windows-green)]()
[![Rendering Driver](https://img.shields.io/badge/Renderer-Vulkan%20Mobile%20%2F%20Direct3D12-orange)]()
[![Frame Rate Target](https://img.shields.io/badge/Refresh%20Rate-144Hz%20Uncapped-blue)]()
[![CI Status](https://github.com/starfield/starfield-godot/actions/workflows/godot-build.yml/badge.svg)](.github/workflows/godot-build.yml)

> **从 HTML5/WebGL 到原生 Godot 4.3 引擎的完全移植**  
> 告别浏览器 WebView 性能墙，以纯原生 Vulkan Mobile 渲染管线、64位双精度浮点物理、零开销过程式网格（Procedural ArrayMesh）与硬件级时钟锁定，呈现 144Hz 极低功耗、零发热的黑洞引力透镜与折纸星际巡航体验。

---

## 🚀 架构设计与数学对齐 (Mathematical Parity)

本项目所有物理公式、时空度规、天体卡池与着色器完全 1:1 对齐原始 Web 版数学模型：

| 系统模块 | 原生 GDScript / Shader 实现 | 数学理论 / 功能实现 |
| :--- | :--- | :--- |
| **引力透镜着色器** | `shaders/black_hole.gdshader` | 施瓦西度规零测地线（Null Geodesic）540步交替辛积分器、光子球半径 $r_{ph} = 1.5 r_s$、吸积盘开普勒轨道多普勒聚束效应 |
| **和纸折纸着色器** | `shaders/origami_paper.gdshader` | 半透和纸次表面散射（SSS）、背光透射、边缘折痕金粉高光（Crease Fresnel） |
| **过程式行星着色器** | `shaders/celestial_planet.gdshader` | 大气瑞利散射与米氏散射边缘晕（Limb Glow）、日夜交界自发光城市/熔岩地貌 |
| **引力时间膨胀** | `scripts/core/gravitational_time_dilation.gd` | 爱因斯坦广义相对论度规 $d = \sqrt{1 - \frac{r_s}{r}}$、专注番茄钟真实时间与坐标时间映射、屏幕常亮锁定 |
| **宇宙走廊与星域** | `scripts/core/universe_route.gd` | 解析走廊方程 $x(z) = 180 + 150 \sin(0.00012 z) + 120 \sin(0.00031 z)$、折纸/水墨/金箔/核心/深渊 5 大星域划分 |
| **280张天体卡池** | `scripts/core/celestial_deck.gd` | 4种形态 × 7大系别 × 10种光环表情 = 280张行星牌组无重复伪随机洗牌分发 |
| **天象瞬态事件** | `scripts/core/sky_events.gd` | 0.3402s 伽马射线暴（GRB）高能闪烁与 20s 余辉环扩展动画 |
| **3D 过程式折纸鹤** | `scripts/flight/origami_mesh_generator.gd` | 7顶点程序化拓扑生成、动态正弦调和折纸羽翼扇动物理 |
| **多模态飞行手柄** | `scripts/flight/flight_controller.gd` | 触控屏虚拟双区拖拽、鼠标平滑跟随、手柄模拟摇杆、横向机动倾斜（Banking Roll）与 15x 曲速喷射 |
| **极简毛玻璃 HUD** | `scripts/ui/focus_hud.gd` | 原生 CanvasLayer 实时 FPS 监控、膨胀倍率监控、专注计时器与星域徽章 |

---

## 📁 目录结构

```
starfield-godot/
├── .github/
│   └── workflows/
│       └── godot-build.yml              # GitHub Actions 自动化 Android APK & Windows 打包 CI
├── builds/
│   ├── StarfieldNative.pck              # 40 KB 原生独立编译游戏数据包
│   └── StarfieldNative.exe              # Windows 独立双击运行程序
├── scenes/
│   └── main.tscn                        # 主场景树（摄像机、灯光、黑洞、折纸飞船、UI）
├── scripts/
│   ├── core/
│   │   ├── celestial_deck.gd            # 280张天体卡池引擎
│   │   ├── gravitational_time_dilation.gd # 施瓦西引力时间膨胀物理
│   │   ├── sky_events.gd                # 0.34s 伽马射线暴事件
│   │   └── universe_route.gd            # 走廊解析函数与5大星域
│   ├── flight/
│   │   ├── flight_controller.gd         # 飞船动力学与输入控制器
│   │   └── origami_mesh_generator.gd    # 3D 折纸鹤程序化网格生成器
│   ├── ui/
│   │   └── focus_hud.gd                 # 实时性能监控与专注 HUD
│   └── main.gd                          # 主场景控制器与信号总线
├── shaders/
│   ├── black_hole.gdshader              # 4D 施瓦西黑洞引力透镜空间着色器
│   ├── celestial_planet.gdshader        # 过程式大气散射行星着色器
│   └── origami_paper.gdshader           # 半透和纸次表面散射折纸着色器
├── tests/
│   ├── test_engine_headless.gd          # 无头（Headless）自动化物理与场景校验测试
│   └── test_shaders_compile.gd          # 无头强制编译全部 3 个 .gdshader 的着色器编译门
├── tools/
│   └── verify_gdshader_static.py        # 无 Godot 环境下的 .gdshader 结构校验 + 编译门覆盖断言
├── export_presets.cfg                   # Android APK 与 Windows 导出配置
├── project.godot                        # Godot 4.3 项目主配置（Vulkan Mobile, 144Hz）
├── run_native.py                        # 本地环境一键启动运行器
└── test_results.txt                     # 自动化测试验证记录
```

---

## 🧪 自动化测试验证 (100% Pass)

本项目配备完整的无头自动化验证套件 `tests/test_engine_headless.gd`，可在无图形界面的 CI/服务器或终端下执行全面数学与渲染验证：

```powershell
python d:\items\code\godot-bin\run_godot.py --headless --path "d:\items\code\starfield-godot" -s "res://tests/test_engine_headless.gd"
```

> 注意：场景加载路径只会编译被场景引用的着色器（当前 2 个）；`celestial_planet.gdshader` 由 `tests/test_shaders_compile.gd` 单独覆盖，见下一节《着色器验证》。

**测试输出：**
```
=================================================================
 STARFIELD GODOT 4.3 // RUNNING HEADLESS ENGINE VERIFICATION
=================================================================

[1/5] Verifying Universe Corridor & Region Math...
   - RouteX(0): 180.000000 | RouteX(15000): 295.181457
   - Region(0): 摺纸 · REGION 01 | Region(16000): 水墨 · REGION 02
   >>> Universe Route: PASSED

[2/5] Verifying Schwarzschild Time Dilation Metric...
   - d(rs/r = 0.5): 0.707107 (Expected: ~0.707107)
   - d(rs/r = 0.1): 0.948683 (Expected: ~0.948683)
   - d(rs/r -> 0):   0.999995 (Expected: ~1.000000)
   >>> Time Dilation Metric: PASSED

[3/5] Verifying 280-Card Procedural Celestial Deck...
   - Drawn Card 1: [celestial_262] 琥珀之星 #262 | Radius: 488.3 | Rings: false
   - Drawn Card 2: [celestial_094] 霜雪之核 #94  | Radius: 410.8 | Rings: true
   >>> Celestial Deck Engine: PASSED

[4/5] Verifying Procedural 3D Origami Mesh Generator...
   - Generated Procedural ArrayMesh successfully!
   >>> Procedural Mesh Kinematics: PASSED

[5/5] Verifying Main Scene Tree Instantiation...
   - Scene instantiated and added to SceneTree with 0 errors!
   >>> Scene Graph & Shaders: PASSED

=================================================================
 ALL GODOT 4.3 NATIVE TESTS PASSED! ENGINE PORT VERIFIED 100%
=================================================================
```

---

## 🧩 着色器验证 (Shader verification)

### 问题：`celestial_planet.gdshader` 没有被任何场景引用

三个着色器里，只有 `black_hole.gdshader` 与 `origami_paper.gdshader` 被 `scenes/main.tscn` 通过 `ShaderMaterial` 引用；`celestial_planet.gdshader` 只出现在文档里，没有任何 `.tscn` / `.gd` 加载它。因此「场景加载顺带编译」的旧 CI 路径**从来没有编译过它**，等于没验证。

处理方式：不往主场景乱挂材质，而是新增 `tests/test_shaders_compile.gd`，在 headless 下**按路径显式加载全部三个着色器**，强制走引擎的着色器前端。

### 三层验证，各自能证明什么

| 层级 | 命令 | 需要 Godot | 能证明 | 不能证明 |
| :--- | :--- | :--- | :--- | :--- |
| 1. 静态结构 | `python godot/tools/verify_gdshader_static.py --check --self-test` | 不需要 | 语法结构、uniform/hint 合法性、无 WebGL/GLSL-ES 残留，以及「每个 `.gdshader` 都被编译门覆盖」 | 真正的编译是否通过 |
| 2. Headless 强制编译 | `godot --headless --path godot -s res://tests/test_shaders_compile.gd` | 需要 4.3 | 引擎着色器前端解析通过；uniform 表与源码声明一致（编译失败则表为空/缺失 → 退出码 1） | GPU 驱动层 pipeline 创建、真实画面 |
| 3. 真 GPU 机器 | 编辑器/工程启动，或下文的 stderr 门 | 需要 4.3 + 显卡 | 函数体内部的语义错误、SPIR-V/Vulkan 链接、移动端表现 | —— |

### 为什么 headless 也能编译

`--headless` 只把显示/音频换成了 headless 驱动，渲染端落到 dummy 渲染器；而 Godot 4.3 的 dummy 渲染器**仍然运行真实的 `ShaderCompiler`**（`servers/rendering/dummy/storage/material_storage.cpp` 的 `shader_set_code()` 会调用 `ShaderCompiler::compile()` 并记录 uniform 表），所以 `Shader.get_shader_uniform_list()` 在 headless 下返回的是真实编译产物，不是空 stub。这也是本仓库敢用 headless 做编译门的原因。

### 在装了 Godot 4.3 的机器上应执行的命令

```powershell
# 0) 进入仓库根目录
cd <repo-root>

# 1) 静态校验（无 Godot 也能跑；含编译门覆盖断言与 6 条自检用例）
python godot/tools/verify_gdshader_static.py --check --self-test
#    只跑覆盖断言：python godot/tools/verify_gdshader_static.py --harness

# 2) 强制编译全部着色器（建议接入 CI 的一步）
godot --headless --path godot -s res://tests/test_shaders_compile.gd
echo $LASTEXITCODE          # PowerShell: 0 = PASS, 1 = 至少一个 SHADER ERROR

# 3) 可选更严格门：连函数体内部的语义错误也拦住
godot --headless --path godot -s res://tests/test_shaders_compile.gd 2>&1 | tee shader_check.log
Select-String -Path shader_check.log -Pattern "Shader compilation failed" -Quiet

# 4) 真 GPU 机器上的最终确认（唯一能证明 GPU pipeline 的方式）
godot --path godot --editor   # 打开工程 -> 新建场景 -> SphereMesh + ShaderMaterial(celestial_planet) 肉眼确认
```

**预期输出**（`tests/test_shaders_compile.gd`，uniform 数量与源码声明逐一对齐）：

```text
[SHADER] res://shaders/black_hole.gdshader
    shader_type             : spatial (Shader.MODE_SPATIAL)
    uniform count (source)  : 8
    uniform count (engine)  : 8
[SHADER] res://shaders/celestial_planet.gdshader
    uniform count (source)  : 13
    uniform count (engine)  : 13
[SHADER] res://shaders/origami_paper.gdshader
    uniform count (source)  : 7
    uniform count (engine)  : 7
[COVERAGE] coverage: 3/3 .gdshader file(s) exercised
 RESULT: PASS - 3 shader file(s) reached the shader frontend
```

任一着色器编译失败时，脚本会打印 `SHADER ERROR: <path>: ...` 并以退出码 1 结束；新增的 `.gdshader` 若没被写进 `SHADER_PATHS`，覆盖断言同样会直接 FAIL（静态校验第 1 层就会拦住）。

### 为什么没有新建 `scenes/shader_preview.tscn`

- 导出预设是 `export_filter="all_resources"`，任何新增 `.tscn` 都会被打进 APK/EXE（体积与导入开销增加），但对 CI 没有收益：导出流程只做资源打包，**不会编译着色器**，所以 preview 场景并不能让 CI 提前发现编译错误。
- 真正解决「没被编译过」的是第 2 层的 headless 编译门（按 shader 路径显式 `load()`，与场景引用无关）。
- 如果将来确实需要可视化预览，建议单独建场景并用导出预设的 `exclude_filter` 排除；本次不做，避免改变包体与导出行为。

### CI 接线（本次未改 workflow）

`godot/.github/workflows/godot-build.yml` 目前只跑 `test_engine_headless.gd`，而该测试只顺带编译了被场景引用的 2 个着色器。建议在 "Run Headless Engine & Physics Tests" 之后追加一步：

```yaml
      - name: Compile All Shaders (Headless)
        run: godot -v --headless --path . -s res://tests/test_shaders_compile.gd
```

本次任务的写范围不含 `.github/workflows/*`，因此只在此记录建议，未改动流水线文件。

---

## 📦 打包与导出 (APK & Standalone EXE)

### 1. 本地独立运行 (Windows)
在 `builds/` 目录中已生成编译后的游戏包体 `StarfieldNative.pck`（仅 40KB）和原生可执行程序 `StarfieldNative.exe`：
```powershell
# 运行游戏
python run_native.py
```

### 2. 导出 Android APK
通过配置好的 `export_presets.cfg`，可一键导出 Vulkan Mobile ARM64-v8a 安装包：
```powershell
python d:\items\code\godot-bin\run_godot.py --headless --path . --export-debug "Android" builds/StarfieldNative.apk
```

### 3. GitHub Actions 自动化 CI 构建
每次向仓库推送代码时，`.github/workflows/godot-build.yml` 将自动启动 Docker 容器：
1. 校验全部数学物理与场景树；
2. 自动化构建签名版 `StarfieldNative.apk`；
3. 自动化打包 Windows 独立端安装包；
4. 将产物挂载至 Actions 页面供手机直接扫码下载。
