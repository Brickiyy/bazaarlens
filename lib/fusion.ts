import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { getActivity } from './activity';
import { loadNeu, type ShardInfo } from './neu';
import { getLatest } from './queries';

export const FUSIONS_PATH = path.join(process.cwd(), 'config', 'fusions.json');

const RARITY_RANK: Record<string, number> = { COMMON: 0, UNCOMMON: 1, RARE: 2, EPIC: 3, LEGENDARY: 4, MYTHIC: 5 };

/** One input or output in config/fusions.json: a fixed shard, or a rule matching several. */
type Selector = { qty: number; id?: string; ids?: string[]; family?: string; rarity?: string; minRarity?: string; exclude?: string[] };
type ConfigRecipe = { name?: string; a: Selector; b: Selector; out: { id: string; qty: number }; verified?: boolean; note?: string };

/** A shard's market numbers, everything the client needs to price it any way it likes. */
export type ShardMarket = {
  id: string;
  name: string;
  rarity: string | null;
  /** top buy order (what an insta-sell gets you); buying by order costs this + 0.1 */
  order: number | null;
  /** lowest sell offer (what an insta-buy costs you) */
  offer: number | null;
  enough: boolean;
  nowBuyH: number | null;
  nowSellH: number | null;
  wkBuyH: number;
  wkSellH: number;
};

export type FusionSide = { label: string; qty: number; fixed: boolean; candidates: ShardMarket[] };
export type FusionRecipe = {
  idx: number;
  name: string;
  verified: boolean;
  note: string | null;
  a: FusionSide;
  b: FusionSide;
  out: { qty: number; shard: ShardMarket };
};

export type FusionData = { recipes: FusionRecipe[]; error: string | null; shardsKnown: number };

function describe(s: Selector, shards: Record<string, ShardInfo>): string {
  if (s.id) return shards[s.id]?.name ?? s.id;
  const parts = [s.family && `${s.family} family`, s.rarity && s.rarity.toLowerCase(), s.minRarity && `${s.minRarity.toLowerCase()} or higher`];
  if (s.ids) parts.push(s.ids.map((i) => shards[i]?.name ?? i).join(' / '));
  return parts.filter(Boolean).join(', ') || 'any shard';
}

function matches(id: string, info: ShardInfo, s: Selector): boolean {
  if (info.unconsumable) return false;
  if (s.exclude?.includes(id)) return false;
  if (s.ids && !s.ids.includes(id)) return false;
  if (s.family && !info.family.includes(s.family)) return false;
  if (s.rarity && info.rarity !== s.rarity) return false;
  if (s.minRarity && (RARITY_RANK[info.rarity] ?? -1) < (RARITY_RANK[s.minRarity] ?? 99)) return false;
  return true;
}

/** Reads config/fusions.json and attaches live bazaar numbers to every shard each recipe can use. */
export function getFusionData(): FusionData {
  let config: { recipes?: ConfigRecipe[] };
  try {
    config = JSON.parse(fs.readFileSync(FUSIONS_PATH, 'utf8'));
  } catch (e) {
    return { recipes: [], error: `Couldn't read config/fusions.json: ${(e as Error).message}`, shardsKnown: 0 };
  }
  const { shards } = loadNeu();
  const latest = new Map(getLatest().map((l) => [l.id, l]));
  const activity = getActivity();

  const market = (id: string): ShardMarket => {
    const l = latest.get(id);
    const a = activity.get(id);
    return {
      id,
      name: shards[id]?.name ? `${shards[id].name} Shard` : (l?.name ?? id),
      rarity: shards[id]?.rarity ?? null,
      order: l?.orders[0]?.pricePerUnit ?? null,
      offer: l?.offers[0]?.pricePerUnit ?? null,
      enough: a?.enough ?? false,
      nowBuyH: a?.nowBuyH ?? null,
      nowSellH: a?.nowSellH ?? null,
      wkBuyH: a?.wkBuyH ?? (l ? l.q.buyMovingWeek / 168 : 0),
      wkSellH: a?.wkSellH ?? (l ? l.q.sellMovingWeek / 168 : 0),
    };
  };

  const side = (s: Selector, outId: string): FusionSide => {
    const ids = s.id
      ? [s.id]
      : Object.entries(shards).filter(([id, info]) => id !== outId && matches(id, info, s)).map(([id]) => id);
    return {
      label: describe(s, shards),
      qty: s.qty,
      fixed: !!s.id,
      candidates: ids.filter((id) => latest.has(id)).map(market),
    };
  };

  const recipes = (config.recipes ?? [])
    .filter((r) => r?.a?.qty > 0 && r?.b?.qty > 0 && r?.out?.id && r.out.qty > 0)
    .map((r, idx) => ({
      idx,
      name: r.name ?? `${r.out.id}`,
      verified: !!r.verified,
      note: r.note ?? null,
      a: side(r.a, r.out.id),
      b: side(r.b, r.out.id),
      out: { qty: r.out.qty, shard: market(r.out.id) },
    }));
  return { recipes, error: null, shardsKnown: Object.keys(shards).length };
}
