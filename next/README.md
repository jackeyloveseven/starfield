# next/ — Starfield Wave 6 重写工程（模块边界 + 构建 + 测试）

本目录是星场 Wave 6 的重写目标：TypeScript 源码 + 单文件 HTML 产物。
根目录 starfield.html / src/ / tools/ / .github/ 一律只读，所有新代码只住在这里。

## 1. 快速上手

    # 依赖（esbuild + typescript，装进 next/node_modules）
    cd next && npm install

    # 打单文件（产物 next/dist/starfield-next.html，零外链）
    D:\software\miniconda\python.exe tools\build_singlefile.py

    # 全量验收（自动发现并调用各 owner 的 --self-test，缺文件报 SKIP）
    D:\software\miniconda\python.exe tools\verify_all.py

    # 只跑布局 4 视口
    D:\software\miniconda\python.exe tests\layout.spec.py

    # 每个脚本都自带自证
    D:\software\miniconda\python.exe tools\build_singlefile.py --self-test
    D:\software\miniconda\python.exe tests\layout.spec.py --self-test
    D:\software\miniconda\python.exe tools\verify_all.py --self-test

Python 固定用 D 盘 miniconda（D:\software\miniconda\python.exe）。脚本 stdout 只有英文。

## 2. 退出码契约（所有脚本一致，见 tools/checkkit.py）

| 码 | 含义 | 汇总行为 |
|----|------|----------|
| 0 | PASS，或 SKIP（模块还没就绪） | 不计失败 |
| 1 | FAIL | verify_all 整体失败 |
| 2 | 用法/环境错误（缺 esbuild、缺 matrix 等） | 整体失败 |
| 3 | SKIP：模块树不存在、构建产物还没生成 | verify_all 打印 SKIP（加 --strict-skips 才失败） |

## 3. 模块边界（谁负责什么）

| owner | 只写这些路径 | 自检入口 |
|-------|--------------|----------|
| w6-engine | next/src/engine/、next/src/types/ | next/tools/verify_engine.py --self-test |
| w6-shaders | next/src/shaders/ | next/tools/verify_shaders.py --self-test |
| w6-gameplay | next/src/gameplay/ | next/tools/verify_gameplay.py --self-test |
| w6-audio | next/src/audio/ | next/tools/verify_audio.py --self-test |
| w6-ui | next/src/ui/、next/src/styles/ | next/tools/verify_ui.py --self-test |
| w6-build | next/tools/、next/tests/、next/README.md | build_singlefile.py / verify_all.py / layout.spec.py 的 --self-test |

- 任何人不改别家目录。入口 next/src/main.ts 属集成点：先由 w6-ui 建骨架、w6-engine 接引擎，谁改谁跑 verify_all.py。
- 每个源文件 <= 350 行；verify_all.py 的 lines.policy 强制检查，超了直接 FAIL。
- 期望的自检入口写在 tools/verify_manifest.json；新增脚本只要叫 tools/verify_*.py 或 tests/*.spec.py 且支持 --self-test，verify_all 会自动发现。

## 4. 运行时约定（打包器靠这些约定工作）

1. **three 用全局 UMD，不要 import**：libs/three.min.js（r128 UMD）作为经典 script 内联，模块里直接写 THREE.*，
   类型由 src/types/three-r128.d.ts 的 declare const THREE 提供。写 import ... from "three" 打不出来（没有 three 包，也不需要）。
2. **CSS 独立文件**：src/**/*.css 由打包器按“tokens 优先 + 路径排序”内联进 <style>；不要在 ts 里 import "./x.css"
   （esbuild 把 css 映射成 empty loader，样式只认独立文件）。
3. **入口自动发现**：依次找 src/main.ts / src/boot.ts / src/app.ts / src/index.ts / src/entry.ts。都没有时，
   打包器生成一个“import 全部模块”的临时入口（stdin 注入，不落盘到 src/），产物里 window.__SF_NEXT_BUILD__.entry === "synthetic"，
   供布局测试先跑起来。
