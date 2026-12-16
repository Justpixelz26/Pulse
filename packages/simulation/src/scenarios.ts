import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Scenario, Step } from "./replay";

/** Deterministic PRNG so every report is reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r: () => number) {
  const u = Math.max(r(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

const STEP = 300; // 5 minutes
const DAY = 86_400 / STEP;
const T0 = 1_796_000_000;
// pump.fun curve: 30 SOL virtual / 1,073M virtual tokens at start; ~85 SOL real raised completes it.
// Start mcap ≈ 30/1073M * 1B ≈ 28 SOL; completion mcap ≈ 115/279.9M * 1B ≈ 411 SOL (derived, see report).
const START_MCAP = 28;
const GRAD_MCAP = 411;
const SUPPLY = 1_000_000_000;

interface GenOpts {
  seed: number;
  days: number;
  startMcap: number;
  drift: (i: number, n: number) => number; // log-drift per step
  vol: number; // per-step sigma
  volume: (i: number, n: number, r: () => number, mcap: number) => number; // SOL per step
}

function gen(o: GenOpts): Step[] {
  const r = mulberry32(o.seed);
  const n = o.days * DAY;
  let logP = Math.log(o.startMcap / SUPPLY);
  const out: Step[] = [];
  for (let i = 0; i < n; i++) {
    logP += o.drift(i, n) + o.vol * gauss(r);
    const price = Math.exp(logP);
    out.push({ t: T0 + i * STEP, price, volume: Math.max(0, o.volume(i, n, r, price * SUPPLY)) });
  }
  return out;
}

const sol = (id: string, label: string, steps: Step[], graduationMcap: number | null, liquidityRatio = 0.15): Scenario => ({
  id,
  label,
  synthetic: true,
  source: "synthetic (seeded, reproducible)",
  quoteUnit: "SOL",
  unitScale: 1e9,
  stepSeconds: STEP,
  supply: SUPPLY,
  steps,
  graduationMcap,
  liquidityRatio,
});

export function syntheticScenarios(): Scenario[] {
  return [
    sol("low_volume", "Low volume, flat (bonding curve)", gen({ seed: 1, days: 7, startMcap: 60, drift: () => 0, vol: 0.004, volume: (_i, _n, r) => (r() < 0.3 ? r() * 0.15 : 0) }), GRAD_MCAP),
    sol("high_volume", "High volume, graduated", gen({ seed: 2, days: 7, startMcap: 1500, drift: () => 0, vol: 0.006, volume: (_i, _n, r, mc) => mc * 0.004 * (0.5 + r()) }), GRAD_MCAP),
    sol("rapid_decline", "Rapid decline (-95% in 2 days), graduated", gen({ seed: 3, days: 7, startMcap: 1200, drift: (i) => (i < 2 * DAY ? Math.log(0.05) / (2 * DAY) : 0), vol: 0.008, volume: (i, _n, r, mc) => mc * 0.004 * Math.exp(-i / (2 * DAY)) * (0.5 + r()) }), GRAD_MCAP),
    sol("volatile", "Highly volatile, graduated", gen({ seed: 4, days: 7, startMcap: 800, drift: () => 0, vol: 0.03, volume: (_i, _n, r, mc) => mc * 0.006 * (0.2 + 1.6 * r()) }), GRAD_MCAP),
    sol("never_graduates", "Pumps then fades, never graduates", gen({ seed: 5, days: 7, startMcap: START_MCAP, drift: (i) => (i < DAY ? Math.log(7) / DAY : Math.log(0.25) / (6 * DAY)), vol: 0.006, volume: (i, _n, r, mc) => mc * (i < DAY ? 0.01 : 0.002) * r() }), GRAD_MCAP, 0.12),
    sol("graduates", "Bonding curve → graduation on day 2", gen({ seed: 6, days: 7, startMcap: START_MCAP, drift: (i) => (i < 2 * DAY ? Math.log(20) / (2 * DAY) : 0), vol: 0.006, volume: (_i, _n, r, mc) => mc * 0.005 * (0.3 + r()) }), GRAD_MCAP),
    sol("inactive", "Two active days, then five days with no trades", gen({ seed: 7, days: 7, startMcap: 600, drift: () => 0, vol: 0.004, volume: (i, _n, r, mc) => (i < 2 * DAY ? mc * 0.003 * r() : 0) }), GRAD_MCAP),
  ];
}

export function historicalScenarios(): Scenario[] {
  const here = typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));
  const raw = JSON.parse(readFileSync(join(here, "..", "data", "rageprompt-5m.json"), "utf8"));
  const steps: Step[] = (raw.candles as number[][]).map(([t, , , , c, v]) => ({ t: t!, price: c!, volume: v! }));
  return [
    {
      id: "hist_rageprompt",
      label: "RAGEPROMPT, real 5-min candles (USD), sparse",
      synthetic: false,
      source: raw.source,
      quoteUnit: "USD",
      unitScale: 1e9,
      stepSeconds: 300,
      supply: SUPPLY,
      steps,
      graduationMcap: null, // graduation time not in the data; treated as already-graduated venue from the board
      liquidityRatio: raw.observedLiquidityToMcap,
    },
  ];
}
