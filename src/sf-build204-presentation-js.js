
(function () {
  'use strict';

  /* 1. Procedural Dynamic Spatial Flight Audio */
  var FlightAudio = {
    ctx: null,
    master: null,
    droneOsc: null,
    droneFilter: null,
    droneGain: null,
    muted: false,
    paused: false,
    _lastSlingAt: 0,
    _lastClickAt: 0,
    _buffers: {},
    _loading: {},
    _preloaded: false,
    _sfxFiles: {
      ui_click: 'assets/audio/sfx/ui_click.mp3',
      ui_toggle: 'assets/audio/sfx/ui_toggle.mp3',
      radio_in: 'assets/audio/sfx/radio_in.mp3',
      radio_out: 'assets/audio/sfx/radio_out.mp3',
      gate_chime: 'assets/audio/sfx/gate_chime.mp3',
      slingshot_boom: 'assets/audio/sfx/slingshot_boom.mp3',
      sonar_ping: 'assets/audio/sfx/sonar_ping.mp3',
      warp_engage: 'assets/audio/sfx/warp_engage.mp3',
      warp_drop: 'assets/audio/sfx/warp_drop.mp3',
      dock_chime: 'assets/audio/sfx/dock_chime.mp3'
    },

    _preloadSamples: function () {
      if (this._preloaded || !this.ctx) return;
      if (typeof location !== 'undefined' && location.protocol === 'file:') return;
      if (typeof fetch !== 'function') return;
      this._preloaded = true;
      var keys = Object.keys(this._sfxFiles);
      for (var i = 0; i < keys.length; i++) {
        this._loadSample(keys[i]);
      }
    },

    _loadSample: function (key) {
      if (!key || this._buffers[key] || this._loading[key] || !this.ctx) return;
      var rel = this._sfxFiles[key];
      if (!rel) return;
      var url = (typeof window.__sfResolveAudioUrl === 'function') ? window.__sfResolveAudioUrl(rel, false) : rel;
      if (typeof location !== 'undefined' && location.protocol === 'file:' && !/^(data:|https?:)/i.test(url)) return;
      var self = this;
      this._loading[key] = true;
      fetch(url)
        .then(function (res) {
          if (!res || !res.ok) throw new Error('http ' + (res && res.status));
          return res.arrayBuffer();
        })
        .then(function (buf) {
          return self.ctx.decodeAudioData(buf);
        })
        .then(function (decoded) {
          self._buffers[key] = decoded;
          self._loading[key] = false;
        })
        .catch(function () {
          self._loading[key] = false;
        });
    },

    playSample: function (key, opts) {
      if (!this.isSoundEnabled()) return false;
      var c = this.ensureCtx();
      if (!c || !this.master) return false;
      var buf = this._buffers[key];
      if (!buf) {
        this._loadSample(key);
        return false;
      }
      try {
        opts = opts || {};
        var src = c.createBufferSource();
        src.buffer = buf;
        var baseRate = opts.rate || 1.0;
        var rateJitter = opts.rateJitter || 0.0;
        src.playbackRate.value = Math.max(0.5, Math.min(2.0, baseRate + (rateJitter ? (Math.random() * 2 - 1) * rateJitter : 0)));
        var g = c.createGain();
        var baseGain = (opts.gain !== undefined) ? opts.gain : 0.45;
        var gainJitter = opts.gainJitter || 0.0;
        var vol = Math.max(0.01, Math.min(0.95, baseGain + (gainJitter ? (Math.random() * 2 - 1) * gainJitter : 0)));
        g.gain.value = vol;
        src.connect(g);
        g.connect(this.master);
        src.onended = function () {
          try { src.disconnect(); g.disconnect(); } catch (_) {}
        };
        src.start(c.currentTime);
        return true;
      } catch (e) {
        return false;
      }
    },

    playUiClick: function (isToggle) {
      if (!this.isSoundEnabled()) return;
      var tNow = performance.now();
      if (tNow - this._lastClickAt < 45) return;
      this._lastClickAt = tNow;
      var c = this.ensureCtx();
      if (!c) return;
      var key = isToggle ? 'ui_toggle' : 'ui_click';
      if (this.playSample(key, { gain: isToggle ? 0.24 : 0.20, rateJitter: 0.045, gainJitter: 0.025 })) return;
      try {
        var now = c.currentTime;
        var o = c.createOscillator();
        var g = c.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(isToggle ? 660 : 880, now);
        o.frequency.exponentialRampToValueAtTime(isToggle ? 920 : 520, now + 0.032);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.024, now + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
        o.connect(g); g.connect(this.master);
        o.start(now); o.stop(now + 0.045);
      } catch (e) {}
    },

    playRadioChirp: function (isIn) {
      if (!this.isSoundEnabled()) return false;
      return this.playSample(isIn ? 'radio_in' : 'radio_out', { gain: isIn ? 0.26 : 0.22, rateJitter: 0.02 });
    },

    playDockChime: function () {
      if (!this.isSoundEnabled()) return false;
      return this.playSample('dock_chime', { gain: 0.52, rateJitter: 0.015 });
    },

    isSoundEnabled: function () {
      if (this.muted || this.paused || document.hidden) return false;
      var btn = this._soundToggleEl || (this._soundToggleEl = document.getElementById('sound-toggle'));
      if (btn && btn.getAttribute('aria-pressed') === 'false') return false;
      if (window.StarfieldAppShell && window.StarfieldAppShell.lifecycleState === 'paused') return false;
      return true;
    },

    ensureCtx: function () {
      if (this.ctx) {
        if (this.ctx.state === 'suspended' && this.isSoundEnabled()) {
          this.ctx.resume().catch(function () {});
        }
        return this.ctx;
      }
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        var c = new AC();
        var m = c.createGain();
        m.gain.value = 0.0;
        m.connect(c.destination);

        var osc = c.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = 48;

        var flt = c.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.value = 140;

        var dg = c.createGain();
        dg.gain.value = 0.0;

        osc.connect(flt);
        flt.connect(dg);
        dg.connect(m);
        osc.start();

        this.ctx = c;
        this.master = m;
        this.droneOsc = osc;
        this.droneFilter = flt;
        this.droneGain = dg;
        this._preloadSamples();
        return c;
      } catch (e) {
        return null;
      }
    },

    setLifecyclePaused: function (isPaused) {
      this.paused = !!isPaused;
      if (!this.ctx) return;
      try {
        if (this.paused && this.ctx.state === 'running') this.ctx.suspend().catch(function () {});
        else if (!this.paused && this.isSoundEnabled() && this.ctx.state === 'suspended') this.ctx.resume().catch(function () {});
      } catch (e) {}
    },

    update: function (effWarp, sling) {
      if (!this.ctx || !this.master || !this.droneGain) return;
      var enabled = this.isSoundEnabled();
      var now = this.ctx.currentTime;
      // Build 213 W5 修复（由 verify_audio_dsp 实测抓到）：
      //  ① 原来启用时 master gain 直接取 1.0，留给 DynamicsCompressor 的余量为零，
      //     Peak 判据实测 0.99994 > 0.95 上限；
      //  ② 原来完全不看 this.paused，setLifecyclePaused 只 suspend 上下文（而且要求
      //     state==='running' 才执行），所以切后台后增益层仍停在 1.0。
      //  合并成一行：启用且未暂停给 0.85，否则归零 —— 两条判据同时满足，
      //  且静音不再依赖上下文状态是否可 suspend。
      var targetMaster = (enabled && !this.paused) ? 0.85 : 0.0;
      this.master.gain.setTargetAtTime(targetMaster, now, 0.12);
      if (!enabled) return;

      var spd = Math.min(1.5, Math.max(0, (effWarp || 0) * 0.06 + (sling || 0) * 0.7));
      var targetFreq = 46 + spd * 34;
      var targetCutoff = 110 + spd * 180;
      var targetDrone = 0.014 + Math.min(0.032, spd * 0.022);
      this.droneOsc.frequency.setTargetAtTime(targetFreq, now, 0.15);
      this.droneFilter.frequency.setTargetAtTime(targetCutoff, now, 0.15);
      this.droneGain.gain.setTargetAtTime(targetDrone, now, 0.15);
    },

    playGateChime: function (combo) {
      if (!this.isSoundEnabled()) return;
      var c = this.ensureCtx();
      if (!c) return;
      var gateRates = [1.0, 1.1225, 1.2599, 1.4983, 1.6818, 2.0];
      var gateRate = gateRates[(Math.max(1, combo || 1) - 1) % gateRates.length];
      if (this.playSample('gate_chime', { gain: 0.46, rate: gateRate * 0.85, rateJitter: 0.015 })) return;
      try {
        var scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
        var f = scale[(Math.max(1, combo || 1) - 1) % scale.length];
        var now = c.currentTime;
        var o1 = c.createOscillator();
        var o2 = c.createOscillator();
        var g = c.createGain();
        o1.type = 'sine';
        o2.type = 'triangle';
        o1.frequency.setValueAtTime(f, now);
        o2.frequency.setValueAtTime(f * 2.0, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.055, now + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
        o1.connect(g);
        o2.connect(g);
        g.connect(this.master);
        o1.start(now); o2.start(now);
        o1.stop(now + 0.75); o2.stop(now + 0.75);
      } catch (e) {}
    },

    playSlingshotBoom: function () {
      if (!this.isSoundEnabled()) return;
      var tNow = performance.now();
      if (tNow - this._lastSlingAt < 900) return;
      this._lastSlingAt = tNow;
      var c = this.ensureCtx();
      if (!c) return;
      if (this.playSample('slingshot_boom', { gain: 0.60, rateJitter: 0.05 })) return;
      try {
        var now = c.currentTime;
        var o = c.createOscillator();
        var g = c.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(118, now);
        o.frequency.exponentialRampToValueAtTime(38, now + 0.62);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(0.11, now + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
        o.connect(g);
        g.connect(this.master);
        o.start(now);
        o.stop(now + 0.68);
      } catch (e) {}
    },

    playSonarPing: function () {
      if (!this.isSoundEnabled()) return;
      var c = this.ensureCtx();
      if (!c) return;
      if (this.playSample('sonar_ping', { gain: 0.40, rateJitter: 0.035 })) return;
      try {
        var now = c.currentTime;
        [880, 1318.5].forEach(function (freq, idx) {
          var o = c.createOscillator();
          var g = c.createGain();
          var t0 = now + idx * 0.09;
          o.type = 'sine';
          o.frequency.setValueAtTime(freq, t0);
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(0.038 / (idx + 1), t0 + 0.018);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
          o.connect(g);
          g.connect(FlightAudio.master);
          o.start(t0);
          o.stop(t0 + 0.48);
        });
      } catch (e) {}
    },

    playWarpShift: function (tier) {
      if (!this.isSoundEnabled()) return;
      var c = this.ensureCtx();
      if (!c) return;
      var wKey = tier >= 1 ? 'warp_engage' : 'warp_drop';
      var wRate = tier >= 2 ? 1.12 : (tier === 1 ? 0.96 : 1.0);
      if (this.playSample(wKey, { gain: tier >= 2 ? 0.52 : 0.40, rate: wRate, rateJitter: 0.025 })) return;
      try {
        var now = c.currentTime;
        var o = c.createOscillator();
        var g = c.createGain();
        if (tier >= 2) {
          o.type = 'triangle';
          o.frequency.setValueAtTime(196, now);
          o.frequency.exponentialRampToValueAtTime(587.33, now + 0.24);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.exponentialRampToValueAtTime(0.075, now + 0.025);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
          o.connect(g); g.connect(this.master);
          o.start(now); o.stop(now + 0.48);
          var oSub = c.createOscillator();
          var gSub = c.createGain();
          oSub.type = 'sine';
          oSub.frequency.setValueAtTime(98, now);
          oSub.frequency.exponentialRampToValueAtTime(52, now + 0.36);
          gSub.gain.setValueAtTime(0.0001, now);
          gSub.gain.exponentialRampToValueAtTime(0.085, now + 0.02);
          gSub.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
          oSub.connect(gSub); gSub.connect(this.master);
          oSub.start(now); oSub.stop(now + 0.44);
        } else if (tier === 1) {
          o.type = 'sine';
          o.frequency.setValueAtTime(261.63, now);
          o.frequency.exponentialRampToValueAtTime(440, now + 0.18);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.exponentialRampToValueAtTime(0.052, now + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
          o.connect(g); g.connect(this.master);
          o.start(now); o.stop(now + 0.34);
        } else {
          o.type = 'sine';
          o.frequency.setValueAtTime(329.63, now);
          o.frequency.exponentialRampToValueAtTime(164.81, now + 0.22);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.exponentialRampToValueAtTime(0.036, now + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
          o.connect(g); g.connect(this.master);
          o.start(now); o.stop(now + 0.28);
        }
      } catch (e) {}
    }
  };

  function unlockAudioOnce() {
    FlightAudio.ensureCtx();
  }
  function onUiButtonTap(ev) {
    if (!ev || !ev.target || typeof ev.target.closest !== 'function') return;
    var el = ev.target.closest('button, [role="button"], .btn, .photo-btn, .dock-btn, .sf-surf-btn');
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    if (el.id === 'sound-toggle') return;
    var isToggle = el.hasAttribute('aria-pressed') || el.getAttribute('role') === 'switch' || el.classList.contains('toggle-btn');
    FlightAudio.playUiClick(isToggle);
  }
  window.addEventListener('pointerdown', unlockAudioOnce, { passive: true, once: true });
  window.addEventListener('keydown', unlockAudioOnce, { passive: true, once: true });
  document.addEventListener('pointerdown', onUiButtonTap, { passive: true });
  document.addEventListener('visibilitychange', function () {
    FlightAudio.setLifecyclePaused(document.hidden);
  });
  window.StarfieldFlightAudio = FlightAudio;

  /* 2. Cinematic Tension & Optical Feedback */
  var CinematicFX = {
    shake: 0,
    flare: 0,
    flashAlpha: 0,
    shockwaves: [],

    triggerBurst: function (power, colorCss) {
      var p = Math.min(1.5, Math.max(0.2, power || 0.7));
      this.shake = Math.min(1.6, this.shake + p * 0.75);
      this.flare = Math.min(1.0, this.flare + p * 0.65);
      this.flashAlpha = Math.min(1.0, this.flashAlpha + p * 0.52);
      this.shockwaves.push({ r: 0.08, alpha: 0.55 * Math.min(1, p), color: colorCss || '244,208,111' });
      if (this.shockwaves.length > 4) this.shockwaves.shift();
    },

    update: function (dt) {
      if (this.shake > 0.001) this.shake *= Math.exp(-dt * 5.8);
      else this.shake = 0;
      if (this.flare > 0.001) this.flare *= Math.exp(-dt * 3.4);
      else this.flare = 0;
      if (this.flashAlpha > 0.001) this.flashAlpha *= Math.exp(-dt * 5.2);
      else this.flashAlpha = 0;
      for (var i = this.shockwaves.length - 1; i >= 0; i--) {
        var sw = this.shockwaves[i];
        sw.r += dt * 1.45;
        sw.alpha -= dt * 0.95;
        if (sw.alpha <= 0.01) this.shockwaves.splice(i, 1);
      }
    },

    draw: function (ctx, W, H, effWarp, sling) {
      var speedEnergy = Math.max(0, (effWarp || 0) * 0.14 + (sling || 0) * 1.15 - 0.35);
      if (speedEnergy > 0.02) {
        var lines = Math.min(18, Math.floor(6 + speedEnergy * 10));
        var cx = W * 0.5, cy = H * 0.48;
        var baseR = Math.min(W, H) * 0.38;
        var maxR = Math.hypot(W, H) * 0.62;
        var tNow = performance.now() * 0.004;
        ctx.save();
        ctx.strokeStyle = 'rgba(220, 236, 250, ' + Math.min(0.26, speedEnergy * 0.16).toFixed(3) + ')';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        for (var i = 0; i < lines; i++) {
          var ang = (i / lines) * Math.PI * 2 + Math.sin(tNow * 0.25 + i) * 0.06;
          var phase = (tNow + i * 0.37) % 1;
          var r0 = baseR + phase * (maxR - baseR) * 0.65;
          var r1 = r0 + 26 + speedEnergy * 42;
          ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
          ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        }
        ctx.stroke();
        ctx.restore();
      }

      if (this.shockwaves.length > 0) {
        var scx = W * 0.5, scy = H * 0.48;
        var diag = Math.min(W, H) * 0.55;
        ctx.save();
        for (var j = 0; j < this.shockwaves.length; j++) {
          var sw = this.shockwaves[j];
          ctx.strokeStyle = 'rgba(' + sw.color + ',' + Math.max(0, sw.alpha).toFixed(3) + ')';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(scx, scy, sw.r * diag, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (this.flare > 0.02) {
        var fy = H * 0.48;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        var fg = ctx.createLinearGradient(0, fy, W, fy);
        fg.addColorStop(0.0, 'rgba(143, 216, 192, 0)');
        fg.addColorStop(0.5, 'rgba(244, 208, 111, ' + (this.flare * 0.16).toFixed(3) + ')');
        fg.addColorStop(1.0, 'rgba(143, 216, 192, 0)');
        ctx.fillStyle = fg;
        ctx.fillRect(0, fy - 2, W, 4);
        ctx.restore();
      }
    }
  };
  window.StarfieldCinematicFX = CinematicFX;

  /* 3. Corridor Resonance Gates (Flow-State Orbital Rings) */
  var ResonanceGates = {
    STEP: 5200,
    gates: [],
    lastSlot: -1,
    combo: 0,
    comboTimer: 0,
    totalCleared: 0,

    _hash: function (n) {
      var x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
      return x - Math.floor(x);
    },

    update: function (dt, leadPos, travel, routeXFn, courseYFn) {
      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) this.combo = 0;
      }
      var tz = typeof travel === 'number' ? travel : 0;
      var curSlot = Math.floor(tz / this.STEP);
      for (var s = curSlot + 1; s <= curSlot + 4; s++) {
        if (s <= this.lastSlot) continue;
        this.lastSlot = s;
        var gz = s * this.STEP + 900;
        var ox = (this._hash(s * 3 + 1) - 0.5) * 340;
        var oy = (this._hash(s * 5 + 2) - 0.5) * 180;
        var rx = typeof routeXFn === 'function' ? routeXFn(gz) : 0;
        var cy = typeof courseYFn === 'function' ? courseYFn(gz) : 196;
        this.gates.push({
          slot: s,
          x: rx + ox,
          y: cy + oy,
          z: gz,
          r: 175,
          passed: false,
          gold: (s % 4 === 0)
        });
      }

      for (var i = this.gates.length - 1; i >= 0; i--) {
        var g = this.gates[i];
        if (g.z < tz - 1600) {
          this.gates.splice(i, 1);
          continue;
        }
        if (!g.passed && leadPos && Math.abs(leadPos[2] - g.z) < 220) {
          var dx = leadPos[0] - g.x;
          var dy = leadPos[1] - g.y;
          // Build 217: 接通长蛇针列(needle)阵型共振门宽容度加成（resonanceTolerance: +20%）
          var _resTol = (window.__sfTactics && Number.isFinite(window.__sfTactics.resonanceTolerance) && window.__sfTactics.resonanceTolerance > 0)
            ? window.__sfTactics.resonanceTolerance : 0;
          if (Math.hypot(dx, dy) < (g.r + 125) * (1 + _resTol)) {
            g.passed = true;
            this.combo = Math.min(12, this.combo + 1);
            var _gateBonus = (window.StarfieldHatch && typeof window.StarfieldHatch.getTraitBonuses === 'function')
              ? (window.StarfieldHatch.getTraitBonuses().bonus.gate || 0) : 0;
            this.comboTimer = 9.0 + _gateBonus;
            this.totalCleared++;
            if (typeof window.__sfOnGateResonance === 'function') {
              window.__sfOnGateResonance(this.combo, g.gold);
            }
          }
        }
      }
    },

    draw: function (ctx, projectFn, time) {
      if (!this.gates.length || typeof projectFn !== 'function') return;
      ctx.save();
      for (var i = 0; i < this.gates.length; i++) {
        var g = this.gates[i];
        var q = projectFn([g.x, g.y, g.z]);
        if (!q || q[2] < 40 || q[2] > 22000) continue;
        var sr = g.r * q[3];
        if (sr < 4 || sr > 480) continue;
        var alpha = g.passed ? 0.14 : Math.min(0.85, Math.max(0.12, 1.0 - q[2] / 22000));
        var col = g.gold ? '244,208,111' : '143,216,192';
        ctx.strokeStyle = 'rgba(' + col + ',' + (alpha * 0.72).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.0, Math.min(2.4, sr * 0.032));
        ctx.beginPath();
        ctx.arc(q[0], q[1], sr, 0, Math.PI * 2);
        ctx.stroke();

        if (!g.passed && sr >= 14) {
          ctx.strokeStyle = 'rgba(230,237,242,' + (alpha * 0.35).toFixed(3) + ')';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.arc(q[0], q[1], sr * 0.78, (time || 0) * 0.8, (time || 0) * 0.8 + Math.PI * 1.15);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  };
  window.StarfieldResonanceGates = ResonanceGates;

  function hookPresentationBridges() {
    if (window.StarfieldSonar && !window.StarfieldSonar._b204AudioHooked) {
      window.StarfieldSonar._b204AudioHooked = true;
      var origScan = window.StarfieldSonar.triggerScan;
      if (typeof origScan === 'function') {
        window.StarfieldSonar.triggerScan = function () {
          FlightAudio.playSonarPing();
          return origScan.apply(this, arguments);
        };
      }
    }
    if (typeof window.onStarfieldAppLifecycle === 'function' && !window._b204LifeWrapped) {
      window._b204LifeWrapped = true;
      var origLife = window.onStarfieldAppLifecycle;
      window.onStarfieldAppLifecycle = function (state) {
        FlightAudio.setLifecyclePaused(state === 'pause' || state === 'background');
        return origLife.apply(this, arguments);
      };
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hookPresentationBridges);
  else hookPresentationBridges();
})();
