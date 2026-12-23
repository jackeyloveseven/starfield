# -*- coding: utf-8 -*-
"""W15 acceptance gate for planet_studio.html."""
import argparse, io, json, os, sys
sys.stdout.reconfigure(encoding='utf-8')

VIEWPORTS = [(412, 915), (915, 412), (1440, 900)]
PRESETS = ['archipelago', 'lava', 'ice', 'desert_oasis', 'forest', 'alien', 'abyss']
L1_MIN = 0.02
EXPORT_MEAN_MIN = 0.01


def judge(errors, out_of_bounds, gl_err, pair_l1s, export_mean, gene_ok):
    bad = []
    if errors:
        bad.append('page/console errors: %d' % len(errors))
    if out_of_bounds:
        bad.append('controls out of viewport: %d' % len(out_of_bounds))
    if gl_err != 0:
        bad.append('gl.getError() = %r' % (gl_err,))
    if len(pair_l1s) < 1:
        bad.append('no preset pairs measured')
    weak = [p for p in pair_l1s if p[2] < L1_MIN]
    if weak:
        bad.append('pairs below %.2f: %s' % (L1_MIN, ','.join('%s-%s' % (a, b) for a, b, _ in weak)))
    if export_mean is None or export_mean < EXPORT_MEAN_MIN:
        bad.append('export mean %r below %.2f' % (export_mean, EXPORT_MEAN_MIN))
    if not gene_ok:
        bad.append('gene code round trip failed')
    return bad


def selftest(_args):
    ok = True
    good = judge([], [], 0, [('a', 'b', 0.3)], 0.4, True)
    print('  [%s] clean sample -> %s' % ('PASS' if not good else 'FAIL', good or 'clean'))
    ok = ok and not good
    for name, args in [
        ('page error', ([{'m': 1}], [], 0, [('a', 'b', 0.3)], 0.4, True)),
        ('oob', ([], ['btn'], 0, [('a', 'b', 0.3)], 0.4, True)),
        ('gl error', ([], [], 1280, [('a', 'b', 0.3)], 0.4, True)),
        ('weak pair', ([], [], 0, [('a', 'b', 0.001)], 0.4, True)),
        ('black export', ([], [], 0, [('a', 'b', 0.3)], 0.0, True)),
        ('gene fail', ([], [], 0, [('a', 'b', 0.3)], 0.4, False)),
    ]:
        r = judge(*args)
        hit = bool(r)
        print('  [%s] %-12s -> flagged=%s' % ('PASS' if hit else 'FAIL', name, hit))
        ok = ok and hit
    print('SELF-TEST:', 'PASS' if ok else 'FAIL')
    return 0 if ok else 1


def hist16(raw):
    h = [0.0] * 16
    n = 0
    for i in range(0, len(raw), 4):
        l = (0.2126 * raw[i] + 0.7152 * raw[i + 1] + 0.0722 * raw[i + 2]) / 255.0
        h[min(15, int(l * 16))] += 1
        n += 1
    if n:
        h = [x / n for x in h]
    return h, n


def l1(a, b):
    return sum(abs(x - y) for x, y in zip(a, b))


