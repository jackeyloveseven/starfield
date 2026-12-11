#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fuzz_chaos_monkey.py -- Chaos Monkey adversarial stress harness for Starfield.

Runs Playwright (real Chrome, SwiftShader WebGL) against the REAL starfield.html and
fires thousands of random hostile operations at it: machine-gun clicking 起航/抽卡/星核,
thrashing 编队/曲速, 10ms panel storms, drag-while-Esc, Date.now poisoning, visibilitychange
backgrounding, dirty localStorage injection and WEBGL_lose_context.

It NEVER writes to starfield.html. It only reads it through file://.

Quantified assertions (all must hold):
  A1  0 pageerror / 0 console.error / 0 unhandledrejection over the whole run
  A2  0 NaN/Infinity in sampled engine state (Starfield.getState() etc.)
  A3  0 PERMANENT black screens (canvas sampled every 50 steps, non-black required)
  A4  after final Esc the app is back in normal flight (renderer enabled, started,
      not paused, travel advancing, canvas non-black) -- 100% of rounds
  A5  JS heap does not climb monotonically (sawtooth allowed, ramp is not)

Every finding is emitted as a structured bug record: repro action log (last N actions),
symptom, stack/trace, round/step/seed. The bug list is the primary deliverable.

Usage:
  python tools/fuzz_chaos_monkey.py                     # 10 rounds x 500 steps = 5000 steps
  python tools/fuzz_chaos_monkey.py --rounds 2 --steps 120
  python tools/fuzz_chaos_monkey.py --self-test         # verifies the detectors themselves

