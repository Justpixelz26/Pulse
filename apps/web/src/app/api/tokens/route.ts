import { listTokens } from "@pulse/database";
import { load, network } from "@/lib/server";
import { json, error } from "@/lib/http";

export async function GET() {
  const r = await load((d) => listTokens(d, network()));
  if (r.status === "unconfigured") return json({ state: "prelaunch", tokens: [] }, { cache: 15 });
  if (r.status === "error") return error(503, r.message);
  return json({ state: "ok", tokens: r.data }, { cache: 15 });
}
