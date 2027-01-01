
/* Build 212 战役 2: 深空战术抉择控制（独立作用域，只依赖 window 上的公开 API） */
(function () {
  var wrap = document.getElementById('sf-deep-choice');
  if (!wrap) return;
  var bar = document.getElementById('sf-dc-bar');
  var btnRisk = document.getElementById('sf-dc-risk');
  var btnSafe = document.getElementById('sf-dc-safe');
  if (!btnRisk || !btnSafe) return;

  var DURATION = 5000;
  var TRIGGER_STEP = 12000;   // 每跨 12000 航程单位弹一次
  var COOLDOWN = 60000;
  var timerId = null, deadline = 0, lastCheck = 0, lastTravel = 0, cdUntil = 0, shots = 0;

  function hide() {
    wrap.classList.remove('on');
    wrap.setAttribute('aria-hidden', 'true');
    if (document.body) document.body.classList.remove('sf-choice-open');
    if (timerId) { clearInterval(timerId); timerId = null; }
  }

  function tick() {
    var left = Math.max(0, deadline - Date.now());
    if (bar) bar.style.transform = 'scaleX(' + (left / DURATION).toFixed(3) + ')';
    if (left <= 0) resolve('safe', true);
  }

  function show() {
    if (wrap.classList.contains('on')) return;
    // Build 215 W14：弹胶囊前先开一条事件链（按 travel 决定性地挑，同一位置同一条）。
    // 状态机本身不依赖 UI，所以这里只是把它「武装」起来；文案仍由下面的
    // 硬编码标题提供，节点的真实文案替换留到下一层。
    try {
      if (window.__sfChain && !window.__sfChain.state().active) {
        // 先把上次未完成的链续上（刷新/掉线后仍有进度就接着走），
        // 续不上才新开一条。
        try { window.__sfChain.restore(); } catch (eR) {}
        if (!window.__sfChain.state().active) {
          var _st0 = (window.Starfield && window.Starfield.getState) ? window.Starfield.getState() : null;
          window.__sfChain.begin((_st0 && _st0.travel) || 0);
        }
      }
    } catch (e) {}
    wrap.classList.add('on');
    wrap.setAttribute('aria-hidden', 'false');
    if (document.body) document.body.classList.add('sf-choice-open');
    // Build 215 W14：把胶囊文案换成事件链当前节点的真实文本；
    // 链已结算（不 active）时恢复成原来的默认文案。
    try {
      var _head = wrap.querySelector('.sf-dc-head');
      var _sub = wrap.querySelector('.sf-dc-sub');
      var _bR = document.getElementById('sf-dc-risk');
      var _bS = document.getElementById('sf-dc-safe');
      var _cs = (window.__sfChain && window.__sfChain.state) ? window.__sfChain.state() : null;
      if (_cs && _cs.active && _cs.branches && _cs.branches.length) {
        if (_head) _head.textContent = 'ANOMALY CHAIN · ' + String(_cs.chainId || '').toUpperCase() + ' · ' + (_cs.stage || 1) + '/3';
        if (_sub && _cs.nodeText) _sub.textContent = _cs.nodeText.zh || _cs.nodeText.en || '';
        if (_bR && _cs.branches[0]) {
          var _rB = _bR.querySelector('b');
          var _rSm = _bR.querySelector('small');
          if (_rB) _rB.textContent = (_cs.branches[0].text && _cs.branches[0].text.zh) || '险棋';
          if (_rSm) _rSm.textContent = (_cs.branches[0].hint && _cs.branches[0].hint.zh) || '高风险推进 · 触发深层事件';
        }
        if (_bS && _cs.branches[1]) {
          var _sB = _bS.querySelector('b');
          var _sSm = _bS.querySelector('small');
          if (_sB) _sB.textContent = (_cs.branches[1].text && _cs.branches[1].text.zh) || '保守';
          if (_sSm) _sSm.textContent = (_cs.branches[1].hint && _cs.branches[1].hint.zh) || '稳健推进 · 保存编队状态';
        }
      } else {
        if (_head) _head.textContent = 'DEEP SPACE DECISION';
        if (_sub) _sub.textContent = '前方巨行星引力井 · 战术抉择';
        if (_bR) { var _rB2 = _bR.querySelector('b'); var _rSm2 = _bR.querySelector('small'); if (_rB2) _rB2.textContent = '切入近轨淬炼'; if (_rSm2) _rSm2.textContent = '下一次结算 ×2.0 · 触发海盗追击'; }
        if (_bS) { var _sB2 = _bS.querySelector('b'); var _sSm2 = _bS.querySelector('small'); if (_sB2) _sB2.textContent = '安全绕飞回能'; if (_sSm2) _sSm2.textContent = '立即补给 +180 星尘 · 无风险'; }
      }
    } catch (eUi) {}
    deadline = Date.now() + DURATION;
    if (bar) bar.style.transform = 'scaleX(1)';
    if (timerId) clearInterval(timerId);
    timerId = setInterval(tick, 80);
    if (typeof showToast === 'function') showToast('✦ 前方巨行星引力井 · 战术抉择 ✦', 2);
  }

  function resolve(kind, auto) {
    if (!wrap.classList.contains('on')) return;
    hide();
    cdUntil = Date.now() + COOLDOWN;
    shots += 1;

    // Build 215 W14：若事件链处于激活状态，这次点击交给链状态机处理
    // —— 走完整的三阶段（截获信标 -> 风险追踪 -> 终极破译），
    // 而不是沿用原来一次性的 risk/safe 硬编码后果。
    try {
      var C = window.__sfChain;
      if (C && C.state().active) {
        var _st = C.state();
        var _idx = (kind === 'risk') ? 0 : 1;
        var _bid = _st.branches[_idx] ? _st.branches[_idx].id : (_st.branches[0] ? _st.branches[0].id : null);
        if (_bid) {
          var _r = C.choose(_bid);
          if (typeof showToast === 'function') {
            if (_r && _r.done) {
              var _endTitle = (_r.ending && (_r.ending.title_zh || _r.ending.title || _r.ending.name)) ? (' · ' + (_r.ending.title_zh || _r.ending.title || _r.ending.name)) : '';
              showToast('✦ 事件链终结' + _endTitle + ' · 已归档 ✦', 5);
            } else {
              showToast('✦ 事件链推进 · 第 ' + ((C.state().depth) + 1) + ' 阶段 ✦', 3);
            }
          }
          if (window.__sfDeepChoiceStats) {
            window.__sfDeepChoiceStats.picks[kind] = (window.__sfDeepChoiceStats.picks[kind] || 0) + 1;
          }
          // 链未结束时，下一阶段由主循环下一次 show() 自然触发
          return;
        }
      }
    } catch (eChain) {}

    var ext = window.StarfieldInFlightExtraction;
    if (kind === 'risk') {
      window.__sfDeepRefine = 2.0;
      try {
        if (ext && typeof ext.spawnPiratePatrol === 'function') {
          var st = window.Starfield && window.Starfield.getState ? window.Starfield.getState() : null;
          var tz = st && st.travel ? st.travel : 0;
          ext.spawnPiratePatrol([0, 0, tz], 2);
        }
      } catch (e) {}
      if (typeof showToast === 'function') showToast('✦ 切入近轨：下次撤离倍率 ×2.0 · 追击警报已触发 ✦', 3.5);
    } else {
      try {
        if (ext && typeof ext.addSecuredCredits === 'function') ext.addSecuredCredits(180, true);
      } catch (e) {}
      if (typeof showToast === 'function') {
        showToast(auto ? '✦ 未操作 · 已自动安全绕飞 · +180 星尘 ✦' : '✦ 安全绕飞 · +180 星尘 ✦', 6);
      }
    }
    if (window.__sfDeepChoiceStats) { window.__sfDeepChoiceStats.picks[kind] = (window.__sfDeepChoiceStats.picks[kind] || 0) + 1; }
  }

  btnRisk.addEventListener('click', function () { resolve('risk', false); });
  btnSafe.addEventListener('click', function () { resolve('safe', false); });

  window.__sfDeepChoice = {
    show: show,
    resolve: resolve,
    stats: function () { return { shown: shots, open: wrap.classList.contains('on') }; }
  };
  window.__sfDeepChoiceStats = { picks: {} };

  // ==========================================================================
  // Build 215 W14：3 档动态远征契约（5 / 15 / 25 分钟）。
  // 每次起航可领一份，目标由当前计数器派生（航程 / 弹弓 / 测绘），
  // 达成后在结算卡额外发放星尘与星核碎片。纯状态机，UI 由结算卡读取。
  // ==========================================================================
  window.SF_Expeditions = {
    TIERS: [
      { id: 'short', label: '近程远征 · 5 分钟', minutes: 5,
        goals: [{ k: 'travel', n: 6000 }, { k: 'surges', n: 1 }],
        reward: { dust: 220, cores: 0 } },
      { id: 'mid', label: '中程远征 · 15 分钟', minutes: 15,
        goals: [{ k: 'travel', n: 20000 }, { k: 'surges', n: 3 }, { k: 'scans', n: 2 }],
        reward: { dust: 540, cores: 1 } },
      { id: 'long', label: '远程远征 · 25 分钟', minutes: 25,
        goals: [{ k: 'travel', n: 36000 }, { k: 'surges', n: 6 }, { k: 'scans', n: 4 }],
        reward: { dust: 960, cores: 2 } }
    ],

    active: null,
    KEY: 'sf_expedition_v1',

    open() {
      if (window.StarfieldDebrief && typeof window.StarfieldDebrief.show === 'function') {
        return window.StarfieldDebrief.show({ manual: true });
      }
      return false;
    },

    _snapshot() {
      const S = window.Starfield;
      const st = (S && S.getState) ? S.getState() : {};
      const P = window.SFProbe || {};
      return { travel: (st && st.travel) || 0, surges: P.surges || 0, scans: P.scans || 0 };
    },

    tier(id) {
      for (var i = 0; i < this.TIERS.length; i++) if (this.TIERS[i].id === id) return this.TIERS[i];
      return null;
    },

    begin(id) {
      var t = this.tier(id) || this.TIERS[0];
      var s = this._snapshot();
      this.active = { tierId: t.id, start: s, claimed: false, notified: false, startedAt: Date.now() };
      this._save();
      return this.progress();
    },

    progress() {
      if (!this.active) return null;
      var t = this.tier(this.active.tierId);
      if (!t) return null;
      var now = this._snapshot();
      var rows = t.goals.map(function (g) {
        var from = (this.active.start && this.active.start[g.k]) || 0;
        var got = Math.max(0, ((now && now[g.k]) || 0) - from);
        return { k: g.k, need: g.n, got: got, done: got >= g.n };
      }, this);
      var allDone = rows.every(function (r) { return r.done; });
      return { tierId: t.id, label: t.label, goals: rows, done: allDone, claimed: !!this.active.claimed, reward: t.reward };
    },

    check() {
      var p = this.progress();
      if (!p || !this.active) return p;
      if (p.done && !this.active.claimed && !this.active.notified) {
        this.active.notified = true;
        this._save();
        if (typeof window.toast === 'function') {
          window.toast('✦ 远征契约达成：' + p.label + ' · 点击远征栏或结算卡领取奖励', 3.4);
        }
      }
      return p;
    },

    formatSummary(p) {
      var cur = p || this.progress();
      if (!cur || !cur.goals) return '未接取';
      var NAMES = { travel: '航程', surges: '弹弓', scans: '测绘' };
      return cur.goals.map(function (g) {
        var lbl = NAMES[g.k] || g.k;
        if (g.k === 'travel') {
          return lbl + ' ' + (Math.min(g.got, g.need) / 1000).toFixed(1) + '/' + (g.need / 1000).toFixed(0) + 'K';
        }
        return lbl + ' ' + Math.min(g.got, g.need) + '/' + g.need;
      }).join(' · ');
    },

    // 达成后领取：发星尘（走 ignoreMultiplier，避免被图鉴加成再放大）
    claim() {
      var p = this.progress();
      if (!p || !p.done) return { ok: false, reason: 'not-done' };
      if (this.active && this.active.claimed) return { ok: false, reason: 'already-claimed' };
      var ext = window.StarfieldInFlightExtraction;
      try {
        if (p.reward.dust && ext && ext.addSecuredCredits) ext.addSecuredCredits(p.reward.dust, true);
        if (p.reward.cores && window.StarfieldHatch && window.StarfieldHatch.addCores) {
          window.StarfieldHatch.addCores(p.reward.cores);
        }
      } catch (e) {}
      if (this.active) {
        this.active.claimed = true;
        this.active.notified = true;
      }
      this._save();
      if (typeof window.toast === 'function') {
        window.toast('✦ 远征奖励入账：+' + (p.reward.dust || 0) + ' ST' + (p.reward.cores ? (' · +' + p.reward.cores + ' 星核') : ''), 3.0);
      }
      if (window.StarfieldExpedition && typeof window.StarfieldExpedition.refreshHUD === 'function') {
        window.StarfieldExpedition.refreshHUD(true);
      }
      return { ok: true, reward: p.reward };
    },

    _save() {
      try {
        if (this.active) localStorage.setItem(this.KEY, JSON.stringify(this.active));
        else localStorage.removeItem(this.KEY);
      } catch (e) {}
    },

    restore() {
      try {
        var raw = localStorage.getItem(this.KEY);
        if (!raw) return false;
        var s = JSON.parse(raw);
        if (!s || !s.tierId || !s.start || typeof s.start !== 'object') return false;
        var tier = this.tier(s.tierId);
        if (!tier) { localStorage.removeItem(this.KEY); return false; }
        var cleanStart = {};
        for (var gi = 0; gi < tier.goals.length; gi++) {
          var gk = tier.goals[gi].k;
          var gv = s.start[gk];
          cleanStart[gk] = (typeof gv === 'number' && isFinite(gv)) ? gv : 0;
        }
        s.start = cleanStart;
        this.active = s;
        return true;
      } catch (e) { return false; }
    },

    reset() { this.active = null; this._save(); }
  };
  try { window.SF_Expeditions.restore(); } catch (eEx) {}

  // ==========================================================================
  // Build 215 W14：30 条三阶段事件链的状态机。
  // 数据来自内联的 window.SF_CHAINS_30（每条链 3 节点、每节点 2 分支、共 240 条路径）。
  // 这里只做**纯状态机**：开始 / 取当前节点 / 选分支 / 应用数值后果 / 推进 / 结局。
  // UI 接线（把节点文案塞进 2 选 1 胶囊）放在下一层，这样状态机本身可以无头验证。
  // ==========================================================================
  window.__sfChain = {
    active: null,      // { chainId, nodeId, depth, bond, log: [] }
    KEY: 'sf_chain_state_v1',

    // Build 215 W14：把进行中的链状态落到 localStorage，刷新或掉线后能续上。
    // 这里刻意不经 StarfieldSaveManager —— 它是 19 个既有 key 的自愈引擎，
    // 新增 key 需要登记 schema；链状态是短生命周期的运行时快照，单独一个 key 更干净。
    _save() {
      try {
        if (this.active) localStorage.setItem(this.KEY, JSON.stringify(this.active));
        else localStorage.removeItem(this.KEY);
      } catch (e) {}
    },

    restore() {
      try {
        const raw = localStorage.getItem(this.KEY);
        if (!raw) return false;
        const s = JSON.parse(raw);
        if (!s || !s.chainId || !s.nodeId) return false;
        const chain = this._find(s.chainId);
        if (!chain || !(chain.nodes || {})[s.nodeId]) { localStorage.removeItem(this.KEY); return false; }
        this.active = { chainId: s.chainId, nodeId: s.nodeId,
                        depth: Number.isFinite(s.depth) ? s.depth : 0,
                        bond: Number.isFinite(s.bond) ? s.bond : 0,
                        log: Array.isArray(s.log) ? s.log : [] };
        return true;
      } catch (e) { return false; }
    },

    _all() {
      const d = window.SF_CHAINS_30;
      return (d && d.chains) || [];
    },

    // 用 travel 决定性挑一条链，保证同一位置同一条链（可复现）
    pick(travel) {
      const list = this._all();
      if (!list.length) return null;
      const idx = Math.abs(Math.floor((travel || 0) / 5000)) % list.length;
      return list[idx];
    },

    begin(travel) {
      const chain = this.pick(travel);
      if (!chain) return null;
      this.active = { chainId: chain.id, nodeId: chain.start, depth: 0, bond: 0, log: [] };
      this._save();
      return this.current();
    },

    current() {
      if (!this.active) return null;
      const chain = this._find(this.active.chainId);
      if (!chain) return null;
      const node = (chain.nodes || {})[this.active.nodeId];
      return node ? { chain, node } : null;
    },

    _find(id) {
      return this._all().filter(function (c) { return c.id === id; })[0] || null;
    },

    // 返回某分支的 effects 汇总（不改状态），供 UI 预览后果
    peek(branchId) {
      const cur = this.current();
      if (!cur) return null;
      const br = (cur.node.branches || []).filter(function (b) { return b.id === branchId; })[0];
      return br ? (br.effects || null) : null;
    },

    // 选一个分支：应用数值后果、累加羁绊、推进到下一节点或结算结局
    choose(branchId) {
      const cur = this.current();
      if (!cur) return { ok: false, reason: 'no active chain' };
      const br = (cur.node.branches || []).filter(function (b) { return b.id === branchId; })[0];
      if (!br) return { ok: false, reason: 'unknown branch' };
      const eff = br.effects || {};
      const ext = window.StarfieldInFlightExtraction;
      // 数值后果：星尘正负、燃料、淬炼倍率、星核、海盗、羁绊
      try {
        if (typeof eff.dust === 'number' && eff.dust) {
          if (eff.dust > 0 && ext && ext.addSecuredCredits) ext.addSecuredCredits(eff.dust, true);
          else if (eff.dust < 0 && ext && ext.spendSecuredCredits) ext.spendSecuredCredits(-eff.dust);
        }
        if (typeof eff.fuel === 'number' && eff.fuel && window.StarfieldFuelEngine && typeof window.StarfieldFuelEngine.refuel === 'function') {
          window.StarfieldFuelEngine.refuel(eff.fuel);
        }
        if (typeof eff.refineMult === 'number' && eff.refineMult > 1) window.__sfDeepRefine = eff.refineMult;
        if (typeof eff.cores === 'number' && eff.cores > 0 && window.StarfieldHatch && window.StarfieldHatch.addCores) {
          window.StarfieldHatch.addCores(eff.cores);
        }
        if (typeof eff.pirateAmbush === 'number' && eff.pirateAmbush > 0 && ext && ext.spawnPiratePatrol) {
          const st = window.Starfield && window.Starfield.getState ? window.Starfield.getState() : null;
          ext.spawnPiratePatrol([0, 0, (st && st.travel) || 0], eff.pirateAmbush);
        }
      } catch (e) {}
      if (typeof eff.escortBond === 'number') this.active.bond += eff.escortBond;
      this.active.log.push(br.id);
      this.active.depth += 1;

      const nextId = br.next;
      const done = (!nextId || nextId === 'END');
      if (done) {
        const _hidReq = (br.hiddenEnding && typeof br.hiddenEnding.requiresBond === 'number') ? br.hiddenEnding.requiresBond : 2;
        const ending = (br.hiddenEnding && this.active.bond >= _hidReq) ? br.hiddenEnding : (br.ending || br.hiddenEnding || null);
        const out = { ok: true, done: true, ending: ending, bond: this.active.bond, log: this.active.log.slice() };
        this.active = null;
        this._save();
        return out;
      }
      this.active.nodeId = nextId;
      this._save();
      const nxt = this.current();
      return { ok: true, done: false, node: nxt ? nxt.node : null, bond: this.active.bond };
    },

    reset() { this.active = null; this._save(); },

    state() {
      const cur = this.current();
      return {
        active: !!this.active,
        chainId: this.active ? this.active.chainId : null,
        nodeId: this.active ? this.active.nodeId : null,
        depth: this.active ? this.active.depth : 0,
        bond: this.active ? this.active.bond : 0,
        nodeText: cur ? (cur.node.text || null) : null,
        stage: cur ? (cur.node.stage || 0) : 0,
        branches: cur ? (cur.node.branches || []).map(function (b) { return { id: b.id, text: b.text, effects: b.effects, tone: b.tone }; }) : []
      };
    }
  };

  function loop() {
    requestAnimationFrame(loop);
    var now = Date.now();
    if (now - lastCheck < 400) return;
    lastCheck = now;
    if (now < cdUntil) return;
    var st = (window.Starfield && window.Starfield.getState) ? window.Starfield.getState() : null;
    if (!st || !st.started) return;
    var t = st.travel || 0;
    if (!lastTravel) { lastTravel = t; return; }
    if (t - lastTravel >= TRIGGER_STEP) {
      lastTravel = t;
      show();
    }
  }
  requestAnimationFrame(loop);
})();
