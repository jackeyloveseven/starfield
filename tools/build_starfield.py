# -*- coding: utf-8 -*-
r"""tools/build_starfield.py — starfield.html 的无损拆装与构建管线（战役 3 第 2 轮）

核心思路：先证明「拆开再拼回」字节级完全一致，再允许把块抽离到 src/。
没有这个证明就做抽离，一次拼装失误就可能损坏这个 8.6 MB 的单文件产物。

用法:
  python tools/build_starfield.py verify                     # 只读往返验证（零风险）
  python tools/build_starfield.py extract <id1,id2,...>      # 把指定 id 的块导出到 src/
  python tools/build_starfield.py list                       # 列出所有可提取的块
  python tools/build_starfield.py build [--out PATH]          # 用 src/ 覆盖内容重新构建到新文件

安全约定:
  - 任何模式都不会修改 starfield.html；
  - build 默认写到 starfield.built.html，并且不覆盖已有文件时会打印明确提示；
  - base64 资源块（>= 200KB）默认不导出，避免把 8 MB 二进制塞进 git。
"""
import argparse
import hashlib
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = os.path.join(ROOT, 'starfield.html')
SRC = os.path.join(ROOT, 'src')

BLOCK_RE = re.compile(rb'<(style|script)([^>]*)>(.*?)</\1>', re.S)
ID_RE = re.compile(rb'\bid\s*=\s*"([^"]+)"')
SRC_RE = re.compile(rb'\bsrc\s*=\s*"([^"]+)"')


def read_main():
    with open(MAIN, 'rb') as fh:
        return fh.read()


def split_blocks(raw):
    """把文件拆成 [('raw', None, bytes) | (kind, attrs_bytes, content_bytes)]"""
    parts = []
    last = 0
    for m in BLOCK_RE.finditer(raw):
        if m.start() > last:
            parts.append(('raw', None, raw[last:m.start()]))
        parts.append((m.group(1).decode('ascii'), m.group(2), m.group(3)))
        last = m.end()
    if last < len(raw):
        parts.append(('raw', None, raw[last:]))
    return parts


def join_blocks(parts):
    out = []
    for kind, attrs, content in parts:
        if kind == 'raw':
            out.append(content)
        else:
            k = kind.encode('ascii')
            out.append(b'<' + k + attrs + b'>' + content + b'</' + k + b'>')
    return b''.join(out)


def block_id(attrs):
    if not attrs:
        return ''
    m = ID_RE.search(attrs)
    return m.group(1).decode('utf-8', 'replace') if m else ''


def describe(parts, limit_kb=200):
    rows = []
    idx = {'style': 0, 'script': 0}
    pos = 0
    for i, (kind, attrs, content) in enumerate(parts):
        if kind == 'raw':
            pos += len(content)
            continue
        idx[kind] += 1
        bid = block_id(attrs)
        has_src = bool(SRC_RE.search(attrs or b''))
        size = len(content)
        rows.append({
            'kind': kind,
            'seq': idx[kind],
            'id': bid,
            'has_src': has_src,
            'bytes': size,
            'exportable': (not has_src) and size <= limit_kb * 1024,
            'part_index': i,
        })
        pos += len(content)
    return rows


def sha(b):
    return hashlib.sha256(b).hexdigest()


def cmd_verify(_args):
    raw = read_main()
    parts = split_blocks(raw)
    rebuilt = join_blocks(parts)
    rows = describe(parts)
    n_style = sum(1 for r in rows if r['kind'] == 'style')
    n_script = sum(1 for r in rows if r['kind'] == 'script')
    print('file bytes      :', len(raw))
    print('style blocks    :', n_style)
    print('script blocks   :', n_script)
    print('raw segments    :', sum(1 for p in parts if p[0] == 'raw'))
    print('sha256 original :', sha(raw))
    print('sha256 rebuilt  :', sha(rebuilt))
    ok = (raw == rebuilt)
    print('ROUNDTRIP       :', 'PASS' if ok else 'FAIL')
    if not ok:
        # 定位第一处差异，方便修解析器
        for i in range(min(len(raw), len(rebuilt))):
            if raw[i] != rebuilt[i]:
                print('first diff at byte', i, 'orig=%r rebuilt=%r' % (raw[i:i + 40], rebuilt[i:i + 40]))
                break
        return 1
    return 0


def cmd_list(_args):
    raw = read_main()
    rows = describe(split_blocks(raw))
    print('%-6s %-5s %-38s %-8s %-9s %s' % ('kind', 'seq', 'id', 'has_src', 'bytes', 'exportable'))
    for r in rows:
        print('%-6s %-5d %-38s %-8s %-9d %s' % (
            r['kind'], r['seq'], r['id'] or '(none)', 'yes' if r['has_src'] else 'no',
            r['bytes'], 'yes' if r['exportable'] else 'no'))
    return 0


def cmd_extract(args):
    wanted = set(x.strip() for x in (args.ids or '').split(',') if x.strip())
    if not wanted:
        print('need ids, e.g. extract sf-ui-v211-holographic-master')
        return 2
    raw = read_main()
    parts = split_blocks(raw)
    rows = describe(parts)
    os.makedirs(SRC, exist_ok=True)
    got = 0
    for r in rows:
        if not r['id'] or r['id'] not in wanted:
            continue
        content = parts[r['part_index']][2]
        name = r['id'] + ('.css' if r['kind'] == 'style' else '.js')
        path = os.path.join(SRC, name)
        with open(path, 'wb') as fh:
            fh.write(content)
        print('extracted %-6s %-40s -> %s (%d bytes)' % (r['kind'], r['id'], name, len(content)))
        got += 1
    for w in wanted:
        if not any(r['id'] == w for r in rows):
            print('MISSING id:', w)
    print('extracted', got)
    return 0 if got else 1


