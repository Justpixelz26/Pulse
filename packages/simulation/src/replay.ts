/**
 * Historical / scenario replay of the Pulse engine.
 *
 * The SAME policy (planNextOperation) and risk checks (evaluateRisk) the live
 * engine uses decide every operation here. Only execution is simulated.
 *
 * Market model (stated assumptions, see SIMULATION_REPORT.md):
 *  - Each step is one candle: close price, quote volume.
 *  - Liquidity per side = market cap * liquidityRatio (constant-product pool).
 *  - Creator fees = volume * creatorFeeBps.
 *  - Treasury buys pay the venue fee and constant-product slippage.
 *  - Counterfactual price = historical price * (1 + residual impact); the
 *    treasury's impact decays each step. This is a crude estimate, not a
 *    prediction: other traders would have reacted.
 *
 * Units are abstract integer "quote units" (lamports for SOL scenarios,
 * nano-USD for the USD-quoted historical dataset).
 */
import {
  DEFAULT_POLICY,
  DEFAULT_RISK,
  evaluateRisk,
  planNextOperation,
  type PolicyConfig,
  type RiskConfig,
} from "@pulse/market-engine";
import { applyBps, type MarketObservation, type TradeRef, type TreasurySnapshot } from "@pulse/shared";

export interface Step {
  t: number; // unix seconds
  price: number; // quote per whole token (display float; converted to integers immediately)
  volume: number; // quote units traded in the step (float input)
}

export interface Scenario {
  id: string;
  label: string;
  synthetic: boolean;
  source: string;
  quoteUnit: "SOL" | "USD";
  /** integer units per 1 quote (1e9 for both lamports and nano-USD) */
  unitScale: number;
  stepSeconds: number;
  supply: number; // whole tokens
  steps: Step[];
  /** market cap (in quote) at which the curve completes; null = never graduates in this data */
  graduationMcap: number | null;
  liquidityRatio: number; // liquidity per side / market cap
}

export interface CostAssumptions {
  creatorFeeBps: number; // share of volume paid to the creator (treasury)
  venueFeeBps: number; // total trading fee paid by the treasury when it buys
  networkFeeUnits: bigint; // per transaction, incl. priority fee
  /** Fixed operating cost charged per day (infra), quote units. */
  dailyOpexUnits: bigint;
  impactDecayBps: number; // share of residual impact that survives each step
}

export interface Strategy {
  id: string;
  label: string;
  policy: PolicyConfig;
  risk: RiskConfig;
  enabled: boolean; // false = baseline (fees accumulate, nothing executed)
}

export interface Metrics {
  steps: number;
  operations: number;
  rejected: number;
  feesCollected: string;
  buybackSpent: string;
  liquidityDeployed: string;
  networkFees: string;
  tradingFees: string;
  slippageCost: string;
  opex: string;
  tokensAcquired: string;
  /** Rule-based inventory sales: count, tokens sold and SOL received (net of venue fees). */
  sells: number;
  tokensSold: string;
  sellProceeds: string;
  inventoryEnd: string;
  treasuryEnd: string; // quote balance
  treasuryMin: string;
  inventoryValueEnd: string; // mark-to-market at final counterfactual price
  lpValueEnd: string; // LP position marked with constant-product value (incl. impermanent loss), fees earned excluded
  totalValueEnd: string;
  maxDrawdownBps: number; // of total treasury value
  maxPriceImpactBps: number;
  avgPriceImpactBps: number;
  finalPriceDeviationBps: number; // counterfactual vs historical at the end
  /** The buyback bucket had money owed but the treasury was at its minimum reserve. */
  depleted: boolean;
  rejectionReasons: Record<string, number>;
  costPerUnitDeployedBps: number; // (network+trading+slippage) / deployed
  sustainability: number; // fee income / (all costs + opex); >1 means fees cover running costs
}

const BPS = 10_000n;

