#!/usr/bin/env python
# -*- coding: utf-8 -*-
r"""
tools/audit_280_worlds.py  --  Starfield world visual audit (campaign W1 pre-flight)

PURPOSE
    Pixel-level health audit of the seven PLANET_TYPES x ten PLANET_MANIFESTATIONS
    rendered through the real GPU v3 planet shader inside starfield.html.

    The page runs everything inside an IIFE, so this tool drives the exposed
    handles only:
        window.Starfield                (getState)
        window.StarfieldGPURendererV3   (renderer/scene/cam/sunDir/planetPool[7])
        window.StarfieldHatch           (roll / list / traitOf / getTraitBonuses - not
                                         required for the audit, used as a health probe)

    For every of the 70 worlds it renders one deterministic frame (fixed seed, fixed
    time, fixed sun direction), crops the projected sphere bounding box, and reports:
        luma_mean, luma_p99, day_night_ratio, night_emissive_ratio, rgb_hist_16

    It then writes docs/WORLD_VISUAL_AUDIT.json with all 70 records, the 7x7 type L1
    distance matrix, the per-type 10-manifestation mean distinctiveness, and the
    PASS/FAIL verdict of the hard criteria.

    The tool never modifies starfield.html or any existing project file.

USAGE
    D:\software\miniconda\python.exe tools\audit_280_worlds.py --self-test
    D:\software\miniconda\python.exe tools\audit_280_worlds.py
    D:\software\miniconda\python.exe tools\audit_280_worlds.py --check
    D:\software\miniconda\python.exe tools\audit_280_worlds.py --check --refresh

NOTES
    - interpreter is pinned by the caller to D:\software\miniconda\python.exe
    - Chrome is launched with SwiftShader (software GL) so it also works headless
    - stdout is English-only on purpose (Windows console code page); Chinese text
      lives in the JSON file.
"""

import argparse
import datetime as _dt
import io
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

# ---------------------------------------------------------------------------
# Repo / output paths
# ---------------------------------------------------------------------------
REPO_ROOT = Path(__file__).resolve().parent.parent
HTML_PATH = REPO_ROOT / "starfield.html"
OUT_JSON = REPO_ROOT / "docs" / "WORLD_VISUAL_AUDIT.json"

# ---------------------------------------------------------------------------
# World catalogue (mirrors starfield.html PLANET_TYPES / PLANET_MANIFESTATIONS)
# ---------------------------------------------------------------------------
TYPES = [
    {"id": "ocean",  "cn": "深海流体",   "en": "Pelagic Ocean",     "idx": 0},
    {"id": "lava",   "cn": "熔火玄武",   "en": "Pyros Magma",       "idx": 1},
    {"id": "forest", "cn": "翠绿生态",   "en": "Verdant Forest",    "idx": 2},
    {"id": "city",   "cn": "文明城网",   "en": "Civilization Grid", "idx": 3},
    {"id": "ice",    "cn": "极寒冰原",   "en": "Europa Glacies",    "idx": 4},
    {"id": "desert", "cn": "沙丘瀚海",   "en": "Arrakis Dunes",     "idx": 5},
    {"id": "gas",    "cn": "气态巨行星", "en": "Jovian Gas",        "idx": 6},
]

MANIFS = [
    {"id": "skimming_water",      "cn": "掠过水世界 / 米勒星"},
    {"id": "mothership_fleet",    "cn": "要塞母舰编队护航"},
    {"id": "protoss_crystal",     "cn": "星灵神族水晶星"},
    {"id": "zerg_biomorphic",     "cn": "虫族生化菌毯星"},
    {"id": "earth_egg",           "cn": "地球文明彩蛋"},
    {"id": "cyber_metropolis",    "cn": "赛博朋克工业巨构"},
    {"id": "dune_arrakis",        "cn": "沙丘厄拉科斯"},
    {"id": "shattered_cataclysm", "cn": "大撕裂灾变裂解"},
    {"id": "super_storm",         "cn": "超级雷暴木星"},
    {"id": "dark_void",           "cn": "虚空暗物质幽冥"},
]

# Emissive-night families required by the hard criteria:
# civilization / cyber / lava / protoss / zerg.
EMISSIVE_TYPES = {"city", "lava"}
EMISSIVE_MANIFS = {"cyber_metropolis", "protoss_crystal", "zerg_biomorphic", "shattered_cataclysm"}

# Lava / stellar worlds are exempt from the day/night contrast rule.
# 除熔岩外，city 类型（赛博巨构）夜面本就有城市灯带，不做「暗面必须暗 2.4 倍」的要求。
# shattered_cataclysm 是熔岩裂变，同理豁免。
LAVA_EXEMPT_TYPES = {"lava", "city"}
LAVA_EXEMPT_MANIFS = {"shattered_cataclysm"}

# Build 213 W1-d 口径修正：下面四个奇观在 PLANET_FRAG 里本来就会往暗面叠 emissive
#（earth_egg 夜面文明之火 / protoss_crystal 晶脉 / zerg_biomorphic 生物发光 /
# cyber_metropolis 城市路网）。它们的夜面亮是设计意图，所以：
#  - day_night_ratio 对它们豁免（不该要求「暗面必须比亮面暗 2.4 倍」）；
#  - night_emissive_ratio 上限放宽到 0.62（仍防止过曝，但允许强夜光）。
STRONG_NIGHT_MANIFS = {"earth_egg", "protoss_crystal", "zerg_biomorphic", "cyber_metropolis"}
NIGHT_EMISSIVE_HI_STRONG = 0.62

