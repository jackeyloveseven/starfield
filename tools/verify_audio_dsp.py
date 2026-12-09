#!/usr/bin/env python3
# -*- coding: utf-8 -*-
r"""verify_audio_dsp.py — starfield.html WebAudio 声景量化验收工具（peak / 静音 / 节点泄漏）

只读工具：不修改 starfield.html，也不写任何既有文件。--check 的唯一产物是
docs/AUDIO_DSP.json（--self-test 默认不落盘，避免覆盖真实验收结果）。

为什么需要它
------------
starfield.html 有两条独立的 WebAudio 输出路径：
  1) window.StarfieldAudio —— 三级总线单例
       musicBus(0.68) / sfxBus(0.85) / ambienceBus(0.80) -> masterBus(0.85)
       -> DynamicsCompressorNode(threshold -15, knee 20, ratio 3) -> destination
     source: starfield.html:11034-11095
  2) window.StarfieldFlightAudio —— 自带 AudioContext 的飞行声景
       droneOsc(48Hz sine) -> biquad(lowpass 140) -> droneGain(0.014..0.046)
       -> master(0 -> 1.0) -> destination（**不经过 compressor**）
       playGateChime / playSlingshotBoom / playSonarPing 直接把短音效接到 master，
       且三者都不调用 disconnect()。source: starfield.html:35035-35193

静音钩子（实测存在）：
  * starfield.html:22722  document.visibilitychange -> sound.suspend() -> 共享 ctx.suspend()
  * starfield.html:35200  document.visibilitychange -> FlightAudio.setLifecyclePaused(hidden)
                          -> FlightAudio 自己的 ctx.suspend()
  * starfield.html:34489  window.onStarfieldAppLifecycle('pause') -> 共享 ctx.suspend()
                          + b204 包装把 pause/background 转发给 FlightAudio.setLifecyclePaused

检查项（--check）
-----------------
  a) peak        : 30 秒高强度事件流期间，所有“输出抽头”（连到 AudioDestinationNode 的
                   节点）的峰值 <= 0.95，即 0 dBFS 以下留 headroom、无数字削波。
                   峰值由 AudioWorklet 在音频线程按块统计（不依赖主线程节拍），
                   AnalyserNode 轮询作为交叉校验。
  b) silence     : 派发 visibilitychange（把 document.hidden/visibilityState 覆写为 hidden）
                   后 200ms 内，此前可闻的总线必须彻底停声：输出抽头所在 AudioContext
                   全部非 running、可闻抽头在 +200ms 处无 running 且 RMS < 0.001、
                   音频时钟在 240ms 与 560ms 两次采样间完全停走。
                   注意：suspended 的 AudioContext 里 AnalyserNode 会冻结在最后一个已渲染块，
                   冻结读数本身不代表仍在出声；因此“RMS < 0.001”以音频时钟停走为物理判据，
                   冻结块 RMS 单独记录为 evidence，不与 running 状态的 RMS 混用。
  c) node_leak   : 连续触发 50 次短音效（飞行声景 playGateChime，间隔 140ms）后静置 2.6s，
                   仍挂在音频图上的 AudioNode 数量增量 <= 3（0 泄漏）。
                   “挂图节点”= 注册后被 connect 过且从未 disconnect 的节点（JS 侧图保留口径）。

--self-test
-----------
跑两遍同一套检查：control（无故障）与 fault（人为注入三个缺陷）：
  * clip      : 额外建一个 gain=1.4 的振荡器直连 destination -> peak 必须 FAIL
  * no_mute   : 让 sound.suspend 变成空函数、FlightAudio 的静音钩子失效 -> silence 必须 FAIL
  * node_leak : 额外建 100 个 osc+gain 挂到 masterBus 且不 disconnect（200 个节点）
                -> node_leak 增量必须比 control 多 >= 150
自检同时要求 control 的 peak / silence 必须 PASS（否则测量环境不可信）。
任一条不满足 -> SELF-TEST FAIL -> exit 1。

用法
----
  D:\software\miniconda\python.exe tools\verify_audio_dsp.py --check
  D:\software\miniconda\python.exe tools\verify_audio_dsp.py --self-test
  D:\software\miniconda\python.exe tools\verify_audio_dsp.py --check --stream-seconds 30 --headed --verbose

依赖：playwright（channel="chrome" 用本机 Chrome）。页面用 127.0.0.1 静态服务加载
（file:// 会让旁白 mp3 触发 CORS 错误，进而污染音频初始化）。
"""

from __future__ import annotations

import argparse
import functools
import json
import sys
import threading
import time
import traceback
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_TARGET = ROOT / "starfield.html"
DEFAULT_JSON = ROOT / "docs" / "AUDIO_DSP.json"

CHROME_ARGS = [
    # autoplay 必须放开，否则 AudioContext 永远 suspended、整条验收线无信号。
    "--autoplay-policy=no-user-gesture-required",
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    # 不节流后台标签页/定时器，保证事件流节拍与音频线程一致。
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
]
# 注意：绝对不能加 --mute-audio —— 那会让 destination 前的输出恒为 0，验收失去意义。

THRESHOLDS = {
    "peak_max": 0.95,             # a) 全局输出峰值上限（0 削波）
    "silence_rms_max": 0.001,     # b) 切后台后总线 RMS 上限
    "silence_window_ms": 200,     # b) 静音窗口
    "leak_max_delta": 3,          # c) 50 次短音效后的挂图节点增量上限（0 泄漏）
}
BURST_COUNT = 50
BURST_GAP_MS = 140

STREAM_SECONDS_DEFAULT = 30.0
SELFTEST_STREAM_SECONDS = 6.0

PIPELINE_STATIC = {
    "summary_zh": (
        "两条独立输出路径：(1) window.StarfieldAudio 三级总线 —— musicBus(0.68)、sfxBus(0.85)、"
        "ambienceBus(0.80) 汇入 masterBus(0.85)，再经 DynamicsCompressorNode(-15dB/knee20/ratio3) "
        "接 destination；(2) window.StarfieldFlightAudio 自带独立 AudioContext —— droneOsc(48Hz sine)"
        " -> lowpass(140Hz) -> droneGain(0.014..0.046) -> master(0->1.0) 直连 destination，"
        "**不经过压缩器**，短音效 chime/slingshot/sonar 也直接接 master。"
    ),
    "graph_zh": [
        "SFX/Ambience/Music 业务层 -> sfxBus|ambienceBus|musicBus -> masterBus -> DynamicsCompressor -> destination",
        "FlightAudio -> 独立 ctx：drone + 三个短音效 API -> master(1.0) -> destination（无压缩器、无 limiter）",
        "hatch 开卡 (playDrone/playSupernovaChime)、ScannerAudio sonar、reveal arpeggio、"
        "地表环境音 (SpaceAmbience) 全部显式接 sfxBus/ambienceBus，因此都经过压缩器",
        "只有 FlightAudio 的短音效绕过压缩器；实测 20 个 gate chime 叠加即可把该路峰值推到 1.358 > 1.0（会在 --check 的 burst 诊断段复测）",
    ],
    "compressor": {
        "present": True,
        "type": "DynamicsCompressorNode",
        "placement_zh": "仅主总线：masterBus -> compressor -> destination；FlightAudio 独立 ctx 没有",
        "threshold_db": -15,
        "knee_db": 20,
        "ratio": 3,
        "source": "starfield.html:11053-11058",
        "fallback_source": "starfield.html:21542（仅在 window.StarfieldAudio 缺失时才会走到）",
    },
    "silence_hooks": {
        "present": True,
        "mechanisms_zh": [
            "document.visibilitychange -> sound.suspend() -> 共享 AudioContext.suspend()（starfield.html:22722 / Soundscape.suspend 在 21782）",
            "document.visibilitychange -> StarfieldFlightAudio.setLifecyclePaused(document.hidden) -> 自己 ctx.suspend()（starfield.html:35200-35202 / 35095-35101）",
            "window.onStarfieldAppLifecycle('pause'|'background') -> StarfieldAudio.getContext().suspend()，b204 包装再转发给 FlightAudio（starfield.html:34489-34500 / 35395-35398）",
            "FlightAudio.isSoundEnabled() 额外判空抬 visibilityState、船体动力锁定、按钮 aria-pressed（35045-35050）",
        ],
        "note_zh": "本工具用覆写 Document.prototype.hidden/visibilityState + 派发 visibilitychange 来触发产品真实的静音钩子（不改监听器），不伪造 ctx.suspend。",
    },
}

