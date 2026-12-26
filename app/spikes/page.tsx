import { NoData } from '@/components/NoData';
import { getHistoryStats, getLatest } from '@/lib/queries';
import { SpikesClient, type SpikeRow } from './SpikesClient';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function SpikesPage() {
  await ensurePub();
  const latest = getLatest();
  if (!latest.length) return <NoData />;
  const hist = getHistoryStats();
  const maxHours = Math.max(0, ...[...hist.values()].map((h) => h.hours7d));

  const rows: SpikeRow[] = latest
    .filter((r) => r.q.buyPrice > 0 || r.q.sellPrice > 0)
    .map((r) => {
      const h = hist.get(r.id);
      return {
        id: r.id,
        name: r.name,
        instaBuy: r.q.buyPrice || null,
        instaSell: r.q.sellPrice || null,
        med24Buy: h?.med24Buy ?? null,
        med7Buy: h?.med7Buy ?? null,
        med24Sell: h?.med24Sell ?? null,
        med7Sell: h?.med7Sell ?? null,
        hours7d: h?.hours7d ?? 0,
        boughtWeek: r.q.buyMovingWeek,
        offerCount: r.q.buyOrders,
      };
    });

  return (
    <>
      <h1>Price spike / manipulation detector</h1>
      <p className="lede">
        Compares the current price with the median of hourly averages over your own stored history (24h and 7d). An item well above its own
        median usually means someone bought out the cheap offers and relisted high, or a temporary demand burst. Either way, buying in at the
        spike usually loses money.
      </p>
      {maxHours < 24 && (
        <div className="warnbox">
          Only {maxHours} hour(s) of history so far. The 24h median gets reliable after about a day of polling, the 7d median after about a week. Until then
          the &quot;min history&quot; filter hides products without enough data.
        </div>
      )}
      <SpikesClient rows={rows} />
    </>
  );
}
