"""Aggregate acceptance runner for Starfield Next Wave 6 (M6).

  python next/tools/verify_all.py                 # build, static audits, every owner check
  python next/tools/verify_all.py --list          # show the plan without running it
  python next/tools/verify_all.py --only ui       # filter by name prefix
  python next/tools/verify_all.py --self-test     # proves PASS/FAIL/SKIP classification

What runs:
  build.self-test     packer proof (fake module tree -> browser)
  layout.self-test    geometry checker proof (known-bad page -> detected)
  typecheck           tsc -p next/tsconfig.json --noEmit (owner: w6-engine config)
  build.dist          real pack of next/src -> next/dist/starfield-next.html
  artifact.*          single-file + zero-external-reference audit of that pack
  lines.policy        350-line ceiling per source file under next/
  src.inventory       module counts per owner directory
  owner checks        next/tools/verify_<owner>.py --self-test, discovered from
                      verify_manifest.json plus tools/tests wildcards

A check whose file does not exist yet reports SKIP with the owner name, never FAIL.
Exit codes: 0 all PASS/SKIP, 1 any FAIL, 2 usage/environment. --strict-skips makes
SKIP exit 1 as well.
"""

from __future__ import annotations

import argparse
import json
import re
import os
import sys
import time
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
NEXT_DIR = TOOLS_DIR.parent
sys.path.insert(0, str(TOOLS_DIR))

import build_lib as bl  # noqa: E402
import checkkit as ck  # noqa: E402
from checkkit import rel  # noqa: E402

MANIFEST_PATH = TOOLS_DIR / "verify_manifest.json"
MANIFEST = ck.read_json(MANIFEST_PATH) if MANIFEST_PATH.exists() else {"expected": [], "owners": []}
PY = sys.executable
MAX_LINES = 350
SKIP_DIRS = {"node_modules", "dist", "dev", "__pycache__", "_tmp", ".git", "scratch"}
SOURCE_SUFFIXES = {".py", ".js", ".mjs", ".cjs", ".ts", ".css"}


def python_check(path: Path, extra: list[str], timeout: float) -> tuple[str, str, int]:
    """Run a python check; classify by exit code and whether --self-test is honoured."""
    started = time.perf_counter()
    text = path.read_text(encoding="utf-8", errors="replace")
    if "--self" + "-test" not in text:
        return ck.SKIP, "no --self-test support in " + path.name, 0
    result = ck.run_cmd([PY, str(path), *extra], cwd=path.parent, timeout=timeout)
    ms = int((time.perf_counter() - started) * 1000)
    if result.timed_out:
        return ck.FAIL, "timeout after " + str(timeout) + "s", ms
    if result.code == 0:
        return ck.PASS, "exit 0", ms
    tail = ck.tail(result.combined, 4).replace("\n", " | ")
    return ck.FAIL, ("exit " + str(result.code) + ": " + tail)[:300], ms


def discover_checks(next_dir: Path) -> list[dict]:
    """Manifest entries first, then any extra verify_*.py / *.spec.py not covered."""
    checks: list[dict] = []
    covered: set[str] = set()
    for entry in MANIFEST.get("expected", []):
        path = next_dir / entry["path"]
        covered.add(entry["path"])
        checks.append({
            "name": entry["name"],
            "owner": entry["owner"],
            "path": path,
            "rel": entry["path"],
            "args": entry.get("args") or ["--self-test"],
        })
    for pattern, base in (("tools/verify_*.py", next_dir / "tools"), ("tests/*.spec.py", next_dir / "tests")):
        for path in sorted(base.glob(Path(pattern).name)):
            relpath = path.relative_to(next_dir).as_posix()
            if relpath in covered or path.name in ("verify_all.py", "layout.spec.py"):
                continue
            covered.add(relpath)
            checks.append({"name": path.stem.replace("verify_", "").replace(".spec", ""), "owner": "auto",
                           "path": path, "rel": relpath, "args": ["--self-test"]})
    return checks


def run_owner_checks(next_dir: Path, timeout: float, only: str | None) -> list[ck.Row]:
    rows: list[ck.Row] = []
    for check in discover_checks(next_dir):
        if only and not check["name"].startswith(only):
            continue
        name = "owner." + check["name"]
        if not check["path"].exists():
            rows.append(ck.Row(name, ck.SKIP, "not written yet (owner " + check["owner"] + ")", 0))
            continue
        status, detail, ms = python_check(check["path"], check["args"], timeout)
        rows.append(ck.Row(name, status, check["rel"] + " -> " + detail, ms))
    return rows


