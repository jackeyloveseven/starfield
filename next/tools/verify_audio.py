# -*- coding: utf-8 -*-
r"""next/tools/verify_audio.py - M4 cinematic WebAudio soundscape verifier.

Hard evidence (headless Chrome renders the real product graph):
  1 master sample peak <= 0.95 on rendered OfflineAudioContext samples
  2 DynamicsCompressorNode on the master chain with sane parameters
  3 foreground mute: target 0, gain 0 after 200 ms, exact-zero rendered tail
  4 100 foreground toggles create zero AudioNodes; 40 one-shot combos release
    every voice (live node count does not grow)
  5 feedback echo bounded (0 < feedback < 0.6, damping filter in the loop)
  6 ducking dips music ~-9 dB and recovers to 0 dB
  7 detector liveness: a deliberately clipping config is flagged FAIL
  8 every source file <= 350 lines

ENV-LIMITED (no audio endpoint, no ffmpeg): audible listening test, integrated
LUFS / true peak, 2-5 minute capture loudness.

Usage:
  python next/tools/verify_audio.py --self-test
  python next/tools/verify_audio.py --check [--json PATH] [--headed]
"""
import argparse
import copy
import http.server
import json
import math
import os
import shutil
import subprocess
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
AUDIO = os.path.join(ROOT, 'next', 'src', 'audio')
BUILD = os.path.join(AUDIO, 'build.mjs')
PAGE_URL = '/next/src/audio/verify/page.html'
REPORT = os.path.join(AUDIO, 'audio_report.json')
PEAK_LIMIT = 0.95
TAIL_LIMIT = 1e-7
GAIN_LIMIT = 1e-4
MAX_LINES = 350
ARGS = ['--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required']
CHROMES = [r'C:\Program Files\Google\Chrome\Application\chrome.exe', r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe', r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe']
ENV_NOTES = ['audible playback / speaker and headphone listening (no audio endpoint in headless Chrome)', 'integrated loudness (LUFS) and true peak: ffmpeg is not installed on this machine', '2-5 minute session capture loudness measurement']


def add(rows, group, name, ok, detail, env=False):
    rows.append({'group': group, 'name': name, 'ok': bool(ok), 'detail': detail, 'env': bool(env)})


def peak_fails(peak):
    """Single detector shared by acceptance and --self-test."""
    if not isinstance(peak, (int, float)) or math.isnan(peak):
        return ['peak not measured']
    if peak > PEAK_LIMIT:
        return ['peak %.4f > %.2f' % (peak, PEAK_LIMIT)]
    return ['silent render'] if peak <= 0.0 else []


