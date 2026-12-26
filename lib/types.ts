/** One aggregated price level of a bazaar order book, exactly as the API returns it. */
export type Level = { amount: number; pricePerUnit: number; orders: number };

/**
 * quick_status as returned by /v2/skyblock/bazaar.
 *
 * Verified against live data (2026-10-26):
 *  - buyPrice   ≈ cheapest SELL OFFER  = what you pay to insta-buy   (== buy_summary[0])
 *  - sellPrice  ≈ highest BUY ORDER    = what you get to insta-sell  (== sell_summary[0])
 *  - buyVolume / buyOrders   = total units / orders on the sell-offer side (buy_summary)
 *  - sellVolume / sellOrders = total units / orders on the buy-order side  (sell_summary)
 *  - buyMovingWeek  = units insta-bought over the last 7 days  (demand that eats sell offers)
 *  - sellMovingWeek = units insta-sold over the last 7 days    (supply that fills buy orders)
 *
 * The prices are a volume-weighted average of the top ~2% of the book, not the exact
 * best price, so they can differ from the top level when the top order is tiny.
 */
export type Quick = {
  productId: string;
  buyPrice: number;
  buyVolume: number;
  buyMovingWeek: number;
  buyOrders: number;
  sellPrice: number;
  sellVolume: number;
  sellMovingWeek: number;
  sellOrders: number;
};

export type BazaarProduct = {
  product_id: string;
  /** BUY ORDERS (people wanting to buy). Sorted highest price first. Max 20 levels. */
  sell_summary: Level[];
  /** SELL OFFERS (people wanting to sell). Sorted lowest price first. Max 30 levels. */
  buy_summary: Level[];
  quick_status: Quick;
};

export type BazaarResponse = {
  success: boolean;
  lastUpdated: number;
  products: Record<string, BazaarProduct>;
};

export type ItemsResponse = {
  success: boolean;
  lastUpdated: number;
  items: { id: string; name: string; tier?: string; npc_sell_price?: number }[];
};
