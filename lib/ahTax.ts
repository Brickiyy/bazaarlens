/*
 * Auction House fees as of this writing. VERIFY IN GAME, Hypixel changes these:
 *  - listing fee (paid when you create the auction): 1% below 10M, 2% from 10M, 2.5% from 100M
 *  - claim tax (taken when you collect the coins): 1% of the sale price above 1M
 * The UI lets you scale these with an "AH fee multiplier" in case they change.
 */
export function ahListingFee(price: number): number {
  return price * (price >= 100_000_000 ? 0.025 : price >= 10_000_000 ? 0.02 : 0.01);
}

export function ahClaimTax(price: number): number {
  return price > 1_000_000 ? price * 0.01 : 0;
}

/** Coins you keep when an item sells on the AH for `price`. */
export function ahNet(price: number, feeMultiplier = 1): number {
  return price - (ahListingFee(price) + ahClaimTax(price)) * feeMultiplier;
}
