"""Single-file packer CLI for Starfield Next (M6).

  python next/tools/build_singlefile.py                 # build next/dist/starfield-next.html
  python next/tools/build_singlefile.py --self-test     # hermetic proof of the packer
  python next/tools/build_singlefile.py --json          # machine-readable summary

Exit codes (checkkit contract): 0 PASS or SKIP (modules not ready yet), 1 FAIL,
2 usage/environment error, 3 SKIP. Never writes outside next/.

Self-test builds a fake module tree (TypeScript imports, an interface, a CSS file)
in a scratch directory, packs it with the real libs/three.min.js, then proves:
one output file, zero external resource positions, CSS inlined, types erased,
byte-identical rebuild under a fixed SOURCE_DATE_EPOCH, the artifact loads in a
headless browser with zero page errors and zero network requests, and that a
missing module tree reports SKIP while a missing libs/three.min.js reports FAIL.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import build_lib as bl  # noqa: E402
import checkkit as ck  # noqa: E402
from checkkit import NEXT_DIR, REPO_DIR, rel, temp_root  # noqa: E402

FIXTURE_ENTRY = """import { add } from './core/mathx.js';
import { ProbeSpec } from './core/mathx.js';
import { mountPanel } from './ui/panel.js';

interface SelftestState { ready: boolean; sum: number; libRev: string; pressed: string }

const spec: ProbeSpec = { label: 'fixture', weight: 2 };
const state: SelftestState = {
  ready: true,
  sum: add(2, spec.weight),
  libRev: String((globalThis as any).THREE.REVISION),
  pressed: 'none',
};
mountPanel(spec);
(globalThis as any).__SF_SELFTEST__ = state;
"""

FIXTURE_MATH = """export interface ProbeSpec { label: string; weight: number }

export function add(a: number, b: number): number {
  return a + b;
}
"""

FIXTURE_PANEL = """import { ProbeSpec } from './mathx.js';

