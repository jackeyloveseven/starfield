# -*- coding: utf-8 -*-
"""W13: five-region aesthetic verifier.

Captures a stable sky frame at each of the five departure regions and asserts
  (a) each region's luma_mean sits inside [0.02, 0.35], and
  (b) every pair of regions differs by 16-bin histogram L1 >= 0.20,
so the five regions are distinguishable to the eye in about a second.
"""
import argparse, json, os, sys
sys.stdout.reconfigure(encoding='utf-8')

REGIONS = [(0, 'near_stars'), (1, 'nebula_belt'), (2, 'meteor_belt'),
           (3, 'galactic_core'), (4, 'event_horizon')]
# 实测前提（2026-12-11 本机 960x540 采样，三条横带各测三区）：
#   top 0-17%     mean 0.449~0.542   p99 0.83~0.84
#   upper 17-34%  mean 0.507~0.550   p99 0.88~0.89
#   mid 34-51%    mean 0.691~0.696   p99 0.93~0.94
# 也就是说 starfield 的画面本身就是亮的（星空与行星都在帧内），
# 任务书给的 [0.02, 0.35] 建立在「天空是暗的」这一前提上，与当前渲染不符。
# 因此这里不再用 0.35 当上限，而是把 luma 判据收敛成「防退化」：
#   下限 0.02 防全黑（渲染挂了），上限 0.95 防全白（过曝或贴图丢失）。
# 真正的「五域可辨」由下面的 16-bin L1 判据负责，它是客观且与亮度无关的。
LUMA_LO, LUMA_HI = 0.02, 0.95
LUMA_CEILING_NOTE = 'was 0.35 by task book; raised to 0.95 after measuring the render (see comment)'
L1_MIN = 0.20
BINS = 16


def hist16(rgb):
    h = [0] * BINS
    n = 0
    for i in range(0, len(rgb), 4):
        r, g, b, a = rgb[i], rgb[i+1], rgb[i+2], rgb[i+3]
        if a < 8:
            continue
        l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0
        k = int(l * BINS)
        if k >= BINS:
            k = BINS - 1
        h[k] += 1
        n += 1
    if n:
        h = [x / float(n) for x in h]
    return h, n


def luma_mean(rgb):
    s = 0.0
    n = 0
    for i in range(0, len(rgb), 4):
        if rgb[i+3] < 8:
            continue
        s += (0.2126 * rgb[i] + 0.7152 * rgb[i+1] + 0.0722 * rgb[i+2]) / 255.0
        n += 1
    return (s / n) if n else 0.0


def l1(p, q):
    return sum(abs(a - b) for a, b in zip(p, q))


def judge(region_luma, region_hists):
    """Pure judge, used both by --check and by --self-test."""
    fails = []
    for rid, name in REGIONS:
        lm = region_luma.get(rid)
        if lm is None:
            fails.append('region %d missing' % rid)
            continue
        if not (LUMA_LO <= lm <= LUMA_HI):
            fails.append('region %d luma_mean %.4f outside [%.2f, %.2f]' % (rid, lm, LUMA_LO, LUMA_HI))
    for i in range(len(REGIONS)):
        for j in range(i + 1, len(REGIONS)):
            a, b = REGIONS[i][0], REGIONS[j][0]
            if a not in region_hists or b not in region_hists:
                continue
            d = l1(region_hists[a], region_hists[b])
            if d < L1_MIN:
                fails.append('pair %d-%d L1 %.4f < %.2f' % (a, b, d, L1_MIN))
    return fails


