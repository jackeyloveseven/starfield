# -*- coding: utf-8 -*-
"""tools/audit_copy_280.py -- strict QA gate for src/data/codex-280.json.

Gates
  1) AI-cliche blacklist: 67 Chinese terms + 25 English terms, any hit = FAIL.
  2) Text uniqueness: char 3-gram Jaccard over observation+signal < 0.35 for every
     pair; word-level Jaccard over name_en < 0.35; no shared 8-char CJK substring
     between any two entries (template-copy detector).
  3) Length: name_zh <= 10 Chinese chars, observation <= 36, signal <= 44.
  4) Schema and coverage: unique ids, 3 numeric physical tags per entry,
     7 planet types x 10 manifestations x 4 forms = 280 slots, every slot once.

Usage
  python tools/audit_copy_280.py
  python tools/audit_copy_280.py --self-test
  python tools/audit_copy_280.py --data <path> --allow-partial --verbose

Exit code 0 = PASS, 1 = FAIL. stdout is ASCII only.
"""

import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DATA = os.path.join(ROOT, 'src', 'data', 'codex-280.json')

FIELDS = ('id', 'type_id', 'manif_id', 'form', 'name_zh', 'name_en', 'tags',
          'observation', 'signal')

TYPE_IDS = ('ocean', 'lava', 'forest', 'city', 'ice', 'desert', 'gas')
MANIF_IDS = ('skimming_water', 'mothership_fleet', 'protoss_crystal',
             'zerg_biomorphic', 'earth_egg', 'cyber_metropolis', 'dune_arrakis',
             'shattered_cataclysm', 'super_storm', 'dark_void')
FORM_IDS = ('nascent', 'mature', 'declining', 'anomalous')

LIMITS = {'name_zh': 10, 'observation': 36, 'signal': 44}
TOTAL_LIMITS = {'name_zh': 12, 'observation': 46, 'signal': 54}
NGRAM_N = 3
NGRAM_LIMIT = 0.35
TEMPLATE_N = 8
EXPECT_COUNT = 280

BLACKLIST_ZH = (
    '令人', '震撼', '浩瀚', '无垠', '神秘', '奇妙', '壮丽', '壮美', '绝美', '唯美',
    '仿佛', '宛如', '犹如', '宛若', '诉说', '展现', '彰显', '诠释', '见证', '交织',
    '勾勒', '谱写', '赋予', '承载', '充满', '无尽可能', '深邃', '幽邃', '静谧', '瑰丽',
    '璀璨', '熠熠', '夺目', '恢弘', '磅礴', '诗意', '浪漫', '奇迹', '史诗', '无与伦比',
    '叹为观止', '美轮美奂', '如梦似幻', '不可思议', '神秘莫测', '鬼斧神工', '极致', '完美',
    '和谐', '低语', '呢喃', '脉搏', '心跳', '呼吸', '沉睡', '苏醒', '孕育', '守护',
    '呼唤', '辽阔', '星海', '蔚蓝', '流连', '摄人心魄', '荡气回肠', '心驰神往', '震撼人心',
)

BLACKLIST_EN = (
    'breathtaking', 'aweinspiring', 'awe', 'majestic', 'ethereal', 'otherworldly',
    'mysterious', 'testament', 'whisper', 'whispers', 'shimmer', 'shimmering',
    'sublime', 'enchanting', 'haunting', 'cosmic', 'timeless', 'eternal', 'beauty',
    'dazzling', 'glorious', 'wonder', 'wondrous', 'splendor', 'majesty',
)

_CJK_RANGES = ((0x3400, 0x4dbf), (0x4e00, 0x9fff), (0xf900, 0xfaff))


def _char_class(extra):
    return '[' + ''.join('%s-%s' % (chr(a), chr(b)) for a, b in _CJK_RANGES) + extra + ']'


CJK = re.compile(_char_class(''))
KEEP = re.compile(_char_class('A-Za-z0-9'))
WORD = re.compile('[a-z0-9]+')
DIGIT = re.compile('[0-9]')


def cjk_len(s):
    return len(CJK.findall(s)) if isinstance(s, str) else 0


