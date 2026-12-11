/**
 * Card entries (6 categories) + bond/synergy system (pure logic).
 *
 * procedural-gen Pattern 1/3: every card is derived from (run seed, deck index)
 * with FNV-1a, so a shared seed rebuilds the exact same deck. Card rarity uses a
 * weighted table; affixes are plain data so the deck can be simulated headless
 * in the economy sweep without any renderer.
 */

import { fnv1a32, hex32, SplitMix64, weightedPick, type WeightedEntry } from './rng.js';

export type CardCategory = 'hull' | 'drive' | 'shield' | 'weapon' | 'nav' | 'relic';
export type Rarity = 'common' | 'rare' | 'epic' | 'legend' | 'myth';

export const CATEGORIES: readonly CardCategory[] = ['hull', 'drive', 'shield', 'weapon', 'nav', 'relic'];
export const RARITIES: readonly Rarity[] = ['common', 'rare', 'epic', 'legend', 'myth'];
export const MAX_DECK_SIZE = 12;

export const CATEGORY_LABELS: Readonly<Record<CardCategory, string>> = {
  hull: '舰体', drive: '引擎', shield: '护盾', weapon: '火力', nav: '航行', relic: '奇物',
};
export const RARITY_LABELS: Readonly<Record<Rarity, string>> = {
  common: '普通', rare: '稀有', epic: '史诗', legend: '传说', myth: '神话',
};

/** Weighted rarity table (relative weights, procedural-gen Pattern 3). */
export const RARITY_WEIGHTS: readonly WeightedEntry<Rarity>[] = [
  { item: 'common', weight: 60 },
  { item: 'rare', weight: 25 },
  { item: 'epic', weight: 10 },
  { item: 'legend', weight: 4 },
  { item: 'myth', weight: 1 },
];

export const RARITY_MULTIPLIER: Readonly<Record<Rarity, number>> = {
  common: 1, rare: 1.5, epic: 2.2, legend: 3.1, myth: 4.5,
};
export const AFFIX_COUNT: Readonly<Record<Rarity, number>> = {
  common: 1, rare: 2, epic: 2, legend: 3, myth: 3,
};

export type StatKey = CardCategory;

export interface CardStats {
  hull: number;
  drive: number;
  shield: number;
  weapon: number;
  nav: number;
  relic: number;
}

export function emptyStats(): CardStats {
  return { hull: 0, drive: 0, shield: 0, weapon: 0, nav: 0, relic: 0 };
}

export interface AffixTemplate {
  readonly id: string;
  readonly label: string;
  readonly stat: StatKey;
  readonly base: number;
}

export const AFFIX_TEMPLATES: Readonly<Record<CardCategory, readonly AffixTemplate[]>> = {
  hull: [
    { id: 'plating', label: '多层装甲', stat: 'hull', base: 24 },
    { id: 'bulkhead', label: '隔舱结构', stat: 'hull', base: 18 },
  ],
  drive: [
    { id: 'ion_vectoring', label: '离子矢量', stat: 'drive', base: 22 },
    { id: 'fuel_loop', label: '燃料回流', stat: 'drive', base: 16 },
  ],
  shield: [
    { id: 'harmonic', label: '谐波护盾', stat: 'shield', base: 21 },
    { id: 'capacitor', label: '电容阵列', stat: 'shield', base: 15 },
  ],
  weapon: [
    { id: 'railgun', label: '磁轨炮组', stat: 'weapon', base: 26 },
    { id: 'seeker', label: '追踪蜂群', stat: 'weapon', base: 17 },
  ],
  nav: [
    { id: 'deep_radar', label: '深空雷达', stat: 'nav', base: 20 },
    { id: 'slip_jump', label: '微跳引擎', stat: 'nav', base: 14 },
  ],
  relic: [
    { id: 'star_compass', label: '星针罗盘', stat: 'relic', base: 19 },
    { id: 'echo_shell', label: '回声贝壳', stat: 'relic', base: 13 },
  ],
};

export interface CardAffix {
  readonly id: string;
  readonly label: string;
  readonly stat: StatKey;
  readonly amount: number;
}

export interface Card {
  readonly id: string;
  readonly index: number;
  readonly category: CardCategory;
  readonly rarity: Rarity;
  readonly power: number;
  readonly affixes: readonly CardAffix[];
}

/**
 * FNV-1a deterministic derivation: (seedKey, index) fully determines the card.
 * The hash is the only entropy source, so a deck is replayable from a saved seed.
 */
