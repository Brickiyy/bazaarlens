/*
 * Builds the data files the hosted (public) website reads, from the local SQLite databases the pollers fill.
 * READ-ONLY with respect to the game: it only reads our own databases and uploads JSON.
 *
 *   npx tsx --conditions=react-server scripts/publish.ts
 *
 * Writes gzipped JSON to out/pub/. If SUPABASE_URL and SUPABASE_SERVICE_KEY are set, also uploads them to the
 * public Supabase Storage bucket PUB_BUCKET (default "pub"), which the website reads via PUB_DATA_URL.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { getActivity } from '../lib/activity';
import { getAhStatus, getKeyStats, getLowestBins, getSnipeCandidates } from '../lib/ahqueries';
import { getReader } from '../lib/db';
import { getElection, getRunningElection } from '../lib/events';
import { getMayorCoverage, getMayorEffects } from '../lib/mayors';
import { loadNeu } from '../lib/neu';
import { ITEM_SHARDS, itemShard, MAYORS_FILE, PUBLIC, pubReplacer, SNIPES_FILE } from '../lib/pub';
import { getHistoryStats, getHourlySeries, getStatus } from '../lib/queries';

if (PUBLIC) throw new Error('publish must run against the local databases: unset PUBLIC_MODE');

const OUT = path.join(process.cwd(), 'out', 'pub');
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

function write(file: string, value: unknown): { file: string; bytes: Buffer } {
  const bytes = zlib.gzipSync(JSON.stringify(value, pubReplacer), { level: 9 });
  const p = path.join(OUT, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, bytes);
  return { file, bytes };
}

async function upload(files: { file: string; bytes: Buffer }[]) {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_KEY;
  const bucket = process.env.PUB_BUCKET || 'pub';
  if (!url || !key) {
    log('SUPABASE_URL / SUPABASE_SERVICE_KEY not set: files written to out/pub only');
    return;
  }
  let failed = 0;
  // a few at a time: Supabase Storage is fine with that
  for (let i = 0; i < files.length; i += 6) {
    await Promise.all(files.slice(i, i + 6).map(async ({ file, bytes }) => {
      const res = await fetch(`${url}/storage/v1/object/${bucket}/${file}`, {
        method: 'POST',
        headers: {
          // legacy service_role keys are JWTs (eyJ...) and go in Authorization too; new sb_secret_ keys only in apikey
          ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
          apikey: key,
          'Content-Type': 'application/gzip',
          'Cache-Control': 'max-age=60',
          'x-upsert': 'true',
        },
        body: new Uint8Array(bytes),
      });
      if (!res.ok) {
        failed++;
        log(`upload ${file} failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      }
    }));
  }
  if (failed) throw new Error(`${failed} upload(s) failed`);
  log(`uploaded ${files.length} files to ${bucket}`);
}

async function main() {
  const db = getReader();
  if (!db) throw new Error('no bazaar database: run the poller first');

  const products = Object.fromEntries(
    (db.prepare('SELECT product_id id, name, npc_sell_price npc FROM products').all() as { id: string; name: string; npc: number | null }[])
      .map((p) => [p.id, { name: p.name, npc: p.npc }]),
  );
  const coverage = getMayorCoverage();
  const mayorEffects = Object.fromEntries(coverage.map((c) => [c.mayor, getMayorEffects(c.mayor)]));

  const core = {
    generatedAt: Date.now(),
    status: getStatus(),
    products,
    hist: getHistoryStats(),
    activity: getActivity(),
    election: getElection(),
    runningElection: getRunningElection(),
    mayorCoverage: coverage,
    ahStatus: getAhStatus(),
    keyStats: getKeyStats(),
    lowestBins: getLowestBins(),
  };

  // 30 days of hourly history per item, split into shards so an item page only downloads 1/32 of it
  const since = Date.now() - 30 * 86400_000;
  const shards = Array.from({ length: ITEM_SHARDS }, () => ({} as Record<string, unknown>));
  for (const id of Object.keys(products)) {
    const pts = getHourlySeries(id, since);
    if (!pts.length) continue;
    const shard = Number(itemShard(id).match(/(\d+)\.json\.gz$/)![1]);
    shards[shard][id] = pts.map((p) => ({ hour: p.hour, buy: p.buy, sell: p.sell, bought: Math.round(p.bought), sold: Math.round(p.sold) }));
  }

  const files = [
    write('core.json.gz', core),
    write('neu.json.gz', loadNeu()),
    write(MAYORS_FILE, mayorEffects),
    write(SNIPES_FILE, getSnipeCandidates().slice(0, 1500)),
    ...shards.map((s, i) => write(`items/${i}.json.gz`, s)),
  ];
  const total = files.reduce((s, f) => s + f.bytes.length, 0);
  log(`built ${files.length} files, ${(total / 1024).toFixed(0)} KB gzipped (core ${(files[0].bytes.length / 1024).toFixed(0)} KB)`);
  await upload(files);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
