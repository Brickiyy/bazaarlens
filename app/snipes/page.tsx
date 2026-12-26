import { getAhStatus, getSnipeCandidates } from '@/lib/ahqueries';
import { ago } from '@/lib/format';
import { SnipesClient } from './SnipesClient';
import { SNIPES_FILE, ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function SnipesPage() {
  await ensurePub([SNIPES_FILE]);
  const status = getAhStatus();
  const rows = getSnipeCandidates();
  return (
    <>
      <h1>BIN snipes</h1>
      <p className="lede">
        Active Buy-It-Now listings priced well under what that exact kind of item (same base item, recombobulated or not, same stars; pets
        by rarity and level range) has <b>actually sold for</b> recently, from <code>auctions_ended</code>. Profit assumes you relist at the
        median and pay AH fees. Copy the command and open the auction in game yourself; nothing is bought for you. Reforges, enchants,
        hot potato books and gems are not part of the comparison, so open the auction and check them before buying.
      </p>
      {!status ? (
        <div className="warnbox">No AH data yet. Start the AH poller (<code>npm run dev</code> starts it), then wait a few minutes.</div>
      ) : (
        <div className="summary">
          <div><span>Active auctions</span><b>{status.totalAuctions?.toLocaleString() ?? '—'}</b></div>
          <div><span>Sales recorded</span><b>{status.salesCount.toLocaleString()}</b></div>
          <div><span>Sales history</span><b>{status.coverageDays == null ? '—' : status.coverageDays < 1 ? `${(status.coverageDays * 24).toFixed(1)} h` : `${status.coverageDays.toFixed(1)} d`}</b></div>
          <div><span>Last full scan</span><b>{ago(status.fullScanTs)}</b></div>
          <div><span>Medians updated</span><b>{ago(status.statsTs)}</b></div>
        </div>
      )}
      {status && (status.coverageDays ?? 0) < 1 && (
        <div className="warnbox">
          Only {((status.coverageDays ?? 0) * 24).toFixed(1)} h of sales so far. Medians are based on few sales and many will show as low
          confidence. Let the AH poller run for a day or two before trusting snipes.
        </div>
      )}
      {status && status.errors.length > 0 && <p className="bad" style={{ fontSize: 12.5 }}>Recent errors (last good data kept): {status.errors.join(' · ')}</p>}
      <SnipesClient rows={rows} />
    </>
  );
}
