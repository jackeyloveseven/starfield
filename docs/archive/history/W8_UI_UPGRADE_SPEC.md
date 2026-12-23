# W8 UI 升级实施方案：Codex 筛选条 / PhotoStudio 增强 / 预览上下文预算

> 本文只是实施方案（只读调研产物），**不含任何代码改动**。所有行号都来自下面这个精确快照，实施前请先核对 sha256；若文件已变，用第 0 节的锚点解析器重新取行号，不要盲按数字插入。

---

## 0. 阅读须知：快照、行号漂移与锚点解析

### 0.1 本方案的行号基准

| 项 | 值 |
|---|---|
| 文件 | starfield.html（仓库根） |
| 字节数 | 8,683,401（调研起点 8,683,430；29 字节差来自 W8-c 字号提交，行数不变） |
| 行数 | 39,390（两次快照读数一致） |
| sha256 | 「0E8D19120AB918DBF6BE3C72A320071998DE04B9FADA97E39F083A638C907951」 |
| mtime | 2026-12-10 22:55:28 +08:00 |
| git HEAD | 「85fc37f」（starfield.html 相对 HEAD 干净） |
| 调研起点 | sha256 967B…D84968AC / HEAD 2ba9a85 / mtime 22:29:48；锚点行号与当前快照逐条一致，见 0.3 |

**为什么和任务书给的行号对不上（证据，不是猜）**：任务书写的「Codex 约 L10580-10760 / PhotoStudio 约 L10746-10820」是加注入前的旧坐标。当前工作区里兄弟任务已经把存档管理器整块注入到 L110 处（「git diff --unified=0 -- starfield.html」只有一个 hunk：「@@ -109,0 +110,1010 @@」，+1010 行），之后所有行号整体下移。实测：

