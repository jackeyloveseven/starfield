// next/src/ui/store.ts — event-driven state. The HUD subscribes; nothing polls.
import type { Primitive } from './dom.js';

export type HudKey = 'fuel' | 'hull' | 'ping' | 'sector';
export type HudState = Record<HudKey, number | string>;

export interface Bus {
  on(type: string, handler: (detail: Primitive) => void): () => void;
  emit(type: string, detail: Primitive): void;
}

export function createBus(): Bus {
  const target = new EventTarget();
  return {
    on(type, handler) {
      const wrapped = (event: Event): void => handler((event as CustomEvent<Primitive>).detail);
      target.addEventListener(type, wrapped);
      return () => target.removeEventListener(type, wrapped);
    },
    emit(type, detail) {
      target.dispatchEvent(new CustomEvent(type, { detail }));
    },
  };
}

export const initialState: HudState = { fuel: 82, hull: 97, ping: 14, sector: 'KV-07' };

/** Sky events shown in the planetarium panel. */
export const SKY_EVENTS = [
  { name: '英仙座流星雨', peak: '21:40', span: '4 小时', vis: 92, tag: 'ok' as const },
  { name: '木卫三掩食', peak: '23:12', span: '26 分钟', vis: 68, tag: 'warn' as const },
  { name: '银河核心过中天', peak: '02:05', span: '3 小时', vis: 84, tag: 'ok' as const },
];

export const SHIPS = [
  { name: '曙光号', mass: '42 t', thrust: '3.1 g', cabin: '单人', ready: true },
  { name: '灰岩号', mass: '118 t', thrust: '1.4 g', cabin: '四人', ready: true },
  { name: '渡鸦号', mass: '77 t', thrust: '2.2 g', cabin: '双人', ready: false },
];

export const CODEX = [
  { name: 'NGC 6826', kind: '行星状星云', signal: 'Hα 强', tag: 'ok' as const },
  { name: 'Kepler-186f', kind: '系外行星', signal: '凌日 4.2%', tag: 'accent' as const },
  { name: 'M33 第九区', kind: '旋臂切片', signal: '21cm 弱', tag: 'warn' as const },
  { name: 'Cygnus X-1', kind: '黑洞候选', signal: 'X 射线', tag: 'danger' as const },
];
