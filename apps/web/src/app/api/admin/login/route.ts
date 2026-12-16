import { verifyPassword, issueSession, setSessionCookie, sameOrigin, adminConfigured } from "@/lib/auth";
import { db } from "@/lib/server";
import { json, error, rateLimit, clientIp } from "@/lib/http";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return error(403, "Cross-site request refused.");
  const ip = clientIp(req);
  if (!rateLimit(`login:${ip}`, 5, 15 * 60_000)) return error(429, "Too many sign-in attempts. Try again in 15 minutes.");
  if (!adminConfigured()) return error(503, "Admin access isn't configured on this deployment.");
  const body = (await req.json().catch(() => null)) as { password?: string } | null;
  const ok = typeof body?.password === "string" && body.password.length <= 200 && verifyPassword(body.password);
  await db()?.query(`insert into pulse.admin_audit_log (actor, action, target, ip) values ('admin', $1, 'session', $2)`, [ok ? "LOGIN" : "LOGIN_FAILED", ip]).catch(() => {});
  if (!ok) return error(401, "That password isn't right.");
  await setSessionCookie(issueSession());
  return json({ ok: true });
}
