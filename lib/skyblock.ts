/*
 * SkyBlock calendar. A SkyBlock year is 12 months × 31 days × 20 real minutes = 124 real hours.
 * A mayor's term starts on Late Spring 27 and lasts exactly one SkyBlock year; the election is open
 * from Late Summer 27 until the next Late Spring 27. (Checked 2026-10-28 against the live election API.)
 */
export const SB_EPOCH = 1560275700000;
export const SB_DAY = 20 * 60_000;
export const SB_MONTH = 31 * SB_DAY;
export const SB_YEAR = 12 * SB_MONTH;

const MONTHS = ['Early Spring', 'Spring', 'Late Spring', 'Early Summer', 'Summer', 'Late Summer',
  'Early Autumn', 'Autumn', 'Late Autumn', 'Early Winter', 'Winter', 'Late Winter'];

export function sbDate(ts = Date.now()) {
  const year = Math.floor((ts - SB_EPOCH) / SB_YEAR) + 1;
  const inYear = (ts - SB_EPOCH) % SB_YEAR;
  const month = Math.floor(inYear / SB_MONTH);
  const day = Math.floor((inYear % SB_MONTH) / SB_DAY) + 1;
  return { year, month: MONTHS[month], day };
}

const termStartOfYear = (year: number) => SB_EPOCH + (year - 1) * SB_YEAR + 2 * SB_MONTH + 26 * SB_DAY;

/** Start / end (real ms) of the mayor term containing `ts`. */
export function mayorTerm(ts = Date.now()): { start: number; end: number } {
  const y = sbDate(ts).year;
  const start = termStartOfYear(y) <= ts ? termStartOfYear(y) : termStartOfYear(y - 1);
  return { start, end: start + SB_YEAR };
}
