import { NoData } from '@/components/NoData';
import { getMarketRows } from '@/lib/market';
import { MarginClient } from './MarginClient';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function MarginPage() {
  await ensurePub();
  const rows = getMarketRows();
  if (!rows.length) return <NoData />;

  return (
    <>
      <h1>Margin flips</h1>
      <p className="lede">
        Place a buy order 0.1 above the best buy order, then a sell offer 0.1 below the best sell offer. Net = sell price × (1 − tax) − buy price.
        Units/h is the slower of the two sides. By default it uses the <b>current</b> trade rate estimated from your own snapshots of the
        last hour, because Hypixel&apos;s 7-day totals lag days behind (an event item keeps &quot;huge volume&quot; long after the event ended).
        &quot;Your profit/h&quot; only counts the share of the market you set. Very wide spreads are hidden by default: if a spread that big is never
        closed, the volume isn&apos;t really happening at those prices.
      </p>
      <MarginClient rows={rows} />
    </>
  );
}
