#!/usr/bin/env python3
"""W7 audit: Starfield Android native shell <-> WebView JS bridge contract.

Pure static analysis (no browser, no Gradle, no package installs):
  * parses every @JavascriptInterface native method (name, arity, types, alias)
  * parses the bridge call sites in starfield.html and the JS the shell injects
  * asserts four independent contract groups:
      A dangling calls      : every JS call resolves to a same-name native method
                              with a compatible argument count (varargs => >=)
      B lifecycle routing   : onPause/onResume reach JS onStarfieldAppLifecycle and
                              onBackPressed closes the top modal before any exit
      C haptic tiers        : light/medium/heavy map to distinct feedback constants
                              and distinct vibration parameters
      D platform config     : OTA integrity threshold, display-cutout safe area,
                              WebView hardware acceleration, high-refresh-rate mode
  * optional group E: javac type-check against android.jar (+ generated androidx
    stubs) when a JDK and an Android platform jar are present; otherwise the group
    reports ENV-LIMITED and never fails the static verdict.

Commands:
  python tools/audit_android_bridge.py --check
  python tools/audit_android_bridge.py --check --json docs/ANDROID_BRIDGE.json
  python tools/audit_android_bridge.py --self-test

Exit codes: 0 = PASS, 1 = self-test failure, 2 = --check failure, 3 = load error.
All stdout text is ASCII English.
"""

from __future__ import annotations

import argparse
import bisect
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

SCHEMA = "starfield.androidBridgeAudit/1.0"

PAGE_HTML = "starfield.html"
SHIPPED_HTML = "android/app/src/main/assets/starfield.html"
JAVA_DIR = "android/app/src/main/java"
MANIFEST = "android/app/src/main/AndroidManifest.xml"
APP_GRADLE = "android/app/build.gradle"
ROOT_VERSION = "version.json"
ASSETS_VERSION = "android/app/src/main/assets/version.json"
DEFAULT_JSON = "docs/ANDROID_BRIDGE.json"

LEVELS = ("light", "medium", "heavy")
MODIFIERS = {"public", "private", "protected", "static", "final", "synchronized",
             "native", "abstract", "default", "strictfp", "transient", "volatile"}
BT = chr(96)
QUOTES = "\"" + "'" + BT
# Hooks the shell guards with typeof: absence is tolerated, so they never fail.
OPTIONAL_JS_HOOKS = {"onStarfieldNativeLifecycle"}


def ascii_safe(text):
    if isinstance(text, bytes):
        text = text.decode("utf-8", "replace")
    return str(text).encode("ascii", "backslashreplace").decode("ascii")


def read_text(path):
    data = Path(path).read_bytes()
    for enc in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", "replace")


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def strip_comments(src):
    """Blank out // and /* */ comments while keeping offsets and newlines stable."""
    out = list(src)
    i, n = 0, len(src)
    quote = None
    while i < n:
        c = src[i]
        if quote is not None:
            if c == "\\":
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "/":
            j = src.find("\n", i)
            j = n if j < 0 else j
            for k in range(i, j):
                out[k] = " "
            i = j
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "*":
            j = src.find("*/", i + 2)
            j = n - 2 if j < 0 else j
            for k in range(i, min(j + 2, n)):
                if out[k] != "\n":
                    out[k] = " "
            i = j + 2
            continue
        if c in "\"'":
            quote = c
        i += 1
    return "".join(out)


class LineIndex:
    def __init__(self, text):
        self.newlines = [i for i, c in enumerate(text) if c == "\n"]

    def line(self, idx):
        return bisect.bisect_left(self.newlines, idx) + 1


