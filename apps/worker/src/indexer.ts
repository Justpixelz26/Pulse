/**
 * Pure transaction parsing. Trades and treasury ledger entries are derived
 * from the transaction's own pre/post balances, so they always reconcile
 * with chain state, independent of program event formats.
 */
import type { LedgerEntry, LedgerKind } from "@pulse/treasury";

export interface TokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string };
}

export interface TxLike {
  signature: string;
  slot: number;
  blockTime: number | null;
  err: unknown | null;
  fee: number;
  accountKeys: string[]; // index-aligned with pre/post balances; [0] = fee payer
  signers: string[];
  preBalances: number[];
  postBalances: number[];
  preTokenBalances: TokenBalance[];
  postTokenBalances: TokenBalance[];
}

function tokenDelta(tx: TxLike, owner: string, mint: string): bigint {
  const sum = (arr: TokenBalance[]) =>
    arr.filter((b) => b.owner === owner && b.mint === mint).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  return sum(tx.postTokenBalances) - sum(tx.preTokenBalances);
}

/** Lamport change of `owner`, with the network fee added back if owner paid it. */
function solDeltaExFee(tx: TxLike, owner: string): { delta: bigint; feePaid: bigint } {
  const i = tx.accountKeys.indexOf(owner);
  if (i < 0) return { delta: 0n, feePaid: 0n };
  const raw = BigInt(tx.postBalances[i]!) - BigInt(tx.preBalances[i]!);
  const feePaid = i === 0 ? BigInt(tx.fee) : 0n;
  return { delta: raw + feePaid, feePaid };
}

/* Wrapped SOL moves through a temporary token account owned by the trader; count it as SOL. */
const WSOL = "So11111111111111111111111111111111111111112";

export interface ParsedTrade {
  signature: string;
  ixIndex: number;
  mint: string;
  side: "BUY" | "SELL";
  trader: string;
  isTreasury: boolean;
  quoteAmount: bigint;
  baseAmount: bigint;
  slot: number;
  blockTime: number;
}

/** A trade = the fee payer's token balance for `mint` moved, with an opposite SOL move. */
export function parseTrade(tx: TxLike, mint: string, treasury: string): ParsedTrade | null {
  if (tx.err || tx.blockTime === null) return null;
  const trader = tx.accountKeys[0]!;
  const base = tokenDelta(tx, trader, mint);
  if (base === 0n) return null;
  const { delta } = solDeltaExFee(tx, trader);
  const wsol = tokenDelta(tx, trader, WSOL);
  const quote = delta + wsol;
  // BUY: tokens in, SOL out. SELL: tokens out, SOL in. Anything else (transfers, burns) is not a trade.
  if (base > 0n && quote < 0n) {
    return { signature: tx.signature, ixIndex: 0, mint, side: "BUY", trader, isTreasury: trader === treasury, quoteAmount: -quote, baseAmount: base, slot: tx.slot, blockTime: tx.blockTime };
  }
  if (base < 0n && quote > 0n) {
    return { signature: tx.signature, ixIndex: 0, mint, side: "SELL", trader, isTreasury: trader === treasury, quoteAmount: quote, baseAmount: -base, slot: tx.slot, blockTime: tx.blockTime };
  }
  return null;
}

/**
 * Classify a transaction that touched the treasury into ledger entries.
 * `opKind` is the engine operation that produced it, if any (from the operations table);
 * unknown transactions are classified by direction (DEPOSIT / OPERATOR_WITHDRAWAL).
 */
