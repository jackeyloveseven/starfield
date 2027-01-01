
/* =========================================================================
 * 危险与损伤 · HAZARD & INTEGRITY  (v2)
 * -------------------------------------------------------------------------
 * 碎片带是一段你真正穿过去的岩屑场：带里留一条缺口（左 / 中 / 右）。
 * 撞进密区 → 船体完整度掉、镜头抖、红色冲击；穿缺口 → 安全。
 * 曲率 ≥5.0c 穿密区多吃两下（快 = 险）。完整度 <25% 曲率锁 1.0c。
 * 6 秒无伤自动维修。所有提示都收进左上仪表列，不再压住通信用字。
 * ========================================================================= */
(function () {
  'use strict';
  if (window.SFHazard) return;

  var S = window.Starfield;
  var P = window.SFProbe;
  if (!S || !P) return;

  var ZONE_W = 1900;
  var GAP_HALF = 400;
  var SLAB_BACK = 2600;
  var SLAB_FRONT = 500;
  var HIT_DMG = 5;
  var BASE_HITS = 3;
  var FAST_EXTRA = 2;
  var REPAIR_DELAY = 6000;
  var REPAIR_RATE = 1.6;

  var st = {
    hull: 100,
    zones: [],
    nextZ: 0,
    lastHit: -1e9,
    lastTick: performance.now(),
    hudAt: 0,
    // 恒星耀斑：充能 3.2s → 冲击 0.7s；曲率 ≥5.0c 可以甩掉
    flare: { phase: 'idle', t: 0, next: 26 + Math.random() * 18 },
    // 黑洞潮汐：越靠近视界掉血越快
    tidal: 0,
    tidalDist: Infinity,
    tidalLock: 0
  };

  var style = document.createElement('style');
  style.id = 'sf-hazard-style';
  style.textContent = [
    '#sf-hull{display:flex;align-items:center;gap:9px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:calc(9px * var(--unit));letter-spacing:.14em;opacity:.72;margin-top:6px;transition:opacity .3s ease,color .3s ease;color:var(--ink)}',
    '#sf-hull .k{color:rgba(230,237,242,.62)}',
    '#sf-hull .t{position:relative;width:96px;height:3px;background:rgba(230,237,242,.2);overflow:hidden}',
    '#sf-hull .t i{position:absolute;left:0;top:0;bottom:0;width:100%;transform-origin:left;background:linear-gradient(90deg,#8fd8c0,#d8e8ee);transition:transform .18s linear,background .4s ease}',
    '#sf-hull .v{min-width:20px;text-align:right;font-variant-numeric:tabular-nums;opacity:.85}',
    '#sf-hull.warn{opacity:1;color:#fca5a5}',
    '#sf-hull.warn .t i{background:linear-gradient(90deg,#f87171,#fca5a5)}',
    '#sf-hull.repair .k{color:rgba(143,216,192,.9)}',

    '#sf-hazard-note{display:flex;align-items:center;gap:9px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:calc(9px * var(--unit));letter-spacing:.12em;color:rgba(244,208,111,.95);opacity:0;height:0;overflow:hidden;transition:opacity .3s ease;text-shadow:0 0 12px rgba(0,0,0,.9)}',
    '#sf-hazard-note.show{opacity:1;height:auto;margin-top:5px}',
    '#sf-hazard-note .chev{opacity:.7;font-size:8px}',
    '#sf-hazard-note .lanes{display:flex;gap:4px;align-items:center}',
    '#sf-hazard-note .lanes i{width:14px;height:3px;background:rgba(230,237,242,.22);display:block;transition:background .25s}',
    '#sf-hazard-note .lanes i.safe{background:#f4d06f;box-shadow:0 0 7px rgba(244,208,111,.75)}',
    '#sf-hazard-note.danger{color:#fca5a5}',
    '@media (max-width:600px){#sf-hull{font-size:8px}#sf-hull .t{width:64px}#sf-hazard-note{font-size:8px;letter-spacing:.08em}}',

    '#sf-damage{position:fixed;inset:0;z-index:817;pointer-events:none;opacity:0;transition:opacity .55s ease;background:radial-gradient(120% 85% at 50% 50%,rgba(244,63,94,0) 42%,rgba(190,30,60,.55) 100%)}',
    '#sf-damage.flare{background:radial-gradient(120% 85% at 50% 34%,rgba(255,226,150,.9) 0%,rgba(255,190,90,.35) 46%,rgba(255,160,60,0) 78%);transition:opacity .35s ease}',
    '#sf-hazard-note.noLanes .lanes{display:none}'
  ].join('');
  (document.head || document.documentElement).appendChild(style);

  var hullEl = document.createElement('div');
  hullEl.id = 'sf-hull';
  hullEl.innerHTML = '<span class="k">INTEGRITY</span><span class="t"><i></i></span><span class="v">100</span>';
  var statsEl = document.getElementById('flight-stats');
  var host = (statsEl && statsEl.parentNode) ? statsEl.parentNode : document.body;
  if (statsEl) host.insertBefore(hullEl, statsEl.nextSibling); else host.appendChild(hullEl);

  var note = document.createElement('div');
  note.id = 'sf-hazard-note';
  note.innerHTML = '<span class="chev">◤</span><span class="txt">碎片带</span><span class="lanes"><i></i><i></i><i></i></span>';
  host.appendChild(note);

  var hullFill = hullEl.querySelector('.t i');
  var hullVal = hullEl.querySelector('.v');
  var hullKey = hullEl.querySelector('.k');
  var noteTxt = note.querySelector('.txt');
  var laneEls = note.querySelectorAll('.lanes i');

  var flash = document.createElement('div');
  flash.id = 'sf-damage';
  document.body.appendChild(flash);

  function running() {
    try { var s = S.getState(); return !!s.started && !s.paused; } catch (e) { return false; }
  }
  function gear() { try { return S.getState().warpGear || 0; } catch (e) { return 0; } }
  function corridorX(z) { try { return S.corridorPoint(z)[0]; } catch (e) { return 0; } }
  function corridorY(z) { try { return S.corridorPoint(z)[1]; } catch (e) { return 0; } }

  function spawn(forceOff, ahead) {
    var p = P.lead();
    var z = p.z + (typeof ahead === 'number' ? ahead : (5600 + Math.random() * 2600));
    var off = (typeof forceOff === 'number') ? forceOff : ([-1, 0, 1][Math.floor(Math.random() * 3)]) * 640;
    st.zones.push({ z: z, off: off, hit: false, seed: Math.random() * 100 });
    st.nextZ = z + 7000 + Math.random() * 4000;
    return st.zones[st.zones.length - 1];
  }

  function applyDamage(hits, reason, gold) {
    var shieldMul = (window.StarfieldShipUpgrades && typeof window.StarfieldShipUpgrades.getShieldReduction === 'function')
      ? window.StarfieldShipUpgrades.getShieldReduction()
      : 1.0;
    var hitCount = Number(hits);
    if (!isFinite(hitCount) || hitCount <= 0) hitCount = 1;
    var dmg = Math.round(hitCount * HIT_DMG * shieldMul * 10) / 10;
    st.hull = Math.max(0, Math.min(100, st.hull - dmg));
    st.lastHit = performance.now();
    flash.classList.toggle('flare', !!gold);
    flash.style.opacity = '1';
    setTimeout(function () { flash.style.opacity = '0'; }, gold ? 260 : 110);
    var wd = S.getWarpDrive && S.getWarpDrive();
    if (wd) wd.shake = Math.min(7, (wd.shake || 0) + (gold ? 3.6 : 2.6));
    if (typeof window.toast === 'function') {
      window.toast((reason || '碎片撞击') + ' · 船体完整度 -' + dmg + '%', 2);
    }
  }

  function update() {
    var now = performance.now();
    var dt = Math.min(0.12, Math.max(0.001, (now - st.lastTick) / 1000));
    st.lastTick = now;
    if (!running()) return;

    var p = P.lead();
    if (!st.nextZ) st.nextZ = p.z + 5600;
    if (p.z > st.nextZ) spawn();

    for (var i = st.zones.length - 1; i >= 0; i--) {
      var z = st.zones[i];
      if (!z.hit && p.z >= z.z) {
        z.hit = true;
        var dx = p.x - corridorX(z.z) - z.off;
        var inDense = Math.abs(dx) < ZONE_W && Math.abs(dx) > (GAP_HALF - 40);
        if (inDense) {
          applyDamage(BASE_HITS + (gear() >= 1 ? FAST_EXTRA : 0));
          if (window.StarfieldSkillLoop && typeof window.StarfieldSkillLoop.breakStreak === 'function') {
            window.StarfieldSkillLoop.breakStreak('碎片撞击');
          }
        } else {
          var _slEvade = window.StarfieldSkillLoop;
          if (_slEvade && typeof _slEvade.isActivelyPiloting === 'function' && _slEvade.isActivelyPiloting(4500)) {
            _slEvade.activeEvades = (_slEvade.activeEvades || 0) + 1;
            var _evRes = _slEvade.recordSkillAction('hazard_evade', 180, '完美穿缝');
            if (typeof window.toast === 'function') {
              window.toast('✦ 完美穿缝规避 · EVADE ×' + _evRes.mult.toFixed(2) + ' · 心流 ×' + _evRes.streak + ' (' + _evRes.coreProgress + '/4 星核) ✦', 2.4);
            }
          } else {
            if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.addSecuredCredits === 'function') {
              window.StarfieldInFlightExtraction.addSecuredCredits(110, true);
            }
            if (typeof window.toast === 'function') window.toast('✦ 穿过碎片带缺口 · +110 星尘（主动转向可触发连击）✦', 2.0);
          }
        }
      }
      if (p.z - z.z > SLAB_BACK + 1200) st.zones.splice(i, 1);
    }

    // —— 恒星耀斑：充能 → 爆发；曲率 ≥5.0c 可甩掉 ——
    var f = st.flare;
    var zoneBusy = false;
    for (var zi = 0; zi < st.zones.length; zi++) {
      var zz2 = st.zones[zi];
      if (!zz2.hit && Math.abs(zz2.z - p.z) < 1600) { zoneBusy = true; break; }
    }
    if (f.phase === 'idle') {
      f.next -= dt;
      if (f.next <= 0 && !zoneBusy) { f.phase = 'charge'; f.t = 3.2; }
    } else if (f.phase === 'charge') {
      f.t -= dt;
      if (f.t <= 0) {
        f.phase = 'burst';
        f.t = 0.7;
        if (gear() >= 1) {
          if (window.StarfieldSkillLoop && typeof window.StarfieldSkillLoop.recordSkillAction === 'function') {
            var _flRes = window.StarfieldSkillLoop.recordSkillAction('flare_dodge', 220, '曲率甩开耀斑');
            if (typeof window.toast === 'function') {
              window.toast('✦ 曲率甩开耀斑冲击 · 心流 ×' + _flRes.streak + ' (' + _flRes.coreProgress + '/4 星核) ✦', 2.4);
            }
          } else {
            if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.addSecuredCredits === 'function') {
              window.StarfieldInFlightExtraction.addSecuredCredits(220);
            }
            if (typeof window.toast === 'function') window.toast('✦ 曲率甩开耀斑冲击 · 船体无损 · +220 星尘 ✦', 2.4);
          }
        } else {
          applyDamage(4, '恒星耀斑直击', true);
          if (window.StarfieldSkillLoop && typeof window.StarfieldSkillLoop.breakStreak === 'function') {
            window.StarfieldSkillLoop.breakStreak('恒星耀斑直击');
          }
        }
      }
    } else {
      f.t -= dt;
      if (f.t <= 0) { f.phase = 'idle'; f.next = 44 + Math.random() * 26; }
    }

    // —— 黑洞潮汐：靠近视界持续剪切 ——
    var holeD = Infinity;
    try {
      if (typeof S.holeDir === 'function') {
        var hd = S.holeDir();
        if (hd && isFinite(hd.dist)) holeD = hd.dist;
      }
    } catch (e) {}
    if (now > st.tidalLock) {
      st.tidalDist = holeD;
      st.tidal = holeD < 3400 ? Math.max(0, Math.min(1, 1 - holeD / 3400)) : 0;
    }
    if (st.tidal > 0) {
      st.hull = Math.max(0, st.hull - dt * 3.2 * st.tidal);
      st.lastHit = now;
    }

    if (now - st.lastHit > REPAIR_DELAY && st.hull < 100) {
      st.hull = Math.min(100, st.hull + dt * REPAIR_RATE);
    }

    if (st.hull < 25) {
      var wd = S.getWarpDrive && S.getWarpDrive();
      if (wd && wd.gearIndex > 0) {
        try { wd.gearIndex = 0; if (wd.updateUI) wd.updateUI(); } catch (e) {}
      }
    }
  }

  function drawHud() {
    var now = performance.now();
    if (now - st.hudAt < 110) return;
    st.hudAt = now;

    var hullScale = 'scaleX(' + (st.hull / 100).toFixed(3) + ')';
    if (st.lastHullScale !== hullScale) { st.lastHullScale = hullScale; hullFill.style.transform = hullScale; }
    var hullInt = String(Math.round(st.hull));
    if (st.lastHullInt !== hullInt) { st.lastHullInt = hullInt; hullVal.textContent = hullInt; }
    var repairing = (now - st.lastHit > REPAIR_DELAY) && st.hull < 100;
    var isWarn = st.hull < 40, isRep = repairing && st.hull >= 40;
    if (st.lastWarn !== isWarn) { st.lastWarn = isWarn; hullEl.classList.toggle('warn', isWarn); }
    if (st.lastRep !== isRep) { st.lastRep = isRep; hullEl.classList.toggle('repair', isRep); }
    var nextKey = st.tidal > 0 ? 'TIDAL SHEAR'
      : (st.hull < 25 ? 'POWER LOSS' : (repairing ? 'REPAIRING' : 'INTEGRITY'));
    if (st.lastKey !== nextKey) { st.lastKey = nextKey; hullKey.textContent = nextKey; }

    var p = P.lead();
    var near = null;
    for (var i = 0; i < st.zones.length; i++) {
      var z = st.zones[i];
      if (z.hit) continue;
      var d = z.z - p.z;
      if (d > 0 && d < 7000 && (!near || d < near.z - p.z)) near = z;
    }
    var flare = st.flare;
    if (near) {
      var gapIdx = near.off < -220 ? 0 : (near.off > 220 ? 2 : 1);
      note.classList.remove('noLanes');
      for (var k = 0; k < laneEls.length; k++) laneEls[k].classList.toggle('safe', k === gapIdx);
      var dist = near.z - p.z;
      noteTxt.textContent = '碎片带 ' + (dist >= 1000 ? (dist / 1000).toFixed(1) + 'K' : Math.round(dist)) + ' · 缺口 ' + ['左', '中', '右'][gapIdx];
      note.classList.add('show');
      note.classList.toggle('danger', dist < 1400);
    } else if (flare.phase === 'charge') {
      note.classList.add('show', 'noLanes');
      note.classList.toggle('danger', flare.t < 1.2);
      noteTxt.textContent = '恒星耀斑 ' + flare.t.toFixed(1) + 's · 提升曲率脱离';
    } else if (st.tidal > 0) {
      note.classList.add('show', 'noLanes');
      note.classList.toggle('danger', st.tidal > 0.55);
      noteTxt.textContent = '黑洞潮汐剪切 · ' + Math.round(st.tidalDist) + ' 单位';
    } else {
      note.classList.remove('show');
    }
  }

  function draw(ctx) {
    var live = running();
    if (st.lastLive !== live) {
      st.lastLive = live;
      hullEl.style.display = live ? '' : 'none';
      note.style.display = live ? '' : 'none';
    }
    if (!live) return;
    update();
    drawHud();

    var p = P.lead();
    var now = performance.now();
    var Wv = window.innerWidth || 1200;
    var Hv = window.innerHeight || 800;
    var tsec = now * 0.001;

    // —— 恒星耀斑：充能时上方聚起一圈金色光环，爆发时横扫全屏 ——
    var fl = st.flare;
    if (fl.phase === 'charge') {
      var cp = 1 - fl.t / 3.2;
      var rr = 70 + cp * 90;
      ctx.save();
      ctx.globalAlpha = 0.18 + cp * 0.5;
      ctx.strokeStyle = 'rgba(255,214,140,.95)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(Wv / 2, Hv * 0.34, rr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.08 + cp * 0.14;
      ctx.fillStyle = 'rgba(255,214,140,.9)';
      ctx.beginPath();
      ctx.arc(Wv / 2, Hv * 0.34, rr * 0.86, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (fl.phase === 'burst') {
      var bp = 1 - fl.t / 0.7;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 0.85 * (1 - bp));
      ctx.strokeStyle = 'rgba(255,236,190,.95)';
      ctx.lineWidth = 2 + 6 * (1 - bp);
      ctx.beginPath();
      ctx.arc(Wv / 2, Hv * 0.42, 60 + bp * Math.max(Wv, Hv) * 1.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (var i = 0; i < st.zones.length; i++) {
      var z = st.zones[i];
      var dz = z.z - p.z;
      if (dz > 1300 || dz < -700) continue;

      var sp = S.project([p.x, p.y, p.z]);
      var spR = S.project([p.x + 500, p.y, p.z]);
      if (!sp || !spR) continue;
      var scale = (spR[0] - sp[0]) / 500;
      if (!isFinite(scale) || Math.abs(scale) < 1e-4) continue;
      var gapX = sp[0] + z.off * scale;
      var halfPx = Math.max(70, Math.min(230, Math.abs(GAP_HALF * scale)));
      var xl = gapX - halfPx;
      var xr = gapX + halfPx;

      var near = Math.max(0, Math.min(1, 1 - Math.abs(dz) / 1300));
      var alpha = 0.22 + 0.72 * near;
      var uiScale = Math.min(1, Wv / 1100);

      ctx.save();

      // —— 安全缝：金色微光 + 两条导轨 ——
      var gg = ctx.createLinearGradient(0, Hv * 0.08, 0, Hv * 0.95);
      gg.addColorStop(0, 'rgba(244,208,111,0)');
      gg.addColorStop(0.5, 'rgba(244,208,111,' + (0.06 * alpha).toFixed(3) + ')');
      gg.addColorStop(1, 'rgba(244,208,111,0)');
      ctx.fillStyle = gg;
      ctx.fillRect(xl, Hv * 0.08, xr - xl, Hv * 0.87);

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = 'rgba(244,208,111,.85)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([9, 9]);
      ctx.lineDashOffset = -tsec * 26;
      ctx.beginPath();
      ctx.moveTo(xl, Hv * 0.06); ctx.lineTo(xl, Hv * 0.95);
      ctx.moveTo(xr, Hv * 0.06); ctx.lineTo(xr, Hv * 0.95);
      ctx.stroke();
      ctx.setLineDash([]);

      // —— 纸屑风暴：缝隙之外整屏都是迎面而来的碎片 ——
      var speed = 340 + gear() * 280;
      var bandPad = 26;
      for (var n = 0; n < 150; n++) {
        var f1 = ((n * 73) % 97) / 97;
        var f2 = ((n * 41) % 89) / 89;
        var f3 = ((n * 29) % 83) / 83;
        var sx = f1 * Wv;
        if (sx > xl - bandPad && sx < xr + bandPad) continue;   // 缝里保持干净
        var sy = ((tsec * (speed * (0.55 + f3)) + f2 * (Hv + 340)) % (Hv + 340)) - 170;
        var s = (2.2 + f3 * 8.6) * uiScale;
        ctx.globalAlpha = (0.14 + 0.5 * f2) * (0.4 + near * 0.8);
        ctx.fillStyle = 'rgba(232,240,248,.95)';
        ctx.beginPath();
        ctx.moveTo(sx, sy - s * 1.5);
        ctx.lineTo(sx - s * 0.7, sy + s * 0.7);
        ctx.lineTo(sx + s * 0.7, sy + s * 0.7);
        ctx.closePath();
        ctx.fill();
      }
      // 几片更近的"大纸屑"，给纵深
      for (var m = 0; m < 10; m++) {
        var q1 = ((m * 53) % 71) / 71;
        var q2 = ((m * 31) % 67) / 67;
        var bx = q1 * Wv;
        if (bx > xl - 40 && bx < xr + 40) continue;
        var by = ((tsec * (speed * 1.8) + q2 * (Hv + 500)) % (Hv + 500)) - 250;
        var bs = (12 + q2 * 10) * uiScale;
        ctx.globalAlpha = 0.10 + 0.16 * near;
        ctx.fillStyle = '#dfeaf4';
        ctx.beginPath();
        ctx.moveTo(bx, by - bs);
        ctx.lineTo(bx - bs * 0.62, by + bs * 0.55);
        ctx.lineTo(bx + bs * 0.62, by + bs * 0.55);
        ctx.closePath();
        ctx.fill();
      }

      // —— 缺口在屏幕外时，边缘给一个指向 ——
      if (gapX < 8 || gapX > Wv - 8) {
        var edgeX = gapX < 8 ? 26 : Wv - 26;
        var dirX = gapX < 8 ? -1 : 1;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(244,208,111,.9)';
        ctx.beginPath();
        ctx.moveTo(edgeX + dirX * 10, Hv * 0.5);
        ctx.lineTo(edgeX - dirX * 4, Hv * 0.5 - 9);
        ctx.lineTo(edgeX - dirX * 4, Hv * 0.5 + 9);
        ctx.closePath();
        ctx.fill();
      }

      // —— 缺口箭头 ——
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(244,208,111,.95)';
      var ay = Hv * 0.5;
      var aw = 9 + near * 4;
      ctx.beginPath();
      ctx.moveTo(gapX, ay - aw * 1.4);
      ctx.lineTo(gapX - aw, ay + aw * 0.4);
      ctx.lineTo(gapX + aw, ay + aw * 0.4);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }

    // —— Build 226/229 P2: 引力弹弓甜点区导引弧（柔和双层发光弧 + 太空胶囊标签） ——
    var _sl = window.StarfieldSkillLoop;
    var _bCls = document.body && document.body.classList;
    if (_sl && _sl.sweetSpot && _sl.sweetSpot.mass && S.project && !(_bCls && (_bCls.contains('sf-modal-open') || _bCls.contains('modal-open') || _bCls.contains('sf-surface-active') || _bCls.contains('sf-debrief-open') || _bCls.contains('sf-tray-open') || _bCls.contains('cinema-mode')))) {
      var _ss = _sl.sweetSpot;
      var _sp = S.project(_ss.mass.x, _ss.mass.y, _ss.mass.z);
      if (_sp && _sp[2] > 0 && _sp[0] > -120 && _sp[0] < Wv + 120 && _sp[1] > -120 && _sp[1] < Hv + 120) {
        var _arcR = Math.max(44, Math.min(180, (_ss.mass.r || 2200) * _sp[2] * 1.18));
        var _pulse = 0.55 + 0.35 * Math.sin(tsec * 5.2);
        var _a0 = -Math.PI * 0.68 + tsec * 0.35, _a1 = Math.PI * 0.12 + tsec * 0.35;
        var _op = 0.35 + _ss.pct * 0.45 * _pulse;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(244,208,111,' + (_op * 0.25).toFixed(2) + ')';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.arc(_sp[0], _sp[1], _arcR, _a0, _a1);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,236,176,' + _op.toFixed(2) + ')';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(_sp[0], _sp[1], _arcR, _a0, _a1);
        ctx.stroke();
        ctx.restore();
        if (window.__sfDrawTagPill) {
          window.__sfDrawTagPill(ctx, _sp[0], _sp[1] - _arcR - 14, '✦ 弹弓甜点 · 转向提速 ×2.5', {
            dot: '#f4d06f',
            border: 'rgba(244, 208, 111, 0.46)',
            fg: 'rgba(255, 240, 192, 0.96)'
          });
        }
      }
    }
  }

  function deflectNearest() {
    if (!running()) return false;
    var p = P.lead();
    var target = null, bestD = Infinity;
    for (var i = 0; i < st.zones.length; i++) {
      var z = st.zones[i];
      if (z.hit) continue;
      var d = z.z - p.z;
      if (d > 0 && d < 2800 && d < bestD) { bestD = d; target = z; }
    }
    if (!target) return false;
    target.hit = true;
    target.deflected = true;
    if (window.StarfieldCinematicFX) window.StarfieldCinematicFX.triggerBurst(0.85, '124,232,255');
    if (window.StarfieldHitStop) window.StarfieldHitStop.trigger(36, 0.10);
    if (window.StarfieldSkillLoop && typeof window.StarfieldSkillLoop.recordSkillAction === 'function') {
      window.StarfieldSkillLoop.pulseDeflects = (window.StarfieldSkillLoop.pulseDeflects || 0) + 1;
      var res = window.StarfieldSkillLoop.recordSkillAction('pulse_deflect', 240, '声呐偏折');
      if (typeof window.toast === 'function') {
        window.toast('✦ 声呐脉冲偏折碎片带 · PULSE DEFLECT · 心流 ×' + res.streak + ' (' + res.coreProgress + '/4 星核) ✦', 2.6);
      }
    }
    return true;
  }

  window.SFHazard = {
    draw: draw,
    update: update,
    deflectNearest: deflectNearest,
    state: function () {
      return {
        hull: Math.round(st.hull),
        zones: st.zones.length,
        next: st.nextZ ? Math.round(st.nextZ - P.lead().z) : null,
        warning: note.classList.contains('show'),
        warnText: noteTxt.textContent
      };
    },
    spawn: function (off, ahead) { return spawn(off, ahead); },
    damage: function (hits, reason) { applyDamage(hits || 1, reason); },
    flareState: function () { return { phase: st.flare.phase, t: Math.round(st.flare.t * 10) / 10 }; },
    fireFlare: function (charge) { st.flare.phase = 'charge'; st.flare.t = typeof charge === 'number' ? charge : 3.2; },
    tidal: function () { return { strength: Math.round(st.tidal * 100) / 100, dist: Math.round(st.tidalDist) }; },
    forceTidal: function (strength, dist) {
      st.tidal = strength; st.tidalDist = dist || 2400;
      st.tidalLock = performance.now() + 3000;
      st.lastHit = performance.now();
    },
    reset: function () {
      st.hull = 100;
      st.zones.length = 0;
      st.nextZ = P.lead().z + 5600;
      st.lastHit = performance.now();
      st.flare.phase = 'idle'; st.flare.t = 0; st.flare.next = 30;
      st.tidal = 0; st.tidalDist = Infinity; st.tidalLock = 0;
    }
  };

  // ============================================================================
  // Build 226 P2: Active Skill Gameplay Loop (Slingshot / Evade / Deflect -> Core)
  // ============================================================================
  window.StarfieldSkillLoop = (function () {
    var state = {
      lastManualTs: 0,
      streak: 0,
      bestStreak: 0,
      coreProgress: 0,
      coresAwarded: 0,
      perfectSlingshots: 0,
      activeEvades: 0,
      pulseDeflects: 0,
      sweetSpot: null
    };
    function noteManualInput() {
      state.lastManualTs = performance.now();
    }
    function isActivelyPiloting(windowMs) {
      var w = typeof windowMs === 'number' ? windowMs : 3000;
      return state.lastManualTs > 0 && (performance.now() - state.lastManualTs) <= w;
    }
    function getMultiplier() {
      return 1.0 + Math.min(2.0, state.streak * 0.25);
    }
    function recordSkillAction(kind, baseDust, label) {
      state.streak += 1;
      if (state.streak > state.bestStreak) state.bestStreak = state.streak;
      state.coreProgress += 1;
      var mult = getMultiplier();
      var dust = Math.max(0, Math.round((baseDust || 120) * mult));
      if (window.StarfieldInFlightExtraction && typeof window.StarfieldInFlightExtraction.addSecuredCredits === 'function') {
        window.StarfieldInFlightExtraction.addSecuredCredits(dust, false);
      }
      if (window.StarfieldExpedition && typeof window.StarfieldExpedition.recordAction === 'function') {
        window.StarfieldExpedition.recordAction(kind || 'skill_flow', { label: label || '', stardust: dust, streak: state.streak });
      }
      var awardedCore = false;
      if (state.coreProgress >= 4) {
        state.coreProgress = 0;
        state.coresAwarded += 1;
        awardedCore = true;
        if (window.StarfieldHatch && typeof window.StarfieldHatch.addCores === 'function') {
          window.StarfieldHatch.addCores(1);
        }
        if (window.StarfieldCinematicFX) window.StarfieldCinematicFX.triggerBurst(0.95, '244,208,111');
        if (window.StarfieldFlightAudio && window.StarfieldFlightAudio.playGateChime) window.StarfieldFlightAudio.playGateChime(3);
        if (typeof window.toast === 'function') {
          window.toast('✦ 心流连击 ×' + state.streak + ' · 凝聚额外星核 ×1 ✦', 3.2);
        }
      }
      return { streak: state.streak, mult: mult, coreProgress: state.coreProgress, awardedCore: awardedCore, dust: dust };
    }
    function breakStreak() {
      if (state.streak > 0) {
        state.streak = 0;
        state.coreProgress = 0;
      }
    }
    if (typeof window !== 'undefined') {
      var _down = false;
      window.addEventListener('pointerdown', function () { _down = true; noteManualInput(); }, { passive: true });
      window.addEventListener('pointermove', function () { if (_down) noteManualInput(); }, { passive: true });
      window.addEventListener('pointerup', function () { _down = false; }, { passive: true });
      window.addEventListener('keydown', function (ev) {
        var k = ev.key;
        if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown' ||
            k === 'a' || k === 'd' || k === 'w' || k === 's' || k === ' ' || k === 'f' || k === 'F' || k === 'g' || k === 'G') {
          noteManualInput();
        }
      }, { passive: true });
    }
    return {
      get sweetSpot() { return state.sweetSpot; },
      setSweetSpot: function (s) { state.sweetSpot = s; },
      get perfectSlingshots() { return state.perfectSlingshots; },
      set perfectSlingshots(v) { state.perfectSlingshots = v; },
      get activeEvades() { return state.activeEvades; },
      set activeEvades(v) { state.activeEvades = v; },
      get pulseDeflects() { return state.pulseDeflects; },
      set pulseDeflects(v) { state.pulseDeflects = v; },
      noteManualInput: noteManualInput,
      isActivelyPiloting: isActivelyPiloting,
      getMultiplier: getMultiplier,
      recordSkillAction: recordSkillAction,
      breakStreak: breakStreak,
      getState: function () {
        return {
          streak: state.streak,
          bestStreak: state.bestStreak,
          coreProgress: state.coreProgress,
          coresAwarded: state.coresAwarded,
          perfectSlingshots: state.perfectSlingshots,
          activeEvades: state.activeEvades,
          pulseDeflects: state.pulseDeflects,
          sweetSpotActive: !!state.sweetSpot
        };
      }
    };
  })();
})();
