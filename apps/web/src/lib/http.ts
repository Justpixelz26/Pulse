import "server-only";
import { NextResponse } from "next/server";
import { bigintReplacer } from "@pulse/shared";

export function json(data: unknown, init: ResponseInit & { cache?: number } = {}) {
  const { cache, ...rest } = init;
  return new NextResponse(JSON.stringify(data, bigintReplacer), {
    ...rest,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cache ? `public, s-maxage=${cache}, stale-while-revalidate=${cache * 2}` : "no-store",
      ...(rest.headers ?? {}),
    },
  });
}

export const error = (status: number, message: string, extra: Record<string, unknown> = {}) => json({ error: message, ...extra }, { status });

/** Simple fixed-window limiter per key, per server instance. Durable limits belong at the edge/WAF. */
const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) {
    buckets.set(key, { n: 1, reset: now + windowMs });
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
    return true;
  }
  b.n++;
  return b.n <= limit;
}

export function clientIp(req: Request): string {
  return req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}