export function deriveCard(seedKey: string, index: number): Card {
  if (!Number.isInteger(index) || index < 0) throw new Error('deriveCard: index must be a non-negative integer');
  const h = fnv1a32('card:' + String(seedKey) + ':' + index);
  const rng = new SplitMix64(BigInt(h));
  const category = CATEGORIES[rng.below(CATEGORIES.length)]!;
  const rarity = weightedPick(rng, RARITY_WEIGHTS);
  const templates = AFFIX_TEMPLATES[category];
  const wanted = Math.min(AFFIX_COUNT[rarity], templates.length);
  const chosen: number[] = [];
  while (chosen.length < wanted) {
    const pick = rng.below(templates.length);
    if (chosen.indexOf(pick) < 0) chosen.push(pick);
  }
  const affixes: CardAffix[] = chosen.map((slot) => {
    const template = templates[slot]!;
    const scale = RARITY_MULTIPLIER[rarity] * (0.85 + rng.float() * 0.3);
    return {
      id: template.id,
      label: template.label,
      stat: template.stat,
      amount: Math.round(template.base * scale),
    };
  });
  const power = Math.round(affixes.reduce((sum, a) => sum + a.amount, 0) * 0.6 + 10 * RARITY_MULTIPLIER[rarity]);
  return {
    id: 'C' + hex32(h).toUpperCase().slice(0, 6) + '-' + index,
    index,
    category,
    rarity,
    power,
    affixes,
  };
}

/** Derive a whole deck; the index is part of the seed, so decks are prefix-stable. */
export function deriveDeck(seedKey: string, count: number): Card[] {
  if (!Number.isInteger(count) || count < 0 || count > MAX_DECK_SIZE * 4) {
    throw new Error('deriveDeck: count must be an integer in [0, ' + MAX_DECK_SIZE * 4 + ']');
  }
  const out: Card[] = [];
  for (let i = 0; i < count; i++) out.push(deriveCard(seedKey, i));
  return out;
}

/* --------------------------------------------------------------------------
 * Bond / synergy system. A bond requires N cards of one category (or M+M of
 * two categories) and unlocks its highest satisfied tier. Effects are plain
 * multipliers so the extraction economy can apply them without any of this
 * module knowing about rendering.
 * ------------------------------------------------------------------------ */

export interface BondRequirement {
  readonly category: CardCategory;
  /** Minimum cards of this category; tier thresholds below are absolute counts. */
  readonly count: number;
}

export interface BondTier {
  readonly count: number;
  readonly statsMul?: Readonly<Partial<Record<StatKey, number>>>;
  readonly fuelBurnMul?: number;
  readonly stardustMul?: number;
  readonly riskMul?: number;
}

export interface BondDef {
  readonly id: string;
  readonly label: string;
  readonly requirements: readonly BondRequirement[];
  readonly tiers: readonly BondTier[];
}

export const BONDS: readonly BondDef[] = [
  {
    id: 'bulwark', label: '装甲壁垒',
    requirements: [{ category: 'hull', count: 2 }],
    tiers: [
      { count: 2, statsMul: { hull: 1.12 } },
      { count: 3, statsMul: { hull: 1.22 } },
      { count: 4, statsMul: { hull: 1.35 }, riskMul: 0.9 },
    ],
  },
  {
    id: 'vector', label: '矢量助推',
    requirements: [{ category: 'drive', count: 2 }],
    tiers: [
      { count: 2, fuelBurnMul: 0.96 },
      { count: 3, fuelBurnMul: 0.92 },
      { count: 4, fuelBurnMul: 0.86 },
    ],
  },
  {
    id: 'aegis', label: '环盾共谐',
    requirements: [{ category: 'shield', count: 2 }],
    tiers: [
      { count: 2, statsMul: { shield: 1.15 } },
      { count: 3, statsMul: { shield: 1.25 } },
      { count: 4, statsMul: { shield: 1.4 } },
    ],
  },
  {
    id: 'lance', label: '齐射矩阵',
    requirements: [{ category: 'weapon', count: 2 }],
    tiers: [
      { count: 2, statsMul: { weapon: 1.14 } },
      { count: 3, statsMul: { weapon: 1.26 } },
      { count: 4, statsMul: { weapon: 1.42 } },
    ],
  },
  {
    id: 'sextant', label: '星图六分仪',
    requirements: [{ category: 'nav', count: 2 }],
    tiers: [
      { count: 2, statsMul: { nav: 1.1 } },
      { count: 3, statsMul: { nav: 1.2 }, riskMul: 0.93 },
      { count: 4, statsMul: { nav: 1.3 }, riskMul: 0.86 },
    ],
  },
  {
    id: 'relic_chord', label: '奇物共鸣',
    requirements: [{ category: 'relic', count: 2 }],
    tiers: [
      { count: 2, statsMul: { relic: 1.12 }, stardustMul: 1.05 },
      { count: 3, statsMul: { relic: 1.24 }, stardustMul: 1.1 },
      { count: 4, statsMul: { relic: 1.38 }, stardustMul: 1.16 },
    ],
  },
  {
    id: 'compass', label: '星针罗盘',
    requirements: [{ category: 'nav', count: 2 }, { category: 'relic', count: 2 }],
    tiers: [{ count: 2, statsMul: { nav: 1.15, relic: 1.15 }, stardustMul: 1.12 }],
  },
];

