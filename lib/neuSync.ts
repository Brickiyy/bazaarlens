import fs from 'node:fs';
import path from 'node:path';
import { Parser, type ReadEntry } from 'tar';
import { fetchBuffer, fetchJson } from './http';
import { NEU_DIR, neuToHypixelId, type Ingredient, type PetTables, type Recipe, type ShardInfo } from './neu';

const REPO = 'NotEnoughUpdates/NotEnoughUpdates-REPO';

type NeuItem = {
  internalname: string;
  displayname?: string;
  crafttext?: string;
  slayer_req?: string;
  recipe?: Record<string, string | number>;
  recipes?: ({ type: string; count?: number; overrideOutputId?: string; inputs?: string[]; duration?: number } & Record<string, unknown>)[];
};

type ShardsFile = {
  attributes?: { bazaarName: string; displayName: string; rarity: string; family?: string[]; shardId: string }[];
  unconsumable_attributes?: string[];
};

/** Drop colour codes and NEU's "[Lvl {LVL}] " pet-name template. */
const strip = (s: string) => s.replace(/§./g, '').replace(/^\[Lvl \{LVL\}\]\s*/, '').trim();

/** "DIAMOND:32" → { id, qty }. NEU IDs never contain ':' themselves. */
function parseIngredient(s: string, petTypes: Set<string>): Ingredient | null {
  if (!s) return null;
  const i = s.lastIndexOf(':');
  const id = i > 0 ? s.slice(0, i) : s;
  const qty = i > 0 ? Number(s.slice(i + 1)) : 1;
  if (!id || !Number.isFinite(qty) || qty <= 0) return null;
  return { id: id === 'SKYBLOCK_COIN' ? id : neuToHypixelId(id, petTypes), qty };
}

function aggregate(parts: Ingredient[]): { inputs: Ingredient[]; coins: number } {
  const m = new Map<string, number>();
  let coins = 0;
  for (const p of parts) {
    if (p.id === 'SKYBLOCK_COIN') coins += p.qty;
    else m.set(p.id, (m.get(p.id) ?? 0) + p.qty);
  }
  return { inputs: [...m].map(([id, qty]) => ({ id, qty })), coins };
}

const GRID = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'];

function recipesOf(item: NeuItem, petTypes: Set<string>): Recipe[] {
  const out: Recipe[] = [];
  const reqParts = [item.crafttext ? strip(item.crafttext) : '', item.slayer_req ? `Slayer: ${strip(item.slayer_req)}` : ''].filter(Boolean);
  const requirement = reqParts.length ? reqParts.join(' · ') : null;
  const self = neuToHypixelId(item.internalname, petTypes);
  const grid = (r: Record<string, unknown>, count: unknown, override: unknown) => {
    const parts = GRID.map((k) => parseIngredient(String(r[k] ?? ''), petTypes)).filter((x): x is Ingredient => !!x);
    if (!parts.length) return;
    const { inputs, coins } = aggregate(parts);
    out.push({
      output: override ? neuToHypixelId(String(override), petTypes) : self,
      count: Number(count) > 0 ? Number(count) : 1,
      kind: 'craft', inputs, coins, duration: null, requirement,
    });
  };
  if (item.recipe) grid(item.recipe, item.recipe.count, item.recipe.overrideOutputId);
  for (const r of item.recipes ?? []) {
    if (r.type === 'crafting') grid(r, r.count, r.overrideOutputId);
    else if (r.type === 'forge' && Array.isArray(r.inputs)) {
      const { inputs, coins } = aggregate(r.inputs.map((s) => parseIngredient(s, petTypes)).filter((x): x is Ingredient => !!x));
      if (!inputs.length) continue;
      out.push({
        output: r.overrideOutputId ? neuToHypixelId(r.overrideOutputId, petTypes) : self,
        count: Number(r.count) > 0 ? Number(r.count) : 1,
        kind: 'forge', inputs, coins, duration: Number(r.duration) || null,
        requirement: ['The Forge (Dwarven Mines)', requirement].filter(Boolean).join(' · '),
      });
    }
  }
  return out;
}

/**
 * Downloads the NEU repo (only when its latest commit changed) and writes data/neu/{recipes,names,pets,shards,meta}.json.
 * The archive is streamed through a tar parser in memory: only items/*.json, constants/pets.json and constants/attribute_shards.json are read,
 * and only as JSON. Nothing from the download is written to disk as-is or executed.
 */
