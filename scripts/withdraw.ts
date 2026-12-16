/**
 * Owner-requested withdrawal: sweeps SOL (and optionally one token) from treasury wallets to a
 * recipient. Run on the engine host, where the treasury keys live. Prints the plan, then sends.
 *   node --env-file=/opt/pulse/.env.mainnet withdraw.cjs <RECIPIENT> <TREASURY[:MINT]>...
 * The engine's indexer records these as OPERATOR_WITHDRAWAL, so its books stay reconciled.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync, getMint } from "@solana/spl-token";

const [recipientArg, ...items] = process.argv.slice(2);
if (!recipientArg || items.length === 0) { console.error("usage: withdraw.cjs <RECIPIENT> <TREASURY[:MINT]>..."); process.exit(1); }
const recipient = new PublicKey(recipientArg);
const rpc = (process.env.RPC_URLS ?? "").split(",")[0];
if (!/mainnet/.test(rpc)) { console.error("RPC_URLS must point at mainnet"); process.exit(1); }
const keyDir = process.env.TREASURY_KEYPAIR_DIR ?? "/opt/pulse/treasury-mainnet";
const conn = new Connection(rpc, "confirmed");
const FEE = 5_000;

async function main() {
  console.log(`Recipient: ${recipient.toBase58()}`);
  for (const item of items) {
    const [addr, mintArg] = item.split(":");
    const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(keyDir, `${addr}.json`), "utf8"))));
    if (kp.publicKey.toBase58() !== addr) throw new Error(`key file for ${addr} does not match`);
    console.log(`\nTreasury ${addr}`);
    if (mintArg) {
      const mint = new PublicKey(mintArg);
      const info = await conn.getAccountInfo(mint);
      if (!info) throw new Error(`mint ${mintArg} not found`);
      const prog = info.owner;
      const m = await getMint(conn, mint, "confirmed", prog);
      const from = getAssociatedTokenAddressSync(mint, kp.publicKey, false, prog);
      const bal = await conn.getTokenAccountBalance(from).catch(() => null);
      const amount = BigInt(bal?.value.amount ?? "0");
      if (amount > 0n) {
        const to = getAssociatedTokenAddressSync(mint, recipient, false, prog);
        const tx = new Transaction().add(
          createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, to, recipient, mint, prog),
          createTransferCheckedInstruction(from, mint, to, kp.publicKey, amount, m.decimals, [], prog),
          createCloseAccountInstruction(from, kp.publicKey, kp.publicKey, [], prog),
        );
        console.log(`  sending ${bal!.value.uiAmountString} tokens of ${mintArg}`);
        console.log(`  token tx: ${await sendAndConfirmTransaction(conn, tx, [kp], { commitment: "confirmed" })}`);
      } else console.log("  no tokens to send");
    }
    const lamports = await conn.getBalance(kp.publicKey, "confirmed");
    const send = lamports - FEE;
    if (send > 0) {
      const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: recipient, lamports: send }));
      console.log(`  sending ${(send / 1e9).toFixed(9)} SOL`);
      console.log(`  SOL tx: ${await sendAndConfirmTransaction(conn, tx, [kp], { commitment: "confirmed" })}`);
    } else console.log("  no SOL to send");
  }
  console.log("\nDone.");
}
main().catch((e) => { console.error("FAILED:", e?.message ?? e); process.exit(1); });
