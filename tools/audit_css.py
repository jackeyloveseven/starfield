# -*- coding: utf-8 -*-
r"""tools/audit_css.py — 只读扫描 starfield.html 的样式块，产出 CSS 债务清单。

不改任何样式。只回答三个问题：
  1. 一共有多少个 <style> 块、各自多大、各有多少 !important；
  2. 哪些选择器在多个块里被重复定义（跨块覆盖的候选）；
  3. 哪些「选择器 + 属性」被 !important 声明了不止一次（真正的互打）。

用法:
  D:\software\miniconda\python.exe tools\audit_css.py
产出:
  docs/CSS_CONSOLIDATION_PLAN.md
"""
import collections
import os
import re
import sys


def strip_comments(t):
    return re.sub(r'/\*.*?\*/', '', t, flags=re.S)


def parse_blocks(html):
    out = []
    for m in re.finditer(r'<style([^>]*)>(.*?)</style>', html, re.S):
        attrs, body = m.group(1), m.group(2)
        mid = re.search(r'id\s*=\s*"([^"]+)"', attrs)
        out.append({
            'id': mid.group(1) if mid else '(no-id)',
            'text': body,
            'chars': len(body),
            'line': html[:m.start()].count('\n') + 1,
        })
    return out


def parse_props(body):
    props = []
    for decl in body.split(';'):
        if ':' not in decl:
            continue
        k, v = decl.split(':', 1)
        k = k.strip().lower()
        v = v.strip()
        if not k or k.startswith('@'):
            continue
        props.append((k, v, '!important' in v.lower()))
    return props


def parse_rules(css_text):
    text = strip_comments(css_text)
    rules = []
    i, n, buf = 0, len(text), ''
    stack = []
    while i < n:
        c = text[i]
        if c == '{':
            head = buf.strip()
            buf = ''
            if head.startswith('@'):
                stack.append(head)
                i += 1
                continue
            depth, j = 1, i + 1
            while j < n and depth > 0:
                if text[j] == '{':
                    depth += 1
                elif text[j] == '}':
                    depth -= 1
                j += 1
            body = text[i + 1:j - 1]
            if head:
                rules.append((head, parse_props(body), ' AND '.join(stack)))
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


