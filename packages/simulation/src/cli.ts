import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { runReplay, strategies, type CostAssumptions, type Metrics, type Scenario } from "./replay";
import { historicalScenarios, syntheticScenarios } from "./scenarios";

const out = process.argv[2] ?? join(process.cwd(), "simulation-output");
mkdirSync(out, { recursive: true });

const SOL_COSTS: Record<string, CostAssumptions> = {
  standard: { creatorFeeBps: 30, venueFeeBps: 125, networkFeeUnits: 15_000n, dailyOpexUnits: 0n, impactDecayBps: 7_000 },
  expensive: { creatorFeeBps: 30, venueFeeBps: 125, networkFeeUnits: 150_000n, dailyOpexUnits: 20_000_000n, impactDecayBps: 7_000 },
};
const USD_COSTS: Record<string, CostAssumptions> = {
  standard: { creatorFeeBps: 30, venueFeeBps: 125, networkFeeUnits: 3_000_000n /* $0.003 */, dailyOpexUnits: 400_000_000n /* $0.40/day */, impactDecayBps: 7_000 },
};
const FUNDING: Record<string, number> = { "fees only": 0, "seeded 2 SOL / $400": 2 };

interface Row { scenario: Scenario; costKey: string; funding: string; strategy: string; label: string; m: Metrics }
const rows: Row[] = [];

for (const sc of [...historicalScenarios(), ...syntheticScenarios()]) {
  const costs = sc.quoteUnit === "USD" ? USD_COSTS : SOL_COSTS;
  // USD dataset: scale risk caps so "0.5 SOL" caps become "$X" of a comparable order ($100 per op).
  const factor = sc.quoteUnit === "USD" ? 200n : 1n;
  for (const [costKey, c] of Object.entries(costs)) {
    for (const [funding, amt] of Object.entries(FUNDING)) {
      const initial = sc.quoteUnit === "USD" ? BigInt(amt * 200) * 1_000_000_000n : BigInt(amt) * 1_000_000_000n;
      for (const st of strategies(factor)) {
        rows.push({ scenario: sc, costKey, funding, strategy: st.id, label: st.label, m: runReplay(sc, st, c, initial) });
      }
    }
  }
}

const fmt = (units: string, sc: Scenario, dp = 3) => {
  const v = Number(BigInt(units)) / sc.unitScale;
  return sc.quoteUnit === "USD" ? `$${v.toFixed(2)}` : `${v.toFixed(dp)} SOL`;
};

writeFileSync(join(out, "simulation-results.json"), JSON.stringify(rows.map((r) => ({ scenario: r.scenario.id, synthetic: r.scenario.synthetic, costs: r.costKey, funding: r.funding, strategy: r.strategy, metrics: r.m })), null, 2));

let md = "";
for (const sc of [...historicalScenarios(), ...syntheticScenarios()]) {
  md += `\n### ${sc.label} ${sc.synthetic ? "— **SYNTHETIC**" : "— **HISTORICAL DATA**"}\n\n`;
  md += `Source: ${sc.source}. ${sc.steps.length} five-minute steps, quote in ${sc.quoteUnit}.\n\n`;
  md += `| Costs | Funding | Strategy | Ops | Fees in | Bought back | LP | Net+trade fees | Slippage | Treasury end | Min | Inventory value | LP value | Max DD | Max impact | Reserve-bound | Sustain. |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n`;
  for (const r of rows.filter((x) => x.scenario.id === sc.id)) {
    const m = r.m;
    md += `| ${r.costKey} | ${r.funding} | ${r.label} | ${m.operations}${m.rejected ? ` (+${m.rejected} rejected)` : ""} | ${fmt(m.feesCollected, sc)} | ${fmt(m.buybackSpent, sc)} | ${fmt(m.liquidityDeployed, sc)} | ${fmt((BigInt(m.networkFees) + BigInt(m.tradingFees)).toString(), sc, 4)} | ${fmt(m.slippageCost, sc, 4)} | ${fmt(m.treasuryEnd, sc)} | ${fmt(m.treasuryMin, sc)} | ${fmt(m.inventoryValueEnd, sc)} | ${fmt(m.lpValueEnd, sc)} | ${(m.maxDrawdownBps / 100).toFixed(1)}% | ${(m.maxPriceImpactBps / 100).toFixed(2)}% | ${m.depleted ? "yes" : "no"} | ${Number.isFinite(m.sustainability) ? m.sustainability.toFixed(1) + "×" : "n/a"} |\n`;
  }
}
writeFileSync(join(out, "results-tables.md"), md);
console.log(md);
