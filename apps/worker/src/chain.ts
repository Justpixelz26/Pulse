import { PublicKey, type Connection, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import type { TxLike } from "./indexer";

export function toTxLike(signature: string, tx: ParsedTransactionWithMeta): TxLike | null {
  if (!tx.meta) return null;
  const keys = tx.transaction.message.accountKeys;
  return {
    signature,
    slot: tx.slot,
    blockTime: tx.blockTime ?? null,
    err: tx.meta.err,
    fee: tx.meta.fee,
    accountKeys: keys.map((k) => k.pubkey.toBase58()),
    signers: keys.filter((k) => k.signer).map((k) => k.pubkey.toBase58()),
    preBalances: tx.meta.preBalances,
    postBalances: tx.meta.postBalances,
    preTokenBalances: (tx.meta.preTokenBalances ?? []).map((b) => ({ accountIndex: b.accountIndex, mint: b.mint, owner: b.owner, uiTokenAmount: { amount: b.uiTokenAmount.amount } })),
    postTokenBalances: (tx.meta.postTokenBalances ?? []).map((b) => ({ accountIndex: b.accountIndex, mint: b.mint, owner: b.owner, uiTokenAmount: { amount: b.uiTokenAmount.amount } })),
  };
}

/** New signatures for an address since `until` (newest first from RPC; returned oldest first). */
export async function newSignatures(conn: Connection, address: string, until?: string, limit = 200): Promise<string[]> {
  const sigs = await conn.getSignaturesForAddress(new PublicKey(address), { until, limit }, "confirmed");
  return sigs.map((s) => s.signature).reverse();
}

type RawKey = { pubkey: string; signer: boolean };
type RawTokenBal = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } };
type RawTx = {
  slot: number;
  blockTime?: number | null;
  meta: { err: unknown; fee: number; preBalances: number[]; postBalances: number[]; preTokenBalances?: RawTokenBal[]; postTokenBalances?: RawTokenBal[] } | null;
  transaction: { message: { accountKeys: RawKey[] } };
};

/** Raw RPC result -> TxLike. Kept separate from web3.js's parser, which rejects
 *  transaction versions newer than it knows (Solana now has version 1). */
export function rawToTxLike(signature: string, tx: RawTx): TxLike | null {
  if (!tx.meta) return null;
  const keys = tx.transaction.message.accountKeys;
  const tb = (b: RawTokenBal) => ({ accountIndex: b.accountIndex, mint: b.mint, owner: b.owner, uiTokenAmount: { amount: b.uiTokenAmount.amount } });
  return {
    signature,
    slot: tx.slot,
    blockTime: tx.blockTime ?? null,
    err: tx.meta.err as TxLike["err"],
    fee: tx.meta.fee,
    accountKeys: keys.map((k) => k.pubkey),
    signers: keys.filter((k) => k.signer).map((k) => k.pubkey),
    preBalances: tx.meta.preBalances,
    postBalances: tx.meta.postBalances,
    preTokenBalances: (tx.meta.preTokenBalances ?? []).map(tb),
    postTokenBalances: (tx.meta.postTokenBalances ?? []).map(tb),
  };
}

export async function fetchTx(conn: Connection, signature: string): Promise<TxLike | null> {
  // Ask for every version we can read (0 and 1); fall back to 0 for nodes that don't know version 1.
  const rpc = (conn as unknown as { _rpcRequest: (m: string, a: unknown[]) => Promise<{ result?: RawTx | null; error?: { message: string } }> })._rpcRequest.bind(conn);
  let res = await rpc("getTransaction", [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
  if (res.error) res = await rpc("getTransaction", [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  if (res.error) throw new Error(`getTransaction ${signature}: ${res.error.message}`);
  return res.result ? rawToTxLike(signature, res.result) : null;
}

export async function treasuryBalances(conn: Connection, owner: string, mint: string): Promise<{ lamports: bigint; tokens: bigint }> {
  const ownerKey = new PublicKey(owner);
  const mintKey = new PublicKey(mint);
  const lamports = BigInt(await conn.getBalance(ownerKey, "confirmed"));
  let tokens = 0n;
  for (const program of [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID]) {
    const ata = getAssociatedTokenAddressSync(mintKey, ownerKey, false, program);
    const bal = await conn.getTokenAccountBalance(ata, "confirmed").catch(() => null);
    if (bal) tokens += BigInt(bal.value.amount);
  }
  return { lamports, tokens };
}
