-- Inventory management: rule-based selling of treasury tokens, and labelled
-- "modeled" simulation for operations the real treasury can't dry-run.

alter table pulse.operations drop constraint if exists operations_kind_check;
alter table pulse.operations add constraint operations_kind_check
  check (kind in ('FEE_CLAIM','BUYBACK','BURN','LP_DEPOSIT','LP_WITHDRAW','INVENTORY_SELL'));

-- 'chain' = dry-run against the chain; 'model' = computed from the simulated
-- (shadow) treasury because the real treasury doesn't hold those assets.
alter table pulse.operations add column if not exists sim_method text
  check (sim_method is null or sim_method in ('chain','model'));

alter table pulse.ledger_entries drop constraint if exists ledger_entries_kind_check;
alter table pulse.ledger_entries add constraint ledger_entries_kind_check
  check (kind in ('FEE_COLLECTED','BUYBACK','BURN','LP_DEPOSIT','LP_WITHDRAW','NETWORK_FEE','TRADING_FEE','OPERATOR_WITHDRAWAL','DEPOSIT','INVENTORY_SELL'));

alter table pulse.engine_configs add column if not exists sell_enabled boolean not null default true;
-- Sell a slice once the price is this far above the treasury's average cost (5000 = +50%).
alter table pulse.engine_configs add column if not exists take_profit_bps int not null default 5000
  check (take_profit_bps between 500 and 100000);
-- Share of inventory per sell (1000 = 10%).
alter table pulse.engine_configs add column if not exists sell_slice_bps int not null default 1000
  check (sell_slice_bps between 100 and 5000);
-- No buy within this long after a sell, and no sell within this long after a buy.
alter table pulse.engine_configs add column if not exists round_trip_cooldown_ms bigint not null default 21600000
  check (round_trip_cooldown_ms >= 3600000);
