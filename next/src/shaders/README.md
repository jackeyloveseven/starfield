# Starfield 独立着色器库（Wave 6 / M2）

把 `starfield.html`（8.7MB 单文件、37 个内联 script）里**已上线**的 GLSL 抽成可读、可编译、
可验证的 TypeScript 字符串模块。主文件保持只读；这里是同一份 GLSL 的模块化权威副本，
行号全部指向 `starfield.html` 当前 Build 214（v2.1.0.0）的实际位置。

## 文件清单

| 文件 | 内容 | 蓝本行号 |
| --- | --- | --- |
| `common.ts` | three.js 等价前导、NOISE_GLSL（hash13/noise3/fbm6/fbm4/ridged4）、FBM3_GLSL、类型 | L37634-L37671、L38055-L38060 |
| `sky.ts` | 天空穹顶 + 体积星云，**5 套星域 uniform** | L37673-L37701、L11711-L11747、L9251-L9255 |
| `planet.ts` | 70 生态域扭曲行星（海拔分段凹凸/海岸焦散/云影/冰裂/夜面城网） | L37741-L37916、L38493-L38519 |
| `atmosphere.ts` | BackSide 瑞利 + 米氏大气壳 | L37947-L37978、L38908-L38921 |
| `ring.ts` | 行星本影 3D 星环（逐像素 umbra + 卡西尼/恩克缝） | L37981-L38019、L38926-L38941 |
| `blackhole.ts` | 真实多普勒 + ISCO 光子环 + 上下透镜弧（两个材质变体） | L38246-L38291、L38970-L38996 |
| `wonders.ts` | 脉冲星双极喷流 + 古戴森断环 | L38026-L38196、L39227-L39258 |
| `origami.ts` | 18 面折纸鹤几何数据 + 双翼尖柔光光带 | L38666-L38709、L37919-L37945、L39887-L39899 |
| `index.ts` | 唯一出口 + `SHADER_PROGRAMS`（9 个可验证程序） | — |
| `dump-programs.ts` | 验证用：把程序表导出成 JSON | — |
| `tsconfig.json` | 严格模式类型检查（noEmit，isolatedModules 风格） | — |
| `node-shims.d.ts` | 手写 `node:fs` / `process` 最小声明，免装 @types/node | — |

## 9 个程序与 three.js 接线参数

| program | 顶点属性 | side | blending | depthWrite | 几何 |
| --- | --- | --- | --- | --- | --- |
| `sky` | position | BackSide | 无（不透） | false | SphereGeometry(400, 32, 24) |
| `planet` | position, normal | FrontSide | 无 | true | SphereGeometry |
| `atmosphere` | position, normal | BackSide | Additive | false | 球壳 R*1.18 |
| `ring` | position | DoubleSide | Additive | false | RingGeometry / 盘 |
| `blackhole/disk` | position | DoubleSide | Additive | false | RingGeometry(1.18, 4.6, 128, 3) |
| `blackhole/lens` | position | DoubleSide | Additive | false | RingGeometry(1.02, 2.35, 128, 2) |
| `wonders/pulsar` | position, aPart, aUV | DoubleSide | Additive | false | 3 叶片 × 10 段 + 球体 |
| `wonders/dyson` | position | DoubleSide | Additive | false | TorusGeometry(1, 0.020, 8, 150) |
| `origami/wingtip-trail` | position, aAge | — | Additive | false | Points（每翼尖 28 点） |

uniform 默认值全部取自主文件真实材质，见各文件里的 `*_DEFAULT_UNIFORMS` 与行号注释。

## GLSL ES 1.00 硬约束（本库已逐条落实）

1. **每个 stage 恰好一次 precision**：由 `FRAGMENT_PREAMBLE` / `VERTEX_PREAMBLE` 提供，body 里不再写。
2. **无 dFdx / dFdy / fwidth**：行星法线用有限差分（`eps = 0.0055` 采样 4 次），移动端不炸。
3. **无 ES3 语法**：没有 `#version`、`in`/`out`、`texture()`、`layout()`、`gl_FragData`。
4. **smoothstep 两端恒升序**：蓝本里 14 处 `smoothstep(e0>e1)`（规范外未定义行为）已改写为
   `1.0 - smoothstep(升序)`，语义等价：planet 11 处、ring 1 处、blackhole 1 处、origami 1 处。
5. **uniform 无初始化器**、循环边界恒为常量、全库**零贴图采样**（texture samples = 0）。
6. 插值向量在片元里重新 `normalize`（planet 的 `Nw`/`V`/`L`、atmosphere 的 `N`/`V`），
   光照几何统一在世界空间。

## 验证

```powershell
# 1) 真 WebGL：逐段编译 + 链接 + validate + glError，打印每个 program infoLog
D:\software\miniconda\python.exe next\tools\verify_shaders.py

# 2) 证明检测器不聋（好 shader 必须 PASS，语法/未声明标识符/链接期 varying 不匹配必须 FAIL）
D:\software\miniconda\python.exe next\tools\verify_shaders.py --self-test

# 3) 严格类型检查（用仓库自带的 typescript，无需联网）
& '.\next\node_modules\.bin\tsc.cmd' -p '.\next\src\shaders\tsconfig.json'

# 可选：把 tsc 一并纳入验证
D:\software\miniconda\python.exe next\tools\verify_shaders.py --tsc .\next\node_modules\typescript\bin\tsc
```

验证脚本按仓库 `tools/checkkit.py` 的分层习惯拆成三个文件，单文件均 ≤ 350 行：
`verify_shaders.py`（CLI + 断言 + self-test）、`glcheck.py`（node dump + headless 浏览器驱动）、
`shaderlint.py`（静态 GLSL ES 1.00 规则）。

验证跑在 headless Chrome 的 **WebGL 1.0 / ANGLE + SwiftShader**（软件光栅）里。
它能证明 GLSL 语法与链接合法，**不能**替代真机驱动与视觉验收；上线前仍需在目标机型看画面。

## 新增一个着色器的约定

1. 只写 body：不含 `precision`，也不含 three.js 会注入的 `position/normal/uv` 矩阵声明。
2. 用 `stage(vertBody, fragBody)` 组装；需要噪声就拼 `NOISE_GLSL`，不要复制粘贴函数（避免重复定义）。
3. 在 `index.ts` 的 `SHADER_PROGRAMS` 注册；`verify_shaders.py` 会自动纳入编译表。
4. 单文件 ≤ 350 行；超了就按职责拆成新模块。
