import type { Db } from "./client";

/**
 * Read models for the website. Every value comes from the database; nothing
 * is synthesised. Amounts are returned as strings (bigint-safe JSON).
 */
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

export interface PlatformStats {
  tokens: number;
  treasuryLamports: string | null; // null => no observed balance yet
  feesCollectedLamports: string;
  liquidityDeployedLamports: string;
  buybackLamports: string;
  uptime24hBps: number | null; // null => worker never reported
  workerLastBeat: string | null;
}

/** Platform totals; with `network`, only that network's coins count. */
export async function platformStats(db: Db, network?: string): Promise<PlatformStats> {
  const net = network ?? null;
  const [tok, led, bal, up, hb] = await Promise.all([
    db.query(`select count(*)::int as n from pulse.tokens where status in ('LAUNCHED','REGISTERED') and ($1::text is null or network = $1)`, [net]),
    db.query(`select
        coalesce(sum(sol_delta) filter (where kind='FEE_COLLECTED'),0)::bigint as fees,
        coalesce(-sum(sol_delta) filter (where kind='BUYBACK'),0)::bigint as buybacks,
        coalesce(-sum(sol_delta) filter (where kind='LP_DEPOSIT'),0)::bigint - coalesce(sum(sol_delta) filter (where kind='LP_WITHDRAW'),0)::bigint as lp
      from pulse.ledger_entries where $1::text is null or mint in (select mint from pulse.tokens where network = $1)`, [net]),
    db.query(`select sum(lamports)::bigint as l, count(*)::int as n from (
        select distinct on (mint) mint, lamports from pulse.treasury_balances
        where $1::text is null or mint in (select mint from pulse.tokens where network = $1) order by mint, observed_at desc) b`, [net]),
    db.query(`select count(*)::int as m, (select min(started_at) from pulse.worker_heartbeats) as started from pulse.uptime_minutes where minute > now() - interval '24 hours'`),
    db.query(`select max(beat_at) as b from pulse.worker_heartbeats`),
  ]);
  const minutes = up.rows[0].m as number;
  const started = up.rows[0].started ? new Date(up.rows[0].started) : null;
  const window = started ? Math.min(1440, Math.max(1, Math.ceil((Date.now() - Math.max(started.getTime(), Date.now() - 86_400_000)) / 60_000))) : 0;
  return {
    tokens: tok.rows[0].n,
    treasuryLamports: bal.rows[0].n > 0 ? s(bal.rows[0].l) : null,
    feesCollectedLamports: s(led.rows[0].fees)!,
    liquidityDeployedLamports: s(led.rows[0].lp < 0n ? 0n : led.rows[0].lp)!,
    buybackLamports: s(led.rows[0].buybacks)!,
    uptime24hBps: window > 0 ? Math.min(10_000, Math.round((minutes / window) * 10_000)) : null,
    workerLastBeat: hb.rows[0].b ? new Date(hb.rows[0].b).toISOString() : null,
  };
}

export interface TokenRow {
  mint: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  network: string;
  status: string;
  verified: boolean;
  isNative: boolean;
  treasuryAddress: string;
  createdAt: string;
  launchedAt: string | null;
  engineState: string | null;
  engineMode: string | null;
  venue: string | null;
  priceE9: string | null;
  priceChange24hBps: number | null;
  quoteLiquidity: string | null;
  volume24hLamports: string;
  treasuryLamports: string | null;
  observedAt: string | null;
}

