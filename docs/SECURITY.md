# SECURITY.md

## Secrets

| Secret | Lives | Never |
|---|---|---|
| Treasury private keys | VPS `/opt/pulse/treasury/<address>.json`, dir 0700, files 0600, mounted read-only into the container | in the repo, env vars, logs, DB, Vercel or the browser |
| DATABASE_URL | Vercel env (pooler, port 6543); VPS `.env` (port 5432), chmod 600 | in the client bundle |
| Helius keys | server `SOLANA_RPC_URL` / worker `RPC_URLS`; a separate domain-restricted key for `NEXT_PUBLIC_RPC_URL` | the server key in a `NEXT_PUBLIC_` var |
| Admin password | only as an scrypt hash (`ADMIN_PASSWORD_HASH`) | in plain text anywhere |
| `ADMIN_SESSION_SECRET` | Vercel env, 32+ bytes | reused across environments |

Logs pass through `redact()`, which masks RPC api-keys, Postgres credentials and secret-key arrays. `.gitignore` excludes `.env*`, keypairs and `keys/`. Use separate dev and prod credentials (separate Supabase projects or schemas, separate Helius keys, separate treasury pools per network).

## Fund movement controls

- Default mode is SIMULATION. LIVE needs three independent switches: worker env `EXECUTION_MODE=LIVE`, worker env `LIVE_TRADING_AUTHORIZED=yes-i-accept-the-risk`, and per-token mode LIVE in admin (confirmed by typing `LIVE <mint>`). Mainnet also needs `MAINNET_AUTHORIZED=yes-mainnet`, and the worker refuses mainnet RPC URLs unless the network is mainnet.
- Risk limits are enforced in the `Executor`, the only path to the network (see the How It Works page for the defaults).
- The engine never generates sells. LP withdrawals are not automated.
- Reconciliation drift blocks spending and raises a critical risk event.
- Emergency pause: global or per token from admin. It takes effect on the next tick (at most TICK_MS) and is audited.

## Web

- Admin: scrypt password check, HMAC-signed httpOnly SameSite=Strict cookie (8-hour expiry), Origin check on every POST, 5 login attempts per 15 minutes per IP, every action written to `pulse.admin_audit_log`.
- All inputs are validated server-side: real 32-byte public keys, allocation sums, metadata URLs (https only; X and Telegram host allowlists), and the first buy capped at 5 SOL.
- Uploads: 1 MB maximum, type decided by magic bytes, stored in Postgres, served with `nosniff`, a sandbox CSP and an immutable cache.
- Headers: HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy and Permissions-Policy; `x-powered-by` removed.
- Rate limits are in-memory per serverless instance. That is defence in depth only; enable Vercel Firewall rate limiting for `/api/launch/*` and `/api/admin/*` in production.
- RLS is enabled on every `pulse.*` table with no policies, and the schema is revoked from `anon` and `authenticated`. Only server-side code with a direct Postgres role reads the data.

## Dependencies

`pnpm audit --prod`: 11 advisories, all transitive through the Solana and Anchor packages. Overrides fixed 10 (toml, stream-json, uuid). One remains: `bigint-buffer` (via `@solana/spl-token`), with no patched release. Exploitability is low because it parses account data returned by our own RPC endpoints, not user input. It is tracked in KNOWN_LIMITATIONS.

## Before mainnet

External audit of the worker and gateway, a hardware or KMS-backed signer instead of keypair files, Vercel WAF rules, and a monitored alert on critical risk events.