- 「const Codex = {」在 **L11690**（不是 10580）
- 「const PhotoStudio = {」在 **L11910**（不是 10746）
- 「window.Codex = Codex;」在 **L11905**

任务书其余数字也要按数据核实：天体档案 **10** 张卡（L11694-11705），深空奇观 **11** 张（L11706-11718，其中 10 张是 W1-W7 + G1/E1/U1，第 11 张是 W8 新增的 tesseract，L11717），里程碑 **5** 条（L11719-11725），手记 73 篇（tab 文案 L9305）。「7 种行星类型 / 10 种奇观」对应的是两张生成用表：PLANET_TYPES = 7 条（L13032），PLANET_MANIFESTATIONS = 10 条（L13105，id 在 L13107-13161；paletteForWorld 注释 L37754 明确写「all 7 PLANET_TYPES + 10 PLANET_MANIFESTATIONS」）。**卡片分类体系 ≠ 生成体系**，所以第 2 节的筛选设计必须显式给出映射表，不能把 10 张天体卡硬塞进 7 个类型里。

### 0.2 锚点解析器（脚本化落地的第一步）

行号会漂，锚点不会。任何替换脚本都先跑这个（PowerShell），把锚点解析成当前行号并断言唯一：

~~~powershell
$p = Join-Path (Get-Location) 'starfield.html'
$lines = [System.IO.File]::ReadAllLines($p)
$anchors = @(
  'id="codex-modal"',
  'class="codex-tabs"',
  'id="codex-body-content"',
  'const Codex =',
  'window.Codex = Codex;',
  'id="photo-ui"',
  'id="photo-frame-guide"',
  'const PhotoStudio =',
  'captureToCanvas: function',
  'var CardOrbGL =',
  'boot: function ()',
  'if (window.SFPlanetGL) {',
  'window.StarfieldGPURendererV3 = Engine;'
)
foreach ($a in $anchors) {
  $hits = @()
  for ($i = 0; $i -lt $lines.Length; $i++) { if ($lines[$i].Contains($a)) { $hits += ($i + 1) } }
  if ($hits.Count -ne 1) { throw "ANCHOR-NOT-UNIQUE: $a -> $hits" }
  '{0,-46} L{1}' -f $a, $hits[0]
}
~~~

计数基线（改前必须知道，改后必须不变。见第 4/5 节验收）：

~~~powershell
$lines = [System.IO.File]::ReadAllLines((Join-Path (Get-Location) 'starfield.html'))
"THREE.WebGLRenderer lines = " + (@($lines | Where-Object { $_.Contains('new THREE.WebGLRenderer') }).Count)   # 期望 5
"getContext(webgl*) lines  = " + (@($lines | Where-Object { $_.Contains("getContext('webgl") }).Count)        # 期望 4
~~~

### 0.3 复核记录（跨两个快照，行号未漂）

调研起点（22:29:48，HEAD 2ba9a85，工作区把存档管理器注入在 L110，+1010 行）与当前快照（HEAD 85fc37f，starfield.html 干净）逐锚点复核过，**17 个锚点全部命中同一行号**，因此第 2-3 节的插入行号对两个快照都成立：

| 锚点 | 行号 | 锚点 | 行号 |
|---|---|---|---|
| id="codex-modal" | 9293 | id="photo-ui" | 9321 |
| class="codex-tabs" | 9302 | id="photo-frame-guide" | 9328 |
| id="codex-body-content" | 9308 | const PhotoStudio = | 11910 |
| const Codex = | 11690 | captureToCanvas: function | 38603 |
| window.Codex = Codex; | 11905 | var CardOrbGL = | 39099 |
| boot: function () | 39117 | if (window.SFPlanetGL) { | 39268 |
| const PLANET_TYPES | 13032 | const PLANET_MANIFESTATIONS | 13105 |
| id="sf-gpu-stage" | 9163 | id="landscape" | 9164 |
| window.StarfieldGPURendererV3 = Engine; | 39092 | window.Codex / PhotoStudio 方法 | 见 1.1/1.3 |

说明：W8-c 的两笔字号提交只改 style 块里的 `font-size` 数值、没有增删行，所以行号稳定；本文新增的 CSS 片统一用 9.5px（label 类），与 W8-c「label-class 暂留 9.5」的口径一致。若后续归档任务再增删 style 块的行，仍要重跑 0.2。

---

## 1. 现状事实（全部为 grep/read 实测，含行号）

### 1.1 Codex 对象（L11690-11905）

| 内容 | 行号 |
|---|---|
| 「const Codex = {」 / activeTab / discovered / database | 11690 / 11691 / 11692 / 11693 |
| database.celestial（10 张，cond: m => ...） | 11694-11705 |
| database.wonders（11 张，cond: ev => ev.type === ...） | 11706-11718 |
| database.milestones（5 条，check: () => ...） | 11719-11725 |
| init()：恢复 localStorage、绑 .codex-tab、绑 #codex-toggle / #codex-close-btn | 11728-11746 |
| discover(id, name)：合并既有 localStorage 后写 starfield_codex_v1 | 11748-11768 |
| toggle() / open() / close() | 11770 / 11779 / 11787 |
| render()：body.innerHTML='' → 建 .codex-grid → 按 activeTab 三分支 → 写 #codex-stats-counter | 11794-11855 |
| checkCelestialEncounter(m) / checkWonderEncounter(ev) / unlock(id, meta) | 11857 / 11879 起 / 11888 起 |
| window.Codex = Codex;（对外方法集合 = 上述全部 + discovered/database/activeTab 字段） | 11905 |

**卡片 DOM 契约（render 生成，L11809-11817）**：

~~~html
<div class="codex-card unlocked|locked">
  <div class="codex-card-tag mono">{tag} · DISCOVERED|UNKNOWN</div>
  <h4 class="codex-card-title serif">{name|未知未名天体}</h4>
  <p class="codex-card-desc serif">{desc|提示}</p>
  <div class="codex-card-foot mono">发现于 X KLY | 坐标加密中</div>
</div>
~~~

- 卡片**目前没有任何 canvas、没有任何点击事件**（grep codex-card 只命中 CSS 与 render 字符串），这是加预览的切入点：新增 canvas 与 click 都只在这段 render 里，不牵动其它模块。
- 模态容器 id="codex-modal" 的 DOM 在 **L9293**，结构：.codex-header（9295-9301）→ .codex-tabs（9302-9307）→ .codex-body#codex-body-content（9308-9310）→ .codex-footer（9311-9316）。计数器 #codex-stats-counter 在 9312。
- 打开/关闭靠 #codex-modal 的 classList.add/remove('open')（11782 / 11790）+ body.sf-modal-open。**没有 display 切换代码**，所以判断「是否打开」请用「document.getElementById('codex-modal').classList.contains('open')」，不要依赖 offsetParent。
- Codex 样式全部压在 style#sf-ui-codex（**L7944-8088**）里，选择器统一带 #codex-modal 前缀且大量 !important。新增筛选条必须写在这个 style 块内（放在 8088 的 /style 之前），否则会被基础样式压掉。
- 网格列数：桌机 3 列（原样式 L7015，现位于 sf-ui-codex 内），≤760px 单列（L7074 区块，同块内）。

### 1.2 CardOrbGL：页面里唯一「可旋转的高质量星球」渲染器

**结论先给：它是独立 WebGL 上下文（独立离屏 canvas + 独立 WebGLRenderer），不是主引擎共用上下文；但它是「卡片星球」这条链路的唯一实例，复用它做 Codex 预览 = 新增 0 个上下文。**

| 事实 | 证据行号 |
|---|---|
| var CardOrbGL = {...}，整体是主引擎 IIFE 内的私有变量，**没有挂到 window** | 39099；IIFE 收尾 39275 |
| boot() 内 document.createElement('canvas')（420x420）+ new THREE.WebGLRenderer | 39107-39123 |
| 建球 SphereGeometry(1, 80, 56) + PLANET_FRAG（6-octave domain warp 行星着色器） | 39129-39131 |
| 大气壳 SphereGeometry(1.135) + ATMO_FRAG（BackSide/Additive） | 39136-39145 |
| 环 RingGeometry(1.26, 2.15, 112, 3) + RING_FRAG | 39154-39161 |
| 卫星 / 金色环（wonder） | 39163-39178 |
| 预热编译 r.compile(sc, cam); r.getContext().finish(); | 39185 |
| 句柄保存 this.glCanvas = cv; this.renderer = r; | 39191-39192 |
| renderTo2D(p)：入参 p.canvas、p.ctx、p.item{hue,tier,manif}、p.rotY、p.rotX | 39194-39265 |
| renderTo2D 里 px = max(280, round(clientWidth * min(dpr,2)))，然后 renderer.render → ctx2.drawImage(glCanvas) | 39250-39262 |
| 卡面入口是 ProceduralPlanet.prototype.render 里的 SFPlanetGL.frame(this) | 30637-30653（调用点 30645） |
| 覆盖安装：window.SFPlanetGL.frame = function(p){ if (CardOrbGL.renderTo2D(p)) return true; ... } | 39268-39274 |
| 2D 兜底预览 window.StarfieldHatch.drawPlanetPreview(canvas, item)（纯 Canvas2D，无 GL） | 30655-30665 |
| hue → typeIdx 映射是 Math.floor(hue/52)%7 | 39203 |
| 调色 paletteForWorld(fakeW, 1)，fakeW.typeIdx + fakeW.manif.id | 39203-39204；paletteForWorld 定义 37945 |

要点：

1. **不要新建上下文**。CardOrbGL 的 canvas 420x420、antialias:true、alpha:true，只在第一次 renderTo2D 时 boot()；之后所有卡片复用同一个渲染器和同一个离屏 canvas。Codex 预览只要走 window.SFPlanetGL.frame({...}) 或（更好）挂出来的 window.CardOrbGL.renderTo2D(...)，调用的就是这一个既有上下文。
2. **它自带旋转入参**：p.rotY / p.rotX 直接写进 body.rotation（39195 区域），所以「实时可旋转」不需要任何新代码，只要每帧喂角度。
3. **「2K」是着色器档位不是分辨率**：renderTo2D 的上限是 max(280, clientWidth*dpr)，dpr 被夹到 2。320 CSS px 的预览 = 640px 缓冲。要在文档/验收里说清这一点，别把 640px 说成 2048px。
4. **它没有 webglcontextlost 监听**（对比主引擎 38076-38083、SFPlanetGL 33558、LivingPlanetEngine 28315），上下文一丢就会静默黑卡。第 2 节给加固补丁。

### 1.3 PhotoStudio（L11910-12069）

| 内容 | 行号 |
|---|---|
| 对象字段 active/filter/ratio/shotsTaken/origPaused | 11910-11915 |
| init()：绑 #photo-toggle / #photo-exit-btn / #photo-export-btn、.photo-btn[data-filter]、.photo-btn[data-ratio] | 11917-11939 |
| toggle() / open() / close() | 11941 / 11945 / 11964 |
| applyFilter()：4 个分支设 canvas.style.filter | 11980-11992 |
| applyRatio()：给 #photo-frame-guide 设 inset box-shadow 画遮幅 | 11994-12003 |
| exportWallpaper() 全流程 | 12005-12068 |

导出流程（12005-12068）逐行拆解：

~~~js
expCanvas = createElement('canvas'); expCanvas.width = canvas.width; ...
expCtx = expCanvas.getContext('2d');
// 12014-12017：按 this.filter 设 expCtx.filter（CSS filter 语法）
// 12019：window.StarfieldGPURendererV3.captureToCanvas(expCtx, w, h)  ← 画 3D 层
// 12020：expCtx.drawImage(canvas, 0, 0)                            ← 再画 2D 层
// 12024-12029：cinema 遮幅
// 12032-12042：水印文字（18px serif / 11px mono）
// 12045：toDataURL('image/png') → Android saveImageToGallery 或 <a download>
~~~

captureToCanvas 本体（L38603-38607）：

~~~js
captureToCanvas: function (ctx2d, targetW, targetH) {
  if (!this.inited || this.failed || !this.renderer || !this._lastEnv) return;
  this.renderFrame(this._lastEnv);
  ctx2d.drawImage(this.renderer.domElement, 0, 0, targetW, targetH);
},
~~~

它**没有返回值**，失败时静默 no-op——这是「导出全黑」的头号嫌疑点（详见 3.3）。

图层结构（决定导出合成顺序，不能想当然）：

- #sf-gpu-stage 在 DOM **L9163**，#landscape 在 **L9164**；CSS 在 **L36662-36674**：#sf-gpu-stage{position:absolute;inset:0;z-index:0}、#landscape{z-index:1;background:transparent !important}。即 3D 层在下、2D 层在上（注释 L36657 也写明 under #landscape）。
- 2D 层上下文在 **L11463** 用 {alpha:false, ...} 创建；主循环 GPU 命中分支（**L24333-24350**）每帧 ctx.clearRect(0,0,W,H) 后只画 sparse 叠加（声呐/轨道/天象/隧道/座舱）。
- 因此导出时 drawImage(canvas) 搬的是 2D 层位图：**若 alpha:false 被浏览器兑现，它就是一张不透明黑板**，会盖掉先画的 3D 层；若浏览器忽略 alpha 选项（Chrome 对 2D ctx 的历史行为），它透明，3D 层能透出来。两种浏览器行为都存在，**必须运行时判定**，不能赌（判据代码见 3.3）。

现有滤镜（DOM L9333-9337，JS 11980-11992）：none/ink/gold/film/mono 五个按钮，滤镜只设在 canvas（= #landscape）上——**只影响 2D 层，不影响 3D 场景**。这是第二个必须一起修的点（3.2）。

### 1.4 WebGL 上下文清单与预算（实测）

源码中共 **8 个创建点**（new THREE.WebGLRenderer 5 个 + 裸 getContext('webgl2'/'webgl') 4 行 = 去重后 3 个站点）：

| # | 行号 | 归属 | 生命周期 |
|---|---|---|---|
| 1 | **16038** | bootHoleGL() 黑洞吸积盘（裸 WebGL2，离屏） | 懒启动；启动后常驻（16128 调用） |
| 2 | **19999/20005** | bootStarfieldGL() 星空点精灵（裸 WebGL2，webgl 兜底，离屏） | 启动即建（20437/20519） |
| 3 | **23900** | _detectGpu() GPU 探测上下文 | 建完立刻 WEBGL_lose_context.loseContext()（23904-23905），瞬时 |
| 4 | **28327** | LivingPlanetEngine（this.renderer） | 被主引擎在 **L37231** 处 enabled=false 直接禁用，正常路径不 boot |
| 5 | **33561** | SFPlanetGL.boot(canvas2d)（卡面/地表层，单实例移动 canvas） | 懒启动；被 CardOrbGL 覆盖后通常不 boot（39268-39274） |
| 6 | **34359** | SFSurface.enter() 地表降落（#sf-surface-canvas） | 进入时新建、退出 dispose()+forceContextLoss()（**34600**），临时 +1 |
| 7 | **38063** | 主引擎 StarfieldGPURendererV3（#sf-gpu-stage） | 首帧 init，常驻 |
| 8 | **39123** | CardOrbGL（离屏 420） | 首次卡面渲染时 boot，之后常驻 |

**仓库已有的上下文契约（不是本文发明）**：tools/verify_mobile_layout.py:299-311 写明——

- 主上下文只允许 1 个，且必须是 #sf-gpu-stage（ids.count('sf-gpu-stage') !== 1 即 FAIL）；
- 基线：**移动端 3 个**（主舞台 + 黑洞 holeGL + 星空点 starfieldGL），**桌面端 4 个**（多一个卡片/地表 GL 层）；
- 硬上限：移动端 **4**、桌面端 **5**；
- 另有 **+1 容差**：辅助上下文释放依赖 GC 时机，实测偶发多活 1 个（横屏一次违例，复跑恢复）。

所以运行期真实数字是 **3（移动）/4（桌面），上限 4/5**，不是「5 个渲染器同时活着」；5 是 new THREE.WebGLRenderer 的**创建点**数量（W7 兄弟任务的记录说的是创建点，本文已核实）。docs/ARCHITECTURE_AND_REDESIGN_ROADMAP.md:32 也记录了 Android WebView 上下文配额极易 Context Lost，这也是那套契约的由来。

**预算结论（详见第 4 节验收）**：桌面 4/5 还剩 1 格、移动 3/4 还剩 1 格，但都只剩**一格**，而且还要给 SFSurface 的临时 +1 与 GC 容差让路。**新增一个「Codex 预览专用上下文」会在任何一次地表进入或 GC 叠加时直接冲破上限**（桌面 5+1 > 5、移动 4+1 > 4，审计直接 FAIL）。必须复用第 8 号 CardOrbGL 或第 1/2 号既有上下文，不能新建。

---

## 2. 升级项 A：Codex 筛选条

### A0 目标

在「天体档案 / 深空奇观 / 航行手记 / 探索里程碑」四个 tab 之上加一条筛选条，三维度：

1. **行星类型（7）**：PLANET_TYPES 的 7 个 id（L13032 起：ocean / lava / forest / city / ice / desert / gas）。只作用于「天体档案」tab；没被 7 类覆盖的 3 张卡（gargantua 黑洞、protoss_crystal、zerg_biomorphic）用第 8 个 other 片兜住，避免出现「选了类型就永远看不到这 3 张」的死角。
2. **深空奇观（10）**：database.wonders 里 10 张正典卡（W1-W7 + G1/E1/U1），只作用于「深空奇观」tab；第 11 张 tesseract（L11717，W8 新增高维房间）不设片，只在「全部」下出现（它本身是 cond: () => tessT > 0 的临时解锁项）。
3. **仅看已解锁**：对「天体档案 / 深空奇观」按 this.discovered 过滤；对「航行手记」按现有 idx < discCount 的 isDisc 过滤；「探索里程碑」不参与（成就是 check() 实时计算，不是「已解锁档案」，硬套会误导）。

筛选条是 tab 感知的：类型组只在 celestial 显示，奇观组只在 wonders 显示，开关常驻。状态按 tab 记忆，切 tab 不串味。

### A1 卡片 → 类型映射表（必须显式，因为数据里没有这个字段）

| 卡片 id | 行号 | 类型片（PLANET_TYPES id） | 类型中文 | 预览 hue（floor(hue/52)%7 命中桶） | 环/卫星 |
|---|---|---|---|---|---|
| gargantua | 11695 | other（黑洞 kind 4，非 7 类） | 其他 | 无预览（见 A8.1） | — |
| miller | 11696 | ocean | 深海流体 | 20 | 无环 / 无卫星（tier common） |
| super_earth | 11697 | forest | 翠绿生态 | 121 | 无环（121%3=1）/ 有卫星 |
| colossus | 11698 | gas | 气态巨星 | 330 | **有环**（330%3=0 且 tier epic）/ 有卫星 |
| lava_fissure | 11699 | lava | 熔火玄武 | 61 | 无环（61%3=1）/ 有卫星 |
| europa_ice | 11700 | ice | 极寒冰原 | 230 | 无环（230%3=2）/ 有卫星 |
| dune_arrakis | 11701 | desert | 沙丘瀚海 | 280 | 无环（280%3=1）/ 有卫星 |
| cyber_metropolis | 11702 | city | 文明城网 | 172 | 无环（172%3=1）/ 有卫星 |
| protoss_crystal | 11703 | other（晶体，非 7 类） | 其他 | 232 | 可选（232%3=1，无环） |
| zerg_biomorphic | 11704 | other（有机，非 7 类） | 其他 | 122 | 无环（122%3=2） |

> 为什么 hue 要挑「%3」：renderTo2D 的环判定是 tier === 'epic'|'legend'|'myth' || (hue % 3 === 0)（L39221），卫星是 tier !== 'common'（L39232）。上表把这两件事一起编进了 hue 与 tier，实施时**不要直接用 id 的哈希**。
>
> other 片显示 3 张：gargantua、protoss_crystal、zerg_biomorphic。这 3 张里只有晶体/有机有行星预览；黑洞卡保持静态（CardOrbGL 只会画球体，硬画会变成「黑色球」误导玩家）。

奇观筛选只是索引：10 个片各对应 1 张卡（dyson_ring 11707、wormhole_sphere 11708、gundam_relic 11709、eva_longinus 11710、ultraman_m78 11711、voyager_probe 11712、dimension_foil 11713、pillars_of_creation 11714、monolith_artifact 11715、ghost_fleet 11716）；tesseract（11717）只在「全部」出现。验收数字因此是确定的。

### A2 DOM：插到 L9307 之后、L9308 之前

L9307 是 .codex-tabs 的闭合 div，L9308 是 .codex-body。在两者之间插入（**同时插入预览容器**，见 A8.3）：

~~~html
    <div class="codex-filterbar" id="codex-filterbar" data-tab="celestial" role="toolbar" aria-label="图鉴筛选">
      <div class="codex-fgroup" data-axis="type" aria-label="行星类型">
        <span class="codex-flabel mono">类型</span>
        <button type="button" class="codex-fchip active" data-axis="type" data-val="all">全部</button>
        <button type="button" class="codex-fchip" data-axis="type" data-val="ocean">海洋</button>
        <button type="button" class="codex-fchip" data-axis="type" data-val="lava">熔岩</button>
        <button type="button" class="codex-fchip" data-axis="type" data-val="forest">翠绿</button>
        <button type="button" class="codex-fchip" data-axis="type" data-val="city">城网</button>
        <button type="button" class="codex-fchip" data-axis="type" data-val="ice">冰原</button>
        <button type="button" class="codex-fchip" data-axis="type" data-val="desert">荒漠</button>
        <button type="button" class="codex-fchip" data-axis="type" data-val="gas">气态</button>
        <button type="button" class="codex-fchip" data-axis="type" data-val="other">其他</button>
      </div>
      <div class="codex-fgroup" data-axis="wonder" aria-label="深空奇观">
        <span class="codex-flabel mono">奇观</span>
        <button type="button" class="codex-fchip active" data-axis="wonder" data-val="all">全部</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="dyson_ring">戴森环</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="wormhole_sphere">球面虫洞</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="gundam_relic">折翼机体</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="eva_longinus">朗基努斯</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="ultraman_m78">M78 星云</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="voyager_probe">旅行者</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="dimension_foil">二向箔</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="pillars_of_creation">创生之柱</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="monolith_artifact">方尖碑</button>
        <button type="button" class="codex-fchip" data-axis="wonder" data-val="ghost_fleet">幽灵旗舰</button>
      </div>
      <button type="button" class="codex-ftoggle" id="codex-unlocked-only" aria-pressed="false">仅看已解锁</button>
      <span class="codex-fcount mono" id="codex-filter-count">10 项</span>
    </div>
~~~

注意：codex-flabel 与奇观片的文字都走 mono 字族，和现有 codex 的排版语言一致（现有 tag/foot 都是 mono）。**不要**在按钮里放 i 图标或 emoji，codex 面板目前是纯文字体系。

### A3 CSS：插到 L8088 之前（sf-ui-codex 块内）

~~~css
/* W8: 图鉴筛选条（与 tabs 同为发丝下划线语言，不引入新圆角/新底色） */
#codex-modal .codex-filterbar{
  display:flex !important;align-items:center !important;flex-wrap:nowrap !important;
  gap:18px !important;overflow-x:auto !important;scrollbar-width:none !important;
  padding:10px 0 12px 0 !important;
  border-bottom:1px solid rgba(230,237,242,.08) !important;
}
#codex-modal .codex-filterbar::-webkit-scrollbar{display:none}
#codex-modal .codex-fgroup{display:flex !important;align-items:center !important;gap:2px !important;flex:0 0 auto !important}
#codex-modal .codex-flabel{
  font-family:var(--ui-mono) !important;font-size:9.5px !important;letter-spacing:.24em !important;
  color:rgba(230,237,242,.30) !important;margin-right:6px !important;
}
#codex-modal .codex-fchip{
  background:none !important;border:0 !important;border-radius:0 !important;
  border-bottom:1px solid transparent !important;
  color:rgba(230,237,242,.42) !important;
  font-family:var(--ui-mono) !important;font-size:9.5px !important;letter-spacing:.18em !important;
  padding:6px 8px !important;white-space:nowrap !important;
  transition:color var(--ui-fast) var(--ui-ease),border-color var(--ui-fast) var(--ui-ease) !important;
}
#codex-modal .codex-fchip:hover{color:rgba(230,237,242,.85) !important}
#codex-modal .codex-fchip.active{color:#fff !important;border-bottom-color:rgba(230,237,242,.85) !important}
#codex-modal .codex-ftoggle{
  background:none !important;border:0 !important;border-radius:0 !important;
  border-bottom:1px solid rgba(230,237,242,.20) !important;
  color:rgba(230,237,242,.46) !important;
  font-family:var(--ui-mono) !important;font-size:9.5px !important;letter-spacing:.20em !important;
  padding:6px 8px !important;white-space:nowrap !important;flex:0 0 auto !important;
}
#codex-modal .codex-ftoggle[aria-pressed="true"]{
  color:#fff !important;border-bottom-color:rgba(230,237,242,.85) !important;
}
#codex-modal .codex-fcount{
  font-family:var(--ui-mono) !important;font-size:9.5px !important;letter-spacing:.22em !important;
  color:rgba(230,237,242,.34) !important;margin-left:auto !important;padding-left:14px !important;flex:0 0 auto !important;
}
#codex-modal .codex-empty{
  grid-column:1 / -1 !important;
  font-family:var(--ui-mono) !important;font-size:10px !important;letter-spacing:.24em !important;
  color:rgba(230,237,242,.34) !important;padding:36px 0 !important;
}
@media (max-width:760px){
  #codex-modal .codex-filterbar{gap:12px !important}
  #codex-modal .codex-fchip,#codex-modal .codex-ftoggle{font-size:9.5px !important;padding:8px 7px !important}
}
~~~