def match_bracket(text, idx, open_ch, close_ch):
    """Return index of the bracket closing text[idx] (string/template aware)."""
    depth = 0
    i, n = idx, len(text)
    while i < n:
        c = text[i]
        if c in QUOTES:
            quote = c
            i += 1
            while i < n:
                if text[i] == "\\":
                    i += 2
                    continue
                if text[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if c == open_ch:
            depth += 1
        elif c == close_ch:
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return n - 1


def count_call_args(text, open_idx):
    """Count top-level comma separated arguments of the call opening at open_idx."""
    depth = 0
    i, n = open_idx, len(text)
    args = 0
    seen_content = False
    while i < n:
        c = text[i]
        if c in QUOTES:
            quote = c
            seen_content = True
            i += 1
            while i < n:
                if text[i] == "\\":
                    i += 2
                    continue
                if text[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if c in "([{":
            depth += 1
            if depth > 1:
                seen_content = True
        elif c in ")]}":
            depth -= 1
            if depth == 0:
                return (args + 1 if seen_content else 0), i
        elif c == "," and depth == 1:
            args += 1
        elif not c.isspace() and depth == 1:
            seen_content = True
        i += 1
    return None, n - 1


def _branch_at(text, paren_idx):
    """Parse 'if (cond) body' starting at the '(' index; return (cond, body_lo, body_hi)."""
    close = match_bracket(text, paren_idx, "(", ")")
    cond = " ".join(text[paren_idx + 1:close].split())
    j = close + 1
    n = len(text)
    while j < n and text[j].isspace():
        j += 1
    if j < n and text[j] == "{":
        hi = match_bracket(text, j, "{", "}")
        return cond, j, hi
    depth = 0
    hi = j
    while hi < n:
        ch = text[hi]
        if ch in QUOTES:
            quote = ch
            hi += 1
            while hi < n:
                if text[hi] == "\\":
                    hi += 2
                    continue
                if text[hi] == quote:
                    break
                hi += 1
            hi += 1
            continue
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            if depth == 0:
                hi -= 1
                break
            depth -= 1
        elif ch == ";" and depth == 0:
            break
        hi += 1
    return cond, j, min(hi, n - 1)


def iter_if_chains(text):
    """Yield every if/else-if/else chain found in text, recursing into branch bodies."""
    chains = []
    rx = re.compile(r"(?<![\w$.])if\s*\(")
    pos = 0
    while True:
        m = rx.search(text, pos)
        if not m:
            break
        p = m.end() - 1
        branches = []
        end_cursor = m.end()
        while True:
            cond, lo, hi = _branch_at(text, p)
            branches.append({"cond": cond, "body": text[lo:hi + 1], "lo": lo})
            k = hi + 1
            n = len(text)
            while k < n and text[k].isspace():
                k += 1
            if text.startswith("else", k):
                k2 = k + 4
                while k2 < n and text[k2].isspace():
                    k2 += 1
                if text.startswith("if", k2):
                    j3 = k2 + 2
                    while j3 < n and text[j3].isspace():
                        j3 += 1
                    if j3 < n and text[j3] == "(":
                        p = j3
                        end_cursor = k2
                        continue
                if k2 < n and text[k2] == "{":
                    e = match_bracket(text, k2, "{", "}")
                else:
                    e = text.find(";", k2)
                    e = n - 1 if e < 0 else e
                branches.append({"cond": None, "body": text[k2:e + 1], "lo": k2})
                end_cursor = e
                k = e + 1
            break
        chains.append({"branches": branches, "lo": branches[0]["lo"]})
        for br in branches:
            chains.extend(iter_if_chains(br["body"]))
        pos = max(end_cursor + 1, m.end())
    return chains


def split_top_level(text, sep=","):
    parts, depth, cur, quote = [], 0, [], None
    i = 0
    while i < len(text):
        c = text[i]
        if quote:
            cur.append(c)
            if c == "\\":
                if i + 1 < len(text):
                    cur.append(text[i + 1])
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c in QUOTES:
            quote = c
            cur.append(c)
            i += 1
            continue
        if c in "([{<":
            depth += 1
        elif c in ")]}>":
            depth = max(0, depth - 1)
        if c == sep and depth == 0:
            parts.append("".join(cur))
            cur = []
            i += 1
            continue
        cur.append(c)
        i += 1
    parts.append("".join(cur))
    return parts


def find_method_body(code, name):
    """Locate a method declaration body by name in comment-stripped Java code."""
    rx = re.compile(r"(?:[A-Za-z_$][\w$.<>\[\]]*\s+)+" + re.escape(name)
                    + r"\s*\(([^;{}]*)\)\s*(?:throws\s+[\w.,\s$]+)?\{")
    for m in rx.finditer(code):
        open_idx = code.index("{", m.end() - 1)
        close = match_bracket(code, open_idx, "{", "}")
        return {"args": m.group(1), "start": open_idx, "end": close,
                "body": code[open_idx + 1:close], "decl": m.start()}
    return None


def parse_param_list(argstr):
    params = []
    for raw in split_top_level(argstr, ","):
        item = " ".join(raw.split())
        if not item:
            continue
        varargs = "..." in item
        item = item.replace("...", " ")
        tokens = [t for t in item.split(" ") if t and t not in MODIFIERS]
        if not tokens:
            continue
        pname = tokens[-1] if len(tokens) > 1 else ""
        ptype = " ".join(tokens[:-1]) if len(tokens) > 1 else tokens[0]
        params.append({"name": pname, "type": ptype.replace("final ", ""), "varargs": varargs})
    return params


def parse_java_apis(path):
    raw = read_text(path)
    code = strip_comments(raw)
    idx = LineIndex(code)
    aliases = {}
    for m in re.finditer(r"addJavascriptInterface\s*\(\s*new\s+([\w.$]+)\s*\(\s*\)\s*,\s*\"([^\"]+)\"", code):
        aliases[m.group(1).split(".")[-1]] = m.group(2)
    apis = []
    for m in re.finditer(r"@JavascriptInterface\b", code):
        seg = code[m.end():m.end() + 800]
        cuts = [c for c in (seg.find("{"), seg.find(";")) if c >= 0]
        if cuts:
            seg = seg[:min(cuts)]
        lp = seg.rfind("(")
        rp = seg.rfind(")")
        if lp < 0 or rp < lp:
            continue
        head = seg[:lp].strip()
        nm = re.search(r"([A-Za-z_$][\w$]*)$", head)
        if not nm:
            continue
        name = nm.group(1)
        ret = head[:nm.start()].strip()
        ret_tokens = [t for t in ret.split() if t not in MODIFIERS]
        ret_type = " ".join(ret_tokens) if ret_tokens else "void"
        params = parse_param_list(seg[lp + 1:rp])
        cls = None
        for cm in re.finditer(r"\bclass\s+([A-Za-z_$][\w$]*)", code[:m.start()]):
            cls = cm.group(1)
        apis.append({
            "name": name,
            "return_type": ret_type,
            "param_count": len(params),
            "params": params,
            "varargs": any(p["varargs"] for p in params),
            "signature": "%s %s(%s)" % (ret_type, name, ", ".join(
                (p["type"] + ("..." if p["varargs"] else "")) for p in params)),
            "class": cls,
            "alias": aliases.get(cls, cls),
            "file": path.name,
            "line": idx.line(m.start()),
        })
    return {"aliases": aliases, "methods": apis, "raw": raw, "code": code}


JSNATIVE_CALL = re.compile(r"window\.StarfieldNative\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)\s*\(")
JSNATIVE_BRACKET = re.compile(r"window\[\s*['\"]StarfieldNative['\"]\s*\]\s*(?:\.|\[\s*['\"])\s*([A-Za-z_$][\w$]*)")


def parse_page_calls(text, label):
    idx = LineIndex(text)
    calls = []
    for m in JSNATIVE_CALL.finditer(text):
        argc, _ = count_call_args(text, m.end() - 1)
        calls.append({"method": m.group(1), "argc": argc, "source": label,
                      "line": idx.line(m.start()),
                      "snippet": " ".join(text[m.start():m.start() + 110].split())})
    for m in JSNATIVE_BRACKET.finditer(text):
        calls.append({"method": m.group(1), "argc": None, "source": label,
                      "line": idx.line(m.start()),
                      "snippet": " ".join(text[m.start():m.start() + 110].split())})
    return calls


def parse_injected_js(java):
    """Calls the shell injects into the page: N.<method>(...) in injectNativeBridgeEnhancements."""
    code = java["code"]
    body = find_method_body(code, "injectNativeBridgeEnhancements")
    calls = []
    if not body:
        return calls, {"present": False}
    raw_body = java["raw"][body["start"]:body["end"]]
    if "varN=window.StarfieldNative" not in raw_body.replace(" ", ""):
        return calls, {"present": True, "alias_found": False}
    base_line = LineIndex(java["raw"]).line(body["start"])
    rel = LineIndex(raw_body)
    for m in re.finditer(r"(?<![\w$.])N\.([A-Za-z_$][\w$]*)\s*\(", raw_body):
        argc, _ = count_call_args(raw_body, m.end() - 1)
        calls.append({"method": m.group(1), "argc": argc,
                      "source": "native-injected-js",
                      "line": base_line + rel.line(m.start()) - 1,
                      "snippet": " ".join(raw_body[m.start():m.start() + 80].split())})
    return calls, {"present": True, "alias_found": True,
                   "defines_globals": sorted(set(re.findall(r"window\.(StarfieldNative\w*)", raw_body)))}


def haptic_signature(branch_body):
    toks = []
    for m in re.finditer(r"HapticFeedbackConstants\.([A-Z_]+)", branch_body):
        toks.append("hf:" + m.group(1))
    for m in re.finditer(r"VibrationEffect\.(EFFECT_[A-Z_]+)", branch_body):
        toks.append("ve:" + m.group(1))
    for m in re.finditer(r"vibrateOneShot\s*\(\s*\w+\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*\)", branch_body):
        toks.append("oneshot:%s:%s" % (m.group(1), m.group(2)))
    for m in re.finditer(r"vibrateWaveform\s*\(\s*\w+\s*,\s*new\s+long\[\]\s*\{([^}]*)\}", branch_body):
        nums = [x.strip() for x in m.group(1).split(",") if x.strip()]
        toks.append("wave:" + ",".join(nums))
    seen, out = set(), []
    for t in toks:
        if t not in seen:
            seen.add(t)
            out.append(t)
    return tuple(out)


def parse_haptic_tiers(java, page_text):
    """Resolve light/medium/heavy to concrete feedback + vibration parameters."""
    code = java["code"]
    entry = find_method_body(code, "triggerHaptic")
    impl = find_method_body(code, "performNativeHaptic")
    detail = {"entry_method": None, "impl_method": None, "levels": {}, "chain_count": 0,
              "feedback_distinct": False, "vibration_distinct": False, "js_levels": []}
    if entry:
        detail["entry_method"] = "triggerHaptic"
        detail["entry_calls_impl"] = bool(re.search(r"\bperformNativeHaptic\s*\(", entry["body"]))
    if not impl:
        return detail
    detail["impl_method"] = "performNativeHaptic"
    body = impl["body"]
    base_line = LineIndex(code).line(impl["start"])
    body_line = LineIndex(body)
    chains = iter_if_chains(body)
    detail["chain_count"] = len(chains)
    for chain in chains:
        level_sig, level_line = {}, {}
        for lvl in LEVELS:
            for br in chain["branches"]:
                if br["cond"] and ('"%s"' % lvl) in br["cond"]:
                    level_sig[lvl] = haptic_signature(br["body"])
                    level_line[lvl] = base_line + body_line.line(br["lo"]) - 1
                    break
            else:
                for br in chain["branches"]:
                    if br["cond"] is None:
                        level_sig[lvl] = haptic_signature(br["body"])
                        level_line[lvl] = base_line + body_line.line(br["lo"]) - 1
                        break
        if len(level_sig) != len(LEVELS):
            continue
        fb = {l: [t for t in level_sig[l] if t.startswith("hf:")] for l in LEVELS}
        vb = {l: [t for t in level_sig[l] if t.startswith(("ve:", "oneshot:", "wave:"))]
              for l in LEVELS}
        if all(fb.values()) and len({tuple(fb[l]) for l in LEVELS}) == len(LEVELS):
            detail["feedback_distinct"] = True
            detail["feedback_map"] = {l: tuple(fb[l]) for l in LEVELS}
            detail["feedback_lines"] = dict(level_line)
        if all(vb.values()) and len({tuple(vb[l]) for l in LEVELS}) == len(LEVELS):
            if not detail["vibration_distinct"]:
                detail["vibration_map"] = {l: tuple(vb[l]) for l in LEVELS}
                detail["vibration_lines"] = dict(level_line)
            detail["vibration_distinct"] = True
    js_levels = sorted(set(re.findall(r"haptic\(\s*'(light|medium|heavy)'", page_text)))
    if "style || 'light'" in page_text and "light" not in js_levels:
        js_levels.append("light")
    detail["js_levels"] = js_levels
    return detail


def probe_toolchain(android_jar_arg=None):
    env = {"gradle": None, "javac": None, "java": None, "android_jar": None,
           "androidx_cache": False, "probe_errors": []}
    for tool in ("gradle", "javac", "java"):
        env[tool] = shutil.which(tool)
    cands = []
    if android_jar_arg:
        cands.append(Path(android_jar_arg))
    else:
        for var in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
            base = os.environ.get(var)
            if base:
                cands.append(Path(base) / "platforms" / "android-34" / "android.jar")
                cands.append(Path(base) / "platforms" / "android-33" / "android.jar")
        cands += [Path("D:/software/android-sdk/platforms/android-34/android.jar"),
                  Path("C:/Android/Sdk/platforms/android-34/android.jar")]
    for cand in cands:
        if cand.is_file():
            env["android_jar"] = str(cand)
            break
    gradle_cache = Path.home() / ".gradle" / "caches" / "modules-2" / "files-2.1"
    if gradle_cache.is_dir():
        try:
            env["androidx_cache"] = any(p.name.startswith("androidx.appcompat")
                                        for p in gradle_cache.iterdir())
        except OSError as exc:
            env["probe_errors"].append(str(exc))
    return env


JAVAC_STUBS = {
    "androidx/appcompat/app/AppCompatActivity.java":
        "package androidx.appcompat.app;\npublic class AppCompatActivity extends android.app.Activity {}\n",
    "androidx/core/view/WindowCompat.java":
        "package androidx.core.view;\nimport android.view.View;\nimport android.view.Window;\n"
        "public final class WindowCompat {\n"
        "  public static void setDecorFitsSystemWindows(Window w, boolean fits) {}\n"
        "  public static WindowInsetsControllerCompat getInsetsController(Window w, View v) { return null; }\n}\n",
    "androidx/core/view/WindowInsetsControllerCompat.java":
        "package androidx.core.view;\npublic class WindowInsetsControllerCompat {\n"
        "  public static final int BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE = 2;\n"
        "  public void hide(int types) {}\n  public void show(int types) {}\n"
        "  public void setSystemBarsBehavior(int behavior) {}\n}\n",
    "androidx/core/view/WindowInsetsCompat.java":
        "package androidx.core.view;\npublic class WindowInsetsCompat {\n"
        "  public static class Type { public static int systemBars() { return 0; } }\n}\n",
}


def javac_typecheck(java_files, toolchain, workdir):
    """Compile shell sources against android.jar + androidx stubs (advisory group E)."""
    result = {"status": "SKIPPED", "errors": 0, "notes": [], "compiled": []}
    if not toolchain["javac"]:
        result["status"] = "ENV-LIMITED"
        result["notes"].append("javac not found")
        return result
    if not toolchain["android_jar"]:
        result["status"] = "ENV-LIMITED"
        result["notes"].append("android.jar not found (set ANDROID_HOME or pass --android-jar)")
        return result
    try:
        work = Path(workdir)
        stub_dir = work / "stubs"
        out_dir = work / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        for rel, text in JAVAC_STUBS.items():
            path = stub_dir / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="ascii")
        stub_files = [str(p) for p in sorted(stub_dir.rglob("*.java"))]
        cp = toolchain["android_jar"] + os.pathsep + str(stub_dir)
        cmd = [toolchain["javac"], "-nowarn", "-Xlint:none", "-encoding", "UTF-8",
               "-d", str(out_dir), "-classpath", cp] + [str(p) for p in java_files] + stub_files
        proc = subprocess.run(cmd, capture_output=True, timeout=180)
        text = ((proc.stdout or b"") + (proc.stderr or b"")).decode("utf-8", "replace")
        result["compiled"] = [Path(p).name for p in java_files]
        if proc.returncode == 0:
            result["status"] = "PASS"
            result["notes"].append("javac %s: 0 errors against android.jar + androidx stubs"
                                   % toolchain["javac"])
            if "deprecat" in text.lower():
                result["notes"].append("javac notes deprecated API usage (onBackPressed is deprecated for targetSdk 34)")
        else:
            result["status"] = "FAIL"
            result["errors"] = text.count("error:")
            tail = [ln for ln in text.splitlines() if "error:" in ln][:6]
            result["notes"].extend(ascii_safe(ln)[:200] for ln in tail)
        return result
    except Exception as exc:  # pragma: no cover - defensive
        result["status"] = "ENV-LIMITED"
        result["notes"].append("javac run failed: %s" % exc)
        return result


def check(cid, ok, detail, severity="fail"):
    return {"id": cid, "ok": bool(ok), "detail": ascii_safe(detail), "severity": severity}


class Audit:
    def __init__(self, root, page_rel=PAGE_HTML, android_jar=None, run_javac=True):
        self.root = Path(root)
        self.page_rel = page_rel
        self.android_jar = android_jar
        self.run_javac = run_javac
        self.load_error = None
        self.groups = {}
        self.apis = []
        self.aliases = {}
        self.java = {}
        self.page_calls = []
        self.injected_calls = []
        self.shipped_calls = []
        self.injected_meta = {}
        self.haptics = {}
        self.env = {}
        self.build_verify = {}
        self.distribution = {}
        self.contract = {}
        self.lifecycle = {}
        self.platform = {}
        self.provenance = {}
        self.page_text = ""
        self.page_line = LineIndex("")

    # ---- loading -------------------------------------------------------
    def load(self):
        root = self.root
        page_path = root / self.page_rel
        if not page_path.is_file():
            self.load_error = "missing page: %s" % page_path
            return
        java_root = root / JAVA_DIR
        java_files = sorted(java_root.rglob("*.java")) if java_root.is_dir() else []
        if not java_files:
            self.load_error = "no java sources under %s" % java_root
            return
        for path in java_files:
            parsed = parse_java_apis(path)
            rel = str(path.relative_to(root)).replace(os.sep, "/")
            self.java[rel] = parsed
            self.apis.extend(parsed["methods"])
            self.aliases.update(parsed["aliases"])
        self.page_text = read_text(page_path)
        self.page_line = LineIndex(self.page_text)
        self.page_calls = parse_page_calls(self.page_text, self.page_rel)
        for parsed in self.java.values():
            calls, meta = parse_injected_js(parsed)
            self.injected_calls.extend(calls)
            if meta.get("present"):
                self.injected_meta = meta
        shipped = root / SHIPPED_HTML
        if shipped.is_file():
            self.shipped_calls = parse_page_calls(read_text(shipped), SHIPPED_HTML)
        main_rel = next((r for r in self.java if "MainActivity" in r), None)
        self.main_rel = main_rel
        self.main = self.java[main_rel] if main_rel else None
        self.manifest_text = read_text(root / MANIFEST) if (root / MANIFEST).is_file() else ""
        self.gradle_text = read_text(root / APP_GRADLE) if (root / APP_GRADLE).is_file() else ""
        self.haptics = parse_haptic_tiers(self.main, self.page_text) if self.main else {}

    # ---- helpers -------------------------------------------------------
    def _api_index(self):
        return {a["name"]: a for a in self.apis}

    def _calls(self):
        return self.page_calls + self.injected_calls

    def _main_code(self):
        return self.main["code"] if self.main else ""

    def _page_has_hook(self, name):
        return bool(re.search(r"(?:window\.)?" + re.escape(name) + r"\s*=", self.page_text))

    def _reaches_js_hook(self, method_name, hook, depth=3):
        """True when method_name transitively calls evaluateJavascript with the hook token."""
        if not self.main or depth < 0:
            return False
        body = find_method_body(self._main_code(), method_name)
        if not body:
            return False
        if hook in body["body"] and "evaluateJavascript" in body["body"]:
            return True
        called = self._called_methods(body["body"])
        for callee in called:
            if callee in ("if", "for", "while", "switch", "catch", "return", "new",
                          "String", "JSONObject", "Log", "Math"):
                continue
            if self._reaches_js_hook(callee, hook, depth - 1):
                return True
        return False

    def _called_methods(self, body):
        return set(re.findall(r"([A-Za-z_$][\w$]*)\s*\(", body))

    def _find_line(self, token):
        if not token:
            return -1
        idx = self.page_text.find(token)
        return self.page_line.line(idx) if idx >= 0 else -1

    def _group(self, gid, title, checks, findings):
        failed = [c for c in checks if not c["ok"] and c["severity"] == "fail"]
        warned = [c for c in checks if not c["ok"] and c["severity"] == "warn"]
        group = {"id": gid, "title": title,
                 "status": "FAIL" if failed else ("WARN" if warned else "PASS"),
                 "checks": checks, "findings": findings}
        self.groups[gid] = group
        return group

    # ---- group A: dangling calls ---------------------------------------
    def check_a_dangling(self):
        checks, findings = [], []
        api = self._api_index()
        calls = self._calls()
        checks.append(check("A0", bool(calls),
                            "parsed %d bridge call site(s): %d page + %d shell-injected"
                            % (len(calls), len(self.page_calls), len(self.injected_calls))))
        dangling = [c for c in calls if c["method"] not in api]
        for call in dangling:
            findings.append("dangling: %s.%s(...) at %s:%s"
                            % ("StarfieldNative", call["method"], call["source"], call["line"]))
        checks.append(check("A1", not dangling,
                            "0 dangling call(s) against %d native method(s)" % len(api)
                            if not dangling else "%d dangling call(s)" % len(dangling)))
        arity = []
        for call in calls:
            impl = api.get(call["method"])
            if not impl or call["argc"] is None:
                continue
            fixed = len([p for p in impl["params"] if not p["varargs"]])
            if impl["varargs"]:
                good = call["argc"] >= fixed
            else:
                good = call["argc"] == impl["param_count"]
            if not good:
                arity.append("arity: %s expects %s%d, js passes %d at %s:%s"
                             % (call["method"], ">=" if impl["varargs"] else "",
                                fixed if impl["varargs"] else impl["param_count"],
                                call["argc"], call["source"], call["line"]))
        findings.extend(arity)
        checked = len([c for c in calls if api.get(c["method"]) and c["argc"] is not None])
        checks.append(check("A2", not arity,
                            "%d call(s) arity-checked, 0 mismatch" % checked if not arity
                            else "%d arity mismatch(es)" % len(arity)))
        shipped_dangling = [c for c in self.shipped_calls if c["method"] not in api]
        if not self.shipped_calls:
            shipped_detail = "shipped page not present in this checkout (parity check skipped)"
        elif shipped_dangling:
            shipped_detail = "shipped page has %d unmapped call(s)" % len(shipped_dangling)
        else:
            shipped_detail = ("shipped APK page: %d call site(s), 0 unmapped"
                              % len(self.shipped_calls))
        for call in shipped_dangling:
            findings.append("shipped-dangling: %s at %s:%s"
                            % (call["method"], call["source"], call["line"]))
        checks.append(check("A3", not shipped_dangling, shipped_detail))
        injected_dangling = [c for c in self.injected_calls if c["method"] not in api]
        checks.append(check("A4", not injected_dangling,
                            "shell-injected JS: %d call(s), 0 unmapped" % len(self.injected_calls)
                            if not injected_dangling
                            else "%d unmapped shell-injected call(s)" % len(injected_dangling)))
        used = {c["method"] for c in calls}
        self.contract = {
            "js_called_methods": sorted(used),
            "native_method_count": len(self.apis),
            "native_methods": sorted(a["name"] for a in self.apis),
            "unused_native_api": sorted(a["name"] for a in self.apis if a["name"] not in used),
        }
        return self._group("A", "dangling calls", checks, findings)

    # ---- group B: lifecycle routing ------------------------------------
    def check_b_lifecycle(self):
        checks, findings = [], []
        if not self.main:
            return self._group("B", "lifecycle routing",
                               [check("B0", False, "MainActivity.java not found")],
                               ["no MainActivity source"])
        code = self._main_code()
        for cid, method, state in (("B1", "onPause", "pause"), ("B2", "onResume", "resume")):
            body = find_method_body(code, method)
            direct = bool(body) and "evaluateJavascript" in body["body"] \
                and "onStarfieldAppLifecycle" in body["body"]
            routed = []
            if body:
                routed = [d for d in sorted(self._called_methods(body["body"]))
                          if find_method_body(code, d)
                          and self._reaches_js_hook(d, "onStarfieldAppLifecycle")]
            state_arg = bool(body) and ('"%s"' % state) in body["body"]
            ok = bool(body) and (direct or routed) and state_arg
            self.lifecycle[method] = {
                "found": bool(body), "direct_js": direct, "routed_via": routed,
                "state_literal": state_arg, "reaches_onStarfieldAppLifecycle": ok,
            }
            checks.append(check(cid, ok,
                                "%s -> JS onStarfieldAppLifecycle via %s, state '%s'"
                                % (method,
                                   "direct evaluateJavascript" if direct else (", ".join(routed) or "NONE"),
                                   state)))
        page_hook = self._page_has_hook("onStarfieldAppLifecycle")
        checks.append(check("B3", page_hook,
                            "page defines window.onStarfieldAppLifecycle at line %d"
                            % self._find_line("onStarfieldAppLifecycle") if page_hook
                            else "page does not define window.onStarfieldAppLifecycle"))
        back = find_method_body(code, "onBackPressed")
        probe = None
        if back:
            for lit in re.findall(r"evaluateJavascript\s*\(\s*\"((?:[^\"\\]|\\.)*)\"", back["body"]):
                m = re.search(r"window\.(__\w+)", lit)
                if m:
                    probe = m.group(1)
                    break
        defined = bool(probe) and bool(re.search(r"window\." + re.escape(probe) + r"\s*=",
                                                 self.page_text))
        checks.append(check("B4", bool(probe) and defined,
                            "onBackPressed probes JS modal stack %s (page line %d)"
                            % (probe or "NONE", self._find_line(probe) if probe else -1)
                            if probe and defined
                            else "onBackPressed modal probe missing/undefined (%s)" % probe))
        body_flat = back["body"].replace(" ", "") if back else ""
        honors = bool(back) and ("'1'" in back["body"]) \
            and ("equals(value)" in body_flat) and ("return;" in body_flat)
        checks.append(check("B5", honors,
                            "probe result honored: closed modal => early return, no exit"
                            if honors else "probe result is not compared to a truthy sentinel"))
        supers = [m.start() for m in re.finditer(r"super\.onBackPressed\s*\(", back["body"])] if back else []
        super_ok, super_detail = True, "super.onBackPressed() not used (explicit exit path only)"
        if supers:
            guarded = all(
                re.search(r"if\s*\([^)]*webView", back["body"][max(0, pos - 220):pos])
                for pos in supers)
            super_ok = bool(guarded and probe)
            super_detail = ("super.onBackPressed() only inside the null-webview fallback; the normal "
                            "back path probes JS first"
                            if super_ok else "super.onBackPressed() reachable on the normal back path")
        checks.append(check("B6", super_ok, super_detail))
        confirm = bool(back) and "lastBack" in back["body"] \
            and bool(re.search(r"\b(?:2000|1500|1200)\b", back["body"]))
        checks.append(check("B7", confirm,
                            "first back press asks for confirmation (double-press window)"
                            if confirm else "no double-press confirmation guard"))
        expected = set()
        shell_defined = set()
        for parsed in self.java.values():
            expected |= set(re.findall(r"typeof window\.(\w+)\s*===\s*'function'", parsed["raw"]))
            expected |= set(re.findall(r"window\.(__\w+)\b", parsed["raw"]))
            expected |= set(re.findall(r"window\.(onStarfield\w+)\s*\(", parsed["raw"]))
            shell_defined |= set(re.findall(r"window\.(\w+)\s*=(?!=)", parsed["raw"]))
        expected -= shell_defined
        missing = sorted(h for h in expected if not self._page_has_hook(h))
        required_missing = [h for h in missing if h not in OPTIONAL_JS_HOOKS]
        self.lifecycle["expected_page_hooks"] = sorted(expected)
        self.lifecycle["missing_page_hooks"] = missing
        self.lifecycle["optional_missing"] = [h for h in missing if h in OPTIONAL_JS_HOOKS]
        self.lifecycle["back_probe"] = probe
        checks.append(check("B8", not required_missing,
                            "page provides %d/%d hook(s) the shell calls"
                            % (len(expected) - len(missing), len(expected))
                            if not required_missing
                            else "page missing hook(s): %s" % ", ".join(required_missing)))
        if missing:
            findings.append("optional hooks absent by design (typeof-guarded): %s"
                            % ", ".join(h for h in missing if h in OPTIONAL_JS_HOOKS))
        return self._group("B", "lifecycle routing", checks, findings)

    # ---- group C: haptic tiers -----------------------------------------
    def check_c_haptics(self):
        checks, findings = [], []
        h = self.haptics
        if not h:
            return self._group("C", "haptic tiers",
                               [check("C0", False, "haptic mapping not parsed")], [])
        checks.append(check("C1", bool(h.get("entry_calls_impl")),
                            "triggerHaptic() @JavascriptInterface delegates to performNativeHaptic()"
                            if h.get("entry_calls_impl")
                            else "triggerHaptic does not reach the haptic engine"))
        fb = h.get("feedback_map") or {}
        checks.append(check("C2", bool(h.get("feedback_distinct")),
                            "distinct HapticFeedbackConstants: " + "; ".join(
                                "%s=%s" % (l, "/".join(fb.get(l, ["NONE"]))) for l in LEVELS)
                            if h.get("feedback_distinct")
                            else "feedback constants not distinct across light/medium/heavy"))
        vb = h.get("vibration_map") or {}
        checks.append(check("C3", bool(h.get("vibration_distinct")),
                            "distinct vibration parameters: " + "; ".join(
                                "%s=%s" % (l, "/".join(vb.get(l, ["NONE"]))) for l in LEVELS)
                            if h.get("vibration_distinct")
                            else "vibration parameters not distinct across light/medium/heavy"))
        checks.append(check("C4", sorted(h.get("js_levels") or []) == sorted(LEVELS),
                            "page emits all three tiers: %s" % ",".join(h.get("js_levels") or ["NONE"])))
        for lvl in LEVELS:
            if lvl not in fb:
                findings.append("no feedback branch for tier '%s'" % lvl)
        self.contract["haptic_tiers"] = {"feedback": {l: list(v) for l, v in fb.items()},
                                         "vibration": {l: list(v) for l, v in vb.items()},
                                         "js_levels": h.get("js_levels")}
        return self._group("C", "haptic tiers", checks, findings)

    # ---- group D: platform config --------------------------------------
    def check_d_platform(self):
        checks, findings = [], []
        code = self._main_code()
        raw = self.main["raw"] if self.main else ""
        ota = {}
        m = re.search(r"MIN_HTML_BYTES\s*=\s*([\d_]+)\s*L?", code)
        ota["min_html_bytes"] = int(m.group(1).replace("_", "")) if m else 0
        ota["min_bytes_uses"] = len(re.findall(r"MIN_HTML_BYTES", code)) - 1
        ota["html_close_guard"] = "endsWithHtmlClose" in code and "</html" in code
        ota["declared_size_check"] = bool(re.search(r"size\s*!=\s*declared", code))
        ota["build_threshold"] = bool(re.search(r"remoteBuild\s*<=\s*currentBuild", code))
        ota["legacy_timestamp_normalize"] = "1_000_000_000L" in code
        ota["js_notify_hook"] = "onStarfieldOtaNotify" in raw \
            and self._page_has_hook("onStarfieldOtaNotify")
        checks.append(check("D1", ota["min_html_bytes"] >= 100000 and ota["min_bytes_uses"] >= 2,
                            "OTA size threshold MIN_HTML_BYTES=%d used %d time(s)"
                            % (ota["min_html_bytes"], ota["min_bytes_uses"])))
        checks.append(check("D2", ota["html_close_guard"] and ota["declared_size_check"],
                            "OTA integrity: </html tail guard + declared-size equality"))
        checks.append(check("D3", ota["build_threshold"] and ota["legacy_timestamp_normalize"],
                            "OTA version gate: build compare + legacy timestamp normalize (>1e9)"))
        checks.append(check("D4", ota["js_notify_hook"],
                            "OTA readiness callback onStarfieldOtaNotify wired on both sides"))
        cut = {}
        cut["cutout_mode"] = re.findall(r"LAYOUT_IN_DISPLAY_CUTOUT_MODE_([A-Z_]+)", code)
        cut["decor_fits_false"] = bool(re.search(
            r"setDecorFitsSystemWindows\s*\(\s*\w+\s*,\s*false\s*\)", code))
        cut["bars_hidden"] = "systemBars()" in code and bool(re.search(r"\.hide\s*\(", code))
        cut["transparent_bars"] = "setStatusBarColor(Color.TRANSPARENT)" in code
        checks.append(check("D5", bool(cut["cutout_mode"]) and cut["decor_fits_false"]
                                  and cut["bars_hidden"] and cut["transparent_bars"],
                            "display cutout: mode=%s edge-to-edge=%s barsHidden=%s transparent=%s"
                            % ("/".join(cut["cutout_mode"]) or "NONE", cut["decor_fits_false"],
                               cut["bars_hidden"], cut["transparent_bars"])))
        web = {}
        web["manifest_hw"] = len(re.findall(r'android:hardwareAccelerated\s*=\s*"true"',
                                            self.manifest_text))
        web["window_flag"] = "FLAG_HARDWARE_ACCELERATED" in code
        layer = re.findall(r"setLayerType\s*\(\s*(?:View\.)?LAYER_TYPE_([A-Z_]+)", code)
        web["layer_type"] = layer
        web["no_sw_layer"] = "SOFTWARE" not in layer
        web["js_enabled"] = "setJavaScriptEnabled(true)" in code
        web["dom_storage"] = "setDomStorageEnabled(true)" in code
        web["renderer_priority"] = "setRendererPriorityPolicy" in code
        checks.append(check("D6", web["manifest_hw"] >= 2 and web["window_flag"] and web["no_sw_layer"],
                            "WebView HW accel: manifest=%d windowFlag=%s layerType=%s"
                            % (web["manifest_hw"], web["window_flag"],
                               "/".join(layer) or "NONE")))
        checks.append(check("D7", web["js_enabled"] and web["dom_storage"]
                                  and web["renderer_priority"],
                            "WebView: JS+DOM storage enabled, renderer priority policy set"))
        rr = {}
        rr["negotiation"] = len(re.findall(r"requestHighRefreshRateDisplay", code))
        rr["supported_modes"] = "getSupportedModes" in code
        rr["mode_id"] = "preferredDisplayModeId" in code
        rr["preferred_refresh"] = "preferredRefreshRate" in code
        rr["resolution_matched"] = bool(re.search(
            r"getPhysicalWidth\(\)\s*==\s*currentMode\.getPhysicalWidth\(\)", code))
        rr["single_source"] = bool(re.search(
            r"preferredDisplayModeId\s*=\s*bestMode\.getModeId\(\)", code)) and bool(
            re.search(r"preferredRefreshRate\s*=\s*bestMode\.getRefreshRate\(\)", code))
        rr["reapplied_on_focus"] = bool(re.search(
            r"onWindowFocusChanged[\s\S]{0,400}requestHighRefreshRateDisplay", code))
        rr["js_exposed"] = any(a["name"] == "getDisplayRefreshRate" for a in self.apis)
        checks.append(check("D8", rr["negotiation"] >= 2 and rr["supported_modes"] and rr["mode_id"]
                                  and rr["preferred_refresh"] and rr["resolution_matched"]
                                  and rr["single_source"],
                            "high refresh: calls=%d modes=%s modeId=%s refreshRate=%s resMatch=%s singleSource=%s"
                            % (rr["negotiation"], rr["supported_modes"], rr["mode_id"],
                               rr["preferred_refresh"], rr["resolution_matched"], rr["single_source"])))
        checks.append(check("D9", rr["reapplied_on_focus"] and rr["js_exposed"],
                            "high refresh re-applied on window focus and exposed via getDisplayRefreshRate"))
        conflict = []
        if web["manifest_hw"] and not web["window_flag"]:
            conflict.append("manifest HW accel without window flag")
        if not web["no_sw_layer"]:
            conflict.append("software layer forced on the WebView")
        if "HARDWARE" in layer:
            conflict.append("explicit LAYER_TYPE_HARDWARE on WebView root (TBDR blit stall risk)")
        if rr["mode_id"] and rr["preferred_refresh"] and not rr["single_source"]:
            conflict.append("mode id and refresh rate come from different sources")
        checks.append(check("D10", not conflict,
                            "no HW-accel / refresh-rate conflict" if not conflict
                            else "; ".join(conflict)))
        self.platform = {"ota": ota, "cutout": cut, "webview": web, "high_refresh": rr}
        return self._group("D", "platform config", checks, findings)

    # ---- group E: build verify -----------------------------------------
    def check_e_build(self, workdir):
        toolchain = probe_toolchain(self.android_jar)
        self.env = toolchain
        java_files = sorted((self.root / JAVA_DIR).rglob("*.java"))
        if self.run_javac and java_files:
            result = javac_typecheck(java_files, toolchain, workdir)
        else:
            result = {"status": "SKIPPED", "errors": 0,
                      "notes": ["javac check disabled (--no-javac)"], "compiled": []}
        self.build_verify = result
        checks = [
            check("E1", toolchain["gradle"] is not None,
                  "gradle: %s" % (toolchain["gradle"] or "MISSING"), severity="info"),
            check("E2", toolchain["javac"] is not None,
                  "javac: %s" % (toolchain["javac"] or "MISSING"), severity="info"),
            check("E3", toolchain["android_jar"] is not None,
                  "android.jar: %s" % (toolchain["android_jar"] or "MISSING"), severity="info"),
            check("E4", result["status"] in ("PASS", "ENV-LIMITED", "SKIPPED"),
                  "javac type-check: %s (%d source file(s))"
                  % (result["status"], len(result["compiled"]) or len(java_files)),
                  severity="warn" if result["status"] != "PASS" else "fail"),
        ]
        for note in result["notes"][:3]:
            checks.append(check("E5", True, note, severity="info"))
        group = self._group("E", "build verify", checks, [])
        if result["status"] == "PASS":
            group["status"] = "PASS"
        elif result["status"] in ("ENV-LIMITED", "SKIPPED"):
            group["status"] = "ENV-LIMITED"
        else:
            group["status"] = "FAIL"
        return group

    # ---- run / report ---------------------------------------------------
    def run(self, workdir):
        self.load()
        if self.load_error:
            return self
        self.provenance = {
            "page": {"path": self.page_rel,
                     "bytes": (self.root / self.page_rel).stat().st_size,
                     "sha256": sha256_of(self.root / self.page_rel)},
            "java_files": {},
            "manifest": MANIFEST if self.manifest_text else None,
        }
        for rel in self.java:
            path = self.root / rel
            self.provenance["java_files"][rel] = {"bytes": path.stat().st_size,
                                                  "sha256": sha256_of(path)}
        self.distribution = self._distribution()
        self.check_a_dangling()
        self.check_b_lifecycle()
        self.check_c_haptics()
        self.check_d_platform()
        self.check_e_build(workdir)
        return self

    def _distribution(self):
        info = {}
        if self.gradle_text:
            for key, rx in (("versionCode", r"versionCode\s+(\d+)"),
                            ("versionName", r'versionName\s+"([^"]+)"'),
                            ("compileSdk", r"compileSdk\s+(\d+)"),
                            ("targetSdk", r"targetSdk\s+(\d+)"),
                            ("minSdk", r"minSdk\s+(\d+)")):
                m = re.search(rx, self.gradle_text)
                info[key] = m.group(1) if m else None
        for rel in (ROOT_VERSION, ASSETS_VERSION):
            path = self.root / rel
            if path.is_file():
                try:
                    data = json.loads(read_text(path))
                    info[rel] = {"version": data.get("version"), "build": data.get("build")}
                except (ValueError, OSError):
                    info[rel] = {"error": "unreadable"}
        return info

    def required_status(self):
        statuses = [self.groups[g]["status"] for g in ("A", "B", "C", "D") if g in self.groups]
        return "PASS" if statuses and all(s == "PASS" for s in statuses) else "FAIL"

    def print_report(self, verbose=False):
        print("ANDROID BRIDGE AUDIT (static)  repo=%s" % ascii_safe(self.root))
        if self.load_error:
            print("LOAD ERROR: %s" % ascii_safe(self.load_error))
            return
        print("native: %d @JavascriptInterface method(s) via %s"
              % (len(self.apis),
                 ", ".join("%s->%s" % (k, v) for k, v in sorted(self.aliases.items())) or "-"))
        print("js    : %d page call site(s) + %d shell-injected + %d shipped-page"
              % (len(self.page_calls), len(self.injected_calls), len(self.shipped_calls)))
        always = {"A1", "A2", "B1", "B2", "B4", "B6", "C2", "C3", "D1", "D6", "D8", "D10"}
        for gid in ("A", "B", "C", "D", "E"):
            group = self.groups.get(gid)
            if not group:
                continue
            print("")
            print("[%s] %-18s : %s" % (gid, group["title"], group["status"]))
            for item in group["checks"]:
                show = verbose or (not item["ok"]) or item["id"] in always
                if not show:
                    continue
                if item["ok"]:
                    mark = "ok"
                else:
                    mark = {"warn": "WARN", "info": "INFO"}.get(item["severity"], "FAIL")
                print("  %-4s %-4s %s" % (item["id"], mark, item["detail"]))
            for finding in group["findings"][:6]:
                print("  note %s" % ascii_safe(finding))
        print("")
        print("API CONTRACT")
        print("  js -> native : %s" % ", ".join(self.contract.get("js_called_methods", [])))
        print("  native unused: %s" % (", ".join(self.contract.get("unused_native_api", [])) or "-"))
        tiers = self.contract.get("haptic_tiers", {})
        for lvl in LEVELS:
            print("  haptic %-6s: feedback=%-32s vibration=%s"
                  % (lvl,
                     "/".join(tiers.get("feedback", {}).get(lvl, ["-"])),
                     "/".join(tiers.get("vibration", {}).get(lvl, ["-"]))))
        print("  back probe   : %s" % (self.lifecycle.get("back_probe") or "NONE"))
        print("  lifecycle    : pause=%s resume=%s"
              % (self.lifecycle.get("onPause", {}).get("reaches_onStarfieldAppLifecycle"),
                 self.lifecycle.get("onResume", {}).get("reaches_onStarfieldAppLifecycle")))
        print("  build verify : %s" % self.build_verify.get("status"))
        print("")
        print("RESULT: %s   (A=%s B=%s C=%s D=%s E=%s)"
              % (self.required_status(),
                 *(self.groups.get(g, {}).get("status", "-") for g in ("A", "B", "C", "D", "E"))))

    def to_json(self):
        return {
            "schema": SCHEMA,
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "repo": {"root": str(self.root).replace("\\", "/"),
                     "page": self.page_rel,
                     "baseline_hint": "commit 3158a1f (Build 213 / v2.2.0.0)"},
            "provenance": self.provenance,
            "distribution": self.distribution,
            "native": {
                "interface_aliases": self.aliases,
                "methods": sorted(self.apis, key=lambda a: (a["file"], a["line"])),
            },
            "js": {
                "page_calls": self.page_calls,
                "shell_injected_calls": self.injected_calls,
                "shell_injected_meta": self.injected_meta,
                "shipped_page_calls": self.shipped_calls,
            },
            "contract": self.contract,
            "lifecycle": self.lifecycle,
            "haptics": self.haptics,
            "platform": self.platform,
            "build_verify": self.build_verify,
            "toolchain": self.env,
            "assertions": {gid: {"title": self.groups[gid]["title"],
                                 "status": self.groups[gid]["status"],
                                 "checks": self.groups[gid]["checks"],
                                 "findings": self.groups[gid]["findings"]}
                           for gid in sorted(self.groups)},
            "verdict": {
                "static_contract": self.required_status(),
                "groups": {gid: self.groups[gid]["status"] for gid in sorted(self.groups)},
                "build_verification": self.build_verify.get("status"),
                "env_limited": self.build_verify.get("status") in ("ENV-LIMITED", "SKIPPED"),
            },
        }


# ---------------------------------------------------------------------------
# self-test: two injected defects on a temp mirror, both must be reported FAIL
# ---------------------------------------------------------------------------
def _mirror_repo(root, dest):
    dest.mkdir(parents=True, exist_ok=True)
    src_java = Path(root) / JAVA_DIR
    if src_java.is_dir():
        shutil.copytree(src_java, dest / JAVA_DIR)
    for rel in (PAGE_HTML, MANIFEST, APP_GRADLE, ROOT_VERSION):
        src = Path(root) / rel
        if src.is_file():
            target = dest / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, target)
    return dest