def normalize_selector(sel):
    s = re.sub(r'\s+', ' ', sel.strip())
    s = re.sub(r'\s*>\s*', '>', s)
    s = re.sub(r'\s*\+\s*', '+', s)
    s = re.sub(r'\s*~\s*', '~', s)
    return s


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    html = open(os.path.join(root, 'starfield.html'), encoding='utf-8', errors='replace').read()
    blocks = parse_blocks(html)

    sel_blocks = collections.defaultdict(list)
    imp_conflicts = collections.defaultdict(list)
    per_block = []
    total_imp = 0
    total_rules = 0

    for b in blocks:
        rules = parse_rules(b['text'])
        n_imp = 0
        for sel, props, media in rules:
            ns = normalize_selector(sel)
            if b['id'] not in sel_blocks[ns]:
                sel_blocks[ns].append(b['id'])
            for k, v, imp in props:
                if not imp:
                    continue
                n_imp += 1
                imp_conflicts[(ns, k)].append((b['id'], v, media, b['line']))
        total_imp += n_imp
        total_rules += len(rules)
        per_block.append({
            'id': b['id'], 'chars': b['chars'], 'line': b['line'],
            'rules': len(rules), 'imp': n_imp,
        })

    dup = {k: v for k, v in sel_blocks.items() if len(v) >= 2}
    real = {k: v for k, v in imp_conflicts.items() if len(v) >= 2}
    dup_rank = sorted(dup.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    real_rank = sorted(real.items(), key=lambda kv: (-len(kv[1]), kv[0]))

    L = []
    L.append('# CSS 债务清算清单（战役 3 第 1 轮）\n')
    L.append('> 由 tools/audit_css.py 只读扫描生成，本轮未改动任何样式。\n')
    L.append('> 口径：「规则」= 一条 选择器{...}；「!important」= 属性值里带 !important 的声明数。\n')

    L.append('## 1. 总览\n')
    L.append('| 指标 | 值 |')
    L.append('|---|---|')
    L.append('| style 块数 | %d |' % len(blocks))
    L.append('| 规则总数 | %d |' % total_rules)
    L.append('| !important 声明总数 | %d |' % total_imp)
    L.append('| 定义在 >=2 个块里的选择器 | %d |' % len(dup))
    L.append('| 「选择器+属性」被 !important 重复声明 | %d |' % len(real))
    L.append('')

    L.append('## 2. 每个样式块（按 !important 数降序）\n')
    L.append('| id | 起始行 | 字符数 | 规则数 | !important |')
    L.append('|---|---|---|---|---|')
    for b in sorted(per_block, key=lambda x: -x['imp']):
        L.append('| %s | %d | %d | %d | %d |' % (b['id'], b['line'], b['chars'], b['rules'], b['imp']))
    L.append('')

    L.append('## 3. 跨块重复定义的选择器 Top 40\n')
    L.append('| 选择器 | 出现块数 | 涉及块 |')
    L.append('|---|---|---|')
    for sel, ids in dup_rank[:40]:
        L.append('| %s | %d | %s |' % (sel.replace('|', '/')[:60], len(ids), ', '.join(ids[:6])))
    L.append('')

    L.append('## 4. 真正互相覆盖的 !important「选择器+属性」Top 40\n')
    L.append('| 选择器 | 属性 | 次数 | 声明块 |')
    L.append('|---|---|---|---|')
    for (sel, prop), hits in real_rank[:40]:
        L.append('| %s | %s | %d | %s |' % (
            sel.replace('|', '/')[:52], prop, len(hits),
            ', '.join(sorted(set(h[0] for h in hits))[:5])))
    L.append('')

    L.append('## 5. 分批重构建议（风险从低到高）\n')
    L.append('1. **先并「单选择器多 !important」**：同一 (选择器, 属性) 被 3 个以上块 !important 的，'
             '统一到一处定义，其余删除 —— 这批改动语义等价，最容易验证。')
    L.append('2. **再并「卡片动作区 / 卡面底部」两组补丁**：sf-ui-card-actions 与 sf-ui-card-bottom 合并，'
             '每次只动一块，改完立刻跑 guard_starfield.py --ci + verify_mobile_layout.py。')
    L.append('3. **最后动高特异性的 body #sf-hatch 系列**：那批选择器是战役 4 修矮屏卡片时加的，'
             '属于最后一道覆盖，必须最后收，否则中间态会全部失效。')
    L.append('4. **不允许一次性重排**：35 个带 id 的块里，任何一个块的顺序变化都会改变层叠结果，'
             '没有自动化截图对比之前不要动。')
    L.append('')

    L.append('## 6. 高危块（战役 4 实测踩过的坑）\n')
    L.append('- 「sf-ui-v211-holographic-master」：卡片最终形态覆盖层，body #sf-hatch 系列特异性最高，'
             '删任何一条都会让矮屏适配（星球舞台 124→84px）失效。')
    L.append('- 「sf-ui-v207-android-unified」：移动端紧凑化层，.sf-tac-btn / .sc-act-btn 的热区修补就在这里；'
             '不要在 .sc-act-btn 规则里写 display !important（会盖掉 #sf-contract-*-btn 的 display:none，实测踩过）。')
    L.append('- 「sf-ui-touchhide」与「sf-ui-perf」：与 CI 的 .sf-touch-primary-row 契约相关，'
             '改之前先读 tools/verify_cores_and_ui.py。')
    return '\n'.join(L) + '\n', {
        'blocks': len(blocks), 'rules': total_rules, 'imp': total_imp,
        'dup': len(dup), 'real': len(real),
    }


if __name__ == '__main__':
    rep, stats = main()
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = os.path.join(root, 'docs', 'CSS_CONSOLIDATION_PLAN.md')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as fh:
        fh.write(rep)
    print('blocks=%d rules=%d important=%d dup_selectors=%d real_conflicts=%d'
          % (stats['blocks'], stats['rules'], stats['imp'], stats['dup'], stats['real']))
    print('report ->', out)
    sys.exit(0)