tab 感知只靠一条规则（render() 里同步 #codex-filterbar[data-tab]）：

~~~css
#codex-modal #codex-filterbar[data-tab="wonders"] .codex-fgroup[data-axis="type"]{display:none !important}
#codex-modal #codex-filterbar[data-tab="notes"] .codex-fgroup,
#codex-modal #codex-filterbar[data-tab="milestones"] .codex-fgroup{display:none !important}
~~~

### A4 JS-1：目录常量，插到 L11687 之前（const Codex = { 上方）

~~~js
// W8: 图鉴筛选/预览的唯一数据源。刻意放在 Codex 对象外，方便被验收脚本直接读取断言。
const CODEX_UI = {
  typeOf: {
    gargantua: 'other',
    miller: 'ocean',
    super_earth: 'forest',
    colossus: 'gas',
    lava_fissure: 'lava',
    europa_ice: 'ice',
    dune_arrakis: 'desert',
    cyber_metropolis: 'city',
    protoss_crystal: 'other',
    zerg_biomorphic: 'other'
  },
  typeOrder: ['all', 'ocean', 'lava', 'forest', 'city', 'ice', 'desert', 'gas', 'other'],
  wonderOrder: ['all', 'dyson_ring', 'wormhole_sphere', 'gundam_relic', 'eva_longinus',
                'ultraman_m78', 'voyager_probe', 'dimension_foil', 'pillars_of_creation',
                'monolith_artifact', 'ghost_fleet'],
  // 预览参数：hue 已按 floor(hue/52)%7 与 hue%3 的环判定挑过，见 A1 表
  orb: {
    miller:           { hue: 20,  tier: 'common', manif: 'skimming_water' },
    super_earth:      { hue: 121, tier: 'rare',   manif: 'earth_egg' },
    colossus:         { hue: 330, tier: 'epic',   manif: '' },
    lava_fissure:     { hue: 61,  tier: 'rare',   manif: '' },
    europa_ice:       { hue: 230, tier: 'rare',   manif: '' },
    dune_arrakis:     { hue: 280, tier: 'rare',   manif: 'dune_arrakis' },
    cyber_metropolis: { hue: 172, tier: 'legend', manif: 'cyber_metropolis' },
    protoss_crystal:  { hue: 232, tier: 'legend', manif: 'protoss_crystal' },
    zerg_biomorphic:  { hue: 122, tier: 'epic',   manif: 'zerg_biomorphic' }
    // gargantua 故意不给：CardOrbGL 只会画球，黑洞预览会变成黑球，保留静态卡面
  }
};
window.CODEX_UI = CODEX_UI;
~~~

### A5 JS-2：状态、绑定与匹配

**(a) 状态字段**：插到 L11691（activeTab: 'celestial',）之后：

~~~js
  filterType: 'all',
  filterWonder: 'all',
  unlockedOnly: false,
~~~

**(b) 绑定**：插到 init() 内 L11742 之后（tab 绑定 block 结束后、$('codex-toggle') 之前）：

