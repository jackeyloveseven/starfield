# BODY_FONT_AUDIT — 全站 <11px 字号规则分类审计

> 本文件由 `tools/audit_body_fonts.py` 静态生成，数字全部来自对 `starfield.html` 的真实扫描；不是浏览器 computed style，也不修改任何源码。

**基线**：commit `2ba9a85`；**上一轮 W8-a 已处理**：commit `0d134ee`（34 处，见 §2）。

**源文件**：`starfield.html`（8,683,430 bytes，sha256 `967bcdbc977375e0687e2d657a07d9629856c85375d7ee34b7019203d84968ac`）

**快照**：本报告只对上方 sha256 的 starfield.html 成立；若并行提交在生成后改动了该文件，必须重跑 --write-md 刷新。

**扫描范围**：仅 <style> 标签块内 CSS（36 个 style 块，1096 条规则）；<script> 内容在提取前已被整体屏蔽，JS 花括号不会被当作 CSS。

## 1. 分档统计

| 字号档 | 规则数 | label | body | 需要放大 (RAISE) | 已达标 (KEEP) | 其中 calc(var(--unit)) |
|---|---:|---:|---:|---:|---:|---:|
| `<7.5` | 4 | 2 | 2 | 4 | 0 | 0 |
| `7.5-8.4` | 44 | 32 | 12 | 44 | 0 | 4 |
| `8.5-9.4` | 68 | 52 | 16 | 68 | 0 | 4 |
| `9.5-10.9` | 89 | 64 | 25 | 25 | 64 | 6 |
| **合计** | **205** | **150** | **55** | **141** | **64** | **14** |

说明：`<11px` 之外另有 110 条字号声明（≥11px，不在本次审计）； 5 条 `font:` 简写被计入字号来源；`inline style="font-size:..."` 属性 25 处按任务边界不计入。

**分类口径**：选择器标识符命中 label / mono / kbd / badge / tag / stamp / kicker / coords / meta / spec / hint / status / edition / foot / note / code / eyebrow（词干匹配，`.sf-card-specs`→spec）或 font-family 解析为 monospace（含本规则未声明家族、但同末端 class/id 规则声明 mono 的继承情形）→ `label`（目标 9.5px）；其余 → `body`（目标 11px）。已达目标的行只保持、不回缩。

## 2. 已处理的 34 处（W8-a，commit `0d134ee`）

这 34 处均为标签类微排版，现值已是 9.5px；审计器逐条回验了「块序号 + 选择器 + 媒体上下文 + 现值」，因此不会和原有 9.5px 规则混淆。

| # | 面板（按选择器推断） | style 块:行 | 选择器 | 旧值 | 现值 | 分类 |
|---:|---|---|---|---:|---:|---|
| 1 | hatch cards | 4:6456 | `.sf-card-coords` | 8.5px | 9.5px | label |
| 2 | hatch cards | 4:6541 | `.sf-card-specs` | 8.5px | 9.5px | label |
| 3 | hatch cards | 9:6996 | `#sf-hatch .sf-card-tier-badge` | 8.5px | 9.5px | label |
| 4 | hatch cards | 9:7002 | `#sf-hatch .sf-card-coords` | 7.5px | 9.5px | label |
| 5 | hatch cards | 10:7155 | `#sf-hatch .sf-card-header .sf-card-tier-badge` | 9px | 9.5px | label |
| 6 | hatch cards | 10:7159 | `#sf-hatch .sf-hatch-card > .sf-card-coords` | 8px | 9.5px | label |
| 7 | hatch cards | 10:7183 | `#sf-hatch .sf-hatch-meta` | 9px | 9.5px | label |
| 8 | hatch cards | 10:7184 | `#sf-hatch .sf-card-specs` | 8px | 9.5px | label |
| 9 | hatch cards | 10:7185 | `#sf-hatch .sf-hatch-hint` | 8px | 9.5px | label |
| 10 | hatch cards | 10:7222 | `#sf-hatch .sf-hatch-card > .sf-card-coords` | 7.5px | 9.5px | label |
| 11 | hatch cards | 10:7233 | `#sf-hatch .sf-hatch-meta` | 8px | 9.5px | label |
| 12 | hatch cards | 10:7234 | `#sf-hatch .sf-card-specs` | 7.5px | 9.5px | label |
| 13 | settings drawer | 12:7397 | `#settings-drawer .codex-close` | 9px | 9.5px | label |
| 14 | hatch cards | 15:7885 | `#sf-hatch .sf-hatch-back .sf-hb-flip-hint` | 8px | 9.5px | label |
| 15 | codex | 16:7979 | `#codex-modal .codex-titles p` | 8.5px | 9.5px | label |
| 16 | codex | 16:7984 | `#codex-modal .codex-close` | 9px | 9.5px | label |
| 17 | codex | 16:7997 | `#codex-modal .kbd-hint` | 8px | 9.5px | label |
| 18 | codex | 16:8006 | `#codex-modal .codex-tab` | 9px | 9.5px | label |
| 19 | codex | 16:8041 | `#codex-modal .codex-card-tag` | 8px | 9.5px | label |
| 20 | codex | 16:8059 | `#codex-modal .codex-card-foot` | 8px | 9.5px | label |
| 21 | codex | 16:8065 | `#codex-modal .codex-footer` | 8.5px | 9.5px | label |
| 22 | photo-ui | 21:8223 | `#photo-ui .photo-label` | 8.5px | 9.5px | label |
| 23 | photo-ui | 21:8228 | `#photo-ui .photo-stamp` | 8px | 9.5px | label |
| 24 | hangar | 23:8357 | `#hangar-modal .kbd-hint` | 9px | 9.5px | label |
| 25 | hangar | 23:8378 | `#hangar-modal .card-id-badge` | 9px | 9.5px | label |
| 26 | hangar | 23:8397 | `#hangar-modal .card-tag` | 9px | 9.5px | label |
| 27 | hangar | 23:8415 | `#hangar-modal .badge, #hangar-modal .storage-badge` | 9px | 9.5px | label |
| 28 | hangar | 23:8430 | `#hangar-modal .turntable-hint` | 9px | 9.5px | label |
| 29 | hangar | 23:8440 | `#hangar-modal .turntable-meta-row` | 9px | 9.5px | label |
| 30 | hangar | 23:8446 | `#hangar-modal .turntable-meta-row .label` | 9px | 9.5px | label |
| 31 | contract HUD | 34:35314 | `#sf-contract-hud .sc-kicker` | 7px | 9.5px | label |
| 32 | contract HUD | 34:35318 | `#sf-contract-hud .sc-meta` | 7.5px | 9.5px | label |
| 33 | hatch cards | 36:36773 | `body #sf-hatch .sf-hatch-card > .sf-card-coords` | 8.5px | 9.5px | label |
| 34 | hatch cards | 36:36837 | `body #sf-hatch .sf-card-specs` | 9px | 9.5px | label |

