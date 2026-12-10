#!/usr/bin/env python3
"""Static audit of every sub-11px font-size rule declared inside <style> blocks.

Scope (deliberately narrow, matching the W8 readability task book):
  * only CSS that lives between <style ...> and </style>; <script> contents are
    masked out *before* extraction, so JS braces / template strings can never be
    mistaken for CSS rules;
  * each rule keeps its full selector, its @media / @supports ancestry, the
    declaring style-block index and 1-based source line;
  * font-size is read from either the font-size property or the font shorthand;
  * values below 11px are bucketed (<7.5 / 7.5-8.4 / 8.5-9.4 / 9.5-10.9) and
    classified as label (keyword or monospace family) vs body (everything else);
  * suggested floor: label -> 9.5px, body -> 11px (never suggest shrinking).

The Markdown report also carries a static layout-risk list (nowrap rows, fixed
width/height containers, button class families, heavy letter-spacing) and the
34 rules already raised by the W8-a pass (commit 0d134ee).

Usage:
  python tools/audit_body_fonts.py --self-test
  python tools/audit_body_fonts.py                 # console summary only
  python tools/audit_body_fonts.py --write-md      # writes docs/BODY_FONT_AUDIT.md
  python tools/audit_body_fonts.py --json          # machine-readable rows

The script is static analysis only: it never opens a browser and never edits
starfield.html.
"""
from __future__ import annotations

import argparse
import bisect
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_HTML = REPO_ROOT / "starfield.html"
DEFAULT_MD = REPO_ROOT / "docs" / "BODY_FONT_AUDIT.md"

BASELINE_COMMIT = "2ba9a85"
W8A_COMMIT = "0d134ee"
W8A_EXPECTED = 34

LABEL_FLOOR = 9.5
BODY_FLOOR = 11.0

BT = chr(96)  # Markdown inline-code delimiter, kept out of the source literals

# Keyword list straight from the task book ("label / mono / kbd / ..."), matched
# as identifier stems so ".sf-card-specs" counts as spec and ".sf-hatch-hint" as
# hint. "codex" is explicitly exempt from the "code" stem because it names the
# codex panel, not code-like text.
LABEL_KEYWORDS = (
    "label", "mono", "kbd", "badge", "tag", "stamp", "kicker", "coords",
    "meta", "spec", "hint", "status", "edition", "foot", "note", "code",
    "eyebrow",
)
KEYWORD_EXCEPTIONS = {"code": ("codex",)}

BUCKETS = (
    ("<7.5", 0.0, 7.5),
    ("7.5-8.4", 7.5, 8.5),
    ("8.5-9.4", 8.5, 9.5),
    ("9.5-10.9", 9.5, 11.0),
)
BUCKET_ORDER = {name: i for i, (name, _lo, _hi) in enumerate(BUCKETS)}

# Filled from the W8-a patch (commit 0d134ee); key = block + selector + context.
W8A_HANDLED: list[dict] = [
    {"block":4,"selector":".sf-card-coords","context":[],"from":"8.5px","to":9.5},
    {"block":4,"selector":".sf-card-specs","context":[],"from":"8.5px","to":9.5},
    {"block":9,"selector":"#sf-hatch .sf-card-tier-badge","context":[],"from":"8.5px","to":9.5},
    {"block":9,"selector":"#sf-hatch .sf-card-coords","context":[],"from":"7.5px","to":9.5},
    {"block":10,"selector":"#sf-hatch .sf-card-header .sf-card-tier-badge","context":[],"from":"9px","to":9.5},
    {"block":10,"selector":"#sf-hatch .sf-hatch-card > .sf-card-coords","context":[],"from":"8px","to":9.5},
    {"block":10,"selector":"#sf-hatch .sf-hatch-meta","context":[],"from":"9px","to":9.5},
    {"block":10,"selector":"#sf-hatch .sf-card-specs","context":[],"from":"8px","to":9.5},
    {"block":10,"selector":"#sf-hatch .sf-hatch-hint","context":[],"from":"8px","to":9.5},
    {"block":10,"selector":"#sf-hatch .sf-hatch-card > .sf-card-coords","context":["@media (max-width:520px)"],"from":"7.5px","to":9.5},
    {"block":10,"selector":"#sf-hatch .sf-hatch-meta","context":["@media (max-width:520px)"],"from":"8px","to":9.5},
    {"block":10,"selector":"#sf-hatch .sf-card-specs","context":["@media (max-width:520px)"],"from":"7.5px","to":9.5},
    {"block":12,"selector":"#settings-drawer .codex-close","context":[],"from":"9px","to":9.5},
    {"block":15,"selector":"#sf-hatch .sf-hatch-back .sf-hb-flip-hint","context":[],"from":"8px","to":9.5},
    {"block":16,"selector":"#codex-modal .codex-titles p","context":[],"from":"8.5px","to":9.5},
    {"block":16,"selector":"#codex-modal .codex-close","context":[],"from":"9px","to":9.5},
    {"block":16,"selector":"#codex-modal .kbd-hint","context":[],"from":"8px","to":9.5},
    {"block":16,"selector":"#codex-modal .codex-tab","context":[],"from":"9px","to":9.5},
    {"block":16,"selector":"#codex-modal .codex-card-tag","context":[],"from":"8px","to":9.5},
    {"block":16,"selector":"#codex-modal .codex-card-foot","context":[],"from":"8px","to":9.5},
    {"block":16,"selector":"#codex-modal .codex-footer","context":[],"from":"8.5px","to":9.5},
    {"block":21,"selector":"#photo-ui .photo-label","context":[],"from":"8.5px","to":9.5},
    {"block":21,"selector":"#photo-ui .photo-stamp","context":[],"from":"8px","to":9.5},
    {"block":23,"selector":"#hangar-modal .kbd-hint","context":[],"from":"9px","to":9.5},
    {"block":23,"selector":"#hangar-modal .card-id-badge","context":[],"from":"9px","to":9.5},
    {"block":23,"selector":"#hangar-modal .card-tag","context":[],"from":"9px","to":9.5},
    {"block":23,"selector":"#hangar-modal .badge, #hangar-modal .storage-badge","context":[],"from":"9px","to":9.5},
    {"block":23,"selector":"#hangar-modal .turntable-hint","context":[],"from":"9px","to":9.5},
    {"block":23,"selector":"#hangar-modal .turntable-meta-row","context":[],"from":"9px","to":9.5},
    {"block":23,"selector":"#hangar-modal .turntable-meta-row .label","context":[],"from":"9px","to":9.5},
    {"block":34,"selector":"#sf-contract-hud .sc-kicker","context":["@media (max-width: 900px), (pointer: coarse)"],"from":"7px","to":9.5},
    {"block":34,"selector":"#sf-contract-hud .sc-meta","context":["@media (max-width: 900px), (pointer: coarse)"],"from":"7.5px","to":9.5},
    {"block":36,"selector":"body #sf-hatch .sf-hatch-card > .sf-card-coords","context":[],"from":"8.5px","to":9.5},
    {"block":36,"selector":"body #sf-hatch .sf-card-specs","context":[],"from":"9px","to":9.5}
]

