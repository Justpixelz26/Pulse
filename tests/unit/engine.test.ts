import { describe, expect, it } from "vitest";
import {
  DEFAULT_POLICY,
  DEFAULT_RISK,
  EngineStateMachine,
  Executor,
  InvalidTransitionError,
  MemoryOperationStore,
  TokenEngine,
  evaluateRisk,
  estimatePriceImpactBps,
  idempotencyKey,
  maxSpendForImpact,
  planNextOperation,
  validateAllocation,
  type TransactionGateway,
  type RiskConfig,
} from "@pulse/market-engine";
import type { MarketObservation, PlannedOperation, TreasurySnapshot } from "@pulse/shared";

const MINT = "PuLse1111111111111111111111111111111111111";
const NOW = 1_800_000_000_000;

const obs = (o: Partial<MarketObservation> = {}): MarketObservation => ({
  mint: MINT,
  observedAt: NOW,
  slot: 1,
  venue: "BONDING_CURVE",
  priceLamportsPerTokenE9: 30n,
  quoteLiquidity: 40_000_000_000n, // 40 SOL
  baseLiquidity: 600_000_000_000_000n,
  bondingCurveComplete: false,
  ...o,
});
const treasury = (o: Partial<TreasurySnapshot> = {}): TreasurySnapshot => ({
  availableLamports: 5_000_000_000n,
  reservedLamports: 0n,
  claimableCreatorFees: 0n,
  tokenInventory: 0n,
  ...o,
});
const op = (o: Partial<PlannedOperation> = {}): PlannedOperation => ({
  idempotencyKey: "k1",
  mint: MINT,
  kind: "BUYBACK",
  quoteAmount: 100_000_000n,
  baseAmount: 1_000n,
  maxSlippageBps: 200,
  reason: "test",
  createdAt: NOW,
  ...o,
});
const ctx = (o: Record<string, unknown> = {}) => ({
  now: NOW,
  paused: false,
  observation: obs(),
  treasury: treasury(),
  spentLast24h: 0n,
  ...o,
});

class FakeGateway implements TransactionGateway {
  sent = 0;
  constructor(
    public opts: {
      simulateOk?: boolean;
      sendThrows?: boolean;
      confirm?: "confirmed" | "failed" | "expired" | "unknown";
      status?: "confirmed" | "failed" | "not_found" | "unknown";
      height?: number;
    } = {},
  ) {}
  async build() {
    return { serialized: new Uint8Array([1]), lastValidBlockHeight: 1000 };
  }
  async simulate() {
    return { ok: this.opts.simulateOk ?? true, error: this.opts.simulateOk === false ? "custom program error: 0x1772" : undefined, logs: ["log"] };
  }
  async send() {
    this.sent++;
    if (this.opts.sendThrows) throw new Error("socket hang up");
    return "5".repeat(88);
  }
  async confirm() {
    return this.opts.confirm ?? "confirmed";
  }
  async getStatus() {
    return this.opts.status ?? "confirmed";
  }
  async currentBlockHeight() {
    return this.opts.height ?? 900;
  }
}

describe("state machine", () => {
  it("logs every transition and rejects illegal ones", () => {
    const sm = new EngineStateMachine(MINT, "INITIALIZING", () => NOW);
    const log: string[] = [];
    sm.onTransition((t) => log.push(`${t.from}->${t.to}`));
    sm.transition("MONITORING", "ready");
    sm.transition("SIMULATION", "sim");
    expect(log).toEqual(["INITIALIZING->MONITORING", "MONITORING->SIMULATION"]);
    sm.pause("manual", "admin");
    expect(() => sm.transition("ACTIVE", "x", "admin")).toThrow(InvalidTransitionError);
  });
  it("never leaves PAUSED/ERROR without an operator", () => {
    const sm = new EngineStateMachine(MINT, "ERROR");
    expect(sm.transition("MONITORING", "auto")).toBe(false);
    expect(sm.state).toBe("ERROR");
    sm.resume("admin");
    expect(sm.state).toBe("MONITORING");
  });
});

