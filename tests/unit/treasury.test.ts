import { describe, expect, it } from "vitest";
import { TreasuryLedger, reconcile, type LedgerEntry } from "@pulse/treasury";

const M = "PuLse1111111111111111111111111111111111111";
const e = (o: Partial<LedgerEntry>): LedgerEntry => ({
  mint: M,
  signature: "sig",
  kind: "FEE_COLLECTED",
  leg: 0,
  slot: 1,
  blockTime: 0,
  solDelta: 0n,
  tokenDelta: 0n,
  lpDelta: 0n,
  ...o,
});

describe("treasury ledger", () => {
  it("is idempotent per (signature, kind, leg)", () => {
    const l = new TreasuryLedger();
    expect(l.record(e({ solDelta: 100n }))).toBe(true);
    expect(l.record(e({ solDelta: 100n }))).toBe(false);
    expect(l.totals().feesCollected).toBe(100n);
  });
  it("tracks every bucket with exact integers", () => {
    const l = new TreasuryLedger();
    l.record(e({ signature: "a", solDelta: 2_000_000_000n }));
    l.record(e({ signature: "b", kind: "BUYBACK", solDelta: -500_000_000n, tokenDelta: 9_000n, slot: 2 }));
    l.record(e({ signature: "b", kind: "NETWORK_FEE", solDelta: -5_000n, slot: 2 }));
    l.record(e({ signature: "c", kind: "BURN", tokenDelta: -1_000n, slot: 3 }));
    l.record(e({ signature: "d", kind: "LP_DEPOSIT", solDelta: -300_000_000n, tokenDelta: -4_000n, lpDelta: 77n, slot: 4 }));
    const t = l.totals();
    expect(t.sol).toBe(1_199_995_000n);
    expect(t.tokens).toBe(4_000n);
    expect(t.tokensBought).toBe(9_000n);
    expect(t.tokensBurned).toBe(1_000n);
    expect(t.liquidityDeployed).toBe(300_000_000n);
    expect(t.networkFees).toBe(5_000n);
    expect(t.lpTokens).toBe(77n);
  });
  it("rejects entries with impossible signs (e.g. a 'burn' that adds tokens)", () => {
    const l = new TreasuryLedger();
    expect(() => l.record(e({ kind: "BURN", tokenDelta: 5n }))).toThrow();
    expect(() => l.record(e({ kind: "BUYBACK", solDelta: 5n }))).toThrow();
    expect(() => l.record(e({ kind: "FEE_COLLECTED", tokenDelta: 1n }))).toThrow();
  });
  it("reconciles against chain and reports drift", () => {
    const l = new TreasuryLedger();
    l.record(e({ solDelta: 1_000n }));
    expect(reconcile(l.totals(), { lamports: 1_000n, tokens: 0n }).ok).toBe(true);
    const r = reconcile(l.totals(), { lamports: 900n, tokens: 0n });
    expect(r.ok).toBe(false);
    expect(r.solDrift).toBe(-100n);
  });
});
