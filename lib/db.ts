import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { touchesBoundary } from './movingWeek';

export const DB_PATH = process.env.BAZAAR_DB || path.join(process.cwd(), 'data', 'bazaar.db');

/*
 * Naming used everywhere in this project (Hypixel's own names are swapped and confusing):
 *
 *   "offers"  / insta_buy  = SELL OFFERS. API: buy_summary,  quick_status.buy*.
 *                            Price you PAY when you insta-buy. Sorted lowest first.
 *   "orders"  / insta_sell = BUY ORDERS.  API: sell_summary, quick_status.sell*.
 *                            Price you GET when you insta-sell. Sorted highest first.
 *   bought_week = buyMovingWeek  (units insta-bought in 7d → demand)
 *   sold_week   = sellMovingWeek (units insta-sold in 7d  → supply into buy orders)
 *
 * Packed book levels (top_offers / top_orders) are JSON [[price, amount, orders], ...].
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  product_id     TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  tier           TEXT,
  npc_sell_price REAL,
  in_items_api   INTEGER NOT NULL DEFAULT 0
);

-- One row per distinct API snapshot (API lastUpdated, ms).
CREATE TABLE IF NOT EXISTS polls (
  ts            INTEGER PRIMARY KEY,
  fetched_at    INTEGER NOT NULL,
  product_count INTEGER NOT NULL
);

-- Raw per-product history. A row is only written when something changed since the
-- previous snapshot. Older rows are thinned to 1 per 15 min (books dropped), then deleted.
CREATE TABLE IF NOT EXISTS snapshots (
  product_id  TEXT    NOT NULL,
  ts          INTEGER NOT NULL,
  insta_buy   REAL,
  insta_sell  REAL,
  offer_units INTEGER,
  order_units INTEGER,
  offer_count INTEGER,
  order_count INTEGER,
  bought_week INTEGER,
  sold_week   INTEGER,
  top_offers  TEXT,
  top_orders  TEXT,
  best_offer  REAL,  -- exact top-of-book prices, kept even after the books are thinned away
  best_order  REAL,
  PRIMARY KEY (product_id, ts)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS snapshots_ts ON snapshots(ts);

-- Hourly aggregates, kept forever. Prices only count when > 0 (empty side = 0 in the API).
-- bought_est / sold_est: units traded in the hour, estimated from moving-week deltas.
CREATE TABLE IF NOT EXISTS hourly (
  product_id TEXT    NOT NULL,
  hour       INTEGER NOT NULL,
  n_buy      INTEGER NOT NULL DEFAULT 0,
  buy_sum    REAL    NOT NULL DEFAULT 0,
  buy_min    REAL,
  buy_max    REAL,
  n_sell     INTEGER NOT NULL DEFAULT 0,
  sell_sum   REAL    NOT NULL DEFAULT 0,
  sell_min   REAL,
  sell_max   REAL,
  bought_est REAL    NOT NULL DEFAULT 0,
  sold_est   REAL    NOT NULL DEFAULT 0,
  mayor      TEXT,
  PRIMARY KEY (product_id, hour)
) WITHOUT ROWID;

-- Full current books (all levels the API returns) for every product.
CREATE TABLE IF NOT EXISTS latest (
  product_id TEXT PRIMARY KEY,
  ts         INTEGER NOT NULL,
  quick      TEXT NOT NULL,
  offers     TEXT NOT NULL,
  orders     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

export function openWriter(): Database.Database {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Upgrades databases created by older versions in place. */
function migrate(db: Database.Database) {
  const cols = new Set((db.prepare('PRAGMA table_info(snapshots)').all() as { name: string }[]).map((c) => c.name));
  if (!cols.has('best_offer')) {
    db.exec(`
      ALTER TABLE snapshots ADD COLUMN best_offer REAL;
      ALTER TABLE snapshots ADD COLUMN best_order REAL;
      UPDATE snapshots SET best_offer = json_extract(top_offers, '$[0][0]'), best_order = json_extract(top_orders, '$[0][0]')
        WHERE top_offers IS NOT NULL;`);
  }
  const hourlyCols = new Set((db.prepare('PRAGMA table_info(hourly)').all() as { name: string }[]).map((c) => c.name));
  if (!hourlyCols.has('mayor')) db.exec('ALTER TABLE hourly ADD COLUMN mayor TEXT'); // mayor in office that hour
  const done = (db.prepare("SELECT value FROM meta WHERE key = 'flow_v2'").get() as { value: string } | undefined)?.value;
  if (!done) {
    recomputeHourlyFlows(db);
    db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('flow_v2', ?)").run(String(Date.now()));
  }
}

/**
 * Versions before flow_v2 estimated hourly units traded assuming the moving-week counter decays smoothly,
 * which overcounts (it expires in half-hour batches, see lib/movingWeek.ts). Recompute bought_est / sold_est
 * for every hour we still have raw 30/60 s snapshots for, using clean intervals only.
 */
function recomputeHourlyFlows(db: Database.Database) {
  const thinnedUntil = Number((db.prepare("SELECT value FROM meta WHERE key = 'thinned_until'").get() as { value: string } | undefined)?.value ?? 0);
  const polls = (db.prepare('SELECT ts FROM polls WHERE ts >= ? ORDER BY ts').all(thinnedUntil) as { ts: number }[]).map((r) => r.ts);
  if (polls.length < 2) return;
  const clean: [number, number][] = [];
  for (let i = 1; i < polls.length; i++) {
    if (polls[i] - polls[i - 1] <= 5 * 60_000 && !touchesBoundary(polls[i - 1], polls[i])) clean.push([polls[i - 1], polls[i]]);
  }
  const rows = db.prepare('SELECT product_id, ts, bought_week, sold_week FROM snapshots WHERE ts >= ? ORDER BY product_id, ts')
    .all(polls[0]) as { product_id: string; ts: number; bought_week: number; sold_week: number }[];
  const firstHour = Math.floor(polls[0] / 3600_000) * 3600_000;
  const update = db.prepare('UPDATE hourly SET bought_est = ?, sold_est = ? WHERE product_id = ? AND hour = ?');
  db.transaction(() => {
    db.prepare('UPDATE hourly SET bought_est = 0, sold_est = 0 WHERE hour >= ?').run(firstHour);
    let i = 0;
    while (i < rows.length) {
      const id = rows[i].product_id;
      let j = i;
      while (j < rows.length && rows[j].product_id === id) j++;
      let k = i;
      const at = (t: number) => {
        while (k + 1 < j && rows[k + 1].ts <= t) k++;
        return rows[k].ts <= t ? rows[k] : null;
      };
      const perHour = new Map<number, [number, number]>();
      for (const [t0, t1] of clean) {
        const a = at(t0), b = at(t1);
        if (!a || !b) continue;
        const hour = Math.floor(t1 / 3600_000) * 3600_000;
        if (hour < firstHour) continue;
        const acc = perHour.get(hour) ?? [0, 0];
        acc[0] += Math.max(0, b.bought_week - a.bought_week);
        acc[1] += Math.max(0, b.sold_week - a.sold_week);
        perHour.set(hour, acc);
      }
      for (const [hour, [b, s]] of perHour) update.run(b, s, id, hour);
      i = j;
    }
  })();
}

const g = globalThis as unknown as { __bazaarDb?: Database.Database };

/** Connection for the web app. Returns null until the poller has created the database. */
export function getReader(): Database.Database | null {
  if (g.__bazaarDb) return g.__bazaarDb;
  if (!fs.existsSync(DB_PATH)) return null;
  const db = new Database(DB_PATH, { fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  g.__bazaarDb = db;
  return db;
}
