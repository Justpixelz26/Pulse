import { db } from "@/lib/server";
import { error } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

export async function GET(_req: Request, ctx: { params: Promise<{ mint: string }> }) {
  const { mint } = await ctx.params;
  if (!isPubkey(mint)) return error(400, "Invalid mint.");
  const pg = db();
  if (!pg) return error(503, "Unavailable.");
  const r = await pg.query(`select content_type, bytes, sha256 from pulse.token_images where mint=$1`, [mint]);
  const row = r.rows[0];
  if (!row) return error(404, "Not found.");
  return new Response(new Uint8Array(row.bytes), {
    headers: {
      "content-type": row.content_type,
      "cache-control": "public, max-age=86400, s-maxage=31536000, immutable",
      etag: `"${row.sha256}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "access-control-allow-origin": "*",
    },
  });
}
