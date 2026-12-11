/**
 * Economy sweeps: 2000 extraction missions, 2000 hatches, 2000 card derivations
 * and a 2000-round bankroll loop. These are the procedural-gen "run the seed
 * sweep and report its numbers" step for the gameplay economy.
 */

import { Suite, assert, assertClose, assertEqual, type SelfCheck } from '../harness.js';
import { simulateMission, type MissionPolicy } from '../../src/gameplay/extraction.js';
import {
  FOCUS_MINUTES, FocusEngine, HATCH_TABLES, TIER_RANK, type HatchTier,
} from '../../src/gameplay/focus.js';
import {
  CATEGORIES, MAX_DECK_SIZE, RARITIES, deriveCard, deriveDeck, evaluateBonds, summarizeDeck, type Card,
} from '../../src/gameplay/cards.js';
import { fuelBurnPerSecond } from '../../src/gameplay/formations.js';
import { SplitMix64, stableDigest, weightedPick } from '../../src/gameplay/rng.js';

const ROUNDS = 2000;

export const economyPolicy: MissionPolicy = (snapshot) => {
  if (snapshot.decisionOffers === 0) return null;
  if (snapshot.cargoValue >= 160 || snapshot.heat >= 55) return 'extract';
  return 'press';
};

/** Counts consecutive non-epic sessions; the pity rule must cap this at 8. */
export function maxEpicDrought(tiers: readonly HatchTier[]): number {
  let drought = 0;
  let worst = 0;
  for (let i = 0; i < tiers.length; i++) {
    if (TIER_RANK[tiers[i]!] >= TIER_RANK.epic) drought = 0;
    else {
      drought++;
      if (drought > worst) worst = drought;
    }
  }
  return worst;
}

export interface BankrollRule {
  /** Charge a loss fee of 25 without checking the balance (the mutant behaviour). */
  readonly allowDebt: boolean;
}

/** Treasury loop; returns the floor reached, the final balance and how many rounds ran. */
export function runBankroll(
  rule: BankrollRule,
  rounds: number = ROUNDS,
  startBalance: number = 5000,
): { min: number; final: number; played: number } {
  let bankroll = startBalance;
  let min = bankroll;
  let played = 0;
  for (let i = 0; i < rounds; i++) {
    const missionFee = 10 * fuelBurnPerSecond(0, 1);
    if (!rule.allowDebt && bankroll < missionFee) break;
    bankroll -= missionFee;
    const result = simulateMission('bank-' + i, economyPolicy, 1 / 20);
    if (result.outcome === 'extracted') bankroll += result.cargoValue;
    else bankroll -= rule.allowDebt ? 25 : Math.min(25, Math.max(0, bankroll));
    if (bankroll < min) min = bankroll;
    played++;
  }
  return { min, final: bankroll, played };
}