~~~js
    // W8: 筛选条事件（委托，tab 切换后不用重绑）
    const fbar = $('codex-filterbar');
    if (fbar) {
      fbar.addEventListener('click', (ev) => {
        const chip = ev.target.closest('.codex-fchip');
        if (chip) {
          const axis = chip.dataset.axis;
          const val = chip.dataset.val;
          if (axis === 'type') this.filterType = val; else this.filterWonder = val;
          fbar.querySelectorAll('.codex-fchip[data-axis="' + axis + '"]').forEach(c => {
            c.classList.toggle('active', c === chip);
          });
          this.render();
          return;
        }
        const tog = ev.target.closest('#codex-unlocked-only');
        if (tog) {
          this.unlockedOnly = !this.unlockedOnly;
          tog.setAttribute('aria-pressed', this.unlockedOnly ? 'true' : 'false');
          this.render();
        }
      });
    }
~~~

**(c) tab 切换时同步 bar 的 data-tab**：把 L11739-11740 的

~~~js
        this.activeTab = tab.dataset.tab;
        this.render();
~~~

改成：

~~~js
        this.activeTab = tab.dataset.tab;
        const bar = $('codex-filterbar');
        if (bar) bar.setAttribute('data-tab', this.activeTab);
        this.render();
~~~

**(d) 匹配方法**：插在 render()（L11794）之前，作为 Codex 的新方法：

~~~js
  _match(item, idx) {
    const tab = this.activeTab;
    if (tab === 'celestial') {
      if (this.filterType !== 'all') {
        const t = (window.CODEX_UI && window.CODEX_UI.typeOf[item.id]) || 'other';
        if (t !== this.filterType) return false;
      }
      if (this.unlockedOnly && !this.discovered[item.id]) return false;
      return true;
    }
    if (tab === 'wonders') {
      if (this.filterWonder !== 'all' && item.id !== this.filterWonder) return false;
      if (this.unlockedOnly && !this.discovered[item.id]) return false;
      return true;
    }
    if (tab === 'notes') {
      if (this.unlockedOnly) {
        const unlocked = Math.min(POEMS.length, Math.floor(travel / 3000) + 1);
        if (idx >= unlocked) return false;
      }
      return true;
    }
    return true; // milestones 不参与筛选
  },
~~~

### A6 JS-3：render() 对接（改 L11803-11818，其余分支不动）

把

