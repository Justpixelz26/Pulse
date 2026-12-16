/**
 * Devnet check of the fee-sharing path (how a Proxima launch pays Pulse):
 * a coin whose creator fees go 100% to a separate treasury through Pump's
 * fee sharing, collected by the engine's own buildCollectFeeInstructions.
 * Usage: E2E_SECRET='[..]' RPC_URL=... tsx scripts/devnet-feeshare.ts
 */
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { PUMP_SDK, bondingCurvePda } from "@pump-fun/pump-sdk";
import { NATIVE_MINT } from "@solana/spl-token";
import { buildLaunchInstructions, buildCollectFeeInstructions, buildCurveSellInstructions, buildCurveBuybackInstructions, claimableCreatorFees, feeShareOf, walletTokenBalance } from "@pulse/blockchain";

const conn = new Connection(process.env.RPC_URL!, "confirmed");
const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.E2E_SECRET!)));
const treasury = Keypair.generate();
const mint = Keypair.generate();
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function send(ixs: TransactionInstruction[], signers: Keypair[], label: string) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: signers[0]!.publicKey, recentBlockhash: blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ...ixs] }).compileToV0Message());
  tx.sign(signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  const r = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (r.value.err) throw new Error(`${label} failed: ${JSON.stringify(r.value.err)}`);
  log("OK", label, sig.slice(0, 16));
  return sig;
}
const curve = async () => PUMP_SDK.decodeBondingCurve((await conn.getAccountInfo(bondingCurvePda(mint.publicKey)))!);

(async () => {
  log("wallet", wallet.publicKey.toBase58(), (await conn.getBalance(wallet.publicKey)) / LAMPORTS_PER_SOL, "SOL; treasury", treasury.publicKey.toBase58(), "mint", mint.publicKey.toBase58());
  // 1. Launch with the wallet as creator (like a Proxima deployer), then a buy.
  const { create, buy } = await buildLaunchInstructions(conn, { mint: mint.publicKey, name: "Pulse FeeShare Test", symbol: "PFST", uri: "https://supabasepulse.vercel.app/api/metadata/test", creator: wallet.publicKey, user: wallet.publicKey, initialBuyLamports: 50_000_000n });
  await send(create, [wallet, mint], "create");
  await send(buy, [wallet], "first buy 0.05");
  // 2. Creator Distribution: sharing config, then 100% to the treasury.
  let c = await curve();
  const pre: TransactionInstruction[] = c.creatorFee && !c.creatorFee.isZero() ? [await PUMP_SDK.sweepCreatorFeeInstruction({ payer: wallet.publicKey, mint: mint.publicKey, creator: wallet.publicKey, quoteMint: NATIVE_MINT })] : [];
  await send([...pre, await PUMP_SDK.createFeeSharingConfig({ creator: wallet.publicKey, mint: mint.publicKey, pool: null })], [wallet], "create fee sharing config");
  await send([await PUMP_SDK.updateFeeShares({ authority: wallet.publicKey, mint: mint.publicKey, currentShareholders: [wallet.publicKey], newShareholders: [{ address: treasury.publicKey, shareBps: 10_000 }], bondingCurveComplete: false })], [wallet], "shares: 100% to treasury");
  const share = await feeShareOf(conn, mint.publicKey, treasury.publicKey);
  log("feeShareOf(treasury)", share && { config: share.sharingConfig.toBase58(), shareBps: share.shareBps });
  if (share?.shareBps !== 10_000) throw new Error("expected a 100% share");
  // 3. Trading that earns creator fees for the shareholders.
  await send(await buildCurveBuybackInstructions(conn, mint.publicKey, wallet.publicKey, 200_000_000n, 10), [wallet], "buy 0.2");
  const tokens = await walletTokenBalance(conn, mint.publicKey, wallet.publicKey);
  await send(await buildCurveSellInstructions(conn, mint.publicKey, wallet.publicKey, tokens, 10), [wallet], "sell everything");
  // 4. The engine path: the treasury (funded with 0.01 SOL for fees) collects its share.
  await send([SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: treasury.publicKey, lamports: 10_000_000 })], [wallet], "fund treasury 0.01");
  const claimable = await claimableCreatorFees(conn, treasury.publicKey, mint.publicKey);
  log("claimable for treasury (lamports)", claimable.toString());
  const ixs = await buildCollectFeeInstructions(conn, treasury.publicKey, [mint.publicKey]);
  log("collect instructions", ixs.length);
  const sig = await send(ixs, [treasury], "engine fee collection (distribute)");
  const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const keys = tx!.transaction.message.getAccountKeys().staticAccountKeys.map((k) => k.toBase58());
  const i = keys.indexOf(treasury.publicKey.toBase58());
  const before = tx!.meta!.preBalances[i]!, after = tx!.meta!.postBalances[i]!;
  log("treasury received (lamports, gross of network fee)", after - before + tx!.meta!.fee, "claimable was", claimable.toString());
  const left = await claimableCreatorFees(conn, treasury.publicKey, mint.publicKey);
  log("claimable after", left.toString());
  // 5. Return the test SOL.
  const bal = await conn.getBalance(treasury.publicKey);
  await send([SystemProgram.transfer({ fromPubkey: treasury.publicKey, toPubkey: wallet.publicKey, lamports: bal - 13_000 })], [treasury], "return treasury SOL");
  log("RESULT", after - before > 0 && claimable > 0n ? "PASS" : "FAIL");
})().catch((e) => { console.log("ERROR", e?.message ?? e, e?.logs ?? ""); process.exit(1); });
