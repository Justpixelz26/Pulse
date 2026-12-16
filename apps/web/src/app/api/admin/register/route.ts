import { Connection, PublicKey } from "@solana/web3.js";
import { PUMP_SDK } from "@pump-fun/pump-sdk";
import { bondingCurvePda, feeShareOf } from "@pulse/blockchain";
import { currentAdmin, sameOrigin } from "@/lib/auth";
import { db, network, rpcUrl } from "@/lib/server";
import { json, error, clientIp } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

/**
 * Register an existing Pump.fun token (e.g. $PULSE launched directly on Pump.fun).
 * Verified only if its on-chain creator is the given treasury.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return error(403, "Cross-site request refused.");
  const admin = await currentAdmin();
  if (!admin) return error(401, "Sign in as an admin first.");
  const pg = db();
  const rpc = rpcUrl();
  if (!pg || !rpc) return error(503, "Database or RPC not configured.");
  const b = (await req.json().catch(() => null)) as Record<string, string> | null;
  if (!b || !isPubkey(b.mint) || !isPubkey(b.treasury)) return error(400, "Mint and treasury must be valid addresses.");
  const symbol = String(b.symbol ?? "").toUpperCase();
  if (!/^[A-Z0-9]{1,10}$/.test(symbol) || !b.name || b.name.length > 32) return error(400, "Name (1-32 chars) and ticker (1-10 letters/numbers) are required.");
  const info = await new Connection(rpc, "confirmed").getAccountInfo(bondingCurvePda(new PublicKey(b.mint)));
  if (!info) return error(400, "No Pump.fun bonding curve exists for that mint on this network.");
  const creator = PUMP_SDK.decodeBondingCurve(info).creator.toBase58();
  // Verified when the treasury is the creator, or receives 100% through Pump's fee sharing.
  const share = creator === b.treasury ? null : await feeShareOf(new Connection(rpc, "confirmed"), new PublicKey(b.mint), new PublicKey(b.treasury));
  const verified = creator === b.treasury || share?.shareBps === 10_000;
  await pg.query(
    `insert into pulse.tokens (mint, network, name, symbol, treasury_address, status, verified, is_native) values ($1,$2,$3,$4,$5,'REGISTERED',$6,$7)
     on conflict (mint) do update set treasury_address=excluded.treasury_address, verified=excluded.verified, is_native=excluded.is_native`,
    [b.mint, network(), b.name, symbol, b.treasury, verified, b.native === "true"],
  );
  await pg.query(`insert into pulse.engine_configs (mint, updated_by) values ($1,$2) on conflict do nothing`, [b.mint, admin.actor]);
  await pg.query(`insert into pulse.admin_audit_log (actor, action, target, payload, ip) values ($1,'REGISTER_TOKEN',$2,$3,$4)`, [admin.actor, b.mint, JSON.stringify({ creator, verified, feeShareBps: share?.shareBps ?? null }), clientIp(req)]);
  return json({ ok: true, verified, creator });
}
