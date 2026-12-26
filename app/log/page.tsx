import { getProductNames } from '@/lib/queries';
import { getLogSettings, listLog } from '@/lib/profitlog';
import { LogClient } from './LogClient';
import { notFound } from 'next/navigation';
import { ensurePub, PUBLIC } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function LogPage() {
  if (PUBLIC) notFound(); // your personal trade log: local only
  await ensurePub();
  let entries: ReturnType<typeof listLog> = [];
  let settings = { goal: 1_000_000_000, startPurse: 0 };
  let error: string | null = null;
  try {
    entries = listLog();
    settings = getLogSettings();
  } catch (e) {
    error = (e as Error).message;
  }
  return (
    <>
      <h1>Profit log</h1>
      <p className="lede">Log your trades by hand. Net profit = quantity × (sell × (1 − tax) − buy). Stored in your local database only.</p>
      {error && <div className="warnbox">{error}</div>}
      <LogClient entries={entries} settings={settings} products={[...new Set(getProductNames().map((p) => p.name))]} />
    </>
  );
}