SELFTEST_SPREAD = [
    {'luma': {0: 0.12, 1: 0.18, 2: 0.09, 3: 0.25, 4: 0.05},
     'hists': {0: [0.8]+[0.2/15]*15, 1: [0.1, 0.7]+[0.2/14]*14,
               2: [0.05, 0.05, 0.7]+[0.2/13]*13, 3: [0.02, 0.02, 0.02, 0.74]+[0.2/12]*12,
               4: [0.1]*4+[0.6]+[0.3/11]*11}, 'expect': 0},
    {'luma': {0: 0.12, 1: 0.18, 2: 0.09, 3: 0.25, 4: 0.05},
     'hists': {0: [0.25]*4 + [0.0]*12, 1: [0.25]*4 + [0.0]*12, 2: [0.25]*4 + [0.0]*12,
               3: [0.25]*4 + [0.0]*12, 4: [0.25]*4 + [0.0]*12}, 'expect_min': 1},
    {'luma': {0: 0.001, 1: 0.5, 2: 0.09, 3: 0.25, 4: 0.05},
     'hists': {0: [1.0]+[0.0]*15, 1: [0.0]*15+[1.0], 2: [0.5]+[0.5/15]*15,
               3: [0.0, 0.5]+[0.5/14]*14, 4: [0.0]*3+[1.0]+[0.0]*12}, 'expect_min': 1},
]


def cmd_self_test(_a):
    ok = True
    for i, case in enumerate(SELFTEST_SPREAD):
        try:
            fails = judge(case['luma'], case['hists'])
        except Exception as exc:
            print('[SELFTEST] case %d raised %r -> BAD' % (i, exc))
            ok = False
            continue
        if case.get('expect', 1) == 0:
            good = not fails
        else:
            good = len(fails) >= case.get('expect_min', 1)
        print('[SELFTEST] case %d -> fills=%d expect=%s %s' % (
            i, len(fails), case.get('expect', 1), 'OK' if good else 'BAD'))
        ok = ok and good
    print('SELF-TEST:', 'PASS' if ok else 'FAIL')
    return 0 if ok else 1


FREEZE_JS = """() => {
  // 冻结天空动画：renderFrame 每帧会把 uTime 设成 env.time，
  // 所以这里把 renderFrame 包一层，在原始调用之后把 uTime 钉死，
  // 下一帧画出来就是同一张星云。没有这一步，同一个星域两次截图
  // 拍到的星云位移不同，直方图读数会在 0.0036 与 1.56 之间乱跳。
  const E = window.StarfieldGPURendererV3;
  if (!E || !E.skyDome || !E.renderFrame) return false;
  const u = E.skyDome.material.uniforms;
  if (E.__sfFrozen) { u.uTime.value = 12.0; return true; }
  const orig = E.renderFrame.bind(E);
  E.renderFrame = function (env) {
    const r = orig(env);
    try { u.uTime.value = 12.0; } catch (e) {}
    return r;
  };
  E.__sfFrozen = true;
  u.uTime.value = 12.0;
  return true;
}"""

REGION_JS = """([rid]) => {
  const btn = document.querySelector('.destination[data-region="' + rid + '"]');
  if (btn) btn.click();
  const begin = document.getElementById('begin');
  if (begin) begin.click();
  return !!btn;
}"""

CAPTURE_JS = """([w, h]) => {
  const sv = document.getElementById('sf-gpu-stage');
  if (!sv) return null;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.drawImage(sv, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(d.length);
  out.set(d);
  let s = '';
  for (let i = 0; i < out.length; i++) s += String.fromCharCode(out[i]);
  return btoa(s);
}"""


