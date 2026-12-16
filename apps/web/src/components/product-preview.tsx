"use client";
import Link from "next/link";
import { useId, useState } from "react";
import type { PlatformEvent } from "@pulse/database";
import type { Network } from "@pulse/shared";
import { Wordmark } from "./logo";
import { AreaChart, historyLabel } from "./area-chart";
import { ActivityList } from "./activity-list";
import { IconCoins, IconCycle, IconLayers, IconPulse, IconWallet } from "./icons";
import { ArrowUpRight } from "./arrows";
import { onTabKeys } from "./tabs";

export interface PreviewData {
  network: Network;
  state: "live" | "prelaunch" | "stale" | "unavailable" | "simulation";
  treasury: string;
  fees: string;
  deployed: string;
  buybacks: string;
  liquidity: string;
  uptime: string;
  history: { day: string; lamports: string }[];
  events: PlatformEvent[];
}

const TABS = [
  { id: "treasury", label: "Treasury", icon: IconWallet },
  { id: "activity", label: "Activity", icon: IconPulse },
  { id: "liquidity", label: "Liquidity", icon: IconLayers },
  { id: "buybacks", label: "Buybacks", icon: IconCycle },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** A working slice of the terminal, on the marketing pages. Every figure is the same live data the terminal shows. */
export function ProductPreview({ data }: { data: PreviewData }) {
  const [tab, setTab] = useState<Tab>("treasury");
  const id = useId();
  const pre = data.state === "prelaunch" || data.state === "unavailable";
  const panel = () => {
    if (tab === "treasury")
      return (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-[14px] font-semibold text-muted">Treasury balance</p>
              <p className="tnum mt-1 font-display text-[clamp(28px,3.2vw,38px)] font-extrabold tracking-[-0.03em]">{data.treasury}</p>
            </div>
            <p className="pb-1.5 text-[13px] text-faint">{historyLabel(data.history)}, all Pulse treasuries</p>
          </div>
          <div className="mt-3">
            {data.history.length >= 2 ? (
              <AreaChart points={data.history} height={150} axis={false} label="Combined treasury balance by day" />
            ) : (
              <p className="rounded-[12px] bg-raised px-4 py-3 text-[13px] leading-relaxed text-muted">
                {pre ? "The balance history starts once the first token is live." : "The chart appears once balances are recorded on two different days."}
              </p>
            )}
          </div>
        </div>
      );
    const filter = tab === "liquidity" ? ["LP_DEPOSIT", "LP_WITHDRAW"] : tab === "buybacks" ? ["BUYBACK", "BURN"] : null;
    const ev = filter ? data.events.filter((e) => filter.includes(e.kind)) : data.events;
    const head =
      tab === "liquidity" ? { label: "Liquidity deployed", value: data.liquidity } : tab === "buybacks" ? { label: "Spent on buybacks", value: data.buybacks } : null;
    return (
      <div>
        {head && (
          <p className="mb-2 flex items-baseline justify-between gap-3 border-b border-line-soft pb-3">
            <span className="text-[14px] font-semibold text-muted">{head.label}</span>
            <span className="tnum font-display text-[22px] font-bold tracking-[-0.02em]">{head.value}</span>
          </p>
        )}
        <ActivityList
          events={ev.slice(0, 4)}
          network={data.network}
          empty={
            pre
              ? "Nothing yet. Treasury activity shows here, with a link to each transaction, once the first token is live."
              : tab === "liquidity"
                ? "No liquidity moves yet. Liquidity is only added after a token graduates to PumpSwap."
                : tab === "buybacks"
                  ? "No buybacks yet. They run once a treasury has enough fees and the price conditions are met."
                  : "No treasury activity recorded yet."
          }
        />
      </div>
    );
  };
  return (
    <div className="panel overflow-hidden p-4 sm:p-6" style={{ boxShadow: "var(--shadow-float)" }}>
      <div className="flex items-center justify-between gap-3">
        <Wordmark />
        <Link href="/terminal" className="btn btn-quiet btn-sm hidden sm:inline-flex">Open terminal <ArrowUpRight /></Link>
      </div>
      <div role="tablist" aria-label="Preview" onKeyDown={onTabKeys} className="seg mt-5 grid w-full grid-cols-2 rounded-[20px] xl:flex xl:rounded-full">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`${id}-${t.id}`}
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            aria-controls={`${id}-panel`}
            onClick={() => setTab(t.id)}
            className="inline-flex flex-1 items-center justify-center gap-2 !px-2.5 sm:!px-4"
          >
            <t.icon className="h-[18px] w-[18px]" />
            {t.label}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} className="tile mt-4 min-h-[232px] p-4 sm:p-5">
        {panel()}
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
        {[
          { label: "Fees", value: data.fees, icon: IconCoins },
          { label: "Deployed", value: data.deployed, icon: IconCycle },
          { label: "Uptime", value: data.uptime, icon: IconPulse },
        ].map((s) => (
          <div key={s.label} className="tile flex items-center gap-3 px-2.5 py-3 sm:px-4">
            <s.icon className="hidden h-5 w-5 shrink-0 text-pulse xl:block" />
            <div className="min-w-0">
              <dt className="truncate text-[12px] font-medium text-muted sm:text-[13px]">{s.label}</dt>
              <dd className="tnum whitespace-nowrap font-display text-[14px] font-bold sm:text-[17px]">{s.value}</dd>
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}
