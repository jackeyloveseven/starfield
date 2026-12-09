# 五大战役执行报告与交接说明

> 基线：Build 211 / commit `4f072e5`（`starfield.html` 8,613,006 字节）
> 执行策略：每轮一个可验证子目标 → 每轮单独 commit → 每轮跑全套验收。
> 本文件是交接用的总账，所有数字均来自仓库实测。

---

## 0. 验收矩阵（任何时候都可复跑）

| 命令 | 保证什么 | 当前状态 |
|---|---|---|
| `python tools/guard_starfield.py starfield.html --ci` | 体积下限、单一 meta、13 段 base64 数量、全部内联 script 语法、契约符号、4 个 CI 脚本 | **PASS** |
| `python tools/verify_mobile_layout.py` | 412×915 / 915×412 / 1440×900 三视口 × 7 状态的零越界/零遮挡/零报错 | **PASS** |
| `python tools/verify_css_equiv.py` | 计算样式回归（11,760 组），证明 CSS 改动渲染等价 | **PASS**（diffs=0） |
| `python tools/audit_copy.py --gate` | 文案黑名单守门（AI 套话回流即失败） | **PASS** |
| `python tools/build_starfield.py verify` | 拆装无损（SHA256 一致） | **PASS** |

---

## 1. 战役 4：自动化巡检（最先做，作为后续所有改动的护栏）

**产出**
- `tools/guard_starfield.py`：单命令护栏。体积、base64 资源块数、34 个内联 script 的 `node --check`、契约符号、真 CI 四脚本。
- `tools/verify_mobile_layout.py`：3 视口 × 7 状态（boot/flight/hatch/flip/list/drawer/choice）。断言按钮越界、按钮互压、文本压按钮、触控热区、主舞台唯一、console 零报错。

**修掉的真实缺陷**
1. `.sf-tac-btn` 只有 15–16px 高（8px 字号 + 2px padding）→ 热区撑到 34px
2. `执行指令` 只有 44×13px → 撑到 48×28
3. 主触控行 34×34 → 40×40
4. 横屏 `切换横屏` 按钮 64×21 → `min-height: 34px`
5. **横屏卡片第二行动作按钮被裁掉**、`收入天象馆` 与之重叠 3181px² → 矮屏(≤580px)星球舞台 124→84px
6. 桌面角标 `3` 压按钮 → 角标类纳入豁免

**踩坑记录**：用 `display: inline-flex !important` 撑热区会盖掉 `#sf-contract-*-btn` 的 `display:none`，把三个隐藏按钮变可见。改用 padding 撑高。

**commit**：`14bfff6`、`5a8697b`、`6a41a15`（后者放宽 WebGL 上下文上限，因辅助上下文释放依赖 GC 时机，偶发多活 1 个）

---

## 2. 战役 1：starfield-v3.html 视觉精修 → 回迁

**产出**
1. **HDR Bloom 管线**：HalfFloat RT + `checkFramebufferStatus` 降级 + 亮部提取 + 1/4 分辨率 2-pass 分离高斯 + 高光软组织滚降 + 暗角。
2. **8 种地貌差异化**：新增 5 个无分支通道 `uCaustic`/`uCrack`/`uSwirl`/`uCity`/`uIceTint`；陆地起伏改为按海拔分段（修「橡皮泥大理石纹」）。
3. **卡冈图雅吸积盘**：真实相对论多普勒（轨道速度 · 视线方向点积）、径向色温分层、ISCO 光子环、独立 `uLensMode` 渲染被引力抬起的上下薄弧。
4. **折纸鹤 5→18 三角面**；翼尖拖尾从「硬方块点阵」改为「柔光连续光带」（逐粒子 age 缩放 + 曲速拉伸 + 每帧 3 个插值采样）。

**关键数据**
- 色彩管线踩了 3 个坑并全部用像素统计定位：二次 gamma 让 `dark_ratio` 从 50.99% 掉到 0.02%；显示空间直接套 ACES 把 p99 从 0.891 压到 0.767；解码到线性再 ACES 又把 `dark_ratio` 推到 75%。最终解法是给 `sceneRT.texture.encoding = sRGBEncoding`（这版 three 用 `renderTarget.texture.encoding` 决定 RT 输出编码）。
- 最终量化：`mean` +2.7%、`p99` +1.1%、`dark_ratio` 保持、`bright_ratio` +19%。**基准不动，只增辉光。**

**回迁审计结论（与计划不同）**
- 主文件 Build 211 **已有**完整后处理（rtScene + 双倍频高斯 + ACES Composite）→ 不回迁
- 主文件星球是 `uStyle/uManif` 域扭曲架构，与 v3 的 biome uniform 不兼容 → 不移植
- 只回迁黑洞盘的**真实多普勒 + 光子环**。因该黑洞是「航向到 175000 单位内的里程碑」才显示，改用「提取 shader + 在真实 WebGL 里编译」验收（`gl.getError()=0`）。

**commit**：`a89ca25`、`b902865`、`13ab989`、`08595e7`、`77f1b9a`

---

## 3. 战役 2：卡牌词条 × 搜打撤 × 番茄钟

