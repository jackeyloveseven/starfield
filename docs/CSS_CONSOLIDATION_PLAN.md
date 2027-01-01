# CSS 债务清算清单（战役 3 第 1 轮）

> 由 tools/audit_css.py 只读扫描生成，本轮未改动任何样式。

> 口径：「规则」= 一条 选择器{...}；「!important」= 属性值里带 !important 的声明数。

## 1. 总览

| 指标 | 值 |
|---|---|
| style 块数 | 37 |
| 规则总数 | 1478 |
| !important 声明总数 | 2850 |
| 定义在 >=2 个块里的选择器 | 114 |
| 「选择器+属性」被 !important 重复声明 | 206 |

## 2. 每个样式块（按 !important 数降序）

| id | 起始行 | 字符数 | 规则数 | !important |
|---|---|---|---|---|
| sf-ui-v211-holographic-master | 39782 | 74264 | 329 | 1097 |
| (no-id) | 4824 | 53770 | 440 | 215 |
| sf-ui-codex | 7995 | 9097 | 47 | 200 |
| sf-ui-veil | 7573 | 6507 | 36 | 174 |
| sf-ui-v200-aesthetics | 8985 | 9003 | 32 | 161 |
| sf-v200-gameplay-app-css | 37950 | 14302 | 64 | 149 |
| sf-ui-archive | 7844 | 6099 | 28 | 139 |
| sf-ui-hangar | 8393 | 6454 | 32 | 137 |
| sf-ui-settings | 7421 | 4944 | 25 | 91 |
| sf-ui-card-bottom | 8814 | 4421 | 18 | 86 |
| sf-ui-system | 7291 | 4229 | 20 | 64 |
| sf-ui-veil2 | 7748 | 2356 | 18 | 55 |
| sf-ui-photo | 8281 | 2331 | 13 | 48 |
| sf-ui-hud | 8162 | 1898 | 12 | 43 |
| sf-hatch-flat-css | 6954 | 9684 | 76 | 42 |
| sf-ui-v207-android-unified | 38389 | 3633 | 9 | 24 |
| sf-ui-controls | 8593 | 1141 | 5 | 23 |
| sf-ui-contract | 8263 | 676 | 8 | 15 |
| sf-ui-hull | 8238 | 607 | 4 | 14 |
| sf-ui-perf | 8577 | 468 | 1 | 12 |
| sf-ui-controls2 | 8633 | 535 | 3 | 12 |
| sf-ui-photo2 | 8354 | 1827 | 5 | 11 |
| sf-hatch-stage-css | 7181 | 4291 | 32 | 10 |
| sf-ui-toast | 8225 | 327 | 1 | 8 |
| sf-reveal-css | 6844 | 1904 | 15 | 6 |
| sf-hatch-css | 6333 | 8947 | 48 | 5 |
| sf-ui-gacha | 8717 | 2254 | 21 | 3 |
| sf-ui-card-actions | 8787 | 656 | 7 | 3 |
| v138-cockpit | 6332 | 72 | 1 | 2 |
| sf-ui-touchhide | 8566 | 354 | 1 | 1 |
| sf-touch-guard | 6327 | 233 | 2 | 0 |
| sf-hatch-list-css | 6664 | 3826 | 38 | 0 |
| sf-cardcraft-css | 6891 | 3465 | 19 | 0 |
| sf-naming-css | 6931 | 1496 | 12 | 0 |
| sf-ui-motion | 8655 | 2444 | 35 | 0 |
| sf-ui-evolution | 8963 | 509 | 2 | 0 |
| sf-surface-style | 36611 | 4474 | 19 | 0 |

## 3. 跨块重复定义的选择器 Top 40

