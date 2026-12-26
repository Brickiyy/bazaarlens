import { getFusionData } from '@/lib/fusion';
import { FusionClient } from './FusionClient';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

export default async function FusionPage() {
  await ensurePub();
  const data = getFusionData();
  const unverified = data.recipes.filter((r) => !r.verified).length;
  return (
    <>
      <h1>Shard fusion</h1>
      <p className="lede">
        Recipes from <code>config/fusions.json</code>. Inputs are priced at their top <b>buy order + 0.1</b> (or the lowest sell offer when
        nobody has a buy order), the output at its <b>lowest sell offer</b> minus tax. Inputs written as a rule (&ldquo;Panda family&rdquo;,
        &ldquo;rare or higher&rdquo;) use the cheapest matching shard that actually trades. Profit per hour is limited by whichever is
        slowest: buyers for the output, or sellers filling your input buy orders.
      </p>
      {data.error && <div className="warnbox">{data.error}</div>}
      {!data.shardsKnown && <div className="warnbox">Shard rarities and families haven&apos;t been downloaded yet, so rule-based inputs match nothing. Run <code>npm run neu:sync</code> or restart <code>npm run dev</code>.</div>}
      {unverified > 0 && (
        <div className="warnbox">
          {unverified} recipe{unverified > 1 ? 's use' : ' uses'} quantities that aren&apos;t confirmed (marked <b>unverified</b>). No public data source
          lists exact fusion amounts. Check the inputs and output count in the Fusion Machine on Galatea, fix them in{' '}
          <code>config/fusions.json</code>, and set <code>&quot;verified&quot;: true</code>.
        </div>
      )}
      <FusionClient recipes={data.recipes} />
    </>
  );
}
