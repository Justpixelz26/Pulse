"use client";
import { useMemo, useState } from "react";
import { usePoll } from "./use-poll";
import { PriceChart, type CandleRow } from "./price-chart";
import { Notice, Skeleton, StateBadge, Empty } from "./states";
import { TxLink } from "./tx-link";
import { onTabKeys } from "./tabs";
import { ago, bps, mcapUsd, price, priceUsd, sol, time, usdOrSol } from "@/lib/format";
import { useSolUsd } from "./use-sol-usd";

export interface Activity {
  state: "ok" | "prelaunch";
  engine: { state: string | null; reason: string | null; mode: string | null; updatedAt: string | null };
  allocation: { buyback: number; liquidity: number; reserve: number; operations: number } | null;
  market: { venue: string; priceE9: string; quoteLiquidity: string; baseLiquidity: string; observedAt: string } | null;
  treasury: {
    feesCollected: string;
    buybackSpent: string;
    tokensBought: string;
    tokensBurned: string;
    tokensRetained: string;
    liquidityDeployed: string;
    networkFees: string;
    balance: { lamports: string; tokens: string; claimable: string; reconciled: boolean; observedAt: string } | null;
  };
  operations: { idempotency_key: string; kind: string; status: string; quote_amount: string; base_amount: string; reason: string; signature: string | null; error: string | null; created_at: string; sim_method?: string | null }[];
  trades: { signature: string; side: string; trader: string; is_treasury: boolean; quote_amount: string; base_amount: string; block_time: string }[];
  ledger: { signature: string; kind: string; sol_delta: string; token_delta: string; block_time: string }[];
  events: { from_state: string; to_state: string; reason: string; operator: string | null; at: string }[];
  liquidity: Record<string, string> | null;
}

const TFS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
const STALE_MS = 2 * 60_000;

export function useTokenActivity(mint: string | null) {
  return usePoll<Activity>(mint ? `/api/tokens/${mint}/activity` : null, 10_000);
}

export function ConnectionBadge({ state }: { state: ReturnType<typeof useTokenActivity> }) {
  if (state.kind === "loading") return <StateBadge state="prelaunch">Connecting</StateBadge>;
  if (state.kind === "error") return <StateBadge state="unavailable">{state.message}</StateBadge>;
  if (state.kind === "disconnected") return <StateBadge state="unavailable">Disconnected, retrying</StateBadge>;
  const obs = state.data.market?.observedAt;
  if (obs && Date.now() - new Date(obs).getTime() > STALE_MS) return <StateBadge state="stale">Stale: last market read {ago(obs)}</StateBadge>;
  return <StateBadge state="live">Live</StateBadge>;
}

