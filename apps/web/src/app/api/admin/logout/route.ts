import { setSessionCookie, sameOrigin } from "@/lib/auth";
import { json, error } from "@/lib/http";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return error(403, "Cross-site request refused.");
  await setSessionCookie(null);
  return json({ ok: true });
}
