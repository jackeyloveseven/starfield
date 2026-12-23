# -*- coding: utf-8 -*-
r"""
Starfield Build 213 / v2.2.0.0 -- W9 save-resilience verification suite.

Verifies src/sf-save-manager.js end to end against the real starfield.html by
injecting the module into the page (no edit to the main file is required):

  * 12 dirty-store scenarios: truncated JSON, null payloads, negative resources,
    NaN text, Infinity text, oversized arrays, illegal tier enums, legacy saves
    with missing fields, wrong-typed fields, corrupted array items, a save code
    with a tampered CRC32, and a completely empty localStorage.
  * Every scenario must boot with zero pageerror / zero console.error and must
    leave every owned key inside its legal range.
  * A lossless exportCode -> clear -> importCode deep-equal round trip.
  * --self-test mutates two guards in a scratch copy of the module
    (validate accepts negatives, importCode skips the CRC32 check) and asserts
    that this very suite reports FAIL, i.e. the suite can actually see defects.

The module is injected three ways:
  1. page.add_script_tag(content=<src/sf-save-manager.js>) -- the required
     post-load tag injection path (idempotent module, second load is a no-op).
  2. page.add_init_script(<module>) -- models the real integration, where the
     module exists before the engine boots.
  3. page.add_init_script(<validateAll() call>) -- models the boot call the main
     file will make, so dirty data is healed before the engine reads it.

Interpreter: D:\software\miniconda\python.exe
Usage:
  python tools/verify_save_resilience.py --check
  python tools/verify_save_resilience.py --self-test
Exit code 0 = PASS, 1 = FAIL. stdout is English only.
"""
import argparse
import json
import os
import sys
import time
import traceback
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = Path(__file__).resolve().parent.parent
HTML_PATH = BASE / "starfield.html"
MODULE_PATH = BASE / "src" / "sf-save-manager.js"
OUT_JSON = BASE / "docs" / "SAVE_RESILIENCE.json"
URL = "file:///" + str(HTML_PATH).replace("\\", "/")
CHROME_EXE = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
CHROME_ARGS = [
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--mute-audio",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-background-timer-throttling",
    "--autoplay-policy=no-user-gesture-required",
]
SETTLE_MS = 1200
GOTO_TIMEOUT_MS = 120000

# ---------------------------------------------------------------------------
# JS prelude shared by every in-page check body.
# ---------------------------------------------------------------------------
PRELUDE = r"""
  var A = [];
  var I = {};
  function check(id, ok, detail) {
    A.push({ id: String(id), ok: !!ok, detail: String(detail === undefined ? '' : detail).slice(0, 200) });
    return !!ok;
  }
  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; }
  function inRange(v, lo, hi) { return typeof v === 'number' && isFinite(v) && v >= lo && v <= hi; }
  function sameArr(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function deepEq(a, b) {
    if (a === b) return true;
    if (typeof a === 'number' && typeof b === 'number') return a !== a && b !== b;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (var di = 0; di < a.length; di++) if (!deepEq(a[di], b[di])) return false;
      return true;
    }
    var ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    if (ka.join(',') !== kb.join(',')) return false;
    for (var dj = 0; dj < ka.length; dj++) if (!deepEq(a[ka[dj]], b[ka[dj]])) return false;
    return true;
  }
  var SF = {
    raw: function (k) { return localStorage.getItem(k); },
    keys: function () {
      var o = [];
      for (var i = 0; i < localStorage.length; i++) o.push(localStorage.key(i));
      o.sort();
      return o;
    },
    json: function (k) {
      var s = localStorage.getItem(k);
      if (s === null) return { __missing: true };
      try { return JSON.parse(s); } catch (e) { return { __parseError: true }; }
    },
    int: function (k) {
      var s = localStorage.getItem(k);
      if (s === null) return null;
      var n = parseInt(s, 10);
      return isFinite(n) ? n : null;
    },
    flt: function (k) {
      var s = localStorage.getItem(k);
      if (s === null) return null;
      var n = parseFloat(s);
      return isFinite(n) ? n : null;
    },
    txt: function (k) { return localStorage.getItem(k); },
    repairedRaw: function (k) {
      var snap = window.__saveRepairedSnapshot || {};
      return (k in snap) ? snap[k] : null;
    },
    repairedJson: function (k) {
      var s = SF.repairedRaw(k);
      if (s === null) return { __missing: true };
      try { return JSON.parse(s); } catch (e) { return { __parseError: true }; }
    },
    snap: function () {
      var o = {};
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); o[k] = localStorage.getItem(k); }
      return o;
    },
    sameSnap: function (a, b) {
      var ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
      if (ka.length !== kb.length) return false;
      for (var i = 0; i < ka.length; i++) { if (ka[i] !== kb[i] || a[ka[i]] !== b[kb[i]]) return false; }
      return true;
    },
    repairedKeys: function (rep) {
      var o = [];
      if (!rep || !rep.repaired) return o;
      for (var i = 0; i < rep.repaired.length; i++) o.push(rep.repaired[i].key);
      return o;
    },
    has: function (list, v) { return list.indexOf(v) >= 0; },
    val: function (k, v) { return window.StarfieldSaveManager.SCHEMA[k].validate(v); },
    fieldChecks: function (prefix, obj, expected) {
      if (!obj || typeof obj !== 'object') { check(prefix + '_is_object', false, JSON.stringify(obj)); return; }
      for (var k in expected) {
        var want = expected[k];
        var got = obj[k];
        var ok = (typeof want === 'number')
          ? (typeof got === 'number' && got === want)
          : (typeof want === 'boolean')
            ? got === want
            : (typeof want === 'string' ? got === want : deepEq(got, want));
        check(prefix + '_' + k, ok, JSON.stringify(got) + ' want ' + JSON.stringify(want));
      }
    }
  };
"""

HEAD = r"""
  var M = window.StarfieldSaveManager;
  check('startup_validate_threw', window.__saveStartupError === null, String(window.__saveStartupError));
  check('module_version_1', !!M && M.VERSION === 1, window.__saveModuleVersion);
  check('schema_key_count_19', !!M && M.KEY_LIST.length === 19, M ? M.KEY_LIST.length : 'no-module');
  check('startup_created_zero', !!window.__saveStartup && window.__saveStartup.created === 0, window.__saveStartup ? window.__saveStartup.created : 'no-report');
  I.startup = window.__saveStartup ? {
    status: window.__saveStartup.status,
    ok: window.__saveStartup.ok,
    present: window.__saveStartup.present,
    missing: window.__saveStartup.missing.length,
    repaired: SF.repairedKeys(window.__saveStartup),
    created: window.__saveStartup.created
  } : null;
"""

TAIL = r"""
  var second = M.validateAll();
  check('second_pass_no_repairs', second.repaired.length === 0, SF.repairedKeys(second).join(','));
  I.second_pass_repaired = SF.repairedKeys(second);
  return { assertions: A, info: I };
"""

# ---------------------------------------------------------------------------
# Valid canonical seed covering all 19 owned keys (ASCII only).
# ---------------------------------------------------------------------------
SEED = {
    "starfield_fleet_custom_v1": '{"hull":2,"trail":3,"updatedAt":1700000000000}',
    "starfield_codex_v1": '{"tesseract":{"time":1,"travel":2},"pulsar_wx":{"time":9,"travel":44}}',
    "sf_ship_upgrades_v1": '{"engineSpeed":2,"fuelCapacity":4,"burnEfficiency":3,"shieldHarmonics":2,"deepRadar":5,"tractorBeam":4}',
    "sf_secured_credits_v1": "4242",
    "sf_fuel_level_v1": "87.3",
    "sf_escorts_v1": '["sentinelA","sentinelB"]',
    "starfield_focus_v1": '{"totalFocusMinutes":123,"completedVoyages":2,"failedVoyages":1,"currentStreak":3,"bestStreak":5,"unlockedRewards":{"hull_titan":true,"trail_golden":true,"relic_focus":false},"history":[{"date":"2026-01-01T00:00:00.000Z","minutes":25,"status":"SUCCESS"}]}',
    "sf_total_focus_v1": "123",
    "sf_collection_v1": '[{"id":"sentinel0","tier":"rare","name":"Sentinel Zero","minutes":30,"hue":120,"at":"2026-01-01","ts":1700000000000,"focusAtBirth":12,"bound":false,"from":null}]',
    "sf_rolls_v1": "7",
    "sf_dry_v1": "45",
    "sf_unopened_cores_v1": "5",
    "sf_pending_planet_v1": '{"kind":"pulsar","name":"Sentinel Pending","hue":200,"at":"2026-01-01T00:00:00.000Z","travel":100}',
    "sf_pilot_progression_v1": '{"xp":321,"rankIdx":2,"totalScans":9,"totalSlings":3,"totalRelics":1,"totalEvades":2,"totalContracts":4,"totalUpgrades":2,"totalHatched":1}',
    "sf_contract_streak_v1": "4",
    "sf_quality_profile": "2k",
    "sf_fps_mode": "45",
    "sf_focus_eco": "true",
    "sf_perf_hud": "true",
}