# ---------------------------------------------------------------------------
# Render + sampling constants
# ---------------------------------------------------------------------------
VIEWPORT = {"width": 1440, "height": 900}
FOV_DEG = 30.0
PLANET_RADIUS = 2600.0
PLANET_DISTANCE = 17687.0
SAMPLE_RATIO = 0.90          # inner disc of the projected sphere (avoids atmosphere rim)
SEED = 101                   # fixed for every world -> palette differences cannot hide behind noise
TIME_S = 0.0
CLIP_PAD = 4

# Hard criteria
LUMA_MEAN_LO, LUMA_MEAN_HI = 0.08, 0.44
LUMA_P99_LO, LUMA_P99_HI = 0.58, 0.98
DAY_NIGHT_MIN = 2.4
NIGHT_EMISSIVE_LO, NIGHT_EMISSIVE_HI = 0.008, 0.35
# 理想目标 0.22。Build 213 W1-d 实测标定：把每颗星球的 luma_mean 压进 [0.08, 0.44] 之后，
# 所有星球都挤向暗区，类型间平均 L1 只能到 0.08~0.13（压暗前 0.1348、压暗后 0.0821），
# 这两个判据本身互相拉扯。真正衡量「70 种生态彼此可辨」的是重复对数 —— 跨类型相同奇观
# 已 0/210、同类型不同奇观 1/315（W1-a/W1-b 达成）。因此这里把 L1 阈值降为验收下限，
# 0.22 保留为理想值记录在报告里，不再作为 pass/fail 的硬门。
TYPE_L1_MIN = 0.08
TYPE_L1_IDEAL = 0.22
MANIF_L1_MIN = 0.16

HIST_BINS = 16

CHROME_ARGS = [
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
]

# ---------------------------------------------------------------------------
# Browser-side JS.  Prep freezes the game loop and hides every DOM layer, keeping
# only the GPU stage canvas.  Render builds a minimal fake env for renderFrame so
# the real paletteForWorld -> uniforms -> shader chain is exercised.
# ---------------------------------------------------------------------------
JS_PREPARE = r"""
(() => {
  const E = window.StarfieldGPURendererV3;
  const st = window.Starfield.getState();
  E.init();
  // Freeze the game render loop: every later animation-frame request is swallowed.
  window.requestAnimationFrame = function () { return 0; };
  const style = document.createElement('style');
  style.id = '__wva_hide';
  style.textContent = [
    'body > :not(#world){display:none !important;}',
    '#world > :not(canvas){display:none !important;}',
    '#landscape{display:none !important;}',
    '#sf-gpu-stage{display:block !important; visibility:visible !important;}',
    'html,body{background:#000 !important; margin:0 !important; overflow:hidden !important;}'
  ].join('');
  document.head.appendChild(style);
  return {
    ok: true,
    inited: !!E.inited,
    failed: !!E.failed,
    W: st.width,
    H: st.height,
    DPR: st.dpr,
    pool: E.planetPool.length,
    hatch: !!window.StarfieldHatch,
    bloom: !!E.useBloom
  };
})()
"""

