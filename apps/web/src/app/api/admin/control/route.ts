import { setPaused } from "@pulse/database";
import { currentAdmin, sameOrigin } from "@/lib/auth";
import { db } from "@/lib/server";
import { json, error, clientIp } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

/**
 * Sensitive admin actions. Every one is authorised server-side and audited.
 * The web app can pause, resume and switch a token between READ_ONLY and
 * SIMULATION. LIVE needs a token-level LIVE flag here AND the worker's own
 * LIVE_TRADING_AUTHORIZED env on the VPS; neither alone moves funds.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return error(403, "Cross-site request refused.");
  const admin = await currentAdmin();
  if (!admin) return error(401, "Sign in as an admin first.");
  const pg = db();
  if (!pg) return error(503, "Database not configured.");
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error(400, "Missing body.");
  const ip = clientIp(req);
  const action = body.action;
  const scope = body.scope === "global" ? "global" : isPubkey(body.scope) ? (body.scope as string) : null;
  const reason = typeof body.reason === "string" ? body.reason.slice(0, 300) : "";

  if (action === "pause" || action === "resume") {
    if (!scope) return error(400, "Scope must be 'global' or a token mint.");
    if (!reason) return error(400, "Give a reason; it goes in the audit log.");
    await setPaused(pg, scope, action === "pause", admin.actor, reason, ip);
    return json({ ok: true, scope, paused: action === "pause" });
  }
  if (action === "set_mode") {
    if (!scope || scope === "global") return error(400, "Choose a token.");
    const mode = body.mode;
    if (mode !== "READ_ONLY" && mode !== "SIMULATION" && mode !== "LIVE") return error(400, "Mode must be READ_ONLY, SIMULATION or LIVE.");
    if (mode === "LIVE" && body.confirm !== `LIVE ${scope}`) return error(400, `Type "LIVE ${scope}" to confirm.`);
    const r = await pg.query(`update pulse.engine_configs set mode=$2, updated_at=now(), updated_by=$3 where mint=$1`, [scope, mode, admin.actor]);
    if (r.rowCount === 0) return error(404, "No engine config for that token.");
    await pg.query(`insert into pulse.admin_audit_log (actor, action, target, payload, ip) values ($1,'SET_MODE',$2,$3,$4)`, [admin.actor, scope, JSON.stringify({ mode, reason }), ip]);
    return json({ ok: true, scope, mode });
  }
  if (action === "add_treasuries") {
    const list = Array.isArray(body.addresses) ? body.addresses : [];
    const net = body.network === "mainnet-beta" ? "mainnet-beta" : body.network === "localnet" ? "localnet" : "devnet";
    if (list.length === 0 || list.length > 100 || !list.every(isPubkey)) return error(400, "Paste 1 to 100 valid treasury addresses (public keys only).");
    for (const a of list as string[]) await pg.query(`insert into pulse.treasury_pool (address, network) values ($1,$2) on conflict do nothing`, [a, net]);
    await pg.query(`insert into pulse.admin_audit_log (actor, action, target, payload, ip) values ($1,'ADD_TREASURIES',$2,$3,$4)`, [admin.actor, net, JSON.stringify({ count: list.length }), ip]);
    return json({ ok: true, added: list.length });
  }
  return error(400, "Unknown action.");
}
