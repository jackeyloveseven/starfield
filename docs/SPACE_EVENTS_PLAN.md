# 战役 W10 前半 · 3D 深空奇观实施方案（脉冲星喷流 / 冰晶流星雨 / 戴森断环遗迹）

- 基线：\`3158a1f\`（Build 213 / v2.2.0.0），\`starfield.html\` 8,625,271 bytes
- 实施对象：\`src/sf-gpu-v3-native-engine.js\`（2055 行，单一 WebGL 上下文 \`window.StarfieldGPURendererV3\`）
- 验收工具：\`tools/verify_space_events_3d.py\`（本战役唯一新增可执行物）
- 现状：三奇观**尚未实现**，\`--check\` 当前必须输出 \`NOT IMPLEMENTED\`（exit 3），这是正确行为，不是失败。

> 行号约定：\`starfield.html\` 行号对应上述基线文件；\`src/sf-gpu-v3-native-engine.js\` 行号单独标注。两处关系固定：
> \`src\` 第 N 行 == \`starfield.html\` 第 **N + 36199** 行（引擎块 \`<script id="sf-gpu-v3-native-engine">\` 位于 36200–38255）。
> 已校验：\`renderFrame\` src 1389 ↔ html 37588；\`planetPool.push\` src 1032 ↔ html 37231；\`planetPool\` 声明 src 812 ↔ html 37011。
> 重新 \`build_starfield.py build\` 之后，引擎块之后的 html 行号会按插入行数整体下移，见证 2.1 的「行号锚点」写法。

---

## 0. 结论摘要

1. **挂载点**：三奇观各自新增**兄弟数组**字段 \`pulsars\` / \`iceMeteors\` / \`dysonRings\`，在 \`chunk(k)\` 里三处独立 \`if\` 块生成（各自独立 rng 流，不改动既有 chunk 内容），由 \`starfield.html:13740\` 的返回对象一并带出；引擎在既有 chunk 扫描循环（src 1463–1540）里新增三段绑定 + 三段隐藏。
2. **零运行时分配**：三池在 \`init()\` 内预分配（src 1194–1208 段之后），容量合计 2+1+1 个实例、7 个 draw；几何/材质全部共享，结尾 \`renderer.compile\`（src 1274–1277）预热，运行期不产生新 program、不产生新 geometry/texture。
3. **Draw Calls 预算**：实测巡航基线 **37**（\`docs/PERF_BASELINE.json\` → \`cruise_1x.draw_calls_p50 = 37\`）；三奇观最坏同时满槽合计 **+7 call = 44 ≤ 45**；单类强制触发增量 **2 / 1 / 2 ≤ 4**。黑洞区（实测 45）按构造**不生成奇观**（\`horizon\` 分支），因此黑洞峰值维持 45 不被抬高。
4. **接入**：\`window.StarfieldTrauma.bump('small')\`（定义 \`starfield.html:10407–10424\`，\`LEVELS.small = 0.25\` 在 10411；消费点 11679–11680）；首次发现奖励走 \`addSecuredCredits(120, true)\`（签名 \`starfield.html:16814\`，\`ignoreMultiplier=true\` 跳过牵引/图鉴倍率，先例 18248 \`addSecuredCredits(80, true)\`）。
5. **验收**：\`tools/verify_space_events_3d.py\` 用 \`gl.getError()\`、\`renderer.info.render.calls\`（**scene pass 口径**，与 \`tools/bench_perf_gc.py:318–327\` 的 wrapper 一致）、真实像素帧差、\`renderer.info.memory\` + 池计数四道闸；\`--self-test\` 用纯 Python 判据模型构造 10 组假结果自证判定有效。

---

## 1. 前置事实（全部来自源码/实测，未猜测）

### 1.1 单 WebGL 上下文

- 只有一处 \`new THREE.WebGLRenderer\`：\`src:843\`（html 36442），即 \`Engine.init()\`。
- 每帧唯一入口 \`Engine.renderFrame(env)\`：\`src:1389\`（html 37588）。游戏侧调用点：\`starfield.html:23312–23317\`，\`env\` 里已经带 \`chunks, chunk, CHUNK\`——**奇观数据不需要新的 env 通道**，直接读 \`env.chunk(k).pulsars\` 即可。
- 后处理链 \`r.render()\` 共 5 次/帧（scene → prefilter → blurH → blurV → composite，src 1846–1867）。

### 1.2 drawCalls 有两个口径，不能混

| 口径 | 位置 | 含义 | 本战役是否作为闸门 |
|---|---|---|---|
| \`drawCalls\`（2D painter 队列） | 声明 \`starfield.html:11702\`；累加 \`11945\`；每帧清零 \`23310\`；暴露 \`23658\` \`getState().drawCalls\` | 2D 备用渲染器的矩形/椭圆队列条数，与 WebGL 无关 | **否**，仅供参考 |
| \`renderer.info.render.calls\` | three.js 内部，每次 \`r.render()\` 开头 \`reset()\` | 该 pass 的 draw call 数；取一帧内所有 pass 的 **max** 即 scene pass（\`bench_perf_gc.py:318–327\` 同一做法） | **是**（≤45） |

> 陷阱：\`renderer.info\` 每次 \`render()\` 会重置，帧末直接读只能读到最后一个 composite pass（=1）。验收工具必须在 \`r.render\` 上包一层记录 \`max\`，否则会把 37 读成 1 并「全部通过」。

### 1.3 三类奇观必须避开的两类 chunk

\`chunk(k)\`（\`starfield.html:13425\`）里有两个互斥分支：

- \`horizon = (k === 14 || (k > 14 && (k - 14) % 45 === 0))\`（13449）→ 13451 起是**黑洞专属分支**，本分支里不生成星系/空间站（星系块 13719 明确带 \`!horizon\`）。奇观同样只能放在 \`else\` 侧或带 \`!horizon\` 的守卫。
- \`hasEncounter\`（13485）→ 英雄星球 chunk（每 3 个 chunk 一次）。奇观与英雄星球同帧会把构图打乱，也把 draw call 预算顶到上限；生成条件里一并排除。

---

## 2. 挂载位置：chunk 生成（\`starfield.html\`）

### 2.1 三处插入锚点

\`chunk(k)\` 的数组声明在 **13428**：

\`\`\`js
const r=rng((hash(k,71)*4294967295)>>>0),z0=k*CHUNK,masses=[],shards=[],plates=[],galaxies=[],ships=[],gates=[],events=[],battles=[],stations=[];let hasEncounter=false;
\`\`\`

改为在尾部追加三个兄弟数组（**不改动既有数组，不更换实现方式**）：

\`\`\`js
...,battles=[],stations=[],pulsars=[],iceMeteors=[],dysonRings=[];let hasEncounter=false;
\`\`\`

三处生成块的插入位置（都在**星系块 13719–13739 之后、return 13740 之前**，与既有块并列；顺序可变，但建议保持「喷流 → 流星 → 断环」）：

| 奇观 | 字段 | 插入位置（html 行号） | 生成守卫 | 生成函数 |
|---|---|---|---|---|
| 脉冲星双极喷流 | \`pulsars\` | 在 13739 之后新增块 | \`k > 1 && !horizon && !hasEncounter && (k % 9 === 4)\` | \`chunk()\` |
| 冰晶流星雨 | \`iceMeteors\` | 同上，第二块 | \`k > 1 && !horizon && ((k + 5) % 11 === 0)\` | \`chunk()\` |
| 古戴森断环遗迹 | \`dysonRings\` | 同上，第三块 | \`k > 3 && !horizon && (k % 17 === 9)\` | \`chunk()\` |

**rng 隔离是硬要求**：三个块各自 \`rng((hash(k, 种子常量) * 4294967295) >>> 0)\`，绝不使用共享的 \`r()\`。理由与先例：
- 战舰块 13691–13692：\`const rb = rng((hash(k, 911) * 4294967295) >>> 0);\` 并注释「Its own rng, so the rest of the chunk's stream - worlds, events - is exactly what it was before this existed.」
- 星系块 13720：\`const rg = rng((hash(k, 8831) * 4294967295) >>> 0);\`

三块草案（字段形状与引擎绑定一一对应）：

\`\`\`js
// W10 奇观 A：脉冲星双极喷流（旋转中子星 + 上下对喷）
if (k > 1 && !horizon && !hasEncounter && (k % 9 === 4)) {
  const rp = rng((hash(k, 13007) * 4294967295) >>> 0);
  const pz = z0 + CHUNK * (0.42 + rp() * 0.36);
  const side = rp() < 0.5 ? -1 : 1;
  pulsars.push({
    x: baseRouteX(pz) + side * (6200 + rp() * 3400),
    y: courseY(pz) + (rp() - 0.5) * 3000,
    z: pz,
    r: 240 + rp() * 90,               // 星体半径（喷流长度按 6.5r 缩放）
    tilt: (rp() - 0.5) * 1.1,          // 喷流轴相对航向的倾角（弧度）
    spin: 0.55 + rp() * 0.75,          // 自转 rad/s
    seed: rp(),
    forced: false
  });
}

// W10 奇观 B：冰晶流星雨（体积内循环下落的晶体点云）
if (k > 1 && !horizon && ((k + 5) % 11 === 0)) {
  const rm = rng((hash(k, 19009) * 4294967295) >>> 0);
  const mz = z0 + CHUNK * (0.55 + rm() * 0.30);
  iceMeteors.push({
    x: baseRouteX(mz) + (rm() - 0.5) * 2400,
    y: courseY(mz) + 900 + rm() * 1400,
    z: mz,
    r: 1500 + rm() * 700,              // 云体积半径
    span: 4200 + rm() * 1800,          // 晶体下落行程
    count: 96,                          // 固定 96 顶点，一段点云 = 1 draw
    seed: rm(),
    forced: false
  });
}

// W10 奇观 C：古戴森断环遗迹（三段残缺的巨型环 + 供电导管辉光）
if (k > 3 && !horizon && (k % 17 === 9)) {
  const rd = rng((hash(k, 24001) * 4294967295) >>> 0);
  const dz = z0 + CHUNK * (0.45 + rd() * 0.35);
  const dSide = rd() < 0.5 ? -1 : 1;
  dysonRings.push({
    x: baseRouteX(dz) + dSide * (5200 + rd() * 2600),
    y: courseY(dz) + (rd() - 0.5) * 2200,
    z: dz,
    r: 2400 + rd() * 900,              // 环半径（几何单位 1.0 → r）
    tilt: (rd() - 0.5) * 0.9,
    arcs: [0.00, 1.92, 4.10],           // 三段弧的起始角（弧度），段间即「断口」
    arcLen: [0.93, 1.07, 0.88],         // 三段弧各自长度
    seed: rd(),
    forced: false
  });
}
\`\`\`

返回对象 **13740** 同步补三个字段：

\`\`\`js
const c={masses,shards,plates,galaxies,ships,gates,events,battles,stations,pulsars,iceMeteors,dysonRings,k};
\`\`\`

### 2.2 为什么不塞进 \`masses\` / \`galaxies\`

| 候选 | 现有消费者 | 后果 |
|---|---|---|
| \`masses\` | 引擎 src 1523–1539（行星/星体/黑洞绑定）、\`starfield.html\` 的 \`activeMasses\`、\`SFProbe.nearest()\`（23623–23633）、雷达/重力/轨道力学、\`isLocationSafe\` 泊松盘（13431–13442） | 奇观会变成可接近天体：雷达报警、重力井、最近天体播报、分离度校验全部被污染，且每颗都吃一个行星槽（7 槽，5+ 个 draw） |
| \`galaxies\` | 引擎 src 1490–1505（5 槽）、\`uFade\` 距离衰减 | 只有平面 quad 一种形状，无法表达喷流/点云/断环；且会挤掉真实星系 |
| \`stations\` | 引擎 src 1508–1520（3 槽，含 GLB 母舰 42 网格） | 会用掉最贵的绘制单元，预算直接爆 |

结论：新增兄弟数组，既有循环一行不改——这是唯一同时满足「零回归」与「≤45 call」的结构。

---

## 3. 对象池预分配策略（\`src/sf-gpu-v3-native-engine.js\`）

### 3.1 既有池模式（照抄的对象）

| 池 | 声明 | 构造 | 绑定 | 回收（隐藏） |
|---|---|---|---|---|
| \`planetPool\`（7 实例，共享 5 份几何） | 812 | 注释 949、循环 958、\`push\` 1032、\`sc.add\` 1031 | 1568–1643（最近优先排序 1569） | 1644–1646 |
| \`galaxyPool\`（5 Plane） | 813、共享 \`galGeo\` 1077 | 循环 1078–1097 | 1490–1505 | 1542 |
| \`stationPool\`（3 Group + 2 Torus） | 814 | 循环 1194–1208 | 1508–1520 | 1543 |
| \`gatePool\` / \`relicPool\` | 815 / 816 | 1175–1192 | 1648–1665 / 1667–1684 | 1665 / 1684 |
| \`bhGroup\`（单实例，core+disk+halo） | 821、构造 1039–1074 | 1039 | 1546–1566 | 1565（\`visible=false\`） |

共同点，必须沿用：
1. **构造期一次建完**（\`init()\` 内），运行期只 \`visible / position / scale / uniform\`；
2. **绑定槽位 = 命中数**，未命中槽位统一 \`visible = false\`（1542–1543、1644–1646）；
3. **材质/几何共享**（例如 7 个行星共用 \`shSphere\` 950 / \`shAtmo\` 951 / \`shRing\` 952 与 5 个 \`ShaderMaterial\`）；
4. **异步补丁后必须重编译**：GLB 回调里 1241 的 \`renderer.compile(self.scene, self.cam)\` 就是为了让「晚到的 42 个网格」在首帧前编译完；
5. **init 收尾统一预热**：1274–1277 \`this.renderer.compile(sc, cam); this.renderer.getContext().finish();\`——新池必须落在这行之前，否则 \`bench_perf_gc\` 的 \`new_programs == 0\` 闸会破。

### 3.2 三个新池

声明加在 **814 行 \`stationPool: []\` 之后**（块 809–827）：

\`\`\`js
pulsarPool: [],      // 2 实例：core + jets = 2 draw / 实例
meteorPool: [],      // 1 实例：单 Points = 1 draw
dysonPool: [],       // 1 实例：arcs + power = 2 draw
\`\`\`

构造加在 **1208 行（stationPool 循环结束）之后、1210 行母舰 GLB 之前**，共享几何一次建好：

\`\`\`js
// W10 奇观池：几何全部共享，运行期零分配
var shJetCone = new THREE.ConeGeometry(1.0, 4.4, 24, 6, true);  // 单个锥，两喷流复用同一几何
var shJetGeo  = new THREE.BufferGeometry();                       // 双锥合并：一份 geometry = 1 draw
// （把两个锥的 position/normal 顶点拼进同一属性数组，y 轴镜像，见 shader 草案的 abs(vLocalPos.y)）
var shPulsarCore = new THREE.SphereGeometry(1, 24, 16);
var shMeteorGeo = new THREE.BufferGeometry();                     // 96 顶点 + aOffset/aPhase/aSpeed
var shDysonArc = new THREE.TorusGeometry(1, 0.018, 6, 192, Math.PI * 2);  // 断口由 shader 与 drawRange 控制
var shDysonGlow = new THREE.TorusGeometry(1, 0.006, 6, 192, Math.PI * 2);

for (var qi = 0; qi < 2; qi++) {                     // 脉冲星槽 2
  var qGrp = new THREE.Group(); qGrp.visible = false;
  var qCore = new THREE.Mesh(shPulsarCore, new THREE.MeshBasicMaterial({ color: 0xcfeaff }));
  var qJets = new THREE.Mesh(shJetGeo, new THREE.ShaderMaterial({
    vertexShader: PULSAR_JET_VERT, fragmentShader: PULSAR_JET_FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uFade: { value: 1.0 }, uSeed: { value: 0.0 },
                uJetColA: { value: new THREE.Vector3(0.32, 0.62, 1.00) },
                uJetColB: { value: new THREE.Vector3(0.86, 0.96, 1.00) } }
  }));
  qGrp.add(qCore); qGrp.add(qJets); sc.add(qGrp);
  this.pulsarPool.push({ group: qGrp, core: qCore, jets: qJets, U: qJets.material.uniforms });
}

for (var mi2 = 0; mi2 < 1; mi2++) {                   // 流星槽 1
  var mGeo = shMeteorGeo.clone();                     // 仅槽 1 个，clone 也无运行期成本
  var mPts = new THREE.Points(mGeo, new THREE.ShaderMaterial({
    vertexShader: METEOR_VERT, fragmentShader: METEOR_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uFade: { value: 1.0 }, uSpan: { value: 1.0 } }
  }));
  mPts.visible = false; mPts.frustumCulled = false; sc.add(mPts);
  this.meteorPool.push({ points: mPts, U: mPts.material.uniforms, geo: mGeo });
}

for (var di2 = 0; di2 < 1; di2++) {                   // 戴森断环槽 1
  var dGrp = new THREE.Group(); dGrp.visible = false;
  var dArcMat = new THREE.ShaderMaterial({
    vertexShader: RING_VERT, fragmentShader: DYSON_FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uFade: { value: 1.0 }, uSeed: { value: 0.0 },
                uMetalA: { value: new THREE.Vector3(0.42, 0.47, 0.55) },
                uMetalB: { value: new THREE.Vector3(0.78, 0.74, 0.64) },
                uPower:  { value: new THREE.Vector3(0.34, 0.86, 1.00) } }
  });
  var dArc = new THREE.Mesh(shDysonArc, dArcMat);
  var dGlow = new THREE.Mesh(shDysonGlow, new THREE.MeshBasicMaterial({
    color: 0x66e2ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide }));
  dGrp.add(dArc); dGrp.add(dGlow); sc.add(dGrp);
  this.dysonPool.push({ group: dGrp, arc: dArc, glow: dGlow, U: dArcMat.uniforms });
}
\`\`\`

- 池容量合计 **4 个实例 / 7 个 draw**（详见 §4）。
- \`TorusGeometry\` 的断口：**不要**为三段弧各建一个几何（会变成 3 个 draw）；用一份整环几何 + \`drawRange\`/shader 角向遮罩（草案里 \`abs(sin(ang*1.5+0.6))\` 的 gap 项），一份 geometry 恒为 1 draw。
- 池内实例只在 init 建一次：\`renderer.info.memory.geometries/textures\` 在基线帧就已包含它们，因此「离开后回到基线」是可以精确相等比较的（不是模糊比较）。

### 3.3 绑定/回收插在 \`renderFrame\` 的哪里

既有的 chunk 世界同步循环：**src 1463–1540**（\`k0\` 1464、远端 chunk 清理 1472–1474、主循环 1476、\`env.chunk(k)\` 1477、星系 1490–1505、空间站 1508–1520、天体 1523–1539）。

1. 在 **1520 行之后、1522 行 \`// Masses\` 之前**插入三段绑定（与星系/空间站同构，最近优先）：

\`\`\`js
// W10 A: Pulsar bipolar jets — nearest-wins, beam visibility is the distance signal
if (ch.pulsars && pulsarIdx < this.pulsarPool.length) {
  for (var pj = 0; pj < ch.pulsars.length && pulsarIdx < this.pulsarPool.length; pj++) {
    var ps = ch.pulsars[pj];
    var pdist = Math.hypot(ps.x - gc.eye[0], ps.y - gc.eye[1], ps.z - gc.eye[2]);
    if (pdist < 1500 || pdist > 42000) continue;
    var pSlot = this.pulsarPool[pulsarIdx++];
    pSlot.group.visible = true;
    pSlot.group.position.set(ps.x, ps.y, -ps.z);
    pSlot.group.rotation.set(ps.tilt, t * ps.spin, 0.0);
    pSlot.core.scale.setScalar(ps.r);
    pSlot.jets.scale.setScalar(ps.r);
    // 喷流沿局部 y 轴，长度固定 6.5r：不再单独缩放 y
    pSlot.U.uTime.value = t;
    pSlot.U.uSeed.value = ps.seed;
    pSlot.U.uFade.value = Math.min(1.0, Math.max(0.0, (42000 - pdist) / 12000));
  }
}
// W10 B: Ice-crystal meteor shower — one Points, one draw
if (ch.iceMeteors && meteorIdx < this.meteorPool.length) { /* 同构：position / uSpan / uFade */ }
// W10 C: Ancient Dyson ring ruin — arcs + power conduit
if (ch.dysonRings && dysonIdx < this.dysonPool.length) { /* 同构：scale=r / tilt / uFade */ }
\`\`\`

2. 计数器初始化加在 **1469 行**（\`var galIdx = 0, stIdx = 0, gateIdx = 0;\`）→ 追加 \`pulsarIdx = 0, meteorIdx = 0, dysonIdx = 0\`。
3. 回收（隐藏未用槽）紧接 **1543 行之后**：

\`\`\`js
for (var pjH = pulsarIdx; pjH < this.pulsarPool.length; pjH++) this.pulsarPool[pjH].group.visible = false;
for (var mjH = meteorIdx; mjH < this.meteorPool.length; mjH++) this.meteorPool[mjH].points.visible = false;
for (var djH = dysonIdx; djH < this.dysonPool.length; djH++) this.dysonPool[djH].group.visible = false;
\`\`\`

即：**池内实例永久存在，只有 \`visible\` 变化**——这就是「离开后 100% 回收」的定义，也是 \`renderer.info.memory\` 能精确回到基线的机制。

### 3.4 调试/验收钩子

在引擎末尾（\`window.StarfieldGPURendererV3 = Engine;\` src **1872** 之前或之后都行）挂 \`window.StarfieldSpaceEvents3D\`，供验收工具强制触发。契约见 §7。

---

## 4. Draw Calls 预算核算

### 4.1 现有飞行态基线（实测，非估算）

来源 \`docs/PERF_BASELINE.json\`（\`tools/bench_perf_gc.py\` 产出，Chrome 158 + ANGLE/SwiftShader，1280x720，seed 5F3759DF）：

| 阶段 | \`draw_calls_p50\` | \`draw_calls_peak\` | triangles |
|---|---|---|---|
| \`cruise_1x\`（巡航，本战役基线） | **37** | 37 | 21,372 |
| \`warp_15x\` | 39 | 39 | 33,470 |
| \`blackhole_flyby\`（黑洞掠过） | 44 | **45** | 43,886 |
| \`planet_switch\`（星球切换） | 50 | 94 | 102,006 |
| \`hatch_toggle\` | 97 | 139 | 94,400 |

口径：\`renderer.info.render.calls\`，一帧内所有 \`r.render()\` 的 **max**（= scene pass），与 \`tools/bench_perf_gc.py:318–327\` 完全一致。
既有的 45 上限就是 \`bench_perf_gc.py:101\` \`CHECK_LIMITS["flight_draw_calls"] = 45\`，判定写在 \`904–909\`（\`draw_calls_p50 <= 45\`）。本战役沿用同一数字，**不新造口径**。

### 4.2 每种奇观占几个 call

| 奇观 | 实例构成 | 单实例 call | 池容量 | 该奇观 call |
|---|---|---|---|---|
| 脉冲星双极喷流 \`pulsar_jet\` | core（Sphere，1 MeshBasicMaterial）+ jets（双锥合并成 1 geometry，1 ShaderMaterial） | 2 | 2 | 4 |
| 冰晶流星雨 \`ice_meteor\` | 单个 \`THREE.Points\`（96 顶点，aOffset/aPhase/aSpeed） | 1 | 1 | 1 |
| 古戴森断环遗迹 \`dyson_ring\` | arcs（整环 1 geometry + 角向断口 shader）+ power glow ring | 2 | 1 | 2 |
| **合计最坏（三池全满）** | | | | **7** |

### 4.3 为什么总量 ≤ 45

| 情形 | 既有场景呼值 | + 奇观 | 结果 | 说明 |
|---|---|---|---|---|
| 巡航 \`cruise_1x\` + 三奇观全满 | 37 | +7 | **44 ≤ 45** | 唯一可同时满足三类奇观的帧；闸门取样即此 |
| 曲速 \`warp_15x\` + 三奇观全满 | 39 | +7 | 46 ❌ | 因此**曲速 ≥ 1 档时奇观绑定分支整体跳过**（\`env.warp\` 已在 env 里，23315），只保留背景帧；曲速是构图噪音，不展示奇观 |
| 黑洞掠过 \`blackhole_flyby\` | 45 | 0 | **45 ≤ 45** | \`horizon\` 分支（13451）不生成任何奇观；且 \`bhFound\`（1546）成立时三池强制隐藏，双重保险 |
| 星球切换 / 抽卡面板 | 94 / 139 | — | 不适用 | 这两个阶段本来就 >45，属于既有基线；\`bench_perf_gc\` 的 45 闸只判巡航段，本战役同样只判巡航段 |

三条额外约束（写进实现，验收工具会核）：
1. **单类强制触发增量 ≤ 4**：强制一类时其它两类被 \`clear()\`，实测增量应为 2 / 1 / 2。
2. **禁止运行期新建材质/几何**：否则 \`new_programs == 0\`（\`bench_perf_gc.py:920–921\`）与 \`memory.geometries\` 双闸都会破。
3. **禁止 runtime compile**：三池构造必须在 src 1274–1277 的 \`renderer.compile\` 之前完成。

---

## 5. GLSL ES 1.00 兼容 shader 草案

### 5.1 兼容约束（本仓库既有 shader 的实测事实）

- **不写 \`precision\`**：引擎全套 shader（src 15–530）没有一处 \`precision\` 声明——three.js r128 的 \`ShaderMaterial\` 会注入 \`precision highp float;\`；自己再写一遍会报重复声明。
- **GLSL ES 1.00 语法**：\`attribute\` / \`varying\` / \`gl_FragColor\` / \`gl_PointCoord\` / \`gl_PointSize\`（不是 \`in/out/fragColor\`）。
- **禁止 \`dFdx/dFdy/fwidth\`**：ES 1.00 无内置导数，需要时用解析法向或噪声梯度。
- **\`smoothstep(e0,e1,x)\` 必须 \`e0 < e1\`**：反序在规范里未定义。既有代码 src **389** \`smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.86, t)\` 是反序先例，能用但不保证跨驱动一致；新草案一律写成 \`1.0 - smoothstep(0.86, 1.0, t)\`。
- **字符串数组 + \`join('\n')\`** 的写法（src 362–400）沿用，便于 diff；需要噪声就拼 \`NOISE_GLSL\`（src **15–52**，含 \`hash13\` 16、\`noise3\` 21、\`fbm6\` 32、\`fbm4\` 38、\`ridged4\` 43）。
- **加法混合的 alpha 约定**：既有加法材质一律写 \`gl_FragColor = vec4(col * alpha, alpha)\`，见 src 445（黑洞盘）、441（透镜弧）。

### 5.2 脉冲星双极喷流

\`\`\`glsl
// PULSAR_JET_VERT — 双锥合并几何：y 正半轴一个锥，y 负半轴镜像同一组顶点
varying vec3 vLocalPos;
varying vec3 vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
\`\`\`

\`\`\`glsl
// PULSAR_JET_FRAG
NOISE_GLSL,                       // fbm4 复用，见 src 38
'varying vec3 vLocalPos;',
'varying vec3 vWorldPos;',
'uniform float uTime;',
'uniform float uFade;',
'uniform float uSeed;',
'uniform vec3 uJetColA;',         // 深处等离子蓝
'uniform vec3 uJetColB;',         // 近端炽白
'void main() {',
'  float ax = abs(vLocalPos.y);',                    // 0 = 星体，1 = 喷流末端（几何 y 已归一）
'  float span = 1.0 - smoothstep(0.72, 1.00, ax);',  // 升序；末端柔和收束
'  float head = exp(-ax * 4.2);',                    // 从极冠喷出的高速流束
'  float turb = fbm4(vec3(vLocalPos.xz * 6.0 + uSeed * 11.3, ax * 7.5 - uTime * 1.7));',
'  float knots = 0.5 + 0.5 * sin(ax * 46.0 - uTime * 3.1 + turb * 6.2);',  // 喷流节结
'  vec3 col = mix(uJetColA, uJetColB, clamp(head * 0.85 + knots * 0.35, 0.0, 1.0));',
'  float alpha = clamp((0.22 + 0.9 * head) * (0.42 + 0.58 * knots) * span * uFade, 0.0, 1.0);',
'  if (alpha < 0.004) discard;',
'  gl_FragColor = vec4(col * alpha * 1.6, alpha);',
'}'
\`\`\`

星体 core 不用新 shader：\`MeshBasicMaterial({ color: 0xcfeaff })\` + \`uFade\` 由 \`material.opacity\`（需 \`transparent:true\`）驱动。若要求 core 也有自发光光晕，直接复用 \`BH_DISK_FRAG\` 的 \`uLensMode=1\` 分支（src 435–443）会多一个 program；不建议。

### 5.3 冰晶流星雨

\`\`\`glsl
// METEOR_VERT — 96 顶点，位置全在原点，靠 aOffset 展开
'attribute vec3 aOffset;',      // 晶体在云体积内的随机起点（单位：云半径）
'attribute float aPhase;',      // 0..1 相位（错峰，避免同帧同相拖影成一块）
'attribute float aSpeed;',      // 0.06..0.22 循环速率
'varying float vAge;',
'varying vec3 vTint;',
'uniform float uTime;',
'uniform float uSpan;',
'uniform float uFade;',
'void main() {',
'  float t = fract(aPhase + uTime * aSpeed);',                 // 0..1 循环，帧率无关
'  vec3 p = position + aOffset * uSpan * (0.35 + 0.65 * t);',  // 沿云体积下落
'  vAge = t;',
'  vTint = mix(vec3(0.56, 0.82, 1.00), vec3(0.94, 0.99, 1.00), aPhase);',
'  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
'  gl_Position = projectionMatrix * mv;',
'  float atten = clamp(2400.0 / max(1.0, -mv.z), 0.30, 2.6);',  // 透视尺寸补偿
'  gl_PointSize = (1.6 + aSpeed * 6.4) * atten * (0.55 + 0.45 * (1.0 - t)) * uFade;',
'}'
\`\`\`

\`\`\`glsl
// METEOR_FRAG — 圆形雪晶 sprite，无导数、无 texture
'varying float vAge;',
'varying vec3 vTint;',
'uniform float uFade;',
'void main() {',
'  vec2 q = gl_PointCoord * 2.0 - 1.0;',
'  float d2 = clamp(dot(q, q), 0.0, 1.0);',
'  float core = 1.0 - smoothstep(0.04, 0.62, d2);',            // 升序硬芯
'  float halo = 1.0 - smoothstep(0.30, 1.00, d2);',            // 升序柔边（六角雪晶的近似）
'  float twinkle = 0.70 + 0.30 * sin(vAge * 61.0 + vTint.r * 37.0);',
'  float alpha = clamp((core * 0.85 + halo * 0.35) * twinkle * (0.35 + 0.65 * (1.0 - vAge)) * uFade, 0.0, 1.0);',
'  if (alpha < 0.004) discard;',
'  gl_FragColor = vec4(vTint * alpha * 1.9, alpha);',
'}'
\`\`\`

> \`gl_PointSize\` 的单位是像素：\`uFade\` 兼用于进出场淡出；\`frustumCulled = false\`（构造草案已设）避免包围盒把点云裁掉。

### 5.4 古戴森断环遗迹

\`\`\`glsl
// DYSON_FRAG（顶点用既有的 RING_VERT，src 362–371，输出 vLocalPos/vWorldPos）
NOISE_GLSL,
'varying vec3 vLocalPos;',
'varying vec3 vWorldPos;',
'uniform float uTime;',
'uniform float uFade;',
'uniform float uSeed;',
'uniform vec3 uMetalA;',
'uniform vec3 uMetalB;',
'uniform vec3 uPower;',
'void main() {',
'  float r = length(vLocalPos.xy);',
'  float t = clamp((r - 0.985) / (1.030 - 0.985), 0.0, 1.0);',   // 环带厚度的归一化
'  float ang = atan(vLocalPos.y, vLocalPos.x);',                 // -PI..PI
'  float n = fbm4(vec3(cos(ang) * 3.1, sin(ang) * 3.1, t * 6.0 + uSeed * 17.0));',
'  float gap = smoothstep(0.015, 0.115, abs(sin(ang * 1.5 + 0.62)));',   // 三段断口（升序）
'  float conduit = exp(-pow((t - 0.62) * 9.0, 2.0));',                   // 环背供电导管
'  float pulse = 0.55 + 0.45 * sin(ang * 9.0 - uTime * 0.85 + uSeed * 6.0);',
'  vec3 metal = mix(uMetalA, uMetalB, n);',
'  vec3 col = metal * (0.22 + 0.85 * gap) + uPower * conduit * pulse * 1.15;',
'  float alpha = clamp((0.20 + 0.72 * gap) * (0.45 + 0.55 * conduit) * uFade, 0.0, 1.0);',
'  if (alpha < 0.01) discard;',
'  gl_FragColor = vec4(col, alpha);',
'}'
\`\`\`

> 断口是**几何缺席**（三段弧之间不画）还是**shader 遮罩**（gap 项）二选一：若用 \`drawRange\` 分三段画，会变成 3 个 draw，直接吃掉预算；本方案用「整环 1 geometry + gap 遮罩 1 draw」，视觉上等价，成本减半。
> glow 环用 \`MeshBasicMaterial\`（加法、\`opacity\` 随 \`uFade\` 走），避免再加一个 shader program。

---

## 6. 游戏侧接入：Trauma / Credits / SFProbe

### 6.1 \`StarfieldTrauma\`（\`small\` 级）

- 定义：\`starfield.html:10407–10424\`；\`LEVELS: { small: 0.25, medium: 0.5, large: 0.85 }\` 在 **10411**；\`bump(level)\` 在 **10412–10416**（\`value = min(1, value + add * gain)\`）；\`tick(dt)\` 10417–10422（\`value -= decay*dt\`，返回 \`value² * 0.55\`）。
- 消费点：\`starfield.html:11679–11680\`（\`__traumaAmp\` 参与相机抖动）。
- 既有调用先例：\`10369\` \`bump('medium')\`、\`18643\` \`bump('large')\`（弹弓）。
- **接入**：奇观首次进入「发现半径」时打一次 \`small\`，每个 chunk 只触发一次（用 \`w.seen\` 标记，标记写在 chunk 记录上，随 chunk 一起被 \`chunks.delete\` 回收，不需要额外清理）：

\`\`\`js
// 放在星站邻近检测块（23286–23308）之后的同一函数里
if (!w.seen && wd < 3200) {
  w.seen = true;
  if (window.StarfieldTrauma) window.StarfieldTrauma.bump('small');
  if (window.StarfieldInFlightExtraction &&
      typeof window.StarfieldInFlightExtraction.addSecuredCredits === 'function') {
    window.StarfieldInFlightExtraction.addSecuredCredits(120, true);   // 见 6.2
  }
}
\`\`\`

幅度选择依据：\`small = 0.25\` 衰减 1.9/s → 单次约 0.13s 可感抖动，和 \`large = 0.85\`（弹弓 0.45s 猛抖）区分开；奇观是「发现」而非「冲击」，不该用 medium。

### 6.2 \`addSecuredCredits(amount, ignoreMultiplier)\`

- 签名：\`starfield.html:16814\` \`addSecuredCredits(amount, ignoreMultiplier)\`；倍率合成在 16816–16826（\`StarfieldShipUpgrades.getTractorMultiplier()\` + \`StarfieldCodexMilestone.get().bonus\`）；最终 \`finalAmount = round(amount * validBonus * codexMul)\` 16827。
- **\`ignoreMultiplier = true\` 的语义**（16820–16821 注释原文）：系统补偿类固定收益不吃牵引/图鉴加成。奇观发现奖励属于「系统补偿」，必须传 \`true\`，否则会被玩家词条放大成刷分口子。
- 先例：\`18248\` \`addSecuredCredits(80, true)\`（固定补偿）；对照 \`18666\` \`addSecuredCredits(round(280 * (1 + _slingB)))\`（带玩法倍率，不传第二参）。
- 建议值：\`120\`（介于 80 与 180 之间，与既有 Hatch 奖励 180 / 220 同量级）。

### 6.3 \`SFProbe\`（\`starfield.html:23618–23644\`）

现有字段：\`scans 23619\`、\`surges 23620\`、\`started() 23621\`、\`lead() 23622\`、\`nearest() 23623\`、\`relics() 23634\`、\`cores() 23637\`、\`surgeActive() 23641\`。

追加（23643 的 \`surgeActive\` 之后、闭合 23644 之前）：

\`\`\`js
wonders: 0,                                  // 累计发现次数（每类各 1）
spaceEvents: function () {
  return (window.StarfieldSpaceEvents3D && typeof window.StarfieldSpaceEvents3D.state === 'function')
    ? window.StarfieldSpaceEvents3D.state() : null;
}
\`\`\`

\`wonders\` 的语义：奇观**进入视野并完成绘制**的次数累加，与 \`surges\`（弹弓）并列，是「本次会话统计」的一部分（10315–10353 的会话统计已消费 \`SFProbe.surges\`）。验收工具只把它当辅助证据打印，不作判据。

> 可选：\`getState()\`（23658 一整行）末尾追加 \`wonders:window.StarfieldSpaceEvents3D?window.StarfieldSpaceEvents3D.count():0\`，让既有调试 HUD 直接看到；不是必须项。

---

## 7. 验收契约：\`window.StarfieldSpaceEvents3D\`

验收工具**只认这个契约**。缺任何一项即输出 \`NOT IMPLEMENTED\`（exit 3），绝不当 PASS。

\`\`\`js
window.StarfieldSpaceEvents3D = {
  VERSION: 1,
  kinds: Object.freeze(['pulsar_jet', 'ice_meteor', 'dyson_ring']),
  FIELDS: Object.freeze({ pulsar_jet: 'pulsars', ice_meteor: 'iceMeteors', dyson_ring: 'dysonRings' }),

  // 验收专用开关：true = 三类奇观一律不绑定（池/几何仍在，只是 visible 恒 false）
  muted: false,
  mute: function (on) { this.muted = !!on; return this.muted; },

  // 在当前 chunk 的对应字段里推入一条 forced:true 记录；渲染下一帧即生效
  // 返回 { ok:true, kind, chunk:k0, field:'pulsars', count:n }
  // 语义：force() 同时把「本类独奏」打开（solo = kind），其余两类在绑定阶段被跳过，
  // 这样单类增量才能干净地测成 2 / 1 / 2 而不是叠加自然生成的同类实例。
  force: function (kind, opts) { ... },

  // 遍历所有缓存 chunk，移除 forced:true 记录并关闭 solo；返回被移除条数
  clear: function () { ... },

  // 池与绑定状态（每帧由 renderFrame 尾部回填）
  // { muted:false, solo:null, travel, chunk, forced:n,
  //   active:{ pulsar_jet:0, ice_meteor:0, dyson_ring:0 },   // 本帧实际绑定的槽数
  //   pool:{ pulsar_jet:{used,free,capacity:2}, ice_meteor:{...capacity:1}, dyson_ring:{...capacity:1} },
  //   draws:{ pulsar_jet:0, ice_meteor:0, dyson_ring:0 } }
  state: function () { ... },

  count: function () { ... }        // = state().forced
};
\`\`\`

约束：
- \`force()\` 必须让 \`window.chunk(k0)[FIELDS[kind]]\` 的 \`length\` 真正增加（不是只设一个引擎内部标志）——验收工具会读回数组长度作为「挂载真的生效」的证据。
- \`state().active[kind] > 0\` 表示「本帧有实例被绑定并绘制」；\`clear()\` 后下一个渲染帧必须回到 0，且 \`pool[kind].free === capacity\`。
- 不在 \`force()\` 里创建几何/材质；只改数据与 \`visible\`。

---

## 8. 验收工具：\`tools/verify_space_events_3d.py\`

\`\`\`bat
D:\software\miniconda\python.exe tools\verify_space_events_3d.py --self-test     :: 纯 Python 判据自证，PASS 才可信
D:\software\miniconda\python.exe tools\verify_space_events_3d.py --check         :: 实机验收（当前应输出 NOT IMPLEMENTED，exit 3）
D:\software\miniconda\python.exe tools\verify_space_events_3d.py --check --json out.json --shots shots\
\`\`\`

判定四闸（每类奇观独立跑一遍）：
1. \`gl.getError() === 0\`：取帧**前**一次、取帧**后**一次，两次都必须 0；
2. \`renderer.info.render.calls\`：\`wonder <= 45\` 且 \`wonder - baseline <= 4\`；
3. 像素证据：奇观帧 vs 纯星空基线帧，\`mean |Δluma| > 0.02\` 或 16-bin 直方图 \`L1 > 0.1\`（证明不是空气渲染）；同时打印 ambient noise（基线帧 vs 基线帧）作为可分辨性参考；
4. 回收：离开后 \`renderer.info.memory.geometries\` 与 \`textures\` **精确等于**基线，且 \`active[kind] == 0\`、\`free == capacity\`。

\`--self-test\` 用同一份 \`judge()\` 判纯 Python 的假证据：帧差过小、对象未回收、draw call 超预算、GL 报错、契约缺失，逐一断言被判 FAIL / NOT IMPLEMENTED——防止「判定逻辑只会说 PASS」。

---

## 9. 风险与对策

| 风险 | 对策 |
|---|---|
| \`renderer.info\` 每 pass 重置，读到 1 | 交验工具包 \`r.render\` 取 max（同 \`bench_perf_gc.py:318–327\`）；实施侧无需处理 |
| 三奇观同时在视锥 → 44 call 已贴线 | 曲速档整体跳过奇观绑定；黑洞 chunk 不生成；不要让冰晶流星雨再拆成「点云 + 尾迹」两个 draw |
| 断环用三段弧几何 → 3 call | 整环 1 geometry + shader 角向 gap（§5.4） |
| \`renderer.compile\` 之前建池 → 首帧卡顿 + program 增长 | 三池构造插在 src 1208 之后、1274 之前 |
| 反序 \`smoothstep\`（既有先例 src 389） | 新草案全部 \`1.0 - smoothstep(升序)\`；评审时 grep \`smoothstep(1.0\` 排除 |
| 像素差被环境噪声（星点闪烁/行星自转）淹没 | 实测同锚点同 seed；工具打印 ambient noise 并在噪声 ≥ 阈值时标记证据失效（不给假 PASS） |
| 重新 build 后 html 引擎块行号漂移 | 本文件引擎侧行号一律以 \`src\` 为准（+36199 换算）；chunk 侧（13425/13740 等）不在任何 \`id\` 块内（所在 script 块起始 10438、无 id → 不被 \`build_starfield.py\` 抽取），行号稳定 |
| 奇观被 \`chunks.delete\`（1473）提前回收导致计数抖动 | \`force()\` 每次验收只作用于当前 chunk 且测量窗口内 \`travel\` 被钉住（工具侧 \`hold\`） |

## 10. 实施顺序 checklist

1. \`src/sf-gpu-v3-native-engine.js\`：新增 shader 常量（§5）、三池声明（814 后）、三池构造（1208 后）、三计数器（1469）、三段绑定（1520 后）、三段隐藏（1543 后）、\`window.StarfieldSpaceEvents3D\` 契约（§7）。
2. \`starfield.html\`：13428 三个空数组、13739 后三块生成、13740 返回对象、23286–23308 后 Trauma/Credits 接入、23643 前 \`SFProbe.wonders/spaceEvents\`。
3. \`python tools/build_starfield.py build --out starfield.built.html\` 校验引擎块替换（本地验证用，不要覆盖主文件）。
4. \`python tools/verify_space_events_3d.py --check\` → 期望 \`PASS\`，贴出三类奇观的 calls 增量与像素差。
5. \`python tools/bench_perf_gc.py --check\` 回归：\`new_programs == 0\`、\`draw_calls_p50 ≤ 45\` 不得退化。

