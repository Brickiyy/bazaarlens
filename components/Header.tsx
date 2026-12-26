'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ago, itemHref } from '@/lib/format';
import type { Status } from '@/lib/queries';
import { usePersisted } from './usePersisted';

const NAV: [string, string][] = [
  ['/', 'Best now'],
  ['/margin', 'Margin flips'],
  ['/npc', 'NPC flips'],
  ['/spikes', 'Spike detector'],
  ['/fill', 'Fill time'],
  ['/overnight', 'Overnight'],
  ['/crafts', 'Crafts'],
  ['/fusion', 'Fusion'],
  ['/snipes', 'BIN snipes'],
  ['/pets', 'Pets'],
  ['/mayors', 'Mayors'],
  ['/orders', 'My orders'],
  ['/log', 'Profit log'],
];

const PRIVATE_PAGES = new Set(['/orders', '/log']);

export function Header({ status, products, isPublic = false }: { status: Status | null; products: { id: string; name: string }[]; isPublic?: boolean }) {
  const path = usePathname();
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [auto, setAuto] = usePersisted('autorefresh', true);
  const [q, setQ] = useState('');

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => router.refresh(), 60_000);
    return () => clearInterval(t);
  }, [auto, router]);

  const go = (v: string) => {
    const needle = v.trim().toLowerCase();
    const hit = products.find((p) => p.name.toLowerCase() === needle || p.id.toLowerCase() === needle)
      ?? products.find((p) => p.name.toLowerCase().includes(needle) || p.id.toLowerCase().includes(needle));
    if (hit) {
      router.push(itemHref(hit.id));
      setQ('');
    }
  };

  const stale = status?.lastSnapshotTs ? now - status.lastSnapshotTs > 5 * 60_000 : true;
  const pollerDead = status?.heartbeat ? now - status.heartbeat > 20 * 60_000 : true;

  return (
    <header>
      <Link href="/" className="brand">Bazaar<span>Lens</span></Link>
      <nav>
        {NAV.filter(([href]) => !isPublic || !PRIVATE_PAGES.has(href)).map(([href, label]) => (
          <Link key={href} href={href} className={path === href ? 'active' : ''}>{label}</Link>
        ))}
      </nav>
      <form className="search" onSubmit={(e) => { e.preventDefault(); go(q); }}>
        <input list="products" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find item…" />
        <datalist id="products">
          {products.map((p) => <option key={p.id} value={p.name}>{p.id}</option>)}
        </datalist>
      </form>
      <div className="status" suppressHydrationWarning>
        {!status ? (
          <span className="bad">{isPublic ? 'Data unavailable right now.' : 'No database yet. Start the poller.'}</span>
        ) : (
          <>
            <span className={stale ? 'warn' : 'ok'} suppressHydrationWarning>● data {ago(status.lastSnapshotTs, now)}</span>
            {status.failures > 0 && (
              <span className="bad" title={status.lastError ?? ''}> · {status.failures} failed fetches, showing last good data</span>
            )}
            {pollerDead && <span className="bad">{isPublic ? ' · data update delayed' : ' · poller not running?'}</span>}
          </>
        )}
        <label className="auto"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> auto-refresh</label>
      </div>
    </header>
  );
}