PROBE_JS = r"""
(function () {
  'use strict';
  if (window.__SFAudioDsp) return;
  var AB = window.BaseAudioContext || (window.AudioContext && window.AudioContext.prototype);
  if (!AB || !AB.prototype || !window.AudioNode) return;
  var BP = AB.prototype;
  var AN = window.AudioNode.prototype;
  var orig = {
    createGain: BP.createGain,
    createOscillator: BP.createOscillator,
    createBufferSource: BP.createBufferSource,
    createBiquadFilter: BP.createBiquadFilter,
    createDelay: BP.createDelay,
    createDynamicsCompressor: BP.createDynamicsCompressor,
    createAnalyser: BP.createAnalyser,
    createChannelSplitter: BP.createChannelSplitter,
    createChannelMerger: BP.createChannelMerger,
    createMediaElementSource: BP.createMediaElementSource,
    createStereoPanner: BP.createStereoPanner,
    createConstantSource: BP.createConstantSource,
    createWaveShaper: BP.createWaveShaper,
    connect: AN.connect,
    disconnect: AN.disconnect,
    resume: BP.resume,
    suspend: BP.suspend
  };

  var P = {
    version: 1,
    created: 0,
    disconnected: 0,
    nodes: [],
    taps: [],
    ctxs: [],
    byKind: {},
    peak: 0,
    peakInfo: null,
    peakW: 0,
    worklets: {},
    ticks: [],
    tickLimit: 3000,
    recording: true,
    tickGapMax: 0,
    lastTickT: 0,
    errors: [],
    comps: [],
    comp: null,
    preComp: null,
    peakEvents: [],
    driveLog: [],
    resumeEvents: [],
    resumeCalls: [],
    hiddenOverridden: false,
    _rafSuspended: false
  };
  window.__SFAudioDsp = P;

  function pushErr(s) {
    if (P.errors.length < 30) P.errors.push(String(s).slice(0, 160));
  }

  function ctxId(ctx) {
    if (!ctx.__sfDspId) {
      ctx.__sfDspId = P.ctxs.length + 1;
      P.ctxs.push(ctx);
    }
    return ctx.__sfDspId;
  }

  function register(kind, node, ctx) {
    try {
      P.created += 1;
      P.byKind[kind] = (P.byKind[kind] || 0) + 1;
      var rec = { id: P.created, kind: kind, edges: 0, dead: false, started: false, stopped: false };
      P.nodes.push(rec);
      node.__sfDspRec = rec;
      ctxId(ctx);
      var isSource = (kind === 'oscillator' || kind === 'bufferSource' || kind === 'constantSource');
      if (isSource && typeof node.start === 'function') {
        var os = node.start.bind(node);
        node.start = function () { rec.started = true; return os.apply(node, arguments); };
      }
      if (isSource && typeof node.stop === 'function') {
        var ot = node.stop.bind(node);
        node.stop = function () { rec.stopped = true; return ot.apply(node, arguments); };
      }
      if (typeof node.disconnect === 'function') {
        var od = node.disconnect;
        node.disconnect = function () { rec.dead = true; P.disconnected += 1; return od.apply(node, arguments); };
      }
      return node;
    } catch (e) { pushErr('register:' + e); return node; }
  }

  function ensureModule(ctx) {
    var id = ctxId(ctx);
    var st = P.worklets[id];
    if (st) return st;
    st = { state: 'loading' };
    P.worklets[id] = st;
    try {
      var code = [
        'class SFProbe extends AudioWorkletProcessor {',
        '  constructor(){ super(); this.mx=0; this.sum=0; this.n=0; this.b=0; }',
        '  process(inputs){',
        '    var ch = inputs[0] && inputs[0][0];',
        '    if (ch) { for (var i=0;i<ch.length;i++){ var v=ch[i]; var a=v<0?-v:v; if(a>this.mx)this.mx=a; this.sum+=v*v; this.n++; } }',
        '    this.b++;',
        '    if (this.b >= 20) { this.port.postMessage({mx:this.mx, sum:this.sum, n:this.n}); this.mx=0; this.sum=0; this.n=0; this.b=0; }',
        '    return true;',
        '  }',
        '}',
        'registerProcessor("sf-dsp-probe", SFProbe);'
      ].join('\n');
      var url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
      ctx.audioWorklet.addModule(url).then(function () {
        st.state = 'ready';
        for (var i = 0; i < P.taps.length; i++) {
          if (P.taps[i].ctx === ctx) makeWorklet(P.taps[i]);
        }
      }, function (e) {
        st.state = 'reject:' + e;
        pushErr('worklet-reject:' + e);
      });
    } catch (e) {
      st.state = 'error:' + e;
      pushErr('worklet:' + e);
    }
    return st;
  }

  function makeWorklet(tap) {
    if (tap.workletNode) return;
    var st = P.worklets[ctxId(tap.ctx)];
    if (!st || st.state !== 'ready') return;
    try {
      var wn = new AudioWorkletNode(tap.ctx, 'sf-dsp-probe', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1]
      });
      var zero = orig.createGain.call(tap.ctx);
      zero.gain.value = 0;
      orig.connect.call(wn, zero);
      orig.connect.call(zero, tap.ctx.destination);
      wn.port.onmessage = function (ev) {
        var d = ev.data || {};
        if (d.mx > tap.workletPeak) {
          tap.workletPeak = d.mx;
          tap.workletPeakCtxTime = tap.ctx.currentTime;
          if (d.mx > P.peakW) {
            P.peakW = d.mx;
            P.peakWInfo = { tap: tap.i, kind: tap.kind, ctxTime: tap.ctx.currentTime };
          }
          P.peakEvents.push({ t: performance.now(), tap: tap.i, kind: tap.kind, ctxTime: tap.ctx.currentTime, mx: d.mx });
          if (P.peakEvents.length > 80) P.peakEvents.shift();
        }
      };
      orig.connect.call(tap.node, wn);
      tap.workletNode = wn;
    } catch (e) { pushErr('worklet-node:' + e); }
  }

  AN.connect = function (dst) {
    var rec = this.__sfDspRec;
    if (rec) rec.edges += 1;
    var res = orig.connect.apply(this, arguments);
    try {
      var dn = dst && dst.constructor ? dst.constructor.name : '';
      if (dn === 'AudioDestinationNode') {
        var an = orig.createAnalyser.call(this.context);
        an.fftSize = 2048;
        orig.connect.call(this, an);
        var tap = {
          i: P.taps.length, an: an, node: this, ctx: this.context, buf: new Float32Array(2048),
          max: 0, maxAt: 0, lastRms: 0, lastPeak: 0, kind: rec ? rec.kind : 'unregistered',
          workletNode: null, workletPeak: 0, workletPeakCtxTime: 0
        };
        P.taps.push(tap);
        ensureModule(this.context);
      }
    } catch (e) { pushErr('tap:' + e); }
    return res;
  };

  P.tapPreCompressor = function () {
    if (P.preComp) return true;
    try {
      var SA = window.StarfieldAudio;
      if (!SA || !SA.masterBus || !SA.ctx) return false;
      var an = orig.createAnalyser.call(SA.ctx);
      an.fftSize = 2048;
      orig.connect.call(SA.masterBus, an);
      P.preComp = { an: an, buf: new Float32Array(2048), max: 0, ctx: SA.ctx, rms: 0 };
      return true;
    } catch (e) { pushErr('pre-comp:' + e); return false; }
  };

  P.resetPeak = function () {
    P.peak = 0;
    P.peakInfo = null;
    P.peakW = 0;
    for (var i = 0; i < P.taps.length; i++) {
      P.taps[i].max = 0;
      P.taps[i].maxAt = 0;
      P.taps[i].workletPeak = 0;
    }
    if (P.preComp) { P.preComp.max = 0; P.preComp.rms = 0; }
    P.tickGapMax = 0;
    P.lastTickT = 0;
    return true;
  };

  P.tick = function () {
    var t = performance.now();
    if (P.lastTickT > 0) { var gap = t - P.lastTickT; if (gap > P.tickGapMax) P.tickGapMax = gap; }
    P.lastTickT = t;
    var row = [];
    for (var i = 0; i < P.taps.length; i++) {
      var tap = P.taps[i];
      var state = tap.ctx.state;
      var rms = tap.lastRms, pk = tap.lastPeak;
      if (state === 'running') {
        try {
          tap.an.getFloatTimeDomainData(tap.buf);
          var n = tap.buf.length, mx = 0, s = 0;
          for (var j = 0; j < n; j++) {
            var v = tap.buf[j];
            var a = v < 0 ? -v : v;
            if (a > mx) mx = a;
            s += v * v;
          }
          rms = Math.sqrt(s / n);
          pk = mx;
          if (!isFinite(rms)) rms = 0;
          if (!isFinite(pk)) pk = 0;
          tap.lastRms = rms; tap.lastPeak = pk;
          if (pk > tap.max) { tap.max = pk; tap.maxAt = tap.ctx.currentTime; }
          if (pk > P.peak) {
            P.peak = pk;
            P.peakInfo = { tap: i, kind: tap.kind, ctxState: state, ctxTime: tap.ctx.currentTime };
          }
        } catch (e) { pushErr('tick:' + e); }
      }
      row.push([state, rms, tap.ctx.currentTime, pk]);
    }
    if (P.preComp && P.preComp.ctx.state === 'running') {
      try {
        P.preComp.an.getFloatTimeDomainData(P.preComp.buf);
        var pmx = 0, ps = 0, pn = P.preComp.buf.length;
        for (var q = 0; q < pn; q++) {
          var pv = P.preComp.buf[q];
          var pa = pv < 0 ? -pv : pv;
          if (pa > pmx) pmx = pa;
          ps += pv * pv;
        }
        if (!isFinite(pmx)) pmx = 0;
        P.preComp.rms = Math.sqrt(ps / pn);
        if (pmx > P.preComp.max) P.preComp.max = pmx;
      } catch (e) { pushErr('pre-comp-tick:' + e); }
    }
    if (P.recording) {
      P.ticks.push({ t: t, taps: row });
      if (P.ticks.length > P.tickLimit) P.ticks.shift();
    }
    return true;
  };
  setInterval(P.tick, 20);

  P.getPeak = function () {
    var w = 0, winfo = null, i, t;
    for (i = 0; i < P.taps.length; i++) {
      t = P.taps[i];
      if ((t.workletPeak || 0) > w) { w = t.workletPeak; winfo = { tap: i, kind: t.kind, ctxTime: t.workletPeakCtxTime }; }
    }
    return {
      analyser_peak: P.peak,
      worklet_peak: w,
      peak: Math.max(P.peak, w),
      peak_info: P.peakInfo,
      worklet_peak_info: winfo,
      pre_compressor_peak: P.preComp ? P.preComp.max : null,
      tick_gap_max_ms: Math.round(P.tickGapMax * 10) / 10,
      taps: P.taps.map(function (tap) {
        return {
          i: tap.i, kind: tap.kind, state: tap.ctx.state,
          analyser_max: tap.max, worklet_peak: tap.workletPeak || 0,
          ctxTime: tap.ctx.currentTime, sample_rate: tap.ctx.sampleRate
        };
      }),
      worklets: (function () {
        var out = [];
        for (var kk in P.worklets) {
          if (!P.worklets.hasOwnProperty(kk)) continue;
          out.push({ ctx_id: Number(kk), state: P.worklets[kk].state });
        }
        return out;
      })()
    };
  };

  P.snapshot = function () {
    return {
      t: performance.now(),
      peak: P.peak,
      peakW: P.peakW,
      taps: P.taps.map(function (tap, i) {
        return {
          i: i, kind: tap.kind, state: tap.ctx.state,
          ctxTime: tap.ctx.currentTime,
          ctx_sr: tap.ctx.sampleRate,
          rms: tap.lastRms, peak: tap.lastPeak, tap_max: tap.max
        };
      }),
      contexts: P.ctxs.map(function (c, i) {
        return { id: i + 1, state: c.state, currentTime: c.currentTime, sampleRate: c.sampleRate };
      })
    };
  };

  P.nodeStats = function () {
    var attached = 0, sounding = 0, dead = 0;
    for (var i = 0; i < P.nodes.length; i++) {
      var r = P.nodes[i];
      if (r.dead) { dead += 1; continue; }
      if (r.edges > 0) attached += 1;
      if (r.started && !r.stopped) sounding += 1;
    }
    return {
      created: P.created,
      disconnect_calls: P.disconnected,
      dead: dead,
      attached: attached,
      sounding: sounding,
      by_kind: P.byKind
    };
  };

  P.auditSilence = function (tEvent, winMs) {
    var winEnd = tEvent + winMs;
    var n = P.taps.length;
    var audible = [], i, j, k;
    for (i = 0; i < n; i++) audible.push(false);
    var preFrom = tEvent - 2000;
    for (k = 0; k < P.ticks.length; k++) {
      var row0 = P.ticks[k];
      if (row0.t < preFrom || row0.t > tEvent) continue;
      for (j = 0; j < row0.taps.length; j++) if (row0.taps[j][1] >= 0.001) audible[j] = true;
    }
    var audibleIdx = [];
    for (i = 0; i < n; i++) if (audible[i]) audibleIdx.push(i);
    var suspendLatency = null, lateRowMax = 0, lateAudibleRunning = 0, lateT = null, ticksInWin = 0;
    for (k = 0; k < P.ticks.length; k++) {
      var row = P.ticks[k];
      if (row.t < tEvent || row.t > winEnd) continue;
      ticksInWin += 1;
      var anyAudibleRunning = false;
      for (j = 0; j < row.taps.length; j++) {
        if (row.taps[j][0] === 'running' && audibleIdx.indexOf(j) >= 0) { anyAudibleRunning = true; break; }
      }
      if (!anyAudibleRunning && suspendLatency === null && row.t >= tEvent) suspendLatency = row.t - tEvent;
      if (row.t >= winEnd - 50) {
        lateT = row.t;
        lateRowMax = 0;
        lateAudibleRunning = 0;
        for (j = 0; j < row.taps.length; j++) {
          if (row.taps[j][0] !== 'running') continue;
          if (row.taps[j][1] > lateRowMax) lateRowMax = row.taps[j][1];
          if (audibleIdx.indexOf(j) >= 0) lateAudibleRunning += 1;
        }
      }
    }
    var pre = null;
    for (k = P.ticks.length - 1; k >= 0; k--) { if (P.ticks[k].t < tEvent) { pre = P.ticks[k]; break; } }
    var preRms = 0;
    if (pre) for (j = 0; j < pre.taps.length; j++) if (pre.taps[j][1] > preRms) preRms = pre.taps[j][1];
    return {
      audible_taps: audibleIdx,
      pre_rms: preRms,
      suspend_latency_ms: suspendLatency,
      ticks_in_window: ticksInWin,
      late_sample_ms: lateT === null ? null : (lateT - tEvent),
      rms_at_window_end: lateRowMax,
      audible_running_at_window_end: lateAudibleRunning
    };
  };

  P.clockSnapshot = function () {
    return {
      t: performance.now(),
      taps: P.taps.map(function (tap) { return { state: tap.ctx.state, ctxTime: tap.ctx.currentTime }; })
    };
  };

  P.hide = function (stopRAF) {
    if (stopRAF) P.suspendAnimation();
    if (!P.hiddenOverridden) {
      P.origHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      P.origVis = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
      P.hiddenOverridden = true;
    }
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: function () { return true; } });
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: function () { return 'hidden'; } });
    document.dispatchEvent(new Event('visibilitychange'));
    return performance.now();
  };

  P.show = function () {
    try {
      if (P.origHidden) Object.defineProperty(Document.prototype, 'hidden', P.origHidden);
      else delete Document.prototype.hidden;
      if (P.origVis) Object.defineProperty(Document.prototype, 'visibilityState', P.origVis);
      else delete Document.prototype.visibilityState;
    } catch (e) { pushErr('show:' + e); }
    P.hiddenOverridden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    var raf = P.resumeAnimation();
    return { hidden: document.hidden, visibilityState: document.visibilityState, raf_restored: raf };
  };

  P.drive = function (opts) {
    var dur = opts.duration_ms || 30000;
    var stats = {
      ticks: 0, gear_switches: 0, chime_calls: 0, sling_calls: 0, sonar_calls: 0,
      scan_calls: 0, hatch_opens: 0, hatch_ok: 0, hatch_fail: 0,
      hole_jumps: 0, hole_min_dist: null, seek_calls: 0, errors: []
    };
    P.driveStats = stats;
    P.driveDone = false;
    P.resetPeak();
    var t0 = performance.now();
    var gearIdx = 0;
    var hatchEvery = Math.max(600, dur / 5);
    // 时间游标而不是 tick 取模：主线程被开卡仪式阻塞时（实测 6s 只跑了约 40 个 100ms tick）
    // 事件流依旧按真实毫秒投放，不会漏掉整类事件。
    var cursor = { gear: 2000, chime: 600, sling: 900, sonar: 1500, scan: 3000, hole: 6000, hatch: hatchEvery };
    var fired = { gear: 0, chime: 0, sling: 0, sonar: 0, scan: 0, hole: 0, hatch: 0 };
    var dlog = [];
    P.driveLog = dlog;
    var logEv = function (el, ev, arg) {
      dlog.push({ el: Math.round(el), ev: ev, arg: arg });
      if (dlog.length > 400) dlog.shift();
    };
    try {
      if (window.StarfieldHatch && StarfieldHatch.setUnopenedCores) {
        var cur = StarfieldHatch.getUnopenedCores ? StarfieldHatch.getUnopenedCores() : 0;
        StarfieldHatch.setUnopenedCores(Math.max(20, cur));
      }
    } catch (e) { stats.errors.push('hatch-pre:' + String(e).slice(0, 80)); }

    var id = setInterval(function () {
      var el = performance.now() - t0;
      if (el > dur + 300) { clearInterval(id); P.driveDone = true; return; }
      stats.ticks += 1;
      try {
        if (el >= cursor.gear) {
          cursor.gear += 2000;
          fired.gear += 1;
          if (window.WarpDrive) {
            WarpDrive.gearIndex = fired.gear % 3;
            if (WarpDrive.updateUI) WarpDrive.updateUI();
          }
          if (fired.gear % 4 === 0 && window.Starfield && window.Starfield.setWarpGear) {
            window.Starfield.setWarpGear(fired.gear % 3);
          }
          stats.gear_switches += 1;
          logEv(el, 'gear', window.WarpDrive ? WarpDrive.gearIndex : -1);
        }
        // 主线程被开卡仪式阻塞时（实测单次阻塞 4.1s），按毫秒游标补投最多 2 次/节拍，
        // 否则 30s 高强度事件流的实际密度会因卡顿被静默稀释。
        var guard = 0;
        while (el >= cursor.chime && guard < 2) {
          guard += 1;
          cursor.chime += 600;
          fired.chime += 1;
          if (window.StarfieldFlightAudio && StarfieldFlightAudio.playGateChime) {
            StarfieldFlightAudio.playGateChime(1 + (fired.chime % 3));
            stats.chime_calls += 1;
            logEv(el, 'chime', fired.chime % 3);
          }
        }
        guard = 0;
        while (el >= cursor.sling && guard < 2) {
          guard += 1;
          cursor.sling += 900;
          fired.sling += 1;
          if (window.StarfieldFlightAudio && StarfieldFlightAudio.playSlingshotBoom) {
            StarfieldFlightAudio.playSlingshotBoom();
            stats.sling_calls += 1;
            logEv(el, 'sling', 0);
          }
        }
        guard = 0;
        while (el >= cursor.sonar && guard < 2) {
          guard += 1;
          cursor.sonar += 1500;
          fired.sonar += 1;
          if (window.StarfieldFlightAudio && StarfieldFlightAudio.playSonarPing) {
            StarfieldFlightAudio.playSonarPing();
            stats.sonar_calls += 1;
            logEv(el, 'sonar', 0);
          }
        }
        guard = 0;
        while (el >= cursor.scan && guard < 2) {
          guard += 1;
          cursor.scan += 3000;
          fired.scan += 1;
          if (window.StarfieldSonar && window.StarfieldSonar.triggerScan) {
            window.StarfieldSonar.triggerScan();
            stats.scan_calls += 1;
            logEv(el, 'scan', 0);
          }
        }
        if (el >= cursor.hole) {
          cursor.hole += Math.max(3000, dur / 5);
          fired.hole += 1;
          if (window.Starfield && window.Starfield.getActiveMasses) {
            try {
              var ms = window.Starfield.getActiveMasses() || [];
              var travel = window.Starfield.getTravel ? window.Starfield.getTravel() : 0;
              var best = null, bd = 1e15;
              for (var k = 0; k < ms.length; k++) {
                if (ms[k].kind !== 4) continue;
                var d = ms[k].z - travel;
                if (d > -2000 && d < bd) { bd = d; best = ms[k]; }
              }
              if (best && window.Starfield.setTravel) window.Starfield.setTravel(best.z - 4200);
              if (window.Starfield.seek) { window.Starfield.seek(0.4); stats.seek_calls += 1; }
              var hd = window.Starfield.holeDir ? window.Starfield.holeDir() : null;
              if (hd && typeof hd.dist === 'number') {
                stats.hole_jumps += 1;
                logEv(el, 'hole', Math.round(hd.dist));
                if (stats.hole_min_dist === null || hd.dist < stats.hole_min_dist) stats.hole_min_dist = hd.dist;
              }
            } catch (e2) { stats.errors.push('hole:' + String(e2).slice(0, 60)); }
          }
        }
        if (el >= cursor.hatch && fired.hatch < 5) {
          cursor.hatch += hatchEvery;
          fired.hatch += 1;
          if (window.StarfieldHatch && StarfieldHatch.openNextCore) {
            var hT0 = performance.now();
            var item = StarfieldHatch.openNextCore();
            var hCost = Math.round(performance.now() - hT0);
            stats.hatch_opens += 1;
            if (!stats.hatch_cost_ms) stats.hatch_cost_ms = [];
            stats.hatch_cost_ms.push(hCost);
            logEv(el, 'hatch', fired.hatch + ':' + hCost + 'ms');
            if (item) stats.hatch_ok += 1; else stats.hatch_fail += 1;
          }
        }
      } catch (e) {
        if (stats.errors.length < 12) stats.errors.push(String(e).slice(0, 100));
      }
    }, 100);
    return true;
  };

  P.burst = function (n, gapMs) {
    P.burstDone = false;
    P.burstStats = { fired: 0, ok: 0, errors: 0 };
    P.resetPeak();
    var i = 0;
    var id = setInterval(function () {
      if (i >= n) { clearInterval(id); P.burstDone = true; return; }
      i += 1;
      P.burstStats.fired = i;
      try {
        if (window.StarfieldFlightAudio && StarfieldFlightAudio.playGateChime) {
          StarfieldFlightAudio.playGateChime(1 + (i % 3));
          P.burstStats.ok += 1;
        }
      } catch (e) { P.burstStats.errors += 1; }
    }, gapMs);
    return true;
  };

  P.burstConcurrent = function (n) {
    P.resetPeak();
    var stats = { fired: 0, errors: 0 };
    try {
      for (var i = 0; i < n; i++) {
        if (window.StarfieldFlightAudio && StarfieldFlightAudio.playGateChime) {
          StarfieldFlightAudio.playGateChime(1 + (i % 3));
          stats.fired += 1;
        }
      }
    } catch (e) { stats.errors += 1; }
    P.concurrentStats = stats;
    return stats;
  };

  P.health = function () {
    var worklets = [];
    for (var k in P.worklets) {
      if (!P.worklets.hasOwnProperty(k)) continue;
      worklets.push({ id: Number(k), state: P.worklets[k].state });
    }
    return {
      installed: true,
      taps: P.taps.length,
      contexts: P.ctxs.length,
      worklets: worklets,
      errors: P.errors.slice(0, 10)
    };
  };

  P.livePipeline = function () {
    var info = { starfield_audio: null, flight_audio: null, soundscape: null, sound_toggle: null };
    try {
      var SA = window.StarfieldAudio;
      if (SA && SA.ctx) {
        info.starfield_audio = {
          state: SA.ctx.state,
          sample_rate: SA.ctx.sampleRate,
          base_latency_s: SA.ctx.baseLatency,
          master_gain: SA.masterBus ? SA.masterBus.gain.value : null,
          music_gain: SA.musicBus ? SA.musicBus.gain.value : null,
          sfx_gain: SA.sfxBus ? SA.sfxBus.gain.value : null,
          ambience_gain: SA.ambienceBus ? SA.ambienceBus.gain.value : null
        };
      }
    } catch (e) {}
    try {
      var FA = window.StarfieldFlightAudio;
      if (FA) {
        info.flight_audio = {
          has_ctx: !!FA.ctx,
          state: FA.ctx ? FA.ctx.state : null,
          sample_rate: FA.ctx ? FA.ctx.sampleRate : null,
          master_gain: FA.master ? FA.master.gain.value : null,
          drone_gain: FA.droneGain ? FA.droneGain.gain.value : null,
          muted: FA.muted, paused: FA.paused,
          sound_enabled: FA.isSoundEnabled ? FA.isSoundEnabled() : null,
          apis: ['update', 'ensureCtx', 'setLifecyclePaused', 'playGateChime', 'playSlingshotBoom', 'playSonarPing']
        };
      }
    } catch (e) {}
    try {
      var S = window.sound;
      if (S) {
        info.soundscape = {
          ready: !!S.ready, enabled: !!S.enabled, index: S.index,
          has_tracks: S.media ? S.media.length : 0,
          track_playing: (S.media && S.media[S.index]) ? !S.media[S.index].paused : null,
          ctx_state: S.ac ? S.ac.state : null
        };
      }
    } catch (e) {}
    try {
      var btn = document.getElementById('sound-toggle');
      info.sound_toggle = btn ? btn.getAttribute('aria-pressed') : null;
    } catch (e) {}
    try {
      var comp = P.comp;
      if (comp) {
        info.compressor = {
          present: true,
          type: 'DynamicsCompressorNode',
          threshold_db: comp.threshold.value,
          knee_db: comp.knee.value,
          ratio: comp.ratio.value,
          attack_s: comp.attack.value,
          release_s: comp.release.value,
          reduction_db: (typeof comp.reduction === 'number') ? comp.reduction : null,
          instances: P.comps.length,
          placement_zh: 'masterBus -> compressor -> destination（只覆盖主总线；FlightAudio 独立上下文没有）'
        };
      } else {
        info.compressor = { present: false };
      }
    } catch (e) { info.compressor = { present: null, err: String(e) }; }
    return info;
  };

  P.counts = function () { return { nodes: P.nodes.length, taps: P.taps.length, contexts: P.ctxs.length }; };

  /* 追踪所有 AudioContext.resume() 调用（含调用栈），用于解释“隐藏后又被拉起”的路径。 */
  if (typeof orig.resume === 'function') {
    BP.resume = function () {
      try {
        P.resumeCalls.push({
          t: performance.now(),
          ctxId: ctxId(this),
          stack: (function () {
            try { return String(new Error().stack).split('
').slice(1, 4).join(' | ').slice(0, 320); }
            catch (e) { return ''; }
          })()
        });
        if (P.resumeCalls.length > 60) P.resumeCalls.shift();
      } catch (e) { pushErr('resume-hook:' + e); }
      return orig.resume.apply(this, arguments);
    };
  }

  P.suspendAnimation = function () {
    if (P._rafSuspended) return true;
    P._rafSuspended = true;
    P._origRAF = window.requestAnimationFrame;
    P._origCAF = window.cancelAnimationFrame;
    window.requestAnimationFrame = function () { return 0; };
    window.cancelAnimationFrame = function () {};
    return true;
  };

  P.resumeAnimation = function () {
    if (!P._rafSuspended) return false;
    P._rafSuspended = false;
    if (P._origRAF) window.requestAnimationFrame = P._origRAF;
    if (P._origCAF) window.cancelAnimationFrame = P._origCAF;
    return true;
  };

  P.resumeCallsInWindow = function (t0, t1) {
    var out = [];
    for (var i = 0; i < P.resumeCalls.length; i++) {
      var c = P.resumeCalls[i];
      if (c.t >= t0 && c.t <= t1) out.push(c);
    }
    return out;
  };

  P.installResumeTap = function () {
    if (P._resumeTap) return true;
    P._resumeTap = true;
    try {
      var S = window.sound;
      if (S && typeof S.resume === 'function' && !S.__sfDspResumeTap) {
        S.__sfDspResumeTap = true;
        var orig = S.resume;
        S.resume = function () {
          P.resumeEvents.push({ t: performance.now(), who: 'sound.resume' });
          return orig.apply(this, arguments);
        };
      }
    } catch (e) { pushErr('resume-tap:' + e); }
    try {
      var SA = window.StarfieldAudio;
      if (SA && typeof SA.resume === 'function' && !SA.__sfDspResumeTap) {
        SA.__sfDspResumeTap = true;
        var o2 = SA.resume;
        SA.resume = function () {
          P.resumeEvents.push({ t: performance.now(), who: 'StarfieldAudio.resume' });
          return o2.apply(this, arguments);
        };
      }
    } catch (e) { pushErr('resume-tap2:' + e); }
    return true;
  };

  P.forceResume = function () {
    var out = { starfield_audio: null, flight_audio: null };
    try {
      var SA = window.StarfieldAudio;
      if (SA && SA.getContext) {
        var c = SA.getContext();
        if (c && c.state === 'suspended') {
          var p = c.resume();
          if (p && p.then) p.then(function () {}, function () {});
          out.starfield_audio = 'resume-called';
        } else { out.starfield_audio = c ? c.state : 'none'; }
      }
    } catch (e) { out.starfield_audio = 'err:' + e; }
    try {
      var FA = window.StarfieldFlightAudio;
      if (FA && FA.ctx && FA.ctx.state === 'suspended') {
        var p2 = FA.ctx.resume();
        if (p2 && p2.then) p2.then(function () {}, function () {});
        out.flight_audio = 'resume-called';
      } else { out.flight_audio = FA && FA.ctx ? FA.ctx.state : 'none'; }
    } catch (e) { out.flight_audio = 'err:' + e; }
    return out;
  };

  P.tapStates = function () {
    return P.taps.map(function (tap) {
      return { i: tap.i, kind: tap.kind, state: tap.ctx.state, ctxTime: tap.ctx.currentTime, rms: tap.lastRms, peak: tap.lastPeak };
    });
  };

  P.resumeDiag = function () { return { events: P.resumeEvents.slice(-12), peaks: P.peakEvents.slice(-20) }; };

  /* --- 工厂方法计数：所有 create* 都被登记，nodeStats 才是真口径 --- */
  function wrapFactory(name, kind) {
    var fn = orig[name];
    if (typeof fn !== 'function') return;
    BP[name] = function () {
      var node = register(kind, fn.apply(this, arguments), this);
      if (kind === 'compressor') { P.comps.push(node); P.comp = node; }
      return node;
    };
  }
  wrapFactory('createGain', 'gain');
  wrapFactory('createOscillator', 'oscillator');
  wrapFactory('createBufferSource', 'bufferSource');
  wrapFactory('createBiquadFilter', 'biquadFilter');
  wrapFactory('createDelay', 'delay');
  wrapFactory('createDynamicsCompressor', 'compressor');
  wrapFactory('createChannelSplitter', 'channelSplitter');
  wrapFactory('createChannelMerger', 'channelMerger');
  wrapFactory('createMediaElementSource', 'mediaElementSource');
  wrapFactory('createStereoPanner', 'stereoPanner');
  wrapFactory('createConstantSource', 'constantSource');
  wrapFactory('createWaveShaper', 'waveShaper');
  wrapFactory('createScriptProcessor', 'scriptProcessor');
})();
"""