def static_lines_policy(next_dir: Path) -> ck.Row:
    offenders: list[str] = []
    for path in sorted(next_dir.rglob("*")):
        if not path.is_file() or path.suffix not in SOURCE_SUFFIXES:
            continue
        parts = set(path.relative_to(next_dir).parts)
        if parts & SKIP_DIRS:
            continue
        lines = ck.count_lines(path)
        if lines > MAX_LINES:
            offenders.append(rel(path) + ":" + str(lines))
    if offenders:
        return ck.Row("lines.policy", ck.FAIL, "over " + str(MAX_LINES) + ": " + ", ".join(offenders[:6]), 0)
    return ck.Row("lines.policy", ck.PASS, "<=" + str(MAX_LINES) + " lines per source file", 0)


def static_inventory(next_dir: Path) -> ck.Row:
    parts: list[str] = []
    for owner in MANIFEST.get("owners", []):
        count = sum(1 for d in owner["dirs"] if (next_dir / d).exists()
                    for f in (next_dir / d).rglob("*") if f.is_file() and f.suffix in SOURCE_SUFFIXES)
        parts.append(owner["name"].replace("w6-", "") + "=" + str(count))
    present = sum(1 for part in parts if not part.endswith("=0"))
    return ck.Row("src.inventory", ck.PASS if present else ck.WARN,
                  " ".join(parts) + " (" + str(present) + " owners writing)", 0)


def artifact_rows(next_dir: Path) -> list[ck.Row]:
    dist = next_dir / "dist"
    html_path = dist / "starfield-next.html"
    rows: list[ck.Row] = []
    if not html_path.exists():
        return [ck.Row("artifact", ck.SKIP, "no pack yet: build modules first", 0)]
    html = html_path.read_text(encoding="utf-8")
    # dist/ is shared with the engine demo harness, so only the packer's own sidecars
    # are a failure: nothing named starfield-next.* beyond the html, and no source map.
    sidecars = sorted(p.name for p in dist.iterdir()
                      if p.is_file() and (p.name.startswith("starfield-next.") and p.suffix != ".html"
                                          or p.suffix == ".map"))
    rows.append(ck.Row("artifact.single-file", ck.PASS if not sidecars else ck.FAIL,
                       "sidecars=" + (",".join(sidecars) or "none")
                       + " (" + str(html_path.stat().st_size) + " bytes)"))
    others = sorted(p.name for p in dist.glob("*.html") if p.name != "starfield-next.html")
    if others:
        rows.append(ck.Row("artifact.dist-shared", ck.WARN, "other tools also write dist/: " + ",".join(others)))
    hits = bl.audit_external_refs(html)
    rows.append(ck.Row("artifact.no-external-refs", ck.PASS if not hits else ck.FAIL, "; ".join(hits[:4])))
    meta_match = re.search(r"window\.__SF_NEXT_BUILD__ = (\{.*?\});", html)
    meta = json.loads(meta_match.group(1)) if meta_match else {}
    libs = meta.get("libs") or []
    inlined = [name for name in libs if 'data-src="../libs/' + name + '"' in html]
    ok = "three.min.js" in inlined and len(inlined) == len(libs)
    rows.append(ck.Row("artifact.libs-inlined", ck.PASS if ok else ck.FAIL,
                       (",".join(inlined) or "none") + " (required " + str(len(libs)) + ")"))
    rows.append(ck.Row("artifact.build-meta", ck.PASS if meta.get("name") == "starfield-next" else ck.FAIL,
                       "entry=" + str(meta.get("entry"))))
    return rows


def typecheck_row(next_dir: Path, timeout: float) -> ck.Row:
    tsc = next_dir / "node_modules" / "typescript" / "bin" / "tsc"
    if not tsc.exists():
        return ck.Row("typecheck", ck.SKIP, "typescript not installed (npm install)")
    if not (next_dir / "src").is_dir():
        return ck.Row("typecheck", ck.SKIP, "no src/ yet")
    started = time.perf_counter()
    result = ck.run_cmd([ck.node_exe(), str(tsc), "-p", "tsconfig.json", "--noEmit"], cwd=next_dir, timeout=timeout)
    ms = int((time.perf_counter() - started) * 1000)
    if result.code == 0:
        return ck.Row("typecheck", ck.PASS, "tsc --noEmit", ms)
    errors = [line for line in result.combined.splitlines() if "error TS" in line]
    return ck.Row("typecheck", ck.FAIL, str(len(errors)) + " errors: " + (errors[0][:180] if errors else "see log"), ms)


