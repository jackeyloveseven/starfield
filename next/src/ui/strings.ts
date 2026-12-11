// next/src/ui/strings.ts — one string table, no hard-coded widths.
// Text length is never assumed: containers size to content, and `long` is a
// built-in stress locale (+~30%) used by tools/verify_ui.py to prove it.

export type Lang = 'zh' | 'long';

const BASE: Record<string, string> = {
  'shell.name': '星场',
  'shell.tagline': 'STARFIELD · 深空观测站',
  'tab.planetarium': '天象馆',
  'tab.hangar': '3D 机库',
  'tab.codex': '图鉴',
  'tab.studio': '摄影工坊',
  'tab.settings': '设置',
  'hero.eyebrow': 'SECTOR KV-07 · 第 412 日',
  'hero.title': '把星尘收进今天的相册',
  'hero.lede': '实时天象、可飞舰队与影像工坊都在同一层外壳里。安全区、横竖屏与 40px 热区已按同一套令牌收敛。',
  'hero.primary': '进入天象馆',
  'hero.secondary': '打开设置',
  'hud.fuel': '燃料',
  'hud.hull': '船体',
  'hud.ping': '信号',
  'hud.sector': '扇区',
  'card.planetarium.title': '天象馆',
  'card.planetarium.body': '英仙座流星雨将在 21:40 抵达峰值，辐射点位于东北 32°。',
  'card.hangar.title': '3D 机库',
  'card.hangar.body': '三艘可飞舰船，机库舱门已加压，滑行轨道冷却完成。',
  'card.codex.title': '图鉴',
  'card.codex.body': '已归档 128 个天体，其中 12 个带有实测光谱。',
  'card.planetarium.meta': '峰值 21:40',
  'card.hangar.meta': '3 艘待飞',
  'card.codex.meta': '128 条记录',
  'note.footer': '单滚动容器 · 焦点被面板捕获 · Esc 逐层关闭',
  'panel.planetarium.title': '天象馆',
  'panel.planetarium.sub': '今夜可见 · 本地时间',
  'panel.hangar.title': '3D 机库',
  'panel.hangar.sub': '舰船就绪状态',
  'panel.codex.title': '图鉴',
  'panel.codex.sub': '已归档天体',
  'panel.studio.title': '摄影工坊',
  'panel.studio.sub': '曝光与构图',
  'panel.settings.title': '设置',
  'panel.settings.sub': '外观与可访问性',
  'panel.close': '关闭',
  'panel.done': '完成',
  'planetarium.peak': '辐射点',
  'planetarium.duration': '持续',
  'planetarium.visibility': '可见度',
  'hangar.mass': '质量',
  'hangar.thrust': '推力',
  'hangar.cabin': '座舱',
  'hangar.deploy': '部署',
  'codex.category': '分类',
  'codex.signal': '信号',
  'studio.mode': '模式',
  'studio.mode.auto': '自动',
  'studio.mode.manual': '手动',
  'studio.mode.track': '长曝光',
  'studio.exposure': '曝光',
  'studio.focus': '焦点',
  'studio.capture': '拍摄',
  'settings.motion': '减弱动效',
  'settings.haptics': '触感反馈',
  'settings.grid': '拍摄网格',
  'settings.reset': '重置本地数据',
  'settings.reset.body': '这会清空本机缓存的天体与底片，且不可撤销。',
  'settings.reset.confirm': '确认重置',
  'settings.reset.cancel': '取消',
  'settings.version': '外壳版本',
  'settings.hint.motion': '系统开启减弱动效时自动跟随',
  'settings.hint.haptics': '仅在手柄与手机触感上生效',
  'settings.hint.grid': '三分法网格，仅工坊内可见',
  'status.ready': '就绪',
  'status.cooling': '冷却',
  'codex.count': '条归档记录',
};

let lang: Lang = 'zh';

export function setLang(next: Lang): void { lang = next; }
export function getLang(): Lang { return lang; }

/** +~30% text: the German-length stress case the layout must survive. */
function stretch(text: string): string {
  const pad = Math.ceil(text.length * 0.3);
  return text + text.slice(0, pad);
}

export function t(key: string): string {
  const base = BASE[key];
  if (typeof base === 'string') return lang === 'long' ? stretch(base) : base;
  return key;
}