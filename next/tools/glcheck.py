#!/usr/bin/env python3
"""glcheck.py -- compile shaders inside a real WebGL context.

Pipeline
  node (type-stripping) -> programs.json
  tiny harness page    -> headless Chrome / Edge (ANGLE + SwiftShader)
  <pre id="result">    -> parsed JSON with per-stage compile / link / validate / glError

Every program carries both stage sources already prefixed with the same
preamble three.js would inject, so what gets compiled here is exactly what a
THREE.ShaderMaterial would hand to the driver.

Raises ShaderCheckError for environment problems; per-shader verdicts are data,
not exceptions, so the caller decides pass/fail.
"""

import html
import json
import os
import re
import shutil
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
NEXT_ROOT = os.path.dirname(HERE)
SHADER_DIR = os.path.join(NEXT_ROOT, "src", "shaders")
DUMP_TS = os.path.join(SHADER_DIR, "dump-programs.ts")
WORK_DIR = os.path.join(tempfile.gettempdir(), "sf_shader_verify")
DEFAULT_TSC = os.path.join(NEXT_ROOT, "node_modules", "typescript", "bin", "tsc")

NODE_CANDIDATES = [
    shutil.which("node"),
    r"D:\Program Files\nodejs\node.exe",
    r"C:\Program Files\nodejs\node.exe",
]

BROWSER_CANDIDATES = [
    ("chrome", [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]),
    ("edge", [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]),
]

HARNESS_JS = r"""
var programs = JSON.parse(document.getElementById('programs').textContent);
var canvas = document.createElement('canvas');
canvas.width = 8; canvas.height = 8;
var gl = canvas.getContext('webgl', {antialias: false, alpha: false, depth: true})
      || canvas.getContext('experimental-webgl');
var out = {webgl: false, results: []};
if (gl) {
  out.webgl = true;
  out.version = gl.getParameter(gl.VERSION);
  out.renderer = gl.getParameter(gl.RENDERER);
  var compile = function (type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    var ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS);
    return {sh: sh, ok: !!ok, log: gl.getShaderInfoLog(sh) || ''};
  };
  for (var i = 0; i < programs.length; i++) {
    var p = programs[i];
    gl.getError();  /* drain any stale error */
    var v = compile(gl.VERTEX_SHADER, p.vertex);
    var f = compile(gl.FRAGMENT_SHADER, p.fragment);
    var prog = gl.createProgram();
    gl.attachShader(prog, v.sh);
    gl.attachShader(prog, f.sh);
    gl.linkProgram(prog);
    var link = !!gl.getProgramParameter(prog, gl.LINK_STATUS);
    var linkLog = gl.getProgramInfoLog(prog) || '';
    var valid = false;
    if (link) {
      gl.validateProgram(prog);
      valid = !!gl.getProgramParameter(prog, gl.VALIDATE_STATUS);
    }
    var err = gl.getError();
    out.results.push({
      name: p.name,
      vert: v.ok, vertLog: v.log,
      frag: f.ok, fragLog: f.log,
      link: link, linkLog: linkLog,
      valid: valid, glError: err
    });
    gl.deleteProgram(prog);
    gl.deleteShader(v.sh);
    gl.deleteShader(f.sh);
  }
}
document.getElementById('result').textContent = JSON.stringify(out);
"""


class ShaderCheckError(RuntimeError):
    """Raised when the environment cannot run the pipeline at all."""


def find_node():
    for cand in NODE_CANDIDATES:
        if cand and os.path.isfile(cand):
            return cand
    return None


def find_browser(preferred=None):
    order = BROWSER_CANDIDATES
    if preferred:
        order = sorted(BROWSER_CANDIDATES, key=lambda kv: 0 if kv[0] == preferred else 1)
    for name, paths in order:
        for path in paths:
            if os.path.isfile(path):
                return name, path
    return None, None


def dump_programs(node):
    """Load the TypeScript modules with node's type-stripping and return the program list."""
    os.makedirs(WORK_DIR, exist_ok=True)
    out_path = os.path.join(WORK_DIR, "programs.json")
    tail = [DUMP_TS, out_path]
    attempts = [
        [node, "--no-warnings", "--experimental-strip-types"] + tail,
        [node, "--no-warnings", "--experimental-strip-types",
         "--experimental-transform-types"] + tail,
    ]
    last = None
    for cmd in attempts:
        proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                              errors="replace", cwd=SHADER_DIR, timeout=180)
        if proc.returncode == 0 and os.path.isfile(out_path):
            with open(out_path, "r", encoding="utf-8") as fh:
                return json.load(fh), (proc.stdout or "").strip()
        last = proc
    raise ShaderCheckError(
        "node could not load the TypeScript sources (need Node >= 22.6 with "
        "--experimental-strip-types). stderr: " + ((last.stderr or "").strip()[:400]))


def run_webgl(browser_path, programs):
    """Compile every program in headless Chrome/Edge and return the raw result dict."""
    os.makedirs(WORK_DIR, exist_ok=True)
    payload = json.dumps(programs).replace("</", "<\\/")
    page = (
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>sf shader verify</title>"
        "</head><body><pre id=\"result\">pending</pre>"
        "<script id=\"programs\" type=\"application/json\">" + payload + "</script>"
        "<script>" + HARNESS_JS + "</script></body></html>"
    )
    page_path = os.path.join(WORK_DIR, "harness.html")
    with open(page_path, "w", encoding="utf-8") as fh:
        fh.write(page)

    cmd = [
        browser_path,
        "--headless=new",
        "--disable-gpu",
        "--enable-unsafe-swiftshader",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--no-first-run",
        "--disable-extensions",
        "--disable-sync",
        "--mute-audio",
        "--hide-scrollbars",
        "--user-data-dir=" + os.path.join(WORK_DIR, "profile"),
        "--virtual-time-budget=5000",
        "--dump-dom",
        "file:///" + page_path.replace("\\", "/"),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=180)
    match = re.search(r'<pre id="result">(.*?)</pre>', proc.stdout or "", re.S)
    if not match:
        raise ShaderCheckError("harness produced no result element (browser stderr: "
                               + ((proc.stderr or "").strip()[:300]) + ")")
    result = json.loads(html.unescape(match.group(1)))
    if not result.get("webgl"):
        raise ShaderCheckError("headless browser has no WebGL context")
    return result


def typecheck(node, tsc, shader_dir):
    """Run tsc against the shader tsconfig. Returns (ok, text)."""
    proc = subprocess.run([node, tsc, "-p", os.path.join(shader_dir, "tsconfig.json")],
                          capture_output=True, text=True, encoding="utf-8", errors="replace")
    text = (proc.stdout or "") + (proc.stderr or "")
    return proc.returncode == 0, text.strip()
