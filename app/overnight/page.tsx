import { NoData } from '@/components/NoData';
import { getMarketRows } from '@/lib/market';
import { OvernightClient } from './OvernightClient';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function OvernightPage() {
  await ensurePub();
  const rows = getMarketRows();
  if (!rows.length) return <NoData />;
  return (
    <>
      <h1>Overnight mode</h1>
      <p className="lede">
        Suggests buy orders to leave running while you&apos;re away. Items are ranked by <b>margin after tax × flip rate × price
        stability</b>. Flip rate = the slower of the current insta-sell rate (what fills your buy orders) and insta-buy rate (what lets you
        sell them again), because a market where everyone dumps and nobody buys fills you overnight and then takes weeks to sell. Stability
        = 1 ÷ (1 + 10 × the coefficient of variation of hourly prices over the last 24 h). Spiked, event-tagged and dying items are excluded. This is a suggestion to check in game, not an order:
        nothing is placed for you.
      </p>
      <OvernightClient rows={rows} />
    </>
  );
}
