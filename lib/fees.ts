/**
 * Bazaar instant-buy fee (Dec 2026): the in-game total for an insta-buy is 1.04× the sum of the sell-offer
 * prices the API shows (verified: 640 Null Ovoid, book walk 113,596,371 → charged 118,140,226).
 * Buy orders are not affected.
 */
export const INSTA_BUY_FEE = 0.04;
export const instaBuyCost = (apiPrice: number) => apiPrice * (1 + INSTA_BUY_FEE);

/** A bazaar product is "pumped" when its sell-offer price is this much above its 7-day median. */
export const PUMP_RATIO = 1.3;

/** Long-run pump test: this far above the 90-day median also counts (catches pumps that have lasted all week). */
export const PUMP_RATIO_90D = 1.5;

type Baseline = { med7Buy: number | null; hours7d: number; med90Buy: number | null; hours90d: number };

export function isPumped(ask: number | null | undefined, h: Baseline | undefined): boolean {
  if (!ask || !h) return false;
  if (h.med7Buy && h.hours7d >= 6 && ask > h.med7Buy * PUMP_RATIO) return true;
  return !!(h.med90Buy && h.hours90d >= 24 && ask > h.med90Buy * PUMP_RATIO_90D);
}
