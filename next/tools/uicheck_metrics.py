"""next/tools/uicheck_metrics.py — the in-page collector.

One JS function, injected with the threshold table and the interactive
selector so the sweep and the self-test always measure the same way.
"""
from __future__ import annotations

THRESHOLDS = {
    "body_text_px": 11.0,   # normal copy
    "micro_text_px": 9.5,   # micro labels
    "hit_px": 40.0,         # min interactive box side
    "tolerance_px": 0.75,   # sub-pixel slack for geometry
    "contrast_body": 4.5, "contrast_large": 3.0,   # WCAG AA
    "max_scrollers": 1,     # one scrolling region per state
    "micro_budget": 0.5,    # at most half of text nodes may claim the micro token
}

INTERACTIVE = (
    'button, a[href], input, select, textarea, '
    '[role="button"], [role="switch"], [role="tab"], '
    '[role="slider"], [role="checkbox"]'
)

FAIL_KINDS = (
    "doc-overflow", "oob", "clip-h", "clip-v", "text-clip",
    "font-small", "hit-small", "overlap", "nested-scroll", "contrast",
    "too-many-scrollers", "micro-abuse",
)

METRICS_JS = r"""() => {
  const T = THRESHOLDS_JSON;
  const vw = Math.round(window.innerWidth);
  const vh = Math.round(window.innerHeight);
  const issues = [];
  const push = (kind, detail) => issues.push({ kind, detail: String(detail).slice(0, 200) });
  const tag = (el) => {
    const cls = (typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls.length ? '.' + cls.join('.') : '');
  };
  const box = (r) => Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height);
  const px = (v) => parseFloat(v) || 0;

  // ---- skip inert / hidden subtrees: background under a modal owns no pixels
  const isInert = (node) => {
    let n = node;
    while (n && n !== document.body) {
      if (n.hasAttribute('inert') || n.hasAttribute('hidden')) return true;
      if (n.dataset && n.dataset.locked === 'true') return true;
      n = n.parentElement;
    }
    return false;
  };

  const info = new Map();
  const all = Array.from(document.querySelectorAll('body *'));
  for (const el of all) {
    info.set(el, { cs: getComputedStyle(el), rect: el.getBoundingClientRect() });
  }

  const visible = (el) => {
    const rec = info.get(el);
    if (!rec) return false;
    const { cs, rect } = rec;
    return rect.width > 0.5 && rect.height > 0.5 &&
      cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;
  };

  const parseColor = (css) => {
    const m = /rgba?\(([^)]+)\)/.exec(css || '');
    if (!m) return [0, 0, 0, 0];
    const parts = m[1].split(',').map((p) => parseFloat(p));
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0, parts.length > 3 ? parts[3] : 1];
  };
  const over = (fg, bg) => {
    const a = fg[3];
    return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
  };
  const lum = (c) => {
    const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const ratio = (a, b) => {
    const la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  const backdrop = (el) => {
    let base = [6, 10, 16, 1];
    const chain = [];
    let n = el;
    while (n) {
      const rec = info.get(n);
      const bg = parseColor(rec ? rec.cs.backgroundColor : '');
      chain.push(bg);
      n = n.parentElement;
    }
    for (let i = chain.length - 1; i >= 0; i -= 1) base = over(chain[i], base);
    return base;
  };

  let textCount = 0;
  let microCount = 0;
  let minFont = 999;
  const textOf = (el) => {
    let out = '';
    for (const n of el.childNodes) if (n.nodeType === 3) out += n.textContent;
    return out.trim();
  };
  const isMicro = (el) => !!el.closest('.sf-micro');

  /** Innermost ancestor that clips on one axis: only that one decides. */
  const clipper = (el, axis) => {
    let n = el.parentElement;
    while (n && n !== document.documentElement) {
      const rec = info.get(n);
      if (!rec) break;
      const prop = axis === 'x' ? rec.cs.overflowX : rec.cs.overflowY;
      if (prop !== 'visible') return n;
      n = n.parentElement;
    }
    return null;
  };
  const clipBox = (el) => {
    const rec = info.get(el);
    const r = rec.rect;
    const bl = px(rec.cs.borderLeftWidth), bt = px(rec.cs.borderTopWidth);
    return {
      left: r.left + bl, top: r.top + bt,
      right: r.left + bl + el.clientWidth, bottom: r.top + bt + el.clientHeight,
      scrollY: rec.cs.overflowY === 'auto' || rec.cs.overflowY === 'scroll',
    };
  };

  // ---- pass 1: per-element geometry, font, clipping, hit area
  for (const el of all) {
    if (el.classList.contains('sf-safe-probe')) continue;
    if (isInert(el)) continue;
    if (!visible(el)) continue;
    const { cs, rect } = info.get(el);
    const text = textOf(el);
    const tol = T.tolerance_px;

    const clipX = clipper(el, 'x');
    const clipY = clipper(el, 'y');
    if (clipX) {
      const b = clipBox(clipX);
      if (rect.left < b.left - tol || rect.right > b.right + tol) {
        push('clip-h', tag(el) + ' ' + box(rect) + ' > ' + box({ left: b.left, top: b.top, width: b.right - b.left, height: 1 }));
      }
    }
    if (clipY) {
      const b = clipBox(clipY);
      if (!b.scrollY && (rect.top < b.top - tol || rect.bottom > b.bottom + tol)) {
        push('clip-v', tag(el) + ' ' + box(rect) + ' > ' + box({ left: b.left, top: b.top, width: 1, height: b.bottom - b.top }));
      }
    }
    if (!clipX && (rect.left < -tol || rect.right > vw + tol)) push('oob', tag(el) + ' x ' + box(rect) + ' vs ' + vw);
    if (!clipY && (rect.top < -tol || rect.bottom > vh + tol)) push('oob', tag(el) + ' y ' + box(rect) + ' vs ' + vh);
    if (text) {
      if (cs.overflowX === 'hidden' && el.scrollWidth > el.clientWidth + 1) {
        push('text-clip', tag(el) + ' w ' + el.scrollWidth + '>' + el.clientWidth);
      }
      if (cs.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 1) {
        push('text-clip', tag(el) + ' h ' + el.scrollHeight + '>' + el.clientHeight);
      }
      const size = px(cs.fontSize);
      const micro = isMicro(el);
      textCount += 1;
      if (micro) microCount += 1;
      minFont = Math.min(minFont, size);
      const min = micro ? T.micro_text_px : T.body_text_px;
      if (size < min - 0.01) push('font-small', tag(el) + ' ' + size.toFixed(1) + 'px < ' + min);
      const fg = over(parseColor(cs.color), backdrop(el));
      const bg = backdrop(el);
      const large = size >= 24 || (size >= 18.66 && (parseInt(cs.fontWeight, 10) || 400) >= 700);
      const need = large ? T.contrast_large : T.contrast_body;
      const got = ratio(fg, bg);
      if (got < need - 0.01) push('contrast', tag(el) + ' ' + got.toFixed(2) + ':1 < ' + need);
    }
  }

  // ---- pass 2: interactive hit areas + overlap between visible targets
  const targets = [];
  for (const el of document.querySelectorAll(INTERACTIVE_JS)) {
    if (isInert(el) || !visible(el)) continue;
    const { rect } = info.get(el);
    const side = Math.min(rect.width, rect.height);
    if (side < T.hit_px - 0.6) {
      push('hit-small', tag(el) + ' ' + Math.round(rect.width) + 'x' + Math.round(rect.height) + ' min<' + T.hit_px);
    }
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const stack = document.elementsFromPoint(cx, cy);
    const top = stack.find((n) => n !== document.documentElement && n !== document.body);
    const occluded = top ? !(el === top || el.contains(top)) : false;
    if (occluded) continue;
    let vrect = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    for (const node of [clipper(el, 'x'), clipper(el, 'y')]) {
      if (!node) continue;
      const b = clipBox(node);
      vrect = {
        left: Math.max(vrect.left, b.left), top: Math.max(vrect.top, b.top),
        right: Math.min(vrect.right, b.right), bottom: Math.min(vrect.bottom, b.bottom),
      };
    }
    vrect = {
      left: Math.max(vrect.left, 0), top: Math.max(vrect.top, 0),
      right: Math.min(vrect.right, vw), bottom: Math.min(vrect.bottom, vh),
    };
    if (vrect.right - vrect.left <= 1 || vrect.bottom - vrect.top <= 1) continue;
    targets.push({ el, rect: vrect });
  }
  for (let i = 0; i < targets.length; i += 1) {
    for (let j = i + 1; j < targets.length; j += 1) {
      const a = targets[i].rect, b = targets[j].rect;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 1 && h > 1) {
        push('overlap', tag(targets[i].el) + ' <> ' + tag(targets[j].el) + ' ' + Math.round(w) + 'x' + Math.round(h));
      }
    }
  }

  // ---- pass 3: scrolling discipline
  const scrollers = [];
  for (const el of document.querySelectorAll('body *')) {
    if (isInert(el) || !visible(el)) continue;
    const { cs } = info.get(el);
    const scrollable = (cs.overflowY === 'auto' || cs.overflowY === 'scroll');
    if (!scrollable) continue;
    if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) {
      scrollers.push(el);
      if (el.scrollWidth > el.clientWidth + 1) {
        push('clip-h', tag(el) + ' scrollWidth ' + el.scrollWidth + '>' + el.clientWidth);
      }
    }
  }
  if (scrollers.length > T.max_scrollers) {
    push('too-many-scrollers', scrollers.map(tag).join(' | ') + ' = ' + scrollers.length);
  }
  for (const outer of scrollers) {
    for (const inner of scrollers) {
      if (outer !== inner && outer.contains(inner)) push('nested-scroll', tag(inner) + ' inside ' + tag(outer));
    }
  }

  if (textCount > 0 && microCount > textCount * T.micro_budget) {
    push('micro-abuse', microCount + ' of ' + textCount + ' text nodes marked micro');
  }

  const doc = document.documentElement;
  if (doc.scrollWidth > vw + 1) push('doc-overflow', doc.scrollWidth + ' > ' + vw);

  return {
    viewport: { w: vw, h: vh },
    elements: all.length,
    targets: targets.length,
    textCount,
    microCount,
    minFont: minFont === 999 ? 0 : minFont,
    scrollers: scrollers.map(tag),
    issues,
  };
}"""

def metrics_js(thresholds: dict | None = None) -> str:
    """Render the collector with thresholds + selector inlined."""
    values = thresholds or THRESHOLDS
    return (
        METRICS_JS
        .replace("THRESHOLDS_JSON", repr(values).replace("'", '"'))
        .replace("INTERACTIVE_JS", repr(INTERACTIVE))
    )