
(function () {
  'use strict';
  if (window.StarfieldExpedition && window.StarfieldAppShell) return;

  var STORAGE_KEY = 'sf_pilot_progression_v1';
  var RANKS = [
    { idx: 1, code: 'RANK 01', title: '见习引航员', en: 'CADET NAVIGATOR', minXp: 0, bonus: 1.00 },
    { idx: 2, code: 'RANK 02', title: '巡天测绘师', en: 'DEEP SURVEYOR', minXp: 200, bonus: 1.10 },
    { idx: 3, code: 'RANK 03', title: '轨道弹弓手', en: 'SLINGSHOT ACE', minXp: 500, bonus: 1.20 },
    { idx: 4, code: 'RANK 04', title: '谐波破译官', en: 'RELIC DECIPHERER', minXp: 900, bonus: 1.32 },
    { idx: 5, code: 'RANK 05', title: '折纸舰长', en: 'ORIGAMI CAPTAIN', minXp: 1500, bonus: 1.45 },
    { idx: 6, code: 'RANK 06', title: '奇点领航官', en: 'HORIZON PATHFINDER', minXp: 2300, bonus: 1.60 },
    { idx: 7, code: 'RANK 07', title: '星河造物主', en: 'CELESTIAL ARCHITECT', minXp: 3400, bonus: 1.80 },
    { idx: 8, code: 'RANK 08', title: '深空折纸宗师', en: 'GRAND STARFARER', minXp: 5000, bonus: 2.00 }
  ];

  /* =========================================================================
   * 1. FLAGSHIP APP SHELL, NATIVE BRIDGE & MODAL MUTEX HUB
   * ========================================================================= */
  var AppShell = {
    lifecycleState: 'active',

    haptic: function (style) {
      var kind = style || 'light';
      if (window.StarfieldHaptics && typeof window.StarfieldHaptics.trigger === 'function') {
        return window.StarfieldHaptics.trigger(kind);
      }
      try {
        if (window.StarfieldNative && typeof window.StarfieldNative.triggerHaptic === 'function') {
          window.StarfieldNative.triggerHaptic(kind);
          return true;
        }
        if (window.StarfieldNativeHaptics && typeof window.StarfieldNativeHaptics.trigger === 'function') {
          window.StarfieldNativeHaptics.trigger(kind);
          return true;
        }
      } catch (e) {}
      return false;
    },

    closeAllPanels: function (except) {
      try {
        if (except !== 'upgrades' && window.StarfieldShipUpgrades && window.StarfieldShipUpgrades.isOpen) {
          window.StarfieldShipUpgrades.closeModal();
        }
        if (except !== 'codex') {
          var cm = document.getElementById('codex-modal');
          if (cm && cm.classList.contains('open')) {
            if (typeof Codex !== 'undefined' && Codex.close) Codex.close();
            else cm.classList.remove('open');
          }
        }
        if (except !== 'hangar') {
          if (typeof FleetCustomizer !== 'undefined' && FleetCustomizer.isOpen && FleetCustomizer.close) {
            FleetCustomizer.close();
          }
          var hm = document.getElementById('hangar-modal');
          if (hm && hm.classList.contains('open')) hm.classList.remove('open');
        }
        if (except !== 'settings') {
          var sd = document.getElementById('settings-drawer');
          if (sd && sd.classList.contains('open')) {
            if (typeof GameSettings !== 'undefined' && GameSettings.close) GameSettings.close();
            else sd.classList.remove('open');
          }
        }
        if (except !== 'planetarium') {
          var hl = document.getElementById('sf-hatch-list');
          if (hl && hl.classList.contains('on')) {
            if (window.StarfieldHatch && typeof window.StarfieldHatch.closeList === 'function') window.StarfieldHatch.closeList();
            else hl.classList.remove('on');
          }
        }
        if (except !== 'hatch') {
          var hc = document.getElementById('sf-hatch');
          if (hc && (hc.classList.contains('on') || hc.classList.contains('active'))) {
            if (window.StarfieldHatch && typeof window.StarfieldHatch.hide === 'function') window.StarfieldHatch.hide();
            else { hc.classList.remove('on'); hc.classList.remove('active'); }
          }
        }
        if (except !== 'focus' && window.StarfieldFocusEngine && window.StarfieldFocusEngine.isDashboardOpen) {
          window.StarfieldFocusEngine.closeDashboard();
        }
        if (except !== 'photo' && typeof PhotoStudio !== 'undefined' && PhotoStudio.active && PhotoStudio.close) {
          PhotoStudio.close();
        }
        if (except !== 'tuner' && window.AnomalyScanner && window.AnomalyScanner.getState && window.AnomalyScanner.getState().tunerOpen) {
          window.AnomalyScanner.closeTuner();
        }
        if (document.body && !(window.Starfield && typeof window.Starfield.isModalOpen === 'function' && window.Starfield.isModalOpen())) {
          document.body.classList.remove('sf-modal-open');
          document.body.classList.remove('modal-open');
        }
      } catch (e) {}
    },

    openPanel: function (name) {
      this.haptic('light');
      if (typeof window.__sfSetMoreTrayOpen === 'function') window.__sfSetMoreTrayOpen(false);
      this.closeAllPanels(name);
      try {
        if (name === 'upgrades' && window.StarfieldShipUpgrades) {
          window.StarfieldShipUpgrades.openModal();
        } else if (name === 'planetarium' && window.StarfieldHatch && window.StarfieldHatch.openList) {
          window.StarfieldHatch.openList();
        } else if (name === 'hatch' && window.StarfieldHatch) {
          var cores = (window.StarfieldHatch.getUnopenedCores && window.StarfieldHatch.getUnopenedCores()) || 0;
          if (cores > 0 && window.StarfieldHatch.openNextCore) {
            window.StarfieldHatch.openNextCore();
          } else if (window.StarfieldHatch.openList) {
            window.StarfieldHatch.openList();
          }
        } else if (name === 'codex') {
          if (typeof Codex !== 'undefined' && Codex.open) Codex.open();
          else {
            var cm = document.getElementById('codex-modal');
            if (cm) cm.classList.add('open');
          }
        } else if (name === 'hangar' && typeof FleetCustomizer !== 'undefined') {
          FleetCustomizer.open();
        } else if (name === 'focus' && window.StarfieldFocusEngine) {
          window.StarfieldFocusEngine.openDashboard();
        } else if (name === 'settings' && typeof GameSettings !== 'undefined') {
          GameSettings.open();
        } else if (name === 'tuner' && window.AnomalyScanner && window.AnomalyScanner.openTuner) {
          window.AnomalyScanner.openTuner();
        }
      } catch (e) {}
    },

    getNativeDeviceInfo: function () {
      try {
        if (window.StarfieldNative && typeof window.StarfieldNative.getDeviceInfo === 'function') {
          var raw = window.StarfieldNative.getDeviceInfo();
          return typeof raw === 'string' ? JSON.parse(raw) : raw;
        }
      } catch (e) {}
      return { platform: 'web', version: '2.0.0.0', build: 200 };
    }
  };

  window.StarfieldAppShell = AppShell;

  // Bind Android Native Lifecycle callback
  window.onStarfieldAppLifecycle = function (state) {
    AppShell.lifecycleState = state;
    try {
      if (state === 'pause') {
        if (window.SFAmbience && window.SFAmbience.stop) window.SFAmbience.stop();
        if (window.StarfieldAudio && window.StarfieldAudio.getContext) {
          var actx = window.StarfieldAudio.getContext();
          if (actx && actx.state === 'running') actx.suspend().catch(function () {});
        }
      } else if (state === 'resume') {
        if (window.StarfieldAudio && window.StarfieldAudio.resume) {
          window.StarfieldAudio.resume();
        }
        if (window.StarfieldExpedition) window.StarfieldExpedition.refreshHUD(true);
      }
    } catch (e) {}
  };

  /* =========================================================================
   * 2. STARFARER PROGRESSION & ACTIVE EXPEDITION LOOP
   * ========================================================================= */
  function loadState() {
    var def = {
      xp: 0,
      rankIdx: 1,
      totalScans: 0,
      totalSlings: 0,
      totalRelics: 0,
      totalEvades: 0,
      totalContracts: 0,
      totalUpgrades: 0,
      totalHatched: 0
    };
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        for (var k in def) {
          if (typeof parsed[k] === 'number' && isFinite(parsed[k]) && parsed[k] >= 0) {
            def[k] = Math.floor(parsed[k]);
          }
        }
      }
    } catch (e) {}
    return def;
  }

  var prog = loadState();
  var comboCount = 0;
  var comboMultiplier = 1.0;
  var lastActionTime = -1e9;

  function computeRank(xp) {
    var current = RANKS[0];
    for (var i = 0; i < RANKS.length; i++) {
      if (xp >= RANKS[i].minXp) current = RANKS[i];
    }
    return current;
  }

  function nextRankFor(xp) {
    for (var i = 0; i < RANKS.length; i++) {
      if (RANKS[i].minXp > xp) return RANKS[i];
    }
    return null;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prog));
    } catch (e) {}
  }

  // Dirty-check caches for HUD nodes
  var _barEl = null, _rankTitleEl = null, _rankMetaEl = null, _xpFillEl = null;
  var _stardustPillEl = null, _coresPillEl = null, _dockCoreTagEl = null;
  var _tacEl = null, _tacScanBtn = null, _tacProbeBtn = null, _tacRelicBtn = null;
  var _lastRankStr = '', _lastMetaStr = '', _lastXpScale = '', _lastDustStr = '', _lastCoreStr = '';
  var _lastTacVis = false, _lastTacScanStr = '', _lastTacScanHi = false, _lastTacProbeHi = false, _lastTacRelicHi = false;

  function ensureHUD() {
    var camHud = document.getElementById('camera-hud');
    if (camHud && !_barEl) {
      _barEl = document.getElementById('sf-pilot-telemetry-bar');
      if (!_barEl) {
        _barEl = document.createElement('div');
        _barEl.id = 'sf-pilot-telemetry-bar';
        _barEl.innerHTML =
          '<div class="sf-pilot-rank-head" id="sf-pilot-rank-pill" title="星航段位与远征倍率 · 点击执行当前远征指令">' +
            '<span id="sf-pilot-rank-title">RANK 01 · 见习引航员</span>' +
            '<span id="sf-pilot-rank-meta">0 XP</span>' +
          '</div>' +
          '<div class="sf-pilot-xp-track"><i class="sf-pilot-xp-fill" id="sf-pilot-xp-fill"></i></div>' +
          '<div class="sf-pilot-pills-row">' +
            '<button type="button" class="sf-app-status-pill gold" id="sf-pilot-dust-btn" title="星尘储备 · 点击打开舰载装备升级工坊 [U]">✦ 0 ST</button>' +
            '<button type="button" class="sf-app-status-pill cyan" id="sf-pilot-core-btn" title="未开采星核 · 点击开启星核或进入天象馆 [L]">⊕ 0 CORE</button>' +
            '<button type="button" class="sf-app-status-pill" id="sf-pilot-codex-btn" title="星图手札 · 天体与奇观探索图鉴 [J]">✦ 图鉴</button>' +
          '</div>';
        camHud.appendChild(_barEl);

        _rankTitleEl = document.getElementById('sf-pilot-rank-title');
        _rankMetaEl = document.getElementById('sf-pilot-rank-meta');
        _xpFillEl = document.getElementById('sf-pilot-xp-fill');
        _stardustPillEl = document.getElementById('sf-pilot-dust-btn');
        _coresPillEl = document.getElementById('sf-pilot-core-btn');
        _dockCoreTagEl = document.getElementById('sf-dock-core-count');

        // Hide legacy duplicate #sf-hud-stardust pill if present so #camera-hud stays clean
        var oldDust = document.getElementById('sf-hud-stardust');
        if (oldDust) oldDust.style.display = 'none';

        document.getElementById('sf-pilot-rank-pill').addEventListener('click', function (e) {
          e.stopPropagation();
          Expedition.executeActiveDirective();
        });
        _stardustPillEl.addEventListener('click', function (e) {
          e.stopPropagation();
          AppShell.openPanel('upgrades');
        });
        _coresPillEl.addEventListener('click', function (e) {
          e.stopPropagation();
          AppShell.openPanel('hatch');
        });
        document.getElementById('sf-pilot-codex-btn').addEventListener('click', function (e) {
          e.stopPropagation();
          AppShell.openPanel('codex');
        });
      }
    }

    // Upgrade #sf-contract-hud with interactive action bar
    var contractHud = document.getElementById('sf-contract-hud');
    if (contractHud && !contractHud._v200Upgraded) {
      contractHud._v200Upgraded = true;
      var actRow = document.createElement('div');
      actRow.className = 'sc-actions';
      actRow.innerHTML =
        '<button type="button" class="sc-act-btn primary" id="sf-contract-act-btn" title="一键响应并推进当前远征指令">✦ 执行指令</button>' +
        '<button type="button" class="sc-act-btn" id="sf-contract-next-btn" title="切换下一项远征指令">切换 ↗</button>' +
        '<button type="button" class="sc-act-btn" id="sf-contract-exp-btn" title="查看或领取动态远征契约奖励">远征 ↗</button>' +
        '<button type="button" class="sc-act-btn" id="sf-contract-upg-btn" title="打开舰载装备工坊">工坊 ↗</button>' +
        '<button type="button" class="sc-act-btn" id="sf-contract-core-btn" title="打开星核孵化与天象馆">星核 ↗</button>';
      contractHud.appendChild(actRow);

      document.getElementById('sf-contract-act-btn').addEventListener('click', function (e) {
        e.stopPropagation();
        Expedition.executeActiveDirective();
      });
      document.getElementById('sf-contract-next-btn').addEventListener('click', function (e) {
        e.stopPropagation();
        AppShell.haptic('tick');
        if (window.SFVoyage && typeof window.SFVoyage.next === 'function') {
          window.SFVoyage.next();
        }
      });
      document.getElementById('sf-contract-exp-btn').addEventListener('click', function (e) {
        e.stopPropagation();
        AppShell.haptic('tick');
        var expApi = window.SF_Expeditions;
        if (expApi) {
          var p = (typeof expApi.check === 'function') ? expApi.check() : expApi.progress();
          if (p && p.done && expApi.active && !expApi.active.claimed) {
            expApi.claim();
          }
        }
        if (window.StarfieldDebrief && typeof window.StarfieldDebrief.show === 'function') {
          window.StarfieldDebrief.show();
        }
      });
      document.getElementById('sf-contract-upg-btn').addEventListener('click', function (e) {
        e.stopPropagation();
        AppShell.openPanel('upgrades');
      });
      document.getElementById('sf-contract-core-btn').addEventListener('click', function (e) {
        e.stopPropagation();
        AppShell.openPanel('hatch');
      });
    }

    // Create Context-Aware Tactical Action Capsule (#sf-tactical-capsule)
    if (!_tacEl) {
      _tacEl = document.getElementById('sf-tactical-capsule');
      if (!_tacEl) {
        _tacEl = document.createElement('div');
        _tacEl.id = 'sf-tactical-capsule';
        _tacEl.setAttribute('aria-label', '星航战术快捷动作舱');
        var _isMobTac = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 900px), (pointer: coarse)').matches);
        _tacEl.innerHTML = _isMobTac
          ? ('<button type="button" class="sf-tac-btn" id="sf-tac-scan-btn" title="主动巡天声呐测绘">✦ 声呐</button>' +
             '<button type="button" class="sf-tac-btn" id="sf-tac-probe-btn" title="发射引力弹弓探测鸟">⊕ 探针</button>' +
             '<button type="button" class="sf-tac-btn" id="sf-tac-relic-btn" title="远古遗迹信号谐波破译">✦ 破译</button>')
          : ('<button type="button" class="sf-tac-btn" id="sf-tac-scan-btn" title="主动巡天声呐测绘 [F]">✦ 声呐测绘 [F]</button>' +
             '<button type="button" class="sf-tac-btn" id="sf-tac-probe-btn" title="发射引力弹弓探测鸟 [Q]">⊕ 引力探针 [Q]</button>' +
             '<button type="button" class="sf-tac-btn" id="sf-tac-relic-btn" title="远古遗迹信号谐波破译 [E]">✦ 谐波破译 [E]</button>');
        document.body.appendChild(_tacEl);

        _tacScanBtn = document.getElementById('sf-tac-scan-btn');
        _tacProbeBtn = document.getElementById('sf-tac-probe-btn');
        _tacRelicBtn = document.getElementById('sf-tac-relic-btn');

        _tacScanBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          AppShell.haptic('medium');
          if (window.StarfieldSonar && typeof window.StarfieldSonar.triggerScan === 'function') {
            window.StarfieldSonar.triggerScan(true);
          }
        });
        _tacProbeBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          AppShell.haptic('medium');
          if (window.StarfieldOrbitalMechanics && typeof window.StarfieldOrbitalMechanics.launchProbe === 'function') {
            window.StarfieldOrbitalMechanics.launchProbe();
          }
        });
        _tacRelicBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          AppShell.haptic('medium');
          if (window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.salvageTarget && typeof window.StarfieldInFlightExtraction.fastLoot === 'function') {
            window.StarfieldInFlightExtraction.fastLoot();
          } else {
            AppShell.openPanel('tuner');
          }
        });
      }
    }

    // Bind new desktop Command Dock buttons
    var pBtn = document.getElementById('planet-toggle');
    if (pBtn && !pBtn._v200Bound) {
      pBtn._v200Bound = true;
      pBtn.addEventListener('click', function () {
        AppShell.openPanel('hatch');
      });
    }
    var uBtn = document.getElementById('upgrades-toggle');
    if (uBtn && !uBtn._v200Bound) {
      uBtn._v200Bound = true;
      uBtn.addEventListener('click', function () {
        AppShell.openPanel('upgrades');
      });
    }
    var fBtn = document.getElementById('focus-toggle');
    if (fBtn && !fBtn._v200Bound) {
      fBtn._v200Bound = true;
      fBtn.addEventListener('click', function () {
        AppShell.openPanel('focus');
      });
    }
  }

  var ACTION_XP = {
    sonar_scan: 45,
    slingshot_assist: 60,
    probe_shockwave: 65,
    relic_decipher: 95,
    hazard_evade: 50,
    contract_complete: 110,
    core_hatch: 70,
    ship_upgrade: 65,
    gate_resonance: 55
  };

  var Expedition = {
    ranks: RANKS,

    getState: function () {
      var r = computeRank(prog.xp);
      var nxt = nextRankFor(prog.xp);
      return {
        xp: prog.xp,
        rankIdx: r.idx,
        rankCode: r.code,
        rankTitle: r.title,
        rankEn: r.en,
        bonusMultiplier: r.bonus,
        combo: comboCount,
        comboMultiplier: comboMultiplier,
        nextRankXp: nxt ? nxt.minXp : r.minXp,
        stats: Object.assign({}, prog)
      };
    },

    recordAction: function (type, meta) {
      var now = performance.now();
      if (now - lastActionTime <= 28000) {
        comboCount = Math.min(12, comboCount + 1);
      } else {
        comboCount = 1;
      }
      lastActionTime = now;
      comboMultiplier = Math.round((1.0 + Math.min(2.0, (comboCount - 1) * 0.20)) * 100) / 100;

      var baseXp = ACTION_XP[type] || 35;
      var earnedXp = Math.round(baseXp * comboMultiplier);
      var prevRank = computeRank(prog.xp);
      prog.xp += earnedXp;

      if (type === 'sonar_scan') prog.totalScans++;
      else if (type === 'slingshot_assist' || type === 'probe_shockwave') prog.totalSlings++;
      else if (type === 'relic_decipher') prog.totalRelics++;
      else if (type === 'hazard_evade') prog.totalEvades++;
      else if (type === 'contract_complete') prog.totalContracts++;
      else if (type === 'ship_upgrade') prog.totalUpgrades++;
      else if (type === 'core_hatch') prog.totalHatched++;
      else if (type === 'gate_resonance') prog.totalGates = (prog.totalGates || 0) + 1;

      if (meta && meta.creditNow === true && typeof meta.stardust === 'number' && meta.stardust > 0) {
        if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.addSecuredCredits === 'function') {
          window.StarfieldInFlightExtraction.addSecuredCredits(Math.round(meta.stardust));
        }
      }

      var newRank = computeRank(prog.xp);
      prog.rankIdx = newRank.idx;
      saveState();

      AppShell.haptic(newRank.idx > prevRank.idx ? 'success' : 'light');

      if (newRank.idx > prevRank.idx) {
        if (window.StarfieldHatch && typeof window.StarfieldHatch.addCores === 'function') {
          window.StarfieldHatch.addCores(1);
        }
        if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.addSecuredCredits === 'function') {
          window.StarfieldInFlightExtraction.addSecuredCredits(300 * newRank.idx);
        }
        if (typeof window.toast === 'function') {
          window.toast('✦ 星航段位晋升：' + newRank.code + ' · ' + newRank.title + ' · 奖励 +1 星核 & +' + (300 * newRank.idx) + ' 星尘 ✦', 4.2);
        }
      }

      this.refreshHUD(true);
      return { earnedXp: earnedXp, totalXp: prog.xp, rank: newRank, combo: comboCount, comboMultiplier: comboMultiplier };
    },

    executeActiveDirective: function () {
      AppShell.haptic('medium');
      var vState = (window.SFVoyage && typeof window.SFVoyage.state === 'function') ? window.SFVoyage.state() : null;
      var activeId = vState && vState.active;
      if (!activeId && window.SFVoyage && typeof window.SFVoyage.next === 'function') {
        activeId = window.SFVoyage.next();
      }

      if (activeId === 'warp') {
        if (window.WarpDrive && typeof window.WarpDrive.cycle === 'function') window.WarpDrive.cycle();
        else {
          var wb = document.getElementById('warp-toggle');
          if (wb) wb.click();
        }
      } else if (activeId === 'sling' || activeId === 'shockwave') {
        if (window.StarfieldOrbitalMechanics && typeof window.StarfieldOrbitalMechanics.launchProbe === 'function') {
          window.StarfieldOrbitalMechanics.launchProbe();
        }
        if (window.SFProbe && window.SFProbe.surges !== undefined) {
          window.SFProbe.surges++;
        }
        this.recordAction('probe_shockwave', { stardust: 240 });
      } else if (activeId === 'salvage' || activeId === 'pirate') {
        if (window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.salvageTarget && typeof window.StarfieldInFlightExtraction.fastLoot === 'function') {
          window.StarfieldInFlightExtraction.fastLoot();
        } else if (window.StarfieldSonar && typeof window.StarfieldSonar.triggerScan === 'function') {
          window.StarfieldSonar.triggerScan(true);
        }
      } else if (activeId === 'approach' || activeId === 'cloud_pierce') {
        var dBtn = document.getElementById('sf-descent-btn');
        if (dBtn && dBtn.classList.contains('show')) {
          dBtn.click();
        } else if (window.StarfieldSonar && typeof window.StarfieldSonar.triggerScan === 'function') {
          window.StarfieldSonar.triggerScan(true);
        }
      } else {
        if (window.StarfieldSonar && typeof window.StarfieldSonar.triggerScan === 'function') {
          window.StarfieldSonar.triggerScan(true);
        }
      }
      this.refreshHUD(true);
    },

    refreshHUD: function (force) {
      ensureHUD();
      var now = performance.now();
      if (comboCount > 0 && now - lastActionTime > 28000) {
        comboCount = 0;
        comboMultiplier = 1.0;
      }

      var r = computeRank(prog.xp);
      var nxt = nextRankFor(prog.xp);
      var prevMin = r.minXp;
      var span = nxt ? Math.max(1, nxt.minXp - prevMin) : 1000;
      var ratio = nxt ? Math.min(1, Math.max(0.04, (prog.xp - prevMin) / span)) : 1;

      var rankStr = r.code + ' · ' + r.title;
      if (_rankTitleEl && (force || rankStr !== _lastRankStr)) {
        _lastRankStr = rankStr;
        _rankTitleEl.textContent = rankStr;
      }

      var metaStr = prog.xp + ' XP' + (comboCount > 1 ? ' · ×' + comboMultiplier.toFixed(1) : '');
      if (_rankMetaEl && (force || metaStr !== _lastMetaStr)) {
        _lastMetaStr = metaStr;
        _rankMetaEl.textContent = metaStr;
      }

      var xpScale = 'scaleX(' + ratio.toFixed(3) + ')';
      if (_xpFillEl && (force || xpScale !== _lastXpScale)) {
        _lastXpScale = xpScale;
        _xpFillEl.style.transform = xpScale;
      }

      var _isMobHud = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 900px), (pointer: coarse)').matches);
      var dust = (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.securedCredits === 'number')
        ? window.StarfieldInFlightExtraction.securedCredits : 0;
      var dustStr = _isMobHud ? ('✦ ' + dust.toLocaleString() + ' ST') : ('✦ ' + dust.toLocaleString() + ' ST · 工坊 ↗');
      if (_stardustPillEl && (force || dustStr !== _lastDustStr)) {
        _lastDustStr = dustStr;
        _stardustPillEl.textContent = dustStr;
      }

      var cores = (window.StarfieldHatch && typeof window.StarfieldHatch.getUnopenedCores === 'function')
        ? window.StarfieldHatch.getUnopenedCores() : 0;
      var coreStr = _isMobHud ? ('⊕ ' + cores + ' CORE') : ('⊕ ' + cores + ' CORE · 星核 ↗');
      if (_coresPillEl && (force || coreStr !== _lastCoreStr)) {
        _lastCoreStr = coreStr;
        _coresPillEl.textContent = coreStr;
        if (_dockCoreTagEl) {
          if (cores > 0) {
            _dockCoreTagEl.style.display = 'inline-block';
            _dockCoreTagEl.textContent = cores > 99 ? '99+' : String(cores);
          } else {
            _dockCoreTagEl.style.display = 'none';
          }
        }
      }

      // Context-Aware Tactical Action Capsule update
      var started = false;
      var paused = false;
      try {
        var st = window.Starfield && window.Starfield.getState ? window.Starfield.getState() : null;
        started = !!(st && st.started);
        paused = !!(st && st.paused);
      } catch (e) {}
      var isCruise = (typeof window.currentMode === 'undefined' || window.currentMode === 'cruise');
      var shouldShowTac = !!(started && !paused && isCruise && !document.hidden);

      if (_tacEl && (force || shouldShowTac !== _lastTacVis)) {
        _lastTacVis = shouldShowTac;
        _tacEl.classList.toggle('show', shouldShowTac);
      }

      if (shouldShowTac && _tacScanBtn) {
        var sonarTarget = window.StarfieldSonar && window.StarfieldSonar.currentTarget;
        var scanLabel = _isMobHud ? '✦ 声呐' : '✦ 声呐测绘 [F]';
        var hasSonarHi = false;
        if (sonarTarget) {
          var tName = sonarTarget.name || (sonarTarget.w && sonarTarget.w.name) || '深空天体';
          scanLabel = _isMobHud ? ('✦ ' + tName.slice(0, 4)) : ('✦ 测绘: ' + tName.slice(0, 6) + ' [F]');
          hasSonarHi = true;
        }
        if (scanLabel !== _lastTacScanStr) {
          _lastTacScanStr = scanLabel;
          _tacScanBtn.textContent = scanLabel;
        }
        if (hasSonarHi !== _lastTacScanHi) {
          _lastTacScanHi = hasSonarHi;
          _tacScanBtn.classList.toggle('highlight', hasSonarHi);
        }

        var hasGravPlanet = !!(window.StarfieldOrbitalMechanics && window.StarfieldOrbitalMechanics.activePlanet);
        if (hasGravPlanet !== _lastTacProbeHi && _tacProbeBtn) {
          _lastTacProbeHi = hasGravPlanet;
          _tacProbeBtn.classList.toggle('cyan', hasGravPlanet);
        }

        var hasRelic = false;
        try {
          hasRelic = !!(
            (window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.salvageTarget) ||
            (window.AnomalyScanner && window.AnomalyScanner.getCandidates && window.AnomalyScanner.getCandidates().length > 0)
          );
        } catch (e) {}
        if (hasRelic !== _lastTacRelicHi && _tacRelicBtn) {
          _lastTacRelicHi = hasRelic;
          _tacRelicBtn.classList.toggle('highlight', hasRelic);
        }
      }
    }
  };

  window.StarfieldExpedition = Expedition;

  // Hook Ship Upgrades & Core Hatchery for automatic Rank XP & HUD refresh
  function wrapLifecycleHooks() {
    ensureHUD();
    if (window.StarfieldShipUpgrades && !window.StarfieldShipUpgrades._v200Wrapped) {
      window.StarfieldShipUpgrades._v200Wrapped = true;
      var origUpgrade = window.StarfieldShipUpgrades.upgrade;
      if (typeof origUpgrade === 'function') {
        window.StarfieldShipUpgrades.upgrade = function (key) {
          var beforeLvl = this.levels && this.levels[key];
          var res = origUpgrade.apply(this, arguments);
          var afterLvl = this.levels && this.levels[key];
          if (afterLvl > beforeLvl) {
            Expedition.recordAction('ship_upgrade', { key: key, level: afterLvl });
          }
          Expedition.refreshHUD(true);
          return res;
        };
      }
    }
    if (window.StarfieldHatch && !window.StarfieldHatch._v200Wrapped) {
      window.StarfieldHatch._v200Wrapped = true;
      var origAddCores = window.StarfieldHatch.addCores;
      if (typeof origAddCores === 'function') {
        window.StarfieldHatch.addCores = function (n) {
          var res = origAddCores.apply(this, arguments);
          if (n < 0) {
            Expedition.recordAction('core_hatch', { count: Math.abs(n) });
          }
          Expedition.refreshHUD(true);
          return res;
        };
      }
    }
    if (window.StarfieldInFlightExtraction && !window.StarfieldInFlightExtraction._v200Wrapped) {
      window.StarfieldInFlightExtraction._v200Wrapped = true;
      var origSaveCredits = window.StarfieldInFlightExtraction.saveSecuredCredits;
      if (typeof origSaveCredits === 'function') {
        window.StarfieldInFlightExtraction.saveSecuredCredits = function () {
          var res = origSaveCredits.apply(this, arguments);
          var oldDust = document.getElementById('sf-hud-stardust');
          if (oldDust) oldDust.style.display = 'none';
          Expedition.refreshHUD(false);
          return res;
        };
      }
    }
    Expedition.refreshHUD(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wrapLifecycleHooks);
  } else {
    wrapLifecycleHooks();
  }

  // Low-frequency 5Hz telemetry & tactical capsule sync (0 hot-loop frame overhead)
  setInterval(function () {
    if (document.hidden) return;
    Expedition.refreshHUD(false);
  }, 220);
})();
