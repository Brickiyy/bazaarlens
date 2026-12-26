import { NextResponse } from 'next/server';
import { PUBLIC } from '@/lib/pub';

const off = () => NextResponse.json({ error: 'Not available on the hosted site' }, { status: 404 });
import { findArb, type Arb } from '@/lib/arb';
import { getLatest } from '@/lib/queries';

export const dynamic = 'force-dynamic';

/** GET /api/arbs?tax=1.25: products whose books are crossed right now (read-only). */
export function GET(req: Request) {
  if (PUBLIC) return off();
  const tax = Number(new URL(req.url).searchParams.get('tax') ?? 1.25);
  const rate = Number.isFinite(tax) && tax >= 0 && tax < 100 ? tax / 100 : 0.0125;
  const latest = getLatest();
  const arbs = latest
    .map((r) => findArb(r.id, r.name, r.offers, r.orders, rate))
    .filter((a): a is Arb => a != null)
    .sort((a, b) => b.profit - a.profit);
  return NextResponse.json({ ts: latest[0]?.ts ?? null, arbs });
}
