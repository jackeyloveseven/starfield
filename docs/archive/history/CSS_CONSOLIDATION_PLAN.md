# CSS 债务清算清单（战役 3 第 1 轮）

> 由 tools/audit_css.py 只读扫描生成，本轮未改动任何样式。

> 口径：「规则」= 一条 选择器{...}；「!important」= 属性值里带 !important 的声明数。

## 1. 总览

| 指标 | 值 |
|---|---|
| style 块数 | 36 |
| 规则总数 | 1216 |
| !important 声明总数 | 2007 |
| 定义在 >=2 个块里的选择器 | 143 |
| 「选择器+属性」被 !important 重复声明 | 136 |

## 2. 每个样式块（按 !important 数降序）

| id | 起始行 | 字符数 | 规则数 | !important |
|---|---|---|---|---|
| sf-ui-v211-holographic-master | 35794 | 16469 | 61 | 257 |
| (no-id) | 3766 | 59805 | 450 | 228 |
| sf-ui-veil | 6891 | 6499 | 36 | 174 |
| sf-ui-v200-aesthetics | 8330 | 9007 | 32 | 161 |
| sf-v200-gameplay-app-css | 34188 | 14302 | 64 | 149 |
| sf-ui-archive | 7168 | 6139 | 28 | 141 |
| sf-ui-hangar | 7678 | 6273 | 32 | 135 |
| sf-ui-codex | 7319 | 5578 | 29 | 123 |
| sf-ui-settings | 6742 | 4783 | 25 | 89 |
| sf-ui-card-bottom | 8158 | 4462 | 18 | 87 |
| sf-hatch-flat-css | 6192 | 12790 | 88 | 64 |
| sf-ui-system | 6608 | 4372 | 20 | 64 |
| sf-ui-veil2 | 7066 | 2609 | 20 | 62 |
| sf-ui-photo | 7582 | 2186 | 11 | 45 |
| sf-ui-hud | 7461 | 1894 | 12 | 43 |
| sf-ui-card-actions | 8069 | 2577 | 14 | 34 |
| sf-ui-v207-android-unified | 34627 | 3633 | 9 | 24 |
| sf-ui-controls | 7875 | 1141 | 5 | 23 |
| sf-ui-contract | 7564 | 676 | 8 | 15 |
| sf-ui-hull | 7539 | 607 | 4 | 14 |
| sf-ui-perf | 7859 | 468 | 1 | 12 |
| sf-ui-controls2 | 7915 | 535 | 3 | 12 |
| sf-ui-photo2 | 7651 | 858 | 3 | 11 |
| sf-hatch-stage-css | 6483 | 4898 | 36 | 10 |
| sf-ui-toast | 7524 | 380 | 1 | 10 |
| sf-reveal-css | 6082 | 1904 | 15 | 6 |
| sf-hatch-css | 5405 | 9573 | 49 | 5 |
| sf-hatch-list-css | 5754 | 8009 | 49 | 3 |
| sf-ui-gacha | 7999 | 2254 | 21 | 3 |
| v138-cockpit | 5404 | 72 | 1 | 2 |
| sf-ui-touchhide | 7848 | 354 | 1 | 1 |
| sf-touch-guard | 5399 | 233 | 2 | 0 |
| sf-cardcraft-css | 6129 | 3464 | 19 | 0 |
| sf-naming-css | 6169 | 1496 | 12 | 0 |
| sf-ui-motion | 7937 | 2444 | 35 | 0 |
| sf-ui-evolution | 8308 | 509 | 2 | 0 |

## 3. 跨块重复定义的选择器 Top 40