function isqrtBig(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

function toUnits(x: number, scale: number): bigint {
  if (!Number.isFinite(x) || x < 0) return 0n;
  return BigInt(Math.round(x * scale));
}

export function runReplay(sc: Scenario, st: Strategy, costs: CostAssumptions, initialTreasury: bigint): Metrics {
  const scale = sc.unitScale;
  let treasury = initialTreasury;
  let inventory = 0n;
  const lpPositions: { value: bigint; priceE9: bigint }[] = [];
  const lpValue = (p: bigint) => lpPositions.reduce((a, x) => a + (x.priceE9 > 0n ? (x.value * isqrtBig((p * 1_000_000_000_000n) / x.priceE9)) / 1_000_000n : 0n), 0n);
  let residualImpactBps = 0; // counterfactual price uplift from treasury buys
  let lastOpAt: number | undefined;
  let lastBuy: TradeRef | undefined;
  let lastSell: TradeRef | undefined;
  let graduated = false;
  const m = {
    ops: 0,
    rejected: 0,
    fees: 0n,
    bb: 0n,
    sells: 0,
    sold: 0n,
    proceeds: 0n,
    lp: 0n,
    net: 0n,
    trade: 0n,
    slip: 0n,
    opex: 0n,
    acquired: 0n,
    min: initialTreasury,
    peakValue: 0n,
    maxDD: 0,
    maxImpact: 0,
    impactSum: 0,
    depleted: false,
    reasons: {} as Record<string, number>,
  };
  const bucketSpent = { buyback: 0n, liquidity: 0n };
  let collected = 0n;
  let spent24: { t: number; amt: bigint }[] = [];
  let lastPrice = 0;
  let cfPriceE9 = 0n;

  for (const step of sc.steps) {
    const nowMs = step.t * 1000;
    const histPrice = step.price;
    lastPrice = histPrice;
    const mcap = histPrice * sc.supply;
    if (!graduated && sc.graduationMcap !== null && mcap >= sc.graduationMcap) graduated = true;

    // Fee income from this step's real volume.
    const fee = applyBps(toUnits(step.volume, scale), costs.creatorFeeBps);
    treasury += fee;
    collected += fee;
    m.fees += fee;

    // Opex accrues per step.
    const opex = (costs.dailyOpexUnits * BigInt(sc.stepSeconds)) / 86_400n;
    treasury -= opex;
    m.opex += opex;

    // Counterfactual price.
    residualImpactBps = Math.floor((residualImpactBps * costs.impactDecayBps) / 10_000);
    const priceE9 = toUnits(histPrice, scale) * BigInt(10_000 + residualImpactBps) / BPS; // units per whole token
    cfPriceE9 = priceE9;
    const quoteLiq = toUnits(mcap * sc.liquidityRatio, scale);
    const baseLiq = quoteLiq > 0n && priceE9 > 0n ? (quoteLiq * 1_000_000n) / priceE9 : 0n;

    const obs: MarketObservation = {
      mint: sc.id,
      observedAt: nowMs,
      slot: step.t,
      venue: graduated ? "PUMPSWAP" : "BONDING_CURVE",
      priceLamportsPerTokenE9: priceE9,
      quoteLiquidity: quoteLiq,
      baseLiquidity: baseLiq,
      bondingCurveComplete: graduated,
      poolAddress: graduated ? "simulated-pool" : undefined,
    };
    const snap: TreasurySnapshot = { availableLamports: treasury > 0n ? treasury : 0n, reservedLamports: 0n, claimableCreatorFees: 0n, tokenInventory: inventory };
    spent24 = spent24.filter((x) => nowMs - x.t < 86_400_000);
    const spentLast24h = spent24.reduce((a, x) => a + x.amt, 0n);

    if (st.enabled) {
      // Average-cost basis of what's held now (sales don't change the average).
      const inventoryCostLamports = m.acquired > 0n ? (m.bb * inventory) / m.acquired : 0n;
      const op = planNextOperation(
        { now: nowMs, observation: obs, treasury: snap, lastOperationAt: lastOpAt, bucketSpent, totalCollected: collected, spentLast24h, inventoryCostLamports, lastBuy, lastSell },
        st.policy,
        st.risk,
      );
      if (!op) {
        const spendable = snap.availableLamports - st.risk.minReserve;
        const wanted = applyBps(collected, st.policy.allocation.buybackBps) - bucketSpent.buyback;
        if (wanted >= st.policy.minOperationLamports && spendable < st.policy.minOperationLamports) m.depleted = true;
      } else {
        const d = evaluateRisk(op, { now: nowMs, paused: false, observation: obs, treasury: snap, spentLast24h, lastBuy, lastSell }, st.risk);
        if (!d.approved) {
          m.rejected++;
          for (const v of d.violations) m.reasons[v] = (m.reasons[v] ?? 0) + 1;
        }
        else {
          m.ops++;
          lastOpAt = nowMs;
          treasury -= costs.networkFeeUnits;
          m.net += costs.networkFeeUnits;
          if (op.kind === "BUYBACK") {
            const venueFee = applyBps(op.quoteAmount, costs.venueFeeBps);
            const into = op.quoteAmount - venueFee;
            // constant product fill
            const out = baseLiq > 0n ? (baseLiq * into) / (quoteLiq + into) : 0n;
            const fairOut = priceE9 > 0n ? (into * 1_000_000n) / priceE9 : 0n;
            const slipUnits = fairOut > 0n ? ((fairOut - out) * priceE9) / 1_000_000n : 0n;
            treasury -= op.quoteAmount;
            inventory += out;
            m.acquired += out;
            m.bb += op.quoteAmount;
            m.trade += venueFee;
            m.slip += slipUnits > 0n ? slipUnits : 0n;
            bucketSpent.buyback += op.quoteAmount;
            spent24.push({ t: nowMs, amt: op.quoteAmount });
            const impact = quoteLiq > 0n ? Number(((quoteLiq + into) * (quoteLiq + into) * BPS) / (quoteLiq * quoteLiq) - BPS) : 0;
            m.maxImpact = Math.max(m.maxImpact, impact);
            m.impactSum += impact;
            residualImpactBps += impact;
            if (out > 0n) lastBuy = { quote: op.quoteAmount, base: out };
          } else if (op.kind === "INVENTORY_SELL") {
            const baseIn = op.baseAmount > inventory ? inventory : op.baseAmount;
            // constant product fill, venue fee taken from the proceeds
            const gross = baseLiq > 0n ? (quoteLiq * baseIn) / (baseLiq + baseIn) : 0n;
            const venueFee = applyBps(gross, costs.venueFeeBps);
            const proceeds = gross - venueFee;
            const fair = (baseIn * priceE9) / 1_000_000n;
            treasury += proceeds;
            inventory -= baseIn;
            m.sells++;
            m.sold += baseIn;
            m.proceeds += proceeds;
            m.trade += venueFee;
            m.slip += fair > gross ? fair - gross : 0n;
            // Proceeds go back to the buyback budget.
            bucketSpent.buyback = bucketSpent.buyback > proceeds ? bucketSpent.buyback - proceeds : 0n;
            const drop = baseLiq > 0n ? Number(BPS - (baseLiq * baseLiq * BPS) / ((baseLiq + baseIn) * (baseLiq + baseIn))) : 0;
            m.maxImpact = Math.max(m.maxImpact, drop);
            residualImpactBps -= drop;
            if (baseIn > 0n) lastSell = { quote: gross, base: baseIn };
          } else if (op.kind === "LP_DEPOSIT") {
            const baseIn = op.baseAmount > inventory ? inventory : op.baseAmount;
            treasury -= op.quoteAmount;
            inventory -= baseIn;
            // Constant-product LP position: both sides at deposit; value moves with sqrt(price ratio) (impermanent loss).
            lpPositions.push({ value: op.quoteAmount * 2n, priceE9 });
            m.lp += op.quoteAmount;
            bucketSpent.liquidity += op.quoteAmount;
            spent24.push({ t: nowMs, amt: op.quoteAmount });
          }
        }
      }
    }

    if (treasury < m.min) m.min = treasury;
    const invValue = (inventory * priceE9) / 1_000_000n;
    const value = treasury + invValue + lpValue(priceE9);
    if (value > m.peakValue) m.peakValue = value;
    if (m.peakValue > 0n) {
      const dd = Number(((m.peakValue - value) * BPS) / m.peakValue);
      if (dd > m.maxDD) m.maxDD = dd;
    }
  }

  const invValueEnd = (inventory * cfPriceE9) / 1_000_000n;
  const costs_ = m.net + m.trade + m.slip;
  const deployed = m.bb + m.lp;
  return {
    steps: sc.steps.length,
    operations: m.ops,
    rejected: m.rejected,
    feesCollected: m.fees.toString(),
    buybackSpent: m.bb.toString(),
    liquidityDeployed: m.lp.toString(),
    networkFees: m.net.toString(),
    tradingFees: m.trade.toString(),
    slippageCost: m.slip.toString(),
    opex: m.opex.toString(),
    tokensAcquired: m.acquired.toString(),
    sells: m.sells,
    tokensSold: m.sold.toString(),
    sellProceeds: m.proceeds.toString(),
    inventoryEnd: inventory.toString(),
    treasuryEnd: treasury.toString(),
    treasuryMin: m.min.toString(),
    inventoryValueEnd: invValueEnd.toString(),
    lpValueEnd: lpValue(cfPriceE9).toString(),
    totalValueEnd: (treasury + invValueEnd + lpValue(cfPriceE9)).toString(),
    maxDrawdownBps: m.maxDD,
    maxPriceImpactBps: m.maxImpact,
    avgPriceImpactBps: m.ops ? Math.round(m.impactSum / m.ops) : 0,
    finalPriceDeviationBps: lastPrice > 0 ? residualImpactBps : 0,
    depleted: m.depleted,
    rejectionReasons: m.reasons,
    costPerUnitDeployedBps: deployed > 0n ? Number((costs_ * BPS) / deployed) : 0,
    sustainability: Number(m.net + m.opex) > 0 ? Number(m.fees) / Number(m.net + m.opex) : Number.POSITIVE_INFINITY,
  };
}

/* ----------------------------------------------------------- strategies */

const scaleRisk = (r: typeof DEFAULT_RISK, f: bigint): typeof DEFAULT_RISK => ({
  ...r,
  maxSpendPerOperation: r.maxSpendPerOperation * f,
  dailySpendLimit: r.dailySpendLimit * f,
  minReserve: r.minReserve * f,
});

export function strategies(unitFactor = 1n): Strategy[] {
  const risk = scaleRisk(DEFAULT_RISK, unitFactor);
  // Simulation replays historical candles; data age is by construction fresh.
  const simRisk = { ...risk, maxDataAgeMs: Number.MAX_SAFE_INTEGER };
  const base = { ...DEFAULT_POLICY, minOperationLamports: DEFAULT_POLICY.minOperationLamports * unitFactor };
  return [
    { id: "baseline", label: "No engine (fees accumulate)", enabled: false, policy: base, risk: simRisk },
    {
      id: "buyback",
      label: "Transparent buybacks only",
      enabled: true,
      policy: { ...base, liquidityEnabled: false, allocation: { buybackBps: 7000, liquidityBps: 0, reserveBps: 2000, operationsBps: 1000 } },
      risk: simRisk,
    },
    { id: "buyback_lp", label: "Buybacks + liquidity + rule-based inventory sales (default)", enabled: true, policy: base, risk: simRisk },
    { id: "no_sell", label: "Buybacks + liquidity, never sells", enabled: true, policy: { ...base, sellEnabled: false }, risk: simRisk },
    {
      id: "aggressive",
      label: "Aggressive (5-min interval, 3× caps, 5% impact)",
      enabled: true,
      policy: { ...base, minIntervalMs: 5 * 60_000, allocation: { buybackBps: 9000, liquidityBps: 0, reserveBps: 500, operationsBps: 500 }, liquidityEnabled: false },
      risk: { ...simRisk, maxSpendPerOperation: simRisk.maxSpendPerOperation * 3n, dailySpendLimit: simRisk.dailySpendLimit * 3n, maxPriceImpactBps: 500, maxTreasuryShareBps: 3000 },
    },
  ];
}