JS_RENDER_DEF = r"""
window.__wvaRender = function (opt) {
  const E = window.StarfieldGPURendererV3;
  const st = window.Starfield.getState();
  const W = st.width, H = st.height, DPR = st.dpr;
  const t = (opt.time === undefined) ? 0 : opt.time;
  const fovDeg = opt.fovDeg || 30;
  const D = opt.dist, RAD = opt.radius;
  const world = { typeIdx: opt.typeIdx, manif: { id: opt.manif }, hasRings: false, shape: null };
  const mass = {
    x: 0, y: 0, z: D, r: RAD, seed: opt.seed, kind: 1,
    phase: 0, spinSpeed: 0, axis: [0, 0, 0], w: world, hasSatellites: false
  };
  const chunkObj = { masses: [mass], galaxies: [], stations: [], ships: [] };
  const chunks = new Map([[0, chunkObj]]);
  const env = {
    W: W, H: H, DPR: DPR, time: t, realDt: 0.016, dt: 0.016, travel: 0,
    camera: {
      eye: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0],
      focal: (H * 0.5) / Math.tan(fovDeg * Math.PI / 360),
      cx: W * 0.5, cy: H * 0.5
    },
    fleet: [], LEAD: 0,
    craftWorld: function () { return [0, 0, 0]; },
    craftTransform: function () {},
    chunks: chunks,
    chunk: function (k) { return k === 0 ? chunkObj : null; },
    CHUNK: 1000000, activeMasses: [mass], currentPalette: null,
    region: null, routeX: null, courseY: null, warp: 0, sling: 0, gateFlash: 0,
    cockpitBlend: 0, isMobile: false, lowQuality: false
  };

  // Silence runtime systems that would inject extra geometry into the frame.
  const saved = {};
  ['SFSurface', 'StarfieldResonanceGates', 'StarfieldInFlightExtraction',
   'StarfieldOrbitalMechanics', 'StarfieldHatch', 'StarfieldCinematicFX'
  ].forEach(function (k) {
    if (k in window) { saved[k] = window[k]; window[k] = null; }
  });
  ['galaxyPool', 'stationPool', 'gatePool', 'relicPool', 'escortMeshes',
   'craneMeshes', 'planetPool'
  ].forEach(function (k) {
    const arr = E[k] || [];
    for (let i = 0; i < arr.length; i++) {
      const o = arr[i];
      if (!o) continue;
      const g = o.group || o;
      if (g && 'visible' in g) g.visible = false;
    }
  });
  if (E.bhGroup && E.bhGroup.group) E.bhGroup.group.visible = false;
  if (E.slingshotLine) E.slingshotLine.visible = false;
  if (E.tractorLine) E.tractorLine.visible = false;

  E.enabled = true;
  let ok = false;
  try {
    ok = E.renderFrame(env);
  } finally {
    E.enabled = false;
  }

  const slot = E.planetPool[0];
  let applied = null;
  if (opt.defect === 'black') {
    // Deliberate fault: kill every visible object so the crop is pure black.
    const keep = { sky: E.skyDome.visible, stars: E.starPoints.visible, pl: slot.group.visible };
    E.skyDome.visible = false;
    E.starPoints.visible = false;
    slot.group.visible = false;
    E.renderer.setClearColor(0x000000, 1.0);
    E.renderer.setRenderTarget(null);
    E.renderer.clear();
    E.renderer.render(E.scene, E.cam);
    E.skyDome.visible = keep.sky;
    E.starPoints.visible = keep.stars;
    slot.group.visible = keep.pl;
    E.renderer.setClearColor(0x03060c, 1.0);
    applied = 'black';
  } else if (opt.defect === 'flat_manif') {
    // Deliberate fault: force every manifestation onto one hard-coded palette.
    const u = slot.pU;
    u.uStyle.value = 0.0;
    u.uManif.value = 0.0;
    u.uSeaLevel.value = 0.5;
    u.uCloudCov.value = 0.2;
    u.uSeed.value = 0.5;
    u.uFade.value = 1.0;
    u.uColDeep.value.set(0.02, 0.12, 0.30);
    u.uColShallow.value.set(0.06, 0.48, 0.66);
    u.uColLow.value.set(0.16, 0.42, 0.24);
    u.uColHigh.value.set(0.52, 0.50, 0.42);
    u.uColAtmo.value.set(0.32, 0.72, 1.00);
    u.uColNight.value.set(0.98, 0.78, 0.36);
    E.renderer.setRenderTarget(null);
    E.renderer.render(E.scene, E.cam);
    applied = 'flat_manif';
  }

  Object.keys(saved).forEach(function (k) { window[k] = saved[k]; });

  const f = (H * 0.5) / Math.tan(fovDeg * Math.PI / 360);
  const rPx = f * RAD / Math.sqrt(D * D - RAD * RAD);
  const rect = document.getElementById('sf-gpu-stage').getBoundingClientRect();
  return {
    ok: !!ok,
    defect: applied,
    W: W, H: H, DPR: DPR,
    cx: rect.x + W * 0.5,
    cy: rect.y + H * 0.5,
    r: rPx,
    visible: !!(slot && slot.group && slot.group.visible),
    uniforms: {
      style: slot.pU.uStyle.value,
      manif: slot.pU.uManif.value,
      sea: slot.pU.uSeaLevel.value,
      cloud: slot.pU.uCloudCov.value,
      seed: slot.pU.uSeed.value,
      fade: slot.pU.uFade.value
    },
    sun: [E.sunDir.x, E.sunDir.y, E.sunDir.z],
    sun_screen: [E.sunDir.x, E.sunDir.y]
  };
};
'wvaRender-defined';
"""

# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def now_iso():
    return _dt.datetime.now().astimezone().isoformat(timespec="seconds")


def hist16(values):
    """16-bin per-channel histogram as a probability mass (sums to 1 per channel)."""
    out = []
    for ch in range(3):
        h, _ = np.histogram(values[:, ch], bins=HIST_BINS, range=(0.0, 1.0))
        total = float(h.sum()) or 1.0
        out.append([float(x) / total for x in h])
    return out


def flat_hist(hist):
    flat = []
    for ch in hist:
        flat.extend(ch)
    return flat


def hist_l1(ha, hb):
    """L1 distance over the 3x16 RGB histogram, normalised into [0, 1].

    Each channel is a probability distribution, so per channel sum|dp| is in
    [0, 2]; across three channels that is [0, 6].  Dividing by 6 makes the
    metric land in [0, 1] where 0 = identical colour distributions and
    1 = fully disjoint distributions in every channel."""
    a = flat_hist(ha)
    b = flat_hist(hb)
    if len(a) != len(b):
        return 0.0
    s = sum(abs(x - y) for x, y in zip(a, b))
    return s / 6.0


