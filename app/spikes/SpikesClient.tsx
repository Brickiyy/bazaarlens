'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Filters, NumField, SelectField, TextFilter } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { usePersisted } from '@/components/usePersisted';
import { coins, itemHref, pct, units } from '@/lib/format';

export type SpikeRow = {
  id: string;
  name: string;
  instaBuy: number | null;
  instaSell: number | null;
  med24Buy: number | null;
  med7Buy: number | null;
  med24Sell: number | null;
  med7Sell: number | null;
  hours7d: number;
  boughtWeek: number;
  offerCount: number;
};

type Calc = SpikeRow & { b24: number | null; b7: number | null; s24: number | null; s7: number | null; worst: number | null; flagged: boolean };

const above = (cur: number | null, med: number | null) => (cur != null && med != null && med > 0 ? cur / med - 1 : null);

export function SpikesClient({ rows }: { rows: SpikeRow[] }) {
  const [threshold, setThreshold] = usePersisted('s.threshold', 30);
  const [basis, setBasis] = usePersisted<'24h' | '7d' | 'either'>('s.basis', 'either');
  const [side, setSide] = usePersisted<'buy' | 'sell' | 'either'>('s.side', 'buy');
  const [minHours, setMinHours] = usePersisted('s.minHours', 6);
  const [minDemand, setMinDemand] = usePersisted('s.minDemand', 0);
  const [text, setText] = useState('');

  const calc = useMemo<Calc[]>(() => {
    const t = threshold / 100;
    return rows.map((r) => {
      const b24 = above(r.instaBuy, r.med24Buy), b7 = above(r.instaBuy, r.med7Buy);
      const s24 = above(r.instaSell, r.med24Sell), s7 = above(r.instaSell, r.med7Sell);
      const pick = (a: number | null, b: number | null) => (basis === '24h' ? [a] : basis === '7d' ? [b] : [a, b]);
      const cands = [
        ...(side !== 'sell' ? pick(b24, b7) : []),
        ...(side !== 'buy' ? pick(s24, s7) : []),
      ].filter((x): x is number => x != null);
      const worst = cands.length ? Math.max(...cands) : null;
      return { ...r, b24, b7, s24, s7, worst, flagged: worst != null && worst > t };
    });
  }, [rows, threshold, basis, side]);

  const filtered = useMemo(() => {
    const needle = text.toLowerCase();
    return calc.filter((r) => r.flagged && r.hours7d >= minHours && r.boughtWeek >= minDemand &&
      (!needle || r.name.toLowerCase().includes(needle) || r.id.toLowerCase().includes(needle)));
  }, [calc, minHours, minDemand, text]);

  const pc = (v: number | null) => <span className={v != null && v > threshold / 100 ? 'neg' : ''}>{v == null ? '—' : (v > 0 ? '+' : '') + pct(v)}</span>;
  const columns: Column<Calc>[] = [
    { key: 'name', label: 'Item', align: 'left', value: (r) => r.name, render: (r) => <Link href={itemHref(r.id)}>{r.name}</Link> },
    { key: 'label', label: 'Verdict', align: 'left', value: (r) => r.worst,
      render: () => <span className="badge red">likely manipulated: don&apos;t buy into this</span> },
    { key: 'worst', label: 'Max above median', value: (r) => r.worst, render: (r) => pc(r.worst) },
    { key: 'instaBuy', label: 'Insta-buy now', value: (r) => r.instaBuy, render: (r) => coins(r.instaBuy) },
    { key: 'med24Buy', label: 'Median 24h', value: (r) => r.med24Buy, render: (r) => coins(r.med24Buy) },
    { key: 'b24', label: 'vs 24h', value: (r) => r.b24, render: (r) => pc(r.b24) },
    { key: 'med7Buy', label: 'Median 7d', value: (r) => r.med7Buy, render: (r) => coins(r.med7Buy) },
    { key: 'b7', label: 'vs 7d', value: (r) => r.b7, render: (r) => pc(r.b7) },
    { key: 'instaSell', label: 'Insta-sell now', value: (r) => r.instaSell, render: (r) => coins(r.instaSell) },
    { key: 's24', label: 'Sell vs 24h', value: (r) => r.s24, render: (r) => pc(r.s24) },
    { key: 's7', label: 'Sell vs 7d', value: (r) => r.s7, render: (r) => pc(r.s7) },
    { key: 'offerCount', label: 'Sell offers', value: (r) => r.offerCount },
    { key: 'boughtWeek', label: 'Insta-buys /wk', value: (r) => r.boughtWeek, render: (r) => units(r.boughtWeek) },
    { key: 'hours7d', label: 'History (h)', value: (r) => r.hours7d, title: 'Hours of stored history in the last 7 days' },
  ];

  return (
    <>
      <Filters>
        <NumField label="Flag if above median by" value={threshold} onChange={setThreshold} step={5} suffix="%" />
        <SelectField label="Median" value={basis} onChange={setBasis} options={[['either', '24h or 7d'], ['24h', '24h'], ['7d', '7d']]} />
        <SelectField label="Price side" value={side} onChange={setSide} options={[['buy', 'Insta-buy (what you pay)'], ['sell', 'Insta-sell'], ['either', 'Either']]} />
        <NumField label="Min history" value={minHours} onChange={setMinHours} suffix="hours" />
        <NumField label="Min insta-buys / wk" value={minDemand} onChange={setMinDemand} step={100} />
        <TextFilter value={text} onChange={setText} />
      </Filters>
      <DataTable rows={filtered} columns={columns} rowKey={(r) => r.id} initialSort="worst" />
    </>
  );
}
