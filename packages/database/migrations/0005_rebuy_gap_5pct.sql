-- Owner's call: buy back after a sale once the price is 5% (not 20%) below it.
alter table pulse.engine_configs alter column rebuy_gap_bps set default 500;
update pulse.engine_configs set rebuy_gap_bps = 500, updated_at = now(), updated_by = 'migration 0005' where rebuy_gap_bps = 2000;