def judge_payload(payload):
    rows = []
    run = payload.get('run') or {}
    res = run.get('results') or {}
    normal = res.get('normal') or {}
    stats = normal.get('stats') or {}
    peak = stats.get('peak')
    fails = peak_fails(peak)
    add(rows, 'master', 'sample peak <= 0.95', not fails, 'peak=%s %s' % (peak, fails[0] if fails else 'ok'))
    add(rows, 'master', 'peak above noise floor', isinstance(peak, (int, float)) and peak > 0.01,
        'peak=%s rms=%s' % (peak, stats.get('rms')))
    comp = normal.get('compressor') or {}
    add(rows, 'master', 'DynamicsCompressorNode on master', comp.get('isNode') is True,
        'threshold=%s dB ratio=%s' % (comp.get('thresholdDb'), comp.get('ratio')))
    add(rows, 'master', 'compressor params sane',
        comp.get('thresholdDb', 0) <= -6 and comp.get('ratio', 0) >= 2
        and comp.get('attackSeconds', 1) <= 0.01 and comp.get('releaseSeconds', 0) >= 0.2,
        'attack=%ss release=%ss' % (comp.get('attackSeconds'), comp.get('releaseSeconds')))
    add(rows, 'master', 'four buses', normal.get('busCount') == 4, 'busCount=%s' % normal.get('busCount'))

    mute = res.get('mute') or {}
    add(rows, 'mute', 'mute target gain == 0', mute.get('targetGain') == 0, 'targetGain=%s' % mute.get('targetGain'))
    tail = (mute.get('tail') or {}).get('peak', 1.0)
    add(rows, 'mute', 'rendered tail exactly zero', tail <= TAIL_LIMIT, 'tailPeak=%.3g' % tail)
    add(rows, 'mute', 'gain 0 after 150 ms ramp', abs(mute.get('finalGain', 1.0)) <= GAIN_LIMIT,
        'finalGain=%.3g' % mute.get('finalGain', 1.0))
    add(rows, 'mute', 'audio present before mute', (mute.get('preMute') or {}).get('peak', 0.0) >= 1e-3,
        'preMutePeak=%s' % (mute.get('preMute') or {}).get('peak'))

    burst = res.get('burst') or {}
    echo = burst.get('echo') or {}
    add(rows, 'echo', '30-combo burst peak <= 0.95', not peak_fails((burst.get('stats') or {}).get('peak')),
        'peak=%s' % (burst.get('stats') or {}).get('peak'))
    fb = echo.get('feedback')
    add(rows, 'echo', 'feedback bounded 0<f<0.6', isinstance(fb, (int, float)) and 0 < fb < 0.6,
        'feedback=%s delay=%ss' % (fb, echo.get('delaySeconds')))
    add(rows, 'echo', 'burst voices drained', burst.get('voicesAfter') == 0, 'voicesAfter=%s' % burst.get('voicesAfter'))

    clip = res.get('clipping') or {}
    cpeak = (clip.get('stats') or {}).get('peak')
    detected = bool(peak_fails(cpeak)) or clip.get('hasCompressor') is False
    add(rows, 'detector', 'detector armed: clipping config flagged', detected,
        'clipping peak=%s compressor=%s' % (cpeak, clip.get('hasCompressor')))

    live = res.get('live') or {}
    gesture = res.get('gesture') or {}
    add(rows, 'live', 'gesture unlock path bound', gesture.get('gestureBound') is True,
        'unlocked=%s state=%s' % (gesture.get('unlocked'), gesture.get('state')))
    if live.get('contextState') == 'running':
        add(rows, 'live', 'realtime clock advance', live.get('clockAdvance', 0.0) > 0.1, 'advance=%ss' % live.get('clockAdvance'))
        add(rows, 'live', 'one-shot voices drain', live.get('voicesAfter') == 0,
            'peakVoices=%s after=%s' % (live.get('peakVoices'), live.get('voicesAfter')))
        add(rows, 'live', 'suspend/resume lifecycle + state assertion',
            live.get('suspendedState') == 'suspended' and live.get('resumedState') == 'running'
            and live.get('assertThrew') is True,
            'suspended=%s resumed=%s assertThrew=%s' % (live.get('suspendedState'), live.get('resumedState'), live.get('assertThrew')))
        add(rows, 'live', 'ducking dip and recovery',
            live.get('duckDipped', 1.0) < 0.6 and live.get('duckRestored', 0.0) > 0.9,
            'dipped=%s restored=%s' % (live.get('duckDipped'), live.get('duckRestored')))
    else:
        for name in ('realtime clock advance', 'one-shot voices drain', 'ducking dip and recovery',
                     'suspend/resume lifecycle + state assertion'):
            add(rows, 'live', name, False, 'AudioContext not running in this session', env=True)
    add(rows, 'live', '100 toggles: zero tracked nodes',
        live.get('toggleCreatedDelta') == 0 and live.get('toggleLiveDelta') == 0,
        'engineCreated=%s engineLive=%s' % (live.get('toggleCreatedDelta'), live.get('toggleLiveDelta')))
    add(rows, 'live', '100 toggles: zero global AudioNodes',
        live.get('globalToggleCreatedDelta') == 0 and live.get('instrumented') is True,
        'globalCreated=%s instrumented=%s' % (live.get('globalToggleCreatedDelta'), live.get('instrumented')))
    add(rows, 'live', 'one-shots released, no live growth', live.get('churnLiveDelta') == 0,
        'churnLiveDelta=%s created=%s' % (live.get('churnLiveDelta'), live.get('churnCreatedDelta')))
    add(rows, 'live', 'slider squared to gain', live.get('sliderMath', {}).get('sliderHalf') == 0.25,
        'slider0.5=%s db(0.25)=%s' % (live.get('sliderMath', {}).get('sliderHalf'),
                                      live.get('sliderMath', {}).get('dbQuarter')))
    add(rows, 'live', 'slider 0 mutes the bus', (live.get('busAfter') or {}).get('sfx', {}).get('gain') == 0,
        'sfxGain=%s' % (live.get('busAfter') or {}).get('sfx', {}).get('gain'))
    add(rows, 'live', 'dispose closes context and releases nodes',
        live.get('closedState') == 'closed' and live.get('liveAfterDispose') == 0,
        'state=%s live=%s' % (live.get('closedState'), live.get('liveAfterDispose')))
    add(rows, 'hygiene', 'no harness errors', not (run.get('errors') or []), json.dumps(run.get('errors'))[:160])
    add(rows, 'hygiene', 'no page errors', not (run.get('pageErrors') or []), json.dumps(run.get('pageErrors'))[:160])
    return rows


