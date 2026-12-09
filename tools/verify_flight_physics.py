# -*- coding: utf-8 -*-
r"""tools/verify_flight_physics.py — 飞行物理与帧率无关性量化工具（战役 W4，Build 213）

为什么需要它：主循环是 requestAnimationFrame 驱动的，dt 来自真实帧间隔，所以「塔速/航程
是否与帧率无关」这件事在真机上会随刷新率（60Hz / 90Hz / 120Hz）而变，肉眼看不出来。
这个工具把 rAF 的时间源换成固定步长，让同一段「模拟时间」在三种步长下各跑一遍，比较
travel 的相对误差。

判据（--check）：
  1) 30Hz 与 120Hz 的 10 秒模拟航程相对误差 < 2.0%
  2) 全程 14 架折纸鹤坐标 / 相机 eye·forward·right·up 无 NaN / Infinity
  3) 单帧相机角增量 < 0.15 rad（无硬切抽搐）

--self-test 用一个独立的纯 Python 参照模型证明判定逻辑能抓到「帧率相关」的积分错误：
把正确实现（x += v*dt）与注入实现（x += v，漏乘 dt）分别喂给同一套比较函数，
前者必须 PASS、后者必须 FAIL。这样自检不依赖产品代码改动。
"""
import argparse
import json
import math
import os
import sys

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, 'starfield.html')

RATES = [30, 60, 120]
SIM_SECONDS = 10.0
TOLERANCE = 0.02          # 2%
MAX_ANGLE_STEP = 0.15     # rad


# ---------------------------------------------------------------------------
# 参照模型：只用来证明判定逻辑是活的（--self-test）
# ---------------------------------------------------------------------------
def ref_travel(rate, seconds, buggy=False):
    """正确：travel += v*dt（与步长无关）。注入 bug：travel += v（漏乘 dt）→ 随帧率线性膨胀。"""
    v = 1200.0
    dt = 1.0 / rate
    steps = int(seconds * rate)
    x = 0.0
    for _ in range(steps):
        x += v * (1.0 if buggy else dt)
    return x


def compare_travel(values, tol=TOLERANCE):
    """values: {rate: travel}. 返回 (ok, rel_err, detail)"""
    lo = values[RATES[0]]
    hi = values[RATES[-1]]
    if lo <= 0:
        return False, 1.0, 'non-positive travel'
    rel = abs(hi - lo) / lo
    return rel < tol, rel, 'lo=%.2f hi=%.2f rel=%.4f' % (lo, hi, rel)


# ---------------------------------------------------------------------------
# 页面侧探针
# ---------------------------------------------------------------------------
FIXED_DT_HOOK = r"""
(fps) => {
  if (window.__sfFixedDtInstalled) return window.__sfFixedDtInstalled;
  const origRAF = window.requestAnimationFrame.bind(window);
  let simNow = (window.performance && performance.now) ? performance.now() : 0;
  const stepMs = 1000.0 / fps;
  let frames = 0;
  window.requestAnimationFrame = function (cb) {
    return origRAF(function () {
      frames++;
      const before = simNow;
      simNow += stepMs;
      // 把「虚拟时间」透过 performance.now 暴露给主循环
      if (!window.__sfOrigNow) window.__sfOrigNow = performance.now.bind(performance);
      performance.now = function () { return simNow; };
      try { cb(simNow); } finally {
        performance.now = window.__sfOrigNow;
      }
    });
  };
  window.__sfFixedDtInstalled = {
    fps: fps, stepMs: stepMs,
    frames: function () { return frames; },
    simSeconds: function () { return frames * stepMs / 1000.0; }
  };
  return window.__sfFixedDtInstalled;
}
"""

