import { describe, expect, it } from "vitest";
import {
  DEFAULT_POLICY,
  DEFAULT_RISK,
  Executor,
  MemoryOperationStore,
  coveredByReal,
  estimateSellImpactBps,
  evaluateRisk,
  maxSellForImpact,
  planNextOperation,
  type TransactionGateway,
} from "@pulse/market-engine";
import { TreasuryLedger, type LedgerEntry } from "@pulse/treasury";
import { runReplay, strategies, type Scenario } from "@pulse/simulation";
import type { MarketObservation, PlannedOperation, TreasurySnapshot } from "@pulse/shared";

const MINT = "PuLse1111111111111111111111111111111111111";
const NOW = 1_800_000_000_000;

// 40 SOL against 600M tokens (6 decimals): 1M tokens ≈ 0.0667 SOL.
const obs = (o: Partial<MarketObservation> = {}): MarketObservation => ({
  mint: MINT, observedAt: NOW, slot: 1, venue: "BONDING_CURVE", priceLamportsPerTokenE9: 0n,
  quoteLiquidity: 40_000_000_000n, baseLiquidity: 600_000_000_000_000n, bondingCurveComplete: false, ...o,
});
const treasury = (o: Partial<TreasurySnapshot> = {}): TreasurySnapshot => ({
  availableLamports: 5_000_000_000n, reservedLamports: 0n, claimableCreatorFees: 0n, tokenInventory: 0n, ...o,
});
const input = (o: Record<string, unknown> = {}) => ({
  now: NOW, observation: obs(), treasury: treasury(), bucketSpent: { buyback: 0n, liquidity: 0n }, totalCollected: 5_000_000_000n, ...o,
});
const ctx = (o: Record<string, unknown> = {}) => ({ now: NOW, paused: false, observation: obs(), treasury: treasury(), spentLast24h: 0n, ...o });

// 10M tokens, spot value ≈ 0.667 SOL.
const INV = 10_000_000_000_000n;
/** A past trade priced at `pct`% of the current price. */
const at = (pct: bigint) => ({ quote: 40_000_000_000n * pct, base: 600_000_000_000_000n * 100n });

describe("sell sizing helpers", () => {
  it("maxSellForImpact is the largest sale under the impact limit", () => {
    const B = 600_000_000_000_000n;
    const max = maxSellForImpact(B, 149);
    expect(estimateSellImpactBps(max, B)).toBeLessThanOrEqual(149);
    expect(estimateSellImpactBps((max * 102n) / 100n, B)).toBeGreaterThan(149);
  });
});

