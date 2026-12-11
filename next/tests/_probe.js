/* In-page geometry audit for next/tests/layout.spec.py (M6).

Injected as a plain function source and evaluated with a config object. It reports
what a user would see: horizontal document overflow, chrome that leaves the
viewport, interactive elements painted over by something else, tap targets that
are too small for a thumb, and text clipped inside its own box.

Contract: window.__sfAudit(cfg) -> { violations: [...], stats: {...} }
Every violation has { code, severity, selector, detail }. The Python runner turns
severity "error" into FAIL and "warn" into a WARN row.
*/
(function () {
  'use strict';

  var DEFAULT_INTERACTIVE = [
    'button', 'a[href]', 'input', 'select', 'textarea', 'summary',
    '[role="button"]', '[role="tab"]', '[role="switch"]', '[role="slider"]',
    '[data-sf-tappable]', '[tabindex]:not([tabindex="-1"])'
  ];

  function isVisible(el) {
    var rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    var cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    if (parseFloat(cs.opacity || '1') <= 0.01) return false;
    return true;
  }

  function describe(el) {
    if (!el || !el.tagName) return 'none';
    var tag = el.tagName.toLowerCase();
    if (el.id) return tag + '#' + el.id;
    var cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/) : [];
    var named = cls.slice(0, 2).join('.');
    var label = el.getAttribute && (el.getAttribute('data-testid') || el.getAttribute('aria-label'));
    return tag + (named ? '.' + named : '') + (label ? '[' + label + ']' : '');
  }

  function rectInfo(rect) {
    return {
      x: Math.round(rect.left), y: Math.round(rect.top),
      w: Math.round(rect.width), h: Math.round(rect.height),
      right: Math.round(rect.right), bottom: Math.round(rect.bottom)
    };
  }

  function intersecting(rect, vw, vh) {
    var left = Math.max(rect.left, 0);
    var top = Math.max(rect.top, 0);
    var right = Math.min(rect.right, vw);
    var bottom = Math.min(rect.bottom, vh);
    return { left: left, top: top, right: right, bottom: bottom,
             w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
  }

  function hasScrollableAncestor(el) {
    var node = el.parentElement;
    while (node && node !== document.body) {
      var cs = window.getComputedStyle(node);
      if (/(auto|scroll)/.test(cs.overflowY) || /(auto|scroll)/.test(cs.overflowX)) return true;
      node = node.parentElement;
    }
    return false;
  }

  function collect(selectors, root) {
    var found = [];
    (selectors || []).forEach(function (selector) {
      var nodes;
      try { nodes = root.querySelectorAll(selector); } catch (err) { return; }
      Array.prototype.forEach.call(nodes, function (node) {
        if (found.indexOf(node) < 0) found.push(node);
      });
    });
    return found;
  }

  function audit(cfg) {
    cfg = cfg || {};
    var tol = typeof cfg.tolerance === 'number' ? cfg.tolerance : 1;
    var minTap = typeof cfg.minTap === 'number' ? cfg.minTap : 0;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var violations = [];
    var stats = { viewport: { w: vw, h: vh }, surfaces: 0, interactive: 0, hitTests: 0, docScrollWidth: 0, docScrollHeight: 0 };

    stats.docScrollWidth = document.documentElement.scrollWidth;
    stats.docScrollHeight = document.documentElement.scrollHeight;
    if (stats.docScrollWidth - vw > tol) {
      violations.push({
        code: 'hscroll', severity: 'error', selector: 'html',
        detail: 'document scrollWidth ' + stats.docScrollWidth + ' > viewport ' + vw
      });
    }

    collect(cfg.surfaces, document).forEach(function (el) {
      if (!isVisible(el)) return;
      stats.surfaces += 1;
      var rect = el.getBoundingClientRect();
      var outside = rect.left < -tol || rect.top < -tol || rect.right > vw + tol || rect.bottom > vh + tol;
      if (outside) {
        violations.push({
          code: 'surface-outside', severity: 'error', selector: describe(el),
          detail: JSON.stringify(rectInfo(rect)) + ' viewport ' + vw + 'x' + vh
        });
      }
      if (el.scrollWidth - el.clientWidth > 2 && el.clientWidth > 0) {
        violations.push({
          code: 'surface-content-overflow', severity: 'error', selector: describe(el),
          detail: 'scrollWidth ' + el.scrollWidth + ' > clientWidth ' + el.clientWidth
        });
      }
    });

    var interactive = collect(cfg.interactive && cfg.interactive.length ? cfg.interactive : DEFAULT_INTERACTIVE, document)
      .filter(function (el) { return isVisible(el) && el.getAttribute('aria-hidden') !== 'true'; });
    stats.interactive = interactive.length;

    interactive.forEach(function (el) {
      var rect = el.getBoundingClientRect();
      var inter = intersecting(rect, vw, vh);
      var scrollable = hasScrollableAncestor(el);
      var fullyOutside = inter.w < 4 || inter.h < 4;
      if (fullyOutside) {
        // Content that lives in a scroll region is expected off-screen; a control in a
        // fixed chrome layer that is entirely outside the viewport is a bug.
        if (!scrollable) {
          violations.push({
            code: 'interactive-outside', severity: 'error', selector: describe(el),
            detail: JSON.stringify(rectInfo(rect)) + ' viewport ' + vw + 'x' + vh
          });
        }
        return;
      }
      // Hit test the centre of the visible portion, not the centre of the box: a control
      // scrolled halfway under a fixed bar must still be found.
      stats.hitTests += 1;
      var cx = Math.round((inter.left + inter.right) / 2);
      var cy = Math.round((inter.top + inter.bottom) / 2);
      var hit = document.elementFromPoint(Math.min(vw - 1, cx), Math.min(vh - 1, cy));
      if (!hit || !(hit === el || el.contains(hit))) {
        violations.push({
          code: 'occluded', severity: 'error', selector: describe(el),
          detail: 'visible centre ' + cx + ',' + cy + ' hit by ' + describe(hit)
        });
      }
      var coverage = (inter.w * inter.h) / Math.max(1, rect.width * rect.height);
      if (coverage < 0.6 && !scrollable) {
        violations.push({
          code: 'interactive-clipped', severity: 'warn', selector: describe(el),
          detail: Math.round(coverage * 100) + '% of the control is inside the viewport'
        });
      }
      if (minTap && (rect.width < minTap || rect.height < minTap)) {
        violations.push({
          code: 'tap-target', severity: 'warn', selector: describe(el),
          detail: Math.round(rect.width) + 'x' + Math.round(rect.height) + ' < ' + minTap
        });
      }
    });

    collect(cfg.textSurfaces, document).forEach(function (el) {
      if (!isVisible(el)) return;
      var cs = window.getComputedStyle(el);
      var clipped = (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth - el.clientWidth > 2;
      if (clipped && (el.textContent || '').trim()) {
        violations.push({
          code: 'clipped-text', severity: 'warn', selector: describe(el),
          detail: 'text scrollWidth ' + el.scrollWidth + ' > clientWidth ' + el.clientWidth
        });
      }
    });

    return { violations: violations, stats: stats };
  }

  window.__sfAudit = audit;
  window.__sfAuditReady = true;
})();
