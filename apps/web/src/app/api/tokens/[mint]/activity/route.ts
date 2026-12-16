import { getToken, tokenActivity, treasurySummary } from "@pulse/database";
import { load, network } from "@/lib/server";
import { json, error } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

export async function GET(_req: Request, ctx: { params: Promise<{ mint: string }> }) {
  const { mint } = await ctx.params;
  if (!isPubkey(mint)) return error(400, "Not a valid token mint address.");
  const r = await load(async (db) => {
    const t = await getToken(db, mint, network());
    if (!t) return null;
    const [activity, treasury, obs] = await Promise.all([
      tokenActivity(db, mint, 60),
      treasurySummary(db, mint),
      db.query(`select venue, price_e9, quote_liquidity, base_liquidity, observed_at from pulse.market_observations where mint=$1 order by observed_at desc limit 1`, [mint]),
    ]);
    const o = obs.rows[0];
    return {
      engine: { state: t.engine_state ?? null, reason: t.engine_reason ?? null, mode: t.mode ?? null, updatedAt: t.engine_updated ?? null },
      allocation: t.buyback_bps != null ? { buyback: t.buyback_bps, liquidity: t.liquidity_bps, reserve: t.reserve_bps, operations: t.operations_bps } : null,
      market: o ? { venue: o.venue, priceE9: String(o.price_e9), quoteLiquidity: String(o.quote_liquidity), baseLiquidity: String(o.base_liquidity), observedAt: new Date(o.observed_at).toISOString() } : null,
      treasury,
      ...activity,
    };
  });
  if (r.status === "unconfigured") return json({ state: "prelaunch" });
  if (r.status === "error") return error(503, r.message);
  if (!r.data) return error(404, "This token is not registered with Pulse.");
  return json({ state: "ok", ...r.data }, { cache: 5 });
}
