import { candles } from "@pulse/database";
import { load } from "@/lib/server";
import { json, error } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

const TF = new Set(["1m", "5m", "15m", "1h", "4h", "1d"]);

export async function GET(req: Request, ctx: { params: Promise<{ mint: string }> }) {
  const { mint } = await ctx.params;
  if (!isPubkey(mint)) return error(400, "Not a valid token mint address.");
  const tf = new URL(req.url).searchParams.get("tf") ?? "15m";
  if (!TF.has(tf)) return error(400, "Timeframe must be one of 1m, 5m, 15m, 1h, 4h, 1d.");
  const r = await load((db) => candles(db, mint, tf, 300));
  if (r.status === "unconfigured") return json({ state: "prelaunch", candles: [] });
  if (r.status === "error") return error(503, r.message);
  return json({ state: "ok", candles: r.data }, { cache: 10 });
}
