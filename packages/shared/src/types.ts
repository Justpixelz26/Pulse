export const ENGINE_STATES = [
  "INITIALIZING",
  "MONITORING",
  "SIMULATION",
  "ACTIVE",
  "INSUFFICIENT_FUNDS",
  "STALE_DATA",
  "MIGRATING",
  "PAUSED",
  "ERROR",
] as const;
export type EngineState = (typeof ENGINE_STATES)[number];

/** Where a token currently trades. */
export type MarketVenue = "BONDING_CURVE" | "PUMPSWAP" | "UNKNOWN";

export type ExecutionMode = "READ_ONLY" | "SIMULATION" | "LIVE";

export type Network = "devnet" | "mainnet-beta" | "localnet";

export interface MarketObservation {
  mint: string;
  observedAt: number; // unix ms
  slot: number;
  venue: MarketVenue;
  /** Price of 1 whole token in lamports, scaled by 1e9 to stay integer (lamports per token * 1e9 / 10^decimals handled by caller). */
  priceLamportsPerTokenE9: bigint;
  /** Quote-side liquidity (SOL in curve / pool) in lamports. */
  quoteLiquidity: bigint;
  /** Base-side liquidity (tokens in curve / pool) in raw units. */
  baseLiquidity: bigint;
  /**
   * Reserves that set the price, for impact and expected-output math. On the
   * bonding curve these are the virtual reserves (pump.fun prices against them,
   * ~30 SOL deep at launch), not the real SOL deposited so far. In a pool they
   * equal the liquidity. Absent: fall back to quote/base liquidity.
   */
  pricingQuoteReserve?: bigint;
  pricingBaseReserve?: bigint;
  bondingCurveComplete: boolean;
  /** PumpSwap only: the pool's LP-token mint (the receipt a liquidity deposit returns). */
  lpMint?: string;
  /** PumpSwap pool LP-token supply (pool venue only). */
  lpSupply?: bigint;
  /** Canonical PumpSwap pool address once graduated and validated. */
  poolAddress?: string;
  /** Trailing-window volume observed, lamports. */
  volume24h?: bigint;
}

export interface TreasurySnapshot {
  availableLamports: bigint;
  reservedLamports: bigint;
  claimableCreatorFees: bigint;
  tokenInventory: bigint;
}

/** INVENTORY_SELL: rule-based sale of treasury tokens (take-profit or over-cap trim). */
export type OperationKind = "FEE_CLAIM" | "BUYBACK" | "BURN" | "LP_DEPOSIT" | "LP_WITHDRAW" | "INVENTORY_SELL";

export type OperationStatus =
  | "PLANNED"
  | "SIMULATED"
  | "SUBMITTED"
  | "CONFIRMED"
  | "FAILED"
  | "UNCERTAIN"
  | "REJECTED";

export interface PlannedOperation {
  /** Deterministic id: same inputs => same id, so retries can't duplicate. */
  idempotencyKey: string;
  mint: string;
  kind: OperationKind;
  quoteAmount: bigint; // lamports spent (buys, deposits) or expected out (INVENTORY_SELL)
  baseAmount: bigint; // token units expected in (buys) or sold/burned
  maxSlippageBps: number;
  reason: string;
  createdAt: number;
  /** INVENTORY_SELL only: a take-profit sale (price-gap rule applies) or a trim back under the inventory cap. */
  purpose?: "take_profit" | "trim";
}

/** Amounts of a past treasury trade, used as its price: quote lamports per base raw unit. */
export interface TradeRef {
  quote: bigint;
  base: bigint;
}

/**
 * Whether the current price (pricing reserves) is at least `bps` above (`dir` = 1)
 * or at least `bps` below (`dir` = -1) the price of a past trade. Integer math only.
 */
export function priceGapMet(px: { quote: bigint; base: bigint }, ref: TradeRef, bps: number, dir: 1 | -1): boolean {
  if (ref.base <= 0n || ref.quote <= 0n || px.base <= 0n) return false;
  // current = px.quote/px.base ; ref = ref.quote/ref.base
  const lhs = px.quote * ref.base * 10_000n;
  const rhs = ref.quote * px.base * BigInt(10_000 + dir * bps);
  return dir === 1 ? lhs >= rhs : lhs <= rhs;
}

/** The reserves that set the price (virtual on the curve), with a safe fallback. */
export function pricingReserves(o: Pick<MarketObservation, "quoteLiquidity" | "baseLiquidity" | "pricingQuoteReserve" | "pricingBaseReserve">): { quote: bigint; base: bigint } {
  return { quote: o.pricingQuoteReserve ?? o.quoteLiquidity, base: o.pricingBaseReserve ?? o.baseLiquidity };
}
