'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Filters, NumField, SelectField, TextFilter } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { usePersisted } from '@/components/usePersisted';
import { coins, itemHref, pct, units } from '@/lib/format';

export type NpcRow = {
  id: string;
  name: string;
  npc: number;
  instaBuy: number | null;
  unitsBelowNpc: number;
  profitBelowNpc: number;
  bestOrder: number | null;
  ordersAtTop: number;
  soldWeek: number;
  boughtWeek: number;
};

type Calc = NpcRow & { instaProfit: number | null; orderAt: number | null; orderProfit: number | null; orderProfitH: number | null };

export function NpcClient({ rows }: { rows: NpcRow[] }) {
  const [mode, setMode] = usePersisted<'insta' | 'order' | 'either'>('n.mode', 'either');
  const [minProfit, setMinProfit] = usePersisted('n.minProfit', 1);
  const [text, setText] = useState('');

  const calc = useMemo<Calc[]>(() => rows.map((r) => {
    const orderAt = r.bestOrder != null ? r.bestOrder + 0.1 : null;
    const orderProfit = orderAt != null ? r.npc - orderAt : null;
    return {
      ...r,
      instaProfit: r.instaBuy != null ? r.npc - r.instaBuy : null,
      orderAt,
      orderProfit,
      orderProfitH: orderProfit != null ? orderProfit * (r.soldWeek / 168) : null,
    };
  }), [rows]);

  const filtered = useMemo(() => {
    const needle = text.toLowerCase();
    const ok = (v: number | null) => v != null && v >= minProfit && v > 0;
    return calc.filter((r) =>
      (mode === 'insta' ? ok(r.instaProfit) : mode === 'order' ? ok(r.orderProfit) : ok(r.instaProfit) || ok(r.orderProfit)) &&
      (!needle || r.name.toLowerCase().includes(needle) || r.id.toLowerCase().includes(needle)));
  }, [calc, mode, minProfit, text]);

  const cls = (v: number | null) => (v == null ? '' : v > 0 ? 'pos' : 'neg');
  const columns: Column<Calc>[] = [
    { key: 'name', label: 'Item', align: 'left', value: (r) => r.name, render: (r) => <Link href={itemHref(r.id)}>{r.name}</Link> },
    { key: 'npc', label: 'NPC pays', value: (r) => r.npc, render: (r) => coins(r.npc) },
    { key: 'instaBuy', label: 'Insta-buy', value: (r) => r.instaBuy, render: (r) => coins(r.instaBuy) },
    { key: 'instaProfit', label: 'Insta profit / unit', value: (r) => r.instaProfit, render: (r) => <span className={cls(r.instaProfit)}>{coins(r.instaProfit)}</span> },
    { key: 'instaPct', label: 'Insta ROI', value: (r) => (r.instaProfit != null && r.instaBuy ? r.instaProfit / r.instaBuy : null), render: (r) => (r.instaProfit != null && r.instaBuy ? pct(r.instaProfit / r.instaBuy) : '—') },
    { key: 'unitsBelowNpc', label: 'Units below NPC', value: (r) => r.unitsBelowNpc, render: (r) => units(r.unitsBelowNpc), title: 'Visible sell offers priced below the NPC price' },
    { key: 'profitBelowNpc', label: 'Profit if bought out', value: (r) => r.profitBelowNpc, render: (r) => coins(r.profitBelowNpc) },
    { key: 'orderAt', label: 'Buy order @', value: (r) => r.orderAt, render: (r) => coins(r.orderAt) },
    { key: 'orderProfit', label: 'Order profit / unit', value: (r) => r.orderProfit, render: (r) => <span className={cls(r.orderProfit)}>{coins(r.orderProfit)}</span> },
    { key: 'soldWeek', label: 'Insta-sells /wk', value: (r) => r.soldWeek, render: (r) => units(r.soldWeek), title: 'How fast buy orders get filled' },
    { key: 'orderProfitH', label: 'Order profit /h (est.)', value: (r) => r.orderProfitH, render: (r) => coins(r.orderProfitH), title: 'If you captured every insta-sell (you won\'t; you compete with other orders)' },
    { key: 'ordersAtTop', label: 'Orders at top bid', value: (r) => r.ordersAtTop },
  ];

  return (
    <>
      <Filters>
        <SelectField label="Route" value={mode} onChange={setMode} options={[['either', 'Either'], ['insta', 'Insta-buy only'], ['order', 'Buy order only']]} />
        <NumField label="Min profit / unit" value={minProfit} onChange={setMinProfit} step={0.5} />
        <TextFilter value={text} onChange={setText} />
      </Filters>
      <DataTable rows={filtered} columns={columns} rowKey={(r) => r.id} initialSort={mode === 'order' ? 'orderProfitH' : 'profitBelowNpc'} />
    </>
  );
}