describe("inventory selling policy", () => {
  it("takes profit with a 10% slice once inventory is 50%+ above its average cost", () => {
    const p = planNextOperation(input({ treasury: treasury({ tokenInventory: INV }), inventoryCostLamports: 400_000_000n }), DEFAULT_POLICY, DEFAULT_RISK)!;
    expect(p.kind).toBe("INVENTORY_SELL");
    expect(p.baseAmount).toBe(INV / 10n);
    expect(p.reason).toMatch(/take profit: inventory is 67% above average cost/);
    // expected proceeds follow the curve: Q*db/(B+db)
    expect(p.quoteAmount).toBe((40_000_000_000n * p.baseAmount) / (600_000_000_000_000n + p.baseAmount));
    expect(evaluateRisk(p, ctx({ treasury: treasury({ tokenInventory: INV }) }), DEFAULT_RISK).approved).toBe(true);
  });
  it("doesn't sell below the take-profit line (it buys back instead)", () => {
    const p = planNextOperation(input({ treasury: treasury({ tokenInventory: INV }), inventoryCostLamports: 600_000_000n }), DEFAULT_POLICY, DEFAULT_RISK)!;
    expect(p.kind).toBe("BUYBACK");
  });
  it("takes profit only once the price is 50%+ above the last buy — no timer", () => {
    const tp = (lastBuy: ReturnType<typeof at>) => planNextOperation(input({ treasury: treasury({ tokenInventory: INV }), inventoryCostLamports: 400_000_000n, lastBuy }), DEFAULT_POLICY, DEFAULT_RISK);
    expect(tp(at(80n))).toBeNull(); // price only +25% over the last buy: hold (and don't buy into the run-up)
    expect(tp(at(66n))?.kind).toBe("INVENTORY_SELL"); // +52% over the last buy: sell a slice
  });
  it("after a sale, buys back only once the price is 5%+ below it — no timer", () => {
    expect(planNextOperation(input({ lastSell: at(103n) }), DEFAULT_POLICY, DEFAULT_RISK)).toBeNull(); // only ~3% below
    expect(planNextOperation(input({ lastSell: at(106n) }), DEFAULT_POLICY, DEFAULT_RISK)?.kind).toBe("BUYBACK"); // ~5.7% below
  });
  it("trims over the cap right after a buy (a buy can't push inventory over the cap)", () => {
    const cap = (600_000_000_000_000n * 500n) / 10_000n;
    const p = planNextOperation(input({ treasury: treasury({ tokenInventory: cap + 2_000_000_000_000n }), inventoryCostLamports: 10n ** 12n, lastBuy: at(100n) }), DEFAULT_POLICY, DEFAULT_RISK)!;
    expect(p.kind).toBe("INVENTORY_SELL");
    expect(p.purpose).toBe("trim");
    expect(evaluateRisk(p, ctx({ treasury: treasury({ tokenInventory: cap + 2_000_000_000_000n }), lastBuy: at(100n) }), DEFAULT_RISK).approved).toBe(true);
  });
  it("trims inventory above the cap even without profit", () => {
    const cap = (600_000_000_000_000n * 500n) / 10_000n; // 5% of liquidity tokens
    const p = planNextOperation(input({ treasury: treasury({ tokenInventory: cap + 2_000_000_000_000n }), inventoryCostLamports: 10n ** 12n }), DEFAULT_POLICY, DEFAULT_RISK)!;
    expect(p.kind).toBe("INVENTORY_SELL");
    expect(p.baseAmount).toBe(2_000_000_000_000n);
    expect(p.reason).toMatch(/trim/);
  });
  it("caps a large slice at the price-impact limit", () => {
    const p = planNextOperation(
      input({ treasury: treasury({ tokenInventory: 25_000_000_000_000n }), inventoryCostLamports: 100_000_000n }),
      { ...DEFAULT_POLICY, sellSliceBps: 5_000 },
      DEFAULT_RISK,
    )!;
    expect(p.kind).toBe("INVENTORY_SELL");
    expect(estimateSellImpactBps(p.baseAmount, 600_000_000_000_000n)).toBeLessThanOrEqual(DEFAULT_RISK.maxPriceImpactBps);
    expect(p.baseAmount).toBeLessThan(25_000_000_000_000n / 2n);
  });
  it("keeps buying when it's 'in profit' on a position too small to sell (no stall)", () => {
    // 100k tokens ≈ 0.0067 SOL: a 10% slice is far below the 0.02 SOL minimum sale.
    const p = planNextOperation(input({ treasury: treasury({ tokenInventory: 100_000_000_000n }), inventoryCostLamports: 1_000_000n }), DEFAULT_POLICY, DEFAULT_RISK)!;
    expect(p.kind).toBe("BUYBACK");
  });
  it("can be switched off per token", () => {
    const p = planNextOperation(input({ treasury: treasury({ tokenInventory: INV }), inventoryCostLamports: 400_000_000n }), { ...DEFAULT_POLICY, sellEnabled: false }, DEFAULT_RISK);
    expect(p?.kind).not.toBe("INVENTORY_SELL");
  });
});

