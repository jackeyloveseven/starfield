#!/usr/bin/env python3
"""shaderlint.py -- static GLSL ES 1.00 checks for next/src/shaders/.

Only what a regex can decide is checked here; anything needing a real driver
(compile, link, validate) lives in glcheck.py. Two rules matter most:

  * ES 3.0-only syntax must not appear (the library targets WebGL 1).
  * smoothstep(a, b, x) is undefined when a >= b, and the shader-programming
    skill calls this out explicitly; literal edge pairs are checked.
"""

import re

# GLSL ES 1.00 hard bans. Each entry: (regex, human readable reason).
ES100_BANS = [
    (re.compile(r"#\s*version"), "ES3 #version directive"),
    (re.compile(r"\bdFdx\b|\bdFdy\b|\bfwidth\b"), "derivative function (ES3 only)"),
    (re.compile(r"\btexture\s*\("), "texture() (ES3 name, ES1.00 uses texture2D)"),
    (re.compile(r"(?m)^\s*(?:in|out)\s+(?:vec[234]|float|int|mat[234]|mediump|highp|lowp)"),
     "in/out stage qualifier (ES3 only)"),
    (re.compile(r"\bgl_FragData\b"), "gl_FragData (ES3 only)"),
    (re.compile(r"\blayout\s*\("), "layout qualifier (ES3 only)"),
    (re.compile(r"\buniform\s+\w+\s+\w+\s*=(?!=)"), "uniform initializer (illegal in ES 1.00)"),
]

# Literal numeric edge pair of a smoothstep call, e.g. smoothstep(0.0, 0.42, x).
_NUM = r"[-+]?(?:\d+\.?\d*|\.\d+)"
RE_SMOOTHSTEP = re.compile(r"smoothstep\s*\(\s*(" + _NUM + r")\s*,\s*(" + _NUM + r")\s*,")


def lint_programs(programs):
    """Return [(program, stage, line, reason)]. Empty list means clean."""
    issues = []
    for prog in programs:
        name = prog["name"]
        for stage_name in ("vertex", "fragment"):
            src = prog[stage_name]
            for pattern, reason in ES100_BANS:
                for match in pattern.finditer(src):
                    line = src.count("\n", 0, match.start()) + 1
                    issues.append((name, stage_name, line, reason))
            precisions = len(re.findall(r"precision\s+(?:lowp|mediump|highp)\s+float", src))
            if precisions == 0:
                issues.append((name, stage_name, 0, "no float precision declaration"))
            elif precisions > 1:
                issues.append((name, stage_name, 0,
                               "duplicate float precision declaration (%d)" % precisions))
            for match in RE_SMOOTHSTEP.finditer(src):
                e0 = float(match.group(1))
                e1 = float(match.group(2))
                if e0 >= e1:
                    line = src.count("\n", 0, match.start()) + 1
                    issues.append((name, stage_name, line,
                                   "reversed smoothstep edges (%g >= %g)" % (e0, e1)))
    return issues
