import { NextResponse } from 'next/server';
import { PUBLIC } from '@/lib/pub';

const off = () => NextResponse.json({ error: 'Not available on the hosted site' }, { status: 404 });
import { getMyOrders } from '@/lib/myorders';

export const dynamic = 'force-dynamic';

/** GET /api/myorders: your open orders (from the game's chat log) vs the live book. Read-only. */
export function GET() {
  if (PUBLIC) return off();
  try {
    return NextResponse.json(getMyOrders());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
