import 'server-only';
import { getActivity } from './activity';
import { getKeyStats, getLowestBins } from './ahqueries';
import { instaBuyCost, isPumped } from './fees';
import { loadNeu, type Recipe } from './neu';
import { getHistoryStats, getLatest, getProductNames, memo } from './queries';

/** Where a price came from. "ah" values are medians of recent sales, never lowest BIN. */
export type PriceSource = 'bazaar' | 'ah' | 'missing';

export type MaterialLine = {
  id: string;
  name: string;
  qty: number;
  source: PriceSource;
  /** per unit: lowest sell offer × 1.04 insta-buy fee (bazaar) or AH median */
  unitInsta: number | null;
  /** per unit: highest buy order + 0.1 (bazaar) or AH median */
  unitOrder: number | null;
  lowConfidence: boolean;
  /** cheapest active BIN, for AH materials */
  lowestBin: number | null;
};

export type CraftRow = {
  idx: number;              // index in the recipe list (detail links)
  output: string;
  name: string;
  kind: 'craft' | 'forge';
  count: number;
  requirement: string | null;
  duration: number | null;
  coins: number;
  materials: MaterialLine[];
  costInsta: number | null; // null when a material has no price
  costOrder: number | null;
  missing: number;          // materials without any price
  bazaarOnly: boolean;      // every material is a bazaar product
  // output
  outSource: PriceSource;
  /** per unit: best sell offer − 0.1 (bazaar) or AH median (before fees) */
  outValue: number | null;
  outLowConfidence: boolean;
  /** units per hour: bazaar insta-buys (current if known, else weekly); AH sales per day / 24 */
  outVolumeH: number | null;
  outVolumeWkH: number | null;
  outVolumeIsNow: boolean;
  /** output (bazaar) is > PUMP_RATIO × its 7-day median: the profit likely won't last */
  outPumped: boolean;
  /** names of bazaar materials that are pumped right now (buying them is overpaying) */
  pumpedMaterials: string[];
};

export function getCraftRows(): CraftRow[] {
  return memo('crafts', 30_000, () => {
    const neu = loadNeu();
    if (!neu.recipes.length) return [];
    const bz = new Map(getLatest().map((r) => [r.id, r]));
    const names = new Map(getProductNames().map((p) => [p.id, p.name]));
    const act = getActivity();
    const hist = getHistoryStats();
    const pumped = (id: string) => {
      return isPumped(bz.get(id)?.offers[0]?.pricePerUnit, hist.get(id));
    };
    const stats = getKeyStats();
    const lbin = getLowestBins();
    const nameOf = (id: string) => names.get(id) ?? neu.names[id] ?? id;
    // Pets in recipes are level 1, so value them with the low-level bucket.
    const ahKey = (id: string) => (id.startsWith('PET_') ? `${id}:L1-10` : id);

    const price = (id: string): Omit<MaterialLine, 'qty' | 'name' | 'id'> => {
      const b = bz.get(id);
      if (b && (b.offers.length || b.orders.length)) {
        const ask = b.offers[0]?.pricePerUnit ?? null;
        const insta = ask == null ? null : instaBuyCost(ask);
        const order = b.orders[0] ? b.orders[0].pricePerUnit + 0.1 : insta;
        return { source: 'bazaar', unitInsta: insta, unitOrder: order, lowConfidence: false, lowestBin: null };
      }
      const s = stats.get(ahKey(id));
      if (s) return { source: 'ah', unitInsta: s.median, unitOrder: s.median, lowConfidence: s.lowConfidence, lowestBin: lbin.get(ahKey(id)) ?? null };
      return { source: 'missing', unitInsta: null, unitOrder: null, lowConfidence: false, lowestBin: null };
    };

    return neu.recipes.map((r: Recipe, idx): CraftRow => {
      const materials: MaterialLine[] = r.inputs.map((i) => ({ id: i.id, name: nameOf(i.id), qty: i.qty, ...price(i.id) }));
      const sum = (k: 'unitInsta' | 'unitOrder') =>
        materials.some((m) => m[k] == null) ? null : materials.reduce((s, m) => s + m.qty * m[k]!, 0) + r.coins;
      let outSource: PriceSource = 'missing', outValue: number | null = null, outLow = false;
      let volH: number | null = null, volWkH: number | null = null, volNow = false;
      const b = bz.get(r.output);
      if (b && b.offers.length) {
        outSource = 'bazaar';
        outValue = b.offers[0].pricePerUnit - 0.1;
        const a = act.get(r.output);
        volWkH = b.q.buyMovingWeek / 168;
        volNow = !!(a?.enough && a.nowBuyH != null);
        volH = volNow ? a!.nowBuyH! : volWkH;
      } else if (b && b.orders.length) {
        // nothing listed: you'd be the only seller; value it at the best buy order as a floor
        outSource = 'bazaar';
        outValue = b.orders[0].pricePerUnit;
        volWkH = volH = b.q.buyMovingWeek / 168;
      } else {
        const s = stats.get(ahKey(r.output));
        if (s) {
          outSource = 'ah';
          outValue = s.median;
          outLow = s.lowConfidence;
          volH = volWkH = s.perDay / 24;
        }
      }
      return {
        idx, output: r.output, name: nameOf(r.output), kind: r.kind, count: r.count, requirement: r.requirement,
        duration: r.duration, coins: r.coins, materials,
        costInsta: sum('unitInsta'), costOrder: sum('unitOrder'),
        missing: materials.filter((m) => m.source === 'missing').length,
        bazaarOnly: materials.every((m) => m.source === 'bazaar'),
        outSource, outValue, outLowConfidence: outLow, outVolumeH: volH, outVolumeWkH: volWkH, outVolumeIsNow: volNow,
        outPumped: outSource === 'bazaar' && pumped(r.output),
        pumpedMaterials: materials.filter((m) => m.source === 'bazaar' && pumped(m.id)).map((m) => m.name),
      };
    });
  });
}
