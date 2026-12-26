import { NoData } from '@/components/NoData';
import { getMarketRows } from '@/lib/market';
import { FillClient } from './FillClient';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function FillPage() {
  await ensurePub();
  const rows = getMarketRows();
  if (!rows.length) return <NoData />;
  return (
    <>
      <h1>Fill time</h1>
      <p className="lede">
        How long an order of a given size would take to fill. Your <b>buy order</b> fills when people insta-sell, and your <b>sell offer</b>
        fills when people insta-buy, so hours = quantity ÷ (current rate × your share). Your share is the fraction of that flow you
        expect to win against the other orders at the top. Use the Order war column to judge it: with a high war you&apos;ll be outbid often
        and should assume a smaller share.
      </p>
      <FillClient rows={rows} />
    </>
  );
}
