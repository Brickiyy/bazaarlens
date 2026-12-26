import zlib from 'node:zlib';
import type { BazaarResponse } from './types';

/*
 * PUBLIC MODE (the hosted website).
 *
 * The hosted site has no SQLite database and no pollers. Instead:
 *  - a scheduled GitHub Action runs the normal pollers, then `scripts/publish.ts` computes everything the
 *    pages need from history (medians, activity, AH stats, ...) and uploads it as gzipped JSON files;
 *  - the live order books come straight from the public Hypixel bazaar endpoint (Cloudflare-cached).
 *
 * Every page calls `await ensurePub()` first; after that the normal synchronous lib functions read from the
 * in-memory copy below instead of SQLite. Locally (PUBLIC_MODE unset) ensurePub() does nothing.
 */

export const PUBLIC = process.env.PUBLIC_MODE === '1' || process.env.NEXT_PUBLIC_PUBLIC_MODE === '1';
const DATA_URL = (process.env.PUB_DATA_URL ?? '').replace(/\/$/, '');

/** JSON with Maps: written as { "$map": [[k, v], ...] }. */
export const pubReplacer = (_k: string, v: unknown) => {
  if (v instanceof Map) return { $map: [...v.entries()] };
  // trim float noise (medians like 35694.4045858916) so the files gzip well; 0.1 coin precision is kept
  if (typeof v === 'number' && !Number.isInteger(v) && Number.isFinite(v)) {
    return Math.abs(v) >= 10 ? Math.round(v * 10) / 10 : Number(v.toPrecision(4));
  }
  return v;
};
const reviver = (_k: string, v: unknown) =>
  v && typeof v === 'object' && Array.isArray((v as { $map?: unknown }).$map) ? new Map((v as { $map: [unknown, unknown][] }).$map) : v;

type Entry = { at: number; data: unknown; pending?: Promise<void> };
const g = globalThis as unknown as { __pub?: Map<string, Entry> };
const store = (g.__pub ??= new Map());

async function fetchGz(file: string): Promise<unknown> {
  const res = await fetch(`${DATA_URL}/${file}?t=${Math.floor(Date.now() / 60_000)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return JSON.parse(zlib.gunzipSync(buf).toString('utf8'), reviver);
}

async function fetchBazaar(): Promise<BazaarResponse> {
  const res = await fetch('https://api.hypixel.net/v2/skyblock/bazaar', { cache: 'no-store', headers: { 'User-Agent': 'BazaarLens (read-only)' } });
  if (!res.ok) throw new Error(`bazaar: HTTP ${res.status}`);
  return (await res.json()) as BazaarResponse;
}

/** Load (or refresh in the background) one dataset. Never throws: a failed refresh keeps the old copy. */
function load(key: string, ttlMs: number, get: () => Promise<unknown>): Promise<void> {
  const e = store.get(key);
  const fresh = e && Date.now() - e.at < ttlMs;
  if (fresh) return Promise.resolve();
  if (e?.pending) return e.data !== undefined ? Promise.resolve() : e.pending;
  const pending = get()
    .then((data) => { store.set(key, { at: Date.now(), data }); })
    .catch((err) => {
      console.error('[pub]', key, (err as Error).message);
      const old = store.get(key);
      if (old) old.pending = undefined;
      else store.set(key, { at: 0, data: undefined });
    });
  store.set(key, { at: e?.at ?? 0, data: e?.data, pending });
  // stale data is served immediately while the refresh runs; only the very first load waits
  return e?.data !== undefined ? Promise.resolve() : pending;
}

export async function ensurePub(extra: string[] = []): Promise<void> {
  if (!PUBLIC) return;
  await Promise.all([
    load('core', 300_000, () => fetchGz('core.json.gz')),
    load('neu', 3600_000, () => fetchGz('neu.json.gz')),
    load('bazaar', 20_000, fetchBazaar),
    ...extra.map((f) => load(f, 300_000, () => fetchGz(f))),
  ]);
}

/** The published value for a key (undefined if not loaded). */
export function pub<T>(key: string): T | undefined {
  return store.get(key)?.data as T | undefined;
}

/** A field of core.json.gz. */
export function core<T>(field: string, fallback: T): T {
  const c = pub<Record<string, unknown>>('core');
  return (c && field in c ? (c[field] as T) : fallback);
}

/** Files only some pages need. */
export const MAYORS_FILE = 'mayors.json.gz';
export const SNIPES_FILE = 'snipes.json.gz';

/** Item history files are sharded so one item page doesn't download every item's history. */
export const ITEM_SHARDS = 32;
export function itemShard(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `items/${h % ITEM_SHARDS}.json.gz`;
}