/** Count cards per category; bonds never mutate the deck. */
export function categoryCounts(cards: readonly Card[]): Readonly<Record<CardCategory, number>> {
  const counts: Record<CardCategory, number> = { hull: 0, drive: 0, shield: 0, weapon: 0, nav: 0, relic: 0 };
  for (let i = 0; i < cards.length; i++) counts[cards[i]!.category] += 1;
  return counts;
}

export interface ActiveBond {
  readonly id: string;
  readonly label: string;
  readonly tier: number;
  readonly statsMul: Readonly<Partial<Record<StatKey, number>>>;
  readonly fuelBurnMul: number;
  readonly stardustMul: number;
  readonly riskMul: number;
}

/** Evaluate every bond; returns only bonds whose requirement is satisfied. */
export function evaluateBonds(cards: readonly Card[]): ActiveBond[] {
  const counts = categoryCounts(cards);
  const active: ActiveBond[] = [];
  for (let b = 0; b < BONDS.length; b++) {
    const bond = BONDS[b]!;
    let available = Number.POSITIVE_INFINITY;
    let floorNeed = 0;
    for (let r = 0; r < bond.requirements.length; r++) {
      const req = bond.requirements[r]!;
      available = Math.min(available, counts[req.category]);
      floorNeed = Math.max(floorNeed, req.count);
    }
    if (!Number.isFinite(available) || available < floorNeed) continue;
    let tierIndex = -1;
    for (let t = 0; t < bond.tiers.length; t++) {
      if (available >= bond.tiers[t]!.count) tierIndex = t;
    }
    if (tierIndex < 0) continue;
    const tier = bond.tiers[tierIndex]!;
    active.push({
      id: bond.id,
      label: bond.label,
      tier: tierIndex + 1,
      statsMul: tier.statsMul ?? {},
      fuelBurnMul: tier.fuelBurnMul ?? 1,
      stardustMul: tier.stardustMul ?? 1,
      riskMul: tier.riskMul ?? 1,
    });
  }
  return active;
}

export interface DeckSummary {
  readonly cards: number;
  readonly stats: CardStats;
  readonly power: number;
  readonly bonds: readonly ActiveBond[];
  readonly multipliers: {
    readonly fuelBurnMul: number;
    readonly riskMul: number;
    readonly stardustMul: number;
  };
}

/** Aggregate a deck into stats + bond multipliers, ready for the economy layer. */
export function summarizeDeck(cards: readonly Card[]): DeckSummary {
  if (cards.length > MAX_DECK_SIZE) throw new Error('summarizeDeck: deck larger than ' + MAX_DECK_SIZE + ' cards');
  const stats = emptyStats();
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]!;
    for (let a = 0; a < card.affixes.length; a++) {
      const affix = card.affixes[a]!;
      stats[affix.stat] += affix.amount;
    }
  }
  const bonds = evaluateBonds(cards);
  let fuelBurnMul = 1;
  let riskMul = 1;
  let stardustMul = 1;
  for (let b = 0; b < bonds.length; b++) {
    const bond = bonds[b]!;
    const keys = Object.keys(bond.statsMul) as StatKey[];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k]!;
      const mul = bond.statsMul[key];
      if (typeof mul === 'number') stats[key] = stats[key] * mul;
    }
    fuelBurnMul *= bond.fuelBurnMul;
    riskMul *= bond.riskMul;
    stardustMul *= bond.stardustMul;
  }
  for (let k = 0; k < CATEGORIES.length; k++) {
    const key = CATEGORIES[k]!;
    stats[key] = Math.round(stats[key] * 10) / 10;
  }
  let power = 0;
  for (let i = 0; i < cards.length; i++) power += cards[i]!.power;
  return { cards: cards.length, stats, power, bonds, multipliers: { fuelBurnMul, riskMul, stardustMul } };
}

/** Clamp a float stat bundle into a plain JSON object (save-safe). */
export function statsToJSON(stats: CardStats): Record<StatKey, number> {
  return { hull: stats.hull, drive: stats.drive, shield: stats.shield, weapon: stats.weapon, nav: stats.nav, relic: stats.relic };
}