Exit codes: 0 PASS, 1 FAIL (assertions), 2 self-test failed, 3 watchdog/harness error.
"""
import argparse
import hashlib
import io
import json
import math
import os
import random
import re
import statistics
import sys
import threading
import time
import traceback
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_URL = (REPO_ROOT / "starfield.html").as_uri()
ARTIFACTS = REPO_ROOT / "tools" / "artifacts"

CHROME_ARGS = [
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--allow-file-access-from-files",
    "--autoplay-policy=no-user-gesture-required",
    "--enable-precise-memory-info",
    "--mute-audio",
    "--disable-dev-shm-usage",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
]

# ---------------------------------------------------------------------------
# In-page runtime library (installed on every navigation via add_init_script).
# Everything is runtime-discovered: no hard-coded button id is required to work.
# ---------------------------------------------------------------------------
PAGE_LIB = r"""
(() => {
  if (window.__chaosLibInstalled) return;
  window.__chaosLibInstalled = true;

  const C = {
    pageerrors: [],
    rejections: [],
    consoleErrors: [],
    caughtInAct: [],
    ctxLost: 0,
    ctxRestored: 0,
    poisons: { dateNowOffset: null, hiddenForced: null, panelTimer: null, glLost: false },
    frame: { n: 0, last: 0 }
  };
  window.__chaos = C;

  addEventListener('error', (e) => {
    try {
      C.pageerrors.push({
        msg: String(e.message || ''),
        src: (e.filename || '') + ':' + (e.lineno || 0) + ':' + (e.colno || 0),
        stack: (e.error && e.error.stack) ? String(e.error.stack) : ''
      });
    } catch (_) {}
  });
  addEventListener('unhandledrejection', (e) => {
    try {
      const r = e.reason;
      C.rejections.push({
        msg: String((r && (r.stack || r.message)) || r),
        stack: (r && r.stack) ? String(r.stack) : ''
      });
    } catch (_) {}
  });
  addEventListener('webglcontextlost', () => { C.ctxLost++; }, true);
  addEventListener('webglcontextrestored', () => { C.ctxRestored++; }, true);
  (function frameTick() {
    C.frame.n++; C.frame.last = performance.now();
    requestAnimationFrame(frameTick);
  })();

  const S = () => window.Starfield;
  const state = () => { try { return (window.Starfield && Starfield.getState) ? Starfield.getState() : null; } catch (e) { return null; } };
  const modal = () => { try { return !!(window.Starfield && Starfield.isModalOpen && Starfield.isModalOpen()); } catch (e) { return null; } };

  const H = {
    visible(el) {
      if (!el) return false;
      try {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1;
      } catch (e) { return false; }
    },
    inViewport(el) {
      try {
        const r = el.getBoundingClientRect();
        return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      } catch (e) { return false; }
    },
    click(el) {
      if (!el) return false;
      try { el.click(); return true; }
      catch (e) { C.caughtInAct.push({ msg: 'click:' + (e && e.message), stack: (e && e.stack) || '' }); return false; }
    },
    byId(id) { return document.getElementById(id); },
    byText(needle) {
      const nodes = document.querySelectorAll('button,[role=button],.control,.destination,.sf-app-status-pill');
      for (const el of nodes) {
        const t = (el.innerText || '').trim();
        if (t && t.indexOf(needle) >= 0 && H.visible(el)) return el;
      }
      return null;
    },
    desc(el) {
      if (!el) return null;
      return {
        id: el.id || '',
        cls: (el.className || '').toString().slice(0, 48),
        text: ((el.innerText || el.value || '') + '').trim().slice(0, 20)
      };
    },
    discover() {
      const q = 'button,[role=button],input[type=button],[onclick],.control,.destination,' +
                '.sf-app-status-pill,.codex-tab,.photo-btn,.sf-card-act-btn,.sc-act-btn,.codex-close,' +
                '.settings-close,.sf-hatch-close,.sf-hb-name-btn';
      const out = [];
      for (const el of document.querySelectorAll(q)) {
        if (!H.visible(el) || !H.inViewport(el)) continue;
        out.push(el);
      }
      return out;
    },
    canvases() {
      return Array.from(document.querySelectorAll('canvas')).filter(c => c.width > 0 && c.height > 0);
    },
    mainCanvas() {
      const cs = H.canvases();
      if (!cs.length) return null;
      let best = null, bestA = -1;
      for (const c of cs) {
        const a = c.width * c.height;
        if (a > bestA && H.visible(c)) { bestA = a; best = c; }
      }
      return best || cs[0];
    },
    glOf(c) {
      if (!c) return null;
      try { return c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'); }
      catch (e) { return null; }
    },
    overlayCovered() {
      try {
        for (const el of Array.from(document.body.children)) {
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') === 0) continue;
          const r = el.getBoundingClientRect();
          if (r.width * r.height < innerWidth * innerHeight * 0.55) continue;
          const bg = st.backgroundColor || '';
          const opaque = bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0.0)';
          if (opaque && (parseInt(st.zIndex, 10) || 0) > 0) {
            return { id: el.id || '', cls: (el.className || '').toString().slice(0, 40) };
          }
        }
      } catch (e) {}
      return null;
    },
    scanNaN(value, path, out, depth, budget) {
      if (out.length >= budget || depth > 6) return;
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) out.push({ path: path, value: String(value) });
        return;
      }
      if (value === null || value === undefined || typeof value !== 'object') return;
      let keys;
      try { keys = Object.keys(value); } catch (e) { return; }
      for (const k of keys) {
        if (out.length >= budget) return;
        let v;
        try { v = value[k]; } catch (e) { continue; }
        if (typeof v === 'function') continue;
        H.scanNaN(v, path + '.' + k, out, depth + 1, budget);
      }
    },
    nanPaths() {
      const out = [];
      const push = (label, fn) => {
        try { H.scanNaN(fn(), label, out, 0, 12); } catch (e) { out.push({ path: label + '.<throw>', value: String(e && e.message) }); }
      };
      push('getState', state);
      push('camera', () => (S() && S().getCamera) ? S().getCamera() : null);
      push('masses', () => (S() && S().getActiveMasses) ? S().getActiveMasses() : null);
      push('fleet', () => (S() && S().getFleet) ? S().getFleet() : null);
      push('dilation', () => (S() && S().getDilationInfo) ? S().getDilationInfo() : null);
      return out;
    },
    engineEnabled() {
      const R = window.StarfieldGPURendererV3;
      if (R && typeof R.enabled === 'boolean') return R.enabled;
      const s = state();
      if (s && typeof s.started === 'boolean') return s.started === true;
      return null;
    },
    telemetry(extra) {
      const s = state() || {};
      const c = H.mainCanvas();
      const gl = H.glOf(c);
      let ctxLost = null;
      try { ctxLost = gl ? gl.isContextLost() : null; } catch (e) {}
      let mem = null;
      try { mem = (performance.memory && performance.memory.usedJSHeapSize) || null; } catch (e) {}
      const t = {
        started: (typeof s.started === 'boolean') ? s.started : null,
        paused: (typeof s.paused === 'boolean') ? s.paused : null,
        travel: (typeof s.travel === 'number') ? s.travel : null,
        warpGear: (s.warpGear !== undefined) ? s.warpGear : null,
        fleet: (s.fleet !== undefined) ? s.fleet : null,
        fps: (s.fps !== undefined) ? s.fps : null,
        modal: modal(),
        engineEnabled: H.engineEnabled(),
        frameN: C.frame.n,
        mem: mem,
        err: C.pageerrors.length,
        rej: C.rejections.length,
        caught: C.caughtInAct.length,
        ctxLostEvents: C.ctxLost,
        ctxRestoredEvents: C.ctxRestored,
        glLostNow: ctxLost,
        canvas: c ? { id: c.id || '', w: c.width, h: c.height } : null,
        covered: H.overlayCovered(),
        poisonedDate: C.poisons.dateNowOffset !== null,
        forcedHidden: C.poisons.hiddenForced,
        nans: H.nanPaths()
      };
      if (extra) Object.assign(t, extra);
      return t;
    },

    /* ---------------- chaos operations ---------------- */
    act(op, p) {
      const out = { op: op, did: {}, clicked: [] };
      const clickRec = (el) => {
        if (!el) return false;
        const d = H.desc(el); const ok = H.click(el);
        if (ok) out.clicked.push(d);
        return ok;
      };
      const rand = (arr) => arr[Math.floor(Math.random() * arr.length)];

      if (op === 'click') {
        const els = H.discover();
        if (p.sel) { clickRec(document.querySelector(p.sel)); }
        else if (els.length) { clickRec(els[Math.min(els.length - 1, Math.max(0, p.idx | 0))]); }
        out.did.n = els.length;
      }

      else if (op === 'begin_storm') {
        const b = H.byId('begin') || H.byText('起航');
        const n = p.n || 5;
        for (let i = 0; i < n; i++) clickRec(b);
        out.did.n = n;
      }

      else if (op === 'hatch') {
        // 抽卡 / 连开星核: open the hatch panel then burst the reveal buttons.
        const openers = ['sf-pilot-core-btn', 'btn-hatch-core', 'sf-dock-btn', 'sf-hl-btn-open-core', 'sf-ticket-btn', 'btn-open-hatch-list'];
        clickRec(H.byId(rand(openers)));
        const chain = ['sf-btn-next-core', 'sf-btn-escort', 'sf-btn-accelerate', 'sf-btn-flip', 'sf-btn-visit'];
        const n = 1 + Math.floor(Math.random() * (p.n || 4));
        for (let i = 0; i < n; i++) {
          const el = H.byId(rand(chain)) || rand(H.discover());
          clickRec(el);
        }
        if (p.close && Math.random() < 0.6) {
          const cl = document.querySelector('.sf-hatch-close') || H.byText('收入天象馆') || H.byText('关闭');
          clickRec(cl);
        }
        out.did.n = n;
      }

      else if (op === 'formation') {
        const b = H.byId('formation-toggle');
        const n = 1 + Math.floor(Math.random() * 6);
        for (let i = 0; i < n; i++) clickRec(b);
        if (S() && S().cycleFormation && Math.random() < 0.5) {
          for (let i = 0; i < n; i++) { try { S().cycleFormation(); } catch (e) { C.caughtInAct.push({msg:'cycleFormation:'+e.message,stack:e.stack||''}); } }
        }
        out.did.n = n;
      }

      else if (op === 'warp') {
        const b = H.byId('warp-toggle');
        const n = 1 + Math.floor(Math.random() * 7);
        for (let i = 0; i < n; i++) clickRec(b);
        if (S() && S().setWarpGear && Math.random() < 0.4) {
          try { S().setWarpGear(Math.floor(Math.random() * 5)); } catch (e) { C.caughtInAct.push({msg:'setWarpGear:'+e.message,stack:e.stack||''}); }
        }
        out.did.n = n;
      }

      else if (op === 'panels_storm') {
        // 10ms 极速互切: a real 10ms setInterval inside the page keeps switching panels.
        if (C.poisons.panelTimer) { clearInterval(C.poisons.panelTimer); C.poisons.panelTimer = null; }
        const ids = ['settings-toggle', 'codex-toggle', 'hangar-toggle', 'upgrades-toggle', 'focus-toggle',
                     'photo-toggle', 'radar-toggle', 'poem-toggle', 'pause-toggle', 'cinema-toggle',
                     'planet-toggle', 'sound-toggle', 'camera-toggle', 'formation-toggle', 'warp-toggle'];
        const ticks = p.ticks || 12;
        let i = 0;
        C.poisons.panelTimer = setInterval(() => {
          i++;
          if (i > ticks) { clearInterval(C.poisons.panelTimer); C.poisons.panelTimer = null; return; }
          const el = H.byId(ids[Math.floor(Math.random() * ids.length)]);
          try { if (el) el.click(); } catch (e) { C.caughtInAct.push({ msg: 'panel:' + e.message, stack: e.stack || '' }); }
          if (i % 3 === 0) {
            try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); } catch (e) {}
          }
        }, 10);
        out.did.n = ticks;
      }

      else if (op === 'esc_burst') {
        const n = 1 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) {
          try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); } catch (e) {}
          try { document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape', bubbles: true })); } catch (e) {}
        }
        out.did.n = n;
      }

      else if (op === 'date_poison') {
        if (!window.__chaosRealDateNow) window.__chaosRealDateNow = Date.now;
        const real = window.__chaosRealDateNow;
        const mode = p.mode || 'jump';
        if (mode === 'jump') C.poisons.dateNowOffset = real() + (Math.random() < 0.5 ? 1 : -1) * (86400000 * (1 + Math.random() * 400));
        else if (mode === 'freeze') C.poisons.dateNowOffset = real();
        else C.poisons.dateNowOffset = 0;
        const off = C.poisons.dateNowOffset;
        Date.now = function () { return off; };
        out.did.mode = mode;
      }
      else if (op === 'date_restore') {
        if (window.__chaosRealDateNow) Date.now = window.__chaosRealDateNow;
        C.poisons.dateNowOffset = null;
        out.did.restored = true;
      }

      else if (op === 'vis_hidden' || op === 'vis_visible') {
        const want = (op === 'vis_hidden');
        try {
          Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return want; } });
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return want ? 'hidden' : 'visible'; } });
        } catch (e) { C.caughtInAct.push({ msg: 'visOverride:' + e.message, stack: e.stack || '' }); }
        C.poisons.hiddenForced = want;
        try { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); } catch (e) {}
        try { document.dispatchEvent(new Event('blur', { bubbles: false })); } catch (e) {}
        out.did.hidden = want;
      }

      else if (op === 'storage_dirty') {
        const junk = ['', '{', 'NOT_A_NUMBER', '-999999', '1e309', 'null', '[1,2,', '"x"', '{\"a\":}',
                      '9999999999999999999999', 'NaN', 'true', '\u0000\u0000', '{"__proto__":{"x":1}}'];
        const known = [];
        try { for (let i = 0; i < localStorage.length; i++) known.push(localStorage.key(i)); } catch (e) {}
        const n = 1 + Math.floor(Math.random() * 4);
        const hits = [];
        for (let i = 0; i < n; i++) {
          let k;
          if (known.length && Math.random() < 0.75) k = known[Math.floor(Math.random() * known.length)];
          else k = 'chaos_junk_' + Math.floor(Math.random() * 5);
          try {
            if (Math.random() < 0.12) localStorage.removeItem(k);
            else localStorage.setItem(k, junk[Math.floor(Math.random() * junk.length)]);
            hits.push(k);
          } catch (e) { C.caughtInAct.push({ msg: 'storage:' + e.message, stack: e.stack || '' }); }
        }
        out.did.keys = hits;
      }

      else if (op === 'gl_lose' || op === 'gl_restore') {
        const c = H.mainCanvas();
        const gl = H.glOf(c);
        if (!gl) { out.did.noGl = true; }
        else {
          const ext = gl.getExtension('WEBGL_lose_context');
          if (!ext) { out.did.noExt = true; }
          else {
            try {
              if (op === 'gl_lose') { ext.loseContext(); C.poisons.glLost = true; }
              else { ext.restoreContext(); C.poisons.glLost = false; }
              out.did.touched = true;
            } catch (e) { C.caughtInAct.push({ msg: op + ':' + e.message, stack: e.stack || '' }); }
          }
        }
      }

      else if (op === 'mouse_drag') {
        // Simple in-page pointer drag over the main canvas (python also does real mouse drags).
        const c = H.mainCanvas();
        if (c) {
          const r = c.getBoundingClientRect();
          const x0 = r.left + r.width * (0.2 + Math.random() * 0.6);
          const y0 = r.top + r.height * (0.2 + Math.random() * 0.6);
          const mk = (type, x, y, b) => new PointerEvent(type, { pointerId: 1, isPrimary: true, clientX: x, clientY: y, button: 0, buttons: b, bubbles: true, cancelable: true, pointerType: 'mouse' });
          try {
            c.dispatchEvent(mk('pointerdown', x0, y0, 1));
            c.dispatchEvent(new MouseEvent('mousedown', { clientX: x0, clientY: y0, button: 0, buttons: 1, bubbles: true }));
            for (let i = 1; i <= 4; i++) {
              const x = x0 + (Math.random() - 0.5) * 220, y = y0 + (Math.random() - 0.5) * 160;
              c.dispatchEvent(mk('pointermove', x, y, 1));
              c.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, buttons: 1, bubbles: true }));
            }
            c.dispatchEvent(mk('pointerup', x0 + 40, y0 + 20, 0));
            c.dispatchEvent(new MouseEvent('mouseup', { clientX: x0 + 40, clientY: y0 + 20, button: 0, bubbles: true }));
            out.did.drag = true;
          } catch (e) { C.caughtInAct.push({ msg: 'drag:' + e.message, stack: e.stack || '' }); }
        }
      }

      else if (op === 'nan_probe') {
        out.did.nan = H.nanPaths();
      }

      return out;
    }
  };

  window.__chaosLib = H;
  window.__chaosStep = function (a) {
    let act = { op: 'noop', did: {} };
    try { act = H.act(a.op, a.p || {}); }
    catch (e) { C.caughtInAct.push({ msg: 'actFatal:' + (a.op) + ':' + (e && e.message), stack: (e && e.stack) || '' }); }
    const t = H.telemetry(act);
    return t;
  };
  window.__chaosDiscover = function () {
    return H.discover().map(H.desc).slice(0, 120);
  };
  window.__chaosOverlay = function () { return H.overlayCovered(); };
  window.__chaosNaN = function () { return H.nanPaths(); };
  window.__chaosFinal = function () {
    const s = (window.Starfield && Starfield.getState) ? Starfield.getState() : null;
    const c = H.mainCanvas(); const gl = H.glOf(c);
    let glLost = null; try { glLost = gl ? gl.isContextLost() : null; } catch (e) {}
    return {
      started: s ? s.started : null,
      paused: s ? s.paused : null,
      travel: s ? s.travel : null,
      modal: (window.Starfield && Starfield.isModalOpen) ? Starfield.isModalOpen() : null,
      engineEnabled: H.engineEnabled(),
      rendererKeys: window.StarfieldGPURendererV3 ? Object.keys(window.StarfieldGPURendererV3).slice(0, 12) : null,
      glLostNow: glLost,
      canvas: c ? { id: c.id || '', w: c.width, h: c.height } : null,
      covered: H.overlayCovered(),
      frameN: C.frame.n,
      mem: (performance.memory && performance.memory.usedJSHeapSize) || null,
      err: C.pageerrors.length, rej: C.rejections.length, caught: C.caughtInAct.length
    };
  };
  window.__chaosResetPoisons = function () {
    try { if (window.__chaosRealDateNow) Date.now = window.__chaosRealDateNow; } catch (e) {}
    C.poisons.dateNowOffset = null;
    try { delete document.hidden; } catch (e) {}
    try { delete document.visibilityState; } catch (e) {}
    C.poisons.hiddenForced = null;
    try { if (C.poisons.panelTimer) { clearInterval(C.poisons.panelTimer); C.poisons.panelTimer = null; } } catch (e) {}
    return true;
  };
  return 'lib-ok';
})();
"""


# ---------------------------------------------------------------------------
# Detector layer -- pure functions so --self-test can unit-test them directly.
# ---------------------------------------------------------------------------
def analyze_canvas_png(png_bytes, lit_threshold=8, max_dark=12, lit_frac_min=0.0012):
    """Return dict describing how black a canvas screenshot is.

    A space scene is mostly dark: the 'permanent black screen' signature is a frame with
    essentially no lit pixels at all (max channel <= max_dark and lit fraction <= lit_frac_min).
    """
    from PIL import Image
    img = Image.open(io.BytesIO(png_bytes)).convert("L")
    hist = img.histogram()
    total = float(sum(hist)) or 1.0
    lit = sum(hist[lit_threshold:]) / total
    mean = sum(i * v for i, v in enumerate(hist)) / total
    mx = max(i for i, v in enumerate(hist) if v > 0)
    # also guard against a fully uniform flat frame (single colour = renderer stalled)
    distinct = sum(1 for v in hist if v > 0)
    is_black = (lit <= lit_frac_min and mx <= max_dark)
    return {
        "mean": round(mean, 3),
        "lit_frac": round(lit, 5),
        "max": mx,
        "distinct_levels": distinct,
        "black": bool(is_black),
        "size": list(img.size),
    }


def analyze_memory(samples):
    """Detect a monotone heap ramp versus a healthy sawtooth.

    PASS = median of 2nd half < 1.8x median of 1st half AND not a near-perfect ramp.
    """
    samples = [int(s) for s in samples if isinstance(s, (int, float)) and s > 0]
    if len(samples) < 8:
        return {"verdict": "INSUFFICIENT", "n": len(samples)}
    n = len(samples)
    half = n // 2
    m1 = statistics.median(samples[:half])
    m2 = statistics.median(samples[half:])
    ramp = (m2 / m1) if m1 else 999.0
    # Spearman rank correlation between step index and heap size: a pure ramp is ~1.0,
    # a healthy GC sawtooth hovers around 0 even if it drifts slightly.
    def ranks(vals):
        order = sorted(range(len(vals)), key=lambda i: vals[i])
        rk = [0.0] * len(vals)
        i = 0
        while i < len(order):
            j = i
            while j + 1 < len(order) and vals[order[j + 1]] == vals[order[i]]:
                j += 1
            avg = (i + j) / 2.0 + 1.0
            for k in range(i, j + 1):
                rk[order[k]] = avg
            i = j + 1
        return rk
    xs = ranks(list(range(n)))
    ys = ranks(samples)
    mx = sum(xs) / n
    my = sum(ys) / n
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    den = math.sqrt(sum((x - mx) ** 2 for x in xs) * sum((y - my) ** 2 for y in ys)) or 1.0
    rho = num / den
    ups = sum(1 for a, b in zip(samples, samples[1:]) if b > a)
    up_ratio = ups / float(n - 1)
    monotone = (rho >= 0.85 and ramp >= 1.25)
    over = ramp > 1.8
    return {
        "verdict": "FAIL" if (monotone or over) else "PASS",
        "n": n,
        "median_first_half": int(m1),
        "median_second_half": int(m2),
        "ramp_ratio": round(ramp, 3),
        "spearman_rho": round(rho, 3),
        "up_ratio": round(up_ratio, 3),
        "reason": "monotone_ramp" if monotone else ("heap_growth" if over else ""),
    }


def sha1_prefix(path, nbytes=None):
    h = hashlib.sha1()
    p = Path(path)
    with p.open("rb") as f:
        while True:
            b = f.read(1 << 20)
            if not b:
                break
            h.update(b)
    return h.hexdigest()[:16], p.stat().st_size


# ---------------------------------------------------------------------------
# Watchdog: never let a UI lock-up hang the whole campaign.
# ---------------------------------------------------------------------------
class Watchdog:
    def __init__(self, seconds, on_fire):
        self.seconds = seconds
        self.on_fire = on_fire
        self.stop = threading.Event()
        self._t = threading.Thread(target=self._run, daemon=True)

    def start(self):
        self._t.start()

    def cancel(self):
        self.stop.set()

    def _run(self):
        if self.stop.wait(self.seconds):
            return
        try:
            self.on_fire()
        finally:
            os._exit(3)


# ---------------------------------------------------------------------------
# Campaign
# ---------------------------------------------------------------------------
PANEL_TOGGLES = [
    "settings-toggle", "codex-toggle", "hangar-toggle", "upgrades-toggle", "focus-toggle",
    "photo-toggle", "radar-toggle", "poem-toggle", "pause-toggle", "cinema-toggle",
    "planet-toggle", "sound-toggle", "camera-toggle",
]

OP_WEIGHTS = [
    ("click", 26),
    ("begin_storm", 5),
    ("hatch", 10),
    ("formation", 6),
    ("warp", 6),
    ("panels_storm", 8),
    ("esc_burst", 6),
    ("drag_esc", 6),
    ("mouse_drag", 4),
    ("date_poison", 3),
    ("vis_hidden", 4),
    ("storage_dirty", 6),
    ("gl_lose", 3),
    ("keys", 6),
    ("nan_probe", 3),
]


class Campaign:
    def __init__(self, args):
        self.args = args
        self.rng = random.Random(args.seed)
        self.rounds = []
        self.bugs = {}
        self.verdicts = []
        self.stats = {
            "steps": 0, "actions": {}, "errors": {"pageerrors": 0, "console_errors": 0, "rejections": 0},
            "black_samples": 0, "black_ambiguous": 0, "nan_hits": 0, "mem_samples": 0,
            "shots": 0, "esc_checks": 0, "esc_pass": 0, "gl_lost": 0, "gl_restored": 0,
            "storage_dirty": 0, "date_poison": 0, "vis_hidden": 0, "slow_steps": 0,
        }
        self.recent = []          # ring buffer of recent actions for repro logs
        self.log = []
        self.page = None
        self.browser = None
        self.console_errors = []
        self.pageerrors = []
        self.rejections = []
        self.shot_dir = Path(args.shots) if args.shots else (ARTIFACTS / ("chaos_shots_" + time.strftime("%Y%m%d_%H%M%S")))
        self.lock = threading.Lock()
        self._t_round = 0
        self._t_step = 0

    # ---- reporting ------------------------------------------------------
    def note_bug(self, category, title, symptom, stack="", extra=None):
        key = category + "|" + re.sub(r"\s+", " ", (title or ""))[:120]
        with self.lock:
            rec = self.bugs.get(key)
            if rec is None:
                rec = {
                    "id": "", "category": category, "title": title, "symptom": symptom,
                    "stack": (stack or "")[:4000], "count": 0, "first_seen": None,
                    "repro": ([dict(self._current_act)] if getattr(self, "_current_act", None) else []) + [dict(a) for a in self.recent[-14:]], "extra": extra or {},
                }
                self.bugs[key] = rec
            rec["count"] += 1
            if rec["first_seen"] is None:
                rec["first_seen"] = {"round": self._t_round, "step": self._t_step,
                                     "seed": self.args.seed, "t": round(time.time(), 3)}
        if self.args.verbose:
            print("  [BUG] %s -- %s" % (category, title))

    def snapshot(self):
        return {
            "meta": {
                "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "python": sys.version.split()[0],
                "url": self.args.url,
                "rounds": self.args.rounds, "steps": self.args.steps,
                "seed": self.args.seed, "mode": self.args.mode,
                "chrome_args": CHROME_ARGS,
                "main_file": self.args.main_meta,
            },
            "verdicts": self.verdicts,
            "stats": self.stats,
            "bugs": [dict(v, id="BUG-%02d" % (i + 1)) for i, (k, v) in enumerate(sorted(self.bugs.items()))],
            "rounds": self.rounds,
        }

    def write_report(self, path=None):
        path = Path(path or self.args.report or (ARTIFACTS / ("chaos_report_%s.json" % time.strftime("%Y%m%d_%H%M%S"))))
        path.parent.mkdir(parents=True, exist_ok=True)
        data = self.snapshot()
        data["overall"] = self.overall()
        with path.open("w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1, default=str)
        return path

    def overall(self):
        if not self.verdicts:
            return "INCOMPLETE"
        return "PASS" if all(v["pass"] for v in self.verdicts) else "FAIL"

    # ---- browser plumbing ----------------------------------------------
    def launch(self, p):
        self.browser = p.chromium.launch(channel="chrome", headless=not self.args.headful, args=CHROME_ARGS)
        ctx = self.browser.new_context(viewport={"width": self.args.width, "height": self.args.height},
                                       accept_downloads=False)
        self.page = ctx.new_page()
        self.page.set_default_timeout(15000)
        self.page.add_init_script(PAGE_LIB)
        self.page.on("pageerror", self._on_pageerror)
        self.page.on("console", self._on_console)
        self.page.on("crash", self._on_crash)

    def _on_pageerror(self, err):
        self.pageerrors.append({"msg": str(err), "round": self._t_round, "step": self._t_step,
                                "t": round(time.time(), 3)})
        if len(self.pageerrors) <= 60:
            self.note_bug("pageerror", str(err)[:160], "未捕获异常抛出到 window.onerror",
                          stack=str(getattr(err, "stack", "") or ""))
        self.stats["errors"]["pageerrors"] += 1

    def _on_console(self, msg):
        try:
            if msg.type != "error":
                return
            text = msg.text
        except Exception:
            return
        rec = {"msg": text[:600], "round": self._t_round, "step": self._t_step}
        self.console_errors.append(rec)
        self.stats["errors"]["console_errors"] += 1
        if len(self.console_errors) <= 60:
            self.note_bug("console_error", text[:160], "console.error 输出", stack=text[:2000])

    def _on_crash(self, *_):
        self.note_bug("page_crash", "renderer crashed", "页面/渲染进程崩溃（page.on('crash')）")

    # ---- helpers --------------------------------------------------------
    def boot(self, url):
        self.page.goto(url, wait_until="load", timeout=self.args.boot_timeout * 1000)
        self.page.wait_for_function("!!(window.Starfield && typeof window.Starfield.getState === 'function')",
                                    timeout=self.args.boot_timeout * 1000)
        # wait for the first rendered frames so canvas screenshots are meaningful
        try:
            self.page.wait_for_function("window.__chaos && window.__chaos.frame.n > 5", timeout=15000)
        except Exception:
            pass
        time.sleep(0.4)

    def reset_storage_rng(self):
        pass

    def page_errors_sync(self):
        """Pull in-page error sinks (window 'error' / unhandledrejection listeners)."""
        try:
            sink = self.page.evaluate("() => ({ e: window.__chaos ? window.__chaos.pageerrors.length : 0,"
                                      " r: window.__chaos ? window.__chaos.rejections.length : 0,"
                                      " c: window.__chaos ? window.__chaos.caughtInAct.length : 0 })")
        except Exception:
            return
        # The Playwright listeners already count pageerror/console; in-page sinks add stack detail.
        if sink["r"] > self.rejections.__len__():
            try:
                new = self.page.evaluate("window.__chaos.rejections.slice(%d)" % len(self.rejections))
            except Exception:
                new = []
            for item in new:
                rec = {"msg": item.get("msg", ""), "stack": item.get("stack", ""),
                       "round": self._t_round, "step": self._t_step}
                self.rejections.append(rec)
                self.stats["errors"]["rejections"] += 1
                self.note_bug("unhandled_rejection", rec["msg"][:160], "未捕获 Promise rejection",
                              stack=rec["stack"][:2000])
        if sink["c"] > 0:
            try:
                caught = self.page.evaluate("window.__chaos.caughtInAct.splice(0, window.__chaos.caughtInAct.length)")
            except Exception:
                caught = []
            for item in caught:
                self.note_bug("harness_caught_op_error", "chaos op threw inside page: " + item.get("msg", "")[:100],
                              "混沌操作期间 UI 事件处理抛出异常（被 harness 捕获）",
                              stack=item.get("stack", "")[:2000])

    def shot(self, label):
        """Screenshot the main canvas region and judge black-screen state."""
        if not self.args.shots and not self.args.force_shots:
            pass
        try:
            box = self.page.evaluate("""() => {
                const H = window.__chaosLib; const c = H.mainCanvas();
                if (!c) return null;
                const r = c.getBoundingClientRect();
                let glLost = null;
                try { const gl = H.glOf(c); glLost = gl ? gl.isContextLost() : null; } catch (e) {}
                return { x: Math.max(0, r.left), y: Math.max(0, r.top),
                         width: Math.max(2, Math.min(r.width, innerWidth - Math.max(0, r.left))),
                         height: Math.max(2, Math.min(r.height, innerHeight - Math.max(0, r.top))),
                         covered: H.overlayCovered(), glLost: glLost };
            }""")
        except Exception as e:
            self.note_bug("harness_shot_failed", "canvas box query failed", str(e)[:300])
            return None
        if not box:
            return None
        png = self.page.screenshot(clip={"x": box["x"], "y": box["y"],
                                        "width": box["width"], "height": box["height"]}, type="png")
        self.stats["shots"] += 1
        info = analyze_canvas_png(png)
        info["label"] = label
        info["covered"] = box["covered"]
        info["glLost"] = box.get("glLost")
        if self.args.keep_shots:
            self.shot_dir.mkdir(parents=True, exist_ok=True)
            (self.shot_dir / (label + ".png")).write_bytes(png)
        if info["black"]:
            if box.get("glLost"):
                # 我们刚刚注入了 WEBGL_lose_context，此时黑屏属于预期短路；单列为 ambiguous
                self.stats["black_ambiguous"] += 1
                info["verdict"] = "BLACK_GL_LOST"
            elif box["covered"]:
                self.stats["black_ambiguous"] += 1
                info["verdict"] = "BLACK_COVERED"
            else:
                self.stats["black_samples"] += 1
                info["verdict"] = "BLACK"
                self.note_bug("black_screen", "主 canvas 全黑（无遮挡）",
                              "Canvas 截图 %s：mean=%s lit=%s max=%s" % (label, info["mean"], info["lit_frac"], info["max"]),
                              extra={"shot": info})
            if self.args.keep_shots:
                (self.shot_dir / (label + "_BLACK.png")).write_bytes(png)
        return info

    def ensure_gl_alive(self, budget_s=3.0):
        """If our own chaos op left the GL context lost, restore it and wait for recovery."""
        deadline = time.time() + budget_s
        try:
            while time.time() < deadline:
                lost = self.page.evaluate("""() => {
                    try {
                        const H = window.__chaosLib; const c = H.mainCanvas();
                        const gl = H.glOf(c);
                        if (!gl) return null;
                        return gl.isContextLost();
                    } catch (e) { return null; }
                }""")
                if not lost:
                    return True
                self.page.evaluate("""() => {
                    try {
                        const H = window.__chaosLib; const c = H.mainCanvas();
                        const gl = H.glOf(c); if (!gl) return false;
                        const ext = gl.getExtension('WEBGL_lose_context');
                        if (ext) { try { ext.restoreContext(); } catch (e) {} }
                        return true;
                    } catch (e) { return false; }
                }""")
                time.sleep(0.30)
        except Exception:
            return None
        return False

    def sample_state(self, tele, extra=None):
        """Cheap per-step consistency sampling (NaN + invariants)."""
        nans = (tele or {}).get("nans") or (extra or {}).get("did", {}).get("nan")
        if nans:
            for item in nans:
                self.stats["nan_hits"] += 1
                self.note_bug("nan_state", "数值 NaN/Infinity: " + item.get("path", "?"),
                              "采样到非有限数值 %s = %s" % (item.get("path"), item.get("value")),
                              extra={"path": item.get("path"), "value": item.get("value")})
        for k, v in (tele or {}).items():
            if isinstance(v, float) and not math.isfinite(v):
                self.stats["nan_hits"] += 1
                self.note_bug("nan_state", "telemetry %s 非有限: %s" % (k, v), "telemetry 字段非有限")

    def esc_recovery(self):
        """Press Esc a few times and verdict whether we are back in a normal flight state."""
        self.ensure_gl_alive()
        for _ in range(3):
            try:
                self.page.keyboard.press("Escape")
            except Exception:
                pass
            time.sleep(0.15)
        time.sleep(0.40)
        t0 = self.page.evaluate("() => { const s = Starfield.getState(); return { travel: s.travel, started: s.started, paused: s.paused, modal: Starfield.isModalOpen(), engineEnabled: (window.StarfieldGPURendererV3 && typeof window.StarfieldGPURendererV3.enabled === 'boolean') ? window.StarfieldGPURendererV3.enabled : null, frame: window.__chaos.frame.n, glLost: (function(){ try { const c=document.querySelector('canvas'); return c && c.getContext('webgl2') ? c.getContext('webgl2').isContextLost() : null; } catch(e){ return null; } })() }; }")
        time.sleep(0.75)
        t1 = self.page.evaluate("() => { const s = Starfield.getState(); return { travel: s.travel, frame: window.__chaos.frame.n, mem: performance.memory ? performance.memory.usedJSHeapSize : null }; }")
        info = self.shot("esc_%02d" % self._t_round)
        self.stats["esc_checks"] += 1
        advanced = (t1["travel"] - t0["travel"]) > 1e-6
        frames_alive = (t1["frame"] - t0["frame"]) >= 1
        ok = (
            t0["started"] is True
            and t0["paused"] is False
            and t0["modal"] is False
            and (t0["engineEnabled"] is not False)
            and advanced and frames_alive
            and not t0.get("glLost")
            and not (info and info.get("verdict") in ("BLACK", "BLACK_GL_LOST"))
        )
        detail = {
            "round": self._t_round, "started": t0["started"], "paused": t0["paused"],
            "modal": t0["modal"], "engineEnabled": t0["engineEnabled"],
            "travel_delta": round((t1["travel"] - t0["travel"]), 4),
            "frames_delta": t1["frame"] - t0["frame"],
            "glLost": t0.get("glLost"),
            "canvas": info, "pass": bool(ok),
        }
        if not ok:
            self.note_bug("esc_lockup", "Esc 后未回到正常飞行态",
                          "started=%s paused=%s modal=%s engine=%s travelΔ=%s framesΔ=%s canvas=%s"
                          % (detail["started"], detail["paused"], detail["modal"], detail["engineEnabled"],
                             detail["travel_delta"], detail["frames_delta"], detail["canvas"]),
                          extra=detail)
        else:
            self.stats["esc_pass"] += 1
        return detail

    def reset_poisons(self):
        try:
            self.page.evaluate("() => window.__chaosResetPoisons()")
        except Exception:
            pass
        self.ensure_gl_alive()
        time.sleep(0.2)

    # ---- one chaos step -------------------------------------------------
    def run_step(self):
        op, params = self.choose_op()
        self._current_act = {"op": op, "params": params, "round": self._t_round, "step": self._t_step, "pending": True}
        t_start = time.time()
        try:
            if op == "keys":
                # 真实键盘事件（非合成），每按一次不等待
                for k in params.get("keys", ["Escape"]):
                    self.page.keyboard.press(k)
                tele = self.page.evaluate("(a) => window.__chaosStep(a)", {"op": "noop", "p": {}})
                tele["clicked"] = []
                tele["did"] = {"keys": params.get("keys")}
            elif op == "drag_esc":
                # 边拖拽边按 Esc：真实鼠标按住主 canvas 拖动，中途真实按 Esc，再继续拖
                box = self.page.evaluate("""() => {
                    const H = window.__chaosLib; const c = H.mainCanvas();
                    if (!c) return null; const r = c.getBoundingClientRect();
                    return {x: r.left + r.width * 0.55, y: r.top + r.height * 0.5, w: r.width, h: r.height};
                }""")
                if not box:
                    tele = self.page.evaluate("(a) => window.__chaosStep(a)", {"op": "noop", "p": {}})
                else:
                    x0, y0 = box["x"], box["y"]
                    self.page.mouse.move(x0, y0)
                    self.page.mouse.down()
                    self.page.mouse.move(x0 + self.rng.uniform(-160, 160), y0 + self.rng.uniform(-120, 120), steps=4)
                    self.page.keyboard.press("Escape")
                    self.page.mouse.move(x0 + self.rng.uniform(-260, 260), y0 + self.rng.uniform(-180, 180), steps=5)
                    if self.rng.random() < 0.6:
                        self.page.keyboard.press("Escape")
                    self.page.mouse.up()
                    tele = self.page.evaluate("(a) => window.__chaosStep(a)", {"op": "noop", "p": {}})
                    tele["did"] = {"drag_esc": True}
                    tele["clicked"] = []
            else:
                tele = self.page.evaluate("(a) => window.__chaosStep(a)", {"op": op, "p": params})
        except Exception as e:
            dt = time.time() - t_start
            self.note_bug("step_evaluate_failed", "chaos 步骤 evaluate 失败: " + str(e)[:120],
                          "步骤 op=%s 抛出: %s (耗时 %.1fs)" % (op, str(e)[:400], dt))
            self.stats["slow_steps"] += 1
            return None
        dt = time.time() - t_start
        if dt > 5.0 and self._t_step >= 5:
            self.stats["slow_steps"] += 1
            self.note_bug("slow_step", "单步 UI 阻塞 %.1fs (>5s)" % dt,
                          "op=%s 执行耗时 %.2fs，疑似主线程被阻塞" % (op, dt))
        self.stats["steps"] += 1
        self.stats["actions"][op] = self.stats["actions"].get(op, 0) + 1
        acted = {"op": op, "params": params, "clicked": (tele or {}).get("clicked", [])[:4],
                 "did": {k: v for k, v in ((tele or {}).get("did") or {}).items() if k in ("n", "mode", "keys", "hidden", "touched")},
                 "round": self._t_round, "step": self._t_step}
        self._current_act = None
        self.recent.append(acted)
        if len(self.recent) > 40:
            self.recent.pop(0)
        self.sample_state(tele)
        if tele:
            lost_now = tele.get("glLostNow")
            if lost_now and op == "gl_lose":
                self.stats["gl_lost"] += 1
            if (not lost_now) and op == "gl_restore":
                self.stats["gl_restored"] += 1
            if op == "storage_dirty":
                self.stats["storage_dirty"] += 1
            if op == "date_poison":
                self.stats["date_poison"] += 1
            if op == "vis_hidden":
                self.stats["vis_hidden"] += 1
        if tele and tele.get("rej"):
            self.page_errors_sync()
        if self.args.keep_shots:
            self.shot_dir.mkdir(parents=True, exist_ok=True)
        return tele

    def choose_op(self):
        """Weighted random op + forced follow-ups (restore poisons, sample, etc.)."""
        # maintain: if Date.now poisoned for >2 steps -> restore; if hidden forced for >2 -> restore;
        # if GL context lost for >2 steps -> restore.
        if self._pending_restore:
            pending = self._pending_restore[0]
            if pending["left"] <= 0:
                self._pending_restore.pop(0)
                return pending["restore_op"], pending.get("params", {})
            pending["left"] -= 1
            if pending["left"] == 0:
                return pending["restore_op"], pending.get("params", {})
        total = sum(w for _, w in OP_WEIGHTS)
        r = self.rng.uniform(0, total)
        acc = 0.0
        op = "click"
        for name, w in OP_WEIGHTS:
            acc += w
            if r <= acc:
                op = name
                break
        p = {}
        if op == "click":
            p = {"idx": self.rng.randint(0, 60)}
        elif op == "begin_storm":
            p = {"n": self.rng.choice([3, 5, 8, 12])}
        elif op == "hatch":
            p = {"n": 4, "close": self.rng.random() < 0.5}
        elif op == "panels_storm":
            p = {"ticks": self.rng.choice([8, 12, 18, 25])}
        elif op == "date_poison":
            p = {"mode": self.rng.choice(["jump", "freeze"])}
            self._pending_restore.append({"left": 2, "restore_op": "date_restore"})
        elif op == "vis_hidden":
            self._pending_restore.append({"left": 2, "restore_op": "vis_visible"})
        elif op == "gl_lose":
            self._pending_restore.append({"left": 2, "restore_op": "gl_restore"})
        elif op == "drag_esc":
            p = {}
        elif op == "keys":
            p = {"keys": [self.rng.choice(["Escape", "Space", "ArrowUp", "ArrowDown", "ArrowLeft",
                                           "ArrowRight", "Enter", "Tab", "KeyF", "KeyH", "KeyC", "KeyR",
                                           "KeyP", "KeyM", "KeyS", "Digit1", "Digit2", "Digit3"])]
                 }
        return op, p

    # ---- round / campaign ----------------------------------------------
    def run_round(self, idx):
        self._t_round = idx
        self._pending_restore = []
        self.rng = random.Random(self.args.seed * 1000 + idx)
        self.boot(self.args.url)
        # establish a clean baseline: a short quiet warm-up so the first frames render
        if idx == 0:
            self.page.evaluate("document.getElementById('begin') && document.getElementById('begin').click()")
            time.sleep(1.0)
        round_rec = {"round": idx, "steps": 0, "mem": [], "shots": [], "esc": None}
        start_errors = dict(self.stats["errors"])
        for step in range(self.args.steps):
            self._t_step = step
            tele = self.run_step()
            if tele:
                if step % 10 == 0 and tele.get("mem"):
                    round_rec["mem"].append(int(tele["mem"]))
                    self.stats["mem_samples"] += 1
                if step % 50 == 0:
                    self.ensure_gl_alive()
                    info = self.shot("r%02d_s%04d" % (idx, step))
                    if info:
                        round_rec["shots"].append({"step": step, "black": info.get("verdict"),
                                                   "lit": info.get("lit_frac"), "mean": info["mean"],
                                                   "covered": bool(info.get("covered"))})
                if (step + 1) % 100 == 0 and self.args.verbose:
                    print("  round %d step %d/%d  mem=%sMB  errs=%d  modal=%s"
                          % (idx, step + 1, self.args.steps,
                             round((tele.get("mem") or 0) / 1048576.0, 1),
                             self.stats["errors"]["pageerrors"] + self.stats["errors"]["console_errors"]
                             + self.stats["errors"]["rejections"], tele.get("modal")))
            self._t_step = step + 1
        round_rec["steps"] = self.stats["steps"]
        self.reset_poisons()
        # final per-round verdict: Esc must land us in normal flight
        try:
            round_rec["esc"] = self.esc_recovery()
        except Exception as e:
            self.note_bug("harness_esc_failed", "esc_recovery 调用失败", str(e)[:500])
            round_rec["esc"] = {"pass": False, "error": str(e)[:400]}
        round_rec["memory"] = analyze_memory(round_rec["mem"])
        round_rec["errors"] = {k: self.stats["errors"][k] - start_errors[k] for k in self.stats["errors"]}
        self.rounds.append(round_rec)
        return round_rec

    def run(self):
        t0 = time.time()
        meta = {}
        try:
            if self.args.url.startswith("file://"):
                local = Path(self.args.url.replace("file:///", "").replace("/", os.sep))
                if local.exists():
                    digest, size = sha1_prefix(local)
                    meta = {"path": str(local), "size": size, "sha1_16": digest,
                            "mtime": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(local.stat().st_mtime))}
        except Exception:
            meta = {}
        self.args.main_meta = meta
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            self.launch(p)
            for i in range(self.args.rounds):
                print("[round %d/%d] booting %s ..." % (i + 1, self.args.rounds, self.args.url))
                r = self.run_round(i)
                print("[round %d/%d] steps=%d  mem=%s  esc=%s  errors=%s"
                      % (i + 1, self.args.rounds, r["steps"], r["memory"].get("verdict"),
                         "PASS" if (r.get("esc") or {}).get("pass") else "FAIL", r["errors"]))
            try:
                self.browser.close()
            except Exception:
                pass
        self.build_verdicts(time.time() - t0)

    def build_verdicts(self, elapsed):
        e = self.stats["errors"]
        err_total = e["pageerrors"] + e["console_errors"] + e["rejections"]
        self.verdicts.append({
            "id": "A1_no_errors", "pass": err_total == 0,
            "detail": {"pageerrors": e["pageerrors"], "console_errors": e["console_errors"],
                       "unhandled_rejections": e["rejections"], "harness_caught": None},
            "requirement": "0 pageerror / 0 console.error / 0 未捕获 Promise rejection",
        })
        self.verdicts.append({
            "id": "A2_no_nan", "pass": self.stats["nan_hits"] == 0,
            "detail": {"nan_hits": self.stats["nan_hits"]},
            "requirement": "0 NaN/Infinity 数值（采样 Starfield.getState() 等）",
        })
        self.verdicts.append({
            "id": "A3_no_black_screen", "pass": self.stats["black_samples"] == 0,
            "detail": {"black_samples": self.stats["black_samples"], "black_covered_ambiguous": self.stats["black_ambiguous"],
                       "shots": self.stats["shots"]},
            "requirement": "0 永久黑屏（每 50 步截图主 canvas）",
        })
        esc_rounds = [r for r in self.rounds if r.get("esc")]
        esc_pass = sum(1 for r in esc_rounds if (r.get("esc") or {}).get("pass"))
        self.verdicts.append({
            "id": "A4_esc_returns_to_flight", "pass": len(esc_rounds) > 0 and esc_pass == len(esc_rounds),
            "detail": {"rounds_checked": len(esc_rounds), "rounds_pass": esc_pass,
                       "checks": self.stats["esc_checks"]},
            "requirement": "结束按 Esc 100% 回到正常飞行态（引擎 enabled 且画面非黑）",
        })
        mem_fail = [r for r in self.rounds if (r.get("memory") or {}).get("verdict") == "FAIL"]
        insufficient = [r for r in self.rounds if (r.get("memory") or {}).get("verdict") == "INSUFFICIENT"]
        self.verdicts.append({
            "id": "A5_memory_not_ramping",
            "pass": len(mem_fail) == 0 and len(insufficient) < max(1, len(self.rounds)),
            "detail": {"rounds": [{"round": r["round"], **r.get("memory", {})} for r in self.rounds],
                       "insufficient_rounds": len(insufficient), "failed_rounds": len(mem_fail)},
            "requirement": "内存不单调爬坡（采样 usedJSHeapSize）",
        })
        self.stats["elapsed_s"] = round(elapsed, 1)
        self.stats["steps"] = self.stats["steps"]


# ---------------------------------------------------------------------------
# --self-test: prove the detectors actually FAIL on bad input.
# ---------------------------------------------------------------------------
def selftest(args):
    from PIL import Image
    fails = []
    passed = []
    t0 = time.time()
    print("=== SELF-TEST: detector layer ===")

    # --- 1. black-screen detector: pure black must be BLACK, space scene must not ---
    try:
        buf = io.BytesIO()
        Image.new("RGB", (320, 200), (0, 0, 0)).save(buf, format="PNG")
        black_info = analyze_canvas_png(buf.getvalue())
        assert black_info["black"] is True, "pure black not detected: %s" % black_info

        import random as _r
        rnd = _r.Random(7)
        img = Image.new("RGB", (320, 200), (3, 3, 6))
        px = img.load()
        for _ in range(600):
            x = rnd.randrange(320); y = rnd.randrange(200)
            v = rnd.randrange(120, 255)
            px[x, y] = (v, v, v)
        buf = io.BytesIO(); img.save(buf, format="PNG")
        space_info = analyze_canvas_png(buf.getvalue())
        assert space_info["black"] is False, "starfield-like frame misread as black: %s" % space_info

        buf = io.BytesIO(); Image.new("RGB", (320, 200), (5, 5, 5)).save(buf, format="PNG")
        near_black = analyze_canvas_png(buf.getvalue())
        assert near_black["black"] is True, "flat dark frame not flagged: %s" % near_black
        passed.append("black_detector")
        print("  [PASS] black-screen detector: black -> BLACK, starfield -> OK, flat dark -> BLACK")
    except AssertionError as e:
        fails.append(("black_detector", str(e)))
        print("  [FAIL] black-screen detector: %s" % e)

    # --- 2. memory-ramp detector: monotone ramp FAIL, sawtooth PASS ---
    try:
        ramp = [40_000_000 + i * 900_000 for i in range(40)]
        v_ramp = analyze_memory(ramp)
        assert v_ramp["verdict"] == "FAIL", "monotone heap ramp not detected: %s" % v_ramp

        saw = [50_000_000 + (i % 3) * 4_000_000 for i in range(60)]
        v_saw = analyze_memory(saw)
        assert v_saw["verdict"] == "PASS", "healthy sawtooth false-positive: %s" % v_saw

        leak = [30_000_000] * 20 + [90_000_000] * 20  # step jump without monotone growth
        assert analyze_memory(leak)["verdict"] == "FAIL", "step-jump not detected"
        passed.append("memory_detector")
        print("  [PASS] memory detector: ramp -> FAIL, sawtooth -> PASS, step-jump -> FAIL")
    except AssertionError as e:
        fails.append(("memory_detector", str(e)))
        print("  [FAIL] memory detector: %s" % e)

    # --- 3/4. live page: NaN scanner + injected pageerror must produce FAIL verdicts ---
    from playwright.sync_api import sync_playwright
    camp = Campaign(args)
    injected_ok = False
    nan_ok = False
    clean_ok = False
    try:
        with sync_playwright() as p:
            camp.launch(p)
            camp.boot(args.url)
            camp._pending_restore = []
            camp._t_round = 0
            # --- 3a. clean phase: 25 steps, no detector may fire ---
            for step in range(25):
                camp._t_step = step
                camp.run_step()
            clean_errors = sum(camp.stats["errors"].values())
            clean_ok = (clean_errors == 0 and camp.stats["nan_hits"] == 0)
            print("  [%s] clean sanity: errors=%d nan=%d after 25 steps"
                  % ("PASS" if clean_ok else "FAIL", clean_errors, camp.stats["nan_hits"]))
            if not clean_ok:
                fails.append(("clean_sanity", "false positive on clean run: %s" % camp.stats["errors"]))

            # --- 3b. NaN detector: NaN injected into live engine state (masses/fleet) ---
            injected = camp.page.evaluate("""() => {
                const out = {};
                try { const a = window.Starfield.getActiveMasses(); if (a && a.length) { out.massBefore = a[0].x; a[0].x = NaN; } } catch (e) { out.massErr = String(e); }
                try { const f = window.Starfield.getFleet(); if (f && f.length) { out.fleetBefore = f[0].speed; f[0].speed = NaN; } } catch (e) { out.fleetErr = String(e); }
                return out;
            }""")
            before = camp.stats["nan_hits"]
            camp.run_step()
            nan_ok = camp.stats["nan_hits"] > before
            # restore so the following fault-injection phase is not polluted
            camp.page.evaluate("""() => {
                try { const a = window.Starfield.getActiveMasses(); if (a && a.length && Number.isNaN(a[0].x)) a[0].x = 0; } catch (e) {}
                try { const f = window.Starfield.getFleet(); if (f && f.length && Number.isNaN(f[0].speed)) f[0].speed = 0; } catch (e) {}
                return true;
            }""")
            print("  [%s] NaN detector: injection %s raised nan_hits %d -> %d"
                  % ("PASS" if nan_ok else "FAIL", json.dumps(injected), before, camp.stats["nan_hits"]))
            if not nan_ok:
                fails.append(("nan_detector", "NaN injection not detected"))

            # --- 4. pageerror + unhandled rejection detectors ---
            camp.page.evaluate("() => { setTimeout(function () { throw new Error('SELFTEST_INJECTED_PAGEERROR'); }, 0); }")
            camp.page.evaluate("() => { Promise.reject(new Error('SELFTEST_INJECTED_REJECTION')); }")
            for step in range(40):
                camp._t_step = step
                camp.run_step()
                if camp.stats["errors"]["pageerrors"] and camp.stats["errors"]["rejections"]:
                    break
            cats = {b["category"] for b in camp.bugs.values()}
            injected_ok = (camp.stats["errors"]["pageerrors"] > 0
                           and camp.stats["errors"]["rejections"] > 0
                           and "pageerror" in cats and "unhandled_rejection" in cats)
            print("  [%s] fault injection: pageerrors=%d rejections=%d console_errors=%d categories=%s"
                  % ("PASS" if injected_ok else "FAIL",
                     camp.stats["errors"]["pageerrors"], camp.stats["errors"]["rejections"],
                     camp.stats["errors"]["console_errors"], sorted(cats)))
            if not injected_ok:
                fails.append(("fault_injection", "injected pageerror/rejection not captured: %s" % camp.stats["errors"]))

            # --- 5. verdict aggregation must be FAIL when faults were captured ---
            camp.build_verdicts(0.0)
            overall = camp.overall()
            a1 = [v for v in camp.verdicts if v["id"] == "A1_no_errors"][0]
            agg_ok = (overall == "FAIL" and a1["pass"] is False)
            print("  [%s] verdict aggregation: overall=%s A1.pass=%s" % ("PASS" if agg_ok else "FAIL", overall, a1["pass"]))
            if agg_ok:
                passed.append("fault_injection")
            else:
                fails.append(("aggregation", "overall must be FAIL when errors were captured"))
            try:
                camp.browser.close()
            except Exception:
                pass
    except Exception as e:
        fails.append(("live_selftest", str(e)[:400]))
        print("  [FAIL] live self-test crashed: %s" % e)
        traceback.print_exc()

    if clean_ok and nan_ok:
        passed.append("nan_detector")
    total = len(passed)
    print("=== SELF-TEST %s (%d checks passed, %d failed, %.1fs) ==="
          % ("PASS" if not fails else "FAIL", total, len(fails), time.time() - t0))
    for name, why in fails:
        print("  - FAILED CHECK %s: %s" % (name, why))
    return 0 if not fails else 2


# ---------------------------------------------------------------------------
def main(argv=None):
    ap = argparse.ArgumentParser(description="Chaos Monkey adversarial stress harness for starfield.html")
    ap.add_argument("--rounds", type=int, default=10, help="轮数（默认 10）")
    ap.add_argument("--steps", type=int, default=500, help="每轮步数（默认 500）")
    ap.add_argument("--seed", type=int, default=20251211, help="混沌随机种子")
    ap.add_argument("--url", default=DEFAULT_URL, help="目标 URL（默认 file:// 指向仓库主文件）")
    ap.add_argument("--mode", default="chaos", help="模式标记，仅写入报告")
    ap.add_argument("--report", default=None, help="JSON 报告输出路径")
    ap.add_argument("--shots", default=None, help="截图前缀目录")
    ap.add_argument("--keep-shots", action="store_true", help="保存截图到磁盘")
    ap.add_argument("--force-shots", action="store_true", help="强制每 50 步截图（默认即截图）")
    ap.add_argument("--headful", action="store_true", help="显示浏览器窗口（默认 headless）")
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--height", type=int, default=800)
    ap.add_argument("--boot-timeout", type=int, default=120, help="启动等待秒数")
    ap.add_argument("--hard-timeout", type=int, default=3600, help="总看门狗秒数")
    ap.add_argument("--verbose", action="store_true")
    ap.add_argument("--self-test", action="store_true", help="自检：验证检测器在坏输入下报 FAIL")
    args = ap.parse_args(argv)
    args.force_shots = True

    if args.self_test:
        return selftest(args)

    camp = Campaign(args)

    def on_fire():
        print("[WATCHDOG] 超时 %ss，转储部分报告并退出" % args.hard_timeout)
        try:
            path = camp.write_report()
            print("[WATCHDOG] partial report -> %s" % path)
        except Exception:
            traceback.print_exc()

    wd = Watchdog(args.hard_timeout, on_fire)
    wd.start()
    try:
        camp.run()
    except Exception:
        traceback.print_exc()
        camp.build_verdicts(0.0)
    path = camp.write_report()
    wd.cancel()

    print("\n================ CHAOS MONKEY RESULT ================")
    for v in camp.verdicts:
        print("  [%s] %-26s %s" % ("PASS" if v["pass"] else "FAIL", v["id"], v.get("requirement", "")))
        if not v["pass"]:
            print("         detail: %s" % json.dumps(v.get("detail"), ensure_ascii=False)[:600])
    print("  steps=%d  actions=%s" % (camp.stats["steps"], json.dumps(camp.stats["actions"], ensure_ascii=False)))
    print("  shots=%d black=%d ambiguous=%d nan=%d slow=%d"
          % (camp.stats["shots"], camp.stats["black_samples"], camp.stats["black_ambiguous"],
             camp.stats["nan_hits"], camp.stats["slow_steps"]))
    print("  bugs=%d  report=%s" % (len(camp.bugs), path))
    print("  OVERALL: %s (%.1fs)" % (camp.overall(), camp.stats.get("elapsed_s", 0)))
    for i, b in enumerate(camp.snapshot()["bugs"]):
        print("  %s [%s] %s x%d" % (b["id"], b["category"], b["title"][:90], b["count"]))
    print("=====================================================")
    return 0 if camp.overall() == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
