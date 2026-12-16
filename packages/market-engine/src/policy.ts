import { applyBps, minBig, priceGapMet, pricingReserves, type TradeRef, type MarketObservation, type PlannedOperation, type TreasurySnapshot } from "@pulse/shared";
import type { RiskConfig } from "./risk";
import { createHash } from "node:crypto";

/**
 * Treasury allocation for one token. Shares of *collected, available* SOL
 * above the minimum reserve. Must sum to 10_000.
 */
export interface TreasuryAllocation {
  buybackBps: number;
  liquidityBps: number;
  /** Kept untouched (on top of the risk minimum reserve). */
  reserveBps: number;
  /** Network fees, rent, infrastructure. */
  operationsBps: number;
}

export interface PolicyConfig {
  allocation: TreasuryAllocation;
  /** Minimum time between engine operations for a token. */
  minIntervalMs: number;
  /** Do not bother with operations smaller than this (fees would dominate). */
  minOperationLamports: bigint;
  /** Share of bought-back tokens to burn (0 = retain all). */
  burnBps: number;
  buybacksEnabled: boolean;
  liquidityEnabled: boolean;
  slippageBps: number;
  /** Rule-based inventory sales (take-profit and over-cap trims). */
  sellEnabled: boolean;
  /** Sell once the spot value of inventory is this far above its average cost (5000 = +50%). */
  takeProfitBps: number;
  /** Share of inventory sold per take-profit sale (1000 = 10%). */
  sellSliceBps: number;
}

export const DEFAULT_POLICY: PolicyConfig = {
  allocation: { buybackBps: 4_000, liquidityBps: 4_000, reserveBps: 1_000, operationsBps: 1_000 },
  // One engine tick: no waiting period between moves (owner's call). Kept > 0 because it also sets the idempotency window.
  minIntervalMs: 15_000,
  minOperationLamports: 20_000_000n, // 0.02 SOL
  burnBps: 0,
  buybacksEnabled: true,
  liquidityEnabled: true,
  slippageBps: 200,
  sellEnabled: true,
  takeProfitBps: 5_000,
  sellSliceBps: 1_000,
};

export function validateAllocation(a: TreasuryAllocation): void {
  const parts = [a.buybackBps, a.liquidityBps, a.reserveBps, a.operationsBps];
  if (parts.some((p) => !Number.isInteger(p) || p < 0)) throw new Error("allocation shares must be non-negative integers");
  const sum = parts.reduce((x, y) => x + y, 0);
  if (sum !== 10_000) throw new Error(`allocation must sum to 10000 bps, got ${sum}`);
}

/** Integer square root (floor). */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("negative");
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** Largest quote input keeping constant-product price impact <= impactBps. */
export function maxSpendForImpact(quoteReserve: bigint, impactBps: number): bigint {
  if (quoteReserve <= 0n) return 0n;
  // ((x+dx)/x)^2 <= 1 + i  =>  dx <= x*(sqrt(1+i) - 1)
  const SCALE = 10n ** 12n;
  const root = isqrt((SCALE * SCALE * BigInt(10_000 + impactBps)) / 10_000n);
  return (quoteReserve * (root - SCALE)) / SCALE;
}

/** Largest token input keeping a constant-product price drop <= impactBps. */
export function maxSellForImpact(baseReserve: bigint, impactBps: number): bigint {
  if (baseReserve <= 0n || impactBps >= 10_000) return 0n;
  // (B/(B+db))^2 >= 1 - i  =>  db <= B*(1/sqrt(1-i) - 1)
  const SCALE = 10n ** 12n;
  const root = isqrt((SCALE * SCALE * 10_000n) / BigInt(10_000 - impactBps));
  return (baseReserve * (root - SCALE)) / SCALE;
}

export function idempotencyKey(parts: (string | number | bigint)[]): string {
  return createHash("sha256").update(parts.map(String).join("|")).digest("hex").slice(0, 32);
}