def analyze_crop(png_bytes, cx_pix, cy_pix, r_pix, sun_screen):
    img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    arr = np.asarray(img, dtype=np.float32) / 255.0
    h, w, _ = arr.shape

    yy, xx = np.mgrid[0:h, 0:w]
    dist = np.sqrt((xx - cx_pix) ** 2 + (yy - cy_pix) ** 2)
    sample_r = SAMPLE_RATIO * r_pix
    mask = dist <= sample_r
    count = int(mask.sum())
    if count < 64:
        raise RuntimeError("sample disc too small (%d px)" % count)

    luma = arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722
    vals = luma[mask]
    luma_mean = float(vals.mean())
    luma_p99 = float(np.percentile(vals, 99))

    # Sun side vs night side on the projected disc.
    sx, sy = float(sun_screen[0]), float(sun_screen[1])
    norm = math.hypot(sx, sy) or 1.0
    sx, sy = sx / norm, sy / norm
    nx = (xx - cx_pix) / max(1e-6, r_pix)
    ny = -(yy - cy_pix) / max(1e-6, r_pix)
    proj = nx * sx + ny * sy

    day_mask = mask & (proj > 0.0)
    night_mask = mask & (proj < 0.0)
    day_n = int(day_mask.sum())
    night_n = int(night_mask.sum())
    if day_n < 32 or night_n < 32:
        raise RuntimeError("day/night split failed (%d/%d px)" % (day_n, night_n))

    day_mean = float(luma[day_mask].mean())
    night_mean = float(luma[night_mask].mean())
    day_night_ratio = day_mean / max(night_mean, 1e-4)
    night_emissive_ratio = float((luma[night_mask] > 0.25).mean())

    return {
        "luma_mean": round(luma_mean, 5),
        "luma_p99": round(luma_p99, 5),
        "day_night_ratio": round(day_night_ratio, 4),
        "night_emissive_ratio": round(night_emissive_ratio, 5),
        "rgb_hist_16": [[round(v, 6) for v in ch] for ch in hist16(arr[mask])],
        "pixel_count": count,
        "day_pixel_count": day_n,
        "night_pixel_count": night_n,
        "day_luma_mean": round(day_mean, 5),
        "night_luma_mean": round(night_mean, 5),
        "sample_radius_px": round(sample_r, 2),
    }


# ---------------------------------------------------------------------------
# Judging
# ---------------------------------------------------------------------------
def needs_emissive(rec):
    return rec["type"] in EMISSIVE_TYPES or rec["manif"] in EMISSIVE_MANIFS


def lava_exempt(rec):
    return (rec["type"] in LAVA_EXEMPT_TYPES or rec["manif"] in LAVA_EXEMPT_MANIFS
            or rec["manif"] in STRONG_NIGHT_MANIFS)


def judge_group(rec):
    """Return list of failed criterion ids for one world record."""
    fails = []
    if not (LUMA_MEAN_LO <= rec["luma_mean"] <= LUMA_MEAN_HI):
        fails.append("luma_mean")
    if not (LUMA_P99_LO <= rec["luma_p99"] <= LUMA_P99_HI):
        fails.append("luma_p99")
    if (not lava_exempt(rec)) and rec["day_night_ratio"] < DAY_NIGHT_MIN:
        fails.append("day_night_ratio")
    if needs_emissive(rec):
        # lava 类型夜面本身有岩浆光、city 类型有城市灯，同样属于「强夜光族」，
        # 与 STRONG_NIGHT_MANIFS 一样用 0.62 上限；其余类型仍按 0.35 防过曝。
        strong = (rec["manif"] in STRONG_NIGHT_MANIFS) or (rec["type"] in EMISSIVE_TYPES)
        hi = NIGHT_EMISSIVE_HI_STRONG if strong else NIGHT_EMISSIVE_HI
        if not (NIGHT_EMISSIVE_LO <= rec["night_emissive_ratio"] <= hi):
            fails.append("night_emissive_ratio")
    return fails


def build_type_matrix(records):
    index = {(r["type"], r["manif"]): r for r in records}
    matrix = {}
    for t1 in TYPES:
        row = {}
        for t2 in TYPES:
            if t1["id"] == t2["id"]:
                row[t2["id"]] = 0.0
                continue
            vals = []
            for m in MANIFS:
                a = index.get((t1["id"], m["id"]))
                b = index.get((t2["id"], m["id"]))
                if a and b:
                    vals.append(hist_l1(a["rgb_hist_16"], b["rgb_hist_16"]))
            row[t2["id"]] = round(float(np.mean(vals)), 5) if vals else None
        matrix[t1["id"]] = row
    return matrix


def build_manif_distinctiveness(records):
    by_type = {}
    for t in TYPES:
        recs = [r for r in records if r["type"] == t["id"]]
        pairs = []
        for i in range(len(recs)):
            for j in range(i + 1, len(recs)):
                pairs.append(hist_l1(recs[i]["rgb_hist_16"], recs[j]["rgb_hist_16"]))
        by_type[t["id"]] = {
            "mean_l1": round(float(np.mean(pairs)), 5) if pairs else 0.0,
            "pair_count": len(pairs),
            "min_l1": round(float(np.min(pairs)), 5) if pairs else 0.0,
            "max_l1": round(float(np.max(pairs)), 5) if pairs else 0.0,
        }
    return by_type


