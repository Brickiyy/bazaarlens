import Link from 'next/link';
import { getConfigItemsForMayor, getElection, getRunningElection } from '@/lib/events';
import { coins, itemHref, pct, units } from '@/lib/format';
import { getMayorCoverage, getMayorEffects, MIN_MAYOR_HOURS } from '@/lib/mayors';
import { getLatest } from '@/lib/queries';
import { mayorTerm, sbDate } from '@/lib/skyblock';
import { MoversTable } from './MoversTable';
import { MAYORS_FILE, ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

const fmtDate = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default async function MayorsPage() {
  await ensurePub([MAYORS_FILE]);
  const el = getElection();
  const running = getRunningElection();
  const term = mayorTerm();
  const sb = sbDate();
  const projected = running?.candidates[0] ?? null;
  const coverage = getMayorCoverage();
  const covered = coverage.filter((c) => c.hours >= MIN_MAYOR_HOURS);
  const projectedCov = projected ? coverage.find((c) => c.mayor === projected.name) : undefined;
  const enough = !!projected && covered.length >= 2 && (projectedCov?.hours ?? 0) >= MIN_MAYOR_HOURS;
  const effects = enough ? getMayorEffects(projected!.name) : [];
  const latest = new Map(getLatest().map((r) => [r.id, r]));
  const configItems = projected ? getConfigItemsForMayor(projected.name) : [];

  return (
    <>
      <h1>Mayor flips</h1>
      <p className="lede">
        SkyBlock date: {sb.month} {sb.day}, Year {sb.year}. Every stored bazaar hour and AH sale is tagged with the mayor in office, so over
        time this page learns how each item&apos;s price behaves under each mayor and lists the likely movers for whoever is about to win.
      </p>

      <div className="grid2">
        <div className="card">
          <h2>In office</h2>
          {el.mayor ? (
            <>
              <p style={{ margin: '4px 0' }}><b>Mayor {el.mayor.name}</b>{el.minister && <> · Minister <b>{el.minister.name}</b> ({el.minister.perk.name})</>}</p>
              <ul style={{ margin: '6px 0', paddingLeft: 18 }}>{el.mayor.perks.map((p) => <li key={p.name}><b>{p.name}</b>: <small>{p.description}</small></li>)}</ul>
              <p className="muted" style={{ fontSize: 12.5 }}>Term: {fmtDate(term.start)} → <b>{fmtDate(term.end)}</b> (your local time)</p>
            </>
          ) : <p className="muted">Not fetched yet.</p>}
        </div>
        <div className="card">
          <h2>Running election{running ? ` (Year ${running.year})` : ''}</h2>
          {running ? (
            <>
              {running.candidates.map((c, i) => (
                <div key={c.name} style={{ margin: '6px 0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <span>{i === 0 ? <b>{c.name} (projected winner)</b> : c.name}</span>
                    <span className="muted">{units(c.votes)} votes · {pct(c.share)}</span>
                  </div>
                  <div style={{ height: 6, background: 'var(--panel2)', borderRadius: 3 }}>
                    <div style={{ width: `${c.share * 100}%`, height: 6, borderRadius: 3, background: i === 0 ? 'var(--accent)' : 'var(--muted)' }} />
                  </div>
                </div>
              ))}
              <p className="muted" style={{ fontSize: 12.5 }}>New mayor takes office {fmtDate(term.end)}.</p>
            </>
          ) : <p className="muted">No election open right now (voting runs from Late Summer 27 until the term ends).</p>}
        </div>
      </div>

      <div className="card">
        <h2>Your history per mayor</h2>
        {coverage.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th className="left">Mayor</th><th>Hours of data</th><th className="left">From</th><th className="left">To</th></tr></thead>
            <tbody>{coverage.map((c) => (
              <tr key={c.mayor}><td className="left">{c.mayor}</td><td>{c.hours}{c.hours < MIN_MAYOR_HOURS && <small className="muted"> (need {MIN_MAYOR_HOURS})</small>}</td><td className="left">{fmtDate(c.from)}</td><td className="left">{fmtDate(c.to)}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <p className="muted">No mayor-tagged history yet. Restart the poller to start tagging.</p>}
      </div>

      <div className="card">
        <h2>Likely movers{projected ? ` if ${projected.name} wins` : ''}</h2>
        {!projected ? (
          <p className="muted">No election running.</p>
        ) : enough ? (
          <MoversTable rows={effects} mayor={projected.name} />
        ) : (
          <>
            <p className="warnbox" style={{ margin: '6px 0 12px' }}>
              <b>Insufficient data.</b> Price-by-mayor needs at least {MIN_MAYOR_HOURS} h of history under {projected.name} and under one other
              mayor. You have {projectedCov?.hours ?? 0} h under {projected.name} and {covered.length} mayor(s) with enough data. Keep the
              poller running through the next terms and this fills in by itself.
            </p>
            {configItems.length > 0 && (
              <>
                <p style={{ margin: '4px 0 8px' }}>Meanwhile, items <code>config/events.json</code> links to {projected.name}:</p>
                <div className="table-wrap"><table>
                  <thead><tr><th className="left">Item</th><th>Insta-buy now</th><th>Insta-sell now</th><th>Insta-buys /wk</th></tr></thead>
                  <tbody>{configItems.map((id) => {
                    const r = latest.get(id);
                    return <tr key={id}><td className="left">{r ? <Link href={itemHref(id)}>{r.name}</Link> : id}</td><td>{coins(r?.q.buyPrice || null)}</td><td>{coins(r?.q.sellPrice || null)}</td><td>{units(r?.q.buyMovingWeek)}</td></tr>;
                  })}</tbody>
                </table></div>
              </>
            )}
            {configItems.length === 0 && <p className="muted">config/events.json lists no items for {projected.name}. Add some there if you know which items they move.</p>}
          </>
        )}
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        Backfilling past mayors from a third-party price history (e.g. Coflnet) is not enabled: that would need their API terms checked
        first. Everything here comes from your own polling.
      </p>
    </>
  );
}
