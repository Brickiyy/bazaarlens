/*
 * Hypixel's buyMovingWeek / sellMovingWeek counters expire old trades in 30-minute batches: within a minute
 * or so of every :00 / :30 UTC the counter drops by a week-old half hour, and in between it only rises.
 * (Observed 2026-10-26 across ~1,000 products.) So an increase between two snapshots that don't straddle a
 * boundary is exactly the new trades in that interval. See lib/activity.ts for how this is used.
 */
export const BUCKET_MS = 30 * 60_000;
export const BOUNDARY_BEFORE_MS = 60_000;
export const BOUNDARY_AFTER_MS = 120_000;

/** Does the interval (t0, t1] overlap [B − 60 s, B + 120 s] for some half-hour boundary B? */
export function touchesBoundary(t0: number, t1: number): boolean {
  const firstB = Math.ceil((t0 - BOUNDARY_AFTER_MS) / BUCKET_MS) * BUCKET_MS;
  return firstB - BOUNDARY_BEFORE_MS <= t1;
}
