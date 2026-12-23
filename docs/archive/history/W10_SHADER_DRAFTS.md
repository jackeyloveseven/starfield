# W10 · 三种 3D 深空奇观的 Shader 与几何构建草案

> **性质**：方案文档。本文**不改任何代码文件**（只新建本文件），实施由 lead 执行。
> **基线**：`ab95182` 的工作区状态；`src/sf-gpu-v3-native-engine.js` 2055 行，`starfield.html` 39,390 行。
> **行号漂移（必读）**：本文落稿后仓库**又被其他 agent 提交**，`starfield.html` 前部插入了 51 行（hunk：`+1119` 处 +39 行、`+9481` 处 +12 行），于是**本文所有 html 行号现值 = 表中数字 + 51**（已逐条复核：`StarfieldTrauma` 11417→11468、`chunk(k){` 14446→14497、`const c={masses` 14761→14812、`renderFrame: function` 38609→38660、引擎块 37221→37272、`galaxyPool: []` 38033→38084、`SFProbe` 24639→24690、`chunks.clear()` 17171→17222）。
> `src/sf-gpu-v3-native-engine.js` **未被任何其他提交触碰**（`git status --porcelain src/sf-gpu-v3-native-engine.js` 为空），所以 **src 侧行号仍然逐条准确**，无需换算。
> 结论：**以可搜索原文为准**，行号只作快速定位；换算脚本见 §6.4 末尾。
> **行号口径**：全部用 PowerShell `Select-String -Encoding utf8` 实测，不是估算。`src` 与 `starfield.html` 内联引擎块（`<script id="sf-gpu-v3-native-engine">`）的偏移：写作时 html **37221** ↔ src 1（**+37220**），现在 html **37272** ↔ src 1（**+37271**）：
> 已交叉核对 `renderFrame` src **1389** ↔ html **38609**、`galaxyPool: []` src **813** ↔ html **38033**、`gHide` src **1542** ↔ html **38762**。
> `build_starfield.py build` 重新内联引擎块之后，html 侧会**再次整体位移**（这正是本文每条锚点都附原文的原因）。
> **GLSL 不是纸面推演**：三段 fragment 全部在真实 WebGL 上下文里编译、链接、`validateProgram`、跑两帧并用 `gl.getError()` 收尾，两种上下文（WebGL2 / 原生 GLSL ES 1.00 的 WebGL1）都过，原始输出见 §8。

---

## 0. 结论摘要

| 项 | A 脉冲星双极喷流 | B 冰晶流星柔光拖尾 | C 戴森断环遗迹 |
|---|---|---|---|
| chunk 新字段 | `pulsars` | `iceMeteors` | `dysonRings` |
| 几何类型 | 自定义 `BufferGeometry`（球 + 6 张交叉叶片，**合一份**） | 自定义 `BufferGeometry` + `THREE.Points`（96 点） | `THREE.TorusGeometry(1, 0.020, 8, 150)`（一份整环） |
| 顶点 / 三角面 | 936 verts / 312 tris（实测） | 96 pts / 0 tri（实测） | 1359 verts / 2400 tris（实测） |
| 池容量 | **2** 槽 ×1 draw | **1** 槽 ×1 draw | **1** 槽 ×1 draw |
| draw call 增量 | **2** | **1** | **1** |
| 新增 program | 1 | 1 | 1 |
| 新增 geometry | 1（2 槽共享） | 1 | 1 |
| 一次性奖励 | `addSecuredCredits(120, true)` | `addSecuredCredits(90, true)` | `addSecuredCredits(220, true)` |
| trauma | `bump('small')` | `bump('small')` | `bump('small')` |

**合计增量 = 2 + 1 + 1 = 4 draw call（≤ 4 ✅）**；三角面 +3024（实测 `allFourTriangles`），相对巡航基线 `triangles_peak = 21372` 是 +14.1%；新增 program 3 个，但全部落在 `init()` 内、且在 `renderer.compile(sc, cam)`（src **1275**）之前建好，所以运行期 `program_delta` 仍为 0。

实测证据（playwright + three.js r128，见 §8.3）：4 个奇观实例同时可见时 `renderer.info.render.calls = 4`，全部 `visible=false` 后回到 `0`，**delta = 4**；`renderer.info.memory = { geometries: 3, textures: 0 }` 全程不变（预分配，运行期零分配）。

---

## 1. 调研事实（全部读源码得来，不是推断）

### 1.1 黑洞 `bhGroup` 的完整写法（照抄的模板）

构造函数体 src **1039–1074**（html 37259–37294），逐字要点：

```js
var bhG = new THREE.Group();
bhG.visible = false;                                    // 池的常态：先藏
var bhCore = new THREE.Mesh(shSphere, new THREE.MeshBasicMaterial({ color: 0x000000 }));
bhG.add(bhCore);
var bhDiskMat = new THREE.ShaderMaterial({
  vertexShader: RING_VERT, fragmentShader: BH_DISK_FRAG,
  side: THREE.DoubleSide, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: { uTime: { value: 0 }, uFade: { value: 1.0 }, uLensMode: { value: 0.0 } }
});
var bhRingGeo = new THREE.RingGeometry(1.18, 4.6, 128, 3);   // 768 tri / 516 verts
var bhDisk = new THREE.Mesh(bhRingGeo, bhDiskMat);
bhDisk.rotation.x = Math.PI * 0.5 - 0.16;                    // 81° 倾角，实测构图最优
bhG.add(bhDisk);
// 透镜弧 = 同一份 fragment、不同 uLensMode，独立材质（否则 uTime 无法分别同步）
var bhHaloMat = new THREE.ShaderMaterial({ vertexShader: RING_VERT, fragmentShader: BH_DISK_FRAG, ... uLensMode: { value: 1.0 } });
var bhHalo = new THREE.Mesh(new THREE.RingGeometry(1.02, 2.35, 128, 2), bhHaloMat); // 512 tri
bhG.add(bhHalo); sc.add(bhG);
```

每帧绑定 src **1546–1566**（html 38766–38786）：`group.visible = true` → `position.set(x, y, -z)`（**注意 z 取负**，世界坐标与 three 相机朝向相反）→ `scale.setScalar(r)` → `uTime`/`uFade` 同步 → 没命中就 `group.visible = false`（1565）。`bh.halo.lookAt(ex, ey, ez)` 是「环面始终对着相机」的写法，我的戴森环不照抄（它是真环形体，不该做 billboard）。

### 1.2 池的三种模式（galaxyPool / stationPool）

| 池 | 声明 | 共享几何 | 构造 | 绑定 | 隐藏回收 |
|---|---|---|---|---|---|
| `galaxyPool` 5 | src 813 / html 38033 | `PlaneGeometry(2,2)` src 1077 | 1078–1097 | 1490–1505 | 1542 |
| `stationPool` 3 | src 814 | `TorusGeometry(260,10,12,64)` / `(185,6,10,48)` 每槽各建 | 1194–1208 | 1508–1520 | 1543 |
| `planetPool` 7 | src 812 | `shSphere`/`shAtmo`/`shRing` 950–952 | 958–1036 | 1568–1643 | 1644–1646 |

**必须沿用的四条结构约定**：

1. 构造期一次建完（`init()` 内），运行期只改 `visible / position / scale / uniforms`；
2. 绑定槽位 = 命中数，循环结束后**从未命中处开始**补齐隐藏（`for (var gHide = galIdx; gHide < this.galaxyPool.length; gHide++)`，src 1542）；
3. 材质/几何共享：一个 geometry 只建一次，多个槽共享；`ShaderMaterial` 每槽各一个（**同一份 shader 源码 → 同一个 program**，不会多编译）；
4. 新池必须建在 `this.renderer.compile(sc, cam)`（src 1275）**之前**，否则 `bench_perf_gc` 的 `new_programs == 0` 闸会破（PERF_BASELINE.json：cruise `programs_start/end = 15/15`、`program_delta = 0`）。

### 1.3 `BH_DISK_FRAG` 的风格参照（src 402–447 / html 37622–37667）

可以直接复用的风格约定：

- **不写 `precision`**：`NOISE_GLSL`（src 15–52）第一行就是 `float hash13(vec3 p3)`，precision 由 three.js 注入；
- 只用 ES 1.00：`varying`、`gl_FragColor`、`atan(y, x)`、`exp/clamp/mix/smoothstep`；**没有** `dFdx/dFdy/fwidth`、`texture()`、`layout`；
- hash / value-noise / fbm 三件套（`hash13` → `noise3` → `fbm4`/`fbm6`/`ridged4`）是整个引擎的统一噪声，我在三段 fragment 里都**内联同名同实现**（fbm 降到 3 octave，省 ALU）；
- 亮度预算写法：`gl_FragColor = vec4(col * alpha * 1.2~1.5, alpha)`，配合 `AdditiveBlending + depthWrite:false`；加法混合下 alpha 只用于亮度衰减，不参与遮挡。

> 注意 `BH_DISK_FRAG` 里有 `smoothstep(1.0, 0.55, t)` / `smoothstep(1.0, 0.86, t)` 这类**降序**调用（GLSL 规范里 edge0 ≥ edge1 的结果未定义，ANGLE 上恰好按 clamp 处理）。本次三段 fragment **一律升序**，反向效果统一写成 `1.0 - smoothstep(a, b, x)`；§8.2 的静态自检会逐条断言这件事。

