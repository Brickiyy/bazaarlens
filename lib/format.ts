export function coins(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(1) + 'k';
  return n.toLocaleString('en-US', { maximumFractionDigits: a < 10 ? 2 : digits });
}

export function units(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (Math.abs(n) < 10) return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return coins(Math.round(n));
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return (n * 100).toFixed(digits) + '%';
}

export function hours(h: number | null | undefined): string {
  if (h == null || !Number.isFinite(h)) return '—';
  if (h < 1) return Math.round(h * 60) + 'm';
  if (h < 48) return h.toFixed(h < 10 ? 1 : 0) + 'h';
  return (h / 24).toFixed(1) + 'd';
}

export function ago(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h ago`;
  return `${(s / 86400).toFixed(1)}d ago`;
}

export const itemHref = (id: string) => `/item/${encodeURIComponent(id)}`;
