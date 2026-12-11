#!/usr/bin/env python3
"""verify_shaders.py -- compile every shader in next/src/shaders/ in a real WebGL context.

What it asserts, per program: vertex compile OK, fragment compile OK, link OK,
gl.validateProgram OK and gl.getError() == 0; it then prints the table and every
program infoLog. Static GLSL ES 1.00 lint runs first (see shaderlint.py).

Modes
  (default)     dump -> lint -> real WebGL table -> PASS/FAIL
  --self-test   prove the detector is not deaf: one known-good program must PASS,
                three deliberately broken variants must FAIL (syntax, undeclared
                identifier, vertex/fragment varying type mismatch), and the static
                lint must be silent on the library but fire on a reversed smoothstep.

Helpers: glcheck.py (node dump + headless browser), shaderlint.py (static rules).
Requirements: Node >= 22.6, Chrome or Edge. No network, no extra pip packages.

Exit codes: 0 = every assertion held, 1 = a shader or the self-test failed, 2 = environment.
"""

import argparse
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import glcheck
from shaderlint import lint_programs


def verdict(row):
    return bool(row["vert"] and row["frag"] and row["link"] and row["valid"]
                and row["glError"] == 0)


def print_table(result):
    results = result["results"]
    print("")
    print("WebGL: " + str(result.get("version")) + " | renderer: " + str(result.get("renderer")))
    print("")
    header = "%-24s %-6s %-6s %-6s %-8s %-6s %s" % (
        "NAME", "VERT", "FRAG", "LINK", "VALIDATE", "GLERR", "RESULT")
    print(header)
    print("-" * len(header))
    ok_count = 0
    for row in results:
        ok = verdict(row)
        ok_count += 1 if ok else 0
        print("%-24s %-6s %-6s %-6s %-8s %-6s %s" % (
            row["name"],
            "PASS" if row["vert"] else "FAIL",
            "PASS" if row["frag"] else "FAIL",
            "PASS" if row["link"] else "FAIL",
            "PASS" if row["valid"] else "FAIL",
            str(row["glError"]),
            "PASS" if ok else "FAIL"))
    print("-" * len(header))
    print("compiled %d/%d programs" % (ok_count, len(results)))

    print("")
    print("--- program infoLog (link + shader logs) ---")
    for row in results:
        log = (row["linkLog"] or "").strip()
        print("%-24s linkLog=%s" % (row["name"],
                                    log.replace("\n", " | ") if log else "(empty)"))
        if (row["vertLog"] or "").strip():
            print("%-24s vertex: %s" % ("", row["vertLog"].strip().replace("\n", " | ")))
        if (row["fragLog"] or "").strip():
            print("%-24s fragment: %s" % ("", row["fragLog"].strip().replace("\n", " | ")))
    return ok_count == len(results)


def make_self_test_cases(programs):
    """Return [(label, program, expect_ok)]; broken variants are mutations of real shaders."""
    by_name = {p["name"]: p for p in programs}
    good = json.loads(json.dumps(by_name["ring"]))

    broken_syntax = json.loads(json.dumps(by_name["ring"]))
    broken_syntax["name"] = "selftest/broken-syntax"
    broken_syntax["fragment"] += "\n@@ gl_FragColor = vec4(1.0);\n"

    broken_identifier = json.loads(json.dumps(by_name["ring"]))
    broken_identifier["name"] = "selftest/broken-identifier"
    broken_identifier["fragment"] = broken_identifier["fragment"].replace(
        "uFade", "uFadeNotDeclared", 1)

    broken_link = json.loads(json.dumps(by_name["origami/wingtip-trail"]))
    broken_link["name"] = "selftest/broken-varying-link"
    broken_link["fragment"] = broken_link["fragment"].replace(
        "varying float vAge;", "varying vec2 vAge;").replace(
        "(1.0 - vAge * 0.88)", "(1.0 - vAge.x * 0.88)")

    return [
        ("good-baseline", good, True),
        ("broken-syntax", broken_syntax, False),
        ("broken-identifier", broken_identifier, False),
        ("broken-varying-link", broken_link, False),
    ]


def lint_self_proof(programs):
    """Static lint must stay silent on the library and fire on a reversed smoothstep."""
    clean_issues = lint_programs(programs)
    by_name = {p["name"]: p for p in programs}
    mutated = json.loads(json.dumps(by_name["ring"]))
    mutated["name"] = "selftest/reversed-smoothstep"
    mutated["fragment"] = mutated["fragment"].replace(
        "smoothstep(0.0, 0.08, t)", "smoothstep(0.08, 0.0, t)")
    flagged = any("reversed smoothstep" in issue[3] for issue in lint_programs([mutated]))
    lines = [
        "%-26s expected=%-4s detected=%-4s %s" % (
            "lint-baseline-clean", "PASS", "PASS" if not clean_issues else "FAIL",
            "OK" if not clean_issues else "MISMATCH (%d issues)" % len(clean_issues)),
        "%-26s expected=%-4s detected=%-4s %s" % (
            "lint-reversed-smoothstep", "FAIL", "FAIL" if flagged else "PASS",
            "OK" if flagged else "MISMATCH"),
    ]
    return (not clean_issues) and flagged, lines