4. **Node 专用模块自动排除**：src/ 里给离线工具用的 .ts（dump 程序、harness）如果 import 了 node:fs 这类内置模块，
   会被识别为 node-only 并从浏览器包里排除，构建时打印 WARN 列出排除项。
5. **固定全局钩子**（app 集成时必须提供）：
   - window.__SF_NEXT_BUILD__：{ name, epoch, sha256, sources, ts, css, libs, entry }
   - window.__SF_NEXT_DIAGNOSTICS__：{ errors: [] }，打包器注入的 window.onerror / unhandledrejection 收集器
   - window.__SF_NEXT_TEST__：测试钩子，见第 6 节

## 5. 单文件打包器（tools/build_singlefile.py）

- 输入：next/src/**/*.ts（esbuild --bundle --format=iife --target=es2020）+ src/**/*.css + 仓库 libs/
  （three.min.js、GLTFLoader.js、OrbitControls.js、tween.umd.js，固定顺序）。
- 输出：next/dist/starfield-next.html，一个文件、零外链；libs/ 只读，绝不联网下载。
- 硬保证：
  - 资源位扫描（<script src> / <link> / 媒体标签 / CSS @import / 远程 url()）必须为空，否则构建 FAIL；
  - 内联 payload 里出现 </script 或 </style 时构建 FAIL（不会把文档搞坏）；
  - 固定 SOURCE_DATE_EPOCH 时字节级可复现（自检断言两次构建 sha256 相同）。
- 选项：--entry src/main.ts、--out dist/x.html、--libs <目录>、--minify、--json、--root <next 根>。
- 产物自带 <!-- ... sources=N | sha256=... | epoch=... --> 头部注释，便于确认发布版本。

## 6. 布局验收（tests/layout.spec.py + tests/_probe.js + tests/state_matrix.json）

4 个必测视口：360x780 / 412x915 / 915x412（横屏）/ 1440x900。每个视口 x 每个状态检查：

| 检查 | 级别 | 说明 |
|------|------|------|
| hscroll | error | 文档横向溢出（scrollWidth > viewport） |
| surface-outside | error | 常驻 chrome（.sf-top/.sf-hud/.sf-tabs/.sf-app）越出视口 |
| surface-content-overflow | error | chrome 内部内容横向溢出 |
| occluded | error | 控件“可见部分中心点”的 elementFromPoint 命中了别人（真遮挡） |
| interactive-outside | error | 固定层里完全在视口外的控件 |
| tap-target | warn | 触控目标 < 44x44 |
| interactive-clipped | warn | 非滚动区域里控件被裁掉一半以上 |
| clipped-text | warn | 文本在自己的盒子里被截断 |
| page-error / console-error | error | 运行时异常；consoleAllow 在 matrix 里白名单 |

被测状态来自 state_matrix.json 的 states：boot 永远测；shell/hud/panel/dialog 需要
window.__SF_NEXT_TEST__ 提供对应 hook（setState、openPanel、openDialog）。hook 缺失时该状态打印 **SKIP**，
不是 FAIL —— 所以队友没接完也能先跑。

接测试钩子的最小实现（w6-ui）：

    window.__SF_NEXT_TEST__ = {
      setState: function (name) { /* hud / shell / ... */ },
      openPanel: function (id) { /* 打开某个面板 */ },
      openDialog: function (id) { /* 打开某个模态 */ }
    };

新增状态：在 state_matrix.json 的 states 里加一条（id、requires、actions、expectSurfaces）；
新增 chrome 选择器：加到 surfaces。不要改脚本。

## 7. 验收汇总器（tools/verify_all.py）

依次跑：build 自检 -> layout 自检 -> typecheck（node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit）
-> 真构建 -> 产物审计（single-file / no-external-refs / libs-inlined / build-meta）-> lines.policy（<=350 行）
-> src.inventory（各 owner 模块数）-> 所有 owner 的 verify_*.py --self-test。

