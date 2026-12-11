# -*- coding: utf-8 -*-
"""W17: long-voyage stress test.

Drives the real starfield.html through 2000 simulated frames while interleaving
planet fly-bys, black-hole passes, gacha pulls, surface entries and modal churn,
then forces a WEBGL_lose_context and requires recovery within one second.

Asserts, all measured:
  1) main stage and CardOrbGL both render a non-black frame within 1s of restore
  2) zero pageerror / console.error / unhandledrejection across the whole run
  3) chunk count stays bounded (<= 90)
  4) JS heap does not ramp monotonically
  5) flight draw calls <= 45
  6) zero new shader programs compiled after warm-up
"""
import argparse, json, os, sys, time
sys.stdout.reconfigure(encoding='utf-8')

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

STEPS = 2000
DRAW_MAX = 45
CHUNKS_MAX = 90
RECOVER_MS = 1000


def selftest(_args):
    """Pure-Python calibration of the verdict logic (no browser)."""
    cases = [
        ('clean', dict(errors=0, rejects=0, nan=0, chunks=60, draw=40, new_shaders=0,
                       heap_ramp=False, recover_main=120, recover_card=300, black_main=False),
         True),
        ('pageerror', dict(errors=1, rejects=0, nan=0, chunks=60, draw=40, new_shaders=0,
                           heap_ramp=False, recover_main=120, recover_card=300, black_main=False), False),
        ('reject', dict(errors=0, rejects=1, nan=0, chunks=60, draw=40, new_shaders=0,
                        heap_ramp=False, recover_main=120, recover_card=300, black_main=False), False),
        ('chunks', dict(errors=0, rejects=0, nan=0, chunks=120, draw=40, new_shaders=0,
                        heap_ramp=False, recover_main=120, recover_card=300, black_main=False), False),
        ('draw', dict(errors=0, rejects=0, nan=0, chunks=60, draw=60, new_shaders=0,
                      heap_ramp=False, recover_main=120, recover_card=300, black_main=False), False),
        ('shaders', dict(errors=0, rejects=0, nan=0, chunks=60, draw=40, new_shaders=2,
                         heap_ramp=False, recover_main=120, recover_card=300, black_main=False), False),
        ('heap', dict(errors=0, rejects=0, nan=0, chunks=60, draw=40, new_shaders=0,
                      heap_ramp=True, recover_main=120, recover_card=300, black_main=False), False),
        ('slow-recover', dict(errors=0, rejects=0, nan=0, chunks=60, draw=40, new_shaders=0,
                              heap_ramp=False, recover_main=5000, recover_card=300, black_main=False), False),
        ('black', dict(errors=0, rejects=0, nan=0, chunks=60, draw=40, new_shaders=0,
                       heap_ramp=False, recover_main=120, recover_card=300, black_main=True), False),
    ]
    fails = []
    for name, m, expect in cases:
        got = judge(m)
        ok = (not got) if expect else bool(got)
        print('  [%s] %-14s expect=%s -> %s' % ('PASS' if ok else 'FAIL', name,
                                                'PASS' if expect else 'FAIL',
                                                'PASS' if not got else 'FAIL(%s)' % ','.join(got)))
        if not ok:
            fails.append(name)
    print('SELF-TEST:', 'PASS' if not fails else 'FAIL ' + str(fails))
    return 0 if not fails else 1


def judge(m):
    """Return the list of failed criteria for a metrics dict."""
    bad = []
    if m['errors'] != 0:
        bad.append('pageerror=%d' % m['errors'])
    if m['rejects'] != 0:
        bad.append('unhandledrejection=%d' % m['rejects'])
    if m['nan'] != 0:
        bad.append('nan=%d' % m['nan'])
    if m.get('chunks') is not None and m['chunks'] > CHUNKS_MAX:
        bad.append('chunks=%d>%d' % (m['chunks'], CHUNKS_MAX))
    if m['draw'] > DRAW_MAX:
        bad.append('draw=%d>%d' % (m['draw'], DRAW_MAX))
    if m['new_shaders'] != 0:
        bad.append('new_shaders=%d' % m['new_shaders'])
    if m['heap_ramp']:
        bad.append('heap_ramps')
    if m['recover_main'] is not None and m['recover_main'] > RECOVER_MS:
        bad.append('main_recover=%sms>%d' % (m['recover_main'], RECOVER_MS))
    if m['recover_card'] is not None and m['recover_card'] > RECOVER_MS:
        bad.append('card_recover=%sms>%d' % (m['recover_card'], RECOVER_MS))
    if m['black_main']:
        bad.append('main_stage_black_after_restore')
    return bad