# ---------------------------------------------------------------------------
# HTML -> style blocks
# ---------------------------------------------------------------------------

SCRIPT_RE = re.compile(r"<script\b[^>]*>.*?</script\s*>", re.S | re.I)
STYLE_RE = re.compile(r"<style\b[^>]*>(?P<css>.*?)</style\s*>", re.S | re.I)


@dataclass(frozen=True)
class StyleBlock:
    index: int
    css: str
    first_line: int
    html_offset: int


def _script_ranges(html: str) -> list[tuple[int, int]]:
    return [(m.start(), m.end()) for m in SCRIPT_RE.finditer(html)]


def extract_style_blocks(html: str) -> list[StyleBlock]:
    """Return every real <style> block, skipping <style> text inside <script>."""
    ranges = _script_ranges(html)
    blocks: list[StyleBlock] = []
    for m in STYLE_RE.finditer(html):
        start = m.start()
        if any(a <= start < b for a, b in ranges):
            continue
        css_start = m.start("css")
        blocks.append(
            StyleBlock(
                index=len(blocks) + 1,
                css=m.group("css"),
                first_line=html.count("\n", 0, css_start) + 1,
                html_offset=css_start,
            )
        )
    return blocks


# ---------------------------------------------------------------------------
# CSS tokenising / parsing (brace and string aware)
# ---------------------------------------------------------------------------


def _skip_string(text: str, i: int, end: int) -> int:
    """Return the index just past the string that starts at i."""
    quote = text[i]
    i += 1
    while i < end:
        c = text[i]
        if c == "\\":
            i += 2
            continue
        if c == quote:
            return i + 1
        i += 1
    return end


def strip_css_comments(css: str) -> str:
    """Replace comments with spaces but keep newlines and total length intact."""
    out: list[str] = []
    i, n = 0, len(css)
    while i < n:
        if css.startswith("/*", i):
            j = css.find("*/", i + 2)
            if j < 0:
                j = n - 2
            segment = css[i:j + 2]
            out.append("".join("\n" if c == "\n" else " " for c in segment))
            i = j + 2
        elif css[i] in "\"'":
            j = _skip_string(css, i, n)
            out.append(css[i:j])
            i = j
        else:
            out.append(css[i])
            i += 1
    return "".join(out)


def _find_close_brace(text: str, open_at: int, end: int) -> int:
    depth = 0
    i = open_at
    while i < end:
        c = text[i]
        if c in "\"'":
            i = _skip_string(text, i, end)
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return end


def _split_top_level(text: str, sep: str) -> list[str]:
    parts: list[str] = []
    cur: list[str] = []
    depth = 0
    i = 0
    n = len(text)
    while i < n:
        c = text[i]
        if c in "\"'":
            j = _skip_string(text, i, n)
            cur.append(text[i:j])
            i = j
            continue
        if c == "(":
            depth += 1
        elif c == ")":
            depth = max(0, depth - 1)
        if c == sep and depth == 0:
            parts.append("".join(cur))
            cur = []
        else:
            cur.append(c)
        i += 1
    parts.append("".join(cur))
    return parts


def _has_top_level_brace(body: str) -> bool:
    depth = 0
    i = 0
    n = len(body)
    while i < n:
        c = body[i]
        if c in "\"'":
            i = _skip_string(body, i, n)
            continue
        if c == "(":
            depth += 1
        elif c == ")":
            depth = max(0, depth - 1)
        elif c == "{" and depth == 0:
            return True
        i += 1
    return False


@dataclass
class Rule:
    block: int
    line: int
    selector: str
    context: tuple[str, ...]
    decls: dict[str, str]
    decl_order: list[tuple[str, str]]
    nested: bool = False


@dataclass
class SkippedBlock:
    block: int
    kind: str
    prelude: str
    has_font_size: bool


@dataclass
class Scan:
    blocks: list[StyleBlock]
    rules: list[Rule]
    skipped: list[SkippedBlock]
    custom_props: dict[str, str]
    inline_font_size_attrs: int
    script_count: int


MAX_NESTING_AT_RULES = ("media", "supports", "container", "layer", "scope")


def _parse_rule_list(
    text: str,
    start: int,
    end: int,
    context: tuple[str, ...],
    block: StyleBlock,
    newlines: list[int],
    rules: list[Rule],
    skipped: list[SkippedBlock],
) -> None:
    i = start
    while i < end:
        while i < end and text[i] in " \t\r\n;":
            i += 1
        if i >= end:
            break

        # Read up to the next opening brace, skipping strings.
        j = i
        brace = -1
        while j < end:
            c = text[j]
            if c in "\"'":
                j = _skip_string(text, j, end)
                continue
            if c == "{":
                brace = j
                break
            if c == "}":
                break
            j += 1

        if brace == -1:
            k = i
            while k < end and text[k] not in ";}":
                k += 1
            i = k + 1
            continue

        prelude = re.sub(r"\s+", " ", text[i:brace]).strip()
        close = _find_close_brace(text, brace, end)
        body = text[brace + 1:close]

        if prelude.startswith("@"):
            name_match = re.match(r"@([-\w]+)", prelude)
            name = name_match.group(1).lower() if name_match else prelude[1:].split()[0].lower()
            if name in MAX_NESTING_AT_RULES:
                _parse_rule_list(
                    text, brace + 1, close, context + (prelude,), block,
                    newlines, rules, skipped,
                )
            else:
                skipped.append(
                    SkippedBlock(
                        block=block.index,
                        kind="@" + name,
                        prelude=prelude,
                        has_font_size=bool(re.search(r"font-size\s*:", body, re.I)),
                    )
                )
        else:
            line = block.first_line + bisect.bisect_right(newlines, i)
            pairs: list[tuple[str, str]] = []
            for chunk in _split_top_level(body, ";"):
                if ":" not in chunk:
                    continue
                key, value = chunk.split(":", 1)
                key = key.strip().lower()
                if key:
                    pairs.append((key, value.strip()))
            decls: dict[str, str] = {}
            for key, value in pairs:
                decls[key] = value
            rules.append(
                Rule(
                    block=block.index,
                    line=line,
                    selector=prelude,
                    context=context,
                    decls=decls,
                    decl_order=pairs,
                    nested=_has_top_level_brace(body),
                )
            )
        i = close + 1