describe("risk controls", () => {
  it("approves a sane buyback", () => {
    expect(evaluateRisk(op(), ctx(), DEFAULT_RISK).approved).toBe(true);
  });
  it.each([
    ["stale data", ctx({ observation: obs({ observedAt: NOW - 60_000 }) }), op(), "STALE_DATA"],
    ["paused", ctx({ paused: true }), op(), "PAUSED"],
    ["per-op cap", ctx(), op({ quoteAmount: 600_000_000n }), "EXCEEDS_PER_OP_CAP"],
    ["daily limit", ctx({ spentLast24h: 2_950_000_000n }), op(), "EXCEEDS_DAILY_LIMIT"],
    ["reserve", ctx({ treasury: treasury({ availableLamports: 300_000_000n }) }), op(), "BREACHES_RESERVE"],
    ["insufficient", ctx({ treasury: treasury({ availableLamports: 50_000_000n }) }), op(), "INSUFFICIENT_FUNDS"],
    ["slippage", ctx(), op({ maxSlippageBps: 900 }), "SLIPPAGE_TOO_HIGH"],
    ["impact", ctx({ observation: obs({ quoteLiquidity: 1_000_000_000n }) }), op(), "PRICE_IMPACT_TOO_HIGH"],
    ["inventory", ctx({ treasury: treasury({ tokenInventory: 40_000_000_000_000n }) }), op(), "INVENTORY_LIMIT"],
    ["rebuy at the last sale's price", ctx({ lastSell: { quote: 40_000_000_000n, base: 600_000_000_000_000n } }), op(), "ROUND_TRIP_PRICE_GAP"],
    ["LP pre-graduation", ctx(), op({ kind: "LP_DEPOSIT" }), "VENUE_UNSUPPORTED"],
    ["zero amount", ctx(), op({ quoteAmount: 0n }), "NON_POSITIVE_AMOUNT"],
    ["wrong mint", ctx(), op({ mint: "Other111111111111111111111111111111111111111" }), "MINT_MISMATCH"],
  ])("rejects %s", (_n, c, o, code) => {
    const d = evaluateRisk(o, c as never, DEFAULT_RISK);
    expect(d.approved).toBe(false);
    expect(d.violations).toContain(code);
  });
  it("estimates constant-product impact", () => {
    expect(estimatePriceImpactBps(0n, 100n)).toBe(0);
    expect(estimatePriceImpactBps(1_000_000_000n, 100_000_000_000n)).toBe(201); // (1.01)^2-1
    expect(estimatePriceImpactBps(1n, 0n)).toBe(10_000);
  });
  it("maxSpendForImpact stays within the impact cap", () => {
    for (const reserve of [1_000_000_000n, 40_000_000_000n, 85_000_000_000n]) {
      const dx = maxSpendForImpact(reserve, 150);
      expect(estimatePriceImpactBps(dx, reserve)).toBeLessThanOrEqual(150);
      expect(estimatePriceImpactBps(dx + reserve / 100n, reserve)).toBeGreaterThan(150);
    }
  });
});