FAULT_JS = {
    "clip": """() => {
      try {
        const ctx = window.StarfieldAudio.getContext();
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = 440;
        const g = ctx.createGain();
        g.gain.value = 1.4;
        o.connect(g);
        g.connect(ctx.destination);
        o.start();
        window.__SFClipFault = { osc: o, gain: g };
        return { ok: true, gain: 1.4 };
      } catch (e) { return { ok: false, err: String(e) }; }
    }""",
    "no_mute": """() => {
      const out = {};
      try {
        if (window.sound) { window.sound.suspend = function () {}; out.sound_suspend = 'inert'; }
      } catch (e) { out.sound_err = String(e); }
      try {
        const fa = window.StarfieldFlightAudio;
        if (fa) {
          fa.setLifecyclePaused = function () { this.paused = false; };
          fa.isSoundEnabled = function () { return true; };
          out.flight_audio = 'inert';
        }
      } catch (e) { out.flight_err = String(e); }
      return out;
    }""",
    "node_leak": """() => {
      try {
        const ctx = window.StarfieldAudio.getContext();
        const bus = window.StarfieldAudio.masterBus;
        let created = 0;
        for (let i = 0; i < 100; i++) {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          g.gain.value = 0.0001;
          o.frequency.value = 100 + i;
          o.connect(g);
          g.connect(bus);
          o.start();
          o.stop(ctx.currentTime + 0.05);
          created += 2;
        }
        window.__SFLeakFault = created;
        return { ok: true, created: created };
      } catch (e) { return { ok: false, err: String(e) }; }
    }""",
}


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
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        return "http://127.0.0.1:%d/%s" % (self.port, quote(self.name))

    def stop(self):
        if self.httpd is not None:
            try:
                self.httpd.shutdown()
                self.httpd.server_close()
            except Exception:
                pass
            self.httpd = None


