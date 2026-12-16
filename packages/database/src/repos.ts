import type { OperationRecord, OperationStore, StateTransition } from "@pulse/market-engine";
import type { LedgerEntry } from "@pulse/treasury";
import type { EngineState, MarketObservation } from "@pulse/shared";
import type { Db } from "./client";

/* ------------------------------------------------------------ operations */

const opFromRow = (r: Record<string, unknown>): OperationRecord => ({
  idempotencyKey: r.idempotency_key as string,
  mint: r.mint as string,
  kind: r.kind as OperationRecord["kind"],
  status: r.status as OperationRecord["status"],
  quoteAmount: r.quote_amount as bigint,
  baseAmount: r.base_amount as bigint,
  maxSlippageBps: r.max_slippage_bps as number,
  reason: r.reason as string,
  signature: (r.signature as string) ?? undefined,
  lastValidBlockHeight: r.last_valid_block_height != null ? Number(r.last_valid_block_height) : undefined,
  error: (r.error as string) ?? undefined,
  simulationLogs: (r.simulation_logs as string[]) ?? undefined,
  confirmedQuote: (r.confirmed_quote as bigint) ?? undefined,
  confirmedBase: (r.confirmed_base as bigint) ?? undefined,
  simMethod: (r.sim_method as OperationRecord["simMethod"]) ?? undefined,
  createdAt: new Date(r.created_at as string).getTime(),
  updatedAt: new Date(r.updated_at as string).getTime(),
});

const COLS: Record<string, string> = {
  status: "status",
  signature: "signature",
  lastValidBlockHeight: "last_valid_block_height",
  error: "error",
  simulationLogs: "simulation_logs",
  confirmedQuote: "confirmed_quote",
  confirmedBase: "confirmed_base",
  simMethod: "sim_method",
};

export class PgOperationStore implements OperationStore {
  constructor(private readonly db: Db) {}

  async get(key: string) {
    const r = await this.db.query(`select * from pulse.operations where idempotency_key = $1`, [key]);
    return r.rows[0] ? opFromRow(r.rows[0]) : null;
  }

  async insertIfAbsent(o: OperationRecord) {
    const r = await this.db.query(
      `insert into pulse.operations (idempotency_key, mint, kind, status, quote_amount, base_amount, max_slippage_bps, reason, error, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9, to_timestamp($10/1000.0))
       on conflict (idempotency_key) do nothing`,
      [o.idempotencyKey, o.mint, o.kind, o.status, o.quoteAmount, o.baseAmount, o.maxSlippageBps, o.reason, o.error ?? null, o.createdAt],
    );
    return r.rowCount === 1;
  }

  async update(key: string, patch: Partial<OperationRecord>) {
    const sets: string[] = [];
    const vals: unknown[] = [];
    for (const [k, col] of Object.entries(COLS)) {
      if (k in patch) {
        vals.push((patch as Record<string, unknown>)[k] ?? null);
        sets.push(`${col} = $${vals.length}`);
      }
    }
    vals.push(key);
    await this.db.query(
      `update pulse.operations set ${[...sets, "updated_at = now()"].join(", ")} where idempotency_key = $${vals.length}`,
      vals,
    );
  }

  async inFlight(mint: string) {
    const r = await this.db.query(`select * from pulse.operations where mint = $1 and status in ('SUBMITTED','UNCERTAIN')`, [mint]);
    return r.rows.map(opFromRow);
  }

  async allInFlight() {
    const r = await this.db.query(`select * from pulse.operations where status in ('SUBMITTED','UNCERTAIN')`);
    return r.rows.map(opFromRow);
  }

  /**
   * Lamports committed by spend ops in the last 24h (confirmed + in-flight +
   * uncertain). With `includeSimulated`, simulated ops count too, so a
   * simulation honours the same daily limit LIVE would.
   */
  async spentLast24h(mint: string, includeSimulated = false): Promise<bigint> {
    const statuses = includeSimulated ? ["SUBMITTED", "UNCERTAIN", "CONFIRMED", "SIMULATED"] : ["SUBMITTED", "UNCERTAIN", "CONFIRMED"];
    const r = await this.db.query(
      `select coalesce(sum(coalesce(confirmed_quote, quote_amount)),0)::bigint as s from pulse.operations
       where mint = $1 and kind in ('BUYBACK','LP_DEPOSIT') and status = any($2::text[])
       and created_at > now() - interval '24 hours'`,
      [mint, statuses],
    );
    return r.rows[0].s as bigint;
  }
}

