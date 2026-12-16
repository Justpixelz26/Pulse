import { db } from "@/lib/server";
import { error } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

/** Token metadata JSON referenced by the on-chain URI. */
export async function GET(_req: Request, ctx: { params: Promise<{ mint: string }> }) {
  const { mint } = await ctx.params;
  if (!isPubkey(mint)) return error(400, "Invalid mint.");
  const pg = db();
  if (!pg) return error(503, "Unavailable.");
  const r = await pg.query(`select metadata from pulse.launch_intents where mint=$1`, [mint]);
  if (!r.rows[0]?.metadata) return error(404, "Not found.");
  return new Response(JSON.stringify(r.rows[0].metadata), {
    headers: { "content-type": "application/json", // Fixed at launch (the on-chain URI points here forever), so the CDN serves repeats without touching the database.
      "cache-control": "public, max-age=3600, s-maxage=31536000, immutable",
      "access-control-allow-origin": "*" },
  });
}
