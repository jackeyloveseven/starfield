// next/src/ui/views.ts — content for the five panels. Pure build functions:
// they receive a container + PanelApi and never touch the shell directly.
import { el } from './dom.js';
import { t } from './strings.js';
import { CODEX, SHIPS, SKY_EVENTS } from './store.js';
import type { PanelSpec } from './types.js';

const spec = (rows: Array<[string, string]>): HTMLElement =>
  el('dl', { class: 'sf-spec' },
    ...rows.flatMap(([key, value]) => [
      el('dt', { class: 'sf-spec__k sf-micro', text: key }),
      el('dd', { class: 'sf-spec__v', text: value }),
    ]));

const meter = (value: number, label: string): HTMLElement =>
  el('div', { class: 'sf-meter' },
    el('div', { class: 'sf-meter__bar', role: 'img', 'aria-label': label },
      el('div', { class: 'sf-meter__fill', '--fill': `${value}%` })),
    el('span', { class: 'sf-note', text: `${label} ${value}%` }),
  );

function planetarium(): PanelSpec {
  return {
    id: 'planetarium',
    title: t('panel.planetarium.title'),
    subtitle: t('panel.planetarium.sub'),
    render(body) {
      body.append(el('div', { class: 'sf-grid' }, ...SKY_EVENTS.map((event) => el('article', { class: 'sf-tile' },
        el('div', { class: 'sf-tile__head' },
          el('h3', { class: 'sf-title', text: event.name }),
          el('span', { class: `sf-chip sf-chip--${event.tag}`, text: `${event.vis}%` }),
        ),
        spec([
          [t('planetarium.peak'), event.peak],
          [t('planetarium.duration'), event.span],
        ]),
        meter(event.vis, t('planetarium.visibility')),
      ))));
      body.append(el('p', { class: 'sf-note', text: t('note.footer') }));
    },
  };
}

function hangar(): PanelSpec {
  return {
    id: 'hangar',
    title: t('panel.hangar.title'),
    subtitle: t('panel.hangar.sub'),
    render(body, api) {
      body.append(el('div', { class: 'sf-grid' }, ...SHIPS.map((ship) => {
        const deploy = el('button', {
          class: 'sf-btn',
          type: 'button',
          text: t('hangar.deploy'),
          'aria-label': `${ship.name} ${t('hangar.deploy')}`,
        });
        if (!ship.ready) deploy.disabled = true;
        deploy.addEventListener('click', () => api.bus.emit('ship:deploy', ship.name));
        return el('article', { class: 'sf-tile' },
          el('div', { class: 'sf-tile__head' },
            el('h3', { class: 'sf-title', text: ship.name }),
            el('span', {
              class: `sf-chip ${ship.ready ? 'sf-chip--ok' : 'sf-chip--warn'}`,
              text: ship.ready ? t('status.ready') : t('status.cooling'),
            }),
          ),
          spec([
            [t('hangar.mass'), ship.mass],
            [t('hangar.thrust'), ship.thrust],
            [t('hangar.cabin'), ship.cabin],
          ]),
          deploy,
        );
      })));
    },
  };
}

function codex(): PanelSpec {
  return {
    id: 'codex',
    title: t('panel.codex.title'),
    subtitle: t('panel.codex.sub'),
    render(body) {
      body.append(el('div', { class: 'sf-rows' }, ...CODEX.map((item) => el('div', { class: 'sf-row' },
        el('span', { class: `sf-chip sf-chip--${item.tag}`, text: item.kind }),
        el('span', { class: 'sf-row__main' },
          el('span', { class: 'sf-body', text: item.name }),
          el('span', { class: 'sf-micro', text: item.signal }),
        ),
      ))));
      body.append(el('div', { class: 'sf-empty' },
        el('span', { class: 'sf-label', text: t('codex.category') }),
        el('span', { class: 'sf-note', text: `${CODEX.length} ${t('codex.count')}` }),
      ));
    },
  };
}