def norm_chars(s):
    return ''.join(KEEP.findall(s)) if isinstance(s, str) else ''


def ngram_set(seq, n):
    return {seq[i:i + n] for i in range(len(seq) - n + 1)}


def word_set(s):
    return set(WORD.findall(s.lower())) if isinstance(s, str) else set()


def ascii_escape(s):
    if not isinstance(s, str):
        return repr(s)
    return s.encode('unicode_escape').decode('ascii')


def pairwise_max(sets, limit):
    best = 0.0
    pair = (-1, -1)
    over = 0
    n = len(sets)
    for i in range(n):
        a = sets[i]
        if not a:
            continue
        for j in range(i + 1, n):
            b = sets[j]
            if not b:
                continue
            inter = len(a & b)
            if not inter:
                continue
            sim = inter / float(len(a) + len(b) - inter)
            if sim > best:
                best = sim
                pair = (i, j)
            if sim >= limit:
                over += 1
    return best, pair, over


def shared_ngram_index(seqs, n):
    idx = {}
    for i, s in enumerate(seqs):
        for g in ngram_set(s, n):
            idx.setdefault(g, []).append(i)
    hits = []
    for g, owners in idx.items():
        if len(owners) > 1:
            hits.append((g, owners))
    return hits


def load_entries(path):
    with open(path, 'r', encoding='utf-8') as f:
        raw = json.load(f)
    if isinstance(raw, dict):
        entries = raw.get('entries')
        meta = dict((k, v) for k, v in raw.items() if k != 'entries')
    else:
        entries = raw
        meta = {}
    if entries is None:
        raise ValueError('JSON has no entries array')
    return entries, meta


