import type { Connection } from "@solana/web3.js";

/**
 * Confirms by polling (no websocket), re-sending the same signed bytes every
 * couple of seconds until it lands or its blockhash expires. Same signature,
 * so it can land at most once.
 */
export async function confirmByPolling(
  connection: Connection,
  signature: string,
  raw: Uint8Array,
  lastValidBlockHeight: number,
): Promise<{ err: unknown | null }> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const st = (await connection.getSignatureStatuses([signature], { searchTransactionHistory: false }).catch(() => null))?.value[0];
    if (st?.err) return { err: st.err };
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return { err: null };
    const h = await connection.getBlockHeight("confirmed").catch(() => undefined);
    if (h !== undefined && h > lastValidBlockHeight) {
      const last = (await connection.getSignatureStatuses([signature], { searchTransactionHistory: true }).catch(() => null))?.value[0];
      if (last?.err) return { err: last.err };
      if (last && last.confirmationStatus !== "processed") return { err: null };
      throw new Error("The transaction expired before it landed. Nothing was charged; try again.");
    }
    void connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 2_000));
  }
  throw new Error("Still waiting for confirmation. Check the transaction link before trying again.");
}
