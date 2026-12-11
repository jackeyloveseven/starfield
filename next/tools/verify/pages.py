"""Page URLs and canary page builder for the M1 engine verification.

The real page is the esbuild bundle's demo page. Canary pages are generated into
next/tools/_tmp/canary/ and each one carries a single deliberate defect so --self-test can prove
every detector is able to fail (a detector that passes a broken page is deaf).
"""
import os

TMP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "_tmp"))
CANARY_DIR = os.path.join(TMP_DIR, "canary")
DIST_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "dist"))
REPO_ROOT = os.path.abspath(os.path.join(DIST_DIR, "..", ".."))


def real_page_url():
    return "file:///" + os.path.join(DIST_DIR, "engine-demo.html").replace("\\", "/")


def _script_src(target):
    source = os.path.join(CANARY_DIR, "canary.html")
    return os.path.relpath(target, os.path.dirname(source)).replace("\\", "/")


THREE_REL = _script_src(os.path.join(REPO_ROOT, "libs", "three.min.js"))
LIB_REL = _script_src(os.path.join(DIST_DIR, "engine-lib.js"))

SHELL = """<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>{title}</title>
<style>html,body{{margin:0;background:#05060a}}canvas{{width:320px;height:180px;display:block}}</style>
</head><body><canvas id="gl" width="320" height="180"></canvas>
<script src="{three}"></script>
<script src="{lib}"></script>
<script>
{script}
</script></body></html>
"""

GL_CANARY = """
const canvas = document.getElementById('gl');
const gl = canvas.getContext('webgl2');
gl.enable(0xDEAD);  // INVALID_ENUM on purpose
window.SF = { ready: true, bootError: null, api: {
  glError: function () { return gl.getError(); },
  sample: function () { return { rendered: true, nonBlackRatio: 1, glError: 1280, frame: 1, width: 320, height: 180, samples: 100, meanLuma: 40, maxLuma: 200 }; },
  state: function () { return { guard: { creations: 1, live: 1, violations: 0, blockedRequests: 0, ownedCanvases: 1 }, canvasCount: 1, renderer: { glErrorCount: 1, renderErrors: 0, state: 'running' } }; }
}};
"""

SINGLE_CONTEXT_CANARY = """
const canvas = document.getElementById('gl');
const renderer = new SFEngine.EngineRenderer({ canvas: canvas, width: 320, height: 180, pixelRatio: 1 });
const second = document.createElement('canvas');
second.width = 16; second.height = 16;
const secondContext = second.getContext('webgl2');  // guard refuses this one
window.SF = { ready: true, bootError: null, api: {
  state: function () {
    return { guard: renderer.guardState, canvasCount: document.querySelectorAll('canvas').length,
             renderer: renderer.stats(), blocked: secondContext === null };
  },
  sample: function () { return { rendered: false, nonBlackRatio: 0, glError: 0 }; },
  glError: function () { return 0; }
}};
"""

RECOVERY_CANARY = """
const canvas = document.getElementById('gl');
const renderer = new SFEngine.EngineRenderer({ canvas: canvas, width: 320, height: 180, pixelRatio: 1 });
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x101820);
const camera = new THREE.PerspectiveCamera(50, 320 / 180, 0.1, 100);
camera.position.set(0, 0, 4);
scene.add(new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2, 1) })));
let loopFrames = 0;
let stopped = false;
canvas.addEventListener('webglcontextlost', function () { stopped = true; }, false);  // BUG: app loop stops for good
renderer.three.setAnimationLoop(function () {
  if (stopped) return;
  renderer.render(scene, camera);
  loopFrames += 1;
});
function context() {
  return { state: renderer.state, lostEvents: renderer.lostEvents, restoredEvents: renderer.restoredEvents,
           rebuilds: renderer.rebuilds, lastLostAt: renderer.lastLostAt, lastRestoredAt: renderer.lastRestoredAt };
}
window.SF = { ready: true, bootError: null, api: {
  state: function () {
    return { guard: renderer.guardState, canvasCount: document.querySelectorAll('canvas').length,
             renderer: renderer.stats(), loop: { frames: loopFrames, running: !stopped }, context: context() };
  },
  sample: function () { return renderer.sampleFrame(scene, camera); },
  glError: function () { return renderer.glError; },
  loseContext: function () { renderer.forceContextLoss(); return true; },
  restoreContext: function () { renderer.forceContextRestore(); return true; }
}};
"""

TRAUMA_CANARY = """
const feel = new SFEngine.Feel({ decay: 1.6 });
function state() {
  const sample = feel.tick(0);
  return { trauma: feel.trauma, shake: sample.shake, roll: sample.roll, zoom: sample.zoom,
           offset: [sample.offset.x, sample.offset.y, sample.offset.z], strength: feel.strength };
}
window.SF = { ready: true, bootError: null, api: {
  addTrauma: function (amount) { feel.addTrauma(amount === undefined ? 1 : amount); return state(); },
  tickFeel: function (iterations, dt) {
    void dt;
    for (let i = 0; i < (iterations || 300); i += 1) feel.tick(0);  // BUG: never advances time
    return state();
  },
  feelState: state
}};
"""

POOL_OVERFLOW_CANARY = """
const pool = new SFEngine.Pool('vec3', 4, function () { return new THREE.Vector3(); }, function (v) { v.set(0, 0, 0); });
function snapshot() {
  const stats = pool.stats();
  return { capacity: pool.capacity, inUse: stats.inUse, overflows: stats.overflows,
           doubleReleases: stats.doubleReleases, acquires: stats.acquires, releases: stats.releases };
}
window.SF = { ready: true, bootError: null, api: {
  poolSnapshot: snapshot,
  churn: function (iterations) {
    for (let i = 0; i < iterations; i += 1) { const v = pool.acquire(); pool.release(v); }
    for (let i = 0; i < 5; i += 1) { try { pool.acquire(); } catch (error) { void error; } }  // BUG: overflows
    return snapshot();
  }
}};
"""

POOL_GROWTH_CANARY = """
let capacity = 8;
function snapshot() {
  return { capacity: capacity, inUse: 0, overflows: 0, doubleReleases: 0, acquires: 0, releases: 0 };
}
window.SF = { ready: true, bootError: null, api: {
  poolSnapshot: snapshot,
  churn: function (iterations) {
    for (let i = 0; i < iterations; i += 1) { if (i % 4000 === 3999) capacity += 1; }  // BUG: pool grows
    return snapshot();
  }
}};
"""

CANARIES = {
    "gl": ("gl_error_canary", GL_CANARY),
    "single-context": ("single_context_canary", SINGLE_CONTEXT_CANARY),
    "pool": ("pool_overflow_canary", POOL_OVERFLOW_CANARY),
    "trauma": ("trauma_stuck_canary", TRAUMA_CANARY),
    "recovery": ("recovery_stopped_loop_canary", RECOVERY_CANARY),
}

EXTRA_CANARIES = {
    "pool-growth": ("pool_growth_canary", POOL_GROWTH_CANARY),
}


def write_canary(name, script, markup=SHELL):
    os.makedirs(CANARY_DIR, exist_ok=True)
    path = os.path.join(CANARY_DIR, name + ".html")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(markup.format(title=name, three=THREE_REL, lib=LIB_REL, script=script))
    return "file:///" + path.replace("\\", "/")


def canary_urls():
    urls = {}
    for key, (name, script) in CANARIES.items():
        urls[key] = write_canary(name, script)
    for key, (name, script) in EXTRA_CANARIES.items():
        urls[key] = write_canary(name, script)
    return urls
