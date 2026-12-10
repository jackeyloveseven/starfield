#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Static structural validator for Godot 4 .gdshader files.

ENV-LIMITED: the workstation that hosts this repo has no Godot executable
(no godot / godot4 on PATH and no engine binary inside the checkout), so real
shader compilation is impossible here. This tool verifies the part of the
Godot 4 shading-language contract that does not need the engine:

  * shader_type declaration exists, appears first and names a legal type
  * render_mode tokens are legal and appear before the first function
  * uniform types and hints are legal; color (vec4) uniforms carry a hint
  * (), [] and {} are balanced
  * every ALL-CAPS identifier is a real Godot 4 built-in
  * no WebGL / GLSL-ES leftovers (gl_FragColor, texture2D, cameraPosition, ...)
  * no dFdx / dFdy (this repo uses analytic gradients; keep the style)
  * a spatial fragment() does not write COLOR (ALBEDO / EMISSION instead)

The built-in whitelist is a single Godot 4 set, so stage-specific availability
(for example fragment-only vs light()-only built-ins) is NOT enforced, and the
rule set cannot prove that a shader compiles. Compile on a Godot host for that.

W12 addition -- headless compile-harness coverage:
  godot/shaders/celestial_planet.gdshader is not referenced by any .tscn, so the
  scene-load CI path never compiled it. tests/test_shaders_compile.gd loads every
  shader explicitly on a Godot host; this tool now also asserts that the harness
  and godot/shaders/*.gdshader can never drift apart:

    * every res://shaders/<name>.gdshader path mentioned in the harness exists
    * every .gdshader file on disk is mentioned in the harness
    * the harness keeps the detection markers it needs to fail the build
    * the harness itself is balanced, TAB-indented and has well-formed func headers

Usage:
  python godot/tools/verify_gdshader_static.py --check [file ...]
  python godot/tools/verify_gdshader_static.py --harness
  python godot/tools/verify_gdshader_static.py --self-test
  python godot/tools/verify_gdshader_static.py --check --self-test

Exit code 0 means PASS, 1 means FAIL. Only English is printed.
"""

from __future__ import annotations

import argparse
import re
import sys
import tempfile
from pathlib import Path

# ---------------------------------------------------------------------------
# Godot 4 language tables
# ---------------------------------------------------------------------------

VALID_SHADER_TYPES = {"spatial", "canvas_item", "particles", "sky", "fog"}

VALID_RENDER_MODES = {
    # spatial
    "blend_mix", "blend_add", "blend_sub", "blend_mul", "blend_premul_alpha",
    "depth_draw_opaque", "depth_draw_always", "depth_draw_never",
    "depth_prepass_alpha", "depth_test_disabled", "sss_mode_skin",
    "cull_back", "cull_front", "cull_disabled", "unshaded", "wireframe",
    "diffuse_burley", "diffuse_lambert", "diffuse_lambert_wrap", "diffuse_toon",
    "specular_schlick_ggx", "specular_toon", "specular_disabled",
    "skip_vertex_transform", "world_vertex_coords", "ensure_correct_normals",
    "shadows_disabled", "ambient_light_disabled", "shadow_to_opacity",
    "vertex_lighting", "particle_trails", "alpha_to_coverage",
    "alpha_to_coverage_and_one", "fog_disabled",
    # canvas_item
    "light_only", "light_pass",
    # sky
    "use_half_res_pass", "use_quarter_res_pass", "disable_fog",
}

VALID_UNIFORM_TYPES = {
    "float", "int", "uint", "bool",
    "vec2", "vec3", "vec4",
    "ivec2", "ivec3", "ivec4",
    "uvec2", "uvec3", "uvec4",
    "bvec2", "bvec3", "bvec4",
    "mat2", "mat3", "mat4",
    "sampler2D", "sampler2DArray", "sampler3D",
    "samplerCube", "samplerCubeArray",
    "sampler2DDepth", "sampler2DShadow",
}

VALID_HINT_ATOMS = {
    "source_color", "hint_normal", "hint_anisotropy",
    "hint_roughness_r", "hint_roughness_g", "hint_roughness_b",
    "hint_roughness_a", "hint_roughness_channel",
    "hint_default_white", "hint_default_black", "hint_default_transparent",
    "filter_nearest", "filter_linear",
    "filter_nearest_mipmap", "filter_linear_mipmap",
    "filter_nearest_mipmap_anisotropic", "filter_linear_mipmap_anisotropic",
    "filter_linear_anisotropic",
    "repeat_enable", "repeat_disable", "repeat_mirrored",
    "hint_screen_texture", "hint_depth_texture",
    "hint_normal_roughness_texture",
    "hint_sampler_filter_linear", "hint_sampler_filter_nearest",
    "hint_sampler_repeat", "hint_sampler_clamp",
    "instance_index", "hint_enum",
}

HINT_RANGE_RE = re.compile(
    r"^hint_range\(\s*-?\d+(?:\.\d+)?\s*(?:,\s*-?\d+(?:\.\d+)?\s*(?:,\s*-?\d+(?:\.\d+)?\s*)?)?\)$"
)

# Godot 4.3 built-ins (global + vertex + fragment + light + canvas_item + particles).
GODOT_BUILTINS = {
    # global
    "TIME", "PI", "TAU", "E",
    # transform matrices
    "MODEL_MATRIX", "MODEL_NORMAL_MATRIX", "VIEW_MATRIX", "INV_VIEW_MATRIX",
    "PROJECTION_MATRIX", "INV_PROJECTION_MATRIX", "MODELVIEW_MATRIX",
    "MODELVIEW_NORMAL_MATRIX", "MODELVIEW_PROJECTION_MATRIX",
    "INV_MODELVIEW_MATRIX", "MODEL_INV", "CANVAS_MATRIX", "SCREEN_MATRIX",
    # node / camera
    "NODE_POSITION_WORLD", "NODE_POSITION_VIEW",
    "CAMERA_POSITION_WORLD", "CAMERA_DIRECTION_WORLD", "CAMERA_VISIBLE_LAYERS",
    # geometry (shared by vertex/fragment/light)
    "VERTEX", "LIGHT_VERTEX", "NORMAL", "TANGENT", "BINORMAL",
    "UV", "UV2", "COLOR", "VIEW",
    # spatial fragment outputs / inputs
    "FRAGCOORD", "FRONT_FACING", "SCREEN_UV", "SCREEN_PIXEL_SIZE",
    "VIEWPORT_SIZE", "POINT_COORD", "POINT_SIZE", "DEPTH",
    "NORMAL_MAP", "NORMAL_MAP_DEPTH",
    "ALBEDO", "ALPHA", "ALPHA_SCISSOR_THRESHOLD", "ALPHA_HASH_SCALE",
    "ALPHA_ANTIALIASING_EDGE", "ALPHA_TEXTURE_COORDINATE",
    "METALLIC", "SPECULAR", "ROUGHNESS",
    "RIM", "RIM_TINT", "CLEARCOAT", "CLEARCOAT_ROUGHNESS", "CLEARCOAT_GLOSS",
    "ANISOTROPY", "ANISOTROPY_FLOW",
    "SSS_STRENGTH", "BACKLIGHT", "AO", "AO_LIGHT_AFFECT",
    "EMISSION", "FOG", "OUTPUT_IS_SRGB", "VIEW_INDEX", "VIEW_MONO_LEFT", "VIEW_RIGHT",
    # light()
    "LIGHT", "LIGHT_COLOR", "ATTENUATION", "DIFFUSE_LIGHT", "SPECULAR_LIGHT",
    "SPECULAR_AMOUNT", "LIGHT_IS_DIRECTIONAL",
    # instancing / attributes
    "INSTANCE_ID", "INSTANCE_CUSTOM", "INSTANCE_FLAGS",
    # particles
    "ACTIVE", "RESTART", "LIFETIME", "LIFETIME_RANDOMNESS", "DELTA",
    "NUMBER", "INDEX", "VELOCITY", "TRANSFORM", "EMISSION_TRANSFORM",
    "CUSTOM", "RANDOM_SEED",
    # canvas_item
    "TEXTURE", "AT_LIGHT_PASS", "SPECULAR_SHININESS", "NORMAL_TEXTURE",
    "LIGHT_VERTEX", "MODEL_MATRIX",
}

WEBGL_LEFTOVERS = {
    "gl_FragColor": "WebGL fragment output; Godot writes ALBEDO / EMISSION / ALPHA",
    "gl_FragData": "WebGL MRT output; not part of the Godot shading language",
    "gl_Position": "WebGL clip-space output; use VERTEX / POSITION in Godot",
    "gl_PointCoord": "WebGL point coordinate; use POINT_COORD in Godot",
    "gl_FragCoord": "WebGL fragment coordinate; use FRAGCOORD in Godot",
    "gl_FrontFacing": "WebGL facing flag; use FRONT_FACING in Godot",
    "gl_VertexID": "WebGL vertex index; use VERTEX_ID / INSTANCE_ID in Godot",
    "gl_InstanceID": "WebGL instance index; use INSTANCE_ID in Godot",
    "gl_ClipDistance": "not supported by the Godot shading language",
    "texture2D": "GLSL ES 1.0 sampler call; use texture() in Godot 4",
    "textureCube": "GLSL ES 1.0 sampler call; use texture() in Godot 4",
    "texture2DLod": "GLSL ES 1.0 sampler call; use textureLod() in Godot 4",
    "textureCubeLod": "GLSL ES 1.0 sampler call; use textureLod() in Godot 4",
    "shadow2D": "GLSL ES 1.0 shadow call; use texture() in Godot 4",
    "attribute": "GLSL ES 1.0 qualifier; Godot uses vertex() inputs / INSTANCE_CUSTOM",
    "cameraPosition": "WebGL/three.js uniform; use CAMERA_POSITION_WORLD in Godot",
    "viewMatrix": "WebGL matrix; use VIEW_MATRIX in Godot",
    "projectionMatrix": "WebGL matrix; use PROJECTION_MATRIX in Godot",
    "modelMatrix": "WebGL matrix; use MODEL_MATRIX in Godot",
    "modelViewMatrix": "WebGL matrix; use MODELVIEW_MATRIX in Godot",
    "normalMatrix": "WebGL matrix; use MODEL_NORMAL_MATRIX in Godot",
}

DERIVATIVE_RE = re.compile(r"\b(?:dFdx|dFdy|dFdxFine|dFdyFine|dFdxCoarse|dFdyCoarse|fwidth)\s*\(")
UNIFORM_RE = re.compile(
    r"\buniform\s+(?P<type>[A-Za-z_]\w*)\s+(?P<name>[A-Za-z_]\w*)\s*"
    r"(?::\s*(?P<hint>[^;=]+?))?\s*(?:=\s*(?P<default>[^;]+?))?\s*;",
    re.S,
)
SHADER_TYPE_RE = re.compile(r"^\s*shader_type\s+([A-Za-z_]\w*)\s*;\s*$", re.M)
RENDER_MODE_RE = re.compile(r"^\s*render_mode\s+([^;]+);", re.M)
CAPS_TOKEN_RE = re.compile(r"(?<![\w.$])([A-Z][A-Z0-9_]{1,})(?![\w])")
FUNCTION_RE = re.compile(r"\bvoid\s+([A-Za-z_]\w*)\s*\(")
CALL_TOKEN_RE = re.compile(r"(?<![\w.$])([A-Za-z_]\w*)(?=\s*\()")


class Issue(object):
    __slots__ = ("level", "line", "message")

    def __init__(self, level, line, message):
        self.level = level
        self.line = line
        self.message = message

    def __str__(self):
        return "%s: %d: %s" % (self.level, self.line, self.message)


def strip_comments(text):
    """Blank out // and /* */ comments and string literals, keeping newlines."""
    out = []
    i, n = 0, len(text)
    line_comment = False
    block_comment = False
    in_string = False
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if line_comment:
            if ch == "\n":
                line_comment = False
                out.append(ch)
            else:
                out.append(" ")
            i += 1
            continue
        if block_comment:
            if ch == "*" and nxt == "/":
                block_comment = False
                out.append("  ")
                i += 2
                continue
            out.append("\n" if ch == "\n" else " ")
            i += 1
            continue
        if in_string:
            if ch == '"':
                in_string = False
            out.append("\n" if ch == "\n" else " ")
            i += 1
            continue
        if ch == "/" and nxt == "/":
            line_comment = True
            out.append("  ")
            i += 2
            continue
        if ch == "/" and nxt == "*":
            block_comment = True
            out.append("  ")
            i += 2
            continue
        if ch == '"':
            in_string = True
            out.append(" ")
            i += 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def line_of(text, offset):
    return text.count("\n", 0, offset) + 1


PAIRS = {"(": ")", "[": "]", "{": "}"}
CLOSERS = {")": "(", "]": "[", "}": "{"}


def check_balance(clean):
    issues = []
    stack = []
    line = 1
    for ch in clean:
        if ch == "\n":
            line += 1
        elif ch in PAIRS:
            stack.append((ch, line))
        elif ch in CLOSERS:
            if not stack:
                issues.append(Issue("ERROR", line, "unmatched closing '%s'" % ch))
                return issues
            opener, opener_line = stack.pop()
            if opener != CLOSERS[ch]:
                issues.append(Issue(
                    "ERROR", line,
                    "mismatched bracket: '%s' opened on line %d closed by '%s'"
                    % (opener, opener_line, ch)))
                return issues
    if stack:
        opener, opener_line = stack[-1]
        issues.append(Issue("ERROR", opener_line, "unclosed '%s'" % opener))
    return issues


def collect_user_names(clean):
    names = set()
    for m in re.finditer(r"\bvarying\s+[^;]+?([A-Za-z_]\w*)\s*;", clean):
        names.add(m.group(1))
    for m in re.finditer(r"\b(?:const\s+)?[A-Za-z_]\w*\s+([A-Za-z_]\w*)\s*[=;,\[]", clean):
        names.add(m.group(1))
    for m in re.finditer(r"\bstruct\s+([A-Za-z_]\w*)", clean):
        names.add(m.group(1))
    for m in FUNCTION_RE.finditer(clean):
        names.add(m.group(1))
    for m in re.finditer(r"#define\s+([A-Za-z_]\w*)", clean):
        names.add(m.group(1))
    return names


def function_body(clean, func_name):
    """Return (start_offset, body_text, body_start_offset) or None."""
    m = re.search(r"\bvoid\s+%s\s*\([^)]*\)\s*\{" % re.escape(func_name), clean)
    if not m:
        return None
    start = m.end() - 1
    depth = 0
    for i in range(start, len(clean)):
        if clean[i] == "{":
            depth += 1
        elif clean[i] == "}":
            depth -= 1
            if depth == 0:
                return start, clean[start:i + 1], start
    return start, clean[start:], start


def check_hint(hint_text):
    """Return a list of error strings for one uniform hint block."""
    errors = []
    parts = split_top_level(hint_text)
    for part in parts:
        part = part.strip()
        if not part:
            continue
        if part.startswith("hint_range"):
            if not HINT_RANGE_RE.match(part):
                errors.append("invalid hint_range arguments in '%s'" % part)
        elif part not in VALID_HINT_ATOMS:
            errors.append("unknown uniform hint '%s'" % part)
    return errors


def split_top_level(text):
    parts = []
    depth = 0
    current = []
    for ch in text:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append("".join(current))
            current = []
            continue
        current.append(ch)
    parts.append("".join(current))
    return parts


def check_source(name, text, expected_type=None):
    """Validate one shader source. Returns (errors, warnings) as Issue lists."""
    errors = []
    warnings = []
    clean = strip_comments(text)

    # 1. shader_type
    type_matches = list(SHADER_TYPE_RE.finditer(clean))
    first_statement = None
    for raw_line in clean.split("\n"):
        if raw_line.strip():
            first_statement = raw_line.strip()
            break
    if not type_matches:
        errors.append(Issue("ERROR", 1, "missing 'shader_type <type>;' declaration"))
    else:
        shader_type = type_matches[0].group(1)
        if shader_type not in VALID_SHADER_TYPES:
            errors.append(Issue(
                "ERROR", line_of(clean, type_matches[0].start()),
                "illegal shader type '%s' (legal: %s)"
                % (shader_type, ", ".join(sorted(VALID_SHADER_TYPES)))))
        if not first_statement or not first_statement.startswith("shader_type"):
            errors.append(Issue(
                "ERROR", 1,
                "the first statement must be 'shader_type ...;', found '%s'"
                % (first_statement or "<empty file>")))
        if len(type_matches) > 1:
            errors.append(Issue(
                "ERROR", line_of(clean, type_matches[1].start()),
                "duplicate 'shader_type' declaration"))
        if expected_type and shader_type != expected_type:
            errors.append(Issue(
                "ERROR", line_of(clean, type_matches[0].start()),
                "expected shader_type %s, found %s" % (expected_type, shader_type)))

    # 2. render_mode
    first_func = FUNCTION_RE.search(clean)
    for m in RENDER_MODE_RE.finditer(clean):
        tokens = [t.strip() for t in m.group(1).split(",") if t.strip()]
        for token in tokens:
            if token not in VALID_RENDER_MODES:
                errors.append(Issue(
                    "ERROR", line_of(clean, m.start()),
                    "unknown render mode '%s'" % token))
        if first_func and m.start() > first_func.start():
            errors.append(Issue(
                "ERROR", line_of(clean, m.start()),
                "'render_mode' must appear before the first function"))

    # 3. bracket balance
    errors.extend(check_balance(clean))

    # 4. uniforms
    declared = set()
    for m in UNIFORM_RE.finditer(clean):
        utype = m.group("type")
        uname = m.group("name")
        declared.add(uname)
        line = line_of(clean, m.start())
        if utype not in VALID_UNIFORM_TYPES:
            errors.append(Issue(
                "ERROR", line,
                "illegal uniform type '%s' for '%s'" % (utype, uname)))
            continue
        hint = m.group("hint")
        if hint is not None:
            for message in check_hint(hint):
                errors.append(Issue("ERROR", line, "uniform '%s': %s" % (uname, message)))
        elif utype == "vec4":
            warnings.append(Issue(
                "WARN", line,
                "vec4 uniform '%s' has no hint; color-like uniforms should use ': source_color'"
                % uname))

    # 5. WebGL leftovers
    for token, message in WEBGL_LEFTOVERS.items():
        for m in re.finditer(r"(?<![\w.$])%s(?!\w)" % re.escape(token), clean):
            errors.append(Issue(
                "ERROR", line_of(clean, m.start()),
                "WebGL/GLSL-ES leftover '%s': %s" % (token, message)))

    # 6. derivatives
    for m in DERIVATIVE_RE.finditer(clean):
        errors.append(Issue(
            "ERROR", line_of(clean, m.start()),
            "screen-space derivative '%s' is not used in this repo; sample the analytic gradient instead"
            % m.group(0).split("(")[0].strip()))

    # 7. built-in identifier whitelist
    user_names = collect_user_names(clean) | declared
    seen = set()
    for m in CAPS_TOKEN_RE.finditer(clean):
        token = m.group(1)
        if token in GODOT_BUILTINS or token in user_names:
            continue
        line = line_of(clean, m.start())
        if (token, line) in seen:
            continue
        seen.add((token, line))
        errors.append(Issue(
            "ERROR", line,
            "unknown built-in identifier '%s' (not a Godot 4 built-in)" % token))

    # 8. preprocessor guard
    if re.search(r"^\s*#(?:version|include|extension)\b", clean, re.M):
        errors.append(Issue(
            "ERROR", 1,
            "'#version' / '#include' / '#extension' are not part of the Godot shading language"))

    # 9. spatial-specific rules
    if type_matches and type_matches[0].group(1) == "spatial":
        if "fragment" not in user_names:
            errors.append(Issue("ERROR", 1, "a spatial shader must define 'void fragment()'"))
        body = function_body(clean, "fragment")
        if body:
            frag = body[1]
            for m in re.finditer(r"(?<![\w.])COLOR\s*=[^=]", frag):
                errors.append(Issue(
                    "ERROR", line_of(clean, body[2] + m.start()),
                    "spatial fragment() must write ALBEDO / EMISSION, not COLOR"))
    return errors, warnings


def validate_file(path):
    text = path.read_text(encoding="utf-8", errors="replace")
    return check_source(str(path), text)


def resolve_default_targets():
    here = Path(__file__).resolve()
    shader_dir = here.parent.parent / "shaders"
    if not shader_dir.is_dir():
        return []
    return sorted(shader_dir.glob("*.gdshader"))


def print_report(path_label, errors, warnings):
    status = "FAIL" if errors else "PASS"
    print("[CHECK] %s" % path_label)
    print("    result: %s (%d error(s), %d warning(s))" % (status, len(errors), len(warnings)))
    for issue in warnings:
        print("    %s" % issue)
    for issue in errors:
        print("    %s" % issue)
    return status == "PASS"


SELFTEST_CASES = [
    (
        "valid_minimal_spatial",
        """shader_type spatial;
