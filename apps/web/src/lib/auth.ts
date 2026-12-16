import "server-only";
import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const COOKIE = "pulse_admin";
const TTL_MS = 8 * 60 * 60 * 1000;

function secret(): string | null {
  const s = process.env.ADMIN_SESSION_SECRET;
  return s && s.length >= 32 ? s : null;
}

/**
 * ADMIN_PASSWORD_HASH format: scrypt$<saltHex>$<hashHex> (see scripts/hash-admin-password.mjs).
 * The plain password never lives in env or the repo.
 */
export function verifyPassword(password: string): boolean {
  const stored = process.env.ADMIN_PASSWORD_HASH;
  if (!stored || !secret()) return false;
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const got = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length, { N: 16384, r: 8, p: 1 });
  return got.length === expected.length && timingSafeEqual(got, expected);
}

function sign(payload: string): string {
  return createHmac("sha256", secret()!).update(payload).digest("base64url");
}

export function issueSession(actor = "admin"): string {
  const payload = `${actor}.${Date.now() + TTL_MS}`;
  return `${payload}.${sign(payload)}`;
}

export function readSession(token: string | undefined): { actor: string } | null {
  if (!token || !secret()) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [actor, exp, mac] = parts as [string, string, string];
  const expected = Buffer.from(sign(`${actor}.${exp}`));
  const got = Buffer.from(mac);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  if (Number(exp) < Date.now()) return null;
  return { actor };
}

export async function currentAdmin(): Promise<{ actor: string } | null> {
  return readSession((await cookies()).get(COOKIE)?.value);
}

export async function setSessionCookie(token: string | null) {
  const jar = await cookies();
  if (!token) jar.delete(COOKIE);
  else jar.set(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: TTL_MS / 1000 });
}

/** Reject cross-site state-changing requests (defence in depth on top of SameSite=Strict). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export const adminConfigured = () => Boolean(process.env.ADMIN_PASSWORD_HASH && secret());
