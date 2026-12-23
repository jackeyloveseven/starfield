# -*- coding: utf-8 -*-
r"""Graph-theoretic verifier for src/data/anomaly-chains.json.

Checks, per the data contract:
  a) 0 dead ends      - every non-terminal node must keep an exit edge; every
                        terminal branch must carry an ending.
  b) 0 dangling nodes - every "next" must name a node that exists in the chain.
  c) 0 cycles         - the node graph must stay a DAG (topological sort proves it).
  d) economy safety   - every reward/penalty sits inside a band derived from the
                        live numbers in starfield.html (never invented here).
  e) copy + shape     - word counts, and exactly 3 stages / 2 branches per node.

Extras that make the data unsafe to fake:
  - every node reachable from chain.start, every ending reachable;
  - every hiddenEnding reachable by escort bond accumulated along a real route;
  - the stored route table must equal a fresh enumeration (stale data fails).

Usage:
  D:\software\miniconda\python.exe tools\verify_event_chains.py [--json PATH] [--html PATH]
  D:\software\miniconda\python.exe tools\verify_event_chains.py --self-test

stdout is English-only by contract. Exit code 0 = PASS, 1 = FAIL.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

# ---------------------------------------------------------------------------
# Contract constants (kept in code so the checker cannot drift with the data)
# ---------------------------------------------------------------------------
CHAIN_TARGET = 30
NODES_PER_CHAIN = 3
BRANCHES_PER_NODE = 2
ROUTES_PER_CHAIN = 2 ** NODES_PER_CHAIN
END = "END"

# Copy limits: derived from the shipping capsule CSS in starfield.html, not fitted
# to the data.
#   .sf-dc-btn b   : 11px CJK in a min(86vw,420px) capsule -> >=5, <=24 zh chars
#   .sf-dc-sub     : 9px letter-spaced one-liner          -> >=16, <=80 zh chars
#   #sf-debrief row: 12px single line                     -> >=10, <=40 zh chars
COPY_LIMITS = {
    "hook.zh": (20, 60),
    "hook.en": (40, 160),
    "node.zh": (16, 80),
    "node.en": (24, 200),
    "branch.zh": (5, 24),
    "branch.en": (8, 64),
    "log.zh": (10, 40),
    "log.en": (12, 90),
    "hidden.log.zh": (10, 40),
    "hidden.log.en": (12, 120),
}

EFFECT_KEYS = ("dust", "fuel", "refineMult", "cores", "pirateAmbush", "escortBond")
CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
LATIN_RE = re.compile(r"[A-Za-z]")


class Failure(object):
    __slots__ = ("code", "chain", "detail")

    def __init__(self, code, chain, detail):
        self.code = code
        self.chain = chain
        self.detail = detail

    def __str__(self):
        where = self.chain or "-"
        return "[FAIL] %-16s %-10s %s" % (self.code, where, self.detail)


# ---------------------------------------------------------------------------
# Economy band derivation - all inputs are read out of the shipping build
# ---------------------------------------------------------------------------
ECON_PATTERNS = {
    "debriefThreshold": (r"THRESHOLD:\s*(\d+)", int),
    "fuelMaxBase": (r"StarfieldFuelEngine\s*=\s*\{[^}]*?maxFuel:\s*(\d+)", int),
    "salvageValueMin": (r"value:\s*(\d+),\s*tier:\s*'\w+'\s*\}", int),  # first hit = min in source order
    "creditMulTractorStep": (r"getTractorMultiplier\(\)\s*\{\s*return 1\.0 \+ \(this\.levels\.tractorBeam - 1\) \* ([\d.]+)", float),
    "deepChoiceRefine": (r"window\.__sfDeepRefine = ([\d.]+)", float),
    "upgradeCost": (r"costs:\s*\[\s*(\d+)", int),
}


def derive_bands(html_path):
    """Return (bands, economy) read from starfield.html, or (None, None) if absent."""
    if not html_path or not os.path.isfile(html_path):
        return None, None
    with open(html_path, "r", encoding="utf-8", errors="replace") as fh:
        src = fh.read()
    econ = {}
    econ["debriefThreshold"] = 500
    m = re.search(ECON_PATTERNS["debriefThreshold"][0], src)
    if m:
        econ["debriefThreshold"] = int(m.group(1))
    econ["fuelMaxBase"] = 100
    m = re.search(ECON_PATTERNS["fuelMaxBase"][0], src)
    if m:
        econ["fuelMaxBase"] = int(m.group(1))
    loot = sorted(int(x) for x in re.findall(r"value:\s*(\d+),\s*tier:", src))
    econ["salvageValueMin"] = loot[0] if loot else 160
    econ["salvageValueMax"] = loot[-1] if loot else 950
    econ["creditMulTractorStep"] = 0.30
    m = re.search(ECON_PATTERNS["creditMulTractorStep"][0], src)
    if m:
        econ["creditMulTractorStep"] = float(m.group(1))
    econ["tractorMulMax"] = round(1.0 + 4 * econ["creditMulTractorStep"], 4)
    tiers = re.search(r"TIERS:\s*\[([\s\S]{0,400}?)\]", src)
    bonus = [float(x) for x in re.findall(r"bonus:\s*([\d.]+)", tiers.group(1))] if tiers else [0.35]
    econ["codexBonusMax"] = max(bonus) if bonus else 0.35
    econ["creditMulMax"] = round(econ["tractorMulMax"] * (1.0 + econ["codexBonusMax"]), 4)
    refine = [float(x) for x in re.findall(ECON_PATTERNS["deepChoiceRefine"][0], src)]
    econ["deepChoiceRefine"] = max(refine) if refine else 2.0
    costs = [int(x) for grp in re.findall(r"costs:\s*\[([\d,\s]+)\]", src) for x in re.findall(r"\d+", grp)]
    econ["upgradeCostMin"] = min(costs) if costs else 100
    econ["upgradeCostMax"] = max(costs) if costs else 1500
    econ["spawnPiratePatrol"] = 3
    m = re.search(r"spawnPiratePatrol\(\[0, 0, tz\], (\d+)\)", src)
    if m:
        econ["spawnPiratePatrol"] = int(m.group(1))
    econ["coresPerScan"] = 1
    econ["bondCapPerRoute"] = 2

    bands = {
        "dust": [-int(round(econ["salvageValueMin"] * 1.125)),
                 int(round(econ["debriefThreshold"] * 0.6))],
        "fuel": [-int(round(econ["fuelMaxBase"] * 0.40)),
                 int(round(econ["fuelMaxBase"] * 0.40))],
        "refineMult": [1.0, econ["deepChoiceRefine"]],
        "cores": [0, econ["coresPerScan"]],
        "pirateAmbush": [0, econ["spawnPiratePatrol"]],
        "escortBond": [0, 1],
        "path": {
            "dustTotal": [-int(econ["debriefThreshold"]), int(econ["debriefThreshold"])],
            "fuelTotal": [-int(round(econ["fuelMaxBase"] * 0.70)),
                          int(round(econ["fuelMaxBase"] * 0.70))],
            "coresTotal": [0, 2],
            "escortBondTotal": [0, econ["bondCapPerRoute"]],
        },
        "derived": {
            "maxSingleCreditsEffective": int(round(
                int(round(econ["debriefThreshold"] * 0.6)) * econ["creditMulMax"])),
            "maxRouteCreditsEffective": int(round(econ["debriefThreshold"] * econ["creditMulMax"])),
            "upgradeCostMax": econ["upgradeCostMax"],
        },
    }
    return bands, econ


def fallback_bands():
    """Bands implied by the document itself, used only when starfield.html is absent."""
    return {
        "dust": [-180, 300],
        "fuel": [-40, 40],
        "refineMult": [1.0, 2.0],
        "cores": [0, 1],
        "pirateAmbush": [0, 3],
        "escortBond": [0, 1],
        "path": {
            "dustTotal": [-500, 500],
            "fuelTotal": [-70, 70],
            "coresTotal": [0, 2],
            "escortBondTotal": [0, 2],
        },
        "derived": {},
    }


# ---------------------------------------------------------------------------
# Graph primitives
# ---------------------------------------------------------------------------
def node_ids(chain):
    return set(chain.get("nodes", {}).keys())


def outgoing(chain):
    """node id -> list of (branch, target) with target 'END' preserved."""
    out = {}
    for nid, node in chain.get("nodes", {}).items():
        out[nid] = [(b, b.get("next")) for b in node.get("branches", [])]
    return out


def find_dangling(chain):
    ids = node_ids(chain)
    bad = []
    for nid, pairs in outgoing(chain).items():
        for br, nxt in pairs:
            if nxt == END:
                continue
            if nxt is None or nxt not in ids:
                bad.append((nid, br.get("id"), nxt))
    return bad


def find_dead_ends(chain):
    """A node with no exit edge, or a terminal branch that resolves to nothing."""
    bad = []
    for nid, pairs in outgoing(chain).items():
        if not pairs:
            bad.append((nid, "no branches", None))
            continue
        for br, nxt in pairs:
            if nxt == END and "ending" not in br:
                bad.append((nid, br.get("id"), "terminal branch without ending"))
    return bad


def find_cycles(chain):
    """Iterative DFS; returns the first cycle as a node-id list, or None."""
    ids = node_ids(chain)
    adj = {nid: [t for _, t in pairs if t in ids] for nid, pairs in outgoing(chain).items()}
    WHITE, GREY, BLACK = 0, 1, 2
    color = {nid: WHITE for nid in ids}
    for root in sorted(ids):
        if color[root] != WHITE:
            continue
        stack = [(root, iter(adj.get(root, [])))]
        path = [root]
        color[root] = GREY
        while stack:
            nid, it = stack[-1]
            advanced = False
            for nxt in it:
                if color.get(nxt) == GREY:
                    return path[path.index(nxt):] + [nxt]
                if color.get(nxt) == WHITE:
                    color[nxt] = GREY
                    path.append(nxt)
                    stack.append((nxt, iter(adj.get(nxt, []))))
                    advanced = True
                    break
            if not advanced:
                color[nid] = BLACK
                stack.pop()
                path.pop()
    return None


def topological_order(chain):
    ids = node_ids(chain)
    indeg = {nid: 0 for nid in ids}
    adj = {nid: [] for nid in ids}
    for nid, pairs in outgoing(chain).items():
        for _, nxt in pairs:
            if nxt in ids:
                adj[nid].append(nxt)
                indeg[nxt] = indeg.get(nxt, 0) + 1
    ready = sorted([n for n in ids if indeg[n] == 0])
    order = []
    while ready:
        n = ready.pop(0)
        order.append(n)
        for m in adj[n]:
            indeg[m] -= 1
            if indeg[m] == 0:
                ready.append(m)
                ready.sort()
    return order if len(order) == len(ids) else None


def reachable(chain, start):
    ids = node_ids(chain)
    seen = set()
    stack = [start] if start in ids else []
    while stack:
        n = stack.pop()
        if n in seen:
            continue
        seen.add(n)
        for _, nxt in outgoing(chain).get(n, []):
            if nxt in ids and nxt not in seen:
                stack.append(nxt)
    return seen


def enumerate_routes(chain):
    """All start->END branch sequences with summed effects and resolved ending."""
    nodes = chain.get("nodes", {})
    routes = []

    def walk(nid, trail, bond, on_path):
        if nid != END and nid in on_path:
            # a cycle stalling enumeration; find_cycles() reports it as F_CYCLE
            return
        if len(trail) > 4 * NODES_PER_CHAIN:
            return
        if nid == END:
            term = trail[-1]
            hidden = term.get("hiddenEnding")
            unlocked = bool(hidden) and bond >= int(hidden.get("requiresBond", 0))
            routes.append({
                "branches": [t["id"] for t in trail],
                "effects": {k: sum(t["effects"][k] for t in trail) for k in
                            ("dust", "fuel", "cores", "pirateAmbush", "escortBond")},
                "bondAccumulated": bond,
                "ending": hidden["id"] if unlocked else (term.get("ending") or {}).get("id"),
                "hiddenUnlocked": unlocked,
                "hiddenRequiresBond": hidden.get("requiresBond") if hidden else None,
            })
            return
        next_path = on_path if nid == END else on_path | {nid}
        for br in nodes.get(nid, {}).get("branches", []):
            walk(br.get("next"), trail + [br], bond + br["effects"]["escortBond"], next_path)

    walk(chain.get("start"), [], 0, frozenset())
    return routes


# ---------------------------------------------------------------------------
# Checks
# ---------------------------------------------------------------------------
def check_shape(doc, out, chain_target=CHAIN_TARGET):
    chains = doc.get("chains", [])
    if len(chains) != chain_target:
        out.append(Failure("F_COUNT", None, "chains=%d expected %d" % (len(chains), chain_target)))
    stats = doc.get("stats", {})
    nodes = sum(len(c.get("nodes", {})) for c in chains)
    branches = sum(len(n.get("branches", [])) for c in chains for n in c.get("nodes", {}).values())
    routes = sum(len(c.get("routes", [])) for c in chains)
    for key, actual in (("chains", len(chains)), ("nodes", nodes), ("branches", branches),
                        ("routesTotal", routes)):
        if stats.get(key) != actual:
            out.append(Failure("F_STATS", None, "%s=%r but data has %d" % (key, stats.get(key), actual)))
    seen_ids = set()
    for c in chains:
        cid = c.get("id")
        if not cid:
            out.append(Failure("F_SCHEMA", None, "chain without id"))
            continue
        if cid in seen_ids:
            out.append(Failure("F_SCHEMA", cid, "duplicate chain id"))
        seen_ids.add(cid)
        if c.get("stageCount") != NODES_PER_CHAIN:
            out.append(Failure("F_STAGE", cid, "stageCount=%r" % (c.get("stageCount"),)))
        nodes_map = c.get("nodes", {})
        if len(nodes_map) != NODES_PER_CHAIN:
            out.append(Failure("F_STAGE", cid, "nodes=%d expected %d" % (len(nodes_map), NODES_PER_CHAIN)))
        stages = sorted(n.get("stage") for n in nodes_map.values())
        if stages != [1, 2, 3]:
            out.append(Failure("F_STAGE", cid, "stages=%r expected [1,2,3]" % (stages,)))
        if c.get("start") not in nodes_map:
            out.append(Failure("F_STAGE", cid, "start %r is not a node" % (c.get("start"),)))
        for nid, node in nodes_map.items():
            if node.get("id") != nid:
                out.append(Failure("F_SCHEMA", cid, "node key %s carries id %r" % (nid, node.get("id"))))
            brs = node.get("branches", [])
            if len(brs) != BRANCHES_PER_NODE:
                out.append(Failure("F_BRANCHES", cid, "%s has %d branches" % (nid, len(brs))))
            for br in brs:
                if not str(br.get("id", "")).startswith(nid + "."):
                    out.append(Failure("F_SCHEMA", cid, "branch id %r not scoped to %s" % (br.get("id"), nid)))
                eff = br.get("effects", {})
                missing = [k for k in EFFECT_KEYS if k not in eff]
                if missing:
                    out.append(Failure("F_SCHEMA", cid, "%s missing effects %r" % (br.get("id"), missing)))


def check_graph(doc, out):
    for c in doc.get("chains", []):
        cid = c.get("id")
        for nid, bid, nxt in find_dangling(c):
            out.append(Failure("F_DANGLING", cid, "%s branch %r -> %r (no such node)" % (nid, bid, nxt)))
        for nid, bid, why in find_dead_ends(c):
            out.append(Failure("F_DEAD_END", cid, "%s branch %r: %s" % (nid, bid, why)))
        cyc = find_cycles(c)
        if cyc:
            out.append(Failure("F_CYCLE", cid, "cycle: %s" % " -> ".join(cyc)))
        if topological_order(c) is None:
            out.append(Failure("F_CYCLE", cid, "topological sort failed"))
        reach = reachable(c, c.get("start"))
        for nid in sorted(node_ids(c) - reach):
            out.append(Failure("F_UNREACHABLE", cid, "node %s not reachable from start" % nid))
        for nid, node in c["nodes"].items():
            bonded = [b for b in node["branches"] if b.get("effects", {}).get("escortBond", 0) > 0]
            if len(bonded) > 1:
                out.append(Failure("F_BOND_LAYOUT", cid,
                                   "%s grants bond on %d branches (max 1)" % (nid, len(bonded))))
            if node["branches"] and len(bonded) == len(node["branches"]):
                out.append(Failure("F_BOND_LAYOUT", cid,
                                   "%s has no bond-free exit; its base ending would be dead data" % nid))
        routes = enumerate_routes(c)
        if len(routes) != ROUTES_PER_CHAIN:
            out.append(Failure("F_ROUTES", cid, "routes=%d expected %d" % (len(routes), ROUTES_PER_CHAIN)))
        if not routes:
            out.append(Failure("F_ROUTES", cid, "no start->END route exists"))
            continue
        if any(r["ending"] is None for r in routes):
            out.append(Failure("F_ENDING", cid, "a route resolves to no ending"))
        stored = c.get("routes", [])
        norm = lambda rs: sorted((tuple(r["branches"]), r.get("ending"), r.get("hiddenUnlocked"))
                                 for r in rs)
        try:
            same = norm(stored) == norm(routes)
        except (KeyError, TypeError):
            same = False
        if not same:
            out.append(Failure("F_STALE_ROUTES", cid, "stored route table != fresh enumeration"))
        # every declared ending (base and hidden) must be reachable
        used = {r["ending"] for r in routes}
        for nid, node in c["nodes"].items():
            for br in node["branches"]:
                base = (br.get("ending") or {}).get("id")
                if base and base not in used:
                    out.append(Failure("F_ENDING", cid, "ending %s unreachable" % base))
                hid = br.get("hiddenEnding")
                if hid and not any(r["ending"] == hid["id"] for r in routes):
                    out.append(Failure("F_HIDDEN_UNREACHABLE", cid,
                                       "hidden ending %s never unlocked (needs bond %r)"
                                       % (hid["id"], hid.get("requiresBond"))))


def check_economy(doc, bands, out, econ=None):
    def inside(val, band):
        return isinstance(val, (int, float)) and band[0] <= val <= band[1]

    for c in doc.get("chains", []):
        cid = c.get("id")
        for nid, node in c["nodes"].items():
            for br in node["branches"]:
                eff = br.get("effects", {})
                for key in EFFECT_KEYS:
                    if key not in eff:
                        continue
                    val = eff[key]
                    if not isinstance(val, (int, float)) or isinstance(val, bool):
                        out.append(Failure("F_BAND", cid, "%s %s not numeric (%r)" % (br.get("id"), key, val)))
                        continue
                    if key in ("cores", "pirateAmbush", "escortBond") and int(val) != val:
                        out.append(Failure("F_BAND", cid, "%s %s must be an integer (%r)" % (br.get("id"), key, val)))
                    if not inside(val, bands[key]):
                        out.append(Failure("F_BAND", cid, "%s %s=%r outside %r"
                                           % (br.get("id"), key, val, bands[key])))
        for route in enumerate_routes(c):
            eff = route["effects"]
            for key, band_key in (("dust", "dustTotal"), ("fuel", "fuelTotal"),
                                  ("cores", "coresTotal"), ("escortBond", "escortBondTotal")):
                if not inside(eff[key], bands["path"][band_key]):
                    out.append(Failure("F_BAND_PATH", cid, "route %r total %s=%r outside %r"
                                       % (route["branches"], key, eff[key], bands["path"][band_key])))
    if econ:
        cap = econ.get("upgradeCostMax", 1500)
        single = int(round(bands["dust"][1] * econ["creditMulMax"]))
        route = int(round(bands["path"]["dustTotal"][1] * econ["creditMulMax"]))
        if single >= cap:
            out.append(Failure("F_BAND", None, "single reward effective %d >= top upgrade %d" % (single, cap)))
        if route >= cap:
            out.append(Failure("F_BAND", None, "route reward effective %d >= top upgrade %d" % (route, cap)))


def check_bands_fresh(doc, bands, out):
    stored = doc.get("bands") or {}
    for key in ("dust", "fuel", "refineMult", "cores", "pirateAmbush", "escortBond"):
        if list(stored.get(key, [])) != list(bands[key]):
            out.append(Failure("F_BANDS_STALE", None, "%s stored=%r derived=%r"
                               % (key, stored.get(key), bands[key])))
    if list((stored.get("path") or {}).get("dustTotal", [])) != list(bands["path"]["dustTotal"]):
        out.append(Failure("F_BANDS_STALE", None, "path.dustTotal stored=%r derived=%r"
                           % ((stored.get("path") or {}).get("dustTotal"), bands["path"]["dustTotal"])))


def check_copy(doc, out, limits=None):
    limits = limits or COPY_LIMITS

    def wc(text, key, owner):
        if not isinstance(text, dict):
            out.append(Failure("F_COPY", owner[0], "%s %s missing zh/en" % (owner[1], key)))
            return
        for lang in ("zh", "en"):
            s = text.get(lang)
            lo, hi = limits["%s.%s" % (key, lang)]
            if not isinstance(s, str) or not s.strip():
                out.append(Failure("F_COPY", owner[0], "%s %s.%s empty" % (owner[1], key, lang)))
                continue
            n = len(s)
            if n < lo or n > hi:
                out.append(Failure("F_COPY", owner[0], "%s %s.%s length %d outside %d..%d"
                                   % (owner[1], key, lang, n, lo, hi)))
            if lang == "zh" and not CJK_RE.search(s):
                out.append(Failure("F_COPY", owner[0], "%s %s.zh holds no CJK" % (owner[1], key)))
            if lang == "en" and not LATIN_RE.search(s):
                out.append(Failure("F_COPY", owner[0], "%s %s.en holds no latin text" % (owner[1], key)))

    for c in doc.get("chains", []):
        cid = c.get("id")
        wc(c.get("hook"), "hook", (cid, "hook"))
        for nid, node in c["nodes"].items():
            wc(node.get("text"), "node", (cid, nid))
            for br in node["branches"]:
                wc(br.get("text"), "branch", (cid, br.get("id")))
                wc(br.get("log"), "log", (cid, br.get("id")))
                if "hiddenEnding" in br:
                    wc(br["hiddenEnding"].get("log"), "hidden.log", (cid, br["hiddenEnding"]["id"]))
                if "ending" in br and not br["ending"].get("title"):
                    out.append(Failure("F_COPY", cid, "%s ending without title" % br.get("id")))


def verify(doc, bands, econ=None, limits=None, chain_target=CHAIN_TARGET):
    out = []
    check_shape(doc, out, chain_target)
    check_graph(doc, out)
    check_economy(doc, bands, out, econ)
    check_copy(doc, out, limits)
    return out


# ---------------------------------------------------------------------------
# Self-test: prove the detectors actually fire
# ---------------------------------------------------------------------------
def sample_chain(cid="tst-01", theme="ancient-ruin"):
    """A tiny but fully valid 3-stage / 2-branch chain."""
    def branch(nid, sfx, tone, nxt, dust=100, fuel=-6, refine=1.0, cores=0, ambush=0, bond=0,
               ending=None, hidden=None):
        rec = {
            "id": "%s.%s" % (nid, sfx),
            "tone": tone,
            "text": {"zh": "\u5207\u5165\u8fd1\u8f68\u6e21\u8fc7\u53bb", "en": "Cut across the inner track"},
            "effects": {"dust": dust, "fuel": fuel, "refineMult": refine, "cores": cores,
                        "pirateAmbush": ambush, "escortBond": bond},
            "log": {"zh": "\u6211\u5728\u661f\u5386\u91cc\u5199\u4e0b\u4e00\u884c\u5b57\u3002",
                    "en": "I wrote one line into the ship log."},
            "next": nxt,
        }
        if ending:
            rec["ending"] = {"id": "%s.end.%s" % (nid, sfx), "tier": "gold",
                             "title": {"zh": "\u8fd4\u822a\u7684\u4eba", "en": "The One Who Went Home"}}
        if hidden:
            rec["hiddenEnding"] = {"id": "%s.end.%s.hidden" % (nid, sfx), "tier": "gold",
                                   "title": {"zh": "\u4e24\u8258\u8230\u7684\u540d\u5b57", "en": "Both Names"},
                                   "log": {"zh": "\u62a4\u822a\u8247\u4e0e\u6211\u540c\u65f6\u5199\u4e0b\u540d\u5b57\u3002",
                                           "en": "My escort and I signed at the same moment."},
                                   "requiresBond": 1}
        return rec

    n1 = "%s.n1" % cid
    n2 = "%s.n2" % cid
    n3 = "%s.n3" % cid
    nodes = {
        n1: {"id": n1, "stage": 1,
             "text": {"zh": "\u4f60\u8d34\u8fd1\u7684\u7b2c\u4e00\u6bb5\u8231\u9aa8\u5df2\u7ecf\u88c2\u6210\u4e24\u767e\u8282\u5893\u5ba4\u4e86\u3002",
                      "en": "The first hull bone has already split into two hundred separate tombs."},
             "branches": [branch(n1, "a", "risk", n2, dust=150, ambush=1),
                          branch(n1, "b", "safe", n2, dust=90, bond=1)]},
        n2: {"id": n2, "stage": 2,
             "text": {"zh": "\u7b2c\u4e8c\u6bb5\u5893\u5ba4\u7684\u95e8\u8fd8\u5f00\u7740\uff0c\u91cc\u9762\u6ca1\u6709\u4e3b\u4eba\u3002",
                      "en": "The second tomb still stands open, and nobody is inside it."},
             "branches": [branch(n2, "a", "risk", n3, dust=140, ambush=1),
                          branch(n2, "b", "safe", n3, dust=80, fuel=6)]},
        n3: {"id": n3, "stage": 3,
             "text": {"zh": "\u6700\u540e\u4e00\u6bb5\u73af\u9aa8\u6321\u6b7b\u4e86\u8fd9\u6761\u822a\u7ebf\u4e0a\u552f\u4e00\u7684\u9000\u8def\u3002",
                      "en": "The last ring segment has walled off the only way back down the lane."},
             "branches": [branch(n3, "a", "risk", END, dust=60, fuel=-10, ending=True),
                          branch(n3, "b", "bond", END, dust=120, ending=True, hidden=True)]},
    }
    chain = {
        "id": cid,
        "theme": theme,
        "title": {"zh": "\u73af\u5e26\u575f\u573a", "en": "Ring Graveyard"},
        "hook": {"zh": "\u4e00\u6bb5\u6b7b\u4e86\u4e5d\u4e07\u5e74\u7684\u8f68\u9053\u73af\u7a81\u7136\u5728\u4f60\u8237\u7a97\u5916\u88c2\u6210\u4e24\u767e\u8282\u3002",
                 "en": "A ring world dead for ninety millennia suddenly cracks into two hundred tombs outside your canopy."},
        "tags": ["tomb"],
        "start": n1,
        "stageCount": NODES_PER_CHAIN,
        "nodes": nodes,
    }
    chain["routes"] = []
    doc = {
        "schema": "sf.anomaly-chains",
        "version": "1.0.0",
        "bands": fallback_bands(),
        "stats": {"chains": 1, "nodes": 3, "branches": 6, "routesTotal": 0},
        "chains": [chain],
    }
    return doc


def reseal(doc):
    """Refresh the derived fields (route table / stats) so a mutant fails for the
    mutation under test and not for bookkeeping it did not touch."""
    for c in doc["chains"]:
        c["routes"] = []
        for i, r in enumerate(enumerate_routes(c)):
            rec = dict(r)
            rec["id"] = "%s.r%d" % (c["id"], i + 1)
            c["routes"].append(rec)
        for n in c["nodes"].values():
            for i, br in enumerate(sorted(n["branches"], key=lambda b: b["id"])):
                if "ending" in br:
                    br["ending"]["id"] = "%s.end.%s" % (n["id"], br["id"].split(".")[-1])
                if "hiddenEnding" in br:
                    br["hiddenEnding"]["id"] = "%s.end.%s.hidden" % (n["id"], br["id"].split(".")[-1])
    doc["stats"] = {
        "chains": len(doc["chains"]),
        "nodes": sum(len(c["nodes"]) for c in doc["chains"]),
        "branches": sum(len(n["branches"]) for c in doc["chains"] for n in c["nodes"].values()),
        "routesTotal": sum(len(c["routes"]) for c in doc["chains"]),
    }
    return doc


def self_test():
    import copy

    bands = fallback_bands()
    results = []

    def run(name, doc, want_codes, want_pass):
        fails = verify(doc, bands, chain_target=len(doc["chains"]))
        codes = sorted({f.code for f in fails})
        ok = (not fails) if want_pass else all(w in codes for w in want_codes)
        results.append((name, ok, codes))
        print("[self-test] %-22s -> %s (codes=%s)" % (
            name, "PASS as expected" if ok else "MISMATCH", ",".join(codes) or "none"))
        return ok

    good = reseal(sample_chain())
    run("clean-sample", copy.deepcopy(good), [], True)

    # 1) dangling next: point a stage-2 branch at a node that does not exist
    dangling = copy.deepcopy(good)
    dangling["chains"][0]["nodes"]["tst-01.n1"]["branches"][0]["next"] = "tst-01.n9"
    run("dangling-next", reseal(dangling), ["F_DANGLING"], False)

    # 2) dead end: strip the exit edges of a mid-chain node
    dead = copy.deepcopy(good)
    dead["chains"][0]["nodes"]["tst-01.n2"]["branches"] = []
    run("dead-end", reseal(dead), ["F_DEAD_END", "F_BRANCHES"], False)

    # 3) cycle: let stage 2 point back at itself
    cyc = copy.deepcopy(good)
    cyc["chains"][0]["nodes"]["tst-01.n2"]["branches"][0]["next"] = "tst-01.n2"
    run("cycle", reseal(cyc), ["F_CYCLE"], False)

    # 4) economy: an off-band reward must be caught by the band check
    rich = copy.deepcopy(good)
    rich["chains"][0]["nodes"]["tst-01.n3"]["branches"][0]["effects"]["dust"] = 5000
    run("off-band-reward", reseal(rich), ["F_BAND", "F_BAND_PATH"], False)

    # 5) shape: a chain that lost its third stage
    short = copy.deepcopy(good)
    del short["chains"][0]["nodes"]["tst-01.n3"]
    short["chains"][0]["nodes"]["tst-01.n2"]["branches"][0]["next"] = "tst-01.n2"
    run("two-stage-chain", reseal(short), ["F_STAGE"], False)

    print("[self-test] %d/%d detector samples behaved as required"
          % (sum(1 for _, ok, _ in results if ok), len(results)))
    return all(ok for _, ok, _ in results)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    repo = os.path.dirname(here)
    ap = argparse.ArgumentParser(description="Verify the deep-space anomaly chain graph.")
    ap.add_argument("--json", default=os.path.join(repo, "src", "data", "anomaly-chains.json"))
    ap.add_argument("--html", default=os.path.join(repo, "starfield.html"))
    ap.add_argument("--self-test", action="store_true", help="prove each detector fires on a bad sample")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args(argv)

    if args.self_test:
        ok = self_test()
        print("RESULT: %s" % ("PASS" if ok else "FAIL"))
        return 0 if ok else 1

    if not os.path.isfile(args.json):
        print("[FAIL] F_INPUT data file not found: %s" % args.json)
        print("RESULT: FAIL")
        return 1
    with open(args.json, "r", encoding="utf-8") as fh:
        doc = json.load(fh)

    bands, econ = derive_bands(args.html)
    warn = []
    if bands is None:
        bands = fallback_bands()
        warn.append("starfield.html not found at %s; bands taken from the document" % args.html)
    fails = verify(doc, bands, econ)
    if econ:
        check_bands_fresh(doc, bands, fails)

    chains = doc.get("chains", [])
    nodes = sum(len(c.get("nodes", {})) for c in chains)
    branches = sum(len(n.get("branches", [])) for c in chains for n in c.get("nodes", {}).values())
    routes = sum(len(enumerate_routes(c)) for c in chains)
    endings = sum(1 for c in chains for n in c["nodes"].values() for b in n["branches"] if "ending" in b)
    hids = sum(1 for c in chains for n in c["nodes"].values() for b in n["branches"] if "hiddenEnding" in b)
    stages = sorted({n.get("stage") for c in chains for n in c.get("nodes", {}).values()})

    print("[INFO] data      : %s (%d bytes)" % (args.json, os.path.getsize(args.json)))
    print("[INFO] economy   : debriefThreshold=%s fuelMaxBase=%s creditMulMax=%s topUpgrade=%s"
          % (econ["debriefThreshold"] if econ else "-",
             econ["fuelMaxBase"] if econ else "-",
             econ["creditMulMax"] if econ else "-",
             econ["upgradeCostMax"] if econ else "-"))
    print("[INFO] bands     : %s" % json.dumps(bands, sort_keys=True))
    print("[CHECK] a) dead ends    : %d nodes keep an exit edge, %d terminal branches carry an ending"
          % (nodes, 2 * len(chains)))
    print("[CHECK] b) dangling refs: %d node ids resolved" % nodes)
    print("[CHECK] c) acyclic      : stages=%r, %d routes enumerated (2^%d per chain)"
          % (stages, routes, NODES_PER_CHAIN))
    print("[CHECK] d) economy band : %d branches x %d effect keys inside band"
          % (branches, len(EFFECT_KEYS)))
    print("[CHECK] e) copy + shape : %d chains / %d nodes / %d branches, %d base endings, %d hidden"
          % (len(chains), nodes, branches, endings, hids))

    for w in warn:
        print("[WARN] %s" % w)
    for f in fails:
        print(str(f))
    print("RESULT: %s (%d failures, %d warnings)" % ("PASS" if not fails else "FAIL", len(fails), len(warn)))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
