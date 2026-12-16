
/* ============================================================
   地表飞行模式（Surface）
   从太空巡航下降到星球低空，贴着地表飞行。
   环境类型与星球形态 manif 绑定：原始生态 / 类地文明 / 发达城市 / 未来科技。
   复用 three.js LivingPlanet 地形与植被系统。
   巡航 frame() 在 currentMode !== 'cruise' 时直接 return，互不干扰。
   ============================================================ */
(function () {
  if (window.SFSurface) return;

  /* manif -> 地表环境。建筑种类与密度是文明等级的主要区别。 */
  var ENVS = {
    earth_egg:         { label: '类地文明',   preset: 'archipelago',  trees: 1500, buildings: 70,  kind: 'tower',   sky: 0x0d1a2a, fog: 0x1c2f42 },
    cyber_metropolis:  { label: '发达城市',   preset: 'monument',     trees: 90,   buildings: 200, kind: 'tower',   sky: 0x080b14, fog: 0x141a26 },
    protoss_crystal:   { label: '未来科技',   preset: 'alien',        trees: 260,  buildings: 60,  kind: 'crystal', sky: 0x140a26, fog: 0x241238 },
    zerg_biomorphic:   { label: '原始有机',   preset: 'forest',       trees: 1100, buildings: 26,  kind: 'cyst',    sky: 0x160a12, fog: 0x28141f },
    dune_arrakis:      { label: '荒漠戈壁',   preset: 'desert_oasis', trees: 70,   buildings: 12,  kind: 'rock',    sky: 0x241a10, fog: 0x3a2a18 },
    shattered_cataclysm:{ label: '灾变废墟',  preset: 'monument',     trees: 60,   buildings: 46,  kind: 'ruin',    sky: 0x140f0f, fog: 0x241a18 },
    super_storm:       { label: '雷暴云海外', preset: 'abyss',        trees: 40,   buildings: 8,   kind: 'rock',    sky: 0x0a1418, fog: 0x14242a },
    dark_void:         { label: '幽冥虚空',   preset: 'abyss',        trees: 30,   buildings: 10,  kind: 'crystal', sky: 0x0a0812, fog: 0x161024 },
    skimming_water:    { label: '水世界浅滩', preset: 'archipelago',  trees: 700,  buildings: 20,  kind: 'tower',   sky: 0x0c1a26, fog: 0x18303e, ocean: true, land: 0.14 },
    mothership_fleet:  { label: '工业船坞',   preset: 'monument',     trees: 120,  buildings: 120, kind: 'tower',   sky: 0x0a0e16, fog: 0x161e28, dock: true }
  };
  var DEFAULT_ENV = { label: '原始生态', preset: 'archipelago', trees: 1600, buildings: 0, kind: 'rock', sky: 0x0e1a24, fog: 0x1c2c38 };

  var oceanMesh = null, oceanBase = null, dockGroup = null;
  var crystalGroup = null, crystalBase = null, crystalNodes = [], crystalBeams = [];
  var cityLandmark = null, dockBase = null, dockNormal = null;
  var active = false, renderer = null, scene = null, camera = null,
      planet = null, cityGroup = null, raf = 0, t0 = 0,
      container = null, titleEl = null, curEnv = null;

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
    } catch(e) {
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
          getParsedGLB(item.key, item.b64, item.opt, function(){});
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

  /* 建筑：贴地表、法线对齐。文明等级靠它和树木密度区分。 */
  /* glTF 的 baseColor 是线性空间，本地表场景输出没开 sRGB，
     直接采样会比作者意图暗两档；金属度 1.0 又没有环境贴图就是纯黑。
     这里统一把颜色转回可见值、钳住金属度，并给自发光材质一点强度。 */
  function sfFixGLB(root, opt) {
    opt = opt || {};
    var metalCap = opt.metal !== undefined ? opt.metal : 0.38;
    var emis = opt.emis !== undefined ? opt.emis : 1.4;
    root.traverse(function (o) {
      if (!o.isMesh || !o.material) return;
      var mats = Array.isArray(o.material) ? o.material : [o.material];
      for (var i = 0; i < mats.length; i++) {
        var m = mats[i];
        /* 一个材质被多个网格共用，这里必须去重：
           convertLinearToSRGB 不是幂等操作，重复 N 次颜色会被推到纯白。 */
        if (m.__sfFixed) continue;
        m.__sfFixed = true;
        if (m.color && m.color.convertLinearToSRGB) m.color.convertLinearToSRGB();
        /* 自发光只受 intensity 控制，本身就是显示值，再转一次会全变白 */
        if (m.metalness !== undefined && m.metalness > metalCap) m.metalness = metalCap;
        if (m.roughness !== undefined && m.roughness < 0.26) m.roughness = 0.26;
        if (m.emissive && m.emissive.getHex() !== 0) m.emissiveIntensity = emis;
        m.needsUpdate = true;
      }
      o.frustumCulled = false;
    });
  }


  function buildCity(env, R, rng, landVertices) {
    var group = new THREE.Group();
    var up = new THREE.Vector3(0, 1, 0);
    /* 用地形实际顶点，建筑才立在地上；固定 R+4.2 会浮空或埋进山里 */
    var spots = (landVertices && landVertices.length) ? landVertices : null;
    function spotFor() {
      if (!spots) return null;
      return spots[Math.floor(rng() * spots.length)];
    }
    for (var i = 0; i < env.buildings; i++) {
      var u = rng() * Math.PI * 2, v = Math.acos(2 * rng() - 1);
      var n = new THREE.Vector3(Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u));
      var g, m;
      if (env.kind === 'tower') {
        var h = 1.5 + rng() * 5.5, w = 0.5 + rng() * 0.7;
        g = new THREE.BoxGeometry(w, h, w);
        m = new THREE.MeshStandardMaterial({
          color: new THREE.Color().setHSL(0.58, 0.18, 0.30 + rng() * 0.2),
          roughness: 0.6, metalness: 0.35,
          emissive: new THREE.Color().setHSL(0.55, 0.7, 0.10), flatShading: true
        });
      } else if (env.kind === 'crystal') {
        var hh = 2 + rng() * 5;
        g = new THREE.OctahedronGeometry(1, 0);
        m = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color().setHSL(0.54, 0.85, 0.6),
          roughness: 0.06, metalness: 0.1, clearcoat: 1,
          emissive: new THREE.Color().setHSL(0.54, 0.9, 0.24), flatShading: true
        });
        var mesh0 = new THREE.Mesh(g, m);
        mesh0.scale.set(0.8 + rng() * 0.6, hh, 0.8 + rng() * 0.6);
        var sp0 = spotFor();
        mesh0.position.copy(sp0 ? sp0.pos : n.clone().multiplyScalar(R + hh * 0.4 + 4));
        mesh0.quaternion.setFromUnitVectors(up, n);
        group.add(mesh0);
        continue;
      } else if (env.kind === 'cyst') {
        var cr = 0.8 + rng() * 1.4;
        g = new THREE.SphereGeometry(cr, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.6);
        m = new THREE.MeshStandardMaterial({
          color: new THREE.Color().setHSL(0.9, 0.7, 0.32),
          roughness: 0.5, emissive: new THREE.Color().setHSL(0.92, 0.8, 0.08), flatShading: true
        });
        var cm = new THREE.Mesh(g, m);
        var spc = spotFor();
        cm.position.copy(spc ? spc.pos : n.clone().multiplyScalar(R + 4.4));
        cm.quaternion.setFromUnitVectors(up, n);
        group.add(cm);
        continue;
      } else { /* rock / ruin */
        var rh = 0.8 + rng() * 2.4;
        g = new THREE.DodecahedronGeometry(rh * 0.6, 0);
        m = new THREE.MeshStandardMaterial({
          color: new THREE.Color().setHSL(0.08, 0.2, 0.26),
          roughness: 0.95, flatShading: true
        });
      }
      var mesh = new THREE.Mesh(g, m);
      var sp = spotFor();
      mesh.position.copy(sp ? sp.pos : n.clone().multiplyScalar(R + 4.2));
      mesh.quaternion.setFromUnitVectors(up, n);
      group.add(mesh);
    }
    return group;
  }

  function makeUI() {
    container = document.createElement('div');
    container.id = 'sf-surface-ui';
    container.style.cssText = 'position:fixed;inset:0;z-index:600;pointer-events:none;' +
      'font-family:var(--ui-mono,monospace);color:rgba(235,242,248,.85);';
    container.innerHTML =
      '<canvas id="sf-surface-canvas" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:auto"></canvas>' +
      '<div style="position:absolute;top:26px;left:0;right:0;text-align:center">' +
      '  <div style="font-size:9px;letter-spacing:.34em;opacity:.5">DESCENT · LOW ORBIT</div>' +
      '  <div id="sf-surface-title" style="font-size:20px;letter-spacing:.18em;margin-top:10px"></div>' +
      '  <div id="sf-surface-env" style="font-size:10px;letter-spacing:.26em;margin-top:8px;opacity:.65"></div>' +
      '</div>' +
      '<div style="position:absolute;bottom:26px;left:0;right:0;text-align:center;font-size:9px;letter-spacing:.26em;opacity:.5">' +
      '拖动转向 · ESC / 点击返回太空</div>';
    document.body.appendChild(container);
    titleEl = container.querySelector('#sf-surface-title');

    /* 拖拽转向：横向改经度、纵向改纬度。只监听地表 canvas。 */
    boundCv = container.querySelector('#sf-surface-canvas');
    handlers = {
      down: function (e) {
        dragging = true; dragMoved = false;
        dragX = e.clientX; dragY = e.clientY;
        if (boundCv.setPointerCapture) { try { boundCv.setPointerCapture(e.pointerId); } catch (err) {} }
      },
      move: function (e) {
        if (!dragging) return;
        var dx = e.clientX - dragX, dy = e.clientY - dragY;
        dragX = e.clientX; dragY = e.clientY;
        if (Math.abs(dx) + Math.abs(dy) > 2) dragMoved = true;
        userTh -= dx * 0.0045;
        userPhi -= dy * 0.0030;
        if (userPhi < 0.42) userPhi = 0.42;
        if (userPhi > 2.55) userPhi = 2.55;
      },
      up: function () { dragging = false; }
    };
    boundCv.addEventListener('pointerdown', handlers.down);
    boundCv.addEventListener('pointermove', handlers.move);
    boundCv.addEventListener('pointerup', handlers.up);
    boundCv.addEventListener('pointercancel', handlers.up);
    boundCv.style.touchAction = 'none';
  }

  function removeUI() {
    if (container && container.parentNode) container.parentNode.removeChild(container);
    container = null;
  }

  function frame() {
    if (!active) return;
    raf = requestAnimationFrame(frame);
    var t = (performance.now() - t0) / 1000;
    var dt = Math.min(0.05, Math.max(0.001, t - lastT));
    lastT = t;
    var R = planet.cfg.radius;
    /* 下降过渡：前 2.4 秒从高空 60 降到 9，ease-out。
       直接进入会硬切，没有"穿过大气层"的感觉。 */
    var sinceEnter = (performance.now() - t0) / 1000;
    var dp = Math.min(1, sinceEnter / 2.4);
    var ease = 1 - Math.pow(1 - dp, 3);
    var alt = 60 - (60 - 9.0) * ease;
    if (!dragging && dp >= 1) autoTh += dt * 0.055;
    var th = autoTh + userTh, ph = userPhi;

    /* 相机贴球面低空前进，up 取球面法线。
       视线指向「前方的地表」而不是同高度的水平线，
       否则上 2/3 屏幕是空的，地形全挤在底部一条。 */
    var pos = sph(th, ph, R + alt);
    var ahead = sph(th + 0.16, ph, R * 0.985);
    camera.position.copy(pos);
    camera.up.copy(pos).normalize();
    camera.lookAt(ahead);

    if (oceanMesh && oceanBase) {
      var op = oceanMesh.geometry.attributes.position;
      for (var oi = 0; oi < op.count; oi++) {
        var bx = oceanBase[oi * 3], by = oceanBase[oi * 3 + 1], bz = oceanBase[oi * 3 + 2];
        var w = Math.sin(t * 1.7 + bx * 0.32 + bz * 0.26) * 0.42
              + Math.sin(t * 2.6 + by * 0.4) * 0.18;
        var len = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
        var sc = (len + w) / len;
        op.setXYZ(oi, bx * sc, by * sc, bz * sc);
      }
      op.needsUpdate = true;
    }
    /* 星灵：水晶悬浮浮动，能量光束呼吸 */
    if (crystalGroup && crystalBase) {
      crystalGroup.position.y = crystalBase.y + Math.sin(t * 1.1) * 1.2;
      for (var ni = 0; ni < crystalNodes.length; ni++) {
        crystalNodes[ni].position.y = crystalBase.y + 3 + ni + Math.sin(t * 1.1 + ni) * 1.2;
        crystalNodes[ni].rotation.y = t * 0.8 + ni;
      }
      for (var li = 0; li < crystalBeams.length; li++) {
        crystalBeams[li].material.opacity = 0.35 + 0.25 * Math.sin(t * 2.2 + li * 1.3);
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
    if (planet) planet.update(t, 1 / 60);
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

      /* 地表也随时间生长：老星球更茂密，高建设度的星球更繁华。
         这条把「演化」和「建设」从卡片延伸到实景。 */
      env = Object.assign({}, env);
      if (opts.ts && window.SFEvolution) {
        var days = window.SFEvolution.days(opts);
        env.trees = Math.round(env.trees * (1 + Math.min(days * 0.04, 0.6)));
      }
      if (opts.focusAtBirth !== undefined && window.SFBuildup) {
        var stg = window.SFBuildup.stage(opts);
        env.buildings = Math.round(env.buildings + stg * 22);
        env.__buildStage = stg;
      }
      curEnv = env;
      var hue = opts.hue || 200;

      makeUI();
      var mySession = (window.__sfSurfaceSession = (window.__sfSurfaceSession || 0) + 1);
      var cv = container.querySelector('#sf-surface-canvas');
      try {
        renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: false });
      } catch (eGl) {
        if (window.console) console.warn('[SFSurface] WebGLRenderer init failed:', eGl);
        removeUI();
        return false;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      try {
        cv.addEventListener('webglcontextlost', function (ev) {
          ev.preventDefault();
          if (active) window.SFSurface.exit();
        }, false);
      } catch (_) {}
      var _onSurfResize = function () {
        if (!active || !renderer || !camera) return;
        var rw = Math.max(1, window.innerWidth), rh = Math.max(1, window.innerHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(rw, rh, false);
        camera.aspect = rw / rh;
        camera.updateProjectionMatrix();
      };
      window.__sfSurfaceResize = _onSurfResize;
      window.addEventListener('resize', _onSurfResize);

      scene = new THREE.Scene();

      /* Build 213 W2: 天空穹顶 —— 晨昏地平线渐变 + 高空星辰，替代原来的静态纯色背景。
         地平线一侧混入 fog 色（暖），天顶压暗，高空按 hash 撒星点；
         球半径 400 远大于相机所处的 R+9..R+60，保证相机始终在球内。 */
      (function () {
        var skyGeo = new THREE.SphereGeometry(400, 32, 24);
        var skyMat = new THREE.ShaderMaterial({
          side: THREE.BackSide,
          depthWrite: false,
          fog: false,
          uniforms: {
            uHorizon: { value: new THREE.Color(env.sky).offsetHSL(0, 0.02, 0.12) },
            uZenith: { value: new THREE.Color(env.sky).multiplyScalar(0.42) },
            uFog: { value: new THREE.Color(env.fog) },
            uStars: { value: 0.55 }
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
            'uniform float uStars;',
            'varying vec3 vDir;',
            'float skyHash(vec3 p) {',
            '  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);',
            '}',
            'void main() {',
            '  float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);',
            '  vec3 col = mix(uFog, uHorizon, smoothstep(0.40, 0.52, h));',
            '  col = mix(col, uZenith, smoothstep(0.52, 0.94, h));',
            '  vec3 q = floor(vDir * 220.0);',
            '  float star = step(0.9986, skyHash(q));',
            '  col += vec3(0.88, 0.94, 1.0) * star * smoothstep(0.62, 0.88, h) * uStars;',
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

      camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 800);

      scene.add(new THREE.AmbientLight(0xffffff, 0.55));
      var sun = new THREE.DirectionalLight(0xfff2dc, 1.15);
      sun.position.set(-70, 90, 60);
      scene.add(sun);
      var rim = new THREE.DirectionalLight(0x88aaff, 0.4);
      rim.position.set(60, -40, -70);
      scene.add(rim);
      /* 环境贴图在低端 GPU 上会产出过曝 cubemap，整屏泛白，不用；
         金属度已钳到 0.35 以下，漫反射足够支撑体积感。 */

      /* 地形：沿用 LivingPlanet，但关掉云层，否则低空会被云挡住 */
      var preset = G.Presets[env.preset] || G.Presets.archipelago;
      var cfg = {
        radius: 36, seed: (hue * 31 + 99) >>> 0, preset: env.preset,
        landRatio: (env.land !== undefined ? env.land : preset.landRatio), ruggedness: preset.ruggedness,
        treeCount: env.trees, monumentLevel: 0, faunaLevel: 0,
        cloudCoverage: 0, spinSpeed: 0, colors: preset.colors
      };
      planet = new G.LivingPlanet(scene, cfg);
      planet.build();
      if (planet.cloudsMesh) planet.cloudsMesh.visible = false;
      if (env.ocean && planet.oceanMesh) {
        oceanMesh = planet.oceanMesh;
        oceanMesh.material.roughness = 0.06;
        oceanMesh.material.metalness = 0.45;
        oceanMesh.material.clearcoat = 1.0;
        oceanMesh.material.opacity = 0.92;
        /* Build 213 W2: 海岸焦散（复用 W1 在 PLANET_FRAG 验证过的 caustic 公式）。
           用 onBeforeCompile 注入，不重建材质、不改地形生成链。
           注意：下面所有 \n 都必须是 JS 转义序列，不能写成真实换行（上一版就死在这里）。 */
        (function (mat) {
          mat.onBeforeCompile = function (shader) {
            shader.uniforms.uCausticTime = { value: 0 };
            shader.vertexShader = shader.vertexShader
              .replace('#include <common>', '#include <common>\nvarying vec3 vCausticWorld;')
              .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvCausticWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
            shader.fragmentShader = shader.fragmentShader
              .replace('#include <common>', '#include <common>\nuniform float uCausticTime;\nvarying vec3 vCausticWorld;')
              .replace('#include <dithering_fragment>', '#include <dithering_fragment>\nfloat cWave = sin(vCausticWorld.x * 26.0 + uCausticTime * 1.6) * sin(vCausticWorld.z * 24.0 - uCausticTime * 1.25);\nfloat cCaustic = pow(max(0.0, cWave), 3.0);\ngl_FragColor.rgb += vec3(0.34, 0.58, 0.74) * cCaustic * 0.38;');
            mat.userData.causticShader = shader;
          };
          mat.needsUpdate = true;
        })(oceanMesh.material);
        oceanBase = oceanMesh.geometry.attributes.position.array.slice(0);
      }
      if (planet.atmosphereMesh) planet.atmosphereMesh.visible = false;

      var rng = (function (s) { return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })((hue * 77 + 13) >>> 0);
      cityGroup = buildCity(env, 36, rng, planet.landVertices);
      scene.add(cityGroup);

      /* 发达城市：sand3d 建筑群地标（使用预编译缓存） */
      if (manif === 'cyber_metropolis' && window.__cityGLB) {
        getParsedGLB('city', window.__cityGLB, { metal: 0.34, emis: 1.0 }, function (y) {
          if (!y) return;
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
          if (!m) return;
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
          c.scale.setScalar(100);
          /* 星灵的建筑是浮空的，不是立在地上 */
          var cp = sph(0.16, 1.12, 36 + 9);
          c.position.copy(cp);
          c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), cp.clone().normalize());
          scene.add(c);
          crystalGroup = c;
          crystalBase = cp.clone();

          /* 能量连接：主晶到周围三个悬浮点，青色光束 */
          var beamMat = new THREE.LineBasicMaterial({
            color: 0x66e0ff, transparent: true, opacity: 0.55,
            blending: THREE.AdditiveBlending, depthWrite: false
          });
          for (var bi = 0; bi < 3; bi++) {
            var ang = bi / 3 * Math.PI * 2;
            var top = cp.clone().add(new THREE.Vector3(Math.cos(ang) * 6, 3 + bi, Math.sin(ang) * 6));
            var node = new THREE.Mesh(
              new THREE.OctahedronGeometry(0.8, 0),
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
      container.style.transition = 'opacity 1.1s ease';
      requestAnimationFrame(function () { if (container) container.style.opacity = '1'; });

      if (window.SFAmbience) window.SFAmbience.start(manif);
      active = true;
      autoTh = 0; userTh = 0; userPhi = 1.12; lastT = 0; dragging = false;
      t0 = performance.now();
      if (typeof currentMode !== 'undefined') { try { currentMode = 'surface'; } catch (e) {} }
      window.currentMode = 'surface';
      frame();
      return true;
    },

    exit: function () {
      if (window.SFAmbience) window.SFAmbience.stop();
      if (!active) return;
      if (container) { container.style.transition = 'opacity .35s ease'; container.style.opacity = '0'; }
      active = false;
      window.__sfSurfaceSession = (window.__sfSurfaceSession || 0) + 1;
      if (window.__sfSurfaceResize) {
        window.removeEventListener('resize', window.__sfSurfaceResize);
        window.__sfSurfaceResize = null;
      }
      cancelAnimationFrame(raf);
      if (renderer) {
        try { renderer.dispose(); renderer.forceContextLoss(); } catch (e) {}
      }
      if (boundCv && handlers) {
        boundCv.removeEventListener('pointerdown', handlers.down);
        boundCv.removeEventListener('pointermove', handlers.move);
        boundCv.removeEventListener('pointerup', handlers.up);
        boundCv.removeEventListener('pointercancel', handlers.up);
      }
      boundCv = null; handlers = null;
      oceanMesh = null; oceanBase = null; dockGroup = null;
      crystalGroup = null; crystalBase = null; crystalNodes = []; crystalBeams = [];
      renderer = null; scene = null; camera = null; planet = null; cityGroup = null;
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
    if (e.key === 'Escape' && window.SFSurface.isActive()) { window.SFSurface.exit(); return; }
  });
})();

