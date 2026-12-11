"""Single-file packer core for Starfield Next (M6).

Turns next/src/** (TypeScript + CSS) plus the repository UMD libraries in libs/
into exactly one HTML file with zero external requests.
Pipeline: discover -> bundle (esbuild, IIFE) -> assemble -> audit.
Writes only under next/; libs/ is read-only input. A payload with a raw closing
script/style token fails the build instead of corrupting the document, and a
resource-position scan of the finished HTML must find nothing external.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

from checkkit import NEXT_DIR, REPO_DIR, rel, rm_quietly, temp_root
from esbuild_runner import bundle, find_esbuild, synthetic_entry_source

TITLE = "Starfield Next"
OUT_DEFAULT = Path("dist") / "starfield-next.html"

# Inlined in this order: three first, addons after (they read the THREE global).
LIB_ORDER = ("three.min.js", "GLTFLoader.js", "OrbitControls.js", "tween.umd.js")
REQUIRED_LIBS = ("three.min.js",)

# Auto-detected entry points, in priority order.
ENTRY_CANDIDATES = ("src/main.ts", "src/boot.ts", "src/app.ts", "src/index.ts", "src/entry.ts")

# CSS files that must land first (design tokens before consumers).
CSS_FIRST = ("tokens.css", "00-tokens.css")

# Markup positions that would fetch something. Inlined script/style payloads are
# raw text, so they are audited separately (inlined JS may legitimately contain
# "<Object" in a doc comment; that is not a tag).
MARKUP_PATTERNS = (
    ("script-src", re.compile(r"<script\b[^>]*\bsrc\s*=", re.I)),
    ("link-tag", re.compile(r"<link\b", re.I)),
    ("asset-tag", re.compile(r"<(img|source|video|audio|track|iframe|object|embed|frame|portal)\b", re.I)),
    ("protocol-relative", re.compile(r"\b(?:src|href)\s*=\s*['\"]//", re.I)),
)
STYLE_PATTERNS = (
    ("css-import", re.compile(r"@import\b", re.I)),
    ("css-remote-url", re.compile(r"url\(\s*['\"]?\s*(?:https?:)?//", re.I)),
)

RAW_CLOSE_SCRIPT = re.compile(r"</script", re.I)
RAW_CLOSE_STYLE = re.compile(r"</style", re.I)

# Offline team tools (program dumpers, harness drivers) are written as .ts next to
# browser modules. Anything importing a Node builtin is not browser code and is
# excluded from the pack instead of breaking it.
NODE_ONLY_IMPORT = re.compile(
    r"""(?:from\s*|import\s*|require\(\s*)['"](?:node:)?(?:fs|path|os|url|crypto|http|https|zlib|stream|"""
    r"""readline|module|worker_threads|child_process|assert|util|events|net|tls|vm|perf_hooks)['"]"""
)


def is_node_only(path: Path) -> bool:
    try:
        return bool(NODE_ONLY_IMPORT.search(path.read_text(encoding="utf-8", errors="replace")))
    except OSError:
        return False


class BuildError(RuntimeError):
    """Fatal, actionable build failure (never raised for a not-ready module tree)."""


@dataclass
class SourceSet:
    ts_files: list[Path] = field(default_factory=list)
    css_files: list[Path] = field(default_factory=list)
    libs: list[Path] = field(default_factory=list)
    entry: Path | None = None
    node_only: list[Path] = field(default_factory=list)
    missing_libs: list[str] = field(default_factory=list)
    src_dir: Path = NEXT_DIR / "src"


@dataclass
class BuildResult:
    status: str  # PASS | SKIP | FAIL
    code: int = 0
    message: str = ""
    html: str = ""
    out_path: Path | None = None
    size: int = 0
    sha256: str = ""
    sources: SourceSet | None = None
    warnings: list[str] = field(default_factory=list)
    log: str = ""

    @property
    def ok(self) -> bool:
        return self.status == "PASS"


def discover(
    next_dir: Path = NEXT_DIR,
    *,
    entry: str | None = None,
    libs_dir: Path | None = None,
    src_dir: Path | None = None,
) -> SourceSet:
    """Collect sources without judging readiness (that is build()'s job)."""
    src = Path(src_dir) if src_dir else next_dir / "src"
    sources = SourceSet(src_dir=src)
    if src.is_dir():
        for path in sorted(src.rglob("*.ts")):
            if path.name.endswith(".d.ts"):
                continue
            (sources.node_only if is_node_only(path) else sources.ts_files).append(path)
        sources.css_files = sorted(src.rglob("*.css"))
    if entry:
        want = (next_dir / entry).resolve()
        sources.entry = want if want.exists() else None
    else:
        for candidate in ENTRY_CANDIDATES:
            path = next_dir / candidate
            if path.exists():
                sources.entry = path
                break
    lib_dir = Path(libs_dir) if libs_dir else REPO_DIR / "libs"
    for name in LIB_ORDER:
        path = lib_dir / name
        if path.exists():
            sources.libs.append(path)
        elif name in REQUIRED_LIBS:
            sources.missing_libs.append(str(path))
    return sources


def css_sort_key(path: Path) -> tuple[int, str]:
    pinned = CSS_FIRST.index(path.name) if path.name in CSS_FIRST else len(CSS_FIRST)
    return (pinned, path.as_posix().lower())


def _escape_payload(payload: str, kind: str, where: str) -> str:
    pattern = RAW_CLOSE_SCRIPT if kind == "script" else RAW_CLOSE_STYLE
    if pattern.search(payload):
        raise BuildError(where + ": payload contains a raw closing " + kind + " tag; cannot inline safely")
    return payload


def split_payloads(html: str) -> tuple[str, list[str]]:
    """Markup skeleton plus inline style bodies, so each is audited in its own terms."""
    styles = re.findall(r"<style\b[^>]*>(.*?)</style>", html, re.I | re.S)
    markup = re.sub(r"<(script|style)\b[^>]*>.*?</\1>", r"<\1></\1>", html, flags=re.I | re.S)
    return markup, styles


def audit_external_refs(html: str) -> list[str]:
    """Every external resource position in the pack. Must stay empty."""
    markup, styles = split_payloads(html)
    hits = [code + ": " + match.group(0)[:80]
            for code, pattern in MARKUP_PATTERNS for match in pattern.finditer(markup)]
    for text in styles:
        hits += [code + ": " + match.group(0)[:80]
                 for code, pattern in STYLE_PATTERNS for match in pattern.finditer(text)]
    return hits


def _styles_block(css_parts: Iterable[tuple[str, str]]) -> str:
    return "\n".join(
        '<style data-src="' + where + '">\n' + _escape_payload(text, "style", where) + "\n</style>"
        for where, text in css_parts
    )


def _scripts_block(scripts: Iterable[tuple[str, str]]) -> str:
    return "\n".join(
        '<script data-src="' + where + '">\n' + _escape_payload(text, "script", where) + "\n</script>"
        for where, text in scripts
    )


DIAGNOSTICS_JS = r"""/* Generated: capture failures and expose a stable test surface. */
(function () {
  var diag = { started: Date.now(), errors: [] };
  window.__SF_NEXT_DIAGNOSTICS__ = diag;
  window.addEventListener('error', function (event) {
    diag.errors.push({ kind: 'error', message: String(event.message || 'error'), stack: String((event.error && event.error.stack) || '') });
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason && event.reason.message ? event.reason.message : String(event.reason);
    diag.errors.push({ kind: 'rejection', message: String(reason), stack: '' });
  });
})();
"""


def _runtime_meta(build_meta: dict) -> str:
    payload = json.dumps(build_meta, ensure_ascii=False, sort_keys=True)
    return ("(function () {\n  window.__SF_NEXT_BUILD__ = " + payload + ";\n"
            "  window.__SF_SINGLEFILE__ = { externalRequests: 0, inlined: true };\n})();\n")


def assemble(build_meta: dict, css_parts: list[tuple[str, str]], libs: list[tuple[str, str]],
             bundle_js: str, entry_label: str) -> str:
    styles = _styles_block(css_parts)
    scripts: list[tuple[str, str]] = [("inline:diagnostics", DIAGNOSTICS_JS)]
    scripts += libs
    scripts.append((entry_label, bundle_js))
    scripts.append(("inline:build-meta", _runtime_meta(build_meta)))
    meta_comment = (
        "<!-- Starfield Next single-file build | sources=" + str(build_meta["sources"])
        + " | sha256=" + build_meta["sha256"][:16] + " | epoch=" + str(build_meta["epoch"]) + " -->"
    )
    return (
        "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n"
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
        '<meta name="color-scheme" content="dark">\n<meta name="theme-color" content="#05070f">\n'
        "<title>" + TITLE + "</title>\n" + meta_comment + "\n" + styles + "\n</head>\n<body>\n"
        '<div id="sf-app" data-sf-root></div>\n' + _scripts_block(scripts) + "\n</body>\n</html>\n"
    )


def _digest(sources: SourceSet) -> str:
    digest = hashlib.sha256()
    for path in sources.ts_files + sources.css_files:
        digest.update(rel(path).encode("utf-8") + b"0" + path.read_bytes())
    return digest.hexdigest()


def build(
    next_dir: Path = NEXT_DIR,
    out_path: Path | str | None = None,
    *,
    entry: str | None = None,
    libs_dir: Path | None = None,
    minify: bool = False,
    work: Path | None = None,
) -> BuildResult:
    """Build the single-file pack. Returns FAIL/SKIP instead of raising."""
    next_dir = Path(next_dir).resolve()
    out = (next_dir / (out_path or OUT_DEFAULT)).resolve()
    sources = discover(next_dir, entry=entry, libs_dir=libs_dir)
    if sources.missing_libs:
        return BuildResult("FAIL", 1, "required library missing: " + ", ".join(sources.missing_libs), sources=sources)
    if not sources.ts_files and not sources.css_files:
        return BuildResult("SKIP", 3, "no modules yet under " + rel(sources.src_dir) + " (teammates not ready)",
                           sources=sources)
    esbuild = find_esbuild(next_dir)
    if esbuild is None:
        return BuildResult("FAIL", 2, "esbuild not found: run npm install inside next/", sources=sources)

    scratch = work or temp_root("build")
    own_scratch = work is None
    try:
        out_js = scratch / "bundle.js"
        stdin_text = None
        sidecar = None
        if sources.entry is None:
            stdin_text = synthetic_entry_source(sources.ts_files, sources.src_dir)
            sidecar = scratch / "synthetic-entry.ts"
            sidecar.write_text(stdin_text, encoding="utf-8", newline="\n")
        code, log = bundle(esbuild, out_js, entry=sources.entry, stdin_text=stdin_text,
                           resolve_dir=sources.src_dir, minify=minify)
        if code != 0:
            return BuildResult("FAIL", 1, "esbuild failed", sources=sources, log=log)
        bundle_js = out_js.read_text(encoding="utf-8")
        css_parts = [(rel(css), css.read_text(encoding="utf-8")) for css in sorted(sources.css_files, key=css_sort_key)]
        lib_parts = [("../" + rel(p, REPO_DIR), p.read_text(encoding="utf-8", errors="replace"))
                     for p in sources.libs]
        digest = _digest(sources)
        epoch = os.environ.get("SOURCE_DATE_EPOCH", "").strip() or str(int(time.time()))
        meta = {
            "name": "starfield-next",
            "epoch": epoch,
            "sha256": digest,
            "sources": len(sources.ts_files) + len(sources.css_files),
            "ts": len(sources.ts_files),
            "css": len(sources.css_files),
            "libs": [p.name for p in sources.libs],
            "entry": rel(sources.entry) if sources.entry else "synthetic",
        }
        entry_label = rel(sources.entry) if sources.entry else "bundle:synthetic"
        if sources.node_only:
            meta["excluded"] = [rel(p, sources.src_dir) for p in sources.node_only]
        html = assemble(meta, css_parts, lib_parts, bundle_js, entry_label)
        hits = audit_external_refs(html)
        if hits:
            return BuildResult("FAIL", 1, "external references detected", html=html, sources=sources, warnings=hits[:8])
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8", newline="\n")
        payload = html.encode("utf-8")
        return BuildResult(
            "PASS",
            0,
            rel(out) + " (" + str(len(payload)) + " bytes)",
            html=html,
            out_path=out,
            size=len(payload),
            sha256=hashlib.sha256(payload).hexdigest(),
            sources=sources,
            warnings=([("entry: synthetic (no src/main.ts yet)" if not sources.entry else "")]
                      + ["excluded node-only module(s): " + ", ".join(rel(p, sources.src_dir) for p in sources.node_only)][:1]
                      if sources.node_only or not sources.entry else []),
        )
    except BuildError as exc:
        return BuildResult("FAIL", 1, str(exc), sources=sources)
    except OSError as exc:
        return BuildResult("FAIL", 2, "io error: " + str(exc), sources=sources)
    finally:
        if own_scratch and out.exists():
            rm_quietly(scratch)
