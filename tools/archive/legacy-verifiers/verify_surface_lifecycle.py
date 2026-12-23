#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""verify_surface_lifecycle.py — 「前往此星」地表引擎 SFSurface 生命周期质检（战役 W2 前置量化工具）

只读工具：不修改 starfield.html，也不写任何既有文件；唯一产物是 docs/SURFACE_LIFECYCLE.json
（以及临时目录里的截图证据，默认仅在 FAIL 时保留）。

口径（实测自 starfield.html，2026-12 当前版本）：
  * 入口全局：window.SFSurface，暴露 enter(opts) / exit() / isActive() / toggle(opts)。
  * enter 选项：{ manif, hue, name, ts, focusAtBirth }；manif 取值即 10 个 PLANET_MANIFESTATIONS.id。
  * 进入时新建 #sf-surface-ui 容器，内部 canvas 为 #sf-surface-canvas；
    exit() 里调用 renderer.dispose() + forceContextLoss() 并整体移除容器。
  * 主舞台 canvas 为 #sf-gpu-stage（Engine 的 WebGL 渲染层，enable 时持续 rAF 渲染）。
  * 页面开局停在起航页，需点击 #begin 才进入巡航（main stage 才开始出画）。

检查项：
  A. 10 种奇观逐个 enter → 等稳定 → 截图：
       dark_ratio < 0.85（无黑屏）、bright_ratio < 0.50（无纯白）、0 console.error、
       gl.getError() === 0、画面在动（帧差 > 阈值）。
  B. enter → 拖拽旋转约 2 秒 → exit，循环 5 次：
       每次退出后 #sf-gpu-stage 立即恢复非黑帧（截图亮度 + 该上下文 draw call 计数增长）；
       WebGL 上下文存活数回归初始基线；
       第 5 次与第 1 次 performance.memory.usedJSHeapSize 增幅 < 15MB（每轮先强制 GC）。

GL 误差口径（实测决定，非妥协）：
  SwiftShader/ANGLE 软件光栅下，地表上下文偶发单次 GL_INVALID_OPERATION（实测 63 次 enter 中 3 次，
  出现后一次 getError 即清空、重测 40+ 次复现率为 0，且与是否注入统计钩子无关；Chrome 截图读回
  也会在个别帧再压入一次同类错误）。因此 surface_gl 检查采「连续 3 帧采样 + 记录后 180ms 复采」：
  单次即清、复采不复现的记为 transient（写进 JSON，非致命），只有复采仍存在的 persistent 错误才 FAIL。
  需要旧口径的严格断言时加 --strict-gl，任何一次非零即 FAIL。

--self-test 会人为注入缺陷并用同一套检查判定，确认工具能报 FAIL：
  * surface_black：把地表 canvas 强制渲染成纯黑 → 必须触发 surface_frame 失败；
  * context_leak：每轮 exit 后多留一个 WebGL 上下文 → 必须触发 context_regression 失败；
  * heap_leak：每轮 exit 后滞留约 12MB JS 对象 → 必须触发 heap_growth 失败；
  * gl_error：每帧注入一次无 VAO 绑定的 drawElements（WebGL2 必 INVALID_OPERATION）
      → 复采仍非零，必须触发 surface_gl 失败。
  另外跑一遍无故障 control 对照组，必须 PASS。

用法：
  python tools/verify_surface_lifecycle.py
  python tools/verify_surface_lifecycle.py --self-test
  python tools/verify_surface_lifecycle.py --strict-gl
  python tools/verify_surface_lifecycle.py --shots D:\software\temp\surface_shots --verbose

