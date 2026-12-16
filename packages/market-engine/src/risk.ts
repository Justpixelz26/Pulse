import { applyBps, priceGapMet, pricingReserves, type TradeRef, type MarketObservation, type PlannedOperation, type TreasurySnapshot } from "@pulse/shared";

/**
 * Risk limits. Enforced in the execution layer (see executor.ts) — the UI
 * only displays them. Every amount is integer lamports / bps.
 */
export interface RiskConfig {
  /** Hard cap on lamports a single operation may spend. */
  maxSpendPerOperation: bigint;
  /** Rolling 24h spend cap across all operations for a token. */
  dailySpendLimit: bigint;
  /** Lamports that must remain in the treasury after any spend. */
  minReserve: bigint;
  /** A single op may use at most this share of available SOL. */
  maxTreasuryShareBps: number;
  /** Max slippage tolerance any op may carry. */
  maxSlippageBps: number;
  /** Op may not move price more than this (estimated). */
  maxPriceImpactBps: number;
  /** Market data older than this is stale; nothing executes on it. */
  maxDataAgeMs: number;
  /** Treasury may hold at most this share of liquidity-side tokens. */
  maxInventoryBpsOfLiquidity: number;
  /** Consecutive failures before the engine shuts itself down. */
  maxConsecutiveFailures: number;
  /**
   * Anti-round-trip price gap (no clock): a take-profit sale needs the price at
   * least this far above the treasury's last buy...
   */
  sellGapBps: number;
  /** ...and a buy after a sale needs the price at least this far below that sale. */
  rebuyGapBps: number;
}

export const DEFAULT_RISK: RiskConfig = {
  maxSpendPerOperation: 500_000_000n, // 0.5 SOL
  dailySpendLimit: 3_000_000_000n, // 3 SOL
  minReserve: 250_000_000n, // 0.25 SOL kept for fees/rent
  maxTreasuryShareBps: 1_000, // 10% of available per op
  maxSlippageBps: 300,
  maxPriceImpactBps: 150,
  maxDataAgeMs: 30_000,
  maxInventoryBpsOfLiquidity: 500,
  maxConsecutiveFailures: 3,
  sellGapBps: 5_000, // +50% over the last buy
  rebuyGapBps: 500, // -5% under the last sale
};

export type RiskViolationCode =
  | "STALE_DATA"
  | "PAUSED"
  | "EXCEEDS_PER_OP_CAP"
  | "EXCEEDS_DAILY_LIMIT"
  | "BREACHES_RESERVE"
  | "EXCEEDS_TREASURY_SHARE"
  | "SLIPPAGE_TOO_HIGH"
  | "PRICE_IMPACT_TOO_HIGH"
  | "INVENTORY_LIMIT"
  | "INSUFFICIENT_FUNDS"
  | "NON_POSITIVE_AMOUNT"
  | "MINT_MISMATCH"
  | "VENUE_UNSUPPORTED"
  | "ROUND_TRIP_PRICE_GAP"
  | "INSUFFICIENT_INVENTORY";

export interface RiskContext {
  now: number;
  paused: boolean;
  observation: MarketObservation;
  treasury: TreasurySnapshot;
  /** Lamports spent by confirmed + in-flight ops in the last 24h. */
  spentLast24h: bigint;
  /** The treasury's last buyback and last inventory sale for this mint (their prices gate round trips). */
  lastBuy?: TradeRef;
  lastSell?: TradeRef;
  /**
   * What the treasury really holds on chain. Outside LIVE the engine plans
   * against a simulated (shadow) treasury; the executor uses this to tell
   * which operations it can dry-run against the chain.
   */
  realHoldings?: { lamports: bigint; tokens: bigint };
}

export interface RiskDecision {
  approved: boolean;
  violations: RiskViolationCode[];
  detail: string[];
}

/** Constant-product price impact estimate, in bps, of adding `quoteIn` to a pool with `quoteReserve`. */
export function estimatePriceImpactBps(quoteIn: bigint, quoteReserve: bigint): number {
  if (quoteReserve <= 0n) return 10_000;
  // For x*y=k, post-trade price / pre-trade price = ((x+dx)/x)^2 ; impact ≈ that - 1.
  const x = quoteReserve;
  const num = (x + quoteIn) * (x + quoteIn) * 10_000n;
  const ratio = num / (x * x);
  return Number(ratio - 10_000n);
}

/** Price drop, in bps, from selling `baseIn` into a constant-product market with `baseReserve`. */
export function estimateSellImpactBps(baseIn: bigint, baseReserve: bigint): number {
  if (baseReserve <= 0n) return 10_000;
  // Post-trade price / pre-trade price = (B/(B+db))^2
  const after = (baseReserve * baseReserve * 10_000n) / ((baseReserve + baseIn) * (baseReserve + baseIn));
  return Number(10_000n - after);
}

