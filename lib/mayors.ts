import 'server-only';
import { getReader } from './db';
import { core, MAYORS_FILE, pub, PUBLIC } from './pub';
import { memo, safe } from './queries';

/** Hours of stored history under a mayor before we trust per-mayor averages. */
export const MIN_MAYOR_HOURS = 24;

export type MayorCoverage = { mayor: string; hours: number; from: number; to: number };
export type MayorEffect = { id: string; name: string; hoursUnder: number; avgUnder: number; avgOverall: number; change: number; current: number | null; wkVolume: number };

/** How many hours of hourly bazaar history we have per mayor (from the mayor tag on each hourly row). */
export function getMayorCoverage(): MayorCoverage[] {
  if (PUBLIC) return core<MayorCoverage[]>('mayorCoverage', []);
  return memo('mayor-cov', 60_000, () => {
    const db = getReader();
    if (!db) return [];
    return safe([], () =>
      (db.prepare(`SELECT mayor, COUNT(DISTINCT hour) hours, MIN(hour) "from", MAX(hour) "to" FROM hourly
                   WHERE mayor IS NOT NULL GROUP BY mayor ORDER BY "from"`).all() as MayorCoverage[]));
  });
}

/**
 * Average insta-buy price of each product while `mayor` was in office vs its average across ALL mayors
 * in our history. Only meaningful once history spans at least two mayors.
 */
export function getMayorEffects(mayor: string): MayorEffect[] {
  if (PUBLIC) return pub<Record<string, MayorEffect[]>>(MAYORS_FILE)?.[mayor] ?? [];
  return memo(`mayor-eff-${mayor}`, 5 * 60_000, () => {
    const db = getReader();
    if (!db) return [];
    return safe([], () => {
      const rows = db.prepare(`
        WITH per AS (
          SELECT product_id, mayor, AVG(buy_sum / n_buy) avg_price, COUNT(*) hours
          FROM hourly WHERE mayor IS NOT NULL AND n_buy > 0 GROUP BY product_id, mayor
        )
        SELECT p.product_id id, pr.name, p.hours hoursUnder, p.avg_price avgUnder,
               (SELECT AVG(avg_price) FROM per o WHERE o.product_id = p.product_id) avgOverall,
               l.quick
        FROM per p JOIN products pr USING (product_id) LEFT JOIN latest l USING (product_id)
        WHERE p.mayor = ? AND p.hours >= ?`).all(mayor, MIN_MAYOR_HOURS) as { id: string; name: string; hoursUnder: number; avgUnder: number; avgOverall: number; quick: string | null }[];
      return rows.map((r) => {
        const q = r.quick ? JSON.parse(r.quick) : null;
        return {
          id: r.id, name: r.name, hoursUnder: r.hoursUnder, avgUnder: r.avgUnder, avgOverall: r.avgOverall,
          change: r.avgUnder / r.avgOverall - 1, current: q?.buyPrice || null, wkVolume: (q?.buyMovingWeek ?? 0) + (q?.sellMovingWeek ?? 0),
        };
      });
    });
  });
}
