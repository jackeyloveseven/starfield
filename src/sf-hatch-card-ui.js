
(function(){
  var TIERS = (window.StarfieldHatch && window.StarfieldHatch.tiers) || {};
  function el(tag, cls, txt){ var e=document.createElement(tag); if(cls)e.className=cls; if(txt)e.textContent=txt; return e; }

  var root=null, card=null, orb=null, nameEl=null, metaEl=null, specsEl=null, serialEl=null, tierBadgeEl=null, evoEl=null;
  var ceremonyCanvas=null, igniterBox=null, shockwave=null, planetCanvas=null, escortBtn=null;
  var cur=null, planetRenderer=null, particleSystem=null;

  // Web Audio procedural sound
  var audioCtx = null;
  function getAudio() {
    if (!audioCtx) {
      if (window.StarfieldAudio && window.StarfieldAudio.getContext) {
        audioCtx = window.StarfieldAudio.getContext();
      } else {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audioCtx = new AC();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  /* 正弦双音 + 低通上扫：玻璃感，不用锯齿（原方案太脏）。 */
  function playDrone() {
    var ctx = getAudio(); if (!ctx) return;
    try {
      var t0 = ctx.currentTime;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.050, t0 + 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.55);
      var lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(340, t0);
      lp.frequency.exponentialRampToValueAtTime(1500, t0 + 1.25);
      var tones = [220, 329.63];
      for (var i = 0; i < tones.length; i++) {
        var osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(tones[i], t0);
        osc.detune.setValueAtTime(i ? 6 : -6, t0);
        osc.connect(lp);
        osc.start(t0);
        osc.stop(t0 + 1.6);
      }
      var sfxDest = (window.StarfieldAudio && window.StarfieldAudio.sfxBus) ? window.StarfieldAudio.sfxBus : ctx.destination;
      lp.connect(g);
      g.connect(sfxDest);
    } catch (e) {}
  }

  function playSupernovaChime(tier) {
    var ctx = getAudio(); if (!ctx) return;
    try {
      var freqs = tier === 'myth' ? [523.25, 659.25, 783.99, 1046.50, 1318.51] :
                  tier === 'legend' ? [440, 554.37, 659.25, 880] :
                  tier === 'epic' ? [392, 493.88, 587.33, 783.99] :
                  [329.63, 392, 523.25];
      freqs.forEach(function(f, idx) {
        var osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, ctx.currentTime + idx * 0.05);
        gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.05);
        gain.gain.linearRampToValueAtTime(0.14, ctx.currentTime + idx * 0.05 + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.05 + 1.8);
        var sfxDest = (window.StarfieldAudio && window.StarfieldAudio.sfxBus) ? window.StarfieldAudio.sfxBus : ctx.destination;
        osc.connect(gain); gain.connect(sfxDest);
        osc.start(ctx.currentTime + idx * 0.05); osc.stop(ctx.currentTime + idx * 0.05 + 1.9);
      });
    } catch(e) {}
  }

  // --- Procedural 3D Planet Canvas Sphere Renderer ---
  function ProceduralPlanet(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.rotX = 0.25;
    this.rotY = 0.0;
    this.spinSpeed = 0.016;
    this.cloudRot = 0.0;
    this.isDragging = false;
    this.lastPointerX = 0;
    this.lastPointerY = 0;
    this.velX = 0;
    this.velY = 0;
    this.item = { hue: 200, tier: 'epic' };

    var self = this;
    self.hasMoved = false;
    var onStart = function(x, y) {
      self.isDragging = true;
      self.hasMoved = false;
      self.startX = x; self.startY = y;
      self.lastPointerX = x; self.lastPointerY = y;
      self.velX = 0; self.velY = 0;
    };
    var onMove = function(x, y) {
      if (!self.isDragging) return;
      if (Math.hypot(x - self.startX, y - self.startY) > 6) {
        self.hasMoved = true;
      }
      var dx = x - self.lastPointerX, dy = y - self.lastPointerY;
      self.lastPointerX = x; self.lastPointerY = y;
      self.rotY += dx * 0.015;
      self.rotX += dy * 0.015;
      self.rotX = Math.max(-1.2, Math.min(1.2, self.rotX));
      self.velX = dx * 0.015; self.velY = dy * 0.015;
    };
    var onEnd = function() {
      self.isDragging = false;
    };
    canvas.addEventListener('click', function(e) {
      if (self.hasMoved) {
        e.stopPropagation();
        self.hasMoved = false;
      }
    }, true);

    canvas.addEventListener('mousedown', function(e) { onStart(e.clientX, e.clientY); });
    window.addEventListener('mousemove', function(e) { onMove(e.clientX, e.clientY); });
    window.addEventListener('mouseup', onEnd);

    canvas.addEventListener('touchstart', function(e) {
      if (e.touches.length > 0) onStart(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    window.addEventListener('touchmove', function(e) {
      if (e.touches.length > 0) onMove(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
  }

  ProceduralPlanet.prototype.setItem = function(it) {
    this.item = it || { hue: 200, tier: 'epic' };
    this.rotX = 0.22;
    this.rotY = (((this.item && this.item.hue) || 200) % 360) * Math.PI / 180
        + (window.SFEvolution ? window.SFEvolution.spinPhase(this.item) : 0);
  };

  /* 扁平几何星球：纯色面 + 硬边昼夜 + 球面椭圆斑块 + 发丝赤道。
   * 旋转不靠渐变位移，而靠斑块的经度投影收缩 —— 硬边、无光晕。 */
  /* 扁平几何星球：纯色球 + 硬边昼夜 + 球面椭圆斑块 + 会公转的卫星。
   * 画面上每一笔都有对应物——环是行星环，点是卫星，虚线是赤道纬度线，
   * 不再用同心弧与刻度去"堆稀有度"（那些读不出含义，只是噪音）。 */
  function drawPlanetSphere(ctx, cx, cy, r, hue, tier, rotX, rotY, cloudRot) {
    var DEG = Math.PI / 180;
    var rank = (TIERS[tier] && typeof TIERS[tier].rank === 'number') ? TIERS[tier].rank : 0;
    var base = 'hsl(' + hue + ', 30%, 15%)';
    var land = 'hsl(' + hue + ', 42%, 30%)';
    var edge = 'hsl(' + hue + ', 58%, 62%)';
    var TILT = -22 * DEG;
    var cosT = Math.cos(TILT), sinT = Math.sin(TILT);

    /* 行星环：a = rad*r, b = flat*r，沿 -22° 倾斜 */
    function ringHalf(front, rad, flat, alpha) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(TILT);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * rad, r * flat, 0,
        front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2);
      ctx.strokeStyle = edge;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    /* 卫星：在环所在的椭圆轨道上公转，落球后变暗变小，落球前变亮变大 */
    function moonAt(m) {
      var ang = cloudRot * 0.9 + m * 2.1;
      var ex = Math.cos(ang) * r * 1.44;
      var ey = Math.sin(ang) * r * 0.30;
      return {
        x: cx + ex * cosT - ey * sinT,
        y: cy + ex * sinT + ey * cosT,
        front: Math.sin(ang) > 0,
        m: m
      };
    }
    function drawMoon(o) {
      var rad = r * (o.front ? 0.062 : 0.042);
      ctx.beginPath();
      ctx.arc(o.x, o.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = o.front ? 'hsl(' + hue + ', 58%, 72%)' : 'hsl(' + hue + ', 34%, 26%)';
      ctx.fill();
    }

    var moons = rank >= 2 ? Math.min(3, rank - 1) : 0;
    var hasRing = rank >= 1;
    var hasRing2 = rank >= 4;

    if (hasRing2) ringHalf(false, 1.62, 0.38, 0.16);
    if (hasRing) ringHalf(false, 1.44, 0.30, 0.26);
    for (var b = 0; b < moons; b++) {
      var ob = moonAt(b);
      if (!ob.front) drawMoon(ob);
    }

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = base;
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    var PATCHES = [
      { lon: 8,   lat: 30,  rx: 0.28, ry: 0.17 },
      { lon: 58,  lat: -6,  rx: 0.22, ry: 0.26 },
      { lon: 104, lat: -40, rx: 0.18, ry: 0.12 },
      { lon: 146, lat: 16,  rx: 0.24, ry: 0.19 },
      { lon: 188, lat: 52,  rx: 0.16, ry: 0.10 },
      { lon: 226, lat: -22, rx: 0.26, ry: 0.15 },
      { lon: 268, lat: 6,   rx: 0.20, ry: 0.24 },
      { lon: 306, lat: -48, rx: 0.15, ry: 0.10 },
      { lon: 342, lat: 38,  rx: 0.19, ry: 0.13 }
    ];
    var spin = rotY / DEG;
    ctx.fillStyle = land;
    for (var i = 0; i < PATCHES.length; i++) {
      var p = PATCHES[i];
      var lon = (p.lon + spin) * DEG;
      var depth = Math.cos(lon);
      if (depth <= 0.05) continue;
      var lat = (p.lat + (rotX / DEG) * 42) * DEG;
      var px = Math.sin(lon) * Math.cos(lat) * r;
      var py = -Math.sin(lat) * r;
      ctx.beginPath();
      ctx.ellipse(cx + px, cy + py, p.rx * r * depth, p.ry * r * (0.55 + 0.45 * depth),
        0, 0, Math.PI * 2);
      ctx.fill();
    }

    /* 明暗分界偏到右侧，像侧光而非对半切 */
    ctx.beginPath();
    ctx.arc(cx + r * 0.16, cy, r, -Math.PI / 2, Math.PI / 2, false);
    ctx.closePath();
    ctx.fillStyle = 'rgba(4, 6, 10, 0.74)';
    ctx.fill();

    /* 赤道纬度线：跟随拖拽倾斜，越接近俯视越平 */
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rotX * 0.55);
    ctx.beginPath();
    ctx.ellipse(0, 0, r, r * Math.max(0.03, Math.abs(Math.sin(rotX))), 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = edge;
    ctx.globalAlpha = 0.52;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (hasRing) ringHalf(true, 1.44, 0.30, 0.72);
    if (hasRing2) ringHalf(true, 1.62, 0.38, 0.30);
    for (var f = 0; f < moons; f++) {
      var of = moonAt(f);
      if (of.front) drawMoon(of);
    }
  }

  ProceduralPlanet.prototype.render = function() {
    if (!this.isDragging) {
      this.rotY += this.spinSpeed + this.velX;
      this.rotX += this.velY;
      this.rotX = Math.max(-1.2, Math.min(1.2, this.rotX));
      this.velX *= 0.92; this.velY *= 0.92;
    }
    this.cloudRot += 0.006;

    if (window.SFPlanetGL && window.SFPlanetGL.frame(this)) return;

    var ctx = this.ctx, w = this.canvas.width, h = this.canvas.height;
    var cx = w * 0.5, cy = h * 0.5, r = w * 0.33;
    ctx.clearRect(0, 0, w, h);

    var hue = this.item.hue || 200, tier = this.item.tier || 'common';
    drawPlanetSphere(ctx, cx, cy, r, hue, tier, this.rotX, this.rotY, this.cloudRot);
  };

  window.StarfieldHatch = Object.assign(window.StarfieldHatch || {}, {
    drawPlanetPreview: function(canvas, item) {
      if (!canvas) return;
      var ctx = canvas.getContext('2d');
      var w = canvas.width, h = canvas.height;
      var cx = w * 0.5, cy = h * 0.5, r = w * 0.33;
      ctx.clearRect(0, 0, w, h);
      var hue = (item && item.hue) || 200, tier = (item && item.tier) || 'common';
      drawPlanetSphere(ctx, cx, cy, r, hue, tier, 0.22, 1.2, 0.5);
    }
  });

  // --- Ceremony Particle System ---
  function CeremonyParticles(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particles = [];
    this.phase = 'IDLE';
    this.tier = 'epic';
    this.tiers = TIERS;
    this.resize();
    var self = this;
    window.addEventListener('resize', function() { self.resize(); });
  }
  CeremonyParticles.prototype.resize = function() {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  };
  CeremonyParticles.prototype.startSingularity = function() {
    /* 星尘收拢：粒子从四周螺旋向中心汇聚 */
    this.phase = 'SINGULARITY';
    this.particles = [];
    var cx = this.canvas.width * 0.5, cy = this.canvas.height * 0.5;
    var R = Math.min(this.canvas.width, this.canvas.height) * 0.5;
    for (var i = 0; i < 260; i++) {
      var angle = Math.random() * Math.PI * 2;
      var dist = R * (0.55 + Math.random() * 1.15);
      this.particles.push({
        x: cx + Math.cos(angle) * dist,
        y: cy + Math.sin(angle) * dist,
        angle: angle, dist: dist,
        speed: 1.6 + Math.random() * 4.4,
        size: 0.8 + Math.random() * 2.6,
        alpha: 0.25 + Math.random() * 0.75
      });
    }
  };
  CeremonyParticles.prototype.explode = function(tier) {
    /* 稀有度爆发：火花四散，颜色跟 tier 走 */
    this.phase = 'SHOCKWAVE';
    this.particles = [];
    var cx = this.canvas.width * 0.5, cy = this.canvas.height * 0.5;
    var t = (this.tiers && this.tiers[tier]) || { color: '#f4d06f' };
    var R = Math.min(this.canvas.width, this.canvas.height) * 0.5;
    var n = tier === 'myth' ? 320 : (tier === 'legend' ? 260 : 200);
    for (var i = 0; i < n; i++) {
      var angle = Math.random() * Math.PI * 2;
      var speed = (2 + Math.random() * 13) * (R / 380);
      this.particles.push({
        x: cx, y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.2 + Math.random() * 3.2,
        alpha: 1,
        decay: 0.010 + Math.random() * 0.022,
        color: t.color || '#f4d06f'
      });
    }
  };
  CeremonyParticles.prototype.render = function() {
    var ctx = this.ctx, w = this.canvas.width, h = this.canvas.height;
    var cx = w * 0.5, cy = h * 0.5;
    ctx.clearRect(0, 0, w, h);

    if (this.phase === 'SINGULARITY') {
      for (var i = 0; i < this.particles.length; i++) {
        var p = this.particles[i];
        p.dist -= p.speed;
        p.angle += 0.035;
        p.x = cx + Math.cos(p.angle) * p.dist;
        p.y = cy + Math.sin(p.angle) * p.dist;
        if (p.dist < 8) { p.dist = 140 + Math.random() * 180; p.angle = Math.random() * Math.PI * 2; }
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(212, 175, 55, ${p.alpha})`;
        ctx.fill();
      }
    } else if (this.phase === 'SHOCKWAVE') {
      for (var i = this.particles.length - 1; i >= 0; i--) {
        var p = this.particles[i];
        p.x += p.vx; p.y += p.vy; p.vx *= 0.96; p.vy *= 0.96; p.alpha -= p.decay;
        if (p.alpha <= 0) { this.particles.splice(i, 1); continue; }
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.alpha;
        ctx.fill();
      }
      ctx.globalAlpha = 1.0;
    }
  };

  function build(){
    if(root) return;
    root = el('div'); root.id = 'sf-hatch';

    ceremonyCanvas = el('canvas'); ceremonyCanvas.id = 'sf-ceremony-canvas';
    root.appendChild(ceremonyCanvas);
    particleSystem = new CeremonyParticles(ceremonyCanvas);

    igniterBox = el('div', 'sf-igniter-box'); igniterBox.id = 'sf-igniter-box';
    igniterBox.innerHTML = '' +
      '<div class="sf-flat-reticle">' +
        '<span class="sf-flat-cross h"></span>' +
        '<span class="sf-flat-cross v"></span>' +
        '<span class="sf-flat-ring r1"></span>' +
        '<span class="sf-flat-ring r2"></span>' +
        '<span class="sf-flat-dot"></span>' +
      '</div>' +
      '<div class="sf-flat-label">CORE <b id="sf-flat-idx">01</b> / 03</div>' +
      '<div class="sf-igniter-prompt">轻触校准 · 打开星核</div>';
    root.appendChild(igniterBox);

    shockwave = el('div', 'sf-shockwave'); shockwave.id = 'sf-shockwave';
    root.appendChild(shockwave);

    var beam = el('div', 'sf-beam');
    root.appendChild(beam);

    var flashLayer = el('div', 'sf-flash-layer');
    root.appendChild(flashLayer);

    card = el('div', 'sf-hatch-card');
    card.innerHTML = `
      <div class="sf-card-holo"></div>
      <div class="sf-card-corner-tl"></div>
      <div class="sf-card-corner-tr"></div>
      <div class="sf-card-corner-bl"></div>
      <div class="sf-card-corner-br"></div>

      <div class="sf-card-header">
        <span class="sf-card-serial" id="sf-card-serial">NO. 001 · CELESTIAL</span>
        <span class="sf-card-tier-badge" id="sf-card-tier-badge">史诗 · EPIC</span>
      </div>
      <div class="sf-card-coords">RA 18h 44m · DEC -04°08' · SECTOR 07</div>

      <div class="sf-card-orb-stage">
        <div class="sf-hatch-orb" id="sf-card-orb-bezel" title="按住拖拽自由检视 3D 球体">
          <canvas class="sf-planet-canvas" id="sf-planet-canvas" width="360" height="360"></canvas>
        </div>
      </div>

      <div class="sf-card-info">
        <div class="sf-hatch-name"></div>
        <div class="sf-hatch-meta"></div>
        <div class="sf-card-specs">1.84 M⊕ · 1.08 g · 284 K · 0.94 AU</div>
        <div class="sf-hatch-hint">轻触点亮</div>
      </div>

      <div class="sf-card-actions">
        <button class="sf-card-act-btn primary" id="sf-btn-escort">编入护航</button>
        <button class="sf-card-act-btn" id="sf-btn-accelerate">加速建造</button>
        <button class="sf-card-act-btn" id="sf-btn-flip">天文档案</button>
          <button class="sf-card-act-btn" id="sf-btn-visit">前往此星</button>
        <button class="sf-card-act-btn" id="sf-btn-next-core">开启下一颗</button>
      </div>
    `;

    orb = card.querySelector('.sf-hatch-orb');
    var infoBox = card.querySelector('.sf-card-info');
    /* 演化注记：build() 先于 cur=item 执行，文本在 openFor 里填 */
    if (infoBox) {
      evoEl = el('div', 'sf-card-evolution');
      infoBox.appendChild(evoEl);
    }
    if (infoBox) {
      var guide = el('div', 'sf-card-guide');
      guide.innerHTML = '\u70b9\u51fb\u5361\u9762\u7ffb\u9762\u67e5\u770b\u5929\u6587\u6863\u6848 \u00b7 \u4e0b\u65b9\u6309\u94ae\u76f4\u63a5\u64cd\u4f5c';
      infoBox.appendChild(guide);
    }

    nameEl = card.querySelector('.sf-hatch-name');
    metaEl = card.querySelector('.sf-hatch-meta');
    serialEl = card.querySelector('#sf-card-serial');
    tierBadgeEl = card.querySelector('#sf-card-tier-badge');
    escortBtn = card.querySelector('#sf-btn-escort');

    var accelBtn = card.querySelector('#sf-btn-accelerate');
    if (accelBtn) {
      accelBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (!cur || !window.SFBuildup) return;
        var stardust = (window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.securedCredits) || 0;
        var cores = (window.StarfieldHatch && window.StarfieldHatch.getUnopenedCores) ? window.StarfieldHatch.getUnopenedCores() : 0;
        var costDust = 180;
        var costCores = 0;
        if (stardust < costDust && cores >= 1) {
          costDust = 0;
          costCores = 1;
        }
        var ok = window.SFBuildup.accelerate(cur, costDust, costCores);
        if (ok) {
          if (evoEl && window.SFBuildup) {
            var left = window.SFBuildup.progress(cur);
            evoEl.textContent = (window.SFEvolution ? window.SFEvolution.elapsedText(cur) + ' · ' : '') +
              '轨道设施 ' + window.SFBuildup.stageLabel(cur) +
              (left !== null ? '（还差 ' + left + ' 分钟）' : '（全级完工）');
          }
          if (planetRenderer && planetRenderer.setItem) planetRenderer.setItem(cur);
          var newDust = (window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.securedCredits) || 0;
          var stg = window.SFBuildup.stage(cur);
          if (stg >= 4) {
            accelBtn.textContent = '奇观已完工';
            accelBtn.disabled = true;
            accelBtn.style.opacity = '0.45';
          } else {
            accelBtn.textContent = '加速建造 · ' + (newDust >= 180 ? '180星尘' : '1星核');
          }
        }
      });
    }

    var visitBtn = card.querySelector('#sf-btn-visit');
    if (visitBtn) {
      visitBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (!window.SFSurface || !cur) return;
        var manifId = cur.manif || cur.codexManif || null;
        if (!manifId && window.SFPlanetGL && typeof window.SFPlanetGL.manifFor === 'function') {
          try { manifId = window.SFPlanetGL.manifFor(cur).id; } catch (err) { manifId = null; }
        }
        var opts = { manif: manifId || 'earth_egg', hue: cur.hue || 200, name: cur.name || '未命名星体', ts: cur.ts, at: cur.at, focusAtBirth: cur.focusAtBirth };
        hide();
        window.SFSurface.enter(opts);
      });
    }
    planetCanvas = card.querySelector('#sf-planet-canvas');
    planetRenderer = new ProceduralPlanet(planetCanvas);

    var closeBtn = el('button', 'sf-hatch-close', '收入天象馆');
    closeBtn.addEventListener('click', function(e){ e.stopPropagation(); hide(); });
    root.appendChild(card);
    root.appendChild(closeBtn);

    // Card Actions
    escortBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      if (!cur) return;
      var escorted = window.StarfieldHatch.toggleEscort(cur);
      updateEscortBtn(escorted);
    });

    card.querySelector('#sf-btn-flip').addEventListener('click', function(e) {
      e.stopPropagation();
      card.classList.toggle('flipped');
      const isFlipped = card.classList.contains('flipped');
      this.textContent = isFlipped ? '返回卡面' : '天文档案';
    });

    card.querySelector('#sf-btn-next-core').addEventListener('click', function(e) {
      e.stopPropagation();
      if (window.StarfieldHatch && window.StarfieldHatch.openNextCore) {
        window.StarfieldHatch.openNextCore();
      }
    });

    card.addEventListener('click', function() {
      if (!card.classList.contains('revealed')) {
        card.classList.add('revealed');
        const msg = '已收入领地 · ' + (cur ? cur.name : ''); if (typeof showToast === 'function') showToast(msg, 2.5); else if (typeof window.toast === 'function') window.toast(msg, 2.5);
      }
    });

    /* 视差只写 CSS 变量：卡片 tilt 交给样式表，避免内联 transform 互斥。 */
    card.addEventListener('pointermove', function (e) {
      if (card.classList.contains('flipped')) return;
      var rect = card.getBoundingClientRect();
      var nx = (e.clientX - rect.left) / rect.width - 0.5;
      var ny = (e.clientY - rect.top) / rect.height - 0.5;
      card.style.setProperty('--ry', (nx * 7).toFixed(2) + 'deg');
      card.style.setProperty('--rx', (-ny * 6).toFixed(2) + 'deg');
      card.style.setProperty('--holo-angle', (115 + nx * 46).toFixed(1) + 'deg');
    });
    card.addEventListener('pointerleave', function () {
      if (card.classList.contains('flipped')) return;
      card.style.setProperty('--ry', '0deg');
      card.style.setProperty('--rx', '0deg');
    });

    // Loop - only runs when overlay is on to avoid background RAF burn
    var animActive = false;
    function anim() {
      if (root && root.classList.contains('on')) {
        particleSystem.render();
        planetRenderer.render();
        requestAnimationFrame(anim);
      } else {
        animActive = false;
      }
    }
    window.__sfStartHatchAnim = function() {
      if (!animActive && root && root.classList.contains('on')) {
        animActive = true;
        requestAnimationFrame(anim);
      }
    };

    document.body.appendChild(root);
  }

  function updateEscortBtn(escorted) {
    if (!escortBtn) return;
    escortBtn.textContent = escorted ? '随行护航中' : '编入护航';
    escortBtn.style.borderColor = escorted ? '#38bdf8' : 'rgba(212, 175, 55, 0.4)';
    escortBtn.style.color = escorted ? '#38bdf8' : '#ffd700';
  }

  function openFor(item, isNewHatch){
    build(); cur = item;
    var _mt = document.getElementById('sf-touch-more-tray');
    if (_mt) _mt.classList.remove('open');
    if (document.body) {
      document.body.classList.remove('sf-tray-open');
      document.body.classList.add('sf-modal-open');
      document.body.classList.add('modal-open');
    }
  if (window.SFAmbience) {
    var mid = item.manif || item.codexManif;
    if (!mid && window.SFPlanetGL && window.SFPlanetGL.manifFor) {
      try { mid = window.SFPlanetGL.manifFor(item).id; } catch (e) { mid = null; }
    }
    window.SFAmbience.start(mid || 'earth_egg');
  }
    var t = TIERS[item.tier] || { color: '#8ea9c4', cn: item.tier };
    card.style.setProperty('--tier', t.color);
    card.style.setProperty('--hue', String(item.hue | 0));

    card.style.setProperty('--tier-glow', t.glow || 'rgba(212, 175, 55, 0.3)');
    card.style.setProperty('--tier-border', t.border || 'rgba(212, 175, 55, 0.45)');
    card.style.setProperty('--tier-accent', t.accent || t.color);
    card.style.setProperty('--tier-grad', t.grad || 'linear-gradient(150deg, rgba(20, 29, 46, 0.96) 0%, rgba(7, 12, 20, 0.98) 100%)');

    if (evoEl && window.SFEvolution) {
      evoEl.textContent = window.SFEvolution.elapsedText(item) + ' \u00b7 ' + window.SFEvolution.note(item);
    }
    if (evoEl && window.SFBuildup) {
      var stg = window.SFBuildup.stage(item);
      if (stg > 0) {
        var left = window.SFBuildup.progress(item);
        evoEl.textContent += ' \u00b7 \u8f68\u9053\u8bbe\u65bd ' + window.SFBuildup.stageLabel(item)
          + (left !== null ? '\uff08\u8fd8\u5dee ' + left + ' \u5206\u949f\uff09' : '');
      }
    }
    nameEl.textContent = item.name;
    metaEl.textContent = t.cn + ' · ' + (item.minutes || 15) + ' 分钟 · ' + (item.at || '');

    // Build 212 战役 2: 卡面参数行末尾展示护航词条。
    // 刻意复用 .sf-card-specs 而不是新增一行 —— 矮屏(<=580px)卡片已经没有余量，
    // 新增行会重现战役 4 修掉的动作按钮被裁切问题。
    (function () {
      var elS = specsEl || card.querySelector('.sf-card-specs');
      if (!elS) return;
      if (!elS.getAttribute('data-base')) elS.setAttribute('data-base', elS.textContent || '');
      var base = elS.getAttribute('data-base');
      var tag = (window.StarfieldHatch && window.StarfieldHatch.formatTrait)
        ? window.StarfieldHatch.formatTrait(item) : '';
      elS.textContent = tag ? (base + ' · ' + tag) : base;
    })();
    tierBadgeEl.textContent = t.cn + ' · ' + (item.tier ? item.tier.toUpperCase() : 'CELESTIAL');
    tierBadgeEl.style.borderColor = t.border || t.color;
    tierBadgeEl.style.color = t.color;
    tierBadgeEl.style.background = t.badgeBg || 'rgba(255, 255, 255, 0.06)';

    var list = (window.StarfieldHatch.list) ? window.StarfieldHatch.list() : [];
    var serial = String(list.length || 1).padStart(3, '0');
    serialEl.textContent = 'NO. ' + serial + ' · CELESTIAL';

    planetRenderer.setItem(item);
    updateEscortBtn(window.StarfieldHatch.isEscorted(item.id));

    var accelBtn = card.querySelector('#sf-btn-accelerate');
    if (accelBtn) {
      var stardust = (window.StarfieldInFlightExtraction && window.StarfieldInFlightExtraction.securedCredits) || 0;
      var stage = window.SFBuildup ? window.SFBuildup.stage(item) : 0;
      if (stage >= 4) {
        accelBtn.textContent = '奇观已完工';
        accelBtn.disabled = true;
        accelBtn.style.opacity = '0.45';
      } else {
        accelBtn.textContent = '加速建造 · ' + (stardust >= 180 ? '180星尘' : '1星核');
        accelBtn.disabled = false;
        accelBtn.style.opacity = '1';
      }
    }

    var nextBtn = card.querySelector('#sf-btn-next-core');
    if (nextBtn) {
      var coresLeft = window.StarfieldHatch.getUnopenedCores();
      if (coresLeft > 0) {
        nextBtn.textContent = '开启下一颗 · ' + coresLeft;
        nextBtn.disabled = false;
        nextBtn.style.opacity = '1';
        nextBtn.style.cursor = 'pointer';
      } else {
        nextBtn.textContent = '星核已用尽';
        nextBtn.disabled = true;
        nextBtn.style.opacity = '0.45';
        nextBtn.style.cursor = 'not-allowed';
      }
    }

    root.classList.add('on');
    particleSystem.render();
    planetRenderer.render();
    if (window.__sfStartHatchAnim) window.__sfStartHatchAnim();

    if (isNewHatch) {
      /* 校准 → 光栅 → 分层显影。全程无爆炸、无全屏闪白。 */
      card.classList.remove('revealed', 'flipped', 'sf-in');
      card.style.opacity = '0';
      card.style.display = 'flex';

      igniterBox.classList.remove('sf-collapse');
      igniterBox.style.display = 'flex';
      igniterBox.style.opacity = '1';
      igniterBox.style.transform = 'translate(-50%, -50%) scale(1)';
      igniterBox.style.pointerEvents = 'auto';

      var idxEl = igniterBox.querySelector('#sf-flat-idx');
      if (idxEl) {
        var left = 0;
        try { left = window.StarfieldHatch.getUnopenedCores(); } catch (e) { left = 0; }
        idxEl.textContent = String(Math.max(1, left)).padStart(2, '0');
      }

      particleSystem.startSingularity();
      playDrone();

      var triggered = false;
      var triggerIgnition = function () {
        if (triggered) return;
        triggered = true;
        igniterBox.style.pointerEvents = 'none';
        igniterBox.classList.add('sf-collapse');

        setTimeout(function () {
          igniterBox.style.display = 'none';
          /* 中心闪白 + 光柱 */
          root.classList.remove('sf-flash', 'sf-glow');
          void root.offsetWidth;
          root.classList.add('sf-flash', 'sf-glow');
          /* 光环扩散 */
          shockwave.classList.remove('boom');
          void shockwave.offsetWidth;
          shockwave.classList.add('boom');
          particleSystem.explode(item.tier);
          playSupernovaChime(item.tier);
          setTimeout(function () {
            root.classList.remove('sf-flash', 'sf-glow');
          }, 1700);
        }, 380);

        setTimeout(function () {
          card.classList.remove('sf-in', 'sf-pop');
          void card.offsetWidth;
          card.style.opacity = '1';
          card.classList.add('revealed', 'sf-pop');
          card.classList.add('sf-in');
        }, 520);
      };

      igniterBox.onclick = triggerIgnition;
      setTimeout(function () {
        if (!triggered && root.classList.contains('on')) triggerIgnition();
      }, 1400);
    } else {
      // Direct Inspection
      igniterBox.style.display = 'none';
      card.style.display = 'flex';
      card.classList.remove('flipped', 'sf-in');
      card.style.opacity = '1';
      void card.offsetWidth;
      card.classList.add('revealed', 'sf-in');
    }
  }

  function hide(){
    if (window.SFAmbience) window.SFAmbience.stop();
    if (root) {
      root.classList.remove('on');
      if (card) card.classList.remove('sf-in', 'revealed', 'flipped');
    }
    if (document.body) {
      var stillOpen = !!(window.Starfield && typeof window.Starfield.isModalOpen === 'function' && window.Starfield.isModalOpen());
      if (!stillOpen) {
        document.body.classList.remove('sf-modal-open');
        document.body.classList.remove('modal-open');
      }
    }
  }
  function show(){ var it=window.StarfieldHatch.roll(15); openFor(it, false); return it; }

  var api={show:show, openFor:openFor, hide:hide};
  window.StarfieldHatch=Object.assign(window.StarfieldHatch||{},api);
})();