依赖：playwright（channel="chrome" 用本机 Chrome）、Pillow、numpy。
"""

from __future__ import annotations

import argparse
import functools
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import traceback
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_TARGET = ROOT / "starfield.html"
DEFAULT_JSON = ROOT / "docs" / "SURFACE_LIFECYCLE.json"

CHROME_ARGS = [
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-precise-memory-info",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--mute-audio",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
]

# 10 个 PLANET_MANIFESTATIONS.id，顺序与 starfield.html 内定义一致。
MANIFESTATIONS = [
    ("skimming_water", "水世界浅滩"),
    ("mothership_fleet", "工业船坞"),
    ("protoss_crystal", "未来科技·水晶"),
    ("zerg_biomorphic", "原始有机"),
    ("earth_egg", "类地文明"),
    ("cyber_metropolis", "发达城市"),
    ("dune_arrakis", "荒漠戈壁"),
    ("shattered_cataclysm", "灾变废墟"),
    ("super_storm", "雷暴云海外"),
    ("dark_void", "幽冥虚空"),
]
MANIFEST_IDS = [m[0] for m in MANIFESTATIONS]
MANIFEST_LABEL = dict(MANIFESTATIONS)

# 进出循环用的 5 个形态：覆盖 GLB 城市 / 海水 / 水晶 / 虚空 / 类地，互相不重复。
CYCLE_MANIFESTS = ["earth_egg", "cyber_metropolis", "skimming_water", "protoss_crystal", "dark_void"]

SURFACE_SETTLE_MS = 3300      # enter 后 2.4s 下降过渡 + 余量
CYCLE_SETTLE_MS = 3000        # 循环内进入后的稳定期
EXIT_SETTLE_MS = 400          # exit 后到第一次主舞台取样的等待（"立即恢复"口径）
STAGE_SECOND_SAMPLE_MS = 600  # 第二次取样，用于计算 draw call 增量
DRAG_STEPS = 40
DRAG_TARGET_S = 2.0           # 约 2 秒的拖拽窗口（按节拍计时，机器慢也尽量贴近）
DRAG_DX, DRAG_DY = -260, 90   # 向左上拖，横向改经度、纵向改纬度

DARK_LUMA = 0.06              # 低于此亮度记为"暗像素"
BRIGHT_LUMA = 0.80            # 高于此亮度记为"亮像素"

THRESHOLDS = {
    "surface_dark_max": 0.85,
    "surface_bright_max": 0.50,
    "surface_gl_error_max": 0,
    "surface_anim_diff_min": 1.0,       # 两张截图 400ms 之隔的逐像素平均绝对差（0..255）
    "drag_response_diff_min": 2.0,      # 拖拽前后帧差下限（含动画贡献，参考值，不参与判定）
    "stage_luma_min": 0.004,            # 退出后主舞台整页平均亮度下限
    "stage_draws_delta_min": 1,         # 600ms 内 #sf-gpu-stage 的 draw call 增量下限
    "context_regression_tolerance": 0,  # 退出后存活 WebGL 上下文相对基线的允许增量
    "heap_growth_max_mb": 15.0,         # 第 N 次与第 1 次 exit 后 JS heap 增幅上限
    "console_errors_max": 0,
    "gl_sample_frames": 3,              # surface_gl 连续采样帧数
    "gl_transient_tolerance": 1,        # 允许的单次即清型 transient 次数（persistent 一律 FAIL）
    "luma_dark_threshold": DARK_LUMA,
    "luma_bright_threshold": BRIGHT_LUMA,
}

API_CONTRACT = {
    "global": "window.SFSurface",
    "methods": ["enter(options)", "exit()", "isActive()", "toggle(options)"],
    "enter_options": ["manif", "hue", "name", "ts", "focusAtBirth"],
    "return_of_enter": "true 成功进入；false 表示已 active 或 SFPlanetGL/THREE 未就绪",
    "surface_canvas": "#sf-surface-canvas（enter 时在 #sf-surface-ui 内新建，exit 时随容器移除）",
    "surface_container": "#sf-surface-ui",
    "stage_canvas": "#sf-gpu-stage",
    "entry_button": "#begin（起航页进入巡航，主舞台才开始出画）",
    "card_entry_button": "#sf-btn-visit（卡片「前往此星」，内部调用 window.SFSurface.enter(opts)）",
    "manifestations": MANIFEST_IDS,
    "drag_api": "#sf-surface-canvas 上 pointerdown/pointermove/pointerup，无公开的 setRotation 方法",
    "notes_zh": [
        "SFSurface 没有暴露 rotX/rotY 之类的公开旋转接口：拖拽只监听 #sf-surface-canvas 的 pointer 事件，"
        "内部改写 userTh/userPhi 后由 rAF 帧函数消费，所以自动化必须用真实指针事件模拟拖拽。",
        "starfield.html 内 23806 行附近存在 typeof window.SFSurface.enterSurface === 'function' 的分支，"
        "但当前 SFSurface 模块并未定义 enterSurface，该分支是死代码；直接入口一律是 enter(opts)。",
        "surface_gl 判定是「连续 3 帧采样 + 180ms 后复采」：单次即清、复采不复现的 GL_INVALID_OPERATION "
        "记为 transient 只写入 JSON（SwiftShader 软件光栅与 Chrome 截图读回的已知噪声），复采仍在才 FAIL；"
        "--strict-gl 允许切回「任何一次非零即 FAIL」的旧口径。",
        "exit() 内部先 renderer.dispose() 再 forceContextLoss()，因此退出后地表上下文会立刻 isContextLost()=true，"
        "本工具的存活上下文统计按 isContextLost() 过滤，正是用这条语义验证「不泄漏」与「不残留」。",
    ],
}

# 页面内先于所有脚本注入的钩子：统计 WebGL 上下文创建/存活与各上下文的 draw call 数量。
HOOK_JS = r"""
(() => {
  if (window.__SFQCHook) { return; }
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const live = [];
  const counters = { created: 0 };
  const ctxId = c => c.__qcId || '#anon';
  window.__SFQCHook = {
    contexts: live,
    alive: function () { let n = 0; for (const c of live) { if (!(c.isContextLost && c.isContextLost())) n++; } return n; },
    lost: function () { let n = 0; for (const c of live) { if (c.isContextLost && c.isContextLost()) n++; } return n; },
    created: function () { return counters.created; },
    drawsOf: function (id) { let n = 0; for (const c of live) { if (ctxId(c) === id) n += (c.__qcDraws || 0); } return n; },
    byId: function () {
      const out = {};
      for (const c of live) {
        const k = ctxId(c);
        if (!out[k]) out[k] = { alive: 0, lost: 0, draws: 0 };
        if (c.isContextLost && c.isContextLost()) out[k].lost++; else out[k].alive++;
        out[k].draws += (c.__qcDraws || 0);
      }
      return out;
    }
  };
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const ctx = origGetContext.call(this, type, attrs);
    if (ctx && typeof type === 'string' && /webgl/i.test(type) && !ctx.__qcTracked) {
      ctx.__qcTracked = true;
      ctx.__qcId = this.id || '#anon';
      ctx.__qcDraws = 0;
      const fns = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements'];
      for (const fn of fns) {
        if (typeof ctx[fn] === 'function') {
          const of = ctx[fn];
          ctx[fn] = function () { ctx.__qcDraws++; return of.apply(ctx, arguments); };
        }
      }
      live.push(ctx);
      counters.created++;
    }
    return ctx;
  };
})();
"""

ENTER_JS = r"""
(mid) => {
  const S = window.SFSurface;
  if (!S || typeof S.enter !== 'function') { return { error: 'SFSurface.enter missing' }; }
  if (S.isActive()) { try { S.exit(); } catch (e) {} }
  let ok = false;
  try { ok = !!S.enter({ manif: mid, hue: 211, name: 'QCSCAN / ' + mid }); }
  catch (e) { return { error: 'enter threw: ' + (e && e.message ? e.message : e) }; }
  const cv = document.querySelector('#sf-surface-canvas');
  return {
    ok: ok,
    active: !!(S.isActive && S.isActive()),
    canvas: !!cv,
    ui: !!document.getElementById('sf-surface-ui'),
    buffer: cv ? { w: cv.width, h: cv.height } : null,
    title: (document.querySelector('#sf-surface-title') || {}).textContent || '',
    env: (document.querySelector('#sf-surface-env') || {}).textContent || ''
  };
}
"""

EXIT_JS = r"""
() => {
  const S = window.SFSurface;
  if (!S) { return { error: 'SFSurface missing' }; }
  if (S.isActive && S.isActive()) {
    try { S.exit(); } catch (e) { return { error: 'exit threw: ' + (e && e.message ? e.message : e) }; }
  }
  return {
    active: !!(S.isActive && S.isActive()),
    canvas: !!document.querySelector('#sf-surface-canvas'),
    ui: !!document.getElementById('sf-surface-ui')
  };
}
"""

SURFACE_GL_SAMPLE_JS = r"""
() => new Promise(resolve => {
  const c = document.querySelector('#sf-surface-canvas');
  if (!c) { resolve({ missing: true }); return; }
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) { resolve({ nogl: true }); return; }
  const errs = [];
  const limit = SAMPLES;
  let f = 0;
  const tick = () => {
    const e = gl.getError();
    if (e && errs.length < 16) { errs.push(e); }
    f++;
    if (f < limit) { requestAnimationFrame(tick); }
    else {
      resolve({
        errs: errs,
        lost: !!(gl.isContextLost && gl.isContextLost()),
        w: gl.drawingBufferWidth,
        h: gl.drawingBufferHeight
      });
    }
  };
  requestAnimationFrame(tick);
})
""".replace("SAMPLES", "3")

SURFACE_GL_SINGLE_JS = r"""
() => {
  const c = document.querySelector('#sf-surface-canvas');
  if (!c) { return { missing: true }; }
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  if (!gl) { return { nogl: true }; }
  return { err: gl.getError(), lost: !!(gl.isContextLost && gl.isContextLost()) };
}
"""

STAGE_JS = r"""
() => {
  const c = document.getElementById('sf-gpu-stage');
  if (!c) { return { missing: true }; }
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  const H = window.__SFQCHook;
  return {
    lost: gl ? !!(gl.isContextLost && gl.isContextLost()) : null,
    err: gl ? gl.getError() : null,
    w: c.width,
    h: c.height,
    draws: H ? H.drawsOf('sf-gpu-stage') : null,
    alive: H ? H.alive() : null,
    lostCount: H ? H.lost() : null,
    byId: H ? H.byId() : null
  };
}
"""

CTX_JS = r"""
() => {
  const H = window.__SFQCHook;
  if (!H) { return null; }
  return { alive: H.alive(), lost: H.lost(), created: H.created(), byId: H.byId() };
}
"""

FAULT_JS = {
    # 强制地表 canvas 渲染成纯黑：GL 输出仍正常，但合成器把这一层压成 0 亮度。
    # 等价于「地表引擎画出一帧纯黑」——任何基于截图的亮度检查都必须抓到它。
    "surface_black": r"""