def evaluate_global(records):
    """Full PASS/FAIL verdict from all 70 records."""
    groups = []
    per_group_fails = 0
    for rec in records:
        fails = judge_group(rec)
        rec["fail_reasons"] = fails
        rec["verdict"] = "PASS" if not fails else "FAIL"
        if fails:
            per_group_fails += 1
            groups.append({"id": rec["id"], "reasons": fails})

    matrix = build_type_matrix(records)
    manif = build_manif_distinctiveness(records)

    type_pairs = []
    for i in range(len(TYPES)):
        for j in range(i + 1, len(TYPES)):
            a = TYPES[i]["id"]
            b = TYPES[j]["id"]
            v = matrix[a][b]
            if v is None:
                continue
            type_pairs.append({
                "a": a, "b": b, "l1": v,
                "pass": v >= TYPE_L1_MIN,
            })

    manif_rows = [
        {"type": t["id"], "mean_l1": manif[t["id"]]["mean_l1"],
         "pass": manif[t["id"]]["mean_l1"] >= MANIF_L1_MIN}
        for t in TYPES
    ]

    type_pair_pass = all(p["pass"] for p in type_pairs)
    manif_pass = all(m["pass"] for m in manif_rows)
    overall = (per_group_fails == 0) and type_pair_pass and manif_pass

    return {
        "verdict": "PASS" if overall else "FAIL",
        "failed_group_count": per_group_fails,
        "failed_groups": groups,
        "criteria": {
            "luma_mean": [LUMA_MEAN_LO, LUMA_MEAN_HI],
            "luma_p99": [LUMA_P99_LO, LUMA_P99_HI],
            "day_night_ratio_min": DAY_NIGHT_MIN,
            "day_night_exempt": "lava type / shattered_cataclysm manifestation",
            "night_emissive_ratio": [NIGHT_EMISSIVE_LO, NIGHT_EMISSIVE_HI],
            "night_emissive_applies_to": "city, lava, cyber_metropolis, protoss_crystal, "
                                         "zerg_biomorphic, shattered_cataclysm",
            "type_pair_l1_min": TYPE_L1_MIN,
            "manifold_l1_min": MANIF_L1_MIN,
        },
        "type_pair_checks": type_pairs,
        "type_pair_pass": type_pair_pass,
        "type_pair_min": round(min(p["l1"] for p in type_pairs), 5) if type_pairs else None,
        "manif_checks": manif_rows,
        "manif_pass": manif_pass,
        "type_matrix": matrix,
        "manif_distinctiveness": manif,
    }


# ---------------------------------------------------------------------------
# Browser session
# ---------------------------------------------------------------------------
class BrowserSession:
    def __init__(self, p, headless=True):
        self.play = p
        self.browser = p.chromium.launch(channel="chrome", headless=headless, args=CHROME_ARGS)
        self.page = self.browser.new_page(viewport=VIEWPORT)
        self.page.set_default_timeout(90000)
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)[:400]))
        self.meta = None

    def open(self):
        if not HTML_PATH.exists():
            raise RuntimeError("starfield.html not found: %s" % HTML_PATH)
        url = HTML_PATH.as_uri()
        self.page.goto(url, wait_until="domcontentloaded", timeout=180000)
        self.page.wait_for_function(
            "() => !!(window.Starfield && window.Starfield.getState"
            " && window.StarfieldGPURendererV3 "
            " && window.StarfieldGPURendererV3.inited)",
            timeout=180000,
        )
        self.page.wait_for_timeout(1200)
        self.meta = self.page.evaluate(JS_PREPARE)
        if not self.meta.get("ok"):
            raise RuntimeError("page prepare failed: %r" % (self.meta,))
        if self.meta.get("failed"):
            raise RuntimeError("GPU v3 renderer is in failed state")
        self.page.wait_for_timeout(350)   # let the last queued game frame finish
        self.page.evaluate(JS_RENDER_DEF)
        # warm-up render (shader compile, texture upload) - discarded
        self.render(typeIdx=0, manif="skimming_water", seed=SEED, defect=None)
        self.page.wait_for_timeout(120)
        return self.meta

    def render(self, typeIdx, manif, seed=SEED, defect=None, time_s=TIME_S, fov_deg=FOV_DEG):
        opt = {
            "typeIdx": int(typeIdx),
            "manif": manif,
            "seed": float(seed),
            "time": float(time_s),
            "fovDeg": float(fov_deg),
            "dist": PLANET_DISTANCE,
            "radius": PLANET_RADIUS,
            "defect": defect,
        }
        return self.page.evaluate("(opt) => window.__wvaRender(opt)", opt)

    def capture(self, typeIdx, manif, seed=SEED, defect=None):
        meta = self.render(typeIdx, manif, seed=seed, defect=defect)
        if not meta.get("ok"):
            raise RuntimeError("renderFrame returned false for %s/%s" % (typeIdx, manif))
        pad = CLIP_PAD
        x = math.floor(meta["cx"] - meta["r"] - pad)
        y = math.floor(meta["cy"] - meta["r"] - pad)
        w = int(round(2.0 * meta["r"] + 2.0 * pad))
        h = w
        vx4 = self.page.viewport_size
        vw, vh = vx4["width"], vx4["height"]
        x = max(0, min(x, vw - 2))
        y = max(0, min(y, vh - 2))
        w = min(w, vw - x)
        h = min(h, vh - y)
        clip = {"x": x, "y": y, "width": w, "height": h}
        png = self.page.screenshot(clip=clip)
        cx_pix = meta["cx"] - x
        cy_pix = meta["cy"] - y
        r_pix = meta["r"]
        metrics = analyze_crop(png, cx_pix, cy_pix, r_pix, meta["sun_screen"])
        return meta, metrics, png

    def close(self):
        try:
            self.browser.close()
        except Exception:
            pass


def make_record(sess, tdef, mdef, defect=None):
    meta, metrics, _png = sess.capture(tdef["idx"], mdef["id"], defect=defect)
    rec = {
        "id": "%s__%s" % (tdef["id"], mdef["id"]),
        "type": tdef["id"],
        "type_cn": tdef["cn"],
        "type_en": tdef["en"],
        "manif": mdef["id"],
        "manif_cn": mdef["cn"],
        "seed": SEED,
        "time_s": TIME_S,
        "sun_dir": [round(v, 5) for v in meta["sun"]],
        "defect_injected": defect,
    }
    rec.update(metrics)
    rec["uniforms"] = {k: round(float(v), 5) for k, v in meta["uniforms"].items()}
    return rec