export interface PolicyInput {
  now: number;
  observation: MarketObservation;
  treasury: TreasurySnapshot;
  lastOperationAt?: number;
  /** Lamports already spent from each bucket (cumulative since allocation set). */
  bucketSpent: { buyback: bigint; liquidity: bigint };
  /** Cumulative lamports collected into the treasury for this token. */
  totalCollected: bigint;
  /** Spend already committed in the trailing 24h; the plan never exceeds the daily limit. */
  spentLast24h?: bigint;
  /** Average-cost basis of the current token inventory, lamports (0 if unknown). */
  inventoryCostLamports?: bigint;
  /** The treasury's last buyback and last inventory sale: their prices gate round trips. */
  lastBuy?: TradeRef;
  lastSell?: TradeRef;
}

/**
 * Decide the next operation, if any. Pure: same input -> same output.
 *
 * Deliberately conservative:
 *  - one operation per interval, never a buy and a sell together;
 *  - buybacks are sized from the buyback bucket, capped by price impact;
 *  - order: take-profit / over-cap sales, then liquidity, then buybacks;
 *  - liquidity only on a validated PumpSwap pool, paired with tokens the
 *    treasury already holds — it never buys just to deposit;
 *  - it sells inventory only by rule: a slice when the price is well above
 *    the treasury's average cost, or the excess over the inventory cap;
 *  - no clock: every buy/sell pair needs a real price move between them. A
 *    take-profit sale needs the price well above the last buy, and a buy after
 *    a sale needs it well below that sale, so it can't churn or make volume.
 */
