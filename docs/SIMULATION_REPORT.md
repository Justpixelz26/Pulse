# SIMULATION_REPORT.md

Reproduce with `pnpm simulate docs/simulation`. Runs are deterministic: synthetic scenarios use fixed seeds. Full tables are in `docs/simulation/results-tables.md` and raw metrics in `docs/simulation/simulation-results.json` (136 runs: 8 scenarios × cost sets × 2 funding levels × 4 strategies).

The simulator calls the **same** `planNextOperation` and `evaluateRisk` the live engine uses. Only execution is modelled.

## Data

| Scenario | Type | Steps |
|---|---|---|
| RAGEPROMPT (`AShuGx4…pump`), real 5-minute candles in USD, 12 Dec 2026 | **Historical** (StalkChain/provider data) | 28 (sparse: buckets without trades are omitted) |
| Low volume (curve), high volume (graduated), rapid decline −95%, highly volatile, never graduates, graduates on day 2, two active days then five idle | **Synthetic**, labelled in every table | 2,016 (7 days × 5 min) |

Only one real dataset could be pulled from inside the sandbox, which has no Solana RPC access, and its graduation time isn't in the data. That run therefore treats the token as on the curve throughout, so LP is never exercised on it. Longer, per-trade historical replays are listed as remaining work.

## Assumptions

- Liquidity per side = market cap × a ratio. The historical run uses 0.0867, observed for this same token on the same fetch (liquidity $20,773 at a $239,695 market cap). Synthetic runs use 0.15 (0.12 on the curve), derived from Pump.fun curve constants: 30 SOL virtual / 1,073M virtual tokens at start, and about 411 SOL market cap when the curve completes.
- Creator fee income = volume × 0.30%. Treasury buys pay a 1.25% venue fee plus constant-product slippage.
- Network fee per transaction: 15,000 lamports ("standard") or 150,000 lamports ("expensive"). The expensive set also charges 0.02 SOL a day of operating cost. USD run: $0.003 per transaction and $0.40 a day.
- Funding: either fees only, or seeded with 2 SOL ($400 for the USD run) at the start.
- Counterfactual price: the historical price raised by the treasury's own estimated impact, with 30% of that impact decaying each step. **This is not a forecast.** Real traders react to treasury buys; a replay can't show how.
- LP positions are marked with constant-product value, sqrt(p₁/p₀), so impermanent loss is counted. LP fee income is ignored, which is conservative.
- Fees accrue as volume happens. In reality they are claimed in batches, which delays spending.

## Results (standard costs, fees-only funding)

| Scenario | Fees collected | Default strategy: bought back / LP | End value vs fees | Max drawdown | Max impact |
|---|---|---|---|---|---|
| RAGEPROMPT (historical, USD) | $3,883 | $359 / – | $4,254 vs $3,883 | 0% | 1.47% |
| Low volume | 0.133 SOL | nothing: below the minimum useful operation | 0.133 SOL | 0% | – |
| High volume | 41.3 SOL | 10.6 / 10.4 SOL | 40.6 SOL | 1.4% | 0.05% |
| Rapid decline −95% | 2.12 SOL | 0.83 / 0.80 SOL | **1.07 SOL (−50%)** | 23.3% | 0.56% |
| Graduates | 9.18 SOL | 3.66 / 3.67 SOL | 9.22 SOL | 1.4% | 0.19% |
| Never graduates | 0.85 SOL | 0.33 SOL / – | 0.65 SOL | 2.4% | 0.75% |
| Inactive after day 2 | 1.55 SOL | 0.61 / 0.60 SOL | 1.41 SOL | 12.1% | 0.05% |

The historical row's end value includes the counterfactual mark-up of tokens bought back during a sharp rally. Don't read it as profit: the replay can't know whether that rally would have happened, or held, with Pulse buying into it.

## Findings

