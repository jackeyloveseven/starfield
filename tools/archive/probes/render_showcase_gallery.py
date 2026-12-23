#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Starfield showcase gallery factory  ->  tools/render_showcase_gallery.py

Drives the REAL starfield.html (file:// URL, no copy, never modified) with Playwright,
shoots several candidate frames per scene in two viewports (1920x1080 desktop and
1080x2400 phone), scores every frame with a fixed aesthetic heuristic and keeps only the
best frame per scene:

    score = 100 * (0.45 * subject_ratio + 0.30 * contrast + 0.25 * richness)

      subject_ratio : fraction of pixels that differ from the frame's dominant colour bin
                      (<=> how much of the frame is "subject", not empty background)
      contrast      : clip(luma stdev / 60, 0, 1)
      richness      : clip(16-bin luma histogram entropy / 4 bits, 0, 1)

    Ties are resolved in favour of the LATER candidate (later beats are usually the
    settled / post-animation frames).

Outputs (all under shots/showcase_v3/, which .gitignore already ignores):
    <viewport>_<scene>.png          winning frame, full resolution
    thumbs/<viewport>_<scene>.jpg   downscaled JPEG for the offline gallery
    manifest.json                   every winner + every candidate score + skip reasons
    gallery.html                    offline browsable gallery, relative image paths

Every game API is probed at runtime with typeof checks. If an API or DOM hook is absent
(e.g. the main file is being edited in parallel) the scene is SKIPPED with a printed
reason - it is never treated as a failure.

Usage:
    python tools/render_showcase_gallery.py                 # full run, both viewports
    python tools/render_showcase_gallery.py --self-test     # scoring self-test only, no browser
    python tools/render_showcase_gallery.py --viewports desktop
    python tools/render_showcase_gallery.py --out shots/showcase_v3
"""

from __future__ import annotations

import argparse
import hashlib
import html as _html
import io
import json
import math
import os
import sys
import time
import traceback

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# --------------------------------------------------------------------------------------
# paths / constants
# --------------------------------------------------------------------------------------

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(TOOLS_DIR)
HTML_PATH = os.path.join(REPO_ROOT, "starfield.html")
DEFAULT_OUT = os.path.join(REPO_ROOT, "shots", "showcase_v3")

CHROME_CANDIDATES = [
    os.environ.get("CHROME_PATH", ""),
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]

BROWSER_ARGS = [
    "--no-sandbox",
    "--mute-audio",
    "--hide-scrollbars",
    "--no-first-run",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
]

# The game stacks #landscape (2D canvas, opaque paint) above #sf-gpu-stage (WebGL stage).
# When the 2D layer paints an opaque veil the WebGL scene is hidden and every frame comes
# out black. We probe that at runtime, and only if a WebGL stage really exists we fade the
# veil so the real GPU scene can be photographed. Nothing on disk is touched.
VEIL_CSS = "#landscape{opacity:0 !important;}"

# scene tables ---------------------------------------------------------------------------

REGIONS = [
    (0, "近星海", "NEAR-STAR SEA"),
    (1, "星云带", "NEBULA BELT"),
    (2, "陨石带", "ASTEROID BELT"),
    (3, "星系核", "GALACTIC CORE"),
    (4, "事件视界", "EVENT HORIZON"),
]

WONDERS = [
    ("pulsar_jet", "中子星喷流", "PULSAR JET"),
    ("ice_meteor", "冰晶流星雨", "ICE METEOR STREAM"),
    ("dyson_ring", "戴森环", "DYSON RING"),
]

PANELS = [
    ("codex", "星图手札 · 天体图鉴", "CELESTIAL CODEX"),
    ("hangar", "舰队折纸坞", "FLEET HANGAR"),
    ("photo", "深空摄影工坊", "PHOTO MODE"),
    ("settings", "设置抽屉", "SETTINGS DRAWER"),
]

VIEWPORTS = [
    {
        "id": "desktop",
        "label": "Desktop 1920x1080",
        "width": 1920,
        "height": 1080,
        "is_mobile": False,
        "has_touch": False,
        "thumb_w": 760,
    },
    {
        "id": "mobile",
        "label": "Phone 1080x2400 (coarse pointer)",
        "width": 1080,
        "height": 2400,
        "is_mobile": True,
        "has_touch": True,
        "thumb_w": 430,
    },
]

BEATS = {
    "panorama_intro": 2,
    "panorama_flight": 3,
    "wonder": 4,
    "codex": 3,
    "hangar": 2,
    "photo": 3,
    "settings": 2,
}

CONTRAST_REF = 60.0   # luma stdev that counts as "fully contrasty"
ENTROPY_BITS = 4.0    # log2(16) -> max entropy of a 16-bin luma histogram
W_SUBJECT, W_CONTRAST, W_RICHNESS = 0.45, 0.30, 0.25

# --------------------------------------------------------------------------------------
# aesthetic scoring (numpy)
# --------------------------------------------------------------------------------------


def _np():
    import numpy as np

    return np


def analyse(png_bytes: bytes) -> dict:
    """Measure one PNG frame and return its metrics + heuristic score."""
    np = _np()
    from PIL import Image

    im = Image.open(io.BytesIO(png_bytes))
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGB")
    rgb = np.asarray(im.convert("RGB"), dtype=np.float32)

    luma = rgb[:, :, 0] * 0.2126 + rgb[:, :, 1] * 0.7152 + rgb[:, :, 2] * 0.0722

    luma_mean = float(luma.mean())
    luma_p99 = float(np.percentile(luma, 99.0))
    luma_stdev = float(luma.std())

    bins = np.clip((luma * (16.0 / 256.0)).astype(np.int32), 0, 15).ravel()
    hist = np.bincount(bins, minlength=16).astype(np.float64)
    total = float(hist.sum()) or 1.0
    prob = hist / total
    nz = prob[prob > 0.0]
    entropy16 = float(-(nz * np.log2(nz)).sum())

    # subject ratio: pixels whose colour leaves the dominant (background) 5-5-5 bin
    q = (rgb * (32.0 / 256.0)).astype(np.int32)
    q = np.clip(q, 0, 31)
    key = (q[:, :, 0] << 10) | (q[:, :, 1] << 5) | q[:, :, 2]
    counts = np.bincount(key.ravel(), minlength=32768)
    mode_key = int(counts.argmax())
    br, bg, bb = (mode_key >> 10) & 31, (mode_key >> 5) & 31, mode_key & 31
    dev = np.maximum(
        np.maximum(np.abs(q[:, :, 0] - br), np.abs(q[:, :, 1] - bg)),
        np.abs(q[:, :, 2] - bb),
    )
    subject_ratio = float((dev > 2).mean())

    metrics = {
        "width": int(rgb.shape[1]),
        "height": int(rgb.shape[0]),
        "luma_mean": round(luma_mean, 3),
        "luma_p99": round(luma_p99, 3),
        "luma_stdev": round(luma_stdev, 3),
        "entropy16": round(entropy16, 4),
        "subject_ratio": round(subject_ratio, 4),
    }
    metrics["score"] = score_from_metrics(metrics)
    return metrics


def score_from_metrics(metrics: dict) -> float:
    """Deterministic heuristic score in [0, 100]. A black frame scores exactly 0."""
    contrast = min(1.0, max(0.0, float(metrics.get("luma_stdev", 0.0)) / CONTRAST_REF))
    richness = min(1.0, max(0.0, float(metrics.get("entropy16", 0.0)) / ENTROPY_BITS))
    subject = min(1.0, max(0.0, float(metrics.get("subject_ratio", 0.0))))
    score = 100.0 * (W_SUBJECT * subject + W_CONTRAST * contrast + W_RICHNESS * richness)
    return round(score, 3)


def pick_best(candidates: list) -> int:
    """Index of the best candidate. Ties go to the LATER frame (>= keeps scanning)."""
    if not candidates:
        raise ValueError("pick_best() needs at least one candidate")
    best = 0
    for i in range(1, len(candidates)):
        if float(candidates[i]["metrics"]["score"]) >= float(candidates[best]["metrics"]["score"]):
            best = i
    return best


# --------------------------------------------------------------------------------------
# self-test: synthetic frames, no browser
# --------------------------------------------------------------------------------------


def _png_bytes(arr) -> bytes:
    from PIL import Image

    return_bytes = None
    buf = io.BytesIO()
    Image.fromarray(arr.astype("uint8"), mode="RGB").save(buf, format="PNG")
    return_bytes = buf.getvalue()
    return return_bytes


def _synthetic_black(w=640, h=360):
    np = _np()
    return np.zeros((h, w, 3), dtype=np.float32)


def _synthetic_good(w=640, h=360):
    """A 'good shot': coloured gradient sky + horizon glow + bright core + stars."""
    np = _np()
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    ny, nx = yy / max(1.0, h - 1.0), xx / max(1.0, w - 1.0)

    r = 40.0 + 150.0 * (1.0 - ny) + 40.0 * nx
    g = 25.0 + 120.0 * (1.0 - ny) + 90.0 * nx
    b = 90.0 + 140.0 * ny + 30.0 * (1.0 - nx)
    arr = np.stack([r, g, b], axis=-1)

    core = np.exp(-(((nx - 0.62) ** 2 + (ny - 0.42) ** 2) / (2.0 * 0.085 ** 2)))
    arr += core[:, :, None] * np.array([200.0, 210.0, 185.0], dtype=np.float32)

    horizon = np.exp(-(((ny - 0.78) ** 2) / (2.0 * 0.03 ** 2)))
    arr += horizon[:, :, None] * np.array([170.0, 140.0, 90.0], dtype=np.float32)

    rng = np.random.default_rng(20260311)
    stars = rng.random((h, w)) > 0.9985
    arr[stars] = 245.0
    return np.clip(arr, 0.0, 255.0)


def _synthetic_flat_grey(w=640, h=360, value=128):
    np = _np()
    return np.full((h, w, 3), float(value), dtype=np.float32)


def self_test() -> int:
    print("=== SELF-TEST: aesthetic heuristic ===")
    failures = []

    def check(name, cond, detail=""):
        status = "PASS" if cond else "FAIL"
        print("  [%s] %s%s" % (status, name, ("  " + detail) if detail else ""))
        if not cond:
            failures.append(name)

    black = analyse(_png_bytes(_synthetic_black()))
    good = analyse(_png_bytes(_synthetic_good()))
    grey = analyse(_png_bytes(_synthetic_flat_grey()))

    print("  black : " + json.dumps(black, ensure_ascii=False))
    print("  good  : " + json.dumps(good, ensure_ascii=False))
    print("  grey  : " + json.dumps(grey, ensure_ascii=False))

    check(
        "black frame scores exactly 0.0",
        abs(black["score"]) < 1e-9,
        "score=%s" % black["score"],
    )
    check(
        "black frame: subject_ratio==0 and luma_stdev==0",
        black["subject_ratio"] == 0.0 and black["luma_stdev"] == 0.0,
        "subject=%s stdev=%s" % (black["subject_ratio"], black["luma_stdev"]),
    )
    check(
        "good frame scores well above black",
        good["score"] > 25.0 and good["score"] > black["score"],
        "good=%s black=%s" % (good["score"], black["score"]),
    )
    check(
        "flat grey frame ranks below the good frame",
        grey["score"] < good["score"],
        "grey=%s good=%s" % (grey["score"], good["score"]),
    )

    cand_black = {"metrics": black}
    cand_good = {"metrics": good}
    check(
        "pick_best([black, good]) -> 1",
        pick_best([cand_black, cand_good]) == 1,
    )
    check(
        "pick_best([good, black]) -> 0",
        pick_best([cand_good, cand_black]) == 0,
    )
    check(
        "tie on identical frames resolves to the LATER frame",
        pick_best([dict(cand_good), dict(cand_good)]) == 1,
    )
    check(
        "three-way tie resolves to the last frame",
        pick_best([dict(cand_good), dict(cand_good), dict(cand_good)]) == 2,
    )
    check(
        "score_from_metrics is monotonic in subject_ratio",
        score_from_metrics({"subject_ratio": 0.8, "luma_stdev": 40.0, "entropy16": 3.0})
        > score_from_metrics({"subject_ratio": 0.2, "luma_stdev": 40.0, "entropy16": 3.0}),
    )

    if failures:
        print("=== SELF-TEST FAILED: %d assertion(s) ===" % len(failures))
        return 1
    print("=== SELF-TEST PASSED: %d assertions ===" % 9)
    return 0


# --------------------------------------------------------------------------------------
# JS helpers injected into the page
# --------------------------------------------------------------------------------------

JS_PROBE_BOOT = r"""
() => {
  const S = window.Starfield || null;
  const out = {
    starfield: typeof S === 'object' && S !== null,
    hasState: !!(S && typeof S.getState === 'function'),
    hasSeek: !!(S && typeof S.seek === 'function'),
    hasToggleCodex: !!(S && typeof S.toggleCodex === 'function'),
    hasToggleSettings: !!(S && typeof S.toggleSettings === 'function'),
    hasTogglePhoto: !!(S && typeof S.togglePhoto === 'function'),
    hasCloseModal: !!(S && typeof S.closeModal === 'function'),
    hasAim: !!(S && typeof S.rotateCamera === 'function' && typeof S.project === 'function'),
    glEngine: !!(window.StarfieldGPURendererV3 && window.StarfieldGPURendererV3.cam),
    glFailed: !!(window.StarfieldGPURendererV3 && window.StarfieldGPURendererV3.failed),
    events3d: !!(window.StarfieldSpaceEvents3D && typeof window.StarfieldSpaceEvents3D.force === 'function'),
    codex: !!(window.Codex && typeof window.Codex.open === 'function'),
    fleet: !!(window.FleetCustomizer && typeof window.FleetCustomizer.open === 'function'),
    photoStudio: !!(window.PhotoStudio && typeof window.PhotoStudio.open === 'function'),
    debrief: !!(window.StarfieldDebrief && typeof window.StarfieldDebrief.hide === 'function'),
    destinations: document.querySelectorAll('.destination[data-region]').length,
    begin: !!document.getElementById('begin'),
    beginDisabled: (function(){ const b=document.getElementById('begin'); return !!(b && b.disabled); })(),
    landscape: !!document.getElementById('landscape'),
    gpuStage: !!document.getElementById('sf-gpu-stage'),
    settingsDrawer: !!document.getElementById('settings-drawer'),
    codexCards: document.querySelectorAll('.codex-card').length,
    isMobileDevice: !!window._isMobileDevice,
    vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio
  };
  return out;
}
"""

JS_HIDE_TRANSIENT = r"""
() => {
  const done = [];
  try {
    if (window.StarfieldDebrief && typeof window.StarfieldDebrief.hide === 'function') {
      window.StarfieldDebrief.hide(); done.push('StarfieldDebrief.hide');
    }
  } catch (e) {}
  const el = document.getElementById('sf-debrief');
  if (el) { el.style.display = 'none'; el.classList.remove('open'); done.push('sf-debrief'); }
  return done;
}
"""

JS_SCENE_STATE = r"""
() => {
  const S = window.Starfield;
  const out = { region: null, travel: null, gpu: null, fps: null, started: null, departing: null };
  try {
    const st = S.getState();
    out.travel = (typeof st.travel === 'number') ? Math.round(st.travel) : null;
    out.gpu = st.gpu || null;
    out.fps = st.fps || null;
    out.started = !!st.started;
    out.departing = !!st.departing;
    out.travelRaw = st.travel;
  } catch (e) {}
  return out;
}
"""

JS_CLICK_REGION = r"""
(r) => {
  const btn = document.querySelector('.destination[data-region="' + r + '"]');
  if (!btn) return { ok: false, reason: 'no .destination[data-region="' + r + '"]' };
  btn.click();
  return { ok: true, label: (btn.textContent || '').trim() };
}
"""

JS_START_FLIGHT = r"""
() => {
  const b = document.getElementById('begin');
  if (!b) return { ok: false, reason: 'no #begin button' };
  if (b.disabled) return { ok: false, reason: '#begin is disabled' };
  b.click();
  return { ok: true };
}
"""

JS_SKIP_DEPARTURE = r"""
() => {
  const S = window.Starfield;
  if (!S || typeof S.seek !== 'function' || typeof S.getState !== 'function') {
    return { skipped: false, reason: 'no seek API' };
  }
  let i = 0, st = null;
  for (; i < 30; i++) {
    st = S.getState();
    if (!st.departing) break;
    S.seek(1.0);
  }
  return { skipped: true, steps: i, departing: !!S.getState().departing };
}
"""

JS_ADVANCE = r"""
(d) => { try { if (window.Starfield && typeof window.Starfield.seek === 'function') window.Starfield.seek(d); } catch (e) {} return true; }
"""

JS_FORCE_WONDER = r"""
(kind) => {
  const E = window.StarfieldSpaceEvents3D;
  if (!E || typeof E.force !== 'function') return { ok: false, reason: 'StarfieldSpaceEvents3D.force missing' };
  let ret = null;
  try { ret = E.force(kind); } catch (e) { return { ok: false, reason: 'force() threw: ' + String(e).slice(0, 120) }; }
  const state = (typeof E.state === 'function') ? E.state() : null;
  const wonder = window.__sfForceWonder ? window.__sfForceWonder.data : null;
  return { ok: !!(ret && ret.ok), ret: ret, state: state, wonder: wonder ? { x: wonder.x, y: wonder.y, z: wonder.z, r: wonder.r } : null };
}
"""

JS_CLEAR_WONDER = r"""
() => { try { if (window.StarfieldSpaceEvents3D && window.StarfieldSpaceEvents3D.clear) window.StarfieldSpaceEvents3D.clear(); } catch (e) {} return true; }
"""

JS_OPEN_CODEX = r"""
() => {
  const S = window.Starfield || {};
  let via = null;
  try {
    if (typeof S.toggleCodex === 'function') { S.toggleCodex(true); via = 'Starfield.toggleCodex(true)'; }
    else if (window.Codex && typeof window.Codex.open === 'function') { window.Codex.open(); via = 'Codex.open()'; }
  } catch (e) { return { ok: false, reason: 'open threw: ' + String(e).slice(0, 120) }; }
  if (!via) return { ok: false, reason: 'no toggleCodex / Codex.open' };
  const modal = document.getElementById('codex-modal');
  return { ok: true, via: via, cls: modal ? modal.className : null, cards: document.querySelectorAll('.codex-card').length };
}
"""

JS_CLICK_CODEX_CARD = r"""
() => {
  const cards = Array.from(document.querySelectorAll('.codex-card'));
  if (!cards.length) return { ok: false, reason: 'no .codex-card rendered' };
  const card = cards.find(c => !c.classList.contains('locked')) || cards[0];
  const idx = cards.indexOf(card);
  card.click();
  let preview = null;
  try { const cv = document.getElementById('codex-preview-canvas'); if (cv) preview = { w: cv.width, h: cv.height }; } catch (e) {}
  return { ok: true, clicked: idx, cards: cards.length, locked: cards.filter(c => c.classList.contains('locked')).length, preview: preview };
}
"""

JS_OPEN_HANGAR = r"""
() => {
  const F = window.FleetCustomizer;
  if (!F || typeof F.open !== 'function') return { ok: false, reason: 'FleetCustomizer.open missing' };
  try { F.open(); } catch (e) { return { ok: false, reason: 'open threw: ' + String(e).slice(0, 120) }; }
  const m = document.getElementById('hangar-modal');
  return { ok: true, via: 'FleetCustomizer.open()', cls: m ? m.className : null };
}
"""

JS_CLOSE_HANGAR = r"""
() => { try { if (window.FleetCustomizer && typeof window.FleetCustomizer.close === 'function') window.FleetCustomizer.close(); } catch (e) {} return true; }
"""

JS_OPEN_PHOTO = r"""
() => {
  const P = window.PhotoStudio;
  const S = window.Starfield || {};
  let via = null;
  try {
    if (P && typeof P.open === 'function') { P.open(); via = 'PhotoStudio.open()'; }
    else if (typeof S.togglePhoto === 'function') { S.togglePhoto(true); via = 'Starfield.togglePhoto(true)'; }
  } catch (e) { return { ok: false, reason: 'open threw: ' + String(e).slice(0, 120) }; }
  if (!via) return { ok: false, reason: 'PhotoStudio.open / Starfield.togglePhoto missing' };
  return { ok: true, via: via, ui: !!document.getElementById('photo-ui') };
}
"""

JS_CLOSE_PHOTO = r"""
() => { try { if (window.PhotoStudio && typeof window.PhotoStudio.close === 'function') window.PhotoStudio.close(); } catch (e) {} return true; }
"""

JS_OPEN_SETTINGS = r"""
() => {
  const S = window.Starfield || {};
  let via = null;
  try {
    if (typeof S.toggleSettings === 'function') { S.toggleSettings(true); via = 'Starfield.toggleSettings(true)'; }
  } catch (e) { return { ok: false, reason: 'toggleSettings threw: ' + String(e).slice(0, 120) }; }
  if (!via) return { ok: false, reason: 'Starfield.toggleSettings missing' };
  const d = document.getElementById('settings-drawer');
  if (!d) return { ok: false, reason: '#settings-drawer missing' };
  return { ok: true, via: via, cls: d.className };
}
"""

JS_CLOSE_ALL_MODALS = r"""
() => {
  const log = [];
  try { if (window.PhotoStudio && typeof window.PhotoStudio.close === 'function') { window.PhotoStudio.close(); log.push('photo.close'); } } catch (e) {}
  try { if (window.FleetCustomizer && typeof window.FleetCustomizer.close === 'function') { window.FleetCustomizer.close(); log.push('hangar.close'); } } catch (e) {}
  try { const S = window.Starfield; if (S && typeof S.closeModal === 'function') { S.closeModal(); log.push('closeModal'); } } catch (e) {}
  return log;
}
"""

# --------------------------------------------------------------------------------------
# browser studio
# --------------------------------------------------------------------------------------


def _sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def find_chrome() -> str:
    for cand in CHROME_CANDIDATES:
        if cand and os.path.isfile(cand):
            return cand
    return ""


class Studio:
    """One browser for the whole run; one context per viewport."""

    def __init__(self, out_dir: str, verbose: bool = True):
        self.out_dir = out_dir
        self.verbose = verbose
        self.records = []
        self.skips = []
        self.boot_notes = {}

    # -- logging -------------------------------------------------------------------
    def log(self, msg: str) -> None:
        if self.verbose:
            print(msg, flush=True)

    # -- page plumbing -------------------------------------------------------------
    def make_context(self, browser, view: dict):
        opts = {
            "viewport": {"width": view["width"], "height": view["height"]},
            "device_scale_factor": 1,
        }
        if view["is_mobile"]:
            opts["is_mobile"] = True
            opts["has_touch"] = True
        return browser.new_context(**opts)

    def open_page(self, ctx, view: dict, timeout_ms: int = 180000):
        page = ctx.new_page()
        t0 = time.time()
        page.goto("file:///" + HTML_PATH.replace("\\", "/"), wait_until="load", timeout=timeout_ms)
        page.wait_for_timeout(2600)
        boot = page.evaluate(JS_PROBE_BOOT)
        boot["load_s"] = round(time.time() - t0, 2)
        mode, mode_metrics = self.decide_capture_mode(page, boot)
        boot["capture_mode"] = mode
        boot["capture_mode_probe"] = mode_metrics
        return page, boot

    def decide_capture_mode(self, page, boot: dict):
        """Adaptive: keep the page as shipped unless the 2D veil hides the WebGL stage."""
        png = page.screenshot()
        base = analyse(png)
        if base["luma_mean"] >= 12.0:
            return "native", {"native": base}
        if not (boot.get("glEngine") and not boot.get("glFailed") and boot.get("landscape")):
            return "native", {"native": base}
        page.add_style_tag(content=VEIL_CSS)
        page.wait_for_timeout(620)
        veiled = analyse(page.screenshot())
        if veiled["luma_mean"] >= 20.0:
            self.log(
                "  render probe: 2D veil hides the WebGL stage (native luma_mean=%.1f) -> "
                "capturing the GPU stage (luma_mean=%.1f)"
                % (base["luma_mean"], veiled["luma_mean"])
            )
            return "gpu-stage", {"native": base, "gpu_stage": veiled}
        page.add_style_tag(content="#landscape{opacity:1 !important;}")
        return "native", {"native": base, "gpu_stage": veiled}

    def hide_transient(self, page) -> None:
        try:
            page.evaluate(JS_HIDE_TRANSIENT)
        except Exception:
            pass

    def scene_state(self, page) -> dict:
        try:
            return page.evaluate(JS_SCENE_STATE)
        except Exception:
            return {}

    # -- capture -------------------------------------------------------------------
    def capture(self, page, scene_key: str, beats: int, gap_ms: int = 620, seek_step: float = 0.0):
        cands = []
        for i in range(beats):
            if i > 0:
                page.wait_for_timeout(gap_ms)
            self.hide_transient(page)
            page.wait_for_timeout(60)
            png = page.screenshot()
            metrics = analyse(png)
            cands.append({"idx": i, "png": png, "metrics": metrics})
            if seek_step and i < beats - 1:
                try:
                    page.evaluate(JS_ADVANCE, seek_step)
                except Exception:
                    pass
        return cands

    def save_scene(self, view, scene, cands, params, extra=None) -> dict:
        from PIL import Image

        bi = pick_best(cands)
        winner = cands[bi]
        fname = "%s_%s.png" % (view["id"], scene["file_key"])
        fpath = os.path.join(self.out_dir, fname)
        with open(fpath, "wb") as fh:
            fh.write(winner["png"])

        thumb_dir = os.path.join(self.out_dir, "thumbs")
        os.makedirs(thumb_dir, exist_ok=True)
        tname = "%s_%s.jpg" % (view["id"], scene["file_key"])
        tpath = os.path.join(thumb_dir, tname)
        im = Image.open(io.BytesIO(winner["png"])).convert("RGB")
        tw = int(view["thumb_w"])
        tw = min(tw, im.width)
        th = max(1, int(round(im.height * (tw / float(im.width)))))
        im.resize((tw, th), Image.LANCZOS).save(tpath, format="JPEG", quality=84, optimize=True)

        record = {
            "viewport": view["id"],
            "viewport_label": view["label"],
            "scene": scene["scene"],
            "key": scene["key"],
            "title": scene["title"],
            "title_en": scene["title_en"],
            "image": fname,
            "thumb": "thumbs/" + tname,
            "bytes": os.path.getsize(fpath),
            "metrics": winner["metrics"],
            "score": winner["metrics"]["score"],
            "best_beat": bi,
            "beats": len(cands),
            "candidates": [
                {
                    "beat": i,
                    "score": c["metrics"]["score"],
                    "luma_mean": c["metrics"]["luma_mean"],
                    "luma_stdev": c["metrics"]["luma_stdev"],
                    "entropy16": c["metrics"]["entropy16"],
                    "subject_ratio": c["metrics"]["subject_ratio"],
                }
                for i, c in enumerate(cands)
            ],
            "params": params,
        }
        if extra:
            record["detail"] = extra
        self.records.append(record)
        self.log(
            "  [%s] %-22s OK   best beat %d/%d  score %6.2f  mean %6.2f  p99 %6.1f  stdev %5.2f  H16 %4.2f  -> %s"
            % (
                view["id"],
                scene["key"],
                bi + 1,
                len(cands),
                record["score"],
                winner["metrics"]["luma_mean"],
                winner["metrics"]["luma_p99"],
                winner["metrics"]["luma_stdev"],
                winner["metrics"]["entropy16"],
                fname,
            )
        )
        return record

    def skip(self, view, scene, reason: str) -> None:
        entry = {
            "viewport": view["id"],
            "scene": scene["scene"],
            "key": scene["key"],
            "title": scene["title"],
            "reason": reason,
        }
        self.skips.append(entry)
        self.log("  [%s] %-22s SKIP  %s" % (view["id"], scene["key"], reason))


# --------------------------------------------------------------------------------------
# scene runners
# --------------------------------------------------------------------------------------


def _scene_panorama(region, cn, en):
    return {
        "scene": "panorama",
        "key": "region%d" % region,
        "file_key": "region%d" % region,
        "title": "%s · 起航点全景" % cn,
        "title_en": "%s · LAUNCH PANORAMA" % en,
        "region": region,
    }


def _scene_wonder(kind, cn, en):
    return {
        "scene": "wonder",
        "key": kind,
        "file_key": "wonder_" + kind,
        "title": "%s · 深空奇观" % cn,
        "title_en": "%s · DEEP SPACE WONDER" % en,
        "wonder": kind,
    }


def _scene_panel(key, cn, en):
    return {
        "scene": "panel",
        "key": key,
        "file_key": key,
        "title": cn,
        "title_en": en,
    }


def run_viewport(studio: Studio, browser, view: dict) -> dict:
    ctx = studio.make_context(browser, view)
    info = {"id": view["id"], "label": view["label"], "boot": None, "live_boot": None}
    live_page = None
    live_boot = None

    # ---- 1) five launch panoramas (fresh page per region: the destination buttons
    #         only exist on the intro screen) ----
    studio.log("--- [%s] launch panoramas (5 regions) ---" % view["id"])
    for region, cn, en in REGIONS:
        scene = _scene_panorama(region, cn, en)
        page = None
        try:
            page, boot = studio.open_page(ctx, view)
            if info["boot"] is None:
                info["boot"] = {k: boot[k] for k in ("load_s", "capture_mode", "starfield", "glEngine", "events3d", "vw", "vh", "isMobileDevice") if k in boot}

            clicked = page.evaluate(JS_CLICK_REGION, region)
            if not clicked.get("ok"):
                studio.skip(view, scene, clicked.get("reason", "destination button missing"))
                page.close()
                continue

            params = {
                "region": region,
                "button": '.destination[data-region="%d"]' % region,
                "region_label": clicked.get("label"),
                "capture_mode": boot["capture_mode"],
                "viewport_px": [boot["vw"], boot["vh"]],
            }

            # intro beats (right after the destination click)
            page.wait_for_timeout(760)
            cands = studio.capture(page, "panorama_intro", BEATS["panorama_intro"], gap_ms=900)
            intro_n = len(cands)

            started = page.evaluate(JS_START_FLIGHT)
            if not started.get("ok"):
                # keep the intro frames, but mark why the flight part is missing
                final = studio.save_scene(
                    view,
                    scene,
                    cands,
                    {**params, "phase": "intro", "note": started.get("reason", "flight not started")},
                    extra={"intro_frames": intro_n, "flight_frames": 0, "flight_start": started},
                )
                studio.log("    note: %s" % started.get("reason", "flight not started"))
                page.close()
                continue

            page.wait_for_timeout(1500)
            depart = page.evaluate(JS_SKIP_DEPARTURE)
            page.wait_for_timeout(900)
            flight = studio.capture(page, "panorama_flight", BEATS["panorama_flight"], gap_ms=720, seek_step=0.55)
            cands.extend(flight)

            state = studio.scene_state(page)
            params.update(
                {
                    "phase": "intro+flight",
                    "departure_skip": depart,
                    "travel": state.get("travel"),
                    "gpu": state.get("gpu"),
                    "fps": state.get("fps"),
                }
            )
            studio.save_scene(
                view,
                scene,
                cands,
                params,
                extra={"intro_frames": intro_n, "flight_frames": len(flight), "flight_start": started},
            )

            if region == 0:
                live_page, live_boot = page, boot
            else:
                page.close()
        except Exception as exc:  # never FAIL the run for one scene
            studio.skip(view, scene, "exception: %s" % str(exc).splitlines()[0][:180])
            try:
                if page is not None and region != 0:
                    page.close()
            except Exception:
                pass
            continue

    # ---- 2) the deep space wonders need a live GPU scene ----
    if live_page is None:
        try:
            live_page, live_boot = studio.open_page(ctx, view)
            studio.log("--- [%s] live flight page re-opened for wonders / panels ---" % view["id"])
            r = live_page.evaluate(JS_CLICK_REGION, 0)
            if r.get("ok"):
                st = live_page.evaluate(JS_START_FLIGHT)
                if st.get("ok"):
                    live_page.wait_for_timeout(1600)
                    live_page.evaluate(JS_SKIP_DEPARTURE)
                    live_page.wait_for_timeout(900)
        except Exception as exc:
            live_page = None
            studio.log("  live page unavailable: %s" % str(exc).splitlines()[0][:160])
    info["live_boot"] = live_boot

    studio.log("--- [%s] deep space wonders (StarfieldSpaceEvents3D.force) ---" % view["id"])
    if live_page is None:
        for kind, cn, en in WONDERS:
            studio.skip(view, _scene_wonder(kind, cn, en), "no live game page could be opened")
    else:
        boot = live_page.evaluate(JS_PROBE_BOOT)
        for kind, cn, en in WONDERS:
            scene = _scene_wonder(kind, cn, en)
            if not boot.get("events3d"):
                studio.skip(
                    view,
                    scene,
                    "window.StarfieldSpaceEvents3D.force is not a function (API absent at runtime)",
                )
                continue
            if not boot.get("glEngine"):
                studio.skip(
                    view,
                    scene,
                    "window.StarfieldGPURendererV3.cam absent (no WebGL stage) - force() would return {ok:false,reason:'no engine'}",
                )
                continue
            try:
                forced = live_page.evaluate(JS_FORCE_WONDER, kind)
                if not forced.get("ok"):
                    studio.skip(view, scene, "force('%s') returned ok=false: %s" % (kind, json.dumps(forced.get("ret"), ensure_ascii=False)))
                    continue
                live_page.wait_for_timeout(1500)
                cands = studio.capture(live_page, "wonder", BEATS["wonder"], gap_ms=760, seek_step=0.42)
                active = (forced.get("state") or {}).get("active", {})
                state = studio.scene_state(live_page)
                studio.save_scene(
                    view,
                    scene,
                    cands,
                    {
                        "wonder": kind,
                        "api": "window.StarfieldSpaceEvents3D.force(%r)" % kind,
                        "force_return": forced.get("ret"),
                        "active_after_force": active,
                        "wonder_world": forced.get("wonder"),
                        "capture_mode": boot_modes(boot, live_boot),
                        "travel": state.get("travel"),
                        "gpu": state.get("gpu"),
                        "fps": state.get("fps"),
                    },
                )
                live_page.evaluate(JS_CLEAR_WONDER)
                live_page.wait_for_timeout(400)
            except Exception as exc:
                studio.skip(view, scene, "exception: %s" % str(exc).splitlines()[0][:180])

    # ---- 3) codex panel + card preview ----
    studio.log("--- [%s] codex panel + card preview ---" % view["id"])
    codex_scene = _scene_panel("codex", "星图手札 · 天体图鉴", "CELESTIAL CODEX")
    if live_page is None:
        studio.skip(view, codex_scene, "no live game page could be opened")
    else:
        try:
            opened = live_page.evaluate(JS_OPEN_CODEX)
            if not opened.get("ok"):
                studio.skip(view, codex_scene, opened.get("reason", "codex could not be opened"))
            else:
                live_page.wait_for_timeout(1100)
                cands = studio.capture(live_page, "codex", 1, gap_ms=700)
                card = live_page.evaluate(JS_CLICK_CODEX_CARD)
                if card.get("ok"):
                    live_page.wait_for_timeout(1300)
                    cands.extend(studio.capture(live_page, "codex", BEATS["codex"] - 1, gap_ms=900))
                else:
                    studio.log("    note: %s" % card.get("reason", "card click failed"))
                state = studio.scene_state(live_page)
                studio.save_scene(
                    view,
                    codex_scene,
                    cands,
                    {
                        "panel": "codex",
                        "api": opened.get("via"),
                        "modal_class": opened.get("cls"),
                        "cards": card.get("cards"),
                        "locked_cards": card.get("locked"),
                        "clicked_card": card.get("clicked"),
                        "preview_canvas": card.get("preview"),
                        "capture_mode": boot_modes(boot=None, boot2=live_boot),
                        "travel": state.get("travel"),
                    },
                    extra={"card_click": card},
                )
                live_page.evaluate(JS_CLOSE_ALL_MODALS)
                live_page.wait_for_timeout(700)
        except Exception as exc:
            studio.skip(view, codex_scene, "exception: %s" % str(exc).splitlines()[0][:180])

    # ---- 4) hangar ----
    studio.log("--- [%s] hangar / photo studio / settings drawer ---" % view["id"])
    hangar_scene = _scene_panel("hangar", "舰队折纸坞 · 舰体与尾迹定制", "FLEET ORIGAMI HANGAR")
    if live_page is None:
        studio.skip(view, hangar_scene, "no live game page could be opened")
    else:
        try:
            probe = live_page.evaluate(JS_PROBE_BOOT)
            if not probe.get("fleet"):
                studio.skip(view, hangar_scene, "window.FleetCustomizer.open is not a function (API absent at runtime)")
            else:
                opened = live_page.evaluate(JS_OPEN_HANGAR)
                if not opened.get("ok"):
                    studio.skip(view, hangar_scene, opened.get("reason", "hangar could not be opened"))
                else:
                    live_page.wait_for_timeout(1700)
                    cands = studio.capture(live_page, "hangar", BEATS["hangar"], gap_ms=1000)
                    studio.save_scene(
                        view,
                        hangar_scene,
                        cands,
                        {
                            "panel": "hangar",
                            "api": opened.get("via"),
                            "modal_class": opened.get("cls"),
                            "capture_mode": boot_modes(boot=None, boot2=live_boot),
                        },
                    )
                live_page.evaluate(JS_CLOSE_HANGAR)
                live_page.evaluate(JS_CLOSE_ALL_MODALS)
                live_page.wait_for_timeout(800)
        except Exception as exc:
            studio.skip(view, hangar_scene, "exception: %s" % str(exc).splitlines()[0][:180])

    # ---- 5) photo studio (the wallpaper workshop) ----
    photo_scene = _scene_panel("photo", "深空摄影工坊 · 壁纸取景", "DEEP SPACE PHOTO STUDIO")
    if live_page is None:
        studio.skip(view, photo_scene, "no live game page could be opened")
    else:
        try:
            probe = live_page.evaluate(JS_PROBE_BOOT)
            if not (probe.get("photoStudio") or probe.get("hasTogglePhoto")):
                studio.skip(view, photo_scene, "PhotoStudio.open / Starfield.togglePhoto is not a function (API absent at runtime)")
            else:
                opened = live_page.evaluate(JS_OPEN_PHOTO)
                if not opened.get("ok"):
                    studio.skip(view, photo_scene, opened.get("reason", "photo mode could not be opened"))
                else:
                    live_page.wait_for_timeout(1500)
                    cands = studio.capture(live_page, "photo", BEATS["photo"], gap_ms=950, seek_step=0.35)
                    studio.save_scene(
                        view,
                        photo_scene,
                        cands,
                        {
                            "panel": "photo",
                            "api": opened.get("via"),
                            "photo_ui": opened.get("ui"),
                            "capture_mode": boot_modes(boot=None, boot2=live_boot),
                        },
                    )
                live_page.evaluate(JS_CLOSE_PHOTO)
                live_page.evaluate(JS_CLOSE_ALL_MODALS)
                live_page.wait_for_timeout(900)
        except Exception as exc:
            studio.skip(view, photo_scene, "exception: %s" % str(exc).splitlines()[0][:180])

    # ---- 6) settings drawer ----
    settings_scene = _scene_panel("settings", "设置抽屉 · 音频混音与画质", "SETTINGS DRAWER")
    if live_page is None:
        studio.skip(view, settings_scene, "no live game page could be opened")
    else:
        try:
            probe = live_page.evaluate(JS_PROBE_BOOT)
            if not (probe.get("hasToggleSettings") and probe.get("settingsDrawer")):
                studio.skip(
                    view,
                    settings_scene,
                    "Starfield.toggleSettings or #settings-drawer missing (API absent at runtime)",
                )
            else:
                opened = live_page.evaluate(JS_OPEN_SETTINGS)
                if not opened.get("ok"):
                    studio.skip(view, settings_scene, opened.get("reason", "settings drawer could not be opened"))
                else:
                    live_page.wait_for_timeout(1300)
                    cands = studio.capture(live_page, "settings", BEATS["settings"], gap_ms=900)
                    studio.save_scene(
                        view,
                        settings_scene,
                        cands,
                        {
                            "panel": "settings",
                            "api": opened.get("via"),
                            "drawer_class": opened.get("cls"),
                            "capture_mode": boot_modes(boot=None, boot2=live_boot),
                        },
                    )
                live_page.evaluate(JS_CLOSE_ALL_MODALS)
                live_page.wait_for_timeout(400)
        except Exception as exc:
            studio.skip(view, settings_scene, "exception: %s" % str(exc).splitlines()[0][:180])

    try:
        if live_page is not None:
            live_page.close()
    except Exception:
        pass
    try:
        ctx.close()
    except Exception:
        pass
    return info


def boot_modes(boot=None, boot2=None):
    for b in (boot2, boot):
        if isinstance(b, dict) and b.get("capture_mode"):
            return b.get("capture_mode")
    return None


# --------------------------------------------------------------------------------------
# gallery + manifest
# --------------------------------------------------------------------------------------


def build_gallery(out_dir: str, studio: Studio, run_meta: dict) -> str:
    recs = studio.records
    skips = studio.skips

    by_scene = {}
    for r in recs:
        by_scene.setdefault(r["viewport"], {}).setdefault(r["scene"], []).append(r)

    def esc(s):
        return _html.escape(str(s), quote=True)

    scene_order = [
        ("panorama", "起航点全景 / LAUNCH PANORAMAS"),
        ("wonder", "深空奇观 / DEEP SPACE WONDERS"),
        ("panel", "界面与工坊 / PANELS & WORKSHOPS"),
    ]

    parts = []
    head = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>STARFIELD · SHOWCASE GALLERY v3</title>
<style>
:root{--ink:#0a0e17;--paper:#e8e2d4;--line:#2a3242;--accent:#e8d9a8;--dim:#8b93a3;--ok:#7fd6a4;--skip:#e08b8b}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(ellipse at 50% -10%,#141d2e 0%,#070a11 60%,#04060a 100%);color:var(--paper);
font:14px/1.65 "Consolas","SF Mono",ui-monospace,"Noto Sans SC",system-ui,sans-serif;padding:32px 26px 80px}
h1{font-size:clamp(22px,3.4vw,40px);letter-spacing:.16em;margin:0 0 4px;font-weight:600}
h1 small{display:block;font-size:11px;letter-spacing:.34em;color:var(--dim);margin-top:8px;font-weight:400}
h2{font-size:13px;letter-spacing:.26em;color:var(--accent);border-bottom:1px solid var(--line);padding-bottom:9px;margin:52px 0 22px;text-transform:uppercase}
.meta{display:flex;flex-wrap:wrap;gap:8px 22px;color:var(--dim);font-size:12px;margin:14px 0 0}
.meta b{color:var(--paper);font-weight:500}
.meta span{white-space:nowrap}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(390px,1fr));gap:20px}
.card{background:linear-gradient(180deg,rgba(20,28,44,.92),rgba(8,11,18,.94));border:1px solid var(--line);
border-radius:3px;overflow:hidden;display:flex;flex-direction:column}
.card img{display:block;width:100%;height:auto;background:#000}
.card .body{padding:12px 14px 14px}
.card .t{font-size:15px;letter-spacing:.05em;margin:0 0 2px}
.card .te{font-size:10px;letter-spacing:.22em;color:var(--dim);margin:0 0 10px}
.kv{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:11.5px}
.kv dt{color:var(--dim)}
.kv dd{margin:0;color:var(--paper)}
.score{font-size:22px;color:var(--accent);letter-spacing:.04em}
.cand{font-size:10.5px;color:var(--dim);margin-top:9px;word-break:break-all}
table{width:100%;border-collapse:collapse;font-size:11.5px;margin-top:6px}
th,td{text-align:right;padding:6px 8px;border-bottom:1px solid rgba(42,50,66,.55);white-space:nowrap}
th{color:var(--dim);font-weight:500;letter-spacing:.08em;font-size:10.5px;text-transform:uppercase}
td:first-child,th:first-child{text-align:left;white-space:normal}
tr.best td{color:var(--accent)}
.skip li{color:var(--skip);font-size:12px}
.note{font-size:11.5px;color:var(--dim);max-width:900px}
code{background:rgba(42,50,66,.5);padding:1px 5px;border-radius:2px;font-size:11px;color:var(--accent)}
a{color:var(--accent)}
footer{margin-top:60px;border-top:1px solid var(--line);padding-top:16px;color:var(--dim);font-size:11px}
</style>
</head>
<body>
<h1>STARFIELD<small>SHOWCASE GALLERY · v3 · AUTO-SELECTED FRAMES</small></h1>
<div class="meta">
<span>source <b>starfield.html</b> sha256 <code>@@SHA@@</code></span>
<span>frames <b>@@N@@</b></span>
<span>skipped scenes <b>@@NS@@</b></span>
<span>run <b>@@WHEN@@</b></span>
<span>generator <b>tools/render_showcase_gallery.py</b></span>
</div>
<div class="meta" style="margin-top:10px">
@@MODE@@
</div>
<p class="note" style="margin-top:14px">@@SCORE_NOTE@@</p>
"""
    # plain token replacement: the CSS above contains literal '%' characters, so this
    # template must not go through the '%' operator.
    head = head.replace("@@SHA@@", esc(run_meta.get("html_sha256", "")[:16]))
    head = head.replace("@@N@@", str(len(recs)))
    head = head.replace("@@NS@@", str(len(skips)))
    head = head.replace("@@WHEN@@", esc(run_meta.get("when", "")))
    head = head.replace(
        "@@MODE@@",
        " ".join("<span>%s <b>%s</b></span>" % (esc(k), esc(v)) for k, v in run_meta.get("mode_notes", {}).items()),
    )
    head = head.replace("@@SCORE_NOTE@@", esc(run_meta.get("score_note", "")))
    parts.append(head)

    if not recs:
        parts.append('<h2>NO FRAMES CAPTURED</h2><p class="note">Every scene was skipped - see the skip list below.</p>')

    for scene_key, heading in scene_order:
        if not any(scene_key in v for v in by_scene.values()):
            continue
        parts.append("<h2>%s</h2>\n<div class=\"grid\">" % esc(heading))
        for view in VIEWPORTS:
            for r in by_scene.get(view["id"], {}).get(scene_key, []):
                m = r["metrics"]
                ordered = sorted(
                    enumerate(r["candidates"]), key=lambda kv: -float(kv[1]["score"])
                )
                cand_txt = " · ".join(
                    "b%d:%s%s" % (pos + 1, ("%.1f" % c["score"]), ("*" if pos == r["best_beat"] else ""))
                    for pos, c in ordered
                )
                params = r.get("params") or {}
                kv_rows = []
                for pk in (
                    "region_label",
                    "region",
                    "wonder",
                    "api",
                    "panel",
                    "capture_mode",
                    "travel",
                    "gpu",
                    "cards",
                    "locked_cards",
                    "clicked_card",
                    "modal_class",
                    "drawer_class",
                    "phase",
                ):
                    if pk in params and params[pk] not in (None, "", []):
                        kv_rows.append((pk, params[pk] if not isinstance(params[pk], (dict, list)) else json.dumps(params[pk], ensure_ascii=False)[:90]))
                kv_html = "".join("<dt>%s</dt><dd>%s</dd>" % (esc(k), esc(v)) for k, v in kv_rows)
                parts.append(
                    """<div class="card">
<a href="%(img)s" target="_blank"><img src="%(thumb)s" alt="%(title)s" loading="lazy"></a>
<div class="body">
<p class="t">%(title)s</p>
<p class="te">%(ten)s · %(vp)s</p>
<div class="score">%(score).2f <span style="font-size:11px;color:var(--dim)">/ 100</span></div>
<dl class="kv">
<dt>luma_mean</dt><dd>%(mean).2f</dd>
<dt>luma_p99</dt><dd>%(p99).1f</dd>
<dt>luma_stdev</dt><dd>%(std).2f</dd>
<dt>entropy(16)</dt><dd>%(ent).3f</dd>
<dt>subject</dt><dd>%(subj).1f%%</dd>
%(kv)s
</dl>
<div class="cand">candidates: %(cand)s</div>
</div></div>"""
                    % {
                        "img": esc(r["image"]),
                        "thumb": esc(r["thumb"]),
                        "title": esc(r["title"]),
                        "ten": esc(r["title_en"]),
                        "vp": esc(r["viewport_label"]),
                        "score": r["score"],
                        "mean": m["luma_mean"],
                        "p99": m["luma_p99"],
                        "std": m["luma_stdev"],
                        "ent": m["entropy16"],
                        "subj": m["subject_ratio"] * 100.0,
                        "kv": kv_html,
                        "cand": esc(cand_txt),
                    }
                )
        parts.append("</div>")

    # metrics table -------------------------------------------------------------------
    parts.append("<h2>指标表 / METRICS TABLE</h2>")
    parts.append(
        "<table><thead><tr><th>frame</th><th>viewport</th><th>scene</th><th>luma_mean</th><th>p99</th>"
        "<th>stdev</th><th>entropy16</th><th>subject</th><th>score</th></tr></thead><tbody>"
    )
    for r in recs:
        m = r["metrics"]
        parts.append(
            "<tr><td><a href=\"%s\" target=\"_blank\">%s</a></td><td>%s</td><td>%s</td>"
            "<td>%.2f</td><td>%.1f</td><td>%.2f</td><td>%.3f</td><td>%.1f%%</td><td class=\"best\">%.2f</td></tr>"
            % (
                esc(r["image"]),
                esc(r["image"]),
                esc(r["viewport"]),
                esc(r["key"]),
                m["luma_mean"],
                m["luma_p99"],
                m["luma_stdev"],
                m["entropy16"],
                m["subject_ratio"] * 100.0,
                r["score"],
            )
        )
    parts.append("</tbody></table>")

    # skips ---------------------------------------------------------------------------
    parts.append("<h2>跳过 / SKIPPED SCENES</h2>")
    if skips:
        parts.append('<ul class="skip">')
        for s in skips:
            parts.append("<li>[%s] %s — %s</li>" % (esc(s["viewport"]), esc(s["key"]), esc(s["reason"])))
        parts.append("</ul>")
    else:
        parts.append('<p class="note">No scene was skipped: every probed API existed at runtime.</p>')

    parts.append(
        """<footer>
Generated by <code>tools/render_showcase_gallery.py</code> · starfield.html was opened read-only via
<code>file://</code> and never modified · images live next to this file, so the gallery works fully offline.<br>
Score = 100 × (0.45 × subject_ratio + 0.30 × clip(stdev/60) + 0.25 × clip(entropy16/4)); ties resolve to the later frame.
</footer>
</body></html>"""
    )

    path = os.path.join(out_dir, "gallery.html")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("".join(parts))
    return path


def write_manifest(out_dir: str, studio: Studio, run_meta: dict) -> str:
    payload = {
        "generator": "tools/render_showcase_gallery.py",
        "tool_version": "3.0",
        "run": run_meta,
        "scoring": {
            "formula": "100*(0.45*subject_ratio + 0.30*clip(luma_stdev/60) + 0.25*clip(entropy16/4))",
            "subject_ratio": "share of pixels deviating >2 bins from the dominant 5-5-5 RGB bin",
            "ties": "later frame wins",
        },
        "frames": studio.records,
        "skipped": studio.skips,
    }
    path = os.path.join(out_dir, "manifest.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=1)
    return path


# --------------------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------------------


def load_studio_from_manifest(out_dir: str):
    """Rebuild the gallery from an existing manifest.json (no browser needed)."""
    path = os.path.join(out_dir, "manifest.json")
    if not os.path.isfile(path):
        raise SystemExit("no manifest.json in %s - run a full capture first" % out_dir)
    with open(path, "r", encoding="utf-8") as fh:
        payload = json.load(fh)
    st = Studio(out_dir, verbose=False)
    st.records = payload.get("frames", [])
    st.skips = payload.get("skipped", [])
    for rec in st.records:
        for i, cand in enumerate(rec.get("candidates", [])):
            cand["beat"] = i
    return st, payload.get("run", {})


def run_capture(out_dir: str, viewport_ids: list) -> int:
    if not os.path.isfile(HTML_PATH):
        print("FATAL: starfield.html not found at %s" % HTML_PATH)
        return 2
    try:
        from playwright.sync_api import sync_playwright
    except Exception as exc:
        print("FATAL: playwright is not importable (%s). Install it with:" % exc)
        print("  D:\\software\\miniconda\\python.exe -m pip install playwright")
        return 2

    chrome = find_chrome()
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(os.path.join(out_dir, "thumbs"), exist_ok=True)

    sha_before = _sha256(HTML_PATH)
    size_before = os.path.getsize(HTML_PATH)
    t0 = time.time()
    print("=== STARFIELD SHOWCASE GALLERY FACTORY ===")
    print("html    : %s  (%.2f MB, sha256 %s)" % (HTML_PATH, size_before / 1048576.0, sha_before[:16]))
    print("out     : %s" % out_dir)
    print("browser : %s" % (chrome or "playwright-bundled chromium"))
    print("viewports: %s" % ", ".join(viewport_ids))

    studio = Studio(out_dir)
    views = [v for v in VIEWPORTS if v["id"] in viewport_ids]
    boot_infos = {}

    with sync_playwright() as pw:
        launch_kwargs = {"headless": True, "args": BROWSER_ARGS}
        if chrome:
            launch_kwargs["executable_path"] = chrome
        try:
            browser = pw.chromium.launch(**launch_kwargs)
        except Exception as exc:
            print("FATAL: could not launch the browser: %s" % str(exc).splitlines()[0][:220])
            return 2
        try:
            for view in views:
                print("")
                print("=== viewport %s (%dx%d) ===" % (view["id"], view["width"], view["height"]))
                info = run_viewport(studio, browser, view)
                boot_infos[view["id"]] = info.get("boot") or {}
        finally:
            try:
                browser.close()
            except Exception:
                pass

    sha_after = _sha256(HTML_PATH)
    size_after = os.path.getsize(HTML_PATH)

    mode_notes = {}
    for vid, boot in boot_infos.items():
        if boot:
            mode_notes[vid] = "%s (%dx%d, gpu=%s)" % (
                boot.get("capture_mode", "?"),
                boot.get("vw", 0),
                boot.get("vh", 0),
                "gl" if boot.get("glEngine") else "2d",
            )

    run_meta = {
        "when": time.strftime("%Y-%m-%d %H:%M:%S"),
        "elapsed_s": round(time.time() - t0, 1),
        "html_path": HTML_PATH,
        "html_bytes": size_after,
        "html_sha256": sha_after,
        "html_unmodified": sha_before == sha_after and size_before == size_after,
        "viewports": viewport_ids,
        "mode_notes": mode_notes,
        "score_note": (
            "Each scene was shot as %s beats per viewport; the highest scoring frame above was kept, "
            "the rest were discarded (only the winner is written to disk)."
            % "/".join(sorted({str(v) for v in BEATS.values()}))
        ),
        "boot": boot_infos,
    }

    try:
        manifest = write_manifest(out_dir, studio, run_meta)
    except Exception as exc:
        manifest = "failed: %s" % exc
        print("WARNING: manifest.json could not be written: %s" % exc)
    try:
        gallery = build_gallery(out_dir, studio, run_meta)
    except Exception as exc:
        gallery = "failed: %s" % exc
        print("WARNING: gallery.html could not be written: %s" % exc)
        traceback.print_exc(limit=3)

    # ------------------------------------------------------------------ report
    print("")
    print("=== SKIPPED SCENES ===")
    if studio.skips:
        for s in studio.skips:
            print("  [%s] %-20s %s" % (s["viewport"], s["key"], s["reason"]))
    else:
        print("  none - every probed API existed at runtime")

    print("")
    print("=== CAPTURED FRAMES (%d) ===" % len(studio.records))
    for r in sorted(studio.records, key=lambda x: (x["viewport"], x["scene"], x["key"])):
        print(
            "  %-52s %-6s score %6.2f  mean %7.2f  p99 %6.1f  stdev %6.2f  H16 %5.2f"
            % (
                os.path.join(out_dir, r["image"]),
                r["viewport"],
                r["score"],
                r["metrics"]["luma_mean"],
                r["metrics"]["luma_p99"],
                r["metrics"]["luma_stdev"],
                r["metrics"]["entropy16"],
            )
        )

    print("")
    print("=== ARTIFACTS ===")
    print("  gallery : %s" % gallery)
    print("  manifest: %s" % manifest)
    print("  images  : %d  (%s)" % (len(studio.records), out_dir))
    print("  starfield.html unmodified: %s (sha256 %s -> %s)" % (run_meta["html_unmodified"], sha_before[:16], sha_after[:16]))
    print("=== DONE in %.1fs ===" % (time.time() - t0))

    if not studio.records:
        print("WARNING: no frame was captured - see the skip list above.")
        return 3
    return 0


def main(argv):
    ap = argparse.ArgumentParser(
        description="Render the Starfield showcase gallery: candidate frames, aesthetic scoring, offline gallery."
    )
    ap.add_argument("--self-test", action="store_true", help="run the scoring self-test (synthetic frames, no browser)")
    ap.add_argument("--out", default=DEFAULT_OUT, help="output directory (default: shots/showcase_v3)")
    ap.add_argument(
        "--viewports",
        default="both",
        choices=["both", "desktop", "mobile"],
        help="which viewports to shoot (default: both)",
    )
    ap.add_argument(
        "--rebuild-gallery",
        action="store_true",
        help="regenerate gallery.html from an existing manifest.json (no browser)",
    )
    args = ap.parse_args(argv)

    if args.self_test:
        return self_test()

    if args.rebuild_gallery:
        out_dir = os.path.abspath(args.out)
        st, run_meta = load_studio_from_manifest(out_dir)
        write_manifest(out_dir, st, run_meta)
        path = build_gallery(out_dir, st, run_meta)
        print("gallery rebuilt: %s (%d frames, %d skipped)" % (path, len(st.records), len(st.skips)))
        return 0

    if args.viewports == "both":
        ids = [v["id"] for v in VIEWPORTS]
    else:
        ids = [args.viewports]
    out_dir = os.path.abspath(args.out)
    return run_capture(out_dir, ids)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
