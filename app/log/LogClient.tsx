'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { DataTable, type Column } from '@/components/DataTable';
import { useTax } from '@/components/settings';
import { coins, pct } from '@/lib/format';
import type { LogEntry, LogSettings } from '@/lib/profitlog';

const dayKey = (ts: number) => new Date(ts).toLocaleDateString('sv-SE'); // YYYY-MM-DD in local time
function weekKey(ts: number) {
  const d = new Date(ts);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return `week of ${monday.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}

async function api(method: 'POST' | 'DELETE', body?: unknown, query = '') {
  const res = await fetch(`/api/log${query}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error ?? 'request failed');
}

export function LogClient({ entries, settings, products }: { entries: LogEntry[]; settings: LogSettings; products: string[] }) {
  const router = useRouter();
  const [tax] = useTax();
  const [form, setForm] = useState({ item: '', buy: '', sell: '', qty: '', tax: '', date: dayKey(Date.now()) });
  const [goal, setGoal] = useState(String(settings.goal));
  const [start, setStart] = useState(String(settings.startPurse));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const totals = useMemo(() => {
    const sum = (xs: LogEntry[]) => xs.reduce((s, e) => s + e.net, 0);
    const group = (f: (e: LogEntry) => string) => {
      const m = new Map<string, LogEntry[]>();
      for (const e of entries) m.set(f(e), [...(m.get(f(e)) ?? []), e]);
      return [...m].map(([k, xs]) => ({ k, net: sum(xs), n: xs.length }));
    };
    const byItem = group((e) => e.item).sort((a, b) => b.net - a.net);
    return { total: sum(entries), byDay: group((e) => dayKey(e.ts)).slice(0, 14), byWeek: group((e) => weekKey(e.ts)).slice(0, 8), best: byItem.slice(0, 5), worst: byItem.slice(-5).reverse().filter((x) => x.net < 0) };
  }, [entries]);

  const purse = settings.startPurse + totals.total;
  const progress = Math.max(0, Math.min(1, purse / settings.goal));
  const preview = Number(form.qty) * (Number(form.sell) * (1 - (form.tax === '' ? tax : Number(form.tax)) / 100) - Number(form.buy));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const add = () => run(async () => {
    const [y, m, d] = form.date.split('-').map(Number);
    const now = new Date();
    const ts = form.date === dayKey(Date.now()) ? Date.now() : new Date(y, m - 1, d, 12).getTime() || now.getTime();
    await api('POST', { item: form.item, buy: Number(form.buy), sell: Number(form.sell), qty: Number(form.qty), tax: form.tax === '' ? tax : Number(form.tax), ts });
    setForm({ ...form, item: '', buy: '', sell: '', qty: '' });
  });

  const columns: Column<LogEntry>[] = [
    { key: 'ts', label: 'Date', align: 'left', value: (r) => r.ts, render: (r) => new Date(r.ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) },
    { key: 'item', label: 'Item', align: 'left', value: (r) => r.item },
    { key: 'qty', label: 'Qty', value: (r) => r.qty, render: (r) => r.qty.toLocaleString() },
    { key: 'buy', label: 'Buy', value: (r) => r.buy, render: (r) => coins(r.buy) },
    { key: 'sell', label: 'Sell', value: (r) => r.sell, render: (r) => coins(r.sell) },
    { key: 'tax', label: 'Tax', value: (r) => r.tax, render: (r) => `${r.tax}%` },
    { key: 'net', label: 'Net profit', value: (r) => r.net, render: (r) => <b className={r.net >= 0 ? 'pos' : 'neg'}>{coins(r.net)}</b> },
    { key: 'del', label: '', value: () => null, render: (r) => <button className="copy" disabled={busy} onClick={() => run(() => api('DELETE', undefined, `?id=${r.id}`))}>delete</button> },
  ];

  const field = (k: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field"><span>{label}</span><input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...props} /></label>
  );

  return (
    <>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0 }}>Goal: {coins(settings.goal)}</h2>
          <span><b>{coins(purse)}</b> <span className="muted">({pct(progress)}) = starting purse {coins(settings.startPurse)} + logged profit {coins(totals.total)}</span></span>
        </div>
        <div className="goalbar"><div style={{ width: `${progress * 100}%` }} /></div>
        <div className="filters" style={{ margin: '10px 0 0' }}>
          <label className="field"><span>Goal</span><input type="number" value={goal} onChange={(e) => setGoal(e.target.value)} /><em>{coins(Number(goal))}</em></label>
          <label className="field"><span>Starting purse</span><input type="number" value={start} onChange={(e) => setStart(e.target.value)} /><em>{coins(Number(start))}</em></label>
          <button className="more" disabled={busy} onClick={() => run(() => api('POST', { settings: { goal: Number(goal), startPurse: Number(start) } }))}>Save</button>
        </div>
      </div>

      <div className="card">
        <h2>Add a trade</h2>
        <div className="filters" style={{ margin: 0 }}>
          {field('item', 'Item', { list: 'log-products', placeholder: 'e.g. Booster Cookie', style: { width: 220 } })}
          <datalist id="log-products">{products.map((p) => <option key={p} value={p} />)}</datalist>
          {field('buy', 'Buy price (each)', { type: 'number' })}
          {field('sell', 'Sell price (each)', { type: 'number' })}
          {field('qty', 'Quantity', { type: 'number' })}
          {field('tax', 'Tax %', { type: 'number', placeholder: String(tax) })}
          {field('date', 'Date', { type: 'date' })}
          <button className="more" disabled={busy || !form.item || !form.qty} onClick={add}>Add</button>
          {Number.isFinite(preview) && form.qty && <span className="muted">→ net <b className={preview >= 0 ? 'pos' : 'neg'}>{coins(preview)}</b></span>}
        </div>
        {error && <p className="bad">{error}</p>}
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Per day</h2>
          {totals.byDay.length ? totals.byDay.map((d) => <div key={d.k} className="row"><span>{d.k} <small className="muted">({d.n})</small></span><b className={d.net >= 0 ? 'pos' : 'neg'}>{coins(d.net)}</b></div>) : <p className="muted">Nothing logged yet.</p>}
          <h2 style={{ marginTop: 12 }}>Per week</h2>
          {totals.byWeek.map((d) => <div key={d.k} className="row"><span>{d.k}</span><b className={d.net >= 0 ? 'pos' : 'neg'}>{coins(d.net)}</b></div>)}
        </div>
        <div className="card">
          <h2>Best items</h2>
          {totals.best.map((d) => <div key={d.k} className="row"><span>{d.k} <small className="muted">({d.n} trades)</small></span><b className="pos">{coins(d.net)}</b></div>)}
          <h2 style={{ marginTop: 12 }}>Worst items</h2>
          {totals.worst.length ? totals.worst.map((d) => <div key={d.k} className="row"><span>{d.k} <small className="muted">({d.n} trades)</small></span><b className="neg">{coins(d.net)}</b></div>) : <p className="muted">No losing items. Nice.</p>}
        </div>
      </div>

      <h2 style={{ marginTop: 16 }}>All trades</h2>
      <DataTable rows={entries} columns={columns} rowKey={(r) => String(r.id)} initialSort="ts" empty="No trades logged yet." />
    </>
  );
}