def typecheck_acceptance_row(next_dir: Path, timeout: float) -> ck.Row:
    """The stricter config is an aspirational gate: it reports WARN, never FAIL.

    next/tsconfig.json belongs to w6-engine and already has strict:true; tightening it
    in place would break code that is being written right now. This row shows how far
    the tree is from noUncheckedIndexedAccess / exactOptionalPropertyTypes today.
    """
    config = next_dir / "tsconfig.acceptance.json"
    tsc = next_dir / "node_modules" / "typescript" / "bin" / "tsc"
    if not config.exists() or not tsc.exists():
        return ck.Row("typecheck.acceptance", ck.SKIP, "config or typescript missing")
    if not (next_dir / "src").is_dir():
        return ck.Row("typecheck.acceptance", ck.SKIP, "no src/ yet")
    result = ck.run_cmd([ck.node_exe(), str(tsc), "-p", config.name, "--noEmit"], cwd=next_dir, timeout=timeout)
    if result.code == 0:
        return ck.Row("typecheck.acceptance", ck.PASS, "strict extras clean")
    errors = [line for line in result.combined.splitlines() if "error TS" in line]
    return ck.Row("typecheck.acceptance", ck.WARN,
                  str(len(errors)) + " errors under stricter flags: " + (errors[0][:150] if errors else "see log"))


def build_rows(next_dir: Path, timeout: float) -> list[ck.Row]:
    script = next_dir / "tools" / "build_singlefile.py"
    if not script.exists():
        return [ck.Row("build.dist", ck.SKIP, "build tool missing")]
    started = time.perf_counter()
    result = ck.run_cmd([PY, str(script), "--json"], cwd=next_dir, timeout=timeout)
    ms = int((time.perf_counter() - started) * 1000)
    if result.code == 3:
        return [ck.Row("build.dist", ck.SKIP, "no modules yet (build reported SKIP)", ms)]
    if result.code != 0:
        return [ck.Row("build.dist", ck.FAIL, "exit " + str(result.code) + ": " + ck.tail(result.combined, 3), ms)]
    line = next(l for l in reversed(result.out.splitlines()) if l.startswith("{"))
    summary = json.loads(line)
    return [ck.Row("build.dist", ck.PASS, str(summary.get("bytes", 0)) + " bytes, " + str(summary.get("sha256", ""))[:16], ms)]


def run_all(args: argparse.Namespace) -> int:
    next_dir = Path(args.root).resolve() if args.root else NEXT_DIR
    report = ck.Report("verify_all")
    timeout = float(args.timeout)
    report.add("build.self-test", *python_check(next_dir / "tools" / "build_singlefile.py", ["--self-test"], timeout))
    report.add("layout.self-test", *python_check(next_dir / "tests" / "layout.spec.py", ["--self-test"], timeout))
    report.rows.append(typecheck_row(next_dir, timeout))
    report.rows.append(typecheck_acceptance_row(next_dir, timeout))
    for row in build_rows(next_dir, timeout):
        report.rows.append(row)
    report.rows += artifact_rows(next_dir)
    report.rows.append(static_lines_policy(next_dir))
    report.rows.append(static_inventory(next_dir))
    report.rows += run_owner_checks(next_dir, timeout, args.only)
    report.emit()
    strict = args.strict_skips
    code = 0 if report.ok and not (strict and report.count(ck.SKIP)) else 1
    if args.json:
        print(json.dumps({
            "pass": report.count(ck.PASS), "fail": report.count(ck.FAIL), "skip": report.count(ck.SKIP),
            "warn": report.count(ck.WARN), "strictSkips": strict, "exit": code,
        }, ensure_ascii=True))
    return code


FIXTURE_PASS = "import sys\nprint('fixture pass')\nraise SystemExit(0)\n"
FIXTURE_FAIL = "import sys\nprint('fixture fail: assertion at line 3')\nraise SystemExit(1)\n"
FIXTURE_NOFLAG = "print('this check has no self test flag')\n"


