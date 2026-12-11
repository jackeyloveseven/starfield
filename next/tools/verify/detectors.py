"""Detectors for the M1 engine base.

Every detector reads only the page probe contract (window.SF.api) and returns a Result.
The same functions run against the real demo page (expected PASS) and against canary pages
built to break exactly one property (expected FAIL), which is what --self-test proves.
"""
import time

NON_BLACK_MIN = 0.02
GL_NO_ERROR = 0
CONTEXT_LOST_WEBGL = 37442


class Result:
    def __init__(self, name, ok, detail):
        self.name = name
        self.ok = bool(ok)
        self.detail = list(detail)

    def line(self):
        return ("PASS" if self.ok else "FAIL") + "  " + self.name

    def as_dict(self):
        return {"name": self.name, "ok": self.ok, "detail": self.detail}


class PageProbe:
    """Thin wrapper for the page probe contract; every API miss is reported, never raised."""

    def __init__(self, page):
        self.page = page

    def api(self, expression):
        script = "window.SF && window.SF.api ? SF.api." + expression + " : null"
        try:
            return self.page.evaluate(script)
        except Exception as error:  # pragma: no cover - browser-side failures are reported
            return {"__error__": str(error)}

    def state(self):
        return self.api("state()") or {}


def _get(mapping, *keys, default=None):
    current = mapping
    for key in keys:
        if not isinstance(current, dict):
            return default
        current = current.get(key)
    return default if current is None else current


def detect_gl_error(probe, context):
    sample = probe.api("sample()") or {}
    error_now = probe.api("glError()")
    state = probe.state()
    renderer = _get(state, "renderer", default={}) or {}
    checks = {
        "sample.rendered": sample.get("rendered") is True,
        "sample.nonBlackRatio": sample.get("nonBlackRatio", 0) > NON_BLACK_MIN,
        "sample.glError": sample.get("glError") == GL_NO_ERROR,
        "gl.getError()": error_now == GL_NO_ERROR,
        "renderer.glErrorCount": renderer.get("glErrorCount", -1) == 0,
        "renderer.renderErrors": renderer.get("renderErrors", -1) == 0,
        "no page errors": len(context.get("page_errors", [])) == 0,
    }
    ok = all(checks.values())
    detail = ["sample.rendered=%s nonBlack=%.3f glError=%s getError=%s glErrorCount=%s renderErrors=%s"
              % (sample.get("rendered"), sample.get("nonBlackRatio", 0), sample.get("glError"),
                 error_now, renderer.get("glErrorCount"), renderer.get("renderErrors"))]
    detail.extend("%s=%s" % (key, value) for key, value in checks.items())
    return Result("gl-error-zero", ok, detail)


def detect_single_context(probe, context):
    state = probe.state()
    guard = _get(state, "guard", default={}) or {}
    canvas_count = state.get("canvasCount")
    checks = {
        "guard.creations==1": guard.get("creations") == 1,
        "guard.live==1": guard.get("live") == 1,
        "guard.violations==0": guard.get("violations") == 0,
        "guard.blockedRequests==0": guard.get("blockedRequests") == 0,
        "guard.ownedCanvases==1": guard.get("ownedCanvases") == 1,
        "canvasCount==1": canvas_count == 1,
    }
    ok = all(checks.values())
    detail = ["guard=%s canvasCount=%s" % (guard, canvas_count)]
    detail.extend("%s=%s" % (key, value) for key, value in checks.items())
    return Result("single-context", ok, detail)


def detect_pool_capacity(probe, context):
    before = probe.api("poolSnapshot()") or {}
    after = probe.api("churn(10000)") or {}
    acquired = after.get("acquires", 0) - before.get("acquires", 0)
    checks = {
        "capacity unchanged": after.get("capacity") == before.get("capacity"),
        "inUse==0": after.get("inUse") == 0,
        "overflows==0": after.get("overflows") == 0,
        "doubleReleases==0": after.get("doubleReleases") == 0,
        "acquires>=40000": acquired >= 40000,
    }
    ok = all(checks.values())
    detail = ["capacity before=%s after=%s acquired=%s inUse=%s overflows=%s"
              % (before.get("capacity"), after.get("capacity"), acquired,
                 after.get("inUse"), after.get("overflows"))]
    detail.extend("%s=%s" % (key, value) for key, value in checks.items())
    return Result("pool-zero-growth", ok, detail)


