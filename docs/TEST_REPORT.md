# TEST_REPORT.md (run 12 Dec 2026, from the build sandbox)

| Suite | Command | Result |
|---|---|---|
| Unit (money, state machine, risk, policy, executor, engine, ledger, indexer, candles, worker config, SDK instruction construction, RPC failover, metadata validation) | `pnpm test` | **74 / 74 passed** |
| Database integration (real Postgres 16: migrations, constraints, concurrent idempotent inserts, restart recovery, ledger replay, pause + audit, read models, DB outage) | `pnpm test:db` | **9 / 9 passed** |
| Browser e2e (Playwright + Chrome): 6 pages × 6 widths overflow, headings and console errors, navigation, mobile menu, filters and search, timeframe tabs, Solscan links, copy to clipboard, 404s, launch form, reduced motion | `scripts/e2e-local.sh` | **59 / 59 passed** (with seeded QA DB: `QA_MINT=… scripts/e2e-local.sh`) |
| API (malformed mints 400, bad timeframe 400, admin 401 without a session, 403 cross-site, 429 login rate limit, launch validation, security headers) | in the e2e run | passed |
| Type checks | `tsc` per package + `next build` | all clean |
| Production builds | `next build`; worker esbuild bundle | succeed |
| Worker runtime | bundle against local Postgres with dead RPCs | boots, migrates, fails over across both RPCs with backoff, goes to STALE_DATA, executes nothing, /health OK, SIGTERM waits for the tick |
| Dependency audit | `pnpm audit --prod` | 1 high left with no upstream fix (bigint-buffer); see SECURITY.md |

## Failure scenarios covered

RPC outage (worker run plus failover unit tests) · WebSocket disconnection (n/a: polling; the UI's disconnected state is covered by the poll hook's backoff) · insufficient treasury funds · invalid mint (API 400, page 404, worker STALE_DATA on an invalid key) · failed simulation · failed transaction · uncertain confirmation (UNCERTAIN, mint blocked, engine ERROR, recovery without resend) · duplicate event (idempotency, including 10 concurrent inserts) · database outage (pool errors handled; read errors become UI states) · sudden price move (price-impact cap) · stale data · VPS restart (recovery test against real Postgres) · unauthorized admin request.

## Not covered here

Transactions against a real cluster: no RPC access from the sandbox. See KNOWN_LIMITATIONS.md and DEPLOYMENT.md §4.

## Reproducing the database tests locally

```bash
sudo -u postgres psql -c "create role pulse_test login superuser password 'pulse'"
pnpm test:db   # TEST_ADMIN_URL defaults to postgres://pulse_test:pulse@localhost:5432/postgres
```

## Live devnet end-to-end run (2026-12-12)

Run from a throwaway devnet wallet against the live site (`scripts/devnet-e2e.mjs`; the public faucet is closed, so the wallet was funded by hand).

| Step | Result |
| --- | --- |
| Launch via `/api/launch/prepare` + `/confirm` | Passed. Simulation ok, confirmed, creator verified as the Pulse treasury (mint `4gaq6XagJ2FFD4wSuai3b5QRpSWsx1XaHq74Su4VV572`). |
| 18 buys + 18 sell-alls of 0.5 SOL via `/api/trade/prepare` | All confirmed on the bonding curve; every sell-all left 0 tokens; all indexed. |
| 0.3 SOL treasury deposit | Recorded as `DEPOSIT`, reconciled. |
| Engine fee reading | 0.0533 SOL read correctly after the curve-bucket fix (it read 0 before). |
| Simulated fee claim (with curve sweep) | Dry run passed on chain. |
| Simulated buyback | 0.00223 SOL, dry run passed on chain. Sized by the 1.5% impact cap. |

Bugs this run found, all fixed and covered by unit tests:
- v3 creator fees sit on the curve (`BondingCurve.creatorFee`) and v2 pool fees in `Pool.creatorFees` until swept; the claimable reading only looked at vaults.
- SOL curves store the quote mint as the default key; fee checks now use `normalizeQuoteMint`.
- Curve impact and expected output used real SOL instead of the virtual reserves pump.fun prices against.
- Pool liquidity counted fees still owed; pool price now uses vault + `virtualQuoteReserves`.
- `MIGRATING -> INSUFFICIENT_FUNDS` was an illegal transition, so a graduated unfunded token threw every tick.
- Outside LIVE, claimable fees now count toward the allocation budget (claims are only simulated there).