### 1.4 `chunk(k)` 里数组字段的挂载写法（html 14446 / 14449 / 14761）

```js
function chunk(k){                                     // html 14446
 const r=rng((hash(k,71)*4294967295)>>>0),z0=k*CHUNK,masses=[],... ,stations=[];  // html 14449
 ...
 if(k>1 && !horizon && (hash(k, 8831) < 0.38)){        // html 14740，星系块 = 照抄范本
   const rg = rng((hash(k, 8831) * 4294967295) >>> 0); // 14741：独立 rng 流，不污染主 r()
   galaxies.push({ ... });                             // 14750-14759
 }
 const c={masses,shards,plates,galaxies,ships,gates,events,battles,stations,k};  // html 14761
 chunks.set(k,c);return c;
}
```

`hash(a,b=0,c=0)` 在 html **11485**、`rng(seed)` 在 **11486**、`TAU/SEGMENT=8600` 在 **11467**、`CHUNK=3200`（`const chunks=new Map(),CHUNK=3200`）在 **12984**。

### 1.5 `window.StarfieldTrauma`（html 11417–11434）

```js
window.StarfieldTrauma = {
  value: 0, decay: 1.9, gain: 1.0,
  LEVELS: { small: 0.25, medium: 0.5, large: 0.85 },      // 11421
  bump: function (level) {                                 // 11422
    var add = this.LEVELS[level] || this.LEVELS.small;     // 未知 level 退化为 small
    this.value = Math.min(1, this.value + add * this.gain);
    return this.value;
  },
  tick: function (dt) { ... return a * 0.55; },            // a = value*value
  reset: function () { this.value = 0; return 0; }
};
```

**签名就是 `bump(level)`，`level` 是字符串**，不是数值。消费点 html **12700**（`const __traumaAmp = (window.StarfieldTrauma ? window.StarfieldTrauma.tick(dt) : 0)`）。`bump('small')` = +0.25，`tick` 折算幅度 0.25²×0.55 = 0.034 —— 是「可感知但不甩屏」的一档，正好给「第一次看见奇观」。

### 1.6 `addSecuredCredits(amount, ignoreMultiplier)`（html 17835–17860）

```js
addSecuredCredits(amount, ignoreMultiplier) {              // 17835
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return;
  const bonus = (!ignoreMultiplier && window.StarfieldShipUpgrades && ...getTractorMultiplier)
    ? ...getTractorMultiplier() : 1.0;
  let codexMul = 1.0;                                      // 图鉴里程碑倍率
  if (!ignoreMultiplier && window.StarfieldCodexMilestone) { ... }
  const finalAmount = Math.max(0, Math.round(amount * validBonus * codexMul));
  this.securedCredits = Math.max(0, this.securedCredits + finalAmount);   // 17748
  this.saveSecuredCredits();
  if (window.StarfieldDebrief) { ...noteCredits(finalAmount)... }
}
```

**`ignoreMultiplier = true` 时跳过牵引倍率与图鉴倍率**，入账就是字面值 —— 这正是「系统补偿」类奖励的用法，先例是 html **19269** 的 `addSecuredCredits(80, true)`（弹弓固定返还）。奇观首见奖励属于固定补偿，用 `true`。

### 1.7 `SFProbe` 字段（html 24639–24665）

| 字段 | 类型 | 含义 |
|---|---|---|
| `scans` | number | 扫描次数累加 |
| `surges` | number | 曲速激增计数（多处 `window.SFProbe.surges++`） |
| `started()` | →bool | 是否已起航 |
| `lead()` | →{x,y,z} | 旗舰世界坐标 |
| `nearest()` | →{d,kind,name} | 最近天体（遍历 `activeMasses`） |
| `relics()` | →number | 图鉴已发现数 |
| `cores()` | →number | 未开封星核数 |
| `surgeActive()` | →bool | 弹弓 surge 是否在生效 |

**`SFProbe` 里没有任何「奇观」字段**，所以 W10 的验收不要去蹭 `surges`/`scans`（会把曲速统计弄脏）。可观测口径用：`renderer.info.render.calls` + `window.StarfieldTrauma.value` + `StarfieldInFlightExtraction.securedCredits` 的差值。若要给探针加 `wonders` 计数，是另一件事（本文件不动）。

---

## 2. 奇观 A · 脉冲星双极喷流

### 2.1 视觉主张

旋转中子星（双磁极热斑）+ 沿自转轴上下对喷的高准直能量束。喷流**不是锥壳**：锥壳从侧面看只有掠射一圈亮，中间是空的，像纸喇叭；这里用**6 张交叉叶片**（3 个方位 × 上下两侧）当体积代理，每张叶片内部横向剖面是实心的（`exp(-vU²)` 径向包络），三片交叉后从任何角度看都是「实心发光的锥」，而在掠射角不会出现明显的平板感。喷流里叠加**沿轴向外行的两道激波脉冲**（中子星自转周期），让「双极」这件事一眼可读。

### 2.2 完整 GLSL（ES 1.00，可直接编译）

**vertex**（`PULSAR_JET_VERT`，新增）：

```glsl
attribute float aPart;          // 0.0 = 中子星本体, 1.0 = 喷流叶片
attribute vec2 aUV;             // x: 横向 -1..1, y: 轴向 0..1
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying float vPart;
varying vec2 vUV;
void main() {
  vLocalPos = position;
  vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vPart = aPart;
  vUV = aUV;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
```

**fragment**（`PULSAR_JET_FRAG`，新增；内联 `hash13/noise3/fbm3`，无 `precision`，无 `dFdx/dFdy`，所有 `smoothstep` 升序）：

```glsl
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying float vPart;
varying vec2 vUV;
uniform float uTime;
uniform float uFade;
uniform float uSeed;
uniform float uSpinPhase;
uniform vec3 uJetColA;
uniform vec3 uJetColB;
uniform vec3 uCoreCol;

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise3(p); p = p * 2.11 + 5.7; a *= 0.5; }
  return v;
}

void main() {
  if (vPart > 0.5) {
    // ---- 双极喷流：三张交叉叶片，横向剖面在片内是实心的 ----
    float ax = clamp(vUV.y, 0.0, 1.0);          // 0 = 星面, 1 = 喷流末端
    float vU = vUV.x;                            // -1..1 横向
    float am = abs(vU);
    float axisCore = exp(-vU * vU * 5.2);
    float sheath = 1.0 - smoothstep(0.34, 1.0, am);
    float ang = atan(vU, 0.35);
    vec3 np = vec3(cos(ang) * 2.4, sin(ang) * 2.4, ax * 5.5 - uTime * 1.10 + uSeed * 17.0);
    float fil = fbm3(np);
    float helix = 0.5 + 0.5 * sin(ax * 7.2 - uTime * 3.15 + vU * 2.1 + fil * 6.0);
    float travel = ax * 0.85 - uTime * 0.55 + uSeed;
    float p1 = fract(travel);
    float p2 = fract(travel + 0.5);
    float pulse = exp(-p1 * p1 * 40.0) * 1.30 + exp(-p2 * p2 * 62.0) * 0.55;
    float tip = 1.0 - smoothstep(0.58, 1.0, ax);
    float root = smoothstep(0.0, 0.10, ax);
    float a = (axisCore * 1.20 + sheath * 0.42 * (0.35 + 0.65 * helix))
            * (0.34 + pulse) * tip * root * uFade;
    vec3 col = mix(uJetColA, uJetColB, axisCore * 0.85 + pulse * 0.35);
    a = clamp(a, 0.0, 1.0);
    if (a < 0.004) discard;
    gl_FragColor = vec4(col * a * 1.45, a);
    return;
  }
  // ---- 中子星本体：双磁极热斑 + 赤道带 + 自转亮斑 ----
  vec3 n = normalize(vLocalPos);
  float polar = abs(n.y);
  float cap = smoothstep(0.70, 0.995, polar);
  float band = 1.0 - smoothstep(0.0, 0.58, polar);
  float spot = 0.5 + 0.5 * sin(atan(n.z, n.x + 0.0005) * 2.0 + uSpinPhase);
  vec3 col = uCoreCol * (0.55 + 0.45 * spot) + uJetColB * cap * 1.35;
  float a = clamp((0.62 + cap * 1.10 + band * 0.22 * spot) * uFade, 0.0, 1.0);
  gl_FragColor = vec4(col * a, a);
}
```

### 2.3 几何构建草案