describe("policy", () => {
  const input = (o: Record<string, unknown> = {}) => ({
    now: NOW,
    observation: obs(),
    treasury: treasury(),
    bucketSpent: { buyback: 0n, liquidity: 0n },
    totalCollected: 5_000_000_000n,
    ...o,
  });
  it("validates allocation sums", () => {
    expect(() => validateAllocation({ buybackBps: 5000, liquidityBps: 5000, reserveBps: 1, operationsBps: 0 })).toThrow();
  });
  it("plans an impact-capped buyback on the curve, never LP pre-graduation", () => {
    const p = planNextOperation(input({ treasury: treasury({ tokenInventory: 10n }) }), DEFAULT_POLICY, DEFAULT_RISK)!;
    expect(p.kind).toBe("BUYBACK");
    expect(p.quoteAmount).toBeLessThanOrEqual(DEFAULT_RISK.maxSpendPerOperation);
    expect(evaluateRisk(p, ctx(), DEFAULT_RISK).approved).toBe(true);
  });
  it("is deterministic (same window => same idempotency key)", () => {
    const a = planNextOperation(input(), DEFAULT_POLICY, DEFAULT_RISK)!;
    const b = planNextOperation(input({ now: NOW + 1000 }), DEFAULT_POLICY, DEFAULT_RISK)!;
    expect(a.idempotencyKey).toBe(b.idempotencyKey);
    expect(idempotencyKey(["a", 1])).not.toBe(idempotencyKey(["a", 2]));
  });
  it("respects the interval and the bucket", () => {
    expect(planNextOperation(input({ lastOperationAt: NOW - 1000 }), DEFAULT_POLICY, DEFAULT_RISK)).toBeNull();
    expect(
      planNextOperation(input({ bucketSpent: { buyback: 2_000_000_000n, liquidity: 0n } }), DEFAULT_POLICY, DEFAULT_RISK),
    ).toBeNull();
  });
  it("sizes curve buybacks against the virtual reserves, not the real SOL deposited", () => {
    // Early curve: 1.5 SOL real, ~31.5 SOL virtual (pump.fun prices against the virtual reserves).
    const early = { quoteLiquidity: 1_500_000_000n, baseLiquidity: 750_000_000_000_000n, pricingQuoteReserve: 31_500_000_000n, pricingBaseReserve: 1_020_000_000_000_000n };
    const t = treasury({ availableLamports: 300_000_000n });
    const withVirtual = planNextOperation(input({ observation: obs(early), treasury: t, totalCollected: 100_000_000n }), DEFAULT_POLICY, DEFAULT_RISK);
    // Before the fix the 1.5 SOL real reserve capped impact at ~0.011 SOL: below the 0.02 minimum, so nothing ran.
    const realOnly = planNextOperation(input({ observation: obs({ ...early, pricingQuoteReserve: undefined, pricingBaseReserve: undefined }), treasury: t, totalCollected: 100_000_000n }), DEFAULT_POLICY, DEFAULT_RISK);
    expect(realOnly).toBeNull();
    expect(withVirtual?.kind).toBe("BUYBACK");
    expect(withVirtual!.quoteAmount).toBeGreaterThanOrEqual(DEFAULT_POLICY.minOperationLamports);
    // Expected output follows the virtual curve: out = Bv*q/(Qv+q).
    const q = withVirtual!.quoteAmount;
    expect(withVirtual!.baseAmount).toBe((early.pricingBaseReserve * q) / (early.pricingQuoteReserve + q));
    // And the risk layer, using the same reserves, approves it.
    expect(evaluateRisk(withVirtual!, ctx({ observation: obs(early), treasury: t }), DEFAULT_RISK).approved).toBe(true);
  });
  it("still refuses a buyback into a near-empty pool", () => {
    const thin = obs({ venue: "PUMPSWAP", poolAddress: "Poo11111111111111111111111111111111111111111", bondingCurveComplete: true, quoteLiquidity: 3_141_443n, baseLiquidity: 1_000_000_000_000_000n });
    expect(planNextOperation(input({ observation: thin, treasury: treasury({ availableLamports: 300_000_000n }), totalCollected: 100_000_000n }), DEFAULT_POLICY, DEFAULT_RISK)).toBeNull();
  });
  it("prefers LP after graduation when it holds inventory", () => {
    const p = planNextOperation(
      input({
        observation: obs({ venue: "PUMPSWAP", poolAddress: "Poo11111111111111111111111111111111111111111", bondingCurveComplete: true }),
        treasury: treasury({ tokenInventory: 5_000_000_000_000n }),
      }),
      DEFAULT_POLICY,
      DEFAULT_RISK,
    )!;
    expect(p.kind).toBe("LP_DEPOSIT");
  });
  it("never plans a sell", () => {
    for (let i = 0; i < 50; i++) {
      const p = planNextOperation(input({ now: NOW + i * 3_600_000 }), DEFAULT_POLICY, DEFAULT_RISK);
      if (p) expect(["BUYBACK", "LP_DEPOSIT"]).toContain(p.kind);
    }
  });
});

