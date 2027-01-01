
/* ============================================================================
 * Starfield Save Manager (Build 213 / W9)
 * ----------------------------------------------------------------------------
 * One versioned schema for every localStorage key the game owns, plus:
 *   - non-destructive start-up validation and self-healing (validateAll)
 *   - a CRC32-guarded Base64 save-code export / import path
 *
 * Design rules
 *   1. Versioned schema: every key declares version, defaults() and
 *      validate(value) -> { ok, fixed, reason }.
 *   2. Atomic repair: a key is rebuilt in memory first and only then written,
 *      so a half-written value can never reach the store.
 *   3. Surgical repair: one corrupt field is repaired in place; the rest of the
 *      record and every other key are left untouched.
 *   4. Never fabricate: a key that is missing is reported, never created.
 *
 * The module never auto-runs and never touches the DOM; the host file wires it
 * with window.StarfieldSaveManager.validateAll() during boot.
 * ========================================================================== */
(function (global) {
  'use strict';

  if (global.StarfieldSaveManager) return;   /* idempotent: safe to load twice */

  var MANAGER_VERSION = 1;
  var ENVELOPE_VERSION = 1;

  /* --------------------------------------------------------------------------
   * 0. Hard limits. These are the legal ranges shared by the schema validators.
   *    Fuel: StarfieldShipUpgrades maxes fuelCapacity at level 5 =>
   *    100 + (5 - 1) * 75 = 400 units.
   * ------------------------------------------------------------------------ */
  var LIMIT = {
    CREDITS: 1000000000,
    FUEL: 400,
    TOTAL_FOCUS_MIN: 100000000,
    ROLLS: 1000000000,
    DRY_MIN: 1000000,
    CORES: 1000000,
    STREAK: 1000000,
    RANK_IDX: 8,
    COLLECTION: 200,
    ESCORTS: 3,
    HISTORY: 50,
    TIERS: ['common', 'rare', 'epic', 'legend', 'myth'],
    MINUTES: [15, 30, 60],
    PROFILE: ['2k', 'balanced', 'powersave'],
    FPS_MODE: ['uncapped', '60', '45'],
    HISTORY_STATUS: ['SUCCESS', 'FAILED'],
    HULLS: 4,      /* HULL_DEFS.length in starfield.html */
    TRAILS: 4      /* TRAIL_DEFS.length in starfield.html */
  };

  /* --------------------------------------------------------------------------
   * 1. Primitive helpers
   * ------------------------------------------------------------------------ */
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

  function shallowCopy(v) {
    var out = {}, k;
    for (k in v) { if (Object.prototype.hasOwnProperty.call(v, k)) out[k] = v[k]; }
    return out;
  }

  function inList(list, v) { return list.indexOf(v) >= 0; }

  /* Number coercion with an explicit legal window.
   * NaN  -> default          (a value that never existed cannot be clamped)
   * +Inf -> max, -Inf -> min (clamping keeps the player's intent)
   * out of window -> nearest bound; integers are floored. */
  function numIn(v, min, max, def, integer) {
    if (typeof v === 'string') {
      var trimmed = v.trim();
      var parsed = Number(trimmed);
      if (trimmed !== '' && isFinite(parsed)) v = parsed;
    }
    if (typeof v !== 'number') return def;
    if (v !== v) return def;                       /* NaN */
    if (!isFinite(v)) return v > 0 ? max : min;
    var x = integer ? Math.floor(v) : Math.round(v * 1000) / 1000;
    /* @defect:negative-guard */
    if (x < min) return min;
    if (x > max) return max;
    return x;
  }

  function normHue(v) {
    var n = numIn(v, -1e9, 1e9, 0, true);
    if (!isFinite(n)) n = 0;
    return ((n % 360) + 360) % 360;
  }

  function nonEmptyString(v) {
    return typeof v === 'string' && v.length > 0;
  }

  function deepEqual(a, b) {
    if (a === b) return true;
    if (typeof a === 'number' && typeof b === 'number') return a !== a && b !== b;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    var i;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
      return true;
    }
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (i = 0; i < ka.length; i++) {
      var k = ka[i];
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }

  function preview(v) {
    var s;
    if (typeof v === 'string') s = v;
    else { try { s = JSON.stringify(v); } catch (e) { s = String(v); } if (s === undefined) s = String(v); }
    return s.length > 120 ? s.slice(0, 117) + '...' : s;
  }

  /* --------------------------------------------------------------------------
   * 2. CRC32 (IEEE 802.3) over UTF-8 bytes + Base64 codec.
   *    Both are implemented by hand so the module keeps working in contexts
   *    where TextEncoder / btoa are unavailable (older WKWebView, WebView
   *    sandboxes, service-worker-less hosts).
   * ------------------------------------------------------------------------ */
  var CRC_TABLE = (function () {
    var table = [], n, k, c;
    for (n = 0; n < 256; n++) {
      c = n;
      for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function utf8Bytes(str) {
    var bytes = [], i, code, next;
    for (i = 0; i < str.length; i++) {
      code = str.charCodeAt(i);
      if (code < 0x80) { bytes.push(code); continue; }
      if (code < 0x800) { bytes.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F)); continue; }
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
        next = str.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) {
          code = 0x10000 + ((code - 0xD800) << 10) + (next - 0xDC00);
          i++;
          bytes.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F),
                     0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
          continue;
        }
      }
      bytes.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
    }
    return bytes;
  }

  function crc32(str) {
    var bytes = utf8Bytes(str), crc = 0xFFFFFFFF, i;
    for (i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xFF];
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function hex8(n) {
    var s = (n >>> 0).toString(16);
    while (s.length < 8) s = '0' + s;
    return s;
  }

  var B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function bytesToBase64(bytes) {
    var out = '', i, b0, b1, b2;
    for (i = 0; i < bytes.length; i += 3) {
      b0 = bytes[i];
      b1 = i + 1 < bytes.length ? bytes[i + 1] : -1;
      b2 = i + 2 < bytes.length ? bytes[i + 2] : -1;
      out += B64_ALPHABET.charAt(b0 >> 2);
      out += B64_ALPHABET.charAt(((b0 & 3) << 4) | (b1 < 0 ? 0 : b1 >> 4));
      out += b1 < 0 ? '=' : B64_ALPHABET.charAt(((b1 & 15) << 2) | (b2 < 0 ? 0 : b2 >> 6));
      out += b2 < 0 ? '=' : B64_ALPHABET.charAt(b2 & 63);
    }
    return out;
  }

  function base64ToBytes(str) {
    var clean = String(str).replace(/[^A-Za-z0-9+/=]/g, '');
    if (clean.length !== String(str).length) return null;   /* junk characters */
    if (clean.length % 4 !== 0) return null;
    var bytes = [], i, c0, c1, c2, c3;
    for (i = 0; i < clean.length; i += 4) {
      c0 = B64_ALPHABET.indexOf(clean.charAt(i));
      c1 = B64_ALPHABET.indexOf(clean.charAt(i + 1));
      c2 = clean.charAt(i + 2) === '=' ? -2 : B64_ALPHABET.indexOf(clean.charAt(i + 2));
      c3 = clean.charAt(i + 3) === '=' ? -2 : B64_ALPHABET.indexOf(clean.charAt(i + 3));
      if (c0 < 0 || c1 < 0 || c2 === -1 || c3 === -1) return null;
      bytes.push(((c0 << 2) | (c1 >> 4)) & 0xFF);
      if (c2 >= 0) bytes.push((((c1 & 15) << 4) | (c2 >> 2)) & 0xFF);
      if (c3 >= 0 && c2 >= 0) bytes.push((((c2 & 3) << 6) | c3) & 0xFF);
    }
    return bytes;
  }

  function utf8Decode(bytes) {
    var out = '', i = 0, b, code, extra;
    while (i < bytes.length) {
      b = bytes[i++];
      if (b < 0x80) { out += String.fromCharCode(b); continue; }
      if (b >= 0xC0 && b < 0xE0) { code = b & 0x1F; extra = 1; }
      else if (b >= 0xE0 && b < 0xF0) { code = b & 0x0F; extra = 2; }
      else if (b >= 0xF0 && b < 0xF8) { code = b & 0x07; extra = 3; }
      else return null;
      if (i + extra > bytes.length) return null;
      while (extra-- > 0) {
        var cont = bytes[i++];
        if ((cont & 0xC0) !== 0x80) return null;
        code = (code << 6) | (cont & 0x3F);
      }
      if (code > 0xFFFF) {
        code -= 0x10000;
        out += String.fromCharCode(0xD800 + (code >> 10), 0xDC00 + (code & 0x3FF));
      } else {
        out += String.fromCharCode(code);
      }
    }
    return out;
  }

  function encodeUtf8Base64(str) { return bytesToBase64(utf8Bytes(str)); }

  function decodeUtf8Base64(code) {
    var bytes = base64ToBytes(code);
    if (!bytes) return null;
    return utf8Decode(bytes);
  }

  /* Canonical (key-sorted) JSON. The checksum is taken over this form so the
   * import side can recompute it from the parsed payload regardless of the
   * key order the exporter happened to use. */
  function canonicalString(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    var i;
    if (Array.isArray(v)) {
      var parts = [];
      for (i = 0; i < v.length; i++) parts.push(canonicalString(v[i]));
      return '[' + parts.join(',') + ']';
    }
    var keys = Object.keys(v).sort(), out = [];
    for (i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (v[k] === undefined) continue;
      out.push(JSON.stringify(k) + ':' + canonicalString(v[k]));
    }
    return '{' + out.join(',') + '}';
  }

  /* --------------------------------------------------------------------------
   * 3. Storage access. Every call is defensive: private-mode Safari throws on
   *    access, and a full quota throws on write. Neither may break the boot.
   * ------------------------------------------------------------------------ */
  function storage() {
    try { return global.localStorage || null; } catch (e) { return null; }
  }

  function readRaw(key) {
    var s = storage();
    if (!s) return null;
    try { return s.getItem(key); } catch (e) { return null; }
  }

  function writeRaw(key, raw) {
    var s = storage();
    if (!s) return false;
    try { s.setItem(key, raw); return true; } catch (e) { return false; }
  }

  function allStoredKeys() {
    var s = storage(), out = [], i, k;
    if (!s) return out;
    try {
      for (i = 0; i < s.length; i++) { k = s.key(i); if (k !== null) out.push(k); }
    } catch (e) { /* ignore */ }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 4. Schema helpers
   * ------------------------------------------------------------------------ */
  function defineValidator(build) {
    return function validate(value) {
      var trace = [];
      var fixed = build(value, trace);
      var ok = deepEqual(fixed, value);
      return { ok: ok, fixed: fixed, reason: ok ? null : (trace[0] || 'repaired') };
    };
  }

  function copyObject(value, trace, fallback) {
    if (isObj(value)) return shallowCopy(value);
    trace.push(typeof value === 'undefined' ? 'not-object' : 'wrong-type-object');
    return fallback;
  }

  function intField(value, key, min, max, def, trace, out) {
    var v = value[key];
    var fixed = numIn(v, min, max, def, true);
    if (fixed !== v) trace.push('field:' + key);
    out[key] = fixed;
  }

  /* --- collection item ---------------------------------------------------- */
  function repairCollectionItem(item, trace, where) {
    if (!isObj(item)) { trace.push(where + ':drop-non-object'); return null; }
    if (!nonEmptyString(item.id)) { trace.push(where + ':drop-missing-id'); return null; }
    var out = shallowCopy(item);
    if (!inList(LIMIT.TIERS, out.tier)) { trace.push(where + ':tier'); out.tier = LIMIT.TIERS[0]; }
    if (!nonEmptyString(out.name)) { trace.push(where + ':name'); out.name = '\u672a\u77e5\u661f\u4f53'; }
    if (!inList(LIMIT.MINUTES, out.minutes)) { trace.push(where + ':minutes'); out.minutes = LIMIT.MINUTES[0]; }
    var hue = normHue(out.hue);
    if (hue !== out.hue) { trace.push(where + ':hue'); }
    out.hue = hue;
    var at = typeof out.at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(out.at) ? out.at : '';
    if (at !== out.at) { trace.push(where + ':at'); }
    out.at = at;
    var ts = numIn(out.ts, 0, Number.MAX_SAFE_INTEGER, 0, true);
    if (ts !== out.ts) { trace.push(where + ':ts'); }
    out.ts = ts;
    var birth = numIn(out.focusAtBirth, 0, LIMIT.TOTAL_FOCUS_MIN, 0, true);
    if (birth !== out.focusAtBirth) { trace.push(where + ':focusAtBirth'); }
    out.focusAtBirth = birth;
    var bound = !!out.bound;
    if (bound !== out.bound) { trace.push(where + ':bound'); }
    out.bound = bound;
    if (out.from === undefined || out.from === null) {
      out.from = null;
    } else if (isObj(out.from) && typeof out.from.kind === 'string' && typeof out.from.name === 'string') {
      out.from = { kind: out.from.kind, name: out.from.name };
    } else {
      trace.push(where + ':from');
      out.from = null;
    }
    if (Object.prototype.hasOwnProperty.call(out, 'named')) out.named = !!out.named;
    return out;
  }

  function repairCollection(value, trace) {
    if (!Array.isArray(value)) {
      trace.push('not-array');
      return [];
    }
    var list = value, out = [], i, item;
    if (list.length > LIMIT.COLLECTION) {
      trace.push('truncate:' + list.length + '->' + LIMIT.COLLECTION);
      list = list.slice(-LIMIT.COLLECTION);   /* the game itself keeps the newest 200 */
    }
    for (i = 0; i < list.length; i++) {
      item = repairCollectionItem(list[i], trace, 'item[' + i + ']');
      if (item) out.push(item);
    }
    return out;
  }

  function repairCodex(value, trace) {
    if (!isObj(value)) { trace.push('not-object'); return {}; }
    var out = {}, ids = Object.keys(value), i, id, entry, fixed;
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      entry = value[id];
      if (typeof entry === 'boolean') {            /* legacy: true == discovered */
        fixed = { time: 0, travel: 0 };
        trace.push('entry:' + id);
        out[id] = fixed;
        continue;
      }
      if (!isObj(entry)) {
        fixed = { time: 0, travel: 0 };
        trace.push('entry:' + id);
        out[id] = fixed;
        continue;
      }
      fixed = shallowCopy(entry);
      var time = numIn(fixed.time, 0, Number.MAX_SAFE_INTEGER, 0, true);
      var travel = numIn(fixed.travel, 0, Number.MAX_SAFE_INTEGER, 0, true);
      if (time !== fixed.time || travel !== fixed.travel) trace.push('entry:' + id);
      fixed.time = time;
      fixed.travel = travel;
      out[id] = fixed;
    }
    return out;
  }

  function repairEscorts(value, trace) {
    if (!Array.isArray(value)) { trace.push('not-array'); return []; }
    var out = [], i, id;
    for (i = 0; i < value.length; i++) {
      id = value[i];
      if (!nonEmptyString(id)) { trace.push('item[' + i + ':drop'); continue; }
      if (out.indexOf(id) >= 0) { trace.push('item[' + i + ':duplicate'); continue; }
      out.push(id);
    }
    if (out.length > LIMIT.ESCORTS) {
      trace.push('truncate:' + out.length + '->' + LIMIT.ESCORTS);
      out = out.slice(0, LIMIT.ESCORTS);
    }
    return out;
  }

  function repairFocusStats(value, trace) {
    var def = {
      totalFocusMinutes: 0, completedVoyages: 0, failedVoyages: 0,
      currentStreak: 0, bestStreak: 0,
      unlockedRewards: { hull_titan: false, trail_golden: false, relic_focus: false },
      history: []
    };
    var out = copyObject(value, trace, def);
    var fields = ['totalFocusMinutes', 'completedVoyages', 'failedVoyages', 'currentStreak', 'bestStreak'];
    for (var i = 0; i < fields.length; i++) {
      intField(out, fields[i], 0, LIMIT.TOTAL_FOCUS_MIN, 0, trace, out);
    }
    var rewards = def.unlockedRewards;
    if (isObj(out.unlockedRewards)) {
      rewards = shallowCopy(out.unlockedRewards);
      var keys = ['hull_titan', 'trail_golden', 'relic_focus'];
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j];
        var on = !!rewards[k];
        if (on !== rewards[k]) trace.push('field:unlockedRewards.' + k);
        rewards[k] = on;
      }
    } else {
      trace.push('field:unlockedRewards');
    }
    out.unlockedRewards = rewards;
    var history = [];
    if (Array.isArray(out.history)) {
      var src = out.history;
      if (src.length > LIMIT.HISTORY) {
        trace.push('truncate:history->' + LIMIT.HISTORY);
        src = src.slice(0, LIMIT.HISTORY);
      }
      for (var h = 0; h < src.length; h++) {
        var row = src[h];
        if (!isObj(row)) { trace.push('history[' + h + ':drop'); continue; }
        var rowOut = shallowCopy(row);
        rowOut.date = typeof row.date === 'string' ? row.date : '';
        rowOut.minutes = numIn(row.minutes, 0, LIMIT.TOTAL_FOCUS_MIN, 0, true);
        rowOut.status = inList(LIMIT.HISTORY_STATUS, row.status) ? row.status : 'SUCCESS';
        history.push(rowOut);
      }
      if (!deepEqual(history, src)) trace.push('history');
    } else {
      trace.push('field:history');
    }
    out.history = history;
    return out;
  }

  function repairPendingPlanet(value, trace) {
    if (value === null || typeof value === 'undefined') return null;
    if (!isObj(value)) { trace.push('wrong-type-object'); return null; }
    if (!nonEmptyString(value.name)) { trace.push('field:name'); return null; }
    return {
      kind: nonEmptyString(value.kind) ? value.kind : 'unknown',
      name: value.name,
      hue: normHue(value.hue),
      at: typeof value.at === 'string' ? value.at : '',
      travel: (typeof value.travel === 'number' && isFinite(value.travel))
        ? numIn(value.travel, 0, Number.MAX_SAFE_INTEGER, 0, true)
        : null
    };
  }

  function repairProgression(value, trace) {
    var def = {
      xp: 0, rankIdx: 1, totalScans: 0, totalSlings: 0, totalRelics: 0,
      totalEvades: 0, totalContracts: 0, totalUpgrades: 0, totalHatched: 0
    };
    var out = copyObject(value, trace, def);
    intField(out, 'xp', 0, LIMIT.TOTAL_FOCUS_MIN, 0, trace, out);
    intField(out, 'rankIdx', 1, LIMIT.RANK_IDX, 1, trace, out);
    var rest = ['totalScans', 'totalSlings', 'totalRelics', 'totalEvades',
                'totalContracts', 'totalUpgrades', 'totalHatched'];
    for (var i = 0; i < rest.length; i++) intField(out, rest[i], 0, LIMIT.CORES, 0, trace, out);
    return out;
  }

  function repairUpgrades(value, trace) {
    var def = {
      engineSpeed: 1, fuelCapacity: 1, burnEfficiency: 1,
      shieldHarmonics: 1, deepRadar: 1, tractorBeam: 1
    };
    var out = copyObject(value, trace, def);
    for (var k in def) intField(out, k, 1, 5, 1, trace, out);
    return out;
  }

  function repairFleetCustom(value, trace) {
    var def = { hull: 0, trail: 0, updatedAt: 0 };
    var out = copyObject(value, trace, def);
    intField(out, 'hull', 0, LIMIT.HULLS - 1, 0, trace, out);
    intField(out, 'trail', 0, LIMIT.TRAILS - 1, 0, trace, out);
    intField(out, 'updatedAt', 0, Number.MAX_SAFE_INTEGER, 0, trace, out);
    return out;
  }

  /* --------------------------------------------------------------------------
   * 5. SCHEMA — every key the game owns, with version + defaults + validate.
   *    encoding: json  -> JSON.parse / JSON.stringify
   *              int   -> integer stored as decimal text
   *              float -> number stored with one decimal (matches .toFixed(1))
   *              enum  -> one of a fixed set of text tokens
   *              bool  -> "true" / "false"
   * ------------------------------------------------------------------------ */
  var SCHEMA = {

    /* ---- fleet customizer (starfield.html:8562) --------------------------- */
    'starfield_fleet_custom_v1': {
      version: 1,
      encoding: 'json',
      defaults: function () { return { hull: 0, trail: 0, updatedAt: 0 }; },
      validate: defineValidator(function (v, trace) { return repairFleetCustom(v, trace); })
    },

    /* ---- codex discoveries (starfield.html:10720) ------------------------- */
    'starfield_codex_v1': {
      version: 1,
      encoding: 'json',
      defaults: function () { return {}; },
      validate: defineValidator(function (v, trace) { return repairCodex(v, trace); })
    },

    /* ---- ship equipment levels (starfield.html:18043) --------------------- */
    'sf_ship_upgrades_v1': {
      version: 1,
      encoding: 'json',
      defaults: function () {
        return { engineSpeed: 1, fuelCapacity: 1, burnEfficiency: 1,
                 shieldHarmonics: 1, deepRadar: 1, tractorBeam: 1 };
      },
      validate: defineValidator(function (v, trace) { return repairUpgrades(v, trace); })
    },

    /* ---- secured credits (starfield.html:16796) --------------------------- */
    'sf_secured_credits_v1': {
      version: 1,
      encoding: 'int',
      defaults: function () { return 0; },
      validate: defineValidator(function (v, trace) {
        var fixed = numIn(v, 0, LIMIT.CREDITS, 0, true);
        if (fixed !== v) trace.push('credits');
        return fixed;
      })
    },

    /* ---- fuel level (starfield.html:17843) ------------------------------- */
    'sf_fuel_level_v1': {
      version: 1,
      encoding: 'float',
      defaults: function () { return 100; },
      validate: defineValidator(function (v, trace) {
        var fixed = numIn(v, 0, LIMIT.FUEL, 100, false);
        if (fixed !== v) trace.push('fuel');
        return fixed;
      })
    },

    /* ---- escort orbit ids (starfield.html:29269) -------------------------- */
    'sf_escorts_v1': {
      version: 1,
      encoding: 'json',
      defaults: function () { return []; },
      validate: defineValidator(function (v, trace) { return repairEscorts(v, trace); })
    },

    /* ---- deep-focus statistics (starfield.html:28410) -------------------- */
    'starfield_focus_v1': {
      version: 1,
      encoding: 'json',
      defaults: function () {
        return {
          totalFocusMinutes: 0, completedVoyages: 0, failedVoyages: 0,
          currentStreak: 0, bestStreak: 0,
          unlockedRewards: { hull_titan: false, trail_golden: false, relic_focus: false },
          history: []
        };
      },
      validate: defineValidator(function (v, trace) { return repairFocusStats(v, trace); })
    },

    /* ---- cumulative focus minutes (starfield.html:28694 / 33832) --------- */
    'sf_total_focus_v1': {
      version: 1,
      encoding: 'int',
      defaults: function () { return 0; },
      validate: defineValidator(function (v, trace) {
        var fixed = numIn(v, 0, LIMIT.TOTAL_FOCUS_MIN, 0, true);
        if (fixed !== v) trace.push('totalFocus');
        return fixed;
      })
    },

    /* ---- hatched planet collection (starfield.html:29001) ---------------- */
    'sf_collection_v1': {
      version: 1,
      encoding: 'json',
      defaults: function () { return []; },
      validate: defineValidator(function (v, trace) { return repairCollection(v, trace); })
    },

    /* ---- hatch roll counter (starfield.html:29108) ----------------------- */
    'sf_rolls_v1': {
      version: 1,
      encoding: 'int',
      defaults: function () { return 0; },
      validate: defineValidator(function (v, trace) {
        var fixed = numIn(v, 0, LIMIT.ROLLS, 0, true);
        if (fixed !== v) trace.push('rolls');
        return fixed;
      })
    },

    /* ---- pity timer in focused minutes (starfield.html:29119) ------------ */
    'sf_dry_v1': {
      version: 1,
      encoding: 'int',
      defaults: function () { return 0; },
      validate: defineValidator(function (v, trace) {
        var fixed = numIn(v, 0, LIMIT.DRY_MIN, 0, true);
        if (fixed !== v) trace.push('dryMinutes');
        return fixed;
      })
    },

    /* ---- unopened planetary cores (starfield.html:29156) ----------------- */
    'sf_unopened_cores_v1': {
      version: 1,
      encoding: 'int',
      defaults: function () { return 3; },
      validate: defineValidator(function (v, trace) {
        var fixed = numIn(v, 0, LIMIT.CORES, 3, true);
        if (fixed !== v) trace.push('cores');
        return fixed;
      })
    },

    /* ---- pending planet encounter (starfield.html:9) --------------------- */
    'sf_pending_planet_v1': {
      version: 1,
      encoding: 'json',
      defaults: function () { return null; },
      validate: defineValidator(function (v, trace) { return repairPendingPlanet(v, trace); })
    },

    /* ---- pilot rank progression (starfield.html:34579) ------------------- */
    'sf_pilot_progression_v1': {
      version: 1,
      encoding: 'json',
      defaults: function () {
        return { xp: 0, rankIdx: 1, totalScans: 0, totalSlings: 0, totalRelics: 0,
                 totalEvades: 0, totalContracts: 0, totalUpgrades: 0, totalHatched: 0 };
      },
      validate: defineValidator(function (v, trace) { return repairProgression(v, trace); })
    },

    /* ---- voyage contract streak (starfield.html:30768) ------------------- */
    'sf_contract_streak_v1': {
      version: 1,
      encoding: 'int',
      defaults: function () { return 0; },
      validate: defineValidator(function (v, trace) {
        var fixed = numIn(v, 0, LIMIT.STREAK, 0, true);
        if (fixed !== v) trace.push('streak');
        return fixed;
      })
    },

    /* ---- render quality profile (starfield.html:23045) ------------------- */
    'sf_quality_profile': {
      version: 1,
      encoding: 'enum',
      defaults: function () { return 'balanced'; },
      validate: defineValidator(function (v, trace) {
        if (inList(LIMIT.PROFILE, v)) return v;
        trace.push('enum:quality');
        return LIMIT.PROFILE[0];
      })
    },

    /* ---- frame-rate preference (starfield.html:23049) -------------------- */
    'sf_fps_mode': {
      version: 1,
      encoding: 'enum',
      defaults: function () { return 'uncapped'; },
      validate: defineValidator(function (v, trace) {
        if (inList(LIMIT.FPS_MODE, v)) return v;
        trace.push('enum:fps');
        return LIMIT.FPS_MODE[0];
      })
    },

    /* ---- focus eco throttle flag (starfield.html:23057) ------------------ */
    'sf_focus_eco': {
      version: 1,
      encoding: 'bool',
      defaults: function () { return false; },
      validate: defineValidator(function (v, trace) {
        if (typeof v === 'boolean') return v;
        trace.push('bool:focusEco');
        return false;
      })
    },

    /* ---- perf HUD flag (starfield.html:23053) ---------------------------- */
    'sf_perf_hud': {
      version: 1,
      encoding: 'bool',
      defaults: function () { return false; },
      validate: defineValidator(function (v, trace) {
        if (typeof v === 'boolean') return v;
        trace.push('bool:perfHud');
        return false;
      })
    }
  };

  var KEY_LIST = Object.keys(SCHEMA);

  /* --------------------------------------------------------------------------
   * 6. Storage codec wrappers
   * ------------------------------------------------------------------------ */
  function decodeRaw(schemaKey, raw) {
    var enc = schemaKey.encoding;
    if (enc === 'json') return JSON.parse(raw);         /* throws -> caller repairs */
    if (enc === 'int') {
      var n = parseInt(String(raw), 10);
      return isFinite(n) ? n : NaN;
    }
    if (enc === 'float') {
      var f = parseFloat(String(raw));
      return isFinite(f) ? f : NaN;
    }
    if (enc === 'bool') {
      var b = String(raw);
      if (b === 'true') return true;
      if (b === 'false') return false;
      return b;      /* keep the corruption visible so validate() can reject it */
    }
    return String(raw);
  }

  function encodeValue(schemaKey, value) {
    var enc = schemaKey.encoding;
    if (enc === 'json') return JSON.stringify(value);
    if (enc === 'int') return String(Math.floor(value));
    if (enc === 'float') return Number(value).toFixed(1);
    if (enc === 'bool') return value ? 'true' : 'false';
    return String(value);
  }

  /* --------------------------------------------------------------------------
   * 7. validateAll — non-destructive boot pass
   * ------------------------------------------------------------------------ */
  var manager = {
    VERSION: MANAGER_VERSION,
    ENVELOPE_VERSION: ENVELOPE_VERSION,
    SCHEMA: SCHEMA,
    KEY_LIST: KEY_LIST,
    LIMIT: LIMIT,
    lastReport: null,
    lastImport: null,
    lastExport: null
  };

  manager.validateAll = function validateAll() {
    var report = {
      ok: true,
      at: new Date().toISOString(),
      version: MANAGER_VERSION,
      total: KEY_LIST.length,
      present: 0,
      missing: [],
      healthy: [],
      repaired: [],
      failed: [],
      created: 0,          /* must stay 0: validateAll never fabricates keys */
      foreignKeys: [],
      details: {}
    };
    var stored = allStoredKeys(), i, key, schemaKey, raw, decoded, result, encoded;

    for (i = 0; i < KEY_LIST.length; i++) {
      key = KEY_LIST[i];
      schemaKey = SCHEMA[key];
      raw = readRaw(key);
      if (raw === null) {
        report.missing.push(key);
        report.details[key] = { status: 'missing', version: schemaKey.version };
        continue;
      }
      report.present++;
      try {
        decoded = decodeRaw(schemaKey, raw);
      } catch (e1) {
        var rebuilt = schemaKey.defaults();
        var rebuiltRaw = encodeValue(schemaKey, rebuilt);
        if (writeRaw(key, rebuiltRaw)) {
          report.repaired.push({
            key: key,
            reason: 'json-parse-failed:' + String(e1 && e1.message || e1),
            before: preview(raw),
            after: preview(rebuilt)
          });
          report.details[key] = { status: 'repaired', reason: 'json-parse-failed' };
        } else {
          report.failed.push({ key: key, reason: 'write-failed' });
          report.details[key] = { status: 'failed', reason: 'write-failed' };
        }
        continue;
      }
      result = schemaKey.validate(decoded);
      if (result.ok) {
        var canonicalRaw = encodeValue(schemaKey, decoded);
        if (canonicalRaw !== raw) {
          if (writeRaw(key, canonicalRaw)) {
            report.repaired.push({
              key: key,
              reason: 'non-canonical',
              before: preview(raw),
              after: preview(canonicalRaw)
            });
            report.details[key] = { status: 'repaired', reason: 'non-canonical' };
          } else {
            report.failed.push({ key: key, reason: 'write-failed' });
            report.details[key] = { status: 'failed', reason: 'write-failed' };
          }
          continue;
        }
        report.healthy.push(key);
        report.details[key] = { status: 'ok', version: schemaKey.version };
        continue;
      }
      encoded = encodeValue(schemaKey, result.fixed);
      if (writeRaw(key, encoded)) {
        report.repaired.push({
          key: key,
          reason: result.reason,
          before: preview(raw),
          after: preview(encoded)
        });
        report.details[key] = { status: 'repaired', reason: result.reason };
      } else {
        report.failed.push({ key: key, reason: 'write-failed' });
        report.details[key] = { status: 'failed', reason: 'write-failed' };
      }
    }

    for (i = 0; i < stored.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(SCHEMA, stored[i])) report.foreignKeys.push(stored[i]);
    }

    report.ok = report.failed.length === 0;
    report.status = report.failed.length ? 'failed' : (report.repaired.length ? 'healed' : 'ok');
    manager.lastReport = report;
    return report;
  };

  /* --------------------------------------------------------------------------
   * 8. exportCode / importCode — CRC32-guarded Base64 save code
   * ------------------------------------------------------------------------ */
  manager.exportCode = function exportCode() {
    var payload = {}, i, key, raw, decoded, result, canonical;
    for (i = 0; i < KEY_LIST.length; i++) {
      key = KEY_LIST[i];
      raw = readRaw(key);
      if (raw === null) continue;
      try { decoded = decodeRaw(SCHEMA[key], raw); }
      catch (e) { decoded = SCHEMA[key].defaults(); }
      result = SCHEMA[key].validate(decoded);
      canonical = result.fixed;   /* validate() always yields a legal value */
      payload[key] = canonical;
    }
    var body = canonicalString(payload);
    var envelope = { version: ENVELOPE_VERSION, payload: payload, crc32: hex8(crc32(body)) };
    var code = encodeUtf8Base64(JSON.stringify(envelope));
    manager.lastExport = { at: new Date().toISOString(), keys: Object.keys(payload).length,
                           crc32: envelope.crc32, length: code.length };
    return code;
  };

  function importFail(code, message, extra) {
    var failure = { ok: false, code: code, message: message, keys: 0, applied: 0, timestamp: Date.now() };
    if (extra) { for (var k in extra) failure[k] = extra[k]; }
    manager.lastImport = failure;
    return failure;
  }

  manager.importCode = function importCode(code) {
    if (typeof code !== 'string' || code.replace(/\s+/g, '') === '') {
      return importFail('E_BAD_INPUT', 'save code must be a non-empty string');
    }
    var normalized = code.replace(/\s+/g, '');
    var text = decodeUtf8Base64(normalized);
    if (text === null) return importFail('E_BAD_BASE64', 'save code is not valid Base64');

    var envelope;
    try { envelope = JSON.parse(text); }
    catch (e) { return importFail('E_BAD_JSON', 'save code payload is not valid JSON'); }

    if (!isObj(envelope)) return importFail('E_BAD_ENVELOPE', 'save code envelope is not an object');
    if (envelope.version !== ENVELOPE_VERSION) {
      return importFail('E_UNSUPPORTED_VERSION',
        'unsupported save code version: ' + String(envelope.version));
    }
    if (!isObj(envelope.payload)) return importFail('E_BAD_PAYLOAD', 'save code payload is not an object');
    if (typeof envelope.crc32 !== 'string') return importFail('E_BAD_CRC_FIELD', 'save code has no crc32 field');

    var expected = envelope.crc32.toLowerCase();
    var computed = hex8(crc32(canonicalString(envelope.payload)));
    /* @defect:crc-guard */
    if (computed !== expected) {
      return importFail('E_CRC_MISMATCH',
        'payload checksum mismatch: expected ' + expected + ', computed ' + computed,
        { expected: expected, computed: computed });
    }

    /* Stage every write first: a code that validates nowhere must not touch
     * the live save. Only after the whole payload is staged do we commit. */
    var staged = [], repaired = [], unknown = [], payload = envelope.payload, keys = Object.keys(payload);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (!Object.prototype.hasOwnProperty.call(SCHEMA, key)) { unknown.push(key); continue; }
      var result = SCHEMA[key].validate(payload[key]);
      staged.push([key, encodeValue(SCHEMA[key], result.fixed)]);
      if (!result.ok) repaired.push({ key: key, reason: result.reason });
    }
    if (staged.length === 0) return importFail('E_EMPTY_PAYLOAD', 'save code carries no known key');

    var applied = 0, writeErrors = [], rollbackFailed = [], backup = [];
    for (var j = 0; j < staged.length; j++) {
      var bk = staged[j][0], oldRaw = readRaw(bk);
      if (writeRaw(bk, staged[j][1])) {
        backup.push([bk, oldRaw]);
        applied++;
      } else {
        writeErrors.push(bk);
        break;
      }
    }
    if (writeErrors.length) {
      /* Atomic promise: restore every key written before the failure. */
      for (var rb = backup.length - 1; rb >= 0; rb--) {
        var rk = backup[rb][0], rv = backup[rb][1];
        if (rv === null) {
          try { storage().removeItem(rk); } catch (e) { rollbackFailed.push(rk); }
        } else if (!writeRaw(rk, rv)) {
          rollbackFailed.push(rk);
        }
      }
      applied = 0;
    }
    var out = {
      ok: writeErrors.length === 0,
      code: writeErrors.length ? 'E_WRITE_FAILED' : 'OK',
      message: writeErrors.length ? ('save write failed: ' + writeErrors.join(', ')) : undefined,
      rollbackFailed: rollbackFailed,
      keys: staged.length,
      applied: applied,
      repaired: repaired,
      unknownKeys: unknown,
      writeErrors: writeErrors,
      crc32: computed,
      timestamp: Date.now()
    };
    manager.lastImport = out;
    return out;
  };

  /* Convenience helpers used by the verification suite and by host wiring. */
  manager.validateKey = function validateKey(key, rawValue) {
    var schemaKey = SCHEMA[key];
    if (!schemaKey) return { ok: false, fixed: null, reason: 'unknown-key' };
    return schemaKey.validate(rawValue);
  };

  manager.readTyped = function readTyped() {
    var out = {}, i, key, raw, decoded;
    for (i = 0; i < KEY_LIST.length; i++) {
      key = KEY_LIST[i];
      raw = readRaw(key);
      if (raw === null) continue;
      try { decoded = decodeRaw(SCHEMA[key], raw); out[key] = decoded; }
      catch (e) { out[key] = null; }
    }
    return out;
  };

  manager.encodeFor = function encodeFor(key, value) {
    var schemaKey = SCHEMA[key];
    return schemaKey ? encodeValue(schemaKey, value) : null;
  };

  manager.crc32 = crc32;
  manager.canonicalString = canonicalString;
  manager.encodeUtf8Base64 = encodeUtf8Base64;
  manager.decodeUtf8Base64 = decodeUtf8Base64;

  global.StarfieldSaveManager = manager;
})(typeof window !== 'undefined' ? window : globalThis);