def audit(entries, allow_partial=False, expect_count=EXPECT_COUNT):
    problems = []
    metrics = {'entries': len(entries) if isinstance(entries, list) else 0}
    if not isinstance(entries, list):
        return {'pass': False,
                'problems': [('schema', 'entries must be a list')],
                'metrics': metrics}

    ids = []
    names_zh = []
    names_en = []
    slots = []
    trigrams = []
    words = []
    char_seqs = []
    max_obs_cjk = 0
    max_sig_cjk = 0
    blacklist_hits = 0
    max_tags = 0

    for idx, e in enumerate(entries):
        if not isinstance(e, dict):
            problems.append(('schema', '#%03d not an object' % idx))
            trigrams.append(set())
            words.append(set())
            char_seqs.append('')
            continue
        label = e.get('id') if isinstance(e.get('id'), str) and e.get('id') else '#%03d' % idx
        for f in FIELDS:
            if f not in e:
                problems.append(('schema', label + ' missing ' + f))
        obs = e.get('observation') if isinstance(e.get('observation'), str) else ''
        sig = e.get('signal') if isinstance(e.get('signal'), str) else ''
        nz = e.get('name_zh') if isinstance(e.get('name_zh'), str) else ''
        ne = e.get('name_en') if isinstance(e.get('name_en'), str) else ''
        tags = e.get('tags') if isinstance(e.get('tags'), list) else []

        # ---- length -----------------------------------------------------
        if cjk_len(nz) > LIMITS['name_zh']:
            problems.append(('length', label + ' name_zh cjk=' + str(cjk_len(nz))))
        if len(nz) > TOTAL_LIMITS['name_zh']:
            problems.append(('length', label + ' name_zh total=' + str(len(nz))))
        oc = cjk_len(obs)
        sc = cjk_len(sig)
        max_obs_cjk = max(max_obs_cjk, oc)
        max_sig_cjk = max(max_sig_cjk, sc)
        if oc > LIMITS['observation']:
            problems.append(('length', label + ' observation cjk=' + str(oc)))
        if len(obs) > TOTAL_LIMITS['observation']:
            problems.append(('length', label + ' observation total=' + str(len(obs))))
        if sc > LIMITS['signal']:
            problems.append(('length', label + ' signal cjk=' + str(sc)))
        if len(sig) > TOTAL_LIMITS['signal']:
            problems.append(('length', label + ' signal total=' + str(len(sig))))
        if not obs.strip():
            problems.append(('length', label + ' empty observation'))
        if not sig.strip():
            problems.append(('length', label + ' empty signal'))

        # ---- tags: 3 physical-parameter tags carrying a number -----------
        max_tags = max(max_tags, len(tags))
        if len(tags) != 3:
            problems.append(('tags', label + ' tags=' + str(len(tags)) + ' want 3'))
        for t in tags:
            if not isinstance(t, str) or not t.strip():
                problems.append(('tags', label + ' bad tag ' + ascii_escape(t)))
                continue
            if len(t) > 20:
                problems.append(('tags', label + ' tag too long ' + ascii_escape(t)))
            if not DIGIT.search(t):
                problems.append(('tags', label + ' tag has no number ' + ascii_escape(t)))

        # ---- blacklist ---------------------------------------------------
        text = '|'.join([nz, obs, sig, ' '.join([t for t in tags if isinstance(t, str)])])
        for w in BLACKLIST_ZH:
            if w in text:
                blacklist_hits += 1
                problems.append(('blacklist', label + ' zh=' + ascii_escape(w)))
        tokens = WORD.findall(ne.lower())
        for w in BLACKLIST_EN:
            if w in tokens:
                blacklist_hits += 1
                problems.append(('blacklist', label + ' en=' + w))

        # ---- collect for n-gram gates ------------------------------------
        ids.append(e.get('id'))
        names_zh.append(nz)
        names_en.append(ne)
        seq = norm_chars(obs + sig)
        char_seqs.append(seq)
        trigrams.append(ngram_set(seq, NGRAM_N))
        words.append(word_set(ne))

        t_id = e.get('type_id')
        m_id = e.get('manif_id')
        f_id = e.get('form')
        if t_id not in TYPE_IDS:
            problems.append(('schema', label + ' bad type_id ' + ascii_escape(t_id)))
        if m_id not in MANIF_IDS:
            problems.append(('schema', label + ' bad manif_id ' + ascii_escape(m_id)))
        if f_id not in FORM_IDS:
            problems.append(('schema', label + ' bad form ' + ascii_escape(f_id)))
        if t_id in TYPE_IDS and m_id in MANIF_IDS and f_id in FORM_IDS:
            slots.append((t_id, m_id, f_id))

    # ---- id / name uniqueness -------------------------------------------
    seen = {}
    for i, v in enumerate(ids):
        if not isinstance(v, str) or not v:
            problems.append(('id_dup', '#%03d empty id' % i))
            continue
        if v in seen:
            problems.append(('id_dup', ascii_escape(v) + ' duplicated'))
        seen[v] = i
    for label, values in (('name_zh', names_zh), ('name_en', names_en)):
        seen_name = {}
        for i, v in enumerate(values):
            if not v:
                continue
            if v in seen_name:
                problems.append(('name_dup', label + ' ' + ascii_escape(v) + ' duplicated'))
            seen_name[v] = i

    # ---- coverage --------------------------------------------------------
    expected = set()
    for t in TYPE_IDS:
        for m in MANIF_IDS:
            for f in FORM_IDS:
                expected.add((t, m, f))
    have = set(slots)
    counts = {}
    for s in slots:
        counts[s] = counts.get(s, 0) + 1
    dupes = [s for s, c in counts.items() if c > 1]
    for s in sorted(dupes):
        problems.append(('coverage', 'slot repeated %s/%s/%s' % s))
    metrics['slots_have'] = len(have)
    metrics['slots_expected'] = len(expected)
    metrics['ecologies_have'] = len(set((t, m) for t, m, f in have))
    metrics['ecologies_expected'] = 70
    if not allow_partial:
        if len(entries) != expect_count:
            problems.append(('coverage', 'entries=' + str(len(entries)) + ' want ' + str(expect_count)))
        missing = expected - have
        if missing:
            sample = sorted(missing)[:8]
            problems.append(('coverage', 'missing slots ' + str(len(missing)) + ' e.g. ' + repr(sample)))
        extra = have - expected
        if extra:
            problems.append(('coverage', 'illegal slots ' + repr(sorted(extra)[:5])))

    # ---- n-gram gates ----------------------------------------------------
    sim3, pair3, over3 = pairwise_max(trigrams, NGRAM_LIMIT)
    metrics['ngram_max'] = round(sim3, 4)
    metrics['ngram_over'] = over3
    if pair3[0] >= 0:
        metrics['ngram_pair'] = (ids[pair3[0]], ids[pair3[1]])
    if over3:
        problems.append(('ngram3', 'pairs>=%.2f: %d, max %.4f (%s vs %s)' % (
            NGRAM_LIMIT, over3, sim3,
            ascii_escape(ids[pair3[0]]), ascii_escape(ids[pair3[1]]))))

    simw, pairw, overw = pairwise_max(words, NGRAM_LIMIT)
    metrics['word_max'] = round(simw, 4)
    metrics['word_over'] = overw
    if pairw[0] >= 0:
        metrics['word_pair'] = (ids[pairw[0]], ids[pairw[1]])
    if overw:
        problems.append(('word_ngram', 'pairs>=%.2f: %d, max %.4f (%s vs %s)' % (
            NGRAM_LIMIT, overw, simw,
            ascii_escape(ids[pairw[0]]), ascii_escape(ids[pairw[1]]))))

    hits8 = shared_ngram_index(char_seqs, TEMPLATE_N)
    metrics['shared_8gram'] = len(hits8)
    if hits8:
        g, owners = hits8[0]
        problems.append(('ngram8', 'shared 8-char substrings: %d, first "%s" in %s' % (
            len(hits8), ascii_escape(g), ascii_escape(', '.join(ids[o] for o in owners[:4])))))

    idx6 = shared_ngram_index(char_seqs, 6)
    metrics['shared_6gram'] = len(idx6)
    metrics['max_obs_cjk'] = max_obs_cjk
    metrics['max_sig_cjk'] = max_sig_cjk
    metrics['blacklist_hits'] = blacklist_hits
    metrics['max_tags'] = max_tags
    metrics['problems'] = problems
    rep = {
        'pass': len(problems) == 0,
        'problems': problems,
        'metrics': metrics,
        'entries': entries,
        'ids': ids,
    }
    return rep