def launch_browser(pw, headed=False):
    kw = dict(headless=not headed, args=CHROME_ARGS, timeout=120000)
    try:
        return pw.chromium.launch(channel="chrome", **kw)
    except Exception as exc:
        sys.stderr.write("chrome channel launch failed (%s); falling back to bundled chromium\n" % exc)
    return pw.chromium.launch(**kw)


class AudioDspRun:
    """单次页面会话的整套验收（boot -> 事件流 -> 静音 -> 泄漏）。"""

    def __init__(self, opts, label="check", faults=()):
        self.opts = opts
        self.label = label
        self.faults = list(faults)
        self.verbose = getattr(opts, "verbose", False)
        self.page = None
        self.browser = None
        self.url = None
        self.console_errors = []
        self.page_errors = []
        self.measure = {}
        self.checks = {}
        self.env = {}
        self.injected = {}

    # -- utils ------------------------------------------------------------
    def _log(self, msg):
        print("[%s] %s" % (self.label, msg), flush=True)

    def _vlog(self, msg):
        if self.verbose:
            print("[%s] %s" % (self.label, msg), flush=True)

    def _ev(self, expr, arg=None):
        if arg is None:
            return self.page.evaluate(expr)
        return self.page.evaluate(expr, arg)

    def _on_console(self, msg):
        if msg.type == "error" and len(self.console_errors) < 20:
            self.console_errors.append(msg.text[:200])

    def _on_pageerror(self, exc):
        if len(self.page_errors) < 10:
            self.page_errors.append(str(exc)[:200])

    # -- run ---------------------------------------------------------------
    def run(self, pw):
        target = self.opts.target
        server = StaticServer(target)
        self.url = server.start()
        try:
            self._log("goto %s" % self.url)
            self.browser = launch_browser(pw, headed=self.opts.headed)
            self.page = self.browser.new_page(viewport={"width": 1280, "height": 800})
            self.page.set_default_timeout(90000)
            self.page.add_init_script(PROBE_JS)
            self.page.on("console", self._on_console)
            self.page.on("pageerror", self._on_pageerror)
            self.page.goto(self.url, wait_until="load", timeout=180000)
            self._boot()
            if self.faults:
                self._inject_faults()
            self._stream_phase()
            # 顺序有意如此：静音段会模拟“真实后台标签页（rAF 停止）”，一旦执行就不再恢复了，
            # 所以放在泄漏段之后、整套会话的最后。
            self._leak_phase()
            self._silence_phase()
            self.env["live_pipeline_end"] = self._ev("() => __SFAudioDsp.livePipeline()")
            self._compose_checks()
            return self._result()
        finally:
            server.stop()
            if self.browser is not None:
                try:
                    self.browser.close()
                except Exception:
                    pass

    # -- phases ------------------------------------------------------------
    def _boot(self):
        page = self.page
        page.wait_for_function(
            "() => !!window.__SFAudioDsp && !!document.getElementById('begin')",
            timeout=120000,
        )
        page.wait_for_timeout(1200)
        self._log("page booted, clicking #begin")
        page.click("#begin")
        page.wait_for_function(
            "() => !!(window.StarfieldAudio && window.StarfieldAudio.ctx"
            " && window.Starfield && window.Starfield.getState"
            " && window.Starfield.getState().started)",
            timeout=90000,
        )
        page.wait_for_timeout(1500)
        # 声音必须打开，否则所有 SFX 提前 return，验收会变成假绿。
        try:
            pressed = page.evaluate("() => { var b = document.getElementById('sound-toggle');"
                                    " return b ? b.getAttribute('aria-pressed') : null; }")
            if pressed == "false":
                page.click("#sound-toggle")
                page.wait_for_timeout(400)
            page.evaluate("() => { if (window.sound && window.sound.setEnabled) window.sound.setEnabled(true); }")
        except Exception as exc:
            self._vlog("enable sound failed: %s" % exc)

        try:
            page.wait_for_function("() => !!(window.sound && window.sound.ready)", timeout=20000)
        except Exception:
            self._log("WARN: sound.ready not reached in time")
        page.wait_for_timeout(1500)
        pre_tap = self._ev("() => __SFAudioDsp.tapPreCompressor()")
        self._vlog("probe health: %s" % json.dumps(self._ev("() => __SFAudioDsp.health()"), ensure_ascii=False))
        self._vlog("pre-compressor diagnostic tap: %s" % pre_tap)
        self.env = {
            "url": self.url,
            "target": str(self.opts.target),
            "viewport": [1280, 800],
            "chrome_args": CHROME_ARGS,
            "user_agent": page.evaluate("() => navigator.userAgent"),
            "visibility": page.evaluate("() => ({hidden: document.hidden, state: document.visibilityState})"),
            "probe_health": self._ev("() => __SFAudioDsp.health()"),
            "live_pipeline": self._ev("() => __SFAudioDsp.livePipeline()"),
        }
        self._log("boot ok: ctx=%s tracks=%s sound_enabled=%s worklets=%s taps=%s" % (
            self.env["live_pipeline"].get("starfield_audio", {}).get("state"),
            self.env["live_pipeline"].get("soundscape", {}).get("has_tracks"),
            self.env["live_pipeline"].get("flight_audio", {}).get("sound_enabled"),
            len(self.env["probe_health"].get("worklets", [])),
            self.env["probe_health"].get("taps"),
        ))

    def _inject_faults(self):
        for name in self.faults:
            res = self._ev(FAULT_JS[name])
            self.injected[name] = res
            self._log("fault injected: %s -> %s" % (name, json.dumps(res, ensure_ascii=False)))

    def _stream_phase(self):
        dur = float(self.opts.stream_seconds)
        # 首次 openNextCore 会同步 build() 开卡仪式（DOM + CeremonyParticles + 星球画布），
        # SwiftShader 软光栅下单次可达数秒，会把整个事件流窗口吃掉；先做一次预热开卡，
        # 把首次构造成本移出被测窗口，再在流里用计时口径打 5 次真开卡。
        warm = self.page.evaluate(
            "() => { var H = window.StarfieldHatch; if (!H) return {ok: false};"
            " if (H.setUnopenedCores) H.setUnopenedCores(40);"
            " var t0 = performance.now(); var item = H.openNextCore ? H.openNextCore() : null;"
            " return {ok: !!item, ms: performance.now() - t0, cores: H.getUnopenedCores ? H.getUnopenedCores() : null}; }")
        self.page.wait_for_timeout(900)
        self._log("hatch warm-up: %s" % json.dumps(warm, ensure_ascii=False))
        self._log("event stream %.1fs (gear/chime/sling/sonar/scan/hatch/black-hole)" % dur)
        self.page.evaluate("(ms) => __SFAudioDsp.drive({duration_ms: ms})", int(dur * 1000))
        self.page.wait_for_function("() => !!window.__SFAudioDsp.driveDone", timeout=int(dur * 1000) + 60000)
        self.page.wait_for_timeout(400)
        stats = self._ev("() => __SFAudioDsp.driveStats")
        peak = self._ev("() => __SFAudioDsp.getPeak()")
        drive_log = self._ev("() => __SFAudioDsp.driveLog")
        self.measure["stream"] = {"seconds": dur, "stats": stats, "peak": peak, "drive_log": drive_log}
        self._log("stream done: gear=%s chimes=%s sling=%s sonar=%s scan=%s hatch=%s/%s hole_jumps=%s hole_min_dist=%s peak=%.4f" % (
            stats.get("gear_switches"), stats.get("chime_calls"), stats.get("sling_calls"),
            stats.get("sonar_calls"), stats.get("scan_calls"), stats.get("hatch_ok"), stats.get("hatch_opens"),
            stats.get("hole_jumps"), stats.get("hole_min_dist"), peak.get("peak") or 0.0,
        ))

    def _silence_phase(self):
        win = THRESHOLDS["silence_window_ms"]
        pre = self._ev("() => ({snap: __SFAudioDsp.snapshot(), enabled: (window.StarfieldFlightAudio && window.StarfieldFlightAudio.isSoundEnabled) ? window.StarfieldFlightAudio.isSoundEnabled() : null})")
        pre_taps = pre["snap"]["taps"]
        audible_before = any((t["state"] == "running" and t["rms"] >= THRESHOLDS["silence_rms_max"]) for t in pre_taps)
        self._vlog("pre-silence taps: %s" % json.dumps(pre_taps, ensure_ascii=False))
        self.page.evaluate("() => __SFAudioDsp.installResumeTap()")
        # 合成 visibilitychange 不会让 Chrome 停掉 rAF（真实后台标签页会停），
        # 因此在派发事件前先把 requestAnimationFrame 打桩为空，模拟真实后台的帧循环停止，
        # 否则“隐藏后仍在逐帧执行的模块”会把刚 suspend 的 ctx 又 resume 回去，测到的是测试假象。
        t_event = self.page.evaluate("() => __SFAudioDsp.hide(true)")
        time.sleep(win / 1000.0 + 0.045)
        audit = self.page.evaluate("(t) => __SFAudioDsp.auditSilence(t, %d)" % win, t_event)
        clock1 = self._ev("() => __SFAudioDsp.clockSnapshot()")
        self.page.wait_for_timeout(330)
        clock2 = self._ev("() => __SFAudioDsp.clockSnapshot()")
        after = self._ev("() => __SFAudioDsp.snapshot()")

        audible_idx = set(audit.get("audible_taps") or [])
        frozen = True
        drift = {}
        for i, t in enumerate(clock1["taps"]):
            if i not in audible_idx:
                continue
            if t["state"] == "running":
                frozen = False
                drift[i] = "still_running"
                continue
            d = abs(clock2["taps"][i]["ctxTime"] - t["ctxTime"])
            drift[i] = d
            if d > 1e-4:
                frozen = False
        resume_calls = self._ev("(a) => __SFAudioDsp.resumeCallsInWindow(a[0], a[1])", [t_event, t_event + win])
        resume = self._ev("() => __SFAudioDsp.show()")
        resumed = None
        resume_wait_ms = 0
        resumed_audible = False
        for _ in range(10):
            self.page.wait_for_timeout(400)
            resume_wait_ms += 400
            resumed = self._ev("() => __SFAudioDsp.snapshot()")
            resumed_audible = any(
                t["state"] == "running" and t["rms"] >= THRESHOLDS["silence_rms_max"]
                for t in resumed["taps"]
                if t["i"] in audible_idx
            )
            if resumed_audible:
                break
        forced_resume = None
        if not resumed_audible:
            # 产品自身的 visibilitychange 恢复路径没把上下文拉起来：先如实记录，再显式 resume 一次，
            # 避免后续泄漏段在“静音态”下取证（泄漏节点创建与 ctx.state 无关，但声学证据会失真）。
            forced_resume = self._ev("() => __SFAudioDsp.forceResume()")
            self.page.wait_for_timeout(700)
            resume_wait_ms += 700
            resumed = self._ev("() => __SFAudioDsp.snapshot()")
            resumed_audible = any(
                t["state"] == "running" and t["rms"] >= THRESHOLDS["silence_rms_max"]
                for t in resumed["taps"]
                if t["i"] in audible_idx
            )
        self.measure["silence"] = {
            "audible_before": audible_before,
            "pre_taps": pre_taps,
            "audited": audit,
            "clock_frozen": frozen,
            "clock_drift": drift,
            "ctx_states_at_200ms": [t["state"] for t in clock1["taps"]],
            "rms_at_200ms_audible_taps": [after["taps"][i]["rms"] for i in sorted(audible_idx) if i < len(after["taps"])],
            "restored": resume,
            "resumed_audible": resumed_audible,
            "resume_wait_ms": resume_wait_ms,
            "forced_resume": forced_resume,
            "resumed_ctx_states": [t["state"] for t in (resumed or {}).get("taps", [])],
            "resume_events": (self._ev("() => __SFAudioDsp.resumeDiag()") or {}).get("events"),
            "background_emulation": {
                "note_zh": ("真实后台标签页里 Chrome 会停掉 requestAnimationFrame、但仍保留定时器；"
                            "本工具在派发 visibilitychange 前把 requestAnimationFrame 打桩为空，"
                            "以此模拟真实后台的帧循环停止，再用产品自己的 visibilitychange 钩子测静音。"),
                "raf_suspended": True,
                "hidden_override": "Document.prototype.hidden = true / visibilityState = 'hidden' + 合成 visibilitychange 事件",
            },
            "resume_calls_in_window": resume_calls,
            "flight_sound_enabled_before": pre.get("enabled"),
            "silence_rms_max": THRESHOLDS["silence_rms_max"],
            "window_ms": win,
        }
        self._log("silence: audible_before=%s suspend_latency_ms=%s rms_at_%dms=%.6f audible_running_at_%dms=%s clock_frozen=%s" % (
            audible_before, audit.get("suspend_latency_ms"), win,
            audit.get("rms_at_window_end") or 0.0, win,
            audit.get("audible_running_at_window_end"), frozen,
        ))
        self._log("restore: resumed_audible=%s resume_wait_ms=%s forced_resume=%s resume_events=%s" % (
            resumed_audible, resume_wait_ms, json.dumps(forced_resume, ensure_ascii=False),
            json.dumps((self.measure["silence"].get("resume_events") or []), ensure_ascii=False),
        ))

    def _leak_phase(self):
        before = self._ev("() => __SFAudioDsp.nodeStats()")
        if "node_leak" in self.injected:
            # 泄漏故障在基线之后注入，保证增量可以归因
            res = self._ev(FAULT_JS["node_leak"])
            self.injected["node_leak_after_baseline"] = res
            self._log("leak fault injected after baseline: %s" % json.dumps(res, ensure_ascii=False))
        self.page.evaluate("(cfg) => __SFAudioDsp.burst(cfg.n, cfg.gap)", {"n": BURST_COUNT, "gap": BURST_GAP_MS})
        self.page.wait_for_function("() => !!window.__SFAudioDsp.burstDone", timeout=60000)
        self.page.wait_for_timeout(2600)
        after = self._ev("() => __SFAudioDsp.nodeStats()")
        peak = self._ev("() => __SFAudioDsp.getPeak()")
        burst_stats = self._ev("() => __SFAudioDsp.burstStats")
        delta = after["attached"] - before["attached"]
        sounding_delta = after["sounding"] - before["sounding"]
        # 额外压力诊断（不参与三条断言）：同一 tick 内 20 路并发 chime，单独测 FlightAudio 的
        # 无 limiter 余量；结果只写 JSON diagnostics，避免与“30 秒事件流峰值”口径混淆。
        self.page.evaluate("() => __SFAudioDsp.burstConcurrent(20)")
        self.page.wait_for_timeout(1600)
        concurrent_peak = self._ev("() => __SFAudioDsp.getPeak()")
        concurrent_stats = self._ev("() => __SFAudioDsp.concurrentStats")
        self.page.wait_for_timeout(900)
        self.measure["leak"] = {
            "count": BURST_COUNT,
            "gap_ms": BURST_GAP_MS,
            "before": before,
            "after": after,
            "delta_attached": delta,
            "delta_sounding": sounding_delta,
            "burst_stats": burst_stats,
            "burst_peak": peak,
            "concurrent_stress": {
                "note_zh": ("同一 tick 内 20 路并发 playGateChime，只用于记录 FlightAudio 独立上下文的"
                            "headroom；不参与任何断言，避免与 30 秒事件流峰值口径混淆"),
                "fired": (concurrent_stats or {}).get("fired"),
                "peak": (concurrent_peak or {}).get("peak"),
                "worklet_peak_info": (concurrent_peak or {}).get("worklet_peak_info"),
                "taps": (concurrent_peak or {}).get("taps"),
            },
        }
        self._log("node_leak: before=%s after=%s delta=%s sounding_delta=%s burst_peak=%.4f concurrent20_peak=%s" % (
            before["attached"], after["attached"], delta, sounding_delta, peak.get("peak") or 0.0,
            (concurrent_peak or {}).get("peak"),
        ))

    # -- checks ------------------------------------------------------------
    def _compose_checks(self):
        peak = self.measure["stream"]["peak"]
        peak_val = float(peak.get("peak") or 0.0)
        leak = self.measure["leak"]
        sil = self.measure["silence"]
        a = sil["audited"]

        peak_pass = peak_val <= THRESHOLDS["peak_max"]
        self.checks["peak"] = {
            "pass": peak_pass,
            "name": "global output peak <= 0.95 (no clipping)",
            "name_zh": "30 秒高强度事件流期间全局输出峰值 <= 0.95（数字削波为 0）",
            "measured": {
                "peak": peak_val,
                "analyser_peak": peak.get("analyser_peak"),
                "worklet_peak": peak.get("worklet_peak"),
                "peak_info": peak.get("peak_info"),
                "worklet_peak_info": peak.get("worklet_peak_info"),
                "pre_compressor_peak": peak.get("pre_compressor_peak"),
                "taps": peak.get("taps"),
                "peak_events": (self._ev("() => __SFAudioDsp.peakEvents") or [])[-12:],
                "stream_seconds": self.measure["stream"]["seconds"],
                "sampling_tick_gap_max_ms": peak.get("tick_gap_max_ms"),
            },
            "threshold": {"peak_max": THRESHOLDS["peak_max"]},
        }

        silence_pass = bool(
            sil["audible_before"]
            and a.get("suspend_latency_ms") is not None
            and a.get("suspend_latency_ms") <= THRESHOLDS["silence_window_ms"]
            and (a.get("rms_at_window_end") or 0.0) < THRESHOLDS["silence_rms_max"]
            and (a.get("audible_running_at_window_end") or 0) == 0
            and sil["clock_frozen"]
        )
        reason = None
        if not silence_pass:
            if not sil["audible_before"]:
                reason = "no audible bus signal before backgrounding; silence cannot be proven"
            elif a.get("suspend_latency_ms") is None:
                reason = "audible bus never stopped within window"
            elif a.get("audible_running_at_window_end"):
                reason = "audible context(s) still running at +200ms"
            elif (a.get("rms_at_window_end") or 0.0) >= THRESHOLDS["silence_rms_max"]:
                reason = "bus RMS above %.3f at +200ms" % THRESHOLDS["silence_rms_max"]
            elif not sil["clock_frozen"]:
                reason = "audio clock did not freeze for audible contexts"
        self.checks["silence"] = {
            "pass": silence_pass,
            "fail_reason": reason,
            "name": "bus silent (RMS < 0.001) within 200ms after backgrounding",
            "name_zh": "切后台后 200ms 内总线彻底静音（RMS < 0.001，且音频时钟停走）",
            "measured": {
                "audible_before": sil["audible_before"],
                "pre_rms": a.get("pre_rms"),
                "suspend_latency_ms": a.get("suspend_latency_ms"),
                "rms_at_200ms": a.get("rms_at_window_end"),
                "audible_running_at_200ms": a.get("audible_running_at_window_end"),
                "clock_frozen": sil["clock_frozen"],
                "clock_drift_s": sil["clock_drift"],
                "ctx_states_at_200ms": sil["ctx_states_at_200ms"],
                "rms_frozen_artifact_after_200ms": sil["rms_at_200ms_audible_taps"],
                "resumed_audible_after_restore": sil["resumed_audible"],
                "ticks_in_window": a.get("ticks_in_window"),
                "late_sample_ms": a.get("late_sample_ms"),
            },
            "threshold": {"rms_max": THRESHOLDS["silence_rms_max"], "window_ms": THRESHOLDS["silence_window_ms"]},
        }

        leak_pass = leak["delta_attached"] <= THRESHOLDS["leak_max_delta"]
        self.checks["node_leak"] = {
            "pass": leak_pass,
            "name": "audio node count returns to steady state after 50 SFX (0 leak)",
            "name_zh": "连续触发 50 次短音效后挂图 AudioNode 增量 <= 3（0 泄漏）",
            "measured": {
                "delta_attached": leak["delta_attached"],
                "delta_sounding": leak["delta_sounding"],
                "before": leak["before"],
                "after": leak["after"],
                "burst": {"count": leak["count"], "gap_ms": leak["gap_ms"], "stats": leak["burst_stats"]},
                "burst_peak": leak["burst_peak"].get("peak"),
            },
            "threshold": {"max_delta": THRESHOLDS["leak_max_delta"]},
        }

    def _result(self):
        overall = all(c["pass"] for c in self.checks.values())
        return {
            "label": self.label,
            "faults": self.faults,
            "injected": self.injected,
            "env": self.env,
            "measure": self.measure,
            "checks": self.checks,
            "overall_pass": overall,
            "console_errors": self.console_errors,
            "page_errors": self.page_errors,
        }


