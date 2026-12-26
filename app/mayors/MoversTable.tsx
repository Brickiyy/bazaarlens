'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import { Filters, NumField } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { usePersisted } from '@/components/usePersisted';
import { coins, itemHref, pct, units } from '@/lib/format';
import type { MayorEffect } from '@/lib/mayors';

export function MoversTable({ rows, mayor }: { rows: MayorEffect[]; mayor: string }) {
  const [minChange, setMinChange] = usePersisted('mv.minChange', 10);
  const [minVol, setMinVol] = usePersisted('mv.minVol', 1000);
  const filtered = useMemo(() => rows.filter((r) => Math.abs(r.change) * 100 >= minChange && r.wkVolume >= minVol), [rows, minChange, minVol]);
  const columns: Column<MayorEffect>[] = [
    { key: 'name', label: 'Item', align: 'left', value: (r) => r.name, render: (r) => <Link href={itemHref(r.id)}>{r.name}</Link> },
    { key: 'change', label: `Under ${mayor} vs overall`, value: (r) => r.change, render: (r) => <b className={r.change > 0 ? 'pos' : 'neg'}>{r.change > 0 ? '+' : ''}{pct(r.change)}</b> },
    { key: 'avgUnder', label: `Avg under ${mayor}`, value: (r) => r.avgUnder, render: (r) => coins(r.avgUnder) },
    { key: 'avgOverall', label: 'Avg overall', value: (r) => r.avgOverall, render: (r) => coins(r.avgOverall) },
    { key: 'current', label: 'Insta-buy now', value: (r) => r.current, render: (r) => coins(r.current) },
    { key: 'wkVolume', label: 'Volume /wk', value: (r) => r.wkVolume, render: (r) => units(r.wkVolume) },
    { key: 'hoursUnder', label: 'Hours of data', value: (r) => r.hoursUnder },
  ];
  return (
    <>
      <Filters>
        <NumField label="Min expected change" value={minChange} onChange={setMinChange} step={5} suffix="%" />
        <NumField label="Min volume / week" value={minVol} onChange={setMinVol} step={1000} />
      </Filters>
      <DataTable rows={filtered} columns={columns} rowKey={(r) => r.id} initialSort="change" />
    </>
  );
}