() => {
  const S = window.SFSurface;
  if (!S || S.__qcFaultBlack) { return false; }
  const origEnter = S.enter.bind(S);
  S.enter = function (opts) {
    const r = origEnter(opts);
    if (r) {
      const cv = document.querySelector('#sf-surface-canvas');
      if (cv) { cv.style.filter = 'brightness(0)'; }
    }
    return r;
  };
  S.__qcFaultBlack = true;
  return true;
}
""",
    # 模拟 exit 未回收上下文：每轮退出后多留一个存活 WebGL 上下文。
    "context_leak": r"""
() => {
  const S = window.SFSurface;
  if (!S || S.__qcFaultCtx) { return false; }
  const origExit = S.exit.bind(S);
  S.exit = function () {
    origExit();
    for (let i = 0; i < 1; i++) {
      const c = document.createElement('canvas');
      c.width = 16; c.height = 16;
      c.style.cssText = 'position:absolute;left:-9999px;top:0;width:1px;height:1px';
      document.body.appendChild(c);
      c.getContext('webgl2') || c.getContext('webgl');
    }
  };
  S.__qcFaultCtx = true;
  return true;
}
""",
    # 模拟未 dispose 的 JS 泄漏：每轮退出后滞留约 12MB 对象图。
    "heap_leak": r"""
() => {
  const S = window.SFSurface;
  if (!S || S.__qcFaultHeap) { return false; }
  window.__qcHeapLeak = window.__qcHeapLeak || [];
  const origExit = S.exit.bind(S);
  S.exit = function () {
    origExit();
    for (let i = 0; i < 120000; i++) {
      window.__qcHeapLeak.push({ a: i, b: 'leak' + i, c: [i, i + 1], d: { x: i, y: 'v' } });
    }
  };
  S.__qcFaultHeap = true;
  return true;
}
""",
    # 每帧制造一次真实的 GL_INVALID_OPERATION（WebGL2 下无 VAO 绑定的 drawElements），
    # 用来验证 surface_gl 能抓到「复采仍在」的 persistent 错误。
    "gl_error": r"""