describe("executor", () => {
  const exec = (gw: FakeGateway, store = new MemoryOperationStore(), mode: "SIMULATION" | "LIVE" = "LIVE", live = true) =>
    ({ ex: new Executor(store, gw, { mode, risk: DEFAULT_RISK, liveTradingAuthorized: live, now: () => NOW }), store });

  it("simulation mode never sends", async () => {
    const gw = new FakeGateway();
    const { ex } = exec(gw, undefined, "SIMULATION");
    expect((await ex.execute(op(), ctx())).status).toBe("SIMULATED");
    expect(gw.sent).toBe(0);
  });
  it("LIVE without explicit authorization never sends", async () => {
    const gw = new FakeGateway();
    const { ex } = exec(gw, undefined, "LIVE", false);
    expect((await ex.execute(op(), ctx())).status).toBe("SIMULATED");
    expect(gw.sent).toBe(0);
  });
  it("duplicate events don't execute twice", async () => {
    const gw = new FakeGateway();
    const { ex } = exec(gw);
    expect((await ex.execute(op(), ctx())).status).toBe("CONFIRMED");
    expect((await ex.execute(op(), ctx())).status).toBe("DUPLICATE");
    expect(gw.sent).toBe(1);
  });
  it("failed simulation is recorded and not sent", async () => {
    const gw = new FakeGateway({ simulateOk: false });
    const r = await exec(gw).ex.execute(op(), ctx());
    expect(r.status).toBe("FAILED");
    expect(gw.sent).toBe(0);
  });
  it("send error => UNCERTAIN, mint blocked, never resent", async () => {
    const gw = new FakeGateway({ sendThrows: true });
    const { ex } = exec(gw);
    expect((await ex.execute(op(), ctx())).status).toBe("UNCERTAIN");
    const second = await ex.execute(op({ idempotencyKey: "k2" }), ctx());
    expect(second.status).toBe("BLOCKED");
    expect(gw.sent).toBe(1);
  });
  it("unknown confirmation => UNCERTAIN; recovery resolves from chain status", async () => {
    const gw = new FakeGateway({ confirm: "unknown" });
    const { ex, store } = exec(gw);
    expect((await ex.execute(op(), ctx())).status).toBe("UNCERTAIN");
    gw.opts.status = "confirmed";
    expect(await ex.recover()).toEqual({ resolved: 1, stillUncertain: 0 });
    expect((await store.get("k1"))!.status).toBe("CONFIRMED");
    expect(gw.sent).toBe(1);
  });
  it("recovery fails a tx only once its blockhash is long expired", async () => {
    const gw = new FakeGateway({ sendThrows: true });
    const { ex, store } = exec(gw);
    await ex.execute(op(), ctx());
    gw.opts.height = 1100; // within window+margin
    expect((await ex.recover()).stillUncertain).toBe(1);
    gw.opts.height = 1200;
    expect((await ex.recover()).resolved).toBe(1);
    expect((await store.get("k1"))!.status).toBe("FAILED");
  });
  it("rejections are recorded with reasons", async () => {
    const { ex, store } = exec(new FakeGateway());
    const r = await ex.execute(op({ quoteAmount: 10_000_000_000n }), ctx());
    expect(r.status).toBe("REJECTED");
    expect((await store.get("k1"))!.error).toMatch(/per-operation cap/);
  });
});

