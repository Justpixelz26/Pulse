import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  createPool,
  migrate,
  PgOperationStore,
  recordTransition,
  loadEngineState,
  isPaused,
  insertObservation,
  insertLedgerEntry,
  loadLedger,
  heartbeat,
  insertRiskEvent,
  simulatedTotals,
  applyLiquidityEntry,
  valueLiquidityPosition,
  type Db,
} from "@pulse/database";
import { RpcPool, SolanaGateway, readMarket, claimableCreatorFees, bondingCurvePda, poolLpMint, walletLpBalance, lpPositionValue } from "@pulse/blockchain";
import { Executor, TokenEngine, DEFAULT_POLICY, DEFAULT_RISK, idempotencyKey, type PolicyConfig, type RiskConfig } from "@pulse/market-engine";
import { TreasuryLedger, reconcile } from "@pulse/treasury";
import type { EngineState, MarketObservation, TreasurySnapshot } from "@pulse/shared";
import { loadConfig, redact, type WorkerConfig } from "./config";
import { fetchTx, newSignatures, treasuryBalances } from "./chain";
import { parseTrade, treasuryEntries } from "./indexer";

const VERSION = process.env.GIT_SHA ?? "dev";
const log = (level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) =>
  console.log(
    redact(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }, (_k, v) => (typeof v === "bigint" ? v.toString() : v))),
  );

interface TokenRow {
  mint: string;
  treasury_address: string;
  network: string;
}

interface TokenRuntime {
  engine: TokenEngine;
  executor: Executor;
  signer: Keypair | null;
  lastObservation: MarketObservation | null;
  lastTradeSig?: string;
  lastTreasurySig?: string;
  policy: PolicyConfig;
  risk: RiskConfig;
  configKey: string;
  mode: "LIVE" | "SIMULATION" | "READ_ONLY";
}

function loadSigner(cfg: WorkerConfig, treasury: string): Keypair | null {
  const file = join(cfg.keypairDir, `${treasury}.json`);
  if (!existsSync(file)) return null;
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8")) as number[]));
  if (kp.publicKey.toBase58() !== treasury) throw new Error(`keypair file ${treasury}.json does not match its address`);
  return kp;
}

async function configFor(db: Db, mint: string): Promise<{ policy: PolicyConfig; risk: RiskConfig; mode: string }> {
  const r = await db.query(`select * from pulse.engine_configs where mint = $1`, [mint]);
  const c = r.rows[0];
  if (!c) return { policy: DEFAULT_POLICY, risk: DEFAULT_RISK, mode: "SIMULATION" };
  return {
    mode: c.mode,
    policy: {
      allocation: { buybackBps: c.buyback_bps, liquidityBps: c.liquidity_bps, reserveBps: c.reserve_bps, operationsBps: c.operations_bps },
      minIntervalMs: Number(c.min_interval_ms),
      minOperationLamports: c.min_operation_lamports,
      burnBps: c.burn_bps,
      buybacksEnabled: c.buybacks_enabled,
      liquidityEnabled: c.liquidity_enabled,
      slippageBps: Math.min(DEFAULT_POLICY.slippageBps, c.max_slippage_bps),
      sellEnabled: c.sell_enabled ?? DEFAULT_POLICY.sellEnabled,
      takeProfitBps: c.take_profit_bps ?? DEFAULT_POLICY.takeProfitBps,
      sellSliceBps: c.sell_slice_bps ?? DEFAULT_POLICY.sellSliceBps,
    },
    risk: {
      maxSpendPerOperation: c.max_spend_per_op,
      dailySpendLimit: c.daily_spend_limit,
      minReserve: c.min_reserve,
      maxTreasuryShareBps: c.max_treasury_share_bps,
      maxSlippageBps: c.max_slippage_bps,
      maxPriceImpactBps: c.max_price_impact_bps,
      maxDataAgeMs: Number(c.max_data_age_ms),
      maxInventoryBpsOfLiquidity: c.max_inventory_bps,
      maxConsecutiveFailures: DEFAULT_RISK.maxConsecutiveFailures,
      sellGapBps: c.sell_gap_bps ?? DEFAULT_RISK.sellGapBps,
      rebuyGapBps: c.rebuy_gap_bps ?? DEFAULT_RISK.rebuyGapBps,
    },
  };
}