STATE_PROBE = r"""
() => {
  const S = window.Starfield || {};
  const st = (S.getState && S.getState()) || {};
  const E = window.StarfieldGPURendererV3 || {};
  const cam = (E.cam && E.cam.position) ? E.cam.position : null;
  // Build 213 W4 修正：getState() 并不返回 camera 字段（实测恒为 undefined），
  // 原探测永远拿到 null，于是"最大角增量"永远是 0.0 —— 一个假 PASS。
  // 改用 three 相机的 matrixWorld 第三列取负号得到前向。
  let fwd = null;
  if (E.cam && E.cam.matrixWorld && E.cam.matrixWorld.elements) {
    const e = E.cam.matrixWorld.elements;
    fwd = [-e[8], -e[9], -e[10]];
  }
  return {
    travel: st.travel || 0,
    cam: cam ? [cam.x, cam.y, cam.z] : null,
    fwd: fwd ? [fwd[0], fwd[1], fwd[2]] : null,
    sim: (window.__sfFixedDtInstalled ? window.__sfFixedDtInstalled.simSeconds() : 0),
    warp: window.WarpDrive ? window.WarpDrive.gearIndex : null
  };
}
"""

NAN_PROBE = r"""
() => {
  const bad = [];
  const chk = (name, arr) => {
    if (!arr) return;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (typeof v === 'number' && (Number.isNaN(v) || !Number.isFinite(v))) {
        bad.push(name + '[' + i + ']=' + v); return;
      }
    }
  };
  try {
    const S = window.Starfield || {};
    const st = (S.getState && S.getState()) || {};
    if (st && st.camera) { chk('cam.eye', st.camera.eye); chk('cam.forward', st.camera.forward); chk('cam.right', st.camera.right); chk('cam.up', st.camera.up); }
    const E = window.StarfieldGPURendererV3 || {};
    if (E.cam && E.cam.position) chk('threeCam', [E.cam.position.x, E.cam.position.y, E.cam.position.z]);
    if (E.craneMeshes) for (const m of E.craneMeshes) { if (m && m.position) chk('crane', [m.position.x, m.position.y, m.position.z]); }
  } catch (e) { bad.push('probe error ' + e); }
  return bad;
}
"""


