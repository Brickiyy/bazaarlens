'use client';
import { instaBuyCost } from '@/lib/fees';
import Link from 'next/link';
import { useMemo } from 'react';
import { CheckField, Filters, NumField, SelectField } from '@/components/Controls';
import { DataTable, type Column } from '@/components/DataTable';
import { pickRates, useRateMode, useShare, useTax } from '@/components/settings';
import { usePersisted } from '@/components/usePersisted';
import type { FusionRecipe, FusionSide, ShardMarket } from '@/lib/fusion';
import { coins, hours, itemHref, pct, units } from '@/lib/format';

type Mode = 'now' | 'week';
type Picked = { shard: ShardMarket; qty: number; cost: number; alternatives: number; lowFill: boolean; byOffer: boolean };
type Row = {
  r: FusionRecipe;
  a: Picked | null;
  b: Picked | null;
  inputCost: number | null;
  outUnit: number | null;
  outValue: number | null;
  profit: number | null;
  margin: number | null;
  outVolH: number;
  fusionsH: number | null;
  profitH: number | null;
  ownA: number | null;
  ownB: number | null;
};

/** What buying one unit costs: top buy order + 0.1, or insta-buy when there are no buy orders. */
const unitCost = (s: ShardMarket) => (s.order != null ? s.order + 0.1 : s.offer != null ? instaBuyCost(s.offer) : null);
/** What one unit is worth to you if you list it: lowest sell offer after tax. */
const unitSell = (s: ShardMarket, t: number) => (s.offer != null ? s.offer * (1 - t) : null);

/** Limits for shards a rule may pick. Fixed inputs are always used, just flagged. */
type Guard = { minFill: number; minOrderPct: number };

function pick(side: FusionSide, mode: Mode, guard: Guard, skip?: string): Picked | null {
  let best: Picked | null = null;
  let eligible = 0;
  for (const c of side.candidates) {
    if (c.id === skip) continue;
    const cost = unitCost(c);
    if (cost == null) continue;
    const fill = pickRates(c, mode).sellH;
    const lowFill = fill < guard.minFill;
    if (lowFill && !side.fixed) continue; // a rule shouldn't pick a shard nobody sells
    // a buy order at a tiny fraction of the sell offer is usually a crashed or baited book, not a price you'll get filled at
    if (!side.fixed && c.order != null && c.offer != null && c.order < c.offer * (guard.minOrderPct / 100)) continue;
    eligible++;
    if (!best || cost < best.cost) best = { shard: c, qty: side.qty, cost, alternatives: 0, lowFill, byOffer: c.order == null };
  }
  if (best) best.alternatives = eligible - 1;
  return best;
}

