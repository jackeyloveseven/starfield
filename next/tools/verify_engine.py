#!/usr/bin/env python
"""M1 engine base verification: real page assertions plus a canary self-test.

What it proves on the real demo page:
  1. gl.getError() == 0 after a rendered frame (plus the engine's own error counters)
  2. exactly one WebGL context / one renderer on the page
  3. a WEBGL_lose_context loss self-heals to a non-black frame within 1 second
  4. trauma-based feedback returns to exactly zero (and shake == trauma^2)
  5. the pools keep their capacity after 10000 acquire/release cycles

--self-test first runs every detector against a canary page that carries one deliberate defect.
A detector that passes its canary is deaf and fails the self-test. Only then is the real page
judged. A broken run reports FAIL and exits non-zero; nothing is faked.

Usage (Windows, repo root):
  D:\\software\\miniconda\\python.exe next\\tools\\verify_engine.py --self-test
"""
import argparse
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "verify"))

from playwright.sync_api import sync_playwright  # noqa: E402

from detectors import DETECTORS, PageProbe, Result  # noqa: E402
from pages import canary_urls, real_page_url  # noqa: E402

PLAYWRIGHT_ARGS = [
    "--no-sandbox",
    "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader",
    "--disable-gpu-sandbox",
]


def parse_args():
    parser = argparse.ArgumentParser(description="Verify the Starfield M1 engine base in a headless browser.")
    parser.add_argument("--self-test", action="store_true", help="prove every detector fails a deliberately broken page")
    parser.add_argument("--browser", default="chrome", choices=["chrome", "msedge", "bundled"],
                        help="browser channel; 'bundled' requires playwright's own chromium")
    parser.add_argument("--headed", action="store_true", help="show the browser window")
    parser.add_argument("--json", action="store_true", help="print the machine-readable result at the end")
    return parser.parse_args()


def launch_browser(playwright, args):
    kwargs = {"headless": not args.headed, "args": PLAYWRIGHT_ARGS}
    channels = [args.browser] if args.browser != "bundled" else [None]
    if args.browser == "chrome":
        channels.append("msedge")
    errors = []
    for channel in channels:
        if channel is not None:
            kwargs["channel"] = channel
        try:
            return playwright.chromium.launch(**kwargs), channel or "bundled"
        except Exception as error:  # try the next installed channel
            errors.append("%s: %s" % (channel, error))
    raise SystemExit("cannot launch a browser: " + " | ".join(errors))


def open_page(browser, url):
    page = browser.new_page(viewport={"width": 800, "height": 600})
    page_errors = []

    def on_page_error(error):
        page_errors.append("pageerror: " + str(error))

    def on_console(message):
        if message.type in ("error", "assert"):
            page_errors.append("%s: %s" % (message.type, message.text))

    page.on("pageerror", on_page_error)
    page.on("console", on_console)
    page.goto(url, wait_until="load", timeout=30000)
    ready = False
    try:
        page.wait_for_function("window.SF && window.SF.ready === true", timeout=20000)
        ready = True
    except Exception:
        ready = False
    return page, page_errors, ready


def run_detectors(browser, url, detector_items, expect_pass):
    """Run detectors on one page; returns list of (Result, ready, page_errors)."""
    page, page_errors, ready = open_page(browser, url)
    results = []
    if not ready:
        for name, detector in detector_items:
            results.append((Result(name, False, ["page did not boot: SF.ready !== true", str(page_errors[:3])]),
                            ready, page_errors))
        page.close()
        return results
    probe = PageProbe(page)
    for _name, detector in detector_items:
        context = {"page_errors": page_errors, "expect_pass": expect_pass}
        try:
            result = detector(probe, context)
        except Exception as error:  # a detector crash is a failure, never a pass
            result = Result(detector.__name__, False, ["detector raised: %s" % error])
        results.append((result, ready, page_errors))
    page.close()
    return results


def print_result(result, prefix=""):
    print(prefix + result.line())
    for line in result.detail:
        print("      " + line)


def main():
    args = parse_args()
    started = time.time()
    real_url = real_page_url()
    print("[verify] python=%s" % sys.version.split()[0])
    print("[verify] real page: %s" % real_url)

    failures = []
    with sync_playwright() as playwright:
        browser, channel = launch_browser(playwright, args)
        print("[verify] browser=%s headless=%s" % (channel, not args.headed))

        if args.self_test:
            print("[self-test] every detector must FAIL on its canary page (proof it is not deaf)")
            urls = canary_urls()
            canary_failures = 0
            for name, detector in DETECTORS:
                url = urls.get(name)
                if url is None:
                    canary_failures += 1
                    print("[self-test] MISSING canary for %s" % name)
                    continue
                results = run_detectors(browser, url, [(name, detector)], expect_pass=False)
                result, ready, page_errors = results[0]
                if not ready:
                    canary_failures += 1
                    print_result(result, "[self-test] CANARY-BROKEN %s -> " % name)
                    continue
                if result.ok:
                    canary_failures += 1
                    print("[self-test] DEAF DETECTOR: %s PASSED its broken canary (expected FAIL)" % name)
                    print_result(result, "[self-test] ")
                else:
                    print("[self-test] OK %s rejected its canary (expected FAIL)" % name)
                    for line in result.detail:
                        print("      " + line)
            extra_url = urls.get("pool-growth")
            if extra_url is not None:
                growth_result, ready, _ = run_detectors(browser, extra_url, [("pool-growth", DETECTORS[2][1])],
                                                        expect_pass=False)[0]
                if not ready or growth_result.ok:
                    canary_failures += 1
                    print("[self-test] DEAF DETECTOR: pool growth canary was not rejected (expected FAIL)")
                else:
                    print("[self-test] OK pool detector rejected the capacity-growth canary (expected FAIL)")
                    for line in growth_result.detail:
                        print("      " + line)
            if canary_failures > 0:
                failures.append("%d canary self-test failure(s)" % canary_failures)
                print("[self-test] FAIL %d canary problem(s)" % canary_failures)
            else:
                print("[self-test] PASS every detector rejected a broken page")

        print("[verify] running detectors on the real page (expected PASS)")
        results = run_detectors(browser, real_url, DETECTORS, expect_pass=True)
        report = []
        for result, ready, _errors in results:
            print_result(result)
            report.append(result.as_dict())
            if not result.ok:
                failures.append(result.name)
        browser.close()

    elapsed = round(time.time() - started, 2)
    if args.json:
        print("[json] " + str({"results": report, "failures": failures, "elapsed": elapsed}))
    if failures:
        print("[verify] FAIL after %.2fs: %s" % (elapsed, ", ".join(failures)))
        return 1
    print("[verify] PASS all detectors after %.2fs" % elapsed)
    return 0


if __name__ == "__main__":
    sys.exit(main())
