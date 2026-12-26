import 'server-only';
import { getReader } from './db';

/*
 * Manual trade log. The only thing the web app ever writes, and only to the local SQLite file.
 * Net = qty × (sell × (1 − tax%) − buy).
 */
export type LogEntry = { id: number; ts: number; item: string; buy: number; sell: number; qty: number; tax: number; net: number };
export type LogSettings = { goal: number; startPurse: number };

function db() {
  const d = getReader();
  if (!d) throw new Error('database not created yet: start the poller once');
  d.exec(`CREATE TABLE IF NOT EXISTS profit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, item TEXT NOT NULL,
    buy REAL NOT NULL, sell REAL NOT NULL, qty REAL NOT NULL, tax REAL NOT NULL DEFAULT 1.25)`);
  return d;
}

const withNet = (r: Omit<LogEntry, 'net'>): LogEntry => ({ ...r, net: r.qty * (r.sell * (1 - r.tax / 100) - r.buy) });

export function listLog(): LogEntry[] {
  return (db().prepare('SELECT * FROM profit_log ORDER BY ts DESC, id DESC').all() as Omit<LogEntry, 'net'>[]).map(withNet);
}

export function addLog(e: { ts?: number; item: string; buy: number; sell: number; qty: number; tax?: number }) {
  const item = String(e.item ?? '').trim().slice(0, 100);
  const nums = [e.buy, e.sell, e.qty].map(Number);
  if (!item || nums.some((n) => !Number.isFinite(n) || n < 0) || nums[2] <= 0) throw new Error('item, buy, sell and a quantity > 0 are required');
  const tax = Number.isFinite(Number(e.tax)) ? Math.min(100, Math.max(0, Number(e.tax))) : 1.25;
  const ts = Number.isFinite(Number(e.ts)) && Number(e.ts) > 0 ? Number(e.ts) : Date.now();
  db().prepare('INSERT INTO profit_log(ts, item, buy, sell, qty, tax) VALUES (?,?,?,?,?,?)').run(ts, item, nums[0], nums[1], nums[2], tax);
}

export function deleteLog(id: number) {
  db().prepare('DELETE FROM profit_log WHERE id = ?').run(id);
}

export function getLogSettings(): LogSettings {
  const d = db();
  const get = (k: string) => (d.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined)?.value;
  return { goal: Number(get('log_goal')) || 1_000_000_000, startPurse: Number(get('log_start_purse')) || 0 };
}

export function setLogSettings(s: Partial<LogSettings>) {
  const d = db();
  const set = d.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)');
  if (s.goal != null && Number(s.goal) > 0) set.run('log_goal', String(Number(s.goal)));
  if (s.startPurse != null && Number(s.startPurse) >= 0) set.run('log_start_purse', String(Number(s.startPurse)));
}
