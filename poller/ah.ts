/*
 * Auction House poller. READ-ONLY with respect to the game: it only GETs public Hypixel endpoints (and the
 * NEU repo once a day) and writes to local SQLite files. It never talks to the game client.
 *
 * Bandwidth: /v2/skyblock/auctions is ~45 pages × ~1.2 MB (gzip). New listings always land on page 0
 * (checked 2026-10-28: every listing from the last 5 minutes was there), so we fetch page 0 every minute
 * and the whole set only every AH_FULL_SCAN_MIN minutes. auctions_ended (~0.1 MB) gives actual sale prices
 * every minute and also tells us which listings are gone. That's ~8 MB/min instead of ~56 MB/min.
 */
import Database from 'better-sqlite3';
import { openAhWriter } from '../lib/ahdb';
import { DB_PATH } from '../lib/db';
import { backoffMs, describeError, extraCaFiles, fetchJson } from '../lib/http';
import { decodeItem, type Decoded } from '../lib/itemKey';
import { loadNeu } from '../lib/neu';
import { syncNeu } from '../lib/neuSync';

const AUCTIONS_URL = 'https://api.hypixel.net/v2/skyblock/auctions';
const ENDED_URL = 'https://api.hypixel.net/v2/skyblock/auctions_ended';
const TICK_MS = 60_000;
const FULL_SCAN_MS = Number(process.env.AH_FULL_SCAN_MIN || 10) * 60_000;
const STATS_MS = 5 * 60_000;
const STATS_WINDOW_MS = Number(process.env.AH_STATS_DAYS || 7) * 86400_000;
const SALES_RETENTION_MS = Number(process.env.AH_SALES_DAYS || 30) * 86400_000;
const NEU_MS = 24 * 3600_000;
const DAY = 86400_000;

type Auction = {
  uuid: string; item_name: string; tier: string; starting_bid: number; highest_bid_amount: number;
  bin: boolean; start: number; end: number; item_bytes: string;
};
type AuctionsPage = { success: boolean; page: number; totalPages: number; totalAuctions: number; lastUpdated: number; auctions: Auction[] };
type Ended = { success: boolean; lastUpdated: number; auctions: { auction_id: string; timestamp: number; price: number; bin: boolean; item_bytes: string }[] };

const db = openAhWriter();
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const setMeta = (k: string, v: string | number) => db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(k, String(v));
const getMeta = (k: string) => (db.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined)?.value;

/** Current mayor, read from the bazaar poller's election snapshot (main DB). */
function currentMayor(): string | null {
  try {
    const main = new Database(DB_PATH, { readonly: true, fileMustExist: true });
    const raw = (main.prepare("SELECT value FROM meta WHERE key = 'election'").get() as { value: string } | undefined)?.value;
    main.close();
    return raw ? (JSON.parse(raw).mayor?.name ?? null) : null;
  } catch {
    return null;
  }
}

const upsertActive = db.prepare(`
  INSERT INTO active(uuid, key, base, name, tier, price, bin, start, end, mods, seen) VALUES (?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(uuid) DO UPDATE SET price = excluded.price, end = excluded.end, seen = excluded.seen`);
const insertSale = db.prepare('INSERT OR IGNORE INTO sales(uuid, ts, key, base, price, bin, mods, mayor) VALUES (?,?,?,?,?,?,?,?)');
const deleteActive = db.prepare('DELETE FROM active WHERE uuid = ?');

/** uuid → decoded item, so each listing is decoded once (decoding is the expensive part). */
const decodedCache = new Map<string, Decoded>();
for (const r of db.prepare('SELECT uuid, key, base, mods FROM active').all() as { uuid: string; key: string; base: string; mods: string | null }[]) {
  decodedCache.set(r.uuid, { key: r.key, base: r.base, mods: r.mods ? JSON.parse(r.mods) : {} });
}

async function decodeCached(uuid: string, bytes: string): Promise<Decoded | null> {
  const hit = decodedCache.get(uuid);
  if (hit) return hit;
  try {
    const d = await decodeItem(bytes, loadNeu().pets);
    if (d) decodedCache.set(uuid, d);
    return d;
  } catch {
    return null;
  }
}

