import { Connection, PublicKey } from "@solana/web3.js";
import { PUMP_SDK } from "@pump-fun/pump-sdk";
import { bondingCurvePda } from "@pulse/blockchain";
import { db, rpcUrl } from "@/lib/server";
import { json, error, rateLimit, clientIp } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

export const runtime = "nodejs";

/**
 * Report a launch's outcome. The server never trusts the client: it checks the
 * signature's status and the bonding curve's creator on chain before marking
 * the token launched.
 */
export async function POST(req: Request) {
  if (!rateLimit(`confirm:${clientIp(req)}`, 60, 10 * 60_000)) return error(429, "Too many requests.");
  const pg = db();
  const rpc = rpcUrl();
  if (!pg || !rpc) return error(503, "Launching isn't switched on yet.");
  const body = (await req.json().catch(() => null)) as { mint?: string; signature?: string } | null;
  if (!body || !isPubkey(body.mint)) return error(400, "Invalid token address.");
  const sig = typeof body.signature === "string" && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(body.signature) ? body.signature : null;
  const intent = (await pg.query(`select * from pulse.launch_intents where mint=$1`, [body.mint])).rows[0];
  if (!intent) return error(404, "No launch was prepared for this token.");
  if (intent.status === "CONFIRMED") return json({ status: "CONFIRMED", mint: body.mint });

  const conn = new Connection(rpc, "confirmed");
  if (sig && !intent.signature) await pg.query(`update pulse.launch_intents set signature=$2, status='SUBMITTED', updated_at=now() where mint=$1`, [body.mint, sig]);
  const signature = sig ?? intent.signature;

  // Ground truth: does the curve exist, and does its creator equal the assigned treasury?
  const curveInfo = await conn.getAccountInfo(bondingCurvePda(new PublicKey(body.mint)), "confirmed");
  if (curveInfo) {
    const curve = PUMP_SDK.decodeBondingCurve(curveInfo);
    const verified = curve.creator.toBase58() === intent.treasury_address;
    await pg.query(`update pulse.launch_intents set status='CONFIRMED', updated_at=now() where mint=$1`, [body.mint]);
    await pg.query(
      `update pulse.tokens set status='LAUNCHED', verified=$2, launch_signature=coalesce($3, launch_signature), launched_at=coalesce(launched_at, now()) where mint=$1`,
      [body.mint, verified, signature],
    );
    return json({ status: "CONFIRMED", mint: body.mint, verified });
  }

  if (signature) {
    const st = (await conn.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
    if (st?.err) {
      const msg = `Transaction failed on chain: ${JSON.stringify(st.err)}`;
      await pg.query(`update pulse.launch_intents set status='FAILED', error=$2, signature=null, updated_at=now() where mint=$1`, [body.mint, msg]);
      return json({ status: "FAILED", error: msg, retry: "safe" });
    }
    if (st) return json({ status: "SUBMITTED", confirmation: st.confirmationStatus ?? "processed" });
  }
  const height = await conn.getBlockHeight("confirmed");
  if (intent.last_valid_block_height && height > Number(intent.last_valid_block_height)) {
    await pg.query(`update pulse.launch_intents set status='EXPIRED', signature=null, updated_at=now() where mint=$1`, [body.mint]);
    return json({ status: "EXPIRED", retry: "safe", message: "The transaction expired without landing. Retrying uses the same token address, so it can't create a duplicate." });
  }
  return json({ status: "PENDING" });
}
