# tools/guard_starfield.py — starfield.html 单命令护栏自检（只读，不修改任何文件）
# 用法:
#   D:\software\miniconda\python.exe tools\guard_starfield.py starfield.html
#   D:\software\miniconda\python.exe tools\guard_starfield.py starfield.html --ci
# 基线（Build 211 / 4f072e5）: PASS，base64 长串 13 段，内联 script 33 块，dFdx/dFdy 各 13。
import hashlib
import os
import re
import subprocess
import sys
import tempfile

try:
    sys.stdout.reconfigure(encoding='utf-8')
except Exception:
    pass

PATH = sys.argv[1] if len(sys.argv) > 1 else 'starfield.html'
RUN_CI = '--ci' in sys.argv

BASELINE = {
    'size_min_hard': 4500000,
    'size_min_soft': 8000000,
    'b64_runs': 13,
    'dfdx_dfdy': 13,
    'derivatives_decls': 5,
    'style_tags': 36,
}

raw = open(PATH, encoding='utf-8', errors='replace').read()
fails = []


def chk(ok, name, detail=''):
    print(('  PASS ' if ok else '  FAIL ') + name + (' | ' + str(detail) if detail != '' else ''))
    if not ok:
        fails.append(name)


size = os.path.getsize(PATH)
print('== 1) 体积 / OTA 红线 ==')
chk(size >= BASELINE['size_min_hard'], 'size >= 4,500,000 (硬底线)', size)
chk(size >= BASELINE['size_min_soft'], 'size >= 8,000,000 (现状基线，防批量删资源)', size)

print('== 2) HTML 骨架 ==')
n_meta = raw.count('<meta charset="utf-8">')
chk(n_meta == 1, 'meta charset 字面量恰好 1 次', n_meta)
n_body = raw.count('</body>')
chk(n_body >= 1, '</body> 存在', n_body)

print('== 3) 内联资源块（防删 three/GLB/音频）==')
b64 = re.findall(r'[A-Za-z0-9+/=]{2000,}', raw)
print('  base64 长串数量: %d (基线 %d)' % (len(b64), BASELINE['b64_runs']))
for i, s in enumerate(b64, 1):
    print('    #%d len=%d sha1=%s' % (i, len(s), hashlib.sha1(s.encode()).hexdigest()[:12]))
chk(len(b64) >= BASELINE['b64_runs'], 'base64 资源块数量 >= %d' % BASELINE['b64_runs'], len(b64))

print('== 4) 内联 script 语法（node --check）==')
blocks = list(re.finditer(r'<script([^>]*)>(.*?)</script>', raw, re.S))
inline = [(i, m.group(1), m.group(2)) for i, m in enumerate(blocks)
          if 'src=' not in m.group(1)
          and ('type=' not in m.group(1) or 'javascript' in m.group(1) or 'module' in m.group(1))]
tmp = tempfile.mkdtemp(prefix='sfguard_')
bad = []
for i, attrs, body in inline:
    p = os.path.join(tmp, 'b%02d.js' % i)
    open(p, 'w', encoding='utf-8').write(body)
    try:
        r = subprocess.run(['node', '--check', p], capture_output=True, text=True)
        rc, err = r.returncode, (r.stderr or '').strip().splitlines()[:3]
    except FileNotFoundError:
        rc, err = -1, ['node not found in PATH']
    if rc != 0:
        bad.append((i, err))
chk(not bad, 'node --check 全绿 (%d 块)' % len(inline), bad[:3])

print('== 5) CI / 运行时契约符号 ==')
contracts = [
    'window.StarfieldHatch', 'getUnopenedCores', 'openNextCore', 'openList',
    '.sf-touch-cluster', '.sf-touch-primary-row', '.sf-more-core-dot',
    'sf-touch-more-tray', '.sf-touch-core-badge', 'sf-hl-item', 'sf-hl-name', 'sf-hl-empty-box',
    'sf-hl-btn-open-core', 'sf-hl-btn-add-core', 'sf-hatch', 'sf-hatch-list',
    'sfTimeDilation', 'sfFocusAdvance', 'sfTriggerGRB', '__grb', '__skyEventState',
    'STARFIELD_QUALITY', 'setFpsMode', 'togglePerfHud', 'sf-perf-hud',
    'settings-drawer', 'btn-fps-60', 'btn-toggle-perf-hud', 'sf-gpu-stage',
    'Starfield.getState', 'StarfieldGPURendererV3', 'CardOrbGL',
]
missing = [c for c in contracts if c not in raw]
chk(not missing, '契约符号全部存在', missing)

print('== 6) 危险改动探测 ==')
n_dx, n_dy = raw.count('dFdx'), raw.count('dFdy')
chk(n_dx == BASELINE['dfdx_dfdy'] and n_dy == BASELINE['dfdx_dfdy'],
    'dFdx/dFdy 数量未漂移 (基线 13/13)', (n_dx, n_dy))
n_deriv = raw.count('extensions.derivatives')
chk(n_deriv >= BASELINE['derivatives_decls'], 'extensions.derivatives 声明未被删', n_deriv)
n_style = raw.count('<style')
chk(n_style >= BASELINE['style_tags'], '<style> 块未被批量删除', n_style)
chk(raw.count('LivingPlanetEngine') >= 1, 'LivingPlanetEngine 引用未被误删', raw.count('LivingPlanetEngine'))

if RUN_CI:
    print('== 7) 真 CI 四脚本 ==')
    ci_cmds = [
        ['tools/verify_cores_and_ui.py'],
        ['tools/verify_dilation.py', PATH],
        ['tools/verify_skyevent.py', PATH],
        ['tools/verify_fps_and_telemetry.py'],
        # Build 215 W12: 漂移守门进 CI —— 主文件里的块与 src/ 副本差 1 字节即失败。
        # 这是第三、四波连续两次「改了主文件忘回写 src/，下次 build 静默回滚」的根治。
        ['tools/build_starfield.py', 'check-drift'],
    ]
    for cmd in ci_cmds:
        r = subprocess.run([sys.executable] + cmd, capture_output=True, text=True,
                           encoding='utf-8', errors='replace')
        tail = (r.stdout or '')[-300:].replace('\n', ' / ')
        chk(r.returncode == 0, ' '.join(cmd), tail)

print('')
print('RESULT: ' + ('PASS' if not fails else 'FAIL -> ' + ', '.join(fails)))
sys.exit(0 if not fails else 1)