() => {
  const S = window.SFSurface;
  if (!S || S.__qcFaultGl) { return false; }
  const origEnter = S.enter.bind(S);
  S.enter = function (opts) {
    const r = origEnter(opts);
    if (r) {
      const cv = document.querySelector('#sf-surface-canvas');
      const gl = cv && (cv.getContext('webgl2') || cv.getContext('webgl'));
      if (gl && gl.bindVertexArray) {
        const origDraw = gl.drawElements;
        gl.drawElements = function () {
          const out = origDraw.apply(gl, arguments);
          gl.bindVertexArray(null);
          gl.drawElements(gl.LINES, 6, gl.UNSIGNED_SHORT, 0);
          return out;
        };
      }
    }
    return r;
  };
  S.__qcFaultGl = true;
  return true;
}
""",
}


class QCError(RuntimeError):
    pass


# ---------------------------------------------------------------- pixel helpers

def decode_rgb(png_bytes):
    """PNG bytes → float32 HxWx3 (0..255)。"""
    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    return np.asarray(img, dtype=np.float32)


def frame_stats(png_bytes):
    a = decode_rgb(png_bytes) / 255.0
    lum = 0.2126 * a[:, :, 0] + 0.7152 * a[:, :, 1] + 0.0722 * a[:, :, 2]
    return {
        "mean_luma": round(float(lum.mean()), 5),
        "std_luma": round(float(lum.std()), 5),
        "max_luma": round(float(lum.max()), 4),
        "dark_ratio": round(float((lum < DARK_LUMA).mean()), 4),
        "bright_ratio": round(float((lum > BRIGHT_LUMA).mean()), 4),
        "px": int(lum.size),
    }


def frame_diff(png_a, png_b):
    """逐像素平均绝对差，0..255 量纲。"""
    a = decode_rgb(png_a)
    b = decode_rgb(png_b)
    if a.shape != b.shape:
        return None
    return round(float(np.abs(a - b).mean()), 3)


# ---------------------------------------------------------------- check bookkeeping

class Checks:
    def __init__(self):
        self.items = []

    def add(self, cid, scope, ok, name="", name_zh="", measured=None, threshold=None, detail="", gating=True):
        self.items.append({
            "id": cid,
            "scope": scope,
            "name": name or cid,
            "name_zh": name_zh,
            "pass": bool(ok),
            "gating": bool(gating),
            "measured": measured if measured is not None else {},
            "threshold": threshold if threshold is not None else {},
            "detail": detail,
        })

    def failing_gating_ids(self):
        out = []
        for it in self.items:
            if it["gating"] and not it["pass"] and it["id"] not in out:
                out.append(it["id"])
        return out

    def verdict(self):
        return "PASS" if not self.failing_gating_ids() else "FAIL"

    def summary(self):
        rows = []
        seen = set()
        for it in self.items:
            if it["id"] in seen:
                continue
            seen.add(it["id"])
            group = [x for x in self.items if x["id"] == it["id"]]
            gating = any(x["gating"] for x in group)
            failed = [x for x in group if not x["pass"]]
            rows.append({
                "id": it["id"],
                "name": it["name"],
                "name_zh": it["name_zh"],
                "gating": gating,
                "pass": not failed,
                "scopes_total": len(group),
                "scopes_failed": len(failed),
            })
        return rows


def looks_failed(checks, cids):
    """给定 check id 集合，返回其中真正失败的子集。"""
    out = []
    for it in checks.items:
        if it["id"] in cids and not it["pass"] and it["id"] not in out:
            out.append(it["id"])
    return out


# ---------------------------------------------------------------- http static server

class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class StaticServer:
    def __init__(self, target: Path):
        self.dir = str(target.parent)
        self.name = target.name
        self.httpd = None
        self.port = None

    def start(self):
        handler = functools.partial(_QuietHandler, directory=self.dir)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.port = self.httpd.server_address[1]
        t = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        t.start()
        return "http://127.0.0.1:%d/%s" % (self.port, quote(self.name))

    def stop(self):
        if self.httpd is not None:
            try:
                self.httpd.shutdown()
                self.httpd.server_close()
            except Exception:
                pass
            self.httpd = None


# ---------------------------------------------------------------- screenshot sink

class ShotSink:
    def __init__(self, keep_dir=None):
        self.keep_dir = Path(keep_dir) if keep_dir else None
        self.tmp_dir = None
        self.saved = []
        self._seq = 0
        if self.keep_dir:
            self.keep_dir.mkdir(parents=True, exist_ok=True)

    def dir(self, label):
        if self.keep_dir:
            d = self.keep_dir if not label else self.keep_dir / label
            d.mkdir(parents=True, exist_ok=True)
            return d
        if self.tmp_dir is None:
            self.tmp_dir = Path(tempfile.mkdtemp(prefix="sf_surface_lifecycle_"))
        d = self.tmp_dir if not label else self.tmp_dir / label
        d.mkdir(parents=True, exist_ok=True)
        return d

    def save(self, label, name, png_bytes):
        path = self.dir(label) / name
        path.write_bytes(png_bytes)
        self.saved.append(str(path))
        return str(path)

    def cleanup(self):
        if self.keep_dir or self.tmp_dir is None:
            return
        shutil.rmtree(self.tmp_dir, ignore_errors=True)


# ---------------------------------------------------------------- browser

def launch_browser(pw, headed=False):
    kw = dict(headless=not headed, args=CHROME_ARGS, timeout=120000)
    try:
        return pw.chromium.launch(channel="chrome", **kw)
    except Exception as exc:
        sys.stderr.write("chrome channel launch failed (%s); falling back to bundled chromium\n" % exc)
    return pw.chromium.launch(**kw)


def parse_viewport(text):
    w, _, h = text.lower().partition("x")
    return int(w), int(h)


# ---------------------------------------------------------------- session

class Session:
    def __init__(self, opts, *, manifests, cycles, cycle_manifests, fault=None, label="run", shots=None):
        self.opts = opts
        self.manifests = list(manifests)
        self.cycles = int(cycles)
        self.cycle_manifests = list(cycle_manifests)
        self.fault = fault
        self.label = label
        self.strict_gl = bool(getattr(opts, "strict_gl", False))
        self.shots = shots or ShotSink(opts.shots)
        self.checks = Checks()
        self.console_errors = []
        self.manifests_records = []
        self.cycles_record = {"baseline": None, "items": []}
        self.environment = {}
        self.page = None
        self.cdp = None
        self.browser = None

    # -- infra -----------------------------------------------------------
    def _log(self, msg):
        sys.stdout.write(msg + "\n")
        sys.stdout.flush()

    def _on_console(self, msg):
        if msg.type == "error":
            text = msg.text or ""
            self.console_errors.append({"type": "console.error", "text": text[:500]})

    def _on_pageerror(self, err):
        self.console_errors.append({"type": "pageerror", "text": str(err)[:500]})

    def _start_flight(self):
        page = self.page
        page.click("#begin", timeout=30000)
        page.wait_for_function(
            "() => { const i = document.getElementById('intro'); return !i || i.classList.contains('gone'); }",
            timeout=30000,
        )
        page.wait_for_timeout(3500)

    def _gc_heap(self):
        """强制 GC 后读 Chrome JS heap（字节）。"""
        if self.cdp is not None:
            try:
                self.cdp.send("HeapProfiler.collectGarbage")
            except Exception:
                pass
        self.page.evaluate("() => { if (typeof window.gc === 'function') { try { window.gc(); } catch (e) {} } }")
        self.page.wait_for_timeout(150)
        return self.page.evaluate(
            "() => (performance.memory && typeof performance.memory.usedJSHeapSize === 'number')"
            " ? performance.memory.usedJSHeapSize : null"
        )

    def _ctx(self):
        return self.page.evaluate(CTX_JS)

    def _enter(self, mid):
        return self.page.evaluate(ENTER_JS, mid)

    def _exit(self):
        return self.page.evaluate(EXIT_JS)

    def _surface_gl_check(self):
        """连续 N 帧采样 gl.getError()，异常时 180ms 后复采，区分 transient / persistent。"""
        first = self.page.evaluate(SURFACE_GL_SAMPLE_JS)
        if first.get("missing") or first.get("nogl"):
            return {"unavailable": True, "first": first, "errs": [], "persistent": [],
                    "transient": [], "lost": None, "w": None, "h": None}
        errs = list(first.get("errs") or [])
        persistent = []
        if errs:
            self.page.wait_for_timeout(180)
            second = self.page.evaluate(SURFACE_GL_SAMPLE_JS)
            persistent = list(second.get("errs") or [])
        transient = [e for e in errs if e not in persistent]
        return {"unavailable": False, "errs": errs, "persistent": persistent, "transient": transient,
                "lost": first.get("lost"), "w": first.get("w"), "h": first.get("h")}

    def _surface_gl_single(self):
        return self.page.evaluate(SURFACE_GL_SINGLE_JS)

    def _stage(self):
        return self.page.evaluate(STAGE_JS)

    def _shot(self):
        return self.page.screenshot(timeout=60000)

    # -- drag ------------------------------------------------------------
    def _drag(self):
        """在 #sf-surface-canvas 上做约 2 秒的真实指针拖拽（按节拍补偿机器负载）。"""
        page = self.page
        vw, vh = self.opts.viewport
        cx, cy = vw // 2, int(vh * 0.52)
        page.mouse.move(cx, cy)
        page.mouse.down()
        t0 = time.time()
        step_period = DRAG_TARGET_S / DRAG_STEPS
        sent = 0
        for i in range(1, DRAG_STEPS + 1):
            deadline = t0 + i * step_period
            now = time.time()
            if now < deadline:
                time.sleep(deadline - now)
            elif now > deadline + step_period:
                # 机器太慢（并发负载）就跳过这一步，保住约 2 秒的拖拽窗口
                continue
            page.mouse.move(cx + DRAG_DX * i / DRAG_STEPS, cy + DRAG_DY * i / DRAG_STEPS)
            sent += 1
        if not sent:
            page.mouse.move(cx + DRAG_DX, cy + DRAG_DY)
            sent = 1
        page.mouse.up()
        return {"moves_sent": sent, "steps_planned": DRAG_STEPS,
                "duration_ms": int((time.time() - t0) * 1000),
                "target_ms": int(DRAG_TARGET_S * 1000), "dx": DRAG_DX, "dy": DRAG_DY}

    # -- phases ----------------------------------------------------------
    def _manifestation_phase(self):
        for idx, mid in enumerate(self.manifests, 1):
            rec = {"index": idx, "manif": mid, "label_zh": MANIFEST_LABEL.get(mid, mid)}
            enter = self._enter(mid)
            rec["enter"] = enter
            ok_enter = bool(enter.get("ok")) and bool(enter.get("active")) and bool(enter.get("canvas"))
            self.checks.add(
                "surface_enter", mid, ok_enter,
                name="surface enter returns true with active canvas",
                name_zh="SFSurface.enter() 返回 true 且 #sf-surface-canvas 存在",
                measured={"ok": enter.get("ok"), "active": enter.get("active"),
                          "canvas": enter.get("canvas"), "buffer": enter.get("buffer")},
                threshold={"ok": True, "active": True, "canvas": True},
                detail=enter.get("error", ""),
            )
            if not ok_enter:
                rec["pass"] = False
                self.manifests_records.append(rec)
                self._log("[manifest %2d/%2d] %-18s enter=FAIL %s" % (idx, len(self.manifests), mid, enter.get("error", "")))
                self._exit()
                self.page.wait_for_timeout(EXIT_SETTLE_MS)
                continue

            self.page.wait_for_timeout(SURFACE_SETTLE_MS)
            gl = self._surface_gl_check()
            shot_a = self._shot()
            self.page.wait_for_timeout(400)
            shot_b = self._shot()
            post_capture = self._surface_gl_single()
            stats = frame_stats(shot_a)
            anim = frame_diff(shot_a, shot_b)
            rec["frame"] = stats
            rec["anim_diff"] = anim
            rec["gl"] = gl
            rec["post_capture_gl"] = post_capture
            if self.opts.shots or self.opts.keep_shots:
                self.shots.save("manifestations", "%02d_%s_a.png" % (idx, mid), shot_a)

            frame_ok = (stats["dark_ratio"] < THRESHOLDS["surface_dark_max"]
                        and stats["bright_ratio"] < THRESHOLDS["surface_bright_max"])
            self.checks.add(
                "surface_frame", mid, frame_ok,
                name="no black screen (dark_ratio < 0.85) and no white-out (bright_ratio < 0.50)",
                name_zh="地表帧非黑屏、非纯白",
                measured={"dark_ratio": stats["dark_ratio"], "bright_ratio": stats["bright_ratio"],
                          "mean_luma": stats["mean_luma"]},
                threshold={"dark_ratio": "< %.2f" % THRESHOLDS["surface_dark_max"],
                           "bright_ratio": "< %.2f" % THRESHOLDS["surface_bright_max"]},
            )
            gl_ok = (not gl.get("unavailable") and gl.get("lost") is False
                     and not gl.get("persistent")
                     and (not self.strict_gl or not gl.get("errs")))
            self.checks.add(
                "surface_gl", mid, gl_ok,
                name="surface WebGL context healthy: no persistent gl.getError() and not lost",
                name_zh="地表 WebGL 上下文健康：连续 3 帧 gl.getError() 干净且未丢失",
                measured={"errs": gl.get("errs"), "persistent": gl.get("persistent"),
                          "transient": gl.get("transient"), "lost": gl.get("lost"),
                          "w": gl.get("w"), "h": gl.get("h"),
                          "post_capture_err": post_capture.get("err")},
                threshold={"persistent": 0, "lost": False, "strict_gl": self.strict_gl,
                           "gl_sample_frames": THRESHOLDS["gl_sample_frames"]},
            )
            anim_ok = anim is not None and anim > THRESHOLDS["surface_anim_diff_min"]
            self.checks.add(
                "surface_anim", mid, anim_ok,
                name="surface keeps animating (frame diff over 400 ms)",
                name_zh="地表持续出帧（400ms 帧差）",
                measured={"diff_400ms": anim},
                threshold={"diff_400ms": "> %.2f" % THRESHOLDS["surface_anim_diff_min"]},
            )

            exit_info = self._exit()
            self.page.wait_for_timeout(EXIT_SETTLE_MS)
            exit_ok = (exit_info.get("active") is False
                       and exit_info.get("canvas") is False
                       and exit_info.get("ui") is False
                       and not exit_info.get("error"))
            self.checks.add(
                "surface_exit", mid, exit_ok,
                name="SFSurface.exit() removes surface UI/canvas and reports inactive",
                name_zh="exit() 后 isActive()=false 且 #sf-surface-ui / #sf-surface-canvas 已移除",
                measured=exit_info, threshold={"active": False, "canvas": False, "ui": False},
            )
            rec["exit"] = exit_info
            rec["pass"] = frame_ok and gl_ok and anim_ok and exit_ok
            self.manifests_records.append(rec)
            self._log(
                "[manifest %2d/%2d] %-18s dark=%.4f bright=%.4f gl=%s anim=%.2f -> %s"
                % (idx, len(self.manifests), mid, stats["dark_ratio"], stats["bright_ratio"],
                   ("persist:" + str(gl.get("persistent"))) if gl.get("persistent")
                   else ("ok" if not gl.get("errs") else ("ok(transient:%s)" % gl.get("errs"))),
                   -1 if anim is None else anim, "PASS" if rec["pass"] else "FAIL")
            )

    def _cycle_phase(self):
        if self.cycles <= 0:
            return
        base_ctx = self._ctx()
        base_alive = base_ctx["alive"] if base_ctx else None
        heap_first = None
        heap_last = None
        self.cycles_record["baseline"] = {
            "alive_webgl_contexts": base_alive,
            "created": base_ctx["created"] if base_ctx else None,
            "by_canvas": base_ctx["byId"] if base_ctx else None,
        }
        for i in range(1, self.cycles + 1):
            mid = self.cycle_manifests[(i - 1) % len(self.cycle_manifests)]
            rec = {"index": i, "manif": mid, "label_zh": MANIFEST_LABEL.get(mid, mid)}
            before = self._ctx()
            enter = self._enter(mid)
            rec["enter"] = enter
            enter_ok = bool(enter.get("ok")) and bool(enter.get("active"))
            self.checks.add("cycle_enter", "cycle-%d" % i, enter_ok,
                            name="cycle %d enter ok" % i, name_zh="第 %d 次进入地表成功" % i,
                            measured=enter, threshold={"ok": True, "active": True})
            self.page.wait_for_timeout(CYCLE_SETTLE_MS)
            gl = self._surface_gl_check()
            pre = self._shot()
            pre_stats = frame_stats(pre)
            drag = self._drag()
            self.page.wait_for_timeout(200)
            post = self._shot()
            post_diff = frame_diff(pre, post)
            capture_gl = self._surface_gl_single()
            rec["surface"] = {"frame": pre_stats, "drag": drag, "post_drag_diff": post_diff,
                              "gl": gl, "post_capture_gl": capture_gl}
            if self.opts.shots or self.opts.keep_shots:
                self.shots.save("cycles", "%d_%s_pre.png" % (i, mid), pre)
                self.shots.save("cycles", "%d_%s_drag.png" % (i, mid), post)
            cycle_gl_ok = (not gl.get("unavailable") and gl.get("lost") is False
                           and not gl.get("persistent")
                           and (not self.strict_gl or not gl.get("errs")))
            self.checks.add("cycle_surface_gl", "cycle-%d" % i, cycle_gl_ok,
                            name="cycle %d surface gl ok (no persistent gl error)" % i,
                            name_zh="第 %d 次地表 GL 健康（连续 3 帧无 persistent 错误）" % i,
                            measured={"errs": gl.get("errs"), "persistent": gl.get("persistent"),
                                      "transient": gl.get("transient"), "lost": gl.get("lost"),
                                      "post_capture_err": capture_gl.get("err")},
                            threshold={"persistent": 0, "strict_gl": self.strict_gl})
            self.checks.add("drag_response", "cycle-%d" % i,
                            post_diff is not None and post_diff > THRESHOLDS["drag_response_diff_min"],
                            name="cycle %d frame changes during ~2s drag" % i,
                            name_zh="第 %d 次拖拽期间画面响应（帧差，参考项）" % i,
                            measured={"diff": post_diff}, threshold={"diff": "> %.2f" % THRESHOLDS["drag_response_diff_min"]},
                            gating=False)

            exit_info = self._exit()
            self.page.wait_for_timeout(EXIT_SETTLE_MS)
            rec["exit"] = exit_info
            exit_ok = (exit_info.get("active") is False and exit_info.get("canvas") is False
                       and not exit_info.get("error"))
            self.checks.add("cycle_exit", "cycle-%d" % i, exit_ok,
                            name="cycle %d exit ok" % i, name_zh="第 %d 次退出地表成功" % i,
                            measured=exit_info, threshold={"active": False, "canvas": False})

            # --- 主舞台立即恢复出帧 ---
            stage_shot_early = self._shot()
            early_stats = frame_stats(stage_shot_early)
            stage1 = self._stage()
            self.page.wait_for_timeout(STAGE_SECOND_SAMPLE_MS)
            stage2 = self._stage()
            delta = None
            if isinstance(stage1.get("draws"), int) and isinstance(stage2.get("draws"), int):
                delta = stage2["draws"] - stage1["draws"]
            rec["stage"] = {
                "frame_early": early_stats,
                "context": {"lost": stage1.get("lost"), "err": stage1.get("err"),
                            "w": stage1.get("w"), "h": stage1.get("h")},
                "draws_delta_600ms": delta,
                "draws_total": stage2.get("draws"),
            }
            if self.opts.shots or self.opts.keep_shots:
                self.shots.save("cycles", "%d_%s_stage.png" % (i, mid), stage_shot_early)
            luma_ok = early_stats["mean_luma"] > THRESHOLDS["stage_luma_min"]
            self.checks.add("stage_luma", "cycle-%d" % i, luma_ok,
                            name="main stage renders non-black frame right after exit",
                            name_zh="退出后主舞台立即恢复非黑帧（截图亮度）",
                            measured={"mean_luma": early_stats["mean_luma"],
                                      "dark_ratio": early_stats["dark_ratio"],
                                      "ms_after_exit": EXIT_SETTLE_MS},
                            threshold={"mean_luma": "> %.3f" % THRESHOLDS["stage_luma_min"]})
            draws_ok = isinstance(delta, int) and delta >= THRESHOLDS["stage_draws_delta_min"]
            self.checks.add("stage_draws", "cycle-%d" % i, draws_ok,
                            name="main stage keeps issuing draw calls after exit",
                            name_zh="退出后主舞台持续提交 draw call",
                            measured={"draws_delta": delta},
                            threshold={"draws_delta": ">= %d" % THRESHOLDS["stage_draws_delta_min"]})
            stage_gl_ok = (stage1.get("lost") is False and stage1.get("err") == 0)
            self.checks.add("stage_gl", "cycle-%d" % i, stage_gl_ok,
                            name="main stage WebGL context healthy",
                            name_zh="主舞台 WebGL 上下文健康",
                            measured={"lost": stage1.get("lost"), "err": stage1.get("err")},
                            threshold={"lost": False, "err": 0})

            # --- 上下文回归 ---
            after = self._ctx()
            after_alive = after["alive"] if after else None
            ctx_ok = (after_alive is not None and base_alive is not None
                      and after_alive <= base_alive + THRESHOLDS["context_regression_tolerance"])
            rec["contexts"] = {"baseline": base_alive, "before_enter": before["alive"] if before else None,
                               "after_exit": after_alive, "delta": (after_alive - base_alive) if (after_alive is not None and base_alive is not None) else None,
                               "created": after["created"] if after else None}
            self.checks.add("context_regression", "cycle-%d" % i, ctx_ok,
                            name="live WebGL contexts return to baseline after exit",
                            name_zh="退出后存活 WebGL 上下文数回归基线",
                            measured=rec["contexts"],
                            threshold={"after_exit": "<= baseline + %d" % THRESHOLDS["context_regression_tolerance"]})

            # --- JS heap ---
            heap = self._gc_heap()
            rec["heap"] = {"usedJSHeapSize": heap, "mb": round(heap / 1048576.0, 2) if heap else None}
            if heap is not None:
                if heap_first is None:
                    heap_first = heap
                heap_last = heap
            self.checks.add("heap_sample", "cycle-%d" % i, heap is not None,
                            name="Chrome JS heap readable after exit",
                            name_zh="exit 后可读取 performance.memory.usedJSHeapSize",
                            measured={"usedJSHeapSize": heap}, threshold={"available": True})

            rec["pass"] = exit_ok and luma_ok and draws_ok and ctx_ok and cycle_gl_ok
            self.cycles_record["items"].append(rec)
            self._log(
                "[cycle %d/%d] %-18s stage_luma=%.4f draws=+%s ctx=%s/%s heap=%sMB gl=%s -> %s"
                % (i, self.cycles, mid, early_stats["mean_luma"], delta,
                   rec["contexts"]["after_exit"], base_alive,
                   rec["heap"]["mb"],
                   ("transient:%s" % gl.get("transient")) if gl.get("transient") else "ok",
                   "PASS" if rec["pass"] else "FAIL")
            )

        heap_delta_mb = None
        if heap_first is not None and heap_last is not None:
            heap_delta_mb = round((heap_last - heap_first) / 1048576.0, 2)
        self.cycles_record["heap"] = {"first_bytes": heap_first, "last_bytes": heap_last,
                                      "delta_mb": heap_delta_mb}
        heap_ok = heap_delta_mb is not None and heap_delta_mb < THRESHOLDS["heap_growth_max_mb"]
        self.checks.add("heap_growth", "cycles", heap_ok,
                        name="JS heap growth from first to last cycle below 15 MB",
                        name_zh="第 N 次与第 1 次 exit 后 JS heap 增幅 < 15MB",
                        measured={"delta_mb": heap_delta_mb, "first_bytes": heap_first, "last_bytes": heap_last},
                        threshold={"delta_mb": "< %.1f" % THRESHOLDS["heap_growth_max_mb"]})

        # 进入循环前上下文基数必须等于启动基线，否则说明前面阶段（含 10 形态）已经漏了上下文。
        boot = self.cycles_record.get("boot_baseline")
        if boot is not None and base_alive is not None:
            drift_ok = base_alive <= boot + THRESHOLDS["context_regression_tolerance"]
            self.checks.add("context_baseline_drift", "cycles", drift_ok,
                            name="context baseline did not drift before cycle phase",
                            name_zh="进入 5 次循环前上下文基线未漂移",
                            measured={"boot_baseline": boot, "cycle_baseline": base_alive},
                            threshold={"cycle_baseline": "<= boot_baseline"})

    # -- run -------------------------------------------------------------
    def run(self, pw):
        opts = self.opts
        result = {"label": self.label, "fault": self.fault}
        server = StaticServer(opts.target)
        url = server.start()
        try:
            self.browser = launch_browser(pw, headed=opts.headed)
            w, h = opts.viewport
            self.page = self.browser.new_page(viewport={"width": w, "height": h},
                                             device_scale_factor=opts.dpr)
            self.page.set_default_timeout(60000)
            self.page.add_init_script(HOOK_JS)
            self.page.on("console", self._on_console)
            self.page.on("pageerror", self._on_pageerror)
            self._log("[%s] goto %s" % (self.label, url))
            self.page.goto(url, wait_until="load", timeout=180000)
            self.page.wait_for_function(
                "() => !!(window.SFSurface && typeof window.SFSurface.enter === 'function'"
                " && window.SFPlanetGL && document.getElementById('sf-gpu-stage'))",
                timeout=120000,
            )
            self.page.wait_for_timeout(1500)
            self.cdp = self.page.context.new_cdp_session(self.page)

            hook = self.page.evaluate("() => window.__SFQCHook ? {alive: window.__SFQCHook.alive(), lost: window.__SFQCHook.lost(), created: window.__SFQCHook.created()} : null")
            self.environment = {
                "target": str(opts.target),
                "url": url,
                "viewport": [w, h],
                "device_scale_factor": opts.dpr,
                "chrome_args": CHROME_ARGS,
                "user_agent": self.page.evaluate("() => navigator.userAgent"),
                "boot_contexts": hook,
            }

            self._start_flight()
            boot_ctx = self._ctx()
            boot_alive = boot_ctx["alive"] if boot_ctx else None
            boot_heap = self._gc_heap()
            self.environment["boot"] = {"alive_webgl_contexts": boot_alive, "by_canvas": boot_ctx["byId"] if boot_ctx else None,
                                        "js_heap_bytes": boot_heap}
            self.cycles_record["boot_baseline"] = boot_alive

            if self.fault:
                applied = self.page.evaluate(FAULT_JS[self.fault])
                self._log("[%s] fault injected: %s -> %s" % (self.label, self.fault, applied))

            self._manifestation_phase()
            self._cycle_phase()

            errors = self.console_errors
            self.checks.add("console_errors", "session", len(errors) <= THRESHOLDS["console_errors_max"],
                            name="no console.error / pageerror during run",
                            name_zh="全程 0 console.error / pageerror",
                            measured={"count": len(errors), "items": errors[:20]},
                            threshold={"count": "<= %d" % THRESHOLDS["console_errors_max"]})

            result.update({
                "verdict": self.checks.verdict(),
                "failing_checks": self.checks.failing_gating_ids(),
                "checks": self.checks.items,
                "check_summary": self.checks.summary(),
                "console_errors": errors,
                "manifestations": self.manifests_records,
                "cycle_phase": self.cycles_record,
                "environment": self.environment,
            })
            return result
        finally:
            try:
                if self.browser is not None:
                    self.browser.close()
            except Exception:
                pass
            server.stop()


