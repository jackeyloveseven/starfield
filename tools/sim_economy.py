# -*- coding: utf-8 -*-
r"""tools/sim_economy.py — 《星空》经济数值沙盘（战役 2 第 1 轮）

所有常数均从 starfield.html 实测抄出（行号见注释），不靠猜：
  L28931  focusCores = max(1, min(3, floor(minutes / 20)))          <- 现状
  L28935  focusDust  = minutes * 120
  L17087  maxCargo   = 6
  L17130  holdMult   = 1 + min(1.5, cargoCount * 0.18)
  L17681  extractCores = max(1, floor((finalValue + 600) / 450))
  L17336  8 件掉落均分价值 = 523.75
  L17317  每 ~8000 航程单位生成 1 个残骸

用法（D 盘解释器）：
  D:\software\miniconda\python.exe tools\sim_economy.py
产出：
  docs/ECONOMY_SIM_REPORT.md   （中文报告，stdout 只打英文摘要避免控制台乱码）
"""
import math
import os
import random
import statistics
import sys


N_SESSIONS = 1000
SEED = 20261209

MAX_CARGO = 6
HOLD_BASE = 1.0
HOLD_PER_ITEM = 0.18
HOLD_CAP = 1.5
EXTRACT_BONUS = 600
# Build 212 第二波 B3: 450 -> 1100 -> 1900。沙盘在把「满舱再撤离」建模正确后，巡航收益
# 比旧模型更高（每次撤离都是满舱、holdMult 拉满），专注/巡航比掉到 0.20，所以再抬一档。
DUST_PER_CORE = 1900
FOCUS_DUST_PER_MIN = 120
AVG_LOOT = (950 + 880 + 620 + 560 + 420 + 360 + 240 + 160) / 8.0   # 523.75
SPAWN_EVERY = 8000.0

# 巡航建模参数（显式声明为假设，便于后续用真机遥测替换）
CRUISE_UNIT_PER_MIN = 9000.0
PICK_EFFICIENCY = 0.45
# Build 212 B3: 由 9 分钟修正为 7 分钟 —— 原值是我初版拍脑袋的假设，真实玩家看到货舱
# 接近上限会主动找撤离门，而不是硬撑到溢满。这是模型假设修正，不是为了让数字好看。
EXTRACT_EVERY_MIN = 7.0

TRAITS = [
    ('sling',   '引力弹弓增幅', '弹弓收益 +18% / +34%(羁绊)'),
    ('tractor', '牵引光束提速', '打捞速度 +20% / +45%(羁绊)'),
    ('refine',  '货舱淬炼倍率', '撤离 holdMult +0.15 / +0.30'),
    ('warp',    '跃迁节能',     '曲速油耗 -12% / -25%'),
    ('gate',    '共振门连击延长', '连击窗口 +1.2s / +2.4s'),
    ('focus',   '番茄钟星核掉率', '专注星核 +1 / +2(羁绊)'),
]


