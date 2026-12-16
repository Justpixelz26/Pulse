# Pulse: existing functionality (preserved by Redesign V2)

This lists what the product does today. Redesign V2 changes presentation only; every item below was kept and is covered by the tests named.

## Pages
| Route | What it does | Data source |
|---|---|---|
| `/` | Hero, platform treasury figures, fee → treasury → capital flow, live terminal preview (Treasury / Activity / Liquidity / Buybacks tabs), engine limits | `platformStats`, `treasuryHistory`, `platformActivity` |
| `/how-it-works` | Three stages, live preview, bonding curve vs PumpSwap behavior, default risk limits (from `@pulse/market-engine`), verification notes | same + `DEFAULT_RISK`, `DEFAULT_POLICY` |
| `/engine` *(new)* | Engine status, treasury and operations totals, per-tick cycle, latest ledger operations, engine state per token | same + `listTokens` |
| `/terminal` | Platform figures, 7-day treasury chart, recent activity, active tokens; token detail: candles (1m–1d), treasury allocation, engine feed, trades with organic/treasury filter | `listTokens`, `/api/tokens/[mint]/activity`, `/api/tokens/[mint]/candles` |
| `/explore` | Search by name/ticker/mint, filters (newest, treasury, volume, active engines), copy contract | `listTokens` |
| `/launch` | 3-step wizard (details, configuration, launch). Wallet-signed Pump.fun `create_v2`; mint keypair stays in the tab; simulation before signing; optional first buy; confirmation polling; idempotent retry | `/api/launch/prepare`, `/api/launch/confirm` |
| `/token/[mint]` | Token header, addresses, chart, trade panel (buy/sell, wallet-signed), treasury, pool position, engine state, fee/buyback/liquidity history, transactions | `/api/trade/*`, `/api/tokens/[mint]/*` |
| `/docs` | Documentation, risks and custody | static |
| `/admin` | Operator login, global/per-token pause, token registration, overview | `/api/admin/*` (session + same-origin checks, rate limiting) |

## API
`/api/health`, `/api/stats`, `/api/tokens`, `/api/tokens/[mint]/activity|candles`, `/api/images/[mint]`, `/api/metadata/[mint]`, `/api/launch/prepare|confirm`, `/api/trade/prepare|balance`, `/api/rpc` (server-side RPC relay, no key in the browser), `/api/admin/login|logout|register|control`.

## Engine (apps/worker, unchanged)
Per token every 15s: read market, index trades and treasury transactions, reconcile ledger with chain, check pause and risk limits, decide (claim fees, buy back, trim inventory, add liquidity, wait), execute and confirm. Simulation by default; LIVE only behind the global gate. Separate mainnet engine gated by `PULSE_MAINNET_OK`.

## Safety properties
No user private keys requested or stored; treasury keys only on the worker; no wash trading or self-trading; every figure is real or shown as "—" with a state.

## Tests
Unit (`tests/unit`), database (`tests/db`, now including platform activity and treasury history), end-to-end (`apps/web/tests/e2e`: every page at 6 widths, navigation, mobile menu, explore filters, terminal, token page, launch wizard, reduced motion, API validation and security headers).