Devnet-only setting: the test coin's `min_operation_lamports` was lowered to 0.001 SOL (audit-logged), because devnet curves have ~0.3 SOL of virtual depth (mainnet ~30 SOL), so the default 0.02 SOL minimum can never fit under the 1.5% impact cap there.

## Live devnet run (2026-12-13)

Both test coins switched to LIVE on devnet (server flag + per-coin mode, audit-logged).

| Step | Result |
| --- | --- |
| Real fee claims (TEST 0.1046, PE2E 0.0543 SOL) | Confirmed; ledger and chain reconciled. |
| Real buybacks (curve and PumpSwap) | Confirmed; tokens and SOL reconciled exactly. |
| Real liquidity deposit (TEST, PumpSwap) | Confirmed; 3,047,119,310 LP tokens received by the treasury. |
| Real take-profit sale (PE2E, +148% over average cost) | Confirmed; 10% of inventory sold. |
| Expired buyback (devnet dropped it) | Marked FAILED only after the chain showed it never landed; not resent; books unaffected. |

Found and fixed: LP tokens received on deposit weren't recorded (the worker didn't pass the pool's LP mint to the indexer) and the liquidity position wasn't kept. The first deposit's `lp_delta` was backfilled from the on-chain transaction (audit-logged).

For mainnet: add a priority fee to engine transactions so fewer expire under load.

## Delivery and liquidity valuation (2026-12-13)

- Engine transactions now set their compute-unit price from recent network fees for the accounts they write (75th percentile, floor 20,000 and cap 500,000 micro-lamports, so at most ~0.0002 SOL per transaction), and re-send the same signed transaction every 2 s until it confirms or its blockhash expires. Re-sends carry the same signature, so a transaction can land at most once.
- The engine values each pool position on every pass from the live pool (pro-rata share of net SOL and tokens) and compares the treasury's on-chain LP tokens with the books; a mismatch raises an `LP_RECONCILIATION_DRIFT` warning. Migration 0006 adds the columns.
- TEST's four pre-fix LP deposits were backfilled from their transactions (audit-logged); the books and chain agree at 18,621,082,275 LP tokens after the first automatically recorded deposit (00:17Z).
- Tests: 114 unit, 12 database, 61 browser.

## Mainnet readiness (2026-12-13)

- The site's browser wallet flows go through the site's own allowlisted RPC relay (`/api/rpc`), so no RPC key reaches the browser and mainnet doesn't depend on the public endpoint. Confirmation polls and re-sends the same signed bytes (no websocket).
- A mainnet launch adds 0.01 SOL from the launcher to the coin's treasury in the create transaction, so the treasury can pay for its first fee claim (`TREASURY_SEED_LAMPORTS`; none on devnet).
- Listings, stats and token pages show only the site's own network's coins.
- `PULSE_NETWORK=mainnet PULSE_MAINNET_OK=yes-mainnet` runs a second engine (`pulse-mainnet`) with its own settings file, treasury wallets and health port; devnet keeps running.
- Tests: 114 unit, 13 database, 61 browser.

## Coins launched outside Pulse (e.g. Proxima) — devnet, 2026-12-14

Pump's creator fee sharing lets a deployer route 100% of a coin's creator fees to the Pulse treasury (Proxima: Live Workspace → Creator Distribution). The engine detects the sharing config and collects by triggering Pump's permissionless distribution, paid by the treasury. `scripts/devnet-feeshare.ts` on devnet: create (deployer as creator) → sharing config → 100% to a separate treasury → trades → engine `buildCollectFeeInstructions` → the treasury received its share; claimable then read 0. PASS (mint ARXQyuFAPfQLE7mtUrT1FP6zkBgRPxddjXaPLKpT3g4d). The first distribution pays a one-time vault rent top-up, so it lands slightly below Pump's distributable estimate.