def self_test(browser_path, programs):
    cases = make_self_test_cases(programs)
    result = glcheck.run_webgl(browser_path, [c[1] for c in cases])
    rows = {r["name"]: r for r in result["results"]}
    print("")
    print("--- self-test: detector must separate good from deliberately broken ---")
    failures = 0
    for label, program, expect_ok in cases:
        row = rows[program["name"]]
        observed_ok = verdict(row)
        ok = observed_ok == expect_ok
        failures += 0 if ok else 1
        reason = ""
        if not observed_ok:
            bits = []
            if not row["vert"]:
                bits.append("vertex compile")
            if not row["frag"]:
                bits.append("fragment compile")
            if not row["link"]:
                bits.append("link")
            if not row["valid"]:
                bits.append("validate")
            if row["glError"] != 0:
                bits.append("glError=" + str(row["glError"]))
            reason = ", ".join(bits)
        print("%-26s expected=%-4s detected=%-4s %s%s" % (
            label,
            "PASS" if expect_ok else "FAIL",
            "PASS" if observed_ok else "FAIL",
            "OK" if ok else "MISMATCH",
            (" (" + reason + ")") if reason else ""))

    lint_ok, lint_lines = lint_self_proof(programs)
    print("")
    print("--- self-test: static lint silent on the library, loud on a regression ---")
    for line in lint_lines:
        print(line)
    failures += 0 if lint_ok else 2
    total = len(cases) + 2
    print("self-test: %d/%d cases behaved as expected" % (total - failures, total))
    print("SELFTEST: " + ("PASS" if failures == 0 else "FAIL"))
    return failures == 0


def main(argv):
    parser = argparse.ArgumentParser(description="Compile next/src/shaders/*.ts in real WebGL.")
    parser.add_argument("--self-test", action="store_true",
                        help="prove the detector catches deliberately broken shaders")
    parser.add_argument("--browser", choices=["auto", "chrome", "edge"], default="auto")
    parser.add_argument("--json", metavar="PATH", help="write the raw result JSON here")
    parser.add_argument("--tsc", metavar="PATH",
                        help="path to tsc; defaults to next/node_modules/typescript/bin/tsc")
    args = parser.parse_args(argv[1:])

    print("[env] shader dir: " + glcheck.SHADER_DIR)
    node = glcheck.find_node()
    if not node:
        print("ENV-LIMITED: node not found (needed to load the TypeScript sources)")
        return 2
    name, browser = glcheck.find_browser(None if args.browser == "auto" else args.browser)
    if not browser:
        print("ENV-LIMITED: neither Chrome nor Edge found")
        return 2

    tsc = args.tsc or (glcheck.DEFAULT_TSC if os.path.isfile(glcheck.DEFAULT_TSC) else None)
    if tsc:
        ok, text = glcheck.typecheck(node, tsc, glcheck.SHADER_DIR)
        print("[tsc] exit=%d %s" % (0 if ok else 1, text[:300]))
        print("TYPECHECK: " + ("PASS (tsc: " + tsc + ")" if ok else "FAIL"))
        if not ok:
            return 1

    started = time.time()
    try:
        programs, dump_msg = glcheck.dump_programs(node)
    except glcheck.ShaderCheckError as exc:
        print("ENV-LIMITED: " + str(exc))
        return 2
    print("[dump] " + dump_msg)
    print("[env] node: " + node)
    print("[env] browser: %s (%s)" % (name, browser))
    print("[dump] %d programs" % len(programs))

    if args.self_test:
        try:
            ok = self_test(browser, programs)
        except glcheck.ShaderCheckError as exc:
            print("ENV-LIMITED: " + str(exc))
            return 2
        print("[time] self-test %.2fs" % (time.time() - started))
        return 0 if ok else 1

    issues = lint_programs(programs)
    print("")
    print("--- static GLSL ES 1.00 lint ---")
    if not issues:
        print("clean: no ES3 syntax, no derivative calls, one precision per stage, "
              "no reversed smoothstep edges")
    else:
        for prog_name, stage_name, line, reason in issues:
            print("%s %s:%d  %s" % (prog_name, stage_name, line, reason))

    try:
        result = glcheck.run_webgl(browser, programs)
    except glcheck.ShaderCheckError as exc:
        print("ENV-LIMITED: " + str(exc))
        return 2
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(result, fh, indent=2)
        print("[json] " + args.json)

    all_ok = print_table(result)
    print("[time] %.2fs" % (time.time() - started))
    if issues:
        print("STATIC LINT: FAIL")
        return 1
    print("SHADERS: " + ("PASS" if all_ok else "FAIL"))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
