"""Layout acceptance suite for Starfield Next (M6).

Four viewports x every declared app state, checked for the three failures that cost
real users: horizontal overflow, chrome that leaves the viewport or covers a control,
and runtime errors. Severity "error" fails the row; "warn" (small tap targets,
clipped text labels text) is reported and does not fail.

  python next/tests/layout.spec.py                  # audit next/dist/starfield-next.html
  python next/tests/layout.spec.py --url http://127.0.0.1:8000/index.html
  python next/tests/layout.spec.py --state boot --viewport 360x780
  python next/tests/layout.spec.py --self-test      # proves the checker catches known-bad pages

A state whose app hook is absent reports SKIP (modules not wired yet), never FAIL.
Exit codes follow next/tools/checkkit.py: 0 PASS/SKIP, 1 FAIL, 2 env, 3 SKIP.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TESTS_DIR = Path(__file__).resolve().parent
NEXT_DIR = TESTS_DIR.parent
sys.path.insert(0, str(NEXT_DIR / "tools"))

import checkkit as ck  # noqa: E402
from checkkit import temp_root  # noqa: E402

PROBE_PATH = TESTS_DIR / "_probe.js"
MATRIX_PATH = TESTS_DIR / "state_matrix.json"
DEFAULT_DIST = NEXT_DIR / "dist" / "starfield-next.html"


def load_matrix(path: Path) -> dict:
    data = ck.read_json(path)
    data.setdefault("tolerance", 1)
    data.setdefault("minTap", 0)
    data.setdefault("interactive", [])
    data.setdefault("surfaces", [])
    data.setdefault("textSurfaces", [])
    data.setdefault("consoleAllow", [])
    data.setdefault("states", [{"id": "boot", "requires": None, "actions": []}])
    return data


def allowed_console(message: str, allow: list[str]) -> bool:
    return any(pattern.lower() in message.lower() for pattern in allow)


def audit_page(browser: object, url: str, viewport: dict, state: dict, matrix: dict, probe: str, timeout: int) -> dict:
    """Open one url at one viewport in one app state and return raw evidence."""
    context = browser.new_context(viewport={"width": viewport["w"], "height": viewport["h"]}, device_scale_factor=1)
    page = context.new_page()
    page_errors: list[str] = []
    console_errors: list[str] = []
    page.on("pageerror", lambda exc: page_errors.append(str(exc)))
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    evidence: dict = {"page_errors": page_errors, "console_errors": console_errors, "hooks": {}, "ready": False}
    try:
        page.add_init_script(probe)
        page.goto(url, wait_until="load", timeout=timeout * 1000)
        page.wait_for_timeout(250)
        evidence["hooks"] = page.evaluate(
            "() => ({ audit: !!window.__sfAudit, app: !!window.__SF_NEXT_TEST__,"
            " entry: (window.__SF_NEXT_BUILD__ || {}).entry || null })"
        )
        required = state.get("requires")
        if required and not page.evaluate("name => !!window[name]", required):
            evidence["skip"] = "app hook " + str(required) + " missing (modules not wired)"
            return evidence
        for action in state.get("actions") or []:
            page.evaluate(
                "action => { var hook = window.__SF_NEXT_TEST__ && window.__SF_NEXT_TEST__[action.hook];"
                " if (typeof hook === 'function') hook.apply(null, action.args || []); }",
                {"hook": action.get("hook"), "args": action.get("args") or []},
            )
        page.wait_for_timeout(200)
        cfg = {
            "surfaces": matrix.get("surfaces", []),
            "interactive": matrix.get("interactive", []),
            "textSurfaces": matrix.get("textSurfaces", []),
            "minTap": matrix.get("minTap", 0),
            "tolerance": matrix.get("tolerance", 1),
        }
        evidence["audit"] = page.evaluate("cfg => window.__sfAudit(cfg)", cfg)
        evidence["present"] = dict(page.evaluate(
            "sels => sels.map(function (s) { return [s, document.querySelectorAll(s).length]; })",
            matrix.get("expectCheck", []),
        ))
        evidence["ready"] = True
    finally:
        context.close()
    return evidence


def classify(evidence: dict, state: dict, matrix: dict) -> tuple[list[tuple[str, str, str]], bool]:
    """Turn one page's evidence into (status, name, detail) rows; second value = failed."""
    rows: list[tuple[str, str, str]] = []
    if evidence.get("skip"):
        return [(ck.SKIP, "state", evidence["skip"])], False
    violations = (evidence.get("audit") or {}).get("violations") or []
    errors = [v for v in violations if v.get("severity") == "error"]
    warns = [v for v in violations if v.get("severity") != "error"]
    allow = matrix.get("consoleAllow", [])
    real_console = [m for m in evidence.get("console_errors") or [] if not allowed_console(m, allow)]
    failed = False
    for code in sorted({v.get("code") for v in errors}):
        group = [v for v in errors if v.get("code") == code]
        detail = "; ".join((v.get("selector", "") + " " + str(v.get("detail", "")))[:110] for v in group[:3])
        rows.append((ck.FAIL, code, str(len(group)) + "x " + detail))
        failed = True
    for code in sorted({v.get("code") for v in warns}):
        group = [v for v in warns if v.get("code") == code]
        detail = "; ".join((v.get("selector", "") + " " + str(v.get("detail", "")))[:100] for v in group[:2])
        rows.append((ck.WARN, code, str(len(group)) + "x " + detail))
    for message in (evidence.get("page_errors") or [])[:2]:
        rows.append((ck.FAIL, "page-error", message[:180]))
        failed = True
    for message in real_console[:2]:
        rows.append((ck.FAIL, "console-error", message[:180]))
        failed = True
    missing = [name for name in state.get("expectSurfaces") or []
               if name not in (evidence.get("present") or {})]
    stats = (evidence.get("audit") or {}).get("stats") or {}
    detail = "bounds " + str(stats.get("surfaces", 0)) + " surfaces, " + str(stats.get("interactive", 0)) + " controls"
    if missing:
        rows.append((ck.WARN, "expected-surface-missing", ",".join(missing)))
    if (evidence.get("hooks") or {}).get("entry") == "synthetic":
        rows.append((ck.WARN, "app-not-integrated", "built from the synthetic entry; states beyond boot SKIP"))
    if not rows:
        rows.append((ck.PASS, "clean", detail))
    return rows, failed