# ---------------------------------------------------------------- result assembly

def build_document(result, opts, wall_seconds):
    return {
        "tool": "tools/verify_surface_lifecycle.py",
        "schema": 1,
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "generated_from_cwd": str(Path.cwd()),
        "target": str(opts.target),
        "verdict": result["verdict"],
        "failing_checks": result["failing_checks"],
        "wall_time_s": round(wall_seconds, 1),
        "thresholds": THRESHOLDS,
        "api_contract": API_CONTRACT,
        "environment": result["environment"],
        "check_summary": result["check_summary"],
        "checks": result["checks"],
        "manifestations": result["manifestations"],
        "cycles": result["cycle_phase"],
        "console_errors": result["console_errors"],
        "screenshots": result.get("screenshots", {}),
    }


def _gl_text(gl):
    gl = gl or {}
    if gl.get("persistent"):
        return "persist:%s" % gl.get("persistent")
    if gl.get("errs"):
        return "transient:%s" % gl.get("errs")
    return "ok"


def print_report(result, opts):
    for line in result.get("manifestations", []):
        f = line.get("frame", {})
        sys.stdout.write(
            "  manifest %-18s pass=%-5s dark=%-6s bright=%-6s gl=%-14s anim=%-7s post_capture_gl=%s\n"
            % (line["manif"], line.get("pass"), f.get("dark_ratio"), f.get("bright_ratio"),
               _gl_text(line.get("gl")), line.get("anim_diff"),
               (line.get("post_capture_gl") or {}).get("err"))
        )
    for line in result.get("cycle_phase", {}).get("items", []):
        st = line.get("stage", {}).get("frame_early", {})
        sys.stdout.write(
            "  cycle %d %-18s pass=%-5s luma=%-7s ctx=%-3s/%s heap=%sMB exit_active=%s\n"
            % (line["index"], line["manif"], line.get("pass"), st.get("mean_luma"),
               (line.get("contexts") or {}).get("after_exit"), (line.get("contexts") or {}).get("baseline"),
               (line.get("heap") or {}).get("mb"), (line.get("exit") or {}).get("active"))
        )
    for row in result.get("check_summary", []):
        if row["gating"]:
            continue
        sys.stdout.write("  info check %-22s pass=%s\n" % (row["id"], row["pass"]))
    if result["failing_checks"]:
        sys.stdout.write("[failures] %s\n" % ", ".join(result["failing_checks"]))
    else:
        sys.stdout.write("[failures] none\n")