| 选择器 | 出现块数 | 涉及块 |
|---|---|---|
| from | 7 | (no-id), sf-hatch-list-css, sf-reveal-css, sf-hatch-flat-css, sf-ui-motion, sf-ui-card-actions |
| to | 7 | (no-id), sf-hatch-list-css, sf-reveal-css, sf-hatch-flat-css, sf-ui-motion, sf-ui-card-actions |
| 100% | 5 | (no-id), sf-hatch-css, sf-reveal-css, sf-hatch-flat-css, sf-ui-gacha |
| 50% | 5 | (no-id), sf-hatch-css, sf-hatch-list-css, sf-hatch-flat-css, sf-ui-card-actions |
| #sf-hatch | 4 | sf-hatch-css, sf-hatch-flat-css, sf-hatch-stage-css, sf-ui-v211-holographic-master |
| #sf-hatch .sf-card-act-btn | 4 | sf-hatch-flat-css, sf-hatch-stage-css, sf-ui-card-actions, sf-ui-card-bottom |
| 0% | 4 | (no-id), sf-reveal-css, sf-hatch-flat-css, sf-ui-gacha |
| :root | 4 | (no-id), sf-ui-system, sf-ui-v200-aesthetics, sf-ui-v207-android-unified |
| #camera-hud | 3 | (no-id), sf-ui-v200-aesthetics, sf-v200-gameplay-app-css |
| #comms-hud | 3 | (no-id), sf-ui-hud, sf-v200-gameplay-app-css |
| #sf-hatch .sf-card-act-btn.primary | 3 | sf-hatch-flat-css, sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-actions | 3 | sf-hatch-flat-css, sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-specs | 3 | sf-hatch-flat-css, sf-hatch-stage-css, sf-ui-v211-holographic-master |
| #sf-hatch .sf-hatch-close | 3 | sf-hatch-flat-css, sf-hatch-stage-css, sf-ui-card-bottom |
| #sf-hatch .sf-hatch-close:hover | 3 | sf-hatch-flat-css, sf-hatch-stage-css, sf-ui-card-bottom |
| #sf-hatch.on | 3 | sf-hatch-css, sf-hatch-flat-css, sf-ui-v211-holographic-master |
| #slingshot-toast | 3 | (no-id), sf-ui-toast, sf-ui-controls2 |
| .sf-hl-date | 3 | sf-hatch-list-css, sf-ui-veil, sf-ui-v211-holographic-master |
| 0%, 100% | 3 | (no-id), sf-hatch-css, sf-hatch-list-css |
| #begin | 2 | (no-id), sf-ui-system |
| #begin b | 2 | (no-id), sf-ui-system |
| #begin::after | 2 | (no-id), sf-ui-system |
| #begin:active | 2 | (no-id), sf-ui-system |
| #begin:hover | 2 | (no-id), sf-ui-system |
| #camera-hud #flight-stats | 2 | (no-id), sf-v200-gameplay-app-css |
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
| #sf-hatch #sf-shockwave.boom | 2 | sf-hatch-flat-css, sf-ui-gacha |
| #sf-hatch .sf-card-act-btn.primary::before | 2 | sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-act-btn:active | 2 | sf-ui-card-actions, sf-ui-card-bottom |

## 4. 真正互相覆盖的 !important「选择器+属性」Top 40