export function FusionClient({ recipes }: { recipes: FusionRecipe[] }) {
  const [taxPct] = useTax();
  const [share] = useShare();
  const [mode, setMode] = useRateMode();
  const [minFill, setMinFill] = usePersisted('fu.minFillH', 5);
  const [minOrderPct, setMinOrderPct] = usePersisted('fu.minOrderPct', 5);
  const guard = useMemo<Guard>(() => ({ minFill, minOrderPct }), [minFill, minOrderPct]);
  const [hideLoss, setHideLoss] = usePersisted('fu.hideLoss', false);
  const [ownId, setOwnId] = usePersisted('fu.ownId', 'SHARD_MOCHIBEAR');
  const [ownQty, setOwnQty] = usePersisted('fu.ownQty', 31);
  const t = taxPct / 100;

  const rows = useMemo<Row[]>(() => recipes.map((r) => {
    const a = pick(r.a, mode, guard);
    const b = pick(r.b, mode, guard, a?.shard.id);
    const outUnit = unitSell(r.out.shard, t);
    const inputCost = a && b ? a.qty * a.cost + b.qty * b.cost : null;
    const outValue = outUnit != null ? outUnit * r.out.qty : null;
    const profit = inputCost != null && outValue != null ? outValue - inputCost : null;
    const outRates = pickRates(r.out.shard, mode);
    const fusionsH = a && b
      ? Math.min(outRates.buyH / r.out.qty, pickRates(a.shard, mode).sellH / a.qty, pickRates(b.shard, mode).sellH / b.qty)
      : null;
    const sellA = a ? unitSell(a.shard, t) : null;
    const sellB = b ? unitSell(b.shard, t) : null;
    return {
      r, a, b, inputCost, outUnit, outValue, profit,
      margin: profit != null && inputCost ? profit / inputCost : null,
      outVolH: outRates.buyH,
      fusionsH,
      profitH: profit != null && fusionsH != null ? profit * fusionsH * (share / 100) : null,
      ownA: outValue != null && b && sellA != null ? outValue - b.qty * b.cost - a!.qty * sellA : null,
      ownB: outValue != null && a && sellB != null ? outValue - a.qty * a.cost - b!.qty * sellB : null,
    };
  }), [recipes, mode, guard, t, share]);

  const shown = hideLoss ? rows.filter((x) => (x.profit ?? -1) > 0) : rows;

  const inputCell = (p: Picked | null, side: FusionSide) => p ? (
    <span title={side.fixed ? undefined : `Rule: ${side.label}. Cheapest of ${p.alternatives + 1} shards that trade`}>
      {p.qty} × <Link href={itemHref(p.shard.id)}>{p.shard.name}</Link> <small>@ {coins(p.cost)}</small>
      {!side.fixed && <> <span className="badge gray">{side.label}</span></>}
      {p.byOffer && <> <span className="badge amber" title="No buy orders: priced at insta-buy">insta-buy</span></>}
      {p.lowFill && <> <span className="badge red" title={`Fewer than ${minFill} insta-sells per hour: a buy order fills slowly`}>slow fill</span></>}
    </span>
  ) : <span className="muted">no priced shard matches “{side.label}”</span>;

  const columns: Column<Row>[] = [
    { key: 'name', label: 'Output', align: 'left', value: (x) => x.r.out.shard.name,
      render: (x) => <>{x.r.out.qty} × <Link href={itemHref(x.r.out.shard.id)}>{x.r.out.shard.name}</Link>
        {!x.r.verified && <> <span className="badge amber" title={x.r.note ?? 'Quantities not confirmed in game'}>unverified</span></>}
        <br /><small className="muted">{x.r.name}</small></> },
    { key: 'a', label: 'Input A', align: 'left', value: (x) => x.a?.shard.name ?? '', render: (x) => inputCell(x.a, x.r.a) },
    { key: 'b', label: 'Input B', align: 'left', value: (x) => x.b?.shard.name ?? '', render: (x) => inputCell(x.b, x.r.b) },
    { key: 'cost', label: 'Input cost', value: (x) => x.inputCost, render: (x) => coins(x.inputCost), title: 'Both inputs bought by buy order (+0.1)' },
    { key: 'value', label: 'Output after tax', value: (x) => x.outValue,
      render: (x) => <span title={`${coins(x.r.out.shard.offer)} sell offer each; top buy order ${coins(x.r.out.shard.order)}`}>{coins(x.outValue)}</span> },
    { key: 'profit', label: 'Profit / fusion', value: (x) => x.profit, render: (x) => <b className={(x.profit ?? 0) >= 0 ? 'pos' : 'neg'}>{coins(x.profit)}</b> },
    { key: 'margin', label: 'Margin', value: (x) => x.margin, render: (x) => pct(x.margin) },
    { key: 'ownA', label: 'If you own A', value: (x) => x.ownA, title: 'Profit versus selling input A yourself: its sell value replaces its cost',
      render: (x) => <span className={(x.ownA ?? 0) >= 0 ? 'pos' : 'neg'}>{coins(x.ownA)}</span> },
    { key: 'ownB', label: 'If you own B', value: (x) => x.ownB, title: 'Profit versus selling input B yourself',
      render: (x) => <span className={(x.ownB ?? 0) >= 0 ? 'pos' : 'neg'}>{coins(x.ownB)}</span> },
    { key: 'vol', label: 'Output buys /h', value: (x) => x.outVolH, render: (x) => units(x.outVolH), title: 'Insta-buys of the output per hour: how fast your sell offers fill' },
    { key: 'profitH', label: `Profit /h (${share}% share)`, value: (x) => x.profitH, render: (x) => coins(x.profitH),
      title: 'Profit per fusion × fusions per hour (the slowest of output buyers and input sellers) × your share of that flow' },
  ];

  return (
    <>
      <OwnedPlanner recipes={recipes} rows={rows} ownId={ownId} setOwnId={setOwnId} ownQty={ownQty} setOwnQty={setOwnQty} t={t} mode={mode} guard={guard} />
      <h2>All recipes</h2>
      <Filters>
        <SelectField label="Volumes" value={mode} onChange={setMode} options={[['now', 'Current rate'], ['week', 'Weekly average']]} />
        <NumField label="Ignore rule inputs below" value={minFill} onChange={setMinFill} step={1} suffix="insta-sells / hour" />
        <NumField label="…or with buy order below" value={minOrderPct} onChange={setMinOrderPct} step={1} suffix="% of sell offer (crashed / baited books)" />
        <CheckField label="Hide losing recipes" value={hideLoss} onChange={setHideLoss} />
      </Filters>
      <DataTable rows={shown} columns={columns} rowKey={(x) => String(x.r.idx)} initialSort="profit" empty="No recipes. Add some to config/fusions.json." />
    </>
  );
}

