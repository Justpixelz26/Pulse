# DEPLOYMENT.md

Deployment is only "complete" once each step below has been verified in its environment. See the final section for which steps were verified from the build sandbox.

## 1. Database (Supabase)

Pulse uses its own `pulse` schema. Migrations run automatically when the worker starts. To apply them by hand instead: `psql "$DATABASE_URL" -f packages/database/migrations/0001_init.sql`, then `0002_launch.sql`.

Backups: Supabase daily backups (Pro plan for point-in-time recovery). Ad hoc: `pg_dump "$DATABASE_URL" -n pulse -Fc -f pulse-$(date +%F).dump`. Restore with `pg_restore -d "$DATABASE_URL" --clean -n pulse pulse-<date>.dump`.

## 2. Worker on the VPS (Docker)

```bash
# on the VPS, as a sudo user
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-plugin git
git clone https://github.com/Justpixelz26/Pulse.git /opt/pulse/app && cd /opt/pulse/app
sudo mkdir -p /opt/pulse/treasury && sudo chown 10001:10001 /opt/pulse/treasury && sudo chmod 700 /opt/pulse/treasury
cp infrastructure/.env.example infrastructure/.env && chmod 600 infrastructure/.env && nano infrastructure/.env
docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env build
# generate devnet treasuries (public addresses print; keys stay in /opt/pulse/treasury)
docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env --profile tools run --rm treasury-generate 5
docker compose -f infrastructure/docker-compose.yml --env-file infrastructure/.env up -d worker
curl -s localhost:8787/health
docker compose -f infrastructure/docker-compose.yml logs -f --tail 50 worker
```

The container restarts automatically (`unless-stopped`), with a Docker health check and log rotation (20 MB × 5). It gets a 120 s stop grace so an in-flight tick finishes. Back up `/opt/pulse/treasury` offline (encrypted). Losing it loses the treasuries.

Update: `git pull && docker compose ... up -d --build worker`. Recovery after a restart is automatic: in-flight operations are resolved from chain state and never resent.

## 3. Web on Vercel

Project root `apps/web`, framework Next.js, install command `pnpm install` (run at the repo root). Set the variables from ENVIRONMENT.md. HTTPS comes with Vercel; for a custom domain, add it in Vercel and point DNS at it. Then, in admin: paste the treasury addresses into the Treasury pool and register $PULSE once it exists.

## 4. First devnet end-to-end run (do this before anything else)

1. Fund one devnet wallet (`solana airdrop` or a devnet faucet) and connect it on /launch.
2. Launch a test token. Confirm the success screen says the creator was verified, and that the token appears on /explore.
3. Buy a little on the curve from another wallet so creator fees accrue. Watch /terminal: trades appear, then "waiting to claim" grows.
4. Send the token's treasury about 0.5 devnet SOL to cover fees and reserve. The ledger records it as DEPOSIT.
5. With `EXECUTION_MODE=SIMULATION`, operations show as "simulated, not sent". Read the simulation logs in admin.
6. Only after that: set the worker to LIVE with authorization **on devnet**, set the token to LIVE in admin, and watch a real fee claim and buyback land with Solscan links and ledger reconciliation still `true`.

## Verified from the build sandbox

| Step | Status |
|---|---|
| Migrations on Postgres 16 | ✅ verified (integration tests) |
| Worker bundle boots, migrates, serves /health, shuts down gracefully, survives an RPC outage | ✅ verified locally |
| Docker image build | ⚠️ not verified: no Docker daemon in the sandbox |
| Vercel deployment | see final report |
| Supabase project | see final report |
| Devnet end-to-end | ❌ blocked: no Solana RPC access from the sandbox |

## Database login used by Pulse (Hatchery project)

Pulse connects as its own role, `pulse_app`, which owns the `pulse` schema and nothing else. It was set up once, as the project owner:

```sql
create role pulse_app login password '<generated>' noinherit;
grant pulse_app to postgres;
alter schema pulse owner to pulse_app;   -- plus every table and sequence in pulse
grant usage on schema public to pulse_app;
grant select, insert on public.pulse_migrations to pulse_app;
create policy pulse_app_migrations on public.pulse_migrations for all to pulse_app using (true) with check (true);
```

The last line matters: RLS is on for `public.pulse_migrations`, and without the policy the engine sees no applied migrations and tries to re-create the schema.
