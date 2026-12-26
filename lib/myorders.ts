import 'server-only';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { getLatest } from './queries';
import type { Level } from './types';

/*
 * Reconstructs YOUR open bazaar orders from the game's chat log (read-only: we only read the log file the
 * client writes) and compares them with the live order book. Nothing here talks to the game.
 *
 * Chat lines used (colour codes stripped):
 *   [Bazaar] Buy Order Setup! 160x FTX 3070 for 31,158,992 coins.             total incl. nothing else
 *   [Bazaar] Sell Offer Setup! 16x Precursor Apparatus for 21,466,451 coins.  total AFTER tax
 *   [Bazaar] Cancelled! Refunded 30,916,131 coins from cancelling Buy Order!   no item name: matched by amount
 *   [Bazaar] Cancelled! Refunded 41x Precursor Apparatus from cancelling Sell Offer!
 *   [Bazaar] Your Buy Order for 57x Control Switch was filled!                 (also Sell Offer)
 *   [Bazaar] Claimed 6x Control Switch worth 1,204,525 coins bought for 200,754 each!
 *   [Bazaar] Claimed 1,341,653 coins from selling 1x Precursor Apparatus at 1,356,918 each!
 */

const LOOKBACK_DAYS = 7;
/** Older orders are ignored: their fills/claims are often missing from the log, and at round prices (e.g. 5.0)
 * they'd wrongly match someone else's level in the book. */
const MAX_ORDER_AGE_MS = 3 * 86400_000;

/** Log folders of the vanilla launcher and every Lunar Client profile; override with BAZAAR_LOG_DIR. */
function logDirs(): string[] {
  if (process.env.BAZAAR_LOG_DIR) return [process.env.BAZAAR_LOG_DIR];
  const home = os.homedir();
  const dirs = [path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), '.minecraft', 'logs')];
  const lunar = path.join(home, '.lunarclient', 'profiles');
  try {
    for (const p of fs.readdirSync(lunar)) dirs.push(path.join(lunar, p, 'logs'));
  } catch {}
  return dirs.filter((d) => fs.existsSync(path.join(d, 'latest.log')));
}

/** The log folder whose latest.log was written most recently, i.e. the client you play on. */
function activeLogDir(): string | null {
  let best: { dir: string; mtime: number } | null = null;
  for (const dir of logDirs()) {
    const mtime = fs.statSync(path.join(dir, 'latest.log')).mtimeMs;
    if (!best || mtime > best.mtime) best = { dir, mtime };
  }
  return best?.dir ?? null;
}

const num = (s: string) => Number(s.replace(/,/g, ''));
const round1 = (n: number) => Math.round(n * 10) / 10;

export type OrderSide = 'buy' | 'sell';
type Order = {
  key: string;
  side: OrderSide;
  item: string;
  amount: number;
  /** per unit; for sell offers the after-tax total per unit (the log doesn't show the listed price) */
  logPrice: number;
  filled: number;
  createdAt: number;
};

/** Chat lines of the last few days in order, as [time ms, text]. */
function readChat(dir: string): [number, string][] {
  const cutoff = Date.now() - LOOKBACK_DAYS * 86400_000;
  const files = fs.readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}-\d+\.log\.gz$/.test(f))
    .map((f) => ({ f, day: new Date(f.slice(0, 10) + 'T00:00:00').getTime(), n: Number(f.slice(11).split('.')[0]) }))
    .filter((x) => x.day >= cutoff - 86400_000)
    .sort((a, b) => a.day - b.day || a.n - b.n);
  const out: [number, string][] = [];
  const add = (text: string, day: number) => {
    for (const line of text.split('\n')) {
      const i = line.indexOf('[CHAT] ');
      if (i < 0) continue;
      const text = line.slice(i + 7).replace(/§./g, '').trim();
      // Only real system messages: player chat like "[MVP++] someone: [Bazaar] Sell Offer Setup! ..." is ignored.
      if (!text.startsWith('[Bazaar] ')) continue;
      const t = line.match(/^\[(\d\d):(\d\d):(\d\d)\]/);
      const ts = t ? day + (Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3])) * 1000 : day;
      out.push([ts, text]);
    }
  };
  for (const x of files) {
    try {
      add(zlib.gunzipSync(fs.readFileSync(path.join(dir, x.f))).toString('utf8'), x.day);
    } catch {}
  }
  const latest = path.join(dir, 'latest.log');
  const m = fs.statSync(latest).mtime;
  add(fs.readFileSync(latest, 'utf8'), new Date(m.getFullYear(), m.getMonth(), m.getDate()).getTime());
  return out;
}