export async function syncNeu(log: (...a: unknown[]) => void, force = false): Promise<boolean> {
  const metaPath = path.join(NEU_DIR, 'meta.json');
  const old = fs.existsSync(metaPath) ? (JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { sha: string }) : null;
  let sha: string;
  try {
    sha = (await fetchJson<{ sha: string }>(`https://api.github.com/repos/${REPO}/commits/master`, 30_000, { Accept: 'application/vnd.github+json' })).sha;
  } catch (e) {
    // GitHub's unauthenticated API allows 60 requests/hour; fall back to downloading the branch.
    log('NEU: commit check failed, downloading master anyway:', (e as Error).message);
    sha = 'master';
  }
  if (!force && old && old.sha === sha) {
    fs.utimesSync(metaPath, new Date(), new Date());
    log(`NEU: up to date (${sha.slice(0, 7)})`);
    return false;
  }
  const t0 = Date.now();
  const tarball = await fetchBuffer(`https://codeload.github.com/${REPO}/tar.gz/${sha}`, 120_000);

  const items: NeuItem[] = [];
  let pets: PetTables | null = null;
  let shardsRaw: ShardsFile | null = null;
  await new Promise<void>((resolve, reject) => {
    const parser = new Parser({
      onReadEntry: (entry: ReadEntry) => {
        const p = entry.path.split('/').slice(1).join('/'); // drop the "<repo>-<sha>/" prefix
        const isItem = /^items\/[^/]+\.json$/.test(p);
        const isPets = p === 'constants/pets.json';
        const isShards = p === 'constants/attribute_shards.json';
        if (!isItem && !isPets && !isShards) return entry.resume();
        const chunks: Buffer[] = [];
        entry.on('data', (c: Buffer) => chunks.push(c));
        entry.on('end', () => {
          try {
            const j = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (isPets) pets = j;
            else if (isShards) shardsRaw = j;
            else items.push(j);
          } catch {
            /* skip malformed file */
          }
        });
      },
    });
    parser.on('end', resolve);
    parser.on('error', reject);
    parser.end(tarball);
  });
  if (!items.length) throw new Error('NEU archive contained no items');

  const petTypes = new Set(Object.keys((pets as unknown as { pet_types?: Record<string, unknown> })?.pet_types ?? {}));
  const names: Record<string, string> = {};
  const recipes: Recipe[] = [];
  for (const it of items) {
    if (!it.internalname) continue;
    if (it.displayname) names[neuToHypixelId(it.internalname, petTypes)] = strip(it.displayname);
    recipes.push(...recipesOf(it, petTypes));
  }
  const p = pets as PetTables | null;
  fs.mkdirSync(NEU_DIR, { recursive: true });
  fs.writeFileSync(path.join(NEU_DIR, 'recipes.json'), JSON.stringify(recipes));
  fs.writeFileSync(path.join(NEU_DIR, 'names.json'), JSON.stringify(names));
  if (p) fs.writeFileSync(path.join(NEU_DIR, 'pets.json'), JSON.stringify({ pet_levels: p.pet_levels, pet_rarity_offset: p.pet_rarity_offset, custom_pet_leveling: p.custom_pet_leveling }));
  const sr = shardsRaw as ShardsFile | null;
  if (sr?.attributes) {
    const unconsumable = new Set(sr.unconsumable_attributes ?? []);
    const shards: Record<string, ShardInfo> = {};
    for (const a of sr.attributes) {
      if (!a.bazaarName) continue;
      shards[a.bazaarName] = { name: a.displayName, rarity: a.rarity, family: a.family ?? [], shardId: a.shardId, unconsumable: unconsumable.has(a.bazaarName) };
    }
    fs.writeFileSync(path.join(NEU_DIR, 'shards.json'), JSON.stringify(shards));
  }
  fs.writeFileSync(metaPath, JSON.stringify({ sha, syncedAt: Date.now() })); // written last: readers key off its mtime
  log(`NEU: synced ${sha.slice(0, 7)}: ${items.length} items, ${recipes.length} recipes (${Date.now() - t0} ms)`);
  return true;
}
