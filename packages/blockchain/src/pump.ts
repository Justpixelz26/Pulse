/**
 * Thin, verified wrappers around the official @pump-fun/pump-sdk (v4.3.1).
 * Every program id, PDA and instruction below comes from that SDK; nothing
 * is hand-encoded. See docs/RESEARCH.md for sources.
 */
import {
  OnlinePumpSdk,
  PUMP_SDK,
  PUMP_PROGRAM_ID,
  PUMP_AMM_PROGRAM_ID,
  PUMP_FEE_PROGRAM_ID,
  bondingCurvePda,
  canonicalPumpPoolPda,
  getBuyV3TokenAmountFromQuoteAmount,
  getBuyTokenAmountFromSolAmount,
  getSellSolAmountFromTokenAmount,
  normalizeQuoteMint,
  feeSharingConfigPda,
} from "@pump-fun/pump-sdk";
import { OnlinePumpAmmSdk, PUMP_AMM_SDK } from "@pump-fun/pump-sdk/swap";
import {
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createBurnCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import { PublicKey, type Connection, type TransactionInstruction } from "@solana/web3.js";
import BN from "bn.js";
import type { MarketObservation } from "@pulse/shared";

export const PROGRAM_IDS = {
  pump: PUMP_PROGRAM_ID.toBase58(),
  pumpAmm: PUMP_AMM_PROGRAM_ID.toBase58(),
  pumpFees: PUMP_FEE_PROGRAM_ID.toBase58(),
} as const;

export const PRICE_SCALE = 1_000_000_000n; // price expressed as lamports per whole token * 1e9 / 1e9

const toBig = (b: BN | null | undefined): bigint => (b ? BigInt(b.toString()) : 0n);

/** Token program that owns the mint (create_v2 coins are Token-2022). */
export async function mintTokenProgram(connection: Connection, mint: PublicKey): Promise<PublicKey> {
  const info = await connection.getAccountInfo(mint);
  if (!info) throw new Error(`Mint ${mint.toBase58()} not found`);
  if (info.owner.equals(TOKEN_2022_PROGRAM_ID)) return TOKEN_2022_PROGRAM_ID;
  if (info.owner.equals(TOKEN_PROGRAM_ID)) return TOKEN_PROGRAM_ID;
  throw new Error(`Account ${mint.toBase58()} is not a token mint`);
}

/**
 * Price as lamports per whole token, scaled by 1e9 so it stays an integer.
 * pump coins use 6 decimals.
 */
export function priceE9(quoteReserve: bigint, baseReserve: bigint, decimals = 6): bigint {
  if (baseReserve === 0n) return 0n;
  return (quoteReserve * 10n ** BigInt(decimals) * PRICE_SCALE) / baseReserve;
}

export class PoolValidationError extends Error {}

/**
 * Read where a mint trades and its reserves.
 *  - Live bonding curve: virtual reserves from the curve account.
 *  - Complete curve: the canonical PumpSwap pool PDA, validated (owner
 *    program, base mint, WSOL quote) before it is trusted.
 */
/**
 * PumpSwap pool numbers. The quote vault also holds fees v2 trades left behind
 * (swept later), so only vault - protocolFees - creatorFees is liquidity. The
 * price is set by vault + virtualQuoteReserves (the pool's virtual "boost"),
 * per the pump-amm program docs; on devnet that matched indexed trade prices.
 */
export function poolMarketNumbers(p: { quoteVault: bigint; baseVault: bigint; virtualQuoteReserves: bigint; protocolFees: bigint; creatorFees: bigint }) {
  const owed = p.protocolFees + p.creatorFees;
  const pricingQuoteReserve = p.quoteVault + p.virtualQuoteReserves;
  return {
    priceLamportsPerTokenE9: priceE9(pricingQuoteReserve, p.baseVault),
    quoteLiquidity: p.quoteVault > owed ? p.quoteVault - owed : 0n,
    baseLiquidity: p.baseVault,
    pricingQuoteReserve,
    pricingBaseReserve: p.baseVault,
  };
}

export async function readMarket(connection: Connection, mintAddress: string): Promise<MarketObservation> {
  const mint = new PublicKey(mintAddress);
  const slot = await connection.getSlot("confirmed");
  const curveInfo = await connection.getAccountInfo(bondingCurvePda(mint));
  if (!curveInfo) {
    return {
      mint: mintAddress,
      observedAt: Date.now(),
      slot,
      venue: "UNKNOWN",
      priceLamportsPerTokenE9: 0n,
      quoteLiquidity: 0n,
      baseLiquidity: 0n,
      bondingCurveComplete: false,
    };
  }
  const curve = PUMP_SDK.decodeBondingCurve(curveInfo);
  if (!curve.complete) {
    const q = toBig(curve.virtualQuoteReserves);
    const b = toBig(curve.virtualTokenReserves);
    return {
      mint: mintAddress,
      observedAt: Date.now(),
      slot,
      venue: "BONDING_CURVE",
      priceLamportsPerTokenE9: priceE9(q, b),
      quoteLiquidity: toBig(curve.realQuoteReserves),
      baseLiquidity: toBig(curve.realTokenReserves),
      pricingQuoteReserve: q,
      pricingBaseReserve: b,
      bondingCurveComplete: false,
    };
  }

  const poolKey = canonicalPumpPoolPda(mint);
  const poolInfo = await connection.getAccountInfo(poolKey);
  if (!poolInfo) {
    return {
      mint: mintAddress,
      observedAt: Date.now(),
      slot,
      venue: "UNKNOWN",
      priceLamportsPerTokenE9: 0n,
      quoteLiquidity: 0n,
      baseLiquidity: 0n,
      bondingCurveComplete: true,
    };
  }
  if (!poolInfo.owner.equals(PUMP_AMM_PROGRAM_ID)) throw new PoolValidationError("pool not owned by PumpSwap program");
  const pool = await new OnlinePumpAmmSdk(connection).fetchPool(poolKey);
  if (!pool.baseMint.equals(mint)) throw new PoolValidationError("pool base mint mismatch");
  if (!pool.quoteMint.equals(NATIVE_MINT)) throw new PoolValidationError("pool is not SOL-quoted");
  const [baseBal, quoteBal] = await Promise.all([
    connection.getTokenAccountBalance(pool.poolBaseTokenAccount),
    connection.getTokenAccountBalance(pool.poolQuoteTokenAccount),
  ]);
  const n = poolMarketNumbers({
    quoteVault: BigInt(quoteBal.value.amount),
    baseVault: BigInt(baseBal.value.amount),
    virtualQuoteReserves: toBig(pool.virtualQuoteReserves),
    protocolFees: toBig(pool.protocolFees),
    creatorFees: toBig(pool.creatorFees),
  });
  return {
    mint: mintAddress,
    observedAt: Date.now(),
    slot,
    venue: "PUMPSWAP",
    bondingCurveComplete: true,
    ...n,
    poolAddress: poolKey.toBase58(),
    lpMint: pool.lpMint.toBase58(),
    lpSupply: toBig(pool.lpSupply),
  };
}

/* ------------------------------------------------------------------ launch */

export interface LaunchParams {
  mint: PublicKey; // fresh keypair pubkey; the keypair co-signs in the browser
  name: string;
  symbol: string;
  uri: string; // metadata JSON
  /** Receives creator fees: the token's dedicated Pulse treasury. */
  creator: PublicKey;
  /** The launcher's wallet: pays and signs. */
  user: PublicKey;
  /** Optional first buy, lamports. 0 = create only. */
  initialBuyLamports: bigint;
}

export interface LaunchInstructions {
  create: TransactionInstruction[];
  buy: TransactionInstruction[];
}

/**
 * Instructions for a launch, split in two: `create` makes the coin and `buy`
 * (empty when there's no first buy) creates the launcher's token account and
 * buys. Together they need ~34 accounts, which is over Solana's 1,232-byte
 * transaction limit without a lookup table, so they go out as two
 * transactions signed in one wallet prompt: create first, then the buy.
 *
 * Native pump.fun create_v2 (+ optional buy). The creator is set to the
 * token's treasury so creator fees accrue there. The rate is the protocol's
 * fee schedule for SOL-quoted coins — not user-configurable (create_v2
 * ignores creatorFeeBps on SOL quotes).
 */
export async function buildLaunchInstructions(connection: Connection, p: LaunchParams): Promise<LaunchInstructions> {
  if (p.name.length < 1 || p.name.length > 32) throw new Error("name must be 1-32 characters");
  if (p.symbol.length < 1 || p.symbol.length > 10) throw new Error("ticker must be 1-10 characters");
  if (p.initialBuyLamports <= 0n) {
    return {
      create: [
        await PUMP_SDK.createV2Instruction({
          mint: p.mint,
          name: p.name,
          symbol: p.symbol,
          uri: p.uri,
          creator: p.creator,
          user: p.user,
          mayhemMode: false,
        }),
      ],
      buy: [],
    };
  }
  const online = new OnlinePumpSdk(connection);
  const [global, feeConfig] = await Promise.all([online.fetchGlobal(), online.fetchFeeConfig()]);
  return launchWithBuyInstructions(global, feeConfig, p);
}

/** The first-buy path, with protocol state passed in (testable offline). */
export async function launchWithBuyInstructions(
  global: Parameters<typeof getBuyTokenAmountFromSolAmount>[0]["global"],
  feeConfig: Parameters<typeof getBuyTokenAmountFromSolAmount>[0]["feeConfig"],
  p: LaunchParams,
): Promise<LaunchInstructions> {
  const quoteAmount = new BN(p.initialBuyLamports.toString());
  // The SDK returns [create, create-ATA, buy]. Split after create.
  const all = await PUMP_SDK.createV2AndBuyV2Instructions({
    global,
    mint: p.mint,
    name: p.name,
    symbol: p.symbol,
    uri: p.uri,
    creator: p.creator,
    user: p.user,
    quoteAmount,
    amount: getBuyTokenAmountFromSolAmount({
      global,
      feeConfig,
      mintSupply: null,
      bondingCurve: null,
      amount: quoteAmount,
      quoteMint: NATIVE_MINT,
    }),
    mayhemMode: false,
  });
  if (all.length < 2) throw new Error("pump SDK returned an unexpected create-and-buy layout");
  return { create: all.slice(0, 1), buy: all.slice(1) };
}

/* ------------------------------------------------------------ creator fees */

/**
 * Claimable SOL creator fees: what's in the creator's pump + PumpSwap vaults,
 * plus fees v3 curve trades and v2 pool trades left on the coin's curve and
 * pool (moved into the vaults by the permissionless sweeps in
 * buildCollectFeeInstructions). Without the buckets a coin's fees read 0 until
 * someone else sweeps them.
 */
/**
 * Coins launched elsewhere (e.g. Proxima) can route their creator fees to the
 * treasury through Pump's fee sharing: the curve's creator becomes the
 * sharing-config PDA and fees are split among shareholders. Returns the
 * config and `recipient`'s share, or null when the coin doesn't use sharing.
 */
export async function feeShareOf(
  connection: Connection,
  mint: PublicKey,
  recipient: PublicKey,
): Promise<{ sharingConfig: PublicKey; shareBps: number } | null> {
  const cfgKey = feeSharingConfigPda(mint);
  const curveInfo = await connection.getAccountInfo(bondingCurvePda(mint));
  if (!curveInfo) return null;
  if (!PUMP_SDK.decodeBondingCurve(curveInfo).creator.equals(cfgKey)) return null;
  const info = await connection.getAccountInfo(cfgKey);
  if (!info) return null;
  const sc = PUMP_SDK.decodeSharingConfig(info);
  const mine = sc.shareholders.find((h) => h.address.equals(recipient));
  return { sharingConfig: cfgKey, shareBps: mine ? mine.shareBps : 0 };
}

/** Creator fees owed to `creator` (directly, or as a fee-sharing shareholder of `mint`). */
export async function claimableCreatorFees(connection: Connection, creator: PublicKey, mint?: PublicKey): Promise<bigint> {
  const share = mint ? await feeShareOf(connection, mint, creator) : null;
  if (share && mint) {
    // Pump's own view of what a distribution pays out now (0 if it can't run yet).
    if (share.shareBps <= 0) return 0n;
    const m = await new OnlinePumpSdk(connection).getMinimumDistributableFee(mint, creator, { payer: creator });
    return m.canDistribute ? (toBig(m.distributableFees) * BigInt(share.shareBps)) / 10_000n : 0n;
  }
  const owner = creator;
  let total = toBig(await new OnlinePumpSdk(connection).getCreatorVaultBalanceBothPrograms(owner));
  if (mint) {
    const [curveInfo, poolInfo] = await Promise.all([
      connection.getAccountInfo(bondingCurvePda(mint)),
      connection.getAccountInfo(canonicalPumpPoolPda(mint)),
    ]);
    if (curveInfo) {
      const curve = PUMP_SDK.decodeBondingCurve(curveInfo);
      // SOL curves often store the quote mint as the default key; normalize first.
      if (curve.creator.equals(owner) && normalizeQuoteMint(curve.quoteMint).equals(NATIVE_MINT)) total += toBig(curve.creatorFee);
    }
    if (poolInfo && poolInfo.owner.equals(PUMP_AMM_PROGRAM_ID)) {
      const pool = await new OnlinePumpAmmSdk(connection).fetchPool(canonicalPumpPoolPda(mint));
      if (pool.coinCreator.equals(owner) && normalizeQuoteMint(pool.quoteMint).equals(NATIVE_MINT)) total += toBig(pool.creatorFees);
    }
  }
  return total;
}

/**
 * Collect creator fees into the treasury. v3 trades leave the creator fee on
 * the curve until swept, so each mint's permissionless sweep goes first.
 * For a fee-shared coin the treasury instead triggers Pump's permissionless
 * distribution, which pays every shareholder (the treasury included).
 */
export async function buildCollectFeeInstructions(
  connection: Connection,
  creator: PublicKey,
  mints: PublicKey[],
): Promise<TransactionInstruction[]> {
  const online = new OnlinePumpSdk(connection);
  const sweeps: TransactionInstruction[] = [];
  const distributions: TransactionInstruction[] = [];
  let direct = mints.length === 0;
  for (const mint of mints) {
    const info = await connection.getAccountInfo(bondingCurvePda(mint));
    if (!info) continue;
    const curve = PUMP_SDK.decodeBondingCurve(info);
    if (!curve.creator.equals(creator)) {
      const share = await feeShareOf(connection, mint, creator);
      if (!share || share.shareBps <= 0) throw new Error(`creator mismatch for ${mint.toBase58()}: fees go elsewhere`);
      const d = await online.buildDistributeCreatorFeesInstructions(mint, { payer: creator });
      distributions.push(...d.instructions);
      continue;
    }
    direct = true;
    if (curve.creatorFee && !curve.creatorFee.isZero()) {
      sweeps.push(await PUMP_SDK.sweepCreatorFeeInstruction({ payer: creator, mint, creator, quoteMint: NATIVE_MINT }));
    }
    // After graduation, v2 pool trades leave the creator fee in the pool's bucket.
    const poolKey = canonicalPumpPoolPda(mint);
    const poolInfo = await connection.getAccountInfo(poolKey);
    if (poolInfo && poolInfo.owner.equals(PUMP_AMM_PROGRAM_ID)) {
      const pool = await new OnlinePumpAmmSdk(connection).fetchPool(poolKey);
      if (pool.coinCreator.equals(creator) && pool.creatorFees && !pool.creatorFees.isZero()) {
        sweeps.push(await PUMP_AMM_SDK.sweepCreatorFeeInstruction({ payer: creator, poolKey, pool, quoteTokenProgram: TOKEN_PROGRAM_ID }));
      }
    }
  }
  const collect = direct ? await online.collectCoinCreatorFeeInstructions(creator, creator) : [];
  return [...distributions, ...sweeps, ...collect];
}

/* ---------------------------------------------------------------- buybacks */

export async function buildCurveBuybackInstructions(
  connection: Connection,
  mint: PublicKey,
  buyer: PublicKey,
  lamports: bigint,
  slippagePct: number,
): Promise<TransactionInstruction[]> {
  const online = new OnlinePumpSdk(connection);
  const tokenProgram = await mintTokenProgram(connection, mint);
  const [global, feeConfig, state, mintInfo] = await Promise.all([
    online.fetchGlobal(),
    online.fetchFeeConfig(),
    online.fetchBuyState(mint, buyer, tokenProgram),
    getMint(connection, mint, "confirmed", tokenProgram),
  ]);
  const quoteAmount = new BN(lamports.toString());
  const amount = getBuyV3TokenAmountFromQuoteAmount({
    global,
    feeConfig,
    mintSupply: new BN(mintInfo.supply.toString()),
    bondingCurve: state.bondingCurve,
    amount: quoteAmount,
    curveBaseTokenBalance: state.curveBaseTokenBalance,
  });
  if (amount.isZero()) throw new Error("curve complete or quote too small");
  return PUMP_SDK.buyExactQuoteInV3Instructions({
    bondingCurve: state.bondingCurve,
    associatedUserAccountInfo: state.associatedUserAccountInfo,
    mint,
    user: buyer,
    amount,
    quoteAmount,
    slippage: slippagePct,
    tokenProgram,
  });
}

/* ------------------------------------------------------------- user trades */

/**
 * A user's sell on the bonding curve: `tokenAmount` raw units in, at least
 * the quoted SOL minus `slippagePct` out. The user signs; nothing here holds keys.
 */
export async function buildCurveSellInstructions(
  connection: Connection,
  mint: PublicKey,
  seller: PublicKey,
  tokenAmount: bigint,
  slippagePct: number,
): Promise<TransactionInstruction[]> {
  const online = new OnlinePumpSdk(connection);
  const tokenProgram = await mintTokenProgram(connection, mint);
  const [global, feeConfig, state, mintInfo] = await Promise.all([
    online.fetchGlobal(),
    online.fetchFeeConfig(),
    online.fetchSellState(mint, seller, tokenProgram),
    getMint(connection, mint, "confirmed", tokenProgram),
  ]);
  if (state.bondingCurve.complete) throw new Error("this token has graduated; it trades on PumpSwap now");
  const amount = new BN(tokenAmount.toString());
  const quoteAmount = getSellSolAmountFromTokenAmount({
    global,
    feeConfig,
    mintSupply: new BN(mintInfo.supply.toString()),
    bondingCurve: state.bondingCurve,
    amount,
  });
  if (quoteAmount.isZero()) throw new Error("amount too small to sell");
  return PUMP_SDK.sellV3Instructions({
    bondingCurve: state.bondingCurve,
    mint,
    user: seller,
    amount,
    quoteAmount,
    slippage: slippagePct,
    tokenProgram,
  });
}

/** A user's sell into the graduated PumpSwap pool. */
export async function buildPoolSellInstructions(
  connection: Connection,
  pool: PublicKey,
  seller: PublicKey,
  tokenAmount: bigint,
  slippagePct: number,
): Promise<TransactionInstruction[]> {
  const state = await new OnlinePumpAmmSdk(connection).swapSolanaState(pool, seller);
  return PUMP_AMM_SDK.sellBaseInput(state, new BN(tokenAmount.toString()), slippagePct);
}

export async function buildPoolBuybackInstructions(
  connection: Connection,
  pool: PublicKey,
  buyer: PublicKey,
  lamports: bigint,
  slippagePct: number,
): Promise<TransactionInstruction[]> {
  const state = await new OnlinePumpAmmSdk(connection).swapSolanaState(pool, buyer);
  return PUMP_AMM_SDK.buyQuoteInput(state, new BN(lamports.toString()), slippagePct);
}

/* --------------------------------------------------------------- liquidity */

export async function buildLpDepositInstructions(
  connection: Connection,
  pool: PublicKey,
  owner: PublicKey,
  lamports: bigint,
  slippagePct: number,
): Promise<{ instructions: TransactionInstruction[]; lpToken: bigint; baseIn: bigint }> {
  const state = await new OnlinePumpAmmSdk(connection).liquiditySolanaState(pool, owner);
  const quote = PUMP_AMM_SDK.depositQuoteInput(state, new BN(lamports.toString()), slippagePct);
  const instructions = await PUMP_AMM_SDK.depositInstructions(state, quote.lpToken, slippagePct);
  return { instructions, lpToken: toBig(quote.lpToken), baseIn: toBig(quote.base) };
}

/* -------------------------------------------------------------------- burn */

/**
 * A real burn: SPL / Token-2022 BurnChecked from the treasury's own ATA.
 * Supply decreases on chain. A transfer to a "dead" address is NOT a burn.
 */
export async function buildBurnInstruction(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey,
  amount: bigint,
): Promise<TransactionInstruction> {
  const tokenProgram = await mintTokenProgram(connection, mint);
  const mintInfo = await getMint(connection, mint, "confirmed", tokenProgram);
  const ata = getAssociatedTokenAddressSync(mint, owner, false, tokenProgram);
  return createBurnCheckedInstruction(ata, mint, owner, amount, mintInfo.decimals, [], tokenProgram);
}

export { bondingCurvePda, canonicalPumpPoolPda };

/** A wallet's raw balance of a mint (0 if it has no token account). */
export async function walletTokenBalance(connection: Connection, mint: PublicKey, owner: PublicKey): Promise<bigint> {
  const program = await mintTokenProgram(connection, mint);
  const ata = getAssociatedTokenAddressSync(mint, owner, true, program);
  try {
    return BigInt((await connection.getTokenAccountBalance(ata, "confirmed")).value.amount);
  } catch {
    return 0n;
  }
}

/** A PumpSwap pool's LP-token mint. */
export async function poolLpMint(connection: Connection, pool: PublicKey): Promise<string> {
  return (await new OnlinePumpAmmSdk(connection).fetchPool(pool)).lpMint.toBase58();
}

/* -------------------------------------------------------- liquidity value */

/** LP tokens of `lpMint` held by `owner` (any token program). */
export async function walletLpBalance(connection: Connection, owner: PublicKey, lpMint: PublicKey): Promise<bigint> {
  const res = await connection.getParsedTokenAccountsByOwner(owner, { mint: lpMint });
  let total = 0n;
  for (const a of res.value) {
    const amt = (a.account.data as { parsed?: { info?: { tokenAmount?: { amount?: string } } } }).parsed?.info?.tokenAmount?.amount;
    if (amt) total += BigInt(amt);
  }
  return total;
}

/**
 * What an LP position is worth right now: its pro-rata share of the pool's
 * liquidity (SOL net of owed fees, and tokens). Integer math, rounded down.
 */
export function lpPositionValue(lpTokens: bigint, lpSupply: bigint, quoteLiquidity: bigint, baseLiquidity: bigint) {
  if (lpTokens <= 0n || lpSupply <= 0n) return { valueQuote: 0n, valueBase: 0n, sharePpm: 0n };
  return {
    valueQuote: (quoteLiquidity * lpTokens) / lpSupply,
    valueBase: (baseLiquidity * lpTokens) / lpSupply,
    sharePpm: (lpTokens * 1_000_000n) / lpSupply,
  };
}