```js
function buildPulsarGeometry(radialRibbons, axialSegs) {
    var JET_LEN = 26.0;   // 本地单位：喷流半长 = 26 x 星体半径
    var CONE = 0.105;     // 喷流半角 tan：顶端半宽 = 26 x 0.105 = 2.73 x 星体半径
    var CORE = 1.0;       // 中子星半径 = 1 本地单位（组 scale = w.r 时星体正好 r 世界单位）
    var pos = [], part = [], uvs = [];
    function tri(ax, ay, az, bx, by, bz, cx, cy, cz, uv0, uv1, uv2, p) {
      pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      uvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
      part.push(p, p, p);
    }
    for (var s = -1; s <= 1; s += 2) {
      for (var k = 0; k < radialRibbons; k++) {
        var th = (k / radialRibbons) * Math.PI;
        var dx = Math.cos(th), dz = Math.sin(th);
        for (var i = 0; i < axialSegs; i++) {
          var y0 = (i / axialSegs) * JET_LEN, y1 = ((i + 1) / axialSegs) * JET_LEN;
          var w0 = y0 * CONE, w1 = y1 * CONE;
          var Y0 = y0 * s, Y1 = y1 * s;
          var u0 = y0 / JET_LEN, u1 = y1 / JET_LEN;
          var A = [dx * w0, Y0, dz * w0], B = [-dx * w0, Y0, -dz * w0];
          var C = [-dx * w1, Y1, -dz * w1], D = [dx * w1, Y1, dz * w1];
          tri(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2], [1, u0], [-1, u0], [-1, u1], 1.0);
          tri(A[0], A[1], A[2], C[0], C[1], C[2], D[0], D[1], D[2], [1, u0], [-1, u1], [1, u1], 1.0);
        }
      }
    }
    var SEG = 12, RING = 8;
    function sph(th, ph) {
      return [Math.sin(th) * Math.cos(ph) * CORE, Math.cos(th) * CORE, Math.sin(th) * Math.sin(ph) * CORE];
    }
    for (var iy = 0; iy < RING; iy++) {
      var t0 = iy / RING, t1 = (iy + 1) / RING;
      for (var ix = 0; ix < SEG; ix++) {
        var f0 = ix / SEG, f1 = (ix + 1) / SEG;
        var P00 = sph(t0 * Math.PI, f0 * Math.PI * 2), P01 = sph(t0 * Math.PI, f1 * Math.PI * 2);
        var P11 = sph(t1 * Math.PI, f1 * Math.PI * 2), P10 = sph(t1 * Math.PI, f0 * Math.PI * 2);
        tri(P00[0], P00[1], P00[2], P01[0], P01[1], P01[2], P11[0], P11[1], P11[2], [0, 0], [0, 0], [0, 0], 0.0);
        tri(P00[0], P00[1], P00[2], P11[0], P11[1], P11[2], P10[0], P10[1], P10[2], [0, 0], [0, 0], [0, 0], 0.0);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(part), 1));
    g.setAttribute('aUV', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    return g;
  }
```

**参数与顶点数（实测，three r128）**：

| 项 | 值 | 说明 |
|---|---|---|
| 调用 | `buildPulsarGeometry(3, 10)` | 3 张叶片/侧，10 个轴向段 |
| 叶片三角面 | 3 × 10 × 2 × 2 = **120 tri**（360 verts） | 上下两侧各 3 片 |
| 本体球面 | SEG 12 × RING 8 → **192 tri**（576 verts） | 非索引 |
| 合计 | **312 tri / 936 verts**，非索引 | 实测 `{verts:936, tris:312, attrs:[position,aPart,aUV]}` |
| 本地尺寸 | 星体半径 1.0，喷流半长 26.0（`JET_LEN`），顶端半宽 26×0.105 = 2.73 | 组 `scale = w.r` → 星体正好 r 世界单位 |
| 属性 | `position`(vec3)、`aPart`(float 0/1)、`aUV`(vec2: 横向 -1..1 / 轴向 0..1) | `aUV` 是**解析值**，不与顶点位置求导，避免数值抖动 |

**对象池**：

- 预分配 **2 个实例**（槽 0/1），共享**同一份 geometry**（`shPulsarGeo` 在池外建一次），每槽一个 `ShaderMaterial`（同一 shader 源码 → 1 个 program）；每槽 = `Group` 里 1 个 `Mesh` = **1 draw call**；
- 复用：`renderFrame` 每帧从 chunk 里挑距离合格的脉冲星，按 chunk 顺序填槽；槽位够就填满 2 个（两个脉冲星同时可见时不再共用一套 uniform）；
- 回收：循环结束后从 `pulsarIdx` 起把剩余槽 `group.visible = false` **且** `uFade = 0`。`uFade=0` 是为了不让「上一帧的亮度」留到下一帧再点亮（隐藏时不渲染，但 uniform 会保留陈旧值，重新可见的第一帧如果距离很远就会闪一下）。

### 2.4 触发条件

| 维度 | 取值 |
|---|---|
| 挂载字段 | `chunk(k).pulsars`（兄弟数组，**不塞 `masses`**） |
| 生成守卫 | `k > 1 && !horizon && !hasEncounter && !__w10BhZone(k) && (k % 9 === 4)` |
| 首次出现的 travel | `k = 4` → `travel ∈ [12800, 16000)`（`z0 = k*CHUNK`，`CHUNK = 3200`）；此后每 9 chunk = **28,800** 单位一个 |
| 随机种子 | `const rp = rng((hash(k, 13007) * 4294967295) >>> 0);` —— 独立 rng 流，与战舰块 `hash(k,911)`（html 14713）、星系块 `hash(k,8831)`（html 14741）同构，**保证既有 chunk 内容逐字节不变** |
| 空间位置 | `x = baseRouteX(pz) + side*(6200 + rp()*3400)`、`y = courseY(pz) + (rp()-0.5)*3000`、`z = pz = z0 + CHUNK*(0.42 + rp()*0.36)` |
| 绑定距离 | `900 < dist < 42000`（喷流总长 52r ≈ 12,480–17,160；42000 处仍占 0.29 rad 视场） |
| `r` | `240 + rp()*90`（世界单位）；`mesh.scale = r` |

> `__w10BhZone(k)` 见 §6.1 末尾：它是 `chunk()` 里现成 `nearHole` 的同式复刻，意义是「黑洞 chunk ± 2 邻块不生成奇观」。不这么做，`blackhole_flyby` 的 45 call 会被顶到 47。

---

## 3. 奇观 B · 冰晶流星柔光拖尾

### 3.1 视觉主张

一团体积内的冰晶斜向下落，每颗都是「亮头 + 竖直拉长的柔光尾」。用 `THREE.Points`：拖尾方向由 `gl_PointCoord` 纵向拉伸 + 亮头偏移实现，**不需要**几何拖尾带（那会是第二条 draw 或每颗 2 tri 的额外几何）。每颗的循环相位走顶点属性，位置位移全在 vertex shader 里算 —— CPU 侧每帧只写 4 个 uniform。

### 3.2 完整 GLSL

**vertex**（`METEOR_VERT`）：

```glsl
attribute float aPhase;
attribute float aSpeed;
attribute float aSize;
attribute float aSeed;
uniform float uTime;
uniform float uSpan;
uniform float uRadius;
uniform float uScale;
varying float vHead;
varying float vSeed;
void main() {
  float t = fract(aPhase + uTime * aSpeed * 0.115);
  vec3 p = vec3(position.x * uRadius * 2.0,
                (position.y - t) * uSpan,
                position.z * uRadius * 2.0);
  p.x += sin(uTime * 0.55 + aSeed * 6.2831) * uRadius * 0.18;
  p.z += cos(uTime * 0.47 + aSeed * 5.1000) * uRadius * 0.16;
  vHead = t;
  vSeed = aSeed;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uScale * (1.0 - t * 0.55) / max(8.0, -mv.z), 1.0, 44.0);
}
```

**fragment**（`METEOR_FRAG`）：

```glsl
uniform float uFade;
uniform float uOpacity;
uniform vec3 uIceCol;
uniform vec3 uTrailCol;
varying float vHead;
varying float vSeed;
void main() {
  vec2 q = gl_PointCoord - vec2(0.5);
  vec2 st = vec2(q.x * 2.9, q.y * 1.05);        // 竖直拉长 = 拖尾
  float d = length(st);
  if (d > 0.62) discard;
  float halo = 1.0 - smoothstep(0.05, 0.60, d);
  float core = 1.0 - smoothstep(0.02, 0.26, d);
  vec2 hq = vec2(q.x * 4.6, (q.y + 0.10) * 4.6);
  float head = 1.0 - smoothstep(0.10, 0.46, length(hq));
  float ang = atan(q.y, q.x + 0.0005);
  float spokes = 0.5 + 0.5 * cos(ang * 6.0 + vSeed * 8.0);
  spokes = spokes * spokes * spokes * (1.0 - smoothstep(0.12, 0.52, length(q)));
  float life = smoothstep(0.0, 0.08, vHead) * (1.0 - smoothstep(0.62, 1.0, vHead));
  float a = clamp((halo * 0.42 + core * 0.55 + head * 0.75 + spokes * 0.30)
                  * life * uOpacity * uFade, 0.0, 1.0);
  if (a < 0.005) discard;
  vec3 col = mix(uTrailCol, uIceCol, core * 0.70 + head * 0.60 + spokes * 0.30);
  gl_FragColor = vec4(col * a * 1.30, a);
}
```

### 3.3 几何构建草案

```js
function buildMeteorGeometry(count) {
    var n = count || 96;
    var pos = new Float32Array(n * 3), ph = new Float32Array(n);
    var sp = new Float32Array(n), sz = new Float32Array(n), sd = new Float32Array(n);
    var st = 0x9E3779B9 >>> 0;
    function rnd() { st = (Math.imul(st, 1664525) + 1013904223) >>> 0; return st / 4294967296; }
    for (var i = 0; i < n; i++) {
      var a = rnd() * Math.PI * 2, rho = Math.sqrt(rnd()) * 0.5;
      pos[i * 3 + 0] = Math.cos(a) * rho;
      pos[i * 3 + 1] = rnd() - 0.5;
      pos[i * 3 + 2] = Math.sin(a) * rho;
      ph[i] = rnd();
      sp[i] = 0.55 + rnd() * 0.90;
      sz[i] = 0.55 + rnd() * 0.85;
      sd[i] = rnd();
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    g.setAttribute('aSpeed', new THREE.BufferAttribute(sp, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
    return g;
  }
```