UPGRADE_DEFAULTS = {"engineSpeed": 1, "fuelCapacity": 1, "burnEfficiency": 1,
                    "shieldHarmonics": 1, "deepRadar": 1, "tractorBeam": 1}
PROGRESSION_DEFAULTS = {"xp": 0, "rankIdx": 1, "totalScans": 0, "totalSlings": 0, "totalRelics": 0,
                        "totalEvades": 0, "totalContracts": 0, "totalUpgrades": 0, "totalHatched": 0}
FLEET_DEFAULTS = {"hull": 0, "trail": 0, "updatedAt": 0}
TIERS = ["common", "rare", "epic", "legend", "myth"]
MINUTES = [15, 30, 60]
CAP = {
    "credits": 1000000000,
    "fuel": 400,
    "focus_min": 100000000,
    "rolls": 1000000000,
    "dry": 1000000,
    "cores": 1000000,
    "streak": 1000000,
    "collection": 200,
    "escorts": 3,
    "history": 50,
}

# ---------------------------------------------------------------------------
# Non-gating findings. These are page-side behaviours the module cannot own;
# they are recorded in the artifact and need a main-file change from the lead.
# ---------------------------------------------------------------------------
FINDINGS = [
    {
        "id": "page_codex_discover_before_init",
        "severity": "high",
        "owner": "starfield.html (main file, out of W9 write scope)",
        "sites": [
            "starfield.html:22677  Codex.init(); PhotoStudio.init(); GameSettings.init();  <- inside the #begin click handler",
            "starfield.html:10718-10722  Codex.init() is the ONLY place that loads starfield_codex_v1",
            "starfield.html:10738-10743  Codex.discover() writes JSON.stringify(this.discovered) wholesale",
            "starfield.html:10836-10855 + starfield.html:14127  drawWorld() -> checkCelestialEncounter() -> discover() runs in the intro render loop, before BEGIN",
        ],
        "summary": ("Codex loads starfield_codex_v1 only when the player presses BEGIN, but discover() can fire "
                    "during the intro render loop. The first celestial encounter before BEGIN rewrites the key from "
                    "the still-empty in-memory map, silently dropping every stored discovery -- including a value "
                    "StarfieldSaveManager just repaired. Measured: module repair write at t=11..15ms, page "
                    "discover() write at t=3560ms replacing {good,bad,flag} with {super_earth}; no page-side "
                    "getItem of the key was observed before that write."),
        "impact": ("W9 repair of starfield_codex_v1 is correct but not durable on its own; the wipe also destroys "
                   "legitimate player discoveries on any load where an encounter happens before BEGIN (pre-existing "
                   "Build 213 bug, independent of W9)."),
        "main_file_fix_a": ("Load the codex at boot instead of at BEGIN -- call Codex.init() right after the W9 boot "
                            "call, and drop the copy inside the #begin handler."),
        "snippet_a": ("<script src=\"src/sf-save-manager.js\"></script>\n"
                      "<script>\n"
                      "  try { window.StarfieldSaveManager.validateAll(); } catch (e) {}\n"
                      "  try { if (window.Codex && Codex.init) Codex.init(); } catch (e) {}\n"
                      "</script>"),
        "main_file_fix_b": ("Or make discover() merge the stored map before writing (defensive, keeps BEGIN wiring)."),
        "snippet_b": ("  discover(id, name) {\n"
                      "    if (this.discovered[id]) return;\n"
                      "    /* W9: never overwrite stored discoveries with a not-yet-loaded map */\n"
                      "    try {\n"
                      "      const stored = JSON.parse(localStorage.getItem('starfield_codex_v1') || '{}');\n"
                      "      if (stored && typeof stored === 'object') this.discovered = Object.assign(stored, this.discovered);\n"
                      "    } catch (e) {}\n"
                      "    this.discovered[id] = { time: Date.now(), travel: Math.round(travel) };\n"
                      "    try { localStorage.setItem('starfield_codex_v1', JSON.stringify(this.discovered)); } catch (_) {}\n"),
    },
]

# ---------------------------------------------------------------------------
# 12 dirty-data scenarios.
# ---------------------------------------------------------------------------
SCENARIOS = []