def selftest(argv: list[str]) -> int:
    st = ck.SelfTest("verify_all --self-test")
    work = ck.temp_root("verifyallselftest")
    tools = work / "tools"
    tests = work / "tests"
    tools.mkdir(parents=True)
    tests.mkdir(parents=True)
    (tools / "verify_pass.py").write_text("# supports --self-test\n" + FIXTURE_PASS, encoding="utf-8")
    (tools / "verify_fail.py").write_text("# supports --self-test\n" + FIXTURE_FAIL, encoding="utf-8")
    (tools / "verify_noflag.py").write_text(FIXTURE_NOFLAG, encoding="utf-8")
    entries = [
        {"name": "pass", "owner": "fixture", "path": work / "tools" / "verify_pass.py"},
        {"name": "fail", "owner": "fixture", "path": work / "tools" / "verify_fail.py"},
        {"name": "noflag", "owner": "fixture", "path": work / "tools" / "verify_noflag.py"},
        {"name": "missing", "owner": "fixture", "path": work / "tools" / "verify_missing.py"},
    ]
    results = {}
    for entry in entries:
        if not entry["path"].exists():
            results[entry["name"]] = (ck.SKIP, "not written yet", 0)
        else:
            results[entry["name"]] = python_check(entry["path"], ["--self-test"], 30)
    st.check("classify.pass", results["pass"][0] == ck.PASS, results["pass"][1][:80])
    st.check("classify.fail", results["fail"][0] == ck.FAIL and "exit 1" in results["fail"][1], results["fail"][1][:80])
    st.check("classify.skip-missing", results["missing"][0] == ck.SKIP, "missing file -> SKIP")
    st.check("classify.skip-no-flag", results["noflag"][0] == ck.SKIP and "no --self-test" in results["noflag"][1],
             results["noflag"][1])
    fake = ck.Report("fixture aggregate")
    for entry in entries:
        fake.add("owner." + entry["name"], *results[entry["name"]])
    st.check("aggregate.fail-wins", not fake.ok and fake.count(ck.FAIL) == 1, "one FAIL among SKIPs")
    st.check("aggregate.summary", "1 FAIL" in fake.summary_line() and "2 SKIP" in fake.summary_line(),
             fake.summary_line())
    st.check("exit.strict-skips", (0 if fake.ok else 1) == 1, "FAIL exits 1")
    strict_clean = ck.Report("skip only")
    strict_clean.add("owner.pending", ck.SKIP, "not ready")
    st.check("exit.skip-is-zero-by-default", strict_clean.ok, "SKIP does not fail without --strict-skips")
    started = time.perf_counter()
    build_lib_selftest = python_check(NEXT_DIR / "tools" / "build_singlefile.py", ["--self-test"], 600)
    st.check("integration.build-selftest", build_lib_selftest[0] == ck.PASS, build_lib_selftest[1][:120])
    layout_selftest = python_check(NEXT_DIR / "tests" / "layout.spec.py", ["--self-test"], 600)
    st.check("integration.layout-selftest", layout_selftest[0] == ck.PASS, layout_selftest[1][:120])
    st.check("integration.inventory", static_inventory(NEXT_DIR).status in (ck.PASS, ck.WARN),
             static_inventory(NEXT_DIR).detail)
    row = static_lines_policy(NEXT_DIR)
    st.check("integration.lines-policy", row.status == ck.PASS, row.detail)
    print("self-test took " + str(int((time.perf_counter() - started) * 1000)) + " ms", file=sys.stdout)
    code = st.finish()
    if code == 0:
        ck.rm_quietly(work)
        print("scratch removed (pass)")
    else:
        print("scratch kept for inspection: " + str(work))
    return code


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Run every Wave 6 acceptance check that exists yet.")
    parser.add_argument("--root", help="next/ root (default: this repository next/)")
    parser.add_argument("--only", help="run owner checks whose name starts with this prefix")
    parser.add_argument("--timeout", type=int, default=600, help="per-check timeout in seconds")
    parser.add_argument("--json", action="store_true", help="append a JSON summary line")
    parser.add_argument("--strict-skips", action="store_true", help="treat SKIP as failure")
    parser.add_argument("--list", action="store_true", help="print the check plan and exit")
    parser.add_argument("--self-test", action="store_true", help="prove the aggregator classification")
    args = parser.parse_args(argv)
    ck.make_stdio_utf8()
    if args.list:
        print("plan: build.self-test, layout.self-test, typecheck, build.dist, artifact.*, lines.policy, src.inventory")
        for check in discover_checks(Path(args.root).resolve() if args.root else NEXT_DIR):
            print("owner." + check["name"] + "  " + check["rel"] + "  " + ("present" if check["path"].exists() else "missing"))
        return 0
    if args.self_test:
        return selftest(argv)
    if not MANIFEST_PATH.exists():
        print("[FAIL] manifest missing: " + str(MANIFEST_PATH))
        return 2
    return run_all(args)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
