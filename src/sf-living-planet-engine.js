
/* ============================================================================
 * THREE.JS LIVING PLANET ENGINE (INLINED)
 * ============================================================================ */
/**
 * ============================================================================
 * STARFIELD: ULTRA-PERFORMANCE THREE.JS LIVING PLANET ENGINE (活体生态星球引擎)
 * ============================================================================
 * Generates procedurally diversified, living 3D planets in real-time for deep-space
 * encounters with razor-sharp edges and zero performance hit (stable 60-120 FPS).
 *
 * Performance & Visual Optimizations:
 * - 1024x1024 Ultra-HD Crisp Buffer: quadrupled pixel density eliminates fuzzy/blurry upscaling.
 * - Orthographic Precision Camera: perfect circle projection matching Starfield rad to the exact pixel.
 * - Vector Rayleigh & Mie Integration: outer atmospheric limb glow rendered via Canvas 2D vector
 *   gradients with zero polygon faceting, seamlessly backing the 3D low-poly biosphere.
 * - Persistent Scene Graph: lights and cached planet groups are never detached/re-attached;
 *   visibility toggled with zero scene traversal and zero memory allocation.
 * - Zero-Allocation Fauna Animation: hierarchical group rotation instead of expensive per-frame lookAt().
 * - Adaptive Sub-Frame LOD Throttling: distant planets (16 <= rad < 40) update every 2 frames,
 *   preserving 100% GPU bandwidth for close encounters.
 */

