
/* ---- hatch roll ---------------------------------------------------------
 * A planet is a function of (seed, minutes, session index): deterministic, so
 * the same history always yields the same collection.
 * ------------------------------------------------------------------------*/
(function () {
  const KEY = 'sf_collection_v1';
  const TIERS = {
    common: {
      cn: '常见',
      title: '钛银深青 · 漫游星界',
      color: '#7dd3fc',
      border: 'rgba(125, 211, 252, 0.45)',
      glow: 'rgba(56, 189, 248, 0.28)',
      accent: '#38bdf8',
      badgeBg: 'rgba(56, 189, 248, 0.12)',
      grad: 'linear-gradient(150deg, rgba(15, 23, 42, 0.98) 0%, rgba(12, 74, 110, 0.85) 60%, rgba(7, 12, 20, 0.98) 100%)',
      rank: 0
    },
    rare: {
      cn: '稀有',
      title: '极光碧玉 · 深空灵光',
      color: '#34d399',
      border: 'rgba(52, 211, 153, 0.52)',
      glow: 'rgba(16, 185, 129, 0.32)',
      accent: '#10b981',
      badgeBg: 'rgba(16, 185, 129, 0.14)',
      grad: 'linear-gradient(150deg, rgba(6, 38, 31, 0.98) 0%, rgba(4, 120, 87, 0.85) 60%, rgba(5, 20, 16, 0.98) 100%)',
      rank: 1
    },
    epic: {
      cn: '史诗',
      title: '星云紫晶 · 虚空奇观',
      color: '#c084fc',
      border: 'rgba(192, 132, 252, 0.58)',
      glow: 'rgba(168, 85, 247, 0.38)',
      accent: '#a855f7',
      badgeBg: 'rgba(168, 85, 247, 0.16)',
      grad: 'linear-gradient(150deg, rgba(30, 17, 58, 0.98) 0%, rgba(88, 28, 135, 0.85) 60%, rgba(11, 7, 24, 0.98) 100%)',
      rank: 2
    },
    legend: {
      cn: '传说',
      title: '曜金日曜 · 恒星加冕',
      color: '#fbbf24',
      border: 'rgba(251, 191, 36, 0.68)',
      glow: 'rgba(245, 158, 11, 0.42)',
      accent: '#f59e0b',
      badgeBg: 'rgba(245, 158, 11, 0.18)',
      grad: 'linear-gradient(150deg, rgba(38, 25, 4, 0.98) 0%, rgba(120, 53, 15, 0.88) 60%, rgba(18, 10, 3, 0.98) 100%)',
      rank: 3
    },
    myth: {
      cn: '神话',
      title: '奇点幻彩 · 高维神话',
      color: '#f472b6',
      border: 'rgba(244, 114, 182, 0.72)',
      glow: 'rgba(236, 72, 153, 0.48)',
      accent: '#e879f9',
      badgeBg: 'rgba(244, 114, 182, 0.20)',
      grad: 'linear-gradient(150deg, rgba(37, 9, 30, 0.98) 0%, rgba(74, 4, 78, 0.88) 40%, rgba(23, 37, 84, 0.92) 100%)',
      rank: 4
    }
  };
  const TABLE = {
    15: [['common', 78], ['rare', 20], ['epic', 2]],
    30: [['common', 40], ['rare', 45], ['epic', 13], ['legend', 2]],
    60: [['rare', 35], ['epic', 45], ['legend', 18], ['myth', 2]]
  };
  // names are assembled, not drawn from a list: a planet should read as one of
  // a kind, not as a card number
  const PRE = ['青', '赤', '素', '幽', '曜', '寒', '沉', '远', '微', '孤', '霜', '烬'];
  const MID = ['沙', '海', '环', '渊', '庭', '脊', '野', '穹', '湖', '垣'];
  const SUF = ['星', '珠', '世界', '之眼', '残响', '孤岛'];

  function hash32(x) {
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return (x ^ (x >>> 16)) >>> 0;
  }

  function mulberry(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; }
  }
  function write(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(-200))); } catch (e) {}
  }

  function pick(minutes, u) {
    const table = TABLE[minutes] || TABLE[15];
    const total = table.reduce((s, r) => s + r[1], 0);
    let x = u * total;
    for (const [tier, w] of table) { if ((x -= w) <= 0) return tier; }
    return table[table.length - 1][0];
  }

  function roll(minutes) {
    minutes = [15, 30, 60].includes(minutes) ? minutes : 15;
    const list = read();
    // The collection is capped at 200 entries, so using its length as the seed
    // froze after 200 rolls: every later session returned the same planet.
    let idx = 0;
    try {
      idx = parseInt(localStorage.getItem('sf_rolls_v1') || '0', 10) || 0;
      localStorage.setItem('sf_rolls_v1', String(idx + 1));
    } catch (e) { idx = list.length; }
    // deterministic per (session count, duration); the wall clock only labels it
    const seed = (hash32(idx + 1) ^ Math.imul(hash32(minutes), 0x9e3779b1)) >>> 0;
    const u = (k) => hash32(seed ^ Math.imul(k, 0x9e3779b1)) / 4294967296;
    let tier = pick(minutes, u(1));
    // Pity is measured in *focused minutes*, not in rolls. A roll-count pity on
    // the 15-minute table fired constantly (2% epic means an eight-roll dry
    // streak is normal) and inflated rare to 48% against a 20% table.
    let dryMin = 0;
    try { dryMin = parseInt(localStorage.getItem('sf_dry_v1') || '0', 10) || 0; } catch (e) {}
    if (dryMin >= 300 && TIERS[tier].rank < 2) tier = 'epic';
    try {
      localStorage.setItem('sf_dry_v1', String(TIERS[tier].rank >= 2 ? 0 : dryMin + minutes));
    } catch (e) {}
    // v140: a pending encounter gives this roll its identity. The tier still
    // comes from the table; only name, hue, id provenance and the bound flag
    // change. With no pending record this is the original random path.
    let pending = null;
    try { pending = JSON.parse(localStorage.getItem('sf_pending_planet_v1') || 'null'); } catch (e) { pending = null; }
    if (!pending || typeof pending !== 'object' || !pending.name) pending = null;
    const bound = !!pending;
    const name = bound ? String(pending.name)
      : PRE[(u(2) * PRE.length) | 0] + MID[(u(3) * MID.length) | 0] + SUF[(u(4) * SUF.length) | 0];
    const kindTag = bound ? (String(pending.kind || 'unknown').replace(/[^a-z0-9]+/gi, '').slice(0, 16) || 'unknown') : '';
    const hue = (bound && isFinite(Number(pending.hue)))
      ? ((Math.round(Number(pending.hue)) % 360) + 360) % 360
      : Math.round(u(5) * 360);
    const _cTypes = ['ocean', 'lava', 'forest', 'city', 'ice', 'desert', 'gas'];
    const _cManifs = ['skimming_water', 'mothership_fleet', 'protoss_crystal', 'zerg_biomorphic', 'earth_egg', 'cyber_metropolis', 'dune_arrakis', 'shattered_cataclysm', 'super_storm', 'dark_void'];
    const _cForms = ['nascent', 'mature', 'declining', 'anomalous'];
    let _cManif = (bound && pending.manif) ? String(pending.manif) : null;
    if (!_cManif && window.SFPlanetGL && typeof window.SFPlanetGL.manifFor === 'function') {
      try { const _mf = window.SFPlanetGL.manifFor({ id: 'p' + idx, hue: hue, tier: tier }); if (_mf && _mf.id) _cManif = _mf.id; } catch (e) {}
    }
    if (!_cManif || _cManifs.indexOf(_cManif) < 0) _cManif = _cManifs[Math.floor(u(6) * _cManifs.length) % _cManifs.length];
    let _cType = (bound && pending.type && _cTypes.indexOf(String(pending.type)) >= 0)
      ? String(pending.type)
      : _cTypes[Math.floor(u(7) * _cTypes.length) % _cTypes.length];
    const _cForm = _cForms[Math.floor(u(8) * _cForms.length) % _cForms.length];
    const item = {
      id: bound ? 'b' + kindTag + '-' + Date.now().toString(36) + idx
                : 'p' + Date.now().toString(36) + idx,
      tier: tier,
      name: name,
      minutes: minutes,
      hue: hue,
      codexType: _cType,
      codexManif: _cManif,
      codexForm: _cForm,
      at: new Date().toISOString().slice(0, 10), ts: Date.now(),
    focusAtBirth: (function(){ try { return parseInt(localStorage.getItem('sf_total_focus_v1')||'0',10)||0; } catch(e){ return 0; } })(),
      bound: bound,
      from: bound ? { kind: String(pending.kind || 'unknown'), name: String(pending.name) } : null
    };
    list.push(item);
    write(list);
    if (bound) { try { localStorage.removeItem('sf_pending_planet_v1'); } catch (e) {} }
    try {
      if (window.Codex && typeof window.Codex.discover280 === 'function') {
        window.Codex.discover280(_cType, _cManif, _cForm);
      }
    } catch (e) {}
    return item;
  }

  // --- Unopened Planetary Cores & Escort Orbits ---
  const CORE_KEY = 'sf_unopened_cores_v1';
  const ESCORT_KEY = 'sf_escorts_v1';

  // ==========================================================================
  // 随行护航词条与羁绊（Build 212 战役 2）
  // 词条由卡片 id 确定性派生（同一张卡永远是同一个词条，不写入 localStorage，
  // 老存档无需迁移）；卡片品阶决定词条强度倍率，2/3 张同系触发羁绊。
  // ==========================================================================
  const ESCORT_TRAITS = [
    { id: 'sling',   name: '引力弹弓增幅',   short: '弹弓', unit: 0.18, kind: 'pct'  },
    { id: 'tractor', name: '牵引光束提速',   short: '牵引', unit: 0.20, kind: 'pct'  },
    { id: 'refine',  name: '货舱淬炼倍率',   short: '淬炼', unit: 0.15, kind: 'flat' },
    { id: 'warp',    name: '跃迁节能',       short: '跃迁', unit: 0.12, kind: 'pct'  },
    { id: 'gate',    name: '共振门连击延长', short: '连击', unit: 1.20, kind: 'sec'  },
    { id: 'focus',   name: '番茄钟星核掉率', short: '星核', unit: 1.00, kind: 'core' }
  ];
  const TIER_TRAIT_MULT = { common: 0.6, rare: 1.0, epic: 1.25, legend: 1.4, myth: 1.5 };
  const TRAIT_BY_ID = (function () {
    const m = {};
    for (let i = 0; i < ESCORT_TRAITS.length; i++) m[ESCORT_TRAITS[i].id] = ESCORT_TRAITS[i];
    return m;
  })();

  function strHash(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function traitOf(item) {
    if (!item || !item.id) return null;
    return ESCORT_TRAITS[strHash(String(item.id)) % ESCORT_TRAITS.length];
  }

  // 卡面/列表用的短标签，如 "◆ 跃迁 +12%"。字数受控，避免撑破 320px 宽的卡面。
  function formatTrait(item) {
    const t = traitOf(item);
    if (!t) return '';
    const mult = TIER_TRAIT_MULT[item.tier] || 1.0;
    const v = t.unit * mult;
    let num;
    if (t.kind === 'core') num = '+' + Math.max(1, Math.round(v)) + '颗';
    else if (t.kind === 'sec') num = '窗口+' + v.toFixed(1) + 's';
    else num = '+' + Math.round(v * 100) + '%';
    return '◆ ' + t.short + ' ' + num;
  }

  let _bondCache = null, _bondAt = 0;
  function getTraitBonuses() {
    const now = Date.now();
    // 500ms 刷新窗：打捞进度这类每帧调用的地方不会反复读 localStorage
    if (_bondCache && (now - _bondAt) < 500) return _bondCache;
    const ids = getEscorts();
    const bonus = { sling: 0, tractor: 0, refine: 0, warp: 0, gate: 0, focus: 0 };
    const counts = {};
    const picked = [];
    const col = read();
    const byId = {};
    for (let i = 0; i < col.length; i++) if (col[i] && col[i].id) byId[col[i].id] = col[i];
    for (let i = 0; i < ids.length; i++) {
      const it = byId[ids[i]];
      if (!it) continue;
      const t = traitOf(it);
      if (!t) continue;
      const mult = TIER_TRAIT_MULT[it.tier] || 1.0;
      bonus[t.id] += t.unit * mult;
      counts[t.id] = (counts[t.id] || 0) + 1;
      picked.push({ trait: t.id, name: t.name, value: t.unit * mult,
                    itemId: it.id, itemName: it.name, tier: it.tier });
    }
    const bonds = [];
    let bondLevel = 0;
    for (const tid in counts) {
      if (counts[tid] >= 2) {
        const lv = counts[tid] >= 3 ? 2 : 1;
        bonus[tid] *= (lv === 2 ? 1.6 : 1.25);
        if (lv > bondLevel) bondLevel = lv;
        bonds.push({ id: tid, name: TRAIT_BY_ID[tid] ? TRAIT_BY_ID[tid].name : tid,
                     count: counts[tid], level: lv });
      }
    }
    _bondAt = now;
    _bondCache = { bonus: bonus, counts: counts, bonds: bonds, bondLevel: bondLevel, picked: picked };
    return _bondCache;
  }

  function getUnopenedCores() {
    try {
      const stored = localStorage.getItem(CORE_KEY);
      if (stored === null) {
        localStorage.setItem(CORE_KEY, '3');
        return 3;
      }
      return Math.max(0, parseInt(stored, 10) || 0);
    } catch (e) {
      return 3;
    }
  }

  function setUnopenedCores(n) {
    try { localStorage.setItem(CORE_KEY, String(Math.max(0, n))); } catch (e) {}
    if (window.updateCoreBadges) window.updateCoreBadges();
  }

  function addCores(n = 3) {
    const cur = getUnopenedCores();
    const next = cur + n;
    setUnopenedCores(next);
    const msg = `✦ 已获赠 ${n} 颗未孵化星核 (当前共 ${next} 颗)`; if (typeof showToast === 'function') showToast(msg, 3); else if (typeof window.toast === 'function') window.toast(msg, 3);
    return next;
  }

  function getEscorts() {
    try {
      const a = JSON.parse(localStorage.getItem(ESCORT_KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }

  function setEscorts(list) {
    try { localStorage.setItem(ESCORT_KEY, JSON.stringify(list.slice(0, 3))); } catch (e) {}
    _bondCache = null; _bondAt = 0;
  }

  function toggleEscort(item) {
    if (!item || !item.id) return false;
    let list = getEscorts();
    const idx = list.indexOf(item.id);
    if (idx >= 0) {
      list.splice(idx, 1);
      setEscorts(list);
      const msg = `[护航解编] ${item.name} 已脱离舰队护航`; if (typeof showToast === 'function') showToast(msg, 3); else if (typeof window.toast === 'function') window.toast(msg, 3);
      return false;
    } else {
      if (list.length >= 3) list.shift();
      list.push(item.id);
      setEscorts(list);
      const msg = `[护航入列] ${item.name} 已编入随行护航轨道 ✦`; if (typeof showToast === 'function') showToast(msg, 3); else if (typeof window.toast === 'function') window.toast(msg, 3);
      return true;
    }
  }

  function isEscorted(itemId) {
    return getEscorts().includes(itemId);
  }

  function saveItem(item) {
    if (!item || !item.id) return false;
    const list = read();
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === item.id) {
        list[i] = item;
        write(list);
        return true;
      }
    }
    return false;
  }

  function openNextCore() {
    const cores = getUnopenedCores();
    if (cores <= 0) {
      const msg = '✦ 暂无待孵化星核 · 前往专注远征即可凝聚新星核';
      if (typeof showToast === 'function') showToast(msg, 3);
      else if (typeof window.toast === 'function') window.toast(msg, 3);
      return null;
    }
    setUnopenedCores(cores - 1);
    const item = roll(30);
    if (window.StarfieldHatch && typeof window.StarfieldHatch.openFor === 'function') {
      window.StarfieldHatch.openFor(item, true);
    }
    return item;
  }

  window.StarfieldHatch = {
    roll: roll,
    list: read,
    clear: function () { write([]); },
    tiers: TIERS,
    getUnopenedCores: getUnopenedCores,
    setUnopenedCores: setUnopenedCores,
    addCores: addCores,
    getEscorts: getEscorts,
    setEscorts: setEscorts,
    toggleEscort: toggleEscort,
    isEscorted: isEscorted,
    getTraitBonuses: getTraitBonuses,
    traitOf: traitOf,
    formatTrait: formatTrait,
    escortTraits: ESCORT_TRAITS,
    openNextCore: openNextCore,
    saveItem: saveItem,
    // exposed for distribution probe
    _pick: function (minutes, u) { return pick(minutes, u); }
  };
})();
