import 'server-only';
import { getAhReader } from './ahdb';
import { core, pub, PUBLIC, SNIPES_FILE } from './pub';
import { memo, safe } from './queries';

export type KeyStat = {
  key: string;
  base: string;
  n: number;
  median: number;
  p25: number;
  p75: number;
  perDay: number;
  lastTs: number;
  /** few sales, or a wide spread between the quartiles */
  lowConfidence: boolean;
};

/** A median is shaky with fewer than 5 sales, or when the middle half of sales spans more than ±25% of it. */
export const isLowConfidence = (n: number, median: number, p25: number, p75: number) => n < 5 || (median > 0 && (p75 - p25) / median > 0.5);

export function getKeyStats(): Map<string, KeyStat> {
  if (PUBLIC) return core<Map<string, KeyStat>>('keyStats', new Map());
  return memo('ah-keystats', 60_000, () => {
    const out = new Map<string, KeyStat>();
    const db = getAhReader();
    if (!db) return out;
    return safe(out, () => {
      for (const r of db.prepare('SELECT * FROM key_stats').all() as { key: string; base: string; n: number; median: number; p25: number; p75: number; per_day: number; last_ts: number }[]) {
        out.set(r.key, { key: r.key, base: r.base, n: r.n, median: r.median, p25: r.p25, p75: r.p75, perDay: r.per_day, lastTs: r.last_ts, lowConfidence: isLowConfidence(r.n, r.median, r.p25, r.p75) });
      }
      return out;
    });
  });
}

export type AhStatus = { fullScanTs: number | null; page0Ts: number | null; endedTs: number | null; statsTs: number | null; coverageDays: number | null; heartbeat: number | null; totalAuctions: number | null; salesCount: number; errors: string[] };

export function getAhStatus(): AhStatus | null {
  if (PUBLIC) return core<AhStatus | null>('ahStatus', null);
  const db = getAhReader();
  if (!db) return null;
  return safe(null, () => {
    const m = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    const n = (k: string) => (m[k] ? Number(m[k]) : null);
    return {
      fullScanTs: n('full_scan_ts'), page0Ts: n('page0_ts'), endedTs: n('ended_ts'), statsTs: n('stats_ts'),
      coverageDays: n('stats_coverage_days'), heartbeat: n('heartbeat'), totalAuctions: n('total_auctions'),
      salesCount: (db.prepare('SELECT count(*) c FROM sales').get() as { c: number }).c,
      errors: Object.entries(m).filter(([k]) => k.endsWith('_error')).map(([k, v]) => `${k.replace('_error', '')}: ${v}`),
    };
  });
}

export type SnipeCandidate = {
  uuid: string; key: string; base: string; name: string; tier: string | null; price: number; end: number; mods: string | null;
  median: number; p25: number; p75: number; n: number; perDay: number; lowConfidence: boolean;
};

/** Active BINs at least 5% under their key's median (the page narrows further with its own threshold). */
export function getSnipeCandidates(): SnipeCandidate[] {
  if (PUBLIC) return (pub<SnipeCandidate[]>(SNIPES_FILE) ?? []).filter((s) => s.end > Date.now());
  return memo('ah-snipes', 20_000, () => {
    const db = getAhReader();
    if (!db) return [];
    return safe([], () =>
      (db.prepare(`
        SELECT a.uuid, a.key, a.base, a.name, a.tier, a.price, a.end, a.mods, k.median, k.p25, k.p75, k.n, k.per_day perDay
        FROM active a JOIN key_stats k USING (key)
        WHERE a.bin = 1 AND a.end > ? AND a.price < k.median * 0.95
        ORDER BY (k.median - a.price) DESC LIMIT 3000`).all(Date.now()) as Omit<SnipeCandidate, 'lowConfidence'>[])
        .map((r) => ({ ...r, lowConfidence: isLowConfidence(r.n, r.median, r.p25, r.p75) })),
    );
  });
}

/** Lowest active BIN per key (for "cheapest right now" context). */
export function getLowestBins(): Map<string, number> {
  if (PUBLIC) return core<Map<string, number>>('lowestBins', new Map());
  return memo('ah-lbin', 60_000, () => {
    const out = new Map<string, number>();
    const db = getAhReader();
    if (!db) return out;
    return safe(out, () => {
      for (const r of db.prepare('SELECT key, MIN(price) p FROM active WHERE bin = 1 AND end > ? GROUP BY key').all(Date.now()) as { key: string; p: number }[]) out.set(r.key, r.p);
      return out;
    });
  });
}
