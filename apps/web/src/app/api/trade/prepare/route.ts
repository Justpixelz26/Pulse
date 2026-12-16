import { Connection, PublicKey, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from "@solana/web3.js";
import {
  readMarket,
  buildCurveBuybackInstructions,
  buildPoolBuybackInstructions,
  buildCurveSellInstructions,
  buildPoolSellInstructions,
} from "@pulse/blockchain";
import { db, rpcUrl } from "@/lib/server";
import { json, error, rateLimit, clientIp } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

export const runtime = "nodejs";

const MAX_BUY_LAMPORTS = 10_000_000_000n; // 10 SOL per trade
const SLIPPAGE_PCT = 5;

/**
 * Builds an unsigned buy or sell for the user's own wallet on a Pulse token.
 * The user signs it in their wallet; the server never holds user keys.
 * Body: { mint, wallet, side: "buy" | "sell", amount } where amount is
 * lamports for a buy and raw token units for a sell.
 */
export async function POST(req: Request) {
  if (!rateLimit(`trade:${clientIp(req)}`, 30, 10 * 60_000)) return error(429, "Too many trade requests. Wait a few minutes and try again.");
  const pg = db();
  const rpc = rpcUrl();
  if (!pg || !rpc) return error(503, "Trading isn't switched on yet.");

  const body = (await req.json().catch(() => null)) as { mint?: string; wallet?: string; side?: string; amount?: string } | null;
  if (!body) return error(400, "Send the trade as JSON.");
  if (!isPubkey(body.mint)) return error(400, "Invalid token address.");
  if (!isPubkey(body.wallet)) return error(400, "Connect a wallet first.");
  if (body.side !== "buy" && body.side !== "sell") return error(400, "Choose buy or sell.");
  let amount: bigint;
  try {
    amount = BigInt(String(body.amount ?? ""));
  } catch {
    return error(400, "Enter an amount.");
  }
  if (amount <= 0n) return error(400, "Enter an amount above zero.");
  if (body.side === "buy" && amount > MAX_BUY_LAMPORTS) return error(400, "Buys are limited to 10 SOL per trade.");

  const token = (await pg.query(`select status from pulse.tokens where mint = $1`, [body.mint])).rows[0];
  if (!token || token.status !== "LAUNCHED") return error(404, "This isn't a launched Pulse token.");

  const conn = new Connection(rpc, "confirmed");
  const mint = new PublicKey(body.mint);
  const wallet = new PublicKey(body.wallet);
  try {
    const market = await readMarket(conn, body.mint);
    let ixs;
    if (market.venue === "BONDING_CURVE") {
      ixs = body.side === "buy"
        ? await buildCurveBuybackInstructions(conn, mint, wallet, amount, SLIPPAGE_PCT)
        : await buildCurveSellInstructions(conn, mint, wallet, amount, SLIPPAGE_PCT);
    } else if (market.venue === "PUMPSWAP" && market.poolAddress) {
      const pool = new PublicKey(market.poolAddress);
      ixs = body.side === "buy"
        ? await buildPoolBuybackInstructions(conn, pool, wallet, amount, SLIPPAGE_PCT)
        : await buildPoolSellInstructions(conn, pool, wallet, amount, SLIPPAGE_PCT);
    } else {
      return error(409, "This token's market couldn't be read right now. Try again in a moment.");
    }
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: wallet,
        recentBlockhash: blockhash,
        instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }), ...ixs],
      }).compileToV0Message(),
    );
    const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
    if (sim.value.err) {
      const logs = sim.value.logs ?? [];
      const hint = logs.some((l) => /insufficient lamports|insufficient funds/i.test(l))
        ? "Not enough SOL in your wallet for this trade plus fees."
        : logs.some((l) => /TooMuchSolRequired|TooLittleSolReceived|slippage/i.test(l))
          ? "The price moved more than 5% while preparing. Try again."
          : `The trade would fail: ${JSON.stringify(sim.value.err)}`;
      return error(422, hint, { logs: logs.slice(-6) });
    }
    return json({
      transaction: Buffer.from(tx.serialize()).toString("base64"),
      lastValidBlockHeight,
      venue: market.venue,
      slippagePct: SLIPPAGE_PCT,
    });
  } catch (e) {
    const msg = (e as Error).message;
    console.error("[trade:prepare]", body.side, body.amount, msg);
    if (/amount too small/i.test(msg)) return error(400, "That amount is too small to sell. Try a larger amount or tap All.");
    if (/Associated token account not found/i.test(msg)) return error(400, "This wallet doesn't hold any of this token yet.");
    return error(502, `Couldn't build the trade: ${msg}`);
  }
}
