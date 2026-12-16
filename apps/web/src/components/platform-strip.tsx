import type { PlatformStats } from "@pulse/database";
import type { Loaded } from "@/lib/server";
import { sol, ago } from "@/lib/format";
import { PulseMark } from "./logo";
import type { StatState } from "./states";
import { IconCoins, IconCycle, IconPulse, IconWallet } from "./icons";

export function platformState(s: Loaded<PlatformStats>): StatState {
  if (s.status === "unconfigured") return "prelaunch";
  if (s.status === "error") return "unavailable";
  if (s.data.tokens === 0) return "prelaunch";
  if (!s.data.workerLastBeat || Date.now() - new Date(s.data.workerLastBeat).getTime() > 5 * 60_000) return "stale";
  return "live";
}

const PILL: Record<StatState, { label: string; dot: string }> = {
  live: { label: "Engine running", dot: "bg-up" },
  prelaunch: { label: "Prelaunch", dot: "bg-faint" },
  stale: { label: "Engine not reporting", dot: "bg-warn" },
  unavailable: { label: "Data unavailable", dot: "bg-down" },
  simulation: { label: "Simulation", dot: "bg-warn" },
};

export function EngineStatus({ state, label }: { state: StatState; label?: string }) {
  const p = PILL[state];
  return (
    <span className="status">
      <span className={`status-dot ${p.dot} ${state === "live" ? "live-dot text-up" : ""}`} aria-hidden />
      {label ?? p.label}
    </span>
  );
}

/** Capital the engine has put to work: buybacks plus liquidity currently deployed. */
export function capitalDeployed(d: PlatformStats): string {
  return (BigInt(d.buybackLamports) + BigInt(d.liquidityDeployedLamports)).toString();
}

export function statFigures(stats: Loaded<PlatformStats>) {
  const state = platformState(stats);
  const d = stats.status === "ok" && state !== "prelaunch" ? stats.data : null;
  return {
    state,
    d,
    items: [
      { key: "treasury", label: "Treasury balance", value: d ? sol(d.treasuryLamports) : "—", icon: IconWallet },
      { key: "fees", label: "Creator fees collected", value: d ? sol(d.feesCollectedLamports) : "—", icon: IconCoins },
      { key: "deployed", label: "Capital deployed", value: d ? sol(capitalDeployed(d)) : "—", icon: IconCycle },
      { key: "uptime", label: "Engine uptime (24h)", value: d && d.uptime24hBps !== null ? `${(d.uptime24hBps / 100).toFixed(2)}%` : "—", icon: IconPulse },
    ],
  };
}

function note(state: StatState, d: PlatformStats | null): string | null {
  if (state === "live") return null;
  if (state === "prelaunch") return "Prelaunch. These figures fill in from the chain once the first Pulse token is live.";
  if (state === "stale") return d?.workerLastBeat ? `The engine hasn't reported since ${ago(d.workerLastBeat)}. Figures are the last ones recorded.` : "The engine hasn't reported yet.";
  return "The data service can't be reached right now.";
}

/** The home page's treasury card: four platform figures, all read from the database. */
export function TreasuryPanel({ stats }: { stats: Loaded<PlatformStats> }) {
  const { state, d, items } = statFigures(stats);
  const n = note(state, d);
  return (
    <section aria-label="Pulse treasury" className="panel px-5 py-5 sm:px-7 sm:py-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft pb-4">
        <p className="flex items-center gap-3 font-display text-[19px] font-bold tracking-[-0.015em]">
          <PulseMark className="h-6 w-auto" title="" /> Pulse treasury
        </p>
        <EngineStatus state={state} />
      </div>
      <dl className="grid grid-cols-2 gap-y-5 pt-5 lg:grid-cols-4 lg:divide-x lg:divide-line-soft">
        {items.map((it, i) => (
          <div key={it.key} className={`flex items-center gap-3 sm:gap-4 ${i > 0 ? "lg:pl-6" : ""} ${i % 2 === 1 ? "pl-3 sm:pl-0" : ""}`}>
            <span className="icon-tile hidden h-12 w-12 sm:inline-flex">
              <it.icon className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <dt className="text-[13px] font-medium text-muted sm:text-[14px]">{it.label}</dt>
              <dd className="tnum mt-0.5 whitespace-nowrap font-display text-[clamp(20px,2.1vw,27px)] font-bold tracking-[-0.02em]">{it.value}</dd>
            </div>
          </div>
        ))}
      </dl>
      {n && <p className={`mt-5 rounded-[12px] px-4 py-2.5 text-[13px] ${state === "stale" ? "bg-warn-soft text-warn" : "bg-raised text-muted"}`}>{n}</p>}
    </section>
  );
}