describe("liquidity deposits", () => {
  it("aren't blocked by the buy-side price-impact check (a deposit doesn't move the price)", () => {
    // Your TEST coin's case: ~0.011 SOL into a ~0.5 SOL pool was rejected at "330bps impact".
    const pool = obs({ venue: "PUMPSWAP", poolAddress: "nsapi8iAXEUW8yH38yDUpP93UiYX9MBKbbpjSAdVXrJ", bondingCurveComplete: true, quoteLiquidity: 497_067_367n, baseLiquidity: 262_659_716_752_168n });
    const lp: PlannedOperation = { idempotencyKey: "lp", mint: MINT, kind: "LP_DEPOSIT", quoteAmount: 10_986_827n, baseAmount: 5_000_000_000_000n, maxSlippageBps: 200, reason: "t", createdAt: NOW };
    const d = evaluateRisk(lp, ctx({ observation: pool, treasury: treasury({ availableLamports: 400_000_000n, tokenInventory: 6_000_000_000_000n }) }), DEFAULT_RISK);
    expect(d.violations).not.toContain("PRICE_IMPACT_TOO_HIGH");
    expect(d.approved).toBe(true);
    // ...while a buy of the same size into that pool is still refused.
    expect(evaluateRisk({ ...lp, kind: "BUYBACK" }, ctx({ observation: pool }), DEFAULT_RISK).violations).toContain("PRICE_IMPACT_TOO_HIGH");
  });
});

describe("inventory selling risk checks", () => {
  const sell = (o: Partial<PlannedOperation> = {}): PlannedOperation => ({
    idempotencyKey: "s1", mint: MINT, kind: "INVENTORY_SELL", quoteAmount: 60_000_000n, baseAmount: INV / 10n, maxSlippageBps: 200, reason: "t", createdAt: NOW, ...o,
  });
  it("rejects a take-profit sale less than 50% above the last buy", () => {
    const d = evaluateRisk(sell({ purpose: "take_profit" }), ctx({ treasury: treasury({ tokenInventory: INV }), lastBuy: at(80n) }), DEFAULT_RISK);
    expect(d.violations).toContain("ROUND_TRIP_PRICE_GAP");
    expect(evaluateRisk(sell({ purpose: "take_profit" }), ctx({ treasury: treasury({ tokenInventory: INV }), lastBuy: at(60n) }), DEFAULT_RISK).approved).toBe(true);
  });
  it("rejects selling more than the treasury holds", () => {
    expect(evaluateRisk(sell(), ctx({ treasury: treasury({ tokenInventory: 1n }) }), DEFAULT_RISK).violations).toContain("INSUFFICIENT_INVENTORY");
  });
  it("rejects a buy less than 5% below the last sale", () => {
    const buy = sell({ kind: "BUYBACK", quoteAmount: 50_000_000n, baseAmount: 1_000n });
    expect(evaluateRisk(buy, ctx({ lastSell: at(103n) }), DEFAULT_RISK).violations).toContain("ROUND_TRIP_PRICE_GAP");
    expect(evaluateRisk(buy, ctx({ lastSell: at(106n) }), DEFAULT_RISK).approved).toBe(true);
  });
});