| 项 | 值 |
|---|---|
| 调用 | `buildMeteorGeometry(96)` |
| 顶点数 | **96**（`THREE.Points`，0 tri） |
| 属性 | `position`(3) + `aPhase`(1) + `aSpeed`(1) + `aSize`(1) + `aSeed`(1) |
| 局部形状 | 半径 0.5、高 1.0 的单位云；世界尺寸由 `uRadius = w.r`、`uSpan = w.span` 缩放 |
| `uScale` | 430（沿用 `TRAIL_VERT` src 309 的 `uScale` 量级）；`gl_PointSize` 夹在 `[1, 44]` |

> **必须是 `position` 承载原点**：three.js 非索引绘制用 `geometry.attributes.position.count` 决定 `drawArrays` 的 count，删掉 `position` 会静默变成 0 顶点（不报错、不报红，只是什么都不画）。`frustumCulled = false` 也必须给 —— 顶点位移把点搬到 ±span/2 之外，包围球判断会误剔除。

**对象池**：预分配 **1 个 `Points`**（1 draw）；`geometry` 与 `Points` 在 `init()` 建一次；每帧只更新 `uTime/uSpan/uRadius/uFade`，`position` 基本不动（云中心锁在 chunk 给的世界坐标）；回收 = `visible=false` + `uFade=0`。

### 3.4 触发条件

| 维度 | 取值 |
|---|---|
| 挂载字段 | `chunk(k).iceMeteors` |
| 生成守卫 | `k > 1 && !horizon && !hasEncounter && !__w10BhZone(k) && ((k + 5) % 11 === 0)` |
| 首次出现的 travel | `k = 6` → `travel ∈ [19200, 22400)`；此后每 11 chunk = **35,200** 单位 |
| 随机种子 | `const rm = rng((hash(k, 19009) * 4294967295) >>> 0);` |
| 位置 | `z = z0 + CHUNK*(0.55 + rm()*0.30)`；`x = baseRouteX(z) + (rm()-0.5)*2400`；`y = courseY(z) + 900 + rm()*1400`（在航线上方，玩家要抬头看） |
| 绑定距离 | `dist < 26000`（`uFade = (26000-dist)/9000`，clamp） |
| 数量 | `count: 96` 固定 |

---

## 4. 奇观 C · 戴森断环遗迹

### 4.1 视觉主张

一个死去的恒星系里剩下的**三段残缺金色巨环** + 环管内缘仍在工作的青色供电导管。断口是**数据**（三段弧的起始角与张角，来自 chunk），不是写死的三角函数；撕裂端有余热高光，环管用「截面角」把管面分成「内侧导管 / 外侧装甲」。金属与导管辉光**同一份 program**，因此 1 draw。

### 4.2 为什么不用 `THREE.RingGeometry`

| 方案 | 参数 / 顶点数 | 结论 |
|---|---|---|
| `RingGeometry(0.94, 1.06, 192, 4)` | 1536 tri / 965 verts | 纯平面圆环：**侧看即消失**（零厚度），也没有管截面 → 做不出导管带。只在「环面永远正对相机」时才成立，而这是巨构，玩家会从侧下方掠过 |
| `TorusGeometry(1, 0.020, 8, 150)` **（采用）** | **2400 tri / 1359 verts** | 有真管截面 → 内缘导管/外缘装甲可用 `atan(z, rr-1)` 解析出来；任何角度都看得见；且可**直接复用引擎既有的 `RING_VERT`**（src 362–371），不新增 vertex shader |
| 参照：黑洞吸积盘 `RingGeometry(1.18, 4.6, 128, 3)` | 768 tri / 516 verts | 引擎里 `RingGeometry` 的标准用法（src 1052）；戴森环不适用，原因同上 |

> 若后续想要「两根正交断环」的残骸骨架（永不侧看消失），做法是同一份 geometry 里塞 2 个环并在 `aRing` 属性里区分 —— 仍为 1 draw、672 tri，但需要给戴森环单独写 vertex shader（不能污染共用 `RING_VERT`）。本文件没选它，因为它把「一个环」读成「一个笼子」，构图信息量下降。

### 4.3 完整 GLSL

vertex **复用引擎既有的 `RING_VERT`**（src 362–371 / html 37582–37591），一字不改。下面是它的内容（供核对，**不要**在引擎里新增一份）：

```glsl
varying vec3 vLocalPos;
varying vec3 vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
```

**fragment**（`DYSON_FRAG`，新增）：

```glsl
varying vec3 vLocalPos;
varying vec3 vWorldPos;
uniform float uTime;
uniform float uFade;
uniform float uSeed;
uniform vec3 uArcStart;      // 三段弧起始角（弧度）
uniform vec3 uArcLen;        // 三段弧张角（弧度）
uniform vec3 uMetalA;
uniform vec3 uMetalB;
uniform vec3 uPower;
uniform vec3 uLightDir;

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise3(p); p = p * 2.11 + 5.7; a *= 0.5; }
  return v;
}

vec2 arcBand(float aRad, float sRad, float lRad) {
  float l = max(lRad, 0.02);
  float d = abs(aRad - sRad);
  d = min(d, 6.2831853 - d);
  float mask = 1.0 - smoothstep(l - 0.012, l, d);
  float rim  = smoothstep(l - 0.090, l, d);
  return vec2(mask, rim);
}

void main() {
  float rr = length(vLocalPos.xy);
  float ang = atan(vLocalPos.y, vLocalPos.x);
  float aRad = mod(ang + 6.2831853, 6.2831853);
  vec2 b0 = arcBand(aRad, uArcStart.x, uArcLen.x);
  vec2 b1 = arcBand(aRad, uArcStart.y, uArcLen.y);
  vec2 b2 = arcBand(aRad, uArcStart.z, uArcLen.z);
  float mask = max(b0.x, max(b1.x, b2.x));
  float rim = max(b0.y, max(b1.y, b2.y)) * mask;
  if (mask < 0.02) discard;                     // 断口

  // 环管的截面角：内缘 = 供电导管，外缘 = 装甲带
  float tubeA = atan(vLocalPos.z, rr - 1.0);
  float c = cos(tubeA);
  float inner = 1.0 - smoothstep(-0.92, -0.10, c);
  vec3 nrm = normalize(vec3(cos(tubeA) * cos(ang), cos(tubeA) * sin(ang), sin(tubeA)));
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float diff = 0.30 + 0.70 * max(0.0, dot(nrm, L));
  float spec = pow(max(0.0, dot(reflect(-L, nrm), V)), 28.0);

  float panels = 0.70 + 0.30 * (0.5 + 0.5 * cos(aRad * 64.0 + uSeed * 6.0));
  float grime = 0.62 + 0.38 * fbm3(vec3(ang * 2.6, tubeA * 1.8, uSeed * 23.0));
  float surgePh = fract(aRad * 2.6 - uTime * 0.28 + uSeed);
  float surge = exp(-surgePh * surgePh * 26.0);
  float conduit = inner * (0.55 + 0.75 * surge);

  vec3 col = mix(uMetalA, uMetalB, grime) * panels * diff;
  col += uMetalB * spec * 1.35;
  col += uPower * conduit * 1.25;
  col += vec3(1.0, 0.80, 0.50) * rim * 1.45;
  float a = clamp((panels * (0.34 + 0.62 * diff) + spec * 0.85
                   + conduit * 0.55 + rim * 0.90) * mask * uFade, 0.0, 1.0);
  if (a < 0.006) discard;
  gl_FragColor = vec4(col * a * 1.15, a);
}
```

### 4.4 几何构建草案

```js
function buildDysonGeometry() {
    return new THREE.TorusGeometry(1, 0.020, 8, 150);
  }
```

| 项 | 值 |
|---|---|
| 调用 | `new THREE.TorusGeometry(1, 0.020, 8, 150)`（参数序：半径 / 管半径 / 管截面段 / 环向段） |
| 顶点 / 索引 | 1359 verts、索引 2400 tri（实测 `{indexed:true, tris:2400}`） |
| 唯一几何 | 整环 1 份，断口在 fragment 里 `discard`（`if (mask < 0.02) discard;`）；**不要**为三段弧各建一个几何（会变 3 draw） |
| 世界尺寸 | `mesh.scale = w.r`（2400–3300）；管世界粗细 = 0.020r ≈ 48–66 单位 |
| 断口数据 | `uArcStart`/`uArcLen` 各 vec3（弧度），来自 `chunk.dysonRings[i].arcs/arcLen` |

**对象池**：预分配 **1 个**（Group + 1 Mesh）；共享几何一次；每帧写 6 个 uniform（`uTime/uFade/uSeed/uArcStart/uArcLen`）+ 3 个 transform；`uLightDir` **直接引用 `this.sunDir`**（src 797 声明、1442 每帧更新），不需要逐帧 copy，和 `uSunDir`（src 964/990/1009）同一手法；回收 = `visible=false` + `uFade=0`。

### 4.5 触发条件

