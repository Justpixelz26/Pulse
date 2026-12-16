-- Pulse schema. All monetary values are integer base units (lamports / raw token units) in BIGINT.
-- Prices use NUMERIC(38,0) scaled by 1e9. No floating point anywhere in accounting.
create schema if not exists pulse;

create table pulse.tokens (
  mint              text primary key check (mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  network           text not null check (network in ('devnet','mainnet-beta','localnet')),
  name              text not null check (char_length(name) between 1 and 32),
  symbol            text not null check (symbol ~ '^[A-Z0-9]{1,10}$'),
  description       text not null default '' check (char_length(description) <= 500),
  image_url         text,
  metadata_uri      text,
  website           text,
  twitter           text,
  telegram          text,
  treasury_address  text not null check (treasury_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  creator_wallet    text,              -- launcher's wallet (signed the launch)
  status            text not null default 'PREPARED' check (status in ('PREPARED','LAUNCHED','REGISTERED','DELISTED')),
  verified          boolean not null default false, -- creator on-chain == treasury_address, checked by worker
  launch_signature  text,
  is_native         boolean not null default false, -- $PULSE
  created_at        timestamptz not null default now(),
  launched_at       timestamptz
);
create index on pulse.tokens (status, created_at desc);

-- One row per launch attempt; the mint pubkey is generated before signing so a retry reuses it
-- and can never create a second token.
create table pulse.launch_intents (
  id                uuid primary key default gen_random_uuid(),
  mint              text not null unique,
  wallet            text not null,
  status            text not null default 'AWAITING_SIGNATURE'
                    check (status in ('AWAITING_SIGNATURE','SUBMITTED','CONFIRMED','FAILED','EXPIRED')),
  signature         text,
  last_valid_block_height bigint,
  error             text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table pulse.engine_configs (
  mint                      text primary key references pulse.tokens(mint) on delete cascade,
  mode                      text not null default 'SIMULATION' check (mode in ('READ_ONLY','SIMULATION','LIVE')),
  buyback_bps               int not null default 4000,
  liquidity_bps             int not null default 4000,
  reserve_bps               int not null default 1000,
  operations_bps            int not null default 1000,
  burn_bps                  int not null default 0 check (burn_bps between 0 and 10000),
  buybacks_enabled          boolean not null default true,
  liquidity_enabled         boolean not null default true,
  min_interval_ms           bigint not null default 900000,
  min_operation_lamports    bigint not null default 20000000,
  max_spend_per_op          bigint not null default 500000000,
  daily_spend_limit         bigint not null default 3000000000,
  min_reserve               bigint not null default 250000000,
  max_treasury_share_bps    int not null default 1000,
  max_slippage_bps          int not null default 300,
  max_price_impact_bps      int not null default 150,
  max_data_age_ms           bigint not null default 30000,
  max_inventory_bps         int not null default 500,
  updated_at                timestamptz not null default now(),
  updated_by                text,
  check (buyback_bps + liquidity_bps + reserve_bps + operations_bps = 10000),
  check (buyback_bps >= 0 and liquidity_bps >= 0 and reserve_bps >= 0 and operations_bps >= 0)
);

create table pulse.engine_states (
  mint            text primary key references pulse.tokens(mint) on delete cascade,
  state           text not null check (state in ('INITIALIZING','MONITORING','SIMULATION','ACTIVE','INSUFFICIENT_FUNDS','STALE_DATA','MIGRATING','PAUSED','ERROR')),
  reason          text,
  venue           text,
  updated_at      timestamptz not null default now()
);

create table pulse.engine_events (
  id          bigserial primary key,
  mint        text not null references pulse.tokens(mint) on delete cascade,
  from_state  text not null,
  to_state    text not null,
  reason      text not null,
  operator    text,
  at          timestamptz not null default now()
);
create index on pulse.engine_events (mint, at desc);

create table pulse.control_flags (
  scope       text primary key,  -- 'global' or a mint
  paused      boolean not null default false,
  reason      text,
  updated_by  text,
  updated_at  timestamptz not null default now()
);
insert into pulse.control_flags (scope, paused, reason, updated_by) values ('global', false, 'initial', 'migration');

create table pulse.market_observations (
  id               bigserial primary key,
  mint             text not null references pulse.tokens(mint) on delete cascade,
  observed_at      timestamptz not null,
  slot             bigint not null,
  venue            text not null,
  price_e9         numeric(38,0) not null,
  quote_liquidity  bigint not null,
  base_liquidity   bigint not null,
  curve_complete   boolean not null,
  pool_address     text
);
create index on pulse.market_observations (mint, observed_at desc);

-- Candles are built only from real trades (worker), never synthesised.
create table pulse.market_candles (
  mint        text not null references pulse.tokens(mint) on delete cascade,
  timeframe   text not null check (timeframe in ('1m','5m','15m','1h','4h','1d')),
  bucket      timestamptz not null,
  open_e9     numeric(38,0) not null,
  high_e9     numeric(38,0) not null,
  low_e9      numeric(38,0) not null,
  close_e9    numeric(38,0) not null,
  volume_lamports bigint not null default 0,
  trades      int not null default 0,
  primary key (mint, timeframe, bucket)
);

-- Every observed trade on the token: organic vs treasury is explicit.
create table pulse.trades (
  signature   text not null,
  ix_index    int not null,
  mint        text not null references pulse.tokens(mint) on delete cascade,
  side        text not null check (side in ('BUY','SELL')),
  trader      text not null,
  is_treasury boolean not null,
  quote_amount bigint not null,
  base_amount  bigint not null,
  slot        bigint not null,
  block_time  timestamptz not null,
  primary key (signature, ix_index)
);
create index on pulse.trades (mint, block_time desc);

-- Engine operations (idempotent on idempotency_key). Covers fee claims, buybacks, burns, LP ops.
create table pulse.operations (
  idempotency_key   text primary key,
  mint              text not null references pulse.tokens(mint) on delete cascade,
  kind              text not null check (kind in ('FEE_CLAIM','BUYBACK','BURN','LP_DEPOSIT','LP_WITHDRAW')),
  status            text not null check (status in ('PLANNED','SIMULATED','SUBMITTED','CONFIRMED','FAILED','UNCERTAIN','REJECTED')),
  quote_amount      bigint not null,
  base_amount       bigint not null,
  max_slippage_bps  int not null,
  reason            text not null,
  signature         text unique,
  last_valid_block_height bigint,
  error             text,
  simulation_logs   text[],
  confirmed_quote   bigint,
  confirmed_base    bigint,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index on pulse.operations (mint, created_at desc);
create index on pulse.operations (status) where status in ('SUBMITTED','UNCERTAIN');

-- Ledger: confirmed on-chain movements only. Unique per (signature, kind, leg) => replay-safe.
create table pulse.ledger_entries (
  signature   text not null,
  kind        text not null check (kind in ('FEE_COLLECTED','BUYBACK','BURN','LP_DEPOSIT','LP_WITHDRAW','NETWORK_FEE','TRADING_FEE','OPERATOR_WITHDRAWAL','DEPOSIT')),
  leg         int not null default 0,
  mint        text not null references pulse.tokens(mint) on delete cascade,
  slot        bigint not null,
  block_time  timestamptz not null,
  sol_delta   bigint not null,
  token_delta bigint not null default 0,
  lp_delta    bigint not null default 0,
  memo        text,
  primary key (signature, kind, leg)
);
create index on pulse.ledger_entries (mint, block_time desc);

create table pulse.fee_claims (
  signature        text primary key,
  mint             text not null references pulse.tokens(mint) on delete cascade,
  claimed_lamports bigint not null check (claimed_lamports >= 0),
  slot             bigint not null,
  block_time       timestamptz not null
);

create table pulse.treasury_balances (
  id                bigserial primary key,
  mint              text not null references pulse.tokens(mint) on delete cascade,
  observed_at       timestamptz not null default now(),
  lamports          bigint not null,
  token_amount      bigint not null,
  claimable_fees    bigint not null,
  ledger_lamports   bigint not null,
  ledger_tokens     bigint not null,
  reconciled        boolean not null
);
create index on pulse.treasury_balances (mint, observed_at desc);

create table pulse.liquidity_positions (
  mint          text primary key references pulse.tokens(mint) on delete cascade,
  pool_address  text not null,
  lp_tokens     bigint not null default 0,
  quote_deposited bigint not null default 0,
  base_deposited  bigint not null default 0,
  updated_at    timestamptz not null default now()
);

create table pulse.risk_events (
  id          bigserial primary key,
  mint        text references pulse.tokens(mint) on delete cascade,
  code        text not null,
  severity    text not null check (severity in ('info','warning','critical')),
  detail      text not null,
  operation_key text,
  at          timestamptz not null default now()
);
create index on pulse.risk_events (at desc);

create table pulse.simulation_runs (
  id          uuid primary key default gen_random_uuid(),
  label       text not null,
  scenario    text not null,
  synthetic   boolean not null,
  assumptions jsonb not null,
  created_at  timestamptz not null default now()
);

create table pulse.simulation_results (
  run_id      uuid not null references pulse.simulation_runs(id) on delete cascade,
  strategy    text not null,
  metrics     jsonb not null,
  primary key (run_id, strategy)
);

create table pulse.worker_heartbeats (
  worker      text primary key,
  started_at  timestamptz not null,
  beat_at     timestamptz not null,
  version     text,
  detail      jsonb
);

-- Engine uptime samples: one row per minute the worker was alive.
create table pulse.uptime_minutes (
  minute timestamptz primary key
);

create table pulse.admin_audit_log (
  id          bigserial primary key,
  actor       text not null,
  action      text not null,
  target      text,
  payload     jsonb,
  ip          text,
  at          timestamptz not null default now()
);

-- Locked down: no anon/authenticated access at all. The website reads through
-- server-side route handlers with the service role; the worker uses a direct
-- Postgres role. RLS on with no policies = deny for the public API roles.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'pulse' loop
    execute format('alter table pulse.%I enable row level security', t.tablename);
  end loop;
end $$;
revoke all on schema pulse from anon, authenticated;