| 选择器 | 属性 | 次数 | 声明块 |
|---|---|---|---|
| #camera-hud | max-width | 4 | (no-id), sf-v200-gameplay-app-css |
| #comms-hud | top | 4 | (no-id), sf-v200-gameplay-app-css |
| #journey | bottom | 4 | (no-id), sf-v200-gameplay-app-css |
| #journey | width | 4 | (no-id), sf-v200-gameplay-app-css |
| #sf-hatch .sf-card-act-btn | font-size | 4 | sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-act-btn | letter-spacing | 4 | sf-ui-card-actions, sf-ui-card-bottom |
| #camera-hud | gap | 3 | (no-id), sf-v200-gameplay-app-css |
| #camera-hud | left | 3 | (no-id) |
| #camera-hud | top | 3 | (no-id) |
| #comms-hud | left | 3 | (no-id), sf-v200-gameplay-app-css |
| #comms-hud | padding | 3 | (no-id), sf-v200-gameplay-app-css |
| #comms-hud | transform | 3 | (no-id), sf-v200-gameplay-app-css |
| #comms-hud | width | 3 | (no-id), sf-v200-gameplay-app-css |
| #journey | left | 3 | (no-id) |
| #sf-hatch .sf-card-act-btn | background | 3 | sf-hatch-flat-css, sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-act-btn | border | 3 | sf-hatch-flat-css, sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-act-btn | border-radius | 3 | sf-hatch-flat-css, sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-act-btn | color | 3 | sf-hatch-flat-css, sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-act-btn.primary | color | 3 | sf-hatch-flat-css, sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-actions | transform | 3 | sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch .sf-card-actions | width | 3 | sf-ui-card-actions, sf-ui-card-bottom |
| #sf-hatch-list .sf-hl-close | margin-left | 3 | sf-ui-veil2 |
| #begin | margin | 2 | (no-id), sf-ui-system |
| #begin | min-width | 2 | (no-id), sf-ui-system |
| #begin | padding | 2 | (no-id), sf-ui-system |
| #camera-hud | -webkit-backdrop-filter | 2 | (no-id) |
| #camera-hud | backdrop-filter | 2 | (no-id) |
| #camera-hud | background | 2 | (no-id) |
| #camera-hud | border | 2 | (no-id) |
| #camera-hud | box-shadow | 2 | (no-id) |
| #camera-hud | padding | 2 | (no-id) |
| #camera-hud | pointer-events | 2 | (no-id) |
| #camera-hud #flight-stats | font-size | 2 | (no-id), sf-v200-gameplay-app-css |
| #camera-hud #flight-stats | line-height | 2 | (no-id), sf-v200-gameplay-app-css |
| #camera-hud #flight-stats | margin-top | 2 | (no-id), sf-v200-gameplay-app-css |
| #codex-modal .codex-grid | grid-template-columns | 2 | sf-ui-codex |
| #codex-modal .codex-tabs | gap | 2 | sf-ui-codex |
| #codex-modal .codex-titles h2 | font-size | 2 | sf-ui-codex |
| #codex-modal .codex-titles h2 | letter-spacing | 2 | sf-ui-codex |
| #comms-hud | right | 2 | (no-id), sf-v200-gameplay-app-css |

## 5. 分批重构建议（风险从低到高）

1. **先并「单选择器多 !important」**：同一 (选择器, 属性) 被 3 个以上块 !important 的，统一到一处定义，其余删除 —— 这批改动语义等价，最容易验证。
2. **再并「卡片动作区 / 卡面底部」两组补丁**：sf-ui-card-actions 与 sf-ui-card-bottom 合并，每次只动一块，改完立刻跑 guard_starfield.py --ci + verify_mobile_layout.py。
3. **最后动高特异性的 body #sf-hatch 系列**：那批选择器是战役 4 修矮屏卡片时加的，属于最后一道覆盖，必须最后收，否则中间态会全部失效。
4. **不允许一次性重排**：35 个带 id 的块里，任何一个块的顺序变化都会改变层叠结果，没有自动化截图对比之前不要动。

## 6. 高危块（战役 4 实测踩过的坑）

- 「sf-ui-v211-holographic-master」：卡片最终形态覆盖层，body #sf-hatch 系列特异性最高，删任何一条都会让矮屏适配（星球舞台 124→84px）失效。
- 「sf-ui-v207-android-unified」：移动端紧凑化层，.sf-tac-btn / .sc-act-btn 的热区修补就在这里；不要在 .sc-act-btn 规则里写 display !important（会盖掉 #sf-contract-*-btn 的 display:none，实测踩过）。
- 「sf-ui-touchhide」与「sf-ui-perf」：与 CI 的 .sf-touch-primary-row 契约相关，改之前先读 tools/verify_cores_and_ui.py。