export interface SimulatedTotals {
  buybackSpent: bigint;
  tokensBought: bigint;
  sellProceeds: bigint;
  tokensSold: bigint;
  lpSol: bigint;
  lpTokens: bigint;
  tokensBurned: bigint;
}

/**
 * What simulated operations would have moved, per mint. Outside LIVE this is
 * the shadow treasury: the tokens, SOL and LP the engine would hold if its
 * simulated buybacks, sales, deposits and burns had been real.
 */
export async function simulatedTotals(db: Db, mint: string): Promise<SimulatedTotals> {
  const r = await db.query(
    `select kind, coalesce(sum(quote_amount),0)::bigint as q, coalesce(sum(base_amount),0)::bigint as b
       from pulse.operations where mint = $1 and status = 'SIMULATED' group by kind`,
    [mint],
  );
  const by = (k: string) => r.rows.find((x) => x.kind === k) ?? { q: 0n, b: 0n };
  const big = (v: unknown) => BigInt(String(v));
  return {
    buybackSpent: big(by("BUYBACK").q),
    tokensBought: big(by("BUYBACK").b),
    sellProceeds: big(by("INVENTORY_SELL").q),
    tokensSold: big(by("INVENTORY_SELL").b),
    lpSol: big(by("LP_DEPOSIT").q),
    lpTokens: big(by("LP_DEPOSIT").b),
    tokensBurned: big(by("BURN").b),
  };
}

/* ---------------------------------------------------------------- ledger */

export async function insertLedgerEntry(db: Db, e: LedgerEntry): Promise<boolean> {
  const r = await db.query(
    `insert into pulse.ledger_entries (signature, kind, leg, mint, slot, block_time, sol_delta, token_delta, lp_delta, memo)
     values ($1,$2,$3,$4,$5,to_timestamp($6),$7,$8,$9,$10) on conflict do nothing`,
    [e.signature, e.kind, e.leg, e.mint, e.slot, e.blockTime, e.solDelta, e.tokenDelta, e.lpDelta, e.memo ?? null],
  );
  return r.rowCount === 1;
}

/**
 * Keep the token's liquidity position in step with a newly recorded LP ledger
 * entry: LP tokens received (or returned) and what went in (or came out).
 */
export async function applyLiquidityEntry(db: Db, e: LedgerEntry, poolAddress: string): Promise<void> {
  if (e.kind !== "LP_DEPOSIT" && e.kind !== "LP_WITHDRAW") return;
  await db.query(
    `insert into pulse.liquidity_positions (mint, pool_address, lp_tokens, quote_deposited, base_deposited, updated_at)
     values ($1, $2, greatest($3::bigint, 0), greatest($4::bigint, 0), greatest($5::bigint, 0), now())
     on conflict (mint) do update set pool_address = excluded.pool_address,
       lp_tokens = greatest(pulse.liquidity_positions.lp_tokens + $3::bigint, 0),
       quote_deposited = greatest(pulse.liquidity_positions.quote_deposited + $4::bigint, 0),
       base_deposited = greatest(pulse.liquidity_positions.base_deposited + $5::bigint, 0),
       updated_at = now()`,
    [e.mint, poolAddress, e.lpDelta, -e.solDelta, -e.tokenDelta],
  );
}

/**
 * Stores the engine's latest valuation of a liquidity position and whether the
 * on-chain LP-token balance matches the books. Creates the row if the chain
 * shows LP tokens the books don't know about (then lp_reconciled is false).
 */
export async function valueLiquidityPosition(
  db: Db,
  mint: string,
  poolAddress: string,
  v: { onchainLp: bigint; lpSupply: bigint; valueQuote: bigint; valueBase: bigint },
): Promise<boolean> {
  const r = await db.query(
    `insert into pulse.liquidity_positions (mint, pool_address, lp_tokens, lp_tokens_onchain, lp_supply, value_quote, value_base, valued_at, lp_reconciled)
     values ($1, $2, 0, $3, $4, $5, $6, now(), $3::bigint = 0)
     on conflict (mint) do update set lp_tokens_onchain = $3, lp_supply = $4, value_quote = $5, value_base = $6, valued_at = now(),
       lp_reconciled = (pulse.liquidity_positions.lp_tokens = $3::bigint)
     returning lp_reconciled`,
    [mint, poolAddress, v.onchainLp, v.lpSupply, v.valueQuote, v.valueBase],
  );
  return Boolean(r.rows[0]?.lp_reconciled);
}

