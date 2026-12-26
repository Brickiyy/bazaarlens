'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ActivityBadge, EventBadges, RateCell, WarBadge } from '@/components/Badges';
import { CheckField, Filters, NumField, SelectField, TextFilter } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { pickRates, useHideEvents, useRateMode, useShare, useTax } from '@/components/settings';
import { usePersisted } from '@/components/usePersisted';
import { coins, itemHref, pct, units } from '@/lib/format';
import type { MarketRow } from '@/lib/market';

type Calc = MarketRow & {
  buyAt: number; sellAt: number; net: number; margin: number; unitsH: number; fallback: boolean;
  profitH: number; affordable: number; myProfitH: number; vsMedian: number | null;
};

const STEP = 0.1;

export function MarginClient({ rows }: { rows: MarketRow[] }) {
  const [tax, setTax] = useTax();
  const [share, setShare] = useShare();
  const [rateMode, setRateMode] = useRateMode();
  const [hideEvents, setHideEvents] = useHideEvents();
  const [budget, setBudget] = usePersisted('m2.budget', 150_000_000);
  const [minVol, setMinVol] = usePersisted('m2.minVol', 20);
  const [minMargin, setMinMargin] = usePersisted('m2.minMargin', 0.5);
  const [maxMargin, setMaxMargin] = usePersisted('m2.maxMargin', 100);
  const [hideSpiked, setHideSpiked] = usePersisted('m2.hideSpiked', true);
  const [hideDying, setHideDying] = usePersisted('m2.hideDying', false);
  const [text, setText] = useState('');

  const calc = useMemo<Calc[]>(() => {
    const t = tax / 100;
    return rows.map((r) => {
      const buyAt = r.bestOrder + STEP;
      const sellAt = r.bestOffer - STEP;
      const net = sellAt * (1 - t) - buyAt;
      const { buyH, sellH, fallback } = pickRates(r, rateMode);
      const unitsH = Math.min(buyH, sellH);
      return {
        ...r, buyAt, sellAt, net, margin: net / buyAt, unitsH, fallback, profitH: net * unitsH,
        affordable: Math.floor(budget / buyAt),
        myProfitH: net * unitsH * (share / 100),
        vsMedian: r.med7Buy && r.hours7d >= 6 ? sellAt / r.med7Buy - 1 : null,
      };
    });
  }, [rows, tax, budget, share, rateMode]);

  const filtered = useMemo(() => {
    const needle = text.toLowerCase();
    return calc.filter((r) =>
      r.net > 0 &&
      r.affordable >= 1 &&
      r.unitsH >= minVol &&
      r.margin * 100 >= minMargin &&
      (!maxMargin || r.margin * 100 <= maxMargin) &&
      (!hideSpiked || !r.spiked) &&
      (!hideEvents || !r.events.length) &&
      (!hideDying || r.activity == null || r.activity >= 0.5) &&
      (!needle || r.name.toLowerCase().includes(needle) || r.id.toLowerCase().includes(needle)));
  }, [calc, minVol, minMargin, maxMargin, hideSpiked, hideEvents, hideDying, text]);

  const columns: Column<Calc>[] = [
    { key: 'name', label: 'Item', align: 'left', value: (r) => r.name,
      render: (r) => <><Link href={itemHref(r.id)}>{r.name}</Link>{r.spiked && <> <span className="badge red" title="Insta-buy price >30% above its 7-day median">spiked</span></>}<EventBadges events={r.events} /></> },
    { key: 'buyAt', label: 'Buy order @', value: (r) => r.buyAt, render: (r) => coins(r.buyAt), title: 'Best buy order + 0.1' },
    { key: 'sellAt', label: 'Sell offer @', value: (r) => r.sellAt, render: (r) => coins(r.sellAt), title: 'Best sell offer − 0.1' },
    { key: 'net', label: 'Net / unit', value: (r) => r.net, render: (r) => <span className="pos">{coins(r.net)}</span> },
    { key: 'margin', label: 'Margin', value: (r) => r.margin, render: (r) => pct(r.margin) },
    { key: 'nowSellH', label: 'Insta-sells /h (now)', value: (r) => (r.enough ? r.nowSellH : null),
      render: (r) => <RateCell now={r.nowSellH} six={r.sell6hH} week={r.wkSellH} enough={r.enough} />, title: 'People selling into buy orders right now: this fills YOUR buy order' },
    { key: 'nowBuyH', label: 'Insta-buys /h (now)', value: (r) => (r.enough ? r.nowBuyH : null),
      render: (r) => <RateCell now={r.nowBuyH} six={r.buy6hH} week={r.wkBuyH} enough={r.enough} />, title: 'People buying from sell offers right now: this fills YOUR sell offer' },
    { key: 'activity', label: 'Activity', align: 'left', value: (r) => (r.enough ? r.activity : null),
      render: (r) => <ActivityBadge activity={r.activity} enough={r.enough} historyH={r.historyH} />, title: 'Current rate ÷ weekly average rate (slower side)' },
    { key: 'unitsH', label: 'Units /h', value: (r) => r.unitsH,
      render: (r) => <span title={r.fallback ? 'Weekly average (not enough recent history for a current estimate)' : undefined}>{units(r.unitsH)}{r.fallback && <small> wk</small>}</span> },
    { key: 'profitH', label: 'Market profit /h', value: (r) => r.profitH, render: (r) => coins(r.profitH), title: 'net × units/h: if you captured ALL of the market\'s volume (nobody does)' },
    { key: 'myProfitH', label: `Your profit /h (${share}%)`, value: (r) => r.myProfitH, render: (r) => <b>{coins(r.myProfitH)}</b>, title: 'Market profit/h × your share setting' },
    { key: 'war', label: 'Order war', align: 'left', value: (r) => Math.max(r.bidChanges, r.askChanges),
      render: (r) => <WarBadge war={r.war} bid={r.bidChanges} ask={r.askChanges} />, title: 'How often the top price changed in the last hour. High = you will be outbid constantly' },
    { key: 'affordable', label: 'Units budget buys', value: (r) => r.affordable, render: (r) => units(r.affordable) },
    { key: 'boughtWeek', label: 'Insta-buys /wk', value: (r) => r.boughtWeek, render: (r) => units(r.boughtWeek), title: 'buyMovingWeek (lagging 7-day total)' },
    { key: 'soldWeek', label: 'Insta-sells /wk', value: (r) => r.soldWeek, render: (r) => units(r.soldWeek), title: 'sellMovingWeek (lagging 7-day total)' },
    { key: 'med7Buy', label: 'Median sell offer 7d', value: (r) => r.med7Buy, render: (r) => coins(r.med7Buy), title: 'Median insta-buy price over your stored history' },
    { key: 'vsMedian', label: 'Your sell vs median', value: (r) => r.vsMedian,
      render: (r) => <span className={r.vsMedian != null && r.vsMedian > 0.1 ? 'neg' : ''}>{r.vsMedian == null ? '—' : (r.vsMedian > 0 ? '+' : '') + pct(r.vsMedian)}</span>,
      title: 'Positive = you would be listing above the usual price' },
    { key: 'ordersAtTop', label: 'Orders at top bid', value: (r) => r.ordersAtTop, title: 'Competing buy orders sitting at the best buy-order price' },
    { key: 'offersAtTop', label: 'Offers at top ask', value: (r) => r.offersAtTop, title: 'Competing sell offers sitting at the best sell-offer price' },
  ];

  return (
    <>
      <Filters>
        <SelectField label="Volume source" value={rateMode} onChange={setRateMode}
          options={[['now', 'Current rate (last 1 h)'], ['week', 'Weekly average']]} />
        <NumField label="Tax" value={tax} onChange={setTax} step={0.05} suffix="% on selling" />
        <NumField label="Budget" value={budget} onChange={setBudget} step={1_000_000} suffix={coins(budget)} />
        <NumField label="Min units / h" value={minVol} onChange={setMinVol} />
        <NumField label="Min margin" value={minMargin} onChange={setMinMargin} step={0.5} suffix="%" />
        <NumField label="Max margin" value={maxMargin} onChange={setMaxMargin} step={10} suffix="% (0 = off): huge spreads are usually dead markets"
          title="A 300%+ spread that nobody closes usually means the volume is not happening at these prices" />
        <NumField label="Your share of volume" value={share} onChange={setShare} step={5} suffix="% of the market you expect to fill" />
        <TextFilter value={text} onChange={setText} />
        <CheckField label="Hide spiked" value={hideSpiked} onChange={setHideSpiked} />
        <CheckField label="Hide event items" value={hideEvents} onChange={setHideEvents} />
        <CheckField label="Hide dying (< 0.5×)" value={hideDying} onChange={setHideDying} />
      </Filters>
      <DataTable rows={filtered} columns={columns} rowKey={(r) => r.id} initialSort="myProfitH" />
    </>
  );
}
