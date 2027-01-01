# docs/ 文档索引

## 活跃核心文档（Active）

- [**VISION_AND_GAME_DESIGN.md**](VISION_AND_GAME_DESIGN.md) — Starfield 愿景与游戏设计圣经（7 大原点愿景、「先看见再挣到」专注孵化闭环、6 类词条与经济公式、73 篇手记文案规范与未合入设计蓝图）
- [**ARCHITECTURE_AND_HANDOFF.md**](ARCHITECTURE_AND_HANDOFF.md) — Starfield 架构与交接总纲（渲染管线、子系统边界、Build 185–239 踩坑铁律与四轨演进蓝图，**新接手必读**）
- [**../AGENTS.md**](../AGENTS.md) — AI 协作者速查手册（仓库地图、`.agents/skills/` 10 项专业技能路由、构建/6 门禁校验命令与硬性不变量）
- [**../README.md**](../README.md) — 项目对外主页与使用指南
- [**../CHANGELOG.md**](../CHANGELOG.md) — 版本更新日志（含 v3.0.0.x 与 Build 146–238 历史版本索引）

## 工具脚本绑定的基线产物（请保持在 `docs/` 根目录）

以下文件由 `tools/` 下的自动化脚本直接读写，**勿移动路径**：

- [COPY_THRESHOLD_AUDIT.md](COPY_THRESHOLD_AUDIT.md) — 文案字数阈值审计报告（`tools/audit_copy.py`）
- [COPY_OVER_LIMIT.md](COPY_OVER_LIMIT.md) — 超限文案待改写清单（`tools/audit_copy.py`）
- [visual_baseline.json](visual_baseline.json) — 视觉回归基线数据
- [CSS_CONSOLIDATION_PLAN.md](CSS_CONSOLIDATION_PLAN.md) — CSS 债务清单（`tools/audit_css.py`：块/规则/!important/跨块重复选择器统计）
- [assets/](assets/) — `README.md` 与宣传图鉴引用的静态图片资源
