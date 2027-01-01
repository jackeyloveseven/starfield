
/* =========================================================================
 * 航行委托 · VOYAGE CONTRACTS  (v2)
 * -------------------------------------------------------------------------
 * 航程中的短目标：一声声呐、一次跃迁、一段抵近、一次借力。
 * 版式沿用作品自己的仪表语言：发丝线、宽字距小字、衬线标题、无卡片底。
 * ========================================================================= */
(function () {
  'use strict';
  if (window.SFVoyage) return;

  var P = window.SFProbe;
  if (!P) return;

  var STREAK_KEY = 'sf_contract_streak_v1';
  var FIRST_DELAY = 10;
  var GAP = 14;

  function readStreak() {
    try { return parseInt(localStorage.getItem(STREAK_KEY) || '0', 10) || 0; } catch (e) { return 0; }
  }
  function writeStreak(v) { try { localStorage.setItem(STREAK_KEY, String(v)); } catch (e) {} }

  function gearIndex() { try { return window.Starfield.getState().warpGear || 0; } catch (e) { return 0; } }
  function travelNow() { try { return window.Starfield.getState().travel || 0; } catch (e) { return 0; } }
  function pausedNow() { try { return !!window.Starfield.getState().paused; } catch (e) { return false; } }

  var _isTouchUi = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 900px), (pointer: coarse)').matches);
  var POOL = [
    {
      id: 'survey', name: '深空测绘', dur: 75,
      hint: _isTouchUi ? '点按「声呐」扫描锁定天体' : '按 F 对锁定天体发出巡天声呐',
      feasible: function () { return !!(window.StarfieldSonar && window.StarfieldSonar.currentTarget); },
      begin: function (c) { c.base = P.scans; },
      done: function (c) { return P.scans - c.base >= 2; },
      text: function (c) { return '声呐 ' + Math.min(2, P.scans - c.base) + ' / 2'; },
      ratio: function (c) { return Math.min(1, (P.scans - c.base) / 2); }
    },
    {
      id: 'warp', name: '曲率跃迁', dur: 60,
      hint: _isTouchUi ? '长按屏幕或点曲率推至 5.0c' : 'Shift / BOOST 推进到 5.0c 以上',
      feasible: function () { return gearIndex() < 1; },
      begin: function (c) { c.base = gearIndex(); },
      done: function (c) { return gearIndex() >= 1; },
      text: function () { return '曲率 ' + gearIndex() + ' / 1'; },
      ratio: function () { return Math.min(1, gearIndex() / 1); }
    },
    {
      id: 'voyage', name: '远航里程', dur: 100,
      hint: '沿引力走廊继续推进',
      feasible: function () { return true; },
      begin: function (c) { c.base = travelNow(); },
      done: function (c) { return travelNow() - c.base >= 2600; },
      text: function (c) { return Math.round(Math.max(0, travelNow() - c.base)) + ' / 2600 单位'; },
      ratio: function (c) { return Math.min(1, Math.max(0, travelNow() - c.base) / 2600); }
    },
    {
      id: 'approach', name: '抵近观测', dur: 90,
      hint: '把与最近天体的距离压到 2,000 单位内',
      feasible: function () { var n = P.nearest(); return !!(n && n.d > 2000 && n.d < 9000); },
      begin: function (c) { var n = P.nearest(); c.base = n ? Math.round(n.d) : 0; },
      done: function () { var n = P.nearest(); return !!(n && n.d < 2000); },
      text: function () { var n = P.nearest(); return '最近天体 ' + (n ? Math.round(n.d) : '—') + ' / 2000'; },
      ratio: function (c) { var n = P.nearest(); if (!n || !c.base) return 0; return Math.min(1, Math.max(0, (c.base - n.d) / Math.max(1, c.base - 2000))); }
    },
    {
      id: 'sling', name: '引力借力', dur: 90,
      hint: '切进引力走廊，触发一次弹弓激波',
      feasible: function () { try { return window.Starfield.getState().sling > 0.1; } catch (e) { return false; } },
      begin: function (c) { c.base = P.surges; },
      done: function (c) { return P.surges - c.base >= 1; },
      text: function () { return '借力 ' + (P.surges - (state.active ? state.active.base : P.surges)) + ' / 1'; },
      ratio: function (c) { return Math.min(1, (P.surges - c.base) / 1); }
    },
    {
      id: 'salvage', name: '深空打捞', dur: 90,
      hint: '靠近并打捞漂流的战备物资残骸',
      feasible: function () {
        return !!(window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.derelicts);
      },
      begin: function (c) {
        c.base = window.StarfieldInFlightExtraction ? window.StarfieldInFlightExtraction.cargo.length : 0;
      },
      done: function (c) {
        var cur = window.StarfieldInFlightExtraction ? window.StarfieldInFlightExtraction.cargo.length : 0;
        return cur > c.base;
      },
      text: function (c) {
        var cur = window.StarfieldInFlightExtraction ? window.StarfieldInFlightExtraction.cargo.length : 0;
        return '打捞物资 ' + Math.min(1, Math.max(0, cur - c.base)) + ' / 1';
      },
      ratio: function (c) {
        var cur = window.StarfieldInFlightExtraction ? window.StarfieldInFlightExtraction.cargo.length : 0;
        return Math.min(1, Math.max(0, cur - c.base));
      }
    },
    {
      id: 'pirate', name: '反制伏击', dur: 85,
      hint: '在虚空海盗拦截中突围或保持航程',
      feasible: function () {
        return !!(window.StarfieldInFlightExtraction);
      },
      begin: function (c) { c.base = travelNow(); },
      done: function (c) { return travelNow() - c.base >= 1800; },
      text: function (c) { return '突围 ' + Math.round(Math.min(1800, Math.max(0, travelNow() - c.base))) + ' / 1800'; },
      ratio: function (c) { return Math.min(1, Math.max(0, travelNow() - c.base) / 1800); }
    },
    {
      id: 'shockwave', name: '激波借力', dur: 90,
      hint: '借助天体近心点触发连锁引力激波',
      feasible: function () { return true; },
      begin: function (c) { c.base = P.surges; },
      done: function (c) { return (P.surges - c.base) >= 1; },
      text: function (c) { return '激波共振 ' + Math.min(1, P.surges - c.base) + ' / 1'; },
      ratio: function (c) { return Math.min(1, (P.surges - c.base) / 1); }
    },
    {
      id: 'cloud_pierce', name: '低空穿云', dur: 95,
      hint: '切入近地走廊压入 4,500 距离内',
      feasible: function () { var n = P.nearest(); return !!(n && n.d > 4500 && n.d < 12000); },
      begin: function (c) { var n = P.nearest(); c.base = n ? Math.round(n.d) : 0; },
      done: function () { var n = P.nearest(); return !!(n && n.d < 4500); },
      text: function () { var n = P.nearest(); return '近地距离 ' + (n ? Math.round(n.d) : '—') + ' / 4500'; },
      ratio: function (c) { var n = P.nearest(); if (!n || !c.base) return 0; return Math.min(1, Math.max(0, (c.base - n.d) / Math.max(1, c.base - 4500))); }
    }
  ];

  var style = document.createElement('style');
  style.id = 'sf-contract-style';
  style.textContent = [
    'body.sf-modal-open #sf-contract-hud,body.modal-open #sf-contract-hud{display:none !important}',
    '#sf-contract-hud{position:fixed;right:var(--pad,40px);top:calc(var(--pad,40px) + 34px);z-index:820;pointer-events:none;text-align:right;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;opacity:0;transform:translateY(-3px);transition:opacity .45s ease,transform .45s ease;text-shadow:0 2px 10px rgba(0,0,0,.85)}',
    '#sf-contract-hud.show{opacity:1;transform:none}',
    '#sf-contract-hud .sc-head{display:flex;align-items:baseline;justify-content:flex-end;gap:12px}',
    '#sf-contract-hud .sc-kicker{font-size:8px;letter-spacing:.24em;color:rgba(244,208,111,.72)}',
    '#sf-contract-hud .sc-time{font-size:10px;letter-spacing:.12em;color:rgba(230,237,242,.8);font-variant-numeric:tabular-nums}',
    '#sf-contract-hud .sc-name{font-family:"Songti SC","Noto Serif SC",serif;font-size:14px;letter-spacing:.1em;color:#f4e7c8;margin-top:5px}',
    '#sf-contract-hud .sc-bar{position:relative;height:1px;width:118px;margin:7px 0 6px auto;background:rgba(230,237,242,.16);overflow:hidden}',
    '#sf-contract-hud .sc-bar i{position:absolute;inset:0;transform-origin:right;transform:scaleX(0);background:linear-gradient(90deg,rgba(244,208,111,.35),#f4d06f);transition:transform .3s ease}',
    '#sf-contract-hud .sc-meta{font-size:8.5px;letter-spacing:.1em;color:rgba(230,237,242,.52)}',
    '#sf-contract-hud .sc-meta b{color:rgba(244,208,111,.9);font-weight:500}',
    '#sf-contract-hud.done .sc-kicker{color:rgba(126,231,135,.9)}',
    '#sf-contract-hud.done .sc-bar i{background:#7ee787}',
    '@media (max-width:900px), (pointer: coarse){#sf-contract-hud{right:calc(max(env(safe-area-inset-right,0px), 14px));top:calc(max(env(safe-area-inset-top,0px), 24px) + 4px);max-width:min(165px, 44vw);text-align:right;z-index:840}#sf-contract-hud .sc-name{font-size:11px}#sf-contract-hud .sc-bar{width:80px;margin-left:auto}}',
    '@media (max-width:900px) and (max-height:580px){#sf-contract-hud{top:calc(max(env(safe-area-inset-top,0px), 12px) + 4px);right:calc(max(env(safe-area-inset-right,0px), 14px));max-width:min(180px, 26vw)}}'
  ].join('');
  (document.head || document.documentElement).appendChild(style);

  var hud = document.createElement('div');
  hud.id = 'sf-contract-hud';
  hud.setAttribute('aria-live', 'polite');
  hud.innerHTML =
    '<div class="sc-head"><span class="sc-kicker">VOYAGE CONTRACT</span><span class="sc-time"></span></div>' +
    '<div class="sc-name"></div>' +
    '<div class="sc-bar"><i></i></div>' +
    '<div class="sc-meta"></div>';
  document.body.appendChild(hud);

  var elKicker = hud.querySelector('.sc-kicker');
  var elTime = hud.querySelector('.sc-time');
  var elName = hud.querySelector('.sc-name');
  var elFill = hud.querySelector('.sc-bar i');
  var elMeta = hud.querySelector('.sc-meta');

  var state = { active: null, cooldown: FIRST_DELAY, streak: readStreak(), flashUntil: 0, lastId: '' };

  function pick() {
    var pool = POOL.filter(function (c) { return c.id !== state.lastId && c.feasible(); });
    if (!pool.length) pool = POOL.filter(function (c) { return c.feasible(); });
    if (!pool.length) pool = [POOL[2]];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function begin(c) {
    var inst = { def: c, left: c.dur, dur: c.dur, base: 0 };
    c.begin(inst);
    state.active = inst;
    state.lastId = c.id;
    hud.classList.remove('done');
    elKicker.textContent = 'VOYAGE CONTRACT';
    elName.textContent = c.name;
    elTime.textContent = mmss(inst.left);
    elFill.style.transform = 'scaleX(0)';
    elMeta.textContent = c.hint;
    hud.classList.add('show');
  }

  function reward(streak) { return 2 + Math.min(2, Math.max(0, streak)); }

  function complete() {
    var inst = state.active;
    if (!inst) return;
    state.streak += 1;
    writeStreak(state.streak);
    var n = reward(state.streak - 1);
    if (window.StarfieldHatch && typeof window.StarfieldHatch.addCores === 'function') {
      window.StarfieldHatch.addCores(n);
    }
    var dustBonus = 350 + state.streak * 60;
    if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.addSecuredCredits === 'function') {
      window.StarfieldInFlightExtraction.addSecuredCredits(dustBonus);
    }
    if (typeof window.toast === 'function') window.toast('✦ 航行委托达成：' + inst.def.name + ' · +' + n + ' 天体核心 · +' + dustBonus + ' 星尘 ✦', 3.2);
    state.active = null;
    state.cooldown = GAP;
    state.flashUntil = performance.now() + 2600;
    hud.classList.add('done');
    elKicker.textContent = 'CONTRACT COMPLETE';
    elName.textContent = '+' + n + ' 天体核心';
    elTime.textContent = '连击 ×' + state.streak;
    elFill.style.transform = 'scaleX(1)';
    elMeta.textContent = '已记入航行日志';
  }

  function expire() {
    var inst = state.active;
    if (!inst) return;
    if (state.streak > 0) { state.streak = 0; writeStreak(0); }
    state.active = null;
    state.cooldown = GAP;
    state.flashUntil = performance.now() + 1600;
    hud.classList.remove('done');
    elKicker.textContent = 'CONTRACT EXPIRED';
    elName.textContent = inst.def.name;
    elTime.textContent = '—';
    elFill.style.transform = 'scaleX(0)';
    elMeta.textContent = '换一张继续飞';
  }

  function mmss(sec) {
    var s = Math.max(0, Math.ceil(sec));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function render() {
    var inst = state.active;
    if (!inst) return;
    elTime.textContent = mmss(inst.left);
    elFill.style.transform = 'scaleX(' + inst.def.ratio(inst).toFixed(3) + ')';
    elMeta.innerHTML = inst.def.text(inst) + (state.streak > 0 ? ' &nbsp;·&nbsp; <b>连击 ×' + state.streak + '</b>' : '');
  }

  var last = performance.now();
  var _expCheckTick = 0;
  function step() {
    var now = performance.now();
    var dt = Math.min(0.5, (now - last) / 1000);
    last = now;

    var started = false;
    try { started = !!window.Starfield.getState().started; } catch (e) {}
    if (!started || pausedNow() || document.hidden) { hud.classList.remove('show'); return; }

    // 节流推进 3 档动态远征契约（约 1Hz，零帧率负担）
    _expCheckTick = (_expCheckTick + 1) % 5;
    if (_expCheckTick === 0 && window.SF_Expeditions && typeof window.SF_Expeditions.check === 'function') {
      try {
        var _ep = window.SF_Expeditions.check();
        var _expBtn = document.getElementById('sf-contract-exp-btn');
        if (_expBtn) {
          var _canClaim = !!(_ep && _ep.done && window.SF_Expeditions.active && !window.SF_Expeditions.active.claimed);
          _expBtn.textContent = _canClaim ? '✦ 领远征' : '远征 ↗';
          _expBtn.classList.toggle('primary', _canClaim);
        }
      } catch (eExp) {}
    }

    if (state.flashUntil && now < state.flashUntil) { hud.classList.add('show'); return; }
    if (state.flashUntil && now >= state.flashUntil) {
      state.flashUntil = 0;
      hud.classList.remove('show');
    }

    if (state.active || state.flashUntil) hud.classList.add('show');

    if (!state.active) {
      state.cooldown -= dt;
      if (state.cooldown <= 0) begin(pick());
      return;
    }

    state.active.left -= dt;
    if (state.active.def.done(state.active)) { complete(); return; }
    if (state.active.left <= 0) { expire(); return; }
    render();
  }

  setInterval(step, 200);

  window.SFVoyage = {
    pool: POOL.map(function (c) { return c.id; }),
    state: function () {
      return {
        active: state.active ? state.active.def.id : null,
        name: state.active ? state.active.def.name : null,
        hint: state.active ? state.active.def.hint : null,
        ratio: state.active ? state.active.def.ratio(state.active) : 0,
        left: state.active ? Math.round(state.active.left) : 0,
        streak: state.streak,
        cooldown: Math.max(0, Math.round(state.cooldown)),
        visible: hud.classList.contains('show')
      };
    },
    force: function (id) {
      var def = null;
      for (var i = 0; i < POOL.length; i++) if (POOL[i].id === id) def = POOL[i];
      if (!def) return false;
      state.flashUntil = 0;
      begin(def);
      return true;
    },
    next: function () {
      state.flashUntil = 0;
      var c = pick();
      begin(c);
      return c ? c.id : null;
    },
    completeNow: function () {
      if (!state.active) begin(pick());
      complete();
      return true;
    },
    reset: function () { state.active = null; state.cooldown = FIRST_DELAY; state.flashUntil = 0; hud.classList.remove('show'); }
  };
})();
