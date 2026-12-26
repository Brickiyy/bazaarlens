import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Auction House data lives in its own file so the heavy AH writes never block the bazaar poller.
 *
 *  - active:    current listings (refreshed by page-0 polls every minute + a full scan every 10 min)
 *  - sales:     actual sale prices from auctions_ended (what medians are built from)
 *  - key_stats: rolling stats per value key, recomputed by the AH poller every few minutes
 *
 * A "value key" is the base item plus the modifiers that move its price, e.g.
 *   HYPERION, HYPERION:R (recombobulated), GIANTS_SWORD:R:S5 (5 stars), PET_ENDER_DRAGON_LEGENDARY:L100
 */
export const AH_DB_PATH = process.env.BAZAAR_AH_DB || path.join(process.cwd(), 'data', 'ah.db');

export const AH_SCHEMA = `
CREATE TABLE IF NOT EXISTS active (
  uuid      TEXT PRIMARY KEY,
  key       TEXT NOT NULL,
  base      TEXT NOT NULL,
  name      TEXT NOT NULL,
  tier      TEXT,
  price     INTEGER NOT NULL,   -- BIN price, or current bid / starting bid for auctions
  bin       INTEGER NOT NULL,
  start     INTEGER NOT NULL,
  end       INTEGER NOT NULL,
  mods      TEXT,               -- JSON of decoded modifiers (display only)
  seen      INTEGER NOT NULL    -- last scan that contained it
);
CREATE INDEX IF NOT EXISTS active_key ON active(key);

CREATE TABLE IF NOT EXISTS sales (
  uuid   TEXT PRIMARY KEY,
  ts     INTEGER NOT NULL,
  key    TEXT NOT NULL,
  base   TEXT NOT NULL,
  price  INTEGER NOT NULL,
  bin    INTEGER NOT NULL,
  mods   TEXT,
  mayor  TEXT
);
CREATE INDEX IF NOT EXISTS sales_key_ts ON sales(key, ts);
CREATE INDEX IF NOT EXISTS sales_ts ON sales(ts);

CREATE TABLE IF NOT EXISTS key_stats (
  key      TEXT PRIMARY KEY,
  base     TEXT NOT NULL,
  n        INTEGER NOT NULL,   -- sales in the window
  median   REAL NOT NULL,
  p25      REAL NOT NULL,
  p75      REAL NOT NULL,
  per_day  REAL NOT NULL,
  last_ts  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

export function openAhWriter(): Database.Database {
  fs.mkdirSync(path.dirname(AH_DB_PATH), { recursive: true });
  const db = new Database(AH_DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.exec(AH_SCHEMA);
  return db;
}

const g = globalThis as unknown as { __ahDb?: Database.Database };

export function getAhReader(): Database.Database | null {
  if (g.__ahDb) return g.__ahDb;
  if (!fs.existsSync(AH_DB_PATH)) return null;
  const db = new Database(AH_DB_PATH, { fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  g.__ahDb = db;
  return db;
}
