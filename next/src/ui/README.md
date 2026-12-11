# next/src/ui · M5 统一设计令牌 UI

零 `!important`、零补丁堆叠的响应式界面层。所有代码只写 `next/`，未改动根目录
`starfield.html`、`src/`、`tools/`、`.github/workflows/*`。目录级的 `next/README.md`
由 Wave 6 协调方维护，本模块说明只放在这里。

## 直接看效果

```
next/dist/ui/index.html      ← 双击用浏览器打开即可（CSS/JS 全内联，零外链、file:// 可用）
```

## 构建 / 验证

```powershell
cd next
node tools/build_ui.mjs                 # 打包（Node >= 22.13 内置类型擦除，无需 tsc）
python tools/verify_ui.py --self-test   # 校准检测器：坏页面必须判 FAIL（13/13）
python tools/verify_ui.py               # 静态审计 + 4 视口 x 6 状态扫描 + 交互 + 安全区 + 长文本
python tools/shoot_ui.py                # 四视口截图到 dist/ui
node dev/node_modules/typescript/bin/tsc -p tsconfig.ui.json   # 仅本模块的 strict 类型检查
```

`verify_ui.py` 会在页面缺失或源码更新时自动调用 `build_ui.mjs`，可独立运行。

## 文件与行数（全部 <= 350 行/文件）

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `tokens.css` | 263 | 半径 0/6/10/14/18/999、字号阶梯、间距、动效时长与缓动、色彩语义、安全区 `env()` |
| `shell.css` | 226 | 外壳网格：竖屏底栏 / 横屏侧轨互换、安全区内边距、唯一滚动容器 |
| `components.css` | 270 | 按钮 / 图标钮 / 芯片 / 瓦片 / 行 / 开关 / 滑杆 / 规格表 / 占比条 |
| `holo.css` | 153 | 全息视差卡：光晕、栅格、边框、分层 `translateZ` |
| `panels.css` | 168 | 面板外壳：遮罩、底部抽屉（竖屏）/ 侧抽屉（横屏）、确认框 |
| `shell.ts` | 196 | 外壳 DOM、安全区读回并写 `<html>`、横竖屏切换、页签 roving focus |
| `holo-card.ts` | 87 | `pointermove` 视差（rAF 合帧 + CSS 变量，无 WebGL） |
| `panels.ts` | 295 | 面板基座 + 层栈：打开/关闭、焦点捕获、Esc 逐层、焦点归位、背景 `inert` + 锁滚 |
| `views.ts` | 213 | 五个面板内容：天象馆 / 3D 机库 / 图鉴 / 摄影工坊 / 设置抽屉 |
| `boot.ts` | 147 | 最小可运行页面：tokens + shell + 五面板 + 事件驱动 HUD |
| `dom.ts` | 74 | `el()`、rAF 合帧、可聚焦元素、动效/指针偏好 |
| `strings.ts` | 93 | 单一字符串表 + `long` 压力语言（+30% 文本） |
| `store.ts` | 46 | 事件总线 + 初始 HUD 状态 + 演示数据 |
| `types.ts` | 26 | PanelSpec / PanelApi / ConfirmOptions 契约 |

（因 350 行上限，`panels.ts` 只放基座与层栈，五个面板的内容拆到 `views.ts`。）

## 令牌要点

* 半径：`--r-0 / --r-6 / --r-10 / --r-14 / --r-18 / --r-full(999px)`
* 字号：micro 10px（>=9.5）、caption 11、label 12、body 13、title 18、display 26、hero 34；正文下限 11px
* 热区：`--hit: 40px`、`--hit-comfy: 44px`、横屏侧轨 `--hit-rail: 52px`
* 动效：120 / 200 / 320 / 520ms + `--ease-out / --ease-in-out / --ease-spring`；`prefers-reduced-motion` 统一压到 1ms
* 色彩语义：背景 / 表面（3 级）/ 线（2 级）/ 墨（3 级）/ 青 / 金 / 成功 / 警告 / 危险 / 焦点 / 遮罩
* 安全区：`--safe-top/right/bottom/left` 取 `env(safe-area-inset-*)`，`shell.ts` 读回后写到 `<html>`（面板挂在 body 下也能继承）

## 验证器断言（每视口 x 每状态）

0 越界、0 重叠、0 文本裁切、正文 >=11px、微标 >=9.5px、热区 >=40px、对比度 >=4.5:1（大字 >=3:1）、
同一时刻至多一个滚动容器、无嵌套滚动、微标占比 <=50%（防止用 micro 令牌规避字号下限）、
源文件零强制属性、单文件 <=350 行。

## 落实的 game-ui-ux 条款（.agents/skills/game-ui-ux/SKILL.md）

1. **锚点与容器**：`grid-template-areas` 三区外壳 + 自动填充卡片网格，无硬编码 (x, y)。
2. **统一缩放策略**：正文基准 + `minmax(0, 1fr)` 轨道；aspect 采用 expand（底栏 ↔ 侧轨互换），不做 letterbox。
3. **安全区内缩**：页头、页签、抽屉页脚、确认框全部吃 `--safe-*`；`?safeT=44&safeB=34` 可注入刘海做断言。
4. **打开即聚焦**：`focusFirst(panel.body, closeButton)`；Tab 焦点被困在栈顶层；关闭后焦点回到打开它的页签。
5. **屏幕即层栈**：panel + confirm dialog 两层，只有栈顶接收输入，背景 `inert` + `data-locked` 锁滚。
6. **HUD 事件驱动**：连接时取一次初值，之后只订阅 `hud:update`，不轮询、不每帧读游戏状态。
7. **可运行验证**：`verify_ui.py` 四视口尺寸扫描 + `--self-test` 用合成坏页面校准检测器。
8. **颜色不作唯一信号**：状态芯片带 ▲/◆/▼ 形状 + 文字标签；正文对比度 >=4.5:1。
9. **不假设文本长度**：单一字符串表 + `?lang=long`（+30%）烧机，容器随内容伸缩。
10. **焦点/指针细节**：`focus-visible` 环与 hover 区分；鼠标不抢焦点；`prefers-reduced-motion` 与粗指针下视差自动关闭。

## 与主文件的接法（给集成的 Lead）

1. 只想先统一令牌：把 `tokens.css` 的 `:root` 段并入 `starfield.html` 的 CSS，逐步用 `var(--*)` 替换旧值。
2. 想整体换壳：`dist/ui/styles.css` + `dist/ui/app.js` 直接内联进单文件，挂到 `<body>`，
   需要 M6 把 `window.__SF_UI__.open(id)` 接到主循环事件上（当前是独立演示页）。
3. 外部依赖为零：不引 CDN；`libs/three.min.js`、`libs/GLTFLoader.js` 已确认存在，但 M5 是纯 DOM/CSS，不加载 WebGL。