按面板分布：hatch cards 15；codex 7；hangar 7；photo-ui 2；contract HUD 2；settings drawer 1。

## 3. 仍待处理

| 待处理类别 | 条数 | 说明 |
|---|---:|---|
| label 低于 9.5px | 86 | 优先补到 9.5px（含 <7.5 的 4 条） |
| body 低于 11px | 55 | 目标 11px；其中 9.5-10.9 区间 25 条只差 1 步 |
| **合计待改** | **141** | 另有 64 条已 ≥ 目标值，保持不回缩 |

### 3.1 最紧急：<7.5px（4 条）

| style 块:行 | 选择器 | 当前 | 分类 | 目标 | 风险 |
|---|---|---:|---|---:|---|
| 1:4791 | `#region-caption` | 7px | body | 11px | - |
| 1:5527 | `.compact #region-caption` | 7px | body | 11px | - |
| 1:5527 | `.compact .intro-kicker` | 7px | label | 9.5px | - |
| 34:35446 | `.sf-insitu-badge` | 7px | label | 9.5px | - |

### 3.2 建议批次

1. **先做低风险 body（无 nowrap / 无固定宽高）**：47 条；可从 §4 的风险列为 - 的行挑。
2. **再做 label 补齐 9.5px**：86 条；风险清单 §5 里的 nowrap/按钮行需要先量宽度。
3. **最后处理 calc(var(--unit)) 响应式档**：14 条；--unit 在 1/1.5/2 间切换，同一规则在大屏会被放大 2 倍，不能按固定 px 直接改。

## 4. 完整逐条清单（共 205 条，按分档）

动作：RAISE=需要放大；KEEP=已达目标不回缩。风险为静态布局启发式，见 §5。

### 分档 `<7.5`（4 条）

| # | style 块:行 | 选择器 | @media / @supports | 当前 | font-family | letter-spacing | 来源 | 分类（依据） | 目标 | 动作 | 状态 | 风险 |
|---:|---|---|---|---:|---|---|---|---|---:|---|---|---|
| 1 | 1:4791 | `#region-caption` | @media(max-height:580px) | 7px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 2 | 1:5527 | `.compact #region-caption` | - | 7px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 3 | 1:5527 | `.compact .intro-kicker` | - | 7px | - | - | font-size | label（keyword:kicker） | 9.5px | RAISE | 待改 | - |
| 4 | 34:35446 | `.sf-insitu-badge` | @media (max-width: 900px), (pointer: coarse) | 7px | - | - | font-size | label（keyword:badge） | 9.5px | RAISE | 待改 | - |

### 分档 `7.5-8.4`（44 条）