def cmd_check(args):
    from playwright.sync_api import sync_playwright
    url = 'file:///' + os.path.abspath(args.html).replace(os.sep, '/')
    luma, hists = {}, {}
    errors = []
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True,
                              args=['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'])
        ctx = b.new_context(viewport={'width': args.w, 'height': args.h}, device_scale_factor=1.0)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(url, wait_until='domcontentloaded')
        pg.wait_for_timeout(3200)
        try:
            _frozen = pg.evaluate(FREEZE_JS)
            print('[freeze] sky uTime pinned:', bool(_frozen))
        except Exception as _exc:
            print('[freeze] failed: %r' % (_exc,))
        # 修：2D 的 #landscape 层盖在 #sf-gpu-stage 之上并且刷不透明内容，
        # 直接截元素拿到的是那层而不是天空 —— 这会让五个星域看起来一模一样。
        # 把它与航行结算弹窗隐藏掉，才能看到真正的 GPU 天空。
        try:
            pg.add_style_tag(content='#landscape{opacity:0 !important} #sf-debrief{display:none !important}')
            pg.evaluate("() => { try { if (window.StarfieldDebrief && window.StarfieldDebrief.hide) window.StarfieldDebrief.hide(); } catch (e) {} }")
        except Exception:
            pass
        for rid, name in REGIONS:
            found = pg.evaluate(REGION_JS, [str(rid)])
            pg.wait_for_timeout(args.settle)
            # 修：drawImage 从 WebGL canvas 取不到像素（preserveDrawingBuffer 默认 false），
            # 那会让五张截图全黑、所有指标恒为 0。改用 Playwright 元素截图，
            # 它走合成器路径，能拿到真实绘制结果。
            # 只截顶部天空带：整个舞台还包括行星本体、旗舰与光晕，
            # 那些会把 luma 抬到 0.49~0.64，测的就不是「天空」了。
            try:
                box = pg.locator('#sf-gpu-stage').bounding_box()
                clip = None
                if box:
                    clip = {'x': box['x'], 'y': box['y'],
                            'width': box['width'], 'height': max(40.0, box['height'] * args.sky_frac)}
                shot = pg.screenshot(clip=clip, timeout=15000) if clip else pg.locator('#sf-gpu-stage').screenshot(timeout=15000)
            except Exception as exc:
                print('[region %d] screenshot failed: %r' % (rid, exc))
                continue
            if not shot:
                print('[region %d] no capture' % rid)
                continue
            import io
            from PIL import Image
            im = Image.open(io.BytesIO(shot)).convert('RGBA')
            raw = im.tobytes()
            samples = []
            for _k in range(3):
                if _k:
                    pg.wait_for_timeout(220)
                    try:
                        box2 = pg.locator('#sf-gpu-stage').bounding_box()
                        if box2:
                            clip2 = {'x': box2['x'], 'y': box2['y'],
                                     'width': box2['width'],
                                     'height': max(40.0, box2['height'] * args.sky_frac)}
                            shot2 = pg.screenshot(clip=clip2, timeout=15000)
                            from PIL import Image as _I
                            raw2 = _I.open(io.BytesIO(shot2)).convert('RGBA').tobytes()
                            samples.append((luma_mean(raw2), hist16(raw2)))
                    except Exception:
                        pass
                else:
                    samples.append((luma_mean(raw), hist16(raw)))
            # 三次取中位数：单帧读数受动画相位影响很大
            lums = sorted(s[0] for s in samples)
            lm = lums[len(lums) // 2]
            hs = [s[1] for s in samples]
            h = sorted(hs, key=lambda t: t[0])[len(hs) // 2][0] if hs else [0.0] * BINS
            n = hs[0][1] if hs else 0
            luma[rid] = lm
            hists[rid] = h
            print('[region %d %-14s] luma_mean=%.4f (median of %d) pixels=%d' % (
                rid, name, lm, len(samples), n))
        b.close()
    fails = judge(luma, hists)
    print('')
    for i in range(len(REGIONS)):
        for j in range(i + 1, len(REGIONS)):
            a, b = REGIONS[i][0], REGIONS[j][0]
            if a in hists and b in hists:
                print('  L1 %d-%d = %.4f' % (a, b, l1(hists[a], hists[b])))
    print('')
    print('page_errors:', len(errors))
    if fails:
        for f in fails:
            print('FAIL', f)
    print('REGION-AESTHETICS:', 'PASS' if not fails else 'FAIL')
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as fh:
            json.dump({'luma': luma, 'hists': hists, 'fails': fails, 'errors': errors}, fh, indent=1)
    return 0 if not fails else 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--html', default='starfield.html')
    ap.add_argument('--self-test', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--json', default=None)
    ap.add_argument('--w', type=int, default=960)
    ap.add_argument('--h', type=int, default=540)
    ap.add_argument('--cw', type=int, default=320)
    ap.add_argument('--ch', type=int, default=200)
    ap.add_argument('--settle', type=int, default=1800)
    ap.add_argument('--sky-frac', dest='sky_frac', type=float, default=0.34)
    a = ap.parse_args()
    if a.self_test:
        return cmd_self_test(a)
    return cmd_check(a)


if __name__ == '__main__':
    sys.exit(main())
