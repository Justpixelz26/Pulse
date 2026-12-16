# KNOWN_LIMITATIONS.md

## Status by component

| Component | Status |
|---|---|
| Website, all 8 routes, desktop and mobile | Implemented and verified: 59 Playwright tests, screenshots at 375–1440 px |
| Database schema, migrations, read models | Implemented and verified on Postgres 16 |
| Treasury ledger and reconciliation | Implemented and unit/integration tested |
| Engine state machine, policy, risk controls, executor, restart recovery | Implemented and tested with fake gateways and real Postgres |
| Simulation engine and report | Implemented; one real dataset, seven labelled synthetic scenarios |
| Launch (create_v2 via wallet) | Implemented. Instruction construction tested offline. **Not yet run on devnet.** |
| Creator fee claim, buyback, LP deposit, burn transactions | Implemented with the official SDK. **Tested only in simulation; needs devnet run.** |
| Trade indexer (pre/post balances) | Implemented and unit tested on fixtures; needs devnet run |
| Worker Docker image | Written. **Not built here** (no Docker daemon). |
| Live mainnet execution | **Awaiting mainnet authorization.** Disabled by default behind three switches. |

## Known gaps

- **Devnet depth.** Devnet pump.fun curves start with ~0.3 SOL of virtual depth (mainnet ~30 SOL) and graduate after ~2.5 SOL. With the default 1.5% impact cap the engine can't place its 0.02 SOL minimum there, so devnet testing needs a lower per-token minimum. Graduated devnet pools are similarly thin.

1. No devnet end-to-end run: the sandbox can't reach Solana RPC. This is the first job on the VPS (DEPLOYMENT.md §4).
2. Trades are indexed by polling signatures, not by Helius WebSockets, so there is a few seconds of latency and RPC use grows with the number of tokens. Enhanced WebSockets are the next optimisation.
3. Bonding-curve "liquidity" figures use real curve SOL reserves, and PumpSwap figures use pool vault balances. USD values are not shown.
4. LP withdrawal is not automated (operator only, by design), and the LP position table is recorded but not yet auto-filled from LP mint balances.
5. Per-instance in-memory rate limits; add Vercel WAF rules.
6. `bigint-buffer` advisory has no upstream fix.
7. The homepage had no supplied mockup (only How It Works, Live Terminal, Explore and the logo were attached), so it was built from the written brief in the same visual system.
8. Engine uptime only counts minutes with a heartbeat since the worker first started, over at most 24 hours.
9. The simulation's market model is a constant-product approximation. It cannot predict how other traders would react to treasury activity.
10. Minimum-volume gating, so dust tokens stay in monitoring mode, is recommended but not implemented.