export function treasuryEntries(
  tx: TxLike,
  mint: string,
  treasury: string,
  opKind?: "FEE_CLAIM" | "BUYBACK" | "BURN" | "LP_DEPOSIT" | "LP_WITHDRAW" | "INVENTORY_SELL",
  lpMint?: string,
): LedgerEntry[] {
  if (tx.err || tx.blockTime === null) {
    // Failed tx: only the network fee moved.
    if (tx.accountKeys[0] === treasury && tx.blockTime !== null) {
      return [mk(tx, mint, "NETWORK_FEE", 0, -BigInt(tx.fee), 0n, 0n)];
    }
    return [];
  }
  const { delta, feePaid } = solDeltaExFee(tx, treasury);
  const wsol = tokenDelta(tx, treasury, WSOL);
  const sol = delta + wsol;
  const tok = tokenDelta(tx, treasury, mint);
  const lp = lpMint ? tokenDelta(tx, treasury, lpMint) : 0n;
  const out: LedgerEntry[] = [];
  if (feePaid > 0n) out.push(mk(tx, mint, "NETWORK_FEE", 0, -feePaid, 0n, 0n));

  let kind: LedgerKind;
  switch (opKind) {
    case "FEE_CLAIM":
      kind = "FEE_COLLECTED";
      break;
    case "BUYBACK":
      kind = "BUYBACK";
      break;
    case "BURN":
      kind = "BURN";
      break;
    case "LP_DEPOSIT":
      kind = "LP_DEPOSIT";
      break;
    case "LP_WITHDRAW":
      kind = "LP_WITHDRAW";
      break;
    case "INVENTORY_SELL":
      kind = "INVENTORY_SELL";
      break;
    default:
      kind = sol > 0n || tok > 0n ? "DEPOSIT" : "OPERATOR_WITHDRAWAL";
  }
  // Rent for newly created token accounts shows up as SOL out on otherwise-neutral ops; keep it with the op.
  if (sol !== 0n || tok !== 0n || lp !== 0n) {
    if (kind === "FEE_COLLECTED" && (sol < 0n || tok !== 0n)) kind = sol < 0n ? "OPERATOR_WITHDRAWAL" : "DEPOSIT";
    if (kind === "BURN" && sol !== 0n) {
      out.push(mk(tx, mint, sol > 0n ? "DEPOSIT" : "OPERATOR_WITHDRAWAL", 1, sol, 0n, 0n, "account rent"));
      out.push(mk(tx, mint, "BURN", 0, 0n, tok, 0n));
      return out;
    }
    out.push(mk(tx, mint, kind, 0, sol, tok, lp));
  }
  return out;
}

function mk(tx: TxLike, mint: string, kind: LedgerKind, leg: number, solDelta: bigint, tokenDelta: bigint, lpDelta: bigint, memo?: string): LedgerEntry {
  return { mint, signature: tx.signature, kind, leg, slot: tx.slot, blockTime: tx.blockTime ?? 0, solDelta, tokenDelta, lpDelta, memo };
}

/* ---------------------------------------------------------------- candles */

export const TIMEFRAMES = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 } as const;
export type Timeframe = keyof typeof TIMEFRAMES;

export interface Candle {
  bucket: number;
  open: bigint;
  high: bigint;
  low: bigint;
  close: bigint;
  volume: bigint;
  trades: number;
}

/** Price per whole token (6 decimals) in lamports, scaled 1e9. */
export const tradePriceE9 = (t: Pick<ParsedTrade, "quoteAmount" | "baseAmount">) =>
  (t.quoteAmount * 1_000_000n * 1_000_000_000n) / t.baseAmount;

/** Fold trades (any order) into OHLCV buckets. No interpolation: empty buckets are absent. */
export function buildCandles(trades: ParsedTrade[], tf: Timeframe): Candle[] {
  const size = TIMEFRAMES[tf];
  const sorted = [...trades].sort((a, b) => a.blockTime - b.blockTime || a.slot - b.slot);
  const map = new Map<number, Candle>();
  for (const t of sorted) {
    const p = tradePriceE9(t);
    const bucket = Math.floor(t.blockTime / size) * size;
    const c = map.get(bucket);
    if (!c) map.set(bucket, { bucket, open: p, high: p, low: p, close: p, volume: t.quoteAmount, trades: 1 });
    else {
      if (p > c.high) c.high = p;
      if (p < c.low) c.low = p;
      c.close = p;
      c.volume += t.quoteAmount;
      c.trades++;
    }
  }
  return [...map.values()].sort((a, b) => a.bucket - b.bucket);
}