def check(args):
    from playwright.sync_api import sync_playwright
    from PIL import Image
    url = 'file:///' + os.path.abspath(args.html).replace(os.sep, '/')
    fails = []
    report = {'viewports': [], 'pairs': [], 'export': None, 'gene': None}
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True,
                              args=['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'])
        for (w, h) in VIEWPORTS:
            ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1.0,
                                has_touch=True, is_mobile=(w < h))
            pg = ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            pg.goto(url, wait_until='domcontentloaded')
            pg.wait_for_timeout(3600)
            # 修：可滚动容器（抽屉）里尚未滚入视口的子元素不算越界 ——
            # 它们靠滚动可达，是正常布局而不是破版。判据只对「滚动容器之外」的控件生效。
            oob = pg.evaluate("""([vw, vh]) => {
              const bad = [];
              function inScrollable(el) {
                let p = el.parentElement;
                while (p) {
                  const st = getComputedStyle(p);
                  const oy = st.overflowY;
                  if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) return true;
                  p = p.parentElement;
                }
                return false;
              }
              document.querySelectorAll('button, input, .preset-card').forEach(el => {
                const r = el.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) return;
                if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
                  if (inScrollable(el)) return;
                  bad.push((el.id || el.className || el.tagName) + ' ' + Math.round(r.left) + ',' + Math.round(r.top));
                }
              });
              return bad.slice(0, 6);
            }""", [w, h])
            gl_err = pg.evaluate("""() => {
              try {
                const cv = document.getElementById('webgl-canvas');
                const gl = cv && (cv.getContext('webgl2') || cv.getContext('webgl'));
                return gl ? gl.getError() : -1;
              } catch (e) { return -1; }
            }""")
            row = {'viewport': '%dx%d' % (w, h), 'errors': len(errs), 'oob': len(oob), 'gl': gl_err}
            report['viewports'].append(row)
            print('[viewport %s] errors=%d oob=%d gl=%r' % (row['viewport'], row['errors'], row['oob'], gl_err))
            fails.extend(judge(errs, oob, gl_err, [('x', 'y', 1.0)], 1.0, True)[:3])

            if (w, h) == VIEWPORTS[0]:
                hists = {}
                for key in PRESETS:
                    ok = pg.evaluate("""([k]) => { const c = document.querySelector('.preset-card[data-preset="' + k + '"]'); if (!c) return false; c.click(); return true; }""", [key])
                    if not ok:
                        continue
                    # 预设切换后要给着色器一次完整编译与一次稳定帧；
                    # 900ms 在 SwiftShader 下偶发不够，会让直方图测到过渡态 -> 假 FAIL。
                    pg.wait_for_timeout(1500)
                    shot = pg.locator('#webgl-canvas').screenshot(timeout=15000)
                    raw = Image.open(io.BytesIO(shot)).convert('RGBA').tobytes()
                    hists[key], _ = hist16(raw)
                keys = list(hists.keys())
                for i in range(len(keys)):
                    for j in range(i + 1, len(keys)):
                        d = round(l1(hists[keys[i]], hists[keys[j]]), 4)
                        report['pairs'].append([keys[i], keys[j], d])
                pair_l1s = [(a, bb, d) for a, bb, d in report['pairs']]
                for a, bb, d in pair_l1s:
                    print('[pair] %-12s vs %-12s L1=%.4f' % (a, bb, d))
                fails.extend([f for f in judge([], [], 0, pair_l1s, 1.0, True) if 'pairs' in f])

                # 导出
                b64 = pg.evaluate("""() => { try { return window.__sfExportPNG(512); } catch (e) { return null; } }""")
                if b64:
                    import base64
                    raw = base64.b64decode(b64.split(',', 1)[1])
                    im = Image.open(io.BytesIO(raw)).convert('RGB')
                    px = list(im.getdata())
                    n = len(px) or 1
                    lm = sum((0.2126 * r + 0.7152 * g + 0.0722 * bb) / 255.0 for r, g, bb in px) / n
                    report['export'] = {'w': im.size[0], 'h': im.size[1], 'bytes': len(raw), 'mean': round(lm, 4)}
                    print('[export] %dx%d bytes=%d mean=%.4f' % (im.size[0], im.size[1], len(raw), lm))
                    rep = judge([], [], 0, [('x', 'y', 1.0)], lm, True)
                    fails.extend([f for f in rep if 'export' in f])
                else:
                    fails.append('export returned nothing')

                # 基因码
                r = pg.evaluate("""() => {
                  const G = window.__sfGene;
                  if (!G) return null;
                  const code = G.encode();
                  const back = G.decode(code);
                  const bad = G.decode(code.slice(0, -3) + 'zzz');
                  const junk = G.decode('nonsense');
                  return { len: code.length, ok: !!(back && back.ok),
                           badRejected: !!(bad && !bad.ok), junkRejected: !!(junk && !junk.ok) };
                }""")
                report['gene'] = r
                print('[gene] %r' % (r,))
                gene_ok = bool(r and r['ok'] and r['badRejected'] and r['junkRejected'])
                fails.extend(judge([], [], 0, [('x', 'y', 1.0)], 1.0, gene_ok))
            ctx.close()
        b.close()
    print('')
    if fails:
        for f in fails:
            print('FAIL', f)
    print('PLANET-STUDIO:', 'PASS' if not fails else 'FAIL')
    if args.json:
        json.dump({'report': report, 'fails': fails}, open(args.json, 'w', encoding='utf-8'), indent=1)
    return 0 if not fails else 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--html', default='planet_studio.html')
    ap.add_argument('--self-test', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--json', default=None)
    a = ap.parse_args()
    if a.self_test:
        return selftest(a)
    return check(a)


if __name__ == '__main__':
    sys.exit(main())
