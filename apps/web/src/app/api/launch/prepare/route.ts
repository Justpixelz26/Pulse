import { createHash } from "node:crypto";
import { Connection, PublicKey, TransactionMessage, VersionedTransaction, ComputeBudgetProgram, SystemProgram } from "@solana/web3.js";
import { buildLaunchInstructions, buildMetadataJson } from "@pulse/blockchain";
import { validateAllocation } from "@pulse/market-engine";
import { db, network, rpcUrl } from "@/lib/server";
import { json, error, rateLimit, clientIp } from "@/lib/http";
import { isPubkey } from "@/lib/validate";
import { sniffImage, MAX_IMAGE_BYTES } from "@/lib/images";

export const runtime = "nodejs";
const MAX_INITIAL_BUY = 5_000_000_000n; // 5 SOL cap on the optional first buy

export async function POST(req: Request) {
  if (!rateLimit(`prepare:${clientIp(req)}`, 10, 10 * 60_000)) return error(429, "Too many launch attempts. Wait ten minutes and try again.");
  const pg = db();
  const rpc = rpcUrl();
  if (!pg || !rpc) return error(503, "Launching isn't switched on yet: the operator still needs to connect the database and RPC.");
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!siteUrl?.startsWith("https://") && !siteUrl?.startsWith("http://localhost")) return error(503, "NEXT_PUBLIC_SITE_URL is not set, so token metadata can't be hosted.");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return error(400, "Send the launch form as multipart form data.");
  }
  const s = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string).trim() : "");
  const wallet = s("wallet");
  const mint = s("mint");
  if (!isPubkey(wallet)) return error(400, "Connect a wallet before launching.", { field: "wallet" });
  if (!isPubkey(mint)) return error(400, "The token address generated in your browser is invalid. Reload the page.", { field: "mint" });

  let meta;
  try {
    meta = buildMetadataJson({
      name: s("name"),
      symbol: s("symbol"),
      description: s("description"),
      imageUrl: `${siteUrl}/api/images/${mint}`,
      website: s("website") || undefined,
      twitter: s("twitter") || undefined,
      telegram: s("telegram") || undefined,
    });
  } catch (e) {
    return error(400, (e as Error).message);
  }

  const allocation = {
    buybackBps: Number(s("buybackBps")),
    liquidityBps: Number(s("liquidityBps")),
    reserveBps: Number(s("reserveBps")),
    operationsBps: Number(s("operationsBps")),
  };
  try {
    validateAllocation(allocation);
  } catch (e) {
    return error(400, `Treasury allocation: ${(e as Error).message}`, { field: "allocation" });
  }
  const burnBps = Number(s("burnBps") || "0");
  if (!Number.isInteger(burnBps) || burnBps < 0 || burnBps > 10_000) return error(400, "Burn share must be between 0% and 100%.");
  const buybacksEnabled = s("buybacksEnabled") !== "false";
  const liquidityEnabled = s("liquidityEnabled") !== "false";

  let initialBuy = 0n;
  try {
    initialBuy = BigInt(s("initialBuyLamports") || "0");
  } catch {
    return error(400, "First buy must be a whole number of lamports.");
  }
  if (initialBuy < 0n || initialBuy > MAX_INITIAL_BUY) return error(400, "First buy must be between 0 and 5 SOL.");

  // Existing attempt for this mint: never build a second token.
  const prior = (await pg.query(`select * from pulse.launch_intents where mint = $1`, [mint])).rows[0];
  if (prior) {
    if (prior.wallet !== wallet) return error(409, "This token address belongs to another launch. Reload the page to start a new one.");
    if (prior.status === "CONFIRMED") return error(409, "This token has already launched.", { status: "CONFIRMED", mint });
    if (prior.status === "SUBMITTED") return error(409, "A transaction for this token is still pending. Check its status before retrying.", { status: "SUBMITTED", signature: prior.signature });
  }

  const image = form.get("image");
  let imageBytes: Uint8Array | null = null;
  let imageType: string | null = null;
  if (image instanceof File && image.size > 0) {
    if (image.size > MAX_IMAGE_BYTES) return error(400, "Logo must be 1 MB or smaller.", { field: "image" });
    imageBytes = new Uint8Array(await image.arrayBuffer());
    imageType = sniffImage(imageBytes);
    if (!imageType) return error(400, "Logo must be a PNG, JPEG, WebP or GIF file.", { field: "image" });
  } else if (!prior) {
    return error(400, "Add a logo for the token.", { field: "image" });
  }

  const net = network();
  const client = await pg.connect();
  let treasury: string;
  try {
    await client.query("begin");
    if (prior?.treasury_address) {
      treasury = prior.treasury_address;
    } else {
      const t = await client.query(
        `update pulse.treasury_pool set assigned_mint = $1, assigned_at = now()
         where address = (select address from pulse.treasury_pool where assigned_mint is null and network = $2 order by created_at limit 1 for update skip locked)
         returning address`,
        [mint, net],
      );
      if (!t.rows[0]) {
        await client.query("rollback");
        return error(503, "No treasury addresses are free right now. The operator needs to add more before new launches can go out.");
      }
      treasury = t.rows[0].address;
    }
    if (imageBytes && imageType) {
      await client.query(
        `insert into pulse.token_images (mint, content_type, bytes, sha256) values ($1,$2,$3,$4)
         on conflict (mint) do update set content_type = excluded.content_type, bytes = excluded.bytes, sha256 = excluded.sha256`,
        [mint, imageType, Buffer.from(imageBytes), createHash("sha256").update(imageBytes).digest("hex")],
      );
    }
    await client.query(
      `insert into pulse.tokens (mint, network, name, symbol, description, image_url, metadata_uri, website, twitter, telegram, treasury_address, creator_wallet, status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'PREPARED')
       on conflict (mint) do update set name=excluded.name, symbol=excluded.symbol, description=excluded.description, website=excluded.website,
         twitter=excluded.twitter, telegram=excluded.telegram where pulse.tokens.status = 'PREPARED'`,
      [mint, net, meta.name, meta.symbol, meta.description, meta.image, `${siteUrl}/api/metadata/${mint}`, meta.website ?? null, meta.twitter ?? null, meta.telegram ?? null, treasury, wallet],
    );
    await client.query(
      `insert into pulse.engine_configs (mint, mode, buyback_bps, liquidity_bps, reserve_bps, operations_bps, burn_bps, buybacks_enabled, liquidity_enabled, updated_by)
       values ($1,'SIMULATION',$2,$3,$4,$5,$6,$7,$8,$9)
       on conflict (mint) do update set buyback_bps=excluded.buyback_bps, liquidity_bps=excluded.liquidity_bps, reserve_bps=excluded.reserve_bps,
         operations_bps=excluded.operations_bps, burn_bps=excluded.burn_bps, buybacks_enabled=excluded.buybacks_enabled, liquidity_enabled=excluded.liquidity_enabled`,
      [mint, allocation.buybackBps, allocation.liquidityBps, allocation.reserveBps, allocation.operationsBps, burnBps, buybacksEnabled, liquidityEnabled, `launcher:${wallet}`],
    );
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => {});
    console.error("[prepare]", (e as Error).message);
    return error(500, "Couldn't save the launch. Nothing was sent to the chain; try again.");
  } finally {
    client.release();
  }

  try {
    const conn = new Connection(rpc, "confirmed");
    const { create, buy } = await buildLaunchInstructions(conn, {
      mint: new PublicKey(mint),
      name: meta.name,
      symbol: meta.symbol,
      uri: `${siteUrl}/api/metadata/${mint}`,
      creator: new PublicKey(treasury),
      user: new PublicKey(wallet),
      initialBuyLamports: initialBuy,
    });
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    // Create and first buy don't fit in one transaction (Solana's 1,232-byte limit),
    // so a first buy is a second transaction, signed in the same wallet prompt and
    // sent once the create has confirmed.
    const build = (ixs: typeof create) =>
      new VersionedTransaction(
        new TransactionMessage({
          payerKey: new PublicKey(wallet),
          recentBlockhash: blockhash,
          instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs],
        }).compileToV0Message(),
      );
    // A small start-up balance for the coin's treasury, so it can pay network fees
    // for its first fee claim. Default 0.01 SOL on mainnet, none on devnet.
    const seed = BigInt(process.env.TREASURY_SEED_LAMPORTS ?? (net === "mainnet-beta" ? "10000000" : "0"));
    const seedIx = seed > 0n ? [SystemProgram.transfer({ fromPubkey: new PublicKey(wallet), toPubkey: new PublicKey(treasury), lamports: seed })] : [];
    const tx = build([...create, ...seedIx]);
    const buyTx = buy.length ? build(buy) : null;
    const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
    await pg.query(
      `insert into pulse.launch_intents (mint, wallet, status, last_valid_block_height, metadata, treasury_address, initial_buy_lamports, network)
       values ($1,$2,'AWAITING_SIGNATURE',$3,$4,$5,$6,$7)
       on conflict (mint) do update set status='AWAITING_SIGNATURE', last_valid_block_height=excluded.last_valid_block_height, error=null, updated_at=now()`,
      [mint, wallet, lastValidBlockHeight, JSON.stringify(meta), treasury, initialBuy, net],
    );
    return json({
      transaction: Buffer.from(tx.serialize()).toString("base64"),
      // Can't be simulated until the coin exists; the RPC preflights it when it's sent.
      buyTransaction: buyTx ? Buffer.from(buyTx.serialize()).toString("base64") : null,
      lastValidBlockHeight,
      treasury,
      treasurySeedLamports: seed.toString(),
      network: net,
      simulation: sim.value.err ? { ok: false, error: JSON.stringify(sim.value.err), logs: sim.value.logs?.slice(-6) ?? [] } : { ok: true, unitsConsumed: sim.value.unitsConsumed ?? null },
    });
  } catch (e) {
    console.error("[prepare:tx]", (e as Error).message);
    return error(502, `Couldn't build the launch transaction: ${(e as Error).message}`);
  }
}
