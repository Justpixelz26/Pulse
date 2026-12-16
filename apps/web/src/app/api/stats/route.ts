import { platformStats } from "@pulse/database";
import { load, network } from "@/lib/server";
import { json, error } from "@/lib/http";

export async function GET() {
  const r = await load((d) => platformStats(d, network()));
  if (r.status === "unconfigured") return json({ state: "prelaunch" }, { cache: 15 });
  if (r.status === "error") return error(503, r.message);
  return json({ state: "ok", stats: r.data }, { cache: 15 });
}