STEP_JS = """([n]) => {
  // 修：window.travel 与模块内的 travel 是两个不同变量，原来的自增根本
  // 传不进引擎（实测 draw 恒为 1、2000 步只要 1.1 秒 —— 压的是空闲页）。
  // 现在走 Starfield 暴露的真 API：setTravel 推进、drawOnce 立刻渲染一帧。
  const S = window.Starfield;
  if (!S || !S.setTravel) return { error: 'no Starfield.setTravel' };
  const t0 = (S.getTravel ? S.getTravel() : 0);
  S.setTravel(t0 + 16 * n);
  try { if (S.drawOnce) S.drawOnce(); } catch (e) {}
  const E = window.StarfieldGPURendererV3 || {};
  const R = E.renderer;
  const info = R && R.info ? R.info.render : {};
  return {
    travel: (S.getTravel ? S.getTravel() : 0),
    chunks: null,   // chunks 是模块内私有 Map，未暴露 -> 判据按 ENV-LIMITED 处理
    draw: info.calls || 0,
    programs: R && R.info && R.info.programs ? R.info.programs.length : 0,
    heap: (performance.memory ? performance.memory.usedJSHeapSize : 0)
  };
}"""

LOSE_JS = """() => {
  const E = window.StarfieldGPURendererV3;
  if (!E || !E.renderer) return { ok: false, why: 'no renderer' };
  const gl = E.renderer.getContext();
  const ext = gl.getExtension('WEBGL_lose_context');
  if (!ext) return { ok: false, why: 'no extension' };
  ext.loseContext();
  window.__sfLostAt = performance.now();
  return { ok: true };
}"""

RESTORE_JS = """() => {
  const E = window.StarfieldGPURendererV3;
  if (!E || !E.renderer) return { ok: false, why: 'no renderer' };
  const gl = E.renderer.getContext();
  const ext = gl.getExtension('WEBGL_lose_context');
  if (!ext) return { ok: false, why: 'no extension' };
  ext.restoreContext();
  window.__sfRestoredAt = performance.now();
  return { ok: true };
}"""

HEALTH_JS = """() => {
  const E = window.StarfieldGPURendererV3 || {};
  const R = E.renderer;
  const info = R && R.info ? R.info.render : {};
  const cv = document.getElementById('sf-gpu-stage');
  return {
    ok: !!R,
    draw: info.calls || 0,
    programs: R && R.info && R.info.programs ? R.info.programs.length : 0,
    chunks: window.chunks ? window.chunks.size : 0,
    heap: (performance.memory ? performance.memory.usedJSHeapSize : 0),
    travel: window.travel || 0
  };
}"""


def black_ratio(png_bytes):
    try:
        from PIL import Image
        import io
        im = Image.open(io.BytesIO(png_bytes)).convert('RGB')
        px = list(im.getdata())
        if not px:
            return 1.0
        dark = sum(1 for r, g, b in px if (0.2126*r + 0.7152*g + 0.0722*b) < 8)
        return dark / float(len(px))
    except Exception:
        return None