describe("simulation with a shadow treasury", () => {
  class CountingGateway implements TransactionGateway {
    builds = 0;
    async build() { this.builds++; return { serialized: new Uint8Array([1]), lastValidBlockHeight: 1 }; }
    async simulate() { return { ok: true, logs: [] }; }
    async send(): Promise<string> { throw new Error("must not send in simulation"); }
    async confirm() { return "unknown" as const; }
    async getStatus() { return "unknown" as const; }
    async currentBlockHeight() { return 1; }
  }
  const sellOp: PlannedOperation = { idempotencyKey: "m1", mint: MINT, kind: "INVENTORY_SELL", quoteAmount: 60_000_000n, baseAmount: INV / 10n, maxSlippageBps: 200, reason: "t", createdAt: NOW };

  it("records a sale of simulated inventory as modeled, without a chain dry run", async () => {
    const gw = new CountingGateway();
    const ex = new Executor(new MemoryOperationStore(), gw, { mode: "SIMULATION", risk: DEFAULT_RISK, liveTradingAuthorized: false, now: () => NOW });
    const res = await ex.execute(sellOp, ctx({ treasury: treasury({ tokenInventory: INV }), realHoldings: { lamports: 300_000_000n, tokens: 0n } }));
    expect(res.status).toBe("SIMULATED");
    expect(res.record?.simMethod).toBe("model");
    expect(gw.builds).toBe(0);
  });
  it("dry-runs on chain when the real treasury holds what the step needs", async () => {
    const gw = new CountingGateway();
    const ex = new Executor(new MemoryOperationStore(), gw, { mode: "SIMULATION", risk: DEFAULT_RISK, liveTradingAuthorized: false, now: () => NOW });
    const res = await ex.execute(sellOp, ctx({ treasury: treasury({ tokenInventory: INV }), realHoldings: { lamports: 300_000_000n, tokens: INV } }));
    expect(res.record?.simMethod).toBe("chain");
    expect(gw.builds).toBe(1);
  });
  it("judges coverage per kind", () => {
    const real = { lamports: 50_000_000n, tokens: 0n };
    expect(coveredByReal({ ...sellOp, kind: "BUYBACK", quoteAmount: 30_000_000n }, real)).toBe(true);
    expect(coveredByReal({ ...sellOp, kind: "BUYBACK", quoteAmount: 45_000_000n }, real)).toBe(false); // needs a fee margin
    expect(coveredByReal(sellOp, real)).toBe(false);
  });
});

describe("ledger", () => {
  const e = (o: Partial<LedgerEntry>): LedgerEntry => ({ mint: MINT, signature: "s", kind: "INVENTORY_SELL", leg: 0, slot: 1, blockTime: 1, solDelta: 60_000_000n, tokenDelta: -1_000n, lpDelta: 0n, ...o });
  it("records sales: SOL in, tokens out", () => {
    const l = new TreasuryLedger();
    l.record(e({}));
    expect(l.totals().sellProceeds).toBe(60_000_000n);
    expect(l.totals().tokensSold).toBe(1_000n);
    expect(() => l.record(e({ signature: "x", tokenDelta: 5n }))).toThrow();
  });
});

describe("replay with inventory sales", () => {
  // Bonding curve: one flat day (the engine accumulates), the price triples over
  // half a day, then holds. Volume is steady so fees keep coming.
  const t0 = 1_800_000_000;
  const steps = Array.from({ length: 4 * 288 }, (_, i) => {
    const day = i / 288;
    const price = day < 1 ? 4e-8 : day < 1.5 ? 4e-8 * (1 + 4 * (day - 1)) : 1.2e-7;
    return { t: t0 + i * 300, price, volume: 20 };
  });
  const sc: Scenario = { id: "rally", label: "rally", synthetic: true, source: "test", quoteUnit: "SOL", unitScale: 1e9, stepSeconds: 300, supply: 1e9, steps, graduationMcap: null, liquidityRatio: 0.5 };
  const costs = { creatorFeeBps: 30, venueFeeBps: 125, networkFeeUnits: 10_000n, dailyOpexUnits: 0n, impactDecayBps: 9_000 };

  it("takes profit in slices after a rally and keeps part of its inventory", () => {
    const m = runReplay(sc, strategies().find((s) => s.id === "buyback_lp")!, costs, 1_000_000_000n);
    expect(m.sells).toBeGreaterThan(0);
    expect(BigInt(m.sellProceeds)).toBeGreaterThan(0n);
    expect(BigInt(m.inventoryEnd)).toBeGreaterThan(0n);
    expect(BigInt(m.tokensSold)).toBeLessThan(BigInt(m.tokensAcquired));
  });
  it("the never-sell strategy holds everything", () => {
    const m = runReplay(sc, strategies().find((s) => s.id === "no_sell")!, costs, 1_000_000_000n);
    expect(m.sells).toBe(0);
  });
});
