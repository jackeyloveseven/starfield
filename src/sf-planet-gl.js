
/* v235 - three.js LivingPlanet planet renderer.
 * Reuses SimplexNoise + LivingPlanet from planet_studio.html:
 * vertex-colored terrain, ocean shell, clouds, fresnel atmosphere,
 * instanced flora, monuments and fauna. Replaces the hand-written
 * fullscreen fragment shader used up to v234.
 * frame(planet) returns false to let the Canvas2D path draw instead. */
(function () {
  if (window.SFPlanetGL && window.SFPlanetGL.rev === 235) return;

class SimplexNoise {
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

  noise3D(xin, yin, zin) {
    const F3 = 1.0 / 3.0, G3 = 1.0 / 6.0;
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const X0 = i - t, Y0 = j - t, Z0 = k - t;
    const x0 = xin - X0, y0 = yin - Y0, z0 = zin - Z0;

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

    let t0 = 0.6 - x0*x0 - y0*y0 - z0*z0, n0 = 0;
    if (t0 > 0) { t0 *= t0; n0 = t0 * t0 * (this.grad3[gi0][0]*x0 + this.grad3[gi0][1]*y0 + this.grad3[gi0][2]*z0); }

    let t1 = 0.6 - x1*x1 - y1*y1 - z1*z1, n1 = 0;
    if (t1 > 0) { t1 *= t1; n1 = t1 * t1 * (this.grad3[gi1][0]*x1 + this.grad3[gi1][1]*y1 + this.grad3[gi1][2]*z1); }

    let t2 = 0.6 - x2*x2 - y2*y2 - z2*z2, n2 = 0;
    if (t2 > 0) { t2 *= t2; n2 = t2 * t2 * (this.grad3[gi2][0]*x2 + this.grad3[gi2][1]*y2 + this.grad3[gi2][2]*z2); }

    let t3 = 0.6 - x3*x3 - y3*y3 - z3*z3, n3 = 0;
    if (t3 > 0) { t3 *= t3; n3 = t3 * t3 * (this.grad3[gi3][0]*x3 + this.grad3[gi3][1]*y3 + this.grad3[gi3][2]*z3); }

    return 32.0 * (n0 + n1 + n2 + n3);
  }

  fBm(x, y, z, octaves = 4, lacunarity = 2.0, gain = 0.5) {
    let sum = 0, amp = 1.0, freq = 1.0, maxAmp = 0;
    for (let o = 0; o < octaves; o++) {
      sum += this.noise3D(x * freq, y * freq, z * freq) * amp;
      maxAmp += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return sum / maxAmp;
  }
}

const Presets = {
  archipelago: {
    name: '蔚蓝群岛',
    landRatio: 0.30,
    ruggedness: 1.0,
    treeCount: 1600,
    monumentLevel: 2,
    faunaLevel: 2,
    cloudCoverage: 0.40,
    colors: {
      deepOcean: '#03142c',
      coastWater: '#168aad',
      sand: '#f4e285',
      grass: '#52b788',
      forest: '#2d6a4f',
      rock: '#6c584c',
      snow: '#f8f9fa',
      waterTrans: 0.82
    }
  },
  abyss: {
    name: '深渊之海',
    landRatio: 0.08,  // 92% ocean!
    ruggedness: 1.5,
    treeCount: 280,
    monumentLevel: 1,
    faunaLevel: 3,    // High whale presence!
    cloudCoverage: 0.55,
    colors: {
      deepOcean: '#020b18',
      coastWater: '#0077b6',
      sand: '#e9d8a6',
      grass: '#40916c',
      forest: '#1b4332',
      rock: '#3d405b',
      snow: '#e2e8f0',
      waterTrans: 0.88
    }
  },
  forest: {
    name: '盖亚林海',
    landRatio: 0.65,
    ruggedness: 1.4,
    treeCount: 2600,
    monumentLevel: 2,
    faunaLevel: 2,
    cloudCoverage: 0.50,
    colors: {
      deepOcean: '#0c2340',
      coastWater: '#2a9d8f',
      sand: '#e76f51',
      grass: '#38b000',
      forest: '#007200',
      rock: '#4a4e69',
      snow: '#ffffff',
      waterTrans: 0.80
    }
  },
  monument: {
    name: '古神遗迹',
    landRatio: 0.45,
    ruggedness: 1.6,
    treeCount: 900,
    monumentLevel: 4,
    faunaLevel: 1,
    cloudCoverage: 0.30,
    colors: {
      deepOcean: '#0e1018',
      coastWater: '#3a5478',
      sand: '#c8a06a',
      grass: '#8a7a5c',
      forest: '#5c5346',
      rock: '#7a6a55',
      snow: '#cfc3a8',
      waterTrans: 0.78
    }
  },
  alien: {
    name: '幽能水晶',
    landRatio: 0.42,
    ruggedness: 1.8,
    treeCount: 1500,
    monumentLevel: 3,
    faunaLevel: 2,
    cloudCoverage: 0.45,
    colors: {
      deepOcean: '#1a052b',
      coastWater: '#7209b7',
      sand: '#4cc9f0',
      grass: '#f72585',
      forest: '#3a0ca3',
      rock: '#4361ee',
      snow: '#ffffff',
      waterTrans: 0.85
    }
  },
  desert_oasis: {
    name: '绿洲沙丘',
    landRatio: 0.55,
    ruggedness: 1.3,
    treeCount: 600,
    monumentLevel: 2,
    faunaLevel: 1,
    cloudCoverage: 0.20,
    colors: {
      deepOcean: '#005f73',
      coastWater: '#0a9396',
      sand: '#ee9b00',
      grass: '#94d2bd',
      forest: '#ca6702',
      rock: '#bb3e03',
      snow: '#e9d8a6',
      waterTrans: 0.85
    }
  }
};

class LivingPlanet {
  constructor(scene, cfg) {
    this.cfg = cfg || { radius: 36, seed: 1, preset: 'archipelago',
      landRatio: 0.38, ruggedness: 1.2, treeCount: 800, monumentLevel: 1,
      faunaLevel: 1, cloudCoverage: 0.4, spinSpeed: 1, colors: Presets.archipelago.colors };
    this.envMap = (cfg && cfg.envMap) || null;
    if (this.envMap) this.cfg.envMap = this.envMap;
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.noise = new SimplexNoise(this.cfg.seed);
    this.landVertices = []; // Sampled points above water for tree/monument scattering
    this.oceanVertices = []; // Points for whales

    this.terrainMesh = null;
    this.oceanMesh = null;
    this.cloudsMesh = null;
    this.atmosphereMesh = null;
    this.treesInstanced = null;
    this.monumentsGroup = null;
    this.birdsGroup = null;
    this.whalesGroup = null;

    this.birds = [];
    this.whales = [];
  }

  build() {
    // Clean old
    while (this.group.children.length > 0) {
      const obj = this.group.children[0];
      this.group.remove(obj);
      obj.traverse(child => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
          else child.material.dispose();
        }
      });
    }

    this.noise = new SimplexNoise(this.cfg.seed);
    this.landVertices = [];
    this.oceanVertices = [];
    this.birds = [];
    this.whales = [];

    const currentPreset = Presets[this.cfg.preset] || Presets.archipelago;

    // 1. Terrain Mesh
    this.buildTerrain(currentPreset);

    // 2. Ocean Shell Mesh
    this.buildOcean(currentPreset);

    // 3. Clouds & Atmosphere
    this.buildClouds();
    this.buildAtmosphere();

    // 4. Instanced Vegetation (Trees)
    this.buildFlora(currentPreset);

    // 5. Monuments & Architecture
    this.buildMonuments(currentPreset);

    // 6. Living Fauna (Birds & Whales)
    this.buildFauna();
  }

  buildTerrain(preset) {
    const R = this.cfg.radius;
    const isSmooth = !!this.cfg.smoothSurface;
    const isMob = !!this.cfg.isMob;
    const segW = isSmooth ? (isMob ? 128 : 160) : 0;
    const segH = isSmooth ? (isMob ? 88 : 112) : 0;
    const geom = isSmooth
      ? new THREE.SphereGeometry(R, segW, segH)
      : new THREE.IcosahedronGeometry(R, 12);
    const pos = geom.attributes.position;
    const vertex = new THREE.Vector3();
    const normal = new THREE.Vector3();

    const colors = new Float32Array(pos.count * 3);
    const cDeep = new THREE.Color(preset.colors.deepOcean);
    const cCoast = new THREE.Color(preset.colors.coastWater);
    const cWetSand = new THREE.Color(preset.colors.sand).lerp(cCoast, 0.28);
    const cSand = new THREE.Color(preset.colors.sand);
    const cGrass = new THREE.Color(preset.colors.grass);
    const cForest = new THREE.Color(preset.colors.forest);
    const cRock = new THREE.Color(preset.colors.rock);
    const cSnow = new THREE.Color(preset.colors.snow);

    const seaLevelThreshold = 0.5 - (this.cfg.landRatio - 0.4);
    const elevs = isSmooth ? new Float32Array(pos.count) : null;
    const isLandArr = isSmooth ? new Uint8Array(pos.count) : null;
    const microArr = isSmooth ? new Float32Array(pos.count) : null;
    const smoothstep01 = (e0, e1, x) => {
      const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-5, e1 - e0)));
      return t * t * (3 - 2 * t);
    };

    for (let i = 0; i < pos.count; i++) {
      vertex.fromBufferAttribute(pos, i);
      normal.copy(vertex).normalize();

      const nx = normal.x * 1.5, ny = normal.y * 1.5, nz = normal.z * 1.5;
      const continentNoise = this.noise.fBm(nx, ny, nz, 4, 2.0, 0.5);
      const detailNoise = this.noise.noise3D(normal.x * 6.0, normal.y * 6.0, normal.z * 6.0) * 0.18;
      const ridgeBase = 1.0 - Math.abs(this.noise.noise3D(normal.x * 3.4, normal.y * 3.4, normal.z * 3.4));
      const ridgeNoise = ridgeBase * ridgeBase;

      const rawHeight = (continentNoise + 1.0) * 0.5 + detailNoise;
      let finalR = R;

      if (rawHeight < seaLevelThreshold) {
        const depth = (seaLevelThreshold - rawHeight) / Math.max(0.05, seaLevelThreshold);
        finalR = isSmooth ? (R - 0.16 - Math.pow(depth, 0.85) * 2.2) : (R - depth * 2.4);
        if (isSmooth) {
          elevs[i] = depth;
          isLandArr[i] = 0;
        } else {
          const col = cCoast.clone().lerp(cDeep, Math.min(1, depth * 1.8));
          colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
          if (Math.random() < 0.05 && depth > 0.4) {
            this.oceanVertices.push({ pos: normal.clone().multiplyScalar(R + 0.3), normal: normal.clone(), depth });
          }
        }
      } else {
        const landElev = (rawHeight - seaLevelThreshold) / Math.max(0.05, 1.0 - seaLevelThreshold);
        const inlandMask = smoothstep01(0.06, 0.42, landElev);
        const mountainH = isSmooth
          ? (0.06 + Math.pow(landElev, 1.35) * 3.4 * this.cfg.ruggedness + ridgeNoise * inlandMask * 0.95 * this.cfg.ruggedness)
          : (Math.pow(landElev, 1.5) * 3.2 * this.cfg.ruggedness + Math.abs(this.noise.noise3D(normal.x * 3.5, normal.y * 3.5, normal.z * 3.5)) * 0.5);
        finalR = R + mountainH;

        if (isSmooth) {
          elevs[i] = landElev;
          isLandArr[i] = 1;
          microArr[i] = this.noise.noise3D(normal.x * 14.0, normal.y * 14.0, normal.z * 14.0) * 0.05;
        } else {
          const col = new THREE.Color();
          if (landElev < 0.08) col.copy(cSand);
          else if (landElev < 0.44) col.copy(cGrass);
          else if (landElev < 0.74) col.copy(cForest);
          else if (landElev < 0.95) col.copy(cRock);
          else col.copy(cSnow);
          colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
          if (landElev > 0.06 && landElev < 0.72) {
            this.landVertices.push({
              pos: normal.clone().multiplyScalar(finalR),
              normal: normal.clone(),
              elevation: landElev,
              isBeach: landElev < 0.16,
              isPlateau: landElev >= 0.25 && landElev <= 0.60
            });
          }
        }
      }

      vertex.copy(normal).multiplyScalar(finalR);
      pos.setXYZ(i, vertex.x, vertex.y, vertex.z);
    }

    geom.computeVertexNormals();

    if (isSmooth) {
      const nAttr = geom.attributes.normal;
      const stride = segW + 1;
      for (let iy = 0; iy <= segH; iy++) {
        const i0 = iy * stride;
        const i1 = iy * stride + segW;
        const nxAvg = nAttr.getX(i0) + nAttr.getX(i1);
        const nyAvg = nAttr.getY(i0) + nAttr.getY(i1);
        const nzAvg = nAttr.getZ(i0) + nAttr.getZ(i1);
        const nLen = Math.hypot(nxAvg, nyAvg, nzAvg) || 1;
        nAttr.setXYZ(i0, nxAvg / nLen, nyAvg / nLen, nzAvg / nLen);
        nAttr.setXYZ(i1, nxAvg / nLen, nyAvg / nLen, nzAvg / nLen);
      }
      nAttr.needsUpdate = true;

      const tmpCol = new THREE.Color();
      const surfNorm = new THREE.Vector3();
      const radDir = new THREE.Vector3();
      const strideO = isMob ? 18 : 10;
      const strideL = isMob ? 4 : 2;
      for (let i = 0; i < pos.count; i++) {
        vertex.fromBufferAttribute(pos, i);
        radDir.copy(vertex).normalize();
        if (!isLandArr[i]) {
          const depth = elevs[i];
          tmpCol.copy(cCoast).lerp(cDeep, Math.min(1, depth * 1.65));
          if (depth > 0.4 && (i % strideO === 0) && this.oceanVertices.length < (isMob ? 32 : 80)) {
            this.oceanVertices.push({ pos: radDir.clone().multiplyScalar(R + 0.3), normal: radDir.clone(), depth });
          }
        } else {
          const e = elevs[i];
          const m = microArr[i];
          surfNorm.fromBufferAttribute(nAttr, i);
          const slope = 1.0 - Math.max(0, surfNorm.dot(radDir));
          if (e < 0.06) {
            tmpCol.copy(cWetSand).lerp(cSand, smoothstep01(0.0, 0.06, e));
          } else if (e < 0.14) {
            tmpCol.copy(cSand).lerp(cGrass, smoothstep01(0.06, 0.14, e));
          } else if (e < 0.45) {
            tmpCol.copy(cGrass).lerp(cForest, smoothstep01(0.14, 0.45, e));
          } else if (e < 0.78) {
            tmpCol.copy(cForest).lerp(cRock, smoothstep01(0.45, 0.78, e));
          } else {
            tmpCol.copy(cRock).lerp(cSnow, smoothstep01(0.78, 0.96, e));
          }
          const cliff = smoothstep01(0.16, 0.42, slope);
          if (cliff > 0.01) tmpCol.lerp(cRock, cliff * 0.85);
          const ao = 0.85 + 0.15 * Math.min(1, e * 2.2) + m;
          tmpCol.multiplyScalar(Math.max(0.65, Math.min(1.12, ao)));

          if (e > 0.07 && e < 0.68 && slope < 0.26 && (i % strideL === 0)) {
            this.landVertices.push({
              pos: vertex.clone(),
              normal: radDir.clone(),
              elevation: e,
              isBeach: e < 0.15,
              isPlateau: e >= 0.22 && e <= 0.62
            });
          }
        }
        colors[i * 3] = tmpCol.r; colors[i * 3 + 1] = tmpCol.g; colors[i * 3 + 2] = tmpCol.b;
      }
    }

    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: isSmooth ? 0.78 : 0.86,
      metalness: isSmooth ? 0.06 : 0.05,
      flatShading: !isSmooth,
      clearcoat: this.cfg.clearcoat || 0,
      clearcoatRoughness: 0.42,
      envMapIntensity: isSmooth ? 0.75 : (this.cfg.envIntensity || 0.55),
      envMap: this.cfg.envMap || null
    });

    this.terrainMesh = new THREE.Mesh(geom, mat);
    this.terrainMesh.castShadow = true;
    this.terrainMesh.receiveShadow = true;
    this.group.add(this.terrainMesh);
  }

  buildOcean(preset) {
    const R = this.cfg.radius;
    const isSmooth = !!this.cfg.smoothSurface;
    const isMob = !!this.cfg.isMob;
    const geom = isSmooth
      ? new THREE.SphereGeometry(R + 0.01, isMob ? 72 : 96, isMob ? 48 : 64)
      : new THREE.IcosahedronGeometry(R - 1.1, 14);
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(preset.colors.coastWater),
      transparent: true,
      opacity: preset.colors.waterTrans || (isSmooth ? 0.88 : 0.82),
      roughness: isSmooth ? 0.06 : 0.10,
      metalness: isSmooth ? 0.24 : 0.22,
      flatShading: false,
      depthWrite: isSmooth ? true : false,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: (this.cfg.envIntensity || 0.55) * 2.0,
      iridescence: this.cfg.iridescence || 0,
      iridescenceIOR: 1.35,
      envMap: this.cfg.envMap || null
    });

    this.oceanMesh = new THREE.Mesh(geom, mat);
    this.group.add(this.oceanMesh);
  }

  buildClouds() {
    const R = this.cfg.radius + 2.8;
    const geom = new THREE.IcosahedronGeometry(R, 12);
    const pos = geom.attributes.position;
    const v = new THREE.Vector3();

    // Deform cloud sphere slightly for puffy formations
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = this.noise.noise3D(v.x * 0.12, v.y * 0.12, v.z * 0.12);
      const disp = Math.max(0, n) * 1.2;
      v.normalize().multiplyScalar(R + disp);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: this.cfg.cloudCoverage * 0.40,
      roughness: 0.9,
      depthWrite: false,
      flatShading: true
    });

    this.cloudsMesh = new THREE.Mesh(geom, mat);
    this.group.add(this.cloudsMesh);
  }

  buildAtmosphere() {
    const R = this.cfg.radius + 5.5;
    const geom = new THREE.SphereGeometry(R, 32, 32);
    
    // Atmospheric Fresnel Glow
    const mat = new THREE.ShaderMaterial({
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vNormal;
        void main() {
          float intensity = pow(max(0.0, 0.65 - dot(vNormal, vec3(0.0, 0.0, 1.0))), 2.8);
          gl_FragColor = vec4(0.35, 0.65, 0.95, 1.0) * intensity * 0.85;
        }
      `,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false
    });

    this.atmosphereMesh = new THREE.Mesh(geom, mat);
    this.group.add(this.atmosphereMesh);
  }

  buildFlora(preset) {
    if (this.landVertices.length === 0 || this.cfg.treeCount === 0) return;

    const count = Math.min(this.cfg.treeCount, this.landVertices.length);
    const isAlien = this.cfg.preset === 'alien';
    const isSmooth = !!this.cfg.smoothSurface;

    // Grounded tapered trunk (-0.12 sink) + organic smooth canopy cluster
    const trunkGeom = new THREE.CylinderGeometry(0.05, 0.11, 0.75, 6);
    trunkGeom.translate(0, 0.25, 0);
    let leavesGeom;
    if (isAlien) {
      leavesGeom = new THREE.OctahedronGeometry(0.46, 0);
      leavesGeom.scale(0.65, 1.55, 0.65);
      leavesGeom.translate(0, 0.92, 0);
    } else if (isSmooth) {
      leavesGeom = new THREE.IcosahedronGeometry(0.42, 1);
      leavesGeom.scale(1.0, 1.24, 1.0);
      leavesGeom.translate(0, 0.84, 0);
    } else {
      leavesGeom = new THREE.ConeGeometry(0.75, 1.6, 5);
      leavesGeom.translate(0, 1.6, 0);
    }

    const trunkMat = new THREE.MeshStandardMaterial({
      color: isAlien ? 0x2b1055 : 0x4f3828,
      roughness: 0.88,
      metalness: 0.04
    });
    const leavesMat = new THREE.MeshStandardMaterial({
      color: isSmooth ? 0xffffff : new THREE.Color(isAlien ? 0x00f5d4 : preset.colors.forest),
      emissive: isAlien ? new THREE.Color(0x0b4f5c) : new THREE.Color(0x000000),
      emissiveIntensity: isAlien ? 0.45 : 0,
      roughness: isAlien ? 0.28 : 0.76,
      metalness: isAlien ? 0.18 : 0.03,
      flatShading: !isSmooth
    });

    const instTrunk = new THREE.InstancedMesh(trunkGeom, trunkMat, count);
    const instLeaves = new THREE.InstancedMesh(leavesGeom, leavesMat, count);

    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const baseLeafCol = new THREE.Color(isAlien ? 0x00f5d4 : preset.colors.forest);
    const warmOlive = new THREE.Color(preset.colors.grass).lerp(baseLeafCol, 0.55);
    const tmpLeafCol = new THREE.Color();

    const sampled = [...this.landVertices].sort(() => Math.random() - 0.5).slice(0, count);

    sampled.forEach((pt, i) => {
      dummy.position.copy(pt.pos);
      dummy.quaternion.setFromUnitVectors(up, pt.normal);
      const scale = (0.26 + Math.random() * 0.28) * (pt.isBeach ? 0.78 : 1.08);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();

      instTrunk.setMatrixAt(i, dummy.matrix);
      instLeaves.setMatrixAt(i, dummy.matrix);
      if (isSmooth && typeof instLeaves.setColorAt === 'function') {
        const tint = (i % 7) / 6;
        tmpLeafCol.copy(baseLeafCol).lerp(warmOlive, tint * 0.65);
        instLeaves.setColorAt(i, tmpLeafCol);
      }
    });

    instTrunk.instanceMatrix.needsUpdate = true;
    instLeaves.instanceMatrix.needsUpdate = true;
    if (instLeaves.instanceColor) instLeaves.instanceColor.needsUpdate = true;
    instTrunk.castShadow = true;
    instLeaves.castShadow = true;

    this.treesInstanced = new THREE.Group();
    this.treesInstanced.add(instTrunk);
    this.treesInstanced.add(instLeaves);
    this.group.add(this.treesInstanced);
  }

  buildMonuments(preset) {
    if (this.cfg.monumentLevel === 0) return;
    this.monumentsGroup = new THREE.Group();

    const plateaus = this.landVertices.filter(v => v.isPlateau);
    const numMonuments = Math.min(plateaus.length, this.cfg.monumentLevel * 3 + 2);
    const up = new THREE.Vector3(0, 1, 0);

    const sampled = [...plateaus].sort(() => Math.random() - 0.5).slice(0, numMonuments);

    sampled.forEach((pt, idx) => {
      const type = idx % 3;
      const mGroup = new THREE.Group();
      mGroup.position.copy(pt.pos);
      mGroup.quaternion.setFromUnitVectors(up, pt.normal);

      if (type === 0) {
        // Monument Valley Stepped Ziggurat / Pyramid
        const mat = new THREE.MeshLambertMaterial({ color: 0xdeb887, flatShading: true });
        for (let s = 0; s < 3; s++) {
          const w = 2.4 - s * 0.7;
          const stepGeom = new THREE.BoxGeometry(w, 0.45, w);
          const stepMesh = new THREE.Mesh(stepGeom, mat);
          stepMesh.position.y = s * 0.45 + 0.22;
          stepMesh.castShadow = true;
          mGroup.add(stepMesh);
        }
      } else if (type === 1) {
        // Coastal Lighthouse Beacon with Brass Light Ring
        const matTower = new THREE.MeshLambertMaterial({ color: 0xf4f1de, flatShading: true });
        const matRing = new THREE.MeshStandardMaterial({ color: 0xe07a5f, metalness: 0.8, roughness: 0.2 });
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.6, 2.5, 6), matTower);
        tower.position.y = 1.25;
        tower.castShadow = true;
        mGroup.add(tower);

        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.08, 6, 16), matRing);
        ring.position.y = 2.4;
        ring.rotation.x = Math.PI / 2;
        mGroup.add(ring);
      } else {
        // Floating Monolith Obelisk
        const mat = new THREE.MeshStandardMaterial({ color: 0x22223b, roughness: 0.3, metalness: 0.9 });
        const obelisk = new THREE.Mesh(new THREE.BoxGeometry(0.5, 2.2, 0.5), mat);
        obelisk.position.y = 2.0;
        obelisk.rotation.y = Math.PI / 4;
        obelisk.castShadow = true;
        mGroup.add(obelisk);
      }

      this.monumentsGroup.add(mGroup);
    });

    this.group.add(this.monumentsGroup);
  }

  buildFauna() {
    if (this.cfg.faunaLevel === 0) return;

    // 1. Circling Seabirds (Flocks)
    this.birdsGroup = new THREE.Group();
    const birdCount = this.cfg.faunaLevel * 16;
    const birdGeom = new THREE.BufferGeometry();
    // Low-poly papercraft bird triangle wings
    const birdVertices = new Float32Array([
      0, 0, 0.6,   -0.8, 0.2, 0,   0, 0, -0.4, // Left wing
      0, 0, 0.6,    0, 0, -0.4,    0.8, 0.2, 0  // Right wing
    ]);
    birdGeom.setAttribute('position', new THREE.BufferAttribute(birdVertices, 3));
    birdGeom.computeVertexNormals();

    const birdMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });

    for (let i = 0; i < birdCount; i++) {
      const mesh = new THREE.Mesh(birdGeom, birdMat);
      const orbitR = this.cfg.radius + 3.5 + Math.random() * 3.0;
      const speed = 0.4 + Math.random() * 0.3;
      const inclination = (Math.random() - 0.5) * Math.PI;
      const phase = Math.random() * Math.PI * 2;

      this.birds.push({ mesh, orbitR, speed, inclination, phase });
      this.birdsGroup.add(mesh);
    }
    this.group.add(this.birdsGroup);

    // 2. Abyssal Ocean Leviathans (Paper Whales)
    if (this.oceanVertices.length > 0 && this.cfg.faunaLevel >= 2) {
      this.whalesGroup = new THREE.Group();
      const whaleCount = Math.min(5, Math.floor(this.oceanVertices.length / 10) + 2);
      const whaleMat = new THREE.MeshStandardMaterial({
        color: 0x81b29a,
        roughness: 0.3,
        metalness: 0.2,
        transparent: true,
        opacity: 0.9,
        flatShading: true
      });

      for (let i = 0; i < whaleCount; i++) {
        const wGroup = new THREE.Group();
        // Body
        const body = new THREE.Mesh(new THREE.ConeGeometry(0.9, 3.2, 5), whaleMat);
        body.rotation.x = Math.PI / 2;
        wGroup.add(body);
        // Fins
        const finGeom = new THREE.BoxGeometry(2.2, 0.08, 0.6);
        const fin = new THREE.Mesh(finGeom, whaleMat);
        fin.position.z = 0.4;
        wGroup.add(fin);

        const orbitR = this.cfg.radius + 0.1;
        const speed = 0.15 + Math.random() * 0.1;
        const phase = (i / whaleCount) * Math.PI * 2;

        this.whales.push({ group: wGroup, orbitR, speed, phase });
        this.whalesGroup.add(wGroup);
      }
      this.group.add(this.whalesGroup);
    }
  }

  update(time, dt) {
    // Planet axial rotation
    const rotSpeed = this.cfg.spinSpeed * 0.003;
    if (this.terrainMesh) this.terrainMesh.rotation.y += rotSpeed;
    if (this.oceanMesh) this.oceanMesh.rotation.y += rotSpeed;
    if (this.treesInstanced) this.treesInstanced.rotation.y += rotSpeed;
    if (this.monumentsGroup) this.monumentsGroup.rotation.y += rotSpeed;
    
    // Differential cloud drift
    if (this.cloudsMesh) {
      this.cloudsMesh.rotation.y += rotSpeed * 1.35;
      this.cloudsMesh.rotation.x += rotSpeed * 0.15;
    }

    // Animate Birds
    this.birds.forEach(b => {
      b.phase += b.speed * dt;
      const x = Math.cos(b.phase) * b.orbitR;
      const z = Math.sin(b.phase) * b.orbitR;
      const y = Math.sin(b.phase * 2.0) * (b.orbitR * 0.25);

      b.mesh.position.set(x, y, z);
      b.mesh.lookAt(
        Math.cos(b.phase + 0.1) * b.orbitR,
        Math.sin((b.phase + 0.1) * 2.0) * (b.orbitR * 0.25),
        Math.sin(b.phase + 0.1) * b.orbitR
      );
      // Wing flapping oscillation
      b.mesh.scale.y = 0.7 + Math.sin(time * 12.0 + b.phase) * 0.5;
    });

    // Animate Whales (Sinusoidal breaching)
    this.whales.forEach(w => {
      w.phase += w.speed * dt;
      const curR = w.orbitR + Math.sin(w.phase * 3.0) * 0.45; // Breaches water slightly
      const x = Math.cos(w.phase) * curR;
      const z = Math.sin(w.phase) * curR;
      const y = Math.cos(w.phase * 1.5) * (curR * 0.35);

      w.group.position.set(x, y, z);
      w.group.lookAt(
        Math.cos(w.phase + 0.1) * curR,
        Math.cos((w.phase + 0.1) * 1.5) * (curR * 0.35),
        Math.sin(w.phase + 0.1) * curR
      );
    });
  }
}


/* ============================================================
   星球形态层（manif）：独立于品阶
   移植自游戏内 PLANET_MANIFESTATIONS 的 Canvas 分支。
   tier 只管光效/环/卫星；manif 决定这颗星球"是什么"。
   ============================================================ */
var SF_MANIFS = [
  { id: 'skimming_water',     cn: '掠过水世界',   preset: 'archipelago' },
  { id: 'mothership_fleet',   cn: '母舰编队',     preset: 'monument' },
  { id: 'protoss_crystal',    cn: '幽能水晶星',   preset: 'alien' },
  { id: 'zerg_biomorphic',    cn: '生化菌毯星',   preset: 'alien' },
  { id: 'earth_egg',          cn: '盖亚绿洲',     preset: 'archipelago' },
  { id: 'cyber_metropolis',   cn: '工业巨构',     preset: 'monument' },
  { id: 'dune_arrakis',       cn: '沙丘世界',     preset: 'desert_oasis' },
  { id: 'shattered_cataclysm',cn: '大撕裂',       preset: 'monument' },
  { id: 'super_storm',        cn: '雷暴木星',     preset: 'abyss' },
  { id: 'dark_void',          cn: '虚空幽冥',     preset: 'abyss' }
];

function sfManifFor(item) {
  var wantId = item && (item.manif || item.codexManif);
  if (wantId) {
    for (var i = 0; i < SF_MANIFS.length; i++) {
      if (SF_MANIFS[i].id === wantId) return SF_MANIFS[i];
    }
  }
  /* 没有指定就按 hue 确定性分配，保证同一颗星永远是同一形态 */
  var h = (item && item.hue) || 200;
  return SF_MANIFS[Math.floor(h) % SF_MANIFS.length];
}

/* ---- 各形态的专属几何构建，挂在 LivingPlanet.group 上 ---- */
function sfBuildManif(THREE, planet, manifId, hue, rng) {
  var g = planet.group, R = planet.cfg.radius;
  var extra = { updaters: [] };

  /* 形态标志色固定：水晶是青的、菌毯是紫红的、霓虹是青的。
   * 只有地形随 hue 变；标志色跟着 hue 跑，形态就认不出来了。
   * （原写法 hue + n*37 是笔误，会把色相甩到完全不同的颜色） */
  function H(n) { return n; }
  function col(h, s, l) {
    var c = new THREE.Color();
    c.setHSL(((h % 360) + 360) % 360 / 360, s, l);
    return c;
  }

  if (manifId === 'protoss_crystal') {
    /* 折光水晶簇：八面体，立在表面，法线对齐 */
    var cg = new THREE.OctahedronGeometry(1, 0);
    var cm = new THREE.MeshPhysicalMaterial({
      color: col(197, 0.88, 0.60),
      roughness: 0.05, metalness: 0.1,
      clearcoat: 1.0, clearcoatRoughness: 0.03,
      transparent: true, opacity: 0.88,
      emissive: col(197, 0.92, 0.30),
      flatShading: true
    });
    var gold = new THREE.LineBasicMaterial({ color: col(45, 0.95, 0.62), transparent: true, opacity: 0.72 });
    var tops = [];
    for (var i = 0; i < 9; i++) {
      var u = rng() * Math.PI * 2, v = Math.acos(2 * rng() - 1);
      var n = new THREE.Vector3(Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u));
      var h = 9 + rng() * 12;
      var m = new THREE.Mesh(cg, cm);
      m.position.copy(n).multiplyScalar(R + 5.5 + h * 0.42);
      m.scale.set(2.4 + rng() * 1.4, h, 2.4 + rng() * 1.4);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
      g.add(m);
      tops.push(n.clone().multiplyScalar(R + 5.5 + h));
    }
    /* 金色能量矩阵：晶体之间的连线 */
    var pts = [];
    for (var a = 0; a < tops.length; a++) {
      for (var b = a + 1; b < tops.length; b++) {
        if (tops[a].distanceTo(tops[b]) < R * 1.25) { pts.push(tops[a]); pts.push(tops[b]); }
      }
    }
    if (pts.length) {
      var lg = new THREE.BufferGeometry().setFromPoints(pts);
      g.add(new THREE.LineSegments(lg, gold));
    }
    extra.updaters.push(function (t) {
      cm.emissiveIntensity = 0.55 + 0.45 * Math.sin(t * 2.1);
    });
  }

  else if (manifId === 'zerg_biomorphic') {
    /* 有机囊肿：贴在表面的半球，随时间脉动 */
    var cystMat = new THREE.MeshPhysicalMaterial({
      color: col(H(315), 0.80, 0.30),
      roughness: 0.42, metalness: 0.0,
      clearcoat: 0.85, clearcoatRoughness: 0.3,
      emissive: col(H(330), 0.85, 0.10),
      flatShading: true
    });
    var veinMat = new THREE.LineBasicMaterial({ color: col(H(285), 0.75, 0.34), transparent: true, opacity: 0.8 });
    var cysts = [];
    for (var z = 0; z < 14; z++) {
      var zu = rng() * Math.PI * 2, zv = Math.acos(2 * rng() - 1);
      var zn = new THREE.Vector3(Math.sin(zv) * Math.cos(zu), Math.cos(zv), Math.sin(zv) * Math.sin(zu));
      var cr = 1.6 + rng() * 2.6;
      var cm2 = new THREE.Mesh(new THREE.SphereGeometry(cr, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), cystMat);
      cm2.position.copy(zn).multiplyScalar(R + 6.0 + cr * 0.18);
      cm2.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), zn);
      g.add(cm2);
      cysts.push({ mesh: cm2, base: cr, phase: rng() * 6.28, n: zn });
      /* 菌丝 */
      var vp = [];
      for (var s = 0; s < 5; s++) {
        var ang = rng() * 6.28;
        var p0 = zn.clone().multiplyScalar(R + 6.2);
        var tangent = new THREE.Vector3(-Math.sin(ang), 0, Math.cos(ang)).normalize();
        var p1 = p0.clone().add(tangent.multiplyScalar(3 + rng() * 4)).normalize().multiplyScalar(R + 6.2);
        vp.push(p0); vp.push(p1);
      }
      if (vp.length) g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(vp), veinMat));
    }
    extra.updaters.push(function (t) {
      for (var i = 0; i < cysts.length; i++) {
        var c = cysts[i];
        var s = 1 + 0.22 * Math.sin(t * 3.2 + c.phase);
        c.mesh.scale.set(s, s * (0.9 + 0.2 * Math.sin(t * 2.4 + c.phase)), s);
      }
    });
  }

  else if (manifId === 'shattered_cataclysm') {
    /* 裂开的壳：地表电弧 + 外圈碎片环 */
    var arcMat = new THREE.LineBasicMaterial({ color: col(H(190), 0.9, 0.72), transparent: true, opacity: 0.9 });
    var arcs = [];
    for (var ai = 0; ai < 7; ai++) {
      var ap = [];
      var a0 = rng() * Math.PI * 2, v0 = Math.acos(2 * rng() - 1);
      var segs = 5;
      for (var si = 0; si <= segs; si++) {
        var aa = a0 + si * 0.16;
        var jitter = 1 + (rng() - 0.5) * 0.05;
        ap.push(new THREE.Vector3(
          Math.sin(v0) * Math.cos(aa) * (R + 6.5) * jitter,
          Math.cos(v0) * (R + 6.5) * jitter,
          Math.sin(v0) * Math.sin(aa) * (R + 6.5) * jitter));
      }
      var line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ap), arcMat.clone());
      g.add(line);
      arcs.push(line);
    }
    /* 碎片环 */
    var shardGeo = new THREE.TetrahedronGeometry(1, 0);
    var shardMat = new THREE.MeshStandardMaterial({ color: col(H(30), 0.35, 0.32), roughness: 0.9, flatShading: true });
    var shards = new THREE.InstancedMesh(shardGeo, shardMat, 260);
    var dummy = new THREE.Object3D();
    for (var si2 = 0; si2 < 260; si2++) {
      var ang2 = rng() * Math.PI * 2;
      var rr = R * (1.5 + rng() * 0.65);
      dummy.position.set(Math.cos(ang2) * rr, (rng() - 0.5) * 5, Math.sin(ang2) * rr);
      dummy.rotation.set(rng() * 6.28, rng() * 6.28, rng() * 6.28);
      dummy.scale.setScalar(0.5 + rng() * 1.4);
      dummy.updateMatrix();
      shards.setMatrixAt(si2, dummy.matrix);
    }
    shards.instanceMatrix.needsUpdate = true;
    shards.rotation.x = 0.32;
    g.add(shards);
    extra.updaters.push(function (t) {
      shards.rotation.y = t * 0.16;
      for (var i = 0; i < arcs.length; i++) {
        arcs[i].material.opacity = 0.35 + 0.6 * Math.abs(Math.sin(t * 6 + i * 1.7));
      }
    });
  }

  else if (manifId === 'super_storm') {
    /* 极光冥环：上下两个亮环 + 雷暴闪光 */
    var ringMat = new THREE.MeshBasicMaterial({
      color: col(H(150), 0.95, 0.6), transparent: true, opacity: 0.55,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
    });
    for (var sy = -1; sy <= 1; sy += 2) {
      var rg = new THREE.TorusGeometry(R * 0.62, 0.9, 8, 64);
      var rm = new THREE.Mesh(rg, ringMat);
      rm.rotation.x = Math.PI / 2;
      rm.position.y = sy * R * 0.78;
      g.add(rm);
    }
    /* 不罩整球：闪光只落在雷暴带上，且亮度变化幅度 <=0.15 */
    var bandMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
    });
    for (var by = -1; by <= 1; by += 2) {
      var bg2 = new THREE.TorusGeometry(R * 0.62, 1.4, 6, 48);
      var bm = new THREE.Mesh(bg2, bandMat);
      bm.rotation.x = Math.PI / 2;
      bm.position.y = by * R * 0.78;
      g.add(bm);
    }
    extra.updaters.push(function (t) {
      bandMat.opacity = Math.sin(t * 8.5) > 0.86 ? 0.15 : 0;
      ringMat.opacity = 0.42 + 0.2 * Math.sin(t * 1.8);
    });
  }

  else if (manifId === 'cyber_metropolis') {
    /* 霓虹网格：经纬亮线 + 夜面城市光点 */
    var neonMat = new THREE.LineBasicMaterial({ color: col(188, 0.95, 0.62), transparent: true, opacity: 0.62 });
    for (var lat = -3; lat <= 3; lat++) {
      var phi = lat * 0.34;
      var rr2 = Math.cos(phi) * (R + 7.0), yy = Math.sin(phi) * (R + 7.0);
      var pts2 = [];
      for (var s2 = 0; s2 <= 72; s2++) {
        var a2 = s2 / 72 * Math.PI * 2;
        pts2.push(new THREE.Vector3(Math.cos(a2) * rr2, yy, Math.sin(a2) * rr2));
      }
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts2), neonMat));
    }
    for (var lon = 0; lon < 12; lon++) {
      var la = lon / 12 * Math.PI * 2, pts3 = [];
      for (var s3 = 0; s3 <= 48; s3++) {
        var p3 = s3 / 48 * Math.PI;
        pts3.push(new THREE.Vector3(
          Math.sin(p3) * Math.cos(la) * (R + 7.0),
          Math.cos(p3) * (R + 7.0),
          Math.sin(p3) * Math.sin(la) * (R + 7.0)));
      }
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts3), neonMat));
    }
    /* 城市光点 */
    var cityGeo = new THREE.BufferGeometry();
    var cp = [];
    for (var ci = 0; ci < (window.__sfCityCount || 900); ci++) {
      var cu = rng() * Math.PI * 2, cv = Math.acos(2 * rng() - 1);
      cp.push(Math.sin(cv) * Math.cos(cu) * (R + 7.2),
              Math.cos(cv) * (R + 7.2),
              Math.sin(cv) * Math.sin(cu) * (R + 7.2));
    }
    cityGeo.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
    var cityMat = new THREE.PointsMaterial({ color: col(H(45), 0.9, 0.7), size: 0.85, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    g.add(new THREE.Points(cityGeo, cityMat));
    extra.updaters.push(function (t) {
      cityMat.opacity = 0.7 + 0.25 * Math.sin(t * 3.4);
      neonMat.opacity = 0.42 + 0.18 * Math.sin(t * 1.3);
    });
  }

  else if (manifId === 'dark_void') {
    /* 幽冥辉光：暗色外壳 + 紫色边缘 */
    var shellMat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vN; uniform vec3 uC; void main(){ float i = pow(max(0.0, 0.72 - dot(vN, vec3(0,0,1))), 3.0); gl_FragColor = vec4(uC, 1.0) * i * 1.4; }',
      uniforms: { uC: { value: col(H(270), 0.85, 0.5) } },
      blending: THREE.AdditiveBlending, side: THREE.BackSide, transparent: true, depthWrite: false
    });
    var shell = new THREE.Mesh(new THREE.SphereGeometry(R * 1.18, 32, 24), shellMat);
    g.add(shell);
    if (planet.terrainMesh && planet.terrainMesh.material) {
      planet.terrainMesh.material.color.multiplyScalar(0.62);
    }
    extra.updaters.push(function (t) {
      shell.rotation.y = -t * 0.06;
    });
  }

  return extra;
}


  /* Tier -> preset + presentation. This is what makes the rarities
   * read differently at a glance instead of only shifting hue. */
  var TIER_LOOK = {
    common: { preset: 'archipelago',        trees: 620,  monuments: 1, fauna: 1, clouds: 0.34, spin: 1.0, scale: 0.86, rim: 0.55, ring: 0, moons: 0, tilt: 0.18, light: 0.95 },
    rare:   { preset: 'desert_oasis',       trees: 720, monuments: 2, fauna: 1, clouds: 0.30, spin: 1.15, scale: 0.90, rim: 0.72, ring: 1, moons: 1, tilt: 0.22, light: 1.0 },
    epic:   { preset: 'forest',             trees: 1150, monuments: 3, fauna: 2, clouds: 0.48, spin: 1.3, scale: 0.94, rim: 0.92, ring: 1, moons: 2, tilt: 0.26, light: 1.06 },
    legend: { preset: 'monument',           trees: 480,  monuments: 4, fauna: 2, clouds: 0.36, spin: 1.5, scale: 0.98, rim: 1.15, ring: 2, moons: 3, tilt: 0.30, light: 0.98 },
    myth:   { preset: 'alien',              trees: 900, monuments: 4, fauna: 3, clouds: 0.52, spin: 1.7, scale: 1.00, rim: 1.45, ring: 2, moons: 3, tilt: 0.34, light: 0.94 }
  };

  function hexToHsl(hex) {
    var r = parseInt(hex.slice(1, 3), 16) / 255,
        g = parseInt(hex.slice(3, 5), 16) / 255,
        b = parseInt(hex.slice(5, 7), 16) / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    var l = (mx + mn) / 2, h = 0, s = 0;
    if (mx !== mn) {
      var d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h * 360, s, l];
  }

  function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    var a = s * Math.min(l, 1 - l);
    function f(n) {
      var k = (n + h * 12) % 12;
      return Math.round(255 * (l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1))));
    }
    var v = function (x) { return ('0' + x.toString(16)).slice(-2); };
    return '#' + v(f(0)) + v(f(8)) + v(f(4));
  }

  /* Recolor a preset toward the planet hue so every core keeps its own
   * identity while the tier still controls composition. */
  function tintPreset(baseColors, hue, satBoost, lightBoost) {
    var out = {};
    for (var k in baseColors) {
      if (k === 'waterTrans') { out[k] = baseColors[k]; continue; }
      var hslv = hexToHsl(baseColors[k]);
      var h = (hue + (hslv[0] - 200) * 0.35 + 360) % 360;
      var s = Math.min(1, hslv[1] * satBoost);
      var l = Math.min(0.98, hslv[2] * lightBoost);
      out[k] = hsl(h, s, l);
    }
    return out;
  }

  var host = null, renderer = null, scene = null, camera = null,
      planet = null, sun = null, rimLight = null, amb = null, envTarget = null,
      outlineMesh = null, manifExtra = null, facilityGroup = null,
      ok = false, failed = false, curKey = '', ringMeshes = [], moonMeshes = [],
      startT = 0, look = null;

  function boot(canvas2d) {
    if (typeof THREE === 'undefined') return false;
    host = canvas2d.parentNode;
    if (!host) return false;

    var c = document.createElement('canvas');
    c.className = 'sf-planet-gl';
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;' +
      'border-radius:50%;pointer-events:none;z-index:2;transform:translateZ(0);will-change:transform;-webkit-backface-visibility:hidden;backface-visibility:hidden;';
    host.appendChild(c);

    c.addEventListener('webglcontextlost', function (e) { e.preventDefault(); ok = false; }, false);
    c.addEventListener('webglcontextrestored', function () { curKey = ''; ok = true; }, false);
    var isMob = (typeof window !== 'undefined' && window._isMobileDevice) || (typeof _isMobileDevice !== 'undefined' && _isMobileDevice);
    renderer = new THREE.WebGLRenderer({
      canvas: c, antialias: !isMob, alpha: true, powerPreference: 'high-performance', premultipliedAlpha: true
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    if (renderer.outputEncoding !== undefined) renderer.outputEncoding = THREE.sRGBEncoding;

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(38, 1, 0.1, 2000);
    camera.position.set(0, 0, 178);
    camera.lookAt(0, 0, 0);

    amb = new THREE.AmbientLight(0xffffff, 0.34);
    scene.add(amb);

    /* 程序化环境贴图：没有它就只剩三个平行光，物理材质会显得平。
     * 用一个上下渐变的球体做源，PMREM 预滤波后给所有材质用。 */
    try {
      var envScene = new THREE.Scene();
      var envGeo = new THREE.SphereGeometry(60, 32, 16);
      var envCols = [];
      var envPos = envGeo.attributes.position;
      var top = new THREE.Color(0xdfe9ff);
      var mid = new THREE.Color(0x8fa8c8);
      var bot = new THREE.Color(0x1a2230);
      var tmpC = new THREE.Color();
      for (var vi = 0; vi < envPos.count; vi++) {
        var yy = envPos.getY(vi) / 60;
        if (yy >= 0) tmpC.copy(mid).lerp(top, yy);
        else tmpC.copy(mid).lerp(bot, -yy);
        envCols.push(tmpC.r, tmpC.g, tmpC.b);
      }
      envGeo.setAttribute('color', new THREE.Float32BufferAttribute(envCols, 3));
      var envMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
      envScene.add(new THREE.Mesh(envGeo, envMat));

      var pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      envTarget = pmrem.fromScene(envScene, 0.04);
      scene.environment = envTarget.texture;
      envMat.dispose();
      envGeo.dispose();
      pmrem.dispose();
    } catch (e) {
      scene.environment = null;
    }

    sun = new THREE.DirectionalLight(0xfff6e2, 1.35);
    sun.position.set(-96, 58, 92);
    scene.add(sun);

    rimLight = new THREE.DirectionalLight(0x6f9bd6, 0.62);
    rimLight.position.set(88, -46, -78);
    scene.add(rimLight);

    ok = true;
    return true;
  }

  function disposePlanet() {
    if (facilityGroup) {
      facilityGroup.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(function (m) { m.dispose(); });
          else o.material.dispose();
        }
      });
      scene.remove(facilityGroup);
      facilityGroup = null;
    }
    if (planet) {
      if (planet.group) {
        planet.group.traverse(function (child) {
          if (child.geometry) child.geometry.dispose();
          if (child.material) {
            if (Array.isArray(child.material)) child.material.forEach(function (m) { m.dispose(); });
            else child.material.dispose();
          }
        });
        scene.remove(planet.group);
      }
      planet = null;
    }
    manifExtra = null;
    if (outlineMesh) {
      if (outlineMesh.geometry) outlineMesh.geometry.dispose();
      if (outlineMesh.material) outlineMesh.material.dispose();
      outlineMesh = null;
    }
    ringMeshes.forEach(function (m) { if (m.geometry) m.geometry.dispose(); if (m.material) m.material.dispose(); scene.remove(m); });
    ringMeshes = [];
    moonMeshes.forEach(function (m) { if (m.geometry) m.geometry.dispose(); if (m.material) m.material.dispose(); scene.remove(m); });
    moonMeshes = [];
  }

  function buildFor(item) {
    disposePlanet();
    var tier = item.tier || 'common';
    var L = TIER_LOOK[tier] || TIER_LOOK.common;
    var hue = item.hue || 200;

    /* 形态独立于品阶：manif 决定"这是什么星球"，tier 只管光效 */
    var manif = sfManifFor(item);
    window.__sfOrbitPhase = window.SFEvolution ? window.SFEvolution.orbitPhase(item) : 0;
    window.__sfCityCount = window.SFEvolution ? window.SFEvolution.cityGrowth(item, 900) : 900;
    var basePreset = Presets[manif.preset] || Presets[L.preset] || Presets.archipelago;
    var satBoost = tier === 'myth' ? 0.92 : tier === 'legend' ? 0.88 : tier === 'epic' ? 0.86 : 0.82;
    var lightBoost = tier === 'myth' ? 0.86 : tier === 'legend' ? 0.84 : 0.82;

    var cfg = {
      radius: 36,
      seed: (item.hue || 200) * 31 + (item.id ? item.id.length * 7 : 0) + 12345,
      preset: manif.preset,
      landRatio: basePreset.landRatio,
      ruggedness: basePreset.ruggedness * (tier === 'myth' ? 1.1 : tier === 'legend' ? 1.05 : 0.9),
      treeCount: (window.SFEvolution ? window.SFEvolution.treeGrowth(item, L.trees) : L.trees),
      monumentLevel: L.monuments,
      faunaLevel: L.fauna,
      cloudCoverage: L.clouds,
      spinSpeed: L.spin,
      colors: tintPreset(basePreset.colors, hue, satBoost, lightBoost),
      envMap: scene.environment || null,
      envIntensity: (0.16 + L.rim * 0.09) * (tier === 'myth' ? 0.55 : tier === 'legend' ? 0.58 : 1.0),
      clearcoat: tier === 'myth' ? 0.62 : tier === 'legend' ? 0.34 : tier === 'epic' ? 0.20 : 0.08,
      iridescence: tier === 'myth' ? 1.0 : 0
    };

    planet = new LivingPlanet(scene, cfg);
    planet.build();

    /* 形态专属几何：水晶簇 / 菌毯囊肿 / 裂壳电弧 / 雷暴带 / 霓虹网格 / 幽冥壳 */
    manifExtra = sfBuildManif(THREE, planet, manif.id, hue, (function () {
      var s = (hue * 131 + 7) >>> 0;
      return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    })());

    /* 卡通描边：把地形网格复制一份，沿法线外扩，只渲染背面，
     * 得到一圈等宽轮廓线（比后期边缘检测便宜且稳定）。 */
    if (planet.terrainMesh && planet.terrainMesh.geometry) {
      var og = planet.terrainMesh.geometry.clone();
      var om = new THREE.ShaderMaterial({
        vertexShader: [
          'uniform float uWidth;',
          'void main() {',
          '  vec3 p = position + normalize(normal) * uWidth;',
          '  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);',
          '}'
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 uColor;',
          'void main() { gl_FragColor = vec4(uColor, 1.0); }'
        ].join('\n'),
        uniforms: {
          uWidth: { value: 0.55 + L.rim * 0.35 },
          uColor: { value: new THREE.Color(hsl(hue, 0.45, 0.30)) }
        },
        side: THREE.BackSide,
        depthWrite: false
      });
      outlineMesh = new THREE.Mesh(og, om);
      outlineMesh.renderOrder = -1;
      planet.group.add(outlineMesh);
    }

    var s = L.scale;
    planet.group.scale.setScalar(s);
    planet.group.rotation.z = L.tilt;

    sun.intensity = L.light * 0.78;
    rimLight.intensity = 0.18 + L.rim * 0.24;
    amb.intensity = (0.26 + L.rim * 0.08) * (tier === 'myth' ? 0.72 : 1.0);

    /* Rings: legend gets two, myth gets a bright inner band too. */
    for (var r = 0; r < L.ring; r++) {
      var inner = 36 * (1.40 + r * 0.26);
      var outer = inner + 36 * (r === 0 ? 0.045 : 0.030);
      var rg = new THREE.RingGeometry(inner, outer, 128, 1);
      var rm = new THREE.MeshBasicMaterial({
        color: new THREE.Color(hsl(hue, 0.62, r === 0 ? 0.74 : 0.62)),
        side: THREE.DoubleSide, transparent: true,
        opacity: r === 0 ? 0.80 : 0.52, depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      var ring = new THREE.Mesh(rg, rm);
      ring.rotation.x = Math.PI / 2 - 0.30;
      ring.rotation.z = L.tilt;
      scene.add(ring);
      ringMeshes.push(ring);
    }

    /* Moons */
    for (var m = 0; m < L.moons; m++) {
      var mg = new THREE.IcosahedronGeometry(2.2 + m * 0.5, 1);
      var mm = new THREE.MeshStandardMaterial({
        color: new THREE.Color(hsl(hue, 0.28, 0.58)),
        roughness: 0.85, metalness: 0.05, flatShading: true
      });
      var moon = new THREE.Mesh(mg, mm);
      scene.add(moon);
      moon.userData = { phase: m * 2.1, orbit: 52 + m * 13, speed: 0.42 - m * 0.06 };
      moonMeshes.push(moon);
    }

    /* 轨道设施：建设阶段也参与 curKey，阶段变了要重建 */
    var buildupStage = window.SFBuildup ? window.SFBuildup.stage(item) : 0;
    if (window.SFBuildup && buildupStage > 0) {
      var fac = window.SFBuildup.build(THREE, scene, 36, buildupStage, hue);
      if (fac) { scene.add(fac); facilityGroup = fac; }
    }

    startT = performance.now();
    curKey = tier + '|' + hue + '|' + buildupStage;
  }

  function sizeTo(canvas2d) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cssW = canvas2d.clientWidth || canvas2d.offsetWidth || 222;
    var w = Math.max(64, Math.round(cssW * dpr));
    var h = w;
    if (renderer.domElement.width !== w || renderer.domElement.height !== h) {
      renderer.setSize(w, h, false);
      camera.aspect = 1;
      camera.updateProjectionMatrix();
    }
  }

  window.SFPlanetGL = {
    rev: 235,
    frame: function (p) {
      if (failed) return false;
      if (!ok) {
        if (!boot(p.canvas)) { failed = true; return false; }
      }
      if (!renderer) return false;
      if (renderer.getContext().isContextLost && renderer.getContext().isContextLost()) {
        curKey = ''; return false;
      }

      sizeTo(p.canvas);

      var item = p.item || {};
      var buildupStage = window.SFBuildup ? window.SFBuildup.stage(item) : 0;
      var key = (item.tier || 'common') + '|' + (item.hue || 200) + '|' + buildupStage;
      if (key !== curKey) buildFor(item);

      var t = (performance.now() - startT) / 1000;

      /* Manual spin drives the planet yaw; drag still feels direct. */
      if (planet) {
        planet.group.rotation.y = p.rotY || 0;
        planet.group.rotation.x = (p.rotX || 0) * 0.35;
      }

      for (var i = 0; i < moonMeshes.length; i++) {
        var mo = moonMeshes[i], ud = mo.userData;
        var a = t * ud.speed + ud.phase + (window.__sfOrbitPhase || 0);
        mo.position.set(Math.cos(a) * ud.orbit, Math.sin(a * 0.6) * 9, Math.sin(a) * ud.orbit);
      }

      if (facilityGroup) facilityGroup.rotation.y = t * 0.05;
      if (manifExtra && manifExtra.updaters) {
        for (var ui = 0; ui < manifExtra.updaters.length; ui++) manifExtra.updaters[ui](t);
      }
      planet.update(t, 1 / 60);

      renderer.render(scene, camera);
      return true;
    },
    isOn: function () { return ok; },
    disposePlanet: disposePlanet,
    LivingPlanet: LivingPlanet, Presets: Presets, SimplexNoise: SimplexNoise, tierLook: TIER_LOOK, manifFor: sfManifFor
  };
})();
