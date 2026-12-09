# -*- coding: utf-8 -*-
r"""tools/verify_css_equiv.py — 计算样式级回归对比（战役 3 的护栏）

为什么需要它：
  战役 3 第 3 轮实测发现——删错一条 CSS 声明时，三视口布局巡检依然全 PASS，
  因为元素既没越界也没互相遮挡，只是 flex/margin 这类值悄悄变了。
  唯一能抓住这种「沉默的样式漂移」的是逐元素对比 getComputedStyle。

用法:
  python tools/verify_css_equiv.py                      # 对比 git HEAD 与工作区
  python tools/verify_css_equiv.py --ref HEAD~1         # 对比任意提交
  python tools/verify_css_equiv.py --self-test          # 自检：故意改一处，必须报出差异
退出码: 0 = 无差异 / 自检通过；1 = 有差异或自检失败
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, 'starfield.html')

PROPS = [
    'display', 'position', 'flex', 'flex-direction', 'flex-wrap', 'align-items', 'justify-content',
    'width', 'height', 'min-width', 'min-height', 'max-width',
    'margin-top', 'margin-left', 'margin-bottom', 'margin-right',
    'padding-top', 'padding-left', 'padding-bottom', 'padding-right',
    'top', 'bottom', 'left', 'right',
    'border-top-width', 'border-left-width', 'border-radius', 'border-style',
    'background-color', 'color', 'opacity', 'transform', 'z-index',
    'font-size', 'letter-spacing', 'line-height', 'text-align',
    'overflow', 'visibility', 'pointer-events', 'white-space', 'text-overflow',
]

EXTRA_SELECTORS = [
    '.sf-card-act-btn', '.sf-hl-item', '.sf-hl-name', '.sf-hl-date', '.sf-hl-close',
    '.sf-touch-btn', '.sf-tac-btn', '.codex-tab', '.destination', '.tile-btn',
    '.sf-dc-btn', '.sf-hatch-close', '.sf-card-specs', '.sf-hatch-meta',
]

INJECT_JS = """(css) => {
  const s = document.createElement('style');
  s.setAttribute('data-sf-eq-probe', '1');   // 不用 id，免得被 [id] 选择器抓进快照干扰对比
  s.textContent = css;
  document.body.appendChild(s);   // 必须追加到 body 末尾：页面的 36 个 style 块都在 body 里，
  return true;                    // 贴到 head 会被它们的 !important 覆盖
}"""

SNAP_JS = r"""(args) => {
  const props = args.props;
  const out = {};
  const key = (el) => {
    const id = el.id ? ('#' + el.id) : '';
    const cls = (el.className || '').toString().trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.');
    return el.tagName.toLowerCase() + id + (cls ? ('.' + cls) : '');
  };
  const seen = {};
  const push = (el) => {
    let k = key(el);
    if (seen[k] !== undefined) { seen[k] += 1; k = k + '[' + seen[k] + ']'; } else { seen[k] = 0; }
    const cs = getComputedStyle(el);
    const rec = {};
    for (const p of props) rec[p] = cs.getPropertyValue(p);
    out[k] = rec;
  };
  for (const el of document.querySelectorAll('[id]')) push(el);
  for (const s of args.extra) for (const el of document.querySelectorAll(s)) push(el);
  return out;
}"""


def snapshot(html_path, injected_css=None):
    url = 'file:///' + html_path.replace(os.sep, '/')
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True)
        ctx = b.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2.0,
                            has_touch=True, is_mobile=True)
        pg = ctx.new_page()
        pg.goto(url, wait_until='domcontentloaded')
        pg.wait_for_timeout(3400)
        pg.evaluate("() => { const b = document.getElementById('begin'); if (b) b.click(); }")
        pg.wait_for_timeout(1400)
        pg.evaluate("""() => {
          const h = document.getElementById('sf-hatch');
          if (h) h.classList.remove('on');
          const l = document.getElementById('sf-hatch-list');
          if (l) l.classList.remove('on');
          if (window.StarfieldHatch && window.StarfieldHatch.openList) window.StarfieldHatch.openList();
        }""")
        pg.wait_for_timeout(1500)
        n_items = pg.evaluate("() => document.querySelectorAll('#sf-hatch-list .sf-hl-item').length")
        if not n_items:
            pg.evaluate("() => { if (window.StarfieldHatch && window.StarfieldHatch.addCores) window.StarfieldHatch.addCores(6); }")
            pg.evaluate("() => { if (window.StarfieldHatch && window.StarfieldHatch.openNextCore) window.StarfieldHatch.openNextCore(); }")
            pg.wait_for_timeout(2200)
            pg.evaluate("() => { const h = document.getElementById('sf-hatch'); if (h) h.classList.remove('on'); window.StarfieldHatch.openList(); }")
            pg.wait_for_timeout(1400)
        if injected_css:
            pg.evaluate(INJECT_JS, injected_css)
            pg.wait_for_timeout(500)
        data = pg.evaluate(SNAP_JS, {'props': PROPS, 'extra': EXTRA_SELECTORS})
        b.close()
    return data


def stable_snapshot(path, injected_css=None):
    """同一页面采样两次，只保留两次完全一致的属性值。

    动机：燃料条宽度、列表日期行宽度这类值由运行时内容决定，两次加载必然不同。
    直接把这种值拿去跨版本对比会产生假阳性（实测踩到：fuel fill 60.9 vs 61.4px、
    hl-date 152 vs 123px）。用「两次采样取交集」把动态属性自动剔除，
    留下的才是真正由 CSS 决定的稳定值。
    """
    a = snapshot(path, injected_css)
    b = snapshot(path, injected_css)
    stable = {}
    for k in a:
        if k not in b:
            continue
        rec = {}
        for prop in PROPS:
            if a[k].get(prop) == b[k].get(prop):
                rec[prop] = a[k][prop]
        if rec:
            stable[k] = rec
    return stable


def diff_snaps(a, b):
    keys = sorted(set(a) | set(b))
    diffs = []
    for k in keys:
        if k not in a or k not in b:
            diffs.append({'key': k, 'kind': 'presence'})
            continue
        ra, rb = a[k], b[k]
        for p in PROPS:
            if p not in ra or p not in rb:
                continue          # 该属性在某一侧是动态值，已剔除
            if ra[p] != rb[p]:
                diffs.append({'key': k, 'prop': p, 'old': ra[p], 'new': rb[p]})
    return diffs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ref', default='HEAD')
    ap.add_argument('--html', default=MAIN)
    ap.add_argument('--self-test', action='store_true')
    args = ap.parse_args()

    cur = stable_snapshot(args.html)

    if args.self_test:
        # 故意注入一条一定改变布局的样式：检测器必须报出来，否则它是聋的
        probe = '.sf-hl-name { font-size: 21px !important; letter-spacing: .5em !important; }'
        modified = stable_snapshot(args.html, injected_css=probe)
        hit = [k for k in modified if 'sf-hl-name' in k]
        print('snapshot selectors:', len(cur), 'target elements in snapshot:', len(hit))
        d = diff_snaps(cur, modified)
        # 只认目标元素的真实样式变化；注入的 style 元素本身不算
        target_diffs = [x for x in d if 'sf-hl-name' in x.get('key', '')
                        and x.get('prop') in ('font-size', 'letter-spacing')]
        print('self-test diffs total:', len(d), 'target diffs:', len(target_diffs))
        for x in target_diffs[:4]:
            print('  ', x)
        ok = bool(hit) and len(target_diffs) > 0
        print('SELF-TEST:', 'PASS (detector is live)' if ok else 'FAIL (detector is blind)')
        return 0 if ok else 1

    tmp = os.path.join(tempfile.mkdtemp(prefix='sfcss_'), 'ref.html')
    blob = subprocess.run(['git', 'show', '%s:starfield.html' % args.ref],
                          cwd=ROOT, capture_output=True).stdout
    if not blob:
        print('cannot read %s:starfield.html' % args.ref)
        return 2
    with open(tmp, 'wb') as fh:
        fh.write(blob)
    ref = stable_snapshot(tmp)
    try:
        os.remove(tmp)
    except OSError:
        pass

    diffs = diff_snaps(ref, cur)
    print('ref=%s selectors=%d props=%d compared=%d diffs=%d'
          % (args.ref, len(cur), len(PROPS), len(cur) * len(PROPS), len(diffs)))
    for x in diffs[:20]:
        print('  ', json.dumps(x, ensure_ascii=False))
    print('CSS-EQUIV:', 'PASS' if not diffs else 'FAIL')
    return 0 if not diffs else 1


if __name__ == '__main__':
    sys.exit(main())
