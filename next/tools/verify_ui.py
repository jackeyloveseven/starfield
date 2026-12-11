"""next/tools/verify_ui.py - the acceptance harness for next/src/ui.

  python verify_ui.py --self-test     # prove the detector catches bad pages
  python verify_ui.py                 # static audit + 4-viewport x 6-state sweep

Assertions (every measured state): 0 out-of-bounds, 0 overlap, 0 clipped text,
body text >= 11px, micro labels >= 9.5px, hit targets >= 40px, one scroller,
4.5:1 text contrast, and zero forced-property overrides in the sources.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uicheck_core as core  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

NEXT = HERE.parent
SRC = NEXT / "src" / "ui"
DIST = NEXT / "dist" / "ui"

VIEWPORTS = [
    ("360x780", 360, 780),
    ("412x915", 412, 915),
    ("915x412", 915, 412),
    ("1440x900", 1440, 900),
]
PANELS = ["planetarium", "hangar", "codex", "studio", "settings"]
A_JS = "() => ({ open: window.__SF_UI__.isOpen(), top: window.__SF_UI__.topId() })"


def ensure_page() -> str:
    """Build the page when it is missing or older than its sources."""
    index = DIST / "index.html"
    sources = [p for p in SRC.glob("*") if p.suffix in (".css", ".ts")]
    stale = (not index.exists()) or any(
        path.stat().st_mtime > index.stat().st_mtime for path in sources)
    if stale:
        node = shutil.which("node") or "node"
        print("build: " + str(index) + " missing or stale, running tools/build_ui.mjs")
        subprocess.run([node, str(HERE / "build_ui.mjs"), "--quiet"], check=False)
    return core.find_page(DIST)


def wait_ready(page) -> None:
    page.wait_for_function("() => document.documentElement.dataset.boot === 'ready'", timeout=15000)
    page.wait_for_timeout(120)


def measure(page) -> dict:
    return core.evaluate(page.evaluate(core.metrics_js()))


def context_for(browser, width: int, height: int):
    return browser.new_context(
        viewport={"width": width, "height": height},
        device_scale_factor=1,
        is_mobile=width < 600,
        has_touch=width < 600,
    )


def sweep(browser, url: str) -> list:
    rows, errors = [], []
    for name, w, h in VIEWPORTS:
        ctx = context_for(browser, w, h)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
        page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
        page.goto(url)
        wait_ready(page)
        rows.append({"viewport": name, "state": "shell", **measure(page)})
        for panel in PANELS:
            page.evaluate("(id) => window.__SF_UI__.open(id)", panel)
            page.wait_for_timeout(420)
            state = measure(page)
            state["opened"] = page.evaluate(A_JS)
            rows.append({"viewport": name, "state": panel, **state})
            page.evaluate("() => window.__SF_UI__.closeAll()")
            page.wait_for_timeout(90)
        ctx.close()
    return rows, errors


def interactions(browser, url: str) -> list:
    checks = []

    def check(name, ok, detail=""):
        checks.append({"check": name, "ok": bool(ok), "detail": detail})

    ctx = context_for(browser, 412, 915)
    page = ctx.new_page()
    page.goto(url)
    wait_ready(page)
    page.click('[data-tab="settings"]')
    page.wait_for_timeout(420)
    inside = page.evaluate("() => !!document.activeElement.closest('[data-panel=\"settings\"]')")
    check("focus moves into panel on open", inside, page.evaluate("() => document.activeElement.className"))
    trapped = True
    for _ in range(6):
        page.keyboard.press("Tab")
        trapped = trapped and page.evaluate("() => !!document.activeElement.closest('[data-panel=\"settings\"]')")
    check("focus stays trapped by Tab", trapped)
    page.click('[data-panel="settings"] .sf-btn--danger')
    page.wait_for_timeout(320)
    check("confirm dialog is a second layer", page.evaluate("() => window.__SF_UI__.topId() === 'confirm:1'"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(420)
    check("Esc closes the dialog first", page.evaluate(
        "() => window.__SF_UI__.topId() === 'settings' && document.querySelector('[data-layer=\"confirm\"]').hidden"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(420)
    state = page.evaluate(A_JS)
    check("Esc closes the panel next", state["open"] is False, json.dumps(state))
    check("focus returns to the opener tab",
          page.evaluate("() => document.activeElement.getAttribute('data-tab')") == "settings")
    check("background lock released",
          page.evaluate("() => document.querySelector('.sf-main').dataset.locked === 'false'"))
    ctx.close()
    return checks


def safe_area(browser, url: str) -> list:
    checks = []
    ctx = context_for(browser, 360, 780)
    page = ctx.new_page()
    page.goto(url + "?safeT=44&safeB=34&safeR=0&safeL=0")
    wait_ready(page)
    top = page.evaluate("() => document.querySelector('.sf-brand').getBoundingClientRect().top")
    checks.append({"check": "safe-top inset applied (>=44)", "ok": top >= 44 - 0.75, "detail": round(top, 1)})
    tab_bottom = page.evaluate("() => document.querySelector('.sf-tab').getBoundingClientRect().bottom")
    checks.append({"check": "safe-bottom keeps tabs clear (<=746)",
                   "ok": tab_bottom <= 780 - 34 + 0.75, "detail": round(tab_bottom, 1)})
    page.evaluate("() => window.__SF_UI__.open('settings')")
    page.wait_for_timeout(420)
    footer_bottom = page.evaluate(
        "() => { const foot = document.querySelector('[data-panel=\"settings\"] .sf-panel__foot');"
        " const btns = foot.querySelectorAll('button');"
        " return btns[btns.length - 1].getBoundingClientRect().bottom; }")
    checks.append({"check": "panel footer honours safe-bottom",
                   "ok": footer_bottom <= 780 - 34 + 0.75, "detail": round(footer_bottom, 1)})
    ctx.close()
    return checks


def long_text(browser, url: str) -> list:
    ctx = context_for(browser, 360, 780)
    page = ctx.new_page()
    page.goto(url + "?lang=long")
    wait_ready(page)
    rows = [{"state": "shell", **measure(page)}]
    for panel in PANELS:
        page.evaluate("(id) => window.__SF_UI__.open(id)", panel)
        page.wait_for_timeout(400)
        rows.append({"state": panel, **measure(page)})
        page.evaluate("() => window.__SF_UI__.closeAll()")
        page.wait_for_timeout(90)
    ctx.close()
    return rows


BAD_HTML = """<!doctype html><meta charset="utf-8"><title>bad</title>
<style>
 html,body{margin:0;background:#000;color:#eaf0f6;font:13px/1.5 sans-serif}
 .oob{position:absolute;left:calc(100% - 12px);top:60px;width:160px;height:40px;background:#223}
 .tiny{font-size:8px;margin:120px 0 0 8px}
 .hit{width:32px;height:32px;padding:0;border:0;background:#335;color:#fff;font-size:10px}
 .cut{width:60px;overflow:hidden;white-space:nowrap;font-size:14px;margin:8px}
 .dim{color:#151515;font-size:14px;margin:8px}
</style>
<div class="oob">escaped box</div>
<p class="tiny">tiny paragraph text</p>
<button class="hit">x</button>
<div class="cut">a very long single line that cannot fit</div>
<p class="dim">low contrast text</p>
"""

ABUSE_HTML = """<!doctype html><meta charset="utf-8"><title>abuse</title>
<style>
 html,body{margin:0;background:#060a10;color:#eaf0f6;font:13px/1.5 sans-serif}
 .sf-micro{font-size:10px;letter-spacing:.09em}
</style>
<p class="sf-micro">every single line is marked micro one</p>
<p class="sf-micro">every single line is marked micro two</p>
<p class="sf-micro">every single line is marked micro three</p>
<p class="sf-micro">every single line is marked micro four</p>
"""

GOOD_HTML = """<!doctype html><meta charset="utf-8"><title>good</title>
<style>
 html,body{margin:0;height:100%;background:#060a10;color:#eaf0f6;font:13px/1.5 sans-serif}
 .box{display:grid;gap:8px;padding:12px}
 .btn{min-width:44px;min-height:44px;border:0;background:#234;color:#eaf0f6;font-size:13px}
 .sf-micro{font-size:10px;letter-spacing:.09em}
</style>
<div class="box"><span class="sf-micro">MICRO 10PX</span>
<p style="margin:0">body copy at thirteen pixels</p>
<button class="btn">OK</button></div>
"""


def self_test() -> int:
    print("SELF-TEST: detector calibration on synthetic pages")
    passed = failed = 0
    results = []

    def record(name, ok, detail=""):
        nonlocal passed, failed
        passed += ok
        failed += not ok
        results.append({"check": name, "ok": bool(ok), "detail": detail})
        print(("  PASS  " if ok else "  FAIL  ") + name + ((" - " + str(detail)) if detail else ""))

    with sync_playwright() as pw:
        browser, label = core.launch(pw)
        print("  browser: " + label + " " + browser.version)
        ctx = browser.new_context(viewport={"width": 360, "height": 780}, device_scale_factor=1)
        page = ctx.new_page()

        page.set_content(BAD_HTML)
        bad = core.evaluate(page.evaluate(core.metrics_js()))
        for kind in ("oob", "font-small", "hit-small", "text-clip", "contrast"):
            record("bad page raises " + kind, bad["counts"][kind] > 0, bad["examples"][kind][:1])
        record("bad page is rejected overall", bad["total"] > 0, str(bad["total"]) + " defects")

        page.set_content(ABUSE_HTML)
        abuse = core.evaluate(page.evaluate(core.metrics_js()))
        record("micro-token abuse is rejected", abuse["counts"]["micro-abuse"] > 0,
               abuse["examples"]["micro-abuse"][:1])

        page.set_content(GOOD_HTML)
        good = core.evaluate(page.evaluate(core.metrics_js()))
        record("good page is accepted", good["total"] == 0, json.dumps(good["counts"]))
        ctx.close()

        problems, _ = core.scan_text("fixture.css", ".x { color: red " + core.FORCED_TOKEN + "; }")
        record("forced-property scanner flags contraband", len(problems) == 1, problems)
        problems, _ = core.scan_text("clean.css", ".x { color: red; }")
        record("forced-property scanner passes clean css", not problems)
        real = core.scan_sources(SRC)
        record("real sources are clean", not real["problems"], real["problems"][:2])
        record("real sources stay under 350 lines",
               all(f["lines"] <= core.LINE_LIMIT for f in real["files"]),
               max(f["lines"] for f in real["files"]))
        oversized, lines = core.scan_text("huge.ts", "\n" * 360)
        record("line-limit scanner flags oversized file", bool(oversized) and lines > 350, lines)
        browser.close()

    print("SELF-TEST " + ("PASS" if failed == 0 else "FAIL") + ": " + str(passed) + " passed, " + str(failed) + " failed")
    if failed:
        print(json.dumps([r for r in results if not r["ok"]], indent=1))
        return 1
    return 0


def print_table(rows: list) -> None:
    print("  " + "view".ljust(11) + "state".ljust(13) + "elem".rjust(5) + "target".rjust(7) + "defects".rjust(8) + "  verdict")
    for row in rows:
        verdict = "ok" if row["total"] == 0 else "FAIL " + ",".join(
            k + "=" + str(v) for k, v in row["counts"].items() if v)
        print("  " + row["viewport"].ljust(11) + row["state"].ljust(13)
              + str(row["stats"]["elements"]).rjust(5) + str(row["stats"]["targets"]).rjust(7)
              + str(row["total"]).rjust(8) + "  " + verdict)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true", help="run detector calibration only")
    parser.add_argument("--json", default=str(DIST / "verify_report.json"))
    args = parser.parse_args()
    if args.self_test:
        return self_test()

    failures = []
    print("STATIC AUDIT | next/src/ui")
    static = core.scan_sources(SRC)
    print("  " + str(len(static["files"])) + " source files, " + str(static["total_lines"]) + " lines, max "
          + str(core.LINE_LIMIT) + "/file")
    for item in static["files"]:
        print("    " + item["name"].ljust(16) + str(item["lines"]).rjust(4) + " lines")
    if static["problems"]:
        failures.extend(static["problems"])
        print("  FAIL " + "; ".join(static["problems"]))
    else:
        print("  PASS zero forced-property overrides, all files within line budget")

    built = core.scan_build(DIST)
    print("ARTIFACTS | next/dist/ui")
    print("  " + ("PASS built page clean" if not built["problems"] else "FAIL " + str(built["problems"])))
    if built["problems"]:
        failures.extend(built["problems"])

    url = ensure_page()
    print("SWEEP | " + url)
    with sync_playwright() as pw:
        browser, label = core.launch(pw)
        print("  browser: " + label + " " + browser.version)
        rows, errors = sweep(browser, url)
        print_table(rows)
        for row in rows:
            if row["total"]:
                failures.append(row["viewport"] + "/" + row["state"] + ": " + str(row["total"]))
                for kind, examples in row["examples"].items():
                    for example in examples[:2]:
                        print("    " + row["viewport"] + " " + row["state"] + " " + kind + ": " + example)
        if errors:
            failures.extend(errors[:5])
            print("  FAIL page errors: " + json.dumps(errors[:3]))
        else:
            print("  PASS no console/page errors")

        print("INTERACTION | focus, focus trap, Esc layering")
        for item in interactions(browser, url):
            print(("  PASS  " if item["ok"] else "  FAIL  ") + item["check"] + "  " + str(item["detail"]))
            if not item["ok"]:
                failures.append(item["check"])

        print("SAFE AREA | 360x780 with notch overrides")
        for item in safe_area(browser, url):
            print(("  PASS  " if item["ok"] else "  FAIL  ") + item["check"] + "  " + str(item["detail"]))
            if not item["ok"]:
                failures.append(item["check"])

        print("LONG TEXT | 360x780 with +30% strings")
        stress = long_text(browser, url)
        print_table([{"viewport": "360x780", "state": row["state"], **row} for row in stress])
        stress_bad = [row for row in stress if row["total"]]
        if stress_bad:
            failures.extend(["long-text/" + row["state"] for row in stress_bad])
            for row in stress_bad:
                print("    long " + row["state"] + ": " + json.dumps(row["examples"]))
        browser.close()

    report = {"rows": rows, "self_test_passed": None, "failures": failures}
    Path(args.json).write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print("RESULT " + ("PASS" if not failures else "FAIL") + " | " + str(len(failures)) + " failure(s)")
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())