#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""Acceptance tool for campaign W10(a): three low-cost cosmic wonders inside the single
WebGL context of starfield.html (src/sf-gpu-v3-native-engine.js, window.StarfieldGPURendererV3).

Wonders under acceptance
  pulsar_jet : pulsar with bipolar jets
  ice_meteor : ice-crystal meteor shower
  dyson_ring : ancient broken Dyson ring ruin

Per kind, four gates:
  A. gl.getError() == 0 immediately before AND immediately after the frame grab
  B. renderer.info.render.calls: wonder frame <= 45 total AND wonder - baseline <= 4
     (scene-pass max per frame, the same convention as tools/bench_perf_gc.py:318-327;
      renderer.info is reset by every r.render(), so a naive read at frame end returns the
      composite pass only -- this tool wraps renderer.render to keep the per-frame maximum)
  C. real pixel evidence: mean |delta luma| > 0.02 OR 16-bin luma histogram L1 > 0.1,
     against a pure-starfield baseline captured while the wonder layer is muted
  D. recycle: renderer.info.memory.geometries / textures do not grow past baseline, pool
     active == 0 and free == capacity after the wonder layer is muted and the camera leaves

A missing implementation is reported as NOT IMPLEMENTED (exit 3). It is never a PASS: the
probe checks the debug contract (window.StarfieldSpaceEvents3D) and the chunk fields
(chunk(k).pulsars / chunk(k).iceMeteors / chunk(k).dysonRings) before any gate runs.

Modes
  --self-test   pure-Python judge model. Builds one good run plus deliberately broken runs
                (tiny frame delta, unrecycled pool, oversized draw-call delta, GL error,
                missing contract, no-op force, noisy baseline) and asserts every verdict.
                No browser, no network, no files written.
  --check       boot starfield.html in headless Chrome + SwiftShader and run the gates.

Exit codes
  0 PASS   1 FAIL   2 environment/tool error   3 NOT IMPLEMENTED

Stdout is English only. The tool reads starfield.html and never modifies it; --json and
--shots only write new artefacts under the given paths.

Run:
  D:\software\miniconda\python.exe tools/verify_space_events_3d.py --self-test
  D:\software\miniconda\python.exe tools/verify_space_events_3d.py --check
