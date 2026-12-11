// next/src/ui/panels.ts — one panel base for all five surfaces, plus a real
// layer stack: focus on open, focus trapped, Esc pops one layer at a time,
// focus restored to the opener, background inert and scroll-locked.
import { el, focusFirst, focusables } from './dom.js';
import { t } from './strings.js';
import type { Bus } from './store.js';
import type { ConfirmOptions, PanelApi, PanelSpec } from './types.js';

interface LayerEntry {
  id: string;
  layer: HTMLElement;
  container: HTMLElement;
  opener: HTMLElement | null;
  closable: boolean;
  /** dialogs carry their confirm callback */
  onConfirm?: () => void;
}

interface PanelEntry extends LayerEntry {
  body: HTMLElement;
  stack: HTMLElement;
  closeButton: HTMLButtonElement;
  rendered: boolean;
}

export interface PanelStackOptions {
  app: HTMLElement;
  bus: Bus;
  onLock(locked: boolean): void;
}

const CLOSE_MS = 360;

export class PanelStack {
  private readonly layerRoot: HTMLElement;
  private readonly specs = new Map<string, PanelSpec>();
  private readonly panels = new Map<string, PanelEntry>();
  private readonly layers: LayerEntry[] = [];
  private readonly app: HTMLElement;
  private readonly bus: Bus;
  private readonly onLock: (locked: boolean) => void;

  constructor(options: PanelStackOptions) {
    this.app = options.app;
    this.bus = options.bus;
    this.onLock = options.onLock;
    this.layerRoot = el('div', { class: 'sf-layers', 'data-layers': 'root' });
    document.body.append(this.layerRoot);
    document.addEventListener('keydown', this.handleKey, true);
  }

  register(spec: PanelSpec): this {
    this.specs.set(spec.id, spec);
    return this;
  }

  has(id: string): boolean {
    return this.specs.has(id);
  }

  ids(): string[] {
    return [...this.specs.keys()];
  }

  isOpen(): boolean {
    return this.layers.length > 0;
  }

  topId(): string | null {
    return this.layers.length ? this.layers[this.layers.length - 1].id : null;
  }

  /** Escape closes the topmost layer only — dialog first, then the panel. */
  private handleKey = (event: KeyboardEvent): void => {
    const top = this.layers[this.layers.length - 1];
    if (!top) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.closeTop();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables(top.container);
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const current = document.activeElement as HTMLElement | null;
    const index = current ? items.indexOf(current) : -1;
    if (event.shiftKey) {
      if (index <= 0) {
        event.preventDefault();
        items[items.length - 1].focus({ preventScroll: true });
      }
    } else if (index === -1 || index === items.length - 1) {
      event.preventDefault();
      items[0].focus({ preventScroll: true });
    }
  };

  private api(close: () => void): PanelApi {
    return {
      close,
      confirm: (options: ConfirmOptions) => this.confirm(options),
      bus: this.bus,
    };
  }

  private ensurePanel(spec: PanelSpec): PanelEntry {
    const cached = this.panels.get(spec.id);
    if (cached) return cached;

    const headingId = `sf-panel-${spec.id}-title`;
    const closeButton = el('button', {
      class: 'sf-iconbtn',
      type: 'button',
      'aria-label': t('panel.close'),
      'data-close': spec.id,
    }, '✕');

    const head = el('div', { class: 'sf-panel__head' },
      el('div', { class: 'sf-panel__heading' },
        el('h2', { class: 'sf-title', id: headingId, text: spec.title }),
        el('p', { class: 'sf-micro', text: spec.subtitle }),
      ),
      closeButton,
    );

    const stack = el('div', { class: 'sf-panel__stack', 'data-panel-stack': spec.id });
    const body = el('div', {
      class: 'sf-panel__body',
      id: `sf-panel-${spec.id}`,
      'data-scroller': `panel-${spec.id}`,
      tabindex: '0',
    }, stack);

    const panel = el('section', {
      class: 'sf-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': headingId,
      'data-panel': spec.id,
    }, el('div', { class: 'sf-panel__grip', 'aria-hidden': 'true' }), head, body);

    const layer = el('div', {
      class: 'sf-layer',
      'data-state': 'idle',
      hidden: true,
      'data-layer': spec.id,
    }, panel);

    const entry: PanelEntry = {
      id: spec.id,
      layer,
      container: panel,
      body,
      stack,
      closeButton,
      opener: null,
      closable: true,
      rendered: false,
    };

    closeButton.addEventListener('click', () => {
      if (this.topId() === spec.id) this.closeTop();
    });
    layer.addEventListener('click', (event: MouseEvent) => {
      if (event.target === layer && this.topId() === spec.id) this.closeTop();
    });
    this.layerRoot.append(layer);
    this.panels.set(spec.id, entry);
    return entry;
  }

