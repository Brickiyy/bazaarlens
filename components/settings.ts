'use client';
import { usePersisted } from './usePersisted';

/** Settings shared by every page (and the arbitrage alert), remembered per browser. */
export const useTax = () => usePersisted('global.tax', 1.25);
export const useShare = () => usePersisted('global.share', 10);
export const useRateMode = () => usePersisted<'now' | 'week'>('global.rateMode', 'now');
export const useHideEvents = () => usePersisted('global.hideEvents', false);

type Rates = { enough: boolean; nowBuyH: number | null; nowSellH: number | null; wkBuyH: number; wkSellH: number };

/**
 * Rates to use for profit maths: current estimates when asked for and available, otherwise the
 * weekly average. `fallback` tells the UI it had to fall back.
 */
export function pickRates(r: Rates, mode: 'now' | 'week') {
  if (mode === 'now' && r.enough && r.nowBuyH != null && r.nowSellH != null) {
    return { buyH: r.nowBuyH, sellH: r.nowSellH, fallback: false };
  }
  return { buyH: r.wkBuyH, sellH: r.wkSellH, fallback: mode === 'now' };
}
