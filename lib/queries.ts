import 'server-only';
import { getReader } from './db';
import { core, itemShard, pub, PUBLIC } from './pub';
import { findSpikes, median, type HourPoint, type Spike } from './spikes';
import type { Level, Quick } from './types';

const HOUR = 3600_000;
const cache = new Map<string, { at: number; v: unknown }>();

export function memo<T>(key: string, ttlMs: number, fn: () => T): T {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const v = fn();
  cache.set(key, { at: Date.now(), v });
  return v;
}

export function safe<T>(fallback: T, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    // Most likely the poller hasn't created the tables yet.
    console.error('[db]', (e as Error).message);
    return fallback;
  }
}

export type Status = {
  lastSnapshotTs: number | null;
  lastSuccess: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  failures: number;
  heartbeat: number | null;
};

export function getStatus(): Status | null {
  if (PUBLIC) return core<Status | null>('status', null);
  const db = getReader();
  if (!db) return null;
  return safe(null, () => {
    const m = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    const n = (k: string) => (m[k] ? Number(m[k]) : null);
    return {
      lastSnapshotTs: n('last_snapshot_ts'),
      lastSuccess: n('last_success'),
      lastError: m.last_error ?? null,
      lastErrorAt: n('last_error_at'),
      failures: n('consecutive_failures') ?? 0,
      heartbeat: n('poller_heartbeat'),
    };
  });
}

export type LatestRow = {
  id: string;
  name: string;
  npc: number | null;
  ts: number;
  q: Quick;
  /** sell offers (insta-buy side), cheapest first */
  offers: Level[];
  /** buy orders (insta-sell side), highest first */
  orders: Level[];
};

export function getLatest(): LatestRow[] {
  if (PUBLIC) return latestFromApi();
  return memo('latest', 1500, () => {
    const db = getReader();
    if (!db) return [];
    return safe([], () =>
      (db.prepare(`SELECT l.product_id id, l.ts, l.quick, l.offers, l.orders, p.name, p.npc_sell_price npc
                   FROM latest l JOIN products p USING (product_id)`).all() as
        { id: string; ts: number; quick: string; offers: string; orders: string; name: string; npc: number | null }[]
      ).map((r) => ({ id: r.id, name: r.name, npc: r.npc, ts: r.ts, q: JSON.parse(r.quick), offers: JSON.parse(r.offers), orders: JSON.parse(r.orders) })),
    );
  });
}

export function getLatestOne(id: string): LatestRow | null {
  return getLatest().find((r) => r.id === id) ?? null;
}

export function getProductNames(): { id: string; name: string }[] {
  if (PUBLIC) {
    return memo('names-pub', 60_000, () => Object.entries(core<Record<string, { name: string }>>('products', {}))
      .map(([id, p]) => ({ id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)));
  }
  return memo('names', 60_000, () => {
    const db = getReader();
    if (!db) return [];
    return safe([], () => db.prepare('SELECT product_id id, name FROM products ORDER BY name').all() as { id: string; name: string }[]);
  });
}

export type HistStats = {
  hours7d: number;
  med24Buy: number | null;
  med7Buy: number | null;
  med24Sell: number | null;
  med7Sell: number | null;
  /** long-run baseline: median insta-buy price over 90 days, and how many hours that covers */
  med90Buy: number | null;
  hours90d: number;
  /** coefficient of variation (std ÷ mean) of hourly average prices over the last 24 h; null if < 3 hours */
  cv24Buy: number | null;
  cv24Sell: number | null;
  spikes: Spike[];
};

function cv(xs: number[]): number | null {
  if (xs.length < 3) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  if (!mean) return null;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length) / mean;
}

type HourlyRow = { product_id: string; hour: number; n_buy: number; buy_sum: number; n_sell: number; sell_sum: number; bought_est: number; sold_est: number };

const toPoint = (r: HourlyRow): HourPoint => ({
  hour: r.hour,
  buy: r.n_buy ? r.buy_sum / r.n_buy : null,
  sell: r.n_sell ? r.sell_sum / r.n_sell : null,
  bought: r.bought_est,
  sold: r.sold_est,
});