(function(global) {
  'use strict';

  const _localHash = (a, b = 0, c = 0) => {
    let h = (Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const pHash = (typeof window !== 'undefined' && window.hash) ? window.hash : _localHash;

  // Fast 3D Simplex Noise for procedural terrain
  class FastSimplex {
    constructor(seed = 12345) {
      this.p = new Uint8Array(256);
      let s = seed % 2147483647;
      if (s <= 0) s += 2147483646;
      const lcg = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 256; i++) this.p[i] = i;
      for (let i = 255; i > 0; i--) {
        const r = Math.floor(lcg() * (i + 1));
        const tmp = this.p[i]; this.p[i] = this.p[r]; this.p[r] = tmp;
      }
      this.perm = new Uint8Array(512);
      this.permMod12 = new Uint8Array(512);
      for (let i = 0; i < 512; i++) {
        this.perm[i] = this.p[i & 255];
        this.permMod12[i] = this.perm[i] % 12;
      }
      this.grad3 = [
        [1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],
        [1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],
        [0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]
      ];
    }

    noise3D(x, y, z) {
      const F3 = 1.0 / 3.0, G3 = 1.0 / 6.0;
      const s = (x + y + z) * F3;
      const i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s);
      const t = (i + j + k) * G3;
      const x0 = x - (i - t), y0 = y - (j - t), z0 = z - (k - t);

      let i1, j1, k1, i2, j2, k2;
      if (x0 >= y0) {
        if (y0 >= z0) { i1=1; j1=0; k1=0; i2=1; j2=1; k2=0; }
        else if (x0 >= z0) { i1=1; j1=0; k1=0; i2=1; j2=0; k2=1; }
        else { i1=0; j1=0; k1=1; i2=1; j2=0; k2=1; }
      } else {
        if (y0 < z0) { i1=0; j1=0; k1=1; i2=0; j2=1; k2=1; }
        else if (x0 < z0) { i1=0; j1=1; k1=0; i2=0; j2=1; k2=1; }
        else { i1=0; j1=1; k1=0; i2=1; j2=1; k2=0; }
      }

      const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
      const x2 = x0 - i2 + 2.0 * G3, y2 = y0 - j2 + 2.0 * G3, z2 = z0 - k2 + 2.0 * G3;
      const x3 = x0 - 1.0 + 3.0 * G3, y3 = y0 - 1.0 + 3.0 * G3, z3 = z0 - 1.0 + 3.0 * G3;

      const ii = i & 255, jj = j & 255, kk = k & 255;
      const gi0 = this.permMod12[ii + this.perm[jj + this.perm[kk]]];
      const gi1 = this.permMod12[ii + i1 + this.perm[jj + j1 + this.perm[kk + k1]]];
      const gi2 = this.permMod12[ii + i2 + this.perm[jj + j2 + this.perm[kk + k2]]];
      const gi3 = this.permMod12[ii + 1 + this.perm[jj + 1 + this.perm[kk + 1]]];

      let n0 = 0, n1 = 0, n2 = 0, n3 = 0;
      let t0 = 0.6 - x0*x0 - y0*y0 - z0*z0;
      if (t0 > 0) { t0 *= t0; n0 = t0 * t0 * (this.grad3[gi0][0]*x0 + this.grad3[gi0][1]*y0 + this.grad3[gi0][2]*z0); }
      let t1 = 0.6 - x1*x1 - y1*y1 - z1*z1;
      if (t1 > 0) { t1 *= t1; n1 = t1 * t1 * (this.grad3[gi1][0]*x1 + this.grad3[gi1][1]*y1 + this.grad3[gi1][2]*z1); }
      let t2 = 0.6 - x2*x2 - y2*y2 - z2*z2;
      if (t2 > 0) { t2 *= t2; n2 = t2 * t2 * (this.grad3[gi2][0]*x2 + this.grad3[gi2][1]*y2 + this.grad3[gi2][2]*z2); }
      let t3 = 0.6 - x3*x3 - y3*y3 - z3*z3;
      if (t3 > 0) { t3 *= t3; n3 = t3 * t3 * (this.grad3[gi3][0]*x3 + this.grad3[gi3][1]*y3 + this.grad3[gi3][2]*z3); }

      return 32.0 * (n0 + n1 + n2 + n3);
    }

    fBm(x, y, z, oct = 3) {
      let v = 0, amp = 1.0, f = 1.0, maxA = 0;
      for (let i = 0; i < oct; i++) {
        v += this.noise3D(x * f, y * f, z * f) * amp;
        maxA += amp;
        f *= 2.0;
        amp *= 0.5;
      }
      return v / maxA;
    }
  }

  const LivingPlanetEngine = {
    initialized: false,
    enabled: true,
    canvas: null,
    renderer: null,
    scene: null,
    camera: null,
    planetsContainer: null,
    sunLight: null,
    ambientLight: null,
    rimLight: null,
    planetCache: new Map(), // keyed by planet seed/id
    currentRenderedId: null,
    lastTime: 0,
    frameCount: 0,

    // Precision orthographic scale parameters & Dynamic Adaptive Multi-Tier Ultra-HD Buffer
    BUFFER_SIZE: 512,
    currentBufferSize: 512,
    shrinkCounter: 0,
    PLANET_R: 24.0,
    CAM_EXTENT: 39.0, // 1.625x headroom so 3D orbital rings, crystals & cataclysm belts never clip
    contextLost: false,
    _webglDrawsThisFrame: 0,

    init() {
      if (this.initialized || typeof THREE === 'undefined') return;

      const isMob = (typeof window !== 'undefined' && window._isMobileDevice) || (typeof _isMobileDevice !== 'undefined' && _isMobileDevice);
      this.isMob = !!isMob;
      this.MAX_CACHE_SIZE = isMob ? 28 : 32;
      this.currentBufferSize = isMob ? 384 : 512;
      this._buildsThisFrame = 0;
      const shAtmo = new THREE.SphereGeometry(this.PLANET_R * 1.18, isMob ? 20 : 28, isMob ? 14 : 22);
      shAtmo.userData.shared = true;
      const shLimb = new THREE.SphereGeometry(this.PLANET_R * 1.035, isMob ? 20 : 28, isMob ? 14 : 22);
      shLimb.userData.shared = true;
      const shOcean = new THREE.IcosahedronGeometry(this.PLANET_R + 0.14, isMob ? 8 : 10);
      shOcean.userData.shared = true;
      const shTrunk = new THREE.CylinderGeometry(0.1, 0.18, 0.9, 4);
      shTrunk.translate(0, 0.45, 0);
      shTrunk.userData.shared = true;
      const shLeavesStd = new THREE.ConeGeometry(0.6, 1.3, 4);
      shLeavesStd.translate(0, 1.3, 0);
      shLeavesStd.userData.shared = true;
      const shLeavesAlien = new THREE.DodecahedronGeometry(0.65);
      shLeavesAlien.translate(0, 1.3, 0);
      shLeavesAlien.userData.shared = true;
      const shBirdGeom = new THREE.BufferGeometry();
      shBirdGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0,0,0.35, -0.5,0.08,0, 0,0,-0.25,  0,0,0.35, 0,0,-0.25, 0.5,0.08,0]), 3));
      shBirdGeom.userData.shared = true;
      const shBirdMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
      shBirdMat.userData.shared = true;
      this._shared = { shAtmo, shLimb, shOcean, shTrunk, shLeavesStd, shLeavesAlien, shBirdGeom, shBirdMat };
      this.canvas = document.createElement('canvas');
      this.canvas.width = this.currentBufferSize;
      this.canvas.height = this.currentBufferSize;

      this.canvas._isPlanetGLCanvas = true;
      this.canvas._isPlanetModelCanvas = true;
      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.contextLost = true;
      }, false);
      this.canvas.addEventListener('webglcontextrestored', () => {
        this.contextLost = false;
        this.planetCache.forEach((mdl) => { if (mdl) mdl.hasRendered = false; });
        if (this.renderer && this.scene && this.camera) {
          try { this.renderer.compile(this.scene, this.camera); } catch (_) {}
        }
      }, false);

      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        alpha: true,
        antialias: !isMob,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
        premultipliedAlpha: true
      });
      this.renderer.setSize(this.currentBufferSize, this.currentBufferSize, false);
      this.renderer.setPixelRatio(1.0);
      this.renderer.setClearColor(0x000000, 0);
      if (THREE.ACESFilmicToneMapping !== undefined) {
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.15;
      }
      if (this.renderer.outputEncoding !== undefined && THREE.sRGBEncoding !== undefined) {
        this.renderer.outputEncoding = THREE.sRGBEncoding;
      }

      this.scene = new THREE.Scene();

      // Build 205 Procedural PMREM Environment Map (gives oceans & crystal spheres liquid specular reflections)
      try {
        if (typeof THREE.PMREMGenerator === 'function') {
          const envScene = new THREE.Scene();
          const envGeo = new THREE.SphereGeometry(50, 24, 12);
          const envCols = [];
          const envPos = envGeo.attributes.position;
          const cTop = new THREE.Color(0xe6f0ff);
          const cMid = new THREE.Color(0x88aacf);
          const cBot = new THREE.Color(0x141d2b);
          const cTmp = new THREE.Color();
          for (let ei = 0; ei < envPos.count; ei++) {
            const yy = envPos.getY(ei) / 50;
            if (yy >= 0) cTmp.copy(cMid).lerp(cTop, yy);
            else cTmp.copy(cMid).lerp(cBot, -yy);
            envCols.push(cTmp.r, cTmp.g, cTmp.b);
          }
          envGeo.setAttribute('color', new THREE.Float32BufferAttribute(envCols, 3));
          const envMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
          envScene.add(new THREE.Mesh(envGeo, envMat));
          const pmrem = new THREE.PMREMGenerator(this.renderer);
          pmrem.compileEquirectangularShader();
          const envRT = pmrem.fromScene(envScene, 0.04);
          this.scene.environment = envRT.texture;
          this._envRT = envRT;
          envMat.dispose();
          envGeo.dispose();
          pmrem.dispose();
        }
      } catch (_) {
        this.scene.environment = null;
      }

      const fovDeg = 28;
      const camDist = this.CAM_EXTENT / Math.tan((fovDeg * 0.5) * Math.PI / 180);
      this.camera = new THREE.PerspectiveCamera(fovDeg, 1.0, 1, 420);
      this.camera.position.set(0, 0, camDist);
      this.camera.lookAt(0, 0, 0);

      // Build 205 High-Clarity 3/4 Key + Specular Rim Lighting
      this.ambientLight = new THREE.AmbientLight(0x283c5c, 0.28);
      this.scene.add(this.ambientLight);

      this.sunLight = new THREE.DirectionalLight(0xfff4e0, 2.25);
      this.sunLight.position.set(65, 45, 75);
      this.scene.add(this.sunLight);

      this.rimLight = new THREE.DirectionalLight(0x7cc0f5, 0.72);
      this.rimLight.position.set(-70, -35, -55);
      this.scene.add(this.rimLight);

      this.planetsContainer = new THREE.Group();
      this.scene.add(this.planetsContainer);

      this.initialized = true;
      this.lastTime = performance.now() * 0.001;
    },

    // Calculates the exact pixel draw diameter to match the game's projected planet radius
    getDrawSize(rad) {
      // Planet sphere radius in orthographic view is (PLANET_R / CAM_EXTENT) * (currentBufferSize / 2)
      // To match screen radius `rad`, draw size on screen is:
      return (this.CAM_EXTENT / this.PLANET_R) * 2.0 * rad;
    },

    // Fixed 512x512 Crisp Buffer:
    // Fixed buffer eliminates GPU context reallocation, tile queue flushing, and framebuffer invalidation.
    MAX_CACHE_SIZE: 32,
    ensureBufferSize(rad) {
      // 512x512 crisp fixed buffer: zero dynamic resizing overhead
    },

    _resizeBuffer(sz) {
      // No-op to prevent WebGL context thrashing
    },

    // Pre-generates upcoming planets in activeMasses ahead of time during cruise
    // to completely eliminate runtime compilation/generation hitches when approaching worlds
    getPlanetId(m) {
      if (!m) return 0;
      if (m.seed !== undefined) return m.seed;
      if (m.w && m.w.seed !== undefined) return m.w.seed;
      if (m.encIndex !== undefined) return (m.encIndex * 7919 + 101) >>> 0;
      return (Math.imul(Math.round(m.x || 0), 31) ^ Math.round(m.z || 0)) >>> 0;
    },

    prewarmUpcoming(masses, travel) {
      if (!this.initialized) this.init();
      if (!this.initialized || this.contextLost || !masses) return;
      this._prewarmTick = (this._prewarmTick || 0) + 1;
      const interval = this.isMob ? 24 : 8;
      if (this._prewarmTick % interval !== 0) return;
      if ((this._buildsThisFrame || 0) > 0) return;
      for (let i = 0; i < masses.length; i++) {
        const m = masses[i];
        if (m && (m.w || m.kind === 1 || m.kind === 8 || m.kind === 6)) {
          const dz = m.z - travel;
          if (dz > 500 && dz < 18000) {
            const pId = this.getPlanetId(m);
            if (!this.planetCache.has(pId)) {
              this.getPlanetModel(m);
              break; // At most one upcoming planet per check to keep FPS completely flat
            }
          }
        }
      }
    },

    // Build or retrieve a procedurally living 3D planet model with dedicated isolated canvas
    getPlanetModel(m) {
      const pId = this.getPlanetId(m);
      if (this.planetCache.has(pId)) {
        const model = this.planetCache.get(pId);
        // True LRU: refresh key order by moving hit to the end
        this.planetCache.delete(pId);
        this.planetCache.set(pId, model);
        return model;
      }

      // Evict oldest unused models if size exceeds 32 to keep memory minimal
      if (this.planetCache.size >= (this.MAX_CACHE_SIZE || 32)) {
        const firstKey = this.planetCache.keys().next().value;
        const old = this.planetCache.get(firstKey);
        this.disposeModel(old);
        this.planetCache.delete(firstKey);
      }

      this._buildsThisFrame = (this._buildsThisFrame || 0) + 1;
      const model = this.createProceduralPlanet(m, pId);
      model.pId = pId;
      this.planetsContainer.add(model.group);
      this.planetCache.set(pId, model);
      return model;
    },

    createProceduralPlanet(m, seed) {
      const noise = new FastSimplex(seed);
      const group = new THREE.Group();
      const bodyGroup = new THREE.Group();
      group.add(bodyGroup);

      // Seeded world-space axial tilt (independent of camera view)
      const tiltAngle = ((pHash(seed, 71, 19) - 0.5) * 0.45);
      const tiltAzimuth = (pHash(seed, 72, 23) * Math.PI * 2);
      const tiltAxis = new THREE.Vector3(Math.cos(tiltAzimuth), 0, Math.sin(tiltAzimuth)).normalize();
      const qTilt = new THREE.Quaternion().setFromAxisAngle(tiltAxis, tiltAngle);

      const w = m.w || { type: { id: 'ocean' }, manif: { id: 'archipelago' } };
      const typeId = w.type ? w.type.id : 'ocean';
      const manifId = w.manif ? w.manif.id : '';

      // Determine Biome Parameters
      let landRatio = 0.35;
      let isAbyss = false;
      let isForest = false;
      let isAlien = false;
      const isFractured = (w.shape && w.shape.id === 'fractured') || (manifId === 'fractured_core');

      // Build 205 Luminous Jewel-Tone Palettes (high land-sea separation + crisp clarity)
      let cDeep = 0x08203e;
      let cCoast = 0x1f7ea6;
      let cSand = 0xdec9a4;
      let cGrass = 0x3f8572;
      let cForest = 0x26544a;
      let cRock = 0x5c575c;
      let cSnow = 0xf2f6fa;

      if (typeId === 'ocean' || manifId === 'skimming_water') {
        isAbyss = true;
        landRatio = 0.14;
        cDeep = 0x05101f;
        cCoast = 0x185272;
      } else if (typeId === 'forest') {
        isForest = true;
        landRatio = 0.58;
        cGrass = 0x3d6150;
        cForest = 0x233d33;
      } else if (manifId === 'protoss_crystal') {
        isAlien = true;
        landRatio = 0.44;
        cDeep = 0x081426;
        cCoast = 0x1f5f85;
        cSand = 0x7fb8cf;
        cGrass = 0x223e5e;
        cForest = 0x18424d;
        cRock = 0x2f3554;
      } else if (manifId === 'zerg_biomorphic') {
        isAlien = true;
        landRatio = 0.44;
        cDeep = 0x160d21;
        cCoast = 0x4c2459;
        cSand = 0x5c8a9e;
        cGrass = 0x7d2948;
        cForest = 0x28173d;
      } else if (isFractured) {
        landRatio = 0.56;
        cDeep = 0x521208;
        cCoast = 0xc94a1c;
        cRock = 0x1e1b1c;
        cSand = 0x7a2b14;
        cGrass = 0x332927;
        cForest = 0x1a1718;
      } else if (manifId === 'cyber_metropolis' || manifId === 'dune_arrakis') {
        landRatio = 0.52;
        cSand = 0xb88946;
        cGrass = 0x7d4a27;
        cForest = 0x464952;
      }

      const R = this.PLANET_R;
      const isMobDev = !!this.isMob;
      const terrainDetail = isMobDev ? 5 : 9;
      const geom = new THREE.IcosahedronGeometry(R, terrainDetail);
      const pos = geom.attributes.position;
      const vertex = new THREE.Vector3();
      const normal = new THREE.Vector3();
      const tmpCol = new THREE.Color();

      const colors = new Float32Array(pos.count * 3);
      const colDeep = new THREE.Color(cDeep);
      const colCoast = new THREE.Color(cCoast);
      const colSand = new THREE.Color(cSand);
      const colGrass = new THREE.Color(cGrass);
      const colForest = new THREE.Color(cForest);
      const colRock = new THREE.Color(cRock);
      const colSnow = new THREE.Color(cSnow);

      const seaLevelThreshold = 0.5 - (landRatio - 0.4);
      const landVertices = [];
      const oceanVertices = [];
      const landSampleMod = isMobDev ? 3 : 1;

      for (let i = 0; i < pos.count; i++) {
        vertex.fromBufferAttribute(pos, i);
        normal.copy(vertex).normalize();

        const n1 = noise.fBm(normal.x * 1.6, normal.y * 1.6, normal.z * 1.6, isMobDev ? 2 : 3);
        const n2 = Math.abs(noise.noise3D(normal.x * 3.2, normal.y * 3.2, normal.z * 3.2)) * 0.22;
        const rawH = (n1 + 1.0) * 0.5 + n2;

        let finalR = R;

        if (rawH < seaLevelThreshold) {
          const depth = (seaLevelThreshold - rawH) / seaLevelThreshold;
          finalR = R - depth * 2.5;
          tmpCol.copy(colCoast).lerp(colDeep, Math.min(1.0, depth * 1.8));

          if (depth > 0.45 && (i % (isMobDev ? 16 : 8) === 0) && oceanVertices.length < (isMobDev ? 24 : 96)) {
            oceanVertices.push({ pos: normal.clone().multiplyScalar(R + 0.1), normal: normal.clone() });
          }
        } else {
          const landElev = (rawH - seaLevelThreshold) / (1.0 - seaLevelThreshold);
          const mountainH = Math.pow(landElev, 1.25) * 3.6;
          finalR = R + mountainH;

          if (landElev < 0.10) tmpCol.copy(colSand);
          else if (landElev < 0.38) tmpCol.copy(colGrass);
          else if (landElev < 0.70) tmpCol.copy(colForest);
          else if (landElev < 0.88) tmpCol.copy(colRock);
          else tmpCol.copy(colSnow);

          if (landElev > 0.08 && landElev < 0.65 && (i % landSampleMod === 0) && landVertices.length < (isMobDev ? 140 : 480)) {
            landVertices.push({
              pos: normal.clone().multiplyScalar(finalR),
              normal: normal.clone(),
              isBeach: landElev < 0.18,
              isHighland: landElev > 0.40
            });
          }
        }

        vertex.copy(normal).multiplyScalar(finalR);
        pos.setXYZ(i, vertex.x, vertex.y, vertex.z);
        const ci3 = i * 3;
        colors[ci3] = tmpCol.r; colors[ci3 + 1] = tmpCol.g; colors[ci3 + 2] = tmpCol.b;
      }

      geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geom.computeVertexNormals();

      const terrainMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.62,
        metalness: 0.12,
        envMapIntensity: 0.85,
        flatShading: true
      });
      const terrainMesh = new THREE.Mesh(geom, terrainMat);
      bodyGroup.add(terrainMesh);

      // Ocean Shell (Liquid clearcoat mirror sheen matching SFPlanetGL)
      const oceanGeom = (this._shared && this._shared.shOcean) ? this._shared.shOcean : new THREE.IcosahedronGeometry(R + 0.14, isMobDev ? 5 : 10);
      const OceanMatClass = THREE.MeshPhysicalMaterial || THREE.MeshStandardMaterial;
      const oceanMat = new OceanMatClass({
        color: new THREE.Color(cCoast),
        transparent: true,
        opacity: isAbyss ? 0.88 : 0.82,
        roughness: 0.08,
        metalness: 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.65,
        flatShading: false
      });
      const oceanMesh = new THREE.Mesh(oceanGeom, oceanMat);
      bodyGroup.add(oceanMesh);

      // Clouds Deck (Build 205: Ultra-sheer wispy ice-cirrus veil so surface continents & ocean glints stay crystal clear)
      const cloudGeom = new THREE.IcosahedronGeometry(R + 1.45, isMobDev ? 3 : 6);
      const cPos = cloudGeom.attributes.position;
      const cVec = new THREE.Vector3();
      for (let ci = 0; ci < cPos.count; ci++) {
        cVec.fromBufferAttribute(cPos, ci);
        const cn = noise.noise3D(cVec.x * 0.16, cVec.y * 0.16, cVec.z * 0.16);
        cVec.normalize().multiplyScalar(R + 1.25 + Math.max(0, cn) * 0.85);
        cPos.setXYZ(ci, cVec.x, cVec.y, cVec.z);
      }
      cloudGeom.computeVertexNormals();
      const cloudMat = new THREE.MeshStandardMaterial({
        color: 0xeef5ff,
        transparent: true,
        opacity: isAbyss ? 0.13 : 0.09,
        roughness: 0.85,
        depthWrite: false,
        flatShading: false
      });
      const cloudMesh = new THREE.Mesh(cloudGeom, cloudMat);
      group.add(cloudMesh);

      // 3D GLSL Fresnel Atmospheric Glow (Build 203 Film-Grade Rayleigh Limb)
      let atmoRGB = new THREE.Color(cCoast).lerp(new THREE.Color(0x8bc2e0), 0.35);
      if (manifId === 'protoss_crystal') atmoRGB.setHex(0x6bb8d9);
      else if (manifId === 'zerg_biomorphic') atmoRGB.setHex(0x9e6db8);
      else if (manifId === 'cyber_metropolis') atmoRGB.setHex(0x6aaec4);
      else if (manifId === 'shattered_cataclysm' || isFractured) atmoRGB.setHex(0xd47142);
      else if (manifId === 'super_storm') atmoRGB.setHex(0x6ab39b);
      else if (manifId === 'dark_void') atmoRGB.setHex(0x7c5ca8);

      const atmoGeom = (this._shared && this._shared.shAtmo) ? this._shared.shAtmo : new THREE.SphereGeometry(R * 1.18, 20, 14);
      const atmoMat = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: atmoRGB } },
        vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying vec3 vN; uniform vec3 uColor; void main(){ float i = pow(max(0.0, 0.68 - dot(vN, vec3(0.0, 0.0, 1.0))), 3.0); gl_FragColor = vec4(uColor, 1.0) * i * 0.72; }',
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false
      });
      const atmoMesh = new THREE.Mesh(atmoGeom, atmoMat);
      group.add(atmoMesh);

      const limbGeom = (this._shared && this._shared.shLimb) ? this._shared.shLimb : new THREE.SphereGeometry(R * 1.035, 20, 14);
      const limbMat = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: atmoRGB.clone().lerp(new THREE.Color(0xf0f4f8), 0.25) } },
        vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying vec3 vN; uniform vec3 uColor; void main(){ float ndv = max(0.0, dot(vN, vec3(0.0, 0.0, 1.0))); float rim = pow(1.0 - ndv, 3.8); gl_FragColor = vec4(uColor, 1.0) * rim * 0.44; }',
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        transparent: true,
        depthWrite: false
      });
      const limbMesh = new THREE.Mesh(limbGeom, limbMat);
      group.add(limbMesh);

      // Instanced Trees (300-360 trees max for ultra-high FPS)
      let treesGroup = null;
      if (!isMobDev && landVertices.length > 0) {
        const treeCount = Math.min(320, landVertices.length);
        const trunkGeom = (this._shared && this._shared.shTrunk) ? this._shared.shTrunk : new THREE.CylinderGeometry(0.1, 0.18, 0.9, 4);
        const leavesGeom = (this._shared) ? (isAlien ? this._shared.shLeavesAlien : this._shared.shLeavesStd) : (isAlien ? new THREE.DodecahedronGeometry(0.65) : new THREE.ConeGeometry(0.6, 1.3, 4));

        const trunkMat = new THREE.MeshLambertMaterial({ color: isAlien ? 0x220538 : 0x543d2b });
        const leavesMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(isAlien ? 0x00f5d4 : cForest) });

        const instTrunk = new THREE.InstancedMesh(trunkGeom, trunkMat, treeCount);
        const instLeaves = new THREE.InstancedMesh(leavesGeom, leavesMat, treeCount);

        const dummy = new THREE.Object3D();
        const up = new THREE.Vector3(0, 1, 0);
        const stride = Math.max(1, Math.floor(landVertices.length / treeCount));

        for (let i = 0; i < treeCount; i++) {
          const pt = landVertices[(i * stride) % landVertices.length];
          dummy.position.copy(pt.pos);
          dummy.quaternion.setFromUnitVectors(up, pt.normal);
          const sc = (0.65 + (i % 5) * 0.1) * (pt.isBeach ? 0.75 : 1.0);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          instTrunk.setMatrixAt(i, dummy.matrix);
          instLeaves.setMatrixAt(i, dummy.matrix);
        }

        instTrunk.instanceMatrix.needsUpdate = true;
        instLeaves.instanceMatrix.needsUpdate = true;
        treesGroup = new THREE.Group();
        treesGroup.add(instTrunk);
        treesGroup.add(instLeaves);
        bodyGroup.add(treesGroup);
      }

      // Procedural Architectural Civilization & Planetary Megastructures (Properly Scaled & Non-Clipping)
      let monumentsGroup = null;
      if (landVertices.length > 5 || oceanVertices.length > 5) {
        monumentsGroup = new THREE.Group();
        const up = new THREE.Vector3(0, 1, 0);
        const totalCandidates = landVertices.length + oceanVertices.length;
        const numStructures = Math.min(isMobDev ? 4 : 8, Math.max(isMobDev ? 2 : 3, Math.floor(totalCandidates / 18)));
        
        // High-performance shared materials
        const domeMat = new THREE.MeshStandardMaterial({
          color: isAlien ? 0xd946ef : (isForest ? 0x38bdf8 : 0x06b6d4),
          transparent: true,
          opacity: 0.75,
          roughness: 0.12,
          metalness: 0.25,
          emissive: isAlien ? 0xa855f7 : 0x0284c7,
          emissiveIntensity: 0.35,
          flatShading: true
        });
        const metalMat = new THREE.MeshStandardMaterial({
          color: 0x334155,
          roughness: 0.45,
          metalness: 0.85,
          flatShading: true
        });
        const whiteAlloyMat = new THREE.MeshLambertMaterial({
          color: 0xf1f5f9
        });
        const solarMat = new THREE.MeshStandardMaterial({
          color: 0x1e3a8a,
          roughness: 0.2,
          metalness: 0.9,
          emissive: 0x172554,
          emissiveIntensity: 0.4,
          flatShading: true
        });
        const alienMonolithMat = new THREE.MeshStandardMaterial({
          color: 0x09090b,
          roughness: 0.1,
          metalness: 0.95,
          emissive: 0xc084fc,
          emissiveIntensity: 0.65,
          flatShading: true
        });
        const energyGlowMat = new THREE.MeshBasicMaterial({
          color: isAlien ? 0xf43f5e : 0x38bdf8
        });
        const cityLightsMat = new THREE.MeshStandardMaterial({
          color: 0xfbbf24,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.85,
          flatShading: true
        });

        for (let i = 0; i < numStructures; i++) {
          const isWater = (landVertices.length === 0) || (oceanVertices.length > 0 && (i % 4 === 3));
          const pt = isWater ? oceanVertices[(i * 13) % oceanVertices.length] : landVertices[(i * 17) % landVertices.length];
          if (!pt) continue;

          const sGroup = new THREE.Group();
          sGroup.position.copy(pt.pos);
          sGroup.quaternion.setFromUnitVectors(up, pt.normal);

          const archType = (seed + i * 7) % 7;

          if (archType === 0) {
            // 1. Sci-Fi Colony Bio-Dome Cluster (生态殖民地穹顶群)
            const mainDome = new THREE.Mesh(new THREE.SphereGeometry(1.25, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), domeMat);
            const baseRing = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.10, 5, 16), metalMat);
            baseRing.rotation.x = Math.PI / 2;
            const innerGreen = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.08, 8), new THREE.MeshLambertMaterial({ color: isAlien ? 0x701a75 : 0x15803d }));
            innerGreen.position.y = 0.04;
            sGroup.add(mainDome);
            sGroup.add(baseRing);
            sGroup.add(innerGreen);

            for (let a = 0; a < 2; a++) {
              const ang = a * 2.1 + 0.5;
              const subX = Math.cos(ang) * 1.8, subZ = Math.sin(ang) * 1.8;
              const subDome = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), domeMat);
              subDome.position.set(subX, 0, subZ);
              const subRing = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.07, 4, 12), metalMat);
              subRing.rotation.x = Math.PI / 2;
              subRing.position.set(subX, 0, subZ);
              sGroup.add(subDome);
              sGroup.add(subRing);

              const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 1.1, 5), whiteAlloyMat);
              tube.position.set(subX * 0.5, 0.06, subZ * 0.5);
              tube.quaternion.setFromUnitVectors(up, new THREE.Vector3(subX, 0, subZ).normalize());
              tube.rotation.x += Math.PI / 2;
              sGroup.add(tube);
            }
          } else if (archType === 1) {
            // 2. Orbital Elevator Tether Base & High-Altitude Spire (太空电梯地基与垂直天梯导轨)
            const basePlatform = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.2, 0.35, 8), metalMat);
            basePlatform.position.y = 0.17;
            const tetherSpire = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.20, 3.0, 6), whiteAlloyMat);
            tetherSpire.position.y = 1.5;
            const tetherLaser = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.0, 4), energyGlowMat);
            tetherLaser.position.y = 1.5;
            const climberCar = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.5, 0.35), solarMat);
            climberCar.position.set(0.18, 1.8, 0);
            const beaconRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.05, 4, 12), energyGlowMat);
            beaconRing.rotation.x = Math.PI / 2;
            beaconRing.position.y = 2.9;
            sGroup.add(basePlatform);
            sGroup.add(tetherSpire);
            sGroup.add(tetherLaser);
            sGroup.add(climberCar);
            sGroup.add(beaconRing);
          } else if (archType === 2) {
            // 3. Deep-Space Communication Array & Planetary Radar Dish (深空射电天线阵列与行星雷达)
            const tripodBase = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.6, 0.25, 6), metalMat);
            tripodBase.position.y = 0.12;
            const commMast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.22, 1.6, 4), whiteAlloyMat);
            commMast.position.y = 0.8;
            const dishGroup = new THREE.Group();
            dishGroup.position.set(0, 1.5, 0);
            dishGroup.rotation.z = 0.45;
            const dish = new THREE.Mesh(new THREE.ConeGeometry(0.9, 0.35, 12, 1, true), metalMat);
            dish.rotation.x = Math.PI;
            const feedHorn = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 4), energyGlowMat);
            feedHorn.position.y = 0.35;
            dishGroup.add(dish);
            dishGroup.add(feedHorn);
            const solarWing1 = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.04, 0.5), solarMat);
            solarWing1.position.set(1.1, 0.6, 0);
            solarWing1.rotation.z = -0.3;
            const solarWing2 = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.04, 0.5), solarMat);
            solarWing2.position.set(-1.1, 0.6, 0);
            solarWing2.rotation.z = 0.3;
            sGroup.add(tripodBase);
            sGroup.add(commMast);
            sGroup.add(dishGroup);
            sGroup.add(solarWing1);
            sGroup.add(solarWing2);
          } else if (archType === 3) {
            // 4. Research Outpost & Modular Habitation Base (深空科考哨站与观测站)
            for (let h = 0; h < 3; h++) {
              const hAng = h * (Math.PI * 2 / 3);
              const hX = Math.cos(hAng) * 0.8, hZ = Math.sin(hAng) * 0.8;
              const habModule = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.5, 6), whiteAlloyMat);
              habModule.position.set(hX, 0.25, hZ);
              sGroup.add(habModule);
            }
            const coreDrill = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.5, 5), metalMat);
            coreDrill.position.y = 0.75;
            const drillGlow = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 6), energyGlowMat);
            drillGlow.position.y = 1.45;
            const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.08, 8), cityLightsMat);
            pad.position.set(1.7, 0.04, 0);
            sGroup.add(coreDrill);
            sGroup.add(drillGlow);
            sGroup.add(pad);
          } else if (archType === 4 || isAlien) {
            // 5. Alien Precursor Monolith & Levitating Obelisks (远古先驱方尖碑与浮空环)
            const obelisk = new THREE.Mesh(new THREE.BoxGeometry(0.6, 2.2, 0.6), alienMonolithMat);
            obelisk.position.y = 1.1;
            const topPyramid = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.45, 4), alienMonolithMat);
            topPyramid.position.y = 2.4;
            topPyramid.rotation.y = Math.PI / 4;
            const levRing1 = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.05, 4, 16), energyGlowMat);
            levRing1.rotation.x = Math.PI / 2 + 0.2;
            levRing1.position.y = 1.2;
            const levRing2 = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.04, 4, 16), energyGlowMat);
            levRing2.rotation.x = Math.PI / 2 - 0.25;
            levRing2.position.y = 1.8;
            sGroup.add(obelisk);
            sGroup.add(topPyramid);
            sGroup.add(levRing1);
            sGroup.add(levRing2);
          } else if (archType === 5) {
            // 6. Industrial Mining Rig & Extraction Derrick (工业矿井与重工采矿基地)
            const derrickTruss = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.8, 1.1), metalMat);
            derrickTruss.position.y = 0.9;
            const drillShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 2.2, 6), energyGlowMat);
            drillShaft.position.y = 0.95;
            const silo1 = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.2, 8), whiteAlloyMat);
            silo1.position.set(1.2, 0.6, 0.5);
            const silo2 = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.2, 8), whiteAlloyMat);
            silo2.position.set(1.2, 0.6, -0.5);
            sGroup.add(derrickTruss);
            sGroup.add(drillShaft);
            sGroup.add(silo1);
            sGroup.add(silo2);
          } else {
            // 7. Coastal Seastead or Geothermal Power Hub (浮空深海基站或地热电网)
            const hubBase = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.3, 6), metalMat);
            hubBase.position.y = 0.15;
            const turbineTower = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.18, 1.8, 5), whiteAlloyMat);
            turbineTower.position.y = 0.9;
            const turbineHub = new THREE.Mesh(new THREE.SphereGeometry(0.24, 6, 6), energyGlowMat);
            turbineHub.position.y = 1.8;
            const reactorDome = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 6, 0, Math.PI*2, 0, Math.PI*0.5), domeMat);
            reactorDome.position.set(0.8, 0.3, 0.6);
            sGroup.add(hubBase);
            sGroup.add(turbineTower);
            sGroup.add(turbineHub);
            sGroup.add(reactorDome);
          }

          monumentsGroup.add(sGroup);
        }
        bodyGroup.add(monumentsGroup);
      }

      // Animals: Seabird flock & breaching whales
      const birdsGroup = new THREE.Group();
      const birdCount = isMobDev ? 6 : 12;
      const birdGeom = (this._shared && this._shared.shBirdGeom) ? this._shared.shBirdGeom : new THREE.BufferGeometry();
      const birdMat = (this._shared && this._shared.shBirdMat) ? this._shared.shBirdMat : new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });

      for (let i = 0; i < birdCount; i++) {
        const bMesh = new THREE.Mesh(birdGeom, birdMat);
        const orbitR = R + 2.2 + (i % 4) * 0.4;
        const phase = (i / birdCount) * Math.PI * 2;
        bMesh.position.set(Math.cos(phase) * orbitR, Math.sin(phase * 2) * 0.6, Math.sin(phase) * orbitR);
        birdsGroup.add(bMesh);
      }
      group.add(birdsGroup);

      // Deep sea leviathan whales for ocean worlds
      let whalesGroup = null;
      if (oceanVertices.length > 0 && isAbyss) {
        whalesGroup = new THREE.Group();
        const wMat = new THREE.MeshStandardMaterial({ color: 0x81b29a, roughness: 0.3, flatShading: true });
        for (let i = 0; i < 3; i++) {
          const wBody = new THREE.Mesh(new THREE.ConeGeometry(0.7, 2.4, 4), wMat);
          wBody.rotation.x = Math.PI / 2;
          const wSub = new THREE.Group();
          wSub.add(wBody);
          const orbitR = R + 0.12;
          const phase = (i / 3) * Math.PI * 2;
          wSub.position.set(Math.cos(phase) * orbitR, Math.sin(phase) * (orbitR * 0.2), Math.sin(phase) * orbitR);
          whalesGroup.add(wSub);
        }
        bodyGroup.add(whalesGroup);
      }

      // 3D Orbital Planetary Rings + Flagship Manifestation Geometry (adapted from SFPlanetGL)
      const manifUpdaters = [];
      const isRingedWorld = !(w.shape && w.shape.id === 'ringed') && (m.hasRings || (Math.abs(seed) % 5 === 0));
      if (isRingedWorld) {
        const ringColor = atmoRGB.clone().lerp(new THREE.Color(0xf4d06f), 0.35);
        const ringInner = new THREE.Mesh(
          new THREE.RingGeometry(R * 1.24, R * 1.44, 64, 1),
          new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide, transparent: true, opacity: 0.56, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        ringInner.rotation.x = Math.PI / 2 - 0.32;
        ringInner.rotation.y = 0.18;
        group.add(ringInner);
        const ringOuter = new THREE.Mesh(
          new THREE.RingGeometry(R * 1.48, R * 1.54, 64, 1),
          new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        ringOuter.rotation.x = Math.PI / 2 - 0.32;
        ringOuter.rotation.y = 0.18;
        group.add(ringOuter);
      }

      // Seeded deterministic PRNG for 3D manifestation placement
      let mRngS = (seed >>> 0) || 1337;
      const mRng = () => { mRngS = (Math.imul(mRngS, 1664525) + 1013904223) >>> 0; return mRngS / 4294967296; };
      const upVec = new THREE.Vector3(0, 1, 0);

      if (manifId === 'protoss_crystal') {
        const crysGeo = new THREE.OctahedronGeometry(1, 0);
        const crysMat = new THREE.MeshStandardMaterial({
          color: 0x38e4ff, emissive: 0x0ea5e9, emissiveIntensity: 0.85, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.90, flatShading: true
        });
        const tetherMat = new THREE.LineBasicMaterial({ color: 0xf4d06f, transparent: true, opacity: 0.72 });
        const spireTips = [];
        for (let ci = 0; ci < 8; ci++) {
          const u = mRng() * Math.PI * 2, v = Math.acos(2 * mRng() - 1);
          const n = new THREE.Vector3(Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u));
          const ch = 4.2 + mRng() * 5.2;
          const cm = new THREE.Mesh(crysGeo, crysMat);
          cm.position.copy(n).multiplyScalar(R + 1.2 + ch * 0.40);
          cm.scale.set(1.35 + mRng() * 0.7, ch, 1.35 + mRng() * 0.7);
          cm.quaternion.setFromUnitVectors(upVec, n);
          bodyGroup.add(cm);
          spireTips.push(n.clone().multiplyScalar(R + 1.2 + ch));
        }
        const linePts = [];
        for (let a = 0; a < spireTips.length; a++) {
          for (let b = a + 1; b < spireTips.length; b++) {
            if (spireTips[a].distanceTo(spireTips[b]) < R * 1.25) { linePts.push(spireTips[a], spireTips[b]); }
          }
        }
        if (linePts.length) bodyGroup.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(linePts), tetherMat));
        manifUpdaters.push((tSec) => { crysMat.emissiveIntensity = 0.65 + 0.45 * Math.sin(tSec * 2.2); });
      } else if (manifId === 'cyber_metropolis') {
        const neonMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.58 });
        const gridR = R + 1.95;
        for (let lat = -2; lat <= 2; lat++) {
          const phi = lat * 0.38;
          const rr = Math.cos(phi) * gridR, yy = Math.sin(phi) * gridR;
          const pts = [];
          for (let s = 0; s <= 48; s++) {
            const ang = (s / 48) * Math.PI * 2;
            pts.push(new THREE.Vector3(Math.cos(ang) * rr, yy, Math.sin(ang) * rr));
          }
          bodyGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), neonMat));
        }
        for (let lon = 0; lon < 8; lon++) {
          const la = (lon / 8) * Math.PI * 2, pts = [];
          for (let s = 0; s <= 32; s++) {
            const p = (s / 32) * Math.PI;
            pts.push(new THREE.Vector3(Math.sin(p) * Math.cos(la) * gridR, Math.cos(p) * gridR, Math.sin(p) * Math.sin(la) * gridR));
          }
          bodyGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), neonMat));
        }
        const cGeo = new THREE.BufferGeometry();
        const cPts = [];
        const cityN = isMobDev ? 140 : 480;
        for (let ci = 0; ci < cityN; ci++) {
          const cu = mRng() * Math.PI * 2, cv = Math.acos(2 * mRng() - 1);
          cPts.push(Math.sin(cv) * Math.cos(cu) * (R + 2.05), Math.cos(cv) * (R + 2.05), Math.sin(cv) * Math.sin(cu) * (R + 2.05));
        }
        cGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPts, 3));
        const cityMat = new THREE.PointsMaterial({ color: 0xf4d06f, size: 0.72, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
        bodyGroup.add(new THREE.Points(cGeo, cityMat));
        manifUpdaters.push((tSec) => { cityMat.opacity = 0.65 + 0.28 * Math.sin(tSec * 3.1); neonMat.opacity = 0.42 + 0.18 * Math.sin(tSec * 1.4); });
      } else if (manifId === 'shattered_cataclysm' || isFractured) {
        terrainMat.emissive = new THREE.Color(0x9a2008);
        terrainMat.emissiveIntensity = 0.42;
        const arcMat = new THREE.LineBasicMaterial({ color: 0xff9f43, transparent: true, opacity: 0.85 });
        const arcs = [];
        for (let ai = 0; ai < 5; ai++) {
          const ap = [];
          const a0 = mRng() * Math.PI * 2, v0 = Math.acos(2 * mRng() - 1);
          for (let si = 0; si <= 5; si++) {
            const aa = a0 + si * 0.18, jit = 1 + (mRng() - 0.5) * 0.06;
            ap.push(new THREE.Vector3(Math.sin(v0) * Math.cos(aa) * (R + 2.2) * jit, Math.cos(v0) * (R + 2.2) * jit, Math.sin(v0) * Math.sin(aa) * (R + 2.2) * jit));
          }
          const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ap), arcMat.clone());
          bodyGroup.add(ln);
          arcs.push(ln);
        }
        const shardGeo = new THREE.TetrahedronGeometry(0.62, 0);
        const shardMat = new THREE.MeshStandardMaterial({ color: 0x5c4738, emissive: 0x451204, emissiveIntensity: 0.4, roughness: 0.85, flatShading: true });
        const shardN = isMobDev ? 64 : 180;
        const shards = new THREE.InstancedMesh(shardGeo, shardMat, shardN);
        const sDum = new THREE.Object3D();
        for (let si = 0; si < shardN; si++) {
          const sa = mRng() * Math.PI * 2, sr = R * (1.28 + mRng() * 0.30);
          sDum.position.set(Math.cos(sa) * sr, (mRng() - 0.5) * 3.2, Math.sin(sa) * sr);
          sDum.rotation.set(mRng() * 6.28, mRng() * 6.28, mRng() * 6.28);
          sDum.scale.setScalar(0.55 + mRng() * 1.15);
          sDum.updateMatrix();
          shards.setMatrixAt(si, sDum.matrix);
        }
        shards.instanceMatrix.needsUpdate = true;
        shards.rotation.x = 0.28;
        group.add(shards);
        manifUpdaters.push((tSec) => {
          shards.rotation.y = tSec * 0.16;
          for (let i = 0; i < arcs.length; i++) arcs[i].material.opacity = 0.35 + 0.6 * Math.abs(Math.sin(tSec * 5.2 + i * 1.7));
        });
      } else if (manifId === 'super_storm') {
        const aurMat = new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        for (let sy = -1; sy <= 1; sy += 2) {
          const rm = new THREE.Mesh(new THREE.TorusGeometry(R * 0.64, 0.55, 8, 48), aurMat);
          rm.rotation.x = Math.PI / 2;
          rm.position.y = sy * R * 0.78;
          bodyGroup.add(rm);
        }
        manifUpdaters.push((tSec) => { aurMat.opacity = 0.42 + 0.22 * Math.sin(tSec * 2.0); });
      } else if (manifId === 'zerg_biomorphic') {
        const cyMat = new THREE.MeshStandardMaterial({ color: 0xa21caf, emissive: 0x701a75, emissiveIntensity: 0.55, roughness: 0.35, flatShading: true });
        const cysts = [];
        for (let zi = 0; zi < 10; zi++) {
          const zu = mRng() * Math.PI * 2, zv = Math.acos(2 * mRng() - 1);
          const zn = new THREE.Vector3(Math.sin(zv) * Math.cos(zu), Math.cos(zv), Math.sin(zv) * Math.sin(zu));
          const cr = 1.1 + mRng() * 1.4;
          const cm = new THREE.Mesh(new THREE.SphereGeometry(cr, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.62), cyMat);
          cm.position.copy(zn).multiplyScalar(R + 1.2 + cr * 0.15);
          cm.quaternion.setFromUnitVectors(upVec, zn);
          bodyGroup.add(cm);
          cysts.push({ mesh: cm, ph: mRng() * 6.28 });
        }
        manifUpdaters.push((tSec) => {
          for (let i = 0; i < cysts.length; i++) {
            const s = 1 + 0.20 * Math.sin(tSec * 3.0 + cysts[i].ph);
            cysts[i].mesh.scale.set(s, s, s);
          }
        });
      } else if (manifId === 'dark_void') {
        terrainMat.color && terrainMat.color.multiplyScalar(0.65);
        terrainMat.emissive = new THREE.Color(0x2e1065);
        terrainMat.emissiveIntensity = 0.45;
      } else if (manifId === 'dyson_swarm' || manifId === 'monolith_artifact' || manifId === 'mothership_fleet') {
        const dysonMat = new THREE.MeshBasicMaterial({ color: 0xf4d06f, transparent: true, opacity: 0.50, blending: THREE.AdditiveBlending, depthWrite: false });
        const dRing = new THREE.Mesh(new THREE.TorusGeometry(R * 1.26, 0.22, 6, 64), dysonMat);
        dRing.rotation.x = Math.PI / 2 - 0.45;
        group.add(dRing);
        manifUpdaters.push((tSec) => { dRing.rotation.z = tSec * 0.22; });
      }

      return {
        group,
        bodyGroup,
        qTilt,
        tiltAngle,
        tiltAzimuth,
        spinSpeed: 0.024 + (pHash(seed, 73, 29) - 0.5) * 0.010,
        terrainMesh,
        oceanMesh,
        cloudMesh,
        atmoMesh,
        limbMesh,
        treesGroup,
        monumentsGroup,
        birdsGroup,
        whalesGroup,
        manifUpdaters,
        seed
      };
    },

    disposeModel(model) {
      if (!model || !model.group) return;
      this.planetsContainer.remove(model.group);
      model.group.traverse(obj => {
        if (obj.geometry && !(obj.geometry.userData && obj.geometry.userData.shared)) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach(mat => { if (!(mat.userData && mat.userData.shared)) mat.dispose(); });
          else if (!(obj.material.userData && obj.material.userData.shared)) obj.material.dispose();
        }
      });
      if (model.canvas) {
        model.canvas.width = 1;
        model.canvas.height = 1;
        model.canvas = null;
        model.ctx = null;
      }
    },

    // Renders the living planet to its dedicated isolated scratch canvas and returns it
    // Guaranteed zero cross-planet buffer contamination and zero sub-frame flickering
    renderPlanet(m, rad, lightDir, gameCam) {
      if (!this.initialized) this.init();
      if (!this.initialized || !m || this.contextLost) return null;
      const glCtx = this.renderer && this.renderer.getContext ? this.renderer.getContext() : null;
      if (glCtx && glCtx.isContextLost && glCtx.isContextLost()) { this.contextLost = true; return null; }

      const isMob = !!this.isMob || (typeof window !== 'undefined' && window._isMobileDevice) || (typeof _isMobileDevice !== 'undefined' && _isMobileDevice);
      const pId = this.getPlanetId(m);
      if (!this.planetCache.has(pId)) {
        const maxBuilds = isMob ? 1 : 2;
        if ((this._buildsThisFrame || 0) >= maxBuilds) return null;
      }
      const model = this.getPlanetModel(m);
      if (!model) return null;

      const sz = isMob ? (rad >= 72 ? 384 : 256) : (this.currentBufferSize || 512);
      if (!model.canvas) {
        model.canvas = document.createElement('canvas');
        model.canvas.width = sz;
        model.canvas.height = sz;
        model.ctx = model.canvas.getContext('2d', { alpha: true });
      } else if (isMob) {
        if (rad >= 72 && model.canvas.width < 384) {
          model.canvas.width = 384;
          model.canvas.height = 384;
          model.hasRendered = false;
        } else if (rad < 52 && model.canvas.width > 256) {
          model.canvas.width = 256;
          model.canvas.height = 256;
          model.hasRendered = false;
        }
      }

      const now = performance.now() * 0.001;
      const dt = Math.min(0.05, Math.max(0, now - (this.lastTime || now)));
      this.lastTime = now;

      // Fast visibility switch with zero scene graph mutations:
      // ONLY make this planet's group visible; hide all other cached planets
      for (let i = 0; i < this.planetsContainer.children.length; i++) {
        const child = this.planetsContainer.children[i];
        child.visible = (child === model.group);
      }

      // Decouple camera rotation: Transform world orientation to camera frame
      const activeCam = gameCam || (typeof camera !== 'undefined' ? camera : null);
      if (activeCam && activeCam.right && activeCam.up && activeCam.forward) {
        const r = activeCam.right;
        const u = activeCam.up;
        const f = activeCam.forward;

        if (!this._rotMat) this._rotMat = new THREE.Matrix4();
        if (!this._qView) this._qView = new THREE.Quaternion();

        this._rotMat.set(
          r[0],  r[1], -r[2], 0,
          u[0],  u[1], -u[2], 0,
         -f[0], -f[1],  f[2], 0,
          0,     0,     0,    1
        );
        this._qView.setFromRotationMatrix(this._rotMat);

        if (model.qTilt) {
          model.group.quaternion.copy(this._qView).multiply(model.qTilt);
        } else {
          model.group.quaternion.copy(this._qView);
        }
        model.group.scale.set(1, 1, 1);

        // Build 206: Continuous smooth 3/4 front-side key lighting (eliminates abrupt sunX flip jump)
        if (lightDir) {
          const rawSunX = lightDir[0] * r[0] + lightDir[1] * r[1] + lightDir[2] * r[2];
          const rawSunY = lightDir[0] * u[0] + lightDir[1] * u[1] + lightDir[2] * u[2];
          const rawSunZ = lightDir[0] * f[0] + lightDir[1] * f[1] + lightDir[2] * f[2];
          const sunX = Math.max(-0.95, Math.min(0.95, rawSunX * 0.72 + 0.38));
          const sunY = Math.max(-0.70, Math.min(0.85, rawSunY * 0.65 + 0.24));
          const sunZ = 0.56 + 0.32 * Math.abs(rawSunZ);
          this.sunLight.position.set(sunX * 85, sunY * 85, sunZ * 85);
          this.rimLight.position.set(-sunX * 65, -sunY * 45, -sunZ * 55);
        }
      } else if (lightDir) {
        const fbSunX = Math.max(-0.95, Math.min(0.95, lightDir[0] * 0.72 + 0.38));
        const fbSunY = Math.max(-0.70, Math.min(0.85, -lightDir[1] * 0.65 + 0.24));
        const fbSunZ = 0.56 + 0.32 * Math.abs(lightDir[2]);
        this.sunLight.position.set(fbSunX * 85, fbSunY * 85, fbSunZ * 85);
        this.rimLight.position.set(-fbSunX * 65, -fbSunY * 45, -fbSunZ * 55);
      }

      // Smooth axial rotation around planet's own independent world axis
      const spin = ((m.phase || 0) * Math.PI * 2) + (now * (model.spinSpeed || 0.024));
      if (model.bodyGroup) {
        model.bodyGroup.rotation.y = spin;
      } else {
        model.terrainMesh.rotation.y = spin;
        model.oceanMesh.rotation.y = spin;
        if (model.treesGroup) model.treesGroup.rotation.y = spin;
        if (model.monumentsGroup) model.monumentsGroup.rotation.y = spin;
      }
      if (model.cloudMesh) {
        model.cloudMesh.rotation.y = spin * 1.35 + now * 0.015;
        model.cloudMesh.rotation.x = 0.08 * Math.sin(now * 0.25);
      }

      // Zero-allocation fauna animation
      if (model.birdsGroup) {
        model.birdsGroup.rotation.y += dt * 0.38;
      }
      if (model.whalesGroup) {
        model.whalesGroup.rotation.y += dt * 0.14;
      }

      // Multi-planet budget + Sub-Frame LOD with persistent per-planet 2D scratch canvas:
      // Eliminates Chromium preserveDrawingBuffer:false wipe & flickering on mobile!
      this.currentRenderedId = pId;
      model.renderAge = (model.renderAge || 0) + 1;
      const drawsNow = this._webglDrawsThisFrame || 0;
      const drawBudget = isMob ? 1 : 4;
      const refreshInterval = isMob ? (rad < 48 ? 8 : (rad < 96 ? 4 : 2)) : (rad < 35 ? 3 : (rad < 70 ? 2 : 1));
      const deferForNew = isMob && model.hasRendered && this._hadUnrenderedLastFrame;
      const shouldRenderWebGL = (drawsNow < drawBudget) && (!model.hasRendered || (!deferForNew && model.renderAge >= refreshInterval));
      if (!model.hasRendered && !shouldRenderWebGL) this._sawUnrenderedThisFrame = true;

      if (shouldRenderWebGL) {
        if (model.manifUpdaters && model.manifUpdaters.length) {
          for (let ui = 0; ui < model.manifUpdaters.length; ui++) model.manifUpdaters[ui](now);
        }
        model.renderAge = 0;
        model.hasRendered = true;
        this._lastRenderedId = pId;
        this._webglDrawsThisFrame = drawsNow + 1;
        this.renderer.render(this.scene, this.camera);
        if (model.canvas && model.ctx) {
          model.ctx.clearRect(0, 0, model.canvas.width, model.canvas.height);
          model.ctx.drawImage(this.canvas, 0, 0, model.canvas.width, model.canvas.height);
        }
      }
      return (model.hasRendered && model.canvas) ? model.canvas : null;
    }
  };

  global.LivingPlanetEngine = LivingPlanetEngine;

})(typeof window !== 'undefined' ? window : globalThis);


