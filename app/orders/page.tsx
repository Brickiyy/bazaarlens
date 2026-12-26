import { OrdersClient } from './OrdersClient';
import { notFound } from 'next/navigation';
import { ensurePub, PUBLIC } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function OrdersPage() {
  if (PUBLIC) notFound(); // reads YOUR game chat log: local only
  await ensurePub();
  return (
    <>
      <h1>My orders</h1>
      <p className="lede">
        Your open bazaar orders, rebuilt from the game&apos;s chat log (Lunar Client or vanilla <code>latest.log</code>) and compared with the live
        order book every few seconds (the API itself refreshes about every 20 s). Turn on notifications in the bar above to get a Windows notification when someone beats your price. Read-only: re-listing
        is up to you.
      </p>
      <OrdersClient />
    </>
  );
}
