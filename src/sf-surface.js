
/* ============================================================
   地表飞行模式（Surface）
   从太空巡航下降到星球低空，贴着地表飞行。
   环境类型与星球形态 manif 绑定：原始生态 / 类地文明 / 发达城市 / 未来科技。
   复用 three.js LivingPlanet 地形与植被系统。
   巡航 frame() 在 currentMode !== 'cruise' 时直接 return，互不干扰。
   ============================================================ */
(function () {
  if (window.SFSurface) return;

  /* manif -> 地表环境。建筑种类、密度与大气配色共同塑造文明与地貌氛围。 */
  var ENVS = {
    earth_egg:          { label: '类地文明',   preset: 'archipelago',  trees: 1500, buildings: 70,  kind: 'tower',   sky: 0x0d1d32, fog: 0x1e354c, sun: 0xffe6c0, rim: 0x6cb8ff, dust: 0xdff2ff, win: 0xffd79a, atmo: 0x5cb4ff },
    cyber_metropolis:   { label: '发达城市',   preset: 'monument',     trees: 90,   buildings: 200, kind: 'tower',   sky: 0x080d18, fog: 0x141e2e, sun: 0xc8e4ff, rim: 0x5c9cff, dust: 0x7be8ff, win: 0x66e6ff, atmo: 0x4ca8ff },
    protoss_crystal:    { label: '未来科技',   preset: 'alien',        trees: 260,  buildings: 60,  kind: 'crystal', sky: 0x150c2b, fog: 0x261640, sun: 0xebd4ff, rim: 0x5eeaff, dust: 0xa2f2ff, win: 0x76f2ff, atmo: 0x7a9cff },
    zerg_biomorphic:    { label: '原始有机',   preset: 'forest',       trees: 1100, buildings: 26,  kind: 'cyst',    sky: 0x190b16, fog: 0x2d1624, sun: 0xffb89e, rim: 0xd0589c, dust: 0xff9ec8, win: 0xff7fa2, atmo: 0xd85c94 },
    dune_arrakis:       { label: '荒漠戈壁',   preset: 'desert_oasis', trees: 70,   buildings: 12,  kind: 'rock',    sky: 0x281c11, fog: 0x422f1c, sun: 0xffca8a, rim: 0x8ea6cc, dust: 0xffe2b4, win: 0xffba6e, atmo: 0xe8a464 },
    shattered_cataclysm:{ label: '灾变废墟',   preset: 'monument',     trees: 60,   buildings: 46,  kind: 'ruin',    sky: 0x181010, fog: 0x2b1d1a, sun: 0xffb28a, rim: 0x8094bc, dust: 0xffc69e, win: 0xff9668, atmo: 0xd87a5c },
    super_storm:        { label: '雷暴云海外', preset: 'abyss',        trees: 40,   buildings: 8,   kind: 'rock',    sky: 0x0a161e, fog: 0x162934, sun: 0xd8f0ff, rim: 0x4eb0de, dust: 0xbce8ff, win: 0x7edaff, atmo: 0x4eb8e4 },
    dark_void:          { label: '幽冥虚空',   preset: 'abyss',        trees: 30,   buildings: 10,  kind: 'crystal', sky: 0x0b0816, fog: 0x18122b, sun: 0xd4c8ff, rim: 0x8064ff, dust: 0xc8b4ff, win: 0xaa86ff, atmo: 0x7862e8 },
    skimming_water:     { label: '水世界浅滩', preset: 'archipelago',  trees: 700,  buildings: 20,  kind: 'tower',   sky: 0x0c1e2e, fog: 0x1a3648, sun: 0xfff0d2, rim: 0x52d8ec, dust: 0xd4f8ff, win: 0xffe4aa, atmo: 0x4ed2e8, ocean: true, land: 0.14 },
    mothership_fleet:   { label: '工业船坞',   preset: 'monument',     trees: 120,  buildings: 120, kind: 'tower',   sky: 0x0a101a, fog: 0x182230, sun: 0xdce8f8, rim: 0x6a9cdc, dust: 0xa2d4ff, win: 0xffba72, atmo: 0x6296d8 }
  };
  var DEFAULT_ENV = { label: '原始生态', preset: 'archipelago', trees: 1600, buildings: 0, kind: 'rock', sky: 0x0e1d2b, fog: 0x1e3242, sun: 0xffe8c8, rim: 0x74b8ff, dust: 0xdcf0ff, win: 0xffe0a8, atmo: 0x64b2f0 };

  var ALT_MIN = 6.5;
  var ALT_MAX = 28.0;
  var ALT_LOW = 12.2;
  var ALT_HIGH = 24.5;
  var ALT_ENTRY = 54.0;
  var DESCENT_DUR = 2.4;
  var ASCENT_DUR = 0.26;

  var oceanMesh = null, oceanBase = null, oceanInvLen = null, dockGroup = null;
  var crystalGroup = null, crystalBase = null, crystalNodes = [], crystalBeams = [];
  var cityLandmark = null, dockBase = null, dockNormal = null;
  var skyMat = null, atmoHaloMat = null, dustMat = null, dustPoints = null;
  var active = false, renderer = null, scene = null, camera = null,
      planet = null, cityGroup = null, raf = 0, t0 = 0,
      container = null, titleEl = null, stageEl = null, altEl = null,
      viewBtnEl = null, exitBtnEl = null, hintEl = null, curEnv = null;
  var autoTh = 0, userTh = 0, userPhi = 1.12,
      targetUserTh = 0, targetUserPhi = 1.12,
      velTh = 0, velPhi = 0, bankRoll = 0,
      curAlt = ALT_ENTRY, targetAlt = ALT_LOW, highOrbit = false,
      baseFov = 62, lastT = 0,
      dragging = false, pinching = false, dragMoved = false,
      dragMoveDist = 0, dragX = 0, dragY = 0, lastMoveTs = 0,
      primaryPointerId = null, pinchStartDist = 0, pinchStartAlt = ALT_LOW,
      lastTapTs = 0, lastTapX = 0, lastTapY = 0,
      ascending = false, ascentStartT = 0, ascentStartAlt = ALT_LOW,
      ascentTimer = 0, hintTimer = 0, lastHudUpdateT = -1, lastAltText = '', lastStageText = '',
      boundCv = null, handlers = null, contextLostHandler = null,
      frameCount = 0, isMobile = false;
  var activePointers = Object.create(null);

  /* 帧循环复用临时向量，避免每帧分配 THREE.Vector3 触发 GC */
  var _vPos = null, _vAhead = null, _vUp = null, _vFwd = null, _vRight = null,
      _vTan = null, _vLookDir = null;
  function ensureScratch() {
    if (!_vPos && typeof THREE !== 'undefined') {
      _vPos = new THREE.Vector3();
      _vAhead = new THREE.Vector3();
      _vUp = new THREE.Vector3();
      _vFwd = new THREE.Vector3();
      _vRight = new THREE.Vector3();
      _vTan = new THREE.Vector3();
      _vLookDir = new THREE.Vector3();
    }
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function detectMobile() {
    return (typeof window !== 'undefined' && (
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')
    ));
  }

  function computeBaseFov(w, h) {
    var aspect = w / Math.max(1, h);
    if (aspect < 1.0) {
      /* 竖屏自适应抬升垂直 FOV 至 ~76°-80°，显著拓宽水平视野并释放地平线天空 */
      return clamp(62 + (1.0 - aspect) * 30.0, 68, 80);
    }
    return aspect > 1.85 ? 56 : 60;
  }

  function triggerHaptic(pattern) {
    try {
      if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      navigator.vibrate(pattern);
    } catch (_) {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(Array.isArray(pattern) ? (pattern[0] || 12) : 12);
        }
      } catch (_2) {}
    }
  }

  function clearActivePointers() {
    for (var k in activePointers) {
      delete activePointers[k];
    }
    primaryPointerId = null;
    dragging = false;
    pinching = false;
  }

  function getActivePointerList() {
    var list = [];
    for (var k in activePointers) {
      list.push(activePointers[k]);
    }
    return list;
  }

  var MAT_TEX_KEYS = [
    'map', 'lightMap', 'bumpMap', 'normalMap', 'specularMap', 'envMap',
    'alphaMap', 'aoMap', 'displacementMap', 'emissiveMap', 'gradientMap',
    'metalnessMap', 'roughnessMap', 'clearcoatMap', 'clearcoatNormalMap',
    'clearcoatRoughnessMap'
  ];

  function markSharedResource(res) {
    if (!res) return;
    res.userData = res.userData || {};
    res.userData.__sfSharedGLB = true;
  }

  function isSharedResource(res) {
    return !!(res && res.userData && (res.userData.__sfSharedGLB || res.userData.shared));
  }

  function disposeMaterial(mat, disposedMats, disposedTexs) {
    if (!mat || isSharedResource(mat) || disposedMats.has(mat)) return;
    disposedMats.add(mat);
    for (var ti = 0; ti < MAT_TEX_KEYS.length; ti++) {
      var tex = mat[MAT_TEX_KEYS[ti]];
      if (tex && typeof tex.dispose === 'function' && !isSharedResource(tex) && !disposedTexs.has(tex)) {
        disposedTexs.add(tex);
        try { tex.dispose(); } catch (_) {}
      }
    }
    if (mat.userData) {
      if (mat.userData.causticShader) mat.userData.causticShader = null;
      if (mat.userData.towerShader) mat.userData.towerShader = null;
    }
    if (typeof mat.dispose === 'function') {
      try { mat.dispose(); } catch (_) {}
    }
  }

  function disposeScene(rootScene) {
    if (!rootScene) return;
    var disposedGeos = new Set();
    var disposedMats = new Set();
    var disposedTexs = new Set();
    rootScene.traverse(function (obj) {
      if (obj.geometry && typeof obj.geometry.dispose === 'function') {
        if (!isSharedResource(obj.geometry) && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          try { obj.geometry.dispose(); } catch (_) {}
        }
      }
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          for (var mi = 0; mi < obj.material.length; mi++) {
            disposeMaterial(obj.material[mi], disposedMats, disposedTexs);
          }
        } else {
          disposeMaterial(obj.material, disposedMats, disposedTexs);
        }
      }
    });
    while (rootScene.children && rootScene.children.length > 0) {
      rootScene.remove(rootScene.children[0]);
    }
  }

  /* GLB 缓存与空闲期预编译，消除切入地表时的 atob 与 parse 帧骤降 */
  var _glbCache = {};
  function getParsedGLB(key, base64Str, options, callback) {
    if (_glbCache[key]) {
      callback(_glbCache[key].clone(true));
      return;
    }
    if (!THREE || !THREE.GLTFLoader || !base64Str) return;
    try {
      var bin = atob(base64Str);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      new THREE.GLTFLoader().parse(bytes.buffer, '', function (gltf) {
        var obj = gltf.scene || gltf.scenes[0];
        sfFixGLB(obj, options);
        _glbCache[key] = obj;
        callback(obj.clone(true));
      });
    } catch (e) {
      console.warn('[GLBCache] parse failed for ' + key, e);
    }
  }

  function scheduleGLBPrecompile() {
    var queue = [
      { key: 'city', b64: window.__cityGLB, opt: { metal: 0.34, emis: 1.0 } },
      { key: 'monument', b64: window.__monumentGLB, opt: { metal: 0.22, emis: 1.0 } },
      { key: 'crystal', b64: window.__crystalGLB, opt: { metal: 0.2, emis: 1.0 } },
      { key: 'mothership', b64: window.__mothershipGLB, opt: { metal: 0.32, emis: 1.0 } }
    ];
    var runNext = function (deadline) {
      while (queue.length > 0 && (!deadline || deadline.timeRemaining() > 8)) {
        var item = queue.shift();
        if (item.b64 && !_glbCache[item.key]) {
          getParsedGLB(item.key, item.b64, item.opt, function () {});
        }
      }
      if (queue.length > 0) {
        if (window.requestIdleCallback) window.requestIdleCallback(runNext, { timeout: 3000 });
        else setTimeout(runNext, 400);
      }
    };
    if (window.requestIdleCallback) window.requestIdleCallback(runNext, { timeout: 3000 });
    else setTimeout(runNext, 800);
  }
  scheduleGLBPrecompile();

  function sph(th, ph, r, out) {
    out = out || new THREE.Vector3();
    out.set(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
    return out;
  }

  /* glTF 的 baseColor 是线性空间，本地表场景与 ACES 色调映射搭配：
     统一将颜色转回可见值、钳住金属度，并克制自发光强度防止爆白。 */
  function sfFixGLB(root, opt) {
    opt = opt || {};
    var metalCap = opt.metal !== undefined ? opt.metal : 0.38;
    var emis = opt.emis !== undefined ? opt.emis : 1.1;
    root.traverse(function (o) {
      if (o.geometry) markSharedResource(o.geometry);
      if (!o.isMesh || !o.material) return;
      var mats = Array.isArray(o.material) ? o.material : [o.material];
      for (var i = 0; i < mats.length; i++) {
        var m = mats[i];
        markSharedResource(m);
        for (var ti = 0; ti < MAT_TEX_KEYS.length; ti++) {
          if (m[MAT_TEX_KEYS[ti]]) markSharedResource(m[MAT_TEX_KEYS[ti]]);
        }
        /* 一个材质被多个网格共用，这里必须去重：
           convertLinearToSRGB 不是幂等操作，重复 N 次颜色会被推到纯白。 */
        if (m.__sfFixed) continue;
        m.__sfFixed = true;
        if (m.color && m.color.convertLinearToSRGB) m.color.convertLinearToSRGB();
        if (m.metalness !== undefined && m.metalness > metalCap) m.metalness = metalCap;
        if (m.roughness !== undefined && m.roughness < 0.28) m.roughness = 0.28;
        if (m.emissive && m.emissive.getHex() !== 0) m.emissiveIntensity = emis;
        m.needsUpdate = true;
      }
      o.frustumCulled = false;
    });
  }

  function buildCity(env, R, rng, landVertices) {
    var group = new THREE.Group();
    var count = env.buildings | 0;
    if (count <= 0) return group;

    /* 用 InstancedMesh 将同类建筑合批为单次 Draw Call + 单份 Geometry/Material，
       同时优化几何轮廓、沉根锚点与柔和粗糙度，彻底消除惨白方盒过曝与悬空感。 */
    var geo, mat;
    if (env.kind === 'tower') {
      /* 稳重微收分现代科幻摩天楼轮廓，底部沉入地形 0.14 防止斜坡悬空 */
      geo = new THREE.CylinderGeometry(0.46, 0.56, 1.0, 4, 1);
      geo.rotateY(Math.PI * 0.25);
      geo.translate(0, 0.36, 0);
      mat = new THREE.MeshStandardMaterial({
        color: 0xc8d4e2,
        roughness: 0.76,
        metalness: 0.20,
        emissive: new THREE.Color(env.fog || 0x182636).multiplyScalar(0.14),
        flatShading: true
      });
      /* 轻量 GLSL ES 1.00 注入：垂直色温梯度 + 接地 AO + 细密断续微光窗阵与纤细顶冠灯带（无屏幕导数依赖，雾效前生效） */
      (function (towerMat, winHex) {
        var winCol = new THREE.Color(winHex || 0xffd79a);
        towerMat.onBeforeCompile = function (shader) {
          shader.uniforms.uWinCol = { value: winCol };
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vTowerPos;\nvarying vec3 vTowerNorm;\nvarying float vTowerSeed;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTowerPos = position;\nvTowerNorm = abs(normal);\n#ifdef USE_INSTANCING\nvTowerSeed = fract(sin(dot(instanceMatrix[3].xyz, vec3(12.9898, 78.233, 37.719))) * 43758.5453);\n#else\nvTowerSeed = 0.37;\n#endif');
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform vec3 uWinCol;\nvarying vec3 vTowerPos;\nvarying vec3 vTowerNorm;\nvarying float vTowerSeed;')
            .replace('#include <fog_fragment>', [
              'float tBaseAo = mix(0.44, 1.0, smoothstep(-0.12, 0.34, vTowerPos.y));',
              'vec3 tTempGrad = mix(vec3(0.82, 0.90, 1.04), vec3(1.06, 1.02, 0.96), smoothstep(0.04, 0.84, vTowerPos.y));',
              'gl_FragColor.rgb = gl_FragColor.rgb * tBaseAo * tTempGrad;',
              'float tSide = 1.0 - smoothstep(0.55, 0.85, vTowerNorm.y);',
              'float tBody = smoothstep(0.08, 0.18, vTowerPos.y) * (1.0 - smoothstep(0.74, 0.82, vTowerPos.y));',
              'float uAxis = vTowerNorm.x > vTowerNorm.z ? vTowerPos.z : vTowerPos.x;',
              'float cornerMask = 1.0 - smoothstep(0.24, 0.32, abs(uAxis));',
              'vec2 gCoord = vec2(uAxis * 12.5 + 4.0, vTowerPos.y * 28.0 + vTowerSeed * 6.0);',
              'vec2 gCell = floor(gCoord);',
              'vec2 gF = fract(gCoord);',
              'float winCell = smoothstep(0.16, 0.28, gF.x) * (1.0 - smoothstep(0.72, 0.84, gF.x)) * smoothstep(0.30, 0.42, gF.y) * (1.0 - smoothstep(0.60, 0.72, gF.y));',
              'float hCell = fract(sin(dot(gCell + vec2(vTowerSeed * 19.0, vTowerSeed * 37.0), vec2(127.1, 311.7))) * 43758.5453);',
              'float hFloor = fract(sin((gCell.y + vTowerSeed * 53.0) * 91.7) * 43758.5453);',
              'float lit = step(0.58, hCell * 0.70 + hFloor * 0.30) * (0.48 + 0.52 * fract(hCell * 9.13));',
              'float crownLine = smoothstep(0.775, 0.792, vTowerPos.y) * (1.0 - smoothstep(0.804, 0.822, vTowerPos.y)) * cornerMask;',
              'vec3 winTint = mix(uWinCol, vec3(0.72, 0.92, 1.0), step(0.82, hCell) * 0.52);',
              'gl_FragColor.rgb += winTint * (winCell * lit * cornerMask * tSide * tBody * 0.34 + crownLine * tSide * 0.16);',
              '#include <fog_fragment>'
            ].join('\n'));
          towerMat.userData.towerShader = shader;
        };
        towerMat.needsUpdate = true;
      })(mat, env.win);
    } else if (env.kind === 'crystal') {
      geo = new THREE.OctahedronGeometry(0.95, 0);
      geo.translate(0, 0.36, 0);
      mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setHSL(0.56, 0.72, 0.44),
        roughness: 0.24, metalness: 0.16, clearcoat: 0.75,
        emissive: new THREE.Color().setHSL(0.55, 0.80, 0.14), flatShading: true
      });
    } else if (env.kind === 'cyst') {
      geo = new THREE.SphereGeometry(1, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.62);
      geo.translate(0, -0.08, 0);
      mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color().setHSL(0.91, 0.56, 0.26),
        roughness: 0.64, metalness: 0.08,
        emissive: new THREE.Color().setHSL(0.92, 0.72, 0.06), flatShading: true
      });
    } else { /* rock / ruin */
      geo = new THREE.DodecahedronGeometry(0.56, 0);
      geo.translate(0, -0.06, 0);
      mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(env.fog || 0x4a433d).lerp(new THREE.Color(0x8d7b68), 0.55),
        roughness: 0.78, metalness: 0.12, flatShading: false
      });
    }

    var inst = new THREE.InstancedMesh(geo, mat, count);
    var up = new THREE.Vector3(0, 1, 0);
    var n = new THREE.Vector3();
    var pos = new THREE.Vector3();
    var quat = new THREE.Quaternion();
    var scl = new THREE.Vector3();
    var mtx = new THREE.Matrix4();
    var col = new THREE.Color();
    var initCamDir = sph(0, 1.12, 1).normalize();
    var usePerColor = (env.kind === 'tower' && typeof inst.setColorAt === 'function');

    /* 用地形实际顶点，建筑才立在地上；为城市塔楼构建若干聚落核心形成真实都市天际线 */
    var spots = (landVertices && landVertices.length) ? landVertices : null;
    var hubs = [];
    if (env.kind === 'tower' && spots && spots.length > 8) {
      var hubCount = Math.min(6, Math.max(2, Math.floor(count / 18)));
      for (var hi = 0; hi < hubCount; hi++) {
        var hSp = spots[Math.floor(rng() * spots.length)];
        hubs.push(hSp.pos.clone().normalize());
      }
    }
    var tmpDir = new THREE.Vector3();
    for (var i = 0; i < count; i++) {
      var u = rng() * Math.PI * 2, v = Math.acos(2 * rng() - 1);
      n.set(Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u));
      var sp = spots ? spots[Math.floor(rng() * spots.length)] : null;
      var hubTight = 0.0;

      if (env.kind === 'tower') {
        if (sp && hubs.length > 0 && rng() < 0.68) {
          var targetHub = hubs[i % hubs.length];
          var bestSp = sp;
          var bestDot = -2;
          for (var ci = 0; ci < 7; ci++) {
            var cand = spots[Math.floor(rng() * spots.length)];
            var dDot = tmpDir.copy(cand.pos).normalize().dot(targetHub);
            if (dDot > bestDot) { bestDot = dDot; bestSp = cand; }
          }
          sp = bestSp;
          hubTight = clamp((bestDot - 0.88) / 0.12, 0, 1);
        }
        /* 收敛高塔极限约 18%-20%，以稳重低中层裙楼簇拥地标塔楼，消除孤立细长电线杆感 */
        var tier = Math.pow(rng(), 1.45);
        var h = 0.92 + tier * (2.25 + hubTight * 0.72);
        var w = 0.58 + rng() * 0.46 + (1.0 - tier) * 0.12;
        if (sp) {
          pos.copy(sp.pos);
          n.copy(sp.pos).normalize();
          /* 避开初始镜头贴脸位置，让高层塔楼作为中远景天际线 */
          if (n.dot(initCamDir) > 0.985) {
            h *= 0.52;
            w *= 0.80;
          }
        } else {
          pos.copy(n).multiplyScalar(R + 3.4);
        }
        scl.set(w, h, w);
        if (usePerColor) {
          /* 深邃克制的科幻建筑钢蓝/岩灰色谱，绝不爆白 */
          col.setHSL(0.57 + (rng() - 0.5) * 0.08, 0.16 + rng() * 0.10, 0.20 + rng() * 0.13);
          inst.setColorAt(i, col);
        }
      } else if (env.kind === 'crystal') {
        var hh = 1.8 + rng() * 3.8;
        scl.set(0.65 + rng() * 0.55, hh, 0.65 + rng() * 0.55);
        if (sp) {
          pos.copy(sp.pos);
          n.copy(sp.pos).normalize();
        } else {
          pos.copy(n).multiplyScalar(R + hh * 0.25 + 3.4);
        }
      } else if (env.kind === 'cyst') {
        var cr = 0.75 + rng() * 1.25;
        scl.set(cr, cr, cr);
        if (sp) {
          pos.copy(sp.pos);
          n.copy(sp.pos).normalize();
        } else {
          pos.copy(n).multiplyScalar(R + 3.6);
        }
      } else { /* rock / ruin */
        var rh = 0.75 + rng() * 2.1;
        scl.set(rh, rh, rh);
        if (sp) {
          pos.copy(sp.pos);
          n.copy(sp.pos).normalize();
        } else {
          pos.copy(n).multiplyScalar(R + 3.5);
        }
      }

      quat.setFromUnitVectors(up, n);
      mtx.compose(pos, quat, scl);
      inst.setMatrixAt(i, mtx);
    }

    inst.instanceMatrix.needsUpdate = true;
    if (usePerColor && inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
    return group;
  }

  /* 预分配零 GC 大气再入云隙 / 低空掠飞微尘粒子层（单 Points DrawCall，GPU 循环位移） */
  function buildAtmoDust(env, mobile) {
    var count = mobile ? 130 : 210;
    var posArr = new Float32Array(count * 3);
    var seedArr = new Float32Array(count * 3);
    var s = 27182818;
    var rnd = function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    for (var i = 0; i < count; i++) {
      posArr[i * 3]     = (rnd() - 0.5) * 2.0;
      posArr[i * 3 + 1] = (rnd() - 0.5) * 2.0;
      posArr[i * 3 + 2] = rnd();
      seedArr[i * 3]     = 0.55 + rnd() * 0.95; /* 速度倍频 */
      seedArr[i * 3 + 1] = 0.65 + rnd() * 1.15; /* 尺寸权重 */
      seedArr[i * 3 + 2] = rnd() * 6.28318;     /* 相位 */
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seedArr, 3));

    dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime:     { value: 0 },
        uReentry:  { value: 1 },
        uAscent:   { value: 0 },
        uPixelRatio: { value: mobile ? 1.5 : Math.min(window.devicePixelRatio || 1, 2) },
        uCamPos:   { value: new THREE.Vector3() },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp:    { value: new THREE.Vector3(0, 1, 0) },
        uCamFwd:   { value: new THREE.Vector3(0, 0, -1) },
        uDustCol:  { value: new THREE.Color(env.dust || 0xdff2ff) },
        uEntryCol: { value: new THREE.Color(env.sun || 0xffe4b8) }
      },
      vertexShader: [
        'attribute vec3 aSeed;',
        'uniform float uTime;',
        'uniform float uReentry;',
        'uniform float uAscent;',
        'uniform float uPixelRatio;',
        'uniform vec3 uCamPos;',
        'uniform vec3 uCamRight;',
        'uniform vec3 uCamUp;',
        'uniform vec3 uCamFwd;',
        'varying float vAlpha;',
        'varying float vHot;',
        'void main() {',
        '  float flowRate = (0.15 + uReentry * 0.72 + uAscent * 0.85) * aSeed.x;',
        '  float zPhase = fract(position.z - uTime * flowRate);',
        '  float depth = 2.6 + zPhase * 34.0;',
        '  float spread = mix(11.5, 17.0, zPhase);',
        '  float driftX = sin(uTime * 0.6 + aSeed.z) * 0.55;',
        '  float driftY = cos(uTime * 0.5 + aSeed.z * 1.3) * 0.35;',
        '  vec3 wp = uCamPos + uCamFwd * depth + uCamRight * (position.x * spread + driftX) + uCamUp * (position.y * spread * 0.75 + driftY);',
        '  vec4 mv = viewMatrix * vec4(wp, 1.0);',
        '  gl_Position = projectionMatrix * mv;',
        '  float edgeFade = smoothstep(0.02, 0.20, zPhase) * (1.0 - smoothstep(0.75, 1.0, zPhase));',
        '  vAlpha = edgeFade * (0.26 + uReentry * 0.52 + uAscent * 0.42);',
        '  vHot = clamp(uReentry * 0.85 + uAscent * 0.35, 0.0, 1.0);',
        '  float ptSize = (2.1 + uReentry * 3.0) * aSeed.y * uPixelRatio * (16.0 / max(4.0, -mv.z));',
        '  gl_PointSize = clamp(ptSize, 1.2, 11.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uDustCol;',
        'uniform vec3 uEntryCol;',
        'varying float vAlpha;',
        'varying float vHot;',
        'void main() {',
        '  vec2 c = gl_PointCoord - vec2(0.5);',
        '  float r2 = dot(c, c);',
        '  if (r2 > 0.25) discard;',
        '  float soft = pow(max(0.0, 1.0 - r2 * 4.0), 1.8);',
        '  vec3 col = mix(uDustCol, uEntryCol, vHot);',
        '  gl_FragColor = vec4(col, soft * vAlpha);',
        '}'
      ].join('\n')
    });

    dustPoints = new THREE.Points(geo, dustMat);
    dustPoints.frustumCulled = false;
    return dustPoints;
  }

  function syncOrbitButtonLabel() {
    if (!viewBtnEl) return;
    if (highOrbit) {
      viewBtnEl.innerHTML = '<span class="sf-surf-ico" aria-hidden="true">⇣</span><span>低空掠飞</span>';
      viewBtnEl.classList.add('is-high');
      viewBtnEl.setAttribute('aria-pressed', 'true');
    } else {
      viewBtnEl.innerHTML = '<span class="sf-surf-ico" aria-hidden="true">⇡</span><span>轨道俯瞰</span>';
      viewBtnEl.classList.remove('is-high');
      viewBtnEl.setAttribute('aria-pressed', 'false');
    }
  }

  function dimHint() {
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = 0; }
    if (hintEl && !hintEl.classList.contains('dim')) {
      hintEl.classList.add('dim');
    }
  }

  function toggleOrbitMode() {
    if (!active || ascending) return;
    dimHint();
    highOrbit = !highOrbit;
    targetAlt = highOrbit ? ALT_HIGH : ALT_LOW;
    syncOrbitButtonLabel();
    triggerHaptic(14);
  }

  function requestAscentExit() {
    if (!active || ascending) return;
    ascending = true;
    ascentStartT = (performance.now() - t0) / 1000;
    ascentStartAlt = curAlt;
    if (stageEl) stageEl.textContent = 'ASCENT · LIFTOFF';
    if (exitBtnEl) exitBtnEl.disabled = true;
    triggerHaptic([14, 24, 18]);
    if (container) {
      container.style.transition = 'opacity 0.26s ease-in';
      container.style.opacity = '0';
    }
    ascentTimer = setTimeout(function () {
      ascentTimer = 0;
      if (window.SFSurface && window.SFSurface.isActive()) {
        window.SFSurface.exit();
      }
    }, Math.round(ASCENT_DUR * 1000));
  }

  function makeUI() {
    container = document.createElement('div');
    container.id = 'sf-surface-ui';
    container.style.cssText = 'position:fixed;inset:0;z-index:950;pointer-events:none;' +
      'font-family:var(--ui-mono,ui-monospace,"SFMono-Regular",Consolas,monospace);' +
      'color:rgba(238,244,252,.92);user-select:none;-webkit-user-select:none;';

    var hintCopy = isMobile
      ? '单指环视 · 双指调高 · 双击切轨'
      : '拖动环视 · 滚轮调高 · 双击切轨 · ESC 返航';

    container.innerHTML =
      '<style id="sf-surface-style">' +
      '#sf-surface-ui{overflow:hidden;}' +
      '#sf-surface-ui .sf-surf-vignette-top{position:absolute;top:0;left:0;right:0;height:148px;pointer-events:none;' +
        'background:linear-gradient(180deg,rgba(4,8,15,.68) 0%,rgba(4,8,15,.22) 58%,rgba(4,8,15,0) 100%);}' +
      '#sf-surface-ui .sf-surf-vignette-bot{position:absolute;left:0;right:0;bottom:0;height:132px;pointer-events:none;' +
        'background:linear-gradient(0deg,rgba(4,8,15,.72) 0%,rgba(4,8,15,.20) 58%,rgba(4,8,15,0) 100%);}' +
      '#sf-surface-ui .sf-surf-header{position:absolute;top:calc(max(env(safe-area-inset-top,0px),12px) + 6px);' +
        'left:calc(max(env(safe-area-inset-left,0px),16px));right:calc(max(env(safe-area-inset-right,0px),16px));' +
        'text-align:center;pointer-events:none;text-shadow:0 2px 12px rgba(0,0,0,.68);}' +
      '#sf-surface-ui .sf-surf-kicker-row{display:inline-flex;align-items:center;justify-content:center;gap:10px;' +
        'font-size:10px;letter-spacing:.26em;color:rgba(204,224,244,.76);}' +
      '#sf-surface-ui .sf-surf-alt{padding:2px 8px;border-radius:999px;background:rgba(10,18,30,.52);' +
        'border:1px solid rgba(186,216,248,.20);color:rgba(166,222,255,.92);letter-spacing:.14em;font-size:10px;}' +
      '#sf-surface-ui #sf-surface-title{font-size:21px;font-weight:600;letter-spacing:.18em;margin-top:6px;color:rgba(246,250,255,.96);}' +
      '#sf-surface-ui #sf-surface-env{font-size:11px;letter-spacing:.20em;margin-top:5px;color:rgba(202,220,238,.78);}' +
      '#sf-surface-ui .sf-surf-dock{position:absolute;left:calc(max(env(safe-area-inset-left,0px),12px));' +
        'right:calc(max(env(safe-area-inset-right,0px),12px));bottom:calc(max(env(safe-area-inset-bottom,0px),14px) + 4px);' +
        'display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none;}' +
      '#sf-surface-ui .sf-surf-hint{font-size:11px;letter-spacing:.14em;color:rgba(220,234,248,.68);' +
        'text-shadow:0 1px 8px rgba(0,0,0,.78);transition:opacity .85s ease;pointer-events:none;white-space:nowrap;}' +
      '#sf-surface-ui .sf-surf-hint.dim{opacity:.22;}' +
      '#sf-surface-ui .sf-surf-capsule{display:inline-flex;align-items:center;justify-content:center;gap:10px;' +
        'padding:6px;border-radius:999px;background:rgba(7,12,21,.76);' +
        'border:1px solid rgba(208,228,250,.18);box-shadow:0 10px 30px rgba(0,0,0,.46),inset 0 1px 0 rgba(255,255,255,.08);' +
        'backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);pointer-events:auto;}' +
      '#sf-surface-ui .sf-surf-btn{appearance:none;-webkit-appearance:none;border:1px solid rgba(204,226,248,.22);' +
        'border-radius:999px;display:inline-flex;align-items:center;justify-content:center;gap:6px;' +
        'font-family:inherit;font-size:12px;font-weight:500;letter-spacing:.10em;cursor:pointer;' +
        'white-space:nowrap;box-sizing:border-box;transition:transform .14s ease,background .2s ease,border-color .2s ease;' +
        'touch-action:manipulation;-webkit-tap-highlight-color:transparent;}' +
      '#sf-surface-ui .sf-surf-btn:active{transform:scale(0.96);}' +
      '#sf-surface-ui .sf-surf-btn-view{min-height:46px;min-width:116px;padding:0 16px;' +
        'background:rgba(22,36,56,.64);color:rgba(226,238,252,.92);}' +
      '#sf-surface-ui .sf-surf-btn-view.is-high{background:rgba(46,112,172,.38);' +
        'border-color:rgba(128,210,255,.52);color:rgba(232,248,255,.98);}' +
      '#sf-surface-ui .sf-surf-btn-exit{min-height:48px;min-width:128px;padding:0 20px;' +
        'background:linear-gradient(135deg,rgba(244,208,111,.24),rgba(104,196,255,.22));' +
        'border-color:rgba(244,208,111,.56);color:#fff5d6;font-weight:600;' +
        'box-shadow:0 0 16px rgba(244,208,111,.16);}' +
      '#sf-surface-ui .sf-surf-ico{font-size:13px;line-height:1;opacity:.92;}' +
      '@media (max-height:500px){' +
        '#sf-surface-ui .sf-surf-vignette-top{height:88px;}' +
        '#sf-surface-ui .sf-surf-vignette-bot{height:94px;}' +
        '#sf-surface-ui .sf-surf-header{top:calc(max(env(safe-area-inset-top,0px),8px) + 2px);}' +
        '#sf-surface-ui #sf-surface-title{font-size:16px;margin-top:3px;letter-spacing:.14em;}' +
        '#sf-surface-ui #sf-surface-env{font-size:10px;margin-top:2px;}' +
        '#sf-surface-ui .sf-surf-dock{bottom:calc(max(env(safe-area-inset-bottom,0px),8px) + 2px);gap:5px;}' +
        '#sf-surface-ui .sf-surf-hint{font-size:10px;}' +
      '}' +
      '</style>' +
      '<canvas id="sf-surface-canvas" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:auto"></canvas>' +
      '<div class="sf-surf-vignette-top"></div>' +
      '<div class="sf-surf-vignette-bot"></div>' +
      '<div class="sf-surf-header">' +
      '  <div class="sf-surf-kicker-row">' +
      '    <span id="sf-surface-stage" class="sf-surf-label">ATMOSPHERIC ENTRY</span>' +
      '    <span id="sf-surface-alt" class="sf-surf-alt sf-surf-label">ALT 54.0 KM</span>' +
      '  </div>' +
      '  <div id="sf-surface-title"></div>' +
      '  <div id="sf-surface-env" class="sf-surf-label"></div>' +
      '</div>' +
      '<div class="sf-surf-dock">' +
      '  <div id="sf-surface-hint" class="sf-surf-hint sf-surf-label">' + hintCopy + '</div>' +
      '  <div class="sf-surf-capsule" role="toolbar" aria-label="地表飞行控制">' +
      '    <button type="button" id="sf-surface-view-btn" class="sf-surf-btn sf-surf-btn-view" aria-pressed="false">' +
      '      <span class="sf-surf-ico" aria-hidden="true">⇡</span><span>轨道俯瞰</span>' +
      '    </button>' +
      '    <button type="button" id="sf-surface-exit-btn" class="sf-surf-btn sf-surf-btn-exit">' +
      '      <span class="sf-surf-ico" aria-hidden="true">▲</span><span>升空返航</span>' +
      '    </button>' +
      '  </div>' +
      '</div>';

    document.body.appendChild(container);
    titleEl = container.querySelector('#sf-surface-title');
    stageEl = container.querySelector('#sf-surface-stage');
    altEl = container.querySelector('#sf-surface-alt');
    viewBtnEl = container.querySelector('#sf-surface-view-btn');
    exitBtnEl = container.querySelector('#sf-surface-exit-btn');
    hintEl = container.querySelector('#sf-surface-hint');

    if (viewBtnEl) {
      viewBtnEl.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      viewBtnEl.addEventListener('click', function (e) {
        e.stopPropagation();
        toggleOrbitMode();
      });
    }
    if (exitBtnEl) {
      exitBtnEl.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      exitBtnEl.addEventListener('click', function (e) {
        e.stopPropagation();
        requestAscentExit();
      });
    }

    /* 单指平滑拖曳转向 + 双指捏合调节高度 + 双击切轨 + 桌面滚轮调高度 */
    boundCv = container.querySelector('#sf-surface-canvas');
    clearActivePointers();
    handlers = {
      down: function (e) {
        if (ascending) return;
        activePointers[e.pointerId] = { id: e.pointerId, x: e.clientX, y: e.clientY };
        if (boundCv && boundCv.setPointerCapture) {
          try { boundCv.setPointerCapture(e.pointerId); } catch (_) {}
        }
        var pts = getActivePointerList();
        if (pts.length === 1) {
          pinching = false;
          dragging = true;
          primaryPointerId = e.pointerId;
          dragMoved = false;
          dragMoveDist = 0;
          dragX = e.clientX;
          dragY = e.clientY;
          lastMoveTs = performance.now();
          velTh = 0;
          velPhi = 0;
        } else if (pts.length >= 2) {
          pinching = true;
          dragging = false;
          dragMoved = true;
          dimHint();
          velTh = 0;
          velPhi = 0;
          var dxp = pts[0].x - pts[1].x;
          var dyp = pts[0].y - pts[1].y;
          pinchStartDist = Math.sqrt(dxp * dxp + dyp * dyp);
          pinchStartAlt = targetAlt;
        }
      },
      move: function (e) {
        if (ascending || !activePointers[e.pointerId]) return;
        activePointers[e.pointerId].x = e.clientX;
        activePointers[e.pointerId].y = e.clientY;

        if (pinching) {
          var pts = getActivePointerList();
          if (pts.length >= 2 && pinchStartDist > 8) {
            var dxp = pts[0].x - pts[1].x;
            var dyp = pts[0].y - pts[1].y;
            var curDist = Math.sqrt(dxp * dxp + dyp * dyp);
            var ratio = pinchStartDist / Math.max(12, curDist);
            targetAlt = clamp(pinchStartAlt * ratio, ALT_MIN, ALT_MAX);
            var nextHigh = targetAlt >= 18.0;
            if (nextHigh !== highOrbit) {
              highOrbit = nextHigh;
              syncOrbitButtonLabel();
            }
          }
          return;
        }

        if (!dragging || e.pointerId !== primaryPointerId) return;
        var dx = e.clientX - dragX;
        var dy = e.clientY - dragY;
        dragX = e.clientX;
        dragY = e.clientY;
        dragMoveDist += Math.abs(dx) + Math.abs(dy);
        if (dragMoveDist > 6) {
          dragMoved = true;
          dimHint();
        }

        var shortSide = Math.max(320, Math.min(window.innerWidth || 412, window.innerHeight || 915));
        var normScale = 420 / shortSide;
        var dTh = -dx * 0.0044 * normScale;
        var dPhi = -dy * 0.0029 * normScale;
        targetUserTh += dTh;
        targetUserPhi = clamp(targetUserPhi + dPhi, 0.44, 2.52);

        /* 用真实时间差算角速度，保证 60Hz / 120Hz 手机松手惯性一致顺滑 */
        var now = performance.now();
        var dtMove = clamp((now - lastMoveTs) / 1000, 0.004, 0.05);
        lastMoveTs = now;
        velTh = clamp(velTh * 0.55 + (dTh / dtMove) * 0.45, -3.2, 3.2);
        velPhi = clamp(velPhi * 0.55 + (dPhi / dtMove) * 0.45, -2.2, 2.2);
      },
      up: function (e) {
        var wasPinching = pinching;
        var wasQuickTap = (!wasPinching && !dragMoved && dragMoveDist < 12 && e.pointerId === primaryPointerId);
        delete activePointers[e.pointerId];
        var pts = getActivePointerList();

        if (pts.length === 0) {
          pinching = false;
          dragging = false;
          primaryPointerId = null;
          if (wasQuickTap && !ascending) {
            var now = performance.now();
            var tapDx = e.clientX - lastTapX;
            var tapDy = e.clientY - lastTapY;
            if (now - lastTapTs < 320 && (tapDx * tapDx + tapDy * tapDy) < 1764) {
              lastTapTs = 0;
              toggleOrbitMode();
            } else {
              lastTapTs = now;
              lastTapX = e.clientX;
              lastTapY = e.clientY;
            }
          }
        } else if (pts.length === 1) {
          /* 从双指退回单指时重置基准点，严防多指抬手坐标跳变 */
          pinching = false;
          dragging = true;
          primaryPointerId = pts[0].id;
          dragX = pts[0].x;
          dragY = pts[0].y;
          dragMoved = true;
          lastMoveTs = performance.now();
          velTh = 0;
          velPhi = 0;
        }
      },
      wheel: function (e) {
        if (ascending) return;
        e.preventDefault();
        dimHint();
        targetAlt = clamp(targetAlt + (e.deltaY > 0 ? 1.8 : -1.8), ALT_MIN, ALT_MAX);
        var nextHigh = targetAlt >= 18.0;
        if (nextHigh !== highOrbit) {
          highOrbit = nextHigh;
          syncOrbitButtonLabel();
        }
      }
    };
    boundCv.addEventListener('pointerdown', handlers.down);
    boundCv.addEventListener('pointermove', handlers.move);
    boundCv.addEventListener('pointerup', handlers.up);
    boundCv.addEventListener('pointercancel', handlers.up);
    boundCv.addEventListener('wheel', handlers.wheel, { passive: false });
    boundCv.style.touchAction = 'none';
  }

  function removeUI() {
    if (container && container.parentNode) container.parentNode.removeChild(container);
    container = null;
  }

  function frame() {
    if (!active) return;
    raf = requestAnimationFrame(frame);
    frameCount++;
    ensureScratch();

    var now = performance.now();
    var t = (now - t0) / 1000;
    var dt = Math.min(0.05, Math.max(0.001, t - lastT));
    lastT = t;
    var R = planet.cfg.radius;

    /* 下降过渡：前 2.4 秒从高空 54 穿云降至目标巡航高度，附带动态 FOV 收缩与柔和再入微颤 */
    var dp = Math.min(1, t / DESCENT_DUR);
    var ease = 1 - Math.pow(1 - dp, 3);
    var reentry = Math.max(0, 1 - dp);
    var reentryEase = Math.pow(reentry, 1.8);

    var ascentP = 0;
    var ascentEase = 0;
    if (ascending) {
      ascentP = clamp((t - ascentStartT) / ASCENT_DUR, 0, 1);
      ascentEase = ascentP * ascentP;
      curAlt = ascentStartAlt + 18.0 * ascentEase;
    } else if (dp < 1) {
      curAlt = ALT_ENTRY - (ALT_ENTRY - targetAlt) * ease;
    } else {
      var altDamp = 1 - Math.exp(-dt * 6.5);
      curAlt += (targetAlt - curAlt) * altDamp;
    }

    /* 动态 FOV：降轨再入冲刺收缩 (baseFov + 14° -> baseFov) + 升空微张 */
    var desiredFov = baseFov + 14.0 * reentryEase + 9.0 * ascentEase;
    if (Math.abs(camera.fov - desiredFov) > 0.04) {
      camera.fov = desiredFov;
      camera.updateProjectionMatrix();
    }

    /* 松手后的惯性阻尼滑行 + 帧率无关指数平滑 */
    if (!dragging && !pinching) {
      if (dp >= 1 && !ascending) autoTh += dt * 0.052;
      if (Math.abs(velTh) > 0.0005 || Math.abs(velPhi) > 0.0005) {
        targetUserTh += velTh * dt;
        targetUserPhi += velPhi * dt;
        if (targetUserPhi < 0.44) { targetUserPhi = 0.44; velPhi = 0; }
        if (targetUserPhi > 2.52) { targetUserPhi = 2.52; velPhi = 0; }
        var coastDecay = Math.exp(-dt * 4.2);
        velTh *= coastDecay;
        velPhi *= coastDecay;
      } else {
        velTh = 0;
        velPhi = 0;
      }
    }

    var camDamp = 1 - Math.exp(-dt * 8.5);
    var prevUserTh = userTh;
    userTh += (targetUserTh - userTh) * camDamp;
    userPhi += (targetUserPhi - userPhi) * camDamp;
    var turnRate = (userTh - prevUserTh) / dt;
    var targetRoll = clamp(-turnRate * 0.14, -0.075, 0.075);
    bankRoll += (targetRoll - bankRoll) * (1 - Math.exp(-dt * 6.0));

    var th = autoTh + userTh, ph = userPhi;

    /* 电影级地平线锚定构图（全复用向量，零每帧 Vector3 分配）：
       动态根据当前高度与垂直 FOV 推算视线俯角，使地平线稳定落在屏幕上方约 38% 处，
       顶部展示 35%-40% 的晨昏星穹与大气光带，下部展现 60% 的连绵地貌与城郭。 */
    sph(th, ph, R + curAlt, _vPos);
    camera.position.copy(_vPos);
    _vUp.copy(_vPos).normalize();
    if (skyMat && skyMat.uniforms && skyMat.uniforms.uLocalUp) {
      skyMat.uniforms.uLocalUp.value.copy(_vUp);
    }

    /* 沿经线切向构建局部前向基底 _vTan 与右侧基底 _vRight */
    sph(th + 0.08, ph, R + curAlt, _vAhead);
    _vTan.subVectors(_vAhead, _vPos);
    _vTan.addScaledVector(_vUp, -_vTan.dot(_vUp)).normalize();
    _vRight.crossVectors(_vTan, _vUp).normalize();

    var cosH = Math.min(0.992, (R + 2.2) / Math.max(R + 3.0, R + curAlt));
    var horizonDip = Math.acos(cosH);
    var halfVRad = (camera.fov * Math.PI / 180) * 0.5;
    var horizonOffset = Math.atan(0.24 * Math.tan(halfVRad));
    var pitchDip = clamp(horizonDip + horizonOffset + 0.11 * (1 - ease) - 0.34 * ascentEase, 0.06, 1.38);

    _vLookDir.copy(_vTan).multiplyScalar(Math.cos(pitchDip)).addScaledVector(_vUp, -Math.sin(pitchDip)).normalize();

    /* 大气再入柔和 summed-sine 气动震颤（帧率无关、无随机噪点、落地完全归零） */
    if (reentryEase > 0.002) {
      var shakeAmp = 0.0095 * reentryEase;
      var sX = (Math.sin(t * 23.0) * 0.55 + Math.sin(t * 39.0) * 0.30 + Math.sin(t * 61.0) * 0.15) * shakeAmp;
      var sY = (Math.cos(t * 19.0) * 0.55 + Math.sin(t * 34.0) * 0.30 + Math.cos(t * 53.0) * 0.15) * shakeAmp;
      _vLookDir.addScaledVector(_vRight, sX).addScaledVector(_vUp, sY).normalize();
    }

    _vAhead.copy(_vPos).addScaledVector(_vLookDir, 28.0);

    var effRoll = bankRoll;
    if (reentryEase > 0.002) {
      effRoll += Math.sin(t * 15.0) * 0.014 * reentryEase;
    }
    if (Math.abs(effRoll) > 0.0004) {
      _vFwd.copy(_vLookDir);
      _vRight.crossVectors(_vFwd, _vUp).normalize();
      _vUp.addScaledVector(_vRight, effRoll).normalize();
    }
    camera.up.copy(_vUp);
    camera.lookAt(_vAhead);

    /* 随高度动态平滑雾距：高轨与降轨初期通透俯瞰，贴地掠飞时地平线薄雾柔美立体 */
    if (scene && scene.fog) {
      var altFactor = clamp((curAlt - ALT_MIN) / (ALT_MAX - ALT_MIN), 0, 1);
      scene.fog.near = 30 + (1 - ease) * 34 + altFactor * 24;
      scene.fog.far = 162 + (1 - ease) * 90 + altFactor * 72;
    }
    if (skyMat && skyMat.uniforms) {
      if (skyMat.uniforms.uTime) skyMat.uniforms.uTime.value = t;
      if (skyMat.uniforms.uReentry) skyMat.uniforms.uReentry.value = reentryEase;
      if (skyMat.uniforms.uHorizonElev) skyMat.uniforms.uHorizonElev.value = -Math.sin(horizonDip);
    }
    if (dustMat && dustMat.uniforms) {
      _vFwd.copy(_vLookDir);
      _vRight.crossVectors(_vFwd, _vUp).normalize();
      _vTan.crossVectors(_vRight, _vFwd).normalize();
      dustMat.uniforms.uTime.value = t;
      dustMat.uniforms.uReentry.value = reentryEase;
      dustMat.uniforms.uAscent.value = ascentEase;
      dustMat.uniforms.uCamPos.value.copy(_vPos);
      dustMat.uniforms.uCamFwd.value.copy(_vFwd);
      dustMat.uniforms.uCamRight.value.copy(_vRight);
      dustMat.uniforms.uCamUp.value.copy(_vTan);
    }

    /* 低频刷新顶部遥测文字（避免每帧改 DOM） */
    if (t - lastHudUpdateT > 0.16) {
      lastHudUpdateT = t;
      if (altEl) {
        var altStr = 'ALT ' + curAlt.toFixed(1) + ' KM';
        if (altStr !== lastAltText) {
          lastAltText = altStr;
          altEl.textContent = altStr;
        }
      }
      if (stageEl && !ascending) {
        var stgStr = dp < 0.96
          ? 'ATMOSPHERIC ENTRY'
          : (curAlt >= 18.0 ? 'HIGH ORBIT · OVERVIEW' : 'LOW ORBIT · SKIMMING');
        if (stgStr !== lastStageText) {
          lastStageText = stgStr;
          stageEl.textContent = stgStr;
        }
      }
    }

    /* 海洋顶点波浪：预存 invLen 省去每帧数千次 Math.sqrt，直写 TypedArray；
       移动端降频到隔帧 30Hz（shader 焦散仍保持 60Hz），稳住移动端帧率。 */
    if (oceanMesh && oceanBase && oceanInvLen && (!isMobile || (frameCount & 1) === 0)) {
      var op = oceanMesh.geometry.attributes.position;
      var arr = op.array;
      var count = op.count;
      var t1 = t * 1.7, t2 = t * 2.6;
      for (var oi = 0, o3 = 0; oi < count; oi++, o3 += 3) {
        var bx = oceanBase[o3], by = oceanBase[o3 + 1], bz = oceanBase[o3 + 2];
        var w = Math.sin(t1 + bx * 0.32 + bz * 0.26) * 0.055
              + Math.sin(t2 + by * 0.4) * 0.025;
        var sc = 1 + w * oceanInvLen[oi];
        arr[o3] = bx * sc;
        arr[o3 + 1] = by * sc;
        arr[o3 + 2] = bz * sc;
      }
      op.needsUpdate = true;
    }
    /* 星灵：水晶悬浮浮动，能量光束呼吸 */
    if (crystalGroup && crystalBase) {
      crystalGroup.position.y = crystalBase.y + Math.sin(t * 1.1) * 0.45;
      for (var ni = 0; ni < crystalNodes.length; ni++) {
        crystalNodes[ni].position.y = crystalBase.y + 1.8 + ni * 0.6 + Math.sin(t * 1.1 + ni) * 0.55;
        crystalNodes[ni].rotation.y = t * 0.8 + ni;
      }
      for (var li = 0; li < crystalBeams.length; li++) {
        crystalBeams[li].material.opacity = 0.24 + 0.16 * Math.sin(t * 2.2 + li * 1.3);
      }
    }
    if (dockGroup && dockBase && dockNormal) {
      dockGroup.position.copy(dockBase).addScaledVector(dockNormal, Math.sin(t * 0.7) * 0.22);
    }

    /* Build 213 W2: 推进海岸焦散时间 */
    if (oceanMesh && oceanMesh.material && oceanMesh.material.userData) {
      var cs = oceanMesh.material.userData.causticShader;
      if (cs && cs.uniforms && cs.uniforms.uCausticTime) cs.uniforms.uCausticTime.value = t;
    }
    if (planet) planet.update(t, dt);
    renderer.render(scene, camera);
  }

  window.SFSurface = {
    isActive: function () { return active; },

    enter: function (opts) {
      opts = opts || {};
      if (active) return false;
      var G = window.SFPlanetGL;
      if (!G || !G.LivingPlanet || typeof THREE === 'undefined') return false;

      var manif = opts.manif || 'earth_egg';
      var env = ENVS[manif] || DEFAULT_ENV;

      /* 地表也随时间生长：老星球更茂密，高建设度的星球更繁华。 */
      env = Object.assign({}, env);
      isMobile = detectMobile();
      if (opts.ts && window.SFEvolution) {
        var days = window.SFEvolution.days(opts);
        env.trees = Math.round(env.trees * (1 + Math.min(days * 0.04, 0.6)));
      }
      if (isMobile) {
        /* 移动端温和收敛植被实例规模，兼顾林海丰度与低功耗稳帧 */
        env.trees = Math.min(960, Math.round(env.trees * 0.64));
      }
      if (opts.focusAtBirth !== undefined && window.SFBuildup) {
        var stg = window.SFBuildup.stage(opts);
        env.buildings = Math.round(env.buildings + stg * 22);
        env.__buildStage = stg;
      }
      curEnv = env;
      var hue = opts.hue || 200;

      if (document.body && document.body.classList) {
        document.body.classList.add('sf-surface-active');
      }
      makeUI();
      var dprCap = isMobile ? 1.5 : 2;
      var mySession = (window.__sfSurfaceSession = (window.__sfSurfaceSession || 0) + 1);
      var cv = container.querySelector('#sf-surface-canvas');
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: cv,
          antialias: !isMobile,
          alpha: false,
          powerPreference: 'high-performance'
        });
      } catch (eGl) {
        if (window.console) console.warn('[SFSurface] WebGLRenderer init failed:', eGl);
        if (document.body && document.body.classList) {
          document.body.classList.remove('sf-surface-active');
        }
        removeUI();
        return false;
      }
      if (THREE.ACESFilmicToneMapping !== undefined) {
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.08;
      }
      var initW = Math.max(1, window.innerWidth);
      var initH = Math.max(1, window.innerHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
      renderer.setSize(initW, initH, false);
      contextLostHandler = function (ev) {
        ev.preventDefault();
        if (active) window.SFSurface.exit();
      };
      try {
        cv.addEventListener('webglcontextlost', contextLostHandler, false);
      } catch (_) {}

      baseFov = computeBaseFov(initW, initH);
      var _onSurfResize = function () {
        if (!active || !renderer || !camera) return;
        var rw = Math.max(1, window.innerWidth), rh = Math.max(1, window.innerHeight);
        var curDpr = Math.min(window.devicePixelRatio || 1, dprCap);
        renderer.setPixelRatio(curDpr);
        renderer.setSize(rw, rh, false);
        baseFov = computeBaseFov(rw, rh);
        camera.aspect = rw / rh;
        camera.fov = baseFov;
        camera.updateProjectionMatrix();
        if (dustMat && dustMat.uniforms && dustMat.uniforms.uPixelRatio) {
          dustMat.uniforms.uPixelRatio.value = curDpr;
        }
      };
      window.__sfSurfaceResize = _onSurfResize;
      window.addEventListener('resize', _onSurfResize);

      scene = new THREE.Scene();
      var sunDir = new THREE.Vector3(-92, 56, 74).normalize();

      /* 天空穹顶：晨昏地平线散射光带 + 瑞利天穹渐变 + 再入暖金辉光 + 微烁星辰 */
      (function () {
        var skyGeo = new THREE.SphereGeometry(400, isMobile ? 24 : 32, isMobile ? 16 : 24);
        skyMat = new THREE.ShaderMaterial({
          side: THREE.BackSide,
          depthWrite: false,
          fog: false,
          uniforms: {
            uHorizon:     { value: new THREE.Color(env.sky).offsetHSL(0, 0.10, 0.20) },
            uZenith:      { value: new THREE.Color(env.sky).multiplyScalar(0.28) },
            uFog:         { value: new THREE.Color(env.fog) },
            uSunDir:      { value: sunDir },
            uSunCol:      { value: new THREE.Color(env.sun || 0xffe6c0) },
            uAtmoCol:     { value: new THREE.Color(env.atmo || 0x62b4ff) },
            uLocalUp:     { value: new THREE.Vector3(0, 1, 0) },
            uHorizonElev: { value: -0.58 },
            uStars:       { value: 0.74 },
            uTime:        { value: 0 },
            uReentry:     { value: 1 }
          },
          vertexShader: [
            'varying vec3 vDir;',
            'void main() {',
            '  vDir = normalize(position);',
            '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
            '}'
          ].join('\n'),
          fragmentShader: [
            'uniform vec3 uHorizon;',
            'uniform vec3 uZenith;',
            'uniform vec3 uFog;',
            'uniform vec3 uSunDir;',
            'uniform vec3 uSunCol;',
            'uniform vec3 uAtmoCol;',
            'uniform vec3 uLocalUp;',
            'uniform float uHorizonElev;',
            'uniform float uStars;',
            'uniform float uTime;',
            'uniform float uReentry;',
            'varying vec3 vDir;',
            'float skyHash(vec3 p) {',
            '  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);',
            '}',
            'void main() {',
            '  vec3 d = normalize(vDir);',
            '  float elev = dot(d, normalize(uLocalUp));',
            '  float aboveH = elev - uHorizonElev;',
            '  vec3 col = mix(uFog, uHorizon, smoothstep(-0.10, 0.12, aboveH));',
            '  col = mix(col, uZenith, smoothstep(0.12, 0.88, aboveH));',
            '  float horizonBand = exp(-abs(aboveH) * 5.8);',
            '  col = mix(col, uHorizon * 1.14 + uAtmoCol * 0.28, horizonBand * 0.50);',
            '  float sunAmt = max(dot(d, uSunDir), 0.0);',
            '  float sunGlow = pow(sunAmt, 5.5) * 0.28 + pow(sunAmt, 32.0) * 0.36;',
            '  col += uSunCol * sunGlow * (0.45 + 0.55 * horizonBand);',
            '  col += uSunCol * (0.14 * uReentry * horizonBand);',
            '  vec3 q = floor(d * 220.0);',
            '  float sh = skyHash(q);',
            '  float star = step(0.9982, sh);',
            '  float twinkle = 0.72 + 0.28 * sin(uTime * (1.8 + sh * 3.0) + sh * 62.8);',
            '  col += vec3(0.88, 0.94, 1.0) * star * twinkle * smoothstep(0.18, 0.58, aboveH) * uStars;',
            '  gl_FragColor = vec4(col, 1.0);',
            '}'
          ].join('\n')
        });
        var skyMesh = new THREE.Mesh(skyGeo, skyMat);
        skyMesh.frustumCulled = false;
        scene.add(skyMesh);
        scene.background = null;
      })();
      scene.fog = new THREE.Fog(env.fog, 40, 190);

      camera = new THREE.PerspectiveCamera(baseFov + 14.0, initW / initH, 0.1, 800);

      /* 暖冷三点电影级光照：天光半球反射 + 斜射暖阳 + 对侧冷蓝轮廓光，勾勒低多边形山脊立体感 */
      var hemiSky = new THREE.Color(env.atmo || 0x8cc6ff).lerp(new THREE.Color(0xffffff), 0.45);
      var hemiGround = new THREE.Color(env.fog || 0x182636).multiplyScalar(0.85);
      scene.add(new THREE.HemisphereLight(hemiSky, hemiGround, 0.74));

      var sun = new THREE.DirectionalLight(env.sun || 0xffe6c0, 1.18);
      sun.position.copy(sunDir).multiplyScalar(120);
      scene.add(sun);

      var rim = new THREE.DirectionalLight(env.rim || 0x72b4ff, 0.46);
      rim.position.set(78, -32, -84);
      scene.add(rim);

      /* 地形：沿用 LivingPlanet，关掉默认云层与厚重外大气层，改用精致地平线薄光环 */
      var preset = G.Presets[env.preset] || G.Presets.archipelago;
      var cfg = {
        radius: 36, seed: (hue * 31 + 99) >>> 0, preset: env.preset,
        landRatio: (env.land !== undefined ? env.land : preset.landRatio), ruggedness: preset.ruggedness,
        treeCount: env.trees, monumentLevel: 0, faunaLevel: 0,
        cloudCoverage: 0, spinSpeed: 0, colors: preset.colors,
        smoothSurface: true, isMob: isMobile
      };
      planet = new G.LivingPlanet(scene, cfg);
      planet.build();
      if (planet.cloudsMesh) planet.cloudsMesh.visible = false;
      if (env.ocean && planet.oceanMesh) {
        oceanMesh = planet.oceanMesh;
        oceanMesh.material.flatShading = false;
        oceanMesh.material.roughness = 0.06;
        oceanMesh.material.metalness = 0.28;
        oceanMesh.material.clearcoat = 1.0;
        oceanMesh.material.opacity = 0.90;
        /* Build 213 W2 + 海岸菲涅尔氛围：双层动态焦散 + 掠射角天光反射。 */
        (function (mat, fogHex) {
          var sheenCol = new THREE.Color(fogHex).offsetHSL(0, 0.06, 0.22);
          mat.onBeforeCompile = function (shader) {
            shader.uniforms.uCausticTime = { value: 0 };
            shader.uniforms.uShoreSheen = { value: sheenCol };
            shader.vertexShader = shader.vertexShader
              .replace('#include <common>', '#include <common>\nvarying vec3 vCausticWorld;\nvarying vec3 vOceanNormalW;')
              .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvCausticWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvOceanNormalW = normalize(mat3(modelMatrix) * objectNormal);');
            shader.fragmentShader = shader.fragmentShader
              .replace('#include <common>', '#include <common>\nuniform float uCausticTime;\nuniform vec3 uShoreSheen;\nvarying vec3 vCausticWorld;\nvarying vec3 vOceanNormalW;')
              .replace('#include <dithering_fragment>', '#include <dithering_fragment>\nfloat cWave1 = sin(vCausticWorld.x * 26.0 + uCausticTime * 1.6) * sin(vCausticWorld.z * 24.0 - uCausticTime * 1.25);\nfloat cWave2 = sin((vCausticWorld.x + vCausticWorld.y) * 18.0 - uCausticTime * 1.1) * cos(vCausticWorld.z * 19.0 + uCausticTime * 0.95);\nfloat cCaustic = pow(max(0.0, cWave1), 3.0) + pow(max(0.0, cWave2), 4.0) * 0.45;\nvec3 viewW = normalize(cameraPosition - vCausticWorld);\nfloat fresnel = pow(1.0 - max(dot(normalize(vOceanNormalW), viewW), 0.0), 3.2);\ngl_FragColor.rgb += vec3(0.34, 0.58, 0.74) * cCaustic * 0.36 + uShoreSheen * fresnel * 0.34;');
            mat.userData.causticShader = shader;
          };
          mat.needsUpdate = true;
        })(oceanMesh.material, env.fog);
        oceanBase = oceanMesh.geometry.attributes.position.array.slice(0);
        var oCount = oceanMesh.geometry.attributes.position.count;
        oceanInvLen = new Float32Array(oCount);
        for (var ii = 0, i3 = 0; ii < oCount; ii++, i3 += 3) {
          var ox = oceanBase[i3], oy = oceanBase[i3 + 1], oz = oceanBase[i3 + 2];
          var olen = Math.sqrt(ox * ox + oy * oy + oz * oz);
          oceanInvLen[ii] = olen > 1e-6 ? (1 / olen) : 1;
        }
      }
      if (planet.atmosphereMesh) planet.atmosphereMesh.visible = false;

      /* 星球地平线薄大气外光环（仅在地平线边缘散发轻柔散射蓝/暖辉，零低空遮挡） */
      (function () {
        var haloGeo = new THREE.SphereGeometry(36 + 5.2, isMobile ? 28 : 40, isMobile ? 20 : 28);
        atmoHaloMat = new THREE.ShaderMaterial({
          side: THREE.BackSide,
          transparent: true,
          depthWrite: false,
          fog: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uAtmoCol: { value: new THREE.Color(env.atmo || 0x5cb4ff) },
            uSunCol:  { value: new THREE.Color(env.sun || 0xffe6c0) },
            uSunDir:  { value: sunDir }
          },
          vertexShader: [
            'varying vec3 vWorldNormal;',
            'varying vec3 vWorldPos;',
            'void main() {',
            '  vec4 wp = modelMatrix * vec4(position, 1.0);',
            '  vWorldPos = wp.xyz;',
            '  vWorldNormal = normalize(mat3(modelMatrix) * normal);',
            '  gl_Position = projectionMatrix * viewMatrix * wp;',
            '}'
          ].join('\n'),
          fragmentShader: [
            'uniform vec3 uAtmoCol;',
            'uniform vec3 uSunCol;',
            'uniform vec3 uSunDir;',
            'varying vec3 vWorldNormal;',
            'varying vec3 vWorldPos;',
            'void main() {',
            '  vec3 n = normalize(vWorldNormal);',
            '  vec3 v = normalize(cameraPosition - vWorldPos);',
            '  float ndv = abs(dot(n, v));',
            '  float rim = pow(smoothstep(0.0, 0.36, ndv), 2.2) * (1.0 - smoothstep(0.36, 0.74, ndv));',
            '  float sunSide = 0.55 + 0.45 * max(dot(n, uSunDir), 0.0);',
            '  vec3 col = mix(uAtmoCol, uSunCol, 0.26 * max(dot(n, uSunDir), 0.0));',
            '  gl_FragColor = vec4(col * rim * sunSide * 0.64, rim * 0.58);',
            '}'
          ].join('\n')
        });
        var haloMesh = new THREE.Mesh(haloGeo, atmoHaloMat);
        haloMesh.frustumCulled = false;
        scene.add(haloMesh);
      })();

      var rng = (function (s) { return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })((hue * 77 + 13) >>> 0);
      cityGroup = buildCity(env, 36, rng, planet.landVertices);
      scene.add(cityGroup);

      /* 预分配大气再入/低空掠飞微尘层 */
      scene.add(buildAtmoDust(env, isMobile));

      /* 发达城市：sand3d 建筑群地标（使用预编译缓存） */
      if (manif === 'cyber_metropolis' && window.__cityGLB) {
        getParsedGLB('city', window.__cityGLB, { metal: 0.34, emis: 1.0 }, function (y) {
          if (!y || !active || !scene || !planet || mySession !== window.__sfSurfaceSession) return;
          y.scale.setScalar(72);
          var dir = sph(0.16, 1.18, 1).normalize();
          var R0 = planet.cfg.radius;
          var ground = R0 + 1.2;
          var lv = planet.landVertices || [];
          for (var li = 0; li < lv.length; li++) {
            var lp = lv[li].pos;
            if (lp.clone().normalize().dot(dir) > 0.994 && lp.length() > ground) ground = lp.length();
          }
          var anchor = dir.clone().multiplyScalar(ground - 0.25);
          y.position.copy(anchor);
          /* 基座朝上、正立面朝相机：+y=法线，+z=指向相机 */
          var camDir = sph(0, 1.12, 1).normalize();
          var t2c = camDir.clone().sub(dir.clone().multiplyScalar(camDir.dot(dir))).normalize();
          var rgt = new THREE.Vector3().crossVectors(dir, t2c).normalize();
          y.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(rgt, dir, t2c));
          scene.add(y);
          cityLandmark = y;
        });
      }

      /* 灾变废墟：sand3d 断裂纪念碑（使用预编译缓存） */
      if (manif === 'shattered_cataclysm' && window.__monumentGLB) {
        getParsedGLB('monument', window.__monumentGLB, { metal: 0.22, emis: 1.0 }, function (m) {
          if (!m || !active || !scene || !planet || mySession !== window.__sfSurfaceSession) return;
          m.scale.setScalar(150);
          var mp = sph(0.16, 1.12, 36 + 3);
          m.position.copy(mp);
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), mp.clone().normalize());
          scene.add(m);
        });
      }

      /* 星灵环境：sand3d 折光水晶簇地标（使用预编译缓存） */
      if (manif === 'protoss_crystal' && window.__crystalGLB) {
        getParsedGLB('crystal', window.__crystalGLB, { metal: 0.2, emis: 1.0 }, function (c) {
          if (!c || !active || !scene || !planet || mySession !== window.__sfSurfaceSession) return;
          c.scale.setScalar(26);
          /* 星灵的建筑是浮空的，错开相机轨迹悬停在前方侧翼 */
          var cp = sph(0.26, 1.06, 36 + 5.8);
          c.position.copy(cp);
          c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), cp.clone().normalize());
          scene.add(c);
          crystalGroup = c;
          crystalBase = cp.clone();

          /* 能量连接：主晶到周围三个悬浮点，柔光青色能量线 */
          var beamMat = new THREE.LineBasicMaterial({
            color: 0x66e0ff, transparent: true, opacity: 0.36,
            blending: THREE.AdditiveBlending, depthWrite: false
          });
          for (var bi = 0; bi < 3; bi++) {
            var ang = bi / 3 * Math.PI * 2;
            var top = cp.clone().add(new THREE.Vector3(Math.cos(ang) * 3.2, 1.8 + bi * 0.6, Math.sin(ang) * 3.2));
            var node = new THREE.Mesh(
              new THREE.OctahedronGeometry(0.38, 0),
              new THREE.MeshBasicMaterial({ color: 0x9beeff })
            );
            node.position.copy(top);
            scene.add(node);
            crystalNodes.push(node);
            var lg = new THREE.BufferGeometry().setFromPoints([cp, top]);
            var line = new THREE.Line(lg, beamMat);
            scene.add(line);
            crystalBeams.push(line);
          }
        });
      }

      /* 母舰：sand3d 建模，悬停在地表上方，舰艏朝前方（使用预编译缓存） */
      if (env.dock && window.__mothershipGLB) {
        getParsedGLB('mothership', window.__mothershipGLB, { metal: 0.32, emis: 1.0 }, function (ship) {
          if (!ship || !active || !scene || !planet || mySession !== window.__sfSurfaceSession) return;
          ship.scale.setScalar(70);
          var dir = sph(0.16, 1.12, 1).normalize();
          var R0 = planet.cfg.radius;
          /* 山体最高点抬到天上会脱离画面，钳到视线高度附近 */
          var ground = R0 + 1.2;
          var lv2 = planet.landVertices || [];
          for (var li2 = 0; li2 < lv2.length; li2++) {
            var lp2 = lv2[li2].pos;
            if (lp2.clone().normalize().dot(dir) > 0.994 && lp2.length() > ground) ground = lp2.length();
          }
          var pos = dir.clone().multiplyScalar(Math.min(ground + 2.4, R0 + 4.2));
          /* 舰体轴：glTF +y=舰背向上，+z=舰尾 → +z 背离相机，舰艏迎向镜头 */
          var camDir = sph(0, 1.12, 1).normalize();
          var t2c = camDir.clone().sub(dir.clone().multiplyScalar(camDir.dot(dir))).normalize();
          var back = t2c.clone().negate();
          var rgt = new THREE.Vector3().crossVectors(dir, back).normalize();
          ship.position.copy(pos);
          ship.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(rgt, dir, back));
          scene.add(ship);
          dockGroup = ship;
          dockBase = pos.clone();
          dockNormal = dir.clone();
          window.__shipLoaded = true;
        }, undefined, function (err) {
          if (window.console) console.warn('mothership.glb load failed', err);
        });
      }

      titleEl.textContent = (opts.name || '未命名星体');
      var envLine = env.label + ' · SURFACE FLIGHT';
      if (env.__buildStage > 0 && window.SFBuildup) {
        envLine += ' · ' + window.SFBuildup.stageLabel(opts);
      }
      container.querySelector('#sf-surface-env').textContent = envLine;

      container.style.opacity = '0';
      container.style.transition = 'opacity 0.9s ease-out';
      requestAnimationFrame(function () { if (container) container.style.opacity = '1'; });

      hintTimer = setTimeout(function () {
        dimHint();
      }, 5000);

      if (window.SFAmbience) window.SFAmbience.start(manif);
      triggerHaptic([16, 30, 18]);

      active = true;
      ascending = false;
      ascentStartT = 0;
      ascentStartAlt = ALT_LOW;
      curAlt = ALT_ENTRY;
      targetAlt = ALT_LOW;
      highOrbit = false;
      syncOrbitButtonLabel();
      autoTh = 0; userTh = 0; userPhi = 1.12;
      targetUserTh = 0; targetUserPhi = 1.12;
      velTh = 0; velPhi = 0; bankRoll = 0;
      lastT = 0; frameCount = 0;
      lastHudUpdateT = -1; lastAltText = ''; lastStageText = '';
      lastTapTs = 0;
      clearActivePointers();
      t0 = performance.now();
      if (typeof currentMode !== 'undefined') { try { currentMode = 'surface'; } catch (e) {} }
      window.currentMode = 'surface';
      frame();
      return true;
    },

    exit: function () {
      if (window.SFAmbience) window.SFAmbience.stop();
      if (ascentTimer) { clearTimeout(ascentTimer); ascentTimer = 0; }
      if (hintTimer) { clearTimeout(hintTimer); hintTimer = 0; }
      ascending = false;
      if (document.body && document.body.classList) {
        document.body.classList.remove('sf-surface-active');
      }
      if (!active) return;
      if (container) { container.style.transition = 'opacity .35s ease'; container.style.opacity = '0'; }
      active = false;
      window.__sfSurfaceSession = (window.__sfSurfaceSession || 0) + 1;
      if (window.__sfSurfaceResize) {
        window.removeEventListener('resize', window.__sfSurfaceResize);
        window.__sfSurfaceResize = null;
      }
      cancelAnimationFrame(raf);
      raf = 0;

      /* 彻底释放 scene 内所有非 GLB 缓存共享的 BufferGeometry、Material 与 Texture，
         防止多次进出地表在移动端累积 GPU 显存泄漏，同时保护 _glbCache 原型。 */
      if (scene) {
        disposeScene(scene);
      }
      if (renderer) {
        try {
          if (renderer.renderLists && typeof renderer.renderLists.dispose === 'function') {
            renderer.renderLists.dispose();
          }
          renderer.dispose();
          renderer.forceContextLoss();
        } catch (e) {}
      }
      if (boundCv) {
        if (handlers) {
          boundCv.removeEventListener('pointerdown', handlers.down);
          boundCv.removeEventListener('pointermove', handlers.move);
          boundCv.removeEventListener('pointerup', handlers.up);
          boundCv.removeEventListener('pointercancel', handlers.up);
          boundCv.removeEventListener('wheel', handlers.wheel);
        }
        if (contextLostHandler) {
          boundCv.removeEventListener('webglcontextlost', contextLostHandler, false);
        }
      }
      clearActivePointers();
      boundCv = null; handlers = null; contextLostHandler = null;
      oceanMesh = null; oceanBase = null; oceanInvLen = null; dockGroup = null;
      cityLandmark = null; dockBase = null; dockNormal = null;
      skyMat = null; atmoHaloMat = null; dustMat = null; dustPoints = null;
      crystalGroup = null; crystalBase = null; crystalNodes = []; crystalBeams = [];
      renderer = null; scene = null; camera = null; planet = null; cityGroup = null;
      curEnv = null; titleEl = null; stageEl = null; altEl = null;
      viewBtnEl = null; exitBtnEl = null; hintEl = null;
      removeUI();
      if (typeof currentMode !== 'undefined') { try { currentMode = 'cruise'; } catch (e) {} }
      window.currentMode = 'cruise';
    },

    toggle: function (opts) {
      if (active) this.exit();
      else this.enter(opts);
    }
  };

  /* 近地走廊降轨交互；ESC 返回 */
  window.addEventListener('keydown', function (e) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'Escape' && window.SFSurface.isActive()) { requestAscentExit(); return; }
  });
})();
