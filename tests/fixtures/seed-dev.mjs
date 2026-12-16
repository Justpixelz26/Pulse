// DEV/QA ONLY. Seeds a local database with clearly-named synthetic data ("QA Fixture") so every UI
// state can be screenshot-tested. Refuses to run against anything but localhost.
import pg from "pg";
import { Keypair } from "@solana/web3.js";
const url = process.env.DATABASE_URL ?? "";
if (!/localhost|127\.0\.0\.1/.test(url)) { console.error("refusing: seed-dev only runs against localhost"); process.exit(1); }
const db = new pg.Pool({ connectionString: url });
const mint = process.env.QA_MINT ?? Keypair.generate().publicKey.toBase58();
const treasury = Keypair.generate().publicKey.toBase58();
const sig = () => Array.from({ length: 88 }, () => "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[Math.floor(Math.random() * 58)]).join("");
await db.query(`insert into pulse.tokens (mint, network, name, symbol, description, treasury_address, status, verified, launched_at) values ($1,'devnet','QA Fixture','QAFIX','Synthetic data for interface testing.',$2,'LAUNCHED',true, now() - interval '3 days')`, [mint, treasury]);
await db.query(`insert into pulse.engine_configs (mint, mode) values ($1,'SIMULATION') on conflict do nothing`, [mint]);
await db.query(`insert into pulse.engine_states (mint, state, reason) values ($1,'SIMULATION','market data fresh, treasury funded') on conflict (mint) do update set state=excluded.state`, [mint]);
let price = 30_000_000_000n; // lamports per token * 1e9
const now = Math.floor(Date.now() / 1000);
let r = 42;
const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
for (let i = 400; i > 0; i--) {
  const t = now - i * 300;
  price = (price * BigInt(Math.round(9850 + rnd() * 310))) / 10000n;
  const quote = BigInt(Math.round(rnd() * 2e9));
  const base = (quote * 1_000_000_000_000_000n) / price;
  const treasuryTrade = i % 97 === 0;
  await db.query(`insert into pulse.trades values ($1,0,$2,$3,$4,$5,$6,$7,$8,to_timestamp($9))`, [sig(), mint, rnd() > 0.45 ? "BUY" : "SELL", treasuryTrade ? treasury : Keypair.generate().publicKey.toBase58(), treasuryTrade, quote, base > 0n ? base : 1n, 1000 + i, t]);
}
await db.query(`with tf(name, secs) as (values ('1m',60),('5m',300),('15m',900),('1h',3600),('4h',14400),('1d',86400)),
 t as (select tr.*, (tr.quote_amount::numeric * 1000000000000000 / tr.base_amount) as p from pulse.trades tr where tr.mint = $1),
 agg as (select tf.name as timeframe, to_timestamp(floor(extract(epoch from t.block_time)/tf.secs)*tf.secs) as bucket,
   (array_agg(p order by block_time, slot))[1] as o, max(p) as h, min(p) as l, (array_agg(p order by block_time desc, slot desc))[1] as c,
   coalesce(sum(quote_amount) filter (where not is_treasury),0)::bigint as v, count(*)::int as n from t cross join tf group by 1,2)
 insert into pulse.market_candles select $1, timeframe, bucket, floor(o), floor(h), floor(l), floor(c), v, n from agg on conflict do nothing`, [mint]);
await db.query(`insert into pulse.market_observations (mint, observed_at, slot, venue, price_e9, quote_liquidity, base_liquidity, curve_complete) values ($1, now(), 5000, 'BONDING_CURVE', $2, 41200000000, 612000000000000, false)`, [mint, price.toString()]);
const s1 = sig(), s2 = sig(), s3 = sig();
await db.query(`insert into pulse.ledger_entries values ($1,'FEE_COLLECTED',0,$2,10,now() - interval '2 hours',2480000000,0,0,null),($1,'NETWORK_FEE',0,$2,10,now() - interval '2 hours',-15000,0,0,null),($3,'BUYBACK',0,$2,11,now() - interval '1 hour',-200000000,6400000000,0,null),($3,'NETWORK_FEE',0,$2,11,now() - interval '1 hour',-15000,0,0,null)`, [s1, mint, s2]);
await db.query(`insert into pulse.operations (idempotency_key, mint, kind, status, quote_amount, base_amount, max_slippage_bps, reason, signature, created_at) values
 ('qa1',$1,'FEE_CLAIM','CONFIRMED',2480000000,0,0,'collect',$2, now() - interval '2 hours'),
 ('qa2',$1,'BUYBACK','CONFIRMED',200000000,6400000000,200,'scheduled buyback',$3, now() - interval '1 hour'),
 ('qa3',$1,'BUYBACK','SIMULATED',180000000,5600000000,200,'scheduled buyback',null, now() - interval '10 minutes'),
 ('qa4',$1,'BUYBACK','REJECTED',900000000,0,200,'scheduled buyback',null, now() - interval '5 minutes')`, [mint, s1, s2]);
await db.query(`update pulse.operations set error='above per-operation cap' where idempotency_key='qa4'`);
await db.query(`insert into pulse.treasury_balances (mint, lamports, token_amount, claimable_fees, ledger_lamports, ledger_tokens, reconciled) values ($1, 2279970000, 6400000000, 120000000, 2279970000, 6400000000, true)`, [mint]);
await db.query(`insert into pulse.worker_heartbeats values ('qa-worker', now() - interval '2 hours', now(), 'qa', '{}') on conflict (worker) do update set beat_at = now()`);
await db.query(`insert into pulse.uptime_minutes select generate_series(date_trunc('minute', now() - interval '119 minutes'), date_trunc('minute', now()), interval '1 minute') on conflict do nothing`);
await db.query(`insert into pulse.engine_events (mint, from_state, to_state, reason) values ($1,'INITIALIZING','MONITORING','boot'),($1,'MONITORING','SIMULATION','funded')`, [mint]);
console.log(mint);
await db.end();
