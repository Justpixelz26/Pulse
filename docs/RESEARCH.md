# RESEARCH.md — protocol findings (verified 12 Dec 2026)

Everything Pulse does on chain is built with the official `@pump-fun/pump-sdk`. Facts below were read from the SDK source and README shipped in the npm tarball, not from memory or blog posts. Third-party articles are used only for fee percentages, and the engine reads the live fee config from chain rather than trusting them.

## Sources

| Source | What it established |
|---|---|
| `@pump-fun/pump-sdk@4.3.1` (npm, published by pump-fun; README + `src/`) | Program IDs, PDAs, `create_v2`, creator-fee collection, sweeps, fee sharing, bonding-curve layout, PumpSwap (now the `/swap` subpath) |
| `@pump-fun/pump-swap-sdk@2.2.0` | Superseded: README says it is folded into `@pump-fun/pump-sdk/swap` with an unchanged API |
| https://t.me/s/pump_tech_updates/17 (Pump tech updates channel) | Which pools receive creator fees: non-completed curves and canonical PumpSwap pools created by `migrate` |
| BloFin Academy, "Pump.fun Fees Explained" (23 Sep 2026), citing pump.fun/docs/fees updated 20 May 2026 | Bonding curve 1.25% per trade (0.30% creator, 0.95% protocol); 0.015 SOL graduation fee; free coin creation; tiered PumpSwap fees |
| BloFin Academy, "PumpSwap Fee Tiers Explained" (29 Sep 2026) | PumpSwap tiers start at 1.25% just after graduation and fall by market cap |
| https://scarab.meme (fetched 12 Dec 2026) | Reference project, see below |
| Historical candles: StalkChain `fomo_token_candles` for RAGEPROMPT (`AShuGx4…pump`) | The one real dataset in the simulation report |

## Verified capabilities

| Capability | Verified how | Used in |
|---|---|---|
| Program IDs: Pump `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`, PumpSwap `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA`, Pump fees `pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ` | SDK `src/sdk.ts` constants; asserted in `tests/unit/blockchain.test.ts` | `packages/blockchain/src/pump.ts` |
| Token creation: `PUMP_SDK.createV2Instruction({ mint, name, symbol, uri, creator, user, mayhemMode })`, or `createV2AndBuyV2Instructions` for create + first buy | SDK source; offline instruction built in a unit test, which checks the program ID, that `mint` and `user` sign, and that the treasury (`creator`) is an argument and does not sign | `buildLaunchInstructions` |
| `creator` is separate from the paying `user`, so a launch can name the token's Pulse treasury as creator while the launcher's wallet pays and signs | SDK signature + unit test | launch flow |
| Creator fee rate isn't user-configurable for SOL-quoted coins: `creatorFeeBps` is ignored on SOL/USDC quotes and changes only through `admin_cto` | SDK README "Configurable creator fee" | Launch form exposes no fee rate |
| Fee collection: `OnlinePumpSdk.collectCoinCreatorFeeInstructions(creator, feePayer)` collects from both the Pump creator vault and the PumpSwap creator vault | SDK `onlineSdk.ts` | `buildCollectFeeInstructions` |
| v3 trades leave creator fees on the curve until a permissionless `sweepCreatorFeeInstruction` runs, and vault balances don't see un-swept fees | SDK README "v3 bonding-curve trades, fee buckets and sweeps" | Pulse sweeps each mint before collecting |
| Claimable balance: `getCreatorVaultBalanceBothPrograms(creator)` | SDK source | worker treasury read |
| Creator vaults are per creator, not per mint | PDA derivation `creatorVaultPda(creator)` | **One treasury wallet per token**, so fees can be attributed |
| Bonding curve account: virtual/real reserves, `complete`, `creator`, `quoteMint`, `creatorFee` bucket | SDK `state.ts` | `readMarket`, launch confirmation |
| Graduation: `complete === true`, then the canonical pool is `canonicalPumpPoolPda(mint)` | SDK `pda.ts` | `readMarket` validates the pool's owner program, base mint and WSOL quote |
| PumpSwap buy: `OnlinePumpAmmSdk.swapSolanaState` + `PUMP_AMM_SDK.buyQuoteInput` | SDK swap source | post-graduation buybacks |
| Curve buy: `buyExactQuoteInV3Instructions` + `getBuyV3TokenAmountFromQuoteAmount` | SDK source | pre-graduation buybacks |
| Liquidity: `liquiditySolanaState` → `depositQuoteInput` (gives `lpToken`) → `depositInstructions` | SDK swap source | LP deposits |
| `create_v2` coins are Token-2022; the token program is read from the mint's owner | SDK defaults + `mintTokenProgram()` | burns, balances |
| Burn: `createBurnCheckedInstruction` from `@solana/spl-token` against the mint's real token program | spl-token API | real burns only |
| Fee sharing (`updateFeeShares`) can be set **once only** and then locks | SDK README "One-Time Creator Reward Distribution Policy" | Not used: the treasury is the sole creator |

## Reference project: Scarab

Scarab is a BSC token launched through Flap. It is not on Solana or Pump.fun. A 2% transfer tax goes to a treasury: about 50% funds trades "every second", 30% buyback-and-burn and 20% operations. The site had not launched and showed zeros, with no stated caps, bounds or risk disclosures.

What Pulse adapts: a treasury funded by protocol fees, with a public split between buybacks, operations and reserve, and a live public feed of treasury actions.

What Pulse rejects: trading every second to keep a chart moving. With no informational reason to trade, that is volume generation. Pulse has no waiting period between operations (the owner removed it); each move must still pass the budget, impact, share and inventory limits. It sells only by rule (a slice when the price is well above the treasury's average cost, or inventory above its cap), requires a real price move between any treasury buy and sell (a sale 50%+ above the last buy, a rebuy 5%+ below the last sale; no timer), and labels every treasury trade separately from organic volume.

## Pre- and post-graduation reality

- Bonding curve: the curve is not an AMM. There is no LP to provide, so "liquidity provision" before graduation would be false. Pulse can only buy back.
- PumpSwap: the canonical pool accepts two-sided deposits. Pulse deposits SOL together with tokens it already holds. It never buys tokens just to deposit them.

## Unresolved limitations

1. **No Solana RPC from the build sandbox.** The sandbox blocks every Solana RPC host, so nothing was sent to devnet or mainnet, and devnet deployment of the Pump programs wasn't confirmed live. Every instruction is built with the official SDK, and offline construction is unit-tested. Live devnet runs are the first step on the VPS (see DEPLOYMENT.md).
2. **Metadata upload.** Pump.fun's own IPFS upload endpoint isn't part of the SDK, so Pulse hosts token metadata JSON and logos itself (`/api/metadata/<mint>`, `/api/images/<mint>`).
3. **Helius.** Standard Solana JSON-RPC methods work against any Helius endpoint. The worker polls, with failover across endpoints, rather than holding a WebSocket. Helius enhanced WebSockets would cut latency, and that work isn't done yet.
4. **PumpSwap fee tiers.** These are read through the SDK from the on-chain `FeeConfig`. The simulation uses a flat 1.25% as a conservative stand-in.
5. **Pump-fun SDK ESM build.** It named-imports `BN` from CommonJS Anchor, which breaks under native Node ESM. The worker is bundled to CJS with esbuild, and the web app lets Turbopack bundle the SDK.