def _collect_custom_props(blocks: list[StyleBlock]) -> dict[str, str]:
    """Last declaration wins, matching the global cascade for :root tokens."""
    props: dict[str, str] = {}
    for block in blocks:
        clean = strip_css_comments(block.css)
        for m in re.finditer(r"(--[-\w]+)\s*:\s*([^;{}]+)", clean):
            props[m.group(1)] = re.sub(r"\s+", " ", m.group(2)).strip()
    return props


def scan_html(html: str) -> Scan:
    blocks = extract_style_blocks(html)
    rules: list[Rule] = []
    skipped: list[SkippedBlock] = []
    for block in blocks:
        clean = strip_css_comments(block.css)
        newlines = [m.start() for m in re.finditer("\n", clean)]
        _parse_rule_list(clean, 0, len(clean), (), block, newlines, rules, skipped)
    inline_count = len(re.findall(r'style\s*=\s*"[^"]*font-size', html, re.I))
    return Scan(
        blocks=blocks,
        rules=rules,
        skipped=skipped,
        custom_props=_collect_custom_props(blocks),
        inline_font_size_attrs=inline_count,
        script_count=len(_script_ranges(html)),
    )


# ---------------------------------------------------------------------------
# font-size extraction
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class FontSize:
    px: float | None
    kind: str  # fixed | calc-unit | clamp-min | max-floor | shorthand | unresolved
    raw: str
    source: str  # font-size | font-shorthand


def _normalise_value(value: str) -> str:
    value = re.sub(r"!\s*important", "", value, flags=re.I)
    return re.sub(r"\s+", " ", value).strip()


def parse_size_value(value: str) -> tuple[float | None, str]:
    clean = _normalise_value(value)
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?)px", clean, re.I)
    if m:
        return float(m.group(1)), "fixed"
    m = re.match(r"calc\(\s*(-?\d+(?:\.\d+)?)px(?:\s*\*|\s*\+|\s*-|\))", clean, re.I)
    if m:
        return float(m.group(1)), "calc-unit"
    m = re.match(r"clamp\(\s*(-?\d+(?:\.\d+)?)px", clean, re.I)
    if m:
        return float(m.group(1)), "clamp-min"
    m = re.match(r"max\(\s*(-?\d+(?:\.\d+)?)px", clean, re.I)
    if m:
        return float(m.group(1)), "max-floor"
    return None, "unresolved"


def parse_font_shorthand(value: str) -> tuple[float | None, str]:
    clean = _normalise_value(value)
    if not clean or clean.lower() in ("inherit", "initial", "unset", "revert"):
        return None, "unresolved"
    m = re.search(
        r"(?<![\w.-])(-?\d+(?:\.\d+)?)px(?:\s*/\s*[0-9.]+(?:px|em|rem|%)?)?",
        clean,
        re.I,
    )
    if m:
        return float(m.group(1)), "shorthand"
    return None, "unresolved"


def extract_font_size(rule: Rule) -> FontSize | None:
    """Last size-setting declaration wins (font-size and font shorthand both count)."""
    chosen: FontSize | None = None
    for key, value in rule.decl_order:
        if key == "font-size":
            px, kind = parse_size_value(value)
            chosen = FontSize(px=px, kind=kind, raw=value, source="font-size")
        elif key == "font":
            px, kind = parse_font_shorthand(value)
            if px is not None:
                chosen = FontSize(px=px, kind=kind, raw=value, source="font-shorthand")
            elif chosen is None:
                chosen = FontSize(px=None, kind="unresolved", raw=value, source="font")
    return chosen


# ---------------------------------------------------------------------------
# classification
# ---------------------------------------------------------------------------

_VAR_RE = re.compile(r"var\(\s*(--[-\w]+)\s*(?:,\s*([^()]*))?\)")


def _resolve_vars(value: str, props: dict[str, str], depth: int = 0) -> str:
    if depth > 5 or "var(" not in value:
        return value
    def repl(match: re.Match[str]) -> str:
        name = match.group(1)
        fallback = match.group(2) or ""
        if name in props:
            return _resolve_vars(props[name], props, depth + 1)
        return _resolve_vars(fallback, props, depth + 1)
    return _VAR_RE.sub(repl, value)


def _family_text(rule: Rule) -> str:
    parts: list[str] = []
    for key in ("font-family", "font"):
        if key in rule.decls:
            parts.append(rule.decls[key])
    return " ; ".join(parts)


def is_mono_family(rule: Rule, props: dict[str, str]) -> bool:
    text = _resolve_vars(_family_text(rule), props).lower()
    if not text:
        return False
    if "monospace" in text:
        return True
    for chunk in re.split(r"[,;]", text):
        chunk = chunk.strip().strip("\"'")
        if "mono" in chunk:
            return True
    return False


def selector_tokens(selector: str) -> set[str]:
    spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", selector)
    spaced = re.sub(r"([a-zA-Z])(\d)", r"\1 \2", spaced)
    return {t for t in re.split(r"[^a-z0-9]+", spaced.lower()) if t}


def last_compound_key(selector: str) -> tuple[str, str] | None:
    """Last class/id of the last comma target (e.g. .sf-card-serial -> class:sf-card-serial)."""
    last = selector.split(",")[-1].strip()
    parts = [p for p in re.split(r"[\s>+~]+", last) if p]
    if not parts:
        return None
    compound = parts[-1]
    m = re.search(r"\.([-\w]+)", compound)
    if m:
        return ("class", m.group(1).lower())
    m = re.search(r"#([-\w]+)", compound)
    if m:
        return ("id", m.group(1).lower())
    return None


def classify(rule: Rule, props: dict[str, str],
             mono_keys: dict[tuple[str, str], int] | None = None) -> tuple[str, str]:
    toks = selector_tokens(rule.selector)
    hits: list[str] = []
    for keyword in LABEL_KEYWORDS:
        exceptions = KEYWORD_EXCEPTIONS.get(keyword, ())
        for token in toks:
            if token.startswith(exceptions):
                continue
            if token == keyword or token.startswith(keyword):
                hits.append(keyword)
                break
    if hits:
        return "label", "keyword:" + "+".join(sorted(set(hits)))
    if is_mono_family(rule, props):
        return "label", "mono-family"
    explicit_family = "font-family" in rule.decls or "font" in rule.decls
    if not explicit_family and mono_keys is not None:
        key = last_compound_key(rule.selector)
        if key is not None and key in mono_keys:
            return "label", "mono-inherited:" + key[1]
    return "body", "default-body"


# ---------------------------------------------------------------------------
# rows, buckets, risk
# ---------------------------------------------------------------------------


def bucket_for(px: float | None) -> str | None:
    if px is None or px >= 11.0:
        return None
    for name, lo, hi in BUCKETS:
        if lo <= px < hi:
            return name
    return None


def _parse_tracking(rule: Rule, current: float) -> float:
    raw = _normalise_value(rule.decls.get("letter-spacing", ""))
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?)(em|rem)", raw, re.I)
    if m:
        return float(m.group(1))
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?)px", raw, re.I)
    if m and current:
        return float(m.group(1)) / current
    return 0.0


