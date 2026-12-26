'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import { ActivityBadge, WarBadge } from '@/components/Badges';
import { Filters, NumField } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { useShare, useTax } from '@/components/settings';
import { usePersisted } from '@/components/usePersisted';
import { coins, hours, itemHref, pct, units } from '@/lib/format';
import type { MarketRow } from '@/lib/market';

type Cand = MarketRow & {
  buyAt: number; sellAt: number; net: number; margin: number; stability: number | null;
  /** min(insta-sell rate, insta-buy rate): units/h you can both get filled on AND sell again */
  flipRate: number; score: number; reason: string | null;
};
type Pick = Cand & { qty: number; cost: number; fills: number; profit: number; sellBackH: number };

/** Order a little more than the expected fills, so faster-than-expected flow isn't missed. */
const FILL_BUFFER = 1.25;

export function OvernightClient({ rows }: { rows: MarketRow[] }) {
  const [tax, setTax] = useTax();
  const [share, setShare] = useShare();
  const [budget, setBudget] = usePersisted('o.budget', 150_000_000);
  const [hrs, setHrs] = usePersisted('o.hours', 8);
  const [maxItems, setMaxItems] = usePersisted('o.maxItems', 4);
  const [maxPct, setMaxPct] = usePersisted('o.maxPct', 40);
  const [minMargin, setMinMargin] = usePersisted('o.minMargin', 3);
  const [minActivity, setMinActivity] = usePersisted('o.minActivity', 0.7);
  const [maxMargin, setMaxMargin] = usePersisted('o.maxMargin', 100);

  const { ranked, excluded } = useMemo(() => {
    const t = tax / 100;
    const all: Cand[] = rows.map((r) => {
      const buyAt = r.bestOrder + 0.1;
      const sellAt = r.bestOffer - 0.1;
      const net = sellAt * (1 - t) - buyAt;
      const margin = net / buyAt;
      const stability = r.cv24 == null ? null : 1 / (1 + 10 * r.cv24);
      const reason =
        net <= 0 ? 'no margin'
        : r.spiked ? 'spiked'
        : r.events.length ? 'event item'
        : !r.enough || r.activity == null || r.nowSellH == null ? 'not enough history'
        : r.activity < minActivity ? `activity < ${minActivity}`
        : margin * 100 < minMargin ? `margin < ${minMargin}%`
        : maxMargin && margin * 100 > maxMargin ? `margin > ${maxMargin}%`
        : stability == null ? 'no 24 h price history'
        : null;
      // Insta-sellers fill the buy orders overnight, but the profit only exists once the units are sold again,
      // so rank on the slower of the two flows. Ranking on insta-sells alone favours one-sided dump markets
      // (e.g. millions of insta-sells per hour, almost no buyers: months to sell what fills overnight).
      const flipRate = Math.min(r.nowSellH ?? 0, r.nowBuyH ?? 0);
      const score = reason ? 0 : margin * flipRate * stability!;
      return { ...r, buyAt, sellAt, net, margin, stability, flipRate, score, reason };
    });
    const counts = new Map<string, number>();
    for (const c of all) if (c.reason && c.reason !== 'no margin') counts.set(c.reason, (counts.get(c.reason) ?? 0) + 1);
    return { ranked: all.filter((c) => !c.reason).sort((a, b) => b.score - a.score), excluded: [...counts.entries()].sort((a, b) => b[1] - a[1]) };
  }, [rows, tax, minMargin, minActivity, maxMargin]);

  const plan = useMemo(() => {
    const picks: Pick[] = [];
    let left = budget;
    const s = share / 100;
    for (const c of ranked) {
      if (picks.length >= maxItems) break;
      const cap = Math.min(budget * (maxPct / 100), left);
      // Fills you can expect while away, limited to what the sell side can absorb in the same time.
      const expected = c.flipRate * s * hrs;
      const qty = Math.floor(Math.min(cap / c.buyAt, Math.ceil(expected * FILL_BUFFER)));
      if (qty < 1) continue;
      const fills = Math.min(qty, expected);
      const buyH = c.nowBuyH ?? c.wkBuyH;
      picks.push({ ...c, qty, cost: qty * c.buyAt, fills, profit: fills * c.net, sellBackH: buyH > 0 ? fills / (buyH * s) : Infinity });
      left -= qty * c.buyAt;
    }
    return { picks, left };
  }, [ranked, budget, share, hrs, maxItems, maxPct]);

  const totalCost = plan.picks.reduce((a, p) => a + p.cost, 0);
  const totalProfit = plan.picks.reduce((a, p) => a + p.profit, 0);
  const filledCost = plan.picks.reduce((a, p) => a + p.fills * p.buyAt, 0);

  const pickCols: Column<Pick>[] = [
    { key: 'name', label: 'Item', align: 'left', value: (r) => r.name, render: (r) => <Link href={itemHref(r.id)}>{r.name}</Link> },
    { key: 'buyAt', label: 'Buy order price', value: (r) => r.buyAt, render: (r) => <b>{coins(r.buyAt)}</b>, title: 'Best buy order + 0.1 right now. Check it in game before placing' },
    { key: 'qty', label: 'Quantity', value: (r) => r.qty, render: (r) => <b>{units(r.qty)}</b> },
    { key: 'cost', label: 'Coins locked', value: (r) => r.cost, render: (r) => `${coins(r.cost)} (${pct(r.cost / budget, 0)})` },
    { key: 'fills', label: `Expected fills (${hrs} h)`, value: (r) => r.fills, render: (r) => units(r.fills), title: 'flip rate (slower side, current) × your share × hours' },
    { key: 'sellAt', label: 'Sell later @', value: (r) => r.sellAt, render: (r) => coins(r.sellAt) },
    { key: 'profit', label: 'Expected profit', value: (r) => r.profit, render: (r) => <span className="pos">{coins(r.profit)}</span>, title: 'fills × (sell price after tax − buy price), if the sell price holds' },
    { key: 'sellBackH', label: 'Time to sell fills', value: (r) => r.sellBackH, render: (r) => hours(r.sellBackH), title: 'At the current insta-buy rate × your share' },
    { key: 'margin', label: 'Margin', value: (r) => r.margin, render: (r) => pct(r.margin) },
    { key: 'war', label: 'Order war', align: 'left', value: (r) => Math.max(r.bidChanges, r.askChanges), render: (r) => <WarBadge war={r.war} bid={r.bidChanges} ask={r.askChanges} /> },
  ];
  const candCols: Column<Cand>[] = [
    { key: 'name', label: 'Item', align: 'left', value: (r) => r.name, render: (r) => <Link href={itemHref(r.id)}>{r.name}</Link> },
    { key: 'score', label: 'Score', value: (r) => r.score, render: (r) => units(r.score) },
    { key: 'margin', label: 'Margin', value: (r) => r.margin, render: (r) => pct(r.margin) },
    { key: 'flipRate', label: 'Flip rate /h', value: (r) => r.flipRate, render: (r) => units(r.flipRate), title: 'min(insta-sells /h, insta-buys /h), current' },
    { key: 'nowSellH', label: 'Insta-sells /h (now)', value: (r) => r.nowSellH, render: (r) => units(r.nowSellH) },
    { key: 'nowBuyH', label: 'Insta-buys /h (now)', value: (r) => r.nowBuyH, render: (r) => units(r.nowBuyH) },
    { key: 'stability', label: 'Stability', value: (r) => r.stability, render: (r) => (r.stability == null ? '—' : r.stability.toFixed(2)), title: '1 ÷ (1 + 10 × CV of hourly prices, 24 h)' },
    { key: 'cv24', label: 'Price CV 24h', value: (r) => r.cv24, render: (r) => pct(r.cv24) },
    { key: 'activity', label: 'Activity', align: 'left', value: (r) => r.activity, render: (r) => <ActivityBadge activity={r.activity} enough={r.enough} historyH={r.historyH} /> },
    { key: 'war', label: 'Order war', align: 'left', value: (r) => Math.max(r.bidChanges, r.askChanges), render: (r) => <WarBadge war={r.war} bid={r.bidChanges} ask={r.askChanges} /> },
    { key: 'buyAt', label: 'Buy order @', value: (r) => r.buyAt, render: (r) => coins(r.buyAt) },
  ];

  return (
    <>
      <Filters>
        <NumField label="Budget" value={budget} onChange={setBudget} step={1_000_000} suffix={coins(budget)} />
        <NumField label="Hours away" value={hrs} onChange={setHrs} step={1} suffix="hours" />
        <NumField label="Max items" value={maxItems} onChange={setMaxItems} />
        <NumField label="Max per item" value={maxPct} onChange={setMaxPct} step={5} suffix="% of budget" />
        <NumField label="Your share of volume" value={share} onChange={setShare} step={5} suffix="%" />
        <NumField label="Tax" value={tax} onChange={setTax} step={0.05} suffix="%" />
        <NumField label="Min margin" value={minMargin} onChange={setMinMargin} step={0.5} suffix="%" />
        <NumField label="Max margin" value={maxMargin} onChange={setMaxMargin} step={10} suffix="% (0 = off)" />
        <NumField label="Min activity" value={minActivity} onChange={setMinActivity} step={0.1} suffix="× weekly rate" />
      </Filters>

      <div className="card">
        <h2>Suggested allocation</h2>
        {plan.picks.length ? (
          <>
            <div className="summary">
              <div><span>Coins in buy orders</span><b>{coins(totalCost)}</b></div>
              <div><span>Expected to fill</span><b>{coins(filledCost)}</b></div>
              <div><span>Expected profit (after selling)</span><b className="pos">{coins(totalProfit)}</b></div>
              <div><span>Return on filled coins</span><b>{filledCost ? pct(totalProfit / filledCost) : '—'}</b></div>
              <div><span>Budget left over</span><b>{coins(plan.left)}</b></div>
            </div>
            <DataTable rows={plan.picks} columns={pickCols} rowKey={(r) => r.id} initialSort="profit" />
            <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
              Quantity is capped at {FILL_BUFFER}× the expected fills, so coins don&apos;t sit in orders that won&apos;t fill; unfilled
              buy orders keep their coins. Expected profit assumes you sell the filled units later at today&apos;s sell-offer price. The
              current rate is extrapolated from the last hour, and overnight flow is usually slower than evening flow.
            </p>
          </>
        ) : (
          <p className="muted">
            No item passes all the filters right now.
            {ranked.length === 0 && excluded.some(([r]) => r === 'not enough history' || r === 'no 24 h price history') &&
              ' Most items still lack recent history (need ≥ 2 h of snapshots without gaps, plus ≥ 3 h of hourly prices). Leave the poller running.'}
          </p>
        )}
      </div>

      {excluded.length > 0 && (
        <p className="muted" style={{ fontSize: 12.5 }}>
          Excluded: {excluded.map(([r, n]) => `${n} ${r}`).join(' · ')}
        </p>
      )}

      <h2 style={{ marginTop: 18 }}>All ranked candidates</h2>
      <DataTable rows={ranked} columns={candCols} rowKey={(r) => r.id} initialSort="score" pageSize={50} empty="No candidates yet." />
    </>
  );
}