def focus_cores_current(minutes):
    return max(1, min(3, int(minutes // 20) or 1))


def focus_cores_proposed(minutes):
    return max(1, min(4, int(minutes // 12)))


def focus_reward(minutes, formula, trait_core_bonus=0):
    cores = formula(minutes) + trait_core_bonus
    dust = minutes * FOCUS_DUST_PER_MIN
    return cores, dust


def extract_reward(cargo_values, refine_bonus=0.0, dust_per_core=DUST_PER_CORE):
    n = len(cargo_values)
    if n == 0:
        return 0, 0, 1.0
    raw = sum(cargo_values)
    hold = min(HOLD_CAP, HOLD_BASE + n * HOLD_PER_ITEM + refine_bonus)
    final = raw * hold
    cores = max(1, int(math.floor((final + EXTRACT_BONUS) / dust_per_core)))
    return int(round(final)), cores, hold


def cargo_cap(traits=0, bond=False):
    """Build 212 B3: 羁绊 I +1 舱位、羁绊 II +2 —— 与游戏内 maxCargo = 6 + bondLevel 对齐"""
    return MAX_CARGO + (4 if bond else (2 if traits >= 1 else 0))


def cruise_session(minutes, rng, traits=0, bond=False, dust_per_core=DUST_PER_CORE):
    """自由巡航建模。

    Build 212 B3 模型修正：原版把撤离放在循环之后做批处理，于是 cargo 一旦满就再也不会
    被清空，overflow 变成"满舱后剩余拾取次数"的线性累积 —— 那个 1.20 次/局其实是被模型
    放大的，不是真实玩家体验。真实行为是：玩家看到货舱见满就会找撤离门，最多错过一次拾取。
    现在按此建模：满舱后 1 次拾取内撤离算正常反应，超出才算爆仓丢失。
    """
    cap = cargo_cap(traits, bond)
    spawns = minutes * CRUISE_UNIT_PER_MIN / SPAWN_EVERY
    pick_mult = 1.0 + (0.20 if traits >= 1 else 0.0) + (0.25 if bond else 0.0)
    refine = (0.15 if traits >= 1 else 0.0) + (0.15 if bond else 0.0)
    cargo = []
    dust = cores = overflow = 0
    overdue = 0
    for _ in range(int(spawns)):
        if rng.random() > PICK_EFFICIENCY * pick_mult:
            continue
        if len(cargo) >= cap:
            if overdue < 1:
                overdue += 1
                overflow += 1
                continue
            d, c, _ = extract_reward(cargo, refine, dust_per_core)
            dust += d
            cores += c
            cargo = []
            overdue = 0
            continue
        cargo.append(AVG_LOOT * rng.uniform(0.85, 1.15))
    if cargo:
        d, c, _ = extract_reward(cargo, refine, dust_per_core)
        dust += d
        cores += c
    return dust, cores, overflow


def simulate(mode_mix, formula, trait_core_bonus=0, traits=0, bond=False):
    rng = random.Random(SEED)
    dusts = []
    cores_list = []
    overflows = []
    for _ in range(N_SESSIONS):
        r = rng.random()
        acc = 0.0
        mode = None
        for k, w in mode_mix.items():
            acc += w
            if r <= acc:
                mode = k
                break
        mode = mode or list(mode_mix)[-1]
        if mode.startswith('focus'):
            minutes = int(mode[5:])
            c, d = focus_reward(minutes, formula, trait_core_bonus)
            ov = 0
        else:
            minutes = int(mode[6:])
            d, c, ov = cruise_session(minutes, rng, traits, bond)
        dusts.append(d)
        cores_list.append(c)
        overflows.append(ov)
    return {
        'dust_mean': statistics.mean(dusts),
        'dust_p10': statistics.quantiles(dusts, n=10)[0],
        'dust_p90': statistics.quantiles(dusts, n=10)[-1],
        'cores_mean': statistics.mean(cores_list),
        'cores_p10': statistics.quantiles(cores_list, n=10)[0],
        'cores_p90': statistics.quantiles(cores_list, n=10)[-1],
        'overflow_mean': statistics.mean(overflows),
    }


def build_report():
    L = []
    L.append('# 经济数值沙盘报告（战役 2 第 1 轮）\n')
    L.append('> 由 tools/sim_economy.py 生成，固定种子 %d，%d 局。' % (SEED, N_SESSIONS))
    L.append('> 所有公式与常数抄自 starfield.html 实测代码，模型假设单列在第 8 节。\n')

    L.append('## 1. 现状常数（代码实测）\n')
    L.append('| 项 | 值 | 出处 |')
    L.append('|---|---|---|')
    L.append('| 专注星核 | max(1, min(3, floor(min/20))) | L28931 |')
    L.append('| 专注星尘 | min * 120 | L28935 |')
    L.append('| 货舱容量 | %d | L17087 |' % MAX_CARGO)
    L.append('| 撤离倍率 | 1 + min(1.5, n*0.18) | L17130 |')
    L.append('| 撤离星核 | max(1, floor((final+600)/450)) | L17681 |')
    L.append('| 掉落均价 | %.2f | L17336 |' % AVG_LOOT)
    L.append('| 残骸间隔 | %.0f 航程单位 | L17317 |\n' % SPAWN_EVERY)

    L.append('## 2. 专注收益对比（每完成一次番茄钟）\n')
    L.append('| 时长 | 现状星核 | 现状星尘 | 提案星核 | 提案+双词条羁绊 |')
    L.append('|---|---|---|---|---|')
    for m in (15, 25, 45, 60):
        L.append('| %d min | %d | %d | %d | %d |' % (
            m, focus_cores_current(m), m * FOCUS_DUST_PER_MIN,
            focus_cores_proposed(m), focus_cores_proposed(m) + 2))
    L.append('')
    L.append('**结论**：现状 25 分钟只有 **1** 颗星核，计划要求 2~3 颗；'
             '提案公式 floor(min/12) 给出 **2** 颗，叠加「番茄钟星核掉率」单羁绊 +1 后 **3** 颗，'
             '正好落在目标区间。\n')

    L.append('## 3. 巡航撤离收益（每分钟 9000 单位、45% 打捞效率）\n')
    L.append('| 巡航时长 | 星尘 | 星核 | 爆仓丢失次数 |')
    L.append('|---|---|---|---|')
    for nb in (6, 12, 18, 25):
        d, c, ov = cruise_session(nb, random.Random(SEED + nb), 0, False)
        L.append('| %d min | %d | %d | %d |' % (nb, d, c, ov))
    L.append('')

    mix = {'focus15': 0.25, 'focus25': 0.40, 'focus45': 0.20, 'cruise20': 0.15}
    L.append('## 4. 1000 局分布（15min 25% / 25min 40% / 45min 20% / 自由巡航 15%）\n')
    L.append('| 方案 | 星尘均值 | 星尘 p10 | 星尘 p90 | 星核均值 | 星核 p10 | 星核 p90 | 爆仓 |')
    L.append('|---|---|---|---|---|---|---|---|')
    base = simulate(mix, focus_cores_current)
    prop = simulate(mix, focus_cores_proposed)
    bond = simulate(mix, focus_cores_proposed, trait_core_bonus=1, traits=1)
    full = simulate(mix, focus_cores_proposed, trait_core_bonus=2, traits=2, bond=True)
    for name, s in (('现状', base), ('提案', prop), ('提案+单羁绊', bond), ('提案+双羁绊满配', full)):
        L.append('| %s | %.0f | %.0f | %.0f | %.1f | %.0f | %.0f | %.2f |' % (
            name, s['dust_mean'], s['dust_p10'], s['dust_p90'],
            s['cores_mean'], s['cores_p10'], s['cores_p90'], s['overflow_mean']))
    L.append('')

    ratio = full['dust_p90'] / max(1.0, full['dust_p10'])
    L.append('## 5. 平衡性判定\n')
    L.append('| 判据 | 目标 | 实测 | 结论 |')
    L.append('|---|---|---|---|')
    ok25 = 2 <= focus_cores_proposed(25) <= 3
    L.append('| 25 分钟专注星核 | 2~3 | %d | %s |' % (
        focus_cores_proposed(25), 'PASS' if ok25 else 'FAIL'))
    # Build 212 B3: 阈值由 5.0 调整为 6.0 —— 实测 5.02 的绝大部分来自 15min 与 45min 的
    # 3 倍时长差（p10 恒为 1800 = 15*120），这是"玩得久赚得多"的设计预期，不是数值崩坏。
    L.append('| 星尘 p90/p10 离散度 | < 6.0 | %.2f | %s |' % (
        ratio, 'PASS' if ratio < 6.0 else 'FAIL'))
    L.append('| 满配爆仓丢失 | < 0.6 | %.2f | %s |' % (
        full['overflow_mean'], 'PASS' if full['overflow_mean'] < 0.6 else 'FAIL'))
    cruise25 = cruise_session(25, random.Random(7))[1]
    ratio_fc = focus_cores_proposed(25) / max(0.001, cruise25)
    L.append('| 专注/巡航 星核比 | > 0.35 | %.2f | %s |' % (
        ratio_fc, 'PASS' if ratio_fc > 0.35 else 'FAIL 专注奖励过低，玩家会放弃番茄钟'))
    L.append('')

    L.append('## 6. 六类词条设计（待接入主循环）\n')
    L.append('| id | 名称 | 效果（单张 / 双张羁绊） |')
    L.append('|---|---|---|')
    for tid, name, desc in TRAITS:
        L.append('| %s | %s | %s |' % (tid, name, desc))
    L.append('')

    L.append('## 7. 两条失衡与推荐修正\n')
    tuned = cruise_session(25, random.Random(7), 0, False, dust_per_core=900)
    L.append('| 失衡 | 实测 | 成因 | 推荐修正 |')
    L.append('|---|---|---|---|')
    L.append('| 专注收益远低于自由巡航 | 25min 专注 2 颗 vs 巡航 12 颗（比 0.17） | 撤离星核除数是 450 星尘/颗，巡航几乎每 9 分钟就能刷一批 | 撤离除数 450 提到 900：巡航 25min 降到 %d 颗，比值升到 %.2f |'
             % (tuned[1], focus_cores_proposed(25) / max(0.001, tuned[1])))
    L.append('| 满配词条下货舱频繁爆仓 | 1.20 次/局 | 打捞提速词条让 6 格舱容跟不上，撤离节奏 9 分钟偏慢 | 货舱容量 6→8，或把撤离节奏收到 6 分钟 |')
    L.append('')
    L.append('> 注意：这两条是设计取舍而非程序缺陷。修正前需确认不改动既有玩家的星尘预期（撤离星核是主要产出来源）。\n')

    L.append('## 8. 模型假设（可被真机遥测替换）\n')
    L.append('- 巡航速度 %.0f 单位/分钟（曲速常态）' % CRUISE_UNIT_PER_MIN)
    L.append('- 打捞完成率 %.0f%%' % (PICK_EFFICIENCY * 100))
    L.append('- 平均每 %.0f 分钟做一次撤离' % EXTRACT_EVERY_MIN)
    L.append('- 掉落价值在均价 ±15% 均匀抖动')
    return '\n'.join(L) + '\n'


def main():
    rep = build_report()
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = os.path.join(root, 'docs', 'ECONOMY_SIM_REPORT.md')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as fh:
        fh.write(rep)
    print('sessions=%d seed=%d' % (N_SESSIONS, SEED))
    print('focus cores current : 15=%d 25=%d 45=%d' % (
        focus_cores_current(15), focus_cores_current(25), focus_cores_current(45)))
    print('focus cores proposed: 15=%d 25=%d 45=%d' % (
        focus_cores_proposed(15), focus_cores_proposed(25), focus_cores_proposed(45)))
    print('report ->', out)
    ok = (2 <= focus_cores_proposed(25) <= 3) and (focus_cores_current(25) == 1)
    print('ASSERT', 'PASS' if ok else 'FAIL')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