1. **Low-volume tokens can't sustain the engine.** About 0.13 SOL of fees a week never clears the 0.02 SOL minimum operation plus the 0.25 SOL reserve. With "expensive" costs, operating expenses exceed fee income (sustainability 0.9×). Many Pump.fun tokens are in this bucket.
2. **Buybacks into a decline lose treasury value.** In the −95% scenario, buyback-only lost 25% of treasury value, and the aggressive strategy lost 50%. Buybacks don't protect price. The risk limits cap the rate of loss, not the direction.
3. **The inventory cap binds fast on active tokens.** In early runs the policy proposed up to 1,719 operations a week that the risk layer then rejected. The policy now sizes buys to the remaining inventory room and the remaining daily limit, so 0 of 136 runs proposed a rejected operation. Once at the cap, buybacks stop unless burns or post-graduation LP are on, and SOL accumulates.
4. **Cost per unit deployed:** about 1.3–1.5% for buybacks (dominated by the venue fee) and about 0.7% for LP. Network fees are negligible at standard settings.
5. **Price impact stays under the 1.5% cap per operation by construction.** The aggressive 5% cap gave larger single moves (up to 4.3% on the thin historical market) without buying more in total, because the inventory cap still binds.
6. **LP carries impermanent loss.** It cut LP value by about 27% in the decline scenario (0.80 SOL in, 0.58 SOL value).

## Recommendation

Keep the defaults: 15-minute interval, 0.5 SOL per-operation cap, 1.5% impact cap, 40/40/10/10 allocation. Run simulation mode on devnet for at least a week before any live authorization. Before going live on mainnet, add per-token minimum-volume gating so dust-volume tokens stay in monitoring mode and their fees accumulate instead of being spent.

## Inventory sales (added 2026-12-12)

The default strategy now manages inventory by rule: it sells a 10% slice once inventory is worth 50%+ more than its average cost, trims anything above the 5% inventory cap, requires a real price move between a buy and a sell (originally a 6-hour cooldown; now a price gap, see below), and stops buying while a take-profit sale is due (it doesn't chase a run-up). The table compares it with the same strategy set to never sell (standard costs, seeded treasury; full numbers in `docs/simulation/`).

| Scenario | Sales | End value, sells by rule | End value, never sells |
| --- | --- | --- | --- |
| Pumps then fades, never graduates | 3 | 2.678 SOL | 2.674 SOL |
| Bonding curve → graduation on day 2 | 10 | 11.115 SOL | 11.503 SOL |
| Low volume / high volume / rapid decline / volatile / inactive | 0 | identical | identical |
| RAGEPROMPT (real, 6 h of an 80× pump) | 0 | $4,592 | $4,867 |

What this shows, honestly:
- Sales are rare. They need a real profit on a position big enough to sell (proceeds above the 0.02 SOL minimum). After graduation, liquidity deposits absorb most inventory, so there is little left to sell.
- Selling into a rally that keeps going costs upside (graduates, RAGEPROMPT); selling before a fade helps (never graduates). Neither is a forecast. The rule exists to turn some of a paper gain back into SOL for later buybacks, not to time the market.
- RAGEPROMPT ends lower because after its first buy the price passed the take-profit line within minutes, so the engine stopped buying and was still inside its 6-hour cooldown when the data (6 hours long) ended. Never-sells kept buying higher and the data stops at the top.
- An earlier version paused buying whenever the position was "in profit", even when it was too small to sell; it could stall. Buying now pauses only when a sale is actually due (unit-tested).

### Update: price gap instead of a cooldown (2026-12-12)

The 6-hour round-trip cooldown was replaced with a price gap at the owner's request: a take-profit sale needs the price 50%+ above the treasury's last buy, and a buy after a sale needs it 20%+ below that sale (lowered to 5% the same day, at the owner's request). There is no timer. On Dec 14 2026 the owner also removed the 15-minute operation interval; the engine can act on any 15-second check. Regenerated numbers are in `docs/simulation/`.