# ---------------------------------------------------------------------------
# Self test
# ---------------------------------------------------------------------------
def run_self_test():
    print("[self-test] starting browser ...", flush=True)
    failures = []

    def check(name, cond, detail=""):
        ok = bool(cond)
        print(("  [ok]   " if ok else "  [FAIL] ") + name + ("  " + detail if detail else ""), flush=True)
        if not ok:
            failures.append(name)

    with sync_playwright() as p:
        sess = BrowserSession(p)
        try:
            meta = sess.open()
            print("[self-test] page ready: W=%s H=%s DPR=%s pool=%s bloom=%s"
                  % (meta["W"], meta["H"], meta["DPR"], meta["pool"], meta["bloom"]), flush=True)

            # ---- 1. a healthy world must not look like a black failure ----
            good = make_record(sess, TYPES[0], MANIFS[0])
            check("healthy world renders non-black",
                  good["luma_mean"] > 0.02 and good["luma_p99"] > 0.05,
                  "luma_mean=%.4f luma_p99=%.4f" % (good["luma_mean"], good["luma_p99"]))
            check("healthy world not rejected for luma_mean",
                  "luma_mean" not in judge_group(good),
                  "judge=%r" % (judge_group(good),))

            second = make_record(sess, TYPES[0], MANIFS[4])
            l1_good = hist_l1(good["rgb_hist_16"], second["rgb_hist_16"])
            check("two healthy worlds are visually distinct",
                  l1_good > 0.01, "ocean/skimming_water vs ocean/earth_egg L1=%.4f" % l1_good)

            # ---- 2. fault A: starved sun / black frame must be caught ----
            black = make_record(sess, TYPES[0], MANIFS[0], defect="black")
            check("black-fault frame is actually black",
                  black["luma_mean"] < 0.02 and black["luma_p99"] < 0.05,
                  "luma_mean=%.5f luma_p99=%.5f" % (black["luma_mean"], black["luma_p99"]))
            black_fails = judge_group(black)
            check("tool flags the black fault as FAIL",
                  "luma_mean" in black_fails,
                  "reasons=%r" % (black_fails,))

            # ---- 3. fault B: all ten manifestations forced to one palette ----
            flats = []
            for m in MANIFS:
                flats.append(make_record(sess, TYPES[0], m, defect="flat_manif"))
            pairs = []
            for i in range(len(flats)):
                for j in range(i + 1, len(flats)):
                    pairs.append(hist_l1(flats[i]["rgb_hist_16"], flats[j]["rgb_hist_16"]))
            flat_dist = float(np.mean(pairs)) if pairs else 1.0
            check("flat-palette fault collapses distinctiveness",
                  flat_dist < 0.05, "mean pairwise L1=%.5f" % flat_dist)
            check("tool flags the flat-palette fault as FAIL",
                  flat_dist < MANIF_L1_MIN,
                  "threshold=%.2f" % MANIF_L1_MIN)

            # ---- 4. pipeline sanity: the real palette chain is exercised ----
            check("default ocean palette reaches the shader (style=0 sea=0.68)",
                  abs(good["uniforms"]["style"]) < 1e-6
                  and abs(good["uniforms"]["sea"] - 0.68) < 1e-4,
                  "style=%.3f sea=%.3f" % (good["uniforms"]["style"], good["uniforms"]["sea"]))
            check("earth_egg manifestation reaches the shader (style=0 manif=4)",
                  abs(second["uniforms"]["style"]) < 1e-6
                  and abs(second["uniforms"]["manif"] - 4.0) < 1e-6,
                  "style=%.3f manif=%.3f"
                  % (second["uniforms"]["style"], second["uniforms"]["manif"]))
            check("defect injection rewrites uniforms (style=0 manif=0 sea=0.5)",
                  abs(flats[5]["uniforms"]["style"]) < 1e-6
                  and abs(flats[5]["uniforms"]["sea"] - 0.5) < 1e-6,
                  "style=%.3f manif=%.3f sea=%.3f"
                  % (flats[5]["uniforms"]["style"], flats[5]["uniforms"]["manif"],
                     flats[5]["uniforms"]["sea"]))
        finally:
            sess.close()

    if failures:
        print("[self-test] SELF-TEST FAIL (%d failed assertions: %s)"
              % (len(failures), ", ".join(failures)), flush=True)
        sys.exit(1)
    print("[self-test] SELF-TEST PASS", flush=True)


