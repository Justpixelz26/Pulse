import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import {
  createPool, migrate, PgOperationStore, insertLedgerEntry, loadLedger, recordTransition, loadEngineState,
  isPaused, setPaused, platformStats, listTokens, treasurySummary, heartbeat, simulatedTotals, applyLiquidityEntry, valueLiquidityPosition, getToken, platformActivity, treasuryHistory, type Db,
} from "@pulse/database";
import { Executor, DEFAULT_RISK, type TransactionGateway } from "@pulse/market-engine";
import { TreasuryLedger } from "@pulse/treasury";

const ADMIN = process.env.TEST_ADMIN_URL ?? "postgres://pulse_test:pulse@localhost:5432/postgres";
const DBNAME = `pulse_t_${Date.now()}`;
let db: Db;
const MINT = "PuLse1111111111111111111111111111111111111";
const TREASURY = "Trea5ury11111111111111111111111111111111111";

beforeAll(async () => {
  const admin = new pg.Client({ connectionString: ADMIN });
  await admin.connect();
  await admin.query(`create database ${DBNAME}`);
  await admin.end();
  db = createPool(ADMIN.replace(/\/postgres$/, `/${DBNAME}`));
  await db.query(`do $$ begin create role anon; exception when duplicate_object then null; end $$;`);
  await db.query(`do $$ begin create role authenticated; exception when duplicate_object then null; end $$;`);
  await db.query(`create extension if not exists pgcrypto`);
});
afterAll(async () => {
  await db?.end();
  const admin = new pg.Client({ connectionString: ADMIN });
  await admin.connect();
  await admin.query(`drop database if exists ${DBNAME} with (force)`);
  await admin.end();
});

describe("migrations", () => {
  it("apply once and are idempotent", async () => {
    expect(await migrate(db)).toEqual(["0001_init.sql", "0002_launch.sql", "0003_inventory.sql", "0004_price_gap.sql", "0005_rebuy_gap_5pct.sql", "0006_lp_value.sql"]);
    expect(await migrate(db)).toEqual([]);
  });
  it("enforce constraints", async () => {
    await db.query(`insert into pulse.tokens (mint, network, name, symbol, treasury_address, status, is_native) values ($1,'devnet','Pulse','PULSE',$2,'REGISTERED',true)`, [MINT, TREASURY]);
    await expect(db.query(`insert into pulse.tokens (mint, network, name, symbol, treasury_address) values ('bad!','devnet','x','X',$1)`, [TREASURY])).rejects.toThrow();
    await expect(db.query(`insert into pulse.engine_configs (mint, buyback_bps) values ($1, 9000)`, [MINT])).rejects.toThrow(/check/);
    await db.query(`insert into pulse.engine_configs (mint) values ($1)`, [MINT]);
  });
});

describe("operation store (Postgres)", () => {
  it("insert is idempotent under concurrency", async () => {
    const store = new PgOperationStore(db);
    const rec = { idempotencyKey: "op-1", mint: MINT, kind: "BUYBACK" as const, status: "PLANNED" as const, quoteAmount: 100n, baseAmount: 5n, maxSlippageBps: 100, reason: "t", createdAt: Date.now(), updatedAt: Date.now() };
    const results = await Promise.all(Array.from({ length: 10 }, () => store.insertIfAbsent(rec)));
    expect(results.filter(Boolean)).toHaveLength(1);
    await store.update("op-1", { status: "UNCERTAIN", signature: "5".repeat(88) });
    expect((await store.inFlight(MINT)).map((r) => r.idempotencyKey)).toEqual(["op-1"]);
    expect(await store.spentLast24h(MINT)).toBe(100n);
  });
  it("restart recovery resolves uncertain ops from chain without resending", async () => {
    const store = new PgOperationStore(db);
    let sent = 0;
    const gw: TransactionGateway = {
      build: async () => ({ serialized: new Uint8Array(), lastValidBlockHeight: 1 }),
      simulate: async () => ({ ok: true, logs: [] }),
      send: async () => { sent++; return "x"; },
      confirm: async () => "confirmed",
      getStatus: async () => "confirmed",
      currentBlockHeight: async () => 10,
    };
    // simulate a fresh process after a VPS restart
    const ex = new Executor(store, gw, { mode: "LIVE", risk: DEFAULT_RISK, liveTradingAuthorized: true });
    expect(await ex.recover()).toEqual({ resolved: 1, stillUncertain: 0 });
    expect((await store.get("op-1"))!.status).toBe("CONFIRMED");
    expect(sent).toBe(0);
  });
});

