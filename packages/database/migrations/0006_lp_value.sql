-- The engine values each liquidity position from the live pool and checks its
-- on-chain LP-token balance against the books. Additive only.
alter table pulse.liquidity_positions
  add column if not exists lp_tokens_onchain bigint,
  add column if not exists lp_supply bigint,
  add column if not exists value_quote bigint,
  add column if not exists value_base bigint,
  add column if not exists valued_at timestamptz,
  add column if not exists lp_reconciled boolean;
