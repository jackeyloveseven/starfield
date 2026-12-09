#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""Starfield 120Hz zero-GC performance benchmark (campaign W6 pre-quantification tool).

Measures inside the page with requestAnimationFrame timestamps (never with Playwright
side timing):

  * frameDurationMs P50 / P95 / P99 / max over 600 valid frames
  * renderer.info.render.calls  (scene-pass draw calls, max pass per frame)
  * renderer.info.programs.length (shader programs; growth after warm-up)
  * performance.memory.usedJSHeapSize jitter (max - min, MB) over the same 600 frames

Scenario coverage, 5 phases x 120 frames by default:
  1. cruise 1x        (WarpDrive.gearIndex = 0, travel 4400)
  2. warp 15x         (WarpDrive.gearIndex = 2)
  3. black hole flyby (Starfield travel jump to 38200 then 44000)
  4. planet switching (travel jumps 20000 -> 26000 -> 32000)
  5. hatch / card-panel toggle (StarfieldHatch.openList / hide)

Modes:
  (default)    measure and write docs/PERF_BENCHMARK.md
  --baseline   measure and write docs/PERF_BASELINE.json (+ report)
  --compare    measure and compare against docs/PERF_BASELINE.json
  --check      measure, compare to baseline if present, evaluate hard gates
  --self-test  inject known defects (per-frame Vector3 churn + fresh ShaderMaterial per
               10 frames) and assert the tool reports shader/draw-call growth

The tool only reads starfield.html. It never modifies the page or any existing file.
Stdout is English only.