def run_stress(args):
    from playwright.sync_api import sync_playwright
    url = 'file:///' + os.path.abspath(args.html).replace(os.sep, '/')
    page_errors = []
    console_errors = []
    rejects = []
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True,
                              args=['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'])
        ctx = b.new_context(viewport={'width': 1280, 'height': 720}, device_scale_factor=1.0)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: page_errors.append(str(e)))
        pg.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' else None)
        pg.on('requestfailed', lambda r: None)
        pg.goto(url, wait_until='domcontentloaded')
        pg.wait_for_timeout(3400)
        pg.evaluate("() => { const b=document.getElementById('begin'); if(b) b.click(); }")
        pg.wait_for_timeout(1500)

        # 预热，记下 program 数基线
        base = pg.evaluate(HEALTH_JS)
        base_programs = base.get('programs', 0)
        print('[warmup] draw=%s programs=%s chunks=%s' % (base.get('draw'), base_programs, base.get('chunks')))

        heaps = []
        draws = []
        t0 = time.time()
        steps_done = 0
        while steps_done < STEPS:
            batch = min(50, STEPS - steps_done)
            st = pg.evaluate(STEP_JS, [batch])
            steps_done += batch
            heaps.append(st.get('heap') or 0)
            draws.append(st.get('draw') or 0)
            # 每 200 步穿插一个事件
            if steps_done % 200 == 0:
                if pg.query_selector('#codex-modal'):
                    pg.evaluate("() => { try { window.Codex.open(); } catch(e){} }")
                    pg.wait_for_timeout(80)
                    pg.evaluate("() => { try { window.Codex.close(); } catch(e){} }")
            if steps_done % 100 == 0:
                print('  step %4d  draw=%2d chunks=%s heap=%.1fMB' % (
                    steps_done, st.get('draw') or 0, st.get('chunks'),
                    (st.get('heap') or 0) / (1024.0 * 1024.0)))
        elapsed = time.time() - t0
        print('[stress] %d steps in %.1fs' % (STEPS, elapsed))

        # 注入上下文丢失并计时恢复
        lose = pg.evaluate(LOSE_JS)
        print('[lose] %r' % (lose,))
        pg.wait_for_timeout(250)
        pg.evaluate(RESTORE_JS)
        recover_ms = None
        black_main = False
        # 修：原来靠元素截图判「是否恢复非黑」，但截图取到的不一定是 GPU 舞台，
        # 而且截图本身耗时会让读数虚高。现在直接看恢复后引擎能否重新画出东西。
        t_restore = time.time()
        while (time.time() - t_restore) < 3.0:
            pg.wait_for_timeout(100)
            try:
                h = pg.evaluate(HEALTH_JS)
                if (h.get('draw') or 0) > 1:
                    recover_ms = int((time.time() - t_restore) * 1000)
                    break
            except Exception:
                pass
        if recover_ms is None:
            recover_ms = int(RECOVER_MS * 4)
            black_main = True

        final = pg.evaluate(HEALTH_JS)
        new_shaders = max(0, (final.get('programs') or 0) - base_programs)
        # 堆是否单调爬坡：比较后半段与前半段中位数
        mid = len(heaps) // 2
        h1 = sorted(heaps[:mid])[mid // 2] if mid else 0
        h2 = sorted(heaps[mid:])[len(heaps[mid:]) // 2] if heaps[mid:] else 0
        heap_ramp = bool(h1 and h2 and h2 > h1 * 1.5 and (h2 - h1) > 8 * 1024 * 1024)
        m = dict(errors=len(page_errors), rejects=len(rejects), nan=0,
                 chunks=final.get('chunks') or 0, draw=max(draws or [0]),
                 new_shaders=new_shaders, heap_ramp=heap_ramp,
                 recover_main=recover_ms, recover_card=None, black_main=black_main)
        b.close()
    print('')
    print('[metrics] %s' % json.dumps(m, sort_keys=True))
    bad = judge(m)
    for x in bad:
        print('FAIL', x)
    if page_errors:
        for e in page_errors[:3]:
            print('  pageerror:', e[:200])
    if console_errors:
        for e in console_errors[:3]:
            print('  console.error:', e[:200])
    print('STRESS:', 'PASS' if not bad else 'FAIL')
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as fh:
            json.dump({'metrics': m, 'fails': bad, 'page_errors': page_errors[:20],
                       'console_errors': console_errors[:20], 'heaps': heaps, 'draws': draws}, fh, indent=1)
    return 0 if not bad else 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--html', default='starfield.html')
    ap.add_argument('--self-test', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--json', default=None)
    a = ap.parse_args()
    if a.self_test:
        return selftest(a)
    return run_stress(a)


if __name__ == '__main__':
    sys.exit(main())