function studio(): PanelSpec {
  const modes = ['auto', 'manual', 'track'];
  return {
    id: 'studio',
    title: t('panel.studio.title'),
    subtitle: t('panel.studio.sub'),
    render(body, api) {
      const modeButtons = modes.map((mode, index) => {
        const button = el('button', {
          class: 'sf-btn',
          type: 'button',
          'aria-pressed': index === 0 ? 'true' : 'false',
          text: t(`studio.mode.${mode}`),
        });
        button.addEventListener('click', () => {
          for (const other of modeButtons) other.setAttribute('aria-pressed', 'false');
          button.setAttribute('aria-pressed', 'true');
          api.bus.emit('studio:mode', mode);
        });
        return button;
      });

      const slider = (key: 'exposure' | 'focus', value: number, readout: string): HTMLElement => {
        const out = el('span', { class: 'sf-micro sf-nowrap', text: readout });
        const input = el('input', {
          class: 'sf-slider',
          type: 'range',
          min: '0',
          max: '100',
          value: String(value),
          'aria-label': t(`studio.${key}`),
        });
        input.addEventListener('input', () => {
          out.textContent = `${input.value}%`;
          api.bus.emit(`studio:${key}`, input.value);
        });
        return el('div', { class: 'sf-tile' },
          el('div', { class: 'sf-tile__head' },
            el('label', { class: 'sf-label', for: input.id || undefined, text: t(`studio.${key}`) }),
            out,
          ),
          input,
        );
      };

      body.append(
        el('div', { class: 'sf-hero__actions' }, ...modeButtons),
        slider('exposure', 62, '1/125 s'),
        slider('focus', 38, '38%'),
      );
    },
    footer(api) {
      const capture = el('button', { class: 'sf-btn sf-btn--primary', type: 'button', text: t('studio.capture') });
      capture.addEventListener('click', () => api.bus.emit('studio:capture', '1'));
      return [capture];
    },
  };
}

function settings(): PanelSpec {
  const toggles = [
    { id: 'motion', label: t('settings.motion'), on: true, hint: t('settings.hint.motion') },
    { id: 'haptics', label: t('settings.haptics'), on: false, hint: t('settings.hint.haptics') },
    { id: 'grid', label: t('settings.grid'), on: true, hint: t('settings.hint.grid') },
  ];
  return {
    id: 'settings',
    title: t('panel.settings.title'),
    subtitle: t('panel.settings.sub'),
    render(body, api) {
      body.append(el('div', { class: 'sf-rows' }, ...toggles.map((toggle) => {
        const row = el('button', {
          class: 'sf-row',
          type: 'button',
          role: 'switch',
          'aria-checked': toggle.on ? 'true' : 'false',
          'data-setting': toggle.id,
        },
        el('span', { class: 'sf-row__main' },
          el('span', { class: 'sf-label', text: toggle.label }),
          el('span', { class: 'sf-note', text: toggle.hint }),
        ),
        el('span', { class: 'sf-switch', 'aria-hidden': 'true' }),
        );
        row.addEventListener('click', () => {
          const next = row.getAttribute('aria-checked') !== 'true';
          row.setAttribute('aria-checked', next ? 'true' : 'false');
          api.bus.emit('setting:change', `${toggle.id}=${next}`);
        });
        return row;
      })));
      body.append(spec([
        [t('settings.version'), 'M5 · tokens 1.0'],
        [t('hud.sector'), 'KV-07'],
      ]));
    },
    footer(api) {
      const reset = el('button', { class: 'sf-btn sf-btn--danger', type: 'button', text: t('settings.reset') });
      reset.addEventListener('click', () => api.confirm({
        title: t('settings.reset'),
        body: t('settings.reset.body'),
        confirmLabel: t('settings.reset.confirm'),
        cancelLabel: t('settings.reset.cancel'),
        danger: true,
        onConfirm: () => api.bus.emit('settings:reset', '1'),
      }));
      return [reset];
    },
  };
}

export function createPanelSpecs(): PanelSpec[] {
  return [planetarium(), hangar(), codex(), studio(), settings()];
}