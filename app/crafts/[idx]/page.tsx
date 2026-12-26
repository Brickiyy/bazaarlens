import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCraftRows } from '@/lib/crafts';
import { coins, hours, itemHref, units } from '@/lib/format';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function CraftDetail({ params }: { params: Promise<{ idx: string }> }) {
  await ensurePub();
  const { idx } = await params;
  const all = getCraftRows();
  const r = all[Number(idx)];
  if (!r) notFound();
  const others = all.filter((x) => x.output === r.output && x.idx !== r.idx);
  const tax = 0.0125;
  const net = r.outValue == null ? null : r.outSource === 'bazaar' ? r.outValue * (1 - tax) : null;

  return (
    <>
      <div className="muted" style={{ marginBottom: 4 }}><Link href="/crafts">← craft flips</Link> · <code>{r.output}</code></div>
      <h1>{r.name}{r.count > 1 ? ` ×${r.count}` : ''}</h1>
      <div className="stats" style={{ marginTop: 12 }}>
        <div className="stat"><span>Recipe type</span><b>{r.kind === 'forge' ? `Forge · ${hours((r.duration ?? 0) / 3600)}` : 'Crafting table'}</b></div>
        <div className="stat"><span>Requirement</span><b style={{ fontSize: 14 }}>{r.requirement ?? 'none listed'}</b></div>
        <div className="stat"><span>Materials (insta-buy)</span><b>{coins(r.costInsta)}</b></div>
        <div className="stat"><span>Materials (buy orders)</span><b>{coins(r.costOrder)}</b></div>
        <div className="stat"><span>Output value each</span><b>{coins(r.outValue)} <small className="muted">{r.outSource === 'ah' ? 'AH median' : 'bazaar'}</small></b></div>
        {net != null && <div className="stat"><span>After 1.25% bazaar tax ×{r.count}</span><b>{coins(net * r.count)}</b></div>}
        <div className="stat"><span>Output sells / h</span><b>{units(r.outVolumeH)}</b></div>
      </div>

      <div className="card">
        <h2>Materials</h2>
        <div className="table-wrap"><table>
          <thead><tr><th className="left">Material</th><th>Qty</th><th className="left">Priced from</th><th>Unit (insta-buy)</th><th>Unit (buy order)</th><th>Subtotal (insta)</th><th>Subtotal (order)</th><th>Lowest BIN</th></tr></thead>
          <tbody>
            {r.materials.map((m) => (
              <tr key={m.id}>
                <td className="left">{m.source === 'bazaar' ? <Link href={itemHref(m.id)}>{m.name}</Link> : m.name} <small className="muted">{m.id}</small></td>
                <td>{units(m.qty)}</td>
                <td className="left">
                  <span className={`badge ${m.source === 'bazaar' ? 'gray' : m.source === 'ah' ? 'amber' : 'red'}`}>{m.source === 'ah' ? 'AH median' : m.source}</span>
                  {m.lowConfidence && <> <span className="badge red">low confidence</span></>}
                </td>
                <td>{coins(m.unitInsta)}</td>
                <td>{coins(m.unitOrder)}</td>
                <td>{m.unitInsta == null ? '—' : coins(m.unitInsta * m.qty)}</td>
                <td>{m.unitOrder == null ? '—' : coins(m.unitOrder * m.qty)}</td>
                <td>{coins(m.lowestBin)}</td>
              </tr>
            ))}
            {r.coins > 0 && <tr><td className="left">Coins</td><td>—</td><td className="left">fixed</td><td colSpan={2}></td><td>{coins(r.coins)}</td><td>{coins(r.coins)}</td><td></td></tr>}
          </tbody>
          <tfoot><tr><td className="left">Total</td><td></td><td></td><td></td><td></td><td>{coins(r.costInsta)}</td><td>{coins(r.costOrder)}</td><td></td></tr></tfoot>
        </table></div>
        {r.missing > 0 && <p className="bad">{r.missing} material(s) have no bazaar or AH price yet, so the cost is unknown.</p>}
      </div>

      {others.length > 0 && (
        <div className="card">
          <h2>Other recipes for this item</h2>
          <ul>{others.map((o) => <li key={o.idx}><Link href={`/crafts/${o.idx}`}>{o.kind} · {o.materials.map((m) => `${units(m.qty)}× ${m.name}`).join(', ')}{o.count > 1 ? ` → ×${o.count}` : ''}</Link></li>)}</ul>
        </div>
      )}
    </>
  );
}