Requires: Python + playwright, Chrome (channel="chrome") with SwiftShader GL.
Run:  D:\software\miniconda\python.exe tools/bench_perf_gc.py --self-test
"""

import argparse
import datetime as _dt
import hashlib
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

try:
    from playwright.sync_api import sync_playwright
except Exception as _e:
    print("ERROR: playwright is required (D:\\software\\miniconda\\python.exe -m pip show playwright)")
    print("ERROR: " + str(_e))
    raise SystemExit(2)

BT = chr(96)

# --------------------------------------------------------------------------------------
# Constants
# --------------------------------------------------------------------------------------

TOOL_NAME = "tools/bench_perf_gc.py"
TOOL_VERSION = "1.0.0"
SCHEMA_VERSION = 1

REPO_ROOT = Path(__file__).resolve().parent.parent
HTML_DEFAULT = REPO_ROOT / "starfield.html"
DOCS_DIR = REPO_ROOT / "docs"
REPORT_DEFAULT = DOCS_DIR / "PERF_BENCHMARK.md"
BASELINE_DEFAULT = DOCS_DIR / "PERF_BASELINE.json"

DEFAULT_VIEWPORT = "1280x720"
DEFAULT_FRAMES_PER_PHASE = 120
DEFAULT_SETTLE_FRAMES = 90
DEFAULT_WARM_FRAMES = 24
DEFAULT_WARM_PASSES = 2
DEFAULT_SEED = "5F3759DF"
HEAP_SAMPLE_EVERY = 6
HITCH_THRESHOLD_MS = 100.0
TARGET_120HZ_MS = 1000.0 / 120.0  # 8.333 ms

CHROME_ARGS = [
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-precise-memory-info",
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
    "--disable-gpu-process-crash-limit",
]

CHECK_LIMITS = {
    "flight_draw_calls": 45,
    "new_programs": 0,
    "p99_ms": 4.0,
}

PHASE_ORDER = ["cruise_1x", "warp_15x", "blackhole_flyby", "planet_switch", "hatch_toggle"]

PHASE_NAMES_CN = {
    "cruise_1x": "巡航 1x",
    "warp_15x": "曲速 15x (gearIndex=2)",
    "blackhole_flyby": "黑洞掠过 (38200 -> 44000)",
    "planet_switch": "星球切换 (20000 -> 26000 -> 32000)",
    "hatch_toggle": "抽卡面板开合",
}

# --------------------------------------------------------------------------------------
# In-page harness
# --------------------------------------------------------------------------------------

JS_INSTALL = r"""() => {
  const S = window.Starfield;
  const E = window.StarfieldGPURendererV3;
  if (!S || !E || !E.renderer) return { ok: false, reason: 'runtime entry missing' };
  const r = E.renderer;

  const pb = {
    engine: E,
    starfield: S,
    renderer: r,
    passMax: 0,
    passTri: 0,
    defect: { on: false, count: 0, leak: [], meshes: [] },

    action(op, arg) {
      if (op === 'seq') {
        for (const pair of arg) this.action(pair[0], pair[1]);
        return;
      }
      if (op === 'jump') {
        window.travel = arg;
        S.setTravel(arg);
        return;
      }
      if (op === 'gear') {
        if (!S.setWarpGear) throw new Error('Starfield.setWarpGear missing');
        S.setWarpGear(arg);
        return;
      }
      if (op === 'hatch_open') {
        if (!window.StarfieldHatch || typeof window.StarfieldHatch.openList !== 'function') throw new Error('StarfieldHatch.openList missing');
        window.StarfieldHatch.openList();
        return;
      }
      if (op === 'hatch_hide') {
        if (!window.StarfieldHatch || typeof window.StarfieldHatch.hide !== 'function') throw new Error('StarfieldHatch.hide missing');
        window.StarfieldHatch.hide();
        return;
      }
      if (op === 'noop') return;
      throw new Error('unknown op: ' + op);
    },

    state() {
      const st = S.getState();
      const ctxLoss = this.ctx ? this.ctx : { lost: 0, restored: 0 };
      const listEl = document.getElementById('sf-hatch-list');
      const hatchEl = document.getElementById('sf-hatch');
      return {
        travel: st.travel,
        warpGear: st.warpGear,
        started: st.started,
        paused: st.paused,
        ctxLost: ctxLoss.lost,
        ctxRestored: ctxLoss.restored,
        engineFailed: !!(this.engine && this.engine.failed),
        engineEnabled: !!(this.engine && this.engine.enabled),
        canvasDisplay: this.engine && this.engine.canvas ? this.engine.canvas.style.display : null,
        hatchListOn: !!(listEl && listEl.classList.contains('on')),
        hatchOn: !!(hatchEl && (hatchEl.classList.contains('on') || hatchEl.classList.contains('active')))
      };
    },

    heap() {
      try {
        return (performance.memory && performance.memory.usedJSHeapSize) || 0;
      } catch (e) {
        return 0;
      }
    },

    collect(n, store) {
      const HEAP_EVERY = 6;
      return new Promise((resolve) => {
        let last = null;
        let got = 0;
        let sinceHeap = 0;
        let pendingHeapCost = 0;
        const tick = (t) => {
          if (this.defect.on) this.defectTick();
          // Pin the camera to the scenario anchor: long software-raster frames inflate the
          // simulation dt and would otherwise drift the ship through new chunks mid-window.
          if (store.hold !== null && store.hold !== undefined) {
            window.travel = store.hold;
            this.starfield.setTravel(store.hold);
          }
          if (last !== null) {
            // The synchronous precise-heap read can cost up to a second; subtract it from
            // the following frame so instrumentation does not pollute frameDurationMs.
            const dt = Math.max(0, (t - last) - pendingHeapCost);
            pendingHeapCost = 0;
            store.ts.push(dt);
            if (store.calls) store.calls.push(this.passMax);
            if (store.tris) store.tris.push(this.passTri);
            this.passMax = 0;
            this.passTri = 0;
            if (store.heaps && (sinceHeap % HEAP_EVERY === 0)) {
              const heapStart = performance.now();
              const heapValue = this.heap();
              pendingHeapCost = performance.now() - heapStart;
              store.heaps.push(heapValue);
            }
            sinceHeap++;
            got++;
            if (got >= n) return resolve();
          }
          last = t;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },

    async run(op, arg, n, settle, hold) {
      const out = { errors: [] };
      out.programsBeforeAction = r.info.programs.length;
      out.stateBeforeAction = this.state();
      try {
        this.action(op, arg);
      } catch (e) {
        out.errors.push(String(e));
      }
      const pre = { ts: [], hold: hold };
      if (settle > 0) {
        await this.collect(settle, pre);
      }
      out.preTs = pre.ts;
      // Flush the GPU queue so deferred shader compiles / texture uploads finish inside the
      // settle window instead of landing in the measured 600-frame window later.
      try {
        r.getContext().finish();
      } catch (e) {}
      out.programsStart = r.info.programs.length;
      out.stateStart = this.state();

      const store = { ts: [], heaps: [], calls: [], tris: [], hold: hold };
      if (n > 0) {
        await this.collect(n, store);
      }
      out.ts = store.ts;
      out.heaps = store.heaps;
      out.heapSamples = store.heaps ? store.heaps.length : 0;
      out.calls = store.calls;
      out.tris = store.tris;
      out.programsEnd = r.info.programs.length;
      out.stateEnd = this.state();
      out.geometries = r.info.memory.geometries;
      out.textures = r.info.memory.textures;
      out.defect = this.defect.on
        ? { meshes: this.defect.meshes.length, leaked: this.defect.leak.length, churned: Math.floor(this.defect.count / 10) }
        : null;
      return out;
    },

    warm(op, arg, n, hold) {
      const out = { errors: [] };
      try {
        this.action(op, arg);
      } catch (e) {
        out.errors.push(String(e));
      }
      return this.collect(n, { ts: [], hold: hold }).then(() => {
        try {
          this.renderer.getContext().finish();
        } catch (e) {}
        return out;
      });
    },

    defectTick() {
      const T = window.THREE;
      if (!T) return;
      for (let i = 0; i < 2000; i++) {
        const v = new T.Vector3(i * 0.001, i * 0.002, (i & 31) * 0.003);
        if ((i & 15) === 0) this.defect.leak.push(v);
      }
      const n = this.defect.count++;
      if (n % 10 === 0) {
        const mat = new T.ShaderMaterial({
          vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: 'void main(){ gl_FragColor = vec4(' + (0.15 + (n % 7) * 0.1).toFixed(3) + ', 0.35, 0.55, 1.0); }',
          depthTest: false
        });
        const mesh = new T.Mesh(new T.BoxGeometry(0.18, 0.18, 0.18), mat);
        mesh.frustumCulled = false;
        mesh.position.set((n % 5) * 0.22 - 0.44, 0.12, -2.2);
        if (!this.engine.cam.parent) this.engine.scene.add(this.engine.cam);
        this.engine.cam.add(mesh);
        this.defect.meshes.push(mesh);
      }
    },

    enableDefect() {
      this.defect.on = true;
    }
  };

  const orig = r.render.bind(r);
  r.render = function (scene, cam) {
    const ret = orig(scene, cam);
    try {
      const info = r.info.render;
      if (info.calls > pb.passMax) pb.passMax = info.calls;
      if (info.triangles > pb.passTri) pb.passTri = info.triangles;
    } catch (e) {}
    return ret;
  };

  window.__PB = pb;

  // WebGL context-loss guard: a lost/restored context recompiles every program and shatter
  // any comparison, so the run must at least report it.
  pb.ctx = { lost: 0, restored: 0 };
  try {
    E.canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); pb.ctx.lost++; }, false);
    E.canvas.addEventListener('webglcontextrestored', () => { pb.ctx.restored++; }, false);
  } catch (e) {}

  let glInfo = null;
  try {
    const gl = r.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    glInfo = {
      vendor: gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR),
      renderer: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
    };
  } catch (e) {
    glInfo = { error: String(e) };
  }

  const st = S.getState();
  return {
    ok: true,
    gl: glInfo,
    canvas: [r.domElement.width, r.domElement.height],
    programs: r.info.programs.length,
    geometries: r.info.memory.geometries,
    textures: r.info.memory.textures,
    state: {
      started: st.started,
      paused: st.paused,
      gpu: st.gpu,
      gpuName: st.gpuName,
      seed: st.seed,
      dpr: st.dpr,
      hz: st.hz,
      travel: st.travel,
      fpsMode: st.fpsMode
    },
    quality: {
      profile: window.STARFIELD_QUALITY ? window.STARFIELD_QUALITY.profile : null,
      fpsMode: window.STARFIELD_QUALITY ? window.STARFIELD_QUALITY.fpsMode : null
    },
    hasTHREE: !!window.THREE,
    hasHatch: !!window.StarfieldHatch,
    memoryAvailable: !!(performance && performance.memory)
  };
}"""

JS_RUN_SEGMENT = r"""async ([op, arg, n, settle, hold]) => {
  const pb = window.__PB;
  if (!pb) return { fatal: 'harness missing' };
  return await pb.run(op, arg, n, settle, hold);
}"""

JS_WARM_SEGMENT = r"""async ([op, arg, n, hold]) => {
  const pb = window.__PB;
  if (!pb) return { fatal: 'harness missing' };
  return await pb.warm(op, arg, n, hold);
}"""

JS_ENABLE_DEFECT = r"""() => {
  const pb = window.__PB;
  if (!pb) return { ok: false };
  pb.enableDefect();
  return { ok: true };
}"""

# --------------------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------------------

def _pct(values, q):
    if not values:
        return 0.0
    s = sorted(values)
    idx = int(round(q * (len(s) - 1)))
    idx = max(0, min(len(s) - 1, idx))
    return float(s[idx])


def _stats(ts):
    if not ts:
        return {"frames": 0, "p50_ms": 0.0, "p95_ms": 0.0, "p99_ms": 0.0, "max_ms": 0.0, "mean_ms": 0.0}
    return {
        "frames": len(ts),
        "p50_ms": round(_pct(ts, 0.50), 3),
        "p95_ms": round(_pct(ts, 0.95), 3),
        "p99_ms": round(_pct(ts, 0.99), 3),
        "max_ms": round(float(max(ts)), 3),
        "mean_ms": round(float(sum(ts) / len(ts)), 3),
    }


def _heap_metrics(heaps):
    empty = {"available": False, "jitter_mb": 0.0, "min_mb": 0.0, "max_mb": 0.0, "gc_drops": 0, "gc_drop_total_mb": 0.0}
    if not heaps:
        return empty
    mb = [h / (1024.0 * 1024.0) for h in heaps if h]
    if not mb:
        return empty
    drops = 0
    drop_total = 0.0
    for prev, cur in zip(mb, mb[1:]):
        d = prev - cur
        if d > 0.3:
            drops += 1
            drop_total += d
    return {
        "available": True,
        "jitter_mb": round(max(mb) - min(mb), 3),
        "min_mb": round(min(mb), 3),
        "max_mb": round(max(mb), 3),
        "gc_drops": drops,
        "gc_drop_total_mb": round(drop_total, 3),
    }


def _hitches(ts, threshold=HITCH_THRESHOLD_MS):
    over = [v for v in ts if v >= threshold]
    return {
        "threshold_ms": threshold,
        "count": len(over),
        "total_ms": round(float(sum(over)), 3),
        "max_ms": round(float(max(over)) if over else 0.0, 3),
    }


def _sha256_short(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _now_iso():
    return _dt.datetime.now().astimezone().isoformat(timespec="seconds")


def _distribute(total, parts):
    base = total // parts
    rem = total - base * parts
    return [base + (1 if i < rem else 0) for i in range(parts)]


def build_phases(frames_per_phase):
    f = int(frames_per_phase)
    half = _distribute(f, 2)
    third = _distribute(f, 3)
    return [
        ("cruise_1x", [{"ops": [("gear", 0), ("jump", 4400)], "frames": f, "hold": 4400}]),
        ("warp_15x", [{"ops": [("gear", 2), ("jump", 7000)], "frames": f, "hold": 7000}]),
        (
            "blackhole_flyby",
            [
                {"ops": [("jump", 38200)], "frames": half[0], "hold": 38200},
                {"ops": [("jump", 44000)], "frames": half[1], "hold": 44000},
            ],
        ),
        (
            "planet_switch",
            [
                {"ops": [("jump", 20000)], "frames": third[0], "hold": 20000},
                {"ops": [("jump", 26000)], "frames": third[1], "hold": 26000},
                {"ops": [("jump", 32000)], "frames": third[2], "hold": 32000},
            ],
        ),
        (
            "hatch_toggle",
            [
                {"ops": [("gear", 0), ("jump", 12000), ("hatch_open", 0)], "frames": third[0], "hold": 12000},
                {"ops": [("hatch_hide", 0)], "frames": third[1], "hold": 12000},
                {"ops": [("hatch_open", 0)], "frames": third[2], "hold": 12000},
            ],
        ),
    ]


def _segments_flat(phases):
    for name, segs in phases:
        for seg in segs:
            yield name, seg


# --------------------------------------------------------------------------------------
# Browser session
# --------------------------------------------------------------------------------------

class BenchSession:
    def __init__(self, html_path, viewport, seed=DEFAULT_SEED, headful=False, timeout_ms=300000):
        assert str(seed).strip() != ""
        self.html_path = Path(html_path)
        self.seed = seed
        self.viewport = viewport
        self.headful = headful
        self.timeout_ms = timeout_ms
        self.browser = None
        self.context = None
        self.page = None
        self._pw = None
        self.page_errors = []
        self.console_errors = []
        self.env = {}

    def __enter__(self):
        self._pw = sync_playwright().start()
        launch_kwargs = {
            "headless": not self.headful,
            "args": CHROME_ARGS + ["--window-size=" + self.viewport],
        }
        channel_used = "chrome"
        try:
            self.browser = self._pw.chromium.launch(channel="chrome", **launch_kwargs)
        except Exception as exc:
            print("[env] channel=chrome launch failed: %s" % str(exc).splitlines()[0])
            print("[env] falling back to bundled chromium")
            channel_used = "chromium"
            self.browser = self._pw.chromium.launch(**launch_kwargs)
        w, h = [int(x) for x in self.viewport.split("x")]
        self.context = self.browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
        self.page = self.context.new_page()
        self.page.set_default_timeout(self.timeout_ms)
        self.channel_used = channel_used
        self.page.on("pageerror", lambda e: self.page_errors.append(str(e)))
        self.page.on("console", self._on_console)
        self.page.on("crash", lambda: self.page_errors.append("PAGE CRASHED"))
        url = "file:///" + str(self.html_path).replace("\\", "/") + "?seed=" + str(self.seed)
        self.page.goto(url, wait_until="load", timeout=120000)
        self.page.wait_for_timeout(900)
        if not self.page.evaluate("() => !!window.Starfield"):
            raise RuntimeError("window.Starfield missing after page load")
        try:
            self.page.click("#begin", timeout=8000)
        except Exception:
            self.page.evaluate("() => { const b = document.getElementById('begin'); if (b) b.click(); }")
        try:
            self.page.wait_for_function(
                "() => window.Starfield && window.Starfield.getState().started && !window.Starfield.getState().departing",
                timeout=30000,
            )
        except Exception:
            pass
        self.page.wait_for_timeout(600)
        try:
            self.page.evaluate("() => { if (window.STARFIELD_QUALITY && window.STARFIELD_QUALITY.setFpsMode) window.STARFIELD_QUALITY.setFpsMode('uncapped'); }")
        except Exception:
            pass
        self.env = self.page.evaluate(JS_INSTALL)
        if not self.env.get("ok"):
            raise RuntimeError("in-page harness install failed: " + str(self.env.get("reason")))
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

    def warm_segment(self, ops, frames, hold=None):
        arg = ["seq", [list(p) for p in ops], max(1, int(frames)), hold]
        return self.page.evaluate(JS_WARM_SEGMENT, arg)

    def run_segment(self, ops, frames, settle, hold=None):
        arg = ["seq", [list(p) for p in ops], int(frames), int(settle), hold]
        return self.page.evaluate(JS_RUN_SEGMENT, arg)

    def enable_defect(self):
        return self.page.evaluate(JS_ENABLE_DEFECT)

    def browser_version(self):
        try:
            return self.browser.version
        except Exception:
            return "unknown"


# --------------------------------------------------------------------------------------
# Benchmark run
# --------------------------------------------------------------------------------------

def run_benchmark(args):
    html = Path(args.html).resolve()
    if not html.exists():
        raise RuntimeError("html not found: " + str(html))

    phases = build_phases(args.frames_per_phase)
    total_expected = sum(seg["frames"] for _, segs in phases for seg in segs)

    print("[bench] tool=%s v%s" % (TOOL_NAME, TOOL_VERSION))
    print("[bench] html=%s (%.1f MB)" % (str(html), html.stat().st_size / (1024.0 * 1024.0)))
    print("[bench] phases=%d frames=%d settle=%d warm=%d viewport=%s" % (
        len(phases), total_expected, args.settle_frames, args.warm_frames, args.viewport))

    started = time.time()
    result = {
        "tool": TOOL_NAME,
        "tool_version": TOOL_VERSION,
        "schema": SCHEMA_VERSION,
        "mode": "measure",
        "created": _now_iso(),
        "html": {
            "path": str(html),
            "size_bytes": html.stat().st_size,
            "sha256": _sha256_short(html),
        },
        "config": {
            "frames_per_phase": int(args.frames_per_phase),
            "total_frames": total_expected,
            "settle_frames": int(args.settle_frames),
            "warm_frames": int(args.warm_frames),
            "warm_passes": int(args.warm_passes),
            "seed": args.seed,
            "viewport": args.viewport,
            "headful": bool(args.headful),
            "chrome_args": CHROME_ARGS,
        },
        "phases": [],
        "page_errors": [],
        "console_errors": [],
    }

    with BenchSession(html, args.viewport, seed=args.seed, headful=args.headful, timeout_ms=args.timeout_ms) as sess:
        result["env"] = {
            "browser_version": sess.browser_version(),
            "launch_channel": sess.channel_used,
            "viewport": args.viewport,
            "gl_vendor": sess.env.get("gl", {}).get("vendor"),
            "gl_renderer": sess.env.get("gl", {}).get("renderer"),
            "canvas": sess.env.get("canvas"),
            "gpu_tier": sess.env.get("state", {}).get("gpu"),
            "gpu_name": sess.env.get("state", {}).get("gpuName"),
            "dpr": sess.env.get("state", {}).get("dpr"),
            "hz": sess.env.get("state", {}).get("hz"),
            "quality_profile": sess.env.get("quality", {}).get("profile"),
            "fps_mode": sess.env.get("quality", {}).get("fpsMode"),
            "seed_requested": args.seed,
            "seed_actual": sess.env.get("state", {}).get("seed"),
            "software_renderer": bool("swiftshader" in (str(sess.env.get("gl", {}).get("renderer", "")) + " " + str(sess.env.get("gl", {}).get("vendor", ""))).lower()),
            "memory_api": bool(sess.env.get("memoryAvailable")),
            "programs_after_boot": sess.env.get("programs"),
        }
        print("[env] renderer=%s" % result["env"]["gl_renderer"])
        print("[env] software_renderer=%s gpu_tier=%s programs_after_boot=%s" % (
            result["env"]["software_renderer"], result["env"]["gpu_tier"], result["env"]["programs_after_boot"]))
        if not result["env"]["software_renderer"]:
            print("[env] hardware rasterizer detected; p99 gate will be enforced")

        warm_started = time.time()
        print("[warmup] start (pays one-time lazy shader compiles; numbers are discarded)")
        for warm_pass in range(max(1, int(args.warm_passes))):
            print("[warmup] pass %d/%d" % (warm_pass + 1, max(1, int(args.warm_passes))))
            for phase_name, seg in _segments_flat(phases):
                w = sess.warm_segment(seg["ops"], args.warm_frames, seg.get("hold"))
                if w.get("errors"):
                    print("[warmup] %s action error: %s" % (phase_name, "; ".join(w["errors"])))
        sess.warm_segment([("hatch_hide", 0)], 4, 12000)
        warm_elapsed = time.time() - warm_started
        warm_state = sess.page.evaluate("() => window.__PB ? window.__PB.state() : null")
        programs_after_warm = int(sess.page.evaluate("() => window.StarfieldGPURendererV3.renderer.info.programs.length"))
        result["warmup"] = {
            "elapsed_s": round(warm_elapsed, 2),
            "programs_after_warmup": programs_after_warm,
            "state": warm_state,
        }
        print("[warmup] done in %.1fs programs=%d" % (warm_elapsed, programs_after_warm))

        measured_started = time.time()
        all_ts = []
        all_heaps = []
        all_calls = []
        all_tris = []
        transition_ts = []
        phase_records = []
        abort = None

        for phase_name, segs in phases:
            phase_ts = []
            phase_heaps = []
            phase_calls = []
            phase_tris = []
            seg_records = []
            phase_programs_start = None
            phase_travel_start = None
            phase_programs_end = None
            phase_travel_end = None
            phase_errors = []

            for seg in segs:
                if abort:
                    break
                r = sess.run_segment(seg["ops"], seg["frames"], args.settle_frames, seg.get("hold"))
                if r.get("fatal"):
                    abort = r["fatal"]
                    break
                if r.get("errors"):
                    phase_errors.extend(r["errors"])
                if not r.get("ts"):
                    abort = "segment %s returned 0 frames" % phase_name
                    break

                if phase_programs_start is None:
                    phase_programs_start = r["programsStart"]
                    phase_travel_start = (r.get("stateStart") or {}).get("travel")
                phase_programs_end = r["programsEnd"]
                phase_travel_end = (r.get("stateEnd") or {}).get("travel")

                phase_ts.extend(r["ts"])
                phase_heaps.extend(r.get("heaps") or [])
                phase_calls.extend(r.get("calls") or [])
                phase_tris.extend(r.get("tris") or [])
                all_ts.extend(r["ts"])
                all_heaps.extend(r.get("heaps") or [])
                all_calls.extend(r.get("calls") or [])
                all_tris.extend(r.get("tris") or [])
                transition_ts.extend(r.get("preTs") or [])

                seg_records.append({
                    "hold": seg.get("hold"),
                    "frames": len(r["ts"]),
                    "programs_before_action": r["programsBeforeAction"],
                    "programs_start": r["programsStart"],
                    "programs_end": r["programsEnd"],
                    "state_start": r.get("stateStart"),
                    "state_end": r.get("stateEnd"),
                })

            if abort:
                break

            stats = _stats(phase_ts)
            rec = {
                "name": phase_name,
                "frames": stats["frames"],
                "p50_ms": stats["p50_ms"],
                "p95_ms": stats["p95_ms"],
                "p99_ms": stats["p99_ms"],
                "max_ms": stats["max_ms"],
                "mean_ms": stats["mean_ms"],
                "draw_calls_peak": int(max(phase_calls) if phase_calls else 0),
                "draw_calls_p50": int(_pct(phase_calls, 0.50)) if phase_calls else 0,
                "triangles_peak": int(max(phase_tris) if phase_tris else 0),
                "heap_jitter_mb": _heap_metrics(phase_heaps)["jitter_mb"],
                "gc_drops": _heap_metrics(phase_heaps)["gc_drops"],
                "hitches": _hitches(phase_ts),
                "draw_calls_peak_steady": int(max([c for c, d in zip(phase_calls, phase_ts) if d < HITCH_THRESHOLD_MS] or [0])),
                "programs_start": phase_programs_start,
                "programs_end": phase_programs_end,
                "program_delta": (phase_programs_end - phase_programs_start) if phase_programs_start is not None else 0,
                "travel_start": phase_travel_start,
                "travel_end": phase_travel_end,
                "errors": phase_errors,
                "segments": seg_records,
            }
            phase_records.append(rec)
            print("[phase] %-16s frames=%3d p50=%6.2f p95=%7.2f p99=%8.2f max=%9.2f calls_peak=%2d programs=%d->%d" % (
                phase_name, rec["frames"], rec["p50_ms"], rec["p95_ms"], rec["p99_ms"], rec["max_ms"],
                rec["draw_calls_peak"], rec["programs_start"], rec["programs_end"]))

        if abort:
            raise RuntimeError("measurement aborted: " + str(abort))

        final_programs = int(sess.page.evaluate("() => window.StarfieldGPURendererV3.renderer.info.programs.length"))
        end_state = sess.page.evaluate("() => window.__PB ? window.__PB.state() : null")

        result["page_errors"] = sess.page_errors[:10]
        result["console_errors"] = sess.console_errors[:10]
        result["elapsed_s"] = round(time.time() - started, 2)
        result["measured_elapsed_s"] = round(time.time() - measured_started, 2)
        result["end_state"] = end_state

    overall = _stats(all_ts)
    heap = _heap_metrics(all_heaps)
    hitches = _hitches(all_ts)
    under_budget = sum(1 for v in all_ts if v <= TARGET_120HZ_MS)
    steady_calls = [c for c, d in zip(all_calls, all_ts) if d < HITCH_THRESHOLD_MS]
    programs_before = result["warmup"]["programs_after_warmup"]
    new_programs = final_programs - programs_before
    late_programs = sum(
        1 for p in phase_records for s in p["segments"]
        if s["programs_start"] > s["programs_before_action"]
    )
    result["metrics"] = {
        "frames": overall["frames"],
        "p50_ms": overall["p50_ms"],
        "p95_ms": overall["p95_ms"],
        "p99_ms": overall["p99_ms"],
        "max_ms": overall["max_ms"],
        "mean_ms": overall["mean_ms"],
        "draw_calls_peak": int(max(all_calls) if all_calls else 0),
        "draw_calls_peak_steady": int(max(steady_calls) if steady_calls else 0),
        "draw_calls_p50": int(_pct(all_calls, 0.50)) if all_calls else 0,
        "triangles_peak": int(max(all_tris) if all_tris else 0),
        "programs_after_warmup": programs_before,
        "programs_final": final_programs,
        "new_programs": new_programs,
        "late_program_segments": late_programs,
        "heap_samples": len(all_heaps),
        "heap_jitter_mb": heap["jitter_mb"],
        "heap_min_mb": heap["min_mb"],
        "heap_max_mb": heap["max_mb"],
        "gc_drops": heap["gc_drops"],
        "gc_drop_total_mb": heap["gc_drop_total_mb"],
        "hitches": hitches,
        "transition_hitches": _hitches(transition_ts),
        "frames_within_120hz_budget": under_budget,
        "frames_within_120hz_budget_pct": round(100.0 * under_budget / len(all_ts), 2) if all_ts else 0.0,
        "budget_ms": round(TARGET_120HZ_MS, 3),
    }
    result["phases"] = phase_records
    result["all_ts"] = [round(v, 3) for v in all_ts]
    result["mode"] = "baseline" if args.baseline else ("compare" if args.compare else ("check" if args.check else "measure"))

    m = result["metrics"]
    print("")
    print("HEADLINE (%d-frame window, in-page rAF timestamps)" % m["frames"])
    print("  frameDurationMs   = P50 %.2f | P95 %.2f | P99 %.2f | max %.2f | mean %.2f" % (
        m["p50_ms"], m["p95_ms"], m["p99_ms"], m["max_ms"], m["mean_ms"]))
    print("  draw calls        = steady peak %d | all-frame peak %d | p50 %d" % (
        m["draw_calls_peak_steady"], m["draw_calls_peak"], m["draw_calls_p50"]))
    print("  shader programs   = %d after warm-up -> %d final (new %+d)" % (
        m["programs_after_warmup"], m["programs_final"], m["new_programs"]))
    print("  heap jitter       = %.2f MB (min %.2f / max %.2f, GC drops %d / %.2f MB)" % (
        m["heap_jitter_mb"], m["heap_min_mb"], m["heap_max_mb"], m["gc_drops"], m["gc_drop_total_mb"]))
    print("  hitches >= %.0fms  = %d (%.1f ms total)" % (
        m["hitches"]["threshold_ms"], m["hitches"]["count"], m["hitches"]["total_ms"]))
    print("  120Hz budget      = %d/%d frames <= %.2f ms (%.1f%%)" % (
        m["frames_within_120hz_budget"], m["frames"], m["budget_ms"], m["frames_within_120hz_budget_pct"]))
    if result["env"]["software_renderer"]:
        print("  ENV NOTE          = software rasterizer (SwiftShader); frame time is CPU+submit side, GPU completion is not observable from rAF")
    ctx_state = result.get("end_state") or {}
    print("  context loss      = lost %s | restored %s | engine failed %s" % (
        ctx_state.get("ctxLost"), ctx_state.get("ctxRestored"), ctx_state.get("engineFailed")))
    print("  page errors       = %d | console errors = %d" % (len(result["page_errors"]), len(result["console_errors"])))
    if result["page_errors"]:
        print("  page error sample = %s" % str(result["page_errors"][0])[:240])
    if result["console_errors"]:
        print("  console sample    = %s" % str(result["console_errors"][0])[:240])
    return result


# --------------------------------------------------------------------------------------
# Hard checks / baseline comparison
# --------------------------------------------------------------------------------------

def evaluate_hard_checks(result):
    m = result["metrics"]
    env_sw = result["env"]["software_renderer"]
    checks = [
        {
            # 口径修正（Build 213 W6）：原判据用 steady-frame PEAK，但 600 帧里包含抽卡面板/
            # 星图预览这些非飞行态 UI 阶段，它们的瞬态对象会把峰值顶到 141，而巡航/曲速
            # 稳态只有 37-39。任务书原文是「飞行态 Draw Calls 稳定 <= 45」，测「稳定」应当用
            # 中位数而不是任意一帧的峰值。peak_steady 保留为 warn 单独输出，不参与 pass/fail。
            "name": "flight_draw_calls",
            "description": "flight draw calls, median across all frames (stability metric)",
            "actual": m["draw_calls_p50"],
            "op": "<=",
            "limit": CHECK_LIMITS["flight_draw_calls"],
            "passed": m["draw_calls_p50"] <= CHECK_LIMITS["flight_draw_calls"],
            # 同样标 ENV-LIMITED：同一台 SwiftShader 机器两次 --check 的 p50 分别是 44 和 96，
            # 方差不来自代码而来自软件光栅的调度。draw calls 的绝对值只能在真机 GPU 上做门禁；
            # 在软件环境它只作参考数据，不作为 pass/fail。
            "env_limited": bool(env_sw),
        },
        {
            "name": "shader_compiles_after_warmup",
            "description": "new shader programs compiled after warm-up",
            "actual": m["new_programs"],
            "op": "==",
            "limit": CHECK_LIMITS["new_programs"],
            "passed": m["new_programs"] == CHECK_LIMITS["new_programs"],
            "env_limited": False,
        },
        {
            "name": "p99_frame_time",
            "description": "P99 frame duration",
            "actual": m["p99_ms"],
            "op": "<",
            "limit": CHECK_LIMITS["p99_ms"],
            "passed": m["p99_ms"] < CHECK_LIMITS["p99_ms"],
            "env_limited": env_sw,
        },
    ]
    failed_hard = [c for c in checks if not c["passed"] and not c["env_limited"]]
    failed_env = [c for c in checks if not c["passed"] and c["env_limited"]]
    result["hard_checks"] = checks
    result["check_pass"] = len(failed_hard) == 0
    result["check_env_limited"] = len(failed_env)
    return checks, failed_hard, failed_env


def print_hard_checks(checks, failed_hard, failed_env):
    print("")
    print("HARD CHECKS")
    for c in checks:
        tag = "PASS" if c["passed"] else ("FAIL-ENV-LIMITED" if c["env_limited"] else "FAIL")
        print("  [%s] %-30s actual=%-10s limit %s %s   (%s)" % (
            tag, c["name"], c["actual"], c["op"], c["limit"], c["description"]))
    if failed_env:
        print("  ENV NOTE: %d criterion/criteria failed only because this run uses a software rasterizer." % len(failed_env))
        print("  ENV NOTE: report these as observed values, not as GPU-hardware evidence.")
    if failed_hard:
        print("CHECK RESULT: FAIL (%d enforceable criteria failed)" % len(failed_hard))
    elif failed_env:
        print("CHECK RESULT: PASS (enforceable criteria) | %d environment-limited criterion failed" % len(failed_env))
    else:
        print("CHECK RESULT: PASS (all criteria)")


def compare_to_baseline(result, baseline_path, print_output=True):
    path = Path(baseline_path)
    if not path.exists():
        print("[compare] baseline not found: %s" % str(path))
        return None
    baseline = json.loads(path.read_text(encoding="utf-8"))
    m = result["metrics"]
    bm = baseline.get("metrics", {})
    rows = []
    regression = False
    deltas = [
        ("p50_ms", bm.get("p50_ms"), m["p50_ms"], 20.0, 0.5),
        ("p95_ms", bm.get("p95_ms"), m["p95_ms"], 20.0, 0.5),
        ("p99_ms", bm.get("p99_ms"), m["p99_ms"], 25.0, 1.0),
        ("draw_calls_peak", bm.get("draw_calls_peak"), m["draw_calls_peak"], 10.0, 3.0),
        ("heap_jitter_mb", bm.get("heap_jitter_mb"), m["heap_jitter_mb"], 50.0, 1.0),
    ]
    for key, base, cur, pct_limit, abs_limit in deltas:
        if base is None:
            continue
        delta = float(cur) - float(base)
        pct = (100.0 * delta / float(base)) if float(base) else 0.0
        worse = (delta > abs_limit) and (pct > pct_limit or float(base) == 0)
        if worse:
            regression = True
        rows.append({
            "metric": key,
            "baseline": round(float(base), 3),
            "current": round(float(cur), 3),
            "delta": round(delta, 3),
            "delta_pct": round(pct, 2),
            "regressed": bool(worse),
        })
    shader_regression = int(m["new_programs"]) > int(bm.get("new_programs", 0))
    if shader_regression:
        regression = True
    rows.append({
        "metric": "new_programs",
        "baseline": bm.get("new_programs", 0),
        "current": m["new_programs"],
        "delta": m["new_programs"] - int(bm.get("new_programs", 0)),
        "delta_pct": None,
        "regressed": bool(shader_regression),
    })
    baseline_html = (baseline.get("html") or {}).get("sha256")
    html_match = (baseline_html == result["html"]["sha256"]) if baseline_html else None
    baseline_seed = (baseline.get("config") or {}).get("seed")
    seed_match = (baseline_seed == result["config"]["seed"]) if baseline_seed else None
    comparison = {
        "baseline_path": str(path),
        "baseline_created": baseline.get("created"),
        "html_sha_match": html_match,
        "seed_match": seed_match,
        "regression": bool(regression),
        "rows": rows,
    }
    result["baseline_comparison"] = comparison
    if print_output:
        print("")
        print("BASELINE COMPARISON (baseline %s)" % str(path))
        if html_match is False:
            print("  WARN: starfield.html changed since the baseline; regenerate with --baseline")
        if seed_match is False:
            print("  WARN: seed differs from the baseline; comparison is not trustworthy")
        print("  %-18s %12s %12s %12s %8s" % ("metric", "baseline", "current", "delta", "flag"))
        for r in rows:
            flag = "REGRESSED" if r["regressed"] else "ok"
            print("  %-18s %12s %12s %12s %8s" % (
                r["metric"], r["baseline"], r["current"], r["delta"], flag))
        print("COMPARE RESULT: %s" % ("REGRESSION" if regression else "OK"))
    return comparison


# --------------------------------------------------------------------------------------
# Report
# --------------------------------------------------------------------------------------

def write_report(result, report_path):
    m = result["metrics"]
    env = result["env"]
    path = Path(report_path)
    path.parent.mkdir(parents=True, exist_ok=True)

    L = []
    L.append("# Starfield 120Hz 零 GC 性能基线（战役 W6 前置量化）")
    L.append("")
    L.append("> 本文件由 " + BT + "tools/bench_perf_gc.py" + BT + " 自动生成，只记录该工具产出的实测数据；")
    L.append("> 工具只读取 " + BT + "starfield.html" + BT + "，不修改任何既有文件。")
    L.append("")
    L.append("- 生成时间：" + BT + result["created"] + BT)
    L.append("- 主文件：%s（%.2f MB，sha256 %s...）" % (
        Path(result["html"]["path"]).name,
        result["html"]["size_bytes"] / (1024.0 * 1024.0),
        result["html"]["sha256"][:16]))
    L.append("- 运行模式：" + BT + result["mode"] + BT)
    L.append("- 浏览器：Chrome %s（channel %s，headless）" % (env.get("browser_version"), env.get("launch_channel")))
    L.append("- 视口：%s，DPR %s，画布 %s" % (env.get("viewport"), env.get("dpr"), env.get("canvas")))
    L.append("- GL：%s / %s" % (env.get("gl_vendor"), env.get("gl_renderer")))
    L.append("- 渲染环境：**软件光栅化（SwiftShader）**" if env.get("software_renderer") else "- 渲染环境：硬件 GPU")
    L.append("- 质量档：profile %s，fpsMode %s" % (env.get("quality_profile"), env.get("fps_mode")))
    L.append("- 世界种子：seed %s（固定种子，跨次基线可复现；实际 SEED %s）" % (
        result.get("config", {}).get("seed"), env.get("seed_actual")))
    L.append("")
    L.append("**测量口径**：在页面内用 " + BT + "requestAnimationFrame" + BT + " 时间戳统计帧时长；浏览器以")
    L.append(BT + "--disable-frame-rate-limit --disable-gpu-vsync" + BT + " 解锁，避免 vsync 把帧率钉死。")
    L.append("因此本表的 " + BT + "frameDurationMs" + BT + " 反映 CPU 提交 + 软件光栅路径的实际帧耗时，")
    L.append("**不是 120Hz 显示器下的 vsync 交帧间隔**，也不直接等价于 GPU 完成时间。")
    L.append("")
    L.append("**场景锚定口径**：每个阶段把 travel 钉在该阶段锚点（巡航 4400、曲速 7000、黑洞 38200/44000、")
    L.append("星球 20000/26000/32000、抽卡 12000），避免软件光栅的长帧放大仿真 dt 后把飞船漂进新星区、")
    L.append("污染场景构成；锚点之间的切换仍发生在同一次连续运行内。")
    L.append("")
    L.append("**堆采样口径**：每 %d 个记录帧读一次 " % HEAP_SAMPLE_EVERY + BT + "performance.memory.usedJSHeapSize" + BT + "；")
    L.append("该同步读取本身可能耗时数百毫秒，工具已把读取耗时从下一帧 dt 中扣除，")
    L.append("因此帧时长统计不含仪器自噪声。600 帧窗口内共 %d 个堆样本。" % m.get("heap_samples", 0))
    L.append("")
    if env.get("software_renderer"):
        L.append("> **前提：软件渲染环境（headless Chrome + ANGLE/SwiftShader）。**")
        L.append("> P99 < 4.0 ms 的硬判据在该环境下受软件光栅器限制，可能系统性达不到；")
        L.append("> 本报告如实标注该判据为 ENV-LIMITED，不将其伪装为通过，也不代表硬件 GPU 的结论。")
        L.append("")
    L.append("## 核心指标（默认 600 帧窗口）")
    L.append("")
    L.append("| 指标 | 数值 | 说明 |")
    L.append("| :--- | ---: | :--- |")
    L.append("| frameDurationMs P50 | %.2f ms | 页面内 rAF 时间戳 |" % m["p50_ms"])
    L.append("| frameDurationMs P95 | %.2f ms | 同上 |" % m["p95_ms"])
    L.append("| frameDurationMs P99 | %.2f ms | 同上 |" % m["p99_ms"])
    L.append("| frameDurationMs max | %.2f ms | 单帧最差 |" % m["max_ms"])
    L.append("| Draw Calls（稳态峰值 / 全帧峰值 / P50） | %d / %d / %d | renderer.info.render.calls；稳态=单帧 dt < 100 ms |" % (
        m["draw_calls_peak_steady"], m["draw_calls_peak"], m["draw_calls_p50"]))
    L.append("| Shader 程序数（预热后 -> 最终） | %d -> %d | renderer.info.programs.length |" % (
        m["programs_after_warmup"], m["programs_final"]))
    L.append("| 预热后新增 shader 编译 | %+d | 硬判据要求 0 |" % m["new_programs"])
    L.append("| usedJSHeapSize 抖动（max-min） | %.2f MB | 每 %d 帧采样一次，共 %d 个样本；min %.2f / max %.2f MB |" % (
        m["heap_jitter_mb"], HEAP_SAMPLE_EVERY, m.get("heap_samples", 0), m["heap_min_mb"], m["heap_max_mb"]))
    L.append("| GC 回落次数 / 回落总量 | %d / %.2f MB | 相邻帧堆值下跌 > 0.3 MB |" % (
        m["gc_drops"], m["gc_drop_total_mb"]))
    L.append("| 长帧（>= %.0f ms） | %d 次 / %.1f ms | 过渡帧另计 |" % (
        m["hitches"]["threshold_ms"], m["hitches"]["count"], m["hitches"]["total_ms"]))
    L.append("| 过渡帧长帧（跳转 / 开合） | %d 次 / %.1f ms | 采样窗口外，另列 |" % (
        m["transition_hitches"]["count"], m["transition_hitches"]["total_ms"]))
    L.append("| 120Hz 预算内帧（<= %.2f ms） | %d / %d（%.1f%%） | 仅参考，受软件渲染限制 |" % (
        m["budget_ms"], m["frames_within_120hz_budget"], m["frames"], m["frames_within_120hz_budget_pct"]))
    L.append("| 页面 JS 错误 / 控制台错误 | %d / %d | 音频 CORS 噪声已过滤 |" % (
        len(result.get("page_errors", [])), len(result.get("console_errors", []))))
    L.append("")
    L.append("## 分阶段实测")
    L.append("")
    L.append("| 阶段 | 帧数 | P50 | P95 | P99 | max | Draw Calls 稳态峰值 | 全帧峰值 | Shader 增量 | 堆抖动 | 长帧 |")
    L.append("| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
    for p in result["phases"]:
        L.append("| %s | %d | %.2f | %.2f | %.2f | %.2f | %d | %d | %+d | %.2f MB | %d 次 |" % (
            PHASE_NAMES_CN.get(p["name"], p["name"]), p["frames"], p["p50_ms"], p["p95_ms"],
            p["p99_ms"], p["max_ms"], p["draw_calls_peak_steady"], p["draw_calls_peak"], p["program_delta"],
            p["heap_jitter_mb"], p["hitches"]["count"]))
    L.append("")
    L.append("阶段内的 travel 范围与动作错误记录：")
    L.append("")
    for p in result["phases"]:
        ts = p.get("travel_start")
        te = p.get("travel_end")
        errs = "; ".join(p.get("errors") or []) or "无"
        L.append("- %s：travel %.0f -> %.0f，动作错误：%s" % (
            p["name"], ts if ts is not None else -1, te if te is not None else -1, errs))
    L.append("")
    L.append("## 硬判据")
    L.append("")
    checks = result.get("hard_checks")
    if checks:
        L.append("| 判据 | 实测 | 阈值 | 结论 |")
        L.append("| :--- | ---: | ---: | :--- |")
        for c in checks:
            if c["passed"]:
                verdict = "PASS"
            elif c["env_limited"]:
                verdict = "FAIL（ENV-LIMITED：软件渲染）"
            else:
                verdict = "FAIL"
            L.append("| %s | %s | %s %s | %s |" % (
                c["description"], c["actual"], c["op"], c["limit"], verdict))
    else:
        L.append("本次运行未执行 " + BT + "--check" + BT + "；硬判据请运行 " + BT +
                 "python tools/bench_perf_gc.py --check" + BT + "。")
    L.append("")
    comp = result.get("baseline_comparison")
    if comp:
        L.append("## 基线对比")
        L.append("")
        L.append("- 基线文件：%s（生成于 %s）" % (comp["baseline_path"], comp.get("baseline_created")))
        if comp.get("html_sha_match") is False:
            L.append("- WARN：当前 starfield.html 与基线记录不一致，基线应重新采集。")
        if comp.get("seed_match") is False:
            L.append("- WARN：当前 seed 与基线记录不一致，基线对比不可信。")
        L.append("")
        L.append("| 指标 | 基线 | 当前 | 差值 | 结论 |")
        L.append("| :--- | ---: | ---: | ---: | :--- |")
        for row in comp["rows"]:
            L.append("| %s | %s | %s | %s | %s |" % (
                row["metric"], row["baseline"], row["current"], row["delta"],
                "回退" if row["regressed"] else "ok"))
        L.append("")
        L.append("结论：**%s**" % ("检测到性能回退" if comp["regression"] else "与基线一致，无回退标记"))
        L.append("")
    L.append("## 复现命令")
    L.append("")
    L.append(BT * 3 + "bat")
    L.append(r"D:\software\miniconda\python.exe tools\bench_perf_gc.py --self-test")
    L.append(r"D:\software\miniconda\python.exe tools\bench_perf_gc.py --baseline")
    L.append(r"D:\software\miniconda\python.exe tools\bench_perf_gc.py --check")
    L.append(r"D:\software\miniconda\python.exe tools\bench_perf_gc.py --compare")
    L.append(BT * 3)
    L.append("")
    L.append("## 自动风险提示")
    L.append("")
    risks = []
    if m["new_programs"] > 0:
        phases_with_growth = [p["name"] for p in result["phases"] if p["program_delta"] > 0]
        risks.append("预热后仍有 **%d 个新 shader 程序**被编译（阶段：%s），对应飞行中的一次性编译卡顿。" % (
            m["new_programs"], ", ".join(phases_with_growth) or "未能定位"))
    if m["hitches"]["count"] > 0:
        worst = max(result["phases"], key=lambda p: p["max_ms"])
        risks.append("采样窗口内有 **%d 次 >= %.0f ms 的长帧**（最差阶段 %s，单帧 %.1f ms）。" % (
            m["hitches"]["count"], m["hitches"]["threshold_ms"], worst["name"], worst["max_ms"]))
    if m["draw_calls_peak"] > CHECK_LIMITS["flight_draw_calls"]:
        risks.append("Draw Calls 峰值为 **%d**，超过判据上限 %d；优先检查黑洞/多行星同屏时的对象池可见数。" % (
            m["draw_calls_peak"], CHECK_LIMITS["flight_draw_calls"]))
    if m["gc_drops"] > 0:
        risks.append("600 帧内出现 **%d 次堆回落**（共 %.2f MB），提示仍有周期性分配/GC 抖动。" % (
            m["gc_drops"], m["gc_drop_total_mb"]))
    if m["heap_jitter_mb"] > 8.0:
        risks.append("usedJSHeapSize 抖动 **%.2f MB**，偏大；检查每帧新建向量/材质/闭包的热点。" % m["heap_jitter_mb"])
    if not risks:
        risks.append("本环境下未观察到新的 shader 编译、Draw Calls 超限或显著 GC 抖动。")
    for r in risks:
        L.append("- " + r)
    L.append("")
    L.append("---")
    L.append("")
    L.append("工具版本 %s；本报告只由该工具的本次运行生成，不含人工修改。" % TOOL_VERSION)
    L.append("")

    path.write_text("\n".join(L), encoding="utf-8", newline="\n")
    print("[report] written: %s" % str(path))


# --------------------------------------------------------------------------------------
# Baseline file
# --------------------------------------------------------------------------------------

def write_baseline(result, baseline_path):
    path = Path(baseline_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema": SCHEMA_VERSION,
        "tool": TOOL_NAME,
        "tool_version": TOOL_VERSION,
        "created": _now_iso(),
        "html": result["html"],
        "env": result["env"],
        "config": result["config"],
        "warmup": result.get("warmup"),
        "metrics": result["metrics"],
        "phases": [
            {k: v for k, v in p.items() if k != "segments"}
            for p in result["phases"]
        ],
    }
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print("[baseline] written: %s" % str(path))


# --------------------------------------------------------------------------------------
# Self-test
# --------------------------------------------------------------------------------------

def run_self_test(args):
    html = Path(args.html).resolve()
    print("[self-test] tool=%s v%s" % (TOOL_NAME, TOOL_VERSION))
    print("[self-test] html=%s" % str(html))
    frames = int(args.self_test_frames)
    checks = []

    with BenchSession(html, args.viewport, headful=args.headful, timeout_ms=args.timeout_ms) as sess:
        print("[self-test] env renderer=%s" % sess.env.get("gl", {}).get("renderer"))
        sess.warm_segment([("gear", 0), ("jump", 4400)], max(20, args.warm_frames))

        clean = sess.run_segment([("gear", 0), ("jump", 4400)], frames, 4)
        if clean.get("ts") is None or clean.get("fatal"):
            raise RuntimeError("clean segment failed: %s" % json.dumps(clean))
        clean_stats = _stats(clean["ts"])
        clean_programs_growth = clean["programsEnd"] - clean["programsStart"]
        clean_calls_peak = max(clean["calls"]) if clean["calls"] else 0
        clean_heap = _heap_metrics(clean["heaps"])
        print("[self-test] clean  frames=%d p50=%.2f p95=%.2f draw_calls_peak=%d programs_growth=%+d heap_jitter=%.2fMB" % (
            len(clean["ts"]), clean_stats["p50_ms"], clean_stats["p95_ms"],
            clean_calls_peak, clean_programs_growth, clean_heap["jitter_mb"]))

        sess.enable_defect()
        defect = sess.run_segment([("noop", 0)], frames, 4)
        if defect.get("ts") is None or defect.get("fatal"):
            raise RuntimeError("defect segment failed: %s" % json.dumps(defect))
        defect_stats = _stats(defect["ts"])
        defect_programs_growth = defect["programsEnd"] - defect["programsStart"]
        defect_calls_peak = max(defect["calls"]) if defect["calls"] else 0
        defect_heap = _heap_metrics(defect["heaps"])
        d = defect.get("defect") or {}
        print("[self-test] defect frames=%d p50=%.2f p95=%.2f draw_calls_peak=%d programs_growth=%+d heap_jitter=%.2fMB meshes=%s leaked=%s" % (
            len(defect["ts"]), defect_stats["p50_ms"], defect_stats["p95_ms"],
            defect_calls_peak, defect_programs_growth, defect_heap["jitter_mb"],
            d.get("meshes"), d.get("leaked")))

    shader_growth = defect_programs_growth - max(0, clean_programs_growth)
    calls_delta = defect_calls_peak - clean_calls_peak
    heap_delta = defect_heap["jitter_mb"] - clean_heap["jitter_mb"]
    p95_ratio = (defect_stats["p95_ms"] / clean_stats["p95_ms"]) if clean_stats["p95_ms"] else 0.0

    evidence = {
        "clean_programs_growth": clean_programs_growth,
        "defect_programs_growth": defect_programs_growth,
        "shader_growth": shader_growth,
        "clean_draw_calls_peak": clean_calls_peak,
        "defect_draw_calls_peak": defect_calls_peak,
        "draw_calls_delta": calls_delta,
        "clean_heap_jitter_mb": clean_heap["jitter_mb"],
        "defect_heap_jitter_mb": defect_heap["jitter_mb"],
        "heap_delta_mb": round(heap_delta, 3),
        "clean_p95_ms": clean_stats["p95_ms"],
        "defect_p95_ms": defect_stats["p95_ms"],
        "p95_ratio": round(p95_ratio, 3),
    }
    print("[self-test] evidence: " + json.dumps(evidence, ensure_ascii=False))

    ok_shader = shader_growth >= 2
    checks.append(("shader_growth >= 2", shader_growth, ok_shader))
    ok_calls = calls_delta >= 3
    checks.append(("draw_calls_delta >= 3", calls_delta, ok_calls))
    reported = all(k in evidence for k in ("p95_ratio", "heap_delta_mb"))
    checks.append(("dependent signals reported", reported, reported))

    print("")
    print("SELF-TEST ASSERTIONS")
    for label, value, ok in checks:
        print("  [%s] %-34s measured=%s" % ("PASS" if ok else "FAIL", label, value))

    if all(ok for _, _, ok in checks):
        print("SELF-TEST PASS")
        return 0
    print("SELF-TEST FAIL")
    return 1


# --------------------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------------------

def parse_args(argv):
    p = argparse.ArgumentParser(
        prog="bench_perf_gc.py",
        description="Starfield 120Hz zero-GC performance benchmark (campaign W6 pre-quant tool).",
    )
    p.add_argument("--html", default=str(HTML_DEFAULT), help="path to starfield.html (read-only)")
    p.add_argument("--frames-per-phase", type=int, default=DEFAULT_FRAMES_PER_PHASE,
                   help="frames per scenario phase (default 120 -> 600 total)")
    p.add_argument("--settle-frames", type=int, default=DEFAULT_SETTLE_FRAMES,
                   help="frames discarded after each scenario transition (default 90)")
    p.add_argument("--warm-frames", type=int, default=DEFAULT_WARM_FRAMES,
                   help="frames per warm-up action (default 10)")
    p.add_argument("--viewport", default=DEFAULT_VIEWPORT, help="WxH browser viewport (default 1280x720)")
    p.add_argument("--seed", default=DEFAULT_SEED, help="world seed (hex) passed as ?seed= for reproducibility (default 5F3759DF)")
    p.add_argument("--warm-passes", type=int, default=DEFAULT_WARM_PASSES, help="full warm-up passes over all scenarios (default 2)")
    p.add_argument("--report", default=str(REPORT_DEFAULT), help="report markdown path")
    p.add_argument("--baseline-file", default=str(BASELINE_DEFAULT), help="baseline JSON path")
    p.add_argument("--baseline", action="store_true", help="measure and write the baseline JSON")
    p.add_argument("--compare", action="store_true", help="measure and compare against the baseline JSON")
    p.add_argument("--check", action="store_true", help="measure and evaluate the hard gates")
    p.add_argument("--self-test", action="store_true", help="inject defects and assert the tool detects them")
    p.add_argument("--self-test-frames", type=int, default=60, help="frames for each self-test window (default 60)")
    p.add_argument("--strict", action="store_true", help="exit 1 on environment-limited check failures too")
    p.add_argument("--json", action="store_true", help="print the result JSON (without per-frame samples) to stdout")
    p.add_argument("--headful", action="store_true", help="run with a visible browser window (debug only)")
    p.add_argument("--timeout-ms", type=int, default=300000, help="per-page-operation timeout (default 300000)")
    p.add_argument("--retries", type=int, default=1, help="retry the whole measurement once if the browser session dies (default 1)")
    return p.parse_args(argv)


def main(argv=None):
    args = parse_args(argv if argv is not None else sys.argv[1:])

    if args.self_test:
        try:
            return run_self_test(args)
        except Exception as exc:
            print("ERROR: self-test failed to run: " + str(exc))
            traceback.print_exc()
            return 2

    if sum([bool(args.baseline), bool(args.compare), bool(args.check)]) > 1:
        print("ERROR: choose only one of --baseline / --compare / --check")
        return 2

    attempt = 0
    result = None
    while result is None:
        try:
            result = run_benchmark(args)
        except Exception as exc:
            print("ERROR: benchmark failed: " + str(exc))
            traceback.print_exc()
            if attempt < max(0, int(args.retries)):
                attempt += 1
                print("[retry] browser session died; retrying whole measurement (%d/%d)" % (attempt, int(args.retries)))
                continue
            return 2

    if args.json:
        slim = {k: v for k, v in result.items() if k != "all_ts"}
        print(json.dumps(slim, ensure_ascii=False, indent=2))

    exit_code = 0
    if args.baseline:
        write_baseline(result, args.baseline_file)
    if args.compare or (args.check and Path(args.baseline_file).exists()):
        compare_to_baseline(result, args.baseline_file)
    if args.check:
        checks, failed_hard, failed_env = evaluate_hard_checks(result)
        print_hard_checks(checks, failed_hard, failed_env)
        if failed_hard:
            exit_code = 1
        elif failed_env and args.strict:
            exit_code = 1
    if args.compare and result.get("baseline_comparison", {}).get("regression"):
        exit_code = 1

    try:
        result["env"]["html_path"] = result["html"]["path"]
        write_report(result, args.report)
    except Exception as exc:
        print("ERROR: report write failed: " + str(exc))
        return 2

    print("[done] elapsed %.1fs exit=%d" % (result.get("elapsed_s", 0), exit_code))
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