GATE_ORDER = ('schema', 'id_dup', 'name_dup', 'length', 'tags', 'blacklist',
              'ngram3', 'word_ngram', 'ngram8', 'coverage')


def print_report(rep, data_path, verbose=False, max_report=12):
    m = rep['metrics']
    print('[data] ' + data_path)
    print('[entries] %d (expect %d)' % (m.get('entries', 0), EXPECT_COUNT))
    by_code = {}
    for code, msg in rep['problems']:
        by_code.setdefault(code, []).append(msg)
    for code in GATE_ORDER:
        msgs = by_code.get(code, [])
        status = 'PASS' if not msgs else 'FAIL'
        print('[%s] %-13s %s' % (status, code, msgs[0] if msgs else ''))
        if msgs and verbose:
            for msg in msgs[1:max_report]:
                print('       ' + msg)
            if len(msgs) > max_report:
                print('       ... and %d more' % (len(msgs) - max_report))
    print('[metric] ngram3 max jaccard   %.4f (limit %.2f)' % (m.get('ngram_max', 0.0), NGRAM_LIMIT))
    if m.get('ngram_pair'):
        print('[metric] ngram3 closest pair  %s vs %s' % m['ngram_pair'])
    print('[metric] word max jaccard     %.4f (limit %.2f)' % (m.get('word_max', 0.0), NGRAM_LIMIT))
    if m.get('word_pair'):
        print('[metric] word closest pair    %s vs %s' % m['word_pair'])
    print('[metric] shared 8-grams       %d' % m.get('shared_8gram', 0))
    print('[metric] shared 6-grams info  %d' % m.get('shared_6gram', 0))
    print('[metric] observation max cjk  %d (limit %d)' % (m.get('max_obs_cjk', 0), LIMITS['observation']))
    print('[metric] signal max cjk       %d (limit %d)' % (m.get('max_sig_cjk', 0), LIMITS['signal']))
    print('[metric] blacklist hits       %d (zh %d + en %d terms)' % (
        m.get('blacklist_hits', 0), len(BLACKLIST_ZH), len(BLACKLIST_EN)))
    print('[metric] coverage slots       %d/%d, ecologies %d/%d' % (
        m.get('slots_have', 0), m.get('slots_expected', 0),
        m.get('ecologies_have', 0), m.get('ecologies_expected', 0)))
    print('RESULT: ' + ('PASS' if rep['pass'] else 'FAIL'))
    return rep['pass']