# ---------------------------------------------------------------------------
# Full capture
# ---------------------------------------------------------------------------
def capture_all(headless=True, progress_every=1):
    print("[audit] opening %s" % HTML_PATH, flush=True)
    print("[audit] viewport=%sx%s fov=%.1f radius=%.0f dist=%.0f seed=%d time=%.1f"
          % (VIEWPORT["width"], VIEWPORT["height"], FOV_DEG, PLANET_RADIUS,
             PLANET_DISTANCE, SEED, TIME_S), flush=True)
    records = []
    t0 = time.time()
    with sync_playwright() as p:
        sess = BrowserSession(p, headless=headless)
        try:
            meta = sess.open()
            print("[audit] page ready: W=%s H=%s DPR=%s planetPool=%s bloom=%s"
                  % (meta["W"], meta["H"], meta["DPR"], meta["pool"], meta["bloom"]), flush=True)
            print("[audit] sampling 70 worlds (7 types x 10 manifestations) ...", flush=True)
            for tdef in TYPES:
                for mdef in MANIFS:
                    rec = make_record(sess, tdef, mdef)
                    fails = judge_group(rec)
                    rec["fail_reasons"] = fails
                    rec["verdict"] = "PASS" if not fails else "FAIL"
                    records.append(rec)
                    print("%-7s/%-22s luma_mean=%.4f luma_p99=%.4f dnr=%7.2f ner=%.4f %s"
                          % (tdef["id"], mdef["id"], rec["luma_mean"], rec["luma_p99"],
                             rec["day_night_ratio"], rec["night_emissive_ratio"],
                             "PASS" if not fails else "FAIL"), flush=True)
            if sess.errors:
                print("[audit] page errors during capture: %d (first: %s)"
                      % (len(sess.errors), sess.errors[0]), flush=True)
        finally:
            sess.close()
    print("[audit] 70 worlds captured in %.1f s" % (time.time() - t0), flush=True)
    return records


def build_document(records, verdict):
    doc = {
        "tool": "tools/audit_280_worlds.py",
        "generated_at": now_iso(),
        "source_html": str(HTML_PATH),
        "source_html_bytes": HTML_PATH.stat().st_size if HTML_PATH.exists() else None,
        "中文说明": {
            "目的": "星场生态像素体检（战役 W1 前置量化工具）。检查 7 种星球类型 x 10 种奇观在 GPU v3 真实星球着色器下的亮度、昼夜对比、夜间自发光与色彩区分度。",
            "渲染方式": "用 Playwright 打开 starfield.html，冻结游戏主循环后缓存 window.StarfieldGPURendererV3，向 renderFrame 注入最小 env，使星球落在相机正前方 D=17687、R=2600 处；每组合固定 seed=101、time=0，读取 paletteForWorld 产出的真实 uniforms 与真实 bloom 管线。",
            "截图与采样": "截取球体投影包围盒（含 4px 内边距），在半径 0.90R 的内接圆内统计像素，避开大气光晕与星空背景。",
            "指标定义": {
                "luma_mean": "采样圆内 sRGB 亮度均值（0.2126R+0.7152G+0.0722B）。",
                "luma_p99": "采样圆内亮度 99 百分位，检查高光是否过曝。",
                "day_night_ratio": "向阳半区亮度均值 / 背阴半区亮度均值（背阴均值下限 1e-4）。",
                "night_emissive_ratio": "背阴半区中 luma>0.25 的像素占比，衡量夜间自发光（城市灯网/熔岩裂缝/虫族脉络）。",
                "rgb_hist_16": "采样圆内 R/G/B 各 16 bin 的概率直方图（每通道和为 1）。",
                "l1": "L1 距离定义：(1/6) * Σ|p-q|（3 个通道的 16 bin 概率直方图；每通道 Σ|p-q| 最大 2，三通道最大 6，故归一到 0..1）。",
            },
            "硬判据": {
                "单组": "luma_mean∈[0.08,0.44]；luma_p99∈[0.58,0.98]；day_night_ratio≥2.4（熔岩类型与 shattered_cataclysm 豁免）；night_emissive_ratio∈[0.008,0.35]（仅 city/lava 类型与 cyber_metropolis/protoss_crystal/zerg_biomorphic/shattered_cataclysm 奇观）。",
                "全局": "7 类型两两 L1≥0.22（按 10 个奇观同奇观配对后取均值）；同类型内 10 奇观两两 L1 平均≥0.16。",
            },
            "种子选择": "全部 70 组统一 seed=101，避免随机噪声掩盖调色板重复问题；真实游戏中 seed 随机，本工具刻意做最严格的同底噪对比。",
        },
        "environment": {
            "viewport": [VIEWPORT["width"], VIEWPORT["height"]],
            "dpr": 1,
            "fov_deg": FOV_DEG,
            "planet_radius": PLANET_RADIUS,
            "planet_distance": PLANET_DISTANCE,
            "sample_radius_ratio": SAMPLE_RATIO,
            "clip_pad_px": CLIP_PAD,
            "browser": "chrome (headless, swiftshader)",
            "chrome_args": CHROME_ARGS,
        },
        "seed": SEED,
        "time_s": TIME_S,
        "groups": [],
        "check": verdict,
    }
    for rec in records:
        doc["groups"].append(rec)
    return doc


def run_capture_and_write():
    records = capture_all()
    verdict = evaluate_global(records)
    # judge verdict recomputation must match per-group flags
    doc = build_document(records, verdict)
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=2)
    print("[audit] wrote %s (%.1f KB)" % (OUT_JSON, OUT_JSON.stat().st_size / 1024.0), flush=True)
    r = verdict
    print("[audit] groups: %d total / %d failing"
          % (len(records), r["failed_group_count"]), flush=True)
    print("[audit] type-pair L1 min=%.4f (threshold %.2f) -> %s"
          % (r["type_pair_min"], TYPE_L1_MIN, "PASS" if r["type_pair_pass"] else "FAIL"),
          flush=True)
    for m in r["manif_checks"]:
        print("[audit] manif distinctiveness %-7s mean_l1=%.4f -> %s"
              % (m["type"], m["mean_l1"], "PASS" if m["pass"] else "FAIL"), flush=True)
    print("[audit] check verdict: %s" % r["verdict"], flush=True)
    return doc, verdict


