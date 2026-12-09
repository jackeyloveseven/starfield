# -*- coding: utf-8 -*-
r"""tools/dedupe_css_inblock.py — 删除「同一个 style 块内、同一选择器+属性被 !important 重复声明」的死代码。

为什么这是最安全的一批：
  CSS 层叠中，同一个块里同一属性的后一条会覆盖前一条。删掉前面的，渲染结果完全等价，
  不涉及跨块优先级，也不会改变任何选择器的特异性。这是可以无脑验证的语义等价改动。

用法:
  python tools/dedupe_css_inblock.py            # 只读，打印将要删除的声明
  python tools/dedupe_css_inblock.py --apply    # 真删（保留最后一条）
"""
import argparse
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, 'starfield.html')
BLOCK_RE = re.compile(rb'<(style|script)([^>]*)>(.*?)</\1>', re.S)


def strip_comments_map(text):
    """返回 (去注释文本, 去注释文本->原文本的偏移映射)"""
    out = []
    omap = []
    i = 0
    n = len(text)
    while i < n:
        if text.startswith('/*', i):
            j = text.find('*/', i + 2)
            if j < 0:
                j = n - 2
            for _ in range(i, j + 2):
                pass
            i = j + 2
            continue
        out.append(text[i])
        omap.append(i)
        i += 1
    return ''.join(out), omap


def find_blocks(text):
    """在 str 文本里定位 style 块 (start_content, end_content)"""
    spans = []
    for m in re.finditer(r'<style([^>]*)>(.*?)</style>', text, re.S):
        spans.append((m.start(2), m.end(2)))
    return spans


def parse_rules_with_pos(text, lo, hi):
    """解析 text[lo:hi] 里的规则，返回 [(sel, body_start, body_end)]，body 用去注释坐标"""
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
    """在原文 text[lo:hi] 里按分号切声明，返回 [(prop, value, imp, start, end)]，end 含分号"""
    out = []
    cursor = lo
    for chunk in text[lo:hi].split(';'):
        start = cursor
        # 关键：end 不能越过 body 边界，否则最后一条声明的删除区间会把规则的右花括号
        # 一起删掉，导致后面的规则被吞进当前规则里（实测会改变 flex/margin 等计算值）。
        end = min(cursor + len(chunk) + 1, hi)
        cursor = cursor + len(chunk) + 1
        if ':' not in chunk:
            continue
        k, v = chunk.split(':', 1)
        k = k.strip().lower()
        v = v.strip()
        if not k:
            continue
        out.append((k, v, '!important' in v.lower(), start, end))
    return out


def analyze():
    """收集 (media, selector, prop, value, important) 完全相同的重复声明，保留最后一处。

    为什么安全：CSS 层叠结果只由「最后一个决定该属性的声明」+ 特异性决定。
    删掉前面那些与最后一条**值完全一样**的声明，最终生效值不变，特异性也不变。
    但 @media 上下文不同的绝不能合并，所以 key 里带 media。
    """
    with open(MAIN, 'rb') as fh:
        raw = fh.read()
    text = raw.decode('utf-8', 'surrogateescape')
    blocks = find_blocks(text)
    groups = {}
    for bidx, (lo, hi) in enumerate(blocks):
        rules = parse_rules_with_pos(text, lo, hi)
        for sel, bs, be, ctx in rules:
            decls = parse_decls(text, bs, be)
            for prop, val, imp, s, e in decls:
                norm = re.sub(r'\s+', ' ', val.strip().lower())
                # ctx 必须进 key：不同 @keyframes 里的同名关键帧、不同 @media 里的同名规则
                # 作用域完全不同，绝不能合并（否则会删掉另一个动画的关键帧）
                key = (bidx, ctx, sel, prop, norm, imp)
                groups.setdefault(key, []).append((s, e, bidx, sel, prop, val, imp, ctx))
    findings = []
    for key, items in groups.items():
        if len(items) < 2:
            continue
        for it in items[:-1]:
            findings.append({
                'block': it[2], 'sel': it[3], 'prop': it[4], 'value': it[5],
                'imp': it[6], 'start': it[0], 'end': it[1], 'ctx': it[7],
            })
    return raw, text, findings


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--apply', action='store_true')
    args = ap.parse_args()
    raw, text, findings = analyze()
    print('exactly-duplicate declarations (same block/selector/prop/value):', len(findings))
    by_sel = {}
    for f in findings:
        by_sel.setdefault(f['sel'], []).append(f['prop'])
    for sel, props in sorted(by_sel.items(), key=lambda kv: -len(kv[1]))[:12]:
        print('  %-58s %s' % (sel[:58], ', '.join(sorted(set(props)))))
    imp_cnt = sum(1 for f in findings if f['imp'])
    print('  of which !important:', imp_cnt)
    if not findings:
        return 0
    if not args.apply:
        print('\n(dry run) rerun with --apply to remove them')
        return 0

    # 从后往前删，偏移不会互相影响
    spans = sorted([(f['start'], f['end']) for f in findings], reverse=True)
    out = text
    removed_bytes = 0
    for s, e in spans:
        removed_bytes += len(out[s:e].encode('utf-8', 'surrogateescape'))
        out = out[:s] + out[e:]
    data = out.encode('utf-8', 'surrogateescape')
    with open(MAIN, 'wb') as fh:
        fh.write(data)
    print('\napplied: removed %d declarations, %d bytes; file %d -> %d'
          % (len(spans), removed_bytes, len(raw), len(data)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
