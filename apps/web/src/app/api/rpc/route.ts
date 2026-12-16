import { rpcUrl } from "@/lib/server";
import { error, rateLimit, clientIp } from "@/lib/http";

export const runtime = "nodejs";

/**
 * JSON-RPC relay for the browser's wallet flows, so the site's RPC key stays
 * server-side and mainnet doesn't depend on the rate-limited public endpoint.
 * Only the methods the launch and trade flows need are forwarded.
 */
const ALLOWED = new Set([
  "sendTransaction",
  "simulateTransaction",
  "getSignatureStatuses",
  "getBlockHeight",
  "getLatestBlockhash",
  "getBalance",
  "getAccountInfo",
  "getMinimumBalanceForRentExemption",
  "getSlot",
  "getGenesisHash",
  "getVersion",
  "getFeeForMessage",
]);

export async function POST(req: Request) {
  if (!rateLimit(`rpc:${clientIp(req)}`, 300, 5 * 60_000)) return error(429, "Too many requests.");
  const upstream = rpcUrl();
  if (!upstream) return error(503, "Not configured.");
  const text = await req.text();
  if (text.length > 64 * 1024) return error(413, "Request too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return error(400, "Invalid JSON.");
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0 || calls.length > 10) return error(400, "Too many calls.");
  for (const c of calls) {
    const m = (c as { method?: unknown })?.method;
    if (typeof m !== "string" || !ALLOWED.has(m)) return error(403, `Method not allowed: ${String(m).slice(0, 40)}`);
  }
  try {
    const res = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: text });
    return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (e) {
    console.error("[rpc relay]", (e as Error).message);
    return error(502, "The Solana RPC did not respond.");
  }
}
