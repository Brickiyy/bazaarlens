import { instaBuyCost } from './fees';
import type { Level } from './types';

export type Arb = {
  id: string;
  name: string;
  /** lowest sell offer (what you'd pay to insta-buy) */
  buyAt: number;
  /** highest buy order (what you'd get to insta-sell, before tax) */
  sellAt: number;
  /** units that can be bought and immediately sold at a profit, walking both books */
  units: number;
  profit: number;
  /** capital needed to take all of it */
  cost: number;
};

/**
 * "Crossed" book: the highest buy order, after the selling tax, pays more than the lowest sell offer costs.
 * Walk both books level by level while that stays true. Purely informational: nothing is ever executed.
 */
export function findArb(id: string, name: string, offers: Level[], orders: Level[], taxRate: number): Arb | null {
  if (!offers.length || !orders.length) return null;
  const keep = 1 - taxRate;
  if (orders[0].pricePerUnit * keep <= instaBuyCost(offers[0].pricePerUnit)) return null;
  let i = 0, j = 0;
  let leftO = offers[0].amount, leftB = orders[0].amount;
  let units = 0, profit = 0, cost = 0;
  while (i < offers.length && j < orders.length && orders[j].pricePerUnit * keep > instaBuyCost(offers[i].pricePerUnit)) {
    const n = Math.min(leftO, leftB);
    units += n;
    cost += n * instaBuyCost(offers[i].pricePerUnit);
    profit += n * (orders[j].pricePerUnit * keep - instaBuyCost(offers[i].pricePerUnit));
    leftO -= n;
    leftB -= n;
    if (leftO === 0 && ++i < offers.length) leftO = offers[i].amount;
    if (leftB === 0 && ++j < orders.length) leftB = orders[j].amount;
  }
  return { id, name, buyAt: instaBuyCost(offers[0].pricePerUnit), sellAt: orders[0].pricePerUnit, units, profit, cost };
}