def print_check_report(result, verbose=False):
    env = result.get("env") or {}
    live = (env.get("live_pipeline_end") or env.get("live_pipeline") or {})
    sa = live.get("starfield_audio") or {}
    fa = live.get("flight_audio") or {}
    sc = live.get("soundscape") or {}
    print("target      : %s" % env.get("target"))
    print("url         : %s" % env.get("url"))
    print("pipeline    : StarfieldAudio ctx=%s sr=%s master=%.2f | FlightAudio has_ctx=%s state=%s master=%s | tracks=%s" % (
        sa.get("state"), sa.get("sample_rate"),
        float(sa.get("master_gain") or 0.0),
        fa.get("has_ctx"), fa.get("state"), fa.get("master_gain"), sc.get("has_tracks"),
    ))
    stream = (result.get("measure") or {}).get("stream") or {}
    st = stream.get("stats") or {}
    print("stream      : %.1fs gear=%s chimes=%s sling=%s sonar=%s scan=%s hatch=%s/%s hole_jumps=%s hole_min_dist=%s" % (
        float(stream.get("seconds") or 0.0), st.get("gear_switches"), st.get("chime_calls"),
        st.get("sling_calls"), st.get("sonar_calls"), st.get("scan_calls"),
        st.get("hatch_ok"), st.get("hatch_opens"), st.get("hole_jumps"), st.get("hole_min_dist"),
    ))
    leakm = (result.get("measure") or {}).get("leak") or {}
    if leakm:
        print("burst       : %s chimes @ %sms, burst_peak=%.4f (diagnostic, not gated)" % (
            leakm.get("count"), leakm.get("gap_ms"),
            float((leakm.get("burst_peak") or {}).get("peak") or 0.0),
        ))
        cs = leakm.get("concurrent_stress") or {}
        if cs:
            print("stress20    : %s concurrent chimes, peak=%.4f (diagnostic, not gated)" % (
                cs.get("fired"), float(cs.get("peak") or 0.0),
            ))
    print("")
    for key in ("peak", "silence", "node_leak"):
        chk = result["checks"][key]
        m = chk["measured"]
        if key == "peak":
            detail = "peak=%.4f (analyser=%.4f worklet=%.4f) threshold<=%.2f" % (
                m["peak"], m["analyser_peak"] or 0.0, m["worklet_peak"] or 0.0, chk["threshold"]["peak_max"])
        elif key == "silence":
            detail = "audible_before=%s suspend_latency_ms=%s rms_at_%sms=%.6f audible_running_at_%sms=%s clock_frozen=%s threshold<%.3f" % (
                m["audible_before"], m["suspend_latency_ms"], chk["threshold"]["window_ms"],
                m["rms_at_200ms"] or 0.0, chk["threshold"]["window_ms"],
                m["audible_running_at_200ms"], m["clock_frozen"], chk["threshold"]["rms_max"])
            if chk.get("fail_reason"):
                detail += " reason=%s" % chk["fail_reason"]
        else:
            detail = "delta_attached=%s (before=%s after=%s) sounding_delta=%s threshold<=%s" % (
                m["delta_attached"], m["before"]["attached"], m["after"]["attached"],
                m["delta_sounding"], chk["threshold"]["max_delta"])
        print("CHECK %-10s %s  %s" % (key, "PASS" if chk["pass"] else "FAIL", detail))
    passed = sum(1 for c in result["checks"].values() if c["pass"])
    print("")
    print("OVERALL: %s (%d/%d checks passed)" % ("PASS" if result["overall_pass"] else "FAIL", passed, len(result["checks"])))
    if result.get("page_errors"):
        print("page_errors: %d (first: %s)" % (len(result["page_errors"]), result["page_errors"][0][:120]))
    if result.get("console_errors"):
        print("console_errors: %d (first: %s)" % (len(result["console_errors"]), result["console_errors"][0][:120]))