void fragment() {
\tALBEDO = vec3(1.0);
}
""",
        "PASS",
        None,
    ),
    (
        "missing_shader_type",
        """void fragment() {
\tALBEDO = vec3(1.0);
}
""",
        "FAIL",
        "shader_type",
    ),
    (
        "illegal_uniform_type",
        """shader_type spatial;
uniform vec5 tint = vec5(0.0);
void fragment() {
\tALBEDO = tint.rgb;
}
""",
        "FAIL",
        "uniform type",
    ),
    (
        "unbalanced_brace",
        """shader_type spatial;
void fragment() {
\tALBEDO = vec3(1.0);
""",
        "FAIL",
        "unclosed",
    ),
    (
        "unbalanced_paren",
        """shader_type spatial;
void fragment() {
\tALBEDO = vec3(1.0;
}
""",
        "FAIL",
        "bracket",
    ),
    (
        "webgl_gl_fragcolor",
        """shader_type spatial;
void fragment() {
\tgl_FragColor = vec4(1.0);
}
""",
        "FAIL",
        "gl_FragColor",
    ),
    (
        "webgl_camera_position",
        """shader_type spatial;
void fragment() {
\tvec3 d = normalize(cameraPosition);
\tALBEDO = d;
}
""",
        "FAIL",
        "cameraPosition",
    ),
    (
        "screen_derivative",
        """shader_type spatial;
void fragment() {
\tALBEDO = vec3(dFdx(VERTEX.x));
}
""",
        "FAIL",
        "dFdx",
    ),
    (
        "unknown_builtin_identifier",
        """shader_type spatial;
void fragment() {
\tvec3 p = CAMERA_POSITION;
\tALBEDO = p;
}
""",
        "FAIL",
        "CAMERA_POSITION",
    ),
    (
        "spatial_writes_color",
        """shader_type spatial;
void fragment() {
\tCOLOR = vec4(1.0);
}
""",
        "FAIL",
        "COLOR",
    ),
    (
        "unknown_render_mode",
        """shader_type spatial;
render_mode blend_magic;
void fragment() {
\tALBEDO = vec3(1.0);
}
""",
        "FAIL",
        "render mode",
    ),
    (
        "vec4_without_source_color",
        """shader_type spatial;
uniform vec4 tint = vec4(1.0, 0.5, 0.25, 1.0);
void fragment() {
\tALBEDO = tint.rgb;
}
""",
        "PASS",
        "source_color",
    ),
    (
        "valid_light_stage",
        """shader_type spatial;
render_mode cull_back, diffuse_lambert;
uniform vec4 night_color : source_color = vec4(1.0, 0.9, 0.5, 1.0);
void vertex() {
\tVERTEX += NORMAL * 0.0;
}
void fragment() {
\tALBEDO = vec3(0.5);
}
void light() {
\tDIFFUSE_LIGHT += LIGHT_COLOR * max(0.0, dot(NORMAL, LIGHT)) * ATTENUATION;
\tDIFFUSE_LIGHT += night_color.rgb * 0.25;
}
""",
        "PASS",
        None,
    ),
]


def run_self_test():
    print("[SELFTEST] running %d cases against the checker" % len(SELFTEST_CASES))
    failures = 0
    for index, (case_name, source, expected, reason_token) in enumerate(SELFTEST_CASES, 1):
        errors, warnings = check_source("<selftest:%s>" % case_name, source)
        actual = "FAIL" if errors else "PASS"
        detail = ""
        ok = actual == expected
        if reason_token:
            haystack = " ".join(str(issue) for issue in errors) + " ".join(
                str(issue) for issue in warnings)
            if reason_token not in haystack:
                ok = False
                detail = " (reason token '%s' missing)" % reason_token
        if not ok:
            failures += 1
        print("[SELFTEST] case %02d %-28s expected=%-4s actual=%-4s %s%s"
              % (index, case_name, expected, actual, "OK" if ok else "MISMATCH", detail))
        if not ok:
            for issue in errors:
                print("[SELFTEST]     error: %s" % issue)
            for issue in warnings:
                print("[SELFTEST]     warning: %s" % issue)
    if failures:
        print("[SELFTEST] FAIL: %d/%d cases did not behave as expected"
              % (failures, len(SELFTEST_CASES)))
        return False
    print("[SELFTEST] PASS: all %d cases behaved as expected" % len(SELFTEST_CASES))
    return True


# ---------------------------------------------------------------------------
# W12: headless compile-harness coverage (tests/test_shaders_compile.gd)
#
# The structural rules above cannot prove compilation, and
# godot/shaders/celestial_planet.gdshader has no .tscn reference, so the
# scene-driven CI path never compiled it. tests/test_shaders_compile.gd loads
# every shader explicitly on a Godot host; the checks below keep that harness and
# the shader directory from drifting apart.
# ---------------------------------------------------------------------------

HARNESS_RELATIVE = Path("tests") / "test_shaders_compile.gd"
SHADER_REF_RE = re.compile(r"res://shaders/([A-Za-z0-9_.\-]+\.gdshader)")

HARNESS_REQUIRED_MARKERS = (
    "extends SceneTree",
    "get_shader_uniform_list",
    "SHADER ERROR",
    "quit(1)",
    "quit(0)",
)


def strip_gdscript_literals(text):
    """Blank out '#' comments and string literals, keeping newlines."""
    out = []
    i = 0
    n = len(text)
    quote = ""
    while i < n:
        ch = text[i]
        if quote:
            if ch == "\\" and i + 1 < n:
                out.append("  ")
                i += 2
                continue
            if ch == quote:
                quote = ""
            out.append("\n" if ch == "\n" else " ")
            i += 1
            continue
        if ch == "#":
            while i < n and text[i] != "\n":
                out.append(" ")
                i += 1
            continue
        if ch == '"' or ch == "'":
            quote = ch
            out.append(" ")
            i += 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def check_gdscript_source(text):
    """Conservative GDScript shape lint for the harness script."""
    errors = []
    warnings = []
    clean = strip_gdscript_literals(text)
    errors.extend(check_balance(clean))
    original_lines = text.split("\n")
    clean_lines = clean.split("\n")
    for position in range(len(clean_lines)):
        body = clean_lines[position].strip()
        if not body:
            continue
        raw = original_lines[position] if position < len(original_lines) else ""
        indent = raw[:len(raw) - len(raw.lstrip())]
        if " " in indent:
            errors.append(Issue("ERROR", position + 1,
                                "GDScript indentation must use TABs only, found spaces"))
        if body.startswith("func ") and not raw.rstrip().endswith(":"):
            errors.append(Issue("ERROR", position + 1,
                                "a 'func' signature must end with ':' on the same line"))
    return errors, warnings


def resolve_shader_dir():
    return Path(__file__).resolve().parents[1] / "shaders"


def resolve_harness_path():
    return Path(__file__).resolve().parents[1] / HARNESS_RELATIVE


def repo_relative_label(path):
    try:
        return path.resolve().relative_to(Path(__file__).resolve().parents[2]).as_posix()
    except ValueError:
        return str(path)


def check_harness_coverage(harness_text, shader_dir):
    """Return (errors, warnings) for the headless shader compile harness."""
    errors = []
    warnings = []
    if harness_text is None:
        errors.append(Issue("ERROR", 0,
                            "headless shader harness is missing: %s"
                            % HARNESS_RELATIVE.as_posix()))
        return errors, warnings

    source_errors, _source_warnings = check_gdscript_source(harness_text)
    errors.extend(source_errors)

    referenced = []
    referenced_line = {}
    for match in SHADER_REF_RE.finditer(harness_text):
        name = match.group(1)
        if name not in referenced:
            referenced.append(name)
            referenced_line[name] = line_of(harness_text, match.start())

    on_disk = []
    if shader_dir.is_dir():
        on_disk = sorted(path.name for path in shader_dir.glob("*.gdshader"))
    if not on_disk:
        errors.append(Issue("ERROR", 0,
                            "no .gdshader file found under %s" % shader_dir.as_posix()))
    for name in referenced:
        if name not in on_disk:
            errors.append(Issue("ERROR", referenced_line.get(name, 0),
                                "harness references res://shaders/%s but that file does not exist"
                                % name))
    for name in on_disk:
        if name not in referenced:
            errors.append(Issue("ERROR", 1,
                                "shader '%s' is never loaded by the headless harness" % name))
    for marker in HARNESS_REQUIRED_MARKERS:
        if marker not in harness_text:
            errors.append(Issue("ERROR", 0,
                                "harness must contain the marker '%s'" % marker))
    return errors, warnings


def print_harness_report(label, errors, warnings, on_disk, referenced):
    status = "FAIL" if errors else "PASS"
    print("[HARNESS] %s" % label)
    print("    result: %s (%d error(s), %d warning(s))"
          % (status, len(errors), len(warnings)))
    print("    shader files on disk: %d | referenced by the harness: %d"
          % (len(on_disk), len(referenced)))
    for name in on_disk:
        print("    %-10s res://shaders/%s"
              % ("[COVERED]" if name in referenced else "[MISSING]", name))
    for issue in warnings:
        print("    %s" % issue)
    for issue in errors:
        print("    %s" % issue)
    return status == "PASS"


def run_harness_check():
    harness_path = resolve_harness_path()
    shader_dir = resolve_shader_dir()
    harness_text = None
    if harness_path.is_file():
        harness_text = harness_path.read_text(encoding="utf-8", errors="replace")
    errors, warnings = check_harness_coverage(harness_text, shader_dir)
    on_disk = []
    if shader_dir.is_dir():
        on_disk = sorted(path.name for path in shader_dir.glob("*.gdshader"))
    referenced = []
    if harness_text:
        referenced = sorted(set(SHADER_REF_RE.findall(harness_text)))
    return print_harness_report(
        repo_relative_label(harness_path), errors, warnings, on_disk, referenced)


GOOD_HARNESS_SOURCE = """@tool
extends SceneTree

const SHADER_PATHS = [
\t"res://shaders/a.gdshader",
\t"res://shaders/b.gdshader",
]

func _init() -> void:
\tfor path in SHADER_PATHS:
\t\tvar shader := load(path) as Shader
\t\tvar uniforms := shader.get_shader_uniform_list()
\t\tprint("SHADER ERROR" if uniforms.is_empty() else "loaded")
\tquit(1)
\tquit(0)
"""

HARNESS_SELFTEST_CASES = (
    ("harness_complete", GOOD_HARNESS_SOURCE, ("a.gdshader", "b.gdshader"), None),
    ("harness_uncovered_shader", GOOD_HARNESS_SOURCE,
     ("a.gdshader", "b.gdshader", "c.gdshader"),
     "never loaded by the headless harness"),
    ("harness_missing_shader_file", GOOD_HARNESS_SOURCE, ("a.gdshader",),
     "does not exist"),
    ("harness_missing_marker",
     GOOD_HARNESS_SOURCE.replace("SHADER ERROR", "shader failure"),
     ("a.gdshader", "b.gdshader"), "must contain the marker"),
    ("harness_space_indent",
     GOOD_HARNESS_SOURCE.replace("\tfor path", "    for path"),
     ("a.gdshader", "b.gdshader"), "TABs only"),
    ("harness_missing_script", None, ("a.gdshader",), "harness is missing"),
)


def run_harness_self_test():
    print("[SELFTEST] running %d harness-coverage cases"
          % len(HARNESS_SELFTEST_CASES))
    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        for index, case in enumerate(HARNESS_SELFTEST_CASES, 1):
            case_name, harness_text, disk_files, expected = case
            shader_dir = Path(tmp) / ("case_%02d" % index) / "shaders"
            shader_dir.mkdir(parents=True, exist_ok=True)
            for name in disk_files:
                (shader_dir / name).write_text("shader_type spatial;\n", encoding="utf-8")
            errors, warnings = check_harness_coverage(harness_text, shader_dir)
            haystack = " ".join(str(issue) for issue in errors) + " " + " ".join(
                str(issue) for issue in warnings)
            if expected is None:
                ok = not errors
            else:
                ok = expected in haystack
            if not ok:
                failures += 1
            print("[SELFTEST] harness %02d %-26s expected=%-30s %s"
                  % (index, case_name, expected or "<no error>",
                     "OK" if ok else "MISMATCH"))
            if not ok:
                for issue in errors:
                    print("[SELFTEST]     error: %s" % issue)
    if failures:
        print("[SELFTEST] FAIL: %d/%d harness cases did not behave as expected"
              % (failures, len(HARNESS_SELFTEST_CASES)))
        return False
    print("[SELFTEST] PASS: all %d harness cases behaved as expected"
          % len(HARNESS_SELFTEST_CASES))
    return True


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Static structural validator for Godot 4 .gdshader files")
    parser.add_argument("--check", action="store_true",
                        help="validate shader files (default: godot/shaders/*.gdshader)")
    parser.add_argument("--harness", action="store_true",
                        help="assert tests/test_shaders_compile.gd covers every .gdshader file")
    parser.add_argument("--self-test", action="store_true",
                        help="run the built-in illegal/legal shader assertion cases")
    parser.add_argument("files", nargs="*", help="explicit .gdshader files to validate")
    args = parser.parse_args(argv)

    if not args.check and not args.self_test and not args.files and not args.harness:
        args.check = True
        args.harness = True
    if args.check and not args.files:
        # A shader set that is not exercised on a Godot host is not verified, so
        # the default --check run always audits the headless harness too.
        args.harness = True

    print("STARFIELD // W11 STATIC GDSHADER VALIDATOR + W12 HEADLESS HARNESS COVERAGE")
    print("ENV-LIMITED: no Godot executable is available here, so shaders are NOT compiled;")
    print("             only static structural rules are verified. Compile once on a Godot host:")
    print("             godot --headless --path godot -s res://tests/test_shaders_compile.gd")
    overall = True

    if args.self_test:
        overall = run_self_test() and overall
        overall = run_harness_self_test() and overall

    if args.check or args.files:
        targets = [Path(f) for f in args.files] if args.files else resolve_default_targets()
        if not targets:
            print("[CHECK] FAIL: no .gdshader file found next to this tool")
            return 1
        file_results = []
        for path in targets:
            if not path.is_file():
                print("[CHECK] %s" % path)
                print("    result: FAIL (1 error(s), 0 warning(s))")
                print("    ERROR: 1: file not found")
                file_results.append(False)
                continue
            errors, warnings = validate_file(path)
            try:
                label = str(path.resolve().relative_to(Path(__file__).resolve().parents[2]))
            except ValueError:
                label = str(path)
            file_results.append(print_report(label, errors, warnings))
        passed = sum(1 for ok in file_results if ok)
        print("[CHECK] summary: %d/%d file(s) passed" % (passed, len(file_results)))
        if not all(file_results):
            overall = False

    if args.harness:
        overall = run_harness_check() and overall

    print("RESULT: %s" % ("PASS" if overall else "FAIL"))
    return 0 if overall else 1


if __name__ == "__main__":
    sys.exit(main())