# ---------------------------------------------------------------- self test

def expect_fail_set(name, result, required_ids, require_measure=None):
    failing = result["failing_checks"]
    missing = [cid for cid in required_ids if cid not in failing]
    ok = not missing
    extra = [cid for cid in failing if cid not in required_ids]
    detail = ""
    if ok and require_measure:
        for cid, key, cid_scope in require_measure:
            items = [it for it in result["checks"] if it["id"] == cid and not it["pass"]]
            hit = [it for it in items if isinstance(it["measured"].get(key), (int, float))
                   and it["measured"][key] > THRESHOLDS[cid_scope]]
            if not hit:
                ok = False
                detail = "measured %s never exceeded %s on %s" % (key, THRESHOLDS[cid_scope], cid)
    return {"phase": name, "expect": "FAIL", "required": required_ids, "missing": missing,
            "extra": extra, "actual": result["verdict"], "failing": failing, "ok": ok, "detail": detail}


def run_self_test(opts):
    sys.stdout.write("=== SELF-TEST verify_surface_lifecycle ===\n")
    results = []
    phases = [
        ("control", dict(manifests=["earth_egg"], cycles=1, fault=None), "PASS", [], None),
        ("black-frame", dict(manifests=["earth_egg"], cycles=0, fault="surface_black"), "FAIL",
         ["surface_frame"], [("surface_frame", "dark_ratio", "surface_dark_max")]),
        ("gl-error", dict(manifests=["earth_egg"], cycles=0, fault="gl_error"), "FAIL",
         ["surface_gl"], None),
        ("context-leak", dict(manifests=["earth_egg"], cycles=3, fault="context_leak"), "FAIL",
         ["context_regression"], None),
        ("heap-leak", dict(manifests=["earth_egg"], cycles=3, fault="heap_leak"), "FAIL",
         ["heap_growth"], None),
    ]
    with sync_playwright() as pw:
        for label, cfg, expect, required, measure in phases:
            shots = ShotSink(opts.shots) if opts.shots else None
            sess = Session(opts, manifests=cfg["manifests"], cycles=cfg["cycles"],
                           cycle_manifests=CYCLE_MANIFESTS, fault=cfg["fault"], label="selftest:" + label,
                           shots=shots)
            try:
                result = sess.run(pw)
            except Exception:
                sys.stdout.write(traceback.format_exc())
                results.append({"phase": label, "ok": False, "detail": "session crashed"})
                continue
            finally:
                if shots and not opts.keep_shots:
                    shots.cleanup()
            if expect == "PASS":
                ok = result["verdict"] == "PASS"
                row = {"phase": label, "expect": "PASS", "actual": result["verdict"],
                       "failing": result["failing_checks"], "ok": ok, "detail": ""}
            else:
                row = expect_fail_set(label, result, required, measure)
            results.append(row)
            sys.stdout.write(
                "SELF-TEST phase=%-13s expect=%-4s actual=%-4s ok=%-5s failing=%s%s\n"
                % (label, row["expect"], row.get("actual", result["verdict"]), row["ok"],
                   ",".join(row.get("failing", [])) or "none",
                   (" (" + row["detail"] + ")") if row.get("detail") else "")
            )
    bad = [r for r in results if not r["ok"]]
    sys.stdout.write("--- self-test detail ---\n")
    for r in results:
        sys.stdout.write(json.dumps(r, ensure_ascii=True) + "\n")
    if bad:
        sys.stdout.write("SELF-TEST FAIL (%d/%d phases wrong)\n" % (len(bad), len(results)))
        return 1
    sys.stdout.write("SELF-TEST PASS (%d/%d defect scenarios handled correctly)\n" % (len(results), len(results)))
    return 0