type Option = {
  key: string;
  label: string;
  fusions: number;
  other: Picked | null;
  otherNeed: number;
  cost: number;
  outN: number;
  revenue: number;
  revenueInsta: number | null;
  leftover: number;
  leftoverValue: number;
  total: number;
  breakEven: number | null;
  sellHours: number | null;
  verified: boolean;
};

function OwnedPlanner({ recipes, rows, ownId, setOwnId, ownQty, setOwnQty, t, mode, guard }: {
  recipes: FusionRecipe[]; rows: Row[]; ownId: string; setOwnId: (v: string) => void; ownQty: number; setOwnQty: (v: number) => void;
  t: number; mode: Mode; guard: Guard;
}) {
  // every shard any recipe can take as an input
  const shards = useMemo(() => {
    const m = new Map<string, ShardMarket>();
    for (const r of recipes) for (const c of [...r.a.candidates, ...r.b.candidates]) m.set(c.id, c);
    return [...m.values()].sort((x, y) => x.name.localeCompare(y.name));
  }, [recipes]);
  const own = shards.find((s) => s.id === ownId) ?? null;
  const qty = Math.max(0, Math.floor(ownQty));

  const { sellAll, options } = useMemo(() => {
    if (!own) return { sellAll: null, options: [] as Option[] };
    const unit = unitSell(own, t);
    const sellAll = unit != null ? qty * unit : null;
    const options: Option[] = [];
    rows.forEach((row) => {
      const r = row.r;
      (['a', 'b'] as const).forEach((sideKey) => {
        const side = r[sideKey];
        if (!side.candidates.some((c) => c.id === own.id)) return;
        const otherSide = sideKey === 'a' ? r.b : r.a;
        const other = pick(otherSide, mode, guard, own.id);
        const fusions = Math.floor(qty / side.qty);
        const outUnit = row.outUnit;
        if (outUnit == null || unit == null) return;
        const otherNeed = fusions * (other?.qty ?? 0);
        const cost = other ? otherNeed * other.cost : NaN;
        const outN = fusions * r.out.qty;
        const revenue = outN * outUnit;
        const leftover = qty - fusions * side.qty;
        const leftoverValue = leftover * unit;
        const outRates = pickRates(r.out.shard, mode);
        options.push({
          key: `${r.idx}${sideKey}`,
          label: r.name,
          fusions, other, otherNeed, cost, outN, revenue,
          revenueInsta: r.out.shard.order != null ? outN * r.out.shard.order * (1 - t) : null,
          leftover, leftoverValue,
          total: revenue - cost + leftoverValue,
          // how many of your shards one fusion may use before selling them is better
          breakEven: other ? (r.out.qty * outUnit - other.qty * other.cost) / unit : null,
          sellHours: outRates.buyH > 0 ? outN / outRates.buyH : null,
          verified: r.verified,
        });
      });
    });
    options.sort((x, y) => (Number.isFinite(y.total) ? y.total : -Infinity) - (Number.isFinite(x.total) ? x.total : -Infinity));
    return { sellAll, options };
  }, [own, qty, rows, t, mode, guard]);

  const best = options.find((o) => o.fusions > 0 && Number.isFinite(o.total));
  const fuseWins = best && sellAll != null && best.total > sellAll;

  return (
    <div className="planner">
      <h2>What should I do with my shards?</h2>
      <Filters>
        <label className="field">
          <span>I own</span>
          <input type="number" value={ownQty} min={0} onChange={(e) => setOwnQty(Number(e.target.value) || 0)} />
        </label>
        <label className="field">
          <span>of shard</span>
          <select value={ownId} onChange={(e) => setOwnId(e.target.value)}>
            {shards.map((s) => <option key={s.id} value={s.id}>{s.name}{s.rarity ? ` (${s.rarity.toLowerCase()})` : ''}</option>)}
          </select>
        </label>
      </Filters>
      {!own ? <p className="muted">That shard isn&apos;t an input of any recipe in config/fusions.json.</p> : (
        <>
          <p>
            <b>Sell directly:</b> {qty} × {coins(own.offer)} sell offer × {(1 - t).toFixed(4)} = <b>{coins(sellAll)}</b>
            <small className="muted"> (insta-sell now: {coins(own.order != null ? qty * own.order * (1 - t) : null)})</small>
          </p>
          {best && sellAll != null && (
            <p className={fuseWins ? 'pos' : ''}>
              <b>Best: {fuseWins ? `fuse (${best.label})` : 'sell directly'}</b>, about{' '}
              <b>{coins(Math.abs(best.total - sellAll))}</b> more than {fuseWins ? 'selling' : 'the best fusion'}.
              {!best.verified && fuseWins && <> <span className="badge amber">unverified quantities</span></>}
            </p>
          )}
          {options.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th className="left">Fusion</th><th>Fusions</th><th className="left">Buy</th><th>Cost</th><th>Output</th>
                    <th>Revenue after tax</th><th>Leftover sold</th><th>Total</th><th>vs selling</th>
                    <th title="Fusing beats selling only if one fusion uses at most this many of your shards">Break-even</th><th>Time to sell</th>
                  </tr>
                </thead>
                <tbody>
                  {options.map((o) => (
                    <tr key={o.key}>
                      <td className="left">{o.label}{!o.verified && <> <span className="badge amber">unverified</span></>}</td>
                      <td>{o.fusions}</td>
                      <td className="left">{o.other ? <>{o.otherNeed} × {o.other.shard.name} <small>@ {coins(o.other.cost)}</small></> : '—'}</td>
                      <td>{coins(o.cost)}</td>
                      <td>{o.outN}</td>
                      <td title={`If you insta-sold the output instead: ${coins(o.revenueInsta)}`}>{coins(o.revenue)}</td>
                      <td>{o.leftover > 0 ? <>{o.leftover} × = {coins(o.leftoverValue)}</> : '—'}</td>
                      <td><b>{coins(o.total)}</b></td>
                      <td className={sellAll != null && o.total - sellAll >= 0 ? 'pos' : 'neg'}>{sellAll != null ? coins(o.total - sellAll) : '—'}</td>
                      <td>{o.breakEven != null ? `≤ ${o.breakEven.toFixed(1)} per fusion` : '—'}</td>
                      <td title="Output units ÷ output insta-buys per hour, if you got every buyer">{hours(o.sellHours)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted"><small>
            Sell values use the lowest sell offer; you only get that if you list a sell offer and it fills. The output revenue tooltip shows what insta-selling
            would give. Shards for the other input are bought by buy order (+0.1).
          </small></p>
        </>
      )}
    </div>
  );
}
