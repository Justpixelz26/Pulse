import { describe, expect, it } from "vitest";
import { Keypair, PublicKey, type AccountInfo, type Connection } from "@solana/web3.js";
import { BN, bondingCurvePda, claimableCreatorFees, poolMarketNumbers, PROGRAM_IDS } from "@pulse/blockchain";
import { PUMP_SDK } from "../../packages/blockchain/node_modules/@pump-fun/pump-sdk";

const NATIVE_MINT = new PublicKey("So11111111111111111111111111111111111111112");

async function curveAccount(creator: PublicKey, creatorFee: bigint, quoteMint = NATIVE_MINT): Promise<AccountInfo<Buffer>> {
  const program = (PUMP_SDK as unknown as { offlinePumpProgram: { coder: { accounts: { encode: (n: string, v: unknown) => Promise<Buffer> } } } }).offlinePumpProgram;
  const data = await program.coder.accounts.encode("bondingCurve", {
    virtualTokenReserves: new BN("1073000000000000"), virtualQuoteReserves: new BN("30000000000"),
    realTokenReserves: new BN("793100000000000"), realQuoteReserves: new BN(0), tokenTotalSupply: new BN("1000000000000000"),
    complete: false, creator, isMayhemMode: false, isCashbackCoin: false, quoteMint,
    creatorFeeBps: new BN(0), canEditCreatorFee: false, isHolderReward: false,
    creatorFee: new BN(creatorFee.toString()), protocolFees: new BN(0), depth: new BN(0),
    initialVirtualQuoteReserves: new BN("30000000000"), postCompleteBaseOut: new BN(0), postCompleteQuoteIn: new BN(0),
  });
  return { data, executable: false, lamports: 10_000_000, owner: new PublicKey(PROGRAM_IDS.pump), rentEpoch: 0 };
}

/** A connection where only the given accounts exist (vaults and pool are absent). */
function stub(accounts: Map<string, AccountInfo<Buffer>>): Connection {
  const get = async (k: PublicKey) => accounts.get(k.toBase58()) ?? null;
  return {
    getAccountInfo: get,
    getMultipleAccountsInfo: async (ks: PublicKey[]) => Promise.all(ks.map(get)),
    getTokenAccountBalance: async () => { throw new Error("could not find account"); },
  } as unknown as Connection;
}

describe("claimable creator fees", () => {
  it("counts fees v3 trades left on the curve (they read 0 before the fix)", async () => {
    const creator = Keypair.generate().publicKey;
    const mint = Keypair.generate().publicKey;
    const conn = stub(new Map([[bondingCurvePda(mint).toBase58(), await curveAccount(creator, 37_500_000n)]]));
    expect(await claimableCreatorFees(conn, creator)).toBe(0n); // vaults only: the old reading
    expect(await claimableCreatorFees(conn, creator, mint)).toBe(37_500_000n);
  });
  it("counts a SOL curve that stores its quote mint as the default key (how devnet coins are written)", async () => {
    const creator = Keypair.generate().publicKey;
    const mint = Keypair.generate().publicKey;
    const conn = stub(new Map([[bondingCurvePda(mint).toBase58(), await curveAccount(creator, 53_333_352n, PublicKey.default)]]));
    expect(await claimableCreatorFees(conn, creator, mint)).toBe(53_333_352n);
  });
  it("ignores a curve whose creator isn't this treasury", async () => {
    const mint = Keypair.generate().publicKey;
    const conn = stub(new Map([[bondingCurvePda(mint).toBase58(), await curveAccount(Keypair.generate().publicKey, 5_000_000n)]]));
    expect(await claimableCreatorFees(conn, Keypair.generate().publicKey, mint)).toBe(0n);
  });
});

describe("pool market numbers", () => {
  it("liquidity excludes fees still owed, never below zero", () => {
    const n = poolMarketNumbers({ quoteVault: 1_000_000n, baseVault: 1_000_000_000n, virtualQuoteReserves: 0n, protocolFees: 200_000n, creatorFees: 300_000n });
    expect(n.quoteLiquidity).toBe(500_000n);
    expect(poolMarketNumbers({ quoteVault: 100n, baseVault: 1n, virtualQuoteReserves: 0n, protocolFees: 200n, creatorFees: 0n }).quoteLiquidity).toBe(0n);
  });
  it("prices against vault + virtual reserves, in line with real trades in your TEST coin's pool", () => {
    // Engine reading at 04:19 UTC: price 2,550,219,589 (lamports per whole token, x1e9) against 262.66M tokens,
    // i.e. ~0.67 SOL pricing reserve. Indexed trades in that pool paid 314k–32.8M lamports per million tokens.
    const n = poolMarketNumbers({ quoteVault: 497_067_367n, baseVault: 262_659_716_752_168n, virtualQuoteReserves: 172_772_000n, protocolFees: 0n, creatorFees: 0n });
    expect(n.pricingQuoteReserve).toBe(669_839_367n);
    const perMillionTokensLamports = n.priceLamportsPerTokenE9 / 1000n; // (lamports/token x1e9) -> lamports per 1M tokens
    expect(perMillionTokensLamports).toBeGreaterThan(314_000n);
    expect(perMillionTokensLamports).toBeLessThan(32_840_000n);
  });
});