async function storeAuctions(auctions: Auction[], scanTs: number): Promise<number> {
  const rows: unknown[][] = [];
  let fresh = 0;
  for (const a of auctions) {
    if (!decodedCache.has(a.uuid)) fresh++;
    const d = await decodeCached(a.uuid, a.item_bytes);
    if (!d) continue;
    const price = a.bin ? a.starting_bid : Math.max(a.highest_bid_amount || 0, a.starting_bid);
    rows.push([a.uuid, d.key, d.base, a.item_name.replace(/§./g, ''), a.tier, price, a.bin ? 1 : 0, a.start, a.end, JSON.stringify(d.mods), scanTs]);
  }
  db.transaction(() => rows.forEach((r) => upsertActive.run(...r)))();
  return fresh;
}

let lastPage0 = 0;
async function pollPage0() {
  const p = await fetchJson<AuctionsPage>(`${AUCTIONS_URL}?page=0`);
  if (!p.success) throw new Error('auctions page 0: success=false');
  if (p.lastUpdated <= lastPage0) return;
  lastPage0 = p.lastUpdated;
  const fresh = await storeAuctions(p.auctions, Date.now());
  setMeta('page0_ts', p.lastUpdated);
  if (fresh) log(`page 0: ${fresh} new listings`);
}

async function fullScan() {
  const t0 = Date.now();
  const first = await fetchJson<AuctionsPage>(`${AUCTIONS_URL}?page=0`);
  const pages = [first];
  const rest = Array.from({ length: first.totalPages - 1 }, (_, i) => i + 1);
  // A few pages at a time: polite to the API and to a slow connection.
  for (let i = 0; i < rest.length; i += 4) {
    pages.push(...(await Promise.all(rest.slice(i, i + 4).map((n) => fetchJson<AuctionsPage>(`${AUCTIONS_URL}?page=${n}`, 60_000)))));
  }
  const scanTs = Date.now();
  let fresh = 0;
  for (const p of pages) fresh += await storeAuctions(p.auctions, scanTs);
  // Anything not seen in a complete scan has sold, been cancelled or expired.
  const removed = db.prepare('DELETE FROM active WHERE seen < ? OR end < ?').run(scanTs, Date.now()).changes;
  const live = new Set((db.prepare('SELECT uuid FROM active').all() as { uuid: string }[]).map((r) => r.uuid));
  for (const u of decodedCache.keys()) if (!live.has(u)) decodedCache.delete(u);
  setMeta('full_scan_ts', scanTs);
  setMeta('total_auctions', first.totalAuctions);
  log(`full scan: ${pages.length} pages, ${first.totalAuctions} auctions, ${fresh} newly decoded, ${removed} removed (${Date.now() - t0} ms)`);
}

let lastEnded = Number(getMeta('ended_ts') || 0);
async function pollEnded() {
  const e = await fetchJson<Ended>(ENDED_URL);
  if (!e.success) throw new Error('auctions_ended: success=false');
  if (e.lastUpdated <= lastEnded) return;
  const mayor = currentMayor();
  const rows: unknown[][] = [];
  for (const s of e.auctions) {
    let d: Decoded | null = null;
    try {
      d = await decodeItem(s.item_bytes, loadNeu().pets);
    } catch {
      /* skip undecodable */
    }
    if (!d) continue;
    // Price per item: stacks (e.g. 64 × something) are sold as one auction.
    const unit = s.price / (d.mods.count ?? 1);
    rows.push([s.auction_id, s.timestamp, d.key, d.base, Math.round(unit), s.bin ? 1 : 0, JSON.stringify(d.mods), mayor]);
  }
  db.transaction(() => {
    for (const r of rows) insertSale.run(...r);
    for (const s of e.auctions) deleteActive.run(s.auction_id);
  })();
  lastEnded = e.lastUpdated;
  setMeta('ended_ts', e.lastUpdated);
}