| 选择器 | 出现块数 | 涉及块 |
|---|---|---|
| from | 8 | (no-id), sf-hatch-list-css, sf-reveal-css, sf-hatch-flat-css, sf-ui-motion, sf-ui-card-actions |
| to | 8 | (no-id), sf-hatch-list-css, sf-reveal-css, sf-hatch-flat-css, sf-ui-motion, sf-ui-card-actions |
| 100% | 6 | (no-id), sf-hatch-css, sf-reveal-css, sf-hatch-flat-css, sf-ui-gacha, sf-ui-v211-holographic-master |
| 0% | 5 | (no-id), sf-reveal-css, sf-hatch-flat-css, sf-ui-gacha, sf-ui-v211-holographic-master |
| 50% | 5 | (no-id), sf-hatch-css, sf-hatch-list-css, sf-hatch-flat-css, sf-ui-card-actions |
| :root | 4 | (no-id), sf-ui-system, sf-ui-v200-aesthetics, sf-ui-v207-android-unified |
| #camera-hud | 3 | (no-id), sf-ui-v200-aesthetics, sf-v200-gameplay-app-css |
| #comms-hud | 3 | (no-id), sf-ui-hud, sf-v200-gameplay-app-css |
| #sf-hatch | 3 | sf-hatch-css, sf-hatch-flat-css, sf-ui-v211-holographic-master |
| #sf-hatch .sf-card-act-btn | 3 | sf-hatch-flat-css, sf-hatch-stage-css, sf-ui-card-bottom |
| #slingshot-toast | 3 | (no-id), sf-ui-toast, sf-ui-controls2 |
| 0%, 100% | 3 | (no-id), sf-hatch-css, sf-hatch-list-css |
| #begin | 2 | (no-id), sf-ui-system |
| #begin::after | 2 | (no-id), sf-ui-system |
| #begin:hover | 2 | (no-id), sf-ui-system |
| #codex-modal | 2 | (no-id), sf-ui-codex |
| #codex-modal .codex-card | 2 | sf-ui-codex, sf-ui-motion |
| #comms-hud .comms-body | 2 | (no-id), sf-ui-hud |
| #comms-hud .comms-header | 2 | (no-id), sf-ui-hud |
| #hangar-modal .hangar-card | 2 | sf-ui-hangar, sf-ui-motion |
| #journey | 2 | (no-id), sf-v200-gameplay-app-css |
| #landscape | 2 | (no-id), sf-ui-v211-holographic-master |
| #masthead | 2 | (no-id), sf-ui-system |
| #orientation-toggle-btn | 2 | (no-id), sf-ui-controls2 |
| #route | 2 | (no-id), sf-v200-gameplay-app-css |
| #settings-drawer | 2 | (no-id), sf-ui-settings |
| #settings-drawer.open | 2 | (no-id), sf-ui-settings |
| #sf-contract-hud | 2 | sf-v200-gameplay-app-css, sf-ui-v211-holographic-master |
| #sf-hatch .sf-card-actions | 2 | sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-guide | 2 | sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-info | 2 | sf-hatch-flat-css, sf-ui-card-bottom |
| #sf-hatch .sf-card-specs | 2 | sf-hatch-flat-css, sf-hatch-stage-css |
| #sf-hatch .sf-hatch-card | 2 | sf-hatch-flat-css, sf-hatch-stage-css |
| #sf-hatch .sf-hatch-card.sf-in>.sf-card-header, #sf-hatch .s | 2 | sf-hatch-flat-css, sf-hatch-stage-css |
| #sf-hatch .sf-hatch-card>.sf-card-header, #sf-hatch .sf-hatc | 2 | sf-hatch-flat-css, sf-hatch-stage-css |
| #sf-hatch .sf-hatch-close | 2 | sf-hatch-flat-css, sf-ui-card-bottom |
| #sf-hatch .sf-hatch-close:hover | 2 | sf-hatch-flat-css, sf-ui-card-bottom |
| #sf-hatch .sf-hatch-hint | 2 | sf-hatch-flat-css, sf-hatch-stage-css |
| #sf-hatch .sf-hatch-meta | 2 | sf-hatch-flat-css, sf-hatch-stage-css |
| #sf-hatch .sf-hatch-name | 2 | sf-hatch-flat-css, sf-hatch-stage-css |

## 4. 真正互相覆盖的 !important「选择器+属性」Top 40

