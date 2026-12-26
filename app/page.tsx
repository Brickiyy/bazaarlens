import Link from 'next/link';
import { NoData } from '@/components/NoData';
import { getBest, HOME_TAX, type BestCraft, type Mover } from '@/lib/best';
import { coins, hours, itemHref, pct, units } from '@/lib/format';
import { getLatest } from '@/lib/queries';
import { ensurePub } from '@/lib/pub';

export const dynamic = 'force-dynamic';

function Section({ title, sub, more, children }: { title: string; sub: string; more?: string; children: React.ReactNode }) {
  return (
    <section className="best">
      <div className="best-head">
        <div><h2>{title}</h2><p>{sub}</p></div>
        {more && <Link href={more} className="best-more">See all →</Link>}
      </div>
      {children}
    </section>
  );
}

function Empty() {
  return <p className="muted best-empty">Nothing worth it right now.</p>;
}

function CraftList({ rows, showTime }: { rows: BestCraft[]; showTime?: boolean }) {
  if (!rows.length) return <Empty />;
  return (
    <ol className="picks">
      {rows.map((r) => (
        <li key={r.idx}>
          <div className="pick-main">
            <Link href={`/crafts/${r.idx}`}>{r.name}</Link>{r.count > 1 && <small> ×{r.count}</small>}
            {showTime && r.duration ? <span className="badge amber">{hours(r.duration / 3600)}</span> : null}
            {r.requirement && <small className="req">{r.requirement.replace('The Forge (Dwarven Mines) · ', '')}</small>}
          </div>
          <div className="pick-nums">
            <b className="pos">+{coins(r.profit)}</b>
            <small>insta · {r.profitOrder != null ? <>+{coins(r.profitOrder)} with orders</> : null}</small>
            <small>cost {coins(r.cost)} · sell {coins(r.sellAt)} · {r.soldOn === 'ah' ? `${units(r.sellsH * 24)}/day AH` : `${units(r.sellsH)}/h`}</small>
          </div>
        </li>
      ))}
    </ol>
  );
}

function MoverList({ rows, kind }: { rows: Mover[]; kind: 'up' | 'down' }) {
  if (!rows.length) return <Empty />;
  return (
    <ul className="movers">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={itemHref(r.id)}>{r.name}</Link>
          <span className={kind === 'up' ? 'neg' : 'pos'}>{kind === 'up' ? '+' : ''}{pct(r.ratio - 1, 0)}</span>
          <small>{coins(r.ask)} vs {coins(r.median)}</small>
        </li>
      ))}
    </ul>
  );
}

export default async function Home() {
  await ensurePub();
  if (!getLatest().length) return <NoData />;
  const b = getBest();

  return (
    <>
      <div className="hero">
        <h1>Best right now</h1>
        <p className="lede">
          The top money-makers on the Bazaar and AH this minute, with <b>pumped items removed</b> (over 30% above its 7-day or 50% above its
          90-day median) and dead or contested markets skipped. Insta-buy costs include the 4% fee; sales include {pct(HOME_TAX, 2)} bazaar
          tax or AH fees. Click any item for charts.
        </p>
      </div>

      <div className="best-grid">
        <Section title="Order flips" sub="Buy order 0.1 above the top bid, sell offer 0.1 under the lowest ask. Profit/h assumes you fill 10% of volume." more="/margin">
          {b.flips.length ? (
            <ol className="picks">
              {b.flips.map((r) => (
                <li key={r.id}>
                  <div className="pick-main">
                    <Link href={itemHref(r.id)}>{r.name}</Link>
                    {r.war === 'medium' && <span className="badge amber" title="Top price changes often: expect to re-bid">busy</span>}
                    <small className="req">buy @ {coins(r.buyAt)} → sell @ {coins(r.sellAt)}</small>
                  </div>
                  <div className="pick-nums">
                    <b className="pos">+{coins(r.profitH)}/h</b>
                    <small>{coins(r.net)} each · {pct(r.margin)} · {units(r.unitsH)}/h traded</small>
                  </div>
                </li>
              ))}
            </ol>
          ) : <Empty />}
        </Section>

        <Section title="Instant crafts" sub="Insta-buy every material, craft, list on the bazaar. Profit per craft." more="/crafts">
          <CraftList rows={b.crafts} />
        </Section>

        <Section title="Forge" sub="Same idea, but it sits in a forge slot. Needs the HotM level shown." more="/crafts">
          <CraftList rows={b.forge} showTime />
        </Section>

        <Section title="Craft → Auction House" sub="Sold on the AH at the median of recent sales (not lowest BIN). Check lowest BIN in game first." more="/crafts">
          <CraftList rows={b.ahCrafts} />
        </Section>

        <Section title="NPC flips" sub="Insta-buy below what an NPC pays (fee included). Daily NPC sell limit applies." more="/npc">
          {b.npc.length ? (
            <ol className="picks">
              {b.npc.map((r) => (
                <li key={r.id}>
                  <div className="pick-main"><Link href={itemHref(r.id)}>{r.name}</Link><small className="req">{coins(r.cost)} → NPC {coins(r.npc)}</small></div>
                  <div className="pick-nums"><b className="pos">+{coins(r.profit)}</b><small>{units(r.units)} units available</small></div>
                </li>
              ))}
            </ol>
          ) : <Empty />}
        </Section>

        <Section title="Pumped: avoid buying" sub="Far above their usual price (7-day or 90-day median). Good time to SELL these if you hold them." more="/spikes">
          <MoverList rows={b.pumped} kind="up" />
        </Section>

        <Section title="Dipped: possible buy-low" sub="Well under their usual price. Could recover, could keep falling: check the chart first.">
          <MoverList rows={b.dips} kind="down" />
        </Section>
      </div>
    </>
  );
}