def _px_length(raw: str) -> float | None:
    clean = _normalise_value(raw)
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?)px", clean, re.I)
    if m:
        return float(m.group(1))
    m = re.match(r"(?:min|max|clamp)\(\s*(-?\d+(?:\.\d+)?)px", clean, re.I)
    return float(m.group(1)) if m else None


_SEVERITY = {"": 0, "LOW": 1, "MED": 2, "HIGH": 3}


def _worse(a: str, b: str) -> str:
    return a if _SEVERITY[a] >= _SEVERITY[b] else b


def assess_risk(rule: Rule, current: float, target: float, action: str) -> tuple[str, list[str]]:
    if action != "RAISE":
        return "", []
    decls = rule.decls
    toks = selector_tokens(rule.selector)
    growth = (target / current - 1.0) * 100.0 if current else 0.0
    nowrap = "nowrap" in decls.get("white-space", "").lower()
    clip = "hidden" in (decls.get("overflow", "") + " " + decls.get("overflow-x", "")).lower()
    ellipsis = "ellipsis" in decls.get("text-overflow", "").lower()
    uppercase = "uppercase" in decls.get("text-transform", "").lower()
    btn = bool({"btn", "button"} & toks)
    tracking = _parse_tracking(rule, current)
    line_height_px = _px_length(decls.get("line-height", ""))
    hard_widths = [(_k, _px_length(decls.get(_k, ""))) for _k in ("width", "inline-size")]
    hard_widths = [(k, v) for k, v in hard_widths if v is not None]
    max_widths = [(_k, _px_length(decls.get(_k, ""))) for _k in ("max-width",)]
    max_widths = [(k, v) for k, v in max_widths if v is not None]
    min_widths = [(_k, _px_length(decls.get(_k, ""))) for _k in ("min-width",)]
    min_widths = [(k, v) for k, v in min_widths if v is not None]
    heights = [(_k, _px_length(decls.get(_k, ""))) for _k in ("height", "max-height")]
    heights = [(k, v) for k, v in heights if v is not None]
    line_height_raw = _normalise_value(decls.get("line-height", ""))
    tight_line = bool(re.fullmatch(r"(0?\.\d+|1(?:\.0)?)", line_height_raw))
    position = _normalise_value(decls.get("position", "")).lower()

    flags: list[str] = []
    level = ""

    def bump(severity: str, message: str) -> None:
        nonlocal level
        flags.append(message)
        level = _worse(level, severity)

    if line_height_px is not None and line_height_px + 0.4 < target:
        bump("HIGH", "line-height 固定 {:g}px，小于目标字号 {:g}px：行盒装不下，文字会裁切/上下重叠".format(line_height_px, target))
    if hard_widths:
        key, value = hard_widths[0]
        bump("HIGH", "规则内固定 {}:{:g}px，字号放大后盒子没有自适应余量".format(key, value))
    if nowrap and growth >= 25.0:
        bump("HIGH", "nowrap 单行 + 宽度增幅 {:.0f}%，父行极易溢出".format(growth))
    elif nowrap and growth >= 12.0:
        bump("MED", "nowrap 单行 + 宽度增幅 {:.0f}%，需确认父容器余量".format(growth))
    if btn and nowrap and growth >= 10.0:
        bump("HIGH", "按钮 + nowrap + 宽度增幅 {:.0f}%，点击区/相邻控件会被挤压".format(growth))
    elif btn and (nowrap or uppercase or tracking >= 0.2):
        bump("MED", "按钮文字变宽：点击区或相邻控件可能被挤压")
    elif btn and growth >= 15.0:
        bump("MED", "按钮文字放大 {:.0f}%，并排点击区可能被挤压".format(growth))
    if (clip or ellipsis) and nowrap:
        bump("MED", "nowrap + overflow hidden/ellipsis：布局会被截住，但文字更容易被截断")
    if max_widths:
        key, value = max_widths[0]
        bump("MED", "规则 {}:{:g}px 是宽度上限，放大后会更早触发换行、省略或裁切".format(key, value))
    if min_widths:
        key, value = min_widths[0]
        bump("LOW", "规则 {}:{:g}px 只是下限，内容仍会横向撑开".format(key, value))
    if heights and (nowrap or tight_line):
        key, value = heights[0]
        if value <= 24:
            bump("MED", "固定 {}:{:g}px + 单行/line-height 1，垂直余量很小".format(key, value))
    if heights and position in ("absolute", "fixed") and heights[0][1] <= 20 and growth >= 15.0:
        key, value = heights[0]
        bump("MED", "绝对定位小徽标固定 {}:{:g}px，放大 {:.0f}% 后垂直/水平都接近上限".format(key, value, growth))
    if tracking >= 0.28:
        bump("MED", "letter-spacing {:.2f}em，字距按字号倍增，实际宽度增幅大于字号增幅".format(tracking))
    elif tracking >= 0.22:
        bump("LOW", "letter-spacing {:.2f}em，放大后字距会额外撑宽".format(tracking))
    if position in ("absolute", "fixed") and nowrap and level == "":
        bump("LOW", "绝对/固定定位的单行文字，宽度增长无法靠父容器回流吸收")
    return level, flags


@dataclass
class Row:
    rule: Rule
    size_px: float
    size_kind: str
    size_raw: str
    size_source: str
    bucket: str
    cls: str
    basis: str
    target_px: float
    action: str
    growth_pct: float
    risk_level: str
    risk_flags: list[str]
    font_family: str = ""
    letter_spacing: str = ""
    handled: bool = False
    handled_from: str = ""
    auto_cls: str = ""
    auto_basis: str = ""


def _target_label(row_kind: str, floor: float) -> str:
    if row_kind == "calc-unit":
        return "calc({:g}px*var(--unit))".format(floor)
    return "{:g}px".format(floor)


