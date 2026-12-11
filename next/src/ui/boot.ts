// next/src/ui/boot.ts — the minimal runnable page: tokens + shell + five panels.
// Boot order matters: the HUD takes its initial values once, then listens.
import { el } from './dom.js';
import { createHoloCard } from './holo-card.js';
import { PanelStack } from './panels.js';
import { createShell } from './shell.js';
import { createBus, initialState, type HudKey } from './store.js';
import { getLang, setLang, t } from './strings.js';
import { createPanelSpecs } from './views.js';

const TABS = [
  { id: 'planetarium', label: 'tab.planetarium', icon: '◎' },
  { id: 'hangar', label: 'tab.hangar', icon: '⬡' },
  { id: 'codex', label: 'tab.codex', icon: '▤' },
  { id: 'studio', label: 'tab.studio', icon: '◉' },
  { id: 'settings', label: 'tab.settings', icon: '⚙' },
];

const HUD_KEYS: HudKey[] = ['fuel', 'hull', 'ping', 'sector'];

export interface UiHandle {
  open(id: string): boolean;
  close(): void;
  closeAll(): void;
  isOpen(): boolean;
  topId(): string | null;
  ids(): string[];
  lang(): string;
  dispose(): void;
}

export function mount(): UiHandle {
  const query = new URLSearchParams(location.search);
  if (query.get('lang') === 'long') setLang('long');

  const bus = createBus();

  const shell = createShell({
    tabs: TABS.map((tab) => ({ id: tab.id, label: t(tab.label), icon: tab.icon })),
    onSelect: (id, opener) => {
      if (stack.has(id)) stack.open(id, opener);
    },
  });

  // HUD is event-driven: paint once on connect, then react — never poll.
  const state = { ...initialState };
  const paint = (): void => {
    for (const key of HUD_KEYS) shell.setHud(key, `${t(`hud.${key}`)} ${state[key]}`);
  };
  paint();
  bus.on('hud:update', (detail) => {
    const [key, value] = String(detail).split('=');
    if (HUD_KEYS.includes(key as HudKey)) {
      state[key as HudKey] = value;
      paint();
    }
  });

  const stack = new PanelStack({
    app: shell.root,
    bus,
    onLock: (locked) => shell.setLocked(locked),
  });
  for (const spec of createPanelSpecs()) stack.register(spec);

  const hero = el('section', { class: 'sf-hero' },
    el('span', { class: 'sf-micro', text: t('hero.eyebrow') }),
    el('h2', { class: 'sf-hero-title', text: t('hero.title') }),
    el('p', { class: 'sf-body sf-measure', text: t('hero.lede') }),
    el('div', { class: 'sf-hero__actions' },
      (() => {
        const primary = el('button', { class: 'sf-btn sf-btn--primary', type: 'button', text: t('hero.primary') });
        primary.addEventListener('click', () => stack.open('planetarium', primary));
        return primary;
      })(),
      (() => {
        const secondary = el('button', { class: 'sf-btn', type: 'button', text: t('hero.secondary') });
        secondary.addEventListener('click', () => stack.open('settings', secondary));
        return secondary;
      })(),
    ),
  );

  const cards = el('div', { class: 'sf-grid' },
    createHoloCard({
      eyebrow: t('hero.eyebrow'),
      title: t('card.planetarium.title'),
      body: t('card.planetarium.body'),
      meta: [t('card.planetarium.meta'), '21:40', '92%'],
      art: true,
      onActivate: () => stack.open('planetarium'),
    }),
    createHoloCard({
      eyebrow: 'HANGAR · 03',
      title: t('card.hangar.title'),
      body: t('card.hangar.body'),
      meta: [t('card.hangar.meta'), '3.1 g'],
      onActivate: () => stack.open('hangar'),
    }),
    createHoloCard({
      eyebrow: 'ARCHIVE · 128',
      title: t('card.codex.title'),
      body: t('card.codex.body'),
      meta: [t('card.codex.meta'), 'Hα'],
      onActivate: () => stack.open('codex'),
    }),
  );

  const footerNote = el('p', { class: 'sf-note', text: t('note.footer') });
  shell.content.append(hero, cards, footerNote);

  // demo wire: anything the panels emit lands in the HUD, still event-driven
  bus.on('studio:capture', () => bus.emit('hud:update', 'ping=' + Math.round(10 + Math.random() * 30)));
  bus.on('ship:deploy', () => bus.emit('hud:update', 'fuel=76'));
  bus.on('settings:reset', () => bus.emit('hud:update', 'hull=100'));

  const handle: UiHandle = {
    open: (id) => stack.open(id),
    close: () => stack.closeTop(),
    closeAll: () => stack.closeAll(),
    isOpen: () => stack.isOpen(),
    topId: () => stack.topId(),
    ids: () => stack.ids(),
    lang: () => getLang(),
    dispose() {
      stack.dispose();
      shell.dispose();
    },
  };

  document.documentElement.dataset.boot = 'ready';
  return handle;
}

declare global {
  interface Window { __SF_UI__?: UiHandle }
}

function start(): void {
  window.__SF_UI__ = mount();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}