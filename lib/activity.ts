import 'server-only';
import { getReader } from './db';
import { touchesBoundary } from './movingWeek';
import { memo, safe } from './queries';
import { core, PUBLIC } from './pub';

const HOUR = 3600_000;
/** Below this much stored history for an item we refuse to estimate a "now" rate. */
export const MIN_HISTORY_H = 2;
/** A window needs at least this much clean, gap-free observation time to give a rate. */
const MIN_CLEAN_1H = 0.5 * HOUR;
const MIN_CLEAN_6H = 2 * HOUR;

export type WarLevel = 'low' | 'medium' | 'high';

export type Activity = {
  /** hours between the item's first stored snapshot and now */
  historyH: number;
  enough: boolean;
  /** 7-day average rates (moving week ÷ 168), units per hour */
  wkBuyH: number;
  wkSellH: number;
  /** estimated current rates, units per hour. null = not enough history */
  nowBuyH: number | null;
  nowSellH: number | null;
  /** the same estimate over a 6 h window (smoother, slower) */
  buy6hH: number | null;
  sell6hH: number | null;
  /** which window nowBuyH / nowSellH came from */
  window: '1h' | '6h' | null;
  /** bottleneck current rate ÷ bottleneck weekly rate; null = unknown */
  activity: number | null;
  /** how often the best buy-order / sell-offer price changed in the last hour */
  bidChanges: number;
  askChanges: number;
  war: WarLevel;
};

/*
 * Estimating the CURRENT trade rate from Hypixel's rolling 7-day totals.
 *
 * buyMovingWeek / sellMovingWeek = W(t) ≈ units traded in the last 168 h. The textbook estimate is
 *     dW/dt = r(now) − r(a week ago)   →   r(now) ≈ W/168 + ΔW/Δt
 * (approximating last week's rate by the weekly average). Our snapshots show that's not how Hypixel's
 * counter behaves, though: old trades don't decay smoothly, they expire in 30-minute BATCHES. W only ever
 * goes up between :00 and :30 UTC, then drops by a whole half-hour of week-old trades within a minute of each
 * boundary (verified 2026-10-26 across ~1,000 products). Plugging that into the formula above swaps the smooth
 * "W/168" for one or two real, lumpy half-hours from a week ago, and a quarter of liquid items came out at 0.
 *
 * So we measure new trades directly instead:
 *   - every increase of W between two consecutive polls IS new trades (nothing expires in between);
 *   - poll intervals touching a :00/:30 boundary (−60 s … +120 s) are skipped, because new and expired trades
 *     are mixed there; so are poller gaps longer than 5 min;
 *   - rate = Σ increases over clean intervals ÷ Σ clean time.
 * That needs no assumption about last week. It slightly undercounts trades that land inside the skipped
 * boundary minutes (they're simply not observed), and it's noisy for slow items over 1 h: one 640-unit trade
 * is the whole rate. The 6 h estimate in the tooltip is the smoother one.
 */
const MAX_POLL_GAP_MS = 5 * 60_000;

/** Order-war level from the busier side's price changes per hour (polling every 30 s caps this at ~120). */
export function warLevel(changesPerHour: number): WarLevel {
  return changesPerHour >= 30 ? 'high' : changesPerHour >= 6 ? 'medium' : 'low';
}

type Interval = { t0: number; t1: number };