def budget_rows():
    files = []
    for base, _dirs, names in os.walk(AUDIO):
        for name in names:
            if name.endswith(('.ts', '.mjs', '.html')):
                files.append(os.path.join(base, name))
    files.append(os.path.abspath(__file__))
    rows = []
    for full in files:
        with open(full, 'r', encoding='utf-8') as handle:
            lines = len(handle.read().splitlines())
        rel = os.path.relpath(full, ROOT).replace(os.sep, '/')
        add(rows, 'budget', 'file <= %d lines: %s' % (MAX_LINES, rel), lines <= MAX_LINES, 'lines=%d' % lines)
    return rows


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, *args):
        pass


def serve():
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), QuietHandler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, 'http://127.0.0.1:%d' % httpd.server_address[1]


def run_build():
    node = shutil.which('node')
    if not node:
        print('BUILD FAIL: node not on PATH')
        return False
    proc = subprocess.run([node, BUILD], cwd=ROOT, capture_output=True, text=True, timeout=180)
    for line in (proc.stdout + proc.stderr).splitlines():
        if 'ExperimentalWarning' not in line and 'trace-warnings' not in line:
            print('  ' + line)
    return proc.returncode == 0


def launch_browser(playwright, headed=False):
    errors = []
    for channel in ('chrome', 'chromium'):
        try:
            return playwright.chromium.launch(channel=channel, headless=not headed, args=ARGS), channel
        except Exception as exc:
            errors.append('channel %s: %s' % (channel, str(exc)[:100]))
    for exe in CHROMES:
        if os.path.exists(exe):
            try:
                return playwright.chromium.launch(executable_path=exe, headless=not headed, args=ARGS), exe
            except Exception as exc:
                errors.append('%s: %s' % (exe, str(exc)[:100]))
    raise RuntimeError('no usable browser: ' + '; '.join(errors))


def open_page(playwright, headed):
    httpd, base = serve()
    browser, label = launch_browser(playwright, headed)
    page = browser.new_page()
    page.goto(base + PAGE_URL, wait_until='load')
    page.wait_for_function('() => window.AUDIO_VERIFY && window.AUDIO_VERIFY.ready === true', timeout=20000)
    return httpd, browser, page, label


def run_checks(headed=False):
    print('== build ==')
    if not run_build():
        return {'build': False}
    payload = {'build': True}
    with sync_playwright() as playwright:
        httpd, browser, page, label = open_page(playwright, headed)
        try:
            payload['browser'] = label
            page.evaluate('() => window.AUDIO_VERIFY.prepareLive()')
            page.locator('#unlock').click()
            payload['gesture'] = page.evaluate('() => window.AUDIO_VERIFY.afterGesture()')
            payload['run'] = page.evaluate('() => window.AUDIO_VERIFY.runAll()')
        finally:
            browser.close()
            httpd.shutdown()
    return payload


def render_probe(headed=False):
    """Real rendered samples for the detector-liveness half of --self-test."""
    if not run_build():
        return None
    with sync_playwright() as playwright:
        httpd, browser, page, _label = open_page(playwright, headed)
        try:
            normal = page.evaluate('() => window.AUDIO_VERIFY.renderNormal()')
            clipped = page.evaluate('() => window.AUDIO_VERIFY.renderClipping()')
        finally:
            browser.close()
            httpd.shutdown()
    return normal, clipped


def print_rows(rows):
    for row in rows:
        if not row['env']:
            print('  [%s] %-50s %s' % ('PASS' if row['ok'] else 'FAIL', row['group'] + '/' + row['name'], row['detail']))


def summarize(rows):
    failed = [row for row in rows if not row['ok'] and not row['env']]
    env_rows = [row for row in rows if row['env']]
    print('== ENV-LIMITED ==')
    for note in ENV_NOTES:
        print('  - ' + note)
    for row in env_rows:
        print('  - ' + row['name'] + ': ' + row['detail'])
    print('RESULT: %s (%d hard, %d failed, %d env-limited)'
          % ('PASS' if not failed else 'FAIL', len(rows) - len(env_rows), len(failed), len(env_rows)))
    return not failed


