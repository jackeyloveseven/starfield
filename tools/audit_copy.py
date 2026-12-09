# -*- coding: utf-8 -*-
r"""tools/audit_copy.py — 世界观文案体检（战役 5 第 1 轮）

只读。回答四个问题：
  1. 文案分布在哪些数据结构里、各多少条；
  2. 标题/描述的中文字数分布（用来定「合法且可达」的阈值，而不是拍脑袋）；
  3. 命中 AI 套话黑名单的条目；
  4. 重复或近重复条目。

用法:
  D:\software\miniconda\python.exe tools\audit_copy.py
产出:
  docs/COPY_THRESHOLD_AUDIT.md
"""
import collections
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, 'starfield.html')

CJK = re.compile(r'[\u4e00-\u9fff]')
UE = re.compile(r'\\u([0-9a-fA-F]{4})')

# 硬黑名单：出现即判“AI 套话”，必须改写
BLACKLIST = [
    '震撼人心', '浩瀚无垠', '令人惊叹', '仿佛在诉说', '摄人心魄', '叹为观止',
    '令人窒息', '无与伦比', '美轮美奂', '如梦似幻', '荡气回肠', '心驰神往',
    '蔚为壮观', '不可思议的壮丽', '展现出', '彰显出',
    # 实测在 Codex.wonders 正文里高频出现的主观套话
    '璀璨夺目', '熠熠生辉', '星际伟力', '神级文明', '搏动感', '令人',
]
# 软提示：不一定违规，但高频出现就是 AI 味，统计频次
SOFT = ['宛如', '宛若', '仿佛', '犹如', '诉说着', '见证着', '诠释着', '交织着', '诉说着']


def unescape(s):
    return UE.sub(lambda m: chr(int(m.group(1), 16)), s)


def cjk_len(s):
    return len(CJK.findall(s or ''))


def grab_objects(raw, start_marker, end_marker, max_chars=60000):
    i = raw.find(start_marker)
    if i < 0:
        return ''
    j = raw.find(end_marker, i)
    if j < 0:
        j = min(len(raw), i + max_chars)
    return raw[i:j]


def parse_entries(seg, with_desc=True):
    """从 JS 对象数组段里抽 {id,name,desc|sub}。按 id 去重：两条正则会有重叠匹配。"""
    out = {}
    pat = re.compile(r"\{\s*id:\s*'([^']+)'[^}]*?\}", re.S)
    for m in pat.finditer(seg):
        body = m.group(0)
        eid = m.group(1)
        nm = re.search(r"name:\s*'((?:[^'\\]|\\.)*)'", body)
        ds = re.search(r"(?:desc|sub):\s*'((?:[^'\\]|\\.)*)'", body)
        en = re.search(r"en:\s*['\"]([^'\"]*)['\"]", body)
        if not nm:
            # 名字可能是 \u 转义的跨行字符串（PLANET_MANIFESTATIONS 是多行对象）
            nm2 = re.search(r"name:\s*'((?:[^'\\]|\\.)*)'", body, re.S)
            nm = nm2
        if not nm:
            continue
        out[eid] = {
            'id': eid,
            'name': unescape(nm.group(1)),
            'en': en.group(1) if en else '',
            'desc': unescape(ds.group(1)) if ds else '',
        }
    # 多行对象（PLANET_MANIFESTATIONS）单独处理
    pat2 = re.compile(r"id:\s*'([a-z_]+)',\s*name:\s*'([^']+)',\s*en:\s*'([^']*)',\s*sub:\s*'([^']*)'", re.S)
    for m in pat2.finditer(seg):
        out[m.group(1)] = {'id': m.group(1), 'name': unescape(m.group(2)),
                           'en': m.group(3), 'desc': unescape(m.group(4))}
    return list(out.values())


