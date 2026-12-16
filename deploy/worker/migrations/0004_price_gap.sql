-- Replace the time-based round-trip cooldown with a price gap (no clock):
-- a take-profit sale needs the price sell_gap_bps above the treasury's last buy,
-- and a buy after a sale needs it rebuy_gap_bps below that sale.
-- Non-destructive: round_trip_cooldown_ms (0003) stays in place but is no longer read.
alter table pulse.engine_configs add column if not exists sell_gap_bps int not null default 5000
  check (sell_gap_bps between 500 and 100000);
alter table pulse.engine_configs add column if not exists rebuy_gap_bps int not null default 2000
  check (rebuy_gap_bps between 500 and 9000);
comment on column pulse.engine_configs.round_trip_cooldown_ms is 'unused since 0004 (replaced by sell_gap_bps / rebuy_gap_bps)';