  open(id: string, opener?: HTMLElement | null): boolean {
    const spec = this.specs.get(id);
    if (!spec) return false;
    const entry = this.ensurePanel(spec);

    if (!entry.rendered) {
      const api = this.api(() => this.closeTop());
      spec.render(entry.stack, api);
      if (spec.footer) {
        const actions = spec.footer(api);
        if (actions.length) {
          const close = el('button', { class: 'sf-btn sf-btn--ghost', type: 'button', text: t('panel.close') });
          close.addEventListener('click', () => this.closeTop());
          entry.container.append(el('div', { class: 'sf-panel__foot' }, ...actions, close));
        }
      }
      entry.rendered = true;
    }

    if (this.layers.some((layer) => layer.id === id)) return true;
    entry.opener = opener ?? (document.activeElement as HTMLElement | null);
    entry.layer.hidden = false;
    void entry.layer.getBoundingClientRect();
    entry.layer.dataset.state = 'open';
    entry.container.dataset.state = 'open';
    this.layers.push(entry);
    this.syncLock();
    focusFirst(entry.body, entry.closeButton);
    return true;
  }

  confirm(options: ConfirmOptions): void {
    const confirmButton = el('button', {
      class: options.danger ? 'sf-btn sf-btn--danger' : 'sf-btn sf-btn--primary',
      type: 'button',
      text: options.confirmLabel,
    });
    const cancelButton = el('button', { class: 'sf-btn sf-btn--ghost', type: 'button', text: options.cancelLabel });

    const dialog = el('div', { class: 'sf-dialog', role: 'alertdialog', 'aria-modal': 'true' },
      el('h3', { class: 'sf-title', text: options.title }),
      el('p', { class: 'sf-body', text: options.body }),
      el('div', { class: 'sf-dialog__actions' }, cancelButton, confirmButton),
    );
    const layer = el('div', { class: 'sf-dialog-layer', 'data-state': 'open', 'data-layer': 'confirm' }, dialog);

    const entry: LayerEntry = {
      id: `confirm:${this.layers.length}`,
      layer,
      container: dialog,
      opener: document.activeElement as HTMLElement | null,
      closable: true,
      onConfirm: options.onConfirm,
    };

    const dismiss = (run: boolean): void => {
      const index = this.layers.indexOf(entry);
      if (index >= 0) this.layers.splice(index, 1);
      layer.dataset.state = 'closed';
      window.setTimeout(() => { layer.hidden = true; }, CLOSE_MS);
      this.syncLock();
      entry.opener?.focus({ preventScroll: true });
      if (run) entry.onConfirm?.();
    };

    confirmButton.addEventListener('click', () => dismiss(true));
    cancelButton.addEventListener('click', () => dismiss(false));
    layer.addEventListener('click', (event: MouseEvent) => {
      if (event.target === layer) dismiss(false);
    });

    this.layerRoot.append(layer);
    this.layers.push(entry);
    this.syncLock();
    focusFirst(dialog, cancelButton);
  }

  /** Pop exactly one layer; the panel below keeps (or regains) the focus. */
  closeTop(): void {
    const entry = this.layers.pop();
    if (!entry) return;
    if (!('body' in entry)) {
      entry.layer.dataset.state = 'closed';
      window.setTimeout(() => { entry.layer.hidden = true; }, CLOSE_MS);
    } else {
      entry.layer.dataset.state = 'closing';
      entry.container.dataset.state = 'closing';
      window.setTimeout(() => {
        if (entry.layer.dataset.state === 'closing') {
          entry.layer.hidden = true;
          entry.layer.dataset.state = 'idle';
        }
      }, CLOSE_MS);
    }
    this.syncLock();
    entry.opener?.focus({ preventScroll: true });
  }

  closeAll(): void {
    while (this.layers.length) {
      const entry = this.layers.pop();
      if (!entry) break;
      entry.layer.hidden = true;
      entry.layer.dataset.state = 'idle';
    }
    this.syncLock();
  }

  private syncLock(): void {
    const locked = this.layers.length > 0;
    this.app.inert = locked;
    this.onLock(locked);
  }

  dispose(): void {
    document.removeEventListener('keydown', this.handleKey, true);
    this.closeAll();
    this.layerRoot.remove();
  }
}
