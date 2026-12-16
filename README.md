# Pulse

**The heartbeat of every market.** A Solana launchpad with a built-in autonomous market maker that turns Pump.fun creator fees into real market operations: transparent buybacks on the bonding curve, and liquidity on PumpSwap after graduation.

Status: **devnet, simulation mode**. Nothing in this repository spends real SOL unless an operator turns on two separate live switches (see SECURITY.md).

## Layout

```
apps/
  web/        Next.js 16 site + API (Vercel): /, /how-it-works, /terminal, /explore, /launch, /token/[mint], /docs, /admin
  worker/     Persistent engine (VPS, Docker): observes markets, claims fees, plans/simulates/executes, indexes trades, reconciles
packages/
  shared/         integer money (bigint), types, Solscan links
  blockchain/     official @pump-fun/pump-sdk wrappers: launch, fee claims, buybacks, LP, burns, RPC failover, tx gateway
  treasury/       ledger (idempotent per signature), reconciliation, custody interface
  market-engine/  state machine, risk controls, policy, executor (idempotent, never resends uncertain tx)
  simulation/     historical + synthetic replay using the live policy/risk code
  database/       Postgres migrations, repositories, read models
docs/          RESEARCH, ARCHITECTURE, SECURITY, TEST_REPORT, SIMULATION_REPORT, CRITIC_LOG, DEPLOYMENT, ENVIRONMENT, KNOWN_LIMITATIONS
infrastructure/ worker Dockerfile, docker-compose, env template
tests/         unit (vitest), db integration (real Postgres), fixtures
```

## Commands

```bash
pnpm install
pnpm test                      # 74 unit tests
pnpm test:db                   # 9 Postgres integration tests (needs local Postgres; see TEST_REPORT.md)
pnpm simulate docs/simulation  # regenerate simulation tables
pnpm --filter @pulse/web dev   # site on :3000 (prelaunch states without DATABASE_URL)
pnpm --filter @pulse/worker build && node apps/worker/dist/main.cjs
scripts/e2e-local.sh           # build + Playwright (59 tests) against a local QA database
```

Start with docs/DEPLOYMENT.md to get running, then docs/KNOWN_LIMITATIONS.md for what is and isn't verified.