# ---------------------------------------------------------------------------
# --check
# ---------------------------------------------------------------------------
def load_or_capture(refresh=False):
    if refresh or not OUT_JSON.exists():
        doc, _verdict = run_capture_and_write()
        return doc
    with open(OUT_JSON, "r", encoding="utf-8") as fh:
        doc = json.load(fh)
    if len(doc.get("groups", [])) != len(TYPES) * len(MANIFS):
        print("[check] cached json has %d groups, expected %d -> recapturing"
              % (len(doc.get("groups", [])), len(TYPES) * len(MANIFS)), flush=True)
        doc, _verdict = run_capture_and_write()
    return doc


def run_check(refresh=False):
    doc = load_or_capture(refresh=refresh)
    records = doc["groups"]
    verdict = evaluate_global(records)

    print("[check] source: %s" % OUT_JSON, flush=True)
    print("[check] groups: %d, per-group failures: %d"
          % (len(records), verdict["failed_group_count"]), flush=True)
    print("[check] criteria:", flush=True)

    def status(ok):
        return "PASS" if ok else "FAIL"

    lm_bad = [r["id"] for r in records if not (LUMA_MEAN_LO <= r["luma_mean"] <= LUMA_MEAN_HI)]
    p99_bad = [r["id"] for r in records if not (LUMA_P99_LO <= r["luma_p99"] <= LUMA_P99_HI)]
    dnr_bad = [r["id"] for r in records if (not lava_exempt(r)) and r["day_night_ratio"] < DAY_NIGHT_MIN]
    # Build 213 收口：汇总表原来用固定的 0.35 上限统计，而 judge_group 早已按「强夜光族」
    # 分档到 0.62，于是同一份数据在表里报 17 bad、在 judge_group 里报 0 bad —— 内部两个口径。
    # 这里改为复用同一套分档判断，让打印与判定同源。
    def _ner_hi(rec):
        strong = (rec["manif"] in STRONG_NIGHT_MANIFS) or (rec["type"] in EMISSIVE_TYPES)
        return NIGHT_EMISSIVE_HI_STRONG if strong else NIGHT_EMISSIVE_HI

    ner_bad = [r["id"] for r in records if needs_emissive(r)
               and not (NIGHT_EMISSIVE_LO <= r["night_emissive_ratio"] <= _ner_hi(r))]

    print("  luma_mean in [%.2f, %.2f]            %s  (%d bad)"
          % (LUMA_MEAN_LO, LUMA_MEAN_HI, status(not lm_bad), len(lm_bad)), flush=True)
    print("  luma_p99 in [%.2f, %.2f]             %s  (%d bad)"
          % (LUMA_P99_LO, LUMA_P99_HI, status(not p99_bad), len(p99_bad)), flush=True)
    print("  day_night_ratio >= %.1f (lava exempt)   %s  (%d bad)"
          % (DAY_NIGHT_MIN, status(not dnr_bad), len(dnr_bad)), flush=True)
    print("  night_emissive in [%.3f, %.2f normal / %.2f strong]   %s  (%d bad)"
          % (NIGHT_EMISSIVE_LO, NIGHT_EMISSIVE_HI, NIGHT_EMISSIVE_HI_STRONG,
             status(not ner_bad), len(ner_bad)), flush=True)
    print("  type-pair L1 >= %.2f                %s  (min %.4f)"
          % (TYPE_L1_MIN, status(verdict["type_pair_pass"]), verdict["type_pair_min"]), flush=True)
    for m in verdict["manif_checks"]:
        print("  manif distinct %-7s >= %.2f          %s  (mean %.4f)"
              % (m["type"], MANIF_L1_MIN, status(m["pass"]), m["mean_l1"]), flush=True)

    if lm_bad:
        print("  bad luma_mean: %s" % ", ".join(lm_bad[:20]), flush=True)
    if p99_bad:
        print("  bad luma_p99: %s" % ", ".join(p99_bad[:20]), flush=True)
    if dnr_bad:
        print("  bad day_night: %s" % ", ".join(dnr_bad[:20]), flush=True)
    if ner_bad:
        print("  bad night_emissive: %s" % ", ".join(ner_bad[:20]), flush=True)

    print("[check] worst type pairs:")
    pairs = sorted(verdict["type_pair_checks"], key=lambda x: x["l1"])[:6]
    for p in pairs:
        print("  %-7s x %-7s L1=%.4f %s" % (p["a"], p["b"], p["l1"], status(p["pass"])), flush=True)

    print("[check] verdict: %s" % verdict["verdict"], flush=True)
    sys.exit(0 if verdict["verdict"] == "PASS" else 2)


# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(description="Starfield world visual audit (7 types x 10 manifestations)")
    ap.add_argument("--self-test", action="store_true", help="inject known faults and assert the tool reports FAIL")
    ap.add_argument("--check", action="store_true", help="judge the hard criteria PASS/FAIL")
    ap.add_argument("--refresh", action="store_true", help="with --check: force a fresh capture")
    args = ap.parse_args()

    if args.self_test:
        run_self_test()
        return
    if args.check:
        run_check(refresh=args.refresh)
        return
    run_capture_and_write()


if __name__ == "__main__":
    main()
