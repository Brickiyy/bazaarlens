/*
 * Background poller. READ-ONLY with respect to the game: it only GETs the public
 * Hypixel API and writes to a local SQLite file. It never talks to the game client.
 */
import fs from 'node:fs';
import https from 'node:https';
import tls from 'node:tls';
import { openWriter } from '../lib/db';
import { touchesBoundary } from '../lib/movingWeek';
import { prettifyId } from '../lib/names';
import { mayorTerm } from '../lib/skyblock';
import type { BazaarResponse, ItemsResponse, Level } from '../lib/types';

const BAZAAR_URL = 'https://api.hypixel.net/v2/skyblock/bazaar';
const ITEMS_URL = 'https://api.hypixel.net/v2/resources/skyblock/items';
const ELECTION_URL = 'https://api.hypixel.net/v2/resources/skyblock/election';

// The bazaar endpoint is served from Cloudflare's cache and refreshes every ~20 s (checked 2026-10-26: no
// rate-limit headers, always cf-cache-status HIT), so polling every 30 s costs Hypixel nothing extra.
const POLL_MS = Number(process.env.POLL_SECONDS || 30) * 1000;
/** How often Hypixel rebuilds the bazaar response (observed ~20 s). */
const API_REFRESH_MS = 20_000;
let lastApiTs = 0;
let staleTries = 0;
const HTTP_BACKOFF_BASE_MS = 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;
const ITEMS_REFRESH_MS = 24 * 3600_000;
const ELECTION_REFRESH_MS = 30 * 60_000;
const MAINTENANCE_MS = 3600_000;
// 24 h of raw 30 s snapshots is plenty for the 1 h / 6 h activity windows and the 24 h chart.
const RAW_RETENTION_MS = Number(process.env.RAW_RETENTION_HOURS || 24) * 3600_000;
const THINNED_RETENTION_MS = Number(process.env.THINNED_RETENTION_DAYS || 30) * 86400_000;
const BUCKET_MS = 15 * 60_000;
const HOUR_MS = 3600_000;

const db = openWriter();
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

class HttpError extends Error {
  constructor(public status: number, public retryAfterMs: number | null) {
    super(`HTTP ${status}`);
  }
}

/*
 * Antivirus HTTPS scanning (Avast, AVG, ...) re-signs traffic with its own root certificate. Node only trusts
 * it via NODE_EXTRA_CA_CERTS, which is read at process start and often missing (e.g. terminals started by
 * other apps). So we look for the certificate ourselves and add it on top of Node's normal trusted roots.
 */
const EXTRA_CA_CANDIDATES = [
  process.env.BAZAAR_EXTRA_CA,
  process.env.NODE_EXTRA_CA_CERTS,
  'C:\\ProgramData\\Avast Software\\Avast\\wscert.pem',
  'C:\\ProgramData\\AVG\\Antivirus\\wscert.pem',
].filter((p): p is string => !!p);
const extraCaFiles = [...new Set(EXTRA_CA_CANDIDATES)].filter((p) => fs.existsSync(p));
const agent = new https.Agent({
  keepAlive: true,
  ca: [...tls.rootCertificates, ...extraCaFiles.map((p) => fs.readFileSync(p, 'utf8'))],
});

function fetchJson<T>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent, headers: { 'User-Agent': 'bazaar-analyzer (local, read-only)' }, timeout: 30_000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        const ra = Number(res.headers['retry-after']);
        reject(new HttpError(res.statusCode ?? 0, Number.isFinite(ra) && ra > 0 ? ra * 1000 : null));
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
        } catch (e) {
          reject(e);
        }
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', (e) => reject(Object.assign(new Error('fetch failed'), { cause: e })));
  });
}

// ---------- statements ----------
const setMetaStmt = db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
const setMeta = (k: string, v: string | number) => setMetaStmt.run(k, String(v));
const getMeta = (k: string) => (db.prepare('SELECT value FROM meta WHERE key=?').get(k) as { value: string } | undefined)?.value;

const upsertProduct = db.prepare(`
  INSERT INTO products(product_id,name,tier,npc_sell_price,in_items_api) VALUES(@id,@name,@tier,@npc,@known)
  ON CONFLICT(product_id) DO UPDATE SET name=excluded.name, tier=excluded.tier,
    npc_sell_price=excluded.npc_sell_price, in_items_api=excluded.in_items_api`);
const insertPoll = db.prepare('INSERT OR IGNORE INTO polls(ts,fetched_at,product_count) VALUES(?,?,?)');
const upsertLatest = db.prepare(`
  INSERT INTO latest(product_id,ts,quick,offers,orders) VALUES(?,?,?,?,?)
  ON CONFLICT(product_id) DO UPDATE SET ts=excluded.ts, quick=excluded.quick, offers=excluded.offers, orders=excluded.orders`);