export function planNextOperation(input: PolicyInput, policy: PolicyConfig, risk: RiskConfig): PlannedOperation | null {
  validateAllocation(policy.allocation);
  const { now, observation: obs, treasury } = input;
  if (input.lastOperationAt !== undefined && now - input.lastOperationAt < policy.minIntervalMs) return null;

  const spendable = treasury.availableLamports - risk.minReserve - treasury.reservedLamports;
  if (spendable <= 0n) return null;

  const bucket = (bps: number, spent: bigint) => {
    const entitled = applyBps(input.totalCollected, bps);
    const left = entitled - spent;
    return left > 0n ? minBig(left, spendable) : 0n;
  };
  const px = pricingReserves(obs);
  const impactCap = maxSpendForImpact(px.quote, Math.max(0, risk.maxPriceImpactBps - 1) /* 1bp margin for rounding */);
  const shareCap = applyBps(treasury.availableLamports, risk.maxTreasuryShareBps);
  const dailyLeft = risk.dailySpendLimit - (input.spentLast24h ?? 0n);
  if (dailyLeft <= 0n) return null;
  const window = Math.floor(now / policy.minIntervalMs);


  // Inventory sales: take-profit slices and trims above the inventory cap.
  const tradable = obs.venue === "BONDING_CURVE" || obs.venue === "PUMPSWAP";
  const inventory = treasury.tokenInventory;
  const cost = input.inventoryCostLamports ?? 0n;
  const spotValue = px.base > 0n ? (inventory * px.quote) / px.base : 0n;
  const inProfit = policy.sellEnabled && inventory > 0n && cost > 0n && spotValue * 10_000n >= cost * BigInt(10_000 + policy.takeProfitBps);
  const invCap = applyBps(obs.baseLiquidity, risk.maxInventoryBpsOfLiquidity);
  const overCap = inventory > invCap ? inventory - invCap : 0n;
  const sale = (() => {
    if (!policy.sellEnabled || !tradable || inventory <= 0n || px.base <= 0n || px.quote <= 0n || !(inProfit || overCap > 0n)) return null;
    const slice = applyBps(inventory, policy.sellSliceBps);
    let amount = inProfit ? (slice > overCap ? slice : overCap) : overCap;
    amount = minBig(amount, inventory, maxSellForImpact(px.base, Math.max(0, risk.maxPriceImpactBps - 1)));
    const out = (a: bigint) => (px.quote * a) / (px.base + a);
    // Size cap: proceeds per sale stay within the per-operation limit.
    if (out(amount) > risk.maxSpendPerOperation && px.quote > risk.maxSpendPerOperation) {
      amount = minBig(amount, (risk.maxSpendPerOperation * px.base) / (px.quote - risk.maxSpendPerOperation));
    }
    const expected = out(amount);
    return amount > 0n && expected >= policy.minOperationLamports ? { amount, expected } : null;
  })();
  const purpose = inProfit ? ("take_profit" as const) : ("trim" as const);
  const sellGapOk = purpose === "trim" || !input.lastBuy || priceGapMet(px, input.lastBuy, risk.sellGapBps, 1);
  if (sale && sellGapOk) {
    return {
      idempotencyKey: idempotencyKey([obs.mint, "INVENTORY_SELL", window]),
      mint: obs.mint,
      kind: "INVENTORY_SELL",
      quoteAmount: sale.expected,
      baseAmount: sale.amount,
      maxSlippageBps: policy.slippageBps,
      reason: inProfit
        ? `take profit: inventory is ${((Number((spotValue * 10_000n) / cost) - 10_000) / 100).toFixed(0)}% above average cost`
        : "trim inventory back under its cap",
      createdAt: now,
      purpose,
    };
  }

  // Post-graduation liquidity: adds depth with tokens the treasury already holds.
  if (policy.liquidityEnabled && obs.venue === "PUMPSWAP" && obs.poolAddress && treasury.tokenInventory > 0n) {
    const budget = bucket(policy.allocation.liquidityBps, input.bucketSpent.liquidity);
    // Pair value of inventory in lamports at current pool ratio.
    const inventoryValue = obs.baseLiquidity > 0n ? (treasury.tokenInventory * obs.quoteLiquidity) / obs.baseLiquidity : 0n;
    const quote = minBig(budget, inventoryValue, risk.maxSpendPerOperation, shareCap, dailyLeft);
    if (quote >= policy.minOperationLamports) {
      const base = (quote * obs.baseLiquidity) / obs.quoteLiquidity;
      return {
        idempotencyKey: idempotencyKey([obs.mint, "LP_DEPOSIT", window]),
        mint: obs.mint,
        kind: "LP_DEPOSIT",
        quoteAmount: quote,
        baseAmount: base,
        maxSlippageBps: policy.slippageBps,
        reason: "deposit treasury inventory + SOL into the canonical PumpSwap pool",
        createdAt: now,
      };
    }
  }

  // When a take-profit sale is due the engine stops buying (it doesn't chase a
  // run-up) and sells once the price clears the gap over its last buy; a drop
  // back under the take-profit line resumes buying. If the position is too small
  // to sell, being "in profit" doesn't block buys, so it can never stall there.
  const saleDue = sale !== null && inProfit;
  const rebuyGapOk = !input.lastSell || priceGapMet(px, input.lastSell, risk.rebuyGapBps, -1);
  if (policy.buybacksEnabled && tradable && !saleDue && rebuyGapOk) {
    const budget = bucket(policy.allocation.buybackBps, input.bucketSpent.buyback);
    // Inventory cap: never plan a buy the risk layer would reject.
    const invCap = applyBps(obs.baseLiquidity, risk.maxInventoryBpsOfLiquidity);
    const room = invCap - treasury.tokenInventory;
    if (room <= 0n) {
      // At the cap. If burns are configured, burn a share of inventory (real SPL burn); otherwise hold.
      if (policy.burnBps > 0 && treasury.tokenInventory > 0n) {
        const amount = applyBps(treasury.tokenInventory, policy.burnBps);
        if (amount > 0n) {
          return {
            idempotencyKey: idempotencyKey([obs.mint, "BURN", window]),
            mint: obs.mint,
            kind: "BURN",
            quoteAmount: 0n,
            baseAmount: amount,
            maxSlippageBps: 0,
            reason: `burn ${policy.burnBps / 100}% of bought-back inventory (configured)`,
            createdAt: now,
          };
        }
      }
      return null;
    }
    // Largest quote whose expected output stays inside the room: out = B*q/(Q+q) <= room  =>  q <= room*Q/(B-room)
    const roomQuote = px.base > room ? (room * px.quote) / (px.base - room) : budget;
    const quote = minBig(budget, risk.maxSpendPerOperation, impactCap, shareCap, dailyLeft, roomQuote);
    if (quote >= policy.minOperationLamports) {
      const expectedBase =
        px.quote > 0n ? (px.base * quote) / (px.quote + quote) : 0n;
      return {
        idempotencyKey: idempotencyKey([obs.mint, "BUYBACK", window]),
        mint: obs.mint,
        kind: "BUYBACK",
        quoteAmount: quote,
        baseAmount: expectedBase,
        maxSlippageBps: policy.slippageBps,
        reason: `scheduled buyback from creator-fee buyback allocation (${policy.allocation.buybackBps / 100}%)`,
        createdAt: now,
      };
    }
  }
  return null;
}