def detect_trauma_zero(probe, context):
    probe.api("addTrauma(1.0)")
    after = probe.api("tickFeel(240, 0.01666667)") or {}
    offset = after.get("offset") or [1, 1, 1]
    rest_ok = (
        after.get("trauma") == 0
        and all(value == 0 for value in offset)
        and after.get("roll") == 0
        and after.get("zoom") == 0
        and after.get("shake") == 0
    )
    probe.api("addTrauma(0.5)")
    square = probe.api("feelState()") or {}
    trauma = square.get("trauma", -1)
    shake = square.get("shake", -1)
    square_ok = abs(trauma - 0.5) < 0.05 and abs(shake - trauma * trauma) <= 1e-6
    checks = {"rest is exact zero": rest_ok, "magnitude == trauma^2": square_ok}
    ok = all(checks.values())
    detail = ["after 4s: trauma=%s offset=%s roll=%s zoom=%s shake=%s"
              % (after.get("trauma"), offset, after.get("roll"), after.get("zoom"), after.get("shake")),
              "trauma=%.6f shake=%.6f trauma^2=%.6f" % (trauma, shake, max(trauma, 0) ** 2)]
    detail.extend("%s=%s" % (key, value) for key, value in checks.items())
    return Result("trauma-return-to-zero", ok, detail)


def detect_context_recovery(probe, context):
    initial = probe.state()
    if _get(initial, "renderer", "state") != "running":
        return Result("context-loss-recovery", False, ["renderer not running before the loss test"])
    loop_frames = _get(initial, "loop", "frames", default=0)
    if loop_frames <= 0:
        return Result("context-loss-recovery", False, ["loop has not produced frames yet (frames=%s)" % loop_frames])

    if probe.api("loseContext()") is not True:
        return Result("context-loss-recovery", False, ["loseContext() not available or threw"])

    deadline = time.time() + 2.0
    lost = False
    lost_state = {}
    while time.time() < deadline:
        lost_state = probe.state()
        if _get(lost_state, "context", "state") == "lost" and _get(lost_state, "context", "lostEvents", default=0) >= 1:
            lost = True
            break
        time.sleep(0.02)
    if not lost:
        return Result("context-loss-recovery", False, ["webglcontextlost never observed: %s"
                                                       % _get(probe.state(), "context")])

    frames_at_restore = _get(probe.state(), "loop", "frames", default=0)
    if probe.api("restoreContext()") is not True:
        return Result("context-loss-recovery", False, ["restoreContext() not available or threw"])

    started = time.time()
    deadline = started + 1.0
    observed = None
    sample = {}
    while time.time() < deadline:
        state = probe.state()
        sample = probe.api("sample()") or {}
        renderer = _get(state, "renderer", default={}) or {}
        resumed = _get(state, "loop", "frames", default=0) > frames_at_restore + 2
        recovered = (
            _get(state, "context", "restoredEvents", default=0) >= 1
            and resumed
            and renderer.get("rebuilds", 0) >= 1
            and sample.get("rendered") is True
            and sample.get("nonBlackRatio", 0) > NON_BLACK_MIN
            and sample.get("glError") == GL_NO_ERROR
            and renderer.get("renderErrors", -1) == 0
            and renderer.get("glErrorCount", -1) == 0
        )
        if recovered:
            observed = time.time() - started
            break
        time.sleep(0.025)

    final_state = probe.state()
    renderer = _get(final_state, "renderer", default={}) or {}
    elapsed = None if observed is None else round(observed * 1000.0, 1)
    checks = {
        "recovered within 1s": observed is not None,
        "non-black frame": sample.get("nonBlackRatio", 0) > NON_BLACK_MIN,
        "glError==0 after heal": sample.get("glError") == GL_NO_ERROR,
        "renderer rebuilt resources": renderer.get("rebuilds", 0) >= 1,
        "loop resumed": _get(final_state, "loop", "frames", default=0) > frames_at_restore + 2,
        "no render errors": renderer.get("renderErrors", -1) == 0,
    }
    ok = all(checks.values())
    detail = ["lost=%s restored=%s rebuilds=%s loopFrames=%s nonBlack=%.3f glError=%s elapsed_ms=%s"
              % (_get(final_state, "context", "lostEvents"), _get(final_state, "context", "restoredEvents"),
                 renderer.get("rebuilds"), _get(final_state, "loop", "frames"),
                 sample.get("nonBlackRatio", 0), sample.get("glError"), elapsed)]
    detail.extend("%s=%s" % (key, value) for key, value in checks.items())
    return Result("context-loss-recovery", ok, detail)


DETECTORS = [
    ("gl", detect_gl_error),
    ("single-context", detect_single_context),
    ("pool", detect_pool_capacity),
    ("trauma", detect_trauma_zero),
    ("recovery", detect_context_recovery),
]
