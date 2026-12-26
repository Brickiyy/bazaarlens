import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { getReader } from './db';
import { core, PUBLIC } from './pub';
import { safe } from './queries';

export const EVENTS_PATH = path.join(process.cwd(), 'config', 'events.json');

export type Perk = { name: string; description: string };
export type Election = {
  mayor: { name: string; perks: Perk[] } | null;
  minister: { name: string; perk: Perk } | null;
  fetchedAt: number | null;
};

/** One reason an item is event-sensitive. Several can apply (e.g. a mayor and an event). */
export type EventTag = { source: string; active: boolean };

const stripColors = (s: string) => s.replace(/§./g, '');

export function getElection(): Election {
  if (PUBLIC) return core<Election>('election', { mayor: null, minister: null, fetchedAt: null });
  const empty: Election = { mayor: null, minister: null, fetchedAt: null };
  const db = getReader();
  if (!db) return empty;
  return safe(empty, () => {
    const get = (k: string) => (db.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined)?.value;
    const raw = get('election');
    if (!raw) return empty;
    const m = JSON.parse(raw).mayor;
    const perk = (p: { name: string; description: string }) => ({ name: p.name, description: stripColors(p.description ?? '') });
    return {
      mayor: m ? { name: m.name, perks: (m.perks ?? []).map(perk) } : null,
      minister: m?.minister ? { name: m.minister.name, perk: perk(m.minister.perk) } : null,
      fetchedAt: Number(get('election_fetched_at')) || null,
    };
  });
}

export type RunningElection = { year: number; candidates: { name: string; votes: number; share: number; perks: Perk[] }[] } | null;

/** The election that is open right now (the API only includes it while voting runs). */
export function getRunningElection(): RunningElection {
  if (PUBLIC) return core<RunningElection>('runningElection', null);
  const db = getReader();
  if (!db) return null;
  return safe(null, () => {
    const raw = (db.prepare("SELECT value FROM meta WHERE key = 'election'").get() as { value: string } | undefined)?.value;
    const cur = raw ? JSON.parse(raw).current : null;
    if (!cur?.candidates?.length) return null;
    const total = cur.candidates.reduce((s: number, c: { votes?: number }) => s + (c.votes ?? 0), 0) || 1;
    return {
      year: cur.year,
      candidates: cur.candidates
        .map((c: { name: string; votes?: number; perks?: { name: string; description: string }[] }) => ({
          name: c.name, votes: c.votes ?? 0, share: (c.votes ?? 0) / total,
          perks: (c.perks ?? []).map((p) => ({ name: p.name, description: stripColors(p.description ?? '') })),
        }))
        .sort((a: { votes: number }, b: { votes: number }) => b.votes - a.votes),
    };
  });
}

/** Item IDs that config/events.json links to a mayor. */
export function getConfigItemsForMayor(mayor: string): string[] {
  const { cfg } = loadConfig();
  const hit = Object.entries(cfg.mayors ?? {}).find(([m]) => m.toLowerCase() === mayor.toLowerCase());
  return hit?.[1] ?? [];
}

type EventsConfig = {
  mayors?: Record<string, string[]>;
  events?: Record<string, { active?: boolean; items?: string[] }>;
};

let cached: { mtime: number; cfg: EventsConfig; error: string | null } | null = null;

/** Re-reads config/events.json whenever it changes on disk. A broken file is reported, not fatal. */
function loadConfig(): { cfg: EventsConfig; error: string | null } {
  try {
    const mtime = fs.statSync(EVENTS_PATH).mtimeMs;
    if (cached?.mtime === mtime) return cached;
    try {
      cached = { mtime, cfg: JSON.parse(fs.readFileSync(EVENTS_PATH, 'utf8')), error: null };
    } catch (e) {
      cached = { mtime, cfg: cached?.cfg ?? {}, error: `config/events.json is not valid JSON: ${(e as Error).message}` };
    }
    return cached;
  } catch {
    return { cfg: {}, error: null }; // no config file: nothing tagged
  }
}

export function getEventTags(): { tags: Map<string, EventTag[]>; error: string | null } {
  const { cfg, error } = loadConfig();
  const el = getElection();
  const inOffice = new Set([el.mayor?.name, el.minister?.name].filter(Boolean).map((n) => n!.toLowerCase()));
  const tags = new Map<string, EventTag[]>();
  const add = (id: string, t: EventTag) => tags.set(id, [...(tags.get(id) ?? []), t]);
  for (const [mayor, items] of Object.entries(cfg.mayors ?? {})) {
    for (const id of items ?? []) add(id, { source: mayor, active: inOffice.has(mayor.toLowerCase()) });
  }
  for (const [name, ev] of Object.entries(cfg.events ?? {})) {
    for (const id of ev.items ?? []) add(id, { source: name, active: !!ev.active });
  }
  return { tags, error };
}
