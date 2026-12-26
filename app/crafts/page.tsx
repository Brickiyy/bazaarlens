import { getCraftRows } from '@/lib/crafts';
import { loadNeu } from '@/lib/neu';
import { ago } from '@/lib/format';
import { CraftsClient } from './CraftsClient';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function CraftsPage() {
  await ensurePub();
  const neu = loadNeu();
  const rows = getCraftRows()
    .filter((r) => r.outSource !== 'missing')
    // the table only needs a summary of the materials; the detail page shows them all
    .map(({ materials, ...r }) => ({ ...r, nMaterials: materials.length, ahMaterials: materials.filter((m) => m.source === 'ah').length }));

  return (
    <>
      <h1>Craft flips</h1>
      <p className="lede">
        Every crafting and forge recipe from the NotEnoughUpdates repo
        {neu.meta ? <> (synced {ago(neu.meta.syncedAt)}, commit <code>{neu.meta.sha.slice(0, 7)}</code>)</> : ''}, priced live. Materials cost
        either <b>insta-buy</b> (lowest sell offer) or <b>buy order</b> (top buy order + 0.1); non-bazaar materials use their AH median.
        The output is valued at its bazaar sell offer − 0.1, or for AH items at the <b>median of recent sales</b> (not lowest BIN), minus
        tax. Check the requirement column: you may not have every recipe unlocked.
      </p>
      {!neu.meta && <div className="warnbox">No recipes yet. The AH poller downloads the NEU repo on startup (<code>npm run dev</code>), or run <code>npm run neu:sync</code>.</div>}
      <CraftsClient rows={rows} />
    </>
  );
}