| 选择器 | 属性 | 次数 | 声明块 |
|---|---|---|---|
| body #comms-hud .comms-body | font-size | 8 | sf-ui-v211-holographic-master |
| body #comms-hud .comms-body | line-height | 8 | sf-ui-v211-holographic-master |
| body #toast | bottom | 6 | sf-ui-v211-holographic-master |
| body #toast | top | 6 | sf-ui-v211-holographic-master |
| body #comms-hud | top | 5 | sf-ui-v211-holographic-master |
| body #slingshot-toast | top | 5 | sf-ui-v211-holographic-master |
| body #comms-hud | padding | 4 | sf-ui-v211-holographic-master |
| #camera-hud | left | 3 | (no-id) |
| #camera-hud | max-width | 3 | (no-id), sf-v200-gameplay-app-css |
| #camera-hud | top | 3 | (no-id) |
| #comms-hud | top | 3 | (no-id), sf-v200-gameplay-app-css |
| #journey | bottom | 3 | (no-id), sf-v200-gameplay-app-css |
| #journey | left | 3 | (no-id) |
| #journey | width | 3 | (no-id), sf-v200-gameplay-app-css |
| #sf-hatch | gap | 3 | sf-ui-v211-holographic-master |
| #sf-hatch | padding | 3 | sf-ui-v211-holographic-master |
| .flying #journey | bottom | 3 | sf-ui-v211-holographic-master |
| .flying #journey | left | 3 | sf-ui-v211-holographic-master |
| .flying #journey | max-width | 3 | sf-ui-v211-holographic-master |
| body #comms-hud | border | 3 | sf-ui-v211-holographic-master |
| body #comms-hud | max-width | 3 | sf-ui-v211-holographic-master |
| body #comms-hud | width | 3 | sf-ui-v211-holographic-master |
| body #comms-hud .comms-body | -webkit-line-clamp | 3 | sf-ui-v211-holographic-master |
| body #comms-hud .comms-header | display | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-card-evolution | -webkit-box-orient | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-card-evolution | -webkit-line-clamp | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-card-evolution | display | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-card-evolution | font-size | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-card-evolution | line-height | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-card-evolution | overflow | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-card-specs | font-size | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card | max-height | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card | padding | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card .sf-hatch-back | bottom | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card .sf-hatch-back | padding | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card .sf-hatch-back | top | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card>.sf-card-orb-stage | height | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card>.sf-card-orb-stage | margin | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card>.sf-card-orb-stage | max-height | 3 | sf-ui-v211-holographic-master |
| body #sf-hatch .sf-hatch-card>.sf-card-orb-stage | min-height | 3 | sf-ui-v211-holographic-master |

## 5. 分批重构建议（风险从低到高）

1. **先并「单选择器多 !important」**：同一 (选择器, 属性) 被 3 个以上块 !important 的，统一到一处定义，其余删除 —— 这批改动语义等价，最容易验证。
2. **再并「卡片动作区 / 卡面底部」两组补丁**：sf-ui-card-actions 与 sf-ui-card-bottom 合并，每次只动一块，改完立刻跑 guard_starfield.py --ci + verify_mobile_layout.py。
3. **最后动高特异性的 body #sf-hatch 系列**：那批选择器是战役 4 修矮屏卡片时加的，属于最后一道覆盖，必须最后收，否则中间态会全部失效。
4. **不允许一次性重排**：35 个带 id 的块里，任何一个块的顺序变化都会改变层叠结果，没有自动化截图对比之前不要动。

## 6. 高危块（战役 4 实测踩过的坑）

- 「sf-ui-v211-holographic-master」：卡片最终形态覆盖层，body #sf-hatch 系列特异性最高，删任何一条都会让矮屏适配（星球舞台 124→84px）失效。
- 「sf-ui-v207-android-unified」：移动端紧凑化层，.sf-tac-btn / .sc-act-btn 的热区修补就在这里；不要在 .sc-act-btn 规则里写 display !important（会盖掉 #sf-contract-*-btn 的 display:none，实测踩过）。
- 「sf-ui-touchhide」与「sf-ui-perf」：与 CI 的 .sf-touch-primary-row 契约相关，改之前先读 tools/verify_cores_and_ui.py。
