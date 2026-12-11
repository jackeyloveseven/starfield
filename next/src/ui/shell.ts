// next/src/ui/shell.ts — app shell: safe-area inset, orientation switch,
// and exactly ONE scrolling region (.sf-main). Panels live outside this shell.
import { el, px } from './dom.js';
import { t } from './strings.js';

export type Orientation = 'portrait' | 'landscape';

export interface TabSpec { id: string; label: string; icon: string }

export interface SafeInsets { top: number; right: number; bottom: number; left: number }

export interface ShellOptions {
  tabs: TabSpec[];
  onSelect?: (id: string, opener: HTMLElement) => void;
}

export interface Shell {
  readonly root: HTMLElement;
  readonly header: HTMLElement;
  readonly main: HTMLElement;
  readonly content: HTMLElement;
  readonly tabs: HTMLElement;
  readonly hud: HTMLElement;
  setActive(id: string): void;
  setHud(key: string, value: string | number): void;
  setLocked(locked: boolean): void;
  orientation(): Orientation;
  insets(): SafeInsets;
  dispose(): void;
}

const INSET_KEYS: Array<[string, keyof SafeInsets, string]> = [
  ['safeT', 'top', '--safe-top'],
  ['safeR', 'right', '--safe-right'],
  ['safeB', 'bottom', '--safe-bottom'],
  ['safeL', 'left', '--safe-left'],
];

/** env() safe-area insets, read back through a probe, plus a device-frame
 *  override (?safeT=&safeR=&safeB=&safeL=) so the maths can be tested. */
function readInsets(): SafeInsets {
  const probe = el('div', { class: 'sf-safe-probe', 'aria-hidden': 'true' });
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const insets: SafeInsets = {
    top: parseFloat(style.paddingTop) || 0,
    right: parseFloat(style.paddingRight) || 0,
    bottom: parseFloat(style.paddingBottom) || 0,
    left: parseFloat(style.paddingLeft) || 0,
  };
  probe.remove();
  const query = new URLSearchParams(location.search);
  for (const [param, key] of INSET_KEYS) {
    const raw = Number.parseFloat(query.get(param) ?? '');
    if (Number.isFinite(raw) && raw >= 0) insets[key] = raw;
  }
  return insets;
}

export function createShell(options: ShellOptions): Shell {
  const root = el('div', { class: 'sf-app', 'data-shell': 'starfield' });

  const brand = el('div', { class: 'sf-brand' },
    el('span', { class: 'sf-micro sf-brand__mark', text: t('shell.tagline') }),
    el('h1', { class: 'sf-brand__name' }, t('shell.name')),
  );

  const hud = el('div', { class: 'sf-hud', role: 'status', 'aria-live': 'polite' });

  const header = el('header', { class: 'sf-top' }, brand, hud);

  const content = el('div', { class: 'sf-main__inner' });
  const main = el('main', { class: 'sf-main', id: 'sf-main', 'data-scroller': 'main', tabindex: '0' }, content);

  const tabs = el('nav', { class: 'sf-tabs', role: 'tablist', 'aria-label': t('shell.name') });
  const tabEls = new Map<string, HTMLButtonElement>();

  const setActive = (id: string): void => {
    for (const [tabId, node] of tabEls) {
      const active = tabId === id;
      node.setAttribute('aria-selected', active ? 'true' : 'false');
      node.tabIndex = active ? 0 : -1;
    }
  };

  for (const spec of options.tabs) {
    const node = el('button', {
      class: 'sf-tab',
      type: 'button',
      role: 'tab',
      'aria-selected': 'false',
      'aria-label': spec.label,
      'aria-controls': `sf-panel-${spec.id}`,
      'data-tab': spec.id,
    },
    el('span', { class: 'sf-tab__icon', 'aria-hidden': 'true', text: spec.icon }),
    el('span', { class: 'sf-tab__label sf-micro', text: spec.label }));

    node.addEventListener('click', () => {
      setActive(spec.id);
      options.onSelect?.(spec.id, node);
    });
    tabEls.set(spec.id, node);
    tabs.append(node);
  }

  // roving tabindex: arrows move AND activate (tab pattern), Home/End jump.
  tabs.addEventListener('keydown', (event: KeyboardEvent) => {
    const keys = ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const order = [...tabEls.keys()];
    const current = order.indexOf(document.activeElement?.getAttribute('data-tab') ?? '');
    if (current < 0) return;
    event.preventDefault();
    let next = current;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = order.length - 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % order.length;
    else next = (current - 1 + order.length) % order.length;
    const id = order[next];
    const node = tabEls.get(id);
    if (!node) return;
    node.focus({ preventScroll: true });
    setActive(id);
    options.onSelect?.(id, node);
  });

  root.append(header, main, tabs);
  document.body.append(root);

  const hudNodes = new Map<string, HTMLElement>();
  const setHud = (key: string, value: string | number): void => {
    let node = hudNodes.get(key);
    if (!node) {
      node = el('span', { class: 'sf-chip', 'data-hud': key });
      hud.append(node);
      hudNodes.set(key, node);
    }
    node.textContent = String(value);
    node.setAttribute('data-value', String(value));
  };

  let current: Orientation = innerHeight >= innerWidth ? 'portrait' : 'landscape';

  const applyViewport = (): void => {
    current = innerHeight >= innerWidth ? 'portrait' : 'landscape';
    root.dataset.orientation = current;
    root.dataset.compact = innerWidth < 600 ? 'true' : 'false';
    root.dataset.insets = [
      Math.round(insets.top), Math.round(insets.right),
      Math.round(insets.bottom), Math.round(insets.left),
    ].join(',');
  };

  const html = document.documentElement;
  const insets = readInsets();
  for (const [param, key, token] of INSET_KEYS) {
    html.style.setProperty(token, px(insets[key]));
    void param;
  }
  applyViewport();

  const onResize = (): void => {
    const next = readInsets();
    insets.top = next.top;
    insets.right = next.right;
    insets.bottom = next.bottom;
    insets.left = next.left;
    for (const [, key, token] of INSET_KEYS) html.style.setProperty(token, px(insets[key]));
    applyViewport();
  };

  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('orientationchange', onResize, { passive: true });
  window.visualViewport?.addEventListener('resize', onResize, { passive: true });

  const setLocked = (locked: boolean): void => {
    main.dataset.locked = locked ? 'true' : 'false';
    root.inert = locked;
  };

  setActive(options.tabs[0]?.id ?? '');

  return {
    root, header, main, content, tabs, hud,
    setActive, setHud, setLocked,
    orientation: () => current,
    insets: () => ({ ...insets }),
    dispose() {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      root.remove();
    },
  };
}