export async function run(cfg: WorkerConfig) {
  const startedAt = new Date();
  const db = createPool(cfg.databaseUrl, 5, (e) => log("warn", "db idle client error", { error: e.message }));
  const rpc = new RpcPool({ endpoints: cfg.rpcUrls });
  const store = new PgOperationStore(db);
  log("info", "worker starting", { network: cfg.network, mode: cfg.mode, live: cfg.liveTradingAuthorized, version: VERSION });

  const applied = await migrate(db);
  if (applied.length) log("info", "migrations applied", { applied });

  const runtimes = new Map<string, TokenRuntime>();
  let stopping = false;
  let ticking: Promise<void> = Promise.resolve();
  let lastTickOk = 0;
  let rpcOk = false;

  const runtimeFor = async (t: TokenRow): Promise<TokenRuntime> => {
    const existing = runtimes.get(t.mint);
    const c = await configFor(db, t.mint);
    // Global LIVE gate wins over per-token config: a token can never be more live than the worker.
    const mode = cfg.mode === "LIVE" && c.mode === "LIVE" && cfg.liveTradingAuthorized ? "LIVE" : cfg.mode === "READ_ONLY" || c.mode === "READ_ONLY" ? "READ_ONLY" : "SIMULATION";
    const configKey = JSON.stringify({ c, mode }, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    if (existing && existing.configKey === configKey) return existing;
    const signer = loadSigner(cfg, t.treasury_address);
    const gateway = signer
      ? new SolanaGateway(rpc, {
          signer,
          poolFor: async (mint) => runtimes.get(mint)?.lastObservation?.poolAddress ?? null,
          priorityMicroLamports: cfg.priorityMicroLamports,
          priorityMaxMicroLamports: cfg.priorityMaxMicroLamports,
          computeUnitLimit: 400_000,
        })
      : null;
    const executor = new Executor(
      store,
      gateway ?? {
        build: async () => {
          throw new Error("no treasury signer on this host; simulation of signed transactions unavailable");
        },
        simulate: async () => ({ ok: false, error: "no signer", logs: [] }),
        send: async () => {
          throw new Error("no signer");
        },
        confirm: async () => "unknown",
        getStatus: async () => "unknown",
        currentBlockHeight: () => rpc.call((cn) => cn.getBlockHeight()),
      },
      { mode: mode as "LIVE" | "SIMULATION" | "READ_ONLY", risk: c.risk, liveTradingAuthorized: cfg.liveTradingAuthorized },
    );
    const initial = ((await loadEngineState(db, t.mint)) ?? "INITIALIZING") as EngineState;
    // A restart never resumes straight into ACTIVE: re-observe first.
    const start: EngineState = initial === "PAUSED" || initial === "ERROR" ? initial : "INITIALIZING";
    // Transitions are written one after another per token: two in the same tick
    // (e.g. INITIALIZING -> MONITORING -> SIMULATION) must land in order, or the
    // stored current state can end up on the earlier one.
    let writes: Promise<void> = Promise.resolve();
    const engine = new TokenEngine(t.mint, executor, c.policy, c.risk, mode as "LIVE", start, (tr) => {
      log("info", "engine transition", { ...tr });
      writes = writes.then(() => recordTransition(db, tr)).catch((e) => log("error", "failed to record transition", { error: String(e) }));
    });
    const rt: TokenRuntime = { engine, executor, signer, lastObservation: existing?.lastObservation ?? null, lastTradeSig: existing?.lastTradeSig, lastTreasurySig: existing?.lastTreasurySig, policy: c.policy, risk: c.risk, configKey, mode: mode as TokenRuntime["mode"] };
    runtimes.set(t.mint, rt);
    const rec = await executor.recover().catch((e) => ({ error: String(e) }));
    log("info", "runtime ready", { mint: t.mint, mode, signer: Boolean(signer), recovery: rec });
    return rt;
  };

  const indexToken = async (t: TokenRow, rt: TokenRuntime, obs: MarketObservation) => {
    // Trades: signatures touching the curve / pool.
    const venueAddr = obs.poolAddress ?? bondingCurvePda(new PublicKey(t.mint)).toBase58();
    const sigs = await rpc.call((c) => newSignatures(c, venueAddr, rt.lastTradeSig, 100));
    for (const sig of sigs) {
      const tx = await rpc.call((c) => fetchTx(c, sig));
      if (!tx) continue;
      const trade = parseTrade(tx, t.mint, t.treasury_address);
      if (trade) {
        await db.query(
          `insert into pulse.trades (signature, ix_index, mint, side, trader, is_treasury, quote_amount, base_amount, slot, block_time)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,to_timestamp($10)) on conflict do nothing`,
          [trade.signature, trade.ixIndex, trade.mint, trade.side, trade.trader, trade.isTreasury, trade.quoteAmount, trade.baseAmount, trade.slot, trade.blockTime],
        );
      }
      rt.lastTradeSig = sig;
    }
    if (sigs.length) await rebuildCandles(db, t.mint);

    // Treasury ledger: every tx touching the treasury wallet.
    const tsigs = await rpc.call((c) => newSignatures(c, t.treasury_address, rt.lastTreasurySig, 100));
    for (const sig of tsigs) {
      const tx = await rpc.call((c) => fetchTx(c, sig));
      if (!tx) continue;
      const op = await db.query(`select kind from pulse.operations where signature = $1`, [sig]);
      const kind = op.rows[0]?.kind;
      // For liquidity ops, the LP tokens the treasury receives (or returns) are part of the books.
      let lpMint: string | undefined;
      let pool: string | undefined;
      if (kind === "LP_DEPOSIT" || kind === "LP_WITHDRAW") {
        pool = rt.lastObservation?.poolAddress ?? (await db.query(`select pool_address from pulse.market_observations where mint=$1 and pool_address is not null order by id desc limit 1`, [t.mint])).rows[0]?.pool_address;
        lpMint = rt.lastObservation?.lpMint ?? (pool ? await rpc.call((c) => poolLpMint(c, new PublicKey(pool!))) : undefined);
      }
      for (const e of treasuryEntries(tx, t.mint, t.treasury_address, kind, lpMint)) {
        const inserted = await insertLedgerEntry(db, e);
        if (inserted && pool) await applyLiquidityEntry(db, e, pool);
      }
      if (op.rows[0]?.kind === "FEE_CLAIM") {
        await db.query(`insert into pulse.fee_claims (signature, mint, claimed_lamports, slot, block_time) select signature, mint, sol_delta, slot, block_time from pulse.ledger_entries where signature=$1 and kind='FEE_COLLECTED' on conflict do nothing`, [sig]);
      }
      rt.lastTreasurySig = sig;
    }
  };

  const tickToken = async (t: TokenRow) => {
    const rt = await runtimeFor(t);
    let obs: MarketObservation | null = null;
    try {
      obs = await rpc.call((c) => readMarket(c, t.mint));
      await insertObservation(db, obs);
      rpcOk = true;
    } catch (e) {
      rpcOk = false;
      log("warn", "market read failed", { mint: t.mint, error: String(e) });
    }
    const previousVenue = rt.lastObservation?.venue;
    if (obs) rt.lastObservation = obs;

    let treasury: TreasurySnapshot | null = null;
    let real: { lamports: bigint; tokens: bigint } | null = null;
    let reconciled = false;
    try {
      // Indexing problems (one unreadable tx, a rate limit) must not blind the engine to its own treasury.
      if (obs) await indexToken(t, rt, obs).catch((e) => log("warn", "indexing failed", { mint: t.mint, error: String(e) }));
      const [bal, claimable] = await Promise.all([
        rpc.call((c) => treasuryBalances(c, t.treasury_address, t.mint)),
        rpc.call((c) => claimableCreatorFees(c, new PublicKey(t.treasury_address), new PublicKey(t.mint))),
      ]);
      const ledger = new TreasuryLedger();
      for (const e of await loadLedger(db, t.mint)) ledger.record(e);
      const totals = ledger.totals();
      const rec = reconcile(totals, bal);
      reconciled = rec.ok;
      await db.query(
        `insert into pulse.treasury_balances (mint, lamports, token_amount, claimable_fees, ledger_lamports, ledger_tokens, reconciled) values ($1,$2,$3,$4,$5,$6,$7)`,
        [t.mint, bal.lamports, bal.tokens, claimable, totals.sol, totals.tokens, rec.ok],
      );
      if (!rec.ok) await insertRiskEvent(db, t.mint, "RECONCILIATION_DRIFT", "critical", rec.message);
      real = bal;

      // Liquidity position: value it from the live pool and check LP tokens against the books.
      if (obs?.venue === "PUMPSWAP" && obs.lpMint && obs.lpSupply !== undefined && obs.poolAddress) {
        const onchainLp = await rpc.call((c) => walletLpBalance(c, new PublicKey(t.treasury_address), new PublicKey(obs!.lpMint!)));
        const known = await db.query(`select 1 from pulse.liquidity_positions where mint=$1`, [t.mint]);
        if (onchainLp > 0n || known.rowCount) {
          const v = lpPositionValue(onchainLp, obs.lpSupply, obs.quoteLiquidity, obs.baseLiquidity);
          const lpOk = await valueLiquidityPosition(db, t.mint, obs.poolAddress, { onchainLp, lpSupply: obs.lpSupply, ...v });
          if (!lpOk) await insertRiskEvent(db, t.mint, "LP_RECONCILIATION_DRIFT", "warning", `on-chain LP tokens ${onchainLp} differ from the books`);
        }
      }
      treasury = { availableLamports: bal.lamports, reservedLamports: 0n, claimableCreatorFees: claimable, tokenInventory: bal.tokens };

      // Fee collection: not a spend; still idempotent per 10-minute window and blocked on drift.
      if (reconciled && claimable >= cfg.minFeeClaimLamports && rt.signer && obs) {
        const res = await rt.executor.execute(
          { idempotencyKey: idempotencyKey([t.mint, "FEE_CLAIM", Math.floor(Date.now() / 600_000)]), mint: t.mint, kind: "FEE_CLAIM", quoteAmount: claimable, baseAmount: 0n, maxSlippageBps: 0, reason: "collect accumulated creator fees", createdAt: Date.now() },
          { now: Date.now(), paused: await isPaused(db, t.mint), observation: obs, treasury, spentLast24h: 0n },
        );
        log("info", "fee claim", { mint: t.mint, status: res.status, message: res.message });
      }
    } catch (e) {
      log("warn", "treasury read failed", { mint: t.mint, error: String(e) });
    }

    const live = rt.mode === "LIVE";
    const totals = (
      await db.query(
        `select coalesce(sum(sol_delta) filter (where kind='FEE_COLLECTED'),0)::bigint as collected,
                coalesce(-sum(sol_delta) filter (where kind='BUYBACK'),0)::bigint as bb,
                coalesce(sum(token_delta) filter (where kind='BUYBACK'),0)::bigint as bought,
                coalesce(sum(sol_delta) filter (where kind='INVENTORY_SELL'),0)::bigint as sold,
                coalesce(-sum(sol_delta) filter (where kind='LP_DEPOSIT'),0)::bigint as lp
         from pulse.ledger_entries where mint=$1`,
        [t.mint],
      )
    ).rows[0];
    const big = (v: unknown) => BigInt(String(v ?? 0));
    // Outside LIVE nothing simulated lands on chain, so the engine plans against
    // a shadow treasury: real holdings plus what its simulated ops would have
    // moved. Claimable fees count as collected there, because the claim is only
    // simulated too. LIVE uses the real treasury and the real ledger only.
    const sim = live ? null : await simulatedTotals(db, t.mint);
    let planTreasury = treasury;
    if (treasury && sim) {
      const tokens = treasury.tokenInventory + sim.tokensBought - sim.tokensSold - sim.lpTokens - sim.tokensBurned;
      planTreasury = {
        ...treasury,
        availableLamports: treasury.availableLamports + treasury.claimableCreatorFees + sim.sellProceeds - sim.buybackSpent - sim.lpSol,
        tokenInventory: tokens > 0n ? tokens : 0n,
      };
    }
    // Average-cost basis of the inventory (real + simulated buys).
    const boughtSol = big(totals.bb) + (sim?.buybackSpent ?? 0n);
    const boughtTokens = big(totals.bought) + (sim?.tokensBought ?? 0n);
    const inventoryCostLamports = planTreasury && boughtTokens > 0n ? (boughtSol * planTreasury.tokenInventory) / boughtTokens : 0n;
    // Sale proceeds go back to the buyback budget.
    const netBuyback = big(totals.bb) + (sim?.buybackSpent ?? 0n) - big(totals.sold) - (sim?.sellProceeds ?? 0n);
    const statuses = live ? ["SUBMITTED", "CONFIRMED", "UNCERTAIN"] : ["SIMULATED", "SUBMITTED", "CONFIRMED", "UNCERTAIN"];
    const lastAt = async (kinds: string[]) => {
      const r = await db.query(
        `select extract(epoch from max(created_at))*1000 as at from pulse.operations where mint=$1 and kind = any($2::text[]) and status = any($3::text[])`,
        [t.mint, kinds, statuses],
      );
      return r.rows[0]?.at ? Number(r.rows[0].at) : undefined;
    };
    // The last buyback and last sale, as amounts (their price gates the next round trip).
    const lastTrade = async (kind: "BUYBACK" | "INVENTORY_SELL") => {
      const r = await db.query(
        `select coalesce(confirmed_quote, quote_amount) as q, coalesce(confirmed_base, base_amount) as b from pulse.operations
          where mint=$1 and kind=$2 and status = any($3::text[]) order by created_at desc limit 1`,
        [t.mint, kind, statuses],
      );
      return r.rows[0] ? { quote: big(r.rows[0].q), base: big(r.rows[0].b) } : undefined;
    };
    const paused = (await isPaused(db, t.mint)) || (treasury !== null && !reconciled);
    const result = await rt.engine.tick({
      now: Date.now(),
      observation: obs,
      treasury: planTreasury,
      paused,
      spentLast24h: await store.spentLast24h(t.mint, !live),
      lastOperationAt: await lastAt(["BUYBACK", "LP_DEPOSIT", "INVENTORY_SELL"]),
      lastBuy: await lastTrade("BUYBACK"),
      lastSell: await lastTrade("INVENTORY_SELL"),
      inventoryCostLamports,
      realHoldings: live ? undefined : real ?? undefined,
      bucketSpent: { buyback: netBuyback > 0n ? netBuyback : 0n, liquidity: big(totals.lp) + (sim?.lpSol ?? 0n) },
      totalCollected: big(totals.collected) + (!live && treasury ? treasury.claimableCreatorFees : 0n),
      previousVenue,
    });
    if (result.executed?.decision && !result.executed.decision.approved) {
      for (const code of result.executed.decision.violations) await insertRiskEvent(db, t.mint, code, "warning", result.executed.message, result.executed.record?.idempotencyKey);
    }
    log("info", "tick", { mint: t.mint, state: result.state, note: result.note, op: result.executed?.status });
  };

  const tick = async () => {
    const tokens = (await db.query<TokenRow>(`select mint, treasury_address, network from pulse.tokens where status in ('LAUNCHED','REGISTERED') and network = $1`, [cfg.network])).rows;
    for (const t of tokens) {
      if (stopping) return;
      try {
        await tickToken(t);
      } catch (e) {
        log("error", "token tick crashed", { mint: t.mint, error: String(e) });
        await insertRiskEvent(db, t.mint, "TICK_CRASH", "critical", String(e)).catch(() => {});
      }
    }
    await heartbeat(db, cfg.workerName, startedAt, VERSION, { tokens: tokens.length, mode: cfg.mode, rpcOk });
    lastTickOk = Date.now();
  };

  const loop = async () => {
    let backoff = cfg.tickMs;
    while (!stopping) {
      ticking = tick()
        .then(() => {
          backoff = cfg.tickMs;
        })
        .catch((e) => {
          backoff = Math.min(backoff * 2, 5 * 60_000);
          log("error", "tick failed", { error: String(e), retryInMs: backoff });
        });
      await ticking;
      await new Promise((r) => setTimeout(r, backoff));
    }
  };

  const health = createServer(async (req, res) => {
    if (req.url !== "/health") return void res.writeHead(404).end();
    const dbOk = await db.query("select 1").then(() => true, () => false);
    const starting = lastTickOk === 0 && Date.now() - startedAt.getTime() < 3 * 60_000;
    const fresh = starting || Date.now() - lastTickOk < cfg.tickMs * 4 + 60_000;
    const ok = dbOk && fresh;
    res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok, starting, dbOk, rpcOk, lastTickOk: lastTickOk ? new Date(lastTickOk).toISOString() : null, mode: cfg.mode, network: cfg.network, version: VERSION }));
  });
  // A busy port must not take the engine down: log it and keep running without the health endpoint.
  health.on("error", (e) => log("warn", "health endpoint unavailable", { port: cfg.healthPort, error: (e as Error).message }));
  health.listen(cfg.healthPort, process.env.HEALTH_HOST ?? "127.0.0.1");

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log("info", "shutting down", { signal });
    await ticking; // never abandon a tick mid-transaction
    health.close();
    await db.end();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (e) => log("error", "unhandled rejection", { error: String(e) }));

  await loop();
}