const insertSnap = db.prepare(`
  INSERT OR REPLACE INTO snapshots(product_id,ts,insta_buy,insta_sell,offer_units,order_units,offer_count,order_count,bought_week,sold_week,top_offers,top_orders,best_offer,best_order)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
// min()/max() with a NULL argument return NULL in SQLite, hence the COALESCE dance.
const upsertHourly = db.prepare(`
  INSERT INTO hourly(product_id,hour,n_buy,buy_sum,buy_min,buy_max,n_sell,sell_sum,sell_min,sell_max,bought_est,sold_est,mayor)
  VALUES(@id,@hour,@nb,@b,@bp,@bp,@ns,@s,@sp,@sp,@be,@se,@mayor)
  ON CONFLICT(product_id,hour) DO UPDATE SET
    mayor=coalesce(mayor,excluded.mayor),
    n_buy=n_buy+excluded.n_buy, buy_sum=buy_sum+excluded.buy_sum,
    buy_min=min(coalesce(buy_min,excluded.buy_min),coalesce(excluded.buy_min,buy_min)),
    buy_max=max(coalesce(buy_max,excluded.buy_max),coalesce(excluded.buy_max,buy_max)),
    n_sell=n_sell+excluded.n_sell, sell_sum=sell_sum+excluded.sell_sum,
    sell_min=min(coalesce(sell_min,excluded.sell_min),coalesce(excluded.sell_min,sell_min)),
    sell_max=max(coalesce(sell_max,excluded.sell_max),coalesce(excluded.sell_max,sell_max)),
    bought_est=bought_est+excluded.bought_est, sold_est=sold_est+excluded.sold_est`);

// ---------- in-memory state ----------
const knownProducts = new Set(
  (db.prepare('SELECT product_id FROM products').all() as { product_id: string }[]).map((r) => r.product_id),
);
const lastSig = new Map<string, string>();
const prevWeek = new Map<string, { ts: number; bw: number; sw: number }>();
for (const r of db.prepare('SELECT product_id, ts, quick FROM latest').all() as { product_id: string; ts: number; quick: string }[]) {
  const q = JSON.parse(r.quick);
  prevWeek.set(r.product_id, { ts: r.ts, bw: q.buyMovingWeek, sw: q.sellMovingWeek });
}
let lastTs = Number(getMeta('last_snapshot_ts') || 0);
let itemNames = new Map<string, { name: string; tier: string | null; npc: number | null }>();
let itemsFetchedAt = 0;
let electionFetchedAt = 0;
let currentMayor: string | null = (() => {
  try {
    const raw = getMeta('election');
    return raw ? (JSON.parse(raw).mayor?.name ?? null) : null;
  } catch {
    return null;
  }
})();

const pack = (levels: Level[]) => JSON.stringify(levels.slice(0, 5).map((l) => [l.pricePerUnit, l.amount, l.orders]));

async function refreshItems() {
  try {
    const data = await fetchJson<ItemsResponse>(ITEMS_URL);
    if (!data.success) throw new Error('items API success=false');
    itemNames = new Map(data.items.map((i) => [i.id, { name: i.name, tier: i.tier ?? null, npc: i.npc_sell_price ?? null }]));
    itemsFetchedAt = Date.now();
    // Re-label everything we already know about.
    db.transaction(() => {
      for (const id of knownProducts) upsertProduct.run(productRow(id));
    })();
    log(`items: ${itemNames.size} loaded`);
  } catch (e) {
    // Not fatal: names fall back to prettified IDs; retry next tick.
    const err = e as Error & { cause?: { code?: string } };
    log('items fetch failed:', err.message, err.cause?.code ?? '');
    itemsFetchedAt = Date.now() - ITEMS_REFRESH_MS + 60_000;
  }
}

async function refreshElection() {
  try {
    const data = await fetchJson<{ success: boolean; mayor?: unknown }>(ELECTION_URL);
    if (!data.success || !data.mayor) throw new Error('election API success=false');
    setMeta('election', JSON.stringify(data));
    setMeta('election_fetched_at', Date.now());
    electionFetchedAt = Date.now();
    const m = data.mayor as { name?: string; minister?: { name?: string } };
    currentMayor = m.name ?? null;
    if (currentMayor) {
      // Tag earlier rows of this term that were stored before we knew the mayor (e.g. older versions).
      const n = db.prepare('UPDATE hourly SET mayor = ? WHERE mayor IS NULL AND hour >= ?').run(currentMayor, mayorTerm().start).changes;
      if (n) log(`tagged ${n} hourly rows with mayor ${currentMayor}`);
    }
    log(`election: mayor ${m.name}, minister ${m.minister?.name ?? '—'}`);
  } catch (e) {
    // Not fatal: the banner shows the last good value. Retry in 5 min.
    log('election fetch failed:', (e as Error).message);
    electionFetchedAt = Date.now() - ELECTION_REFRESH_MS + 5 * 60_000;
  }
}

function productRow(id: string) {
  const it = itemNames.get(id);
  return { id, name: it?.name.replace(/§./g, '') ?? prettifyId(id), tier: it?.tier ?? null, npc: it?.npc ?? null, known: it ? 1 : 0 };
}

function ingest(data: BazaarResponse): number {
  const ts = data.lastUpdated;
  if (ts <= lastTs) return 0; // API cache hasn't moved; nothing new
  const hour = Math.floor(ts / HOUR_MS) * HOUR_MS;
  let written = 0;

  db.transaction(() => {
    const ids = Object.keys(data.products);
    insertPoll.run(ts, Date.now(), ids.length);
    for (const id of ids) {
      const p = data.products[id];
      const q = p.quick_status;
      const offers = p.buy_summary; // sell offers (insta-buy side)
      const orders = p.sell_summary; // buy orders (insta-sell side)

      if (!knownProducts.has(id)) {
        upsertProduct.run(productRow(id));
        knownProducts.add(id);
      }
      upsertLatest.run(id, ts, JSON.stringify(q), JSON.stringify(offers), JSON.stringify(orders));

      const topOffers = pack(offers);
      const topOrders = pack(orders);
      const sig = [q.buyPrice, q.sellPrice, q.buyVolume, q.sellVolume, q.buyOrders, q.sellOrders, q.buyMovingWeek, q.sellMovingWeek, topOffers, topOrders].join('|');
      if (sig !== lastSig.get(id)) {
        insertSnap.run(id, ts, q.buyPrice || null, q.sellPrice || null, q.buyVolume, q.sellVolume, q.buyOrders, q.sellOrders,
          q.buyMovingWeek, q.sellMovingWeek, topOffers, topOrders, offers[0]?.pricePerUnit ?? null, orders[0]?.pricePerUnit ?? null);
        lastSig.set(id, sig);
        written++;
      }

      // Units traded since the last snapshot = increase of the moving-week counter, as long as the interval
      // doesn't straddle one of Hypixel's half-hourly expiry batches (lib/movingWeek.ts). Intervals that do
      // are skipped, so this slightly undercounts (~2 of every 30 minutes go unobserved).
      let be = 0;
      let se = 0;
      const prev = prevWeek.get(id);
      if (prev && ts > prev.ts && ts - prev.ts < 5 * 60_000 && !touchesBoundary(prev.ts, ts)) {
        be = Math.max(0, q.buyMovingWeek - prev.bw);
        se = Math.max(0, q.sellMovingWeek - prev.sw);
      }
      prevWeek.set(id, { ts, bw: q.buyMovingWeek, sw: q.sellMovingWeek });

      upsertHourly.run({
        id, hour,
        nb: q.buyPrice > 0 ? 1 : 0, b: q.buyPrice > 0 ? q.buyPrice : 0, bp: q.buyPrice > 0 ? q.buyPrice : null,
        ns: q.sellPrice > 0 ? 1 : 0, s: q.sellPrice > 0 ? q.sellPrice : 0, sp: q.sellPrice > 0 ? q.sellPrice : null,
        be, se, mayor: currentMayor,
      });
    }
    lastTs = ts;
    setMeta('last_snapshot_ts', ts);
  })();
  return written;
}

function maintenance() {
  const t0 = Date.now();
  // 1) Thin raw rows older than RAW_RETENTION to the last row per product per 15-min bucket, drop books.
  const cut = Math.floor((Date.now() - RAW_RETENTION_MS) / BUCKET_MS) * BUCKET_MS;
  const from = Number(getMeta('thinned_until') || 0);
  let thinned = 0;
  if (cut > from) {
    db.transaction(() => {
      thinned = db.prepare(`
        DELETE FROM snapshots WHERE ts >= @from AND ts < @cut AND (product_id, ts) NOT IN (
          SELECT product_id, MAX(ts) FROM snapshots WHERE ts >= @from AND ts < @cut GROUP BY product_id, ts / ${BUCKET_MS})`)
        .run({ from, cut }).changes;
      db.prepare('UPDATE snapshots SET top_offers=NULL, top_orders=NULL WHERE ts >= ? AND ts < ?').run(from, cut);
      setMeta('thinned_until', cut);
    })();
  }
  // 2) Delete thinned rows past their retention. Hourly aggregates are kept forever.
  const old = Date.now() - THINNED_RETENTION_MS;
  const deleted = db.prepare('DELETE FROM snapshots WHERE ts < ?').run(old).changes;
  db.prepare('DELETE FROM polls WHERE ts < ?').run(old);
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.pragma('optimize');
  log(`maintenance: thinned ${thinned}, deleted ${deleted} rows in ${Date.now() - t0}ms`);
}

const TLS_ERRORS = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'DEPTH_ZERO_SELF_SIGNED_CERT']);
let tlsHintShown = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  log(`poller started; db rows: ${(db.prepare('SELECT count(*) c FROM snapshots').get() as { c: number }).c}`);
  if (extraCaFiles.length) log(`trusting extra root certificate(s) for antivirus HTTPS scanning: ${extraCaFiles.join(', ')}`);
  setMeta('poller_started', Date.now());
  let failures = 0;
  let lastMaintenance = 0;

  for (;;) {
    const t0 = Date.now();
    if (t0 - itemsFetchedAt > ITEMS_REFRESH_MS) await refreshItems();
    if (t0 - electionFetchedAt > ELECTION_REFRESH_MS) await refreshElection();
    let delay = POLL_MS;
    try {
      const data = await fetchJson<BazaarResponse>(BAZAAR_URL);
      if (!data.success || !data.products) throw new Error('bazaar API success=false');
      // The API refreshes about every API_REFRESH_MS: fetch again just after the next refresh instead of on a
      // fixed timer, so new books land here within a few seconds (matters for the outbid alerts).
      const fresh = data.lastUpdated !== lastApiTs;
      lastApiTs = data.lastUpdated;
      staleTries = fresh ? 0 : staleTries + 1;
      // Not refreshed yet: retry soon, backing off (2, 4, 8 s, then every 10 s) so a stuck API isn't hammered.
      delay = fresh ? Math.min(POLL_MS, Math.max(2000, data.lastUpdated + API_REFRESH_MS + 1500 - Date.now())) : Math.min(2000 * 2 ** (staleTries - 1), 10_000);
      const tIngest = Date.now();
      const written = ingest(data);
      failures = 0;
      setMeta('last_success', Date.now());
      setMeta('consecutive_failures', 0);
      if (written || staleTries === 3) log(written ? `snapshot ${new Date(data.lastUpdated).toISOString()}: ${written} changed products (${Date.now() - tIngest}ms)` : 'no new data (API cache unchanged)');
    } catch (e) {
      // Keep the last good data in the DB, just back off.
      failures++;
      const err = e as Error;
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      if (cause) err.message += ` (${cause.code ?? cause.message})`;
      if (cause?.code && TLS_ERRORS.has(cause.code) && !tlsHintShown) {
        tlsHintShown = true;
        log('HINT: HTTPS certificate rejected. Antivirus HTTPS scanning (Avast/AVG/Kaspersky/ESET…) re-signs traffic with its own root.',
          `NODE_EXTRA_CA_CERTS is ${process.env.NODE_EXTRA_CA_CERTS ? `"${process.env.NODE_EXTRA_CA_CERTS}"` : 'NOT set'}. See README → Troubleshooting.`);
      }
      // Network/TLS hiccups retry quickly (15s, 30s, 60s...); HTTP errors start at the poll interval.
      const base = err instanceof HttpError ? HTTP_BACKOFF_BASE_MS : 15_000;
      const backoff = Math.min(base * 2 ** (failures - 1), MAX_BACKOFF_MS);
      delay = err instanceof HttpError && err.retryAfterMs ? Math.max(err.retryAfterMs, backoff) : backoff;
      if (err instanceof HttpError && err.status === 429) log('rate limited (429)');
      log(`fetch failed (${failures}x): ${err.message}; retrying in ${Math.round(delay / 1000)}s`);
      setMeta('last_error', err.message);
      setMeta('last_error_at', Date.now());
      setMeta('consecutive_failures', failures);
    }
    setMeta('poller_heartbeat', Date.now());
    if (Date.now() - lastMaintenance > MAINTENANCE_MS) {
      try {
        maintenance();
      } catch (e) {
        log('maintenance failed:', (e as Error).message);
      }
      lastMaintenance = Date.now();
    }
    // Keep a steady cadence: subtract the time this tick already took.
    await sleep(failures ? delay : Math.max(1000, delay - (Date.now() - t0)));
  }
}

process.on('SIGINT', () => {
  db.close();
  process.exit(0);
});

main();