describe("inventory and the simulated treasury (migrations 0003–0004)", () => {
  it("stores inventory sales and how each simulated op was verified", async () => {
    const store = new PgOperationStore(db);
    const now = Date.now();
    const mk = (key: string, kind: "BUYBACK" | "INVENTORY_SELL" | "LP_DEPOSIT", q: bigint, b: bigint) =>
      ({ idempotencyKey: key, mint: MINT, kind, status: "PLANNED" as const, quoteAmount: q, baseAmount: b, maxSlippageBps: 200, reason: "t", createdAt: now, updatedAt: now });
    await store.insertIfAbsent(mk("sim-bb", "BUYBACK", 30_000_000n, 9_000n));
    await store.update("sim-bb", { status: "SIMULATED", simMethod: "chain" });
    await store.insertIfAbsent(mk("sim-sell", "INVENTORY_SELL", 12_000_000n, 2_000n));
    await store.update("sim-sell", { status: "SIMULATED", simMethod: "model" });
    await store.insertIfAbsent(mk("sim-lp", "LP_DEPOSIT", 5_000_000n, 1_000n));
    await store.update("sim-lp", { status: "SIMULATED", simMethod: "model" });
    expect((await store.get("sim-sell"))!.simMethod).toBe("model");
    const t = await simulatedTotals(db, MINT);
    expect(t).toMatchObject({ buybackSpent: 30_000_000n, tokensBought: 9_000n, sellProceeds: 12_000_000n, tokensSold: 2_000n, lpSol: 5_000_000n, lpTokens: 1_000n, tokensBurned: 0n });
    // Simulated spends count toward the daily limit only when asked (simulation), never in LIVE.
    const liveSpent = await store.spentLast24h(MINT);
    expect(await store.spentLast24h(MINT, true)).toBe(liveSpent + 35_000_000n);
  });
  it("keeps the liquidity position in step with LP deposits and withdrawals", async () => {
    const base = { mint: MINT, leg: 0, slot: 9, blockTime: 1_800_000_000 };
    await applyLiquidityEntry(db, { ...base, signature: "lp1", kind: "LP_DEPOSIT", solDelta: -4_447_262n, tokenDelta: -1_911_495_994_225n, lpDelta: 51_234_567n }, "PoolAddr");
    let p = (await db.query(`select * from pulse.liquidity_positions where mint=$1`, [MINT])).rows[0];
    expect(p).toMatchObject({ pool_address: "PoolAddr" });
    expect(BigInt(p.lp_tokens)).toBe(51_234_567n);
    expect(BigInt(p.quote_deposited)).toBe(4_447_262n);
    await applyLiquidityEntry(db, { ...base, signature: "lp2", kind: "LP_WITHDRAW", solDelta: 2_000_000n, tokenDelta: 900_000_000_000n, lpDelta: -25_000_000n }, "PoolAddr");
    p = (await db.query(`select * from pulse.liquidity_positions where mint=$1`, [MINT])).rows[0];
    expect(BigInt(p.lp_tokens)).toBe(26_234_567n);
    expect(BigInt(p.quote_deposited)).toBe(2_447_262n);
    // Non-liquidity entries are ignored.
    await applyLiquidityEntry(db, { ...base, signature: "x", kind: "BUYBACK", solDelta: -1n, tokenDelta: 1n, lpDelta: 0n }, "PoolAddr");
    expect(BigInt((await db.query(`select lp_tokens from pulse.liquidity_positions where mint=$1`, [MINT])).rows[0].lp_tokens)).toBe(26_234_567n);
    // Valuation: matches the books -> reconciled; a different chain balance -> not.
    expect(await valueLiquidityPosition(db, MINT, "PoolAddr", { onchainLp: 26_234_567n, lpSupply: 100_000_000n, valueQuote: 5n, valueBase: 7n })).toBe(true);
    p = (await db.query(`select * from pulse.liquidity_positions where mint=$1`, [MINT])).rows[0];
    expect(BigInt(p.value_quote)).toBe(5n);
    expect(BigInt(p.lp_supply)).toBe(100_000_000n);
    expect(p.valued_at).toBeInstanceOf(Date);
    expect(await valueLiquidityPosition(db, MINT, "PoolAddr", { onchainLp: 1n, lpSupply: 100_000_000n, valueQuote: 0n, valueBase: 0n })).toBe(false);
    await db.query(`delete from pulse.liquidity_positions where mint=$1`, [MINT]);
    // LP tokens on chain that the books don't know about are flagged.
    expect(await valueLiquidityPosition(db, MINT, "PoolAddr", { onchainLp: 9n, lpSupply: 10n, valueQuote: 1n, valueBase: 1n })).toBe(false);
    await db.query(`delete from pulse.liquidity_positions where mint=$1`, [MINT]);
  });
  it("accepts INVENTORY_SELL ledger entries and the new config columns with their limits", async () => {
    await insertLedgerEntry(db, { mint: MINT, signature: "sell-sig", kind: "INVENTORY_SELL", leg: 0, slot: 5, blockTime: 1_800_000_000, solDelta: 12_000_000n, tokenDelta: -2_000n, lpDelta: 0n });
    expect((await loadLedger(db, MINT)).some((e) => e.kind === "INVENTORY_SELL")).toBe(true);
    await db.query(`delete from pulse.ledger_entries where signature = 'sell-sig'`); // leave the ledger as the next tests expect
    const c = (await db.query(`select * from pulse.engine_configs where mint=$1`, [MINT])).rows[0];
    expect(c).toMatchObject({ sell_enabled: true, take_profit_bps: 5000, sell_slice_bps: 1000, sell_gap_bps: 5000, rebuy_gap_bps: 500 });
    // 0004 is non-destructive: the old cooldown column stays but nothing reads it any more.
    await expect(db.query(`update pulse.engine_configs set rebuy_gap_bps = 9500 where mint=$1`, [MINT])).rejects.toThrow(/check/);
    await expect(db.query(`update pulse.engine_configs set sell_slice_bps = 9000 where mint=$1`, [MINT])).rejects.toThrow(/check/);
  });
});