def _main_java_path(case_root):
    for path in sorted((case_root / JAVA_DIR).rglob("*.java")):
        if "@JavascriptInterface" in read_text(path):
            return path
    return None


def _inject_deleted_interface_method(case_root, chosen):
    path = _main_java_path(case_root)
    if not path:
        raise RuntimeError("no java file with @JavascriptInterface")
    raw = read_text(path)
    code = strip_comments(raw)
    annotation_at = None
    for m in re.finditer(r"@JavascriptInterface\b", code):
        seg = code[m.end():m.end() + 800]
        cuts = [c for c in (seg.find("{"), seg.find(";")) if c >= 0]
        if cuts:
            seg = seg[:min(cuts)]
        lp = seg.rfind("(")
        if lp < 0:
            continue
        nm = re.search(r"([A-Za-z_$][\w$]*)$", seg[:lp].strip())
        if nm and nm.group(1) == chosen:
            annotation_at = m.start()
            break
    if annotation_at is None:
        raise RuntimeError("interface method %s not found" % chosen)
    body = find_method_body(code, chosen)
    if not body:
        raise RuntimeError("method body for %s not found" % chosen)
    path.write_text(raw[:annotation_at] + raw[body["end"] + 1:], encoding="utf-8")
    return path


def _inject_raw_back_pressed(case_root):
    path = _main_java_path(case_root)
    if not path:
        raise RuntimeError("no java file with @JavascriptInterface")
    raw = read_text(path)
    code = strip_comments(raw)
    body = find_method_body(code, "onBackPressed")
    if not body:
        raise RuntimeError("onBackPressed not found")
    path.write_text(raw[:body["start"]] + "{ super.onBackPressed(); }" + raw[body["end"] + 1:],
                    encoding="utf-8")
    return path


