import { describe, expect, it } from "vitest";
import { Keypair, PublicKey, Connection, TransactionMessage, VersionedTransaction, ComputeBudgetProgram, type TransactionInstruction } from "@solana/web3.js";
import { BN } from "@pulse/blockchain";
import {
  PROGRAM_IDS,
  bondingCurvePda,
  canonicalPumpPoolPda,
  buildLaunchInstructions,
  launchWithBuyInstructions,
  buildMetadataJson,
  isRetryableRpcError,
  priceE9,
  RpcPool,
} from "@pulse/blockchain";

describe("program ids (from official SDK)", () => {
  it("match the published pump.fun / PumpSwap / pump-fees programs", () => {
    expect(PROGRAM_IDS.pump).toBe("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
    expect(PROGRAM_IDS.pumpAmm).toBe("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
    expect(PROGRAM_IDS.pumpFees).toBe("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ");
  });
  it("derives PDAs deterministically", () => {
    const mint = Keypair.generate().publicKey;
    const [expected] = PublicKey.findProgramAddressSync(
      [Buffer.from("bonding-curve"), mint.toBuffer()],
      new PublicKey(PROGRAM_IDS.pump),
    );
    expect(bondingCurvePda(mint).equals(expected)).toBe(true);
    expect(canonicalPumpPoolPda(mint).equals(canonicalPumpPoolPda(mint))).toBe(true);
  });
});

describe("launch instruction construction (offline)", () => {
  it("builds create_v2 with the treasury as creator and the launcher as payer", async () => {
    const mint = Keypair.generate().publicKey;
    const treasury = Keypair.generate().publicKey;
    const user = Keypair.generate().publicKey;
    // initialBuy = 0 path needs no network.
    const conn = new Connection("http://127.0.0.1:1");
    const { create: [ix], buy } = await buildLaunchInstructions(conn, { mint, name: "Pulse", symbol: "PULSE", uri: "https://x/m.json", creator: treasury, user, initialBuyLamports: 0n });
    expect(buy).toEqual([]);
    expect(ix!.programId.toBase58()).toBe(PROGRAM_IDS.pump);
    const keys = ix!.keys.map((k) => k.pubkey.toBase58());
    expect(keys).toContain(mint.toBase58());
    expect(keys).toContain(user.toBase58());
    const signers = ix!.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58());
    expect(signers).toEqual(expect.arrayContaining([mint.toBase58(), user.toBase58()]));
    expect(signers).not.toContain(treasury.toBase58()); // treasury never needs to sign a launch
    // creator pubkey is an instruction argument
    expect(Buffer.from(ix!.data).includes(treasury.toBuffer())).toBe(true);
  });
  it("splits a launch with a first buy into two transactions that each fit", async () => {
    // Stub protocol state: any pubkey/number is enough to lay out the instructions.
    const pk = Keypair.generate().publicKey;
    const stub = new Proxy({}, {
      get: (_t, p) => {
        const s = String(p);
        if (s === "then") return undefined;
        if (/recipients$/i.test(s)) return Array(7).fill(pk);
        if (/basis|bps|reserves|supply|amount/i.test(s)) return new BN(100);
        if (/recipient|authority|mint|program|creator/i.test(s)) return pk;
        if (/enabled/i.test(s)) return true;
        return new BN(100);
      },
    }) as never;
    const user = Keypair.generate().publicKey;
    const mint = Keypair.generate().publicKey;
    const { create, buy } = await launchWithBuyInstructions(stub, null, {
      mint, name: "Pulse Test Token With Long Name", symbol: "PULSETEST", uri: `https://supabasepulse.vercel.app/api/metadata/${mint.toBase58()}`,
      creator: Keypair.generate().publicKey, user, initialBuyLamports: 1_000_000_000n,
    });
    expect(create).toHaveLength(1);
    expect(buy.length).toBeGreaterThan(0);
    const size = (ixs: TransactionInstruction[]) =>
      new VersionedTransaction(new TransactionMessage({
        payerKey: user, recentBlockhash: pk.toBase58(),
        instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs],
      }).compileToV0Message()).serialize().length;
    expect(size(create)).toBeLessThanOrEqual(1232);
    expect(size(buy)).toBeLessThanOrEqual(1232);
    // The combined form is what failed in production.
    expect(() => size([...create, ...buy])).toThrow(/overruns/);
  });
  it("rejects invalid names before touching the chain", async () => {
    const k = Keypair.generate().publicKey;
    const conn = new Connection("http://127.0.0.1:1");
    await expect(buildLaunchInstructions(conn, { mint: k, name: "", symbol: "X", uri: "u", creator: k, user: k, initialBuyLamports: 0n })).rejects.toThrow();
  });
});

describe("metadata", () => {
  it("validates and normalises", () => {
    const m = buildMetadataJson({ name: "Pulse", symbol: "pulse", description: "d", imageUrl: "https://cdn/x.png", twitter: "https://x.com/pulse", telegram: "https://t.me/pulse" });
    expect(m.symbol).toBe("PULSE");
  });
  it.each([
    [{ symbol: "TOO_LONG_TICKER" }],
    [{ imageUrl: "javascript:alert(1)" }],
    [{ twitter: "https://evil.com/x" }],
    [{ telegram: "http://t.me/a" }],
    [{ name: "<script>" }],
  ])("rejects %o", (bad) => {
    expect(() => buildMetadataJson({ name: "Pulse", symbol: "P", description: "", imageUrl: "https://a/b.png", ...bad })).toThrow();
  });
});

describe("rpc failover", () => {
  it("classifies retryable errors", () => {
    expect(isRetryableRpcError(new Error("429 Too Many Requests"))).toBe(true);
    expect(isRetryableRpcError(new Error("Transaction simulation failed"))).toBe(false);
  });
  it("fails over with backoff and gives up after max attempts", async () => {
    const pool = new RpcPool({ endpoints: ["http://a.invalid", "http://b.invalid"], maxAttempts: 3, sleep: async () => {} });
    const seen: string[] = [];
    await expect(
      pool.call(async (c) => {
        seen.push(c.rpcEndpoint);
        throw new Error("503 Service Unavailable");
      }),
    ).rejects.toThrow("503");
    expect(seen).toEqual(["http://a.invalid", "http://b.invalid", "http://a.invalid"]);
  });
  it("does not retry non-retryable errors", async () => {
    const pool = new RpcPool({ endpoints: ["http://a.invalid"], sleep: async () => {} });
    let n = 0;
    await expect(pool.call(async () => { n++; throw new Error("invalid param"); })).rejects.toThrow();
    expect(n).toBe(1);
  });
  it("computes integer price", () => {
    expect(priceE9(30_000_000_000n, 1_073_000_000_000_000n)).toBeGreaterThan(0n);
  });
});