function parseOrders(chat: [number, string][]): Order[] {
  const open: Order[] = [];
  let seq = 0;
  const close = (o: Order | undefined) => {
    if (o) open.splice(open.indexOf(o), 1);
  };
  const find = (side: OrderSide, item: string, amount?: number) =>
    open.find((o) => o.side === side && o.item === item && (amount == null || o.amount === amount));
  /** Spread claimed units over that item's open orders, the ones closest to the claimed price first. */
  const claim = (side: OrderSide, item: string, qty: number, each: number) => {
    const mine = open.filter((o) => o.side === side && o.item === item);
    const ref = (o: Order) => (side === 'buy' ? o.logPrice : o.logPrice / 0.98875);
    mine.sort((a, b) => Math.abs(ref(a) - each) - Math.abs(ref(b) - each) || a.createdAt - b.createdAt);
    for (const o of mine) {
      if (qty <= 0) break;
      const take = Math.min(qty, o.amount - o.filled);
      o.filled += take;
      qty -= take;
    }
  };
  for (const [ts, c] of chat) {
    let r: RegExpMatchArray | null;
    if ((r = c.match(/(Buy Order|Sell Offer) Setup! ([\d,]+)x (.+?) for ([\d,.]+) coins/))) {
      const amount = num(r[2]);
      open.push({ key: `${ts}-${seq++}`, side: r[1] === 'Buy Order' ? 'buy' : 'sell', item: r[3], amount, logPrice: num(r[4]) / amount, filled: 0, createdAt: ts });
    } else if ((r = c.match(/Your (Buy Order|Sell Offer) for ([\d,]+)x (.+?) was filled/))) {
      close(find(r[1] === 'Buy Order' ? 'buy' : 'sell', r[3], num(r[2])) ?? find(r[1] === 'Buy Order' ? 'buy' : 'sell', r[3]));
    } else if ((r = c.match(/Refunded ([\d,]+)x (.+?) from cancelling Sell Offer/))) {
      close(find('sell', r[2]));
    } else if ((r = c.match(/Refunded ([\d,.]+) coins from cancelling Buy Order/))) {
      // The refund is (unfilled units × price): pick the open buy order that explains it best.
      const coinsBack = num(r[1]);
      let best: { o: Order; err: number; fits: boolean } | null = null;
      for (const o of open) {
        if (o.side !== 'buy') continue;
        const left = Math.round(coinsBack / o.logPrice);
        if (left < 1 || left > o.amount) continue;
        const err = Math.abs(coinsBack - left * o.logPrice) / coinsBack;
        // Exact ties happen (33,430,824 = 144 × 232,158.5 = 49,308 × 678): prefer the order whose unfilled
        // amount matches, then the newest one.
        const fits = left === o.amount - o.filled;
        if (!best || err < best.err - 1e-6 || (Math.abs(err - best.err) <= 1e-6 && (fits && !best.fits || fits === best.fits && o.createdAt > best.o.createdAt))) {
          best = { o, err, fits };
        }
      }
      if (best && best.err < 0.001) close(best.o);
    } else if ((r = c.match(/Claimed ([\d,]+)x (.+?) worth [\d,.]+ coins bought for ([\d,.]+) each/))) {
      claim('buy', r[2], num(r[1]), num(r[3]));
    } else if ((r = c.match(/Claimed [\d,.]+ coins from selling ([\d,]+)x (.+?) at ([\d,.]+) each/))) {
      claim('sell', r[2], num(r[1]), num(r[3]));
    }
    // An order fully claimed is gone even if we missed the "was filled" line (e.g. filled while offline).
    for (const o of [...open]) if (o.filled >= o.amount) close(o);
  }
  return open;
}

export type OrderStatus = {
  key: string;
  side: OrderSide;
  item: string;
  id: string | null;
  amount: number;
  /** units left in the book at our price, when we can see our level */
  left: number | null;
  price: number | null;
  top: number | null;
  /** units with a better price than ours */
  ahead: number;
  /** how much better the best competing price is (coins per unit), 0 when we're first */
  by: number;
  /** price to re-list at to be first again */
  suggest: number | null;
  /** hours until the units ahead are gone at the weekly average speed */
  etaH: number | null;
  state: 'top' | 'outbid' | 'new' | 'not-in-book' | 'unknown-item';
  createdAt: number;
};

