#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Static, engine-free project validator for the Starfield Godot 4 port (W8).

ENV-LIMITED: this workstation has no Godot executable (nothing named godot /
godot4 on PATH, no engine binary inside the checkout and no godot-bin wrapper
that can run here), so NO line of this tool proves that the project imports,
parses, compiles a shader or renders a frame. It verifies only the part of the
Godot 4 project contract that can be proved from text alone:

  1. ext_resource       every "res://..." target of an [ext_resource] section in
                        every .tscn / .tres exists on disk (0 dangling resources)
  2. shader_coverage    every .gdshader on disk is referenced by at least one
                        .tscn / .tres / .gd file. This is the regression guard for
                        celestial_planet.gdshader, which once had zero references
                        and therefore never reached the shader frontend in CI.
  3. shader_parameters  every set_shader_parameter("name", ...) call in GDScript
                        and every shader_parameter/<name> key of a scene
                        ShaderMaterial names a uniform declared by the .gdshader
                        referenced from the same file (0 dangling names). The
                        target shader is resolved from the res://*.gdshader string
                        literals inside that same script; a script that calls
                        set_shader_parameter without any such reference is
                        reported because the name cannot be verified.
  4. gdscript_shape     every .gd file is balanced ((), [], {}, string literals),
                        indented with TABs only (Godot 4 style) and every func
                        header ends with ':' on its logical line (multi-line
                        signatures are joined before the check).
  5. res_paths          every literal load("res://...") / preload("res://...") /
                        ResourceLoader.load("res://...") argument and every
                        res:// value of project.godot exists on disk. res://
                        literals that are NOT literal load() arguments (probe and
                        fallback candidate lists, for example the vendored
                        res://data/anomaly-chains.json in anomaly_chain.gd) are
                        reported as notes only, because such files are optional by
                        design and static analysis cannot prove which one wins.

Every check is calibrated by "--self-test": synthetic scratch projects are built
in a temporary directory, each check is given a deliberately broken sample and
must report FAIL, and one clean project must pass all five checks (otherwise a
tool that fails everything would look calibrated).

Usage:
  python godot/tools/verify_godot_project.py
  python godot/tools/verify_godot_project.py --self-test
  python godot/tools/verify_godot_project.py --check --self-test
  python godot/tools/verify_godot_project.py --root D:/path/to/godot

Exit code 0 means PASS, 1 means FAIL. Only English is printed.
"""

from __future__ import annotations

import argparse
import re
import sys
import tempfile
from pathlib import Path

# ---------------------------------------------------------------------------
# Check registry
# ---------------------------------------------------------------------------

CHECK_KEYS = (
    "ext_resource",
    "shader_coverage",
    "shader_parameters",
    "gdscript_shape",
    "res_paths",
)

CHECK_TITLES = {
    "ext_resource": "ext_resource targets exist (scenes and resources)",
    "shader_coverage": "every .gdshader is referenced by a scene or script",
    "shader_parameters": "shader parameter names match .gdshader uniforms",
    "gdscript_shape": "GDScript shape (bracket/quote balance, TAB indent, func headers)",
    "res_paths": "res:// resource paths exist",
}

ALL_PASS = {key: "PASS" for key in CHECK_KEYS}

SKIP_DIR_NAMES = frozenset({".godot", ".git", "__pycache__", "builds", "node_modules"})

RES_PREFIX = "res://"

ENV_LIMITED_LINES = (
    "ENV-LIMITED: this host has no Godot executable, so nothing below proves that the project",
    "             imports, parses, compiles a shader or renders a frame. Only the static text",
    "             contract is verified. Prove the rest on a Godot 4.3 host:",
    "               godot --headless --path godot --quit                                 (resource import + main-scene parse)",
    "               godot --headless --path godot -s res://tests/test_shaders_compile.gd  (headless shader compile gate)",
    "               godot --headless --path godot -s res://tests/test_engine_headless.gd  (headless scene/physics test)",
)

CHECK_LIST = (
    "ext_resource",
    "shader_coverage",
    "shader_parameters",
    "gdscript_shape",
    "res_paths",
)

# ---------------------------------------------------------------------------
# Regular expressions
# ---------------------------------------------------------------------------

SECTION_HEADER_RE = re.compile(r"^\[([A-Za-z_]+)\b(.*)\]\s*$")
ATTRIBUTE_RE = re.compile(r'([A-Za-z_][A-Za-z0-9_./]*)\s*=\s*"([^"]*)"')
SHADER_REF_RE = re.compile(r"^res://[^\s'\"]+\.gdshader$")
SHADER_PARAM_CALL_RE = re.compile(r"""set_shader_parameter\s*\(\s*(["'])(.+?)\1""")
SHADER_PARAM_DYNAMIC_RE = re.compile(r"""set_shader_parameter\s*\(\s*[^"'\s)]""")
SHADERMATERIAL_SHADER_RE = re.compile(r'^\s*shader\s*=\s*ExtResource\(\s*"([^"]+)"\s*\)')
SHADER_PARAMETER_KEY_RE = re.compile(r"^\s*shader_parameter/([A-Za-z0-9_]+)\s*=")
UNIFORM_DECL_RE = re.compile(
    r"^[ \t]*uniform[ \t]+(?P<type>[A-Za-z_]\w*)[ \t]+(?P<name>[A-Za-z_]\w*)"
    r"[ \t]*(?:\[[^\]]*\])?[ \t]*(?::[ \t]*(?P<hint>[^;=]+?))?[ \t]*(?:=[^;]*?)?[ \t]*;",
    re.M,
)
FUNC_HEADER_RE = re.compile(r"^(?:static[ \t]+)?func[ \t]")
LOAD_ARGUMENT_TAIL_RE = re.compile(
    r"(?:preload|(?<![\w.])load|ResourceLoader\s*\.\s*load)\s*\(\s*$",
    re.S,
)
SETTING_RES_PATH_RE = re.compile(r"""res://[^\s"']+""")

OPENERS = {"(": ")", "[": "]", "{": "}"}
CLOSERS = {")": "(", "]": "[", "}": "{"}


# ---------------------------------------------------------------------------
# Issues and per-check results
# ---------------------------------------------------------------------------

class Issue(object):
    __slots__ = ("level", "where", "line", "message")

    def __init__(self, level, where, line, message):
        self.level = level
        self.where = where
        self.line = line
        self.message = message

    def __str__(self):
        return "%s: %s:%d: %s" % (self.level, self.where, self.line, self.message)


class CheckResult(object):
    def __init__(self, key):
        self.key = key
        self.title = CHECK_TITLES[key]
        self.errors = []
        self.notes = []
        self.rows = []
        self.checked = 0
        self.ok = 0
        self.summary = ""

    @property
    def passed(self):
        return not self.errors


def line_of(text, offset):
    return text.count("\n", 0, offset) + 1


# ---------------------------------------------------------------------------
# GDScript scanner
#
# One pass produces three aligned products, all the same length as the input so
# offsets and line numbers stay valid:
#   no_comments : comments blanked, string literals kept verbatim (incl. quotes)
#   code_only   : comments and string literals blanked (for bracket/indent checks)
#   literals    : (line, value, start_offset) for every string literal
# Newlines are preserved in every product. An unterminated literal is reported
# and the rest of the file is blanked.
# ---------------------------------------------------------------------------

def scan_gdscript(text):
    no_comment_chars = []
    code_chars = []
    literals = []
    issues = []
    index = 0
    length = len(text)
    line = 1

    def emit(char, mode):
        nonlocal line
        if char == "\n":
            line += 1
            no_comment_chars.append("\n")
            code_chars.append("\n")
            return
        if mode == "code":
            no_comment_chars.append(char)
            code_chars.append(char)
        elif mode == "string":
            no_comment_chars.append(char)
            code_chars.append(" ")
        else:
            no_comment_chars.append(" ")
            code_chars.append(" ")

    while index < length:
        char = text[index]
        if char == "#":
            while index < length and text[index] != "\n":
                emit(text[index], "blank")
                index += 1
            continue
        if char == '"' or char == "'":
            triple = text.startswith(char * 3, index)
            delimiter = char * 3 if triple else char
            start_line = line
            start_offset = index
            cursor = index + len(delimiter)
            body = []
            closed = False
            while cursor < length:
                if triple:
                    if text.startswith(delimiter, cursor):
                        cursor += len(delimiter)
                        closed = True
                        break
                    body.append(text[cursor])
                    cursor += 1
                    continue
                if text[cursor] == "\\" and cursor + 1 < length:
                    body.append(text[cursor])
                    body.append(text[cursor + 1])
                    cursor += 2
                    continue
                if text[cursor] == char:
                    cursor += 1
                    closed = True
                    break
                body.append(text[cursor])
                cursor += 1
            if not closed:
                issues.append((start_line, "unterminated %s string literal"
                               % ("triple-quoted" if triple else "quoted")))
            for raw in delimiter:
                emit(raw, "string")
            for raw in body:
                emit(raw, "string")
            if closed:
                for raw in delimiter:
                    emit(raw, "string")
            literals.append((start_line, "".join(body), start_offset))
            index = cursor
            continue
        emit(char, "code")
        index += 1
    return {
        "no_comments": "".join(no_comment_chars),
        "code_only": "".join(code_chars),
        "literals": literals,
        "issues": issues,
    }


# ---------------------------------------------------------------------------
# Shader helpers
# ---------------------------------------------------------------------------

def strip_shader_comments(text):
    """Blank out // and /* */ comments, keeping newlines and offsets."""
    output = []
    index = 0
    length = len(text)
    while index < length:
        char = text[index]
        following = text[index + 1] if index + 1 < length else ""
        if char == "/" and following == "/":
            while index < length and text[index] != "\n":
                output.append(" ")
                index += 1
            continue
        if char == "/" and following == "*":
            output.append("  ")
            index += 2
            while index < length and not (text[index] == "*" and index + 1 < length
                                          and text[index + 1] == "/"):
                output.append("\n" if text[index] == "\n" else " ")
                index += 1
            if index < length:
                output.append("  ")
                index += 2
            continue
        output.append(char)
        index += 1
    return "".join(output)


# ---------------------------------------------------------------------------
# Resource (.tscn / .tres) section parser
# ---------------------------------------------------------------------------

def parse_sections(text):
    """Return the [section] blocks of a .tscn / .tres as dicts."""
    sections = []
    current = None
    for number, line in enumerate(text.split("\n"), 1):
        header = SECTION_HEADER_RE.match(line)
        if header:
            if current is not None:
                sections.append(current)
            current = {
                "kind": header.group(1),
                "attrs": dict(ATTRIBUTE_RE.findall(header.group(2))),
                "line": number,
                "body": [],
            }
            continue
        if current is not None:
            current["body"].append((number, line))
    if current is not None:
        sections.append(current)
    return sections


# ---------------------------------------------------------------------------
# Project snapshot
# ---------------------------------------------------------------------------

class Project(object):
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.scenes = []
        self.resources = []
        self.scripts = []
        self.shaders = []
        self.project_file = self.root / "project.godot"
        self._scan_cache = {}
        self._uniform_cache = {}
        self._collect_files()

    def _collect_files(self):
        for path in sorted(self.root.rglob("*")):
            if not path.is_file():
                continue
            try:
                parts = path.relative_to(self.root).parts
            except ValueError:
                continue
            if any(part in SKIP_DIR_NAMES for part in parts):
                continue
            suffix = path.suffix.lower()
            if suffix == ".tscn":
                self.scenes.append(path)
            elif suffix == ".tres":
                self.resources.append(path)
            elif suffix == ".gd":
                self.scripts.append(path)
            elif suffix == ".gdshader":
                self.shaders.append(path)

    def rel(self, path):
        try:
            return path.resolve().relative_to(self.root).as_posix()
        except ValueError:
            return str(path)

    def read(self, path):
        text = Path(path).read_text(encoding="utf-8", errors="replace")
        if text.startswith("\ufeff"):
            text = text[1:]
        return text

    def resolve(self, res_path):
        if not res_path.startswith(RES_PREFIX):
            return None
        return self.root / res_path[len(RES_PREFIX):]

    def scan(self, path):
        key = str(path)
        if key not in self._scan_cache:
            self._scan_cache[key] = scan_gdscript(self.read(path))
        return self._scan_cache[key]

    def uniforms(self, shader_path):
        key = str(shader_path)
        if key not in self._uniform_cache:
            names = set()
            try:
                text = strip_shader_comments(self.read(shader_path))
            except OSError:
                text = ""
            for match in UNIFORM_DECL_RE.finditer(text):
                names.add(match.group("name"))
            self._uniform_cache[key] = names
        return self._uniform_cache[key]


def _shorten(items, limit=6):
    ordered = sorted(items)
    if len(ordered) <= limit:
        return ", ".join(ordered)
    return ", ".join(ordered[:limit]) + ", ... (%d total)" % len(ordered)


def _join_references(references, limit=4):
    if len(references) <= limit:
        return ", ".join(references)
    return ", ".join(references[:limit]) + ", ... (%d sites)" % len(references)


# ---------------------------------------------------------------------------
# Check 1: ext_resource targets exist
# ---------------------------------------------------------------------------

def check_ext_resource_targets(project):
    result = CheckResult("ext_resource")
    for path in project.scenes + project.resources:
        text = project.read(path)
        for section in parse_sections(text):
            if section["kind"] != "ext_resource":
                continue
            result.checked += 1
            rel = project.rel(path)
            typed = section["attrs"].get("type", "?")
            res_path = section["attrs"].get("path")
            if not res_path:
                result.notes.append(Issue(
                    "NOTE", rel, section["line"],
                    "uid-only ext_resource (no path=\"res://...\"); existence cannot be checked"))
                continue
            target = project.resolve(res_path)
            if target is None:
                result.errors.append(Issue(
                    "ERROR", rel, section["line"],
                    "ext_resource path '%s' is not a res:// path" % res_path))
                result.rows.append("[FAIL] %s:%d (%s) %s -> not a res:// path"
                                   % (rel, section["line"], typed, res_path))
                continue
            if not target.is_file():
                result.errors.append(Issue(
                    "ERROR", rel, section["line"],
                    "ext_resource path '%s' does not exist (dangling resource)" % res_path))
                result.rows.append("[FAIL] %s:%d (%s) %s -> MISSING"
                                   % (rel, section["line"], typed, res_path))
                continue
            result.ok += 1
            result.rows.append("[OK]   %s:%d (%s) %s"
                               % (rel, section["line"], typed, res_path))
    if result.checked == 0:
        result.errors.append(Issue(
            "ERROR", "project", 1,
            "no [ext_resource] section found in any .tscn/.tres file under the project root"))
    result.summary = "%d dangling / %d checked" % (len(result.errors), result.checked)
    return result


# ---------------------------------------------------------------------------
# Check 2: every .gdshader is referenced
# ---------------------------------------------------------------------------

def check_shader_coverage(project):
    result = CheckResult("shader_coverage")
    references = {}
    for path in project.scenes + project.resources:
        text = project.read(path)
        for section in parse_sections(text):
            if section["kind"] != "ext_resource":
                continue
            res_path = section["attrs"].get("path") or ""
            if not res_path.endswith(".gdshader"):
                continue
            target = project.resolve(res_path)
            if target is None:
                continue
            references.setdefault(str(target), []).append(
                (project.rel(path), section["line"]))
    for path in project.scripts:
        scan = project.scan(path)
        for line, value, _offset in scan["literals"]:
            if not SHADER_REF_RE.match(value):
                continue
            target = project.resolve(value)
            if target is None:
                continue
            references.setdefault(str(target), []).append((project.rel(path), line))

    on_disk = {str(shader.resolve()): shader for shader in project.shaders}
    if not on_disk:
        result.errors.append(Issue(
            "ERROR", "project", 1, "no .gdshader file found under the project root"))
    covered = 0
    for key in sorted(on_disk):
        shader = on_disk[key]
        rel = project.rel(shader)
        sites = references.get(key) or []
        result.checked += 1
        if sites:
            covered += 1
            result.ok += 1
            labels = ["%s:%d" % site for site in sites]
            result.rows.append("[OK]      res://%s <- %s"
                               % (rel, _join_references(labels)))
        else:
            result.errors.append(Issue(
                "ERROR", rel, 1,
                "shader 'res://%s' is never referenced by any .tscn/.tres/.gd file "
                "(zero-reference drift: the shader frontend can never compile it)" % rel))
            result.rows.append("[MISSING] res://%s -> zero references" % rel)
    for key in sorted(references):
        if key in on_disk:
            continue
        for where, line in references[key]:
            result.errors.append(Issue(
                "ERROR", where, line,
                "references shader '%s' but that .gdshader does not exist"
                % project.rel(Path(key))))
    result.summary = "%d/%d shader(s) referenced, %d dangling reference(s)" % (
        covered, len(on_disk), len(result.errors))
    return result


# ---------------------------------------------------------------------------
# Check 3: shader parameter names match uniforms
# ---------------------------------------------------------------------------

def check_shader_parameters(project):
    result = CheckResult("shader_parameters")
    call_count = 0
    scene_key_count = 0

    for path in project.scripts:
        rel = project.rel(path)
        scan = project.scan(path)
        candidates = []
        for _line, value, _offset in scan["literals"]:
            if SHADER_REF_RE.match(value) and value not in candidates:
                candidates.append(value)
        uniform_sets = {}
        for res_path in candidates:
            target = project.resolve(res_path)
            if target is not None and target.is_file():
                uniform_sets[res_path] = project.uniforms(target)
        accepted = set()
        for names in uniform_sets.values():
            accepted |= names

        for match in SHADER_PARAM_CALL_RE.finditer(scan["no_comments"]):
            name = match.group(2)
            line = line_of(scan["no_comments"], match.start())
            call_count += 1
            result.checked += 1
            if not candidates:
                result.errors.append(Issue(
                    "ERROR", rel, line,
                    "set_shader_parameter('%s') cannot be resolved: the script holds no "
                    "res://*.gdshader reference, so the parameter name cannot be verified" % name))
                result.rows.append("[FAIL] %s:%d set_shader_parameter(\"%s\") -> no shader reference"
                                   % (rel, line, name))
                continue
            if not uniform_sets:
                result.errors.append(Issue(
                    "ERROR", rel, line,
                    "set_shader_parameter('%s'): referenced shader file(s) %s do not exist"
                    % (name, ", ".join(candidates))))
                result.rows.append("[FAIL] %s:%d set_shader_parameter(\"%s\") -> shader file missing"
                                   % (rel, line, name))
                continue
            if name not in accepted:
                result.errors.append(Issue(
                    "ERROR", rel, line,
                    "set_shader_parameter('%s') has no matching uniform in %s "
                    "(shader declares: %s)"
                    % (name, ", ".join(sorted(uniform_sets)), _shorten(accepted))))
                result.rows.append("[FAIL] %s:%d set_shader_parameter(\"%s\") -> %s"
                                   % (rel, line, name, ", ".join(sorted(uniform_sets))))
                continue
            result.ok += 1
            result.rows.append("[OK]   %s:%d set_shader_parameter(\"%s\") -> %s"
                               % (rel, line, name, ", ".join(sorted(uniform_sets))))

        for match in SHADER_PARAM_DYNAMIC_RE.finditer(scan["no_comments"]):
            line = line_of(scan["no_comments"], match.start())
            result.notes.append(Issue(
                "NOTE", rel, line,
                "set_shader_parameter() with a non-literal name is not statically verifiable"))

    for path in project.scenes + project.resources:
        text = project.read(path)
        sections = parse_sections(text)
        ids = {}
        for section in sections:
            if section["kind"] != "ext_resource":
                continue
            identifier = section["attrs"].get("id")
            if identifier:
                ids[identifier] = section["attrs"].get("path") or ""
        rel = project.rel(path)
        for section in sections:
            if section["kind"] != "sub_resource":
                continue
            if section["attrs"].get("type") != "ShaderMaterial":
                continue
            shader_res = None
            params = []
            for number, line in section["body"]:
                match = SHADERMATERIAL_SHADER_RE.match(line)
                if match:
                    shader_res = ids.get(match.group(1))
                    continue
                match = SHADER_PARAMETER_KEY_RE.match(line)
                if match:
                    params.append((number, match.group(1)))
            if not params:
                continue
            label = section["attrs"].get("id", "?")
            if not shader_res:
                result.errors.append(Issue(
                    "ERROR", rel, section["line"],
                    "ShaderMaterial '%s' sets shader_parameter/* but has no "
                    "shader = ExtResource(...) to verify them against" % label))
                continue
            target = project.resolve(shader_res)
            if target is None or not target.is_file():
                result.errors.append(Issue(
                    "ERROR", rel, section["line"],
                    "ShaderMaterial '%s' points at shader '%s' which does not exist"
                    % (label, shader_res)))
                continue
            uniforms = project.uniforms(target)
            for number, name in params:
                scene_key_count += 1
                result.checked += 1
                if name not in uniforms:
                    result.errors.append(Issue(
                        "ERROR", rel, number,
                        "shader_parameter/%s has no matching uniform in %s "
                        "(shader declares: %s)" % (name, shader_res, _shorten(uniforms))))
                    result.rows.append("[FAIL] %s:%d shader_parameter/%s -> %s"
                                       % (rel, number, name, shader_res))
                    continue
                result.ok += 1
                result.rows.append("[OK]   %s:%d shader_parameter/%s -> %s"
                                   % (rel, number, name, shader_res))

    result.summary = "%d dangling / %d checked (%d GDScript call(s), %d scene key(s))" % (
        len(result.errors), result.checked, call_count, scene_key_count)
    return result


# ---------------------------------------------------------------------------
# Check 4: GDScript shape
# ---------------------------------------------------------------------------

def check_balance(code_only):
    issues = []
    stack = []
    line = 1
    for char in code_only:
        if char == "\n":
            line += 1
        elif char in OPENERS:
            stack.append((char, line))
        elif char in CLOSERS:
            if not stack:
                issues.append((line, "unbalanced '%s': no matching opener" % char))
                return issues
            opener, opener_line = stack.pop()
            if opener != CLOSERS[char]:
                issues.append((line, "unbalanced bracket: '%s' opened on line %d is closed by '%s'"
                               % (opener, opener_line, char)))
                return issues
    if stack:
        opener, opener_line = stack[-1]
        issues.append((opener_line, "unbalanced '%s' opened here is never closed" % opener))
    return issues


def check_indentation(raw_text, code_only):
    issues = []
    raw_lines = raw_text.split("\n")
    code_lines = code_only.split("\n")
    for index in range(min(len(raw_lines), len(code_lines))):
        if not code_lines[index].strip():
            continue
        raw = raw_lines[index]
        prefix = raw[:len(raw) - len(raw.lstrip())]
        if " " in prefix:
            issues.append((index + 1,
                           "GDScript indentation must use TABs only (Godot 4), found %d space(s)"
                           % prefix.count(" ")))
    return issues


def _paren_depth(text):
    return text.count("(") - text.count(")")


def check_func_headers(code_only):
    issues = []
    lines = code_only.split("\n")
    index = 0
    while index < len(lines):
        stripped = lines[index].strip()
        if FUNC_HEADER_RE.match(stripped):
            header = stripped
            cursor = index
            while _paren_depth(header) > 0 and cursor + 1 < len(lines):
                cursor += 1
                header = header + " " + lines[cursor].strip()
            if not header.rstrip().endswith(":"):
                issues.append((index + 1,
                               "func header must end with ':' (got '%s')" % header.strip()[:80]))
        index += 1
    return issues


def check_gdscript_shape(project):
    result = CheckResult("gdscript_shape")
    if not project.scripts:
        result.errors.append(Issue(
            "ERROR", "project", 1, "no .gd file found under the project root"))
    clean = 0
    for path in project.scripts:
        rel = project.rel(path)
        text = project.read(path)
        scan = scan_gdscript(text)
        before = len(result.errors)
        for line, message in scan["issues"]:
            result.errors.append(Issue("ERROR", rel, line, message))
        for line, message in check_balance(scan["code_only"]):
            result.errors.append(Issue("ERROR", rel, line, message))
        for line, message in check_indentation(text, scan["code_only"]):
            result.errors.append(Issue("ERROR", rel, line, message))
        for line, message in check_func_headers(scan["code_only"]):
            result.errors.append(Issue("ERROR", rel, line, message))
        result.checked += 1
        func_count = len(re.findall(r"(?m)^[ \t]*(?:static[ \t]+)?func[ \t]", scan["code_only"]))
        if len(result.errors) == before:
            clean += 1
            result.ok += 1
            result.rows.append("[OK]   %s (%d line(s), %d func header(s))"
                               % (rel, len(text.split("\n")), func_count))
        else:
            result.rows.append("[FAIL] %s" % rel)
    result.summary = "%d/%d script(s) clean" % (clean, result.checked)
    return result


# ---------------------------------------------------------------------------
# Check 5: res:// paths exist
# ---------------------------------------------------------------------------

def _is_literal_load_argument(no_comments, offset):
    window = no_comments[max(0, offset - 160):offset]
    return LOAD_ARGUMENT_TAIL_RE.search(window) is not None


def check_resource_paths(project):
    result = CheckResult("res_paths")
    load_count = 0
    probe_count = 0
    for path in project.scripts:
        rel = project.rel(path)
        scan = project.scan(path)
        for line, value, offset in scan["literals"]:
            if not value.startswith(RES_PREFIX):
                continue
            target = project.resolve(value)
            if _is_literal_load_argument(scan["no_comments"], offset):
                load_count += 1
                result.checked += 1
                if target is None or not target.exists():
                    result.errors.append(Issue(
                        "ERROR", rel, line,
                        "load()/preload() target '%s' does not exist" % value))
                    result.rows.append("[FAIL] %s:%d load target %s -> MISSING"
                                       % (rel, line, value))
                    continue
                result.ok += 1
                result.rows.append("[OK]   %s:%d load target %s" % (rel, line, value))
                continue
            probe_count += 1
            if target is not None and not target.exists():
                result.notes.append(Issue(
                    "NOTE", rel, line,
                    "res:// literal '%s' is not a literal load()/preload() argument "
                    "(probe/fallback candidate); a missing file is NOT counted as a failure"
                    % value))

    setting_count = 0
    if project.project_file.is_file():
        text = project.read(project.project_file)
        for number, line in enumerate(text.split("\n"), 1):
            if line.lstrip().startswith(";"):
                continue
            for match in SETTING_RES_PATH_RE.finditer(line):
                value = match.group(0).rstrip("\\")
                setting_count += 1
                result.checked += 1
                target = project.resolve(value)
                if target is None or not target.exists():
                    result.errors.append(Issue(
                        "ERROR", "project.godot", number,
                        "project setting value '%s' does not exist" % value))
                    result.rows.append("[FAIL] project.godot:%d %s -> MISSING" % (number, value))
                    continue
                result.ok += 1
                result.rows.append("[OK]   project.godot:%d %s" % (number, value))
    else:
        result.errors.append(Issue(
            "ERROR", "project", 1,
            "project.godot not found at '%s'" % project.root))
    result.summary = "%d dangling / %d checked (%d load()/preload() target(s), %d project setting(s), %d unenforced literal(s))" % (
        len(result.errors), result.checked, load_count, setting_count, probe_count)
    return result


CHECKERS = (
    check_ext_resource_targets,
    check_shader_coverage,
    check_shader_parameters,
    check_gdscript_shape,
    check_resource_paths,
)


def audit_project(root):
    project = Project(root)
    return project, [checker(project) for checker in CHECKERS]


# ---------------------------------------------------------------------------
# Reporting
# ---------------------------------------------------------------------------

ROMAN = {"ext_resource": "1/5", "shader_coverage": "2/5", "shader_parameters": "3/5",
         "gdscript_shape": "4/5", "res_paths": "5/5"}

MAX_ROWS = 60


def print_result(result):
    status = "FAIL" if result.errors else "PASS"
    print("\n[CHECK %s] %s" % (ROMAN[result.key], result.title))
    print("    result: %s (%s)" % (status, result.summary))
    for row in result.rows[:MAX_ROWS]:
        print("    " + row)
    if len(result.rows) > MAX_ROWS:
        print("    ... %d more row(s) suppressed" % (len(result.rows) - MAX_ROWS))
    for note in result.notes[:20]:
        print("    " + str(note))
    if len(result.notes) > 20:
        print("    ... %d more note(s) suppressed" % (len(result.notes) - 20))
    for issue in result.errors:
        print("    " + str(issue))


def run_project_audit(root):
    root = Path(root)
    print("STARFIELD // W8 STATIC GODOT PROJECT VALIDATOR (GODOT 4.3)")
    print("project root: %s" % root.resolve())
    for line in ENV_LIMITED_LINES:
        print(line)
    project, results = audit_project(root)
    print("files: %d .tscn, %d .tres, %d .gd, %d .gdshader, project.godot %s"
          % (len(project.scenes), len(project.resources), len(project.scripts),
             len(project.shaders),
             "present" if project.project_file.is_file() else "MISSING"))
    for result in results:
        print_result(result)
    print("\nSUMMARY")
    for result in results:
        print("  %-20s %-4s %s" % (result.key, "PASS" if result.passed else "FAIL",
                                   result.summary))
    return all(result.passed for result in results)


# ---------------------------------------------------------------------------
# Self-test: synthetic scratch projects
# ---------------------------------------------------------------------------

SELFTEST_PROJECT_GODOT = """; Engine configuration file.
config_version=5

[application]

config/name="SELFTEST"
run/main_scene="res://scenes/main.tscn"
config/icon="res://icon.svg"

[gui]

theme/custom_font="res://fonts/font.ttf"
"""

SELFTEST_MAIN_TSCN = """[gd_scene load_steps=5 format=3]

[ext_resource type="Script" path="res://scripts/main.gd" id="1_main"]
[ext_resource type="Shader" path="res://shaders/a.gdshader" id="2_a"]
[ext_resource type="Shader" path="res://shaders/b.gdshader" id="3_b"]

[sub_resource type="ShaderMaterial" id="ShaderMaterial_a"]
shader = ExtResource("2_a")
shader_parameter/hue_shift = 0.5

[node name="Main" type="Node3D"]
script = ExtResource("1_main")
"""

SELFTEST_MAIN_GD = """extends Node3D

const A_SHADER = preload("res://shaders/a.gdshader")

func _ready() -> void:
\tvar material := ShaderMaterial.new()
\tmaterial.shader = A_SHADER
\tmaterial.set_shader_parameter("hue_shift", 0.5)
\tvar packed = load("res://scenes/main.tscn")
\tprint(packed)
"""

SELFTEST_SHADER_A = """shader_type spatial;
render_mode cull_back;

uniform float hue_shift : hint_range(0.0, 1.0) = 0.5;

void fragment() {
\tALBEDO = vec3(hue_shift);
}
"""

SELFTEST_SHADER_B = """shader_type spatial;
render_mode cull_back;

uniform vec4 tint : source_color = vec4(1.0, 0.8, 0.6, 1.0);

void fragment() {
\tALBEDO = tint.rgb;
}
"""

SELFTEST_SHADER_C = """shader_type spatial;
render_mode cull_back;

uniform float rim_power : hint_range(1.0, 6.0) = 2.5;

void fragment() {
\tALBEDO = vec3(rim_power);
}
"""

SELFTEST_TEST_GD = """@tool
extends SceneTree

const SHADER_PATHS = [
\t"res://shaders/a.gdshader",
\t"res://shaders/b.gdshader",
\t"res://shaders/c.gdshader",
]

func _init() -> void:
\tfor path in SHADER_PATHS:
\t\tvar resource = load(path)
\t\tprint(resource)
\tquit(0)
"""

SELFTEST_DETACHED_GD = """extends Node

func _ready() -> void:
\tvar material := ShaderMaterial.new()
\tmaterial.set_shader_parameter("hue_shift", 0.5)
"""


def selftest_base_files():
    return {
        "project.godot": SELFTEST_PROJECT_GODOT,
        "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
        "fonts/font.ttf": "selftest placeholder font\n",
        "scenes/main.tscn": SELFTEST_MAIN_TSCN,
        "scripts/main.gd": SELFTEST_MAIN_GD,
        "shaders/a.gdshader": SELFTEST_SHADER_A,
        "shaders/b.gdshader": SELFTEST_SHADER_B,
        "shaders/c.gdshader": SELFTEST_SHADER_C,
        "tests/test_shaders.gd": SELFTEST_TEST_GD,
    }


def write_scratch_project(root, overrides):
    files = selftest_base_files()
    for relative, content in overrides.items():
        if content is None:
            files.pop(relative, None)
        else:
            files[relative] = content
    for relative, content in files.items():
        target = Path(root) / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")


SELFTEST_CASES = (
    {
        "name": "clean_project",
        "expected": ALL_PASS,
        "token": None,
        "overrides": {},
    },
    {
        "name": "dangling_ext_resource",
        "expected": {"ext_resource": "FAIL"},
        "token": "does not exist (dangling resource)",
        "overrides": {
            "scenes/main.tscn": SELFTEST_MAIN_TSCN.replace(
                "res://scripts/main.gd", "res://scripts/missing.gd"),
        },
    },
    {
        "name": "unreferenced_shader",
        "expected": {"shader_coverage": "FAIL"},
        "token": "is never referenced by any .tscn/.tres/.gd file",
        "overrides": {
            "tests/test_shaders.gd": SELFTEST_TEST_GD.replace(
                '\t"res://shaders/c.gdshader",\n', ""),
        },
    },
    {
        "name": "dangling_gd_shader_param",
        "expected": {"shader_parameters": "FAIL"},
        "token": "has no matching uniform",
        "overrides": {
            "scripts/main.gd": SELFTEST_MAIN_GD.replace(
                'set_shader_parameter("hue_shift"', 'set_shader_parameter("hue_shift_typo"'),
        },
    },
    {
        "name": "dangling_scene_shader_param",
        "expected": {"shader_parameters": "FAIL"},
        "token": "shader_parameter/hue_shift_typo has no matching uniform",
        "overrides": {
            "scenes/main.tscn": SELFTEST_MAIN_TSCN.replace(
                "shader_parameter/hue_shift ", "shader_parameter/hue_shift_typo "),
        },
    },
    {
        "name": "unresolvable_gd_shader_param",
        "expected": {"shader_parameters": "FAIL"},
        "token": "cannot be resolved",
        "overrides": {
            "scripts/detached.gd": SELFTEST_DETACHED_GD,
        },
    },
    {
        "name": "unbalanced_paren",
        "expected": {"gdscript_shape": "FAIL"},
        "token": "unbalanced '('",
        "overrides": {
            "scripts/main.gd": SELFTEST_MAIN_GD.replace(
                "\tvar packed = load(\"res://scenes/main.tscn\")",
                "\tvar packed = (1 + 2"),
        },
    },
    {
        "name": "unbalanced_brace",
        "expected": {"gdscript_shape": "FAIL"},
        "token": "unbalanced",
        "overrides": {
            "scripts/main.gd": SELFTEST_MAIN_GD.replace(
                "\tprint(packed)", "\tvar state = {\"hp\": 1"),
        },
    },
    {
        "name": "unterminated_string",
        "expected": {"gdscript_shape": "FAIL"},
        "token": "unterminated",
        "overrides": {
            "scripts/main.gd": SELFTEST_MAIN_GD.replace(
                'var packed = load("res://scenes/main.tscn")',
                'var packed = "res://scenes/main.tscn'),
        },
    },
    {
        "name": "space_indentation",
        "expected": {"gdscript_shape": "FAIL"},
        "token": "TABs only",
        "overrides": {
            "scripts/main.gd": SELFTEST_MAIN_GD.replace(
                "\tvar material := ShaderMaterial.new()",
                "    var material := ShaderMaterial.new()"),
        },
    },
    {
        "name": "func_header_without_colon",
        "expected": {"gdscript_shape": "FAIL"},
        "token": "must end with ':'",
        "overrides": {
            "scripts/main.gd": SELFTEST_MAIN_GD.replace(
                "func _ready() -> void:", "func _ready() -> void"),
        },
    },
    {
        "name": "dangling_load_target",
        "expected": {"res_paths": "FAIL"},
        "token": "load()/preload() target",
        "overrides": {
            "scripts/main.gd": SELFTEST_MAIN_GD.replace(
                "res://scenes/main.tscn", "res://scenes/missing.tscn"),
        },
    },
    {
        "name": "dangling_project_setting",
        "expected": {"res_paths": "FAIL"},
        "token": "project setting value",
        "overrides": {
            "project.godot": SELFTEST_PROJECT_GODOT.replace(
                "res://icon.svg", "res://icon-missing.svg"),
        },
    },
)


def run_self_test():
    print("[SELFTEST] static project validator self-test: %d synthetic project(s)"
          % len(SELFTEST_CASES))
    print("[SELFTEST] each case is written into its own scratch tree under a temp directory")
    failures = 0
    fail_coverage = {key: 0 for key in CHECK_KEYS}
    clean_passed = False
    with tempfile.TemporaryDirectory(prefix="verify_godot_project_selftest_") as temp:
        for index, case in enumerate(SELFTEST_CASES, 1):
            root = Path(temp) / ("case_%02d" % index) / "godot"
            write_scratch_project(root, case["overrides"])
            _project, results = audit_project(root)
            by_key = {result.key: result for result in results}
            problems = []
            for key, expected in case["expected"].items():
                actual = "PASS" if by_key[key].passed else "FAIL"
                if actual != expected:
                    problems.append("%s expected %s but got %s" % (key, expected, actual))
                if expected == "FAIL":
                    fail_coverage[key] += 1
            if case["token"]:
                haystack = " | ".join(str(error) for result in results
                                      for error in result.errors)
                if case["token"] not in haystack:
                    problems.append("reason token '%s' missing from the failures" % case["token"])
            if case["name"] == "clean_project":
                broken = sorted(key for key, result in by_key.items() if not result.passed)
                if broken:
                    problems.append("clean project must pass all checks, failed: %s"
                                    % ", ".join(broken))
                else:
                    clean_passed = True
            expectation = ", ".join("%s=%s" % (key, value)
                                    for key, value in sorted(case["expected"].items()))
            if len(case["expected"]) == len(CHECK_KEYS):
                expectation = "all 5 checks PASS"
            if problems:
                failures += 1
            print("[SELFTEST] case %02d/%02d %-32s %-28s %s"
                  % (index, len(SELFTEST_CASES), case["name"], expectation,
                     "OK" if not problems else "MISMATCH"))
            for problem in problems:
                print("[SELFTEST]     %s" % problem)
            if problems:
                for result in results:
                    for error in result.errors:
                        print("[SELFTEST]     %s" % error)

    uncovered = [key for key in CHECK_KEYS if fail_coverage[key] == 0]
    print("[SELFTEST] FAIL-path coverage: %s"
          % ", ".join("%s=%d" % (key, fail_coverage[key]) for key in CHECK_KEYS))
    if uncovered:
        failures += 1
        print("[SELFTEST] FAIL: no bad sample makes %s report FAIL" % ", ".join(uncovered))
    if clean_passed:
        print("[SELFTEST] PASS-path coverage: clean_project passes all %d checks"
              % len(CHECK_KEYS))
    else:
        failures += 1
        print("[SELFTEST] FAIL: the clean project did not pass every check")
    if failures:
        print("[SELFTEST] FAIL: %d/%d case(s) did not behave as expected"
              % (failures, len(SELFTEST_CASES)))
        return False
    print("[SELFTEST] PASS: %d synthetic case(s); every check reports FAIL on its broken "
          "sample and the clean project passes all %d checks"
          % (len(SELFTEST_CASES), len(CHECK_KEYS)))
    return True


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Static, engine-free validator for a Godot 4 project tree")
    parser.add_argument("--check", action="store_true",
                        help="audit the project (default when --self-test is absent)")
    parser.add_argument("--self-test", action="store_true",
                        help="build synthetic broken/clean projects and calibrate every check")
    parser.add_argument("--root", default=None,
                        help="Godot project directory (default: the godot/ dir next to this tool)")
    args = parser.parse_args(argv)

    run_audit = args.check or not args.self_test
    overall = True

    if args.self_test:
        print("STARFIELD // W8 STATIC PROJECT VALIDATOR :: SELF-TEST")
        overall = run_self_test() and overall

    if run_audit:
        root = Path(args.root) if args.root else Path(__file__).resolve().parents[1]
        if not Path(root).is_dir():
            print("[CHECK] FAIL: project root '%s' is not a directory" % root)
            print("RESULT: FAIL")
            return 1
        if args.self_test:
            print("")
        overall = run_project_audit(root) and overall

    print("\nRESULT: %s" % ("PASS" if overall else "FAIL"))
    return 0 if overall else 1


if __name__ == "__main__":
    sys.exit(main())