| 维度 | 取值 |
|---|---|
| 挂载字段 | `chunk(k).dysonRings` |
| 生成守卫 | `k > 3 && !horizon && !hasEncounter && !__w10BhZone(k) && (k % 17 === 9)` |
| 首次出现的 travel | `k = 9` → `travel ∈ [28800, 32000)`（第 4 段航程）；此后每 17 chunk = **54,400** 单位 |
| 随机种子 | `const rd = rng((hash(k, 24001) * 4294967295) >>> 0);` |
| 断口 | `arcs: [0.00, 1.92, 4.10]`（起始角，弧度）、`arcLen: [0.93, 1.07, 0.88]`（张角）—— 三段合计 2.88 rad，缺口合计 3.40 rad，**缺口比残骸多**，这才是「断环」 |
| 绑定距离 | `dist < 52000`（`uFade = (52000-dist)/18000`） |
| `r` | `2400 + rd()*900`；`tilt` = `(rd()-0.5)*0.9` 作为 X 轴倾角 |

---

## 5. Draw Calls 预算表

### 5.1 每个奇观为什么是这么多 draw

| 奇观 | 实例 | 每实例 draw | 合计 | 为什么不能再多也不能再少 |
|---|---|---|---|---|
| A 脉冲星 | 2 槽 | 1 | **2** | 本体 UV 球与 6 张喷流叶片合并进**同一份非索引 `BufferGeometry`**、共用**同一个 `ShaderMaterial`**（靠 `aPart` 在 fragment 分支）→ 1 个 `Mesh` = 1 draw。「本体 Mesh + 喷流 Mesh」的写法是 2 draw/实例，2 槽就是 4 draw，会直接顶掉整个预算 —— 这是本文相对 SPACE_EVENTS_PLAN.md 的最重要一处收敛 |
| B 冰晶流星 | 1 槽 | 1 | **1** | 单个 `THREE.Points`（96 顶点）。按「亮头 / 中层 / 辉晕」拆 3 个 Points 会变 3 draw，而这 3 层在 fragment 里一次就够 |
| C 戴森断环 | 1 槽 | 1 | **1** | 整环 1 份 `TorusGeometry` + 1 个 `ShaderMaterial`：断口由角向 `discard`、导管由管截面角解析、金属与辉光同 program。拆成「弧 Mesh + 辉光 Mesh」（计划书草案）就是 2 draw |
| **合计** | **4 个实例** | | **4** | **≤ 4 ✅** |

`renderer.info.memory`：+3 geometry、+0 texture；`renderer.info.programs`：+3（每段 shader 一个）。

### 5.2 与基线对照（`docs/PERF_BASELINE.json` 实测值）

| 阶段 | 基线 `draw_calls_p50 / peak` | 出处行 | +4 之后 | 备注 |
|---|---|---|---|---|
| `cruise_1x` | 37 / 37 | 118–119 | **41** | 主要验收档 |
| `warp_15x` | 39 / 39 | 145–146 | **43** | |
| `blackhole_flyby` | 44 / 45 | 172–173 | **44 / 45（不增加）** | 三奇观生成守卫带 `!__w10BhZone(k)`，黑洞 chunk ±2 邻块不产奇观（§6.1） |
| `planet_switch` | 50 / 94 | 199–200 | 同左 | 该档基线已远超 45，**不属于 ≤45 这条闸的作用域** |
| `hatch_toggle` | 97 / 139 | 226–227 | 同左 | 同上 |

**结论**：`≤45` 这条闸只对 GPU 巡航三档成立（37 / 39 / 45）。W10 的 +4 落在 41 / 43 / 45，三档全部达标；黑洞档靠生成侧守卫做到**零增量**，不靠事后隐藏。

三角面增量：312×2 + 0 + 2400 = **3024 tri**（实测 `allFourTriangles = 3024`），相对巡航 `triangles_peak = 21372`（PERF_BASELINE 120）是 +14.1%；黑洞档同样为零增量。

---

## 6. 接入代码片段（带行号锚点）

### 6.1 第一步：`chunk(k)` 生成侧（`starfield.html`）

**(a) 数组声明** —— html **14449**（可搜索 `const r=rng((hash(k,71)`）尾部追加三个兄弟数组：

```js
const r=rng((hash(k,71)*4294967295)>>>0),z0=k*CHUNK,masses=[],shards=[],plates=[],galaxies=[],
      ships=[],gates=[],events=[],battles=[],stations=[],
      pulsars=[],iceMeteors=[],dysonRings=[];
```

**(b) 生成块** —— 插在星系块（html **14740**，可搜索 `hash(k, 8831) < 0.38`）之后、返回对象（html **14761**，可搜索 `const c={masses,shards`）之前：

```js
// —— W10 宇宙奇观：黑洞 zone 守卫（与 chunk() 里 nearHole 同式，± 2 邻块）——
function __w10BhZone(k) {
  if (k < 12) return false;
  var m = (k - 14 + 4500) % 45;
  return (m <= 2) || (m >= 43);
}
```

> 这个 `__w10BhZone` 必须定义在 `chunk()` **之外**（顶层函数作用域），因为 `chunk()` 里的 `const nearHole`（`else` 块内）在星系块那个位置**已经出作用域**，直接引用会抛 `ReferenceError`。

```js
// —— W10-A 脉冲星双极喷流（独立 rng 流，绝不使用共享 r()）——
if (k > 1 && !horizon && !hasEncounter && !__w10BhZone(k) && (k % 9 === 4)) {
  const rp = rng((hash(k, 13007) * 4294967295) >>> 0);
  const pz = z0 + CHUNK * (0.42 + rp() * 0.36);
  const pSide = rp() < 0.5 ? -1 : 1;
  pulsars.push({
    x: baseRouteX(pz) + pSide * (6200 + rp() * 3400),
    y: courseY(pz) + (rp() - 0.5) * 3000,
    z: pz, r: 240 + rp() * 90,
    tilt: (rp() - 0.5) * 1.1, spin: 0.55 + rp() * 0.75,
    seed: rp(), announced: false
  });
}

// —— W10-B 冰晶流星雨 ——
if (k > 1 && !horizon && !hasEncounter && !__w10BhZone(k) && ((k + 5) % 11 === 0)) {
  const rm = rng((hash(k, 19009) * 4294967295) >>> 0);
  const mz = z0 + CHUNK * (0.55 + rm() * 0.30);
  iceMeteors.push({
    x: baseRouteX(mz) + (rm() - 0.5) * 2400,
    y: courseY(mz) + 900 + rm() * 1400,
    z: mz, r: 1500 + rm() * 700, span: 4200 + rm() * 1800,
    count: 96, seed: rm(), announced: false
  });
}

// —— W10-C 古戴森断环遗迹 ——
if (k > 3 && !horizon && !hasEncounter && !__w10BhZone(k) && (k % 17 === 9)) {
  const rd = rng((hash(k, 24001) * 4294967295) >>> 0);
  const dz = z0 + CHUNK * (0.45 + rd() * 0.35);
  const dSide = rd() < 0.5 ? -1 : 1;
  dysonRings.push({
    x: baseRouteX(dz) + dSide * (5200 + rd() * 2600),
    y: courseY(dz) + (rd() - 0.5) * 2200,
    z: dz, r: 2400 + rd() * 900,
    tilt: (rd() - 0.5) * 0.9,
    arcs: [0.00, 1.92, 4.10], arcLen: [0.93, 1.07, 0.88],
    seed: rd(), announced: false
  });
}
```

**(c) 返回对象** —— html **14761** 末尾补三个字段（否则引擎读不到，且 `renderFrame` 的 `if (ch.pulsars && ...)` 永远短路）：

```js
const c={masses,shards,plates,galaxies,ships,gates,events,battles,stations,pulsars,iceMeteors,dysonRings,k};
```

> 这里刻意用**兄弟数组**而不是塞进 `masses`：`masses` 的消费者包括引擎行星槽（src 1523–1539，7 槽）、`activeMasses`、`SFProbe.nearest()`（html 24647–24652）、雷达/重力/轨道力学、`isLocationSafe` 泊松盘校验（`chunk()` 开头）。塞进去会让奇观变成「可接近天体」，污染最近天体播报并抢行星槽。

### 6.2 第二步：对象池构造（`src/sf-gpu-v3-native-engine.js`）

**(a) 声明** —— src **814**（`stationPool: []`）下一行加：

```js
pulsarPool: [],     // W10-A：2 槽，每槽 1 draw（球 + 双喷流合一份 geometry）
meteorPool: [],     // W10-B：1 槽，1 draw（单 Points）
dysonPool: [],      // W10-C：1 槽，1 draw（整环 + 断口角向遮罩）
```

**(b) 池构造** —— 插在 src **1208**（空间站池循环结束 `}`）之后、**1210**（`// Parse embedded Mothership GLB`）之前。整段如下（`init()` 里 `sc` 是场景、`self` 是 `var self = this;`（src 855）、`self.sunDir` 是 src 797 的 `THREE.Vector3`）：