/** Rolling median / quartiles / sales per day per value key over the stats window. */
function computeStats() {
  const t0 = Date.now();
  const now = Date.now();
  const since = now - STATS_WINDOW_MS;
  const firstSale = (db.prepare('SELECT MIN(ts) t FROM sales').get() as { t: number | null }).t ?? now;
  const coverageDays = Math.max(1 / 24, Math.min(STATS_WINDOW_MS, now - Math.max(firstSale, since)) / DAY);
  const q = (s: number[], f: number) => s[Math.min(s.length - 1, Math.floor(f * (s.length - 1) + 0.5))];
  const ins = db.prepare('INSERT INTO key_stats(key, base, n, median, p25, p75, per_day, last_ts) VALUES (?,?,?,?,?,?,?,?)');
  // Read everything first: better-sqlite3 can't write on a connection while a read iterator is open.
  // Raw arrays keep this light even with a week of sales (~1M rows).
  const rows = db.prepare('SELECT key, base, price, ts FROM sales WHERE ts >= ? ORDER BY key').raw().all(since) as [string, string, number, number][];
  const stats: unknown[][] = [];
  for (let i = 0; i < rows.length;) {
    const [key, base] = rows[i];
    const prices: number[] = [];
    let last = 0;
    for (; i < rows.length && rows[i][0] === key; i++) {
      prices.push(rows[i][2]);
      last = Math.max(last, rows[i][3]);
    }
    prices.sort((a, b) => a - b);
    stats.push([key, base, prices.length, q(prices, 0.5), q(prices, 0.25), q(prices, 0.75), prices.length / coverageDays, last]);
  }
  db.transaction(() => {
    db.prepare('DELETE FROM key_stats').run();
    for (const s of stats) ins.run(...s);
  })();
  const keys = stats.length;
  setMeta('stats_ts', now);
  setMeta('stats_coverage_days', coverageDays);
  const pruned = db.prepare('DELETE FROM sales WHERE ts < ?').run(now - SALES_RETENTION_MS).changes;
  log(`stats: ${keys} keys over ${coverageDays.toFixed(2)} days of sales${pruned ? `, pruned ${pruned} old sales` : ''} (${Date.now() - t0} ms)`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Each task keeps its own backoff, so one failing endpoint doesn't stall the others. */
const tasks = {
  ended: { next: 0, failures: 0 },
  page0: { next: 0, failures: 0 },
  full: { next: 0, failures: 0 },
  stats: { next: Date.now() + 30_000, failures: 0 },
  neu: { next: 0, failures: 0 },
};

async function run(name: keyof typeof tasks, every: number, fn: () => Promise<void> | void) {
  const t = tasks[name];
  if (Date.now() < t.next) return;
  try {
    await fn();
    if (t.failures) db.prepare('DELETE FROM meta WHERE key = ?').run(`${name}_error`);
    t.failures = 0;
    t.next = Date.now() + every;
  } catch (e) {
    t.failures++;
    const wait = backoffMs(e, t.failures);
    t.next = Date.now() + wait;
    const { message } = describeError(e);
    log(`${name} failed (${t.failures}x): ${message}; retrying in ${Math.round(wait / 1000)}s`);
    setMeta(`${name}_error`, `${new Date().toISOString()} ${message}`);
  }
}

async function main() {
  log(`AH poller started; full scan every ${FULL_SCAN_MS / 60_000} min, stats window ${STATS_WINDOW_MS / DAY} d`);
  if (extraCaFiles.length) log(`trusting extra root certificate(s): ${extraCaFiles.join(', ')}`);
  for (;;) {
    const t0 = Date.now();
    await run('neu', NEU_MS, async () => void (await syncNeu(log)));
    await run('ended', TICK_MS - 5000, pollEnded);
    await run('full', FULL_SCAN_MS, fullScan);
    await run('page0', TICK_MS - 5000, pollPage0);
    await run('stats', STATS_MS, computeStats);
    setMeta('heartbeat', Date.now());
    await sleep(Math.max(1000, TICK_MS - (Date.now() - t0)));
  }
}

process.on('SIGINT', () => {
  db.close();
  process.exit(0);
});

main();
