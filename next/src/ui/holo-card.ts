// next/src/ui/holo-card.ts — holographic parallax card, CSS transforms only.
// No WebGL, no canvas: JS writes custom properties, the CSS does the rest.
import { el, clamp, rafCoalesce, reducedMotion, coarsePointer } from './dom.js';

export interface HoloOptions {
  eyebrow: string;
  title: string;
  body: string;
  meta: string[];
  art?: boolean;
  onActivate?: () => void;
}

const MAX_TILT_DEG = 7;

function attachParallax(card: HTMLElement): void {
  if (reducedMotion() || coarsePointer()) return;

  const move = rafCoalesce((rawX: unknown, rawY: unknown) => {
    const rect = card.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = clamp((Number(rawX) - rect.left) / rect.width, 0, 1);
    const ny = clamp((Number(rawY) - rect.top) / rect.height, 0, 1);
    card.style.setProperty('--holo-tilt-y', `${((nx - 0.5) * MAX_TILT_DEG * 2).toFixed(2)}deg`);
    card.style.setProperty('--holo-tilt-x', `${((0.5 - ny) * MAX_TILT_DEG * 2).toFixed(2)}deg`);
    card.style.setProperty('--holo-mx', `${(nx * 100).toFixed(1)}%`);
    card.style.setProperty('--holo-my', `${(ny * 100).toFixed(1)}%`);
    card.style.setProperty('--holo-glow', '1');
  });

  const reset = (): void => {
    card.dataset.active = 'false';
    card.style.setProperty('--holo-tilt-x', '0deg');
    card.style.setProperty('--holo-tilt-y', '0deg');
    card.style.setProperty('--holo-mx', '50%');
    card.style.setProperty('--holo-my', '50%');
    card.style.setProperty('--holo-glow', '0');
  };

  card.addEventListener('pointermove', (event: PointerEvent) => {
    card.dataset.active = 'true';
    move(event.clientX, event.clientY);
  }, { passive: true });

  card.addEventListener('pointerleave', reset, { passive: true });
  card.addEventListener('pointercancel', reset, { passive: true });
  card.addEventListener('blur', reset);
  reset();
}

export function createHoloCard(options: HoloOptions): HTMLButtonElement {
  const card = el('button', {
    class: 'sf-holo',
    type: 'button',
    'data-holo': 'card',
    'aria-label': `${options.title} — ${options.eyebrow}`,
  });

  const head = el('span', { class: 'sf-holo__head' },
    el('span', { class: 'sf-micro', text: options.eyebrow }),
    el('span', { class: 'sf-chip', text: options.meta[0] ?? '' }),
  );

  const body = el('span', { class: 'sf-holo__body' },
    el('span', { class: 'sf-holo__glow', 'aria-hidden': 'true' }),
    el('span', { class: 'sf-holo__grid', 'aria-hidden': 'true' }),
    el('span', { class: 'sf-holo__rim', 'aria-hidden': 'true' }),
    head,
    el('span', { class: 'sf-holo__title', text: options.title }),
    el('span', { class: 'sf-holo__body-text', text: options.body }),
  );

  if (options.art) {
    body.append(el('span', { class: 'sf-holo__art', 'aria-hidden': 'true' }));
  }

  if (options.meta.length > 1) {
    body.append(el('span', { class: 'sf-holo__meta' },
      ...options.meta.slice(1).map((tag) => el('span', { class: 'sf-chip', text: tag })),
    ));
  }

  card.append(body);
  card.addEventListener('click', () => options.onActivate?.());
  attachParallax(card);
  return card;
}