'use client';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { coins, units } from '@/lib/format';

export type PricePoint = { t: number; buy: number | null; sell: number | null };
export type VolPoint = { t: number; bought: number; sold: number };

const GRID = '#262e3f';
const AXIS = '#7c879b';
const tooltipStyle = { background: '#151a23', border: '1px solid #262e3f', borderRadius: 6, fontSize: 12 };

function fmtTime(t: number, spanMs: number) {
  const d = new Date(t);
  return spanMs <= 36 * 3600_000
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function ItemCharts({ price, vol }: { price: PricePoint[]; vol: VolPoint[] }) {
  if (price.length < 2) return <p className="muted">Not enough history yet. The chart fills in as the poller collects snapshots.</p>;
  // Volume bars cover whole hours, so the shared domain must include both series.
  const lo = Math.min(price[0].t, vol.length ? vol[0].t - 1800_000 : Infinity);
  const hi = Math.max(price[price.length - 1].t, vol.length ? vol[vol.length - 1].t + 1800_000 : -Infinity);
  const domain: [number, number] = [lo, hi];
  const tick = (t: number) => fmtTime(t, hi - lo);
  const barSize = Math.max(2, Math.min(40, 600 / Math.max(1, vol.length)));

  return (
    <>
      <ResponsiveContainer width="100%" height={320}>
        <LineChart data={price} margin={{ top: 8, right: 16, left: 8, bottom: 0 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
          <XAxis dataKey="t" type="number" domain={domain} scale="time" tickFormatter={tick} stroke={AXIS} fontSize={11} />
          <YAxis stroke={AXIS} fontSize={11} tickFormatter={(v) => coins(v)} domain={['auto', 'auto']} width={64} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={(t) => new Date(t as number).toLocaleString()} formatter={(v) => coins(v as number)} />
          <Legend />
          <Line type="monotone" dataKey="buy" name="Insta-buy (sell offers)" stroke="#5ab0ff" dot={false} strokeWidth={1.6} connectNulls isAnimationActive={false} />
          <Line type="monotone" dataKey="sell" name="Insta-sell (buy orders)" stroke="#f59e0b" dot={false} strokeWidth={1.6} connectNulls isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <div className="muted" style={{ fontSize: 12, margin: '10px 0 2px' }}>Estimated units traded per hour (from moving-week deltas)</div>
      <ResponsiveContainer width="100%" height={160}>
        <BarChart data={vol} barSize={barSize} margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
          <XAxis dataKey="t" type="number" domain={domain} scale="time" tickFormatter={tick} stroke={AXIS} fontSize={11} />
          <YAxis stroke={AXIS} fontSize={11} tickFormatter={(v) => units(v)} width={64} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={(t) => new Date(t as number).toLocaleString()} formatter={(v) => units(v as number)} />
          <Bar dataKey="bought" name="Insta-bought" fill="#5ab0ff" isAnimationActive={false} />
          <Bar dataKey="sold" name="Insta-sold" fill="#f59e0b" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </>
  );
}
