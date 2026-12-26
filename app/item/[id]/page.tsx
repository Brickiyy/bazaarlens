import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NoData } from '@/components/NoData';
import { getActivity } from '@/lib/activity';
import { getEventTags } from '@/lib/events';
import { coins, hours, itemHref, pct, units } from '@/lib/format';
import { getHistoryStats, getHourlySeries, getLatest, getLatestOne, getRawSeries } from '@/lib/queries';
import type { Level } from '@/lib/types';
import { ItemCharts, type PricePoint, type VolPoint } from './ItemCharts';
import { ensurePub, itemShard } from '@/lib/pub';

export const dynamic = 'force-dynamic';

const RANGES: Record<string, number> = { '24h': 24, '7d': 168, '30d': 720, all: 24 * 365 * 10 };

export default async function ItemPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  const { id: rawId } = await params;
  await ensurePub([itemShard(decodeURIComponent(rawId))]);
  const { range: rawRange } = await searchParams;
  const id = decodeURIComponent(rawId);
  if (!getLatest().length) return <NoData />;
  const r = getLatestOne(id);
  if (!r) notFound();

  const range = rawRange && RANGES[rawRange] ? rawRange : '24h';
  const since = Date.now() - RANGES[range] * 3600_000;
  const hourly = getHourlySeries(id, since);
  const price: PricePoint[] = range === '24h'
    ? getRawSeries(id, since).map((p) => ({ t: p.t, buy: p.buy, sell: p.sell }))
    : hourly.map((p) => ({ t: p.hour, buy: p.buy, sell: p.sell }));
  // Centre each hourly bar on its hour.
  const vol: VolPoint[] = hourly.map((p) => ({ t: p.hour + 1800_000, bought: Math.round(p.bought), sold: Math.round(p.sold) }));
  const h = getHistoryStats().get(id);
  const a = getActivity().get(id);
  const events = getEventTags().tags.get(id) ?? [];

  const q = r.q;
  const bestOffer = r.offers[0]?.pricePerUnit ?? null;
  const bestOrder = r.orders[0]?.pricePerUnit ?? null;
  const spread = bestOffer != null && bestOrder != null ? bestOffer - bestOrder : null;

  return (
    <>
      <div className="muted" style={{ marginBottom: 4 }}><Link href="/margin">← margin flips</Link> · <code>{id}</code></div>
      <h1>{r.name}</h1>
      <div className="stats" style={{ marginTop: 12 }}>
        <Stat label="Insta-buy (best sell offer)" v={coins(bestOffer)} />
        <Stat label="Insta-sell (best buy order)" v={coins(bestOrder)} />
        <Stat label="Spread (before tax)" v={spread != null ? `${coins(spread)} (${pct(spread / bestOrder!)})` : '—'} />
        <Stat label="Insta-buys / week" v={units(q.buyMovingWeek)} />
        <Stat label="Insta-sells / week" v={units(q.sellMovingWeek)} />
        <Stat label="Sell offers" v={`${units(q.buyOrders)} · ${units(q.buyVolume)} units`} />
        <Stat label="Buy orders" v={`${units(q.sellOrders)} · ${units(q.sellVolume)} units`} />
        <Stat label="NPC sell price" v={coins(r.npc)} />
        <Stat label="Median 24h / 7d (buy)" v={`${coins(h?.med24Buy)} / ${coins(h?.med7Buy)}`} />
        <Stat label="Insta-buys / h: now vs weekly" v={a?.enough ? `${units(a.nowBuyH)} vs ${units(a.wkBuyH)}` : `not enough history · ${units(q.buyMovingWeek / 168)} wk`} />
        <Stat label="Insta-sells / h: now vs weekly" v={a?.enough ? `${units(a.nowSellH)} vs ${units(a.wkSellH)}` : `not enough history · ${units(q.sellMovingWeek / 168)} wk`} />
        <Stat label="Activity" v={a?.enough && a.activity != null ? `${a.activity.toFixed(2)}×${a.activity < 0.5 ? ' (dying)' : a.activity > 1.5 ? ' (hot)' : ''}` : '—'} />
        <Stat label="Order war (last hour)" v={a ? `${a.war} · bid ${a.bidChanges}× / ask ${a.askChanges}×` : '—'} />
        {events.length > 0 && <Stat label="Event-sensitive" v={events.map((e) => e.source + (e.active ? ' (active)' : '')).join(', ')} />}
      </div>

      <div className="card">
        <div className="tabs">
          {Object.keys(RANGES).map((k) => (
            <Link key={k} href={`${itemHref(id)}?range=${k}`} className={k === range ? 'active' : ''}>{k}</Link>
          ))}
          <span className="muted" style={{ marginLeft: 8, alignSelf: 'center', fontSize: 12 }}>
            {range === '24h' ? 'raw snapshots' : 'hourly averages'} · {price.length} points
          </span>
        </div>
        <ItemCharts price={price} vol={vol} />
      </div>

      <div className="grid2">
        <Book title="Sell offers (what you pay to insta-buy)" levels={r.offers} total={q.buyOrders} />
        <Book title="Buy orders (what you get when insta-selling)" levels={r.orders} total={q.sellOrders} />
      </div>

      <div className="card">
        <h2>Past spikes (last 30 days)</h2>
        {!h?.spikes.length ? <p className="muted">None detected in stored history.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th className="left">Start</th><th>Pre-spike median</th><th>Peak</th><th>Peak ×</th><th>Fell back after</th><th>Units bought (est.)</th><th>Coins spent (est.)</th></tr></thead>
            <tbody>{h.spikes.map((s) => (
              <tr key={s.start}>
                <td className="left">{new Date(s.start).toLocaleString()}</td>
                <td>{coins(s.base)}</td><td>{coins(s.peak)}</td><td>{s.peakMult.toFixed(2)}×</td>
                <td>{s.end ? hours(s.hours) : <span className="badge red">still elevated</span>}</td>
                <td>{units(s.unitsBought)}</td><td>{coins(s.coinsSpent)}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}

function Stat({ label, v }: { label: string; v: string }) {
  return <div className="stat"><span>{label}</span><b>{v}</b></div>;
}

function Book({ title, levels, total }: { title: string; levels: Level[]; total: number }) {
  let cum = 0;
  const shown = levels.reduce((s, l) => s + l.orders, 0);
  return (
    <div className="card">
      <h2>{title}</h2>
      <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
        {levels.length} price levels shown{shown < total ? ` (${shown} of ${total} orders; the API truncates the book)` : ''}
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>Price</th><th>Amount</th><th>Orders</th><th>Cumulative</th><th>Cumulative cost</th></tr></thead>
        <tbody>
          {levels.map((l, i) => {
            cum += l.amount;
            return (
              <tr key={i}><td>{coins(l.pricePerUnit)}</td><td>{units(l.amount)}</td><td>{l.orders}</td><td>{units(cum)}</td>
                <td>{coins(levels.slice(0, i + 1).reduce((s, x) => s + x.amount * x.pricePerUnit, 0))}</td></tr>
            );
          })}
          {!levels.length && <tr><td colSpan={5} className="left muted">Empty</td></tr>}
        </tbody>
      </table></div>
    </div>
  );
}