/** Our sell price: the book level whose price × (1 − tax) matches the after-tax total from the log. */
function matchSellPrice(logNet: number, offers: Level[]): number | null {
  let best: { p: number; err: number } | null = null;
  for (const l of offers) {
    const ratio = logNet / l.pricePerUnit;
    if (ratio < 0.984 || ratio > 1) continue; // tax between 0 % and 1.6 %
    const err = Math.abs(ratio - 0.98875); // the usual rates are 1.25 % and 1.125 %
    if (!best || err < best.err) best = { p: l.pricePerUnit, err };
  }
  return best?.p ?? null;
}

export type MyOrders = { logDir: string | null; logUpdated: number | null; bookTs: number | null; orders: OrderStatus[] };

let cache: { sig: string; orders: Order[] } | null = null;

export function getMyOrders(): MyOrders {
  const dir = activeLogDir();
  if (!dir) return { logDir: null, logUpdated: null, bookTs: null, orders: [] };
  const st = fs.statSync(path.join(dir, 'latest.log'));
  const sig = `${dir}|${st.mtimeMs}|${st.size}`;
  if (cache?.sig !== sig) cache = { sig, orders: parseOrders(readChat(dir)) };

  const latest = getLatest();
  const byName = new Map(latest.map((r) => [r.name.toLowerCase(), r]));
  const orders = cache.orders.map((o): OrderStatus => {
    const row = byName.get(o.item.toLowerCase());
    const base = { key: o.key, side: o.side, item: o.item, amount: o.amount, createdAt: o.createdAt };
    if (!row) return { ...base, id: null, left: null, price: null, top: null, ahead: 0, by: 0, suggest: null, etaH: null, state: 'unknown-item' };
    const book = o.side === 'buy' ? row.orders : row.offers;
    const price = o.side === 'buy' ? round1(o.logPrice) : matchSellPrice(o.logPrice, book);
    const top = book[0]?.pricePerUnit ?? null;
    const perH = (o.side === 'buy' ? row.q.sellMovingWeek : row.q.buyMovingWeek) / 168;
    if (price == null) {
      return { ...base, id: row.id, left: null, price: null, top, ahead: 0, by: 0, suggest: null, etaH: null, state: 'not-in-book' };
    }
    // The log total is rounded, so our exact price can be off by up to 0.5 / amount.
    const tol = 0.06 + (o.side === 'buy' ? 0.5 / o.amount : 0);
    const mine = book.filter((l) => Math.abs(l.pricePerUnit - price) <= tol).sort((a, b) => Math.abs(a.pricePerUnit - price) - Math.abs(b.pricePerUnit - price))[0];
    const at = mine?.pricePerUnit ?? price;
    const better = (l: Level) => (o.side === 'buy' ? l.pricePerUnit > at + 0.05 : l.pricePerUnit < at - 0.05);
    const ahead = book.filter(better).reduce((s, l) => s + l.amount, 0);
    const by = top == null ? 0 : round1(o.side === 'buy' ? top - at : at - top);
    // No level at our price: filled (claim pending) or cancelled in a way the log didn't show. Don't alert on it.
    const state = !mine ? (o.createdAt > row.ts - 5000 ? 'new' : 'not-in-book') : ahead > 0 ? 'outbid' : 'top';
    return {
      ...base,
      id: row.id,
      left: mine ? Math.min(mine.amount, o.amount) : null,
      price: round1(at),
      top,
      ahead,
      by: Math.max(0, by),
      suggest: top == null ? null : round1(o.side === 'buy' ? top + 0.1 : top - 0.1),
      etaH: perH > 0 ? ahead / perH : null,
      state,
    };
  });
  // Orders we can't find in the book for over a day are almost surely done (filled offline, cancelled...): drop them.
  const fresh = orders.filter((o) => Date.now() - o.createdAt < MAX_ORDER_AGE_MS && (o.state !== 'not-in-book' || Date.now() - o.createdAt < 86400_000));
  return { logDir: dir, logUpdated: st.mtimeMs, bookTs: latest[0]?.ts ?? null, orders: fresh };
}
