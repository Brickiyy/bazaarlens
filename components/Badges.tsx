'use client';
import { hours, units } from '@/lib/format';

export function ActivityBadge({ activity, enough, historyH }: { activity: number | null; enough: boolean; historyH: number }) {
  if (!enough || activity == null) {
    return <span className="badge gray" title={`${hours(historyH)} of history for this item; need ≥ 2 h with no gap 1 h ago`}>not enough history</span>;
  }
  const v = activity.toFixed(2) + '×';
  if (activity < 0.5) return <span className="badge red" title="Trading now is less than half the weekly average">dying {v}</span>;
  if (activity > 1.5) return <span className="badge green" title="Trading now is over 1.5× the weekly average">hot {v}</span>;
  return <span className="muted">{v}</span>;
}

export function WarBadge({ war, bid, ask }: { war: 'low' | 'medium' | 'high'; bid: number; ask: number }) {
  const cls = war === 'high' ? 'red' : war === 'medium' ? 'amber' : 'gray';
  return <span className={`badge ${cls}`} title={`Top price changed in the last hour: buy order ${bid}×, sell offer ${ask}×`}>{war}</span>;
}

export function EventBadges({ events }: { events: { source: string; active: boolean }[] }) {
  if (!events.length) return null;
  const active = events.filter((e) => e.active);
  const label = (active.length ? active : events).map((e) => e.source).join(', ');
  return (
    <>
      {' '}
      <span className={`badge ${active.length ? 'red' : 'gray'}`}
        title={active.length ? 'The mayor/event that drives this item is active right now. Prices and volume can turn quickly when it ends.' : 'Event-sensitive item (config/events.json); not active right now'}>
        event: {label}{active.length ? ' (active)' : ''}
      </span>
    </>
  );
}

/** "123 /h" with the 6 h estimate and the weekly average in the tooltip. */
export function RateCell({ now, six, week, enough }: { now: number | null; six: number | null; week: number; enough: boolean }) {
  if (!enough || now == null) return <span className="muted" title={`weekly avg ${units(week)}/h`}>—</span>;
  return <span title={`1 h estimate ${units(now)}/h · 6 h estimate ${six == null ? '—' : units(six) + '/h'} · weekly avg ${units(week)}/h`}>{units(now)}</span>;
}