| # | style 块:行 | 选择器 | @media / @supports | 当前 | font-family | letter-spacing | 来源 | 分类（依据） | 目标 | 动作 | 状态 | 风险 |
|---:|---|---|---|---:|---|---|---|---|---:|---|---|---|
| 1 | 1:4781 | `#masthead .small-title span` | - | calc(8px*unit) | - | .20em | font-size | body（default-body） | calc(11px*var(--unit)) | RAISE | 待改 | - |
| 2 | 1:4782 | `.intro-foot-right` | - | calc(8px*unit) | - | .21em | font-size | label（keyword:foot） | calc(9.5px*var(--unit)) | RAISE | 待改 | - |
| 3 | 1:4784 | `#poem-index` | - | calc(8px*unit) | - | .23em | font-size | body（default-body） | calc(11px*var(--unit)) | RAISE | 待改 | - |
| 4 | 1:4785 | `#region-caption` | - | calc(8px*unit) | - | .17em | font-size | body（default-body） | calc(11px*var(--unit)) | RAISE | 待改 | - |
| 5 | 1:4790 | `.intro-kicker` | @media(max-width:1000px) | 8px | - | - | font-size | label（keyword:kicker） | 9.5px | RAISE | 待改 | - |
| 6 | 1:4791 | `#flight-stats` | @media(max-height:580px) | 8px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 7 | 1:4791 | `.departure-label` | @media(max-height:580px) | 8px | - | - | font-size | label（keyword:label） | 9.5px | RAISE | 待改 | - |
| 8 | 1:4791 | `.intro-footer` | @media(max-height:580px) | 8px | - | - | font-size | label（keyword:foot） | 9.5px | RAISE | 待改 | - |
| 9 | 1:4791 | `.intro-kicker` | @media(max-height:580px) | 8px | - | - | font-size | label（keyword:kicker） | 9.5px | RAISE | 待改 | - |
| 10 | 1:4791 | `.intro-note` | @media(max-height:580px) | 8px | - | - | font-size | label（keyword:note） | 9.5px | RAISE | 待改 | - |
| 11 | 1:4817 | `#edition` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 8px | - | - | font-size | label（keyword:edition） | 9.5px | RAISE | 待改 | - |
| 12 | 1:4834 | `.intro-kicker` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 8px | - | - | font-size | label（keyword:kicker） | 9.5px | RAISE | 待改 | - |
| 13 | 1:4873 | `.intro-note` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 8px | - | - | font-size | label（keyword:note） | 9.5px | RAISE | 待改 | - |
| 14 | 1:4908 | `#region-caption` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 8px | - | 0.14em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 15 | 1:4939 | `#flight-stats` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 8px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 16 | 1:5527 | `.compact #edition` | - | 8px | - | - | font-size | label（keyword:edition） | 9.5px | RAISE | 待改 | - |
| 17 | 1:5527 | `.compact #flight-stats` | - | 8px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 18 | 1:5527 | `.compact .departure-label` | - | 8px | - | - | font-size | label（keyword:label） | 9.5px | RAISE | 待改 | - |
| 19 | 1:5527 | `.compact .intro-footer` | - | 8px | - | - | font-size | label（keyword:foot） | 9.5px | RAISE | 待改 | - |
| 20 | 1:5527 | `.compact .intro-note` | - | 8px | - | - | font-size | label（keyword:note） | 9.5px | RAISE | 待改 | - |
| 21 | 7:6871 | `.sf-hb-card-sub` | - | 8px | ui-monospace,monospace | .12em | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 22 | 7:6878 | `.sf-hb-flip-hint` | - | 8px | - | .12em | font-size | label（keyword:hint） | 9.5px | RAISE | 待改 | - |
| 23 | 9:7082 | `#sf-hatch .sf-foil` | - | 8px | "PingFang SC","Microsoft YaHei","Noto Sans CJK SC","SFMono-Regular",Consolas,monospace!important | .26em!important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 24 | 13:7651 | `.sf-hl-date` | - | 8px | var(--ui-mono) !important | .24em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 25 | 13:7656 | `.sf-hl-tier-badge` | - | 8px | var(--ui-mono) !important | .24em !important | font-size | label（keyword:badge） | 9.5px | RAISE | 待改 | - |
| 26 | 13:7664 | `.sf-hl-escort-tag` | - | 8px | var(--ui-mono) !important | .2em !important | font-size | label（keyword:tag） | 9.5px | RAISE | 待改 | - |
| 27 | 15:7891 | `#sf-hatch .sf-hatch-back .sf-foil` | - | 8px | var(--ui-mono) !important | .26em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 28 | 17:8105 | `#comms-hud .comms-title` | - | 8px | var(--ui-mono) !important | .28em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 29 | 17:8117 | `.sc-kicker` | - | 8px | var(--ui-mono) !important | .30em !important | font-size | label（keyword:kicker） | 9.5px | RAISE | 待改 | - |
| 30 | 17:8141 | `.sc-meta` | - | 8px | var(--ui-mono) !important | .22em !important | font-size | label（keyword:meta） | 9.5px | RAISE | 待改 | - |
| 31 | 20:8202 | `.sc-kicker` | @media (max-width:520px) | 7.5px | - | .24em !important | font-size | label（keyword:kicker） | 9.5px | RAISE | 待改 | - |
| 32 | 20:8205 | `.sc-meta` | @media (max-width:520px) | 7.5px | - | .18em !important | font-size | label（keyword:meta） | 9.5px | RAISE | 待改 | - |
| 33 | 31:8838 | `#sf-hatch .sf-hatch-close` | - | 8px | var(--ui-mono,monospace) !important | .30em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 34 | 31:8869 | `#sf-hatch .sf-card-guide` | @media (max-width:420px) | 8px | - | .18em !important | font-size | label（mono-inherited:sf-card-guide） | 9.5px | RAISE | 待改 | - |
| 35 | 33:8960 | `.sf-fuel-k` | - | 8px | - | 0.22em !important | font-size | body（default-body） | 11px | RAISE | 待改 | LOW |
| 36 | 34:35230 | `.sf-dock-count-tag` | - | 8px | ui-monospace, "SFMono-Regular", Consolas, monospace | - | font-size | label（keyword:tag） | 9.5px | RAISE | 待改 | MED |
| 37 | 34:35268 | `#camera-hud #flight-stats` | @media (max-width: 900px), (pointer: coarse) | 7.5px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 38 | 34:35282 | `.sf-pilot-rank-head` | @media (max-width: 900px), (pointer: coarse) | 7.5px | - | 0.08em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 39 | 34:35291 | `.sf-app-status-pill` | @media (max-width: 900px), (pointer: coarse) | 7.5px | - | 0.04em !important | font-size | label（keyword:status） | 9.5px | RAISE | 待改 | HIGH |
| 40 | 34:35328 | `#sf-contract-hud .sc-act-btn` | @media (max-width: 900px), (pointer: coarse) | 8px | - | - | font-size | label（mono-inherited:sc-act-btn） | 9.5px | RAISE | 待改 | MED |
| 41 | 34:35339 | `#sf-inflight-extract-hud` | @media (max-width: 900px), (pointer: coarse) | 7.5px | - | 0.08em !important | font-size | body（default-body） | 11px | RAISE | 待改 | MED |
| 42 | 34:35366 | `#sf-inflight-extract-hud > div:last-child` | @media (max-width: 900px), (pointer: coarse) | 7.5px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | HIGH |
| 43 | 34:35399 | `.sf-tac-btn` | @media (max-width: 900px), (pointer: coarse) | 8px | - | - | font-size | label（mono-inherited:sf-tac-btn） | 9.5px | RAISE | 待改 | MED |
| 44 | 36:37184 | `.sf-dc-btn small` | - | 8px | font:8px/1.25 ui-monospace, "SFMono-Regular", Consolas, monospace | .06em | font-shorthand | label（mono-family） | 9.5px | RAISE | 待改 | MED |

### 分档 `8.5-9.4`（68 条）