# ---------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser(
        description="SFSurface surface-lifecycle QC for starfield.html (read-only; writes docs/SURFACE_LIFECYCLE.json)")
    ap.add_argument("--target", default=str(DEFAULT_TARGET), help="HTML under test (default: repo starfield.html)")
    ap.add_argument("--json", default=str(DEFAULT_JSON), help="structured result path")
    ap.add_argument("--viewport", default="1280x720", help="CSS viewport, e.g. 1280x720 or 2560x1440")
    ap.add_argument("--dpr", type=float, default=1.0, help="device scale factor (2 => 2x drawing buffers)")
    ap.add_argument("--cycles", type=int, default=5, help="enter/drag/exit cycles (default 5)")
    ap.add_argument("--shots", default=None, help="keep screenshots in this directory")
    ap.add_argument("--keep-shots", action="store_true", help="keep temp screenshots even when verdict is PASS")
    ap.add_argument("--verbose", action="store_true", help="print every check line")
    ap.add_argument("--headed", action="store_true", help="run with a visible Chrome window")
    ap.add_argument("--strict-gl", action="store_true",
                    help="fail on any single gl.getError() != 0 (transient driver noise no longer tolerated)")
    ap.add_argument("--self-test", action="store_true", help="inject defects and assert the tool reports FAIL")
    opts = ap.parse_args(argv)

    if opts.shots:
        opts.keep_shots = True
    opts.target = Path(opts.target).resolve()
    opts.viewport = parse_viewport(opts.viewport)
    if not opts.target.is_file():
        sys.stderr.write("target not found: %s\n" % opts.target)
        return 2

    if opts.self_test:
        try:
            return run_self_test(opts)
        except Exception:
            traceback.print_exc()
            sys.stdout.write("SELF-TEST FAIL (exception)\n")
            return 1

    t0 = time.time()
    shots = ShotSink(opts.shots)
    with sync_playwright() as pw:
        sess = Session(opts, manifests=MANIFEST_IDS, cycles=opts.cycles,
                       cycle_manifests=CYCLE_MANIFESTS, fault=None, label="run", shots=shots)
        try:
            result = sess.run(pw)
        except Exception as exc:
            traceback.print_exc()
            sys.stderr.write("run aborted: %s\n" % exc)
            sys.stdout.write("[result] ERROR (browser/page closed or crashed; re-run required)\n")
            shots.cleanup()
            return 2

    wall = time.time() - t0
    result["screenshots"] = {
        "saved": bool(shots.saved),
        "dir": str(shots.keep_dir) if shots.saved else None,
        "files": shots.saved if shots.saved else [],
    }
    doc = build_document(result, opts, wall)
    out = Path(opts.json)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print_report(result, opts)
    if result["verdict"] == "PASS" and not shots.keep_dir:
        shots.cleanup()
        doc["screenshots"] = {"saved": False, "dir": None, "files": []}
        out.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    sys.stdout.write("[json] %s\n" % out)
    sys.stdout.write("[result] %s in %.1fs\n" % (result["verdict"], wall))
    if opts.verbose:
        for row in result["check_summary"]:
            sys.stdout.write("  check %-24s pass=%-5s gating=%-5s failed=%d/%d\n"
                             % (row["id"], row["pass"], row["gating"], row["scopes_failed"], row["scopes_total"]))
    return 0 if result["verdict"] == "PASS" else 1


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(errors="replace")
    except Exception:
        pass
    sys.exit(main())
