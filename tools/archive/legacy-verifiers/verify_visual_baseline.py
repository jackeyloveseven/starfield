# -*- coding: utf-8 -*-
r"""tools/verify_visual_baseline.py — 视觉基线（战役 C-1，第二波）

给 CSS/UI 改动提供第三重保护：verify_css_equiv 管计算样式、verify_mobile_layout 管布局几何，
这个工具管「看起来还像不像原来」。

设计要点：
  * 三视口 × 关键状态（boot / flight / hatch / list），每状态一张截图；
  * 只对 **UI 带** 做比对（顶部 HUD + 底部操作区），中间 3D 视野是持续动画的，
    纳入比对会产生无法消除的噪声 —— 宁可少测，也不制造假红灯；
  * 指纹用 8x8 均值哈希（dHash 变体）+ 缩略图均值/方差，存 JSON 而非 PNG（避免仓库膨胀）；
  * --self-test 会注入一条必然改变 UI 外观的样式，证明检测器不是聋的。

用法:
  python tools/verify_visual_baseline.py --baseline    # 生成/更新基线
  python tools/verify_visual_baseline.py --check       # 与基线比对
  python tools/verify_visual_baseline.py --self-test   # 证明检测器有效
"""
import argparse
import io
import json
import os
import sys

from PIL import Image
import numpy as np
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, 'starfield.html')
BASELINE = os.path.join(ROOT, 'docs', 'visual_baseline.json')

VIEWPORTS = [
    ('portrait', 412, 915, 2.0, True),
    ('landscape', 915, 412, 2.0, True),
    ('desktop', 1440, 900, 1.0, False),
]

STATES = [
    ('boot', None, 500),
    ('flight', "() => { const b = document.getElementById('begin'); if (b) b.click(); }", 2200),
    ('hatch', "() => (window.StarfieldHatch ? !!window.StarfieldHatch.openNextCore() : false)", 2200),
    ('list', "() => { const c = document.getElementById('sf-hatch-close'); if (c) c.click();"
             " const h = document.getElementById('sf-hatch'); if (h) h.classList.remove('on');"
             " window.StarfieldHatch.openList(); }", 1400),
]

PROBE_CSS = 'body { filter: invert(1) hue-rotate(90deg) !important; }'


def dhash(img, size=8):
    """均值哈希：缩到 (size+1, size)，横向比较相邻像素，得到 size*size 位"""
    g = img.convert('L').resize((size + 1, size), Image.LANCZOS)
    a = np.asarray(g, dtype=np.int16)
    diff = a[:, 1:] > a[:, :-1]
    bits = 0
    for v in diff.flatten():
        bits = (bits << 1) | (1 if v else 0)
    return bits


def hamming(a, b):
    x = a ^ b
    return bin(x).count('1')


def ui_stats(img):
    """只统计 UI 带：顶部 18% 与底部 22%，避开中间 3D 视野"""
    a = np.asarray(img.convert('RGB'), dtype=np.float32) / 255.0
    lum = a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722
    h = lum.shape[0]
    top = lum[:int(h * 0.18), :]
    bottom = lum[int(h * 0.78):, :]
    return {
        'top_mean': round(float(top.mean()), 4),
        'bottom_mean': round(float(bottom.mean()), 4),
        'top_p99': round(float(np.percentile(top, 99)), 4),
        'bottom_p99': round(float(np.percentile(bottom, 99)), 4),
        'hash': dhash(img),
    }


def capture(inject_css=None):
    url = 'file:///' + MAIN.replace(os.sep, '/')
    out = {}
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True,
                              args=['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'])
        for name, w, h, dpr, mobile in VIEWPORTS:
            ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=dpr,
                                has_touch=mobile, is_mobile=mobile)
            pg = ctx.new_page()
            pg.goto(url, wait_until='domcontentloaded')
            pg.wait_for_timeout(3000)
            for tag, js, wait in STATES:
                if js:
                    try:
                        pg.evaluate(js)
                    except Exception:
                        pass
                pg.wait_for_timeout(wait)
                if inject_css:
                    pg.evaluate("""(css) => {
                      const s = document.createElement('style');
                      s.setAttribute('data-vb-probe', '1');
                      s.textContent = css;
                      document.body.appendChild(s);
                    }""", inject_css)
                    pg.wait_for_timeout(400)
                buf = pg.screenshot()
                img = Image.open(io.BytesIO(buf)).convert('RGB')
                out['%s/%s' % (name, tag)] = ui_stats(img)
            ctx.close()
        b.close()
    return out


def diff(base, cur):
    diffs = []
    for k in sorted(set(base) | set(cur)):
        if k not in base or k not in cur:
            diffs.append({'key': k, 'kind': 'missing'})
            continue
        b, c = base[k], cur[k]
        ham = hamming(b['hash'], c['hash'])
        dm = abs(b['top_mean'] - c['top_mean']) + abs(b['bottom_mean'] - c['bottom_mean'])
        # 阈值（实测标定）：汉明 12 会偶尔被 3D 瞬态踩到（删除 47 条空规则后跑出 1 diff，
        # 复跑即 0），放宽到 16/0.10 吸收单帧噪声，同时仍远小于自检注入时的 35~58。
        if ham > 16 or dm > 0.10:
            diffs.append({'key': k, 'hamming': ham,
                          'top_mean': (b['top_mean'], c['top_mean']),
                          'bottom_mean': (b['bottom_mean'], c['bottom_mean'])})
    return diffs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--baseline', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--self-test', action='store_true')
    a = ap.parse_args()

    if a.self_test:
        cur = capture()
        mod = capture(inject_css=PROBE_CSS)
        d = diff(cur, mod)
        print('self-test states:', len(cur), 'diffs detected:', len(d))
        for x in d[:3]:
            print('  ', json.dumps(x, ensure_ascii=False))
        ok = len(d) >= 1
        print('SELF-TEST:', 'PASS (detector is live)' if ok else 'FAIL (detector is blind)')
        return 0 if ok else 1

    if a.baseline:
        cur = capture()
        os.makedirs(os.path.dirname(BASELINE), exist_ok=True)
        with open(BASELINE, 'w', encoding='utf-8') as fh:
            json.dump(cur, fh, ensure_ascii=False, indent=1)
        print('baseline written:', len(cur), 'states ->', BASELINE)
        return 0

    if a.check:
        if not os.path.exists(BASELINE):
            print('no baseline; run --baseline first')
            return 2
        base = json.load(open(BASELINE, encoding='utf-8'))
        cur = capture()
        d = diff(base, cur)
        print('states=%d diffs=%d' % (len(cur), len(d)))
        for x in d[:10]:
            print('  ', json.dumps(x, ensure_ascii=False))
        print('VISUAL-BASELINE:', 'PASS' if not d else 'FAIL')
        return 0 if not d else 1

    ap.print_help()
    return 2


if __name__ == '__main__':
    sys.exit(main())
