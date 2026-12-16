// End-to-end devnet test of the live Pulse site with a throwaway wallet.
// Launch -> buy -> sell (round trips to accrue creator fees, staying on the curve) -> fund treasury.
// Usage: node devnet-e2e.mjs <step>   steps: wallet | airdrop | launch | trade | fund | all
import fs from "node:fs";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, VersionedTransaction, LAMPORTS_PER_SOL, sendAndConfirmTransaction } from "@solana/web3.js";

const SITE = "https://pulselaunch.fun";
const RPCS = [process.env.HELIUS_RPC, "https://api.devnet.solana.com"].filter(Boolean);
const conn = new Connection(RPCS[0], "confirmed");
const STATE = "state.json";
const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
const save = () => fs.writeFileSync(STATE, JSON.stringify(st, null, 2));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function wallet() {
  if (!st.secret) {
    st.secret = Array.from(Keypair.generate().secretKey);
    save();
  }
  return Keypair.fromSecretKey(Uint8Array.from(st.secret));
}
const W = wallet();
const sol = (l) => (Number(l) / LAMPORTS_PER_SOL).toFixed(4);

async function balance() {
  return conn.getBalance(W.publicKey, "confirmed");
}

async function airdrop(target = 2.5) {
  for (const url of [...RPCS, "https://api.devnet.solana.com"]) {
    const c = new Connection(url, "confirmed");
    for (let i = 0; i < 4 && (await balance()) < target * LAMPORTS_PER_SOL; i++) {
      try {
        const sig = await c.requestAirdrop(W.publicKey, 1 * LAMPORTS_PER_SOL);
        await c.confirmTransaction(sig, "confirmed");
        log("airdrop ok via", new URL(url).host);
      } catch (e) {
        log("airdrop failed via", new URL(url).host, String(e.message ?? e).slice(0, 120));
        break;
      }
      await sleep(2000);
    }
  }
  log("wallet", W.publicKey.toBase58(), "balance", sol(await balance()), "SOL");
}

const b64tx = (b) => VersionedTransaction.deserialize(Buffer.from(b, "base64"));

async function sendSigned(tx, lastValidBlockHeight) {
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
  const res = await conn.confirmTransaction({ signature: sig, blockhash: tx.message.recentBlockhash, lastValidBlockHeight }, "confirmed");
  if (res.value.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(res.value.err)}`);
  return sig;
}

async function launch() {
  const mint = st.mintSecret ? Keypair.fromSecretKey(Uint8Array.from(st.mintSecret)) : Keypair.generate();
  st.mintSecret = Array.from(mint.secretKey);
  st.mint = mint.publicKey.toBase58();
  save();
  const fd = new FormData();
  const f = {
    wallet: W.publicKey.toBase58(), mint: st.mint, name: "Pulse E2E", symbol: "PE2E", description: "Automated end-to-end test coin (devnet).",
    buybackBps: "4000", liquidityBps: "4000", reserveBps: "1000", operationsBps: "1000", burnBps: "0", initialBuyLamports: "0",
    buybacksEnabled: "true", liquidityEnabled: "true",
  };
  for (const [k, v] of Object.entries(f)) fd.set(k, v);
  fd.set("image", new Blob([Buffer.from(fs.readFileSync("logo.b64", "utf8").trim(), "base64")], { type: "image/png" }), "logo.png");
  const r = await fetch(`${SITE}/api/launch/prepare`, { method: "POST", body: fd });
  const body = await r.json();
  if (!r.ok) throw new Error(`prepare ${r.status}: ${JSON.stringify(body)}`);
  log("prepare ok; simulation", JSON.stringify(body.simulation), "treasury", body.treasury);
  st.treasury = body.treasury;
  save();
  if (!body.simulation.ok) throw new Error("launch simulation failed");
  const tx = b64tx(body.transaction);
  tx.sign([mint, W]);
  const sig = await sendSigned(tx, body.lastValidBlockHeight);
  log("launch sent", sig);
  for (let i = 0; i < 30; i++) {
    const c = await (await fetch(`${SITE}/api/launch/confirm`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mint: st.mint, signature: sig }) })).json();
    if (c.status === "CONFIRMED") {
      log("launch CONFIRMED; creator verified =", c.verified);
      if (!c.verified) throw new Error("creator not verified as treasury");
      st.launched = true;
      save();
      return;
    }
    await sleep(3000);
  }
  throw new Error("launch not confirmed in time");
}

async function trade(side, amount) {
  const r = await fetch(`${SITE}/api/trade/prepare`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mint: st.mint, wallet: W.publicKey.toBase58(), side, amount: String(amount) }) });
  const body = await r.json();
  if (!r.ok) throw new Error(`${side} prepare ${r.status}: ${JSON.stringify(body)}`);
  const tx = b64tx(body.transaction);
  tx.sign([W]);
  return { sig: await sendSigned(tx, body.lastValidBlockHeight), venue: body.venue };
}

async function tokenBal() {
  const r = await (await fetch(`${SITE}/api/trade/balance?mint=${st.mint}&wallet=${W.publicKey.toBase58()}`)).json();
  return { lamports: BigInt(r.lamports), tokens: BigInt(r.tokens) };
}

async function trades(rounds = Number(process.env.ROUNDS ?? 8), size = Number(process.env.SIZE ?? 0.6)) {
  for (let i = 0; i < rounds; i++) {
    const before = await tokenBal();
    if (before.lamports < (size + 0.05) * LAMPORTS_PER_SOL) {
      log("stopping: wallet low", sol(before.lamports));
      break;
    }
    const b = await trade("buy", BigInt(Math.round(size * LAMPORTS_PER_SOL)));
    const mid = await tokenBal();
    log(`round ${i + 1}: buy ${size} SOL ok (${b.venue}) -> ${mid.tokens} raw tokens`, b.sig.slice(0, 12));
    if (mid.tokens <= before.tokens) throw new Error("buy did not increase token balance");
    const s = await trade("sell", mid.tokens);
    const after = await tokenBal();
    log(`round ${i + 1}: sell all ok -> SOL ${sol(after.lamports)} (round trip cost ${sol(before.lamports - after.lamports)})`, s.sig.slice(0, 12));
    if (after.tokens !== 0n) throw new Error("sell all left tokens behind");
  }
}

async function fund(amount = Number(process.env.FUND ?? 0.3)) {
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: W.publicKey, toPubkey: new PublicKey(st.treasury), lamports: Math.round(amount * LAMPORTS_PER_SOL) }));
  const sig = await sendAndConfirmTransaction(conn, tx, [W]);
  log(`funded treasury ${st.treasury} with ${amount} SOL`, sig);
}

const step = process.argv[2] ?? "all";
try {
  if (step === "wallet") log("wallet", W.publicKey.toBase58(), "balance", sol(await balance()));
  if (step === "airdrop" || step === "all") await airdrop();
  if (step === "launch" || (step === "all" && !st.launched)) await launch();
  if (step === "trade" || step === "all") await trades();
  if (step === "fund" || step === "all") await fund();
  log("DONE", JSON.stringify({ mint: st.mint, treasury: st.treasury, wallet: W.publicKey.toBase58(), balance: sol(await balance()) }));
} catch (e) {
  log("FAILED:", e.stack ?? e);
  process.exit(1);
}