def build_rows(scan: Scan) -> tuple[list[Row], list[Rule], list[Rule]]:
    rows: list[Row] = []
    fs_rules: list[Rule] = []
    unresolved: list[Rule] = []
    mono_keys: dict[tuple[str, str], int] = {}
    for other in scan.rules:
        if "font-family" not in other.decls and "font" not in other.decls:
            continue
        if not is_mono_family(other, scan.custom_props):
            continue
        key = last_compound_key(other.selector)
        if key is not None:
            mono_keys.setdefault(key, other.block)
    for rule in scan.rules:
        fs = extract_font_size(rule)
        if fs is None:
            continue
        fs_rules.append(rule)
        if fs.px is None:
            unresolved.append(rule)
            continue
        if fs.px >= 11.0:
            continue
        bucket = bucket_for(fs.px)
        if bucket is None:
            continue
        cls, basis = classify(rule, scan.custom_props, mono_keys)
        target = LABEL_FLOOR if cls == "label" else BODY_FLOOR
        action = "RAISE" if fs.px < target - 0.01 else "KEEP"
        level, flags = assess_risk(rule, fs.px, target, action)
        rows.append(
            Row(
                rule=rule,
                size_px=fs.px,
                size_kind=fs.kind,
                size_raw=fs.raw,
                size_source=fs.source,
                bucket=bucket,
                cls=cls,
                basis=basis,
                target_px=target,
                action=action,
                growth_pct=(target / fs.px - 1.0) * 100.0,
                risk_level=level,
                risk_flags=flags,
                font_family=rule.decls.get("font-family", "") or (("font:" + rule.decls["font"]) if "font" in rule.decls else ""),
                letter_spacing=rule.decls.get("letter-spacing", ""),
            )
        )
    rows.sort(key=lambda r: (BUCKET_ORDER[r.bucket], r.rule.block, r.rule.line, r.rule.selector))
    return rows, fs_rules, unresolved


def mark_handled(rows: list[Row]) -> tuple[int, list[dict]]:
    index: dict[tuple, deque[Row]] = defaultdict(deque)
    for row in rows:
        index[(row.rule.block, row.rule.selector, row.rule.context)].append(row)
    matched = 0
    missing: list[dict] = []
    for entry in W8A_HANDLED:
        key = (entry["block"], entry["selector"], tuple(entry["context"]))
        queue = index.get(key)
        found: Row | None = None
        if queue:
            for row in queue:
                if not row.handled and abs(row.size_px - entry["to"]) < 1e-6:
                    found = row
                    break
        if found is None:
            missing.append(entry)
            continue
        found.handled = True
        found.handled_from = entry["from"]
        if found.cls != "label":
            found.auto_cls = found.cls
            found.auto_basis = found.basis
            found.cls = "label"
            found.basis = "w8a-label"
            found.target_px = LABEL_FLOOR
            found.action = "KEEP"
            found.growth_pct = 0.0
            found.risk_level = ""
            found.risk_flags = []
        matched += 1
    return matched, missing


# ---------------------------------------------------------------------------
# self-test
# ---------------------------------------------------------------------------

SELF_TEST_HTML = """<!doctype html><html><head>
<style>
:root{--ui-mono:"SFMono-Regular",Consolas,monospace;--unit:1}
body{font-size:14px}
.hero{font-size:11px}
.tag{font-size:8px;letter-spacing:.2em}
.mono-ish{font-size:9px;font-family:var(--ui-mono)}
.btn{font-size:8px;white-space:nowrap;width:40px}
.calc{font-size:calc(8px * var(--unit))}
.short{font:9px/1.2 ui-monospace,monospace}
@media(max-width:600px){.tag{font-size:7px}.hero{font-size:10px}}
@media (min-width:1200px){@supports (display:grid){.spec-row{font-size:9.5px;letter-spacing:.1em}}}
.kframe-test::before{content:"}"}
@keyframes spin{from{opacity:0}to{opacity:1;font-size:3px}}
/* } .fake-comment { font-size:3px } */
</style>
<style>
.eyebrow{font-size:7.5px;font-family:serif}
</style>
<script>
function boot(){ if (x) { const cfg = { "font-size": "6px", braces: { a: 1 } }; return cfg; } }
const fake = "<style>.js-fake{font-size:5px}</style>";
</script>
</head></html>
"""


def run_self_test(verbose: bool = True) -> int:
    checks: list[tuple[str, bool, str]] = []

    def check(name: str, condition: bool, detail: str = "") -> None:
        checks.append((name, bool(condition), detail))

    scan = scan_html(SELF_TEST_HTML)
    rows, _fs_rules, _unresolved = build_rows(scan)

    check("style blocks: 2 real blocks found (JS fake <style> ignored)", len(scan.blocks) == 2,
          "got {}".format(len(scan.blocks)))
    check("rules parsed = 13 (JS braces/template strings not parsed)", len(scan.rules) == 13,
          "got {}: {}".format(len(scan.rules), [r.selector for r in scan.rules]))
    check("no rule leaked from <script>", not any("js-fake" in r.selector for r in scan.rules))

    media_tag = [r for r in scan.rules if r.selector == ".tag" and r.context]
    check("@media without space recomputed: media .tag parsed",
          len(media_tag) == 1 and media_tag[0].decls.get("font-size") == "7px",
          repr([(r.context, r.decls.get("font-size")) for r in media_tag]))
    if media_tag:
        check("@media context preserved on nested rule",
              media_tag[0].context == ("@media(max-width:600px)",), repr(media_tag[0].context))

    nested = [r for r in scan.rules if r.selector == ".spec-row"]
    check("nested @supports inside @media parsed", len(nested) == 1 and len(nested[0].context) == 2,
          repr([r.context for r in nested]))
    check("@media .hero 10px parsed", any(
        r.selector == ".hero" and r.context and r.decls.get("font-size") == "10px" for r in scan.rules))

    check("comment with braces ignored", not any("fake-comment" in r.selector for r in scan.rules))
    check("string containing '}' does not break parser", any(r.selector == ".kframe-test::before" for r in scan.rules))
    check("@keyframes skipped and not counted", not any(
        r.selector in ("spin", "from", "to") for r in scan.rules) and any(
        s.kind in ("@keyframes", "@-webkit-keyframes") for s in scan.skipped))
    check("no font-size rule from @keyframes", not any(
        "3px" in r.decls.get("font-size", "") for r in scan.rules))

    def row_for(selector: str, has_media: bool | None = None) -> Row | None:
        for row in rows:
            if row.rule.selector != selector:
                continue
            if has_media is True and not row.rule.context:
                continue
            if has_media is False and row.rule.context:
                continue
            return row
        return None

    mono_row = row_for(".mono-ish", False)
    check("monospace family -> label", mono_row is not None and mono_row.cls == "label" and
          "mono" in mono_row.basis, repr(mono_row.basis if mono_row else None))
    tag_row = row_for(".tag", False)
    eyebrow_row = row_for(".eyebrow", False)
    check("keyword classification (tag/eyebrow)", tag_row is not None and tag_row.cls == "label" and
          eyebrow_row is not None and eyebrow_row.cls == "label")
    hero_row = row_for(".hero", True)
    check("plain class -> body", hero_row is not None and hero_row.cls == "body",
          repr(hero_row.cls if hero_row else None))
    calc_row = row_for(".calc", False)
    check("calc(8px * var(--unit)) parsed as 8px calc-unit",
          calc_row is not None and calc_row.size_px == 8.0 and calc_row.size_kind == "calc-unit")
    short_row = row_for(".short", False)
    check("font shorthand size parsed (9px monospace -> label)", short_row is not None and
          short_row.size_px == 9.0 and short_row.size_source == "font-shorthand" and
          short_row.cls == "label")
    check("font-family / letter-spacing extracted per rule",
          tag_row is not None and tag_row.letter_spacing == ".2em" and
          mono_row is not None and mono_row.font_family == "var(--ui-mono)")
    check("sub-11px rows = 9", len(rows) == 9, "got {}".format(len(rows)))
    check("bucket boundaries", bucket_for(7.0) == "<7.5" and bucket_for(7.5) == "7.5-8.4" and
          bucket_for(8.4) == "7.5-8.4" and bucket_for(8.5) == "8.5-9.4" and
          bucket_for(9.4) == "8.5-9.4" and bucket_for(9.5) == "9.5-10.9" and
          bucket_for(10.9) == "9.5-10.9" and bucket_for(11.0) is None)
    check("11px and 14px font-size ignored (not audited)", not any(row.size_px in (11.0, 14.0) for row in rows))
    risky = row_for(".btn", False)
    check("nowrap + fixed width flagged HIGH", risky is not None and risky.risk_level == "HIGH",
          repr(risky.risk_flags if risky else None))
    compare = [row for row in rows if row.rule.block == 2]
    check("second style block tracked separately", len(compare) == 1 and compare[0].rule.block == 2)

    keys = {(e["block"], e["selector"], tuple(e["context"])) for e in W8A_HANDLED}
    check("W8-a handled manifest has 34 unique entries",
          len(W8A_HANDLED) == W8A_EXPECTED and len(keys) == W8A_EXPECTED,
          "entries={} unique={}".format(len(W8A_HANDLED), len(keys)))

    passed = sum(1 for _n, ok, _d in checks if ok)
    if verbose:
        for name, ok, detail in checks:
            print(("PASS " if ok else "FAIL ") + name + ("" if ok or not detail else " -- " + detail))
        print("SELF-TEST {}/{} {}".format(passed, len(checks), "PASS" if passed == len(checks) else "FAIL"))
    return 0 if passed == len(checks) else 1