```js
function buildW10Pools(sc, self) {
    var shPulsarGeo = buildPulsarGeometry(3, 10);
    var shMeteorGeo = buildMeteorGeometry(96);
    var shDysonGeo = buildDysonGeometry();

    for (var ps = 0; ps < 2; ps++) {                       // 脉冲星槽 2
      var pGrp = new THREE.Group();
      pGrp.visible = false;
      var pMat = new THREE.ShaderMaterial({
        vertexShader: PULSAR_JET_VERT, fragmentShader: PULSAR_JET_FRAG,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 }, uFade: { value: 1.0 }, uSeed: { value: 0.0 },
          uSpinPhase: { value: 0.0 },
          uJetColA: { value: new THREE.Vector3(0.30, 0.62, 1.00) },
          uJetColB: { value: new THREE.Vector3(0.88, 0.96, 1.00) },
          uCoreCol: { value: new THREE.Vector3(0.72, 0.88, 1.00) }
        }
      });
      var pMesh = new THREE.Mesh(shPulsarGeo, pMat);
      pGrp.add(pMesh);
      sc.add(pGrp);
      self.pulsarPool.push({ group: pGrp, mesh: pMesh, U: pMat.uniforms });
    }

    for (var ms = 0; ms < 1; ms++) {                       // 流星槽 1
      var mMat = new THREE.ShaderMaterial({
        vertexShader: METEOR_VERT, fragmentShader: METEOR_FRAG,
        transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 }, uFade: { value: 1.0 }, uOpacity: { value: 0.95 },
          uSpan: { value: 1.0 }, uRadius: { value: 1.0 }, uScale: { value: 430 },
          uIceCol: { value: new THREE.Vector3(0.78, 0.94, 1.00) },
          uTrailCol: { value: new THREE.Vector3(0.36, 0.62, 0.96) }
        }
      });
      var mPts = new THREE.Points(shMeteorGeo, mMat);
      mPts.visible = false;
      mPts.frustumCulled = false;
      sc.add(mPts);
      self.meteorPool.push({ points: mPts, U: mMat.uniforms });
    }

    for (var ds = 0; ds < 1; ds++) {                       // 戴森槽 1
      var dGrp = new THREE.Group();
      dGrp.visible = false;
      var dMat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT_COPY, fragmentShader: DYSON_FRAG,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 }, uFade: { value: 1.0 }, uSeed: { value: 0.0 },
          uArcStart: { value: new THREE.Vector3(0.00, 1.92, 4.10) },
          uArcLen: { value: new THREE.Vector3(0.93, 1.07, 0.88) },
          uMetalA: { value: new THREE.Vector3(0.42, 0.47, 0.55) },
          uMetalB: { value: new THREE.Vector3(0.86, 0.76, 0.52) },
          uPower: { value: new THREE.Vector3(0.34, 0.86, 1.00) },
          uLightDir: { value: self.sunDir }   // 直接引用引擎的 this.sunDir（src 797 / 1442 每帧更新）
        }
      });
      var dMesh = new THREE.Mesh(shDysonGeo, dMat);
      dGrp.add(dMesh);
      sc.add(dGrp);
      self.dysonPool.push({ group: dGrp, mesh: dMesh, U: dMat.uniforms });
    }
  }
```

> 上面的函数体就是 `init()` 里的插入内容（外层 `function buildW10Pools(sc, self) { ... }` 只是测试夹具的包装：文档里的三段 GLSL 与这段池代码**逐字**跑在 playwright 里，见 §8）。粘贴进 `init()` 时去掉函数签名与末尾 `}`，`self` 已在作用域。

**(c) 预热**：新建的 3 个 material 落在 src **1275** `this.renderer.compile(sc, cam)` 之前，所以 init 收尾那次一次性编译会把它们全部编译掉，运行期 `program_delta` 保持 0。**不要**把池构造放到这行之后。

**(d)** 三段 GLSL 常量放模块级 shader 区（`GALAXY_FRAG` src 470 之后、`QUAD_VERT` src 473 之前），三个几何构建函数放 `updateCraneVertices` 之后（src **786** 之后、`var Engine = {` src **788** 之前）—— 与 `createOrigamiCraneGeometry`（733）/`updateCraneVertices`（754）同层。

### 6.3 第三步：`renderFrame` 绑定与隐藏（src 1469 / 1520 / 1543）

**(a) 计数器** —— src **1469**（可搜索 `var galIdx = 0, stIdx = 0, gateIdx = 0;`）扩成：

```js
var galIdx = 0, stIdx = 0, gateIdx = 0, pulsarIdx = 0, meteorIdx = 0, dysonIdx = 0;
```

**(b) 绑定** —— 插在空间站绑定块结束（src **1520** 的 `}`）之后、src **1522**（`// Masses (Planets, Stars, Black Hole)`）之前：

```js
// —— W10-A 脉冲星：距离门限 + 两端柔化，喷流可见性本身就是距离信号 ——
if (ch.pulsars && pulsarIdx < this.pulsarPool.length) {
  for (var pj = 0; pj < ch.pulsars.length && pulsarIdx < this.pulsarPool.length; pj++) {
    var psw = ch.pulsars[pj];
    var pdist = Math.hypot(psw.x - gc.eye[0], psw.y - gc.eye[1], psw.z - gc.eye[2]);
    if (pdist < 900 || pdist > 42000) continue;
    var pSlot = this.pulsarPool[pulsarIdx++];
    pSlot.group.visible = true;
    pSlot.group.position.set(psw.x, psw.y, -psw.z);           // 注意 z 取负，同 galaxy/station
    pSlot.group.rotation.set(psw.tilt, t * psw.spin, 0.0);
    pSlot.mesh.scale.setScalar(psw.r);                        // geometry 本地单位：星体半径 1.0
    pSlot.U.uTime.value = t;
    pSlot.U.uSeed.value = psw.seed;
    pSlot.U.uSpinPhase.value = t * psw.spin * 2.4;
    pSlot.U.uFade.value = Math.min(1, Math.max(0, (42000 - pdist) / 14000))
                        * Math.min(1, Math.max(0, (pdist - 900) / 2200));
    if (pdist < 18000) this._w10Discover('pulsar', k, pj, psw, 120);
  }
}

// —— W10-B 冰晶流星 ——
if (ch.iceMeteors && meteorIdx < this.meteorPool.length) {
  for (var mj = 0; mj < ch.iceMeteors.length && meteorIdx < this.meteorPool.length; mj++) {
    var mmw = ch.iceMeteors[mj];
    var mdist = Math.hypot(mmw.x - gc.eye[0], mmw.y - gc.eye[1], mmw.z - gc.eye[2]);
    if (mdist > 26000) continue;
    var mSlot = this.meteorPool[meteorIdx++];
    mSlot.points.visible = true;
    mSlot.points.position.set(mmw.x, mmw.y, -mmw.z);
    mSlot.U.uTime.value = t;
    mSlot.U.uSpan.value = mmw.span;
    mSlot.U.uRadius.value = mmw.r;
    mSlot.U.uFade.value = Math.min(1, Math.max(0, (26000 - mdist) / 9000));
    if (mdist < 14000) this._w10Discover('meteor', k, mj, mmw, 90);
  }
}

// —— W10-C 戴森断环 ——
if (ch.dysonRings && dysonIdx < this.dysonPool.length) {
  for (var dj = 0; dj < ch.dysonRings.length && dysonIdx < this.dysonPool.length; dj++) {
    var ddw = ch.dysonRings[dj];
    var ddist = Math.hypot(ddw.x - gc.eye[0], ddw.y - gc.eye[1], ddw.z - gc.eye[2]);
    if (ddist > 52000) continue;
    var dSlot = this.dysonPool[dysonIdx++];
    dSlot.group.visible = true;
    dSlot.group.position.set(ddw.x, ddw.y, -ddw.z);
    dSlot.group.rotation.set(ddw.tilt, t * 0.06, 0.22);          // 极慢自转：巨构不该转得快
    dSlot.mesh.scale.setScalar(ddw.r);
    dSlot.U.uTime.value = t;
    dSlot.U.uSeed.value = ddw.seed;
    dSlot.U.uArcStart.value.set(ddw.arcs[0], ddw.arcs[1], ddw.arcs[2]);
    dSlot.U.uArcLen.value.set(ddw.arcLen[0], ddw.arcLen[1], ddw.arcLen[2]);
    dSlot.U.uFade.value = Math.min(1, Math.max(0, (52000 - ddist) / 18000));
    if (ddist < 18000) this._w10Discover('dyson', k, dj, ddw, 220);
  }
}
```

**(c) 一次性发现（trauma + 奖励）** —— 加到 `Engine` 对象里（放在 `init` 之前的属性区即可；例：src 827 的 `_placed: [],` 之后，827 下一行是空行、829 是 `toggle: function`）：

```js
// 同一奇观只触发一次：chunk 对象自身标记 + 全局 key 兜底（chunks 在 departure 时会被 clear）
_w10Seen: null,
_w10Discover: function (kind, k, idx, w, credits) {
  if (w.announced) return;
  if (!this._w10Seen) this._w10Seen = Object.create(null);
  var key = kind + ':' + k + ':' + idx;
  w.announced = true;
  if (this._w10Seen[key]) return;
  this._w10Seen[key] = 1;
  if (window.StarfieldTrauma) window.StarfieldTrauma.bump('small');   // LEVELS.small = 0.25，html 11421
  var ext = window.StarfieldInFlightExtraction;
  if (ext && typeof ext.addSecuredCredits === 'function') {
    ext.addSecuredCredits(credits, true);   // ignoreMultiplier = true：固定补偿，不吃牵引/图鉴倍率
  }
}
```

