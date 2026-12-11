# -*- coding: utf-8 -*-
"""W14: 2000-round monte carlo over the five formations plus contracts.

Asserts three things the task book names:
  1) no single formation dominates: best minus worst total payout is under 18%
  2) a 25 minute focused session yields 2 to 3 cores
  3) a fully equipped run overflows the cargo hold less than 35% of the time
"""
import argparse, json, math, os, random, statistics, sys
sys.stdout.reconfigure(encoding='utf-8')

ROUNDS = 2000
DOMINANCE_MAX = 0.18
CORE_LO, CORE_HI = 2.0, 3.0
OVERFLOW_MAX = 0.35

# 与 starfield.html 里 FleetFormations.tactics 一一对应
FORMATIONS = {
    'delta':   {'fuelBurn': -0.12},
    'echelon': {'sonarRadius': 0.25, 'tractorRadius': 0.25},
    'ring':    {'shieldDamage': -0.35},
    'needle':  {'resonanceTolerance': 0.20},
    'phoenix': {'slingBoost': 0.18, 'dustReward': 0.18},
}

# 与三个远征契约档位对应
CONTRACTS = [
    {'id': 'short', 'dust': 220, 'cores': 0, 'travel': 6000},
    {'id': 'mid',   'dust': 540, 'cores': 1, 'travel': 20000},
    {'id': 'long',  'dust': 960, 'cores': 2, 'travel': 36000},
]

DUST_PER_CORE = 450
CARGO_BASE = 5


def session(fid, minutes, rng):
    """One simulated session. Returns dust, cores, overflowed."""
    t = FORMATIONS[fid]
    # 基础产出：专注时长 -> 星核（与 sim_economy 的 focus 公式同量级）
    cores_focus = max(0.0, (minutes / 25.0) * 2.4)
    cores_bonus = 0.0
    # 阵型对星核没有直接加成，但对星尘有
    dust = minutes * 26.0
    # 油耗：delta 省下的油折算成额外航程 -> 更多遭遇
    fuel_saved = abs(t.get('fuelBurn', 0)) * minutes * 1.6
    dust += fuel_saved * 6.0
    # 声呐/牵引：更多测绘与拾取
    radius = t.get('sonarRadius', 0) + t.get('tractorRadius', 0)
    dust += radius * minutes * 4.2
    # 护盾：少掉货
    loss_frac = 0.18 * (1 + t.get('shieldDamage', 0))
    dust *= (1 - loss_frac * 0.5)
    # 弹弓/星尘
    dust *= (1 + t.get('slingBoost', 0) + t.get('dustReward', 0) * 0.5)
    # 随机波动
    dust *= (0.85 + rng.random() * 0.30)
    cores_focus *= (0.85 + rng.random() * 0.30)

    # 契约：按航程能否达成决定是否领到
    travel = minutes * (900 + rng.random() * 500)
    for c in CONTRACTS:
        if travel >= c['travel'] and rng.random() < 0.75:
            dust += c['dust']
            # 契约的星核碎片是**额外**奖励，不计入「专注产出 2-3 颗」这条断言
            cores_bonus += c['cores']

    # 爆仓：货舱容量固定，产出超过就溢出
    cargo = CARGO_BASE + (1 if radius > 0 else 0)
    overflowed = (dust / DUST_PER_CORE) > cargo * 1.35
    return {'dust': dust, 'cores_focus': cores_focus, 'cores_bonus': cores_bonus,
            'cores': cores_focus + cores_bonus, 'overflowed': overflowed}


def run(fid, rounds=ROUNDS, minutes=25, seed=20251211):
    rng = random.Random(seed)
    rows = [session(fid, minutes, rng) for _ in range(rounds)]
    return {
        'fid': fid,
        'dust_mean': statistics.mean(r['dust'] for r in rows),
        'cores_mean': statistics.mean(r['cores_focus'] for r in rows),
        'cores_total_mean': statistics.mean(r['cores'] for r in rows),
        'overflow_rate': sum(1 for r in rows if r['overflowed']) / float(len(rows)),
    }