# --------------------------------------------------------------------------
# self-test
# --------------------------------------------------------------------------

def _mk(eid, t, m, f, nz, ne, tags, obs, sig):
    return {'id': eid, 'type_id': t, 'manif_id': m, 'form': f, 'name_zh': nz,
            'name_en': ne, 'tags': list(tags), 'observation': obs, 'signal': sig}


def _clean_corpus():
    return [
        _mk('c280-t-ocean-skimming_water-nascent', 'ocean', 'skimming_water', 'nascent',
            '潮生之海', 'First Tide Line', ['潮高 44m', '周期 6.1h', '盐度 3.4%'],
            '涌浪初起，白线沿南纬三十一度未合拢。', '中继 2B：白线合拢前声呐丢了底。'),
        _mk('c280-t-ocean-skimming_water-mature', 'ocean', 'skimming_water', 'mature',
            '熔流海沟', 'Molten Trench', ['热流 3.1GW', '水温 61C', '硫 1.8%'],
            '海沟底热流 3.1 吉瓦，水温 61 度，硫味压过盐味。', '呼号铁锚：沟底在冒泡，气泡带油膜。'),
        _mk('c280-t-ice-earth_egg-declining', 'ice', 'earth_egg', 'declining',
            '雪球陆影', 'Snowball Landmass', ['冰盖 94%', '反照 0.81', '氧 9%'],
            '冰盖覆住九成四陆地，反照率 0.81，大气氧降到 9%。', '撤离 4：冰面下压着城市轮廓，灯全黑。'),
        _mk('c280-t-gas-super_storm-anomalous', 'gas', 'super_storm', 'anomalous',
            '静止风眼', 'Still Eye', ['眼径 260km', '风速 0', '持续 19d'],
            '风眼扩到二百六十公里，眼内风速为零，已静止十九天。', '深海站：眼中心发低频，功率 3 吉瓦。'),
        _mk('c280-t-desert-dune_arrakis-mature', 'desert', 'dune_arrakis', 'mature',
            '香料沙脊', 'Spice Ridge', ['脊高 90m', '香料 0.7%', '风速 31m/s'],
            '沙脊高九十米，香料含量 0.7%，风速三十一米每秒。', '采掘 5：脊线在挪，昨天的标桩埋了。'),
        _mk('c280-t-city-cyber_metropolis-nascent', 'city', 'cyber_metropolis', 'nascent',
            '骨架初焊', 'First Skeleton', ['环段 3', '焊缝 4.1km', '功率 0.7TW'],
            '三段外骨架刚焊上赤道，焊缝总长 4.1 公里。', '工务 2：焊缝里夹着不是我们的钢。'),
        _mk('c280-t-forest-zerg_biomorphic-nascent', 'forest', 'zerg_biomorphic', 'nascent',
            '菌膜初覆', 'First Biofilm', ['覆盖 0.4%', '膜厚 3cm', '孢子 900/m3'],
            '紫菌膜只覆了零点四成林冠，厚三厘米，孢子密。', '检疫 1：膜下鸟群还在飞，只是不成群。'),
        _mk('c280-t-lava-protoss_crystal-declining', 'lava', 'protoss_crystal', 'declining',
            '晶裂退色', 'Fading Prism', ['裂纹 9km', '透光 0.31', '余能 4%'],
            '主塔裂开九公里，透光率跌到零点三一，余能四。', '监理会：塔在退色，六天内搬完档案。'),
    ]


