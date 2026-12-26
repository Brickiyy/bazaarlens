export type HourPoint = { hour: number; buy: number | null; sell: number | null; bought: number; sold: number };

export type Spike = {
  start: number;
  /** null = still elevated now */
  end: number | null;
  /** trailing-24h median insta-buy price before the spike */
  base: number;
  peak: number;
  peakMult: number;
  /** hours from start until the price came back within RECOVERED of base */
  hours: number | null;
  /** est. units insta-bought while elevated */
  unitsBought: number;
  /** est. coins spent by buyers while elevated */
  coinsSpent: number;
};

export const SPIKE_START = 1.5; // hourly avg > 150% of trailing median
export const SPIKE_RECOVERED = 1.1; // back within 110% of that median

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Past insta-buy price spikes from hourly history, sorted oldest first. */
export function findSpikes(points: HourPoint[]): Spike[] {
  const out: Spike[] = [];
  let cur: Spike | null = null;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.buy == null) continue;
    if (cur) {
      if (p.buy <= cur.base * SPIKE_RECOVERED) {
        cur.end = p.hour;
        cur.hours = (p.hour - cur.start) / 3600_000;
        out.push(cur);
        cur = null;
        continue;
      }
      cur.peak = Math.max(cur.peak, p.buy);
      cur.peakMult = cur.peak / cur.base;
      cur.unitsBought += p.bought;
      cur.coinsSpent += p.bought * p.buy;
      continue;
    }
    const window: number[] = [];
    for (let j = i - 1; j >= 0 && points[j].hour >= p.hour - 24 * 3600_000; j--) {
      const b = points[j].buy;
      if (b != null) window.push(b);
    }
    if (window.length < 6) continue;
    const base = median(window)!;
    if (p.buy > base * SPIKE_START) {
      cur = { start: p.hour, end: null, base, peak: p.buy, peakMult: p.buy / base, hours: null, unitsBought: p.bought, coinsSpent: p.bought * p.buy };
    }
  }
  if (cur) out.push(cur);
  return out;
}