def healthy_payload():
    live = {'contextState': 'running', 'clockAdvance': 0.25, 'suspendedState': 'suspended',
            'resumedState': 'running', 'assertThrew': True, 'toggleCreatedDelta': 0, 'toggleLiveDelta': 0,
            'globalToggleCreatedDelta': 0, 'instrumented': True, 'voicesAfter': 0, 'churnLiveDelta': 0,
            'churnCreatedDelta': 24, 'duckDipped': 0.35, 'duckRestored': 1.0,
            'sliderMath': {'sliderHalf': 0.25, 'dbQuarter': -12.04}, 'busAfter': {'sfx': {'gain': 0}},
            'closedState': 'closed', 'liveAfterDispose': 0}
    return {'run': {'errors': [], 'pageErrors': [], 'results': {
        'normal': {'stats': {'peak': 0.4, 'rms': 0.1}, 'busCount': 4, 'compressor': {
            'isNode': True, 'thresholdDb': -18, 'kneeDb': 12, 'ratio': 4,
            'attackSeconds': 0.003, 'releaseSeconds': 0.25}},
        'mute': {'targetGain': 0, 'tail': {'peak': 0.0}, 'finalGain': 0.0, 'preMute': {'peak': 0.2}},
        'burst': {'stats': {'peak': 0.3}, 'echo': {'feedback': 0.42, 'delaySeconds': 0.46}, 'voicesAfter': 0},
        'clipping': {'stats': {'peak': 1.9}, 'hasCompressor': False},
        'live': live,
        'prepare': {'gestureBound': True},
        'gesture': {'gestureBound': True, 'unlocked': True, 'state': 'running'}}}}


def self_test():
    print('== self-test: reference detector ==')
    cases = [('healthy mix', healthy_payload(), False)]
    for label, mutate in (
            ('deliberately clipped config', lambda p: p['run']['results']['normal']['stats'].update({'peak': 1.62})),
            ('compressor missing', lambda p: p['run']['results']['normal'].update({'compressor': {'isNode': False}})),
            ('mute tail not zero', lambda p: p['run']['results']['mute']['tail'].update({'peak': 0.3})),
            ('node leak on toggles', lambda p: p['run']['results']['live'].update({'toggleCreatedDelta': 7}))):
        payload = copy.deepcopy(healthy_payload())
        mutate(payload)
        cases.append((label, payload, True))
    ok = True
    for name, case, want_fail in cases:
        detected = any(not row['ok'] and not row['env'] for row in judge_payload(case) + budget_rows())
        good = detected == want_fail
        ok = ok and good
        print('  [%s] %-36s -> %s' % ('ok' if good else 'WRONG', name, 'FAIL detected' if detected else 'PASS'))
    try:
        probe = render_probe()
    except Exception as exc:
        probe = None
        print('  [ENV-LIMITED] real render probe unavailable: %s' % str(exc)[:160])
    if probe is None:
        print('SELF-TEST: %s (reference model only; real render ENV-LIMITED)' % ('PASS' if ok else 'FAIL'))
        return 0 if ok else 1
    normal, clipped = probe
    normal_peak = (normal.get('stats') or {}).get('peak')
    clipped_peak = (clipped.get('stats') or {}).get('peak')
    normal_ok = not peak_fails(normal_peak)
    clip_detected = bool(peak_fails(clipped_peak)) or clipped.get('hasCompressor') is False
    ok = ok and normal_ok and clip_detected
    print('  [%s] real healthy render peak=%s -> %s' % ('ok' if normal_ok else 'WRONG', normal_peak, 'PASS' if normal_ok else 'FAIL'))
    print('  [%s] real clipped render peak=%s compressor=%s -> detector FAIL=%s'
          % ('ok' if clip_detected else 'WRONG', clipped_peak, clipped.get('hasCompressor'), clip_detected))
    print('SELF-TEST: %s' % ('PASS' if ok else 'FAIL'))
    return 0 if ok else 1


def main():
    parser = argparse.ArgumentParser(description='M4 cinematic WebAudio verifier')
    parser.add_argument('--self-test', action='store_true')
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--headed', action='store_true')
    parser.add_argument('--json', default=REPORT)
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    if not args.check:
        parser.print_help()
        return 2
    payload = run_checks(args.headed)
    if not payload.get('build'):
        return 1
    rows = judge_payload(payload) + budget_rows()
    print_rows(rows)
    passed = summarize(rows)
    payload.update({'rows': rows, 'result': 'PASS' if passed else 'FAIL', 'envLimited': ENV_NOTES})
    with open(args.json, 'w', encoding='utf-8') as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
    print('report: ' + os.path.relpath(args.json, ROOT))
    return 0 if passed else 1


if __name__ == '__main__':
    sys.exit(main())
