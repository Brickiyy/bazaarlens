import 'server-only';
import { ahNet } from './ahTax';
import { getCraftRows } from './crafts';
import { instaBuyCost } from './fees';
import { getMarketRows } from './market';
import { getLatest, memo } from './queries';

/*
 * "Best right now": a short, opinionated pick of each kind of money-maker, with pumps and dead markets
 * filtered out. Every list here is a subset of a full page (margin, crafts, npc, spikes) that has the
 * knobs; this is the summary for people who just want to know what to do.
 */

export const HOME_TAX = 0.0125; // bazaar sell tax without the Bazaar Flipper perk (conservative)
const SHARE = 0.1; // assume you fill 10% of a market's volume

export type BestFlip = {
  id: string; name: string; buyAt: number; sellAt: number; net: number; margin: number;
  unitsH: number; profitH: number; war: string;
};
export type BestCraft = {
  idx: number; id: string; name: string; kind: 'craft' | 'forge'; count: number; requirement: string | null;
  duration: number | null; cost: number; costOrder: number | null; profit: number; profitOrder: number | null;
  sellsH: number; soldOn: 'bazaar' | 'ah'; sellAt: number;
};
export type BestNpc = { id: string; name: string; cost: number; npc: number; profit: number; units: number };
export type Mover = { id: string; name: string; ask: number; median: number; ratio: number; volH: number };

export type Best = {
  flips: BestFlip[];
  crafts: BestCraft[];
  forge: BestCraft[];
  ahCrafts: BestCraft[];
  npc: BestNpc[];
  pumped: Mover[];
  dips: Mover[];
};

export function getBest(): Best {
  return memo('best', 30_000, () => {
    const market = getMarketRows();

    const flips = market
      .filter((r) => !r.spiked && (r.activity ?? 1) >= 0.5 && r.war !== 'high')
      .map((r) => {
        const buyAt = r.bestOrder + 0.1, sellAt = r.bestOffer - 0.1;
        const net = sellAt * (1 - HOME_TAX) - buyAt;
        const now = r.enough && r.nowBuyH != null && r.nowSellH != null;
        const unitsH = now ? Math.min(r.nowBuyH!, r.nowSellH!) : Math.min(r.wkBuyH, r.wkSellH);
        return { id: r.id, name: r.name, buyAt, sellAt, net, margin: net / buyAt, unitsH, profitH: net * unitsH * SHARE, war: r.war };
      })
      .filter((r) => r.net > 0 && r.margin >= 0.01 && r.margin <= 1 && r.unitsH >= 20)
      .sort((a, b) => b.profitH - a.profitH)
      .slice(0, 8);

    const all = getCraftRows()
      .filter((r) => r.costInsta != null && r.outValue != null && !r.outPumped && r.pumpedMaterials.length === 0 && !r.outLowConfidence && r.missing === 0)
      .map((r): BestCraft => {
        const unit = r.outSource === 'ah' ? ahNet(r.outValue!) : r.outValue! * (1 - HOME_TAX);
        const revenue = unit * r.count;
        return {
          idx: r.idx, id: r.output, name: r.name, kind: r.kind, count: r.count, requirement: r.requirement, duration: r.duration,
          cost: r.costInsta!, costOrder: r.costOrder,
          profit: revenue - r.costInsta!, profitOrder: r.costOrder != null ? revenue - r.costOrder : null,
          sellsH: r.outVolumeH ?? 0, soldOn: r.outSource === 'ah' ? 'ah' : 'bazaar', sellAt: r.outValue!,
        };
      })
      .filter((r) => r.profit > 0 && r.profit / r.cost >= 0.03);
    // rank by what you can realistically make: profit per craft × how many the market takes (capped)
    const score = (r: BestCraft) => r.profit * Math.min(r.sellsH / r.count, 10);

    const crafts = all.filter((r) => r.kind === 'craft' && r.soldOn === 'bazaar' && r.sellsH >= 2).sort((a, b) => score(b) - score(a)).slice(0, 8);
    const forge = all.filter((r) => r.kind === 'forge' && r.sellsH >= 2).sort((a, b) => score(b) - score(a)).slice(0, 6);
    const ahCrafts = all.filter((r) => r.soldOn === 'ah' && r.sellsH * 24 >= 5 && r.profit >= 500_000).sort((a, b) => score(b) - score(a)).slice(0, 6);

    const npc = getLatest()
      .filter((r) => r.npc && r.offers.length)
      .map((r) => {
        let profit = 0, units = 0;
        for (const l of r.offers) {
          const c = instaBuyCost(l.pricePerUnit);
          if (c >= r.npc!) break;
          profit += (r.npc! - c) * l.amount;
          units += l.amount;
        }
        return { id: r.id, name: r.name, cost: instaBuyCost(r.offers[0].pricePerUnit), npc: r.npc!, profit, units };
      })
      .filter((r) => r.profit >= 50_000)
      .sort((a, b) => b.profit - a.profit)
      .slice(0, 5);

    const movers = market
      .map((r) => {
        // usable baselines: 7-day median (≥ 6 h of data) and 90-day median (≥ 24 h of data)
        const base = [r.hours7d >= 6 ? r.med7Buy : null, r.hours90d >= 24 ? r.med90Buy : null].filter((x): x is number => !!x);
        return { r, base };
      })
      .filter(({ r, base }) => base.length && r.bestOffer >= 1000)
      .map(({ r, base }) => {
        // pumps are measured against the lower baseline, dips against the higher one
        const lo = Math.min(...base), hi = Math.max(...base);
        const median = r.bestOffer >= lo ? lo : hi;
        return { id: r.id, name: r.name, ask: r.bestOffer, bid: r.bestOrder, median, ratio: r.bestOffer / median, volH: r.wkBuyH, coinVol: r.wkBuyH * median };
      })
      // real moves only: a tight spread (buyers actually pay near the ask) and real volume at the usual price
      .filter((r) => r.coinVol >= 2_000_000 && r.volH >= 3 && r.bid >= r.ask * 0.85)
      .map(({ bid, ...r }) => r);
    const pumped = movers.filter((r) => r.ratio >= 1.3).sort((a, b) => b.ratio - a.ratio).slice(0, 8);
    const dips = movers.filter((r) => r.ratio <= 0.8).sort((a, b) => a.ratio - b.ratio).slice(0, 8);

    return { flips, crafts, forge, ahCrafts, npc, pumped, dips };
  });
}