# ---------------------------------------------------------------------------
# report
# ---------------------------------------------------------------------------


def _md_cell(value: str) -> str:
    return str(value).replace("|", "\\|").replace("\n", " ")


def _code(value: str) -> str:
    return BT + _md_cell(value) + BT


def _context_text(context: tuple[str, ...]) -> str:
    if not context:
        return "-"
    return _md_cell(" > ".join(context))


def infer_panel(selector: str) -> str:
    text = selector.lower()
    checks = (
        ("settings drawer", ("settings-drawer",)),
        ("codex", ("codex",)),
        ("hangar", ("hangar",)),
        ("upgrades", ("upgrade",)),
        ("hatch cards", ("sf-hatch", "sf-card", "sf-hb", "sf-hl")),
        ("photo-ui", ("photo-ui",)),
        ("contract HUD", ("contract-hud",)),
        ("focus ticker", ("focus-ticker",)),
        ("intro/masthead", ("intro", "masthead")),
    )
    for name, keys in checks:
        if any(key in text for key in keys):
            return name
    return "other"


def build_markdown(scan: Scan, rows: list[Row], fs_rules: list[Rule],
                   unresolved: list[Rule], matched: int, missing: list[dict],
                   sha: str, byte_size: int, source_name: str) -> str:
    blocks = len(scan.blocks)
    total_rules = len(scan.rules)
    below = len(rows)
    bucket_counts = Counter(row.bucket for row in rows)
    class_counts = Counter(row.cls for row in rows)
    raise_rows = [row for row in rows if row.action == "RAISE"]
    handled_rows = [row for row in rows if row.handled]
    keep_rows = [row for row in rows if row.action == "KEEP"]
    pending_label = [row for row in raise_rows if row.cls == "label"]
    pending_body = [row for row in raise_rows if row.cls == "body"]
    calc_rows = [row for row in rows if row.size_kind == "calc-unit"]
    skipped_fs = [s for s in scan.skipped if s.has_font_size]
    shorthands = [row for row in rows if row.size_source == "font-shorthand"]
    duplicate_keys = Counter((r.block, r.selector, r.context) for r in scan.rules)

    lines: list[str] = []
    add = lines.append
    add("# BODY_FONT_AUDIT — 全站 <11px 字号规则分类审计")
    add("")
    add("> 本文件由 " + _code("tools/audit_body_fonts.py") + " 静态生成，数字全部来自对 "
        + _code(source_name) + " 的真实扫描；不是浏览器 computed style，也不修改任何源码。")
    add("")
    add("**基线**：commit " + _code(BASELINE_COMMIT) + "；**上一轮 W8-a 已处理**：commit "
        + _code(W8A_COMMIT) + "（" + str(W8A_EXPECTED) + " 处，见 §2）。")
    add("")
    add("**源文件**：" + _code(source_name) + "（{:,} bytes，sha256 ".format(byte_size)
        + _code(sha) + "）")
    add("")
    add("**快照**：本报告只对上方 sha256 的 starfield.html 成立；若并行提交在生成后改动了该文件，必须重跑 --write-md 刷新。")
    add("")
    add("**扫描范围**：仅 <style> 标签块内 CSS（{} 个 style 块，{} 条规则）；"
        "<script> 内容在提取前已被整体屏蔽，JS 花括号不会被当作 CSS。".format(blocks, total_rules))
    add("")

    add("## 1. 分档统计")
    add("")
    add("| 字号档 | 规则数 | label | body | 需要放大 (RAISE) | 已达标 (KEEP) | 其中 calc(var(--unit)) |")
    add("|---|---:|---:|---:|---:|---:|---:|")
    for name, _lo, _hi in BUCKETS:
        rows_b = [row for row in rows if row.bucket == name]
        add("| {} | {} | {} | {} | {} | {} | {} |".format(
            _code(name),
            bucket_counts.get(name, 0),
            sum(1 for row in rows_b if row.cls == "label"),
            sum(1 for row in rows_b if row.cls == "body"),
            sum(1 for row in rows_b if row.action == "RAISE"),
            sum(1 for row in rows_b if row.action == "KEEP"),
            sum(1 for row in rows_b if row.size_kind == "calc-unit"),
        ))
    add("| **合计** | **{}** | **{}** | **{}** | **{}** | **{}** | **{}** |".format(
        below, class_counts.get("label", 0), class_counts.get("body", 0),
        len(raise_rows), below - len(raise_rows), len(calc_rows)))
    add("")
    add("说明：" + _code("<11px") + " 之外另有 {} 条字号声明（≥11px，不在本次审计）；".format(
            max(0, len(fs_rules) - below - len(unresolved)))
        + " {} 条 ".format(len(shorthands)) + _code("font:")
        + " 简写被计入字号来源；" + _code('inline style="font-size:..."')
        + " 属性 {} 处按任务边界不计入。".format(scan.inline_font_size_attrs))
    add("")
    add("**分类口径**：选择器标识符命中 " + " / ".join(LABEL_KEYWORDS)
        + "（词干匹配，" + _code(".sf-card-specs") + "→spec）或 font-family 解析为 monospace（含本规则未声明家族、但同末端 class/id 规则声明 mono 的继承情形）→ "
        + _code("label") + "（目标 9.5px）；其余 → " + _code("body") + "（目标 11px）。"
        + "已达目标的行只保持、不回缩。")
    add("")

    add("## 2. 已处理的 {} 处（W8-a，commit ".format(W8A_EXPECTED) + _code(W8A_COMMIT) + "）")
    add("")
    if matched != W8A_EXPECTED or missing:
        add("> 警告：manifest 期望 {} 处，当前文件命中 {} 处，缺失 {} 处。".format(
            W8A_EXPECTED, matched, len(missing)))
        add("")
    add("这 {} 处均为标签类微排版，现值已是 9.5px；审计器逐条回验了「块序号 + 选择器 + "
        "媒体上下文 + 现值」，因此不会和原有 9.5px 规则混淆。".format(matched))
    overridden = [row for row in handled_rows if row.auto_cls]
    if overridden:
        add("")
        add("其中 " + str(len(overridden)) + " 处在纯静态分类下会落到 body（选择器没有标签关键词，且本规则未显式声明 mono），但 W8-a 补丁语义明确是标签档，这里固定归为 label：" + "、".join(_code(row.rule.selector) for row in overridden) + "。该规则的字族来自继承，属于静态分类盲区。")
    add("")
    add("| # | 面板（按选择器推断） | style 块:行 | 选择器 | 旧值 | 现值 | 分类 |")
    add("|---:|---|---|---|---:|---:|---|")
    for i, row in enumerate(sorted(handled_rows, key=lambda r: (r.rule.block, r.rule.line)), 1):
        add("| {} | {} | {}:{} | {} | {} | {} | {} |".format(
            i, infer_panel(row.rule.selector), row.rule.block, row.rule.line,
            _code(row.rule.selector), _md_cell(row.handled_from or "?"),
            "{:g}px".format(row.size_px), row.cls))
    add("")
    panel_counts = Counter(infer_panel(row.rule.selector) for row in handled_rows)
    add("按面板分布：" + "；".join("{} {}".format(k, v) for k, v in panel_counts.most_common()) + "。")
    add("")

    add("## 3. 仍待处理")
    add("")
    add("| 待处理类别 | 条数 | 说明 |")
    add("|---|---:|---|")
    add("| label 低于 9.5px | {} | 优先补到 9.5px（含 <7.5 的 {} 条） |".format(
        len(pending_label), bucket_counts.get("<7.5", 0)))
    add("| body 低于 11px | {} | 目标 11px；其中 9.5-10.9 区间 {} 条只差 1 步 |".format(
        len(pending_body), sum(1 for row in pending_body if row.bucket == "9.5-10.9")))
    add("| **合计待改** | **{}** | 另有 {} 条已 ≥ 目标值，保持不回缩 |".format(
        len(raise_rows), len(keep_rows)))
    add("")
    add("### 3.1 最紧急：<7.5px（{} 条）".format(bucket_counts.get("<7.5", 0)))
    add("")
    add("| style 块:行 | 选择器 | 当前 | 分类 | 目标 | 风险 |")
    add("|---|---|---:|---|---:|---|")
    for row in [r for r in rows if r.bucket == "<7.5"]:
        add("| {}:{} | {} | {:g}px | {} | {} | {} |".format(
            row.rule.block, row.rule.line, _code(row.rule.selector),
            row.size_px, row.cls, _target_label(row.size_kind, row.target_px), row.risk_level or "-"))
    add("")

    add("### 3.2 建议批次")
    add("")
    add("1. **先做低风险 body（无 nowrap / 无固定宽高）**：{} 条；可从 §4 的风险列为 - 的行挑。".format(
        sum(1 for row in pending_body if row.risk_level == "")))
    add("2. **再做 label 补齐 9.5px**：{} 条；风险清单 §5 里的 nowrap/按钮行需要先量宽度。".format(
        len(pending_label)))
    add("3. **最后处理 calc(var(--unit)) 响应式档**：{} 条；--unit 在 1/1.5/2 间切换，"
        "同一规则在大屏会被放大 2 倍，不能按固定 px 直接改。".format(len(calc_rows)))
    add("")

    add("## 4. 完整逐条清单（共 {} 条，按分档）".format(below))
    add("")
    add("动作：RAISE=需要放大；KEEP=已达目标不回缩。风险为静态布局启发式，见 §5。")
    add("")
    for name, _lo, _hi in BUCKETS:
        bucket_rows = [row for row in rows if row.bucket == name]
        add("### 分档 " + _code(name) + "（{} 条）".format(len(bucket_rows)))
        add("")
        add("| # | style 块:行 | 选择器 | @media / @supports | 当前 | font-family | letter-spacing | 来源 | 分类（依据） | 目标 | 动作 | 状态 | 风险 |")
        add("|---:|---|---|---|---:|---|---|---|---|---:|---|---|---|")
        for i, row in enumerate(bucket_rows, 1):
            current = "{:g}px".format(row.size_px)
            if row.size_kind == "calc-unit":
                current = "calc({:g}px*unit)".format(row.size_px)
            target = _target_label(row.size_kind, row.target_px)
            status = "W8-a 已处理" if row.handled else ("待改" if row.action == "RAISE" else "已达标")
            add("| {} | {}:{} | {} | {} | {} | {} | {} | {} | {}（{}） | {} | {} | {} | {} |".format(
                i, row.rule.block, row.rule.line, _code(row.rule.selector),
                _context_text(row.rule.context), current, _md_cell(row.font_family or "-"),
                _md_cell(row.letter_spacing or "-"), row.size_source, row.cls, row.basis,
                target, row.action, status, row.risk_level or "-"))
        add("")

    risk_high = [row for row in rows if row.risk_level == "HIGH"]
    risk_med = [row for row in rows if row.risk_level == "MED"]
    add("## 5. 风险清单：放大后极可能撑破布局的规则")
    add("")
    add("静态启发式（不做浏览器测量）：line-height 小于目标字号、规则内固定 width、nowrap 且宽度增幅大、"
        "按钮 + nowrap、max-width/ellipsis 截断、固定高度、大字距。共 HIGH {} 条、MED {} 条。".format(
            len(risk_high), len(risk_med)))
    add("")
    add("### 5.1 HIGH（先量容器再改）")
    add("")
    add("| style 块:行 | 选择器 | 当前 → 目标 | 放大 | 原因 |")
    add("|---|---|---|---:|---|")
    for row in sorted(risk_high, key=lambda r: (-r.growth_pct, r.rule.block, r.rule.line)):
        add("| {}:{} | {} | {:g}px → {} | +{:.0f}% | {} |".format(
            row.rule.block, row.rule.line, _code(row.rule.selector), row.size_px,
            _target_label(row.size_kind, row.target_px), row.growth_pct,
            "；".join(row.risk_flags)))
    add("")
    add("### 5.2 MED（改完必须截图核对）")
    add("")
    add("| style 块:行 | 选择器 | 当前 → 目标 | 放大 | 原因 |")
    add("|---|---|---|---:|---|")
    for row in sorted(risk_med, key=lambda r: (-r.growth_pct, r.rule.block, r.rule.line)):
        add("| {}:{} | {} | {:g}px → {} | +{:.0f}% | {} |".format(
            row.rule.block, row.rule.line, _code(row.rule.selector), row.size_px,
            _target_label(row.size_kind, row.target_px), row.growth_pct,
            "；".join(row.risk_flags)))
    add("")

    add("## 6. 方法与限制")
    add("")
    add("- **只解析 style 块**：<style> {} 个；<script> 块 {} 个在提取前整体屏蔽，"
        "JS 花括号/模板字符串不可能进入 CSS 规则。".format(blocks, scan.script_count))
    add("- **font-size 与 font 简写**：{} 条 <11px 来自 font: 简写；其余来自 font-size。".format(
        len(shorthands)))
    add("- **@keyframes 跳过**：{} 个 at-rule 块被跳过，其中含 font-size 的 {} 个，"
        "因为动画帧不是选择器、也不是静态字号。".format(len(scan.skipped), len(skipped_fs)))
    add("- **嵌套 @media/@supports**：{} 条规则带媒体/支持上下文；清单里已保留完整祖先链。".format(
        sum(1 for row in scan.rules if row.context)))
    add("- **calc(var(--unit))**：{} 条；分档按 --unit:1 的基准值计入，"
        "但大屏 --unit:2 时实际渲染翻倍，改动前要同时验 1 和 2。".format(len(calc_rows)))
    add("- **级联/覆盖**：按“规则实例”统计，同名选择器出现 {} 组重复；"
        "某条被后者覆盖时，改前需确认最终生效声明。".format(
            sum(1 for n in duplicate_keys.values() if n > 1)))
    add("- **继承字体族**：本规则未声明 font-family/font 时，若同一末端 class/id 的规则声明 mono，则按继承 mono 归为 label；显式 font-family:inherit 不追（父级未知）。")
    add("- **未覆盖范围**：inline style=\"font-size:...\" {} 处、脚本动态写入的 CSS、"
        "浏览器默认字号、font-size 的 %/em/var() 值（{} 条 unresolved）不在清单内。".format(
            scan.inline_font_size_attrs, len(unresolved)))
    add("- **风险等级**是静态推断，不等于实测溢出；HIGH/MED 行改动后必须截图比对 14 个状态。")
    add("")
    add("_生成命令：D:\\software\\miniconda\\python.exe tools/audit_body_fonts.py --write-md_")
    add("")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def _summarise(scan: Scan, rows: list[Row], fs_rules: list[Rule], unresolved: list[Rule],
               matched: int, missing: list[dict], sha: str, byte_size: int) -> None:
    buckets = Counter(row.bucket for row in rows)
    classes = Counter(row.cls for row in rows)
    print("[scan] file bytes={:,} sha256={}".format(byte_size, sha[:16]))
    print("[scan] style blocks={} css rules={} rules-with-font-size={} below-11px={}".format(
        len(scan.blocks), len(scan.rules), len(fs_rules), len(rows)))
    print("[scan] buckets: " + " ".join("{}={}".format(name, buckets.get(name, 0))
                                       for name, _lo, _hi in BUCKETS))
    print("[scan] classes: label={} body={} | raise={} keep={}".format(
        classes.get("label", 0), classes.get("body", 0),
        sum(1 for row in rows if row.action == "RAISE"),
        sum(1 for row in rows if row.action == "KEEP")))
    print("[scan] calc(--unit) rows={} font-shorthand rows={} unresolved={} skipped-at-rules={}".format(
        sum(1 for row in rows if row.size_kind == "calc-unit"),
        sum(1 for row in rows if row.size_source == "font-shorthand"),
        len(unresolved), len(scan.skipped)))
    print("[W8-a] handled matched={}/{} missing={}".format(matched, W8A_EXPECTED, len(missing)))
    if missing:
        for entry in missing[:5]:
            print("  missing block={} selector={}".format(entry.get("block"), entry.get("selector")))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Audit every sub-11px font-size rule in <style> blocks.")
    parser.add_argument("--file", default=str(DEFAULT_HTML), help="HTML file to scan")
    parser.add_argument("--self-test", action="store_true", help="run parser/classifier self-test and exit")
    parser.add_argument("--write-md", action="store_true", help="write the Markdown report")
    parser.add_argument("--md", default=str(DEFAULT_MD), help="Markdown output path")
    parser.add_argument("--json", action="store_true", help="print machine-readable rows")
    args = parser.parse_args(argv)

    if args.self_test:
        return run_self_test()

    path = Path(args.file)
    if not path.is_file():
        print("ERROR file not found: {}".format(path), file=sys.stderr)
        return 2
    raw = path.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    html = raw.decode("utf-8", errors="replace").lstrip("\ufeff")
    scan = scan_html(html)
    rows, fs_rules, unresolved = build_rows(scan)
    matched, missing = mark_handled(rows)
    _summarise(scan, rows, fs_rules, unresolved, matched, missing, sha, len(raw))

    if args.json:
        payload = {
            "file": str(path),
            "bytes": len(raw),
            "sha256": sha,
            "style_blocks": len(scan.blocks),
            "rules": len(scan.rules),
            "below_11": len(rows),
            "handled_matched": matched,
            "handled_missing": missing,
            "rows": [
                {
                    "block": row.rule.block,
                    "line": row.rule.line,
                    "selector": row.rule.selector,
                    "context": list(row.rule.context),
                    "font_size": row.size_px,
                    "kind": row.size_kind,
                    "source": row.size_source,
                    "font_family": row.font_family,
                    "letter_spacing": row.letter_spacing,
                    "bucket": row.bucket,
                    "class": row.cls,
                    "basis": row.basis,
                    "target": row.target_px,
                    "action": row.action,
                    "risk": row.risk_level,
                    "risk_flags": row.risk_flags,
                    "handled": row.handled,
                }
                for row in rows
            ],
        }
        print(json.dumps(payload, ensure_ascii=True, indent=2))

    if args.write_md:
        md = build_markdown(scan, rows, fs_rules, unresolved, matched, missing,
                            sha, len(raw), path.name)
        out = Path(args.md)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(md, encoding="utf-8", newline="\n")
        print("[md] wrote {} ({:,} bytes)".format(out, len(md.encode('utf-8'))))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