def run_self_test(root, keep=False):
    root = Path(root)
    print("SELF-TEST: two injected defects on a temp mirror (repo files never modified)")
    page_sha_before = sha256_of(root / PAGE_HTML)
    java_sha_before = {str(p.relative_to(root)): sha256_of(p)
                       for p in sorted((root / JAVA_DIR).rglob("*.java"))}
    tmp = Path(tempfile.mkdtemp(prefix="w7_bridge_selftest_"))
    ok = True
    try:
        work = tmp / "work"
        work.mkdir(parents=True, exist_ok=True)
        base = _mirror_repo(root, tmp / "case_base")
        base_audit = Audit(base, run_javac=False).run(work)
        if base_audit.load_error:
            print("  FAIL self-test precondition: %s" % ascii_safe(base_audit.load_error))
            return False
        base_status = {g: base_audit.groups[g]["status"] for g in "ABCD"}
        print("  baseline mirror : A=%s B=%s C=%s D=%s"
              % tuple(base_status[g] for g in "ABCD"))
        if base_status["A"] != "PASS" or base_status["B"] != "PASS":
            print("  FAIL self-test precondition: baseline mirror does not pass A/B")
            ok = False

        case1 = _mirror_repo(root, tmp / "case_del")
        called = {c["method"] for c in base_audit._calls()}
        victim = next((n for n in base_audit._calls() if n["method"] in called), None)
        victim = victim["method"] if victim else None
        if not victim:
            print("  FAIL self-test setup: no called native method available to delete")
            ok = False
        else:
            _inject_deleted_interface_method(case1, victim)
            a1 = Audit(case1, run_javac=False).run(work)
            s1 = {g: a1.groups[g]["status"] for g in "ABCD"}
            dangling = [c for c in a1._calls() if c["method"] not in a1._api_index()]
            expect = (s1["A"] == "FAIL" and s1["B"] == "PASS"
                      and s1["C"] == "PASS" and s1["D"] == "PASS")
            print("  defect 1 (deleted @JavascriptInterface %s): A=%s B=%s C=%s D=%s -> %s"
                  % (victim, s1["A"], s1["B"], s1["C"], s1["D"],
                     "%d dangling call(s) detected" % len(dangling)
                     if s1["A"] == "FAIL" else "NOT DETECTED"))
            if expect:
                print("  defect 1 verdict : detected, other groups unaffected")
            else:
                print("  defect 1 verdict : FAIL (expected A=FAIL with B/C/D=PASS)")
                ok = False

        case2 = _mirror_repo(root, tmp / "case_back")
        _inject_raw_back_pressed(case2)
        a2 = Audit(case2, run_javac=False).run(work)
        s2 = {g: a2.groups[g]["status"] for g in "ABCD"}
        expect2 = (s2["B"] == "FAIL" and s2["A"] == "PASS"
                   and s2["C"] == "PASS" and s2["D"] == "PASS")
        failing = [c["id"] for c in a2.groups["B"]["checks"] if not c["ok"]]
        print("  defect 2 (onBackPressed => super.onBackPressed()): A=%s B=%s C=%s D=%s -> %s"
              % (s2["A"], s2["B"], s2["C"], s2["D"],
                 "detected by %s" % ",".join(failing) if s2["B"] == "FAIL"
                 else "NOT DETECTED"))
        if not expect2:
            print("  defect 2 verdict : FAIL (expected B=FAIL with A/C/D=PASS)")
            ok = False

        page_sha_after = sha256_of(root / PAGE_HTML)
        java_sha_after = {str(p.relative_to(root)): sha256_of(p)
                          for p in sorted((root / JAVA_DIR).rglob("*.java"))}
        untouched = page_sha_before == page_sha_after and java_sha_before == java_sha_after
        print("  repo untouched  : %s (sha256 verified)" % ("yes" if untouched else "NO"))
        if not untouched:
            ok = False
        print("SELF-TEST %s" % ("PASS" if ok else "FAIL"))
    finally:
        if keep:
            print("  temp kept at %s" % ascii_safe(tmp))
        else:
            shutil.rmtree(tmp, ignore_errors=True)
    return ok


