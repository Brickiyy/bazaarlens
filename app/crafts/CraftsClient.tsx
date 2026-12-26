'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { CheckField, Filters, NumField, SelectField, TextFilter } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { useTax } from '@/components/settings';
import { usePersisted } from '@/components/usePersisted';
import { ahNet } from '@/lib/ahTax';
import type { CraftRow } from '@/lib/crafts';
import { coins, hours, pct, units } from '@/lib/format';

export type CraftSummary = Omit<CraftRow, 'materials'> & { nMaterials: number; ahMaterials: number };
type Calc = CraftSummary & { cost: number | null; revenue: number | null; profit: number | null; margin: number | null };

export function CraftsClient({ rows }: { rows: CraftSummary[] }) {
  const [tax] = useTax();
  const [mode, setMode] = usePersisted<'insta' | 'order'>('c.mode', 'insta');
  const [feeMult, setFeeMult] = usePersisted('c.ahFeeMult', 1);
  const [minProfit, setMinProfit] = usePersisted('c.minProfit', 10_000);
  const [minMargin, setMinMargin] = usePersisted('c.minMargin', 5);
  const [minVol, setMinVol] = usePersisted('c.minVolH', 1);
  const [maxCost, setMaxCost] = usePersisted('c.maxCost', 0);
  const [bazaarOnly, setBazaarOnly] = usePersisted('c.bazaarOnly', false);
  const [hideForge, setHideForge] = usePersisted('c.hideForge', false);
  const [hideLowConf, setHideLowConf] = usePersisted('c.hideLowConf', true);
  const [hidePumped, setHidePumped] = usePersisted('c.hidePumped', true);
  const [text, setText] = useState('');

  const calc = useMemo<Calc[]>(() => rows.map((r) => {
    const cost = mode === 'insta' ? r.costInsta : r.costOrder;
    const unitNet = r.outValue == null ? null : r.outSource === 'ah' ? ahNet(r.outValue, feeMult) : r.outValue * (1 - tax / 100);
    const revenue = unitNet == null ? null : unitNet * r.count;
    const profit = cost != null && revenue != null ? revenue - cost : null;
    return { ...r, cost, revenue, profit, margin: profit != null && cost ? profit / cost : null };
  }), [rows, mode, tax, feeMult]);

  const filtered = useMemo(() => {
    const needle = text.toLowerCase();
    return calc.filter((r) => r.profit != null && r.profit >= minProfit &&
      r.margin != null && r.margin * 100 >= minMargin &&
      (r.outVolumeH ?? 0) >= minVol &&
      (!maxCost || (r.cost ?? Infinity) <= maxCost) &&
      (!bazaarOnly || r.bazaarOnly) &&
      (!hideForge || r.kind !== 'forge') &&
      (!hideLowConf || (!r.outLowConfidence)) &&
      (!hidePumped || !r.outPumped) &&
      (!needle || r.name.toLowerCase().includes(needle) || r.output.toLowerCase().includes(needle)));
  }, [calc, minProfit, minMargin, minVol, maxCost, bazaarOnly, hideForge, hideLowConf, hidePumped, text]);

  const columns: Column<Calc>[] = [
    { key: 'name', label: 'Output', align: 'left', value: (r) => r.name,
      render: (r) => <><Link href={`/crafts/${r.idx}`}>{r.name}</Link>{r.count > 1 && <small> ×{r.count}</small>}
        {r.kind === 'forge' && <> <span className="badge amber" title="Forge recipe">forge {hours((r.duration ?? 0) / 3600)}</span></>}
        {r.outPumped && <> <span className="badge red" title="Output sells >30% above its 7-day median: likely a pump, the profit may vanish">pumped</span></>}
        {r.pumpedMaterials.length > 0 && <> <span className="badge amber" title={`Pumped right now: ${r.pumpedMaterials.join(', ')}`}>pricey input</span></>}</> },
    { key: 'requirement', label: 'Requirement', align: 'left', value: (r) => r.requirement ?? '', render: (r) => <small>{r.requirement ?? '—'}</small> },
    { key: 'nMaterials', label: 'Materials', value: (r) => r.nMaterials,
      render: (r) => <span title={r.ahMaterials ? `${r.ahMaterials} priced from AH medians` : 'all bazaar'}>{r.nMaterials}{r.ahMaterials > 0 && <small> ({r.ahMaterials} AH)</small>}</span> },
    { key: 'cost', label: mode === 'insta' ? 'Cost (insta-buy)' : 'Cost (buy orders)', value: (r) => r.cost, render: (r) => coins(r.cost) },
    { key: 'revenue', label: 'Output after tax', value: (r) => r.revenue,
      render: (r) => <span title={`${r.outSource === 'ah' ? 'AH median of recent sales' : 'bazaar sell offer − 0.1'}: ${coins(r.outValue)} each`}>{coins(r.revenue)}</span> },
    { key: 'source', label: 'Sold on', align: 'left', value: (r) => r.outSource,
      render: (r) => <><span className={`badge ${r.outSource === 'ah' ? 'amber' : 'gray'}`}>{r.outSource === 'ah' ? 'AH' : 'bazaar'}</span>{r.outLowConfidence && <> <span className="badge red" title="Few AH sales or a wide price spread: the median is unreliable">low confidence</span></>}</> },
    { key: 'profit', label: 'Profit / craft', value: (r) => r.profit, render: (r) => <b className="pos">{coins(r.profit)}</b> },
    { key: 'margin', label: 'Margin', value: (r) => r.margin, render: (r) => pct(r.margin) },
    { key: 'outVolumeH', label: 'Output sells /h', value: (r) => r.outVolumeH,
      render: (r) => <span title={r.outSource === 'ah' ? 'AH sales per day ÷ 24' : `insta-buys per hour (${r.outVolumeIsNow ? 'current' : 'weekly avg'}); weekly avg ${units(r.outVolumeWkH)}`}>
        {units(r.outVolumeH)}{r.outSource === 'bazaar' && !r.outVolumeIsNow && <small> wk</small>}{r.outSource === 'ah' && <small> AH</small>}</span> },
    { key: 'profitH', label: 'Profit /h at that volume', value: (r) => (r.profit != null && r.outVolumeH != null ? (r.profit / r.count) * r.outVolumeH : null),
      render: (r) => coins(r.profit != null && r.outVolumeH != null ? (r.profit / r.count) * r.outVolumeH : null), title: 'If you sold every unit the market buys. Your real share is much smaller' },
  ];

  return (
    <>
      <Filters>
        <SelectField label="Buy materials by" value={mode} onChange={setMode} options={[['insta', 'Insta-buy (now, +4% fee)'], ['order', 'Buy orders (cheaper, slower)']]} />
        <NumField label="Min profit / craft" value={minProfit} onChange={setMinProfit} step={10_000} suffix={coins(minProfit)} />
        <NumField label="Min margin" value={minMargin} onChange={setMinMargin} step={1} suffix="%" />
        <NumField label="Min output volume" value={minVol} onChange={setMinVol} step={1} suffix="sold / hour" />
        <NumField label="Max material cost" value={maxCost} onChange={setMaxCost} step={1_000_000} suffix={maxCost ? coins(maxCost) : 'no limit'} />
        <NumField label="AH fee multiplier" value={feeMult} onChange={setFeeMult} step={0.1} suffix="× default fees (verify in game)" />
        <TextFilter value={text} onChange={setText} />
        <CheckField label="Bazaar-only materials" value={bazaarOnly} onChange={setBazaarOnly} />
        <CheckField label="Hide forge" value={hideForge} onChange={setHideForge} />
        <CheckField label="Hide low-confidence AH prices" value={hideLowConf} onChange={setHideLowConf} />
        <CheckField label="Hide pumped outputs" value={hidePumped} onChange={setHidePumped} />
      </Filters>
      <DataTable rows={filtered} columns={columns} rowKey={(r) => String(r.idx)} initialSort="profitH" />
    </>
  );
}
