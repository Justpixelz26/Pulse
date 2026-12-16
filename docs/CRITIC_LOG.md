# CRITIC_LOG.md

Review passes run against the actual implementation, with evidence. Roles: Design (rendered screenshots at 375–1440 px compared against the approved mockups), Functional (Playwright), Blockchain (SDK source and instruction tests), Economic (simulation), Security (code review, audit, API tests), Performance, Integration.

| Iteration | Critic | Issue | Severity | Fix | Verification | Retest |
|---|---|---|---|---|---|---|
| 1 | Functional (engine) | INITIALIZING -> ACTIVE/MIGRATING threw InvalidTransitionError on first tick | High | Engine always passes INITIALIZING -> MONITORING first | unit test `token engine` suite | Pass |
| 1 | Reliability (DB) | pg Pool had no 'error' listener; a server-killed idle connection crashed the process (seen when test DB was dropped) | Critical | `pool.on('error')` handler in createPool | db test run, no unhandled error | Pass |
| 1 | Blockchain | DB regex accepted 43-char strings that aren't valid 32-byte keys; worker hit "Invalid public key input" | Medium | Worker degrades to STALE_DATA safely; registration API must validate with `new PublicKey()` (added in web API) | worker run log | Pass |
| 1 | Reliability | RPC outage (both endpoints down): verify failover + backoff + no execution | High | none needed — 5 attempts rotating endpoints, engine -> STALE_DATA, nothing executed | live worker run with dead RPCs | Pass |
| 1 | Reliability | Runtime cache key compared object identity, so every tick rebuilt the engine and re-ran recovery | High | cache keyed by serialised config | code review + worker run (single "runtime ready") | Pass |
| 1 | Reliability | Bundled worker looked for migrations in the wrong folder | High | MIGRATIONS_DIR / dist/migrations resolution, copied at build | worker boot log "migrations applied" | Pass |
| 2 | Economic | Policy proposed buybacks the risk layer then rejected (inventory cap, daily limit): up to 1,719 rejected ops per 7-day sim, which in production = a flood of risk events and wasted RPC | High | Policy now sizes to remaining inventory room and remaining daily limit; burns (if configured) when at cap | `policy inventory + burns` tests; simulation rejections 0 across 136 runs | Pass |
| 2 | Economic | Buyback-only treasuries hit the inventory cap within hours on active tokens; after that SOL sits idle unless burns or post-graduation LP are enabled | Medium | Documented in SIMULATION_REPORT; default strategy routes inventory into LP after graduation | simulation tables | Documented |
| 3 | Functional | Terminal and token pages overflowed by 14px at 375px (grid children sized to min-content) | High | `grid-cols-1 min-w-0` on columns, `minmax(0,1fr)` in feed rows | Playwright overflow tests at 6 widths × 6 pages | Pass |
| 3 | Functional | Explore table overflowed the page at 1024px (sr-only header escaped the scroll box) | Medium | table only from 1280px (cards below), scroll wrapper `relative` | Playwright overflow test | Pass |
| 3 | Design | Hamburger button showed on desktop: unlayered `.btn` beat Tailwind's `md:hidden` | High | component classes moved into `@layer components` | screenshot 1440 | Pass |
| 3 | Design | Hero: 200px of dead space between buttons and heartbeat pushed the treasury strip below the fold | Medium | tightened hero rhythm; heartbeat overlaps upward on desktop only | screenshot 1440×900 | Pass |
| 3 | Design | Tiny prices rendered as `3.377e-8 SOL` in header and chart axis | Medium | subscript-zero formatter (0.0₇3377) shared by UI and chart | screenshot + unit check | Pass |
| 3 | Design | Small amounts (network fees) rounded to "0 SOL" | Medium | adaptive decimals for sub-0.01 SOL | screenshot | Pass |
| 3 | Design | Decorative candle backdrop stretched into tall bars behind text on mobile | Low | backdrop hidden below 768px | screenshot 390 | Pass |
| 3 | Design | Token page: chart panel stretched to sidebar height, leaving a large empty block | Medium | `items-start` on the two-column grid | screenshot | Pass |
| 3 | Economic | Scroll-transition illustration drifted upward, implying positive performance | Medium | sine envelope pins both ends to the midline; labelled "Illustration only" | screenshot | Pass |
| 3 | Data integrity | Explore volume and candle volume counted treasury trades as organic volume | High | volume excludes `is_treasury` trades in list query and candle builder | code review + docs | Pass |
| 3 | Data integrity | `getToken` joined `ec.*` after `t.*`, so a token with no engine config came back with `mint = null` | High | select order `ec.*, t.*` | QA DB token page renders | Pass |
| 3 | Reliability | Worker /health returned 503 during the first slow tick after boot | Low | 3-minute start grace reported as `starting` | worker run | Pass |
| 4 | Security | `pnpm audit --prod`: 11 advisories (7 high), all transitive via Solana/Anchor | High | pnpm overrides: toml ≥5.0.1, stream-json ≥3.6.0, uuid ≥11.1.1; 65 unit tests and worker build re-run | `pnpm audit` → 1 left | Partly |
| 4 | Security | `bigint-buffer ≤1.1.5` (via @solana/spl-token): no patched version exists | High (low exploitability: reads only our own RPC responses) | Accepted and documented; watch upstream | — | Open |
| 4 | Security | Admin endpoints: auth, same-origin, rate limiting | Critical if missing | scrypt hash + HMAC session, SameSite=Strict, Origin check, 5 attempts per 15 min, audit log | Playwright api.spec (401, 403, 429) | Pass |
| 2 | Blockchain | Creator fees accrue per *creator*, not per mint, so a shared treasury can't attribute fees to tokens | High | One dedicated treasury wallet per token, drawn from a pool of keys generated on the VPS | SDK `creatorVaultPda(creator)` | Pass |
| 2 | Blockchain | v3 trades leave creator fees on the curve, and a plain collect misses them | High | Each mint's permissionless `sweepCreatorFeeInstruction` goes first in the collect transaction | SDK README + code | Pass (devnet run pending) |
| 2 | Blockchain | The mockup implied liquidity provision before graduation; the bonding curve has no LP | High | LP gated to a validated PumpSwap pool in both policy and risk layer; copy corrected | unit test `rejects LP pre-graduation` | Pass |
| 2 | Blockchain | A transfer to a dead address isn't a burn | Medium | Burns use `createBurnCheckedInstruction`; ledger refuses a BURN entry that increases tokens | treasury tests | Pass |
| 2 | Design | Mockup copy promised "price stability", showed fabricated figures and an Engine Activity feed with a buy then sell of 0.32/0.31 SOL (reads as wash trading), and listed Ember/QGene/Hive as Pulse tokens | High | Layouts kept; copy rewritten; every figure from the backend or "—" with a state label; the engine can never place a sell; no example tokens | screenshots | Pass |
| 5 | Performance | Home first load: chart and wallet libraries kept off the home route (wallet adapter only on /launch, lightweight-charts only in terminal/token client chunks) | Medium | route-level splitting | `next build` output | Pass |
| 5 | Performance | Worker RPC usage: per token per 15s tick, about 8–12 reads plus 1 per new signature | Low | documented; incremental signature cursors | worker code review | Pass |
| 6 | Integration | Full chain path (launch → fee accrual → claim → buyback on devnet) couldn't run: the sandbox has no Solana RPC access | Blocker (environment) | Everything up to the RPC boundary is tested; the devnet run is the first VPS step in DEPLOYMENT.md | — | Open |

## Remaining limitations

See KNOWN_LIMITATIONS.md. The two open items are the devnet end-to-end run and the unpatched `bigint-buffer` advisory.