def main(argv):
    parser = argparse.ArgumentParser(description="Starfield Android bridge static audit")
    parser.add_argument("--check", action="store_true",
                        help="run the four assertion groups")
    parser.add_argument("--self-test", action="store_true",
                        help="verify the audit detects two injected defects")
    parser.add_argument("--repo", default=None,
                        help="repository root (default: parent of tools/)")
    parser.add_argument("--json", default=None,
                        help="write JSON report to this path (default: %s)" % DEFAULT_JSON)
    parser.add_argument("--no-json", action="store_true", help="do not write the JSON report")
    parser.add_argument("--no-javac", action="store_true", help="skip the optional javac type-check")
    parser.add_argument("--android-jar", default=None, help="explicit android.jar for group E")
    parser.add_argument("--keep-temp", action="store_true", help="keep the self-test temp mirror")
    parser.add_argument("--verbose", action="store_true", help="print every check line")
    args = parser.parse_args(argv)

    root = Path(args.repo) if args.repo else Path(__file__).resolve().parents[1]
    if not args.check and not args.self_test:
        args.check = True

    if args.self_test:
        return 0 if run_self_test(root, keep=args.keep_temp) else 1

    tmp = Path(tempfile.mkdtemp(prefix="w7_bridge_audit_"))
    try:
        audit = Audit(root, android_jar=args.android_jar, run_javac=not args.no_javac).run(tmp)
        audit.print_report(verbose=args.verbose)
        if audit.load_error:
            return 3
        status = audit.required_status()
        if not args.no_json:
            target = Path(args.json) if args.json else (root / DEFAULT_JSON)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(audit.to_json(), indent=2, ensure_ascii=False) + "\n",
                              encoding="utf-8")
            print("JSON: %s (%d bytes)" % (ascii_safe(target), target.stat().st_size))
        return 0 if status == "PASS" else 2
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