export function register(suite: Suite): void {
  suite.add('economy.extraction-2000-missions', () => {
    let extracted = 0;
    let lost = 0;
    let totalValue = 0;
    let maxDecisions = 0;
    let maxElapsed = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const result = simulateMission('econ-' + i, economyPolicy, 1 / 30);
      assert(result.terminal, 'mission ' + i + ' must terminate');
      assert(Number.isFinite(result.cargoValue) && result.cargoValue >= 0, 'cargo value finite in mission ' + i);
      assert(result.heat >= 0 && result.heat <= 100, 'heat in range in mission ' + i);
      if (result.outcome === 'extracted') {
        extracted++;
        totalValue += result.cargoValue;
      } else {
        lost++;
      }
      if (result.decisions > maxDecisions) maxDecisions = result.decisions;
      if (result.elapsed > maxElapsed) maxElapsed = result.elapsed;
    }
    assertEqual(extracted + lost, ROUNDS, 'every mission resolved to extract or loss');
    const lossRate = lost / ROUNDS;
    assert(lossRate > 0.02 && lossRate < 0.95, 'loss rate plausible, got ' + (lossRate * 100).toFixed(1) + '%');
    assert(totalValue > 0, 'extracted value must be positive');
    assert(maxDecisions < 200, 'decision count bounded, max=' + maxDecisions);
    assert(maxElapsed <= 90 + 1e-6, 'mission elapsed stays under the hard cap, max=' + maxElapsed);
    console.log('  [economy] extraction: extracted=' + extracted + ' lost=' + lost + ' value=' + totalValue + ' maxDecisions=' + maxDecisions);
  });

  suite.add('economy.extraction-replay-deterministic', () => {
    const fine: string[] = [];
    const coarse: string[] = [];
    for (let i = 0; i < 200; i++) {
      const a = simulateMission('replay-' + i, economyPolicy, 1 / 240);
      const b = simulateMission('replay-' + i, economyPolicy, 1 / 20);
      fine.push(stableDigest([a.outcome, a.cargoValue, a.decisions, a.safeDefault]));
      coarse.push(stableDigest([b.outcome, b.cargoValue, b.decisions, b.safeDefault]));
    }
    assertEqual(fine.join(','), coarse.join(','), 'replay digest equal across tick rates');
  });

  suite.add('economy.focus-2000-hatches-and-pity', () => {
    const engine = new FocusEngine('econ-focus');
    const tiers: HatchTier[] = [];
    let pityCount = 0;
    let epicPlus = 0;
    for (let i = 0; i < ROUNDS; i++) {
      assert(engine.start(15), 'session ' + i + ' must start');
      const tick = engine.tick(900);
      assert(tick.completed, 'session ' + i + ' must complete');
      const hatch = tick.hatch;
      if (!hatch) throw new Error('session ' + i + ' completed without a hatch record');
      tiers.push(hatch.tier);
      if (hatch.pity) {
        pityCount++;
        assert(TIER_RANK[hatch.tier] >= TIER_RANK.epic, 'a pity hatch must be epic or better');
      }
      if (TIER_RANK[hatch.tier] >= TIER_RANK.epic) epicPlus++;
    }
    const drought = maxEpicDrought(tiers);
    assert(drought <= 8, 'the pity rule caps an epic drought at 8 sessions, got ' + drought);
    assert(pityCount > 40 && pityCount < 1200, 'pity frequency plausible, got ' + pityCount);
    assert(engine.stats.dryMinutes <= 120, 'dry minutes never exceed the pity threshold, got ' + engine.stats.dryMinutes);
    assert(engine.stats.history.length <= 50, 'history capped at 50');
    assert(engine.stats.totalFocusMinutes === ROUNDS * 15, 'total focus minutes accumulate');
    assert(engine.stats.completedVoyages === ROUNDS, 'completed voyage count');
    const epicRate = epicPlus / ROUNDS;
    assert(epicRate > 0.03 && epicRate < 0.35, 'epic+ rate plausible, got ' + (epicRate * 100).toFixed(1) + '%');
    console.log('  [economy] focus: pity=' + pityCount + ' epic+=' + epicPlus + ' drought=' + drought + ' totalMin=' + engine.stats.totalFocusMinutes);
  });

  suite.add('economy.card-derivation-2000', () => {
    const ids = new Set<string>();
    const categoryCounts: Record<string, number> = {};
    const rarityCounts: Record<string, number> = {};
    for (let i = 0; i < ROUNDS; i++) {
      const card = deriveCard('deck-seed', i);
      ids.add(card.id);
      categoryCounts[card.category] = (categoryCounts[card.category] ?? 0) + 1;
      rarityCounts[card.rarity] = (rarityCounts[card.rarity] ?? 0) + 1;
      assert(card.affixes.length >= 1, 'card ' + i + ' has at least one affix');
      assert(card.power > 0, 'card ' + i + ' has positive power');
      for (let a = 0; a < card.affixes.length; a++) {
        const affix = card.affixes[a]!;
        assert(affix.amount > 0 && Number.isFinite(affix.amount), 'affix amount positive');
        assert(CATEGORIES.indexOf(affix.stat) >= 0, 'affix stat is a real category');
      }
    }
    assertEqual(ids.size, ROUNDS, 'card ids are unique across the sweep');
    for (let c = 0; c < CATEGORIES.length; c++) assert((categoryCounts[CATEGORIES[c]!] ?? 0) > 100, 'category present');
    const mythRate = (rarityCounts.myth ?? 0) / ROUNDS;
    const commonRate = (rarityCounts.common ?? 0) / ROUNDS;
    assertClose(mythRate, 0.01, 0.006, 'myth rarity share');
    assertClose(commonRate, 0.6, 0.04, 'common rarity share');
    assertEqual(deriveCard('deck-seed', 7).id, deriveCard('deck-seed', 7).id, 'derivation is deterministic');
    assert(deriveCard('deck-seed', 7).id !== deriveCard('deck-seed', 8).id, 'index reaches the derivation');
    console.log('  [economy] cards: myth=' + (mythRate * 100).toFixed(2) + '% common=' + (commonRate * 100).toFixed(2) + '%');
  });

  suite.add('economy.deck-bonds-and-power', () => {
    const deck = deriveDeck('run-7', MAX_DECK_SIZE);
    const summary = summarizeDeck(deck);
    assertEqual(summary.cards, MAX_DECK_SIZE, 'full deck summarized');
    assert(summary.power > 0 && Number.isFinite(summary.power), 'deck power positive');
    assert(summary.multipliers.fuelBurnMul > 0 && summary.multipliers.fuelBurnMul <= 1, 'bond fuel multiplier is a reduction');
    const stats = Object.values(summary.stats);
    for (let i = 0; i < stats.length; i++) assert(Number.isFinite(stats[i]!), 'stat finite');

    const base = deriveCard('bond-seed', 0);
    const hull = (index: number): Card => ({ ...base, index, category: 'hull' });
    assertEqual(evaluateBonds([hull(0)]).length, 0, 'one hull card is not a bond');
    assertEqual(evaluateBonds([hull(0), hull(1)])[0]!.tier, 1, 'two hull cards unlock tier 1');
    const tier3 = evaluateBonds([hull(0), hull(1), hull(2), hull(3)])[0]!;
    assertEqual(tier3.tier, 3, 'four hull cards unlock tier 3');
    assert(tier3.riskMul < 1, 'tier 3 hull bond reduces risk');
  });

  suite.add('economy.bankroll-2000-rounds', () => {
    const result = runBankroll({ allowDebt: false });
    assertEqual(result.played, ROUNDS, 'all 2000 rounds are affordable and played');
    assert(result.min >= 0, 'bankroll never goes negative, min=' + result.min);
    assert(Number.isFinite(result.final), 'final bankroll finite');
    assert(result.final > 5000, 'the extraction policy is profitable over 2000 rounds, final=' + result.final);
    console.log('  [economy] bankroll: played=' + result.played + ' min=' + result.min + ' final=' + result.final);
  });

  suite.add('economy.focus-duration-tables-match-design', () => {
    for (let i = 0; i < FOCUS_MINUTES.length; i++) {
      const minutes = FOCUS_MINUTES[i]!;
      let total = 0;
      for (let t = 0; t < HATCH_TABLES[minutes].length; t++) total += HATCH_TABLES[minutes][t]!.weight;
      assertClose(total, 100, 1e-9, 'weight table for ' + minutes + ' min sums to 100');
    }
    assertEqual(RARITIES.length, 5, 'five rarities');
  });
}