export function getActivity(): Map<string, Activity> {
  if (PUBLIC) return core<Map<string, Activity>>('activity', new Map());
  return memo('activity', 15_000, () => {
    const out = new Map<string, Activity>();
    const db = getReader();
    if (!db) return out;
    return safe(out, () => {
      const nowTs = (db.prepare('SELECT MAX(ts) t FROM polls').get() as { t: number | null }).t;
      if (!nowTs) return out;
      const from6 = nowTs - 6 * HOUR;
      const from1 = nowTs - HOUR;

      // Clean observation intervals: consecutive polls, no long gap, no batch-expiry boundary.
      const polls = (db.prepare('SELECT ts FROM polls WHERE ts >= ? ORDER BY ts').all(from6) as { ts: number }[]).map((r) => r.ts);
      const clean: Interval[] = [];
      for (let i = 1; i < polls.length; i++) {
        const t0 = polls[i - 1], t1 = polls[i];
        if (t1 - t0 <= MAX_POLL_GAP_MS && !touchesBoundary(t0, t1)) clean.push({ t0, t1 });
      }
      const cleanTime = (from: number) => clean.reduce((s, c) => s + (c.t0 >= from ? c.t1 - c.t0 : 0), 0);
      const clean1 = cleanTime(from1);
      const clean6 = cleanTime(from6);

      // Snapshot rows are only written when something changed: W at poll p = last row at or before p.
      // Take the last row before the window too, so the first interval has a starting value.
      const rows = db.prepare(`
        SELECT product_id, ts, bought_week, sold_week FROM snapshots WHERE ts >= ?
        UNION ALL
        SELECT s.product_id, s.ts, s.bought_week, s.sold_week FROM snapshots s
          JOIN (SELECT product_id, MAX(ts) mts FROM snapshots WHERE ts < ? AND ts >= ? GROUP BY product_id) m
            ON s.product_id = m.product_id AND s.ts = m.mts
        ORDER BY product_id, ts`).all(from6, from6, from6 - 6 * HOUR) as { product_id: string; ts: number; bought_week: number; sold_week: number }[];

      const flows = new Map<string, { b1: number; s1: number; b6: number; s6: number }>();
      let i = 0;
      while (i < rows.length) {
        const id = rows[i].product_id;
        let j = i;
        while (j < rows.length && rows[j].product_id === id) j++;
        // Walk the clean intervals with a pointer into this product's rows.
        let k = i;
        const f = { b1: 0, s1: 0, b6: 0, s6: 0 };
        const valueAt = (t: number) => {
          while (k + 1 < j && rows[k + 1].ts <= t) k++;
          return rows[k].ts <= t ? rows[k] : null;
        };
        for (const c of clean) {
          const a = valueAt(c.t0);
          const b = valueAt(c.t1);
          if (!a || !b) continue;
          const db_ = Math.max(0, b.bought_week - a.bought_week);
          const ds = Math.max(0, b.sold_week - a.sold_week);
          f.b6 += db_;
          f.s6 += ds;
          if (c.t0 >= from1) {
            f.b1 += db_;
            f.s1 += ds;
          }
        }
        flows.set(id, f);
        i = j;
      }

      const wars = new Map<string, { bid: number; ask: number }>();
      for (const r of db.prepare(`
        SELECT product_id,
          SUM(CASE WHEN best_order <> prev_bid THEN 1 ELSE 0 END) bid,  -- NULLs (unknown) never count
          SUM(CASE WHEN best_offer <> prev_ask THEN 1 ELSE 0 END) ask
        FROM (
          SELECT product_id, best_order, best_offer,
            LAG(best_order) OVER w prev_bid, LAG(best_offer) OVER w prev_ask
          FROM snapshots WHERE ts > ? AND best_order IS NOT NULL
          WINDOW w AS (PARTITION BY product_id ORDER BY ts)
        ) GROUP BY product_id`).all(from1) as { product_id: string; bid: number; ask: number }[]) {
        wars.set(r.product_id, { bid: r.bid, ask: r.ask });
      }

      const firstTs = db.prepare('SELECT MIN(ts) t FROM snapshots WHERE product_id = ?');
      for (const l of db.prepare('SELECT product_id, quick FROM latest').all() as { product_id: string; quick: string }[]) {
        const id = l.product_id;
        const q = JSON.parse(l.quick) as { buyMovingWeek: number; sellMovingWeek: number };
        const first = (firstTs.get(id) as { t: number | null }).t ?? nowTs;
        const historyH = (nowTs - first) / HOUR;
        const f = flows.get(id) ?? { b1: 0, s1: 0, b6: 0, s6: 0 };
        const hasHistory = historyH >= MIN_HISTORY_H;
        const r1 = hasHistory && clean1 >= MIN_CLEAN_1H ? { b: f.b1 / (clean1 / HOUR), s: f.s1 / (clean1 / HOUR) } : null;
        const r6 = hasHistory && clean6 >= MIN_CLEAN_6H ? { b: f.b6 / (clean6 / HOUR), s: f.s6 / (clean6 / HOUR) } : null;
        const pick = r1 ?? r6;

        const wkBuyH = q.buyMovingWeek / 168;
        const wkSellH = q.sellMovingWeek / 168;
        const wkMin = Math.min(wkBuyH, wkSellH);
        const w = wars.get(id) ?? { bid: 0, ask: 0 };
        out.set(id, {
          historyH,
          enough: pick != null,
          wkBuyH,
          wkSellH,
          nowBuyH: pick?.b ?? null,
          nowSellH: pick?.s ?? null,
          buy6hH: r6?.b ?? null,
          sell6hH: r6?.s ?? null,
          window: r1 ? '1h' : r6 ? '6h' : null,
          // Flipping needs both sides, so compare the bottleneck side now vs. the weekly bottleneck.
          activity: pick && wkMin > 0 ? Math.min(pick.b, pick.s) / wkMin : null,
          bidChanges: w.bid,
          askChanges: w.ask,
          war: warLevel(Math.max(w.bid, w.ask)),
        });
      }
      return out;
    });
  });
}
