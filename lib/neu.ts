import fs from 'node:fs';
import path from 'node:path';
import { pub, PUBLIC } from './pub';

/*
 * Data derived from the NotEnoughUpdates repo (github.com/NotEnoughUpdates/NotEnoughUpdates-REPO), which is
 * where SkyBlock recipes live. The Hypixel API doesn't have them. lib/neuSync.ts downloads the repo and
 * writes the compact files below; this module reads them (poller and web app).
 */
export const NEU_DIR = path.join(process.cwd(), 'data', 'neu');

export type Ingredient = { id: string; qty: number };
export type Recipe = {
  output: string;           // Hypixel / bazaar ID of the result
  count: number;            // items produced per craft
  kind: 'craft' | 'forge';
  inputs: Ingredient[];     // aggregated per ingredient
  coins: number;            // coin cost (forge recipes sometimes cost coins)
  duration: number | null;  // forge time in seconds
  requirement: string | null;
};
export type PetTables = {
  pet_levels: number[];
  pet_rarity_offset: Record<string, number>;
  custom_pet_leveling: Record<string, { type?: number; pet_levels?: number[]; max_level?: number; rarity_offset?: Record<string, number>; xp_multiplier?: number }>;
};
/** Attribute shard metadata from constants/attribute_shards.json, keyed by bazaar ID (SHARD_…). */
export type ShardInfo = { name: string; rarity: string; family: string[]; shardId: string; unconsumable: boolean };
export type NeuData = {
  recipes: Recipe[];
  names: Record<string, string>;
  pets: PetTables | null;
  shards: Record<string, ShardInfo>;
  meta: { sha: string; syncedAt: number } | null;
};

export const PET_RARITIES = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC'];

/**
 * NEU uses its own internal names:
 *   ULTIMATE_WISE;5  → ENCHANTMENT_ULTIMATE_WISE_5 (enchanted books, as on the bazaar)
 *   ENDER_DRAGON;4   → PET_ENDER_DRAGON_LEGENDARY (pets: ";n" = rarity index)
 *   INK_SACK-4       → INK_SACK:4 (damage values)
 */
export function neuToHypixelId(neuId: string, petTypes: Set<string>): string {
  const semi = neuId.lastIndexOf(';');
  if (semi > 0) {
    const name = neuId.slice(0, semi);
    const n = Number(neuId.slice(semi + 1));
    if (petTypes.has(name)) return `PET_${name}_${PET_RARITIES[n] ?? n}`;
    return `ENCHANTMENT_${name}_${n}`;
  }
  const dash = neuId.lastIndexOf('-');
  if (dash > 0 && /^\d+$/.test(neuId.slice(dash + 1))) return `${neuId.slice(0, dash)}:${neuId.slice(dash + 1)}`;
  return neuId;
}

let cache: { mtime: number; data: NeuData } | null = null;

/** Reads data/neu/*.json, re-reading when the sync rewrote them. */
export function loadNeu(): NeuData {
  if (PUBLIC) return pub<NeuData>('neu') ?? { recipes: [], names: {}, pets: null, shards: {}, meta: null };
  const metaPath = path.join(NEU_DIR, 'meta.json');
  if (!fs.existsSync(metaPath)) return { recipes: [], names: {}, pets: null, shards: {}, meta: null };
  const mtime = fs.statSync(metaPath).mtimeMs;
  if (cache?.mtime === mtime) return cache.data;
  const read = <T>(f: string, fallback: T): T => {
    try {
      return JSON.parse(fs.readFileSync(path.join(NEU_DIR, f), 'utf8')) as T;
    } catch {
      return fallback;
    }
  };
  const data: NeuData = {
    recipes: read('recipes.json', []),
    names: read('names.json', {}),
    pets: read('pets.json', null),
    shards: read('shards.json', {}),
    meta: read('meta.json', null),
  };
  cache = { mtime, data };
  return data;
}

/** Pet level from total exp, using NEU's tables (incl. the level-200 dragons). */
export function petLevel(pets: PetTables, type: string, tier: string, exp: number): number {
  const custom = pets.custom_pet_leveling[type];
  const offset = custom?.rarity_offset?.[tier] ?? pets.pet_rarity_offset[tier] ?? 0;
  const levels = pets.pet_levels.slice(offset, offset + 99);
  if (custom?.type === 1 && custom.pet_levels) levels.push(...custom.pet_levels);
  const maxLevel = custom?.max_level ?? 100;
  let level = 1;
  let acc = 0;
  for (const need of levels) {
    if (level >= maxLevel || acc + need > exp) break;
    acc += need;
    level++;
  }
  return level;
}

/** Total exp from level 1 to the pet's max level. */
export function petXpToMax(pets: PetTables, type: string, tier: string): { maxLevel: number; xp: number } {
  const custom = pets.custom_pet_leveling[type];
  const offset = custom?.rarity_offset?.[tier] ?? pets.pet_rarity_offset[tier] ?? 0;
  const levels = pets.pet_levels.slice(offset, offset + 99);
  const maxLevel = custom?.max_level ?? 100;
  if (custom?.type === 1 && custom.pet_levels) levels.push(...custom.pet_levels.slice(0, maxLevel - 100));
  return { maxLevel, xp: levels.reduce((a, b) => a + b, 0) };
}
