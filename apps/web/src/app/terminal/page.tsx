import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { listTokens } from "@pulse/database";
import { load, network as net } from "@/lib/server";
import { loadPlatform } from "@/lib/platform";
import { statFigures, EngineStatus } from "@/components/platform-strip";
import { AreaChart, historyLabel } from "@/components/area-chart";
import { ActivityList } from "@/components/activity-list";
import { Mascot } from "@/components/mascot";
import { engineBadge, TokenAvatar } from "@/components/token-bits";
import { IconCoins, IconCycle, IconLayers, IconPulse } from "@/components/icons";
import { ArrowUpRight } from "@/components/arrows";
import { sol, usdOrSol } from "@/lib/format";
import { solUsd } from "@/lib/sol-usd";
import { TerminalClient } from "./terminal-client";

export const metadata: Metadata = { title: "Live Terminal" };
export const revalidate = 30;

const STATE_LABEL = { live: "Live", stale: "Engine not reporting", prelaunch: "Prelaunch", unavailable: "Unavailable", simulation: "Simulation" } as const;

export default async function Terminal() {
  const [{ stats, state, preview, network }, tokens, usd] = await Promise.all([loadPlatform(), load((d) => listTokens(d, net())), solUsd()]);
  const list = tokens.status === "ok" ? tokens.data : [];
  const { items } = statFigures(stats);
  return (
    <div className="wrap page-top">
      <div className="relative grid items-end gap-4 md:grid-cols-[1fr_auto]">
        <div>
          <div className="flex flex-wrap items-center gap-4">
            <h1 className="display text-[clamp(40px,5vw,68px)]">Live Terminal</h1>
            <EngineStatus state={state} label={STATE_LABEL[state]} />
          </div>
          <p className="mt-3 max-w-[56ch] text-[17px] text-muted">Treasuries, fees and engine operations across Pulse tokens, read from the chain.</p>
        </div>
        <Mascot name="coinSm" className="hidden w-[170px] md:block lg:mr-6" />
      </div>

      <ul className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {items.map((it) => (
          <li key={it.key} className="panel flex items-center gap-4 px-4 py-4 sm:px-5 sm:py-5">
            <span className="icon-tile hidden sm:inline-flex"><it.icon className="h-6 w-6" /></span>
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-muted sm:text-[14px]">{it.label}</p>
              <p className="tnum mt-0.5 whitespace-nowrap font-display text-[clamp(19px,1.9vw,26px)] font-bold tracking-[-0.02em]">{it.value}</p>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.15fr_1fr] [&>*]:min-w-0">
        <section aria-labelledby="growth" className="panel p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 id="growth" className="flex items-center gap-3 font-display text-[19px] font-bold tracking-[-0.015em]">
              <span className="icon-tile h-10 w-10 rounded-[12px]"><IconLayers className="h-5 w-5" /></span> Treasury growth
            </h2>
            <span className="status">{historyLabel(preview.history)}</span>
          </div>
          <div className="mt-4">
            {preview.history.length >= 2 ? (
              <AreaChart points={preview.history} height={220} label="Combined treasury balance by day" />
            ) : (
              <p className="rounded-[14px] bg-raised px-4 py-10 text-center text-[14px] text-muted">
                {state === "prelaunch" ? "The chart starts once the first token is live." : "The chart appears once balances are recorded on two different days."}
              </p>
            )}
          </div>
        </section>

        <section aria-labelledby="engine-h" className="panel p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 id="engine-h" className="flex items-center gap-3 font-display text-[19px] font-bold tracking-[-0.015em]">
              <span className="icon-tile h-10 w-10 rounded-[12px]"><IconPulse className="h-5 w-5" /></span> Pulse engine
            </h2>
            <Link href="/engine" className="text-[14px] font-semibold text-pulse-ink underline decoration-2 underline-offset-4">How it runs</Link>
          </div>
          <ol className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
            {[
              { i: IconCoins, t: "Collect fees", v: preview.fees },
              { i: IconPulse, t: "Build treasury", v: preview.treasury },
              { i: IconCycle, t: "Deploy capital", v: preview.deployed },
            ].map((s) => (
              <li key={s.t} className="tile-blush flex flex-col items-center px-2 py-4 text-center sm:px-3">
                <s.i className="h-7 w-7 text-pulse" />
                <span className="mt-2 text-[13px] font-bold sm:text-[15px]">{s.t}</span>
                <span className="tnum mt-1 text-[12px] text-muted sm:text-[13px]">{s.v}</span>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-[13px] leading-relaxed text-faint">Totals across every Pulse treasury on {network}. Capital deployed is buybacks plus liquidity currently in pools.</p>
        </section>

        <section aria-labelledby="recent" className="panel p-5 sm:p-6">
          <h2 id="recent" className="flex items-center gap-3 font-display text-[19px] font-bold tracking-[-0.015em]">
            <span className="icon-tile h-10 w-10 rounded-[12px]"><IconCycle className="h-5 w-5" /></span> Recent activity
          </h2>
          <div className="mt-3">
            <ActivityList events={preview.events.slice(0, 6)} network={network} empty="No treasury activity yet. Fee claims, buybacks and liquidity moves appear here as they land on chain." />
          </div>
        </section>

        <section aria-labelledby="active" className="panel p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 id="active" className="flex items-center gap-3 font-display text-[19px] font-bold tracking-[-0.015em]">
              <span className="icon-tile h-10 w-10 rounded-[12px]"><IconLayers className="h-5 w-5" /></span> Active tokens
            </h2>
            <Link href="/explore" className="inline-flex items-center gap-1 text-[14px] font-semibold text-pulse-ink">View all <ArrowUpRight /></Link>
          </div>
          {list.length === 0 ? (
            <p className="py-6 text-[14px] text-muted">No tokens yet. They appear here once launched through Pulse.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="tnum w-full text-left text-[14px]">
                <thead>
                  <tr className="border-b border-line-soft text-[13px] text-muted">
                    <th className="py-2 font-medium">Token</th>
                    <th className="py-2 font-medium">Treasury</th>
                    <th className="py-2 font-medium">Volume (24h)</th>
                    <th className="hidden py-2 font-medium xl:table-cell">Engine</th>
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, 5).map((t) => (
                    <tr key={t.mint} className="border-b border-line-soft last:border-0">
                      <td className="py-3">
                        <Link href={`/terminal?mint=${t.mint}#detail`} className="flex items-center gap-3 font-bold hover:text-pulse-ink">
                          <TokenAvatar t={t} size={32} /> {t.symbol}
                        </Link>
                        <span className="mt-1 block xl:hidden">{engineBadge(t)}</span>
                      </td>
                      <td>{sol(t.treasuryLamports)}</td>
                      <td>{usdOrSol(t.volume24hLamports, usd)}</td>
                      <td className="hidden xl:table-cell">{engineBadge(t)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section id="detail" aria-labelledby="detail-h" className="mt-[clamp(56px,9vh,100px)] scroll-mt-24">
        <h2 id="detail-h" className="h2">Token detail</h2>
        <p className="mt-3 max-w-[60ch] text-[17px] text-muted">Price, trades, treasury allocation and engine operations for one token.</p>
        <Suspense>
          <TerminalClient tokens={list} uptimeBps={stats.status === "ok" ? stats.data.uptime24hBps : null} problem={tokens.status === "error" ? tokens.message : null} />
        </Suspense>
      </section>
    </div>
  );
}