| # | style 块:行 | 选择器 | @media / @supports | 当前 | font-family | letter-spacing | 来源 | 分类（依据） | 目标 | 动作 | 状态 | 风险 |
|---:|---|---|---|---:|---|---|---|---|---:|---|---|---|
| 1 | 1:4782 | `.intro-note` | - | calc(9px*unit) | - | .07em | font-size | label（keyword:note） | calc(9.5px*var(--unit)) | RAISE | 待改 | - |
| 2 | 1:4783 | `#flight-stats` | - | calc(9px*unit) | - | .09em | font-size | body（default-body） | calc(11px*var(--unit)) | RAISE | 待改 | - |
| 3 | 1:4785 | `.journey-bottom` | - | calc(9px*unit) | - | .10em | font-size | body（default-body） | calc(11px*var(--unit)) | RAISE | 待改 | - |
| 4 | 1:4791 | `#hint` | @media(max-height:580px) | 9px | - | - | font-size | label（keyword:hint） | 9.5px | RAISE | 待改 | - |
| 5 | 1:4791 | `#masthead .small-title` | @media(max-height:580px) | 9px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 6 | 1:4843 | `.english-title` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 9px | - | 0.35em !important | font-size | body（default-body） | 11px | RAISE | 待改 | MED |
| 7 | 1:4854 | `.departure-label` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 8.5px | - | - | font-size | label（keyword:label） | 9.5px | RAISE | 待改 | - |
| 8 | 1:4915 | `.journey-bottom` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 8.5px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 9 | 1:5036 | `#camera-hud .sf-stardust-pill` | @media (max-width: 900px), (pointer: coarse) | 9px | - | - | font-size | label（mono-inherited:sf-stardust-pill） | 9.5px | RAISE | 待改 | - |
| 10 | 1:5227 | `.sf-focus-ticker-tag` | - | 9px | - | 0.1em | font-size | label（keyword:tag） | 9.5px | RAISE | 待改 | - |
| 11 | 1:5242 | `.sf-focus-ticker-sub` | - | 9px | - | 0.06em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 12 | 1:5256 | `.sf-focus-ticker-dilation` | - | 9px | - | 0.06em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 13 | 1:5264 | `.sf-focus-ticker-warn` | - | 9px | - | 0.06em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 14 | 1:5286 | `.sf-focus-ticker-eco` | - | 9px | - | 0.05em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 15 | 1:5527 | `.compact #hint` | - | 9px | - | - | font-size | label（keyword:hint） | 9.5px | RAISE | 待改 | - |
| 16 | 1:5527 | `.compact #masthead .small-title` | - | 9px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 17 | 1:5548 | `#speed-hud` | - | calc(9px*unit) | var(--font-mono, monospace) | 0.14em | font-size | label（mono-family） | calc(9.5px*var(--unit)) | RAISE | 待改 | - |
| 18 | 4:6549 | `.sf-hatch-hint` | - | 8.5px | - | 0.16em | font-size | label（keyword:hint） | 9.5px | RAISE | 待改 | - |
| 19 | 7:6870 | `.sf-hb-card-title` | - | 9px | ui-monospace,monospace | .16em | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 20 | 7:6877 | `.sf-hb-line` | - | 9px | - | .05em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 21 | 8:6901 | `.sf-hb-name-msg` | - | 9px | - | .08em | font-size | label（mono-inherited:sf-hb-name-msg） | 9.5px | RAISE | 待改 | - |
| 22 | 9:6991 | `#sf-hatch .sf-card-serial` | - | 8.5px | "SFMono-Regular",Consolas,monospace | .28em | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 23 | 10:7151 | `#sf-hatch .sf-hatch-card > .sf-card-serial, #sf-hatch .sf-card-header .sf-card-serial` | - | 9px | - | .32em | font-size | label（mono-inherited:sf-card-serial） | 9.5px | RAISE | 待改 | - |
| 24 | 10:7237 | `#sf-hatch .sf-card-act-btn` | @media (max-width:520px) | 8.5px | - | .18em | font-size | label（mono-inherited:sf-card-act-btn） | 9.5px | RAISE | 待改 | - |
| 25 | 12:7392 | `.settings-section-title` | - | 9px | var(--ui-mono) !important | .30em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 26 | 13:7540 | `.sf-hl-count` | - | 9px | var(--ui-mono) !important | .28em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 27 | 13:7545 | `.sf-hl-close` | - | 9px | var(--ui-mono) !important | .26em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 28 | 13:7565 | `.sf-hl-core-badge` | - | 9px | var(--ui-mono) !important | .2em !important | font-size | label（keyword:badge） | 9.5px | RAISE | 待改 | - |
| 29 | 13:7573 | `.sf-hl-core-desc` | - | 9px | - | .14em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 30 | 13:7574 | `.sf-hl-btn-open` | - | 9px | var(--ui-mono) !important | .26em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 31 | 13:7588 | `.sf-hl-btn-gift` | - | 9px | var(--ui-mono) !important | .2em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 32 | 13:7682 | `.sf-hl-escort-bar` | - | 9px | var(--ui-mono) !important | .2em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 33 | 13:7690 | `.sf-hl-escort-badge` | - | 9px | var(--ui-mono) !important | - | font-size | label（keyword:badge） | 9.5px | RAISE | 待改 | - |
| 34 | 15:7840 | `#sf-hatch .sf-hatch-back .sf-hb-astrolabe-icon` | - | 9px | - | .30em !important | font-size | label（mono-inherited:sf-hb-astrolabe-icon） | 9.5px | RAISE | 待改 | - |
| 35 | 15:7850 | `#sf-hatch .sf-hatch-back .sf-hb-card-sub` | - | 8.5px | var(--ui-mono) !important | .24em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 36 | 15:7866 | `#sf-hatch .sf-hatch-back .sf-hb-row span` | - | 9px | var(--ui-mono) !important | .24em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 37 | 15:7903 | `#sf-hatch .sf-hb-name-btn` | - | 9px | var(--ui-mono) !important | .26em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 38 | 15:7929 | `#sf-hatch .sf-hb-name-form button` | - | 9px | var(--ui-mono) !important | .24em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 39 | 15:7938 | `#sf-hatch .sf-hb-name-msg` | - | 8.5px | var(--ui-mono) !important | .2em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 40 | 17:8122 | `.sc-time` | - | 9px | var(--ui-mono) !important | .20em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 41 | 18:8154 | `#slingshot-toast` | - | 8.5px | var(--ui-mono) !important | .30em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 42 | 20:8203 | `.sc-time` | @media (max-width:520px) | 8.5px | - | .16em !important | font-size | label（mono-inherited:sc-time） | 9.5px | RAISE | 待改 | - |
| 43 | 21:8212 | `#photo-ui .photo-title` | - | 9px | var(--ui-mono) !important | .30em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 44 | 21:8241 | `#photo-ui .photo-btn` | - | 9px | var(--ui-mono) !important | .18em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 45 | 23:8339 | `#hangar-modal .hangar-titles p` | - | 8.5px | var(--ui-mono) !important | .28em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 46 | 23:8344 | `#hangar-modal .hangar-close-btn` | - | 9px | var(--ui-mono) !important | .26em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | MED |
| 47 | 23:8392 | `#hangar-modal .card-sub` | - | 9px | var(--ui-mono) !important | .24em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 48 | 23:8408 | `#hangar-modal .card-active-pill` | - | 9px | var(--ui-mono) !important | .24em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 49 | 23:8453 | `#hangar-modal .select-section-title` | - | 9px | var(--ui-mono) !important | .24em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 50 | 23:8460 | `#hangar-modal .section-desc` | - | 8.5px | - | .18em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 51 | 25:8490 | `#sf-perf-hud` | - | 8.5px | var(--ui-mono) !important | .16em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 52 | 26:8506 | `.control` | - | 9px | var(--ui-mono) !important | .20em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 53 | 27:8552 | `#orientation-toggle-btn` | - | 8.5px | var(--ui-mono) !important | .22em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 54 | 31:8809 | `#sf-hatch .sf-card-guide` | - | 8.5px | var(--ui-mono,monospace) !important | .24em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 55 | 32:8876 | `#sf-hatch .sf-card-evolution` | - | 8.5px | var(--ui-mono,monospace) | .22em | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 56 | 33:8915 | `.sf-stardust-pill` | - | 8.5px | var(--ui-mono, ui-monospace, monospace) !important | 0.22em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | LOW |
| 57 | 33:8937 | `.sf-fuel-gauge` | - | 8.5px | var(--ui-mono, ui-monospace, monospace) !important | 0.20em !important | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 58 | 33:8977 | `.sf-fuel-label` | - | 8.5px | - | 0.16em !important | font-size | label（keyword:label） | 9.5px | RAISE | 待改 | - |
| 59 | 34:35059 | `.sf-pilot-rank-head` | - | 9px | - | 0.14em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 60 | 34:35095 | `.sf-app-status-pill` | - | 9px | ui-monospace, "SFMono-Regular", Consolas, monospace | 0.10em | font-size | label（keyword:status） | 9.5px | RAISE | 待改 | - |
| 61 | 34:35151 | `#sf-contract-hud .sc-act-btn` | - | 8.5px | ui-monospace, "SFMono-Regular", Consolas, monospace | 0.10em | font-size | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 62 | 34:35315 | `#sf-contract-hud .sc-time` | @media (max-width: 900px), (pointer: coarse) | 8.5px | - | - | font-size | label（mono-inherited:sc-time） | 9.5px | RAISE | 待改 | - |
| 63 | 34:35361 | `#sf-inflight-cargo-grid > div` | @media (max-width: 900px), (pointer: coarse) | 9px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | HIGH |
| 64 | 36:37000 | `.flying #flight-stats` | @media (max-width: 900px), (pointer: coarse) | 8.5px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 65 | 36:37107 | `#sf-debrief .sf-db-kicker` | - | 9px | font:9px ui-monospace, "SFMono-Regular", Consolas, monospace | .28em | font-shorthand | label（keyword:kicker） | 9.5px | RAISE | 待改 | - |
| 66 | 36:37126 | `#sf-debrief .sf-db-close` | - | 9px | font:9px ui-monospace, "SFMono-Regular", Consolas, monospace | .26em | font-shorthand | label（mono-family） | 9.5px | RAISE | 待改 | LOW |
| 67 | 36:37147 | `.sf-dc-head` | - | 9px | font:9px ui-monospace, "SFMono-Regular", Consolas, monospace | .34em | font-shorthand | label（mono-family） | 9.5px | RAISE | 待改 | - |
| 68 | 36:37153 | `.sf-dc-sub` | - | 9px | font:9px ui-monospace, "SFMono-Regular", Consolas, monospace | .16em | font-shorthand | label（mono-family） | 9.5px | RAISE | 待改 | - |

