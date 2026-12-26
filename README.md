# BazaarLens: Hypixel SkyBlock Bazaar analyzer

A local, **read-only** analysis dashboard for the Hypixel SkyBlock Bazaar. It only reads the public Hypixel API
and shows you data. It never connects to the game, sends inputs or automates anything. You trade manually.

| Page | What it shows |
|---|---|
| **Margin flips** (`/`) | Buy order → sell offer spread after tax (default 1.25%), margin %, **current** insta-buy / insta-sell rates, Activity (dying / hot), Order war, est. profit/hour. Filters for budget, volume, margin, spiked / event / dying items. |
| **NPC flips** (`/npc`) | Items whose bazaar price is below what an NPC pays, via insta-buy or via a buy order. |
| **Spike detector** (`/spikes`) | Items priced more than X% above their own 24h/7d median (from your stored history), labelled *likely manipulated: don't buy into this*. |
| **Fill time** (`/fill`) | For an order size (coins or units): hours until your buy order fills, until your sell offer fills, the round trip and profit per hour of it. |
| **Overnight** (`/overnight`) | Budget, hours away, max items, max % per item → a suggested set of buy orders with quantities, expected fills and expected profit. |
| **Crafts** (`/crafts`) | Every crafting + forge recipe (from the NotEnoughUpdates repo) priced live: materials via insta-buy or buy orders, output via bazaar sell offer or AH median, profit after tax, margin, output volume, unlock requirement. Click a row for the full material list. |
| **Fusion** (`/fusion`) | Shard fusion recipes from `config/fusions.json`: input cost (buy orders + 0.1), output value (sell offer after tax), profit per fusion, margin, output volume, profit/hour, and the profit if you already own one input. An "I own X of shard Y" planner compares selling against every fusion that uses Y. |
| **BIN snipes** (`/snipes`) | Active BINs ≥ X% (default 15%) under the median recent *sale* price of the same kind of item, with profit after AH fees and a copy button for `/viewauction <uuid>`. |
| **Pets** (`/pets`) | Level 1–10 vs max-level (100/200) median sale prices per pet + rarity, sales/day at both ends, XP needed, coins per 1M XP. |
| **Mayors** (`/mayors`) | Current mayor + minister + perks, the running election with vote shares and projected winner, and per-mayor price effects once your history covers more than one mayor. |
| **Profit log** (`/log`) | Log trades by hand; net after tax, totals per day/week, best/worst items, progress bar toward your goal (default 1B). |
| **Item detail** (`/item/<ID>`) | Price + volume charts over your history (24h / 7d / 30d / all), the full current order book and past price spikes. |

On every page:
- **Mayor banner**: current mayor + minister and their perks (hover a perk for its description), refreshed every 30 min.
- **Arb watch**: every 15 s the page checks for *crossed books* (highest buy order × (1 − tax) > lowest sell offer) and shows
  them in a highlighted strip, with an optional sound and browser notification. It walks both books to show how many units
  and how much profit are really there. Alert only. In practice these are very rare and close within seconds.

## Running it on Windows

1. Install **Node.js 20 LTS or newer** from <https://nodejs.org> (the default installer is fine).
2. Open PowerShell in this folder and install dependencies once:
   ```powershell
   npm install
   ```
3. Start everything (bazaar poller, AH poller and dashboard) together:
   ```powershell
   npm run dev
   ```
4. Open <http://localhost:3000>. The first snapshot arrives within a minute. Leave it running to build history:
   the 24h median becomes meaningful after about a day, the 7d median after about a week.

Stop with `Ctrl+C`. Data is kept in `data\bazaar.db` and survives restarts. Gaps while the tool is off are fine.

**Faster, lighter mode** (recommended for leaving it on all day):
```powershell
npm run build
npm start
```

**Only collect data** (no web server): `npm run poller` (bazaar) and `npm run ah` (auction house), each in its own terminal.
**Re-download recipes now:** `npm run neu:sync` (otherwise the AH poller checks for a new NEU commit once a day).

Want it collecting whenever the PC is on? Create a Windows Task Scheduler task "At log on" that runs
`npm.cmd run poller` with *Start in* set to this folder.

## How it works

