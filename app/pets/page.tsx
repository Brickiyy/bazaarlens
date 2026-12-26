import { getAhStatus, getKeyStats, getLowestBins } from '@/lib/ahqueries';
import { loadNeu, petXpToMax, PET_RARITIES } from '@/lib/neu';
import { PetsClient, type PetRow } from './PetsClient';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

const TIERS = [...PET_RARITIES, 'SPECIAL', 'VERY_SPECIAL'].sort((a, b) => b.length - a.length);

export default async function PetsPage() {
  await ensurePub();
  const neu = loadNeu();
  const stats = getKeyStats();
  const lbin = getLowestBins();
  const status = getAhStatus();
  const rows: PetRow[] = [];
  if (neu.pets) {
    const bases = new Set([...stats.values()].filter((s) => s.base.startsWith('PET_')).map((s) => s.base));
    for (const base of bases) {
      const rest = base.slice(4);
      const tier = TIERS.find((t) => rest.endsWith(`_${t}`));
      if (!tier) continue;
      const type = rest.slice(0, -(tier.length + 1));
      const { maxLevel, xp } = petXpToMax(neu.pets, type, tier);
      const low = stats.get(`${base}:L1-10`);
      const max = stats.get(`${base}:L${maxLevel}`);
      if (!low && !max) continue;
      rows.push({
        base, type, tier, maxLevel, xp,
        name: (neu.names[base] ?? type.split('_').map((w) => w[0] + w.slice(1).toLowerCase()).join(' ')).replace(/^\[Lvl \{LVL\}\]\s*/, ''),
        lowMedian: low?.median ?? null, lowPerDay: low?.perDay ?? 0, lowN: low?.n ?? 0, lowLowConf: low?.lowConfidence ?? true, lowBin: lbin.get(`${base}:L1-10`) ?? null,
        maxMedian: max?.median ?? null, maxPerDay: max?.perDay ?? 0, maxN: max?.n ?? 0, maxLowConf: max?.lowConfidence ?? true, maxBin: lbin.get(`${base}:L${maxLevel}`) ?? null,
      });
    }
  }
  return (
    <>
      <h1>Pet leveling</h1>
      <p className="lede">
        For each pet and rarity: what level 1–10 copies sell for versus max-level copies (100, or 200 for the dragons that go that high),
        from actual AH sales. The spread is what leveling is worth; the XP needed comes from the NEU pet tables. Sorted by coins per million
        XP, so the top rows pay the most per unit of leveling effort. Held items, candy and skins aren&apos;t separated, so check a few
        listings before committing.
      </p>
      {!neu.pets && <div className="warnbox">Pet XP tables not downloaded yet (NEU sync runs when the AH poller starts).</div>}
      {status && (status.coverageDays ?? 0) < 2 && (
        <div className="warnbox">Only {((status.coverageDays ?? 0) * 24).toFixed(1)} h of AH sales recorded. Many pets won&apos;t have sales at both levels yet; this fills in over the next days.</div>
      )}
      <PetsClient rows={rows} />
    </>
  );
}
