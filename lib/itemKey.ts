import nbt from 'prismarine-nbt';
import { petLevel, type PetTables } from './neu';

export type Mods = {
  stars?: number;        // 1–5 dungeon stars
  masterStars?: number;  // 1–5 master stars (upgrade_level 6–10)
  recomb?: boolean;
  reforge?: string;
  hpb?: number;          // hot potato books (fuming = above 10)
  enchants?: Record<string, number>;
  dye?: string;
  gems?: string[];
  pet?: { type: string; tier: string; level: number; heldItem?: string; candy?: number; skin?: string };
  count?: number;
};

export type Decoded = { base: string; key: string; mods: Mods };

/** Pet level buckets used in the value key. Low (1–10) and max (100 / 200) are what the pet tab compares. */
export function petBucket(level: number, maxLevel: number): string {
  if (level >= maxLevel) return String(maxLevel);
  if (level <= 10) return '1-10';
  if (level < 50) return '11-49';
  if (level < 90) return '50-89';
  if (level < 100) return '90-99';
  if (level < 150) return '100-149';
  return '150-199';
}

/**
 * Value key = what decides an item's price: base item + recombobulated + stars, or for pets the type,
 * rarity and level bucket. Reforges, enchants, hot potato books, dyes and gems are decoded (and shown) but
 * deliberately left out of the key: putting them in splits every item into hundreds of keys with 1 sale each.
 */
export function valueKey(base: string, m: Mods, petMaxLevel = 100): string {
  if (m.pet) return `${base}:L${petBucket(m.pet.level, petMaxLevel)}`;
  let k = base;
  if (m.recomb) k += ':R';
  const stars = (m.stars ?? 0) + (m.masterStars ?? 0);
  if (stars) k += `:S${stars}`;
  return k;
}

type EA = Record<string, unknown> & { id?: string };

/** item_bytes (base64 → gzip → NBT) → base ID, modifiers and value key. */
export async function decodeItem(itemBytes: string, pets: PetTables | null): Promise<Decoded | null> {
  const { parsed } = await nbt.parse(Buffer.from(itemBytes, 'base64'));
  const s = nbt.simplify(parsed) as { i?: { Count?: number; tag?: { ExtraAttributes?: EA } }[] };
  const item = s.i?.[0];
  const ea = item?.tag?.ExtraAttributes;
  if (!ea?.id) return null;
  const m: Mods = {};
  if (item?.Count && item.Count > 1) m.count = item.Count;
  let base = String(ea.id);
  let maxLevel = 100;

  if (base === 'PET' && typeof ea.petInfo === 'string') {
    try {
      const p = JSON.parse(ea.petInfo) as { type: string; tier: string; exp?: number; heldItem?: string; candyUsed?: number; skin?: string };
      const level = pets ? petLevel(pets, p.type, p.tier, p.exp ?? 0) : 1;
      maxLevel = pets?.custom_pet_leveling[p.type]?.max_level ?? 100;
      m.pet = { type: p.type, tier: p.tier, level, heldItem: p.heldItem, candy: p.candyUsed || undefined, skin: p.skin };
      base = `PET_${p.type}_${p.tier}`;
    } catch {
      /* unreadable pet: keep "PET" */
    }
  }

  const ench = ea.enchantments as Record<string, number> | undefined;
  if (ench && Object.keys(ench).length) m.enchants = ench;
  // A single-enchant book is priced like the bazaar product of the same name.
  if (base === 'ENCHANTED_BOOK' && ench && Object.keys(ench).length === 1) {
    const [name, lvl] = Object.entries(ench)[0];
    base = `ENCHANTMENT_${name.toUpperCase()}_${lvl}`;
  }

  const lvl = Number(ea.upgrade_level ?? ea.dungeon_item_level ?? 0);
  if (lvl > 0) {
    m.stars = Math.min(lvl, 5);
    if (lvl > 5) m.masterStars = lvl - 5;
  }
  if (ea.rarity_upgrades) m.recomb = true;
  if (typeof ea.modifier === 'string') m.reforge = ea.modifier;
  if (ea.hot_potato_count) m.hpb = Number(ea.hot_potato_count);
  if (typeof ea.dye_item === 'string') m.dye = ea.dye_item;
  if (ea.gems && typeof ea.gems === 'object') {
    m.gems = Object.entries(ea.gems as Record<string, unknown>)
      .filter(([k, v]) => k !== 'unlocked_slots' && typeof v === 'string')
      .map(([k, v]) => `${v} ${k.replace(/_\d+$/, '')}`);
    if (!m.gems.length) delete m.gems;
  }
  return { base, key: valueKey(base, m, maxLevel), mods: m };
}
