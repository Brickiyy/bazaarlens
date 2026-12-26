'use client';
import { useMemo, useState } from 'react';
import { CheckField, Filters, NumField, TextFilter } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { usePersisted } from '@/components/usePersisted';
import { ahNet } from '@/lib/ahTax';
import type { SnipeCandidate } from '@/lib/ahqueries';
import { coins, pct, units } from '@/lib/format';
import type { Mods } from '@/lib/itemKey';

type Calc = SnipeCandidate & { below: number; profit: number; roi: number };

function CopyCommand({ uuid }: { uuid: string }) {
  const [done, setDone] = useState(false);
  const cmd = `/viewauction ${uuid}`;
  return (
    <button className="copy" title={cmd} onClick={async () => {
      try {
        await navigator.clipboard.writeText(cmd);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      } catch {
        window.prompt('Copy this command:', cmd);
      }
    }}>{done ? 'copied ✓' : 'copy /viewauction'}</button>
  );
}

function modsSummary(json: string | null): string {
  if (!json) return '';
  const m = JSON.parse(json) as Mods;
  const parts: string[] = [];
  if (m.pet) parts.push(`Lvl ${m.pet.level}${m.pet.heldItem ? ` · ${m.pet.heldItem.replace(/^PET_ITEM_/, '').toLowerCase()}` : ''}${m.pet.skin ? ' · skin' : ''}`);
  if (m.stars) parts.push(`${m.stars}★${m.masterStars ? ` +${m.masterStars} master` : ''}`);
  if (m.recomb) parts.push('recomb');
  if (m.reforge) parts.push(m.reforge);
  if (m.hpb) parts.push(`${Math.min(m.hpb, 10)} hpb${m.hpb > 10 ? ` + ${m.hpb - 10} fuming` : ''}`);
  if (m.enchants && !m.pet) parts.push(`${Object.keys(m.enchants).length} ench`);
  if (m.gems) parts.push(`${m.gems.length} gems`);
  if (m.dye) parts.push('dyed');
  return parts.join(' · ');
}

export function SnipesClient({ rows }: { rows: SnipeCandidate[] }) {
  const [below, setBelow] = usePersisted('s2.below', 15);
  const [minPerDay, setMinPerDay] = usePersisted('s2.minPerDay', 3);
  const [minProfit, setMinProfit] = usePersisted('s2.minProfit', 500_000);
  const [maxPrice, setMaxPrice] = usePersisted('s2.maxPrice', 0);
  const [feeMult, setFeeMult] = usePersisted('c.ahFeeMult', 1);
  const [hideLowConf, setHideLowConf] = usePersisted('s2.hideLowConf', true);
  const [text, setText] = useState('');

  const calc = useMemo<Calc[]>(() => rows.map((r) => {
    const profit = ahNet(r.median, feeMult) - r.price;
    return { ...r, below: 1 - r.price / r.median, profit, roi: profit / r.price };
  }), [rows, feeMult]);

  const filtered = useMemo(() => {
    const needle = text.toLowerCase();
    return calc.filter((r) => r.below * 100 >= below && r.perDay >= minPerDay && r.profit >= minProfit &&
      (!maxPrice || r.price <= maxPrice) && (!hideLowConf || !r.lowConfidence) &&
      (!needle || r.name.toLowerCase().includes(needle) || r.key.toLowerCase().includes(needle)));
  }, [calc, below, minPerDay, minProfit, maxPrice, hideLowConf, text]);

  const columns: Column<Calc>[] = [
    { key: 'name', label: 'Item', align: 'left', value: (r) => r.name,
      render: (r) => <>{r.name}{r.lowConfidence && <> <span className="badge red" title={`${r.n} sales; middle half ${coins(r.p25)}–${coins(r.p75)}`}>low confidence</span></>}<br /><small>{r.key}{modsSummary(r.mods) ? ` · ${modsSummary(r.mods)}` : ''}</small></> },
    { key: 'price', label: 'BIN price', value: (r) => r.price, render: (r) => <b>{coins(r.price)}</b> },
    { key: 'median', label: 'Median sale', value: (r) => r.median, render: (r) => <span title={`middle half of sales: ${coins(r.p25)}–${coins(r.p75)}`}>{coins(r.median)}</span> },
    { key: 'below', label: 'Below median', value: (r) => r.below, render: (r) => <span className="pos">{pct(r.below, 0)}</span> },
    { key: 'profit', label: 'Profit after fees', value: (r) => r.profit, render: (r) => <b className="pos">{coins(r.profit)}</b>, title: 'median − AH listing fee − claim tax − BIN price' },
    { key: 'roi', label: 'ROI', value: (r) => r.roi, render: (r) => pct(r.roi, 0) },
    { key: 'perDay', label: 'Sales / day', value: (r) => r.perDay, render: (r) => units(r.perDay) },
    { key: 'n', label: 'Sales in median', value: (r) => r.n },
    { key: 'end', label: 'Ends in', value: (r) => r.end, render: (r) => { const h = (r.end - Date.now()) / 3600_000; return h > 48 ? `${(h / 24).toFixed(0)}d` : `${h.toFixed(1)}h`; } },
    { key: 'cmd', label: '', align: 'left', value: () => null, render: (r) => <CopyCommand uuid={r.uuid} /> },
  ];

  return (
    <>
      <Filters>
        <NumField label="At least below median" value={below} onChange={setBelow} step={5} suffix="%" />
        <NumField label="Min sales / day" value={minPerDay} onChange={setMinPerDay} step={1} />
        <NumField label="Min profit" value={minProfit} onChange={setMinProfit} step={100_000} suffix={coins(minProfit)} />
        <NumField label="Max price" value={maxPrice} onChange={setMaxPrice} step={1_000_000} suffix={maxPrice ? coins(maxPrice) : 'no limit'} />
        <NumField label="AH fee multiplier" value={feeMult} onChange={setFeeMult} step={0.1} suffix="× (1/2/2.5% listing + 1% claim >1M; verify in game)" />
        <TextFilter value={text} onChange={setText} />
        <CheckField label="Hide low-confidence medians" value={hideLowConf} onChange={setHideLowConf} />
      </Filters>
      <DataTable rows={filtered} columns={columns} rowKey={(r) => r.uuid} initialSort="profit" empty="No BIN under its median by that much right now (or not enough sales history yet)." />
    </>
  );
}