def build_findings(result):
    """把实测值 + 源码证据组织成中文结论（stdout 只打英文，中文全部落 JSON）。"""
    env = result.get("env") or {}
    live = env.get("live_pipeline_end") or env.get("live_pipeline") or {}
    sa = live.get("starfield_audio") or {}
    fa = live.get("flight_audio") or {}
    sc = live.get("soundscape") or {}
    comp = live.get("compressor") or {}
    checks = result.get("checks") or {}
    peak_m = (checks.get("peak") or {}).get("measured") or {}
    sil_m = (checks.get("silence") or {}).get("measured") or {}
    leak_m = (checks.get("node_leak") or {}).get("measured") or {}
    conc = (leak_m.get("concurrent_stress") or {})
    by_before = (leak_m.get("before") or {}).get("by_kind") or {}
    by_after = (leak_m.get("after") or {}).get("by_kind") or {}
    kind_diff = {}
    for k in set(list(by_before.keys()) + list(by_after.keys())):
        d = int(by_after.get(k, 0)) - int(by_before.get(k, 0))
        if d:
            kind_diff[k] = d
    findings = []

    findings.append({
        "id": "pipeline_two_paths",
        "severity": "info",
        "zh": ("音频图有两条独立输出路径。主路径：musicBus(%.2f)/sfxBus(%.2f)/ambienceBus(%.2f) -> "
               "masterBus(%.2f) -> DynamicsCompressorNode(threshold %.1f dB, knee %.1f dB, ratio %.2f) -> destination；"
               "飞行声景路径：window.StarfieldFlightAudio 自带独立 AudioContext，drone -> master(%.2f) -> destination，"
               "**不经过压缩器**。Soundscape 启动后会把共享 masterBus 从 0.85 拉低到 0.78-0.88，故实测 master=%.2f。") % (
            float(sa.get("music_gain") or 0), float(sa.get("sfx_gain") or 0),
            float(sa.get("ambience_gain") or 0), float(sa.get("master_gain") or 0),
            float(comp.get("threshold_db") or 0), float(comp.get("knee_db") or 0), float(comp.get("ratio") or 0),
            float(fa.get("master_gain") or 0), float(sa.get("master_gain") or 0)),
        "evidence": ["starfield.html:11034-11095", "starfield.html:21537-21544", "starfield.html:21598", "starfield.html:35035-35193"],
    })

    findings.append({
        "id": "compressor_coverage",
        "severity": "info",
        "zh": ("压缩器实例数=%s，只用 parameter 值（threshold %.1f / knee %.1f / ratio %.2f）"
               "描述不了实际增益衰减：knee %.1f dB 的软拐点意味着要到约 %.1f dBFS 以上才接近 3:1 全比率；"
               "本工具在启动瞬间读到的 reduction ≈ %.4f dB，主总线节目峰值实测 %.4f（pre-compressor 抽头 %.4f），"
               "峰值削波判定以 destination 侧抽头为准。") % (
            comp.get("instances"), float(comp.get("threshold_db") or 0), float(comp.get("knee_db") or 0),
            float(comp.get("ratio") or 0), float(comp.get("knee_db") or 0),
            float(comp.get("threshold_db") or 0) + float(comp.get("knee_db") or 0),
            float(comp.get("reduction_db") or 0.0), float(peak_m.get("peak") or 0.0),
            float(peak_m.get("pre_compressor_peak") or 0.0)),
        "evidence": ["starfield.html:11053-11058"],
    })

    findings.append({
        "id": "flight_audio_headroom",
        "severity": "warn",
        "zh": ("FlightAudio 的三个短音效 API（playGateChime / playSlingshotBoom / playSonarPing）直接把各自 gain 接到 master(%.2f)，"
               "既没有压缩器也没有 limiter，且 playGateChime 无并发上限。同一 tick 并发 %s 路时输出峰值 %.4f；"
               "50 次 @%dms 的顺序 burst 峰值 %.4f。也就是说：只要短音效叠到十几路，这条路径就会越过 0 dBFS 削波。") % (
            float(fa.get("master_gain") or 0), conc.get("fired"), float(conc.get("peak") or 0.0),
            int(leak_m.get("gap_ms") or 0), float(leak_m.get("burst_peak") or 0.0)),
        "evidence": ["starfield.html:35121-35193"],
    })

    findings.append({
        "id": "silence_hook",
        "severity": "info",
        "zh": ("静音钩子确实存在且有效：visibilitychange -> sound.suspend()（共享 AudioContext.suspend()）+ "
               "FlightAudio.setLifecyclePaused(document.hidden)（自己的 ctx.suspend()）。实测 suspend 延迟 %.1f ms，"
               "+%dms 时可闻上下文无一 running、音频时钟在 240ms 与 560ms 之间完全停走（drift=0），"
               "恢复前台后 %.0f ms 内音频回到 running 且重新可闻=%s。") % (
            float(sil_m.get("suspend_latency_ms") or 0.0), int(sil_m.get("window_ms") or 200),
            float(sil_m.get("resume_wait_ms") or 0.0), sil_m.get("resumed_audible")),
        "evidence": ["starfield.html:22722", "starfield.html:21782-21786", "starfield.html:35200-35202", "starfield.html:34489-34500"],
    })

    findings.append({
        "id": "node_leak_attribution",
        "severity": "fail" if not (checks.get("node_leak") or {}).get("pass", True) else "info",
        "zh": ("连续 %s 次 playGateChime 之后挂图 AudioNode 增量=%s（阈值 <= %s），按类型分解 %s；"
               "playGateChime 建 2 个 OscillatorNode + 1 个 GainNode 后只 start/stop，从不 disconnect，"
               "所以每触发一次就永久留下 3 个挂图节点。对照组：同文件 Soundscape.triggerHeartbeat（21700）与 "
               "ClassicalMusicEngine（21499-21504）都在 setTimeout 里显式 disconnect，说明这是 FlightAudio 的局部缺失。") % (
            int(leak_m.get("delta_attached") or 0) and int(leak_m.get("count") or 0),
            int(leak_m.get("delta_attached") or 0), int(THRESHOLDS["leak_max_delta"]),
            json.dumps(kind_diff, ensure_ascii=False)),
        "evidence": ["starfield.html:35121-35145", "starfield.html:35147-35169", "starfield.html:35171-35192", "starfield.html:21700", "starfield.html:21499-21505"],
    })

    findings.append({
        "id": "methodology",
        "severity": "info",
        "zh": ("峰值以 AudioWorklet 在音频线程逐块（128 frame）累计，主线程被开卡仪式阻塞不影响计数"
               "（本次事件流期间主线程最长停顿 %s ms，AnalyserNode 20ms 轮询只作交叉校验）；"
               "静音判定不使用 suspended 上下文里冻结的 AnalyserNode 读数，而以 AudioContext.currentTime 是否停走为物理判据。"
               "节点口径为 JS 侧图保留：created - disconnect()，浏览器内部对已 stop 源节点的早释放不改变这个口径。") % (
            peak_m.get("sampling_tick_gap_max_ms")),
        "evidence": [],
    })
    return findings