export function ChartPanel({ mint, symbol, activity }: { mint: string; symbol: string; activity: ReturnType<typeof useTokenActivity> }) {
  const [tf, setTf] = useState<(typeof TFS)[number]>("15m");
  const candles = usePoll<{ state: string; candles: CandleRow[] }>(`/api/tokens/${mint}/candles?tf=${tf}`, 15_000);
  const data = activity.kind === "ok" || activity.kind === "disconnected" ? activity.data : undefined;
  const markers = useMemo(
    () =>
      (data?.operations ?? [])
        .filter((o) => o.status === "CONFIRMED" && ["BUYBACK", "LP_DEPOSIT", "BURN", "INVENTORY_SELL"].includes(o.kind))
        .map((o) => ({ time: Math.floor(new Date(o.created_at).getTime() / 1000), kind: o.kind })),
    [data?.operations],
  );
  const rows = candles.kind === "ok" || candles.kind === "disconnected" ? (candles.data?.candles ?? []) : [];
  const last = rows.at(-1);
  const solUsd = useSolUsd();
  const vol24 = rows.filter((r) => r.time > Date.now() / 1000 - 86400).reduce((a, r) => a + BigInt(r.volume), 0n);

  return (
    <section aria-label="Price chart" className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line px-5 py-4">
        <div className="flex items-baseline gap-3">
          <span className="font-display text-[20px] font-semibold">{symbol}</span>
          <span className="text-[14px] text-muted">{symbol}/SOL</span>
        </div>
        <span className="tnum font-display text-[20px] font-semibold">
          <span className="sr-only">Market cap </span>MC {mcapUsd(data?.market?.priceE9 ?? last?.close ?? null, solUsd)}
          <span className="ml-2 text-[14px] font-normal text-muted">{priceUsd(data?.market?.priceE9 ?? last?.close ?? null, solUsd)}</span>
        </span>
        <div role="tablist" aria-label="Timeframe" className="seg ml-auto" onKeyDown={onTabKeys}>
          {TFS.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tf === t}
              tabIndex={tf === t ? 0 : -1}
              onClick={() => setTf(t)}
              className="min-h-[44px] min-w-[44px] !px-3 uppercase sm:min-h-[36px]"
            >
              {t.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <dl className="grid grid-cols-3 border-b border-line text-[13px]">
        {[
          ["Market cap", mcapUsd(data?.market?.priceE9 ?? null, solUsd)],
          ["Volume (24h)", candles.kind === "ok" ? usdOrSol(vol24.toString(), solUsd) : "—"],
          ["Liquidity", data?.market ? `${usdOrSol(data.market.quoteLiquidity, solUsd)} · ${data.market.venue === "PUMPSWAP" ? "PumpSwap" : data.market.venue === "BONDING_CURVE" ? "curve" : "—"}` : "—"],
        ].map(([k, v]) => (
          <div key={k} className="border-r border-line px-5 py-3 last:border-r-0">
            <dt className="text-muted">{k}</dt>
            <dd className="tnum mt-0.5 text-[15px] font-semibold text-fg">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="chart-grid relative px-2 pt-2">
        {candles.kind === "loading" && <Skeleton className="m-3 h-[340px]" />}
        {candles.kind === "error" && <Empty title="Chart unavailable">{candles.message}</Empty>}
        {(candles.kind === "ok" || candles.kind === "disconnected") && rows.length === 0 && (
          <Empty title="No trades yet">The chart is built only from confirmed trades. It fills in as soon as this token trades.</Empty>
        )}
        {rows.length > 0 && <PriceChart candles={rows} markers={markers} solUsd={solUsd} />}
      </div>
      {rows.length > 0 && <p className="px-5 pb-2 text-[12px] text-faint">▲ treasury buyback or liquidity, ▼ treasury inventory sale</p>}
      {rows.length > 0 && (
        <details className="border-t border-line px-5 py-3 text-[13px] text-muted">
          <summary className="cursor-pointer select-none hover:text-fg">Recent candles as a table</summary>
          <table className="tnum mt-3 w-full text-left">
            <thead>
              <tr className="text-faint">
                <th className="py-1 font-normal">Time</th><th className="font-normal">Open</th><th className="font-normal">High</th><th className="font-normal">Low</th><th className="font-normal">Close</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(-8).reverse().map((r) => (
                <tr key={r.time} className="border-t border-line-soft">
                  <td className="py-1">{new Date(r.time * 1000).toLocaleString("en-GB")}</td><td>{price(r.open)}</td><td>{price(r.high)}</td><td>{price(r.low)}</td><td>{price(r.close)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}

const OP_LABEL: Record<string, string> = { FEE_CLAIM: "Creator fees claimed", BUYBACK: "Buyback", BURN: "Burn", LP_DEPOSIT: "Liquidity added", LP_WITHDRAW: "Liquidity removed", INVENTORY_SELL: "Inventory sold" };
const STATUS_TONE: Record<string, string> = { CONFIRMED: "text-up", SIMULATED: "text-warn", REJECTED: "text-faint", FAILED: "text-down", UNCERTAIN: "text-down", SUBMITTED: "text-muted", PLANNED: "text-muted" };

export function EngineFeed({ ops }: { ops: Activity["operations"] }) {
  if (ops.length === 0) return <Empty title="No engine activity yet">Fee claims, buybacks and liquidity operations appear here as they happen, each with its transaction.</Empty>;
  return (
    <ul className="divide-y divide-line-soft">
      {ops.slice(0, 12).map((o) => (
        <li key={o.idempotency_key} className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-baseline gap-3 px-5 py-3 text-[14px]">
          <span className="tnum text-faint">{time(o.created_at)}</span>
          <span>
            {OP_LABEL[o.kind] ?? o.kind}
            {o.kind !== "BURN" && BigInt(o.quote_amount) > 0n && <span className="tnum whitespace-nowrap text-muted">: {sol(o.quote_amount, 4)}</span>}
            <span className={`block text-[12px] ${STATUS_TONE[o.status] ?? "text-muted"}`}>
              {o.status === "SIMULATED" ? (o.sim_method === "model" ? "modeled, not sent" : "simulated, not sent") : o.status.toLowerCase()}
            </span>
            {o.kind === "INVENTORY_SELL" && <span className="block text-[12px] text-faint">{o.reason}</span>}
            {o.error && o.status !== "CONFIRMED" && <span className="block text-[12px] text-faint">{o.error}</span>}
          </span>
          <span className="text-[13px]">{o.signature ? <TxLink signature={o.signature} /> : null}</span>
        </li>
      ))}
    </ul>
  );
}

export function TradeFeed({ trades }: { trades: Activity["trades"] }) {
  const [filter, setFilter] = useState<"all" | "treasury" | "organic">("all");
  const rows = trades.filter((t) => filter === "all" || (filter === "treasury") === t.is_treasury);
  return (
    <div>
      <div className="flex gap-1 px-5 pt-3" role="group" aria-label="Filter trades">
        {(["all", "organic", "treasury"] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={`min-h-[44px] rounded-full px-3.5 text-[13px] font-semibold capitalize sm:min-h-[36px] ${filter === f ? "bg-blush text-pulse-ink" : "text-muted hover:text-fg"}`}>
            {f}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <Empty title="No trades to show">Confirmed trades on the curve or pool appear here within a few seconds.</Empty>
      ) : (
        <ul className="divide-y divide-line-soft">
          {rows.slice(0, 15).map((t) => (
            <li key={t.signature} className="flex items-baseline gap-3 px-4 py-2.5 text-[14px] sm:px-5">
              <span className="tnum w-[58px] shrink-0 text-faint sm:w-[64px]">{time(t.block_time)}</span>
              <span className={`w-[34px] shrink-0 ${t.side === "BUY" ? "text-up" : "text-down"}`}>{t.side === "BUY" ? "Buy" : "Sell"}</span>
              <span className="tnum min-w-0 flex-1 whitespace-nowrap sm:w-[150px] sm:flex-none">
                {sol(t.quote_amount, 3)}
                {t.is_treasury && <span className="ml-2 rounded-[4px] bg-blush px-1.5 py-0.5 text-[11px] font-semibold text-pulse-ink">Treasury</span>}
              </span>
              <span className="hidden min-w-0 truncate text-faint sm:block sm:w-[200px]">{t.is_treasury ? "Pulse treasury" : `Trader ${t.trader.slice(0, 4)}…${t.trader.slice(-4)}`}</span>
              <span className="shrink-0 text-[13px] sm:ml-auto sm:text-[14px]"><TxLink signature={t.signature} /></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AllocationPanel({ a, balance }: { a: Activity["allocation"]; balance: string | null }) {
  if (!a) return <Empty title="No allocation set" />;
  const parts = [
    { k: "Buybacks", v: a.buyback, c: "bg-pulse" },
    { k: "Liquidity", v: a.liquidity, c: "bg-[#a3a3a3]" },
    { k: "Reserve", v: a.reserve, c: "bg-[#5c5c5c]" },
    { k: "Operations", v: a.operations, c: "bg-[#353535]" },
  ];
  const bal = balance ? BigInt(balance) : null;
  return (
    <div className="px-5 pb-5">
      <table className="tnum w-full text-[14px]">
        <tbody>
          {parts.map((p) => (
            <tr key={p.k} className="border-b border-line-soft last:border-0">
              <td className="py-2.5"><span className={`mr-2.5 inline-block h-2.5 w-2.5 rounded-[2px] align-middle ${p.c}`} aria-hidden />{p.k}</td>
              <td className="py-2.5 text-right text-muted">{bps(p.v)}</td>
              <td className="py-2.5 text-right font-semibold">{bal !== null ? sol(((bal * BigInt(p.v)) / 10_000n).toString(), 3) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-raised" aria-hidden>
        {parts.map((p) => <span key={p.k} className={p.c} style={{ width: `${p.v / 100}%` }} />)}
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-faint">Shares of fees the treasury has collected. Amounts are the current balance split by those shares.</p>
    </div>
  );
}

export function engineModeLabel(mode: string | null) {
  return mode === "LIVE" ? "Live execution" : mode === "SIMULATION" ? "Simulation: transactions are simulated, never sent" : mode === "READ_ONLY" ? "Monitoring only" : "Not configured";
}

export function DataNotice({ activity }: { activity: ReturnType<typeof useTokenActivity> }) {
  if (activity.kind === "disconnected")
    return <Notice tone="warn" title="Disconnected from Pulse">{activity.data ? `Showing data from ${ago(new Date(activity.at!).toISOString())}. ` : ""}Reconnecting automatically.</Notice>;
  if (activity.kind === "error") return <Notice tone="error" title="Couldn't load this token">{activity.message}</Notice>;
  if (activity.kind === "ok" && activity.data.treasury.balance && !activity.data.treasury.balance.reconciled)
    return <Notice tone="warn" title="Treasury under review">Recorded and on-chain balances differ. The engine has stopped spending until the difference is explained.</Notice>;
  return null;
}

export const ENGINE_LABEL: Record<string, string> = {
  ACTIVE: "Active",
  SIMULATION: "Simulating",
  MONITORING: "Monitoring",
  INSUFFICIENT_FUNDS: "Accumulating fees",
  STALE_DATA: "Waiting for fresh data",
  MIGRATING: "Graduating to PumpSwap",
  PAUSED: "Paused",
  ERROR: "Stopped after an error",
  INITIALIZING: "Starting",
};
