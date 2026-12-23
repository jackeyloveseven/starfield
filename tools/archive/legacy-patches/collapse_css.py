# -*- coding: utf-8 -*-
r"""tools/collapse_css.py — 按 CSS 层叠规则折叠「被完全压制的声明」（战役 3 第 5 轮）

原理：同一 @media 上下文 + 同一选择器 = 同一特异性。此时对每个属性：
  - 若存在 !important 声明 → 胜出者 = 最后一条 !important
  - 否则                → 胜出者 = 最后一条
其余声明永远不会生效，删除它们不改变任何渲染结果。

这比「删完全相同的重复」更进一步：值可以不同，只要被后面的声明彻底遮蔽。
正因为更激进，每批都必须用 tools/verify_css_equiv.py 证明 diffs=0 才算成功。

用法:
  python tools/collapse_css.py            # 只读统计
  python tools/collapse_css.py --apply    # 真删（只删死亡声明，保留胜出者）
  python tools/collapse_css.py --sel sf-card-act-btn   # 只处理匹配的选择器
"""
import argparse
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, 'starfield.html')


def strip_comments_map(text):
    out, omap = [], []
    i, n = 0, len(text)
    while i < n:
        if text.startswith('/*', i):
            j = text.find('*/', i + 2)
            i = (j + 2) if j >= 0 else n
            continue
        out.append(text[i])
        omap.append(i)
        i += 1
    return ''.join(out), omap


def find_style_blocks(text):
    spans = []
    for m in re.finditer(r'<style([^>]*)>(.*?)</style>', text, re.S):
        mid = re.search(r'id\s*=\s*"([^"]+)"', m.group(1))
        spans.append((mid.group(1) if mid else '(no-id)', m.start(2), m.end(2)))
    return spans


def parse_rules(text, lo, hi):
    seg = text[lo:hi]
    clean, omap = strip_comments_map(seg)
    rules = []
    i, n, buf = 0, len(clean), ''
    stack = []
    while i < n:
        c = clean[i]
        if c == '{':
            head = buf.strip()
            buf = ''
            if head.startswith('@'):
                stack.append(head)
                i += 1
                continue
            depth, j = 1, i + 1
            while j < n and depth > 0:
                if clean[j] == '{':
                    depth += 1
                elif clean[j] == '}':
                    depth -= 1
                j += 1
            if head:
                bs = lo + omap[i + 1] if i + 1 < len(omap) else lo + i + 1
                be = lo + omap[j - 1] if (j - 1) < len(omap) else lo + j - 1
                rules.append((re.sub(r'\s+', ' ', head.strip()), bs, be, ' | '.join(stack)))
            i = j
            continue
        if c == '}':
            buf = ''
            if stack:
                stack.pop()
        else:
            buf += c
        i += 1
    return rules


def parse_decls(text, lo, hi):
    out = []
    cursor = lo
    for chunk in text[lo:hi].split(';'):
        start = cursor
        end = min(cursor + len(chunk) + 1, hi)
        cursor = cursor + len(chunk) + 1
        if ':' not in chunk:
            continue
        k, v = chunk.split(':', 1)
        k = k.strip().lower()
        v = v.strip()
        if not k or k.startswith('@') or not v:
            continue
        out.append((k, v, '!important' in v.lower(), start, end))
    return out


def analyze(sel_filters=None):
    with open(MAIN, 'rb') as fh:
        raw = fh.read()
    text = raw.decode('utf-8', 'surrogateescape')
    blocks = find_style_blocks(text)
    groups = {}
    for bidx, (bid, lo, hi) in enumerate(blocks):
        for rorder, (sel, bs, be, ctx) in enumerate(parse_rules(text, lo, hi)):
            if sel_filters and not any(s in sel for s in sel_filters):
                continue
            decls = parse_decls(text, bs, be)
            for dorder, d in enumerate(decls):
                groups.setdefault((ctx, sel), []).append((bidx, rorder, dorder, bid) + d)
    dead = []
    kept = []
    for key, items in groups.items():
        items.sort(key=lambda x: (x[0], x[1], x[2]))
        # it = (bidx, rorder, dorder, block_id, prop, value, imp, start, end)
        props = {}
        for it in items:
            props.setdefault(it[4], []).append(it)
        for prop, lst in props.items():
            imps = [x for x in lst if x[6]]
            winner = imps[-1] if imps else lst[-1]
            for it in lst:
                if it is winner:
                    kept.append((key, prop, it[5], it[6]))
                else:
                    dead.append({'ctx': key[0], 'sel': key[1], 'prop': prop,
                                 'value': it[5], 'imp': it[6], 'block': it[3],
                                 'start': it[7], 'end': it[8],
                                 'winner_value': winner[5], 'winner_imp': winner[6]})
    return raw, text, dead, kept


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--sel', default=None, help='逗号分隔，匹配选择器子串')
    ap.add_argument('--limit-group', type=int, default=0, help='只处理死亡声明数 >= 该值的组')
    args = ap.parse_args()
    sels = [s.strip() for s in (args.sel or '').split(',') if s.strip()]
    raw, text, dead, kept = analyze(sels)
    print('kept declarations :', len(kept))
    print('dead declarations :', len(dead))
    by_sel = {}
    for d in dead:
        by_sel[d['sel']] = by_sel.get(d['sel'], 0) + 1
    for sel, n in sorted(by_sel.items(), key=lambda kv: -kv[1])[:15]:
        print('  %-64s %d' % (sel[:64], n))
    if not args.apply:
        print('\n(dry run) rerun with --apply')
        return 0
    spans = sorted([(d['start'], d['end']) for d in dead], reverse=True)
    out = text
    removed = 0
    for s, e in spans:
        removed += len(out[s:e].encode('utf-8', 'surrogateescape'))
        out = out[:s] + out[e:]
    data = out.encode('utf-8', 'surrogateescape')
    with open(MAIN, 'wb') as fh:
        fh.write(data)
    print('\napplied: %d dead declarations removed, %d bytes; file %d -> %d'
          % (len(spans), removed, len(raw), len(data)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
