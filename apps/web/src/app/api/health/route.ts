import { db } from "@/lib/server";
import { json } from "@/lib/http";

export async function GET() {
  const d = db();
  if (!d) return json({ ok: true, database: "unconfigured" });
  try {
    const r = await d.query(`select max(beat_at) as b from pulse.worker_heartbeats`);
    return json({ ok: true, database: "ok", workerLastBeat: r.rows[0]?.b ?? null });
  } catch {
    return json({ ok: false, database: "error" }, { status: 503 });
  }
}