describe("token engine", () => {
  const mk = (gw = new FakeGateway(), risk: RiskConfig = DEFAULT_RISK, mode: "SIMULATION" | "LIVE" = "SIMULATION") => {
    const transitions: string[] = [];
    const ex = new Executor(new MemoryOperationStore(), gw, { mode, risk, liveTradingAuthorized: true, now: () => NOW });
    const e = new TokenEngine(MINT, ex, DEFAULT_POLICY, risk, mode, "INITIALIZING", (t) => transitions.push(t.to));
    return { e, transitions };
  };
  const tick = (o: Record<string, unknown> = {}) => ({
    now: NOW,
    observation: obs(),
    treasury: treasury(),
    paused: false,
    spentLast24h: 0n,
    bucketSpent: { buyback: 0n, liquidity: 0n },
    totalCollected: 5_000_000_000n,
    ...o,
  });
  it("goes STALE_DATA on old or missing data and executes nothing", async () => {
    const { e } = mk();
    expect((await e.tick(tick({ observation: null }))).state).toBe("STALE_DATA");
    const r = await e.tick(tick({ observation: obs({ observedAt: NOW - 120_000 }) }));
    expect(r.state).toBe("STALE_DATA");
    expect(r.executed).toBeUndefined();
  });
  it("INSUFFICIENT_FUNDS while fees accumulate", async () => {
    const { e } = mk();
    expect((await e.tick(tick({ treasury: treasury({ availableLamports: 100_000_000n }) }))).state).toBe("INSUFFICIENT_FUNDS");
  });
  it("MIGRATING when curve completes before pool validated", async () => {
    const { e } = mk();
    expect((await e.tick(tick({ observation: obs({ bondingCurveComplete: true, venue: "UNKNOWN" }) }))).state).toBe("MIGRATING");
  });
  it("graduation with an unfunded treasury settles in INSUFFICIENT_FUNDS (no invalid transition)", async () => {
    const { e, transitions } = mk();
    const r = await e.tick(tick({ previousVenue: "BONDING_CURVE", observation: obs({ venue: "PUMPSWAP", poolAddress: "11111111111111111111111111111111", bondingCurveComplete: true }), treasury: treasury({ availableLamports: 0n }) }));
    expect(transitions).toContain("MIGRATING");
    expect(r.state).toBe("INSUFFICIENT_FUNDS");
  });
  it("simulates an op in SIMULATION mode", async () => {
    const { e, transitions } = mk();
    const r = await e.tick(tick());
    expect(r.state).toBe("SIMULATION");
    expect(r.executed?.status).toBe("SIMULATED");
    expect(transitions).toContain("SIMULATION");
  });
  it("pauses and stays paused on the flag", async () => {
    const { e } = mk();
    expect((await e.tick(tick({ paused: true }))).state).toBe("PAUSED");
    expect((await e.tick(tick({ paused: true }))).executed).toBeUndefined();
  });
  it("automatic shutdown after repeated failures", async () => {
    const { e } = mk(new FakeGateway({ simulateOk: false }), { ...DEFAULT_RISK, maxConsecutiveFailures: 2 });
    await e.tick(tick({ now: NOW }));
    const r = await e.tick(tick({ now: NOW + DEFAULT_POLICY.minIntervalMs, observation: obs({ observedAt: NOW + DEFAULT_POLICY.minIntervalMs }) }));
    expect(r.state).toBe("ERROR");
    const after = await e.tick(tick({ now: NOW + 2 * DEFAULT_POLICY.minIntervalMs }));
    expect(after.executed).toBeUndefined();
  });
  it("halts on uncertain live tx", async () => {
    const { e } = mk(new FakeGateway({ sendThrows: true }), DEFAULT_RISK, "LIVE");
    expect((await e.tick(tick())).state).toBe("ERROR");
  });
});

describe("policy inventory + burns", () => {
  const base = { now: NOW, bucketSpent: { buyback: 0n, liquidity: 0n }, totalCollected: 5_000_000_000n };
  it("never plans a buy above the inventory cap", () => {
    const full = treasury({ tokenInventory: 30_000_000_000_000n }); // = 5% of 600T base
    expect(planNextOperation({ ...base, observation: obs(), treasury: full }, DEFAULT_POLICY, DEFAULT_RISK)).toBeNull();
    const near = treasury({ tokenInventory: 29_990_000_000_000n });
    const p = planNextOperation({ ...base, observation: obs(), treasury: near }, DEFAULT_POLICY, DEFAULT_RISK);
    if (p) expect(evaluateRisk(p, ctx({ treasury: near }), DEFAULT_RISK).violations).not.toContain("INVENTORY_LIMIT");
  });
  it("plans a real burn at the cap when burns are configured", () => {
    const full = treasury({ tokenInventory: 30_000_000_000_000n });
    const p = planNextOperation({ ...base, observation: obs(), treasury: full }, { ...DEFAULT_POLICY, burnBps: 5000 }, DEFAULT_RISK)!;
    expect(p.kind).toBe("BURN");
    expect(p.baseAmount).toBe(15_000_000_000_000n);
    expect(p.quoteAmount).toBe(0n);
  });
  it("respects the remaining daily limit", () => {
    const p = planNextOperation({ ...base, observation: obs(), treasury: treasury(), spentLast24h: DEFAULT_RISK.dailySpendLimit }, DEFAULT_POLICY, DEFAULT_RISK);
    expect(p).toBeNull();
  });
});