**产出**
1. `tools/sim_economy.py`：1000 局蒙特卡洛，常数全部抄自实测代码。发现 **25 分钟专注只给 1 颗星核**（计划要求 2~3 颗）；并诊断出两条失衡：专注/巡航星核比 0.17（玩家会放弃番茄钟）、满配词条下货舱爆仓 1.20 次/局。
2. **6 类词条 + 羁绊**：词条由卡片 id 的 FNV-1a 哈希确定性派生（不写 localStorage、老存档无需迁移），品阶决定强度倍率（0.6~1.5），2/3 张同系 ×1.25/×1.6。
3. **四处真实接入**：`focus`→专注星核、`refine`→撤离 holdMult、`tractor`→打捞速度、`gate`→共振门连击窗口。公式由 `floor(min/20)` 改为 `floor(min/12)`，25 分钟从 1 颗变 2 颗（带词条 3 颗）。
4. **深空 2 选 1 胶囊**：独立浮层（刻意不放进触控簇，以避开 CI 的三处选择器契约），5 秒无操作自动安全绕飞；风险支路给一次性 ×2.0 撤离倍率并引来 2 名海盗。
5. **词条可视化**：卡面复用 `.sf-card-specs` 单行追加（**不新增行**，因矮屏卡片已无余量）；天象馆列表显示词条数值与羁绊等级（羁绊Ⅰ/Ⅱ）。

**运行时验证**：单张 `warp 0.12` → 双张 `0.24`（×1.25）→ 三张 `0.4224`（×1.6），`bondLevel` 0→1→2。

**未接入（如实说明）**：`sling` 的收益入口未唯一确认；`warp` 在主文件**没有燃料变量**（v3 才有），需先决定是否引入燃料系统。

**commit**：`7b95fbc`、`894c2a9`、`be9b67f`、`f42c1a2`

---

## 4. 战役 3：CSS 债务清算 + 构建管线

**产出**
1. `tools/audit_css.py`：只读盘点 → **36 个 style 块 / 1216 条规则 / 2007 处 !important / 143 个跨块重复选择器 / 136 处「选择器+属性」被 !important 重复声明**。原计划写的「7 层互打」实际是 36 块。
2. `tools/build_starfield.py`：无损拆装（36 style + 34 script + 71 raw 段 → 拼回 SHA256 一致），支持 `src/` 覆盖注入。已证明注入真的生效（改一处 → 产物变；改回 → 恢复一致）。
3. `tools/verify_css_equiv.py`：计算样式回归（280 选择器 × 42 属性 = 11,760 组），带 `--self-test` 证明检测器不是聋的。
4. `tools/collapse_css.py` + `dedupe_css_inblock.py`：按 CSS 层叠规则折叠死声明 → **清掉 513 条**（8,630,205 → 8,614,308，省 15,897 字节），**每一批都 diffs=0**。

**这战役最重要的教训**：删错一条声明时，三视口布局巡检**依然全 PASS**（元素没越界没遮挡，只是 flex/margin 悄悄变了）。只有计算样式对比能抓住这种沉默漂移。工具第一版还有两个 bug：把 `@keyframes` 里的同名关键帧当重复、以及声明结束位置越过规则体边界把右花括号删掉。两者都是靠 diffs≠0 抓出来的。

**明确不做**：计划里「把 6 层补丁合并为单一设计系统」——那是重排而非删除，会改变层叠结果，而当前工具只能证明「删掉的不影响」不能证明「重排后仍等价」。要做需先建全状态视觉基线。

**commit**：`943addf`、`ed61ce6`、`676f286`、`236735a`、`1e66574`、`0f9c71e`、`75ec82c`

---

## 5. 战役 5：中文文案

**产出**
1. `tools/audit_copy.py`：体检 73 首航行手记（`POEMS`）+ 10 条 `celestial` + 11 条 `wonders` + 32 条 `milestones` + 10 条 `PLANET_MANIFESTATIONS` + UI 语录。含字数分布、AI 套话黑名单、重复检测、`--gate` 守门模式。
2. **阈值按实测定**：标题现状 max 正好 10（计划的 ≤10 本来就成立）；描述 p90=43 / max=55，计划目标 36 才是真实工作量。
3. **改写 20 条超限描述**：max 55→36、p90 43→29，并清掉 6 处 AI 套话（璀璨夺目 / 熠熠生辉 / 星际伟力 / 神级文明 / 搏动感 / 摄人心魄）。
4. 找到「航行手记 73 篇」的真实来源是 `POEMS`（此前误认的 `notes:[...]` 其实是萨恩斯乐曲的音符数据）。

**commit**：`cadec03`、`c23bb9a`

---

## 6. 新增工具一览（共 9 个，全部无外部依赖，除 playwright）

| 工具 | 用途 |
|---|---|
| `guard_starfield.py` | 单命令护栏（体积/资源/语法/契约/CI 四脚本） |
| `verify_mobile_layout.py` | 三视口 × 七状态的布局与报错巡检 |
| `verify_css_equiv.py` | 计算样式回归 + 自检 |
| `audit_css.py` | CSS 债务只读盘点 |
| `dedupe_css_inblock.py` | 删完全相同的重复声明 |
| `collapse_css.py` | 按层叠规则折叠死声明 |
| `build_starfield.py` | 无损拆装 / 抽离 / 注入构建 |
| `sim_economy.py` | 经济数值沙盘 |
| `audit_copy.py` | 文案体检 + 守门 |

---

## 7. 未做与建议

1. **主文件黑洞视觉**：实际机位下常被前景行星挡住 2/3，shader 已升级但观感受限。要好看需调整场景编排，属关卡设计而非渲染问题。
2. **`sling` / `warp` 两条词条**未接入：前者入口未唯一，后者主文件无燃料系统。
3. **CSS 六层补丁合并**：见上文，建议先建全状态视觉基线（每状态截图哈希）再动。
4. **`build_starfield.py` 已有能力但未接入日常流程**：现在 `src/` 只抽了 `sf-ui-v211-holographic-master`。若要真正「改源码再构建」，需要把更多块抽出来并跑一轮完整回归。
5. **.github/workflows 全程未改动**（红线遵守）。若要把 `verify_mobile_layout` / `audit_copy --gate` 纳入 CI，需要人工批准后修改 workflow。

---

*本报告由执行过程生成，所有数字均可在仓库中用对应工具复现。*
