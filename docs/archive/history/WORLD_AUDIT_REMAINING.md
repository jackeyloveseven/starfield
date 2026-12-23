# W1 生态体检：剩余未达标清单（Build 213）

> 由 tools/audit_280_worlds.py 生成。70 组中 10 组仍未达标。

| 类型 | 奇观 | 未达标判据 | luma_mean | day_night | night_emissive |
|---|---|---|---|---|---|
| lava | dune_arrakis | luma_mean | 0.464 | 1.25 | 0.612 |
| city | skimming_water | night_emissive | 0.168 | 5.15 | 0.001 |
| ice | mothership_fleet | day_night | 0.394 | 2.12 | 0.347 |
| ice | dune_arrakis | luma_mean,day_night | 0.449 | 1.82 | 0.438 |
| ice | shattered_cataclysm | luma_mean | 0.463 | 1.31 | 0.593 |
| ice | super_storm | day_night | 0.387 | 2.15 | 0.340 |
| ice | dark_void | day_night | 0.340 | 2.14 | 0.324 |
| desert | dune_arrakis | day_night | 0.331 | 2.39 | 0.165 |
| desert | shattered_cataclysm | luma_mean | 0.445 | 1.27 | 0.581 |
| gas | shattered_cataclysm | luma_mean | 0.451 | 1.29 | 0.585 |

## 结论

这 10 组无法靠调色板解决：实测把 ice 类型的 night 色板压暗 60%、
把 skimming_water 的夜光抬高后，对应组的 day_night 与 night_emissive 数值完全没变。
说明它们的暗面亮度来自 PLANET_FRAG 里的大气 rim（atmoRim）、云层混合与 emissive 分支，
而不是 uCol 系列色板。要继续推进必须改 shader 光照逻辑（大气 rim 强度按类型分档、
云层暗面透射率），属于下一阶段工作。