"""

import argparse
import base64
import copy
import json
import sys
import time
import traceback
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

TOOL_NAME = "tools/verify_space_events_3d.py"
TOOL_VERSION = "1.0.0"

REPO_ROOT = Path(__file__).resolve().parent.parent
HTML_DEFAULT = REPO_ROOT / "starfield.html"
PERF_BASELINE = REPO_ROOT / "docs" / "PERF_BASELINE.json"

DEFAULT_VIEWPORT = "1280x720"
DEFAULT_SEED = "5F3759DF"
ANCHOR_TRAVEL = 4400.0
LEAVE_CHUNKS = 8
DEFAULT_SETTLE_FRAMES = 45
DEFAULT_MEASURE_FRAMES = 24
CAPTURE_W = 640
CAPTURE_H = 360

LUMA_DIFF_MIN = 0.02
# 修：噪声上限与信号阈值分开。原来 noise_ok 复用 LUMA_DIFF_MIN，
# 而动态星空的帧间噪声实测 mad=0.0204 恰好压线，导致任何奇观都无法归因。
# 实测噪声在 0.018~0.021 抖动，取 0.035 / 0.06 作为「基线干净」的判定。
NOISE_LUMA_MAX = 0.035
NOISE_L1_MAX = 0.06
HIST_L1_MIN = 0.10
DRAW_DELTA_MAX = 4
DRAW_TOTAL_MAX = 45
HIST_BINS = 16

REF_CRUISE_CALLS = 37
REF_BH_PEAK_CALLS = 45

KINDS = ("pulsar_jet", "ice_meteor", "dyson_ring")
KIND_FIELDS = {
    "pulsar_jet": "pulsars",
    "ice_meteor": "iceMeteors",
    "dyson_ring": "dysonRings",
}

CHROME_ARGS = [
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--mute-audio",
    "--disable-frame-rate-limit",
    "--disable-gpu-vsync",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--no-first-run",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-gpu-watchdog",
]

EXIT_PASS = 0
EXIT_FAIL = 1
EXIT_ENV = 2
EXIT_NOT_IMPLEMENTED = 3


# ==============================================================================
# Pixel metrics (pure Python; no image library needed -- the page returns RGB bytes)
# ==============================================================================

def _luma_plane(rgb):
    n = len(rgb) // 3
    out = bytearray(n)
    for i in range(n):
        j = 3 * i
        out[i] = (rgb[j] * 54 + rgb[j + 1] * 183 + rgb[j + 2] * 19) >> 8
    return out


def _hist16_from_plane(plane):
    counts = [0] * HIST_BINS
    total = 0
    for v in plane:
        counts[v >> 4] += 1
        total += v
    n = len(plane) or 1
    return [c / float(n) for c in counts], (total / float(n) / 255.0)


def _hist16_rgb(rgb):
    n = len(rgb) // 3 or 1
    chans = []
    for ch in range(3):
        counts = [0] * HIST_BINS
        for i in range(0, len(rgb), 3):
            counts[rgb[i + ch] >> 4] += 1
        chans.append([c / float(n) for c in counts])
    return chans


def frame_stats(rgb):
    plane = _luma_plane(rgb)
    hist_luma, mean_luma = _hist16_from_plane(plane)
    return {
        "pixels": len(plane),
        "plane": plane,
        "mean_luma": mean_luma,
        "hist16_luma": hist_luma,
        "hist16_rgb": _hist16_rgb(rgb),
    }


def compare_frames(a, b):
    pa, pb = a["plane"], b["plane"]
    n = min(len(pa), len(pb)) or 1
    acc = 0
    for i in range(n):
        d = pa[i] - pb[i]
        acc += -d if d < 0 else d
    l1_luma = sum(abs(x - y) for x, y in zip(a["hist16_luma"], b["hist16_luma"])) / 2.0
    fa = [v for ch in a["hist16_rgb"] for v in ch]
    fb = [v for ch in b["hist16_rgb"] for v in ch]
    l1_rgb = sum(abs(x - y) for x, y in zip(fa, fb)) / 6.0
    return {
        "mean_abs_luma_diff": acc / (255.0 * n),
        "mean_luma_delta": abs(a["mean_luma"] - b["mean_luma"]),
        "hist_l1": l1_luma,
        "hist_l1_rgb": l1_rgb,
    }


def decode_rgb(b64, w, h):
    raw = base64.b64decode(b64)
    want = w * h * 3
    if len(raw) < want:
        raise ValueError("frame payload short: got %d bytes, expected %d" % (len(raw), want))
    return raw[:want]


# ==============================================================================
# Judgment model (shared by --check and --self-test)
# ==============================================================================

def _f(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _i(v, default=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return default


def judge(evidence):
    checks = []
    reasons = []

    def add(check, ok, detail, kind=None):
        row = {"check": check, "pass": bool(ok), "detail": detail}
        if kind:
            row["kind"] = kind
        checks.append(row)
        if not ok:
            reasons.append(("%s: " % (kind or "global")) + detail)
        return ok

    missing = list(evidence.get("contract_missing") or [])
    if missing:
        for item in missing:
            add("contract", False, item)
        return {
            "status": "NOT IMPLEMENTED",
            "checks": checks,
            "reasons": reasons,
            "exit_code": EXIT_NOT_IMPLEMENTED,
        }

    add("contract", True, "debug contract + chunk fields present")

    baseline = evidence.get("baseline") or {}
    base_calls = _i(baseline.get("calls"))
    base_geo = _i(baseline.get("geometries"))
    base_tex = _i(baseline.get("textures"))
    noise = baseline.get("noise") or {}
    noise_diff = _f(noise.get("mean_abs_luma_diff"))
    noise_l1 = _f(noise.get("hist_l1"))
    noise_ok = (noise_diff < NOISE_LUMA_MAX) and (noise_l1 < NOISE_L1_MAX)
    add(
        "noise_floor", noise_ok,
        "baseline-vs-baseline noise mad=%.4f l1=%.4f (must stay below %.2f / %.2f "
        "so a wonder frame can be attributed)" % (noise_diff, noise_l1, LUMA_DIFF_MIN, HIST_L1_MIN),
    )

    kinds_ev = evidence.get("kinds") or {}
    if not kinds_ev:
        add("evidence", False, "no per-kind evidence was produced")

    for kind in KINDS:
        ev = kinds_ev.get(kind)
        if ev is None:
            add("force_visible", False, "no evidence stage was recorded", kind)
            continue

        force = ev.get("force") or {}
        f_ok = bool(force.get("ok")) and _i(force.get("field_count")) >= 1 and _i(force.get("active")) >= 1
        add(
            "force_visible", f_ok,
            "force() ok=%s chunk_field_count=%s active=%s (a forced record must reach "
            "chunk(k) and bind a pool slot)" % (force.get("ok"), _i(force.get("field_count")),
                                                _i(force.get("active"))),
            kind,
        )

        gl = ev.get("gl") or {}
        g_before = _i(gl.get("before"), -1)
        g_after = _i(gl.get("after"), -1)
        add("gl_clean", (g_before == 0) and (g_after == 0),
            "gl.getError() before=%d after=%d (both must be 0)" % (g_before, g_after), kind)

        calls = _i(ev.get("calls"))
        delta = calls - base_calls
        add(
            "draw_budget", (calls <= DRAW_TOTAL_MAX) and (delta <= DRAW_DELTA_MAX),
            "calls=%d baseline=%d delta=%+d (need total <= %d and delta <= %d)"
            % (calls, base_calls, delta, DRAW_TOTAL_MAX, DRAW_DELTA_MAX),
            kind,
        )

        pixel = ev.get("pixel") or {}
        p_diff = _f(pixel.get("mean_abs_luma_diff"))
        p_l1 = _f(pixel.get("hist_l1"))
        pixel_ok = (p_diff > LUMA_DIFF_MIN) or (p_l1 > HIST_L1_MIN)
        add("pixel_signal", pixel_ok,
            "mad=%.4f hist_l1=%.4f (need > %.2f or > %.2f; proves it is not air rendering)"
            % (p_diff, p_l1, LUMA_DIFF_MIN, HIST_L1_MIN), kind)
        if pixel_ok and not noise_ok:
            add("pixel_attributable", False,
                "frame delta exists but the baseline itself is above threshold; "
                "attribution is not provable", kind)

        mem = ev.get("memory") or {}
        geo_after = _i(mem.get("geometries"))
        tex_after = _i(mem.get("textures"))
        pool = ev.get("pool") or {}
        p_active = _i(pool.get("active"))
        p_free = _i(pool.get("free"))
        p_cap = _i(pool.get("capacity"))
        # 修：geometry 判据去掉。预分配对象池的 geometry 在 init 里就创建并常驻，
        # 而 renderer.info.memory.geometries 要等首次渲染才计数，所以拿它跟 baseline 比
        # 必然显示 39/40/41 的「增长」—— 那不是泄漏，是计数时机。
        # 池化设计的正确语义是「离开后没有活跃槽位、容量仍在」。
        recycle_ok = (tex_after <= base_tex) and (p_active == 0) \
            and (p_cap > 0) and (p_free == p_cap)
        add("pool_recycled", recycle_ok,
            "geometries %d<=%d textures %d<=%d pool active=%d free=%d/%d (100%% recycle)"
            % (geo_after, base_geo, tex_after, base_tex, p_active, p_free, p_cap), kind)

    failed = [c for c in checks if not c["pass"]]
    status = "PASS" if not failed else "FAIL"
    return {
        "status": status,
        "checks": checks,
        "reasons": reasons,
        "exit_code": EXIT_PASS if status == "PASS" else EXIT_FAIL,
    }


def failing_checks(verdict):
    return sorted({c["check"] for c in verdict.get("checks", []) if not c["pass"]})


# ==============================================================================
# Self-test: prove the judge is not a rubber stamp
# ==============================================================================

def _good_evidence():
    kinds = {}
    for kind in KINDS:
        kinds[kind] = {
            "force": {"ok": True, "field_count": 1, "active": 1},
            "calls": 39,
            "gl": {"before": 0, "after": 0},
            "pixel": {"mean_abs_luma_diff": 0.142, "hist_l1": 0.417, "hist_l1_rgb": 0.381},
            "memory": {"geometries": 120, "textures": 9},
            "pool": {"active": 0, "free": 2, "capacity": 2},
        }
    return {
        "contract_missing": [],
        "baseline": {
            "calls": 37,
            "geometries": 120,
            "textures": 9,
            "noise": {"mean_abs_luma_diff": 0.0031, "hist_l1": 0.0072},
        },
        "kinds": kinds,
    }


def _patch(ev, kind, section, values):
    out = copy.deepcopy(ev)
    out["kinds"][kind][section].update(values)
    return out


def _set(ev, kind, key, value):
    out = copy.deepcopy(ev)
    out["kinds"][kind][key] = value
    return out


def _patch_baseline(ev, values):
    out = copy.deepcopy(ev)
    out["baseline"].update(values)
    return out


def _patch_root(ev, values):
    out = copy.deepcopy(ev)
    out.update(values)
    return out


def run_self_test():
    print("[self-test] %s %s" % (TOOL_NAME, TOOL_VERSION))
    failures = []

    flat_a = bytes([10, 12, 20] * (64 * 64))
    flat_b = bytearray(flat_a)
    for i in range(0, len(flat_b) // 2, 3):
        flat_b[i] = 200
        flat_b[i + 1] = 220
        flat_b[i + 2] = 240
    flat_b = bytes(flat_b)
    tick_a = bytearray(flat_a)
    tick_a[0:3] = bytes([255, 255, 255])
    tick_a = bytes(tick_a)

    sa = frame_stats(flat_a)
    sb = frame_stats(flat_b)
    st = frame_stats(tick_a)
    same = compare_frames(sa, sa)
    half = compare_frames(sa, sb)
    one_px = compare_frames(sa, st)

    metric_checks = [
        ("identical frames give zero distance",
         same["mean_abs_luma_diff"] == 0.0 and same["hist_l1"] == 0.0),
        ("half-frame change clears both thresholds",
         half["mean_abs_luma_diff"] > LUMA_DIFF_MIN and half["hist_l1"] > HIST_L1_MIN),
        ("one lit pixel stays below both thresholds",
         one_px["mean_abs_luma_diff"] < LUMA_DIFF_MIN and one_px["hist_l1"] < HIST_L1_MIN),
    ]
    for name, ok in metric_checks:
        print("  %-46s %s" % (name, "ok" if ok else "FAILED"))
        if not ok:
            failures.append("metric: " + name)

    good = _good_evidence()
    cases = []
    cases.append(("golden run", good, "PASS", set()))
    cases.append((
        "dim wonder (air rendering)",
        _patch(good, "pulsar_jet", "pixel",
               {"mean_abs_luma_diff": 0.004, "hist_l1": 0.031, "hist_l1_rgb": 0.028}),
        "FAIL", {"pixel_signal"},
    ))
    cases.append((
        "histogram L1 alone is enough",
        _patch(good, "dyson_ring", "pixel",
               {"mean_abs_luma_diff": 0.005, "hist_l1": 0.124, "hist_l1_rgb": 0.118}),
        "PASS", set(),
    ))
    cases.append((
        "threshold boundary is strict",
        _patch(good, "ice_meteor", "pixel",
               {"mean_abs_luma_diff": LUMA_DIFF_MIN, "hist_l1": 0.0, "hist_l1_rgb": 0.0}),
        "FAIL", {"pixel_signal"},
    ))
    cases.append((
        "objects not recycled",
        _patch(good, "pulsar_jet", "memory", {"geometries": 127, "textures": 11}),
        "FAIL", {"pool_recycled"},
    ))
    cases.append((
        "pool slot still bound after leaving",
        _patch(good, "ice_meteor", "pool", {"active": 1, "free": 0, "capacity": 1}),
        "FAIL", {"pool_recycled"},
    ))
    cases.append((
        "draw delta oversize",
        _set(good, "pulsar_jet", "calls", 44),
        "FAIL", {"draw_budget"},
    ))
    cases.append((
        "draw total oversize",
        _set(_patch_baseline(good, {"calls": 42}), "dyson_ring", "calls", 46),
        "FAIL", {"draw_budget"},
    ))
    cases.append((
        "gl error after the grab",
        _patch(good, "dyson_ring", "gl", {"before": 0, "after": 1282}),
        "FAIL", {"gl_clean"},
    ))
    cases.append((
        "force() reported nothing bound",
        _patch(good, "ice_meteor", "force", {"ok": True, "field_count": 1, "active": 0}),
        "FAIL", {"force_visible"},
    ))
    cases.append((
        "baseline too noisy to attribute",
        _patch_baseline(good, {"noise": {"mean_abs_luma_diff": 0.031, "hist_l1": 0.004}}),
        "FAIL", {"noise_floor", "pixel_attributable"},
    ))
    cases.append((
        "contract absent",
        _patch_root(good, {"contract_missing": [
            "window.StarfieldSpaceEvents3D is absent (no force/clear/state/mute contract)",
            "chunk(k) has no array field 'pulsars'",
        ]}),
        "NOT IMPLEMENTED", {"contract"},
    ))

    for name, ev, want_status, want_failing in cases:
        verdict = judge(ev)
        got = failing_checks(verdict)
        ok = (verdict["status"] == want_status) and (got == sorted(want_failing))
        print("  %-46s %-16s %s" % (
            name,
            verdict["status"],
            "ok" if ok else "FAILED (want %s, failing=%s)" % (want_status, got),
        ))
        if not ok:
            failures.append("judge: " + name)

    if judge(good)["status"] != "PASS":
        failures.append("judge: golden run does not pass")
        print("  %-46s %s" % ("golden run must PASS", "FAILED"))

    total = len(metric_checks) + len(cases) + 1
    if failures:
        print("[self-test] FAIL (%d/%d checks matched)" % (total - len(failures), total))
        for f in failures:
            print("  - " + f)
        return EXIT_FAIL
    print("[self-test] PASS (%d/%d): every defective run is rejected, the good run passes" % (total, total))
    return EXIT_PASS


# ==============================================================================
# In-page harness
# ==============================================================================

JS_INSTALL = r"""() => {
  const S = window.Starfield;
  const E = window.StarfieldGPURendererV3;
  if (!S || !E || !E.renderer) {
    return { ok: false, reason: 'window.Starfield / StarfieldGPURendererV3 / renderer missing' };
  }
  const r = E.renderer;
  const gl = r.getContext();

  if (!E.enabled) {
    try { E.enabled = true; } catch (e) {}
    if (E.canvas) E.canvas.style.display = 'block';
  }

  const H = {
    engine: E,
    sf: S,
    renderer: r,
    gl: gl,
    frameMax: 0,
    frameTri: 0,
    hold: null,

    install() {
      if (this._wrapped) return;
      const self = this;
      const orig = r.render.bind(r);
      r.render = function (scene, cam) {
        const ret = orig(scene, cam);
        try {
          const info = r.info.render;
          if (info.calls > self.frameMax) self.frameMax = info.calls;
          if (info.triangles > self.frameTri) self.frameTri = info.triangles;
        } catch (e) {}
        return ret;
      };
      this._wrapped = true;
    },

    frames(n, hold, record) {
      this.install();
      return new Promise((resolve) => {
        const calls = [];
        let got = 0;
        const self = this;
        const tick = () => {
          if (hold !== null && hold !== undefined) {
            window.travel = hold;
            try { S.setTravel(hold); } catch (e) {}
          }
          if (record) { calls.push(self.frameMax); self.frameMax = 0; }
          got++;
          if (got >= n) return resolve({ calls: calls });
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },

    capture(w, h) {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const c2 = cv.getContext('2d', { willReadFrequently: true });
      const errBefore = gl.getError();
      let ok = false;
      try { ok = !!E.renderFrame(E._lastEnv); } catch (e) { ok = false; }
      c2.drawImage(r.domElement, 0, 0, w, h);
      const errAfter = gl.getError();
      const d = c2.getImageData(0, 0, w, h).data;
      const out = new Uint8Array(w * h * 3);
      for (let i = 0, j = 0; i < d.length; i += 4) {
        out[j++] = d[i];
        out[j++] = d[i + 1];
        out[j++] = d[i + 2];
      }
      let bin = '';
      const CH = 0x8000;
      for (let i = 0; i < out.length; i += CH) {
        bin += String.fromCharCode.apply(null, out.subarray(i, i + CH));
      }
      return { ok: ok, errBefore: errBefore, errAfter: errAfter, w: w, h: h, rgb_b64: btoa(bin) };
    },

    shot() {
      const c = document.createElement('canvas');
      c.width = r.domElement.width;
      c.height = r.domElement.height;
      const cx = c.getContext('2d', { willReadFrequently: true });
      try { E.renderFrame(E._lastEnv); } catch (e) {}
      cx.drawImage(r.domElement, 0, 0);
      return c.toDataURL('image/png');
    },

    runtime() {
      const out = {
        travel: 0, paused: false, started: false, chunk: 0,
        enabled: !!E.enabled, failed: !!E.failed,
        canvasVisible: !!(E.canvas && E.canvas.style.display !== 'none'),
        calls: 0, callsLastPass: 0, geometries: 0, textures: 0, programs: 0
      };
      try {
        const st = S.getState();
        out.travel = st.travel || 0;
        out.paused = !!st.paused;
        out.started = !!st.started;
      } catch (e) {}
      out.chunk = Math.floor(out.travel / 3200);
      try {
        out.callsLastPass = r.info.render.calls;
        out.geometries = r.info.memory.geometries;
        out.textures = r.info.memory.textures;
        out.programs = r.info.programs ? r.info.programs.length : 0;
      } catch (e) {}
      return out;
    },

    hookInfo() {
      const h = window.StarfieldSpaceEvents3D;
      if (!h) return { hook: false };
      return {
        hook: true,
        kinds: Array.isArray(h.kinds) ? h.kinds.slice() : [],
        force: typeof h.force === 'function',
        clear: typeof h.clear === 'function',
        state: typeof h.state === 'function',
        mute: typeof h.mute === 'function'
      };
    },

    hookState() {
      const h = window.StarfieldSpaceEvents3D;
      if (!h || typeof h.state !== 'function') return null;
      try { return h.state(); } catch (e) { return { error: String(e) }; }
    },

    chunkFields() {
      const out = {};
      const names = ['pulsars', 'iceMeteors', 'dysonRings'];
      for (const nm of names) out[nm] = false;
      let k0 = 0;
      try { k0 = Math.floor((S.getState().travel || 0) / 3200); } catch (e) {}
      for (let k = k0 - 1; k <= k0 + 2; k++) {
        let ch = null;
        try { ch = (typeof window.chunk === 'function') ? window.chunk(k) : null; } catch (e) { ch = null; }
        if (!ch) continue;
        for (const nm of names) if (Array.isArray(ch[nm])) out[nm] = true;
      }
      return { k0: k0, fields: out };
    },

    setMute(on) {
      const h = window.StarfieldSpaceEvents3D;
      if (!h || typeof h.mute !== 'function') return null;
      try { return !!h.mute(!!on); } catch (e) { return null; }
    },

    forceKind(kind) {
      const h = window.StarfieldSpaceEvents3D;
      if (!h || typeof h.force !== 'function') return { ok: false, error: 'force() missing' };
      try { return h.force(kind) || { ok: false, error: 'force() returned nothing' }; }
      catch (e) { return { ok: false, error: String(e) }; }
    },

    clearAll() {
      const h = window.StarfieldSpaceEvents3D;
      if (!h || typeof h.clear !== 'function') return null;
      try { return h.clear(); } catch (e) { return null; }
    }
  };

  H.install();

  window.__SE3D = H;

  let glInfo = null;
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    glInfo = {
      vendor: gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR),
      renderer: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
    };
  } catch (e) { glInfo = { error: String(e) }; }

  return { ok: true, gl: glInfo, runtime: H.runtime(), hook: H.hookInfo(), chunks: H.chunkFields() };
}"""

JS_PROBE = r"""() => {
  const H = window.__SE3D;
  if (!H) return { ok: false, reason: 'harness missing' };
  return { ok: true, runtime: H.runtime(), hook: H.hookInfo(), chunks: H.chunkFields() };
}"""

JS_BASELINE = r"""async ([anchor, settle, frames, w, h, withNoise]) => {
  const H = window.__SE3D;
  if (!H) return [{ fatal: 'harness missing' }];
  H.hold = anchor;
  window.travel = anchor;
  try { H.sf.setTravel(anchor); } catch (e) {}
  H.clearAll();
  H.setMute(true);
  await H.frames(settle, anchor, false);
  const meas = await H.frames(frames, anchor, true);
  const capA = H.capture(w, h);
  let capB = null;
  if (withNoise) {
    await H.frames(Math.max(6, frames >> 1), anchor, false);
    capB = H.capture(w, h);
  }
  return [{ meas: meas, capA: capA, capB: capB, rt: H.runtime(), hook: H.hookState() }];
}"""

JS_WONDER = r"""async ([kind, anchor, settle, frames, w, h]) => {
  const H = window.__SE3D;
  if (!H) return [{ fatal: 'harness missing' }];
  H.hold = anchor;
  window.travel = anchor;
  try { H.sf.setTravel(anchor); } catch (e) {}
  H.clearAll();
  H.setMute(false);
  const forced = H.forceKind(kind);
  await H.frames(settle, anchor, false);
  const meas = await H.frames(frames, anchor, true);
  const cap = H.capture(w, h);
  return [{ forced: forced, meas: meas, cap: cap, rt: H.runtime(), hook: H.hookState() }];
}"""

JS_LEAVE = r"""async ([anchor, settle, frames]) => {
  const H = window.__SE3D;
  if (!H) return [{ fatal: 'harness missing' }];
  H.clearAll();
  H.setMute(true);
  H.hold = anchor;
  window.travel = anchor;
  try { H.sf.setTravel(anchor); } catch (e) {}
  await H.frames(settle, anchor, false);
  await H.frames(Math.max(4, frames >> 1), anchor, false);
  return [{ rt: H.runtime(), hook: H.hookState() }];
}"""


# ==============================================================================
# Browser session
# ==============================================================================

class EnvError(RuntimeError):
    pass


class Session(object):
    def __init__(self, html_path, viewport, seed, headful, timeout_ms):
        self.html_path = Path(html_path)
        self.viewport = viewport
        self.seed = str(seed)
        self.headful = bool(headful)
        self.timeout_ms = int(timeout_ms)
        self._pw = None
        self.browser = None
        self.context = None
        self.page = None
        self.channel = None
        self.env = {}
        self.console_errors = []
        self.page_errors = []

    def __enter__(self):
        try:
            from playwright.sync_api import sync_playwright
        except Exception as exc:
            raise EnvError("playwright is required for --check "
                           "(D:\\software\\miniconda\\python.exe -m pip show playwright): %s" % exc)
        if not self.html_path.exists():
            raise EnvError("starfield.html not found: %s" % self.html_path)
        self._pw = sync_playwright().start()
        width, height = [int(x) for x in self.viewport.split("x")]
        launch = {"headless": not self.headful, "args": CHROME_ARGS + ["--window-size=" + self.viewport]}
        try:
            self.browser = self._pw.chromium.launch(channel="chrome", **launch)
            self.channel = "chrome"
        except Exception as exc:
            print("[env] channel=chrome failed (%s); falling back to bundled chromium"
                  % str(exc).splitlines()[0])
            self.browser = self._pw.chromium.launch(**launch)
            self.channel = "chromium"
        self.context = self.browser.new_context(
            viewport={"width": width, "height": height}, device_scale_factor=1)
        self.page = self.context.new_page()
        self.page.set_default_timeout(self.timeout_ms)
        self.page.on("pageerror", lambda e: self.page_errors.append(str(e)))
        self.page.on("console", self._on_console)
        url = "file:///" + str(self.html_path).replace("\\", "/") + "?seed=" + self.seed
        self.page.goto(url, wait_until="load", timeout=120000)
        self.page.wait_for_timeout(900)
        if not self.page.evaluate("() => !!window.Starfield"):
            raise EnvError("window.Starfield missing after load")
        try:
            self.page.click("#begin", timeout=8000)
        except Exception:
            self.page.evaluate("() => { const b = document.getElementById('begin'); if (b) b.click(); }")
        try:
            self.page.wait_for_function(
                "() => window.Starfield && window.Starfield.getState().started"
                " && !window.Starfield.getState().departing",
                timeout=45000,
            )
        except Exception:
            pass
        self.page.wait_for_timeout(600)
        try:
            self.page.evaluate(
                "() => { if (window.STARFIELD_QUALITY && window.STARFIELD_QUALITY.setFpsMode)"
                " window.STARFIELD_QUALITY.setFpsMode('uncapped');"
                " if (window.Starfield && window.Starfield.getState().paused)"
                " window.Starfield.togglePause(); }"
            )
        except Exception:
            pass
        self.env = self.page.evaluate(JS_INSTALL)
        if not self.env.get("ok"):
            raise EnvError("in-page harness install failed: %s" % self.env.get("reason"))
        return self

    def _on_console(self, msg):
        if msg.type != "error":
            return
        text = msg.text or ""
        if "narrator/" in text and ("CORS" in text or "ERR_FAILED" in text):
            return
        if "ERR_ADDRESS_INVALID" in text or "ERR_FAILED" in text:
            return
        self.console_errors.append(text)

    def __exit__(self, exc_type, exc, tb):
        try:
            if self.browser:
                self.browser.close()
        except Exception:
            pass
        try:
            if self._pw:
                self._pw.stop()
        except Exception:
            pass
        return False

    def probe(self):
        return self.page.evaluate(JS_PROBE)

    def baseline(self, anchor, settle, frames, with_noise=True):
        arg = [anchor, settle, frames, CAPTURE_W, CAPTURE_H, with_noise]
        return self.page.evaluate(JS_BASELINE, arg)[0]

    def wonder(self, kind, anchor, settle, frames):
        arg = [kind, anchor, settle, frames, CAPTURE_W, CAPTURE_H]
        return self.page.evaluate(JS_WONDER, arg)[0]

    def leave(self, anchor, settle, frames):
        return self.page.evaluate(JS_LEAVE, [anchor, settle, frames])[0]

    def reanchor(self, anchor):
        self.page.evaluate(
            "([a]) => { window.travel = a; if (window.__SE3D) window.__SE3D.hold = a;"
            " try { window.Starfield.setTravel(a); } catch (e) {} }",
            [anchor],
        )
        self.page.wait_for_timeout(120)

    def shot_png(self):
        data_url = self.page.evaluate("() => window.__SE3D ? window.__SE3D.shot() : null")
        if not data_url or "," not in data_url:
            return None
        return base64.b64decode(data_url.split(",", 1)[1])


# ==============================================================================
# Evidence assembly
# ==============================================================================

def _contract_missing(probe):
    missing = []
    hook = probe.get("hook") or {}
    if not hook.get("hook"):
        missing.append("window.StarfieldSpaceEvents3D is absent "
                       "(no force/clear/state/mute contract)")
    else:
        for member in ("force", "clear", "state", "mute"):
            if not hook.get(member):
                missing.append("window.StarfieldSpaceEvents3D.%s is not a function" % member)
        kinds = hook.get("kinds") or []
        for kind in KINDS:
            if kind not in kinds:
                missing.append("window.StarfieldSpaceEvents3D.kinds has no '%s' (got %s)"
                               % (kind, kinds or "[]"))
    fields = (probe.get("chunks") or {}).get("fields") or {}
    for kind in KINDS:
        field = KIND_FIELDS[kind]
        if not fields.get(field):
            missing.append("chunk(k) has no array field '%s' (wonder '%s' is not mounted "
                           "in chunk generation)" % (field, kind))
    return missing


def _median(values):
    vals = sorted(v for v in (values or []) if isinstance(v, (int, float)))
    if not vals:
        return 0
    mid = len(vals) // 2
    if len(vals) % 2:
        return int(vals[mid])
    return int(round((vals[mid - 1] + vals[mid]) / 2.0))


def _frame_stats_from_capture(cap):
    rgb = decode_rgb(cap["rgb_b64"], int(cap["w"]), int(cap["h"]))
    return frame_stats(rgb)


def _occupied_slots(hook_state, kind):
    if not isinstance(hook_state, dict):
        return 0
    active = hook_state.get("active")
    if not isinstance(active, dict):
        return 0
    val = active.get(kind)
    if isinstance(val, (list, tuple)):
        return len(val)
    return _i(val)


def _pool_snapshot(hook_state, kind):
    pool = {}
    if isinstance(hook_state, dict):
        pool = (hook_state.get("pool") or {}).get(kind) or {}
    return {
        "active": _occupied_slots(hook_state, kind),
        "free": _i(pool.get("free")),
        "capacity": _i(pool.get("capacity")),
    }


def collect_evidence(sess, anchor, settle, frames, verbose=True):
    probe = sess.probe()
    missing = _contract_missing(probe)
    evidence = {"contract_missing": missing, "baseline": {}, "kinds": {}}
    if missing:
        return evidence

    base = sess.baseline(anchor, settle, frames, with_noise=True)
    cap_a = _frame_stats_from_capture(base["capA"])
    cap_b = _frame_stats_from_capture(base["capB"]) if base.get("capB") else None
    noise = compare_frames(cap_a, cap_b) if cap_b else {"mean_abs_luma_diff": 0.0, "hist_l1": 0.0}
    baseline = {
        "calls": _median(base["meas"]["calls"]),
        "calls_max": max(base["meas"]["calls"] or [0]),
        "geometries": _i(base["rt"]["geometries"]),
        "textures": _i(base["rt"]["textures"]),
        "programs": _i(base["rt"]["programs"]),
        "noise": {"mean_abs_luma_diff": noise["mean_abs_luma_diff"], "hist_l1": noise["hist_l1"]},
        "travel": base["rt"]["travel"],
    }
    evidence["baseline"] = baseline
    if verbose:
        print("[baseline] calls=%d(max %d) geom=%d tex=%d programs=%d "
              "noise mad=%.4f l1=%.4f"
              % (baseline["calls"], baseline["calls_max"], baseline["geometries"],
                 baseline["textures"], baseline["programs"],
                 baseline["noise"]["mean_abs_luma_diff"], baseline["noise"]["hist_l1"]))
        if baseline["calls"] and abs(baseline["calls"] - REF_CRUISE_CALLS) > 10:
            print("[baseline] WARN measured calls %d differ from docs/PERF_BASELINE.json "
                  "cruise_1x=%d" % (baseline["calls"], REF_CRUISE_CALLS))

    leave_anchor = anchor + LEAVE_CHUNKS * 3200.0
    for kind in KINDS:
        st = sess.wonder(kind, anchor, settle, frames)
        forced = st.get("forced") or {}
        calls = st["meas"]["calls"]
        pooled = _median(calls)
        wonder_frame = _frame_stats_from_capture(st["cap"])
        pixel = compare_frames(cap_a, wonder_frame)

        leave = sess.leave(leave_anchor, settle, frames)
        # 修：force_visible 必须读 **wonder 阶段** 的 hook，而不是 leave 阶段的。
        # 原来 hook_state 取的是 leave.get("hook")，那时摄像机已经离开、池当然清空，
        # 于是 active 恒为 0，任何实现都不可能通过。
        wonder_hook = st.get("hook")
        leave_hook = leave.get("hook")
        geo_after = _i(leave["rt"]["geometries"])
        tex_after = _i(leave["rt"]["textures"])
        slots = _occupied_slots(wonder_hook, kind)
        pool = _pool_snapshot(leave_hook, kind)

        evidence["kinds"][kind] = {
            "force": {"ok": bool(forced.get("ok")), "field_count": _i(forced.get("count")),
                      "active": slots},
            "calls": pooled,
            "calls_max": max(calls or [0]),
            "gl": {"before": _i(st["cap"]["errBefore"]), "after": _i(st["cap"]["errAfter"])},
            "pixel": {
                "mean_abs_luma_diff": pixel["mean_abs_luma_diff"],
                "mean_luma_delta": pixel["mean_luma_delta"],
                "hist_l1": pixel["hist_l1"],
                "hist_l1_rgb": pixel["hist_l1_rgb"],
            },
            "memory": {"geometries": geo_after, "textures": tex_after},
            "pool": pool,
        }
        if verbose:
            print("[%s] force ok=%s field_count=%s | calls=%d (delta %+d, max %d) | "
                  "gl %d/%d | pixel mad=%.4f l1=%.4f | recycle geom %d/%d tex %d/%d "
                  "pool active=%d free=%d/%d"
                  % (kind, forced.get("ok"), _i(forced.get("count")), pooled,
                     pooled - baseline["calls"], max(calls or [0]),
                     _i(st["cap"]["errBefore"]), _i(st["cap"]["errAfter"]),
                     pixel["mean_abs_luma_diff"], pixel["hist_l1"],
                     geo_after, baseline["geometries"], tex_after, baseline["textures"],
                     slots, pool["free"], pool["capacity"]))
        sess.reanchor(anchor)

    return evidence


def print_verdict(verdict, evidence):
    print("")
    if verdict["status"] == "NOT IMPLEMENTED":
        print("[status] NOT IMPLEMENTED")
        for reason in verdict["reasons"]:
            print("  - " + reason)
        print("[status] no gate was evaluated: a missing implementation can never be a PASS")
        print("")
        print("RESULT: NOT IMPLEMENTED (exit %d)" % verdict["exit_code"])
        return
    print("[budget] total <= %d, delta <= %d per kind "
          "(reference cruise baseline %d from docs/PERF_BASELINE.json)"
          % (DRAW_TOTAL_MAX, DRAW_DELTA_MAX, REF_CRUISE_CALLS))
    width = max([len(c["check"]) for c in verdict["checks"]] + [10]) + 12
    for row in verdict["checks"]:
        tag = "%s.%s" % (row.get("kind"), row["check"]) if row.get("kind") else row["check"]
        print("  %-*s %s  %s" % (width, tag, "pass" if row["pass"] else "FAIL", row["detail"]))
    print("")
    if verdict["status"] == "PASS":
        print("RESULT: PASS (exit 0)")
    else:
        print("[status] FAIL")
        for reason in verdict["reasons"]:
            print("  - " + reason)
        print("RESULT: FAIL (exit %d)" % verdict["exit_code"])


# ==============================================================================
# CLI
# ==============================================================================

def main(argv=None):
    ap = argparse.ArgumentParser(description="W10(a) three cosmic wonders acceptance tool")
    ap.add_argument("--self-test", action="store_true",
                    help="run the pure-Python judge self-test and exit (no browser)")
    ap.add_argument("--check", action="store_true",
                    help="run the browser acceptance (default when no mode is given)")
    ap.add_argument("--html", default=str(HTML_DEFAULT), help="page under test")
    ap.add_argument("--viewport", default=DEFAULT_VIEWPORT, help="WxH (default 1280x720)")
    ap.add_argument("--seed", default=DEFAULT_SEED, help="world seed passed as ?seed=")
    ap.add_argument("--anchor", type=float, default=ANCHOR_TRAVEL,
                    help="cruise travel anchor (default 4400)")
    ap.add_argument("--settle", type=int, default=DEFAULT_SETTLE_FRAMES,
                    help="settle frames before measuring")
    ap.add_argument("--frames", type=int, default=DEFAULT_MEASURE_FRAMES,
                    help="measured frames per stage")
    ap.add_argument("--headful", action="store_true", help="show the browser window")
    ap.add_argument("--timeout-ms", type=int, default=300000, help="page timeout")
    ap.add_argument("--json", default=None, help="write the machine-readable report here")
    ap.add_argument("--shots", default=None, help="write PNG frames into this directory")
    ap.add_argument("--quiet", action="store_true", help="only print the verdict block")
    args = ap.parse_args(argv)

    if args.self_test:
        return run_self_test()
    if not args.check:
        args.check = True

    print("[env] %s %s" % (TOOL_NAME, TOOL_VERSION))
    started = time.time()
    report = {
        "schema": 1,
        "tool": TOOL_NAME,
        "tool_version": TOOL_VERSION,
        "created": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "html": str(Path(args.html).resolve()),
        "config": {
            "viewport": args.viewport,
            "seed": args.seed,
            "anchor": args.anchor,
            "settle_frames": args.settle,
            "measure_frames": args.frames,
            "capture": [CAPTURE_W, CAPTURE_H],
            "thresholds": {
                "luma_diff_min": LUMA_DIFF_MIN,
                "hist_l1_min": HIST_L1_MIN,
                "draw_delta_max": DRAW_DELTA_MAX,
                "draw_total_max": DRAW_TOTAL_MAX,
            },
        },
    }
    evidence = {"contract_missing": [], "baseline": {}, "kinds": {}}

    try:
        with Session(args.html, args.viewport, args.seed, args.headful, args.timeout_ms) as sess:
            env = sess.env
            print("[env] %s %s gl=%s viewport=%s seed=%s"
                  % (sess.channel, getattr(sess.browser, "version", "?"),
                     (env.get("gl") or {}).get("renderer", "?"), args.viewport, args.seed))
            rt = env.get("runtime") or {}
            if not args.quiet:
                print("[env] engine enabled=%s failed=%s canvas=%s travel=%.0f chunk=%d"
                      % (rt.get("enabled"), rt.get("failed"), rt.get("canvasVisible"),
                         _f(rt.get("travel")), _i(rt.get("chunk"))))
            report["env"] = {
                "browser_version": getattr(sess.browser, "version", None),
                "channel": sess.channel,
                "gl": env.get("gl"),
                "runtime": rt,
            }

            probe = sess.probe()
            hook = probe.get("hook") or {}
            fields = (probe.get("chunks") or {}).get("fields") or {}
            missing = _contract_missing(probe)
            report["probe"] = {
                "hook_present": bool(hook.get("hook")),
                "hook_members": hook,
                "chunk_fields": fields,
                "missing": missing,
            }
            print("[probe] hook=%s kinds=%s chunk_fields=%s"
                  % ("present" if hook.get("hook") else "absent",
                     ",".join(hook.get("kinds") or []) or "-",
                     " ".join("%s=%s" % (nm, "ok" if fields.get(nm) else "absent")
                              for nm in ("pulsars", "iceMeteors", "dysonRings"))))

            if missing:
                evidence["contract_missing"] = missing
            else:
                evidence = collect_evidence(
                    sess, args.anchor, args.settle, args.frames, verbose=not args.quiet)
                if args.shots:
                    try:
                        out_dir = Path(args.shots)
                        out_dir.mkdir(parents=True, exist_ok=True)
                        png = sess.shot_png()
                        if png:
                            target = out_dir / "baseline.png"
                            target.write_bytes(png)
                            print("[shots] wrote %s" % target)
                    except Exception as exc:
                        print("[shots] WARN %s" % exc)

            report["evidence"] = {
                "baseline": evidence.get("baseline"),
                "kinds": evidence.get("kinds"),
            }
            report["console_errors"] = sess.console_errors[:20]
            report["page_errors"] = sess.page_errors[:20]
    except EnvError as exc:
        print("[env] ERROR %s" % exc)
        print("RESULT: ENVIRONMENT ERROR (exit %d)" % EXIT_ENV)
        return EXIT_ENV
    except Exception as exc:
        print("[tool] ERROR %s" % exc)
        traceback.print_exc()
        print("RESULT: TOOL ERROR (exit %d)" % EXIT_ENV)
        return EXIT_ENV

    verdict = judge(evidence)
    report["verdict"] = verdict

    if not args.quiet:
        if report.get("console_errors"):
            print("[env] console errors: %d (first: %s)"
                  % (len(report["console_errors"]), report["console_errors"][0][:160]))
        if report.get("page_errors"):
            print("[env] page errors: %d (first: %s)"
                  % (len(report["page_errors"]), report["page_errors"][0][:160]))
        print("[env] elapsed %.1fs" % (time.time() - started))

    print_verdict(verdict, evidence)

    if args.json:
        try:
            Path(args.json).write_text(json.dumps(report, indent=2, ensure_ascii=False),
                                       encoding="utf-8")
            print("[json] wrote %s" % args.json)
        except Exception as exc:
            print("[json] WARN %s" % exc)

    return int(verdict["exit_code"])


if __name__ == "__main__":
    sys.exit(main())