export function mountPanel(spec: ProbeSpec): void {
  const node = document.createElement('div');
  node.className = 'sf-fixture-panel';
  node.setAttribute('data-testid', 'sf-fixture-panel');
  node.textContent = spec.label;
  document.body.appendChild(node);
  (globalThis as any).__SF_FIXTURE_PANEL__ = true;
}
"""

FIXTURE_CSS = """/* fixture css: must be inlined and must keep this marker verbatim */
.sf-fixture-panel {
  --sf-fixture-marker: inline-css-ok;
  color: #123456;
  font-size: 12px;
}
"""


def make_fixture(next_root: Path) -> None:
    src = next_root / "src"
    (src / "core").mkdir(parents=True, exist_ok=True)
    (src / "ui").mkdir(parents=True, exist_ok=True)
    (src / "main.ts").write_text(FIXTURE_ENTRY, encoding="utf-8", newline="\n")
    (src / "core" / "mathx.ts").write_text(FIXTURE_MATH, encoding="utf-8", newline="\n")
    (src / "ui" / "panel.ts").write_text(FIXTURE_PANEL, encoding="utf-8", newline="\n")
    (src / "ui" / "fixture.css").write_text(FIXTURE_CSS, encoding="utf-8", newline="\n")


def probe_selftest_page(html_path: Path) -> dict:
    """Load the pack in headless Chrome once and return the observable state."""
    from playwright.sync_api import sync_playwright

    view = {"width": 412, "height": 915}
    errors: list[str] = []
    console_errors: list[str] = []
    result: dict = {"reachable": False}
    with sync_playwright() as pw:
        browser = ck.launch_chromium(pw)
        page = browser.new_page(viewport=view)
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        try:
            page.goto(html_path.as_uri(), wait_until="load", timeout=30000)
            page.wait_for_function("() => !!window.__SF_SELFTEST__", timeout=15000)
            result["reachable"] = True
            result["state"] = page.evaluate("() => window.__SF_SELFTEST__")
            result["panel"] = page.evaluate("() => !!window.__SF_FIXTURE_PANEL__")
            result["css"] = page.evaluate(
                "() => getComputedStyle(document.querySelector('.sf-fixture-panel')).getPropertyValue('--sf-fixture-marker')"
            )
            result["resources"] = page.evaluate("() => performance.getEntriesByType('resource').length")
            result["build"] = page.evaluate("() => window.__SF_NEXT_BUILD__ || null")
        finally:
            browser.close()
    result["errors"] = errors
    result["console_errors"] = console_errors
    return result


def selftest(argv: list[str]) -> int:
    st = ck.SelfTest("build_singlefile --self-test")
    work = temp_root("buildselftest")
    next_root = work / "next"
    make_fixture(next_root)
    libs_dir = REPO_DIR / "libs"
    os.environ["SOURCE_DATE_EPOCH"] = "1700000000"
    started = time.perf_counter()
    first = bl.build(next_root, "dist/a.html", libs_dir=libs_dir)
    st.check("build.status", first.status == "PASS", first.message if first.status != "PASS" else "", )
    if first.status != "PASS":
        print(first.log[-2000:] if first.log else "", file=sys.stderr)
        print("scratch kept: " + str(work), file=sys.stdout)
        return st.finish()
    dist = next_root / "dist"
    artifacts = sorted(p.name for p in dist.iterdir())
    st.check("artifact.single-file", artifacts == ["a.html"], ",".join(artifacts))
    hits = bl.audit_external_refs(first.html)
    st.check("artifact.no-external-refs", hits == [], "; ".join(hits[:4]))
    st.check("artifact.no-esm-syntax", not re.search(r"(?m)^\s*(?:import|export)\s", first.html), "bundle is IIFE")
    st.check("artifact.css-inlined", "--sf-fixture-marker" in first.html, "fixture css present")
    st.check("artifact.types-erased", "interface ProbeSpec" not in first.html and "add(2, spec.weight)" in first.html, "")
    st.check("artifact.three-inlined", "THREE" in first.html and first.size > 600_000, str(first.size) + " bytes")
    st.check("artifact.sources-counted", first.size > 0 and "sources=4" in first.html, "ts=3 css=1")
    second = bl.build(next_root, "dist/b.html", libs_dir=libs_dir)
    st.check("deterministic.rebuild", second.status == "PASS" and second.sha256 == first.sha256,
             "sha256 " + first.sha256[:16])
    elapsed = int((time.perf_counter() - started) * 1000)

    if ck.playwright_available():
        page = probe_selftest_page(dist / "a.html")
        st.check("browser.loads", page.get("reachable", False), "file:// load")
        state = page.get("state") or {}
        st.check("browser.fixture-runs", state.get("ready") is True and state.get("sum") == 4,
                 "sum=" + str(state.get("sum")))
        st.check("browser.three-global", state.get("libRev") == "128", "THREE.REVISION=" + str(state.get("libRev")))
        st.check("browser.css-applied", "inline-css-ok" in str(page.get("css", "")), "custom property resolved")
        st.check("browser.zero-network", page.get("resources") == 0, "resource entries=" + str(page.get("resources")))
        st.check("browser.zero-page-errors", not page.get("errors"), "; ".join(page.get("errors") or [])[:200])
        st.check("browser.zero-console-errors", not page.get("console_errors"),
                 "; ".join(page.get("console_errors") or [])[:200])
        build_meta = page.get("build") or {}
        st.check("browser.build-meta", build_meta.get("sources") == 4, "window.__SF_NEXT_BUILD__")
    else:
        st.skip("browser.*", "playwright not importable (ENV-LIMITED)")

    empty = work / "empty-next"
    (empty / "src").mkdir(parents=True)
    not_ready = bl.build(empty, "dist/x.html", libs_dir=libs_dir)
    st.check("graceful.not-ready-is-skip", not_ready.status == "SKIP" and not_ready.code == 3, not_ready.message)
    nolibs = work / "nolibs-next"
    (nolibs / "src").mkdir(parents=True)
    (nolibs / "src" / "main.ts").write_text("export const x = 1;\n", encoding="utf-8")
    missing = bl.build(nolibs, "dist/y.html", libs_dir=work / "libs-missing")
    st.check("graceful.missing-lib-is-fail", missing.status == "FAIL" and "three.min.js" in missing.message, missing.message)

    synth = work / "synth-next"
    (synth / "src" / "mod").mkdir(parents=True)
    (synth / "src" / "mod" / "unit.ts").write_text("export const unit = 42;\n", encoding="utf-8")
    synthetic = bl.build(synth, "dist/s.html", libs_dir=libs_dir)
    st.check("graceful.synthetic-entry", synthetic.status == "PASS" and "bundle:synthetic" in synthetic.html,
             synthetic.message)

    code = st.finish()
    if code == 0:
        ck.rm_quietly(work)
        print("scratch removed: " + rel(work, ck.REPO_DIR) + " (pass)")
    else:
        print("scratch kept for inspection: " + str(work))
    print("build elapsed: " + str(elapsed) + " ms")
    return code


def cmd_build(args: argparse.Namespace) -> int:
    next_dir = Path(args.root).resolve() if args.root else NEXT_DIR
    t0 = time.perf_counter()
    result = bl.build(
        next_dir,
        args.out,
        entry=args.entry,
        libs_dir=Path(args.libs).resolve() if args.libs else None,
        minify=bool(args.minify),
    )
    elapsed = int((time.perf_counter() - t0) * 1000)
    sources = result.sources
    if sources:
        print("sources: ts=" + str(len(sources.ts_files)) + " css=" + str(len(sources.css_files))
              + " libs=" + str(len(sources.libs)) + " entry=" + (rel(sources.entry) if sources.entry else "synthetic"))
    for warning in result.warnings:
        print("WARN: " + warning)
    print("[" + result.status + "] " + result.message + "  (" + str(elapsed) + " ms)")
    if result.ok and result.out_path:
        print("artifact: " + str(result.out_path))
        print("sha256: " + result.sha256)
        print("bytes: " + str(result.size))
    if args.json:
        payload = {
            "status": result.status,
            "code": result.code,
            "message": result.message,
            "out": str(result.out_path) if result.out_path else None,
            "sha256": result.sha256,
            "bytes": result.size,
            "warnings": result.warnings,
            "ms": elapsed,
        }
        print(json.dumps(payload, ensure_ascii=True))
    if not result.ok and result.log:
        print("--- esbuild log (head) ---")
        print(ck.head(result.log, 40))
    return result.code


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Pack next/src into one HTML file (no external requests).")
    parser.add_argument("--root", help="next/ root (default: the repository next/)")
    parser.add_argument("--entry", help="entry file inside next/, e.g. src/main.ts")
    parser.add_argument("--out", help="output path inside next/ (default: dist/starfield-next.html)")
    parser.add_argument("--libs", help="directory holding three.min.js and addons (default: repo libs/)")
    parser.add_argument("--minify", action="store_true", help="minify the bundled module code")
    parser.add_argument("--json", action="store_true", help="append a JSON summary line")
    parser.add_argument("--self-test", action="store_true", help="hermetic self-test of the packer")
    args = parser.parse_args(argv)
    ck.make_stdio_utf8()
    try:
        return selftest(argv) if args.self_test else cmd_build(args)
    except KeyboardInterrupt:
        return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