- `poller/index.ts` fetches `https://api.hypixel.net/v2/skyblock/bazaar` every **30 s** (no API key needed; the endpoint is
  served from Cloudflare's cache and refreshes about every 20 s, so this adds no load and has no rate limit),
  `https://api.hypixel.net/v2/resources/skyblock/items` at startup + daily for names and NPC prices, and
  `https://api.hypixel.net/v2/resources/skyblock/election` every 30 min. Set `POLL_SECONDS` to change the interval.
  Bazaar items the items API doesn't list (enchantments, shards, essences) get names generated from their IDs.
- Errors and rate limits: exponential backoff (network errors 15 s → 30 s → …, HTTP errors 60 s → …, max 15 min,
  honours `Retry-After`). The dashboard keeps showing the last good data and says so in the header.
- Next.js (App Router) reads the same SQLite file (WAL mode) and recomputes everything on each request.
  Pages auto-refresh every 60 s (toggle in the header). Your filter settings are remembered in the browser.

### Auction House (`poller/ah.ts`, `data/ah.db`)

- The auctions endpoint is ~45 pages × ~1.2 MB. New listings always appear on page 0, so the AH poller fetches **page 0 every
  minute** and **all pages every 10 min** (`AH_FULL_SCAN_MIN`), plus `auctions_ended` every minute for real sale prices.
  That's ~8 MB/min instead of ~56 MB/min. Each listing's `item_bytes` (base64 → gzip → NBT) is decoded once and cached.
- **Value key** = base item + recombobulated + stars (+ master stars); pets = type + rarity + level bucket
  (1–10, 11–49, 50–89, 90–99, 100, 100–149, 150–199, 200). Single-enchant books map to `ENCHANTMENT_<NAME>_<LVL>`.
  Reforge, enchants, hot potato books, dye and gems are decoded and shown but not part of the key.
- Every 5 min the poller recomputes, per key, the **median / quartiles of actual sales** over the last 7 days (`AH_STATS_DAYS`)
  and sales per day. A median is marked **low confidence** with < 5 sales or when the middle half of sales spans more than ±25%.
  Sales are kept 30 days (`AH_SALES_DAYS`).
- AH fees used: listing 1% (< 10M) / 2% (≥ 10M) / 2.5% (≥ 100M) + 1% claim tax above 1M. **Verify in game.** There's an
  "AH fee multiplier" on the Crafts and BIN snipes tabs if they change.

### Recipes: NotEnoughUpdates repo

Recipes aren't in the Hypixel API. On startup and then daily, the AH poller checks the latest commit of
[NotEnoughUpdates-REPO](https://github.com/NotEnoughUpdates/NotEnoughUpdates-REPO) and, if it changed, downloads the archive and
parses it in memory (only `items/*.json`, `constants/pets.json` and `constants/attribute_shards.json`, only as JSON) into `data/neu/`: ~2,700
crafting/forge recipes, display names, the pet XP tables and shard rarities/families. NEU IDs are translated to Hypixel ones (`ULTIMATE_WISE;5` →
`ENCHANTMENT_ULTIMATE_WISE_5`, `ENDER_DRAGON;4` → `PET_ENDER_DRAGON_LEGENDARY`, `INK_SACK-4` → `INK_SACK:4`). Craft flips don't
recurse into sub-recipes: materials are priced as bought, not crafted.

### Mayor tagging

Every hourly bazaar row and every AH sale stores the mayor in office. Terms follow the SkyBlock calendar (a mayor takes office on
Late Spring 27; one SkyBlock year = 124 real hours). The Mayors tab compares each item's average price under one mayor with its
average across all mayors in your history. That needs ≥ 24 h under at least two mayors, so it says *insufficient data* at first.
Until then it lists the items `config/events.json` links to the projected winner. No third-party backfill is used.

### Hypixel's confusing field names (verified against live data)

| API field | Actually means |
|---|---|
| `buy_summary` | **Sell offers**: what you pay to insta-buy, cheapest first (max 30 levels) |
| `sell_summary` | **Buy orders**: what you get when insta-selling, highest first (max 20 levels) |
| `quick_status.buyPrice / buyVolume / buyOrders` | insta-buy price; units & orders on the sell-offer side |
| `quick_status.sellPrice / sellVolume / sellOrders` | insta-sell price; units & orders on the buy-order side |
| `buyMovingWeek` | units insta-bought in the last 7 days (demand) |
| `sellMovingWeek` | units insta-sold in the last 7 days (supply into buy orders) |

Notes: `quick_status` prices are an average of the top ~2% of the book, not the exact best price, so the flip pages use
the actual best book level. The order book is truncated, so buy-out costs can be lower bounds (shown as `≥`).
About 420 products are completely empty (price 0) and are ignored.

### Recent activity: why not just use the weekly numbers?

`buyMovingWeek` / `sellMovingWeek` are rolling 7-day totals, so they lag badly: an event item keeps showing huge volume for
days after the event ended. The textbook fix is rate(now) ≈ W/168 + ΔW/Δt. But your own snapshots show Hypixel's counter
doesn't decay smoothly: **old trades expire in 30-minute batches**. Within about a minute of every :00 and :30 UTC the counter
drops by a week-old half hour, and in between it only goes up. So:

- every increase between two consecutive snapshots is exactly the new trades in that interval;
- intervals touching a :00/:30 boundary (−60 s … +120 s) or a poller gap are skipped;
- **current rate = Σ increases ÷ clean time** over the last 1 h (the 6 h figure is in the cell tooltip).

No guess about last week is needed. It undercounts slightly (the skipped boundary minutes) and is noisy over 1 h for slow
items. See `lib/activity.ts` / `lib/movingWeek.ts`. The hourly "units traded" used by the volume charts and spike stats
use the same rule. Versions before this one overcounted them, and the poller recomputes the stored raw-data hours once on startup.

- **Activity** = current rate ÷ weekly rate on the slower side. **dying** < 0.5×, **hot** > 1.5×.
- Profit/h uses current rates by default (switch "Volume source" to weekly average to compare). Where an item has less than
  2 h of history, or the poller wasn't running an hour ago, it says **not enough history** and falls back to the weekly
  average, marked `wk`.
- **Order war** = how many times the best buy-order / sell-offer price changed in the last hour (busier side):
  low < 6, medium 6–29, high ≥ 30 (polling every 30 s caps it at ~120).

### Mayors & events: `config/events.json`

Maps mayors, ministers and events to the bazaar items they move (Diana → Griffin Feather, Chimera, Ancient Claw…). Every listed
item gets an **event** badge, red while that mayor/minister is in office or the event is marked `"active": true`. "Hide event
items" filters them out and Overnight mode never suggests them. Edit the file any time: changes apply on the next refresh.
Events (Spooky Festival, Season of Jerry) aren't in the API, so flip their `active` flag yourself.

### Overnight mode

Score = margin after tax × flip rate × stability. Flip rate = min(current insta-sell rate, current insta-buy rate): insta-sellers fill
your buy orders, but you only profit once insta-buyers take the units off you again (ranking on insta-sells alone picks
one-sided dump markets that take weeks to sell). Stability = 1 ÷ (1 + 10 × CV) and CV is the coefficient
of variation of hourly average prices over the last 24 h. Excluded: spiked, event-tagged, Activity < 0.7, margin < 3%
(both adjustable), margin > 100% (dead markets) and items without enough history. Budget is allocated greedily down the ranking
(max N items, max X% each). Each quantity is capped at 1.25× the fills you can expect (current insta-sell rate × your share × hours),
so coins don't sit in orders that won't fill. Expected fills = flip rate × your share × hours.

### Shard fusion: `config/fusions.json`

NEU has each shard's rarity and family but **no fusion recipes**, and no public source lists exact quantities, so recipes
live in `config/fusions.json`. The page re-reads it on every load. Each recipe has two inputs and an output:

```json
{ "name": "Pandarai from Mochibear + Glacite Walker",
  "a": { "id": "SHARD_MOCHIBEAR", "qty": 5 },
  "b": { "id": "SHARD_GLACITE_WALKER", "qty": 5 },
  "out": { "id": "SHARD_PANDARAI", "qty": 2 },
  "verified": false }
```

An input can also be a rule: `{ "family": "Panda", "qty": 5 }`, `{ "minRarity": "RARE", "qty": 5 }` (optionally with `rarity`,
`ids`, `exclude`). The page then uses the cheapest matching shard, skipping ones with fewer than N insta-sells/hour or whose
top buy order is below X% of the sell offer (crashed or baited books). Unconsumable shards (Chameleon) are never picked.
The seeded quantities follow the wiki's general rule (5 of a normal first input, Special Fusion yields 2). Check each recipe in
the Fusion Machine, correct it, and set `"verified": true`. Until then, rows carry an **unverified** badge.

### Profit log

Stored in the main database (`profit_log` table). The web app writes nothing else. Net = quantity × (sell × (1 − tax) − buy).
The goal bar shows *starting purse + all logged profit* against your goal; set both on the tab.

### Storage & retention

| Data | Kept |
|---|---|
| Raw 30 s snapshots incl. top-5 levels of both books (written only when something changed) | 24 h |
| After that: 1 snapshot per product per 15 min, books dropped | 30 days |
| Hourly aggregates (avg/min/max price, est. units traded) used for medians, spikes, long charts | forever |

Roughly 2.5 M raw rows/day at 30 s polling. Expect the DB to level off around **1.5–2 GB** after a month, then grow
~1 GB/year from the hourly table. `data/ah.db` adds roughly 50–100 MB per week of sales. Override with environment variables `POLL_SECONDS`, `RAW_RETENTION_HOURS`,
`THINNED_RETENTION_DAYS`, or `BAZAAR_DB` (path to the database file).

### Estimates you should know about

- **Profit/hour** = net spread × the slower side's rate (current or weekly). That's the whole market's throughput. You compete
  with every other order at the top, so "Your profit/h", Fill time and Overnight only count your **share** (default 10%,
  one shared setting).
- **Units traded per hour** = increases of the 7-day counters between snapshots, skipping the half-hourly expiry
  batches (see above). Close to exact for busy items, slightly low overall.
- **Spikes** = an hour averaging more than 150% of its trailing 24h median. "Fell back" = back under 110% of that median.

## Troubleshooting

- **`UNABLE_TO_VERIFY_LEAF_SIGNATURE` / `SELF_SIGNED_CERT_IN_CHAIN` in the poller log.** Your antivirus scans HTTPS
  (Avast, AVG, Kaspersky, ESET, Bitdefender…) and re-signs traffic with its own root certificate, which Node doesn't trust by default.
  The poller automatically trusts the Avast/AVG certificate (`C:\ProgramData\...\wscert.pem`) and anything in
  `NODE_EXTRA_CA_CERTS`; it logs which file it picked up at startup. For another antivirus, export its root certificate
  as a `.pem` file and point the poller at it:
  ```powershell
  $env:BAZAAR_EXTRA_CA = "C:\path\to\antivirus-root.pem"
  npm run dev
  ```
  (Alternatively, exclude `api.hypixel.net` from your antivirus' HTTPS scanning.)
- **`EPERM ... .next\trace`.** Another `next dev` is already running from this folder (check other terminals). Close it,
  delete the `.next` folder and start again.
- **`npm install` fails building `better-sqlite3`.** It ships prebuilt binaries for current Node LTS versions. If yours is
  very new or very old, install Node 20/22 LTS. As a last resort, install "Desktop development with C++" from the Visual Studio
  Build Tools and retry.
- **Port 3000 in use.** Run `npx next dev -p 3001` alongside `npm run poller`.
- **"not enough history" everywhere.** Current rates need ≥ 2 h of snapshots and a snapshot from about 1 h ago. After a gap
  (PC asleep, poller stopped), give it an hour.
- **Mayor banner says "not fetched yet".** The poller fetches it at startup. Restart `npm run dev` if you upgraded while it
  was running.

## Hosted version (public, free)

The public website runs the same code in **public mode** (`PUBLIC_MODE=1`) on Vercel:

- **Data:** `.github/workflows/publish.yml` runs every ~5 minutes on GitHub Actions. It restores the SQLite
  databases from the Actions cache, runs both pollers for ~4 minutes, then `scripts/publish.ts` builds small gzipped
  JSON files (medians, activity, AH stats, recipes, 30-day item history) and uploads them to a public Supabase
  Storage bucket (`pub`). Repo secrets needed: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`.
- **Website:** Vercel env vars `PUBLIC_MODE=1` and `PUB_DATA_URL=<supabase>/storage/v1/object/public/pub`. Live order
  books come straight from the Hypixel bazaar endpoint; everything historical comes from the published files.
- **Personal features are off** in public mode: My orders (reads your chat log), Profit log, order/arb alerts.

Test public mode locally: `npx tsx --conditions=react-server scripts/publish.ts` (writes `out/pub/`), serve that
folder on a port, then `NEXT_DIST_DIR=.next-pub PUBLIC_MODE=1 PUB_DATA_URL=http://localhost:4000 npx next dev -p 3001`.