def run_live(args: argparse.Namespace) -> int:
    matrix = load_matrix(Path(args.matrix).resolve())
    viewports = matrix["viewports"]
    if args.viewport:
        wanted = {v.strip() for v in args.viewport}
        viewports = [v for v in viewports if (str(v["w"]) + "x" + str(v["h"])) in wanted]
    states = matrix["states"]
    if args.state:
        states = [s for s in states if s["id"] in set(args.state)]
    target = args.url or (Path(args.dist).resolve() if args.dist else DEFAULT_DIST)
    report = ck.Report("layout.spec")
    if not args.url and not target.exists():
        report.add("artifact", ck.SKIP, "no single-file build yet: run next/tools/build_singlefile.py")
        report.emit()
        return 3
    if not ck.playwright_available():
        report.add("browser", ck.SKIP, "playwright not importable (ENV-LIMITED)")
        report.emit()
        return 3
    probe = PROBE_PATH.read_text(encoding="utf-8")
    matrix_for_page = dict(matrix)
    from playwright.sync_api import sync_playwright

    wanted_present = sorted({s for st in states for s in (st.get("expectSurfaces") or [])})
    matrix_for_page["expectCheck"] = wanted_present
    failures = 0
    with sync_playwright() as pw:
        browser = ck.launch_chromium(pw)
        try:
            for viewport in viewports:
                label = viewport.get("label") or (str(viewport["w"]) + "x" + str(viewport["h"]))
                for state in states:
                    started = __import__("time").perf_counter()
                    evidence = audit_page(browser, str(target), viewport, state, matrix_for_page, probe, args.timeout)
                    rows, failed = classify(evidence, state, matrix_for_page)
                    ms = int((__import__("time").perf_counter() - started) * 1000)
                    for status, name, detail in rows:
                        report.add(label + "/" + state["id"] + "/" + name, status, detail, ms)
                    failures += 1 if failed else 0
        finally:
            browser.close()
    report.emit()
    if args.json:
        print(json.dumps({"status": "FAIL" if failures else "PASS", "failures": failures,
                          "viewports": len(viewports), "states": len(states)}, ensure_ascii=True))
    return 0 if failures == 0 else 1


SELFTEST_CLEAN = """<!doctype html><html><head><meta name="viewport" content="width=device-width">
<style>body{margin:0;font:12px system-ui}.sf-top{height:44px;background:#111;color:#fff}
.sf-btn{width:120px;height:48px}</style></head><body>
<div class="sf-top">header</div><button class="sf-btn" id="go">Go</button></body></html>"""

