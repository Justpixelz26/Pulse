import { PublicKey } from "@solana/web3.js";

/** A real 32-byte base58 public key, not just a base58-looking string. */
export function isPubkey(v: unknown): v is string {
  if (typeof v !== "string" || v.length < 32 || v.length > 44) return false;
  try {
    return new PublicKey(v).toBase58() === v;
  } catch {
    return false;
  }
}
