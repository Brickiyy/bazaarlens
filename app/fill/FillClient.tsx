'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ActivityBadge, EventBadges, WarBadge } from '@/components/Badges';
import { CheckField, Filters, NumField, SelectField, TextFilter } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { pickRates, useHideEvents, useRateMode, useShare, useTax } from '@/components/settings';
import { usePersisted } from '@/components/usePersisted';
import { coins, hours, itemHref, pct, units } from '@/lib/format';
import type { MarketRow } from '@/lib/market';

type Calc = MarketRow & {
  buyAt: number; sellAt: number; net: number; margin: number; qty: number; cost: number;
  buyFillH: number; sellFillH: number; roundTripH: number; profit: number; profitPerH: number; fallback: boolean;
};

export function FillClient({ rows }: { rows: MarketRow[] }) {
  const [tax, setTax] = useTax();
  const [share, setShare] = useShare();
  const [rateMode, setRateMode] = useRateMode();
  const [hideEvents, setHideEvents] = useHideEvents();
  const [sizeMode, setSizeMode] = usePersisted<'units' | 'coins'>('f.sizeMode', 'coins');
  const [size, setSize] = usePersisted('f.size', 10_000_000);
  const [maxHours, setMaxHours] = usePersisted('f.maxHours', 0);
  const [minMargin, setMinMargin] = usePersisted('f.minMargin', 0.5);
  const [maxMargin, setMaxMargin] = usePersisted('f.maxMargin', 100);
  const [text, setText] = useState('');

  const calc = useMemo<Calc[]>(() => {
    const t = tax / 100;
    const s = share / 100;
    return rows.map((r) => {
      const buyAt = r.bestOrder + 0.1;
      const sellAt = r.bestOffer - 0.1;
      const net = sellAt * (1 - t) - buyAt;
      const qty = sizeMode === 'units' ? Math.max(0, Math.floor(size)) : Math.floor(size / buyAt);
      const { buyH, sellH, fallback } = pickRates(r, rateMode);
      // Buy order is filled by insta-SELLERS; sell offer by insta-BUYERS.
      const buyFillH = sellH > 0 ? qty / (sellH * s) : Infinity;
      const sellFillH = buyH > 0 ? qty / (buyH * s) : Infinity;
      const roundTripH = buyFillH + sellFillH;
      const profit = qty * net;
      return { ...r, buyAt, sellAt, net, margin: net / buyAt, qty, cost: qty * buyAt, buyFillH, sellFillH, roundTripH, profit,
        profitPerH: roundTripH > 0 && Number.isFinite(roundTripH) ? profit / roundTripH : 0, fallback };
    });
  }, [rows, tax, share, rateMode, sizeMode, size]);

  const filtered = useMemo(() => {
    const needle = text.toLowerCase();
    return calc.filter((r) => r.qty >= 1 && r.net > 0 && r.margin * 100 >= minMargin &&
      (!maxMargin || r.margin * 100 <= maxMargin) &&
      (!maxHours || r.roundTripH <= maxHours) &&
      (!hideEvents || !r.events.length) &&
      (!needle || r.name.toLowerCase().includes(needle) || r.id.toLowerCase().includes(needle)));
  }, [calc, minMargin, maxMargin, maxHours, hideEvents, text]);

  const fh = (h: number, fb: boolean) => <span title={fb ? 'Based on the weekly average: not enough recent history' : undefined}>{hours(h)}{fb && <small> wk</small>}</span>;
  const columns: Column<Calc>[] = [
    { key: 'name', label: 'Item', align: 'left', value: (r) => r.name, render: (r) => <><Link href={itemHref(r.id)}>{r.name}</Link><EventBadges events={r.events} /></> },
    { key: 'qty', label: 'Quantity', value: (r) => r.qty, render: (r) => units(r.qty) },
    { key: 'cost', label: 'Cost', value: (r) => r.cost, render: (r) => coins(r.cost) },
    { key: 'buyAt', label: 'Buy order @', value: (r) => r.buyAt, render: (r) => coins(r.buyAt) },
    { key: 'sellAt', label: 'Sell offer @', value: (r) => r.sellAt, render: (r) => coins(r.sellAt) },
    { key: 'margin', label: 'Margin', value: (r) => r.margin, render: (r) => pct(r.margin) },
    { key: 'buyFillH', label: 'Buy order fills in', value: (r) => r.buyFillH, render: (r) => fh(r.buyFillH, r.fallback) },
    { key: 'sellFillH', label: 'Sell offer fills in', value: (r) => r.sellFillH, render: (r) => fh(r.sellFillH, r.fallback) },
    { key: 'roundTripH', label: 'Round trip', value: (r) => r.roundTripH, render: (r) => <b>{hours(r.roundTripH)}</b> },
    { key: 'profit', label: 'Profit', value: (r) => r.profit, render: (r) => <span className="pos">{coins(r.profit)}</span> },
    { key: 'profitPerH', label: 'Profit / hour of round trip', value: (r) => r.profitPerH, render: (r) => coins(r.profitPerH) },
    { key: 'war', label: 'Order war', align: 'left', value: (r) => Math.max(r.bidChanges, r.askChanges), render: (r) => <WarBadge war={r.war} bid={r.bidChanges} ask={r.askChanges} /> },
    { key: 'activity', label: 'Activity', align: 'left', value: (r) => (r.enough ? r.activity : null), render: (r) => <ActivityBadge activity={r.activity} enough={r.enough} historyH={r.historyH} /> },
  ];

  return (
    <>
      <Filters>
        <SelectField label="Order size in" value={sizeMode} onChange={setSizeMode} options={[['coins', 'Coins'], ['units', 'Units']]} />
        <NumField label={sizeMode === 'coins' ? 'Order size (coins)' : 'Order size (units)'} value={size} onChange={setSize}
          step={sizeMode === 'coins' ? 1_000_000 : 64} suffix={sizeMode === 'coins' ? coins(size) : 'units'} />
        <NumField label="Your share of volume" value={share} onChange={setShare} step={5} suffix="%" />
        <SelectField label="Volume source" value={rateMode} onChange={setRateMode} options={[['now', 'Current rate (last 1 h)'], ['week', 'Weekly average']]} />
        <NumField label="Tax" value={tax} onChange={setTax} step={0.05} suffix="%" />
        <NumField label="Min margin" value={minMargin} onChange={setMinMargin} step={0.5} suffix="%" />
        <NumField label="Max margin" value={maxMargin} onChange={setMaxMargin} step={10} suffix="% (0 = off)" />
        <NumField label="Max round trip" value={maxHours} onChange={setMaxHours} step={1} suffix={maxHours ? 'hours' : 'no limit'} />
        <TextFilter value={text} onChange={setText} />
        <CheckField label="Hide event items" value={hideEvents} onChange={setHideEvents} />
      </Filters>
      <DataTable rows={filtered} columns={columns} rowKey={(r) => r.id} initialSort="profitPerH" />
    </>
  );
}
