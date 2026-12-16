-- Treasury addresses are generated on the worker host (keys never leave it) and only
-- their public addresses are registered here. A launch takes one unused address.
create table pulse.treasury_pool (
  address     text primary key check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  network     text not null check (network in ('devnet','mainnet-beta','localnet')),
  assigned_mint text unique,
  created_at  timestamptz not null default now(),
  assigned_at timestamptz
);

-- Logos are stored in the database (validated by magic bytes, max 1 MB) and served
-- from /api/images/<mint> so the metadata URI is ours and stable.
create table pulse.token_images (
  mint        text primary key,
  content_type text not null check (content_type in ('image/png','image/jpeg','image/webp','image/gif')),
  bytes       bytea not null check (octet_length(bytes) <= 1048576),
  sha256      text not null,
  created_at  timestamptz not null default now()
);

alter table pulse.launch_intents add column if not exists metadata jsonb;
alter table pulse.launch_intents add column if not exists treasury_address text;
alter table pulse.launch_intents add column if not exists initial_buy_lamports bigint not null default 0;
alter table pulse.launch_intents add column if not exists network text;

alter table pulse.treasury_pool enable row level security;
alter table pulse.token_images enable row level security;