export async function listTokens(db: Db, network?: string): Promise<TokenRow[]> {
  const r = await db.query(`
    select t.*, es.state as engine_state, ec.mode as engine_mode,
      o.venue, o.price_e9, o.quote_liquidity, o.observed_at,
      o24.price_e9 as price_24h,
      coalesce(v.vol,0)::bigint as vol,
      tb.lamports as treasury_lamports
    from pulse.tokens t
    left join pulse.engine_states es on es.mint = t.mint
    left join pulse.engine_configs ec on ec.mint = t.mint
    left join lateral (select * from pulse.market_observations m where m.mint = t.mint order by observed_at desc limit 1) o on true
    left join lateral (select price_e9 from pulse.market_observations m where m.mint = t.mint and observed_at <= now() - interval '24 hours' order by observed_at desc limit 1) o24 on true
    left join lateral (select sum(quote_amount) as vol from pulse.trades tr where tr.mint = t.mint and not tr.is_treasury and tr.block_time > now() - interval '24 hours') v on true
    left join lateral (select lamports from pulse.treasury_balances b where b.mint = t.mint order by observed_at desc limit 1) tb on true
    where t.status in ('LAUNCHED','REGISTERED') and ($1::text is null or t.network = $1)
    order by t.is_native desc, t.created_at desc`, [network ?? null]);
  return r.rows.map((x) => {
    const p = x.price_e9 ? BigInt(x.price_e9) : null;
    const p24 = x.price_24h ? BigInt(x.price_24h) : null;
    return {
      mint: x.mint,
      name: x.name,
      symbol: x.symbol,
      imageUrl: x.image_url,
      network: x.network,
      status: x.status,
      verified: x.verified,
      isNative: x.is_native,
      treasuryAddress: x.treasury_address,
      createdAt: new Date(x.created_at).toISOString(),
      launchedAt: x.launched_at ? new Date(x.launched_at).toISOString() : null,
      engineState: x.engine_state,
      engineMode: x.engine_mode,
      venue: x.venue,
      priceE9: s(x.price_e9),
      priceChange24hBps: p !== null && p24 !== null && p24 > 0n ? Number(((p - p24) * 10_000n) / p24) : null,
      quoteLiquidity: s(x.quote_liquidity),
      volume24hLamports: s(x.vol)!,
      treasuryLamports: s(x.treasury_lamports),
      observedAt: x.observed_at ? new Date(x.observed_at).toISOString() : null,
    };
  });
}

export async function getToken(db: Db, mint: string, network?: string) {
  const r = await db.query(`select ec.*, t.*, es.state as engine_state, es.reason as engine_reason, es.updated_at as engine_updated
    from pulse.tokens t left join pulse.engine_configs ec on ec.mint=t.mint left join pulse.engine_states es on es.mint=t.mint where t.mint=$1 and ($2::text is null or t.network=$2)`, [mint, network ?? null]);
  return r.rows[0] ?? null;
}

export async function tokenActivity(db: Db, mint: string, limit = 50) {
  const [ops, trades, ledger, events, lp] = await Promise.all([
    db.query(`select idempotency_key, kind, status, quote_amount, base_amount, reason, signature, error, created_at, sim_method from pulse.operations where mint=$1 order by created_at desc limit $2`, [mint, limit]),
    db.query(`select signature, side, trader, is_treasury, quote_amount, base_amount, block_time from pulse.trades where mint=$1 order by block_time desc limit $2`, [mint, limit]),
    db.query(`select signature, kind, sol_delta, token_delta, block_time from pulse.ledger_entries where mint=$1 order by block_time desc limit $2`, [mint, limit]),
    db.query(`select from_state, to_state, reason, operator, at from pulse.engine_events where mint=$1 order by at desc limit 20`, [mint]),
    db.query(`select * from pulse.liquidity_positions where mint=$1`, [mint]),
  ]);
  const ser = (rows: Record<string, unknown>[]) =>
    rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v instanceof Date ? v.toISOString() : v])));
  return { operations: ser(ops.rows), trades: ser(trades.rows), ledger: ser(ledger.rows), events: ser(events.rows), liquidity: ser(lp.rows)[0] ?? null };
}

export async function treasurySummary(db: Db, mint: string) {
  const r = await db.query(`select
      coalesce(sum(sol_delta) filter (where kind='FEE_COLLECTED'),0)::bigint as fees,
      coalesce(-sum(sol_delta) filter (where kind='BUYBACK'),0)::bigint as buybacks,
      coalesce(sum(token_delta) filter (where kind='BUYBACK'),0)::bigint as bought,
      coalesce(-sum(token_delta) filter (where kind='BURN'),0)::bigint as burned,
      coalesce(-sum(sol_delta) filter (where kind='LP_DEPOSIT'),0)::bigint as lp,
      coalesce(-sum(sol_delta) filter (where kind='NETWORK_FEE'),0)::bigint as network_fees,
      coalesce(sum(token_delta),0)::bigint as tokens_held
    from pulse.ledger_entries where mint=$1`, [mint]);
  const b = await db.query(`select lamports, token_amount, claimable_fees, reconciled, observed_at from pulse.treasury_balances where mint=$1 order by observed_at desc limit 1`, [mint]);
  const x = r.rows[0];
  const bal = b.rows[0];
  return {
    feesCollected: s(x.fees)!,
    buybackSpent: s(x.buybacks)!,
    tokensBought: s(x.bought)!,
    tokensBurned: s(x.burned)!,
    tokensRetained: s(x.tokens_held)!,
    liquidityDeployed: s(x.lp)!,
    networkFees: s(x.network_fees)!,
    balance: bal
      ? { lamports: s(bal.lamports)!, tokens: s(bal.token_amount)!, claimable: s(bal.claimable_fees)!, reconciled: bal.reconciled as boolean, observedAt: new Date(bal.observed_at).toISOString() }
      : null,
  };
}