function statsFor(points: HourPoint[], now: number): HistStats {
  const d1 = points.filter((p) => p.hour >= now - 24 * HOUR);
  const d7 = points.filter((p) => p.hour >= now - 7 * 24 * HOUR);
  const nums = (ps: HourPoint[], k: 'buy' | 'sell') => ps.map((p) => p[k]).filter((x): x is number => x != null);
  return {
    hours7d: d7.length,
    med24Buy: median(nums(d1, 'buy')),
    med7Buy: median(nums(d7, 'buy')),
    med24Sell: median(nums(d1, 'sell')),
    med7Sell: median(nums(d7, 'sell')),
    cv24Buy: cv(nums(d1, 'buy')),
    cv24Sell: cv(nums(d1, 'sell')),
    med90Buy: median(nums(points, 'buy')),
    hours90d: points.length,
    spikes: findSpikes(points.filter((p) => p.hour >= now - 30 * 24 * HOUR)),
  };
}

/** Rolling medians + 30-day spike history for every product, streamed from the hourly table. */
export function getHistoryStats(): Map<string, HistStats> {
  if (PUBLIC) return core<Map<string, HistStats>>('hist', new Map());
  return memo('hist', 60_000, () => {
    const out = new Map<string, HistStats>();
    const db = getReader();
    if (!db) return out;
    return safe(out, () => {
      const now = Date.now();
      const stmt = db.prepare('SELECT * FROM hourly WHERE hour >= ? ORDER BY product_id, hour');
      let curId: string | null = null;
      let pts: HourPoint[] = [];
      for (const r of stmt.iterate(now - 90 * 24 * HOUR) as IterableIterator<HourlyRow>) {
        if (r.product_id !== curId) {
          if (curId) out.set(curId, statsFor(pts, now));
          curId = r.product_id;
          pts = [];
        }
        pts.push(toPoint(r));
      }
      if (curId) out.set(curId, statsFor(pts, now));
      return out;
    });
  });
}

export function getHourlySeries(id: string, since: number): HourPoint[] {
  if (PUBLIC) return (pub<Record<string, HourPoint[]>>(itemShard(id))?.[id] ?? []).filter((p) => p.hour >= since);
  const db = getReader();
  if (!db) return [];
  return safe([], () => (db.prepare('SELECT * FROM hourly WHERE product_id = ? AND hour >= ? ORDER BY hour').all(id, since) as HourlyRow[]).map(toPoint));
}

export function getRawSeries(id: string, since: number): { t: number; buy: number | null; sell: number | null }[] {
  // the hosted site has no raw 30 s snapshots: use the hourly averages instead
  if (PUBLIC) return getHourlySeries(id, since).map((p) => ({ t: p.hour, buy: p.buy, sell: p.sell }));
  const db = getReader();
  if (!db) return [];
  return safe([], () =>
    (db.prepare('SELECT ts t, insta_buy buy, insta_sell sell FROM snapshots WHERE product_id = ? AND ts >= ? ORDER BY ts').all(id, since) as
      { t: number; buy: number | null; sell: number | null }[]),
  );
}

/** PUBLIC MODE: order books straight from the Hypixel API, names/NPC prices from the published data. */
function latestFromApi(): LatestRow[] {
  const bz = pub<import('./types').BazaarResponse>('bazaar');
  if (!bz?.products) return [];
  return memo(`latest-${bz.lastUpdated}`, 60_000, () => {
    const meta = core<Record<string, { name: string; npc: number | null }>>('products', {});
    return Object.values(bz.products).map((p) => ({
      id: p.product_id,
      name: meta[p.product_id]?.name ?? p.product_id,
      npc: meta[p.product_id]?.npc ?? null,
      ts: bz.lastUpdated,
      q: p.quick_status,
      offers: p.buy_summary,
      orders: p.sell_summary,
    }));
  });
}