describe("ledger + reconciliation", () => {
  it("replaying the same signature never double counts", async () => {
    const e = { mint: MINT, signature: "sigA", kind: "FEE_COLLECTED" as const, leg: 0, slot: 5, blockTime: 1_800_000_000, solDelta: 2_000_000_000n, tokenDelta: 0n, lpDelta: 0n };
    expect(await insertLedgerEntry(db, e)).toBe(true);
    expect(await insertLedgerEntry(db, e)).toBe(false);
    await insertLedgerEntry(db, { ...e, signature: "sigB", kind: "BUYBACK", solDelta: -500_000_000n, tokenDelta: 1_000n, slot: 6 });
    const l = new TreasuryLedger();
    for (const x of await loadLedger(db, MINT)) l.record(x);
    expect(l.totals().sol).toBe(1_500_000_000n);
    const t = await treasurySummary(db, MINT);
    expect(t.feesCollected).toBe("2000000000");
    expect(t.buybackSpent).toBe("500000000");
    expect(t.balance).toBeNull(); // nothing observed on chain yet -> UI must not invent a balance
  });
});

describe("engine state, pause and audit", () => {
  it("records transitions", async () => {
    await recordTransition(db, { mint: MINT, from: "INITIALIZING", to: "MONITORING", reason: "boot", at: Date.now() });
    expect(await loadEngineState(db, MINT)).toBe("MONITORING");
    const ev = await db.query(`select count(*)::int as n from pulse.engine_events`);
    expect(ev.rows[0].n).toBe(1);
  });
  it("global pause applies to every mint and is audited", async () => {
    expect(await isPaused(db, MINT)).toBe(false);
    await setPaused(db, "global", true, "admin", "test", "127.0.0.1");
    expect(await isPaused(db, MINT)).toBe(true);
    await setPaused(db, "global", false, "admin", "done");
    const a = await db.query(`select action from pulse.admin_audit_log order by id`);
    expect(a.rows.map((r) => r.action)).toEqual(["PAUSE", "RESUME"]);
  });
});

describe("read models", () => {
  it("report honest empty states", async () => {
    const st = await platformStats(db);
    expect(st.tokens).toBe(1);
    expect(st.treasuryLamports).toBeNull();
    expect(st.uptime24hBps).toBeNull();
    await heartbeat(db, "worker-1", new Date(), "test", { ok: true });
    expect((await platformStats(db)).uptime24hBps).toBeGreaterThan(0);
    const tokens = await listTokens(db);
    expect(tokens[0]!.priceE9).toBeNull();
    expect(tokens[0]!.engineState).toBe("MONITORING");
  });
});

describe("platform activity and treasury history", () => {
  it("lists recent ledger events across coins and never invents history", async () => {
    const ev = await platformActivity(db, "devnet", 5);
    expect(ev.map((e) => e.kind)).toEqual(["BUYBACK", "FEE_COLLECTED"]);
    expect(ev[0]!.symbol).toBeTruthy();
    expect(ev[0]!.solDelta).toBe("-500000000");
    expect(await platformActivity(db, "mainnet-beta")).toEqual([]);
    expect(await treasuryHistory(db, "devnet", 7)).toEqual([]); // no balance observed yet
    await db.query(`insert into pulse.treasury_balances (mint, observed_at, lamports, token_amount, claimable_fees, ledger_lamports, ledger_tokens, reconciled)
                    values ($1, now() - interval '2 days', 1000, 0, 0, 0, 0, true), ($1, now(), 3000, 0, 0, 0, 0, true)`, [MINT]);
    const h = await treasuryHistory(db, "devnet", 7);
    expect(h).toHaveLength(3);
    expect(h.map((x) => x.lamports)).toEqual(["1000", "1000", "3000"]);
    expect(await treasuryHistory(db, "mainnet-beta", 7)).toEqual([]);
  });
});

describe("network separation", () => {
  it("lists, counts and opens only the requested network's coins", async () => {
    const all = await listTokens(db);
    expect(all.length).toBeGreaterThan(0);
    expect((await listTokens(db, "devnet")).length).toBe(all.length);
    expect(await listTokens(db, "mainnet-beta")).toEqual([]);
    expect((await platformStats(db, "mainnet-beta")).tokens).toBe(0);
    expect(await getToken(db, MINT, "mainnet-beta")).toBeNull();
    expect(await getToken(db, MINT, "devnet")).not.toBeNull();
  });
});

describe("database outage", () => {
  it("surfaces a connection error instead of hanging", async () => {
    const dead = createPool("postgres://x:y@localhost:1/none", 1);
    await expect(isPaused(dead, MINT)).rejects.toThrow();
    await dead.end();
  });
});