### 分档 `9.5-10.9`（89 条）

| # | style 块:行 | 选择器 | @media / @supports | 当前 | font-family | letter-spacing | 来源 | 分类（依据） | 目标 | 动作 | 状态 | 风险 |
|---:|---|---|---|---:|---|---|---|---|---:|---|---|---|
| 1 | 1:4780 | `.eyebrow` | - | calc(10px*unit) | - | .24em | font-size | label（keyword:eyebrow） | calc(9.5px*var(--unit)) | KEEP | 已达标 | - |
| 2 | 1:4781 | `#edition` | - | calc(10px*unit) | - | .15em | font-size | label（keyword:edition） | calc(9.5px*var(--unit)) | KEEP | 已达标 | - |
| 3 | 1:4782 | `.departure-label` | - | calc(10px*unit) | - | .15em | font-size | label（keyword:label） | calc(9.5px*var(--unit)) | KEEP | 已达标 | - |
| 4 | 1:4782 | `.intro-footer` | - | calc(10px*unit) | - | .15em | font-size | label（keyword:foot） | calc(9.5px*var(--unit)) | KEEP | 已达标 | - |
| 5 | 1:4787 | `#hint` | - | calc(10px*unit) | - | .12em | font-size | label（keyword:hint） | calc(9.5px*var(--unit)) | KEEP | 已达标 | - |
| 6 | 1:4791 | `#region-name` | @media(max-height:580px) | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 7 | 1:4791 | `.control` | @media(max-height:580px) | 10px | - | - | font-size | label（mono-inherited:control） | 9.5px | KEEP | 已达标 | - |
| 8 | 1:4791 | `.destination` | @media(max-height:580px) | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 9 | 1:4791 | `.english-title` | @media(max-height:580px) | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 10 | 1:4863 | `.destination` | @media (max-aspect-ratio: 1/1), (max-width: 600px) | 9.5px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 11 | 1:4976 | `.orientation-btn` | - | 9.5px | - | 0.08em | font-size | body（default-body） | 11px | RAISE | 待改 | MED |
| 12 | 1:5106 | `#comms-hud .comms-header` | @media (max-width: 900px) and (max-height: 580px) | 9.5px | - | - | font-size | label（mono-inherited:comms-header） | 9.5px | KEEP | 已达标 | - |
| 13 | 1:5193 | `.sf-ota-desc` | - | 9.5px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | MED |
| 14 | 1:5194 | `.sf-ota-apply` | - | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 15 | 1:5325 | `#sf-perf-hud .perf-sub` | - | 9.5px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 16 | 1:5329 | `#sf-perf-hud .perf-badge` | - | 9.5px | - | - | font-size | label（keyword:badge） | 9.5px | KEEP | 已达标 | - |
| 17 | 1:5379 | `.sf-focus-badge` | - | 10px | "SFMono-Regular", Consolas, monospace | 0.12em | font-size | label（keyword:badge） | 9.5px | KEEP | 已达标 | - |
| 18 | 1:5474 | `.sf-focus-stats-row div span` | - | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 19 | 1:5527 | `.compact #region-name` | - | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 20 | 1:5527 | `.compact .control` | - | 10px | - | - | font-size | label（mono-inherited:control） | 9.5px | KEEP | 已达标 | - |
| 21 | 1:5527 | `.compact .destination` | - | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 22 | 1:5527 | `.compact .english-title` | - | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 23 | 1:5781 | `.codex-card-tag` | - | 10px | - | 1.5px | font-size | label（keyword:tag） | 9.5px | KEEP | 已达标 | - |
| 24 | 1:5800 | `.codex-card-foot` | - | 10px | - | 1px | font-size | label（keyword:foot） | 9.5px | KEEP | 已达标 | - |
| 25 | 1:6046 | `.sf-sonar-capsule` | @media (max-width:900px), (pointer: coarse) | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | MED |
| 26 | 4:6440 | `.sf-card-serial` | - | 10.5px | ui-monospace, SFMono-Regular, monospace | 0.14em | font-size | label（mono-family） | 9.5px | KEEP | 已达标 | - |
| 27 | 4:6446 | `.sf-card-tier-badge` | - | 10px | - | 0.12em | font-size | label（keyword:badge） | 9.5px | KEEP | 已达标 | - |
| 28 | 4:6456 | `.sf-card-coords` | - | 9.5px | ui-monospace, monospace | 0.2em | font-size | label（keyword:coords） | 9.5px | KEEP | W8-a 已处理 | - |
| 29 | 4:6534 | `.sf-hatch-meta` | - | 10px | - | 0.12em | font-size | label（keyword:meta） | 9.5px | KEEP | 已达标 | - |
| 30 | 4:6541 | `.sf-card-specs` | - | 9.5px | ui-monospace, SFMono-Regular, monospace | 0.08em | font-size | label（keyword:spec） | 9.5px | KEEP | W8-a 已处理 | - |
| 31 | 4:6568 | `.sf-card-act-btn` | - | 10px | - | 0.06em | font-size | label（mono-inherited:sf-card-act-btn） | 9.5px | KEEP | 已达标 | - |
| 32 | 5:6736 | `.sf-hl-escort-bar-right` | - | 10px | - | - | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 33 | 7:6853 | `.sf-foil` | - | 9.5px | "SFMono-Regular",Consolas,"Liberation Mono",monospace | .18em | font-size | label（mono-family） | 9.5px | KEEP | 已达标 | - |
| 34 | 7:6869 | `.sf-hb-astrolabe-icon` | - | 10px | - | .26em | font-size | label（mono-inherited:sf-hb-astrolabe-icon） | 9.5px | KEEP | 已达标 | - |
| 35 | 7:6873 | `.sf-hb-row` | - | 9.5px | - | .06em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 36 | 8:6884 | `.sf-hb-name-btn` | - | 10px | inherit | .18em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 37 | 8:6897 | `.sf-hb-name-acts button` | - | 10px | inherit | .14em | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 38 | 9:6950 | `.sf-flat-label` | - | 9.5px | "SFMono-Regular",Consolas,"Liberation Mono","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",monospace | .34em | font-size | label（keyword:label） | 9.5px | KEEP | 已达标 | - |
| 39 | 9:6957 | `.sf-igniter-prompt` | - | 10px | "PingFang SC","Microsoft YaHei","Noto Sans CJK SC","SFMono-Regular",Consolas,"Liberation Mono",monospace | .30em | font-size | label（mono-family） | 9.5px | KEEP | 已达标 | - |
| 40 | 9:6996 | `#sf-hatch .sf-card-tier-badge` | - | 9.5px | "SFMono-Regular",Consolas,monospace | .28em | font-size | label（keyword:badge） | 9.5px | KEEP | W8-a 已处理 | - |
| 41 | 9:7002 | `#sf-hatch .sf-card-coords` | - | 9.5px | "SFMono-Regular",Consolas,monospace | .26em | font-size | label（keyword:coords） | 9.5px | KEEP | W8-a 已处理 | - |
| 42 | 10:7155 | `#sf-hatch .sf-card-header .sf-card-tier-badge` | - | 9.5px | - | .32em | font-size | label（keyword:badge） | 9.5px | KEEP | W8-a 已处理 | - |
| 43 | 10:7159 | `#sf-hatch .sf-hatch-card > .sf-card-coords` | - | 9.5px | - | .30em | font-size | label（keyword:coords） | 9.5px | KEEP | W8-a 已处理 | - |
| 44 | 10:7183 | `#sf-hatch .sf-hatch-meta` | - | 9.5px | - | .32em | font-size | label（keyword:meta） | 9.5px | KEEP | W8-a 已处理 | - |
| 45 | 10:7184 | `#sf-hatch .sf-card-specs` | - | 9.5px | - | .28em | font-size | label（keyword:spec） | 9.5px | KEEP | W8-a 已处理 | - |
| 46 | 10:7185 | `#sf-hatch .sf-hatch-hint` | - | 9.5px | - | .34em | font-size | label（keyword:hint） | 9.5px | KEEP | W8-a 已处理 | - |
| 47 | 10:7222 | `#sf-hatch .sf-hatch-card > .sf-card-coords` | @media (max-width:520px) | 9.5px | - | .22em | font-size | label（keyword:coords） | 9.5px | KEEP | W8-a 已处理 | - |
| 48 | 10:7233 | `#sf-hatch .sf-hatch-meta` | @media (max-width:520px) | 9.5px | - | .24em | font-size | label（keyword:meta） | 9.5px | KEEP | W8-a 已处理 | - |
| 49 | 10:7234 | `#sf-hatch .sf-card-specs` | @media (max-width:520px) | 9.5px | - | .20em | font-size | label（keyword:spec） | 9.5px | KEEP | W8-a 已处理 | - |
| 50 | 11:7278 | `.destination` | - | calc(10.5px*unit) | - | .24em !important | font-size | body（default-body） | calc(11px*var(--unit)) | RAISE | 待改 | - |
| 51 | 12:7397 | `#settings-drawer .codex-close` | - | 9.5px | - | .26em !important | font-size | label（mono-inherited:codex-close） | 9.5px | KEEP | W8-a 已处理 | - |
| 52 | 12:7483 | `#settings-drawer .shortcut-row` | - | 10.5px | - | .12em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 53 | 13:7681 | `.sf-hl-empty-sub` | - | 10px | - | .12em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 54 | 15:7858 | `#sf-hatch .sf-hatch-back .sf-hb-row` | - | 10px | - | .16em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 55 | 15:7870 | `#sf-hatch .sf-hatch-back .sf-hb-row b` | - | 10px | var(--ui-mono) !important | .16em !important | font-size | label（mono-family） | 9.5px | KEEP | 已达标 | - |
| 56 | 15:7880 | `#sf-hatch .sf-hatch-back .sf-hb-line` | - | 10.5px | - | .10em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 57 | 15:7885 | `#sf-hatch .sf-hatch-back .sf-hb-flip-hint` | - | 9.5px | var(--ui-mono) !important | .26em !important | font-size | label（keyword:hint） | 9.5px | KEEP | W8-a 已处理 | - |
| 58 | 16:7979 | `#codex-modal .codex-titles p` | - | 9.5px | var(--ui-mono) !important | .30em !important | font-size | label（mono-family） | 9.5px | KEEP | W8-a 已处理 | - |
| 59 | 16:7984 | `#codex-modal .codex-close` | - | 9.5px | var(--ui-mono) !important | .26em !important | font-size | label（mono-family） | 9.5px | KEEP | W8-a 已处理 | - |
| 60 | 16:7997 | `#codex-modal .kbd-hint` | - | 9.5px | var(--ui-mono) !important | .24em !important | font-size | label（keyword:hint+kbd） | 9.5px | KEEP | W8-a 已处理 | - |
| 61 | 16:8006 | `#codex-modal .codex-tab` | - | 9.5px | var(--ui-mono) !important | .24em !important | font-size | label（mono-family） | 9.5px | KEEP | W8-a 已处理 | - |
| 62 | 16:8041 | `#codex-modal .codex-card-tag` | - | 9.5px | var(--ui-mono) !important | .26em !important | font-size | label（keyword:tag） | 9.5px | KEEP | W8-a 已处理 | - |
| 63 | 16:8053 | `#codex-modal .codex-card-desc` | - | 10.5px | "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif !important | .05em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 64 | 16:8059 | `#codex-modal .codex-card-foot` | - | 9.5px | var(--ui-mono) !important | .22em !important | font-size | label（keyword:foot） | 9.5px | KEEP | W8-a 已处理 | - |
| 65 | 16:8065 | `#codex-modal .codex-footer` | - | 9.5px | var(--ui-mono) !important | .22em !important | font-size | label（keyword:foot） | 9.5px | KEEP | W8-a 已处理 | - |
| 66 | 21:8223 | `#photo-ui .photo-label` | - | 9.5px | var(--ui-mono) !important | .24em !important | font-size | label（keyword:label） | 9.5px | KEEP | W8-a 已处理 | - |
| 67 | 21:8228 | `#photo-ui .photo-stamp` | - | 9.5px | var(--ui-mono) !important | .26em !important | font-size | label（keyword:stamp） | 9.5px | KEEP | W8-a 已处理 | - |
| 68 | 23:8357 | `#hangar-modal .kbd-hint` | - | 9.5px | - | - | font-size | label（keyword:hint+kbd） | 9.5px | KEEP | W8-a 已处理 | - |
| 69 | 23:8378 | `#hangar-modal .card-id-badge` | - | 9.5px | var(--ui-mono) !important | .22em !important | font-size | label（keyword:badge） | 9.5px | KEEP | W8-a 已处理 | - |
| 70 | 23:8397 | `#hangar-modal .card-tag` | - | 9.5px | var(--ui-mono) !important | .20em !important | font-size | label（keyword:tag） | 9.5px | KEEP | W8-a 已处理 | - |
| 71 | 23:8402 | `#hangar-modal .card-desc` | - | 10.5px | - | .04em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |
| 72 | 23:8415 | `#hangar-modal .badge, #hangar-modal .storage-badge` | - | 9.5px | var(--ui-mono) !important | .24em !important | font-size | label（keyword:badge） | 9.5px | KEEP | W8-a 已处理 | - |
| 73 | 23:8430 | `#hangar-modal .turntable-hint` | - | 9.5px | var(--ui-mono) !important | .22em !important | font-size | label（keyword:hint） | 9.5px | KEEP | W8-a 已处理 | - |
| 74 | 23:8440 | `#hangar-modal .turntable-meta-row` | - | 9.5px | var(--ui-mono) !important | .18em !important | font-size | label（keyword:meta） | 9.5px | KEEP | W8-a 已处理 | - |
| 75 | 23:8446 | `#hangar-modal .turntable-meta-row .label` | - | 9.5px | - | .24em !important | font-size | label（keyword:label+meta） | 9.5px | KEEP | W8-a 已处理 | - |
| 76 | 33:8984 | `.sf-descent-corridor-btn` | - | 9.5px | var(--ui-mono, ui-monospace, monospace) !important | 0.24em !important | font-size | label（mono-family） | 9.5px | KEEP | 已达标 | - |
| 77 | 33:9002 | `.sf-docking-banner` | - | 10px | var(--ui-mono, ui-monospace, monospace) !important | 0.18em !important | font-size | label（mono-family） | 9.5px | KEEP | 已达标 | - |
| 78 | 33:9015 | `.sf-dock-action-btn` | - | 9.5px | var(--ui-mono, ui-monospace, monospace) !important | 0.20em !important | font-size | label（mono-family） | 9.5px | KEEP | 已达标 | - |
| 79 | 34:35197 | `.sf-tac-btn` | - | 9.5px | ui-monospace, "SFMono-Regular", Consolas, monospace | 0.10em | font-size | label（mono-family） | 9.5px | KEEP | 已达标 | - |
| 80 | 34:35314 | `#sf-contract-hud .sc-kicker` | @media (max-width: 900px), (pointer: coarse) | 9.5px | - | - | font-size | label（keyword:kicker） | 9.5px | KEEP | W8-a 已处理 | - |
| 81 | 34:35318 | `#sf-contract-hud .sc-meta` | @media (max-width: 900px), (pointer: coarse) | 9.5px | - | - | font-size | label（keyword:meta） | 9.5px | KEEP | W8-a 已处理 | - |
| 82 | 36:36757 | `body #sf-hatch .sf-card-header .sf-card-serial` | - | 10px | - | 0.20em !important | font-size | label（mono-inherited:sf-card-serial） | 9.5px | KEEP | 已达标 | - |
| 83 | 36:36762 | `body #sf-hatch .sf-card-header .sf-card-tier-badge` | - | 10px | - | 0.14em !important | font-size | label（keyword:badge） | 9.5px | KEEP | 已达标 | - |
| 84 | 36:36773 | `body #sf-hatch .sf-hatch-card > .sf-card-coords` | - | 9.5px | - | 0.22em !important | font-size | label（keyword:coords） | 9.5px | KEEP | W8-a 已处理 | - |
| 85 | 36:36832 | `body #sf-hatch .sf-hatch-meta` | - | 10px | - | 0.14em !important | font-size | label（keyword:meta） | 9.5px | KEEP | 已达标 | - |
| 86 | 36:36837 | `body #sf-hatch .sf-card-specs` | - | 9.5px | - | 0.16em !important | font-size | label（keyword:spec） | 9.5px | KEEP | W8-a 已处理 | - |
| 87 | 36:36843 | `body #sf-hatch .sf-card-evolution` | - | 9.5px | - | - | font-size | label（mono-inherited:sf-card-evolution） | 9.5px | KEEP | 已达标 | - |
| 88 | 36:36881 | `body #sf-hatch .sf-card-actions .sf-card-act-btn` | - | 10.5px | - | 0.08em !important | font-size | label（mono-inherited:sf-card-act-btn） | 9.5px | KEEP | 已达标 | - |
| 89 | 36:37011 | `.flying #region-name` | @media (max-width: 900px), (pointer: coarse) | 10px | - | 0.12em !important | font-size | body（default-body） | 11px | RAISE | 待改 | - |