**(d) 隐藏/回收** —— 紧跟 src **1543**（`for (var sHide = ...) this.stationPool[sHide].group.visible = false;`）之后，与既有两行同构：

```js
// —— W10：未命中的槽位统一回收（与 galaxyPool 1542 / stationPool 1543 完全同构）——
for (var pHide2 = pulsarIdx; pHide2 < this.pulsarPool.length; pHide2++) {
  var ps2 = this.pulsarPool[pHide2];
  if (ps2.group.visible) { ps2.group.visible = false; ps2.U.uFade.value = 0; }
}
for (var mHide = meteorIdx; mHide < this.meteorPool.length; mHide++) {
  var ms2 = this.meteorPool[mHide];
  if (ms2.points.visible) { ms2.points.visible = false; ms2.U.uFade.value = 0; }
}
for (var dHide = dysonIdx; dHide < this.dysonPool.length; dHide++) {
  var ds2 = this.dysonPool[dHide];
  if (ds2.group.visible) { ds2.group.visible = false; ds2.U.uFade.value = 0; }
}
```

**「回收到基线」的准确含义**：不是「回到没有 W10 的基线」，而是**回到 `init()` 之后的稳态**。几何/材质/program 在 init 时预分配，`renderer.info.memory.geometries` 全程只比旧基线多 3、`textures` +0；离场后 `renderer.info.render.calls` 回到**实现前的同值**。§8.3 的实测就是这件事：4 → 0。

### 6.4 行号锚点速查

> 下表的 html 行号是**写作时（`ab95182`）**的值；当前工作区 html 已整体 +51（见文首「行号漂移」）。换算：**现值 = 表中数字 + 51**，或直接跑：

```powershell
cd D:\items\code\projects\starfield\starfield-pub
$anchors = @('window\.StarfieldTrauma = \{','function chunk\(k\)\{','const c=\{masses,shards','renderFrame: function \(env\)','addSecuredCredits\(amount, ignoreMultiplier\)','window\.SFProbe = \{')
foreach ($a in $anchors) { $m = Select-String -Path starfield.html -Pattern $a -Encoding utf8 | Select-Object -First 1; '{0}`t{1}' -f $m.LineNumber, $a }
# src 侧（引擎文件未被其他提交改动，可直接用）
Select-String -Path src\sf-gpu-v3-native-engine.js -Pattern 'gHide < this\.galaxyPool','sHide < this\.stationPool','renderer\.compile\(sc, cam\)' | % { $_.LineNumber }
```


| 要做的事 | 文件 | 行号 | 可搜索原文 |
|---|---|---|---|
| 池字段声明 | src | 814 之后 | `stationPool: [],` |
| 池构造插入点 | src | 1208 之后 / 1210 之前 | `// Parse embedded Mothership GLB` |
| 预热 compile | src | 1275 | `this.renderer.compile(sc, cam);` |
| renderFrame 入口 | src | 1389 | `renderFrame: function (env) {` |
| 槽计数器 | src | 1469 | `var galIdx = 0, stIdx = 0, gateIdx = 0;` |
| 绑定插入点 | src | 1520 之后 / 1522 之前 | `// Masses (Planets, Stars, Black Hole)` |
| 隐藏插入点 | src | 1543 之后 | `sHide < this.stationPool.length` |
| `sunDir`（uLightDir 引用源） | src | 797 / 1442 | `sunDir: new THREE.Vector3(` |
| 几何构建函数落位 | src | 786 之后 / 788 之前 | `var Engine = {` |
| chunk 数组声明 | html | 14449 | `const r=rng((hash(k,71)` |
| 星系块（插入锚） | html | 14740 | `hash(k, 8831) < 0.38` |
| 返回对象 | html | 14761 | `const c={masses,shards` |
| `hash` / `rng` | html | 11485 / 11486 | `function hash(a,b=0,c=0)` / `function rng(seed)` |
| `StarfieldTrauma` | html | 11417 / 11421 / 11422 | `window.StarfieldTrauma = {` |
| trauma 消费点 | html | 12700 | `const __traumaAmp` |
| `addSecuredCredits` 签名 | html | 17835 | `addSecuredCredits(amount, ignoreMultiplier) {` |
| `ignoreMultiplier=true` 先例 | html | 19269 | `addSecuredCredits(80, true)` |
| `SFProbe` | html | 24639 | `window.SFProbe = {` |
| 引擎块起点 | html | 37221 | `<script id="sf-gpu-v3-native-engine">` |

---

## 7. 风险与取舍

| # | 风险 / 取舍点 | 具体表现 | 处理 |
|---|---|---|---|
| 1 | **粒子数上限** | 96 点/云 × 上限 44 px 的方点，最坏填充 ≈ 96×44² = 185,856 px，接近 640×360 画布的 80%。加到 192 点就是 1.6 倍 overdraw，且点会互相叠亮成一团白 | 固定 96；`gl_PointSize` 硬夹 `[1, 44]`；再想要密度就**加长云体**（`span`）而不是加点数 |
| 2 | **移动端是否降档** | 移动端 GPU 的 fill-rate 和 44 px 点最贵；脉冲星是 fragment 重的（每片 3 octave fbm + 2 段 exp） | 用既有 `env.isMobile`（src 1465 / 1533 / 1571 同一口径）三档降：① `pulsarPool` 只预分配 1 槽（−1 draw，代价是两只脉冲星同屏时只显示一个）；② `meteor` 的 `uScale` 430→320、`uOpacity` 0.95→0.8；③ `TorusGeometry` 环向 150→96（2400→1536 tri）。**不要**在 renderFrame 里做「距离更近才显示」，那会出现 pop |
| 3 | **与黑洞池冲突** | 黑洞 `bhGroup` 是单实例、45 call 峰值那档的主角；奇观若生成在黑洞 chunk 的 ±2 邻块，会与 45 峰值叠加 | 生成侧 `!__w10BhZone(k)` 守卫（§6.1），做到黑洞档**零增量**；绑定侧另有距离门限，两道闸 |
| 4 | **与星系池冲突** | `galaxyPool` 5 槽全部在用，奇观不抢槽（独立池），真正的冲突是**总预算**和构图 | 独立池 + §5.2 三档预算表；同一 chunk 里星系与奇观可共存（星系在 hash 门控下频率 38%，实际撞上概率低） |
| 5 | **槽位争用（顺序 ≠ 最近）** | 绑定循环按 `k` 递增走 chunk，脉冲星 2 槽可能先被远处那个占掉 | 可接受：脉冲星间距 28,800，两个同时进入 42,000 门限的概率低；若在意，就在 `ch.pulsars` 里先按 `dist` 排序再填槽（多一次 Array.sort，量级 1–2 元素） |
| 6 | **加色混合没有遮挡** | 三段全是 `AdditiveBlending + depthWrite:false`：戴森环的金属「暗面」不存在，贴近看是一圈自发光金线 | 这是与黑洞吸积盘（src 1049 / 1067）一致的项目风格，也是 1 draw 的前提。若要真金属暗面，得拆成「alpha 金属 + 加色辉光」= 2 draw，与本文件 ≤4 的预算冲突（§5.1）|
| 7 | **断口 `discard` 的 overdraw** | 2400 tri 的整环全片元进 fragment，再丢掉约 54% 的缺口像素 | 2400 tri × 屏占比很小（远处是细线），实测像素覆盖 1.34%；缺口角向判断是纯 ALU，无采样 |
| 8 | **`gl_PointSize` 在贴近时爆掉** | `-mv.z → 0` 时尺寸无穷大 | `max(8.0, -mv.z)` 夹住（与 `TRAIL_VERT` src 309 同法），并再套 `clamp(..., 1.0, 44.0)` |
| 9 | **Points 必须有 `position`** | 删掉 `position` 属性 → `drawArrays` count = 0，不报错、不报红，静默不画 | `position` 承载云内原点，位移全在 vertex shader；`frustumCulled = false` 必给（顶点被搬出包围球） |
| 10 | **重复发奖** | `chunks` Map 在 departure 时 `chunks.clear()`（html 17171），chunk 对象重建 → `announced` 标记丢失，同一奇观可再来一次 120 星尘 | `_w10Seen` 全局 key 兜底（§6.3c），`announced` 只是快路径 |
| 11 | **program 预热位置** | 池若建在 src 1275 之后，首帧现编译 → 一次可见卡顿，且 `bench_perf_gc` 的 `new_programs == 0` 闸破 | 池构造必须在 1275 之前；`renderer.compile` 走 `scene.traverse`（不区分 visible），隐藏态也能预编译 —— 这一点已由母舰 GLB 回调（src 1233–1243 注释）验证过 |
| 12 | **脉冲星 near-gate 的 pop** | 900 距离内直接 `continue` → 突然消失 | `uFade` 两端柔化（`(pdist-900)/2200`），在 900–3100 之间渐隐，靠 `uFade` 而不是切换 `visible` |
| 13 | **`uArcLen` 退化成 0** | `smoothstep(l-0.012, l, d)` 在 `l = 0` 时除以 0（规范未定义） | shader 内 `float l = max(lRad, 0.02);` 兜底，chunk 侧也保证 `arcLen ≥ 0.88` |

---

## 8. 编译验证（真跑，不是推演）

### 8.1 方法