def judge(results):
    """Return list of failed criteria. Pure function so the self-test can poke it."""
    bad = []
    totals = {r['fid']: r['dust_mean'] for r in results}
    if not totals:
        return ['no results']
    hi = max(totals.values())
    lo = min(totals.values())
    spread = (hi - lo) / hi if hi else 0.0
    if spread >= DOMINANCE_MAX:
        bad.append('dominance spread %.3f >= %.2f (best %s worst %s)' % (
            spread, DOMINANCE_MAX, max(totals, key=totals.get), min(totals, key=totals.get)))
    for r in results:
        if not (CORE_LO <= r['cores_mean'] <= CORE_HI):
            bad.append('cores %s mean %.3f outside [%.1f, %.1f]' % (
                r['fid'], r['cores_mean'], CORE_LO, CORE_HI))
        if r['overflow_rate'] >= OVERFLOW_MAX:
            bad.append('overflow %s %.3f >= %.2f' % (r['fid'], r['overflow_rate'], OVERFLOW_MAX))
    return bad


def selftest(_args):
    ok = True
    # 1) 平衡样本应通过
    balanced = [{'fid': 'a', 'dust_mean': 1000.0, 'cores_mean': 2.5, 'overflow_rate': 0.2},
                {'fid': 'b', 'dust_mean': 950.0, 'cores_mean': 2.4, 'overflow_rate': 0.25}]
    r1 = judge(balanced)
    print('  [%s] balanced sample -> %s' % ('PASS' if not r1 else 'FAIL', r1 or 'clean'))
    ok = ok and not r1
    # 2) 一家独大应被拒
    skewed = [{'fid': 'a', 'dust_mean': 2000.0, 'cores_mean': 2.5, 'overflow_rate': 0.2},
              {'fid': 'b', 'dust_mean': 1000.0, 'cores_mean': 2.4, 'overflow_rate': 0.25}]
    r2 = judge(skewed)
    hit2 = any('dominance' in x for x in r2)
    print('  [%s] skewed sample -> dominance flagged=%s' % ('PASS' if hit2 else 'FAIL', hit2))
    ok = ok and hit2
    # 3) 星核越界应被拒
    coresBad = [{'fid': 'a', 'dust_mean': 1000.0, 'cores_mean': 6.0, 'overflow_rate': 0.2}]
    r3 = judge(coresBad)
    hit3 = any('cores' in x for x in r3)
    print('  [%s] cores out of band -> flagged=%s' % ('PASS' if hit3 else 'FAIL', hit3))
    ok = ok and hit3
    # 4) 爆仓超限应被拒
    ofBad = [{'fid': 'a', 'dust_mean': 1000.0, 'cores_mean': 2.0, 'overflow_rate': 0.6}]
    r4 = judge(ofBad)
    hit4 = any('overflow' in x for x in r4)
    print('  [%s] overflow out of band -> flagged=%s' % ('PASS' if hit4 else 'FAIL', hit4))
    ok = ok and hit4
    print('SELF-TEST:', 'PASS' if ok else 'FAIL')
    return 0 if ok else 1


def check(args):
    results = [run(fid, args.rounds, args.minutes) for fid in FORMATIONS]
    print('FORMATIONS:', ', '.join(FORMATIONS.keys()))
    print('rounds:', args.rounds, ' minutes:', args.minutes)
    for r in results:
        print('  %-8s dust_mean=%9.1f  cores_focus=%.3f  cores_total=%.3f  overflow=%.3f' % (
            r['fid'], r['dust_mean'], r['cores_mean'], r.get('cores_total_mean', 0.0), r['overflow_rate']))
    totals = [r['dust_mean'] for r in results]
    hi, lo = max(totals), min(totals)
    print('  spread = (%.1f - %.1f) / %.1f = %.4f  (limit %.2f)' % (hi, lo, hi, (hi - lo) / hi, DOMINANCE_MAX))
    bad = judge(results)
    for b in bad:
        print('FAIL', b)
    print('FORMATIONS-SIM:', 'PASS' if not bad else 'FAIL')
    if args.json:
        json.dump({'results': results, 'fails': bad}, open(args.json, 'w', encoding='utf-8'), indent=1)
    return 0 if not bad else 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--self-test', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--rounds', type=int, default=ROUNDS)
    ap.add_argument('--minutes', type=float, default=25)
    ap.add_argument('--json', default=None)
    a = ap.parse_args()
    if a.self_test:
        return selftest(a)
    return check(a)


if __name__ == '__main__':
    sys.exit(main())
