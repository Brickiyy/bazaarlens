import 'server-only';
import { getActivity, type WarLevel } from './activity';
import { getEventTags, type EventTag } from './events';
import { isPumped } from './fees';
import { getHistoryStats, getLatest } from './queries';

/** Everything the flip pages need about one product, serialisable for client components. */
export type MarketRow = {
  id: string;
  name: string;
  bestOrder: number;
  bestOffer: number;
  ordersAtTop: number;
  offersAtTop: number;
  orderCount: number;
  offerCount: number;
  boughtWeek: number;
  soldWeek: number;
  instaBuy: number;
  med7Buy: number | null;
  hours7d: number;
  med90Buy: number | null;
  hours90d: number;
  /** pumped: > 30% above its 7-day median or > 50% above its 90-day median (see lib/fees.ts) */
  spiked: boolean;
  /** max(cv of buy, cv of sell) over the last 24 h of hourly averages; null = < 3 hours */
  cv24: number | null;
  // activity (see lib/activity.ts)
  historyH: number;
  enough: boolean;
  wkBuyH: number;
  wkSellH: number;
  nowBuyH: number | null;
  nowSellH: number | null;
  buy6hH: number | null;
  sell6hH: number | null;
  window: '1h' | '6h' | null;
  activity: number | null;
  bidChanges: number;
  askChanges: number;
  war: WarLevel;
  events: EventTag[];
};

/** Products with both sides of the book populated. */
export function getMarketRows(): MarketRow[] {
  const hist = getHistoryStats();
  const act = getActivity();
  const { tags } = getEventTags();
  return getLatest()
    .filter((r) => r.offers.length && r.orders.length)
    .map((r) => {
      const h = hist.get(r.id);
      const a = act.get(r.id);
      const med7Buy = h?.med7Buy ?? null;
      const hours7d = h?.hours7d ?? 0;
      const cvs = [h?.cv24Buy, h?.cv24Sell].filter((x): x is number => x != null);
      return {
        id: r.id,
        name: r.name,
        bestOrder: r.orders[0].pricePerUnit,
        bestOffer: r.offers[0].pricePerUnit,
        ordersAtTop: r.orders[0].orders,
        offersAtTop: r.offers[0].orders,
        orderCount: r.q.sellOrders,
        offerCount: r.q.buyOrders,
        boughtWeek: r.q.buyMovingWeek,
        soldWeek: r.q.sellMovingWeek,
        instaBuy: r.q.buyPrice,
        med7Buy,
        hours7d,
        med90Buy: h?.med90Buy ?? null,
        hours90d: h?.hours90d ?? 0,
        spiked: isPumped(r.offers[0]?.pricePerUnit ?? r.q.buyPrice, h),
        cv24: cvs.length ? Math.max(...cvs) : null,
        historyH: a?.historyH ?? 0,
        enough: a?.enough ?? false,
        wkBuyH: r.q.buyMovingWeek / 168,
        wkSellH: r.q.sellMovingWeek / 168,
        nowBuyH: a?.nowBuyH ?? null,
        nowSellH: a?.nowSellH ?? null,
        buy6hH: a?.buy6hH ?? null,
        sell6hH: a?.sell6hH ?? null,
        window: a?.window ?? null,
        activity: a?.activity ?? null,
        bidChanges: a?.bidChanges ?? 0,
        askChanges: a?.askChanges ?? 0,
        war: a?.war ?? 'low',
        events: tags.get(r.id) ?? [],
      };
    });
}