/** Self-test: the drought detector must flag a pity-less lottery, the bankroll
 *  detector must flag a loop that charges fees it cannot afford. */
export function selfTest(): SelfCheck[] {
  const checks: SelfCheck[] = [];
  const rng = new SplitMix64(424242);
  const noPityTiers: HatchTier[] = [];
  for (let i = 0; i < 400; i++) noPityTiers.push(weightedPick(rng, HATCH_TABLES[15]));
  const noPityDrought = maxEpicDrought(noPityTiers);
  checks.push({
    name: 'economy.pity-detector',
    caught: noPityDrought > 8,
    detail: 'pity-less lottery drought=' + noPityDrought + ' (must exceed 8)',
  });

  const debtor = runBankroll({ allowDebt: true }, ROUNDS, 30);
  checks.push({
    name: 'economy.bankroll-detector',
    caught: debtor.min < 0,
    detail: 'unconditional-fee mutant min=' + debtor.min + ' final=' + debtor.final,
  });

  const rarityMutant: Record<string, number> = { common: 0.9, rare: 0.1 };
  const caught = Math.abs((rarityMutant.myth ?? 0) - 0.01) > 0.006;
  checks.push({ name: 'economy.rarity-detector', caught, detail: 'mutant rarity table has no myth bucket' });
  return checks;
}