夹具在 `D:\software\temp\w10shader\`（**仓库外**，不污染仓库）：`three.min.js` 从 `libs/three.min.js` 复制（r128）、`w10_shaders.js`（本文三段 GLSL + 三个构建器 + 池代码，与文档代码块**逐字同源**）、`test.html`、`run_test.py`（playwright + 本机 Chrome）。

每个 program 的判定链：`renderer.render()` 首次触发编译 → `gl.getProgramParameter(prog, LINK_STATUS)` → `gl.validateProgram()` + `VALIDATE_STATUS` → `getProgramInfoLog()` → `gl.getError()` 排空 → **再跑第 2 帧**（走 uniform 热更新路径）→ 再排空 `gl.getError()`；另外 three.js 的 `renderer.debug.checkShaderErrors` 保持默认 `true`，任何编译/链接失败都会 `console.error` 出完整日志 —— 全程 **0 条 error 日志**。

复现命令：

```powershell
cd D:\software\temp\w10shader
D:\software\miniconda\python.exe run_test.py              # WebGL2（ANGLE/SwiftShader）
D:\software\miniconda\python.exe run_test.py --webgl1     # 强制 WebGL1 = 原生 GLSL ES 1.00
```

### 8.2 静态规则自检（对 6 段源码字符串逐条断言）

| 规则 | 结果 |
|---|---|
| 无 `precision` 声明（避免与 three.js 注入的重复） | 6/6 通过 |
| 无 `dFdx` / `dFdy` / `fwidth` | 6/6 通过 |
| 无 `#version` / `texture(` / `textureLod` / `layout(` / `gl_FragData`（ES 3.00 语法） | 6/6 通过 |
| 所有**字面量**边的 `smoothstep(a, b, x)` 满足 `a < b` | 6/6 通过（0 违规） |
| 括号/花括号配平 | 6/6 通过 |

| 源码 | 行数 | 静态问题 |
|---|---|---|
| `PULSAR_JET_VERT` | 15 | 0 |
| `PULSAR_JET_FRAG` | 73 | 0 |
| `METEOR_VERT` | 25 | 0 |
| `METEOR_FRAG` | 27 | 0 |
| `RING_VERT`（既有，仅核对） | 10 | 0 |
| `DYSON_FRAG` | 82 | 0 |

### 8.3 真实编译输出（`gl.getError()` 全部为 0）

**上下文 A：WebGL2（ANGLE/SwiftShader 后端）** — `WebGL 2.0 (OpenGL ES 3.0 Chromium)` / `WebGL GLSL ES 3.00 (OpenGL ES GLSL ES 3.0 Chromium)`

| program | LINK_STATUS / VALIDATE / infoLog / gl.getError()（首次渲染后） | 第 2 帧后 gl.getError() | draw calls | 三角面 | 像素覆盖（>96/255 的屏占比） |
|---|---|---|---|---|---|
| `PULSAR_JET_FRAG` + `PULSAR_JET_VERT` | link=`true`, validate=`true`, infoLog=`<empty>`, glError=`[]` | `[]` | 1 | 312 | 0.99% |
| `METEOR_FRAG` + `METEOR_VERT` | link=`true`, validate=`true`, infoLog=`<empty>`, glError=`[]` | `[]` | 1 | 0 | 2.15% |
| `DYSON_FRAG` + `RING_VERT` | link=`true`, validate=`true`, infoLog=`<empty>`, glError=`[]` | `[]` | 1 | 2400 | 1.34% |

**上下文 B：强制 WebGL1 = 原生 GLSL ES 1.00 编译器** — `WebGL 1.0 (OpenGL ES 2.0 Chromium)` / `WebGL GLSL ES 1.0 (OpenGL ES GLSL ES 1.0 Chromium)`（`--disable-webgl2`）

| program | LINK_STATUS / VALIDATE / infoLog / gl.getError()（首次渲染后） | 第 2 帧后 gl.getError() | draw calls | 三角面 | 像素覆盖 |
|---|---|---|---|---|---|
| `PULSAR_JET_FRAG` + `PULSAR_JET_VERT` | link=`true`, validate=`true`, infoLog=`<empty>`, glError=`[]` | `[]` | 1 | 312 | 0.99% |
| `METEOR_FRAG` + `METEOR_VERT` | link=`true`, validate=`true`, infoLog=`<empty>`, glError=`[]` | `[]` | 1 | 0 | 2.15% |
| `DYSON_FRAG` + `RING_VERT` | link=`true`, validate=`true`, infoLog=`<empty>`, glError=`[]` | `[]` | 1 | 2400 | 1.34% |

> `glError = 0`（数组为空）就是 `GL_NO_ERROR`。`validate=true` 是显式调用 `gl.validateProgram()` 之后读到的 `GL_VALIDATE_STATUS`。

### 8.4 Draw call / 内存实测

| 计量 | 实测 | 期望 |
|---|---|---|
| 4 个奇观实例全部 `visible` 时的 `renderer.info.render.calls` | **4**（WebGL1 同样 4） | 4 |
| 全部 `visible=false` 时的 calls | **0** | 0（回收后回到基线） |
| **delta** | **4** | ≤ 4 ✅ |
| 4 实例同屏三角面 | **3024**（312×2 + 0 + 2400） | — |
| `renderer.info.programs.length` | **3** | 3（每段 shader 一个） |
| `renderer.info.memory` | `{"geometries":3,"textures":0}` | geometries 3 / textures 0 |
| 池构造耗时（2+1+1 实例 + 3 份几何） | **2.9 ms**（WebGL1 3.5 ms） | 一次性的 init 开销 |
| 4 实例同屏像素覆盖 | 30.98% 屏幕被判为「亮」（>24/255），29.20% 为高热（>96/255） | 确实在画，不是空 program |

几何计数实测：

| 几何 | verts | indexed | tris | 属性 |
|---|---|---|---|---|
| 脉冲星（球 + 6 叶片） | 936 | false | 312 | `position`, `aPart`, `aUV` |
| 冰晶流星 Points | 96 | false | — （Points） | `position`, `aPhase`, `aSpeed`, `aSize`, `aSeed` |
| 戴森断环 | 1359 | true | 2400 | `position`, `normal`, `uv` |

---

## 9. 与 `docs/SPACE_EVENTS_PLAN.md` 的刻意偏离（4 处，都要 lead 拍板）

| # | 计划书（另一 agent 的文档） | 本文件 | 为什么必须改 |
|---|---|---|---|
| 1 | 脉冲星池 = `core` Mesh + `jets` Mesh，**2 draw/实例**，共 2 槽 → 4 draw | 球与喷流合进**同一份** `BufferGeometry`（`aPart` 分支），**1 draw/实例** → 2 draw | 计划书自己算的是「合计 +7」，与本任务「合计 ≤4」直接冲突；合并后最坏 +4 达标，三角面反而更少（312 vs 锥壳方案 ~1000+）|
| 2 | 生成守卫只写 `!horizon` | 再加 `!__w10BhZone(k)`（黑洞 chunk ±2 邻块） | 只有 `!horizon` 时，`k = 13` 的脉冲星可以离黑洞 2 万单位，正好在 `blackhole_flyby` 档同屏 → 45 峰值被顶到 46/47。加 zone 守卫后黑洞档**零增量** |
| 3 | 戴森断口交给写死的 `abs(sin(ang*1.5+0.6))` + 可选 `drawRange` | 三段弧的**起始角/张角来自 chunk 数据**（`uArcStart`/`uArcLen`），断口位置是数据，撕裂端有余热高光 | 写死的三角函数做不出「数据驱动的断口」，而且三段弧长度无法独立控制；`drawRange` 只能切出**一段**连续区间，切不出三段 |
| 4 | 计划书几何草案 `var shJetGeo = new THREE.BufferGeometry(); // 把两个锥的 position/normal 拼进同一属性数组` | 本文给出**完整可跑的构建器**（顶点填充、`aPart`/`aUV` 属性、三角绕序），并已实测 312 tri / 936 verts | 草案里那句注释不是代码，直接照抄会在运行期画出 0 个三角形 |

其余部分（字段名 `pulsars`/`iceMeteors`/`dysonRings`、池名、`hash(k, 13007/19009/24001)` 种子、`bump('small')`、`addSecuredCredits(..., true)`）本文件与计划书保持一致，便于两份文档对照实施。

---

## 10. 实施顺序建议（给 lead）

1. 先落 §6.2 的池 + 三段 GLSL + 三个构建器（此时奇观永远不会被绑定，`visible` 恒为 false，零视觉变化）→ 跑 `bench_perf_gc`，确认 `new_programs == 0`、draw call 与改前一致；
2. 再落 §6.1 的 chunk 生成侧（此时仍不绑定）→ 跑 `node --check`（`chunk()` 内有 `const`/`let`，语法必须过）与既有 chunk 一致性校验（同一 k 的 `masses/galaxies` 必须逐字段不变，因为 rng 流是独立的）；
3. 再落 §6.3 的绑定/隐藏 → 逐档截图对 `docs/visual_baseline.json`；
4. 最后落 §6.3c 的 trauma/奖励；用 `securedCredits` 差值 + `StarfieldTrauma.value` 验证一次且仅一次；
5. 移动端降档（§7 #2）作为单独一轮，不要和第 1–4 步混在一次提交里。

---

_本文所有行号实测于 `ab95182`；所有 GLSL 编译结果实测于 three.js r128 + Chrome（WebGL2 与强制 WebGL1 双跑）。_