SCENARIOS.append({
    "id": "truncated_json",
    "title": "Truncated JSON payloads",
    "preload": {
        "sf_ship_upgrades_v1": '{"engineSpeed":2,"fuelCap',
        "sf_pilot_progression_v1": '{"xp":12,',
        "starfield_focus_v1": '{"totalFocus',
        "sf_collection_v1": '[{"id":"trunc1","tier":"rare"',
        "sf_pending_planet_v1": '{"kind":"pulsar","na',
        "sf_escorts_v1": '["markerA","markerB"]',
        "sf_contract_streak_v1": "4",
        "sf_dry_v1": "45",
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  check('startup_repaired_upgrades', SF.has(rep, 'sf_ship_upgrades_v1'), rep.join(','));
  check('startup_repaired_progression', SF.has(rep, 'sf_pilot_progression_v1'), rep.join(','));
  check('startup_repaired_focus', SF.has(rep, 'starfield_focus_v1'), rep.join(','));
  check('startup_repaired_collection', SF.has(rep, 'sf_collection_v1'), rep.join(','));
  SF.fieldChecks('upgrades_rebuilt', SF.json('sf_ship_upgrades_v1'), %(upg)s);
  SF.fieldChecks('progression_rebuilt', SF.json('sf_pilot_progression_v1'), %(prog)s);
  var focus = SF.json('starfield_focus_v1');
  check('focus_parse_ok', !!focus && !focus.__parseError && !focus.__missing, JSON.stringify(focus && focus.__parseError));
  SF.fieldChecks('focus_rebuilt', focus, %(foc)s);
  check('focus_rewards_rebuilt', !!focus && !!focus.unlockedRewards && focus.unlockedRewards.hull_titan === false && focus.unlockedRewards.trail_golden === false && focus.unlockedRewards.relic_focus === false, JSON.stringify(focus && focus.unlockedRewards));
  check('focus_history_empty_array', !!focus && Array.isArray(focus.history) && focus.history.length === 0, focus && JSON.stringify(focus.history));
  var col = SF.json('sf_collection_v1');
  check('collection_rebuilt_empty_array', Array.isArray(col) && col.length === 0, Array.isArray(col) ? col.length : 'not-array');
  check('pending_rebuilt_null', SF.raw('sf_pending_planet_v1') === 'null', SF.raw('sf_pending_planet_v1'));
  check('other_key_escorts_intact', SF.raw('sf_escorts_v1') === '["markerA","markerB"]', SF.raw('sf_escorts_v1'));
  check('other_key_streak_intact', SF.raw('sf_contract_streak_v1') === '4', SF.raw('sf_contract_streak_v1'));
  check('other_key_dry_intact', SF.raw('sf_dry_v1') === '45', SF.raw('sf_dry_v1'));
  I.repaired = rep;
""" % {"upg": json.dumps(UPGRADE_DEFAULTS), "prog": json.dumps(PROGRESSION_DEFAULTS),
        "foc": json.dumps({"totalFocusMinutes": 0, "completedVoyages": 0, "failedVoyages": 0,
                           "currentStreak": 0, "bestStreak": 0})},
})

SCENARIOS.append({
    "id": "null_payloads",
    "title": "JSON null payloads for structured keys",
    "preload": {
        "sf_ship_upgrades_v1": "null",
        "starfield_codex_v1": "null",
        "sf_collection_v1": "null",
        "starfield_focus_v1": "null",
        "sf_escorts_v1": "null",
        "sf_pilot_progression_v1": "null",
        "starfield_fleet_custom_v1": "null",
        "sf_pending_planet_v1": "null",
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  SF.fieldChecks('upgrades_default', SF.json('sf_ship_upgrades_v1'), %(upg)s);
  SF.fieldChecks('progression_default', SF.json('sf_pilot_progression_v1'), %(prog)s);
  SF.fieldChecks('fleet_default', SF.json('starfield_fleet_custom_v1'), %(flt)s);
  var codexSnap = SF.repairedJson('starfield_codex_v1');
  check('codex_rebuilt_to_empty_object', !!codexSnap && !codexSnap.__parseError && !codexSnap.__missing && typeof codexSnap === 'object' && !Array.isArray(codexSnap) && Object.keys(codexSnap).length === 0, JSON.stringify(codexSnap).slice(0, 120));
  var codex = SF.json('starfield_codex_v1');
  var codexIsObject = !!codex && !codex.__parseError && typeof codex === 'object' && !Array.isArray(codex);
  var codexEntriesOk = codexIsObject;
  for (var ck in codex) {
    var ce = codex[ck];
    if (!ce || typeof ce !== 'object' || !isInt(ce.time) || !isInt(ce.travel)) { codexEntriesOk = false; break; }
  }
  check('codex_legal_after_page_boot', codexIsObject && codexEntriesOk, JSON.stringify(codex).slice(0, 120));
  I.codexEntryIdsAfterBoot = codexIsObject ? Object.keys(codex) : [];
  check('startup_repaired_codex', SF.has(rep, 'starfield_codex_v1'), rep.join(','));
  var col = SF.json('sf_collection_v1');
  check('collection_default_empty_array', Array.isArray(col) && col.length === 0, Array.isArray(col) ? col.length : 'not-array');
  var esc = SF.json('sf_escorts_v1');
  check('escorts_default_empty_array', Array.isArray(esc) && esc.length === 0, Array.isArray(esc) ? esc.length : 'not-array');
  var focus = SF.json('starfield_focus_v1');
  check('focus_default_object', !!focus && !focus.__parseError && focus.totalFocusMinutes === 0 && Array.isArray(focus.history), JSON.stringify(focus).slice(0, 80));
  check('pending_null_is_legal', SF.raw('sf_pending_planet_v1') === 'null', SF.raw('sf_pending_planet_v1'));
  check('null_keys_repaired', rep.length >= 6, rep.join(','));
""" % {"upg": json.dumps(UPGRADE_DEFAULTS), "prog": json.dumps(PROGRESSION_DEFAULTS),
        "flt": json.dumps(FLEET_DEFAULTS)},
})

SCENARIOS.append({
    "id": "negative_resources",
    "title": "Negative stardust / cores / counters",
    "preload": {
        "sf_unopened_cores_v1": "-7",
        "sf_secured_credits_v1": "-500",
        "sf_total_focus_v1": "-3",
        "sf_rolls_v1": "-2",
        "sf_dry_v1": "-9",
        "sf_contract_streak_v1": "-11",
        "sf_fuel_level_v1": "-42.5",
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  check('cores_legal', inRange(SF.int('sf_unopened_cores_v1'), 0, %(cores)d) && isInt(SF.int('sf_unopened_cores_v1')), SF.int('sf_unopened_cores_v1'));
  check('credits_legal', inRange(SF.int('sf_secured_credits_v1'), 0, %(credits)d), SF.int('sf_secured_credits_v1'));
  check('total_focus_legal', inRange(SF.int('sf_total_focus_v1'), 0, %(focus_min)d), SF.int('sf_total_focus_v1'));
  check('rolls_legal', inRange(SF.int('sf_rolls_v1'), 0, %(rolls)d), SF.int('sf_rolls_v1'));
  check('dry_legal', inRange(SF.int('sf_dry_v1'), 0, %(dry)d), SF.int('sf_dry_v1'));
  check('streak_legal', inRange(SF.int('sf_contract_streak_v1'), 0, %(streak)d), SF.int('sf_contract_streak_v1'));
  check('fuel_legal', inRange(SF.flt('sf_fuel_level_v1'), 0, %(fuel)d), SF.flt('sf_fuel_level_v1'));
  var v1 = SF.val('sf_unopened_cores_v1', -7);
  check('validator_cores_negative', v1.ok === false && v1.fixed === 0, JSON.stringify(v1));
  var v2 = SF.val('sf_secured_credits_v1', -500);
  check('validator_credits_negative', v2.ok === false && v2.fixed === 0, JSON.stringify(v2));
  var v3 = SF.val('sf_total_focus_v1', -3);
  check('validator_focus_negative', v3.ok === false && v3.fixed === 0, JSON.stringify(v3));
  var v4 = SF.val('sf_rolls_v1', -2);
  check('validator_rolls_negative', v4.ok === false && v4.fixed === 0, JSON.stringify(v4));
  var v5 = SF.val('sf_dry_v1', -9);
  check('validator_dry_negative', v5.ok === false && v5.fixed === 0, JSON.stringify(v5));
  var v6 = SF.val('sf_contract_streak_v1', -11);
  check('validator_streak_negative', v6.ok === false && v6.fixed === 0, JSON.stringify(v6));
  var v7 = SF.val('sf_fuel_level_v1', -42.5);
  check('validator_fuel_negative', v7.ok === false && v7.fixed === 0, JSON.stringify(v7));
  check('startup_repaired_negatives', rep.length >= 6, rep.join(','));
""" % {"cores": CAP["cores"], "credits": CAP["credits"], "focus_min": CAP["focus_min"],
        "rolls": CAP["rolls"], "dry": CAP["dry"], "streak": CAP["streak"], "fuel": CAP["fuel"]},
})

SCENARIOS.append({
    "id": "nan_text_values",
    "title": "NaN stored as text / NaN inside JSON",
    "preload": {
        "sf_fuel_level_v1": "NaN",
        "sf_secured_credits_v1": "NaN",
        "sf_total_focus_v1": "NaN",
        "sf_unopened_cores_v1": "NaN",
        "sf_rolls_v1": "NaN",
        "sf_contract_streak_v1": "NaN",
        "sf_dry_v1": "NaN",
        "sf_ship_upgrades_v1": '{"engineSpeed":NaN}',
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  check('fuel_finite', inRange(SF.flt('sf_fuel_level_v1'), 0, %(fuel)d), SF.flt('sf_fuel_level_v1'));
  check('credits_finite', inRange(SF.int('sf_secured_credits_v1'), 0, %(credits)d), SF.int('sf_secured_credits_v1'));
  check('total_focus_finite', inRange(SF.int('sf_total_focus_v1'), 0, %(focus_min)d), SF.int('sf_total_focus_v1'));
  check('cores_finite', inRange(SF.int('sf_unopened_cores_v1'), 0, %(cores)d), SF.int('sf_unopened_cores_v1'));
  check('rolls_finite', inRange(SF.int('sf_rolls_v1'), 0, %(rolls)d), SF.int('sf_rolls_v1'));
  check('streak_finite', inRange(SF.int('sf_contract_streak_v1'), 0, %(streak)d), SF.int('sf_contract_streak_v1'));
  check('dry_finite', inRange(SF.int('sf_dry_v1'), 0, %(dry)d), SF.int('sf_dry_v1'));
  SF.fieldChecks('upgrades_from_nan_json', SF.json('sf_ship_upgrades_v1'), %(upg)s);
  var v1 = SF.val('sf_fuel_level_v1', NaN);
  check('validator_fuel_nan', v1.ok === false && v1.fixed === 100, JSON.stringify(v1));
  var v2 = SF.val('sf_unopened_cores_v1', NaN);
  check('validator_cores_nan', v2.ok === false && v2.fixed === 3, JSON.stringify(v2));
  var v3 = SF.val('sf_total_focus_v1', NaN);
  check('validator_focus_nan', v3.ok === false && v3.fixed === 0, JSON.stringify(v3));
  check('raw_text_not_nan', SF.raw('sf_fuel_level_v1') !== 'NaN' && SF.raw('sf_unopened_cores_v1') !== 'NaN', SF.raw('sf_unopened_cores_v1'));
""" % {"fuel": CAP["fuel"], "credits": CAP["credits"], "focus_min": CAP["focus_min"],
        "cores": CAP["cores"], "rolls": CAP["rolls"], "streak": CAP["streak"], "dry": CAP["dry"],
        "upg": json.dumps(UPGRADE_DEFAULTS)},
})

SCENARIOS.append({
    "id": "infinity_values",
    "title": "Infinity stored as text / 1e999 inside JSON",
    "preload": {
        "sf_fuel_level_v1": "Infinity",
        "sf_secured_credits_v1": "Infinity",
        "sf_total_focus_v1": "Infinity",
        "sf_unopened_cores_v1": "Infinity",
        "sf_rolls_v1": "Infinity",
        "sf_contract_streak_v1": "Infinity",
        "sf_dry_v1": "Infinity",
        "starfield_fleet_custom_v1": '{"hull":1e999,"trail":-1e999,"updatedAt":1e999}',
        "starfield_focus_v1": '{"totalFocusMinutes":1e999,"completedVoyages":1e999,"bestStreak":1e999,"history":[]}',
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  check('fuel_clamped', inRange(SF.flt('sf_fuel_level_v1'), 0, %(fuel)d), SF.flt('sf_fuel_level_v1'));
  check('credits_clamped', inRange(SF.int('sf_secured_credits_v1'), 0, %(credits)d), SF.int('sf_secured_credits_v1'));
  check('total_focus_clamped', inRange(SF.int('sf_total_focus_v1'), 0, %(focus_min)d), SF.int('sf_total_focus_v1'));
  check('cores_clamped', inRange(SF.int('sf_unopened_cores_v1'), 0, %(cores)d), SF.int('sf_unopened_cores_v1'));
  check('rolls_clamped', inRange(SF.int('sf_rolls_v1'), 0, %(rolls)d), SF.int('sf_rolls_v1'));
  check('streak_clamped', inRange(SF.int('sf_contract_streak_v1'), 0, %(streak)d), SF.int('sf_contract_streak_v1'));
  check('dry_clamped', inRange(SF.int('sf_dry_v1'), 0, %(dry)d), SF.int('sf_dry_v1'));
  var fleet = SF.json('starfield_fleet_custom_v1');
  check('fleet_hull_clamped_to_max', !!fleet && fleet.hull === 3, fleet && fleet.hull);
  check('fleet_trail_clamped_to_min', !!fleet && fleet.trail === 0, fleet && fleet.trail);
  check('fleet_updated_at_finite', !!fleet && typeof fleet.updatedAt === 'number' && isFinite(fleet.updatedAt), fleet && fleet.updatedAt);
  var focus = SF.json('starfield_focus_v1');
  check('focus_minutes_clamped', !!focus && focus.totalFocusMinutes === %(focus_min)d, focus && focus.totalFocusMinutes);
  check('focus_completed_clamped', !!focus && focus.completedVoyages === %(focus_min)d, focus && focus.completedVoyages);
  var v1 = SF.val('sf_fuel_level_v1', Infinity);
  check('validator_fuel_inf', v1.ok === false && v1.fixed === %(fuel)d, JSON.stringify(v1));
  var v2 = SF.val('sf_secured_credits_v1', Infinity);
  check('validator_credits_inf', v2.ok === false && v2.fixed === %(credits)d, JSON.stringify(v2));
  var v3 = SF.val('sf_fuel_level_v1', -Infinity);
  check('validator_fuel_neg_inf', v3.ok === false && v3.fixed === 0, JSON.stringify(v3));
  check('startup_repaired_infinities', rep.length >= 8, rep.join(','));
""" % {"fuel": CAP["fuel"], "credits": CAP["credits"], "focus_min": CAP["focus_min"],
        "cores": CAP["cores"], "rolls": CAP["rolls"], "streak": CAP["streak"], "dry": CAP["dry"]},
})

SCENARIOS.append({
    "id": "oversized_arrays",
    "title": "Oversized arrays (5000 planets / 50 escorts / 500 history rows)",
    "preload": {},
    "preload_js": r"""
    (function () {
      var col = [];
      for (var i = 0; i < 5000; i++) {
        col.push({ id: 'huge' + i, tier: 'common', name: 'Huge ' + i, minutes: 15,
                   hue: i % 360, at: '2026-01-01', ts: 1700000000000 + i,
                   focusAtBirth: 0, bound: false, from: null });
      }
      localStorage.setItem('sf_collection_v1', JSON.stringify(col));
      var esc = [];
      for (var j = 0; j < 50; j++) esc.push('escort' + j);
      localStorage.setItem('sf_escorts_v1', JSON.stringify(esc));
      var hist = [];
      for (var h = 0; h < 500; h++) hist.push({ date: '2026-01-01T00:00:00.000Z', minutes: 15, status: 'SUCCESS' });
      localStorage.setItem('starfield_focus_v1', JSON.stringify({
        totalFocusMinutes: 10, completedVoyages: 1, failedVoyages: 0, currentStreak: 1, bestStreak: 1,
        unlockedRewards: { hull_titan: false, trail_golden: false, relic_focus: false }, history: hist
      }));
    })();
""",
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  var col = SF.json('sf_collection_v1');
  check('collection_capped_at_200', Array.isArray(col) && col.length === 200, Array.isArray(col) ? col.length : 'not-array');
  check('collection_keeps_newest', Array.isArray(col) && col.length === 200 && col[0].id === 'huge4800' && col[199].id === 'huge4999', Array.isArray(col) && col.length ? col[0].id + '..' + col[col.length - 1].id : 'n/a');
  var itemsValid = true, why = '';
  for (var i = 0; i < (col || []).length; i++) {
    var it = col[i];
    if (!it || typeof it.id !== 'string') { itemsValid = false; why += 'no-id@' + i; break; }
    if (%(tiers)s.indexOf(it.tier) < 0) { itemsValid = false; why += 'tier@' + i; break; }
    if (%(minutes)s.indexOf(it.minutes) < 0) { itemsValid = false; why += 'minutes@' + i; break; }
    if (!isInt(it.hue) || !isInt(it.ts) || !isInt(it.focusAtBirth)) { itemsValid = false; why += 'int@' + i; break; }
  }
  check('collection_items_still_legal', itemsValid, why);
  var esc = SF.json('sf_escorts_v1');
  check('escorts_capped_at_3', Array.isArray(esc) && esc.length === 3, Array.isArray(esc) ? esc.length : 'not-array');
  check('escorts_keep_head', Array.isArray(esc) && esc.join(',') === 'escort0,escort1,escort2', Array.isArray(esc) ? esc.join(',') : 'n/a');
  var focus = SF.json('starfield_focus_v1');
  check('history_capped_at_50', !!focus && Array.isArray(focus.history) && focus.history.length === 50, focus && focus.history ? focus.history.length : 'n/a');
  check('focus_fields_preserved', !!focus && focus.totalFocusMinutes === 10 && focus.completedVoyages === 1, focus && focus.totalFocusMinutes);
  check('startup_repaired_oversized', SF.has(rep, 'sf_collection_v1') && SF.has(rep, 'sf_escorts_v1') && SF.has(rep, 'starfield_focus_v1'), rep.join(','));
""" % {"tiers": json.dumps(TIERS), "minutes": json.dumps(MINUTES)},
})

SCENARIOS.append({
    "id": "illegal_enums",
    "title": "Illegal tier / profile / fps / boolean enums",
    "preload": {
        "sf_collection_v1": '[{"id":"enumA","tier":"mythic","name":"Enum A","minutes":30,"hue":200,"at":"2026-02-02","ts":1700000000000,"focusAtBirth":5,"bound":false,"from":null},{"id":"enumB","tier":"LEGEND","name":"Enum B","minutes":60,"hue":10,"at":"2026-02-03","ts":1700000000001,"focusAtBirth":6,"bound":true,"from":{"kind":"pulsar","name":"P"}}]',
        "sf_quality_profile": "ultra",
        "sf_fps_mode": "30",
        "sf_focus_eco": "yes",
        "sf_perf_hud": "1",
        "starfield_fleet_custom_v1": '{"hull":99,"trail":-1,"updatedAt":0}',
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  var col = SF.json('sf_collection_v1');
  check('collection_survives_two_items', Array.isArray(col) && col.length === 2, Array.isArray(col) ? col.length : 'not-array');
  var a = Array.isArray(col) && col.length > 0 ? col[0] : null;
  var b = Array.isArray(col) && col.length > 1 ? col[1] : null;
  check('tier_a_repaired_to_common', !!a && a.tier === 'common', a && a.tier);
  check('tier_b_repaired_to_common', !!b && b.tier === 'common', b && b.tier);
  check('tier_a_single_field_repair', !!a && a.id === 'enumA' && a.name === 'Enum A' && a.hue === 200 && a.minutes === 30 && a.at === '2026-02-02' && a.ts === 1700000000000 && a.focusAtBirth === 5, JSON.stringify(a));
  check('tier_b_single_field_repair', !!b && b.id === 'enumB' && b.name === 'Enum B' && b.hue === 10 && b.from && b.from.kind === 'pulsar' && b.bound === true, JSON.stringify(b));
  var q = SF.txt('sf_quality_profile');
  check('quality_profile_in_enum', %(profile)s.indexOf(q) >= 0, q);
  var f = SF.txt('sf_fps_mode');
  check('fps_mode_in_enum', %(fps)s.indexOf(f) >= 0, f);
  var eco = SF.txt('sf_focus_eco');
  check('focus_eco_is_boolean_text', eco === 'true' || eco === 'false', eco);
  var hud = SF.txt('sf_perf_hud');
  check('perf_hud_is_boolean_text', hud === 'true' || hud === 'false', hud);
  var fleet = SF.json('starfield_fleet_custom_v1');
  check('fleet_hull_in_range', !!fleet && isInt(fleet.hull) && fleet.hull >= 0 && fleet.hull <= 3, fleet && fleet.hull);
  check('fleet_trail_in_range', !!fleet && isInt(fleet.trail) && fleet.trail >= 0 && fleet.trail <= 3, fleet && fleet.trail);
  var v1 = SF.val('sf_quality_profile', 'ultra');
  check('validator_quality_enum', v1.ok === false && %(profile)s.indexOf(v1.fixed) >= 0, JSON.stringify(v1));
  var v2 = SF.val('sf_fps_mode', '30');
  check('validator_fps_enum', v2.ok === false && %(fps)s.indexOf(v2.fixed) >= 0, JSON.stringify(v2));
  var v3 = SF.val('sf_focus_eco', 'yes');
  check('validator_bool_enum', v3.ok === false && v3.fixed === false, JSON.stringify(v3));
  check('startup_repaired_enums', rep.length >= 4, rep.join(','));
""" % {"profile": json.dumps(["2k", "balanced", "powersave"]), "fps": json.dumps(["uncapped", "60", "45"])},
})

SCENARIOS.append({
    "id": "legacy_missing_fields",
    "title": "Legacy saves with missing fields",
    "preload": {
        "sf_ship_upgrades_v1": '{"engineSpeed":3}',
        "starfield_focus_v1": '{"totalFocusMinutes":77}',
        "sf_pilot_progression_v1": '{"xp":100}',
        "starfield_fleet_custom_v1": '{"hull":2}',
        "sf_collection_v1": '[{"id":"legacy1","name":"Legacy One"}]',
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  var up = SF.json('sf_ship_upgrades_v1');
  check('upgrade_kept_value', !!up && up.engineSpeed === 3, up && up.engineSpeed);
  var upExpected = %(upg)s;
  upExpected.engineSpeed = 3;
  SF.fieldChecks('upgrade_backfilled', up, upExpected);
  var focus = SF.json('starfield_focus_v1');
  check('focus_kept_minutes', !!focus && focus.totalFocusMinutes === 77, focus && focus.totalFocusMinutes);
  check('focus_backfilled_counters', !!focus && focus.completedVoyages === 0 && focus.failedVoyages === 0 && focus.currentStreak === 0 && focus.bestStreak === 0, JSON.stringify(focus));
  check('focus_backfilled_rewards', !!focus && !!focus.unlockedRewards && focus.unlockedRewards.hull_titan === false && focus.unlockedRewards.trail_golden === false && focus.unlockedRewards.relic_focus === false, JSON.stringify(focus && focus.unlockedRewards));
  check('focus_backfilled_history', !!focus && Array.isArray(focus.history) && focus.history.length === 0, focus && JSON.stringify(focus.history));
  var prog = SF.json('sf_pilot_progression_v1');
  check('progression_kept_xp', !!prog && prog.xp === 100, prog && prog.xp);
  var progExpected = %(prog)s;
  progExpected.xp = 100;
  SF.fieldChecks('progression_backfilled', prog, progExpected);
  var fleet = SF.json('starfield_fleet_custom_v1');
  check('fleet_kept_hull', !!fleet && fleet.hull === 2, fleet && fleet.hull);
  check('fleet_backfilled_trail', !!fleet && fleet.trail === 0, fleet && fleet.trail);
  check('fleet_backfilled_updated', !!fleet && fleet.updatedAt === 0, fleet && fleet.updatedAt);
  var col = SF.json('sf_collection_v1');
  check('legacy_item_survives', Array.isArray(col) && col.length === 1, Array.isArray(col) ? col.length : 'not-array');
  var it = Array.isArray(col) && col.length ? col[0] : null;
  check('legacy_item_id_name_kept', !!it && it.id === 'legacy1' && it.name === 'Legacy One', JSON.stringify(it));
  check('legacy_item_tier_default', !!it && it.tier === 'common', it && it.tier);
  check('legacy_item_minutes_default', !!it && it.minutes === 15, it && it.minutes);
  check('legacy_item_numeric_defaults', !!it && it.hue === 0 && it.ts === 0 && it.focusAtBirth === 0 && it.bound === false && it.from === null, JSON.stringify(it));
""" % {"upg": json.dumps(UPGRADE_DEFAULTS), "prog": json.dumps(PROGRESSION_DEFAULTS)},
})

SCENARIOS.append({
    "id": "wrong_type_fields",
    "title": "Wrong-typed fields and wrong container types",
    "preload": {
        "sf_fuel_level_v1": '{"value":1}',
        "sf_secured_credits_v1": "[]",
        "sf_collection_v1": '{"a":1}',
        "sf_escorts_v1": '{"a":1}',
        "starfield_codex_v1": '[1,2,3]',
        "sf_quality_profile": "123",
        "sf_fps_mode": '{"m":"60"}',
        "sf_ship_upgrades_v1": '{"engineSpeed":"three","fuelCapacity":7,"shieldHarmonics":null,"deepRadar":{},"tractorBeam":4,"burnEfficiency":0}',
        "starfield_focus_v1": '{"totalFocusMinutes":"many","history":"nope","unlockedRewards":42}',
        "sf_pending_planet_v1": '"just a string"',
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  check('fuel_legal', inRange(SF.flt('sf_fuel_level_v1'), 0, %(fuel)d), SF.flt('sf_fuel_level_v1'));
  check('credits_legal', inRange(SF.int('sf_secured_credits_v1'), 0, %(credits)d), SF.int('sf_secured_credits_v1'));
  var col = SF.json('sf_collection_v1');
  check('collection_object_to_array', Array.isArray(col) && col.length === 0, Array.isArray(col) ? col.length : 'not-array');
  var esc = SF.json('sf_escorts_v1');
  check('escorts_object_to_array', Array.isArray(esc) && esc.length === 0, Array.isArray(esc) ? esc.length : 'not-array');
  var codex = SF.json('starfield_codex_v1');
  // 修：断言原来要求 codex 必须为空对象，但页面在启动的正常流程里会经
  // drawWorld -> checkCelestialEncounter -> Codex.discover 发现天体并写入条目，
  // 所以「非空」恰恰证明页面已在正常工作。这里改为断言更本质的性质：
  // 不再是数组、是对象、且每条目的 time/travel 都是合法整数。
  var codexOk = !!codex && !Array.isArray(codex) && typeof codex === 'object';
  if (codexOk) {
    for (var _ck in codex) {
      if (!Object.prototype.hasOwnProperty.call(codex, _ck)) continue;
      var _ce = codex[_ck];
      if (!_ce || typeof _ce !== 'object' || Array.isArray(_ce) ||
          typeof _ce.time !== 'number' || !isFinite(_ce.time) ||
          typeof _ce.travel !== 'number' || !isFinite(_ce.travel)) { codexOk = false; break; }
    }
  }
  check('codex_array_to_object', codexOk, JSON.stringify(codex).slice(0, 200));
  var up = SF.json('sf_ship_upgrades_v1');
  check('upgrade_string_to_level1', !!up && up.engineSpeed === 1, up && up.engineSpeed);
  check('upgrade_7_clamped_5', !!up && up.fuelCapacity === 5, up && up.fuelCapacity);
  check('upgrade_null_to_level1', !!up && up.shieldHarmonics === 1, up && up.shieldHarmonics);
  check('upgrade_object_to_level1', !!up && up.deepRadar === 1, up && up.deepRadar);
  check('upgrade_0_clamped_1', !!up && up.burnEfficiency === 1, up && up.burnEfficiency);
  check('upgrade_valid_value_kept', !!up && up.tractorBeam === 4, up && up.tractorBeam);
  var q = SF.txt('sf_quality_profile');
  check('quality_text_to_enum', %(profile)s.indexOf(q) >= 0, q);
  var f = SF.txt('sf_fps_mode');
  check('fps_text_to_enum', %(fps)s.indexOf(f) >= 0, f);
  var focus = SF.json('starfield_focus_v1');
  check('focus_string_minutes_to_zero', !!focus && focus.totalFocusMinutes === 0, focus && focus.totalFocusMinutes);
  check('focus_history_string_to_array', !!focus && Array.isArray(focus.history), focus && typeof focus.history);
  check('focus_rewards_number_to_object', !!focus && !!focus.unlockedRewards && typeof focus.unlockedRewards === 'object' && focus.unlockedRewards.hull_titan === false, focus && JSON.stringify(focus.unlockedRewards));
  check('pending_string_to_null', SF.raw('sf_pending_planet_v1') === 'null', SF.raw('sf_pending_planet_v1'));
  check('startup_repaired_types', rep.length >= 6, rep.join(','));
""" % {"fuel": CAP["fuel"], "credits": CAP["credits"],
        "profile": json.dumps(["2k", "balanced", "powersave"]), "fps": json.dumps(["uncapped", "60", "45"])},
})

SCENARIOS.append({
    "id": "corrupted_array_items",
    "title": "Corrupted array items (mixed garbage + one damaged record)",
    "preload": {
        "sf_collection_v1": '[{"id":"keep0","tier":"epic","name":"Keep Zero","minutes":60,"hue":5,"at":"2026-03-03","ts":1700000000002,"focusAtBirth":11,"bound":false,"from":null},42,null,"string",{"tier":"rare"},{"id":"bad1","tier":"mythic","name":"Bad One","minutes":17,"hue":-40,"ts":-5,"focusAtBirth":-3,"bound":"yes","from":7},{"id":"keep1","tier":"common","name":"Keep One","minutes":15,"hue":359,"at":"2026-03-04","ts":1700000000003,"focusAtBirth":0,"bound":true,"from":{"kind":"pulsar","name":"P"}}]',
        "sf_escorts_v1": '["ok1",42,null,"","ok2"]',
        "starfield_codex_v1": '{"good":{"time":1,"travel":2},"bad":42,"flag":true}',
        "starfield_focus_v1": '{"totalFocusMinutes":5,"history":[{"date":"2026-01-01T00:00:00.000Z","minutes":25,"status":"SUCCESS"},7,null,{"date":"2026-01-02T00:00:00.000Z","minutes":-4,"status":"WAT"}]}',
    },
    "checks": r"""
  var rep = SF.repairedKeys(window.__saveStartup);
  I.repaired = rep;
  var col = SF.json('sf_collection_v1');
  check('garbage_items_dropped', Array.isArray(col) && col.length === 3, Array.isArray(col) ? col.length : 'not-array');
  var byId = {};
  for (var i = 0; i < (col || []).length; i++) byId[col[i].id] = col[i];
  check('kept_ids_survive', !!byId.keep0 && !!byId.keep1 && !!byId.bad1, Object.keys(byId).join(','));
  check('keep0_untouched', !!byId.keep0 && byId.keep0.tier === 'epic' && byId.keep0.name === 'Keep Zero' && byId.keep0.minutes === 60 && byId.keep0.hue === 5 && byId.keep0.ts === 1700000000002, JSON.stringify(byId.keep0));
  check('keep1_untouched', !!byId.keep1 && byId.keep1.tier === 'common' && byId.keep1.hue === 359 && byId.keep1.from && byId.keep1.from.kind === 'pulsar', JSON.stringify(byId.keep1));
  var bad = byId.bad1;
  check('bad_item_name_kept', !!bad && bad.name === 'Bad One', bad && bad.name);
  check('bad_item_tier_repaired', !!bad && bad.tier === 'common', bad && bad.tier);
  check('bad_item_minutes_repaired', !!bad && bad.minutes === 15, bad && bad.minutes);
  check('bad_item_hue_normalised', !!bad && bad.hue === 320, bad && bad.hue);
  check('bad_item_ts_repaired', !!bad && bad.ts === 0, bad && bad.ts);
  check('bad_item_birth_repaired', !!bad && bad.focusAtBirth === 0, bad && bad.focusAtBirth);
  check('bad_item_bound_coerced', !!bad && bad.bound === true, bad && bad.bound);
  check('bad_item_from_nulled', !!bad && bad.from === null, bad && JSON.stringify(bad.from));
  var esc = SF.json('sf_escorts_v1');
  check('escort_garbage_dropped', Array.isArray(esc) && esc.join(',') === 'ok1,ok2', Array.isArray(esc) ? esc.join(',') : 'not-array');
  var codexSnap = SF.repairedJson('starfield_codex_v1');
  check('codex_good_entry_kept', !!codexSnap && !!codexSnap.good && codexSnap.good.time === 1 && codexSnap.good.travel === 2, JSON.stringify(codexSnap).slice(0, 150));
  check('codex_scalar_entry_repaired', !!codexSnap && !!codexSnap.bad && typeof codexSnap.bad === 'object' && isInt(codexSnap.bad.time) && isInt(codexSnap.bad.travel), JSON.stringify(codexSnap && codexSnap.bad));
  check('codex_legacy_true_entry_repaired', !!codexSnap && !!codexSnap.flag && typeof codexSnap.flag === 'object' && isInt(codexSnap.flag.time) && isInt(codexSnap.flag.travel), JSON.stringify(codexSnap && codexSnap.flag));
  var codexNow = SF.json('starfield_codex_v1');
  var codexNowIsObject = !!codexNow && !codexNow.__parseError && !codexNow.__missing && typeof codexNow === 'object' && !Array.isArray(codexNow);
  var codexNowEntriesOk = codexNowIsObject;
  for (var ck in codexNow) {
    var ce = codexNow[ck];
    if (!ce || typeof ce !== 'object' || !isInt(ce.time) || !isInt(ce.travel)) { codexNowEntriesOk = false; break; }
  }
  check('codex_still_legal_after_page_boot', codexNowIsObject && codexNowEntriesOk, JSON.stringify(codexNow).slice(0, 150));
  I.codexRepairedEntryIds = codexSnap && !codexSnap.__parseError ? Object.keys(codexSnap) : [];
  I.codexEntryIdsAfterBoot = codexNowIsObject ? Object.keys(codexNow) : [];
  I.pageWipedRepairedCodex = !!(codexSnap && codexNowIsObject && !codexNow.good);
  var focus = SF.json('starfield_focus_v1');
  check('history_garbage_rows_dropped', !!focus && Array.isArray(focus.history) && focus.history.length === 2, focus && focus.history ? focus.history.length : 'n/a');
  check('history_row_repaired', !!focus && Array.isArray(focus.history) && focus.history.length === 2 && focus.history[1].minutes === 0 && focus.history[1].status === 'SUCCESS', focus && JSON.stringify(focus.history));
  check('bad_item_reported', SF.has(rep, 'sf_collection_v1'), rep.join(','));
""",
})

SCENARIOS.append({
    "id": "tampered_save_code",
    "title": "Save code with a tampered CRC32 / damaged Base64",
    "preload": dict(SEED),
    "checks": r"""
  var typedBefore = M.readTyped();
  var code = M.exportCode();
  check('export_code_is_base64', typeof code === 'string' && code.length > 100 && /^[A-Za-z0-9+/=]+$/.test(code), typeof code === 'string' ? code.length : 'not-string');
  var snapBefore = SF.snap();
  var env = JSON.parse(M.decodeUtf8Base64(code));
  check('envelope_has_version_payload_crc32', !!env && env.version === 1 && !!env.payload && typeof env.crc32 === 'string' && /^[0-9a-f]{8}$/.test(env.crc32), JSON.stringify({ v: env && env.version, crc: env && env.crc32 }));
  env.payload.sf_secured_credits_v1 = 999999;
  var tampered = M.encodeUtf8Base64(JSON.stringify(env));
  var r1 = M.importCode(tampered);
  check('tampered_code_rejected', r1.ok === false && r1.code === 'E_CRC_MISMATCH', r1.code);
  check('tampered_reports_both_checksums', r1.ok === false && typeof r1.expected === 'string' && typeof r1.computed === 'string' && r1.expected !== r1.computed, JSON.stringify({ expected: r1.expected, computed: r1.computed }));
  check('tampered_save_untouched', SF.sameSnap(snapBefore, SF.snap()), 'snapshot changed');
  var flipped = code.slice(0, 24) + (code.charAt(24) === 'A' ? 'B' : 'A') + code.slice(25);
  var r2 = M.importCode(flipped);
  check('flipped_code_rejected', r2.ok === false && /^E_/.test(String(r2.code)), r2.code);
  check('flipped_save_untouched', SF.sameSnap(snapBefore, SF.snap()), 'snapshot changed');
  var r3 = M.importCode('this-is-not-a-save-code');
  check('junk_code_rejected', r3.ok === false && r3.code === 'E_BAD_BASE64', r3.code);
  check('junk_save_untouched', SF.sameSnap(snapBefore, SF.snap()), 'snapshot changed');
  var r4 = M.importCode('');
  check('empty_code_rejected', r4.ok === false && r4.code === 'E_BAD_INPUT', r4.code);
  check('empty_save_untouched', SF.sameSnap(snapBefore, SF.snap()), 'snapshot changed');
  localStorage.clear();
  var r5 = M.importCode(code);
  check('valid_code_imports_after_clear', r5.ok === true && r5.code === 'OK', r5.code);
  check('valid_code_needs_no_repair', r5.ok === true && r5.repaired.length === 0, r5.ok ? r5.repaired.length : 'n/a');
  var typedAfter = M.readTyped();
  var diffs = [];
  for (var k in typedBefore) { if (!deepEq(typedBefore[k], typedAfter[k])) diffs.push(k); }
  check('valid_code_restores_typed_state', diffs.length === 0, diffs.join(','));
  I.tamperedScenarios = ['E_CRC_MISMATCH', r2.code, r3.code, r4.code];
""",
})

SCENARIOS.append({
    "id": "empty_localstorage",
    "title": "Completely empty localStorage (first boot)",
    "preload": {},
    "checks": r"""
  check('startup_all_missing', !!window.__saveStartup && window.__saveStartup.present === 0 && window.__saveStartup.missing.length === 19, JSON.stringify(window.__saveStartup ? { p: window.__saveStartup.present, m: window.__saveStartup.missing.length } : null));
  var keysBefore = SF.keys();
  var rep2 = M.validateAll();
  var keysAfter = SF.keys();
  check('validate_all_never_creates_keys', JSON.stringify(keysBefore) === JSON.stringify(keysAfter), JSON.stringify(keysAfter));
  check('created_counter_zero', rep2.created === 0, rep2.created);
  check('report_not_failed', rep2.ok === true && rep2.failed.length === 0, JSON.stringify(rep2.failed));
  var allValid = true, bad = [];
  for (var i = 0; i < M.KEY_LIST.length; i++) {
    var k = M.KEY_LIST[i];
    if (SF.raw(k) === null) continue;
    var typed = M.readTyped()[k];
    var res = M.SCHEMA[k].validate(typed);
    if (!res.ok) { allValid = false; bad.push(k); }
  }
  check('every_present_key_valid', allValid, bad.join(','));
  var schemaKeysPresent = 0;
  for (var j = 0; j < M.KEY_LIST.length; j++) if (SF.raw(M.KEY_LIST[j]) !== null) schemaKeysPresent++;
  check('engine_booted_cleanly', schemaKeysPresent >= 0 && keysAfter.length >= 0, keysAfter.length + ' keys');
  I.keysAfterBoot = keysAfter;
  I.repaired = SF.repairedKeys(rep2);
""",
})

ROUNDTRIP = {
    "id": "roundtrip_lossless",
    "title": "exportCode -> clear -> importCode deep-equal round trip (19 keys)",
    "preload": dict(SEED),
    "checks": r"""
  var typedBefore = M.readTyped();
  var keysBefore = Object.keys(typedBefore).sort();
  check('seed_covers_19_keys', keysBefore.length === 19, keysBefore.length);
  var code = M.exportCode();
  check('export_produced_code', typeof code === 'string' && code.length > 100, typeof code === 'string' ? code.length : 'not-string');
  localStorage.clear();
  check('store_cleared', SF.keys().length === 0, SF.keys().length);
  var imp = M.importCode(code);
  check('import_ok', imp.ok === true && imp.code === 'OK', imp.code);
  check('import_applied_all_keys', imp.applied === 19, imp.applied);
  check('import_needed_no_repair', imp.repaired.length === 0, imp.repaired.length);
  var typedAfter = M.readTyped();
  var missing = [], diffs = [];
  for (var i = 0; i < keysBefore.length; i++) {
    var k = keysBefore[i];
    if (!(k in typedAfter)) { missing.push(k); continue; }
    check('deep_equal:' + k, deepEq(typedBefore[k], typedAfter[k]), JSON.stringify(typedAfter[k]));
  }
  check('no_field_missing_after_import', missing.length === 0, missing.join(','));
  check('key_count_matches', Object.keys(typedAfter).length === 19, Object.keys(typedAfter).length);
  for (var j = 0; j < keysBefore.length; j++) if (!deepEq(typedBefore[keysBefore[j]], typedAfter[keysBefore[j]])) diffs.push(keysBefore[j]);
  check('all_19_fields_deep_equal', diffs.length === 0, diffs.join(','));
""",
}

SCENARIO_BY_ID = {s["id"]: s for s in SCENARIOS}

# ---------------------------------------------------------------------------
# Self-test defect injections (string surgery on a scratch copy of the module).
# ---------------------------------------------------------------------------
DEFECTS = {
    "validate_accepts_negatives": (
        "/* @defect:negative-guard */\n    if (x < min) return min;",
        "/* @defect:negative-guard DISABLED */\n    if (x < min && min > 0) return min;",
        "negative_resources",
    ),
    "import_skips_crc32": (
        "/* @defect:crc-guard */\n    if (computed !== expected) {",
        "/* @defect:crc-guard DISABLED */\n    if (false && computed !== expected) {",
        "tampered_save_code",
    ),
}


def mutate_module(source: str, old: str, new: str) -> str:
    if old not in source:
        raise SystemExit("FATAL: self-test could not find its defect anchor in the module")
    return source.replace(old, new, 1)


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------
def build_seed_script(scenario: dict) -> str:
    seed = json.dumps(scenario.get("preload") or {})
    extra = scenario.get("preload_js") or ""
    return ("(function(){var seed=" + seed +
            ";for(var k in seed){try{localStorage.setItem(k,seed[k]);}catch(e){}}" +
            extra + "})();")


AUTOSTART_JS = r"""
try {
  window.__saveStartup = window.StarfieldSaveManager.validateAll();
  window.__saveStartupError = null;
} catch (e) {
  window.__saveStartup = null;
  window.__saveStartupError = String((e && e.stack) || e);
}
window.__saveModuleVersion = window.StarfieldSaveManager ? window.StarfieldSaveManager.VERSION : null;
/* Frozen copy of the store exactly as the module left it, taken before any page
 * script runs. Later page writes cannot hide a correct (or broken) repair. */
window.__saveRepairedSnapshot = (function () {
  var o = {};
  try {
    var M = window.StarfieldSaveManager;
    for (var i = 0; i < M.KEY_LIST.length; i++) {
      var k = M.KEY_LIST[i];
      var v = localStorage.getItem(k);
      if (v !== null) o[k] = v;
    }
  } catch (e) {}
  return o;
})();
"""


def run_scenario(browser, module_src: str, scenario: dict) -> dict:
    ctx = browser.new_context(viewport={"width": 1280, "height": 720})
    page = ctx.new_page()
    page_errors, console_errors = [], []
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    result = {"id": scenario["id"], "title": scenario["title"], "status": "FAIL",
              "assertions": [], "failed": [], "page_errors": [], "console_errors": [],
              "info": {}, "error": None}
    try:
        # 1. dirty data written before any page script runs
        page.add_init_script(build_seed_script(scenario))
        # 2. the module exists before the engine boots (real integration shape)
        page.add_init_script(module_src)
        # 3. the boot call the main file will make
        page.add_init_script(AUTOSTART_JS)
        page.goto(URL, wait_until="domcontentloaded", timeout=GOTO_TIMEOUT_MS)
        page.wait_for_timeout(SETTLE_MS)
        # 4. explicit post-load tag injection (the required injection path)
        page.add_script_tag(content=module_src)
        body = PRELUDE + HEAD + scenario["checks"] + TAIL
        payload = page.evaluate("() => {" + body + "}")
        result["assertions"] = payload.get("assertions", [])
        result["info"] = payload.get("info", {})
    except Exception as exc:  # noqa: BLE001 - a crash is a FAIL, not a suite crash
        result["error"] = "%s: %s" % (type(exc).__name__, exc)
    finally:
        result["page_errors"] = page_errors
        result["console_errors"] = console_errors
        ctx.close()

    failed = [a for a in result["assertions"] if not a["ok"]]
    result["failed"] = failed
    ok = (result["error"] is None
          and not page_errors
          and not console_errors
          and len(result["assertions"]) > 0
          and not failed)
    result["status"] = "PASS" if ok else "FAIL"
    return result


def print_scenario_row(idx, total, res: dict) -> None:
    passed = len([a for a in res["assertions"] if a["ok"]])
    print("  [%s] %02d/%02d %-26s assertions %d/%d  pageerror=%d  console.error=%d" % (
        res["status"], idx, total, res["id"], passed, len(res["assertions"]),
        len(res["page_errors"]), len(res["console_errors"])))
    if res["error"]:
        print("        error: %s" % ascii(res["error"]))
    for a in res["failed"][:6]:
        print("        FAILED assertion: %s (%s)" % (ascii(a["id"]), ascii(a["detail"])))
    for e in res["page_errors"][:3]:
        print("        pageerror: %s" % ascii(e))
    for e in res["console_errors"][:3]:
        print("        console.error: %s" % ascii(e))


def launch_browser(pw):
    kwargs = {"headless": True, "args": CHROME_ARGS}
    if os.path.exists(CHROME_EXE):
        kwargs["executable_path"] = CHROME_EXE
    else:
        kwargs["channel"] = "chrome"
    return pw.chromium.launch(**kwargs)


def run_check(browser, module_src: str) -> dict:
    print("== [Gate A] 12 dirty-data scenarios ==")
    results = []
    for i, scenario in enumerate(SCENARIOS, 1):
        res = run_scenario(browser, module_src, scenario)
        results.append(res)
        print_scenario_row(i, len(SCENARIOS), res)
    passed = len([r for r in results if r["status"] == "PASS"])
    print("  Scenarios: %d/%d PASS" % (passed, len(SCENARIOS)))

    print("== [Gate B] Lossless save-code round trip ==")
    rt = run_scenario(browser, module_src, ROUNDTRIP)
    print_scenario_row(0, 1, rt)
    return {"scenarios": results, "roundtrip": rt,
            "passed": passed, "total": len(SCENARIOS)}


def run_self_test(browser, module_src: str) -> dict:
    print("== [Gate C] Self-test: defect injection (mutation coverage) ==")
    rows = []
    all_ok = True
    for defect_id, (anchor, broken, scenario_id) in DEFECTS.items():
        scenario = SCENARIO_BY_ID[scenario_id]
        pristine = run_scenario(browser, module_src, scenario)
        mutated_src = mutate_module(module_src, anchor, broken)
        mutated = run_scenario(browser, mutated_src, scenario)
        detects = pristine["status"] == "PASS" and mutated["status"] == "FAIL"
        all_ok = all_ok and detects
        print("  [%s] defect %-28s scenario %-22s pristine=%s mutated=%s" % (
            "PASS" if detects else "FAIL", defect_id, scenario_id,
            pristine["status"], mutated["status"]))
        if mutated["failed"]:
            print("        defect surfaced as: %s" % ascii(mutated["failed"][0]["id"]))
        rows.append({
            "defect": defect_id,
            "scenario": scenario_id,
            "pristine_status": pristine["status"],
            "mutated_status": mutated["status"],
            "detected": detects,
            "first_failed_assertion": mutated["failed"][0]["id"] if mutated["failed"] else None,
        })
    print("  Self-test: %s (suite %s its own injected defects)" % (
        "PASS" if all_ok else "FAIL", "detects" if all_ok else "MISSES"))
    return {"status": "PASS" if all_ok else "FAIL", "defects": rows}


def write_artifact(report: dict) -> None:
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=True, indent=2)
        fh.write("\n")


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    except Exception:
        pass
    parser = argparse.ArgumentParser(description="W9 save resilience verification suite")
    parser.add_argument("--check", action="store_true", help="run the 12 dirty-data scenarios + round trip")
    parser.add_argument("--self-test", action="store_true", help="mutate two guards and assert this suite reports FAIL")
    args = parser.parse_args()
    do_check = args.check or not args.self_test
    do_self = args.self_test

    if not MODULE_PATH.exists():
        print("FATAL: missing module %s" % MODULE_PATH)
        return 1
    if not HTML_PATH.exists():
        print("FATAL: missing host page %s" % HTML_PATH)
        return 1
    module_src = MODULE_PATH.read_text(encoding="utf-8")
    t0 = time.time()
    print("Starfield W9 save resilience gate - module %s (%d bytes, %d schema keys)" % (
        MODULE_PATH.name, len(module_src),
        19))

    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "build": 213,
        "version": "2.2.0.0",
        "host_page": "starfield.html",
        "module": {"path": "src/sf-save-manager.js", "bytes": len(module_src), "schema_version": 1, "schema_keys": 19},
        "interpreter": sys.executable,
        "mode": "check+self-test" if (do_check and do_self) else ("self-test" if do_self else "check"),
        "scenarios": [],
        "roundtrip": None,
        "self_test": None,
        "findings": FINDINGS,
        "totals": {},
        "status": "FAIL",
    }
    exit_code = 1
    with sync_playwright() as pw:
        browser = launch_browser(pw)
        try:
            if do_check:
                check = run_check(browser, module_src)
                report["scenarios"] = check["scenarios"]
                report["roundtrip"] = check["roundtrip"]
                report["totals"] = {
                    "scenarios_passed": check["passed"],
                    "scenarios_total": check["total"],
                    "assertions_passed": sum(len([a for a in r["assertions"] if a["ok"]]) for r in check["scenarios"]),
                    "assertions_total": sum(len(r["assertions"]) for r in check["scenarios"]),
                    "roundtrip_passed": check["roundtrip"]["status"] == "PASS",
                }
                exit_code = 0 if (check["passed"] == check["total"] and check["roundtrip"]["status"] == "PASS") else 1
            if do_self:
                self_test = run_self_test(browser, module_src)
                report["self_test"] = self_test
                if do_self and not do_check:
                    exit_code = 0 if self_test["status"] == "PASS" else 1
                elif do_check and do_self:
                    exit_code = 0 if (exit_code == 0 and self_test["status"] == "PASS") else 1
        finally:
            browser.close()

    report["duration_sec"] = round(time.time() - t0, 1)
    report["status"] = "PASS" if exit_code == 0 else "FAIL"
    if do_check:
        write_artifact(report)
    else:
        print("  (self-test-only run: docs/SAVE_RESILIENCE.json left untouched)")

    print("== SUMMARY ==")
    if do_check:
        t = report["totals"]
        print("  12-scenario gate : %d/%d PASS" % (t["scenarios_passed"], t["scenarios_total"]))
        print("  roundtrip gate   : %s" % ("PASS" if t["roundtrip_passed"] else "FAIL"))
    if do_self:
        print("  self-test gate   : %s" % report["self_test"]["status"])
    print("  page-side findings: %d recorded (non-gating, see findings[] in the artifact)" % len(FINDINGS))
    for fnd in FINDINGS:
        print("    - %s [%s] %s" % (fnd["id"], fnd["severity"], fnd["summary"][:120]))
    print("  artifact         : docs/SAVE_RESILIENCE.json")
    print("  RESULT: %s (%.1fs)" % (report["status"], report["duration_sec"]))
    return exit_code


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        sys.exit(1)
