import { describe, expect, it } from "vitest";
import { parseTrade, treasuryEntries, buildCandles, tradePriceE9, type TxLike } from "../../apps/worker/src/indexer";
import { TreasuryLedger, reconcile } from "@pulse/treasury";
import { loadConfig, redact, ConfigError } from "../../apps/worker/src/config";

const MINT = "MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const TREAS = "TreasBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const USER = "UserCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
const WSOL = "So11111111111111111111111111111111111111112";

const tx = (o: Partial<TxLike> & { payer: string; lamports: [number, number]; tokens?: [string, string, string][] }): TxLike => ({
  signature: o.signature ?? "sig1",
  slot: 10,
  blockTime: 1_800_000_000,
  err: o.err ?? null,
  fee: o.fee ?? 5000,
  accountKeys: [o.payer, "Other"],
  signers: [o.payer],
  preBalances: [o.lamports[0], 0],
  postBalances: [o.lamports[1], 0],
  preTokenBalances: (o.tokens ?? []).map(([mint, owner, pre], i) => ({ accountIndex: i + 2, mint, owner, uiTokenAmount: { amount: pre } })),
  postTokenBalances: (o.tokens ?? []).map(([mint, owner], i) => ({ accountIndex: i + 2, mint, owner, uiTokenAmount: { amount: (o as { post?: string[] }).post?.[i] ?? "0" } })),
});

function withPost(t: TxLike, posts: string[]): TxLike {
  return { ...t, postTokenBalances: t.postTokenBalances.map((b, i) => ({ ...b, uiTokenAmount: { amount: posts[i]! } })) };
}

describe("liquidity deposits record the LP tokens received", () => {
  const LP = "LpMintDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD";
  // Your TEST coin's real deposit: SOL and tokens into the pool, LP tokens back to the treasury.
  const dep = withPost(
    tx({ payer: TREAS, lamports: [398_184_442, 393_724_180], tokens: [[MINT, TREAS, "1911496269258"], [LP, TREAS, "0"]], signature: "lpdep" }),
    ["275033", "51234567"],
  );
  it("captures the LP tokens when the LP mint is known", () => {
    const e = treasuryEntries(dep, MINT, TREAS, "LP_DEPOSIT", LP).find((x) => x.kind === "LP_DEPOSIT")!;
    expect(e.tokenDelta).toBe(-1_911_495_994_225n);
    expect(e.lpDelta).toBe(51_234_567n);
    const ledger = new TreasuryLedger();
    for (const x of treasuryEntries(dep, MINT, TREAS, "LP_DEPOSIT", LP)) ledger.record(x);
    expect(ledger.totals().lpTokens).toBe(51_234_567n);
  });
  it("records 0 LP tokens without it (what happened before the fix)", () => {
    expect(treasuryEntries(dep, MINT, TREAS, "LP_DEPOSIT").find((x) => x.kind === "LP_DEPOSIT")!.lpDelta).toBe(0n);
  });
});

describe("trade parsing from balance deltas", () => {
  it("parses an organic buy net of the network fee", () => {
    const t = withPost(tx({ payer: USER, lamports: [2_000_000_000, 1_499_995_000], tokens: [[MINT, USER, "0"]] }), ["7000000"]);
    const p = parseTrade(t, MINT, TREAS)!;
    expect(p.side).toBe("BUY");
    expect(p.quoteAmount).toBe(500_000_000n); // fee added back
    expect(p.baseAmount).toBe(7_000_000n);
    expect(p.isTreasury).toBe(false);
  });
  it("parses a sell paid out via WSOL and flags treasury trades", () => {
    const t = withPost(tx({ payer: TREAS, lamports: [1_000_000_000, 999_995_000], tokens: [[MINT, TREAS, "5000000"], [WSOL, TREAS, "0"]] }), ["0", "300000000"]);
    const p = parseTrade(t, MINT, TREAS)!;
    expect(p.side).toBe("SELL");
    expect(p.quoteAmount).toBe(300_000_000n);
    expect(p.isTreasury).toBe(true);
  });
  it("ignores failed txs and plain transfers", () => {
    expect(parseTrade({ ...tx({ payer: USER, lamports: [1, 1] }), err: { x: 1 } }, MINT, TREAS)).toBeNull();
    const transfer = withPost(tx({ payer: USER, lamports: [1_000_000, 995_000], tokens: [[MINT, USER, "10"]] }), ["0"]);
    expect(parseTrade(transfer, MINT, TREAS)).toBeNull();
  });
});

