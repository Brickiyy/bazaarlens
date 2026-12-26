import { NextResponse } from 'next/server';
import { PUBLIC } from '@/lib/pub';

const off = () => NextResponse.json({ error: 'Not available on the hosted site' }, { status: 404 });
import { addLog, deleteLog, getLogSettings, listLog, setLogSettings } from '@/lib/profitlog';

export const dynamic = 'force-dynamic';

const fail = (e: unknown) => NextResponse.json({ error: (e as Error).message }, { status: 400 });

export function GET() {
  if (PUBLIC) return off();
  try {
    return NextResponse.json({ entries: listLog(), settings: getLogSettings() });
  } catch (e) {
    return fail(e);
  }
}

/** POST { item, buy, sell, qty, tax?, ts? } adds an entry; POST { settings: { goal?, startPurse? } } saves settings. */
export async function POST(req: Request) {
  if (PUBLIC) return off();
  try {
    const body = await req.json();
    if (body.settings) setLogSettings(body.settings);
    else addLog(body);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

export function DELETE(req: Request) {
  if (PUBLIC) return off();
  try {
    deleteLog(Number(new URL(req.url).searchParams.get('id')));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