def build_json(result, opts, mode):
    env = result.get("env") or {}
    doc = {
        "tool": "tools/verify_audio_dsp.py",
        "mode": mode,
        "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "target": env.get("target") or str(opts.target),
        "url": env.get("url"),
        "thresholds": THRESHOLDS,
        "environment": {
            "chrome_args": CHROME_ARGS,
            "user_agent": env.get("user_agent"),
            "viewport": env.get("viewport"),
            "probe_health": env.get("probe_health"),
            "page_visibility": env.get("visibility"),
        },
        "pipeline_live": env.get("live_pipeline_end") or env.get("live_pipeline"),
        "pipeline_live_boot": env.get("live_pipeline"),
        "pipeline_source": PIPELINE_STATIC,
        "checks": result["checks"],
        "findings": build_findings(result),
        "measurements": result["measure"],
        "diagnostics": {
            "page_errors": result.get("page_errors"),
            "console_errors": result.get("console_errors"),
            "probe_errors": (env.get("probe_health") or {}).get("errors"),
            "sampling_note_zh": (
                "峰值由 AudioWorklet 在音频线程逐块（128 帧）累计，不依赖主线程节拍，因此主线程卡顿"
                "（例如开卡仪式）不会漏掉音频线程的峰值；AnalyserNode 20ms 轮询只作交叉校验。"
                "静音判定不采用 suspended 上下文的冻结读数，而以音频时钟是否停走为物理判据。"
            ),
        },
    }
    return doc