describe("treasury ledger entries reconcile with chain", () => {
  it("fee claim + buyback + failed tx reconcile exactly", () => {
    const ledger = new TreasuryLedger();
    let lamports = 0n;
    const apply = (t: TxLike, kind?: "FEE_CLAIM" | "BUYBACK") => {
      for (const e of treasuryEntries(t, MINT, TREAS, kind)) ledger.record(e);
      lamports += BigInt(t.postBalances[0]! - t.preBalances[0]!);
    };
    // operator funds the treasury (payer is someone else, treasury at index 1)
    const dep: TxLike = { ...tx({ payer: USER, lamports: [0, 0] }), signature: "dep", accountKeys: [USER, TREAS], preBalances: [5e9, 0], postBalances: [4e9 - 5000, 1e9] };
    for (const e of treasuryEntries(dep, MINT, TREAS)) ledger.record(e);
    lamports += 1_000_000_000n;
    apply({ ...tx({ payer: TREAS, lamports: [1_000_000_000, 1_249_995_000] }), signature: "claim" }, "FEE_CLAIM");
    apply(withPost({ ...tx({ payer: TREAS, lamports: [1_249_995_000, 1_049_990_000], tokens: [[MINT, TREAS, "0"]] }), signature: "buy" }, ["4000000"]), "BUYBACK");
    apply({ ...tx({ payer: TREAS, lamports: [1_049_990_000, 1_049_985_000] }), signature: "fail", err: { InstructionError: [0, "x"] } });
    const totals = ledger.totals(MINT);
    expect(totals.feesCollected).toBe(250_000_000n);
    expect(totals.buybackSpent).toBe(200_000_000n);
    expect(totals.networkFees).toBe(15_000n);
    expect(reconcile(totals, { lamports, tokens: 4_000_000n }).ok).toBe(true);
    // replaying the same transactions changes nothing
    for (const e of treasuryEntries({ ...tx({ payer: TREAS, lamports: [1_000_000_000, 1_249_995_000] }), signature: "claim" }, MINT, TREAS, "FEE_CLAIM")) ledger.record(e);
    expect(ledger.totals(MINT).feesCollected).toBe(250_000_000n);
  });
});

describe("candles", () => {
  it("builds OHLCV from trades with no interpolation", () => {
    const mk = (t: number, q: bigint, b: bigint) => ({ signature: `s${t}`, ixIndex: 0, mint: MINT, side: "BUY" as const, trader: USER, isTreasury: false, quoteAmount: q, baseAmount: b, slot: t, blockTime: t });
    const trades = [mk(60, 100n, 10n), mk(61, 300n, 10n), mk(119, 200n, 10n), mk(300, 100n, 10n)];
    const c = buildCandles(trades, "1m");
    expect(c.map((x) => x.bucket)).toEqual([60, 300]); // 120-299 has no trades: absent, not zero-filled
    expect(c[0]!.open).toBe(tradePriceE9(trades[0]!));
    expect(c[0]!.high).toBe(tradePriceE9(trades[1]!));
    expect(c[0]!.close).toBe(tradePriceE9(trades[2]!));
    expect(c[0]!.volume).toBe(600n);
  });
});

describe("worker config safety", () => {
  const base = { DATABASE_URL: "postgres://u:p@h/db", RPC_URLS: "https://devnet.helius-rpc.com/?api-key=abc" };
  it("defaults to SIMULATION and refuses LIVE without authorization", () => {
    expect(loadConfig(base).mode).toBe("SIMULATION");
    const c = loadConfig({ ...base, EXECUTION_MODE: "LIVE" });
    expect(c.liveTradingAuthorized).toBe(false);
  });
  it("needs a separate mainnet authorization", () => {
    expect(() => loadConfig({ ...base, RPC_URLS: "https://mainnet.helius-rpc.com", SOLANA_NETWORK: "mainnet-beta", EXECUTION_MODE: "LIVE", LIVE_TRADING_AUTHORIZED: "yes-i-accept-the-risk" })).toThrow(ConfigError);
  });
  it("refuses a mainnet RPC on a devnet config", () => {
    expect(() => loadConfig({ ...base, RPC_URLS: "https://mainnet.helius-rpc.com/?api-key=x" })).toThrow(/mainnet/);
  });
  it("redacts secrets from logs", () => {
    const s = redact(`rpc https://x/?api-key=abc-123 db postgres://user:pw@host/db key [${Array(64).fill(7).join(",")}]`);
    expect(s).not.toMatch(/abc-123|user:pw|7,7,7/);
  });
});