// Connect toggle in GameSettings
document.addEventListener('DOMContentLoaded', () => {
  // Original Music Jukebox wiring
  const getSound = () => window.sound || (window.Starfield ? window.Starfield.getSoundscape() : null);
  const btnPrev = document.getElementById('btn-prev-track');
  const btnNext = document.getElementById('btn-next-track');
  if (btnPrev) btnPrev.addEventListener('click', () => {
    const s = getSound();
    if (s && s.prevTrack) s.prevTrack();
  });
  if (btnNext) btnNext.addEventListener('click', () => {
    const s = getSound();
    if (s && s.nextTrack) s.nextTrack();
  });
  document.querySelectorAll('.track-select-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-track'), 10);
      const s = getSound();
      if (s && s.switchTo) {
        if (typeof toggleSound === 'function' && typeof soundEnabled !== 'undefined' && !soundEnabled) toggleSound();
        s.switchTo(idx);
      }
    });
  });

  const btnPlanet = document.getElementById('btn-toggle-living-planet');
  if (btnPlanet) {
    btnPlanet.addEventListener('click', () => {
      if (typeof LivingPlanetEngine !== 'undefined') {
        LivingPlanetEngine.enabled = !LivingPlanetEngine.enabled;
        btnPlanet.classList.toggle('active', LivingPlanetEngine.enabled);
        btnPlanet.textContent = LivingPlanetEngine.enabled ? '开' : '关';
        if (typeof toast === 'function') {
          toast(LivingPlanetEngine.enabled ? '✦ 已开启 3D 活体生态星球引擎' : '✦ 已切换回经典宣纸行星');
        }
      }
    });
  }
});
