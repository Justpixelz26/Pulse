# ARCHITECTURE.md

```
 Browser ──► Vercel (apps/web) ──────────────┐        ┌──────────── VPS (apps/worker, Docker) ───────────┐
   │  pages + read API + launch prepare/confirm│        │ per token, every TICK_MS:                        │
   │  admin (auth, audit)                      ▼        │  observe  readMarket (curve / validated pool)     │
   │                                  Supabase Postgres ◄─┤  index    trades + treasury txs → ledger, candles│
   │  wallet signs launch tx                 (pulse.*)  │  reconcile ledger vs on-chain balances           │
   └──► Solana RPC ◄────────────────────────────────────┤  claim    creator fees (sweep + collect)         │
                                                       │  plan     policy (same code as simulation)       │
                                                       │  risk     evaluateRisk (execution layer)         │
                                                       │  execute  build → simulate → [LIVE] send → confirm│
                                                       │  health   :8787/health, heartbeat, uptime        │
                                                       └───────────────────────────────────────────────────┘
```

## Separation of concerns

- **Observation** (`blockchain/readMarket`, worker `indexer`) only reads.
- **Decision** (`market-engine/policy`) is pure: same inputs give the same plan and the same idempotency key.
- **Risk** (`market-engine/risk`) runs inside the `Executor`. Nothing reaches the network without passing it.
- **Execution** (`blockchain/gateway`) is the only holder of a treasury signer.
- **Accounting** (`treasury/ledger`) is derived from confirmed transactions' pre/post balances, keyed by (signature, kind, leg).
- **Presentation** (`apps/web`) reads the database only. It never signs and never holds keys.

## Engine state machine

INITIALIZING → MONITORING ⇄ SIMULATION ⇄ ACTIVE, with side states INSUFFICIENT_FUNDS, STALE_DATA and MIGRATING. PAUSED and ERROR are sticky: only an operator resume leaves them. Illegal transitions throw. Every transition is written to `pulse.engine_events` and `pulse.engine_states`. After a restart the engine never resumes straight into ACTIVE; it re-observes first.

## Money

All amounts are `bigint` lamports or raw token units, `BIGINT` in Postgres. Prices are `NUMERIC(38,0)` scaled by 1e9. Floats appear only in display formatting and in the simulator's input parsing of provider candles.

## Transaction safety

1. The idempotency key is a hash of (mint, kind, time window). `insertIfAbsent` is atomic, so a duplicate event becomes `DUPLICATE`.
2. Any SUBMITTED or UNCERTAIN operation for a mint blocks new operations on that mint.
3. A send error or unknown confirmation becomes UNCERTAIN and the engine goes to ERROR. On restart, `recover()` reads the signature status. A transaction is marked FAILED only once its blockhash is at least 150 blocks past expiry and the transaction isn't on chain. Nothing is ever resent.
4. LIVE needs `EXECUTION_MODE=LIVE` and `LIVE_TRADING_AUTHORIZED` on the VPS, plus a per-token LIVE mode set in admin with typed confirmation. Mainnet also needs `MAINNET_AUTHORIZED`.

## Custody

`TreasuryCustody` has a custodial wallet implementation, with one generated keypair per token stored on the VPS, mode 0600. An audited on-chain treasury program can implement the same interface later.

## Launch flow

The browser generates the mint keypair and keeps it in sessionStorage. `/api/launch/prepare` validates input, stores the logo and metadata, assigns a pool treasury, builds `create_v2` with the treasury as creator and simulates it. The wallet signs and sends. `/api/launch/confirm` checks on chain that the curve exists and its creator equals the treasury. A retry reuses the same mint, so a duplicate token is impossible.
