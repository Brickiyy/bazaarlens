import { NoData } from '@/components/NoData';
import { instaBuyCost } from '@/lib/fees';
import { getLatest } from '@/lib/queries';
import { NpcClient, type NpcRow } from './NpcClient';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function NpcPage() {
  await ensurePub();
  const latest = getLatest();
  if (!latest.length) return <NoData />;

  const rows: NpcRow[] = latest
    .filter((r) => r.npc != null && r.npc > 0)
    .map((r) => {
      const npc = r.npc!;
      const below = r.offers.filter((l) => instaBuyCost(l.pricePerUnit) < npc);
      return {
        id: r.id,
        name: r.name,
        npc,
        instaBuy: r.offers[0] ? instaBuyCost(r.offers[0].pricePerUnit) : null,
        unitsBelowNpc: below.reduce((s, l) => s + l.amount, 0),
        profitBelowNpc: below.reduce((s, l) => s + (npc - instaBuyCost(l.pricePerUnit)) * l.amount, 0),
        bestOrder: r.orders[0]?.pricePerUnit ?? null,
        ordersAtTop: r.orders[0]?.orders ?? 0,
        soldWeek: r.q.sellMovingWeek,
        boughtWeek: r.q.buyMovingWeek,
      };
    });

  return (
    <>
      <h1>NPC flips</h1>
      <p className="lede">
        Items you can get from the bazaar for less than an NPC pays. <b>Insta-buy</b>: you pay the sell-offer prices now, plus the 4% insta-buy fee (included). &quot;Units below NPC&quot;
        sums every visible sell offer cheaper than the NPC price. <b>Buy order</b>: you bid 0.1 over the best buy order and wait to be filled by
        insta-sellers (sold/wk shows how fast that happens). Selling to an NPC has no bazaar tax. Check for NPC sell limits in game.
      </p>
      <NpcClient rows={rows} />
    </>
  );
}