def cmd_check_drift(args):
    """字节级漂移守门：主文件里的块必须与 src/ 副本完全一致。

    第三、四波连续踩到「改了主文件忘了回写 src/，下次 build 静默回滚」的坑。
    这里把「静默」变成「立刻失败」。
    """
    raw = read_main()
    parts = split_blocks(raw)
    rows = describe(parts)
    checked = 0
    drift = []
    for r in rows:
        if not r['id']:
            continue
        name = r['id'] + ('.css' if r['kind'] == 'style' else '.js')
        path = os.path.join(SRC, name)
        if not os.path.exists(path):
            continue
        checked += 1
        with open(path, 'rb') as fh:
            disk = fh.read()
        block = parts[r['part_index']][2]
        if disk != block:
            drift.append((r['kind'], r['id'], len(block), len(disk), sha(block), sha(disk)))
    print('DRIFT CHECK: %d block(s) carry a src/ copy' % checked)
    for kind, bid, nb, nd, sb, sd in drift:
        print('  DRIFT %-6s %-40s block=%d src=%d delta=%+d' % (kind, bid, nb, nd, nd - nb))
        print('        block sha256 %s' % sb[:16])
        print('        src   sha256 %s' % sd[:16])
    ok = not drift
    print('DRIFT RESULT   :', 'PASS' if ok else 'FAIL')
    if not ok:
        print('fix with: python tools/build_starfield.py extract ' + 
              ','.join(sorted(set(d[1] for d in drift))))
    return 0 if ok else 1

def cmd_drift_selftest(_args):
    """先证明检测器不是聋的：篡改副本必须报 FAIL，恢复必须报 PASS。"""
    import shutil
    raw = read_main()
    rows = describe(split_blocks(raw))
    target = None
    for r in rows:
        if not r['id']:
            continue
        name = r['id'] + ('.css' if r['kind'] == 'style' else '.js')
        if os.path.exists(os.path.join(SRC, name)):
            target = (r['id'], os.path.join(SRC, name))
            break
    if not target:
        print('SELF-TEST: no src copy available to mutate')
        return 1
    bid, path = target
    with open(path, 'rb') as fh:
        original = fh.read()
    print('SELF-TEST: mutating src copy %s (id=%s, %d bytes)' % (os.path.basename(path), bid, len(original)))
    backup = path + '.selftest.bak'
    shutil.copyfile(path, backup)
    failures = []
    sentinel = bytes([10]) + b'/* drift sentinel */' + bytes([10])
    try:
        with open(path, 'wb') as fh:
            fh.write(original + sentinel)
        ok_mutated = cmd_check_drift(None) != 0
        print('SELF-TEST: mutated copy detected as DRIFT ->', 'PASS' if ok_mutated else 'FAIL')
        if not ok_mutated:
            failures.append('mutated copy was NOT detected')
        with open(path, 'wb') as fh:
            fh.write(original)
        ok_restored = cmd_check_drift(None) == 0
        print('SELF-TEST: restored copy reads as clean ->', 'PASS' if ok_restored else 'FAIL')
        if not ok_restored:
            failures.append('restored copy still reported as drift')
    finally:
        if os.path.exists(backup):
            shutil.copyfile(backup, path)
            os.remove(backup)
    ok = not failures
    print('SELF-TEST RESULT:', 'PASS' if ok else 'FAIL')
    for f in failures:
        print('  -', f)
    return 0 if ok else 1

def cmd_build(args):
    out_path = args.out or os.path.join(ROOT, 'starfield.built.html')
    raw = read_main()
    parts = split_blocks(raw)
    rows = describe(parts)
    replaced = 0
    for r in rows:
        if not r['id']:
            continue
        name = r['id'] + ('.css' if r['kind'] == 'style' else '.js')
        path = os.path.join(SRC, name)
        if not os.path.exists(path):
            continue
        with open(path, 'rb') as fh:
            new_content = fh.read()
        if new_content != parts[r['part_index']][2]:
            parts[r['part_index']] = (r['kind'], parts[r['part_index']][1], new_content)
            replaced += 1
            print('source override applied:', name)
    out = join_blocks(parts)
    if os.path.exists(out_path) and not args.force:
        print('refusing to overwrite existing', out_path, '(use --force)')
        return 2
    with open(out_path, 'wb') as fh:
        fh.write(out)
    print('built ->', out_path, len(out), 'bytes; overrides =', replaced)
    print('identical to main:', out == raw)
    return 0


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd')
    sub.add_parser('verify')
    sub.add_parser('list')
    pc = sub.add_parser('check-drift')
    pc.set_defaults(func=cmd_check_drift)
    pst = sub.add_parser('drift-self-test')
    pst.set_defaults(func=cmd_drift_selftest)
    pe = sub.add_parser('extract')
    pe.add_argument('ids')
    pb = sub.add_parser('build')
    pb.add_argument('--out', default=None)
    pb.add_argument('--force', action='store_true')
    args = ap.parse_args()
    if args.cmd == 'verify':
        return cmd_verify(args)
    if args.cmd == 'list':
        return cmd_list(args)
    if args.cmd in ('check-drift', 'drift-self-test'):
        return args.func(args)
    if args.cmd == 'extract':
        return cmd_extract(args)
    if args.cmd == 'build':
        return cmd_build(args)
    ap.print_help()
    return 2


if __name__ == '__main__':
    sys.exit(main())
