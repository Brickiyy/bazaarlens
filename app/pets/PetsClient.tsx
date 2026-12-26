'use client';
import { useMemo, useState } from 'react';
import { CheckField, Filters, NumField, TextFilter } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { usePersisted } from '@/components/usePersisted';
import { ahNet } from '@/lib/ahTax';
import { coins, units } from '@/lib/format';

export type PetRow = {
  base: string; type: string; tier: string; name: string; maxLevel: number; xp: number;
  lowMedian: number | null; lowPerDay: number; lowN: number; lowLowConf: boolean; lowBin: number | null;
  maxMedian: number | null; maxPerDay: number; maxN: number; maxLowConf: boolean; maxBin: number | null;
};
type Calc = PetRow & { buy: number | null; spread: number | null; perMxp: number | null };

const TIER_CLS: Record<string, string> = { LEGENDARY: 'amber', MYTHIC: 'red', EPIC: 'gray', RARE: 'gray' };

export function PetsClient({ rows }: { rows: PetRow[] }) {
  const [minPerDay, setMinPerDay] = usePersisted('p.minPerDay', 1);
  const [minSpread, setMinSpread] = usePersisted('p.minSpread', 1_000_000);
  const [buyAtBin, setBuyAtBin] = usePersisted('p.buyAtBin', false);
  const [feeMult] = usePersisted('c.ahFeeMult', 1);
  const [hideLowConf, setHideLowConf] = usePersisted('p.hideLowConf', false);
  const [text, setText] = useState('');

  const calc = useMemo<Calc[]>(() => rows.map((r) => {
    const buy = buyAtBin ? (r.lowBin ?? r.lowMedian) : r.lowMedian;
    const spread = buy != null && r.maxMedian != null ? ahNet(r.maxMedian, feeMult) - buy : null;
    return { ...r, buy, spread, perMxp: spread != null && r.xp > 0 ? spread / (r.xp / 1e6) : null };
  }), [rows, buyAtBin, feeMult]);

  const filtered = useMemo(() => {
    const needle = text.toLowerCase();
    return calc.filter((r) => r.spread != null && r.spread >= minSpread &&
      Math.min(r.lowPerDay, r.maxPerDay) >= minPerDay &&
      (!hideLowConf || (!r.lowLowConf && !r.maxLowConf)) &&
      (!needle || r.name.toLowerCase().includes(needle) || r.type.toLowerCase().includes(needle)));
  }, [calc, minSpread, minPerDay, hideLowConf, text]);

  const lc = (b: boolean) => (b ? <> <span className="badge red" title="Few sales or wide price spread">?</span></> : null);
  const columns: Column<Calc>[] = [
    { key: 'name', label: 'Pet', align: 'left', value: (r) => r.name, render: (r) => <>{r.name} <span className={`badge ${TIER_CLS[r.tier] ?? 'gray'}`}>{r.tier.toLowerCase()}</span></> },
    { key: 'buy', label: buyAtBin ? 'Lvl 1–10 (lowest BIN)' : 'Lvl 1–10 median', value: (r) => r.buy, render: (r) => <>{coins(r.buy)}{lc(r.lowLowConf)}</> },
    { key: 'lowPerDay', label: 'Low sales/day', value: (r) => r.lowPerDay, render: (r) => units(r.lowPerDay) },
    { key: 'maxMedian', label: 'Max-level median', value: (r) => r.maxMedian, render: (r) => <><small className="muted">L{r.maxLevel} </small>{coins(r.maxMedian)}{lc(r.maxLowConf)}</> },
    { key: 'maxPerDay', label: 'Max sales/day', value: (r) => r.maxPerDay, render: (r) => units(r.maxPerDay) },
    { key: 'spread', label: 'Spread after AH fees', value: (r) => r.spread, render: (r) => <b className="pos">{coins(r.spread)}</b> },
    { key: 'xp', label: 'XP to max', value: (r) => r.xp, render: (r) => units(r.xp) },
    { key: 'perMxp', label: 'Coins per 1M XP', value: (r) => r.perMxp, render: (r) => <b>{coins(r.perMxp)}</b> },
  ];

  return (
    <>
      <Filters>
        <NumField label="Min spread" value={minSpread} onChange={setMinSpread} step={500_000} suffix={coins(minSpread)} />
        <NumField label="Min sales/day (both ends)" value={minPerDay} onChange={setMinPerDay} step={0.5} />
        <TextFilter value={text} onChange={setText} />
        <CheckField label="Buy at lowest BIN instead of median" value={buyAtBin} onChange={setBuyAtBin} />
        <CheckField label="Hide low-confidence" value={hideLowConf} onChange={setHideLowConf} />
      </Filters>
      <DataTable rows={filtered} columns={columns} rowKey={(r) => r.base} initialSort="perMxp" empty="No pet has enough sales at both level 1–10 and max level yet." />
    </>
  );
}