def run_check(opts):
    with sync_playwright() as pw:
        run = AudioDspRun(opts, label="check")
        result = run.run(pw)
    print_check_report(result)
    if not opts.no_json:
        out = Path(opts.json)
        out.parent.mkdir(parents=True, exist_ok=True)
        doc = build_json(result, opts, "check")
        out.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
        print("json: %s" % out)
    return 0 if result["overall_pass"] else 1


def run_self_test(opts):
    print("SELF-TEST: control run (no fault, %.1fs stream)" % opts.stream_seconds, flush=True)
    with sync_playwright() as pw:
        control = AudioDspRun(opts, label="control").run(pw)
    print_check_report(control)
    print("")
    print("SELF-TEST: fault run (clip + no_mute + node_leak, %.1fs stream)" % opts.stream_seconds, flush=True)
    with sync_playwright() as pw:
        fault = AudioDspRun(opts, label="fault",
                            faults=("clip", "no_mute", "node_leak")).run(pw)
    print_check_report(fault)
    print("")

    problems = []
    if not control["checks"]["peak"]["pass"]:
        problems.append("control run peak check did not pass -> measurement environment unreliable")
    if not control["checks"]["silence"]["pass"]:
        problems.append("control run silence check did not pass -> measurement environment unreliable")
    if fault["checks"]["peak"]["pass"]:
        problems.append("injected clip fault was NOT detected by peak check")
    if fault["checks"]["silence"]["pass"]:
        problems.append("injected no-mute fault was NOT detected by silence check")
    if fault["checks"]["node_leak"]["pass"]:
        problems.append("injected node-leak fault was NOT detected by node_leak check")
    c_delta = control["measure"]["leak"]["delta_attached"]
    f_delta = fault["measure"]["leak"]["delta_attached"]
    injected_nodes = 200
    if f_delta - c_delta < injected_nodes - 50:
        problems.append("node-leak fault did not add the injected nodes (control_delta=%s fault_delta=%s expected_diff>=%s)"
                        % (c_delta, f_delta, injected_nodes - 50))

    print("self-test summary: control[peak=%s silence=%s leak=%s delta=%s] fault[peak=%s silence=%s leak=%s delta=%s]" % (
        control["checks"]["peak"]["pass"], control["checks"]["silence"]["pass"],
        control["checks"]["node_leak"]["pass"], c_delta,
        fault["checks"]["peak"]["pass"], fault["checks"]["silence"]["pass"],
        fault["checks"]["node_leak"]["pass"], f_delta,
    ))
    if problems:
        for p in problems:
            print("SELF-TEST FAIL: %s" % p)
        print("SELF-TEST FAIL")
        return 1
    print("control peak peak=%.4f <= 0.95" % float(control["checks"]["peak"]["measured"]["peak"]))
    print("fault   peak peak=%.4f > 0.95 -> FAIL detected" % float(fault["checks"]["peak"]["measured"]["peak"]))
    print("control silence rms_at_200ms=%.6f, audible_running_at_200ms=%s" % (
        float(control["checks"]["silence"]["measured"]["rms_at_200ms"] or 0.0),
        control["checks"]["silence"]["measured"]["audible_running_at_200ms"]))
    print("fault   silence rms_at_200ms=%.6f, audible_running_at_200ms=%s -> FAIL detected" % (
        float(fault["checks"]["silence"]["measured"]["rms_at_200ms"] or 0.0),
        fault["checks"]["silence"]["measured"]["audible_running_at_200ms"]))
    print("control leak delta=%s, fault leak delta=%s (injected +%s)" % (c_delta, f_delta, f_delta - c_delta))
    print("SELF-TEST PASS")
    return 0


def parse_args(argv):
    ap = argparse.ArgumentParser(
        description="starfield.html WebAudio soundscape verification (peak / silence / node leak)")
    ap.add_argument("--check", action="store_true", help="run the three checks and write JSON")
    ap.add_argument("--self-test", action="store_true", help="inject defects and prove the tool reports FAIL")
    ap.add_argument("--target", default=str(DEFAULT_TARGET), help="path to starfield.html")
    ap.add_argument("--json", default=str(DEFAULT_JSON), help="JSON output path (check mode)")
    ap.add_argument("--no-json", action="store_true", help="do not write JSON")
    ap.add_argument("--stream-seconds", type=float, default=STREAM_SECONDS_DEFAULT,
                    help="high-intensity event stream duration (default %s)" % STREAM_SECONDS_DEFAULT)
    ap.add_argument("--headed", action="store_true", help="show the browser window")
    ap.add_argument("--verbose", action="store_true", help="verbose progress logs")
    opts = ap.parse_args(argv)
    if not opts.check and not opts.self_test:
        opts.check = True
    if opts.self_test:
        # self-test 用短事件流以缩短两轮耗时；也不落盘，避免覆盖 --check 的真实结果。
        if opts.stream_seconds == STREAM_SECONDS_DEFAULT:
            opts.stream_seconds = SELFTEST_STREAM_SECONDS
        opts.no_json = True
    opts.target = Path(opts.target).resolve()
    if not opts.target.is_file():
        sys.stderr.write("target not found: %s\n" % opts.target)
        raise SystemExit(2)
    return opts


def main(argv=None):
    opts = parse_args(argv)
    t0 = time.time()
    try:
        if opts.self_test:
            code = run_self_test(opts)
        else:
            code = run_check(opts)
    except Exception:
        traceback.print_exc()
        print("ERROR: verification aborted")
        return 1
    print("elapsed: %.1fs" % (time.time() - t0))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
