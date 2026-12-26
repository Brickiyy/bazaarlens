'use client';
import Link from 'next/link';
import { exact, hideOrder, useMyOrders } from '@/components/OrderWatch';
import { ago, hours, itemHref } from '@/lib/format';

const STATE = {
  top: <span className="ok">● first</span>,
  outbid: <span className="bad">● outbid</span>,
  new: <span className="muted" title="Listed after the last API update: checked on the next one.">just listed</span>,
  'not-in-book': <span className="muted" title="Your price level is no longer in the book: most likely filled, claim it.">filled?</span>,
  'unknown-item': <span className="muted">unknown item</span>,
};

export function OrdersClient() {
  const data = useMyOrders();
  if (!data) return <p className="muted">Loading…</p>;
  if (data.error) return <div className="warnbox">{data.error}</div>;
  if (!data.logDir) return <div className="warnbox">No game log found. Set BAZAAR_LOG_DIR to your client&apos;s logs folder.</div>;
  const orders = [...data.orders].sort((a, b) => Number(b.state === 'outbid') - Number(a.state === 'outbid') || a.item.localeCompare(b.item));
  return (
    <>
      <p className="muted">
        Log: <code>{data.logDir}</code> · written {ago(data.logUpdated)} · book {ago(data.bookTs)}
      </p>
      {orders.length === 0 ? (
        <p className="muted">No open orders found in the last 7 days of chat log.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th className="left">Item</th><th className="left">Type</th><th>Units</th><th>Left</th><th>Your price</th><th>Best price</th>
              <th>Beaten by</th><th>Units ahead</th><th>Clears in</th><th>Re-list at</th><th className="left">Status</th><th></th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.key}>
                <td className="left">{o.id ? <Link href={itemHref(o.id)}>{o.item}</Link> : o.item}</td>
                <td className="left">{o.side === 'buy' ? 'Buy order' : 'Sell offer'}</td>
                <td>{o.amount.toLocaleString('en-US')}</td>
                <td>{o.left?.toLocaleString('en-US') ?? '—'}</td>
                <td>{exact(o.price)}</td>
                <td>{exact(o.top)}</td>
                <td className={o.state === 'outbid' ? 'neg' : ''}>{o.state === 'outbid' ? exact(o.by) : '—'}</td>
                <td className={o.state === 'outbid' ? 'neg' : ''}>{o.state === 'outbid' || o.state === 'top' ? o.ahead.toLocaleString('en-US') : '—'}</td>
                <td>{o.state === 'outbid' ? hours(o.etaH) : '—'}</td>
                <td>{o.state === 'outbid' ? <b>{exact(o.suggest)}</b> : '—'}</td>
                <td className="left">{STATE[o.state]}</td>
                <td>
                  <button type="button" title="Not in your Bazaar orders any more? Hide it. (Filled orders are sometimes removed without a chat message.)" onClick={() => hideOrder(o.key)}>
                    gone
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      <p className="muted"><small>&quot;Clears in&quot; = time until the units ahead of you are gone at the 7-day average speed. Orders placed more than 3 days ago are not shown.</small></p>
    </>
  );
}