## 5. 风险清单：放大后极可能撑破布局的规则

静态启发式（不做浏览器测量）：line-height 小于目标字号、规则内固定 width、nowrap 且宽度增幅大、按钮 + nowrap、max-width/ellipsis 截断、固定高度、大字距。共 HIGH 3 条、MED 10 条。

### 5.1 HIGH（先量容器再改）

| style 块:行 | 选择器 | 当前 → 目标 | 放大 | 原因 |
|---|---|---|---:|---|
| 34:35366 | `#sf-inflight-extract-hud > div:last-child` | 7.5px → 11px | +47% | nowrap 单行 + 宽度增幅 47%，父行极易溢出 |
| 34:35291 | `.sf-app-status-pill` | 7.5px → 9.5px | +27% | nowrap 单行 + 宽度增幅 27%，父行极易溢出 |
| 34:35361 | `#sf-inflight-cargo-grid > div` | 9px → 11px | +22% | 规则内固定 width:16px，字号放大后盒子没有自适应余量 |

### 5.2 MED（改完必须截图核对）

| style 块:行 | 选择器 | 当前 → 目标 | 放大 | 原因 |
|---|---|---|---:|---|
| 34:35339 | `#sf-inflight-extract-hud` | 7.5px → 11px | +47% | 规则 max-width:176px 是宽度上限，放大后会更早触发换行、省略或裁切 |
| 1:4843 | `.english-title` | 9px → 11px | +22% | letter-spacing 0.35em，字距按字号倍增，实际宽度增幅大于字号增幅 |
| 34:35230 | `.sf-dock-count-tag` | 8px → 9.5px | +19% | 规则 min-width:13px 只是下限，内容仍会横向撑开；绝对定位小徽标固定 height:13px，放大 19% 后垂直/水平都接近上限 |
| 34:35328 | `#sf-contract-hud .sc-act-btn` | 8px → 9.5px | +19% | 按钮文字放大 19%，并排点击区可能被挤压 |
| 34:35399 | `.sf-tac-btn` | 8px → 9.5px | +19% | 按钮文字放大 19%，并排点击区可能被挤压 |
| 36:37184 | `.sf-dc-btn small` | 8px → 9.5px | +19% | 按钮文字放大 19%，并排点击区可能被挤压 |
| 1:4976 | `.orientation-btn` | 9.5px → 11px | +16% | 按钮文字放大 16%，并排点击区可能被挤压 |
| 1:5193 | `.sf-ota-desc` | 9.5px → 11px | +16% | nowrap 单行 + 宽度增幅 16%，需确认父容器余量；nowrap + overflow hidden/ellipsis：布局会被截住，但文字更容易被截断；规则 max-width:210px 是宽度上限，放大后会更早触发换行、省略或裁切 |
| 1:6046 | `.sf-sonar-capsule` | 10px → 11px | +10% | nowrap + overflow hidden/ellipsis：布局会被截住，但文字更容易被截断 |
| 23:8344 | `#hangar-modal .hangar-close-btn` | 9px → 9.5px | +6% | 按钮文字变宽：点击区或相邻控件可能被挤压；规则 min-width:40px 只是下限，内容仍会横向撑开 |