export async function loadLedger(db: Db, mint: string): Promise<LedgerEntry[]> {
  const r = await db.query(`select *, extract(epoch from block_time)::bigint as bt from pulse.ledger_entries where mint = $1 order by slot`, [mint]);
  return r.rows.map((x) => ({
    mint: x.mint,
    signature: x.signature,
    kind: x.kind,
    leg: x.leg,
    slot: Number(x.slot),
    blockTime: Number(x.bt),
    solDelta: x.sol_delta,
    tokenDelta: x.token_delta,
    lpDelta: x.lp_delta,
    memo: x.memo ?? undefined,
  }));
}

/* ----------------------------------------------------------- engine state */

export async function recordTransition(db: Db, t: StateTransition): Promise<void> {
  await db.query(
    `with ev as (insert into pulse.engine_events (mint, from_state, to_state, reason, operator, at) values ($1,$2,$3,$4,$5,to_timestamp($6/1000.0)))
     insert into pulse.engine_states (mint, state, reason, updated_at) values ($1,$3,$4,now())
     on conflict (mint) do update set state = excluded.state, reason = excluded.reason, updated_at = now()`,
    [t.mint, t.from, t.to, t.reason, t.operator ?? null, t.at],
  );
}

export async function loadEngineState(db: Db, mint: string): Promise<EngineState | null> {
  const r = await db.query(`select state from pulse.engine_states where mint = $1`, [mint]);
  return (r.rows[0]?.state as EngineState) ?? null;
}

export async function isPaused(db: Db, mint: string): Promise<boolean> {
  const r = await db.query(`select bool_or(paused) as p from pulse.control_flags where scope in ('global', $1)`, [mint]);
  return Boolean(r.rows[0]?.p);
}

export async function setPaused(db: Db, scope: string, paused: boolean, actor: string, reason: string, ip?: string) {
  const c = await db.connect();
  try {
    await c.query("begin");
    await c.query(
      `insert into pulse.control_flags (scope, paused, reason, updated_by, updated_at) values ($1,$2,$3,$4,now())
       on conflict (scope) do update set paused = excluded.paused, reason = excluded.reason, updated_by = excluded.updated_by, updated_at = now()`,
      [scope, paused, reason, actor],
    );
    await c.query(`insert into pulse.admin_audit_log (actor, action, target, payload, ip) values ($1,$2,$3,$4,$5)`, [
      actor,
      paused ? "PAUSE" : "RESUME",
      scope,
      JSON.stringify({ reason }),
      ip ?? null,
    ]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

/* ---------------------------------------------------------- observations */

export async function insertObservation(db: Db, o: MarketObservation) {
  await db.query(
    `insert into pulse.market_observations (mint, observed_at, slot, venue, price_e9, quote_liquidity, base_liquidity, curve_complete, pool_address)
     values ($1, to_timestamp($2/1000.0), $3, $4, $5, $6, $7, $8, $9)`,
    [o.mint, o.observedAt, o.slot, o.venue, o.priceLamportsPerTokenE9.toString(), o.quoteLiquidity, o.baseLiquidity, o.bondingCurveComplete, o.poolAddress ?? null],
  );
}

export async function heartbeat(db: Db, worker: string, startedAt: Date, version: string, detail: unknown) {
  await db.query(
    `insert into pulse.worker_heartbeats (worker, started_at, beat_at, version, detail) values ($1,$2,now(),$3,$4)
     on conflict (worker) do update set beat_at = now(), started_at = excluded.started_at, version = excluded.version, detail = excluded.detail`,
    [worker, startedAt, version, JSON.stringify(detail, (_k, v) => (typeof v === "bigint" ? v.toString() : v))],
  );
  await db.query(`insert into pulse.uptime_minutes (minute) values (date_trunc('minute', now())) on conflict do nothing`);
}

export async function insertRiskEvent(db: Db, mint: string | null, code: string, severity: "info" | "warning" | "critical", detail: string, opKey?: string) {
  await db.query(`insert into pulse.risk_events (mint, code, severity, detail, operation_key) values ($1,$2,$3,$4,$5)`, [mint, code, severity, detail, opKey ?? null]);
}