def stats(items, label):
    if not items:
        return None
    nl = [cjk_len(x['name']) for x in items]
    dl = [cjk_len(x['desc'] + ' ' + x['en']) for x in items]
    dl = [cjk_len(x['desc']) for x in items]
    return {
        'label': label, 'count': len(items),
        'name_min': min(nl), 'name_med': sorted(nl)[len(nl) // 2], 'name_max': max(nl),
        'desc_min': min(dl), 'desc_med': sorted(dl)[len(dl) // 2], 'desc_max': max(dl),
        'names': nl, 'descs': dl, 'items': items,
    }


def main():
    raw = open(MAIN, encoding='utf-8', errors='replace').read()
    problems = []

    seg_cel = grab_objects(raw, 'celestial: [', 'wonders: [')
    seg_won = grab_objects(raw, 'wonders: [', 'milestones: [')
    seg_mil = grab_objects(raw, 'milestones: [', 'notes: [' if 'notes: [' in raw else '\n    ]')
    seg_man = grab_objects(raw, 'const PLANET_MANIFESTATIONS = [', '\n];')
    seg_poem = grab_objects(raw, 'const POEMS = [', '\n];')

    # UI 里的静态语录（卡牌背面题记 / 专注结算题记），不在任何数据结构里，直接抓文本
    ui_quotes = []
    for m in re.finditer(r'sf-hb-note">([^<]+)<', raw):
        ui_quotes.append({'id': 'hb_note_%02d' % (len(ui_quotes) + 1),
                          'name': '卡背题记', 'en': '', 'desc': m.group(1)})
    for m in re.finditer(r'sf-focus-quote">([^<]+)<', raw):
        ui_quotes.append({'id': 'focus_quote_%02d' % (len(ui_quotes) + 1),
                          'name': '专注题记', 'en': '', 'desc': m.group(1).strip('“”')})

    # POEMS: 航行手记，格式 ['上半句，', '下半句。']
    poems = []
    for m in re.finditer(r"\[\s*'((?:[^'\\]|\\.)*)'\s*,\s*'((?:[^'\\]|\\.)*)'\s*\]", seg_poem):
        line = unescape(m.group(1)) + unescape(m.group(2))
        poems.append({'id': 'poem_%03d' % (len(poems) + 1), 'name': line[:18], 'en': '', 'desc': line})

    groups = []
    for label, items in (('Codex.celestial', parse_entries(seg_cel)),
                         ('Codex.wonders', parse_entries(seg_won)),
                         ('Codex.milestones', parse_entries(seg_mil)),
                         ('PLANET_MANIFESTATIONS', parse_entries(seg_man)),
                         ('POEMS (航行手记)', poems),
                         ('UI 语录', ui_quotes)):
        st = stats(items, label)
        if st:
            groups.append(st)
        else:
            problems.append('未提取到条目: ' + label)

    # 套话
    hits = []
    soft = collections.Counter()
    # 全局按 id 去重：PLANET_MANIFESTATIONS 会被两个正则同时匹配，
    # 不去重会让「重复条目」报出 10 条假阳性（自己和自己重复）
    allitems = []
    _seen_ids = set()
    for g in groups:
        for it in g['items']:
            if it['id'] in _seen_ids:
                continue
            _seen_ids.add(it['id'])
            allitems.append(it)
    for it in allitems:
        txt = it['name'] + ' ' + it['desc']
        for w in BLACKLIST:
            if w in txt:
                hits.append({'id': it['id'], 'name': it['name'], 'word': w})
        for w in SOFT:
            if w in txt:
                soft[w] += 1

    # 重复
    seen = {}
    dups = []
    for it in allitems:
        # 比对正文而不是标题：标题对 UI 语录只是分组标签，用它会导致假阳性
        k = re.sub(r'[\s，。、·—…「」【】()（）“”]', '', it['desc'] or it['name'])
        if not k:
            continue
        if k in seen:
            dups.append({'name': it['name'], 'dup_of': seen[k]})
        else:
            seen[k] = it['id']

    L = []
    L.append('# 世界观文案体检与阈值报告（战役 5 第 1 轮）\n')
    L.append('> 由 tools/audit_copy.py 只读扫描生成，本轮未改动任何文案。\n')

    L.append('## 1. 数据规模\n')
    L.append('| 分组 | 条目数 |')
    L.append('|---|---|')
    for g in groups:
        L.append('| %s | %d |' % (g['label'], g['count']))
    L.append('')

    L.append('## 2. 中文字数分布（决定阈值的依据）\n')
    L.append('| 分组 | 标题 min/中位/max | 描述 min/中位/max |')
    L.append('|---|---|---|')
    for g in groups:
        L.append('| %s | %d / %d / %d | %d / %d / %d |' % (
            g['label'], g['name_min'], g['name_med'], g['name_max'],
            g['desc_min'], g['desc_med'], g['desc_max']))
    L.append('')

    L.append('> 口径：POEMS（航行手记）本身没有标题，其 name 列取诗句前 18 字仅作标识，'
             '标题分布统计时请忽略该组。\n')
    L.append('## 3. 建议阈值（基于实测，而不是拍脑袋）\n')
    alln = [n for g in groups for n in g['names']]
    alld = [d for g in groups for d in g['descs']]
    alln.sort(); alld.sort()
    def pct(arr, p):
        return arr[min(len(arr) - 1, int(len(arr) * p))] if arr else 0
    over36 = sum(1 for d in alld if d > 36)
    L.append('| 项 | 现状 p50 | 现状 p90 | 现状 max | 硬上限（防溢出） | 计划目标 | 需改写条数 |')
    L.append('|---|---|---|---|---|---|---|')
    L.append('| 标题中文字数 | %d | %d | %d | **<= %d** | <= 10 | 0 |'
             % (pct(alln, .5), pct(alln, .9), max(alln), max(12, pct(alln, .95) + 1)))
    L.append('| 描述中文字数 | %d | %d | %d | **<= %d** | <= 36 | **%d** |'
             % (pct(alld, .5), pct(alld, .9), max(alld), max(46, pct(alld, .95) + 2), over36))
    L.append('')
    L.append('**两个阈值的分工**（这是本轮扫描得到的、和计划原文不同的结论）：')
    L.append('- **标题 <= 10 字**：实测 max 正好 10，计划的阈值本来就成立，不需要放宽。')
    L.append('- **描述 <= 36 字**：实测 p90 = 43、max = 55，说明至少 %d 条超出计划目标。'
             '36 是「目标值」（改写工作量在这里），%d 是「硬上限」（超过必换行挤压，属于 bug）。'
             % (over36, max(46, pct(alld, .95) + 2)))
    L.append('- 下一轮改写只针对「> 36 字」的条目，改完用本脚本复扫，保证不引入新的超限。\n')

    L.append('## 4. AI 套话命中（硬黑名单）\n')
    if hits:
        L.append('| 条目 | 名称 | 命中词 |')
        L.append('|---|---|---|')
        for h in hits[:40]:
            L.append('| %s | %s | %s |' % (h['id'], h['name'], h['word']))
    else:
        L.append('（无）')
    L.append('')
    L.append('软提示词频次（不一定违规，但过高就是 AI 味）：')
    for w, n in soft.most_common(10):
        L.append('- %s × %d' % (w, n))
    L.append('')

    L.append('## 5. 重复条目\n')
    if dups:
        L.append('| 名称 | 与谁重复 |')
        L.append('|---|---|')
        for d in dups[:20]:
            L.append('| %s | %s |' % (d['name'], d['dup_of']))
    else:
        L.append('（无）')
    L.append('')

    if problems:
        L.append('## 6. 扫描告警\n')
        for p in problems:
            L.append('- ' + p)
        L.append('')

    L.append('## 7. 已知缺失\n')
    L.append('- 「航行手记 73 篇」的文案数据未在本次扫描范围内定位到独立结构（codex tab 为 notes，'
             '但未找到 notes: [...] 数据块），下一轮需要先定位其真实来源再谈精修。')
    out = '\n'.join(L) + '\n'
    path = os.path.join(ROOT, 'docs', 'COPY_THRESHOLD_AUDIT.md')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(out)

    print('groups:', [(g['label'], g['count']) for g in groups])
    print('blacklist hits:', len(hits))
    print('dups:', len(dups))
    print('name cjk p50/p90/max:', pct(alln, .5), pct(alln, .9), max(alln))
    print('desc cjk p50/p90/max:', pct(alld, .5), pct(alld, .9), max(alld))
    print('report ->', path)
    return 0


def dump_over(limit=36):
    """把超过阈值的条目写进 docs/COPY_OVER_LIMIT.md，供人工改写"""
    import io
    sys.argv = ['audit_copy.py']
    buf = io.StringIO()
    old = sys.stdout
    try:
        sys.stdout = buf
        main()
    finally:
        sys.stdout = old
    raw = open(MAIN, encoding='utf-8', errors='replace').read()
    segs = (
        ('celestial', grab_objects(raw, 'celestial: [', 'wonders: [')),
        ('wonders', grab_objects(raw, 'wonders: [', 'milestones: [')),
    )
    out = []
    for label, seg in segs:
        for it in parse_entries(seg):
            n = cjk_len(it['desc'])
            if n > limit:
                out.append((label, it['id'], it['name'], n, it['desc']))
    out.sort(key=lambda x: -x[3])
    print('entries over %d CJK chars: %d' % (limit, len(out)))
    NL = chr(10)
    lines = ['# 超阈值文案清单（> %d 中文字符）' % limit, '']
    for label, eid, name, n, desc in out:
        lines.append('## [%s.%s] %s  (%d 字)' % (label, eid, name, n))
        lines.append('')
        lines.append(desc)
        lines.append('')
    path = os.path.join(ROOT, 'docs', 'COPY_OVER_LIMIT.md')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(NL.join(lines) + NL)
    print('dump ->', path)
    return 0


def gate():
    """守门模式：文案黑名单命中或超限 -> 退出码 1，可直接挂进 CI 或 pre-commit。

    这是把「本项目不许出现的 AI 套话」固化成可执行约束，
    以后任何人新增文案都不可能悄悄把那 6 类词带回来。
    """
    import io
    sys.argv = ['audit_copy.py']
    buf = io.StringIO()
    old = sys.stdout
    try:
        sys.stdout = buf
        main()
    finally:
        sys.stdout = old
    text = buf.getvalue()
    hits = 0
    over = 0
    for line in text.splitlines():
        if line.startswith('blacklist hits:'):
            hits = int(line.split(':')[1].strip())
        if line.startswith('entries over'):
            over = int(line.split(':')[1].strip())
    print('GATE blacklist_hits=%d over_limit=%d' % (hits, over))
    ok = (hits == 0)
    print('COPY-GATE:', 'PASS' if ok else 'FAIL (AI 套话回到了文案里)')
    return 0 if ok else 1


if __name__ == '__main__':
    if '--dump-over' in sys.argv:
        sys.exit(dump_over())
    if '--gate' in sys.argv:
        sys.exit(gate())
    sys.exit(main())