def self_test():
    results = []

    def check(label, want_fail, rep, want_code=None):
        failed = not rep['pass']
        ok = failed == want_fail
        codes = set(code for code, _ in rep['problems'])
        if want_code is not None:
            ok = ok and (want_code in codes)
        results.append((label, ok, want_fail, failed, sorted(codes)))
        return ok

    base = json.loads(json.dumps(_clean_corpus()))
    check('clean corpus passes', False, audit(base, allow_partial=True))

    # plagiarism 1: identical observation and signal copied from another entry
    copy1 = json.loads(json.dumps(base))
    copy1[1]['observation'] = base[0]['observation']
    copy1[1]['signal'] = base[0]['signal']
    check('plagiarism identical is FAIL', True, audit(copy1, allow_partial=True), 'ngram3')

    # plagiarism 2: one character swapped, everything else copied
    copy2 = json.loads(json.dumps(base))
    obs = base[2]['observation']
    copy2[3]['observation'] = obs[:-1] + '礁'
    copy2[3]['signal'] = base[2]['signal']
    check('plagiarism near-copy is FAIL', True, audit(copy2, allow_partial=True), 'ngram3')

    # blacklist
    bad = json.loads(json.dumps(base))
    bad[0]['observation'] = '潮峰高耸，令人惊叹，读数停在四十四米。'
    check('AI cliche is FAIL', True, audit(bad, allow_partial=True), 'blacklist')

    # length
    bad = json.loads(json.dumps(base))
    bad[0]['observation'] = '潮' * 45
    check('observation over 36 chars is FAIL', True, audit(bad, allow_partial=True), 'length')

    # id duplicate
    bad = json.loads(json.dumps(base))
    bad[1]['id'] = bad[0]['id']
    check('duplicate id is FAIL', True, audit(bad, allow_partial=True), 'id_dup')

    # illegal form
    bad = json.loads(json.dumps(base))
    bad[0]['form'] = 'ghost'
    check('illegal form is FAIL', True, audit(bad, allow_partial=True), 'schema')

    # tag without a physical number
    bad = json.loads(json.dumps(base))
    bad[0]['tags'] = ['潮高', '周期 6.1h', '盐度 3.4%']
    check('tag without number is FAIL', True, audit(bad, allow_partial=True), 'tags')

    # english name near-duplicate words
    bad = json.loads(json.dumps(base))
    bad[2]['name_en'] = 'Still Eye Rising'
    bad[3]['name_en'] = 'Still Eye'
    check('english name copy is FAIL', True, audit(bad, allow_partial=True), 'word_ngram')

    # coverage: 280 slots required when allow_partial is off
    rep = audit(base, allow_partial=False)
    check('incomplete 280 coverage is FAIL', True, rep, 'coverage')

    ok = all(r[1] for r in results)
    print('SELF-TEST (%d cases)' % len(results))
    for label, good, want_fail, failed, codes in results:
        print('  [%s] %-42s expect_fail=%-5s detected=%-5s codes=%s' % (
            'PASS' if good else 'FAIL', label, want_fail, failed, ','.join(codes)))
    print('SELF-TEST RESULT: ' + ('PASS (%d/%d)' % (sum(1 for r in results if r[1]), len(results))
                                  if ok else 'FAIL'))
    return ok


def main(argv=None):
    ap = argparse.ArgumentParser(description='Strict QA gate for codex-280.json')
    ap.add_argument('--data', default=DEFAULT_DATA, help='path to codex-280.json')
    ap.add_argument('--self-test', action='store_true', help='run detector self-test')
    ap.add_argument('--allow-partial', action='store_true', help='skip 280-slot coverage gate')
    ap.add_argument('--verbose', action='store_true', help='print every violation (ascii-escaped)')
    ap.add_argument('--max-report', type=int, default=12, help='violations printed per gate')
    args = ap.parse_args(argv)

    if args.self_test:
        return 0 if self_test() else 1

    if not os.path.exists(args.data):
        print('[FAIL] data file not found: ' + args.data)
        return 1
    try:
        entries, meta = load_entries(args.data)
    except Exception as exc:
        print('[FAIL] cannot parse data: ' + str(exc))
        return 1
    print('[schema] ' + str(meta.get('schema', '(none)')))
    print('[count-meta] ' + str(meta.get('count', '(none)')))
    rep = audit(entries, allow_partial=args.allow_partial)
    ok = print_report(rep, args.data, verbose=args.verbose, max_report=args.max_report)
    if args.allow_partial:
        print('[note] --allow-partial: 280-slot coverage gate skipped')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
