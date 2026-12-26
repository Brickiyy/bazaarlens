import type { Metadata } from 'next';
import { ArbWatch } from '@/components/ArbWatch';
import { Header } from '@/components/Header';
import { MayorBanner } from '@/components/MayorBanner';
import { OrderWatch } from '@/components/OrderWatch';
import { getElection, getEventTags } from '@/lib/events';
import { getProductNames, getStatus } from '@/lib/queries';
import './globals.css';
import { ensurePub, PUBLIC } from '@/lib/pub';

export const metadata: Metadata = {
  title: 'BazaarLens',
  description: 'Free Hypixel SkyBlock Bazaar & AH tools: best flips right now, craft and forge profits, NPC flips, pump detector. Read-only, no mods.',
};
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await ensurePub();
  return (
    <html lang="en">
      <body>
        <Header status={getStatus()} products={getProductNames()} isPublic={PUBLIC} />
        <div className="subbar">
          <MayorBanner election={getElection()} configError={getEventTags().error} />
          {!PUBLIC && <OrderWatch />}
          {!PUBLIC && <ArbWatch />}
        </div>
        <main>{children}</main>
        <footer>
          Read-only analysis of the public Hypixel API. This tool never interacts with the game. All trades are yours to make manually.
          <br />Not affiliated with or endorsed by Hypixel. Prices change fast: always check in game before buying. Not financial advice.
        </footer>
      </body>
    </html>
  );
}
