
(function(global) {
  'use strict';

  const _localHash = (a, b = 0, c = 0) => {
    let h = (Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const pHash = (typeof window !== 'undefined' && window.hash) ? window.hash : _localHash;

  const STORAGE_KEY = 'starfield_focus_v1';

  const FOCUS_PRESETS = [
    { id: 'trial', name: '深空试航', durationMinutes: 15, tag: '短时专注', desc: '15分钟高效短冲，适合晨间规划与阅读整理。' },
    { id: 'pomodoro', name: '经典番茄钟', durationMinutes: 25, tag: '标准冲刺', desc: '25分钟经典心流，让深空星光陪伴高度专注。' },
    { id: 'cruise', name: '深空巡航', durationMinutes: 30, tag: '深度自习', desc: '30分钟持续巡航，完成解锁【专注曜金·泰坦折纸舰】。' },
    { id: 'voyage', name: '跨星系远征', durationMinutes: 60, tag: '终极挑战', desc: '60分钟高难远征，完成解锁【黄金纪元光流】与先行者密文。' }
  ];

  function showToast(text, duration = 4) {
    if (typeof window.toast === 'function') {
      window.toast(text, duration);
    } else {
      const el = document.getElementById('toast');
      if (el) {
        el.textContent = text;
        el.style.opacity = '1';
        setTimeout(() => { if (el) el.style.opacity = '0'; }, duration * 1000);
      }
    }
  }

  class StarfieldFocusEngine {
    constructor() {
      this.state = 'IDLE'; // 'IDLE', 'RUNNING', 'WARNING', 'SUCCESS', 'FAILED'
      this.targetDurationSec = 30 * 60;
      this.elapsedSec = 0;
      this.startTravel = 0;
      this.timerId = null;
      this.warningTimerId = null;
      this.warningRemainingSec = 10;
      this.wakeLock = null;
      this.selectedPresetIndex = 2; // Default 30min
      this.isDashboardOpen = false;
      this.isFocusModalOpen = false;
      // v144: wall-clock anchor and the last dilation factor used.
      this.lastTickMs = 0;
      this.dilation = 1;

      this.stats = this.loadStats();
      this.setupVisibilityListeners();
    }

    loadStats() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      return {
        totalFocusMinutes: 0,
        completedVoyages: 0,
        failedVoyages: 0,
        currentStreak: 0,
        bestStreak: 0,
        unlockedRewards: {
          hull_titan: false,
          trail_golden: false,
          relic_focus: false
        },
        history: []
      };
    }

    saveStats() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.stats));
      } catch (_) {}
    }

    setupVisibilityListeners() {
      if (typeof document === 'undefined') return;

      document.addEventListener('visibilitychange', () => {
        if (this.state !== 'RUNNING' && this.state !== 'WARNING') return;

        if (document.hidden) {
          this.triggerWarning();
        } else {
          this.clearWarning();
        }
      });

      window.addEventListener('blur', () => {
        if (this.state === 'RUNNING') {
          this.triggerWarning();
        }
      });

      window.addEventListener('focus', () => {
        if (this.state === 'WARNING') {
          this.clearWarning();
        }
      });
    }

    async requestWakeLock() {
      try {
        if ('wakeLock' in navigator && (!this.wakeLock || this.wakeLock.released)) {
          const sentinel = await navigator.wakeLock.request('screen');
          this.wakeLock = sentinel;
          sentinel.addEventListener('release', () => {
            if (this.wakeLock === sentinel) this.wakeLock = null;
          });
        }
      } catch (_) {}
    }

    releaseWakeLock() {
      if (this.wakeLock) {
        try { this.wakeLock.release(); } catch (_) {}
        this.wakeLock = null;
      }
    }

    toggleDashboard() {
      if (this.state === 'RUNNING') {
        this.showActiveStatusDialog();
      } else {
        if (this.isDashboardOpen) this.closeDashboard();
        else this.openDashboard();
      }
    }

    openDashboard() {
      if (this.state === 'RUNNING' || this.state === 'WARNING') {
        this.showActiveStatusDialog();
        return;
      }
      // Build 226 P0: 同步维护 sf-modal-open & modal-open，并补全右上关闭键与遮罩点击关闭
      document.body.classList.add('sf-modal-open', 'modal-open');
      this.isDashboardOpen = true;
      const existing = document.getElementById('sf-focus-dashboard-modal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'sf-focus-dashboard-modal';
      modal.className = 'sf-focus-modal-overlay';

      const content = document.createElement('div');
      content.className = 'sf-focus-modal-box';

      const _dil = (window.SF_TIME_DILATION !== false && window.Starfield && window.Starfield.getDilationInfo)
        ? window.Starfield.getDilationInfo() : null;
      const _dilLine = (_dil && _dil.active)
        ? `<div class="sf-focus-dilation-note">当前引力时间 ×${_dil.d.toFixed(2)}${_dil.d < 0.95 ? '<br>你正在黑洞旁专注，洞外时间流逝更快' : ''}</div>`
        : '';
      content.innerHTML = `
        <button type="button" class="sf-focus-close-x" id="sf-focus-close-btn" aria-label="关闭专注面板">×</button>
        <div class="sf-focus-badge">FOCUS EXPEDITION // CHRONO FLOW</div>
        <h2>深空专注远征 · 番茄钟心流</h2>
        ${_dilLine}
        <div class="sf-focus-summary">
          把手机作为深空挂机摆件。星舰在浩瀚宇宙中默默前行，伴你进入深度心流。
          <div class="sf-focus-alert-text">
            <strong>航道约束准则</strong>：严禁中途切换应用或离开星舰；脱离引力场将导致动力枯竭坠入黑洞奇点。
          </div>
        </div>

        <div class="sf-focus-presets">
          ${FOCUS_PRESETS.map((p, idx) => `
            <div class="sf-focus-preset-card ${idx === this.selectedPresetIndex ? 'active' : ''}" data-idx="${idx}">
              <b>${p.durationMinutes}m</b>
              <span>${p.name}</span>
            </div>
          `).join('')}
        </div>

        <div class="sf-focus-stats-row">
          <div><span>累积专注</span><b>${this.stats.totalFocusMinutes} 分钟</b></div>
          <div><span>成功远征</span><b>${this.stats.completedVoyages} 次</b></div>
          <div><span>连续远征</span><b>${this.stats.currentStreak} 次</b></div>
        </div>

        <div class="sf-focus-rewards">
          <div class="sf-focus-rewards-title">EXPEDITION REWARDS // 专属探索勋礼</div>
          <div class="sf-reward-item"><span class="sf-reward-dot"></span><b>30 MIN</b> 达成解锁【专属曜金 · 泰坦折纸旗舰】</div>
          <div class="sf-reward-item"><span class="sf-reward-dot"></span><b>60 MIN</b> 达成解锁【黄金纪元引力波流光】与先行者密文</div>
        </div>

        <button class="sf-focus-btn primary" id="sf-focus-start-btn">启动深空专注探索</button>
        <button class="sf-focus-btn cancel" id="sf-focus-cancel-btn">返回漫游</button>
      `;

      modal.appendChild(content);
      document.body.appendChild(modal);

      content.querySelectorAll('.sf-focus-preset-card').forEach(card => {
        card.addEventListener('click', () => {
          content.querySelectorAll('.sf-focus-preset-card').forEach(c => c.classList.remove('active'));
          card.classList.add('active');
          this.selectedPresetIndex = parseInt(card.getAttribute('data-idx'), 10);
        });
      });

      document.getElementById('sf-focus-start-btn').addEventListener('click', () => {
        const preset = FOCUS_PRESETS[this.selectedPresetIndex] || FOCUS_PRESETS[2];
        this.closeDashboard();
        this.startMission(preset.durationMinutes);
      });

      document.getElementById('sf-focus-close-btn').addEventListener('click', () => {
        this.closeDashboard();
      });

      modal.addEventListener('click', (e) => {
        if (e.target === modal) this.closeDashboard();
      });

      document.getElementById('sf-focus-cancel-btn').addEventListener('click', () => {
        this.closeDashboard();
      });
    }

    closeDashboard() {
      this.isDashboardOpen = false;
      if (!window.Starfield || !window.Starfield.isModalOpen || !window.Starfield.isModalOpen()) {
        document.body.classList.remove('sf-modal-open', 'modal-open');
      }
      const modal = document.getElementById('sf-focus-dashboard-modal');
      if (modal) {
        modal.classList.add('closing');
        setTimeout(() => modal.remove(), 250);
      }
    }

    startMission(durationMinutes = 30) {
      if (this.warningTimerId) { clearInterval(this.warningTimerId); this.warningTimerId = null; }
      this.targetDurationSec = Math.max(60, durationMinutes * 60);
      this.elapsedSec = 0;
      this.state = 'RUNNING';
      // v144: ticks integrate wall-clock dt * d, so anchor on start.
      this.lastTickMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      this.dilation = this.currentDilation();

      const SF = window.Starfield;
      this.startTravel = (SF && SF.getTravel) ? SF.getTravel() : 0;

      // Start flight if not yet started
      const isStarted = SF && SF.getState ? SF.getState().started : (document.getElementById('world')?.classList.contains('flying') || false);
      if (!isStarted) {
        const btn = document.getElementById('begin');
        if (btn) btn.click();
      }

      // Enter autonomous camera & enable classical soundtrack
      const isAuto = SF && SF.isAutoCamera ? SF.isAutoCamera() : true;
      if (!isAuto && SF && SF.toggleCamera) {
        SF.toggleCamera();
      }
      const sound = window.sound || (SF && SF.getSoundscape ? SF.getSoundscape() : null);
      if (sound && !sound.ready) {
        const soundBtn = document.getElementById('sound-toggle');
        if (soundBtn) soundBtn.click();
      }

      this.requestWakeLock();
      this.updateTickerHUD(true);

      if (this.timerId) clearInterval(this.timerId);
      this.timerId = setInterval(() => this.tick(), 1000);

      showToast(`[FOCUS CRUISE] 专注深空远征启航 · 目标 ${durationMinutes} 分钟 · 勿切后台`, 6);
    }

    tick() {
      if (this.state !== 'RUNNING') return;

      // v144: advance proper (in-hole) time by wall-clock dt * d. A minute
      // beside the horizon is a longer minute outside; the target stays in
      // proper time, so 15/30/60 still mean the minutes you experience.
      const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      let dt = this.lastTickMs ? (nowMs - this.lastTickMs) / 1000 : 1;
      this.lastTickMs = nowMs;
      if (!isFinite(dt) || dt < 0) dt = 0;
      const d = this.currentDilation();
      this.dilation = d;
      this.elapsedSec = (typeof window.sfFocusAdvance === 'function')
        ? window.sfFocusAdvance(this.elapsedSec, dt, d)
        : this.elapsedSec + dt * d;

      // Check idle eco thermal throttle
      if (window.STARFIELD_QUALITY && window.STARFIELD_QUALITY.focusEcoEnabled) {
        const idleMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - (window.lastUserActiveTime || 0);
        const shouldEco = idleMs > 25000;
        if (window.STARFIELD_QUALITY.isFocusEcoThrottled !== shouldEco) {
          window.STARFIELD_QUALITY.isFocusEcoThrottled = shouldEco;
        }
      } else if (window.STARFIELD_QUALITY && window.STARFIELD_QUALITY.isFocusEcoThrottled) {
        window.STARFIELD_QUALITY.isFocusEcoThrottled = false;
      }

      this.updateTickerHUD(true);

      // Check for mission completion
      if (this.elapsedSec >= this.targetDurationSec) {
        this.completeMission();
      }
    }

    currentDilation() {
      if (window.SF_TIME_DILATION === false) return 1;
      const SF = window.Starfield;
      const d = (SF && SF.getTimeDilation) ? SF.getTimeDilation() : 1;
      return isFinite(d) ? Math.max(0, Math.min(1, d)) : 1;
    }

    triggerWarning() {
      if (this.state !== 'RUNNING') return;
      this.state = 'WARNING';
      this.warningRemainingSec = 10;

      showToast('[GRAVITY ALERT] 检测到离开星舰！引力约束将在 10 秒后瓦解！请立即返回！', 5);

      if (this.warningTimerId) clearInterval(this.warningTimerId);
      this.warningTimerId = setInterval(() => {
        this.warningRemainingSec--;
        if (this.warningRemainingSec <= 0) {
          clearInterval(this.warningTimerId);
          this.warningTimerId = null;
          this.failMission();
        } else {
          showToast(`[GRAVITY ALERT] 偏离航道！剩余 ${this.warningRemainingSec} 秒坠毁！立即返回！`, 1.5);
        }
      }, 1000);
    }

    clearWarning() {
      if (this.state !== 'WARNING') return;
      if (this.warningTimerId) {
        clearInterval(this.warningTimerId);
        this.warningTimerId = null;
      }
      this.state = 'RUNNING';
      // v144: the warning seconds were wall-clock but not focus time; do not
      // dump that gap into the next tick.
      this.lastTickMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      this.requestWakeLock();
      showToast('[GRAVITY STABILIZED] 引力约束已恢复重稳 · 继续专注深空巡航', 4);
    }

    completeMission() {
      if (this.timerId) { clearInterval(this.timerId); this.timerId = null; }
      this.state = 'SUCCESS';
      this.releaseWakeLock();
      this.updateTickerHUD(false);

      const focusedMinutes = Math.round(this.targetDurationSec / 60);
      this.stats.totalFocusMinutes += focusedMinutes;
    /* 桥接到独立 key：收藏与渲染都要读它来算"建设度" */
    try { localStorage.setItem('sf_total_focus_v1', String(this.stats.totalFocusMinutes)); } catch (e) {}
      this.stats.completedVoyages++;
      this.stats.currentStreak++;
      if (this.stats.currentStreak > this.stats.bestStreak) {
        this.stats.bestStreak = this.stats.currentStreak;
      }

      const rewardsEarned = [];
      // Organic Pomodoro Focus Rewards: Award Unopened Planetary Cores, Stardust & Safe Cargo Extraction
      // Build 212 战役 2: 提案公式 floor(min/12) —— 旧公式 floor(min/20) 让 25 分钟只给 1 颗，
      // 与设计目标（2~3 颗）差 2~3 倍。再叠加护航卡「番茄钟星核掉率」词条与羁绊加成。
      const _tbFocus = (window.StarfieldHatch && typeof window.StarfieldHatch.getTraitBonuses === 'function')
        ? (window.StarfieldHatch.getTraitBonuses().bonus.focus || 0) : 0;
      const earnedCores = Math.max(1, Math.min(4, Math.floor(focusedMinutes / 12) || 1)) + Math.round(_tbFocus);
      if (window.StarfieldHatch && typeof window.StarfieldHatch.addCores === 'function') {
        window.StarfieldHatch.addCores(earnedCores);
      }
      const focusStardust = focusedMinutes * 120;
      if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.addSecuredCredits === 'function') {
        window.StarfieldInFlightExtraction.addSecuredCredits(focusStardust, true);
      }
      rewardsEarned.push(`✦ 捕获未开采深空星核 × ${earnedCores}`);
      rewardsEarned.push(`✦ 凝聚深空星尘 +${focusStardust}`);
      if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.extractAllCargo === 'function') {
        const ext = window.StarfieldInFlightExtraction.extractAllCargo('专注圆满撤离', 1.5);
        if (ext && ext.count > 0) {
          rewardsEarned.push(`✦ 货舱安全撤离交割 (${ext.count}件 · 1.5×心流加成) +${ext.totalValue} 星尘${ext.coreAwarded ? ' +1 星核' : ''}`);
        }
      }

      if (focusedMinutes >= 30 && !this.stats.unlockedRewards.hull_titan) {
        this.stats.unlockedRewards.hull_titan = true;
        rewardsEarned.push('专属旗舰：专注曜金·泰坦折纸舰');
      }
      if (focusedMinutes >= 60 && !this.stats.unlockedRewards.trail_golden) {
        this.stats.unlockedRewards.trail_golden = true;
        rewardsEarned.push('专属尾迹：黄金纪元引力波流光');
      }
      if (!this.stats.unlockedRewards.relic_focus) {
        this.stats.unlockedRewards.relic_focus = true;
        rewardsEarned.push('星图图鉴密文：先行者心流手札');
      }

      this.stats.history.unshift({
        date: new Date().toISOString(),
        minutes: focusedMinutes,
        status: 'SUCCESS'
      });
      if (this.stats.history.length > 50) this.stats.history.pop();
      this.saveStats();

      // Trigger 5D Tesseract celebration
      if (typeof window.triggerTesseract === 'function') {
        window.triggerTesseract();
      }
      showToast(`[VOYAGE COMPLETE] 专注远征圆满达成 · 累积专注 ${this.stats.totalFocusMinutes} 分钟`, 8);

      this.showSummaryModal(true, focusedMinutes, rewardsEarned);
    }

    failMission() {
      if (this.timerId) { clearInterval(this.timerId); this.timerId = null; }
      if (this.warningTimerId) { clearInterval(this.warningTimerId); this.warningTimerId = null; }
      this.state = 'FAILED';
      this.releaseWakeLock();
      this.updateTickerHUD(false);

      const elapsedMin = Math.floor(this.elapsedSec / 60);
      this.stats.failedVoyages++;
      this.stats.currentStreak = 0;
      this.stats.history.unshift({
        date: new Date().toISOString(),
        minutes: elapsedMin,
        status: 'FAILED'
      });
      if (this.stats.history.length > 50) this.stats.history.pop();
      this.saveStats();

      if (window.StarfieldFuelEngine) {
        window.StarfieldFuelEngine.fuel = 0;
        window.StarfieldFuelEngine.isDrifting = true;
        if (typeof window.StarfieldFuelEngine.updateHUD === 'function') window.StarfieldFuelEngine.updateHUD();
      }
      let lostSummary = '';
      if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.jettisonCargoOnCrash === 'function') {
        const lost = window.StarfieldInFlightExtraction.jettisonCargoOnCrash();
        if (lost && lost.lostCount > 0) {
          lostSummary = ` · 未撤离货舱 ${lost.lostCount} 件 (${lost.lostValue} ST) 已坠入虚空`;
        }
      }
      if (window.StarfieldCinematicFX) window.StarfieldCinematicFX.triggerBurst(1.0, '244,63,94');
      if (window.StarfieldAppShell) window.StarfieldAppShell.haptic('heavy');

      // Trigger black hole / emergency crash sequence in engine
      const SF = window.Starfield;
      if (SF && SF.triggerCrash) {
        SF.triggerCrash();
      } else {
        if (typeof WarpDrive !== 'undefined') {
          WarpDrive.shake = 6.0;
          WarpDrive.brakeKick = 200;
          WarpDrive.currentWarp = 0;
        }
      }

      showToast(`[SINGULARITY PLUNGE] 离开星舰导致燃料耗尽 · 星舰已坠入黑洞奇点${lostSummary}`, 8);

      this.showSummaryModal(false, elapsedMin, []);
    }

    updateTickerHUD(show = (this.state === 'RUNNING')) {
      let ticker = document.getElementById('sf-focus-ticker');
      if (!ticker) {
        ticker = document.createElement('div');
        ticker.id = 'sf-focus-ticker';
        ticker.className = 'sf-focus-ticker';
        ticker.addEventListener('click', () => this.showActiveStatusDialog());
        document.body.appendChild(ticker);
      }

      if (!show) {
        ticker.style.display = 'none';
        return;
      }

      ticker.style.display = 'flex';
      const rem = Math.max(0, this.targetDurationSec - this.elapsedSec);
      const m = Math.floor(rem / 60);
      const s = Math.floor(rem % 60);
      const timeStr = `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
      const dilationOn = (window.SF_TIME_DILATION !== false);
      const dNow = this.dilation || 1;
      const dilTag = dilationOn
        ? `<span class="sf-focus-ticker-dilation">引力时间 ×${dNow.toFixed(2)}</span>`
        : '';
      const dilWarn = (dilationOn && dNow < 0.95)
        ? `<span class="sf-focus-ticker-warn">洞外时间更快</span>`
        : '';
      const isEco = (window.STARFIELD_QUALITY && window.STARFIELD_QUALITY.isFocusEcoThrottled);
      const ecoTag = isEco ? `<span class="sf-focus-ticker-eco">✦ 控温巡航 45FPS</span>` : '';
      ticker.title = (dilationOn && dNow < 0.95) ? '你正在黑洞旁专注，洞外时间流逝更快' : '';
      ticker.innerHTML = `
        <div class="sf-focus-pulse-dot"></div>
        <span class="sf-focus-ticker-tag">FOCUS</span>
        <span class="sf-focus-ticker-time">${timeStr}</span>
        <span class="sf-focus-ticker-sub">AUTONOMOUS CRUISE</span>
        ${dilTag}${dilWarn}${ecoTag}
      `;
    }

    showActiveStatusDialog() {
      const rem = Math.max(0, this.targetDurationSec - this.elapsedSec);
      const m = Math.floor(rem / 60);
      const s = Math.floor(rem % 60);
      const timeStr = `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
      const SF = window.Starfield;
      const travelVal = SF && SF.getTravel ? SF.getTravel() : 0;
      const distance = (travelVal * 0.001).toFixed(1);
      // v144: the live gravitational time rate, read at panel open.
      const dilationOn = (window.SF_TIME_DILATION !== false);
      const dilInfo = (dilationOn && window.Starfield && window.Starfield.getDilationInfo)
        ? window.Starfield.getDilationInfo() : { d: 1 };
      const dilD = (dilInfo && isFinite(dilInfo.d)) ? dilInfo.d : 1;
      const dilRow = dilationOn ? `<div><span>引力时间</span><b>×${dilD.toFixed(2)}</b></div>` : '';
      const dilNote = (dilationOn && dilD < 0.95)
        ? '<div class="sf-focus-dilation-note">你正在黑洞旁专注，洞外时间流逝更快</div>' : '';

      const existing = document.getElementById('sf-focus-active-modal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'sf-focus-active-modal';
      modal.className = 'sf-focus-modal-overlay';
      this.isFocusModalOpen = true;
      document.body.classList.add('sf-modal-open', 'modal-open');

      const content = document.createElement('div');
      content.className = 'sf-focus-modal-box';

      content.innerHTML = `
        <div class="sf-focus-badge">VOYAGE IN PROGRESS // CRUISE ACTIVE</div>
        <h2>深空专注探索状态</h2>
        <div class="sf-focus-stats-row">
          <div><span>剩余时间</span><b style="font-size:20px;color:#fff3a8;">${timeStr}</b></div>
          <div><span>当前里程</span><b>${distance} KLY</b></div>
          <div><span>目标时长</span><b>${Math.round(this.targetDurationSec / 60)} 分钟</b></div>
          ${dilRow}
        </div>
        ${dilNote}
        <p class="sf-focus-summary" style="text-align:center;">
          星舰正在深空自主巡航，请将手机放置在桌面享受星光与古典乐心流。<br>
          <span style="opacity:0.6;font-size:12px;">（屏幕常亮保护已开启 · 切出应用或离开界面将导致坠机）</span>
        </p>
        <button class="sf-focus-btn primary" id="sf-focus-resume-btn">继续专注心流</button>
        <button class="sf-focus-btn restart" id="sf-focus-abort-btn" style="border-color:#f43f5e;color:#fb7185;">放弃本次远征 (将坠毁)</button>
      `;

      modal.appendChild(content);
      document.body.appendChild(modal);

      document.getElementById('sf-focus-resume-btn').addEventListener('click', () => {
        this.isFocusModalOpen = false;
        if (!window.Starfield || !window.Starfield.isModalOpen || !window.Starfield.isModalOpen()) {
          document.body.classList.remove('sf-modal-open', 'modal-open');
        }
        modal.classList.add('closing');
        setTimeout(() => modal.remove(), 250);
      });

      document.getElementById('sf-focus-abort-btn').addEventListener('click', () => {
        this.isFocusModalOpen = false;
        if (!window.Starfield || !window.Starfield.isModalOpen || !window.Starfield.isModalOpen()) {
          document.body.classList.remove('sf-modal-open', 'modal-open');
        }
        modal.remove();
        this.failMission();
      });
    }

    showSummaryModal(success, minutes, rewards) {
      const existing = document.getElementById('starfield-focus-modal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'starfield-focus-modal';
      modal.className = 'sf-focus-modal-overlay';
      this.isFocusModalOpen = true;
      document.body.classList.add('sf-modal-open', 'modal-open');

      const content = document.createElement('div');
      content.className = `sf-focus-modal-box ${success ? 'success' : 'failed'}`;

      if (success) {
        content.innerHTML = `
          <div class="sf-focus-badge">MISSION ACCOMPLISHED // EXPEDITION COMPLETE</div>
          <h2>深空远征 · 圆满抵达</h2>
          <p class="sf-focus-summary">
            保持专注未触碰手机，成功完成了 <strong>${minutes} 分钟</strong> 全景深空自主漫游探索！
          </p>
          <div class="sf-focus-stats-row">
            <div><span>累积专注</span><b>${this.stats.totalFocusMinutes} 分钟</b></div>
            <div><span>远征航次</span><b>${this.stats.completedVoyages} 次</b></div>
            <div><span>当前连胜</span><b>${this.stats.currentStreak} 次</b></div>
          </div>
          ${rewards.length > 0 ? `
            <div class="sf-focus-rewards">
              <div class="sf-focus-rewards-title">UNLOCKED REWARDS // 专属探索勋礼</div>
              ${rewards.map(r => `<div class="sf-reward-item"><span class="sf-reward-dot"></span>${r}</div>`).join('')}
            </div>
          ` : ''}
          <div class="sf-focus-quote">“把方向交给星光，把时间留给当下。”</div>
          <div style="display:flex;gap:10px;margin-top:14px;width:100%;">
            <button class="sf-focus-btn primary" id="sf-focus-planetarium-btn" style="flex:1.3;background:linear-gradient(135deg,#ffd700,#f59e0b);color:#080e18;font-weight:700;border:none;box-shadow:0 0 16px rgba(255,215,0,0.4);">
              ✦ 前往天象馆开启星核 ↗
            </button>
            <button class="sf-focus-btn" id="sf-focus-confirm-btn" style="flex:1;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.2);color:#e2e8f0;">
              继续深空漫游
            </button>
          </div>
        `;
      } else {
        content.innerHTML = `
          <div class="sf-focus-badge fail">CRITICAL FAILURE // SINGULARITY PLUNGE</div>
          <h2>引力坍缩 · 坠毁于视界</h2>
          <p class="sf-focus-summary">
            在专注进行至 <strong>${minutes} 分钟</strong> 时脱离星舰，折叠力场失谐，星舰动力核心熄火坠入黑洞奇点。
          </p>
          <div class="sf-focus-stats-row">
            <div><span>累积专注</span><b>${this.stats.totalFocusMinutes} 分钟</b></div>
            <div><span>失败航次</span><b>${this.stats.failedVoyages} 次</b></div>
            <div><span>连胜纪录</span><b>${this.stats.bestStreak} 次</b></div>
          </div>
          <div class="sf-focus-quote">“浩瀚星海从不苛责跌落者。重整引力帆，下一次我们将飞得更远。”</div>
          <button class="sf-focus-btn restart" id="sf-focus-confirm-btn">重整星舰 · 再次起航</button>
        `;
      }

      modal.appendChild(content);
      document.body.appendChild(modal);

      const planBtn = document.getElementById('sf-focus-planetarium-btn');
      if (planBtn) {
        planBtn.addEventListener('click', () => {
          this.isFocusModalOpen = false;
          modal.classList.add('closing');
          setTimeout(() => modal.remove(), 250);
          this.state = 'IDLE';
          if (window.StarfieldHatch && typeof window.StarfieldHatch.openList === 'function') {
            window.StarfieldHatch.openList();
          }
          if (!window.Starfield || !window.Starfield.isModalOpen || !window.Starfield.isModalOpen()) {
            document.body.classList.remove('sf-modal-open', 'modal-open');
          }
        });
      }

      document.getElementById('sf-focus-confirm-btn').addEventListener('click', () => {
        this.isFocusModalOpen = false;
        modal.classList.add('closing');
        setTimeout(() => modal.remove(), 250);
        this.state = 'IDLE';
        if (!window.Starfield || !window.Starfield.isModalOpen || !window.Starfield.isModalOpen()) {
          document.body.classList.remove('sf-modal-open', 'modal-open');
        }
      });
    }
  }

  global.StarfieldFocusEngine = new StarfieldFocusEngine();

  // Register PWA ServiceWorker (Build 224: proactively check update so stale cache never sticks)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').then((reg) => {
        try { reg.update(); } catch (_) {}
      }).catch(() => {});
    });
  }

})(typeof window !== 'undefined' ? window : globalThis);
