"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { TokenRow } from "@pulse/database";
import { ENGINE_LABEL, AllocationPanel, ChartPanel, ConnectionBadge, DataNotice, EngineFeed, TradeFeed, engineModeLabel, useTokenActivity } from "@/components/token-live";
import { Empty, StateBadge } from "@/components/states";
import { IconBars, IconCycle, IconLayers, IconPulse, IconWallet } from "@/components/icons";
import { PulseMark } from "@/components/logo";
import { ago, sol } from "@/lib/format";

const ENGINE_DOT: Record<string, "live" | "stale" | "unavailable" | "simulation" | "prelaunch"> = {
  ACTIVE: "live",
  SIMULATION: "simulation",
  MONITORING: "live",
  INSUFFICIENT_FUNDS: "stale",
  STALE_DATA: "stale",
  MIGRATING: "stale",
  PAUSED: "unavailable",
  ERROR: "unavailable",
  INITIALIZING: "prelaunch",
};

export function TerminalClient({ tokens, uptimeBps, problem }: { tokens: TokenRow[]; uptimeBps: number | null; problem: string | null }) {
  const params = useSearchParams();
  const router = useRouter();
  const selected = tokens.find((t) => t.mint === params.get("mint")) ?? tokens[0] ?? null;
  const activity = useTokenActivity(selected?.mint ?? null);
  const d = activity.kind === "ok" || activity.kind === "disconnected" ? activity.data : undefined;

  if (!selected) {
    return (
      <div className="panel mt-10">
        <Empty
          title={problem ? "The terminal can't reach Pulse right now" : "Prelaunch: no tokens are live yet"}
          action={
            <Link href="/launch" className="btn btn-primary mt-2">
              Launch Token
            </Link>
          }
        >
          {problem ??
            "The terminal shows real market data, treasury balances and engine operations for tokens registered with Pulse. Nothing is shown until there is something real to show."}
        </Empty>
      </div>
    );
  }

  const t = d?.treasury;
  const cards = [
    { label: "Treasury balance", value: t?.balance ? sol(t.balance.lamports) : "—", note: t?.balance ? `read ${ago(t.balance.observedAt)}` : "not read yet", icon: <IconWallet className="h-8 w-8" /> },
    { label: "Creator fees collected", value: t ? sol(t.feesCollected) : "—", note: t?.balance ? `${sol(t.balance.claimable, 4)} waiting to claim` : "", icon: <IconLayers className="h-8 w-8" /> },
    { label: "Buybacks executed", value: t ? sol(t.buybackSpent) : "—", note: t ? `${BigInt(t.tokensBurned) > 0n ? "some burned" : "tokens retained"}` : "", icon: <IconCycle className="h-8 w-8" /> },
    { label: "Liquidity deployed", value: t ? sol(t.liquidityDeployed) : "—", note: d?.market?.venue === "PUMPSWAP" ? "PumpSwap pool" : "after graduation only", icon: <IconBars className="h-8 w-8" /> },
    { label: "Operating costs", value: t ? sol(t.networkFees, 4) : "—", note: "network and priority fees", icon: <IconPulse className="h-8 w-8" /> },
  ];

  const state = d?.engine.state ?? null;

  return (
    <>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-3 text-[14px] text-muted">
          Token
          <select
            className="field min-h-[44px] w-auto pr-10"
            value={selected.mint}
            onChange={(e) => router.replace(`/terminal?mint=${e.target.value}`, { scroll: false })}
          >
            {tokens.map((tk) => (
              <option key={tk.mint} value={tk.mint}>
                {tk.symbol}: {tk.name}
              </option>
            ))}
          </select>
        </label>
        <ConnectionBadge state={activity} />
        <Link href={`/token/${selected.mint}`} className="ml-auto text-[14px] font-semibold underline decoration-pulse decoration-2 underline-offset-4 hover:text-pulse">
          Token page
        </Link>
      </div>

      <div className="mt-5 space-y-3">
        <DataNotice activity={activity} />
      </div>

      <ul className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {cards.map((c) => (
          <li key={c.label} className="panel flex items-start gap-4 px-4 py-4 last:col-span-2 sm:px-5 sm:py-5 lg:last:col-span-1">
            <span className="mt-1 hidden text-pulse sm:block">{c.icon}</span>
            <div className="min-w-0">
              <p className="text-[14px] text-muted">{c.label}</p>
              <p className="tnum mt-1 whitespace-nowrap font-display text-[clamp(18px,1.45vw,24px)] font-semibold">{activity.kind === "loading" ? "…" : c.value}</p>
              <p className="mt-0.5 min-h-[3em] text-[13px] leading-[1.5] text-faint">{c.note}</p>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <ChartPanel mint={selected.mint} symbol={selected.symbol} activity={activity} />
        <div className="grid min-w-0 grid-cols-1 content-start gap-4">
          <section aria-labelledby="alloc" className="panel">
            <div className="flex items-center justify-between px-5 py-4">
              <h2 id="alloc" className="flex items-center gap-3 font-display text-[18px] font-semibold">
                <IconWallet className="h-6 w-6 text-pulse" /> Treasury
              </h2>
              <span className="tnum font-display text-[20px] font-semibold">{t?.balance ? sol(t.balance.lamports) : "—"}</span>
            </div>
            <AllocationPanel a={d?.allocation ?? null} balance={t?.balance?.lamports ?? null} />
          </section>
          <section aria-labelledby="engine-feed" className="panel">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-5 py-4">
              <h2 id="engine-feed" className="flex items-center gap-3 whitespace-nowrap font-display text-[18px] font-bold">
                <IconPulse className="h-6 w-6 text-pulse" /> Engine activity
              </h2>
              <ConnectionBadge state={activity} />
            </div>
            {d ? <EngineFeed ops={d.operations} /> : <p className="px-5 py-6 text-[14px] text-muted">Loading…</p>}
          </section>
        </div>
      </div>

      <section aria-labelledby="trades" className="panel mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
          <h2 id="trades" className="font-display text-[18px] font-semibold">Transactions</h2>
          <p className="text-[13px] text-muted">Treasury trades are labelled; everything else is organic market activity.</p>
        </div>
        {d ? <TradeFeed trades={d.trades} /> : <p className="px-5 py-6 text-[14px] text-muted">Loading…</p>}
      </section>

      <section aria-label="Engine status" className="panel mt-4 grid items-center gap-y-3 px-6 py-5 md:grid-cols-[auto_1fr_1fr_1fr] md:divide-x md:divide-line">
        <p className="flex items-center gap-3 pr-6 font-display text-[18px] font-semibold">
          <PulseMark className="h-6 w-auto" title="" /> Market-making engine
        </p>
        <div className="md:px-6">
          <StateBadge state={state ? ENGINE_DOT[state] ?? "prelaunch" : "prelaunch"}>{state ? ENGINE_LABEL[state] ?? state : "No report yet"}</StateBadge>
          {d?.engine.reason && <p className="mt-0.5 text-[12px] text-faint">{d.engine.reason}</p>}
        </div>
        <p className="text-[14px] text-muted md:px-6">
          Mode: <span className="text-fg">{engineModeLabel(d?.engine.mode ?? null)}</span>
        </p>
        <p className="text-[14px] text-muted md:pl-6">
          Engine uptime (24h): <span className="tnum text-fg">{uptimeBps !== null ? `${(uptimeBps / 100).toFixed(2)}%` : "—"}</span>
        </p>
      </section>
    </>
  );
}
