# ENVIRONMENT.md

## Web (Vercel project, root `apps/web`)

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes, for live data | Supabase pooler URI, transaction mode (port 6543). Without it every page shows its prelaunch state. |
| `SOLANA_RPC_URL` | yes, for launches | Server-side RPC (Helius devnet). |
| `NEXT_PUBLIC_SOLANA_NETWORK` | yes | `devnet` now; `mainnet-beta` only after authorization. |
| `NEXT_PUBLIC_RPC_URL` | yes, for launches | Browser RPC that sends the signed launch. Use a domain-restricted key. |
| `NEXT_PUBLIC_SITE_URL` | yes, for launches | `https://…`; used for metadata and image URIs written on chain. |
| `ADMIN_PASSWORD_HASH` | for /admin | `node scripts/hash-admin-password.mjs '<14+ char password>'` |
| `ADMIN_SESSION_SECRET` | for /admin | `openssl rand -hex 32` |

## Worker (VPS `infrastructure/.env`, template in `.env.example`)

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | – | Supabase session pooler or direct connection (port 5432). |
| `RPC_URLS` | – | Comma-separated; the first is primary. Failover rotates on 429/5xx/timeouts. |
| `SOLANA_NETWORK` | devnet | |
| `EXECUTION_MODE` | SIMULATION | READ_ONLY, SIMULATION or LIVE |
| `LIVE_TRADING_AUTHORIZED` | unset | must be exactly `yes-i-accept-the-risk` for LIVE |
| `MAINNET_AUTHORIZED` | unset | must be `yes-mainnet` for LIVE on mainnet |
| `TREASURY_KEYPAIR_DIR` | /run/secrets/treasury | mounted from `/opt/pulse/treasury` |
| `TICK_MS` | 15000 | |
| `MIN_FEE_CLAIM_LAMPORTS` | 50000000 | 0.05 SOL; smaller claims wait so fees aren't eaten by network costs |
| `PRIORITY_MICRO_LAMPORTS` | 20000 | |
| `HEALTH_PORT` | 8791 | bound to 127.0.0.1 (set `HEALTH_HOST` to change) |
| `WORKER_NAME` | pulse-worker-1 | |
| `MIGRATIONS_DIR` | bundled | override only for tooling |