参数：--list（只看计划）、--only ui（按前缀过滤 owner 检查）、--timeout 600、--json、
--strict-skips（SKIP 也算失败，发布前用）。

类型检查两档：
- typecheck：跑 next/tsconfig.json（w6-engine 建的 strict:true 配置，是硬门禁）；
- typecheck.acceptance：跑 next/tsconfig.acceptance.json（在 base 之上加 noUncheckedIndexedAccess /
  exactOptionalPropertyTypes / noImplicitOverride / noPropertyAccessFromIndexSignature），**只报 WARN 不判 FAIL**，
  用来量化“离更严档还有多远”，等各家把错误清掉再升级成门禁。

## 8. 各脚本的 --self-test 自证了什么

| 脚本 | 自证内容 |
|------|----------|
| build_singlefile.py | 假模块树（TS interface + 跨文件 import + CSS）-> 单文件产物、零外链、类型被擦除、CSS 内联、固定 epoch 字节可复现、headless Chrome 能加载且零网络请求零报错、缺模块报 SKIP、缺 three 报 FAIL、synthetic 入口可用 |
| layout.spec.py | 注入 checker -> 干净页 0 error；构造坏页（横向溢出 + 固定遮罩挡住按钮 + console.error）必须被抓出来 |
| verify_all.py | 假 workspace（pass / fail / 无 --self-test / 文件缺失）-> PASS、FAIL、SKIP 分类正确，FAIL 一定让整体退出 1 |

## 9. 落实的 skill 条目

**performance-optimization**（预算 -> 测量 -> 单点修复 -> 再测 -> 设闸）：
1. 把质量诉求变成可判定数字：固定视口/固定状态矩阵，几何断言取代“看着还行”；
2. 测量在真实浏览器里做（headless Chrome，channel=chrome，device_scale_factor=1），不在编辑器里自嗨；
3. 预算/护栏进 CI：lines.policy、artifact.*、owner 自检就是门禁，失败即非零退出；
4. 只在证据指向的地方修：suite 输出“哪个视口 / 哪个状态 / 哪个选择器 / 具体矩形”；
5. 报告带前后数字：bytes / sha256 / 检查计数，--json 可归档；
6. 用“少做事”保证性能：单文件零外链（无 CDN RTT）、synthetic 入口避免为测试再造构建。

**threejs-scene-setup**（场景/相机/渲染器/循环/尺寸）：
1. 渲染基础保持 WebGLRenderer（r128 UMD 全局 THREE），不引入 WebGPU 双轨；
2. 像素比/分辨率当预算：布局测试固定 device_scale_factor=1，避免 2x 屏掩盖溢出；
3. resize 回归由 4 视口矩阵覆盖（360/412/915/1440），横屏 915x412 单独一档；
4. 画布/场景浏览器实测：自检断言 THREE.REVISION === "128" 且页面零网络请求，杜绝“黑屏但没报错”；
5. 循环与错误可观测：注入 diagnostics 记录 window.onerror / unhandledrejection，布局测试读取并判 FAIL；
6. 交付入口一致：所有模块共用一个 IIFE 单包，不依赖 importmap / CDN，file:// 直接可开。

## 10. 已知限制 / 环境备注

- 浏览器：D 盘 miniconda 里已有 python playwright，但没有下载 chromium；脚本自动用 channel="chrome"
  驱动本机 Chrome（其次 Edge）。没有浏览器时相关检查打印 SKIP(ENV-LIMITED)，不假报 PASS。
- esbuild / typescript 装在 next/node_modules（npm install）。没有 node 工具链时构建 FAIL 并给出提示。
- next/dist/ 与 w6-engine 的 demo 产物共用：verify_all 只在出现**本打包器自己的** sidecar
  （starfield-next.* 非 html、*.map）时判失败，其他工具产物以 WARN 列出。
- 打包器固定 three.min.js r128（仓库现状），不走 r187 模块化迁移；升 three 属于下一波工作。