async function rebuildCandles(db: Db, mint: string) {
  // Recompute only buckets touched in the last day from the trades table (idempotent).
  await db.query(
    `with tf(name, secs) as (values ('1m',60),('5m',300),('15m',900),('1h',3600),('4h',14400),('1d',86400)),
     t as (select tr.*, (tr.quote_amount::numeric * 1000000000000000 / tr.base_amount) as p from pulse.trades tr
           where tr.mint = $1 and tr.block_time > now() - interval '2 days'),
     agg as (
       select tf.name as timeframe, to_timestamp(floor(extract(epoch from t.block_time)/tf.secs)*tf.secs) as bucket,
         (array_agg(p order by block_time, slot))[1] as o, max(p) as h, min(p) as l,
         (array_agg(p order by block_time desc, slot desc))[1] as c, coalesce(sum(quote_amount) filter (where not is_treasury),0)::bigint as v, count(*)::int as n
       from t cross join tf group by 1,2)
     insert into pulse.market_candles (mint, timeframe, bucket, open_e9, high_e9, low_e9, close_e9, volume_lamports, trades)
     select $1, timeframe, bucket, floor(o), floor(h), floor(l), floor(c), v, n from agg
     on conflict (mint, timeframe, bucket) do update set open_e9=excluded.open_e9, high_e9=excluded.high_e9, low_e9=excluded.low_e9,
       close_e9=excluded.close_e9, volume_lamports=excluded.volume_lamports, trades=excluded.trades`,
    [mint],
  );
}

// Always start when this bundle is the entry point. (Checking argv[1] fails under pm2, whose wrapper is argv[1].)
if (!process.env.PULSE_NO_AUTORUN) {
  run(loadConfig()).catch((e) => {
    log("error", "fatal", { error: String(e) });
    process.exit(1);
  });
}