const TF: Record<string, string> = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1h", "4h": "4h", "1d": "1d" };

export async function candles(db: Db, mint: string, timeframe: string, limit = 300) {
  const tf = TF[timeframe.toLowerCase()];
  if (!tf) throw new Error("invalid timeframe");
  const r = await db.query(
    `select extract(epoch from bucket)::bigint as t, open_e9, high_e9, low_e9, close_e9, volume_lamports, trades
     from (select * from pulse.market_candles where mint=$1 and timeframe=$2 order by bucket desc limit $3) c order by bucket`,
    [mint, tf, limit],
  );
  return r.rows.map((c) => ({ time: Number(c.t), open: s(c.open_e9)!, high: s(c.high_e9)!, low: s(c.low_e9)!, close: s(c.close_e9)!, volume: s(c.volume_lamports)!, trades: c.trades as number }));
}

export async function adminOverview(db: Db) {
  const q = async (sql: string) => (await db.query(sql)).rows;
  const ser = (rows: Record<string, unknown>[]) =>
    rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v instanceof Date ? v.toISOString() : v])));
  const [flags, pending, recentOps, risk, workers, audit, sims] = await Promise.all([
    q(`select * from pulse.control_flags order by scope`),
    q(`select * from pulse.operations where status in ('PLANNED','SUBMITTED','UNCERTAIN') order by created_at desc limit 50`),
    q(`select * from pulse.operations order by created_at desc limit 50`),
    q(`select * from pulse.risk_events order by at desc limit 50`),
    q(`select * from pulse.worker_heartbeats`),
    q(`select * from pulse.admin_audit_log order by at desc limit 50`),
    q(`select r.*, (select json_agg(json_build_object('strategy',strategy,'metrics',metrics)) from pulse.simulation_results x where x.run_id=r.id) as results from pulse.simulation_runs r order by created_at desc limit 20`),
  ]);
  return {
    flags: ser(flags),
    pending: ser(pending),
    recentOps: ser(recentOps),
    risk: ser(risk),
    workers: ser(workers),
    audit: ser(audit),
    simulations: ser(sims),
    tokens: await listTokens(db),
  };
}

export interface PlatformEvent {
  signature: string;
  kind: string;
  mint: string;
  symbol: string;
  solDelta: string;
  blockTime: string;
}

/** Most recent treasury ledger events across every coin on a network (fees in, buybacks and liquidity out). */
export async function platformActivity(db: Db, network?: string, limit = 8): Promise<PlatformEvent[]> {
  const r = await db.query(
    `select l.signature, l.kind, l.mint, t.symbol, l.sol_delta, l.block_time
       from pulse.ledger_entries l join pulse.tokens t on t.mint = l.mint
      where l.kind in ('FEE_COLLECTED','BUYBACK','LP_DEPOSIT','LP_WITHDRAW','BURN')
        and ($1::text is null or t.network = $1)
      order by l.block_time desc, l.slot desc, l.signature limit $2`,
    [network ?? null, limit],
  );
  return r.rows.map((x) => ({
    signature: x.signature,
    kind: x.kind,
    mint: x.mint,
    symbol: x.symbol,
    solDelta: String(x.sol_delta),
    blockTime: new Date(x.block_time).toISOString(),
  }));
}

/**
 * Combined treasury balance at the end of each of the last `days` days: for every coin,
 * its latest observation on or before that day, summed. Days before the first observation are omitted.
 */
export async function treasuryHistory(db: Db, network?: string, days = 7): Promise<{ day: string; lamports: string }[]> {
  const r = await db.query(
    `with d as (select generate_series((now() at time zone 'utc')::date - ($2::int - 1), (now() at time zone 'utc')::date, interval '1 day')::date as day),
          m as (select mint from pulse.tokens where $1::text is null or network = $1) -- same coins as platformStats' treasury total
     select d.day, sum(b.lamports)::bigint as lamports, count(b.lamports)::int as n
       from d cross join m
       left join lateral (select lamports from pulse.treasury_balances tb
                           where tb.mint = m.mint and tb.observed_at < d.day + interval '1 day'
                           order by observed_at desc limit 1) b on true
      group by d.day order by d.day`,
    [network ?? null, days],
  );
  return r.rows.filter((x) => x.n > 0).map((x) => ({ day: new Date(x.day).toISOString().slice(0, 10), lamports: String(x.lamports) }));
}
