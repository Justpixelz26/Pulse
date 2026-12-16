-- Owner's call (Dec 14 2026): no waiting period between engine operations.
-- 15000 ms = one engine tick; kept above zero because it also sets the idempotency window.
alter table pulse.engine_configs alter column min_interval_ms set default 15000;
update pulse.engine_configs set min_interval_ms = 15000 where min_interval_ms > 15000;
