// next/src/ui/dom.ts — tiny DOM + timing helpers. No framework, no polyfill.

export type Primitive = string | number | boolean;
export type Attrs = Record<string, Primitive | null | undefined>;

/** Build an element. `class`/`text` are shortcuts, `--token` keys go to style. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs | null = null,
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, raw] of Object.entries(attrs)) {
      if (raw === null || raw === undefined || raw === false) continue;
      if (key === 'class') { node.className = String(raw); continue; }
      if (key === 'text') { node.textContent = String(raw); continue; }
      if (key.startsWith('--')) { node.style.setProperty(key, String(raw)); continue; }
      if (raw === true) { node.setAttribute(key, ''); continue; }
      node.setAttribute(key, String(raw));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const px = (value: number): string => `${Math.round(value * 100) / 100}px`;

/** One frame per burst, trailing values win — used for pointermove and resize. */
export function rafCoalesce(fn: (...args: unknown[]) => void): (...args: unknown[]) => void {
  let frame = 0;
  let last: unknown[] = [];
  return (...args: unknown[]): void => {
    last = args;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      fn(...last);
    });
  };
}

export function isVisible(node: Element): boolean {
  const rect = node.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = getComputedStyle(node);
  return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusables(scope: ParentNode): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible);
}

/** Focus the first control of a newly shown surface (skill: focus on open). */
export function focusFirst(scope: ParentNode, fallback?: HTMLElement | null): void {
  const target = focusables(scope)[0] ?? fallback ?? null;
  if (target) target.focus({ preventScroll: true });
}

export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const coarsePointer = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(hover: none), (pointer: coarse)').matches;
