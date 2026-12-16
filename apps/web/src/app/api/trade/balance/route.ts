import { Connection, PublicKey } from "@solana/web3.js";
import { walletTokenBalance } from "@pulse/blockchain";
import { rpcUrl } from "@/lib/server";
import { json, error, rateLimit, clientIp } from "@/lib/http";
import { isPubkey } from "@/lib/validate";

export const runtime = "nodejs";

/** A wallet's SOL and token balance for the trade box. Public on-chain data only. */
export async function GET(req: Request) {
  if (!rateLimit(`bal:${clientIp(req)}`, 120, 10 * 60_000)) return error(429, "Too many requests.");
  const rpc = rpcUrl();
  if (!rpc) return error(503, "Not configured.");
  const u = new URL(req.url);
  const mint = u.searchParams.get("mint");
  const wallet = u.searchParams.get("wallet");
  if (!isPubkey(mint) || !isPubkey(wallet)) return error(400, "Invalid address.");
  const conn = new Connection(rpc, "confirmed");
  try {
    const owner = new PublicKey(wallet);
    const [lamports, tokens] = await Promise.all([
      conn.getBalance(owner, "confirmed"),
      walletTokenBalance(conn, new PublicKey(mint), owner),
    ]);
    return json({ lamports: String(lamports), tokens: tokens.toString() });
  } catch (e) {
    console.error("[trade:balance]", (e as Error).message);
    return error(502, "Couldn't read balances right now.");
  }
}
