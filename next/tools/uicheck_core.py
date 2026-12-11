"""next/tools/uicheck_core.py — browser metrics + static audit, shared by the
sweep and the --self-test so the detector is validated on its own fixtures."""
from __future__ import annotations

from pathlib import Path

from uicheck_metrics import (  # noqa: F401 - re-exported for verify_ui
    FAIL_KINDS, INTERACTIVE, THRESHOLDS, metrics_js,
)

LAUNCH_ATTEMPTS = [
    ("bundled-chromium", {}),
    ("microsoft-edge", {"channel": "msedge"}),
    ("google-chrome", {"channel": "chrome"}),
    ("edge-exe", {"executable_path": r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"}),
]

def launch(pw):
    """Bundled chromium first, then any installed Chromium build."""
    errors = []
    for label, kwargs in LAUNCH_ATTEMPTS:
        try:
            return pw.chromium.launch(**kwargs), label
        except Exception as exc:  # noqa: BLE001 - probing installed browsers
            errors.append(label + ': ' + str(exc).splitlines()[0][:110])
    raise RuntimeError('no launchable Chromium: ' + ' || '.join(errors))

def evaluate(metrics: dict) -> dict:
    """Group raw issues into per-kind counts with one example each."""
    counts = {kind: 0 for kind in FAIL_KINDS}
    examples = {kind: [] for kind in FAIL_KINDS}
    unknown = []
    for issue in metrics.get('issues', []):
        kind = issue.get('kind')
        if kind in counts:
            counts[kind] += 1
            if len(examples[kind]) < 3:
                examples[kind].append(issue.get('detail'))
        else:
            unknown.append(kind)
    return {
        'counts': counts,
        'examples': examples,
        'unknown': unknown,
        'total': sum(counts.values()),
        'stats': {
            'elements': metrics.get('elements', 0),
            'targets': metrics.get('targets', 0),
            'scrollers': metrics.get('scrollers', []),
        },
    }


FORCED_TOKEN = '!' + 'important'
LINE_LIMIT = 350

def scan_text(name: str, text: str) -> list:
    """Static audit: forced-property override + file size ceiling."""
    problems = []
    hits = text.count(FORCED_TOKEN)
    if hits:
        problems.append(name + ': ' + str(hits) + ' forced-property override(s)')
    lines = text.count('\n') + (0 if text.endswith('\n') else 1)
    if lines > LINE_LIMIT:
        problems.append(name + ': ' + str(lines) + ' lines > ' + str(LINE_LIMIT))
    return problems, lines

def scan_sources(src_dir: Path) -> dict:
    """Audit every authored file under next/src/ui (css + ts)."""
    result = {'files': [], 'problems': [], 'total_lines': 0, 'forced': 0}
    for path in sorted(src_dir.glob('*')):
        if path.suffix not in ('.css', '.ts'):
            continue
        text = path.read_text(encoding='utf-8')
        problems, lines = scan_text(path.name, text)
        result['files'].append({'name': path.name, 'lines': lines, 'forced': text.count(FORCED_TOKEN)})
        result['problems'].extend(problems)
        result['total_lines'] += lines
        result['forced'] += text.count(FORCED_TOKEN)
    return result

def scan_build(build_dir: Path) -> dict:
    """The shipped artifacts must be clean too (html + js + css)."""
    result = {'problems': [], 'forced': 0}
    for name in ('index.html', 'app.js', 'styles.css'):
        path = build_dir / name
        if not path.exists():
            result['problems'].append('missing artifact: ' + str(path))
            continue
        text = path.read_text(encoding='utf-8')
        count = text.count(FORCED_TOKEN)
        result['forced'] += count
        if count:
            result['problems'].append(name + ': ' + str(count) + ' forced-property override(s)')
    return result

def find_page(build_dir: Path) -> str:
    path = (build_dir / 'index.html').resolve()
    if not path.exists():
        raise SystemExit('FAIL: built page missing at ' + str(path))
    return path.as_uri()


__all__ = [
    'THRESHOLDS', 'FAIL_KINDS', 'metrics_js', 'launch', 'evaluate',
    'scan_sources', 'scan_build', 'find_page', 'FORCED_TOKEN', 'LINE_LIMIT',
    'scan_text',
]