export function evaluateRisk(op: PlannedOperation, ctx: RiskContext, cfg: RiskConfig): RiskDecision {
  const v: RiskViolationCode[] = [];
  const d: string[] = [];
  const add = (code: RiskViolationCode, msg: string) => {
    v.push(code);
    d.push(msg);
  };

  if (ctx.paused) add("PAUSED", "engine is paused");
  if (op.mint !== ctx.observation.mint) add("MINT_MISMATCH", "operation mint differs from observed market");
  if (ctx.now - ctx.observation.observedAt > cfg.maxDataAgeMs) {
    add("STALE_DATA", `market data is ${ctx.now - ctx.observation.observedAt}ms old`);
  }

  const spends = op.kind === "BUYBACK" || op.kind === "LP_DEPOSIT";
  if (spends) {
    if (op.quoteAmount <= 0n) add("NON_POSITIVE_AMOUNT", "spend amount must be positive");
    if (op.quoteAmount > cfg.maxSpendPerOperation) add("EXCEEDS_PER_OP_CAP", "above per-operation cap");
    if (ctx.spentLast24h + op.quoteAmount > cfg.dailySpendLimit) add("EXCEEDS_DAILY_LIMIT", "would exceed 24h limit");
    if (op.quoteAmount > ctx.treasury.availableLamports) add("INSUFFICIENT_FUNDS", "not enough available SOL");
    else if (ctx.treasury.availableLamports - op.quoteAmount < cfg.minReserve) {
      add("BREACHES_RESERVE", "would drop treasury below minimum reserve");
    }
    if (op.quoteAmount > applyBps(ctx.treasury.availableLamports, cfg.maxTreasuryShareBps)) {
      add("EXCEEDS_TREASURY_SHARE", "above per-op share of treasury");
    }
    // Only a buy moves the price. A liquidity deposit adds SOL and tokens in the
    // pool's ratio, so the price stays put and this check doesn't apply to it.
    if (op.kind === "BUYBACK") {
      const impact = estimatePriceImpactBps(op.quoteAmount, pricingReserves(ctx.observation).quote);
      if (impact > cfg.maxPriceImpactBps) add("PRICE_IMPACT_TOO_HIGH", `estimated impact ${impact}bps`);
    }
  }

  if (op.kind === "BUYBACK") {
    const inv = ctx.treasury.tokenInventory + op.baseAmount;
    if (inv > applyBps(ctx.observation.baseLiquidity, cfg.maxInventoryBpsOfLiquidity)) {
      add("INVENTORY_LIMIT", "treasury token inventory would exceed limit");
    }
    // Anti-round-trip: after a sale, buy back only once the price is well below that sale.
    if (ctx.lastSell && !priceGapMet(pricingReserves(ctx.observation), ctx.lastSell, cfg.rebuyGapBps, -1)) {
      add("ROUND_TRIP_PRICE_GAP", `price isn't ${cfg.rebuyGapBps / 100}% below the treasury's last sale`);
    }
  }

  if (op.kind === "INVENTORY_SELL") {
    if (op.baseAmount <= 0n) add("NON_POSITIVE_AMOUNT", "sell amount must be positive");
    if (op.baseAmount > ctx.treasury.tokenInventory) add("INSUFFICIENT_INVENTORY", "treasury doesn't hold that many tokens");
    // Notional cap: a single sale may not exceed the per-operation size limit either.
    if (op.quoteAmount > cfg.maxSpendPerOperation) add("EXCEEDS_PER_OP_CAP", "sale above per-operation size cap");
    const impact = estimateSellImpactBps(op.baseAmount, pricingReserves(ctx.observation).base);
    if (impact > cfg.maxPriceImpactBps) add("PRICE_IMPACT_TOO_HIGH", `estimated sell impact ${impact}bps`);
    // Anti-round-trip: a take-profit sale needs the price well above the last buy. Trims back
    // under the inventory cap are exempt: a buy can never push inventory over the cap.
    if (op.purpose !== "trim" && ctx.lastBuy && !priceGapMet(pricingReserves(ctx.observation), ctx.lastBuy, cfg.sellGapBps, 1)) {
      add("ROUND_TRIP_PRICE_GAP", `price isn't ${cfg.sellGapBps / 100}% above the treasury's last buy`);
    }
    if (ctx.observation.venue !== "BONDING_CURVE" && ctx.observation.venue !== "PUMPSWAP") add("VENUE_UNSUPPORTED", "no tradable venue");
  }

  if ((op.kind === "LP_DEPOSIT" || op.kind === "LP_WITHDRAW") && ctx.observation.venue !== "PUMPSWAP") {
    add("VENUE_UNSUPPORTED", "the bonding curve has no LP positions; liquidity ops need a graduated PumpSwap pool");
  }
  if (op.kind === "LP_DEPOSIT" && !ctx.observation.poolAddress) {
    add("VENUE_UNSUPPORTED", "pool not validated");
  }

  if (op.maxSlippageBps > cfg.maxSlippageBps) add("SLIPPAGE_TOO_HIGH", "slippage tolerance above limit");

  return { approved: v.length === 0, violations: v, detail: d };
}