## 6. 方法与限制

- **只解析 style 块**：<style> 36 个；<script> 块 36 个在提取前整体屏蔽，JS 花括号/模板字符串不可能进入 CSS 规则。
- **font-size 与 font 简写**：5 条 <11px 来自 font: 简写；其余来自 font-size。
- **@keyframes 跳过**：38 个 at-rule 块被跳过，其中含 font-size 的 0 个，因为动画帧不是选择器、也不是静态字号。
- **嵌套 @media/@supports**：213 条规则带媒体/支持上下文；清单里已保留完整祖先链。
- **calc(var(--unit))**：14 条；分档按 --unit:1 的基准值计入，但大屏 --unit:2 时实际渲染翻倍，改动前要同时验 1 和 2。
- **级联/覆盖**：按“规则实例”统计，同名选择器出现 11 组重复；某条被后者覆盖时，改前需确认最终生效声明。
- **继承字体族**：本规则未声明 font-family/font 时，若同一末端 class/id 的规则声明 mono，则按继承 mono 归为 label；显式 font-family:inherit 不追（父级未知）。
- **未覆盖范围**：inline style="font-size:..." 25 处、脚本动态写入的 CSS、浏览器默认字号、font-size 的 %/em/var() 值（1 条 unresolved）不在清单内。
- **风险等级**是静态推断，不等于实测溢出；HIGH/MED 行改动后必须截图比对 14 个状态。

_生成命令：D:\software\miniconda\python.exe tools/audit_body_fonts.py --write-md_