~~~js
    if (this.activeTab === 'celestial' || this.activeTab === 'wonders') {
      const list = this.database[this.activeTab];
      totalCount = list.length;
      list.forEach(item => {
~~~

改成

~~~js
    const fbar = $('codex-filterbar');
    if (fbar) {
      fbar.setAttribute('data-tab', this.activeTab);
      fbar.querySelectorAll('.codex-fchip').forEach(c => {
        const axis = c.dataset.axis;
        const cur = axis === 'type' ? this.filterType : this.filterWonder;
        c.classList.toggle('active', c.dataset.val === cur);
      });
      const tog = $('codex-unlocked-only');
      if (tog) tog.setAttribute('aria-pressed', this.unlockedOnly ? 'true' : 'false');
    }

    if (this.activeTab === 'celestial' || this.activeTab === 'wonders') {
      const all = this.database[this.activeTab];
      const list = all.filter((item, idx) => this._match(item, idx));
      totalCount = list.length;
      list.forEach(item => {
~~~

并在 container 为空（筛选后 0 张）时补空态：在 body.appendChild(container);（L11853）之前插入

~~~js
    if (!container.children.length) {
      const empty = document.createElement('div');
      empty.className = 'codex-empty mono';
      empty.textContent = '当前筛选下没有可显示的档案';
      container.appendChild(empty);
    }
~~~

计数器（L11854）改成同时写筛选摘要：

~~~js
    $('codex-stats-counter').textContent =
      '已解锁 ' + discCount + ' / ' + totalCount +
      ' (' + Math.round(discCount / (totalCount || 1) * 100) + '%)';
    const fcount = $('codex-filter-count');
    if (fcount) {
      const parts = [];
      if (this.activeTab === 'celestial' && this.filterType !== 'all') parts.push('类型=' + this.filterType);
      if (this.activeTab === 'wonders' && this.filterWonder !== 'all') parts.push('奇观=' + this.filterWonder);
      if (this.unlockedOnly) parts.push('仅已解锁');
      fcount.textContent = parts.length ? parts.join(' · ') : '全部';
    }
~~~

**与现有 render 的对接边界（哪些绝不能动）**：

- 不动 item.tag / item.name / item.desc / item.cond 的语义；筛选只读取 id，不重跑 cond（cond 依赖实时模型对象，筛选阶段调用会抛错，现有代码也只在 checkCelestialEncounter 里跑）。
- 不动 discover()（L11748 起）与 localStorage 键 starfield_codex_v1；筛选状态**不写 localStorage**（避免和存档迁移/校验脚本冲突）。
- 不动 locked 卡的文案与 .locked/.unlocked class 结构；预览只对 unlocked 卡启用。
- notes 分支（11819-11834）与 milestones 分支（11835-11850）只多一层 filter，不改 discCount 的统计口径。

### A7 筛选逻辑伪代码（可直接照抄成验收断言）

~~~
state: { tab, filterType ∈ 8, filterWonder ∈ 11, unlockedOnly ∈ bool }

onChipClick(axis, val):
  state[axis] = val
  repaintChips(axis)            # 同轴单选
  render()

render():
  bar.dataset.tab = tab
  list = tab ∈ {celestial, wonders} ? database[tab] : notes/milestones
  shown = list.filter(item => match(item))
  total = shown.length
  disc  = shown.filter(isUnlockedOrDone).length
  grid.innerHTML = shown.map(cardHtml)   # 0 张 => .codex-empty
  stats = "已解锁 disc / total (pct%)"
  fcount = "类型=… · 奇观=… · 仅已解锁" 或 "全部"

预期计数（快照行号见 A1、奇观片见 A6）：
  celestial + all + unlockedOnly=off                 => 10
  celestial + ocean/lava/forest/city/ice/desert/gas  => 1 each（miller/lava_fissure/super_earth/cyber_metropolis/europa_ice/dune_arrakis/colossus）
  celestial + other                                  => 3（gargantua/protoss_crystal/zerg_biomorphic）
  wonders + all                                      => 11
  wonders + <任一奇观片>                               => 1
  wonders + all + unlockedOnly=on（预埋 2 个 id）     => 2
  notes + unlockedOnly=on（travel 起步）               => 1（Math.floor(travel/3000)+1，travel≥0）
  milestones                                         => 5（不受筛选影响）
~~~

### A8 预览：复用 CardOrbGL，不新增 WebGL 上下文

#### A8.1 方案取舍（必须写明，否则会被「2K 预览」误导）

- CardOrbGL 已经具备：6-octave 行星着色器、Rayleigh 大气壳、3D 环、卫星、金色环、预热编译、按 rotY/rotX 旋转、drawImage 到任意 2D canvas。**不需要也不允许**再写一个渲染器。
- 它**画不了**黑洞/星云/方尖碑/戴森环这类非球体奇观。所以：预览只挂「天体档案」里有 CODEX_UI.orb 条目的 9 张卡；gargantua 与深空奇观 11 张全部保持静态卡面。在 UI 上不做「假装有预览」的假按钮。
- 分辨率口径：预览 canvas 固定 **320 CSS px**（高 220px 区域居中），dpr 夹 2 → 640px 缓冲；这是「与 2K 卡面同一套着色器」，不是 2048px 分辨率。真要 2048 会 10 倍填充率，移动端直接掉帧，不做。

#### A8.2 暴露 CardOrbGL + 上下文丢失加固（3 处小补丁）

1. **暴露**：在 L39266（CardOrbGL 对象字面量的结尾 };）之后、L39268（if (window.SFPlanetGL) {）之前，插入一行：

~~~js
  window.CardOrbGL = CardOrbGL;
~~~

2. **上下文丢失监听**：CardOrbGL 是全页唯一没有 webglcontextlost 处理的渲染器。在 boot: function () {（**L39117**）之后、紧贴 L39123 的 new THREE.WebGLRenderer 之后插入：

~~~js
        var self = this;
        cv.addEventListener('webglcontextlost', function (ev) { ev.preventDefault(); self.ok = false; self.failed = true; }, false);
        cv.addEventListener('webglcontextrestored', function () { self.ok = false; self.failed = false; }, false);
~~~

3. **渲染入口守卫**：在 renderTo2D 的 if (!p || !p.canvas || !this.boot()) return false;（L39195）之后补一行，避免上下文丢失后每帧空转：

~~~js
      if (this.renderer && this.renderer.getContext().isContextLost && this.renderer.getContext().isContextLost()) { this.ok = false; return false; }
~~~

#### A8.3 DOM：预览容器（与 A2 的筛选条同一次插入，放在筛选条之后、codex-body 之前）

~~~html
    <div class="codex-preview" id="codex-preview" hidden>
      <canvas id="codex-orb" width="1" height="1" aria-label="星球预览"></canvas>
      <div class="codex-preview-meta">
        <div class="codex-preview-name serif" id="codex-preview-name">—</div>
        <div class="codex-preview-hint mono">拖拽旋转 · 松手自转</div>
      </div>
    </div>
~~~

CSS（同 A3 位置，加在 sf-ui-codex 块内）：

~~~css
#codex-modal .codex-preview{
  display:flex !important;align-items:center !important;gap:26px !important;
  padding:14px 0 16px 0 !important;border-bottom:1px solid rgba(230,237,242,.08) !important;
}
#codex-modal .codex-preview[hidden]{display:none !important}
#codex-modal #codex-orb{
  width:320px !important;height:320px !important;flex:0 0 auto !important;
  touch-action:none !important;cursor:grab !important;
}
#codex-modal #codex-orb.dragging{cursor:grabbing !important}
#codex-modal .codex-preview-name{
  font-family:var(--ui-serif) !important;font-size:20px !important;letter-spacing:.14em !important;
  color:rgba(230,237,242,.92) !important;
}
#codex-modal .codex-preview-hint{
  margin-top:8px !important;font-family:var(--ui-mono) !important;
  font-size:9.5px !important;letter-spacing:.24em !important;color:rgba(230,237,242,.32) !important;
}
@media (max-width:760px){
  #codex-modal .codex-preview{gap:14px !important}
  #codex-modal #codex-orb{width:180px !important;height:180px !important}
}
~~~

#### A8.4 调用序列（每帧只有这几步，没有新上下文）

~~~js
// 1) 首次：boot（内部 createElement + WebGLRenderer，全页仅这一个卡面上下文）
// 2) 取参数
const orb = window.CODEX_UI.orb[id];            // {hue, tier, manif}
// 3) 每帧（≤30fps）：
window.CardOrbGL.renderTo2D({
  canvas: document.getElementById('codex-orb'), // 设好 CSS 尺寸的 canvas
  ctx: null,                                    // 方法内部会 getContext('2d')（L39259）
  item: { hue: orb.hue, tier: orb.tier, manif: orb.manif },
  rotY: this._previewRotY,
  rotX: this._previewRotX
});
// 内部依次完成：定尺寸(39250-39257) → renderer.render(39258) → 2D clearRect+drawImage(39259-39262)
~~~

注意 renderTo2D 用 p.canvas.clientWidth 决定缓冲像素（L39250），**预览 canvas 必须已经布局（非 display:none）**；#codex-preview 用 hidden 属性而不是 display:none，且设为可见后再跑第一帧，否则拿到 280 的最小值。

#### A8.5 生命周期（Codex 对象内新增方法）

~~~js
  _previewId: null,
  _previewRotY: 0,
  _previewRotX: 0.12,
  _previewRaf: 0,
  _previewLast: 0,

  _setPreview(id) {
    const wrap = $('codex-preview');
    if (!wrap) return;
    const orb = window.CODEX_UI && window.CODEX_UI.orb[id];
    const unlocked = id && this.discovered[id];
    if (!orb || !unlocked) { wrap.hidden = true; this._previewId = null; this._stopPreview(); return; }
    this._previewId = id;
    wrap.hidden = false;
    const cv = $('codex-orb');
    const name = $('codex-preview-name');
    const item = this.database.celestial.find(x => x.id === id);
    if (name && item) name.textContent = item.name;
    if (!cv) return;
    cv.width = 1; cv.height = 1;               // 先复位，避免上一张卡的旧缓冲
    this._startPreview();
  },

  _orbUsable() {
    return !!(window.CardOrbGL && typeof window.CardOrbGL.renderTo2D === 'function');
  },

  _previewAllowed() {
    const mobile = (typeof _isMobileDevice !== 'undefined' && _isMobileDevice) ||
                   (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    if (mobile) return false;   // 移动端只给 2D 静态预览（StarfieldHatch.drawPlanetPreview）
    return this._orbUsable();
  },

  _startPreview() {
    this._stopPreview();
    if (!this._previewId) return;
    const cv = $('codex-orb');
    if (!cv) return;
    if (!this._previewAllowed()) {             // 兜底：2D 静态预览，零 GL
      if (window.StarfieldHatch && window.StarfieldHatch.drawPlanetPreview) {
        const orb = window.CODEX_UI.orb[this._previewId];
        window.StarfieldHatch.drawPlanetPreview(cv, orb);
      }
      return;
    }
    this._previewLast = 0;
    const step = (ts) => {
      this._previewRaf = requestAnimationFrame(step);
      const modal = $('codex-modal');
      if (document.hidden || !modal || !modal.classList.contains('open')) { this._stopPreview(); return; }
      if (ts - this._previewLast < 33) return;   // 30fps 上限，别和主循环抢
      this._previewLast = ts;
      const orb = window.CODEX_UI.orb[this._previewId];
      if (!orb) return;
      this._previewRotY += 0.008;                // ≈0.5 rad/s 自转
      try {
        window.CardOrbGL.renderTo2D({
          canvas: cv,
          item: { hue: orb.hue, tier: orb.tier, manif: orb.manif },
          rotY: this._previewRotY,
          rotX: this._previewRotX
        });
      } catch (e) { this._stopPreview(); }
    };
    this._previewRaf = requestAnimationFrame(step);
  },

  _stopPreview() {
    if (this._previewRaf) { cancelAnimationFrame(this._previewRaf); this._previewRaf = 0; }
    const cv = $('codex-orb');
    if (cv) {                                      // 释放位图，不释放 GL 上下文
      const c2 = cv.getContext('2d');
      if (c2) c2.clearRect(0, 0, cv.width, cv.height);
      cv.width = cv.height = 1;
    }
  },
~~~

接线：

- open()（L11779）末尾、this.render(); 之后加 this._setPreview(this.previewId || this._firstUnlockedId());
- close()（L11787）末尾加 this._stopPreview(); 并把 #codex-preview 置 hidden。
- 点击卡片：render() 里解锁卡的 container.appendChild(card);（L11817）之后加

~~~js
  if (isDisc && this.activeTab === 'celestial' && window.CODEX_UI.orb[item.id]) {
    card.classList.add('has-preview');
    card.addEventListener('click', () => this._setPreview(item.id));
  }
~~~

- 拖拽：在 init() 里绑一次指针事件（pointerdown/move/up，setPointerCapture），把 dx 累加进 _previewRotY、dy*0.004 夹到 _previewRotX ∈ [-1.2, 1.2]；dragging class 只做 cursor。

#### A8.6 退出时如何「释放」（这是本项唯一容易做错的地方）

**关闭面板时不要 renderer.dispose() / forceContextLoss()。** 理由（可查证）：

- CardOrbGL 是**升级卡片共用**的那一个上下文（SFPlanetGL.frame 已被覆盖，L39268-39274）。销毁它会让卡面渲染走回 SFPlanetGL.boot，再建一个新上下文，等于凭空制造一次上下文创建 + 一次 GC 延迟释放，正好撞上审计的 +1 容差（tools/verify_mobile_layout.py:307-308）。
- CardOrbGL 没有重建路径（failed 一旦为 true 就永远 false 返回，L39188-39191），销毁后不会自愈。

所以「退出释放」的准确语义是：

| 资源 | 关闭 Codex 时 | 说明 |
|---|---|---|
| rAF 循环 | cancelAnimationFrame + 置 0 | _stopPreview() |
| 预览 canvas 位图 | width=height=1 + clearRect | 释放 640×640 级位图（约 1.6MB） |
| 2D 事件监听 | 保留（委托在 #codex-filterbar，面板常驻 DOM） | 不重复绑定 |
| **GL 上下文** | **保留** | 复用型资源；见上 |
| 切后台 | document.hidden → _stopPreview()；回到前台由 visibilitychange 重新 _startPreview() | 省电 + 避免后台空转 |

若未来确实需要回收（例如低端 Android 内存吃紧），再加独立的 CardOrbGL.release()：renderer.setSize(4,4,false) + renderer.dispose() + forceContextLoss() + CardOrbGL.failed = true，同时把 window.SFPlanetGL.frame 的覆盖改回「CardOrbGL 不可用则回落 origFrame」，否则卡面会全黑。**本轮不做**，只在本节登记为可选后续。

#### A8.7 移动端门槛（预算决定的，不是性能拍脑袋）

主循环里有全局 _isMobileDevice（定义见 L23891 附近注释）。移动端基线只有 3 个上下文（无卡片 GL 层），复用 CardOrbGL 会把它 boot 成第 4 个 = 上限，再叠加 SFSurface 临时 +1 或 GC 容差就可能触发 WEBGL-CONTEXT-LEAK（cap=4）。因此 A8.5 的 _previewAllowed() 在移动端返回 false，走 drawPlanetPreview 的 2D 兜底（零 GL、零上下文）。这样**移动端新增上下文数 = 0**，桌面端通常 = 0（卡面早已 boot），首次即开 Codex 的情况 = +1 但仍在桌面 cap 5 以内。

---

## 3. 升级项 B：PhotoStudio 增强

### B1 三分线构图网格

**取舍：叠加在预览上的 DOM 网格，不画进导出图。**

| 方案 | 优点 | 缺点 | 结论 |
|---|---|---|---|
| DOM 网格（#photo-grid + CSS 渐变 hairline） | 零导出成本、导出图干净、可随时开关、33.3%/66.7% 精确线 | 截图工具里网格与画面分离（但那正是想要的） | **推荐** |
| 画进 captureToCanvas/导出 canvas | 导出自带构图线 | 壁纸被画上辅助线，属于「把工作稿当成品交付」；且与 #photo-frame-guide 的遮幅会叠加成双层黑边 | 拒绝 |

DOM（插到 L9328 #photo-frame-guide 之后）：

~~~html
  <div class="photo-grid" id="photo-grid" aria-hidden="true"></div>
~~~

开关按钮（插在 L9343 的 16:9 经典 之后、L9344 组闭合 div 之前）：

~~~html
      <button class="photo-btn" id="photo-grid-btn" aria-pressed="false">三分线</button>
~~~

CSS（插到 L8276 的 /style 之前，sf-ui-photo 块内）：

~~~css
#photo-ui .photo-grid{
  position:absolute;inset:0;pointer-events:none;display:none;z-index:4;
  opacity:.55;
  background-image:
    linear-gradient(to right, transparent calc(33.3333% - .5px), rgba(230,237,242,.85) calc(33.3333% - .5px), rgba(230,237,242,.85) calc(33.3333% + .5px), transparent calc(33.3333% + .5px)),
    linear-gradient(to right, transparent calc(66.6667% - .5px), rgba(230,237,242,.85) calc(66.6667% - .5px), rgba(230,237,242,.85) calc(66.6667% + .5px), transparent calc(66.6667% + .5px)),
    linear-gradient(to bottom, transparent calc(33.3333% - .5px), rgba(230,237,242,.85) calc(33.3333% - .5px), rgba(230,237,242,.85) calc(33.3333% + .5px), transparent calc(33.3333% + .5px)),
    linear-gradient(to bottom, transparent calc(66.6667% - .5px), rgba(230,237,242,.85) calc(66.6667% - .5px), rgba(230,237,242,.85) calc(66.6667% + .5px), transparent calc(66.6667% + .5px));
  mix-blend-mode:screen;
}
#photo-ui.grid-on .photo-grid{display:block}
~~~

JS（PhotoStudio 字段加 grid:false（插在 L11915 origPaused:false, 之后）；init() 里插在 L11938（ratio 绑定块收尾）之后）：

~~~js
    const gbtn = $('photo-grid-btn');
    if (gbtn) {
      gbtn.addEventListener('click', () => {
        this.grid = !this.grid;
        $('photo-ui').classList.toggle('grid-on', this.grid);
        gbtn.setAttribute('aria-pressed', this.grid ? 'true' : 'false');
      });
    }
~~~

close()（L11964-11977）不需要额外清理： #photo-ui 移除 .active 后网格随 display:none 一起消失；但若希望「关掉摄影模式后重置」，在 close() 里加

~~~js
    this.grid = false;
    $('photo-ui').classList.remove('grid-on');
    if ($('photo-grid-btn')) $('photo-grid-btn').setAttribute('aria-pressed', 'false');
~~~

**验收不变性**：exportWallpaper() 完全不读 this.grid；验收要求「网格开/关导出的 PNG 像素全等」（用 window.__sfLastExport 暴露的统计或对 toDataURL 做 sha256 对比）。

### B2 四档电影色温滤镜

现状：5 个按钮 none/ink/gold/film/mono（L9333-9337），applyFilter() 只设 canvas.style.filter（= #landscape，L11980-11992）。**问题：3D 层是 #sf-gpu-stage（L9163），CSS filter 只作用于 2D 层，所以现在切滤镜只染了 2D 层，3D 场景颜色不变；导出时 expCtx.filter 也只对 drawImage 的源生效，两层观感对不上。**

#### B2.1 三种实现方式对比

| 方式 | 优点 | 缺点 | 结论 |
|---|---|---|---|
| **CSS filter（双图层）** | 零新代码路径；GPU 合成免费；导出可复用同一字符串做后处理 | 只支持标准滤镜函数，做不出真正的 3D LUT 色温曲线；hue-rotate 会连带旋转非目标色 | **推荐**（4 档够用，且与现有实现同构） |
| WebGL uniform（主引擎 shader 加 uTempTint） | 可做精确 LUT/曲线，只染 3D 层 | 要改 src/sf-gpu-v3-native-engine.js 的 composite pass（另一文件、另一写范围），且 2D 层仍要 CSS，双轨更难对齐 | 本轮不选 |
| 导出时 Canvas2D 逐像素处理 | 导出最准 | 实时预览没有；4 档 × 全屏像素 = 移动端导出卡顿；工作量大 | 只用于导出后处理一遍的收尾，不做实时 |

推荐落地：**4 档都用 CSS filter 字符串**，实时预览把同一字符串**同时**贴到 #landscape 与 #sf-gpu-stage（两层一起染，观感一致）；导出时用同一个字符串对「合成后的整图」做一次 2D 后处理（见 3.3 的 _applyFilterPass），保证导出 = 预览。

#### B2.2 4 档参数（替换 L9333-9337 的按钮组，保留 none）

~~~html
    <div class="photo-group">
      <span class="photo-label mono">电影色温:</span>
      <button class="photo-btn active" data-filter="none">原画</button>
      <button class="photo-btn" data-filter="cool">深空冷蓝</button>
      <button class="photo-btn" data-filter="golden">黄金时刻</button>
      <button class="photo-btn" data-filter="mono">黑白银盐</button>
      <button class="photo-btn" data-filter="film">胶片暖调</button>
    </div>
~~~

PhotoStudio 新增 FILTERS 字段（插在 L11912 filter:'none', 之后或对象外），并替换 applyFilter()（L11980-11992）：

~~~js
  FILTERS: {
    none:   '',
    cool:   'sepia(0.22) hue-rotate(175deg) saturate(1.35) contrast(1.08) brightness(0.97)',
    golden: 'sepia(0.42) saturate(1.45) contrast(1.06) brightness(1.07) hue-rotate(-6deg)',
    mono:   'grayscale(1) contrast(1.38) brightness(1.04)',
    film:   'sepia(0.16) saturate(1.12) contrast(1.10) brightness(0.99) hue-rotate(-10deg)'
  },

  applyFilter() {
    const f = this.FILTERS[this.filter] || '';
    canvas.style.filter = f;                       // #landscape（2D 层）
    const gpu = document.getElementById('sf-gpu-stage');
    if (gpu) gpu.style.filter = f;                 // 3D 层同步，否则滤镜只染一半
    $('photo-frame-guide').style.filter = '';       // 遮幅/辅助线不参与染色
  },
~~~

close()（L11964-11977）里现有的 canvas.style.filter = '';（L11976）要补一行：

~~~js
    const gpuStage = document.getElementById('sf-gpu-stage');
    if (gpuStage) gpuStage.style.filter = '';
~~~

否则退出摄影模式后 3D 层还挂着滤镜（这是当前实现没有的泄漏点）。

init() 里滤镜按钮绑定（L11922-11929）不用改：仍是 data-filter → this.filter → applyFilter()，只是 value 集合从 none/ink/gold/film/mono 变成 none/cool/golden/mono/film。若担心旧 DOM/旧状态兼容，加一行迁移：if (this.filter === 'ink') this.filter = 'cool';（gold→golden）。

#### B2.3 「4 档」的第二种解读（登记为可选变体）

若产品要的是「同一风格 4 级强度」而不是 4 个风格：保留 cool/golden/mono/film 四键，再加 data-strength="0.6|0.8|1.0|1.2"，把滤镜字符串按强度拼接（CSS 变量不能直接进 filter，需要 JS 拼）。**本轮按 4 个风格实现**（任务书点名的是 4 个风格名）。

### B3 导出非全黑（根因 + 修复 + 自检）

#### B3.1 现状失败路径（为什么可能全黑）

1. captureToCanvas（L38604）在 !inited || failed || !renderer || !_lastEnv 时**静默 return**，没有返回值。若此时引擎被用户关掉（设置面板 L9505 的「次世代预览」按钮 → StarfieldGPURendererV3.toggle()）、初始化失败（Android WebView 的上下文丢失）、或正处于 SFSurface.isActive() 的地表模式（renderFrame L38612-38616 会 display:none 并 return false），导出里的 3D 层就是**空的**。
2. L12020 expCtx.drawImage(canvas, 0, 0) 是 2D 层。#landscape 的 ctx 在 L11463 用 {alpha:false} 建；若浏览器兑现该选项，它就是不透明黑，直接盖掉 3D；若忽略，它是透明的，则导出图在 3D 缺失处是**透明像素**，PNG 在相册/预览里就是黑的（RGB=0）。两种浏览器行为都会导致「看起来全黑」。
3. 滤镜首帧顺序：L12014-12017 在 drawImage 之前设 expCtx.filter，不会变黑，但 expCtx.filter 作用于两次 drawImage，与实时（只染 2D 层）不一致。

**判定浏览器语义的唯一可靠方式**（不许猜）：

~~~js
const plateOpaque = (() => { try { return ctx.getContextAttributes().alpha === false; } catch (e) { return false; } })();
~~~

#### B3.2 修复后的 exportWallpaper()（替换 L12005-12068；分三段）

**第一段：合成（先 3D、再 2D，按 plateOpaque 选合成模式）**

~~~js
    const W = canvas.width, H = canvas.height;
    const raw = document.createElement('canvas');
    raw.width = W; raw.height = H;
    const rctx = raw.getContext('2d');
    rctx.fillStyle = '#03060c';                 // 不透明底：任何路径都不会再产出「透明→黑」的 PNG
    rctx.fillRect(0, 0, W, H);

    let gpuDrawn = false;
    const G = window.StarfieldGPURendererV3;
    if (G && typeof G.captureToCanvas === 'function') {
      const ok = G.captureToCanvas(rctx, W, H); // 见 B3.3 让 captureToCanvas 返回 boolean
      gpuDrawn = ok === true;
    }

    const plateOpaque = (() => { try { return ctx.getContextAttributes().alpha === false; } catch (e) { return false; } })();
    rctx.globalCompositeOperation = plateOpaque ? 'screen' : 'source-over';
    rctx.drawImage(canvas, 0, 0, W, H);
    rctx.globalCompositeOperation = 'source-over';
~~~

- source-over：2D 层透明（浏览器忽略 alpha:false）→ 3D 层透出，正常。
- screen：2D 层不透明（浏览器兑现 alpha:false，只有 sparse 叠加在纯黑上）→ screen(black, x) = x，3D 层保留；若引擎本来就没画（gpuDrawn=false），screen(空黑) = 2D 层，仍然正确。
- 这一条规则同时覆盖两种浏览器语义，不需要用户开关。

**第二段：一次后处理滤镜（与实时同一字符串）+ 遮幅 + 水印**

~~~js
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const octx = out.getContext('2d');
    const fs = this.FILTERS[this.filter] || '';
    octx.filter = fs || 'none';
    octx.drawImage(raw, 0, 0);
    octx.filter = 'none';

    if (this.ratio === 'cinema') {
      const barH = H * 0.08;
      octx.fillStyle = '#05080c';
      octx.fillRect(0, 0, W, barH);
      octx.fillRect(0, H - barH, W, barH);
    }
    // 水印段沿用 L12032-12042 原文，把 expCtx 换成 octx、expCanvas 换成 out
~~~

**第三段：自检（mean/stdev/p99）+ 重试 + 失败不下载**

~~~js
  _auditCanvas(cv) {
    const c = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    const d = c.getImageData(0, 0, w, h).data;   // 每 32 字节 = 每 8 像素采一个
    let n = 0, sum = 0, sum2 = 0, nonBlack = 0;
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 32) {
      const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      sum += l; sum2 += l * l; n++;
      const b = Math.min(255, Math.max(0, Math.round(l * 255)));
      hist[b]++;
      if (l > 0.02) nonBlack++;
    }
    const mean = sum / n;
    const stdev = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    let acc = 0, p99 = 0;
    for (let b = 255; b >= 0; b--) { acc += hist[b]; if (acc >= n * 0.01) { p99 = b / 255; break; } }
    return { mean, stdev, nonBlack: nonBlack / n, p99, n };
  },

  _exportPasses(st) {
    // 三重门槛：暗（mean 低）、平（stdev 低）、没有高光（p99 低）都判失败
    return st.mean > 0.01 && st.stdev > 0.015 && st.p99 > 0.15 && st.nonBlack > 0.02;
  },
~~~

exportWallpaper() 收尾（在 toDataURL 之前）：

~~~js
    let st = this._auditCanvas(out);
    if (!this._exportPasses(st) && !gpuDrawn) {
      // 只有「引擎没画」这一种失败可以等一帧重试（rAF 里 frame() 会刷新 _lastEnv）
      await new Promise(r => requestAnimationFrame(r));
      // 重新走第一段 + 第二段，得到 out2 后再审一次（实现时抽成 _compose() 复用）
      st = this._auditCanvas(out2);
    }
    window.__sfLastExport = { mean: st.mean, stdev: st.stdev, p99: st.p99, nonBlack: st.nonBlack,
                              filter: this.filter, ratio: this.ratio, at: Date.now() };
    if (!this._exportPasses(st)) {
      toast('✦ 导出失败：画面为空（3D 层未渲染）。请退出地表/开启次世代预览后重试', 3.2);
      console.warn('[ExportWallpaper] blank guard tripped', st);
      return;                                    // 绝不把黑图丢给相册
    }
~~~

exportWallpaper() 因此需要变成 async（L12005 exportWallpaper() → async exportWallpaper()）；init() 里 L11920 的回调已有 this.exportWallpaper()，改成 this.exportWallpaper().catch(()=>{}) 即可，Android 原生保存分支仍是同步调用（window.StarfieldNative.saveImageToGallery(dataUrl, filename) 不变）。

#### B3.3 配套两处小补丁

1. **captureToCanvas 返回 boolean**（L38603-38607，替换为）：

~~~js
    captureToCanvas: function (ctx2d, targetW, targetH) {
      if (!this.inited || this.failed || !this.renderer || !this._lastEnv) return false;
      this.renderFrame(this._lastEnv);
      ctx2d.drawImage(this.renderer.domElement, 0, 0, targetW, targetH);
      return true;
    },
~~~

2. **实时滤镜需要同时挂 3D 层**：见 B2.2 的 applyFilter() 与 close() 清理。

#### B3.4 验收数字（可直接落到 window.__sfLastExport）

| 判据 | 阈值 | 反例 |
|---|---|---|
| mean | > 0.01 | 纯黑/纯透明 → 0.00x |
| stdev | > 0.015 | 只是把整张填成 #03060c 的「假非黑」→ ≈0 |
| p99 | > 0.15 | 有星点/星球高光的真实画面才会 >0.15 |
| nonBlack（l>0.02 的比例） | > 0.02 | 全黑图 = 0 |
| 滤镜开关一致性 | mono 导出图统计与 none 不同（Δmean>0.005 或 Δstdev>0.005） | 滤镜没生效 |
| 网格不变性 | 网格开/关两次导出的 PNG sha256 相同 | 网格被烧进图 |

---

## 4. 上下文预算：实测结论（回答「现在到底几个」）

### 4.1 静态 vs 运行期（两者必须分开说）

- **静态创建点**：new THREE.WebGLRenderer **5 处**（28327 / 33561 / 34359 / 38063 / 39123）——这就是 W7 兄弟任务记录的「5 个渲染器」的准确出处；另有 **3 处裸 WebGL2 站点**（16038 / 19999-20005 / 23900），其中 23900 是探测上下文，创建后立刻 loseContext()。
- **运行期常驻**：桌面 **4**（主舞台 #sf-gpu-stage + holeGL + starfieldGL + 卡片/地表 GL 层），移动 **3**（无卡片 GL 层直到首次开卡）；上限桌面 **5**、移动 **4**，另有 +1 GC 容差。依据是仓库自带的审计契约 tools/verify_mobile_layout.py:299-311（MAIN-CONTEXT-NOT-UNIQUE / WEBGL-CONTEXT-LEAK），不是估算。
- LivingPlanetEngine（28327）在 L37231 被主引擎直接 enabled=false，正常路径不 boot；SFSurface（34359）只在进入地表时临时 +1，退出在 L34600 dispose()+forceContextLoss()。

### 4.2 新增预览会不会超限

| 方案 | 桌面 | 移动 | 判定 |
|---|---|---|---|
| 新建一个 Codex 专用 WebGLRenderer | 4 → 5（= cap），GC 容差期 6 > 5 | 3 → 4（= cap），地表进入时 5 > 4 | **必超，禁止** |
| 复用 CardOrbGL（本方案） | 通常 4 → 4（卡面早已 boot）；首次即开 Codex 时 4 → 5 但仍在 cap 内 | **0 新增**（移动端走 2D drawPlanetPreview 兜底） | 通过 |
| 复用主引擎（加 RT 预览） | 4 → 4 | 3 → 3 | 理论可行，但要改 src/sf-gpu-v3-native-engine.js（另一写范围）且会污染主渲染循环 | 本轮不选 |

**结论**：当前页面「活的」WebGL 上下文是 **3（移动）/ 4（桌面）**，硬上限 4/5（+1 GC 容差）；「5」只是源码里的 WebGLRenderer 创建点数。新增预览**必须复用 CardOrbGL**：桌面端新增 0（或首次 +1 仍在上限内），移动端新增 0。任何「新建上下文」的写法都会在 SFSurface 临时 +1 或 GC 容差时触发仓库自带的 WEBGL-CONTEXT-LEAK 断言。

### 4.3 运行时复核方法（验收用，不需要改主文件）

复用审计脚本已有的注入（tools/verify_mobile_layout.py:202-225：window.__sfWebglCtx / window.__sfGlList，按 canvas 去重、只统计创建成功的 webgl 上下文）：

~~~js
// Playwright addInitScript 注入（页面脚本前执行）
const alive = new Map();
const orig = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (type, attrs) {
  const ctx = orig.call(this, type, attrs);
  if (ctx && /webgl/i.test(String(type)) && !alive.has(this)) {
    const rec = { id: this.id || '(offscreen)', type: String(type), t: performance.now() };
    alive.set(this, rec);
    (window.__sfGlList = window.__sfGlList || []).push(rec);
    this.addEventListener('webglcontextlost', () => { if (alive.get(this) === rec) alive.delete(this); }, false);
  }
  return ctx;
};
~~~

判据：

1. 开 Codex 前 len(__sfGlList) 记为 A；打开 Codex 并点开一张带预览的卡、转 2 秒后再读记为 B；**要求 B - A = 0**（前置条件：先触发一次升级卡渲染，让 CardOrbGL 已 boot；桌面端）。
2. 移动端视口下重复上述步骤：**要求 B - A = 0**（走 2D 兜底）。
3. __sfGlList.filter(x=>x.id==='sf-gpu-stage').length === 1，总数 ≤ 4（移动）/5（桌面）。
4. 静态兜底断言：改后 new THREE.WebGLRenderer 计数仍为 5、getContext('webgl 计数仍为 4（第 0.2 节命令）。

---

## 5. 验收判据（工具可量化）

### 5.1 Codex 筛选条

| # | 判据 | 期望 |
|---|---|---|
| C1 | #codex-filterbar 存在且 data-tab 与活动 tab 同步 | 4 个 tab 依次切换，data-tab 对应 celestial/wonders/notes/milestones |
| C2 | celestial + 全部 | #codex-body-content .codex-card = **10** |
| C3 | celestial 7 个类型片 | 每个 = **1**，且卡片 tag 首位与类型名一致（海洋→深海、熔岩→地质…） |
| C4 | celestial other | = **3**（gargantua / protoss_crystal / zerg_biomorphic） |
| C5 | wonders + 全部 | = **11**（含 tesseract） |
| C6 | wonders 任一奇观片 | = **1**，卡 id 与 data-val 一致 |
| C7 | 仅看已解锁（预埋 2 条 localStorage） | celestial = 2、wonders = 2，所有 .codex-card 都带 unlocked class，且无 .locked |
| C8 | 无解锁数据 + 仅看已解锁 | 卡片数 = 0 且存在 .codex-empty；计数器为 已解锁 0 / 0 |
| C9 | 组合不可达时不死锁 | 选 other 后再切 wonders，奇观组显示、类型组隐藏，无残留 0 卡布局 |
| C10 | 切 tab 不串 state | celestial 选 ocean → wonders → 回 celestial，仍为 ocean（只需 1 张卡） |
| C11 | 上下文增量（桌面，卡面已 boot） | 打开 Codex + 预览 2s：Δgl = 0，主上下文唯一 |
| C12 | 上下文增量（移动） | Δgl = 0（走 2D 兜底），总数 ≤ 4 |
| C13 | 静态计数不变 | new THREE.WebGLRenderer = 5，getContext('webgl = 4 |
| C14 | 退出释放 | 关闭 Codex 后 window.Codex._previewRaf === 0，#codex-orb 的 width === 1 |

### 5.2 PhotoStudio

| # | 判据 | 期望 |
|---|---|---|
| P1 | 网格开关 | #photo-grid 的 computed display 在 none ↔ block 间切换；aria-pressed 同步 |
| P2 | 网格不进导出 | 同参数下网格开/关各导一次，PNG 像素全等（sha256 相同） |
| P3 | 滤镜切换 | getComputedStyle(#landscape).filter 与 getComputedStyle(#sf-gpu-stage).filter **同时**等于 FILTERS[k] |
| P4 | 退出清理 | PhotoStudio.close() 后两个 canvas 的 filter 都是空串 |
| P5 | 导出非全黑 | window.__sfLastExport.mean > 0.01 && stdev > 0.015 && p99 > 0.15 && nonBlack > 0.02（4 档滤镜各测一次） |
| P6 | 引擎关闭时导出 | 设置里关掉「次世代预览」再导出，仍满足 P5（2D 层兜底），或按设计弹出「导出失败」且**不下载**（二选一，需在实现里锁定一种；推荐「有 2D 画面就正常导出」） |
| P7 | 滤镜确实影响导出 | mono 与 none 的 __sfLastExport 统计不同（grayscale(1) ⇒ 导出图 RGB 三通道相等，可直接断言通道差 ≈ 0） |
| P8 | 遮幅与滤镜顺序 | cinema 遮幅区域像素 = #05080c（不被滤镜染成彩色） |
| P9 | 水印存在 | 导出图底部左侧 40×40 区域存在亮度 > 0.6 的像素块（水印文字） |

### 5.3 全局硬门槛（沿用仓库纪律）

- 语法：node --check tmp.js（抽出的 inline script）0 error；所有 script 仍可解析。
- 冒烟：python -I tools/smoke.py <产出副本> 必须 errors []。
- 视觉对照：同 seed / 同区带 / 同 seek 的截图，codex / photo 之外的区带帧差与噪声底同量级。
- 手机视口：mshot.py 390x844 / 844x390 各一张 + uiprobe.py 无越界/无重叠（新增筛选条与网格都要进这张检查）。
- 回滚：产物写副本（v<版本><主题>.html），原件只读；每处替换 assert 出现次数 == 1。

---

## 6. 实施顺序建议（风险从低到高）

| 顺序 | 项 | 风险 | 依赖 | 改动量（估） | 为什么排这里 |
|---|---|---|---|---|---|
| **1** | PhotoStudio 三分线网格 | **最低** | 无 | DOM 1 行 + CSS 1 块 + JS 6 行 | 纯 DOM/CSS、零 GL、零导出路径；先做它能把 photo-ui 的改造流程跑通，且 P1/P2 立刻可验 |
| **2** | Codex 筛选条（不含预览） | 低 | 无 | DOM 1 块 + CSS 1 块 + JS ~120 行 | 纯 DOM/JS、不碰渲染；C2-C10 全是确定性数字，回归成本低 |
| **3** | PhotoStudio 4 档滤镜 + 导出非全黑 | 中 | 无（可与 1/2 并行，但同一文件注意写序） | applyFilter/close/exportWallpaper/captureToCanvas 4 处 | 唯一跨「主引擎 API」的改动（captureToCanvas 返回值），但不动上下文；P5 三重门槛是整轮最有价值的回归保护 |
| **4** | Codex 复用 CardOrbGL 预览 | **最高** | 2 完成（要卡片点击入口） | 暴露 1 行 + 加固 3 行 + 生命周期 ~110 行 + DOM/CSS | 唯一碰 WebGL 生命周期与移动端上下文预算的项；放最后，前面已把筛选/导出跑稳，出问题只需回滚这一项 |

并行/写序提醒：本任务的文件（starfield.html）当前正被兄弟任务改动（工作区 dirty，存档管理器注入 L110）。**实施前先跑 0.2 的锚点解析器**；实施中若他人又写了同一文件，先 git diff 确认没有重叠 hunk 再落补丁（本项目惯例是 patch 脚本 + assert 出现次数 == 1；本次三个升级项彼此不重叠，但都与存档注入之后的全局行号有关）。

---

## 7. 关键行号锚点清单（快照 85fc37f / starfield.html 39390 行；967B… 与 0E8D… 两个 sha 已逐条复核一致）

| 锚点（唯一字符串） | 行号 | 用途 |
|---|---|---|
| id="codex-modal" | 9293 | 模态起点 |
| class="codex-tabs" | 9302 | 筛选条插在其闭合 div（9307）之后 |
| id="codex-body-content" | 9308 | 预览容器与筛选条插在它之前 |
| id="codex-stats-counter" | 9312 | 计数器 |
| id="photo-ui" | 9321 | 摄影 UI 起点 |
| id="photo-frame-guide" | 9328 | 网格 #photo-grid 插在其后 |
| class="photo-toolbar" | 9330 | 滤镜组/网格按钮所在 |
| data-filter="none" | 9333 | 滤镜组起点 |
| id="photo-export-btn" | 9345 | 导出按钮 |
| style id="sf-ui-codex" | 7944 | 其 /style 在 8088，CSS 插在 8088 前 |
| style id="sf-ui-photo" | 8208 | 其 /style 在 8276，CSS 插在 8276 前 |
| const PLANET_TYPES | 13032 | 7 类型来源 |
| const PLANET_MANIFESTATIONS | 13105 | 10 奇观/manifest 来源（id 13107-13161） |
| const Codex = | 11690 | Codex 对象 |
| init()（Codex 内首个） | 11728 | 绑筛选条与指针拖拽 |
| open() / close() | 11779 / 11787 | 预览 start/stop 接线 |
| render() | 11794 | 筛选逻辑接入点（改 11803-11818） |
| window.Codex = Codex; | 11905 | 对外 API |
| const PhotoStudio = | 11910 | PhotoStudio 对象 |
| init()（PhotoStudio 内） | 11917 | 绑定网格按钮 |
| applyFilter() | 11980 | 4 档滤镜 + 双图层 |
| exportWallpaper() | 12005 | 导出全流程（改 12005-12068） |
| captureToCanvas: function | 38603 | 加返回值 boolean |
| var CardOrbGL = | 39099 | 预览渲染器 |
| boot: function () | 39117 | 加 contextlost 监听 |
| new THREE.WebGLRenderer（CardOrbGL 内） | 39123 | 唯一卡面上下文创建点 |
| if (window.SFPlanetGL) { | 39268 | 在它之前插入 window.CardOrbGL = CardOrbGL;（39266 结尾 }; 之后） |
| id="sf-gpu-stage" / id="landscape" | 9163 / 9164 | 双图层 DOM |
| #sf-gpu-stage（CSS） | 36662 | 图层 z-index 契约（36662-36674） |
| getContext('2d', {alpha:false（#landscape） | 11463 | 决定导出合成模式（B3） |
| GPU 命中分支 if (__gpuOk) { | 24339 | 2D 层在 GPU 模式下只画 sparse 叠加 |
| 主引擎 new THREE.WebGLRenderer | 38063 | #sf-gpu-stage |
| bootHoleGL / getContext('webgl2' | 16034 / 16038 | 黑洞辅助上下文 |
| bootStarfieldGL / getContext('webgl2' | 19995 / 19999 | 星空点辅助上下文（webgl 兜底 20005） |
| function _detectGpu | 23896 | 探测上下文（23900），loseContext 23904-23905 |
| LivingPlanetEngine | 28255 | 其 renderer 28327；L37231 被禁用 |
| SFPlanetGL 的 renderer | 33561 | 卡面/地表层（被 CardOrbGL 覆盖，39268-39274） |
| SFSurface renderer | 34359 | 地表临时上下文；forceContextLoss 34600 |
| SFPlanetGL.frame 调用点（卡面） | 30645 | 卡片渲染契约 p 参数 |
| drawPlanetPreview | 30656 | 2D 兜底预览 |
| palette 注释（7 types + 10 manifestations） | 37754 | 数据口径验证 |
| paletteForWorld | 37945 | 预览配色入口 |
| tools/verify_mobile_layout.py:299-311 | 文件行 | 上下文契约与上限（审计脚本，只读引用） |

---

## 8. 未验证 / 风险登记（必须随实施反馈带回）

1. **alpha:false 的浏览器语义未在本机实测**：本方案用 ctx.getContextAttributes().alpha 运行时分支覆盖两种行为，不依赖猜测；但「live 页面里 3D 层是否真的透出」需要在目标浏览器上截一张图确认（可直接对比 #sf-gpu-stage 单元素截图与整页截图）。本项目无头环境跑重 WebGL 有打崩 NVIDIA 驱动的先例，**本方案没有跑页面渲染**，所有画面结论均来自代码与既有截图，不声称已验证观感。
2. **tesseract（W8）让 wonders 从 10 张变 11 张**：筛选「全部」显示 11，10 个奇观片只覆盖 10 张。若产品要求「10 种奇观」时彻底不出现 tesseract，把 tesseract 从不筛选结果里剔除即可（_match 里加 if (item.id === 'tesseract') return false;），但要先和 W8/W10 的任务口径对齐。
3. **CardOrbGL 共享缓冲的尺寸抖动**：renderTo2D 用 clientWidth*dpr 改 renderer.setSize；如果同时有卡面（多为 200-280 CSS px）和 320px 预览交替渲染，会反复重建 drawing buffer。本方案把预览固定 320 CSS（且只在 Codex 打开时跑），卡面关闭后不再渲染，抖动窗口可接受；若实测掉帧，把预览缩到 240 或改成「打开时渲染一帧 + 拖拽时按需渲染」。
4. **renderTo2D 的 px 下限 280**：预览 180px（手机布局）时缓冲仍是 280，属预期内的浪费；不新增代码处理。
5. **移动端走 2D 兜底**：StarfieldHatch.drawPlanetPreview 只画球体光影（无大气/环），观感与桌面 GL 预览不同。这是上下文预算换来的；若产品不接受，只能在移动端也开 GL（会逼近 cap 4，需要同时把 SFSurface 的临时上下文改成复用主引擎，超出本轮范围）。
6. **导出校验的性能**：_auditCanvas 每 8 像素采样，2K 缓冲约 4.5 万次循环，导出瞬间一次可接受；不要放进 rAF。
7. **exportWallpaper 改为 async**：原生 Android 分支（L12048-12059）在 await 之后调用 window.StarfieldNative，WebView 的 JS 接口必须仍然存在；若 saveImageToGallery 返回 false 要继续落到 a download 分支（原有逻辑保留）。

---

## 9. 落地流程（给实施者的操作清单）

1. 跑 0.2 锚点解析器 → 确认全部 L 行号与本快照一致（不一致就以解析结果为准）。
2. 建产物副本（原件只读）：starfield.html → work/v<版本>_w8ui.html；用 patch 脚本逐段替换，每段 assert count == 1。
3. 按第 6 节顺序落 4 项，每完成一项就做本项验收（第 5 节对应表格），不要攒到最后。
4. 全量硬门槛：node --check（抽 inline script）+ python -I tools/smoke.py 产物 + 手机视口截图/uiprobe + codex/photo 关闭态截图与改动前同 seed 对照。
5. 上下文复核：用 4.3 的注入脚本按「卡面已 boot」前置条件量 Δgl，并跑一次 tools/verify_mobile_layout.py（只读审计）确认 WEBGL-CONTEXT-LEAK 不出现。
6. 汇报时按本文件表格贴数字（C2-C14 / P1-P9），无法验证的（观感、真机 Android 上下文）明确写「未验证」，不要假称通过。

---

## 10. 一句话总结

- **Codex**：筛选条是纯 DOM/CSS 逻辑改造（插 9307/8088/11794 三处），7 类型 + 10 奇观 + 已解锁三个维度都能给出确定卡片数；预览**复用 CardOrbGL**（暴露 1 行 + 生命周期 ~110 行），桌面新增上下文 0、移动走 2D 兜底新增 0。
- **PhotoStudio**：三分线用 DOM 叠加（不烧进导出）；4 档电影色温沿用 CSS filter 但**必须同时染 #sf-gpu-stage 与 #landscape**，导出用同一字符串做一次后处理；全黑问题的根治是「opaque 底 + captureToCanvas 返回 boolean + 按 getContextAttributes().alpha 选 source-over/screen + mean/stdev/p99 三重自检 + 失败不下载」。
- **上下文预算**：源码 5 个 WebGLRenderer 创建点 + 3 个裸 WebGL2 站点；运行期实际 4（桌面）/3（移动），硬上限 5/4（+1 GC 容差，tools/verify_mobile_layout.py:299-311）。任何「新建上下文」的方案都会超限，复用 CardOrbGL 是唯一不破坏预算的做法。