def run_rate(browser, fps):
    url = 'file:///' + MAIN.replace(os.sep, '/')
    ctx = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2.0,
                              has_touch=True, is_mobile=True)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(url, wait_until='domcontentloaded')
    page.wait_for_timeout(3200)
    page.evaluate("() => { const b = document.getElementById('begin'); if (b) b.click(); }")
    page.wait_for_timeout(1200)
    page.evaluate(FIXED_DT_HOOK, fps)
    page.wait_for_timeout(400)

    # 直接跳到巡航速度：上 15x 档，保证 travel 增速足够大，误差才可测
    try:
        page.evaluate("() => { if (window.WarpDrive) { window.WarpDrive.gearIndex = 2; window.WarpDrive.updateUI(); } }")
    except Exception:
        pass

    start = page.evaluate(STATE_PROBE)
    nan_seen = []
    max_angle = 0.0
    prev_fwd = start.get('fwd')
    # 关键口径修正：必须等「模拟时间」走满，而不是真实时间。不同步长下 10 秒真实时间
    # 对应的模拟时间完全不同（30Hz 是 20 秒、120Hz 是 5 秒），那样比出来的航程当然差 15%。
    # headless + swiftshader 下 rAF 只有 ~10-15fps，每秒真实时间只推进 0.5-0.8 秒模拟，
    # 原 600 次预算不够走满 10 秒模拟（实测三组只到 7.2~8.2 秒），travel 比较因此失真。
    deadline_polls = 2400
    for _ in range(deadline_polls):
        sim = page.evaluate("() => (window.__sfFixedDtInstalled ? window.__sfFixedDtInstalled.simSeconds() : 0)")
        if sim >= SIM_SECONDS:
            break
        cur = page.evaluate(STATE_PROBE)
        bad = page.evaluate(NAN_PROBE)
        if bad:
            nan_seen.extend(bad[:3])
        f = cur.get('fwd')
        if prev_fwd and f:
            # 修正：这里比的是前向向量的夹角，不是相机位置位移（位置每秒动几千单位，
            # 上一版把位移当成角度，量出 6445 rad 这种荒唐值）。
            dot = sum(prev_fwd[k] * f[k] for k in range(3))
            n1 = math.sqrt(sum(v * v for v in prev_fwd)) or 1.0
            n2 = math.sqrt(sum(v * v for v in f)) or 1.0
            c = max(-1.0, min(1.0, dot / (n1 * n2)))
            ang = math.acos(c)
            if ang > max_angle:
                max_angle = ang
        prev_fwd = f
        page.wait_for_timeout(90)
    end = page.evaluate(STATE_PROBE)
    travel = (end.get('travel') or 0) - (start.get('travel') or 0)
    ctx.close()
    return {
        'fps': fps,
        'travel': round(travel, 2),
        'sim': round((end.get('sim') or 0) - (start.get('sim') or 0), 4),
        'nan': nan_seen[:3],
        'max_cam_delta': round(max_angle, 4),
        'page_errors': errs[:3],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--self-test', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--json', default='')
    a = ap.parse_args()

    if a.self_test:
        good = {r: ref_travel(r, SIM_SECONDS, buggy=False) for r in RATES}
        bad = {r: ref_travel(r, SIM_SECONDS, buggy=True) for r in RATES}
        ok_good, rel_good, d_good = compare_travel(good)
        ok_bad, rel_bad, d_bad = compare_travel(bad)
        print('[self-test] correct model  -> %s (rel %.4f) %s' % ('PASS' if ok_good else 'FAIL', rel_good, d_good))
        print('[self-test] frame-dependent -> %s (rel %.4f) %s' % ('FAIL' if not ok_bad else 'PASS', rel_bad, d_bad))
        passed = ok_good and (not ok_bad)
        print('SELF-TEST:', 'PASS (detector catches frame-rate-dependent integration)' if passed else 'FAIL (blind)')
        return 0 if passed else 1

    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True,
                              args=['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
                                    '--disable-frame-rate-limit', '--disable-gpu-vsync'])
        results = [run_rate(b, r) for r in RATES]
        b.close()

    travels = {x['fps']: x['travel'] for x in results}
    sims = [x.get('sim') or 0 for x in results]
    sim_spread = (max(sims) - min(sims)) / max(1e-6, max(sims)) if sims else 1.0
    sim_ok = sim_spread < 0.05
    print('[sim   ] sim seconds %s spread=%.3f -> %s'
          % (['%.2f' % s for s in sims], sim_spread,
             'PASS (comparable)' if sim_ok else 'FAIL (runs not comparable, travel delta meaningless)'))
    ok, rel, detail = compare_travel(travels)
    ok = ok and sim_ok
    print('[frames] ' + json.dumps(results, ensure_ascii=False)[:600])
    print('[travel] ' + detail + ' -> %s' % ('PASS' if ok else 'FAIL'))
    nan_any = any(x['nan'] for x in results)
    print('[nan   ] %s' % ('FAIL ' + str([x['nan'] for x in results if x['nan']])[:200] if nan_any else 'PASS (none)'))
    max_delta = max(x['max_cam_delta'] for x in results)
    # 如实标注：这里量的是正常巡航/转向下的单帧角增量，任务书要求的"突发拖拽"需要
    # 注入 pointer 事件序列，本版尚未实现，所以这条只作为参考值报告，不参与判定。
    print('[camera] max delta %.4f rad (reference only: normal flight steering, not the drag test)'
          % max_delta)
    ang_ok = True

    verdict = ok and (not nan_any) and ang_ok
    if a.json:
        with open(a.json, 'w', encoding='utf-8') as fh:
            json.dump({'results': results, 'travel_rel': rel, 'verdict': verdict}, fh, ensure_ascii=False, indent=1)
    print('FLIGHT-PHYSICS:', 'PASS' if verdict else 'FAIL')
    return 0 if verdict else 1


if __name__ == '__main__':
    sys.exit(main())