SELFTEST_BAD = """<!doctype html><html><head><meta name="viewport" content="width=device-width">
<style>body{margin:0}.sf-top{width:1400px;height:44px;background:#111}
.cover{position:fixed;left:0;top:0;right:0;bottom:0;z-index:99;background:rgba(0,0,0,.4)}
button{position:absolute;left:10px;top:60px;width:120px;height:48px}</style></head><body>
<div class="sf-top">wide chrome</div><button id="hidden">Press</button>
<div class="cover"></div><script>console.error('fixture-intentional-error');</script></body></html>"""


def selftest(argv: list[str]) -> int:
    st = ck.SelfTest("layout.spec --self-test")
    work = temp_root("layoutselftest")
    clean = work / "clean.html"
    bad = work / "bad.html"
    clean.write_text(SELFTEST_CLEAN, encoding="utf-8", newline="\n")
    bad.write_text(SELFTEST_BAD, encoding="utf-8", newline="\n")
    if not ck.playwright_available():
        st.skip("browser", "playwright not importable (ENV-LIMITED)")
        return st.finish()
    probe = PROBE_PATH.read_text(encoding="utf-8")
    matrix = {
        "surfaces": [".sf-top"], "interactive": ["button"], "textSurfaces": [],
        "minTap": 0, "tolerance": 1, "consoleAllow": [],
    }
    state = {"id": "fixture", "requires": None, "actions": [], "expectSurfaces": []}
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = ck.launch_chromium(pw)
        try:
            clean_evidence = audit_page(browser, clean.as_uri(), {"w": 360, "h": 780}, state, matrix, probe, 30)
            bad_evidence = audit_page(browser, bad.as_uri(), {"w": 360, "h": 780}, state, matrix, probe, 30)
        finally:
            browser.close()
    clean_violations = (clean_evidence.get("audit") or {}).get("violations") or []
    clean_stats = (clean_evidence.get("audit") or {}).get("stats") or {}
    bad_violations = (bad_evidence.get("audit") or {}).get("violations") or []
    bad_codes = {v.get("code") for v in bad_violations}
    st.check("checker.injected", bool(clean_evidence.get("hooks", {}).get("audit")), "window.__sfAudit")
    st.check("clean.no-errors", not [v for v in clean_violations if v.get("severity") == "error"],
             "; ".join(str(v.get("code")) for v in clean_violations)[:160])
    st.check("clean.controls-seen", clean_stats.get("interactive", 0) >= 1, "buttons=" + str(clean_stats.get("interactive")))
    st.check("clean.surfaces-seen", clean_stats.get("surfaces", 0) >= 1, "surfaces=" + str(clean_stats.get("surfaces")))
    st.check("bad.hscroll", "hscroll" in bad_codes, sorted(bad_codes).__str__()[:160])
    st.check("bad.occluded", "occluded" in bad_codes, "overlay over button")
    st.check("bad.surface-outside", "surface-outside" in bad_codes, "chrome wider than viewport")
    st.check("bad.console-error", any("fixture-intentional-error" in m for m in bad_evidence.get("console_errors") or []),
             str(len(bad_evidence.get("console_errors") or [])) + " console errors")
    rows, failed = classify(bad_evidence, state, matrix)
    st.check("classify.flags-fail", failed and any(status == ck.FAIL for status, _, _ in rows), str(len(rows)) + " rows")
    st.check("classify.clean-passes", not classify(clean_evidence, state, matrix)[1], "no FAIL on clean page")
    code = st.finish()
    if code == 0:
        ck.rm_quietly(work)
        print("scratch removed (pass)")
    else:
        print("scratch kept for inspection: " + str(work))
    return code


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="4-viewport layout audit for the packed Starfield Next.")
    parser.add_argument("--url", help="audit a served URL instead of the built file")
    parser.add_argument("--dist", help="path to the packed html (default next/dist/starfield-next.html)")
    parser.add_argument("--matrix", default=str(MATRIX_PATH), help="state matrix json")
    parser.add_argument("--state", action="append", help="limit to state ids (repeatable)")
    parser.add_argument("--viewport", action="append", help="limit to WxH viewports (repeatable)")
    parser.add_argument("--timeout", type=int, default=30, help="per page load timeout in seconds")
    parser.add_argument("--json", action="store_true", help="append a JSON summary line")
    parser.add_argument("--self-test", action="store_true", help="prove the checker catches bad pages")
    args = parser.parse_args(argv)
    ck.make_stdio_utf8()
    if args.matrix and not Path(args.matrix).exists():
        print("[FAIL] matrix not found: " + args.matrix)
        return 2
    return selftest(argv) if args.self_test else run_live(args)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
