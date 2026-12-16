"use client";
import { ENGINE_LABEL, AllocationPanel, ChartPanel, ConnectionBadge, DataNotice, EngineFeed, TradeFeed, engineModeLabel, useTokenActivity, type Activity } from "@/components/token-live";
import { Empty } from "@/components/states";
import { TxLink } from "@/components/tx-link";
import { sol, time } from "@/lib/format";
import { formatUnits } from "@pulse/shared";
import { TradePanel } from "@/components/trade-panel";

function History({ title, rows, empty }: { title: string; rows: { at: string; amount: string; sig: string | null; note?: string }[]; empty: string }) {
  return (
    <section aria-label={title} className="panel">
      <h2 className="border-b border-line px-5 py-4 font-display text-[18px] font-bold">{title}</h2>
      {rows.length === 0 ? (
        <Empty title="Nothing yet">{empty}</Empty>
      ) : (
        <ul className="divide-y divide-line-soft">
          {rows.slice(0, 10).map((r, i) => (
            <li key={`${r.sig}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-5 py-3 text-[14px]">
              <span className="min-w-0">
                <span className="tnum block whitespace-nowrap font-semibold">{r.amount}{r.note && <span className="ml-2 text-[12px] font-normal text-faint">{r.note}</span>}</span>
                <span className="tnum block text-[12px] text-faint">{new Date(r.at).toLocaleDateString("en-GB")} {time(r.at)}</span>
              </span>
              <TxLink signature={r.sig} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const tokens = (raw: string) => `${formatUnits(BigInt(raw), 6, 0)} tokens`;

/** The treasury's PumpSwap position, valued by the engine from the live pool. */
function PoolPosition({ lp, priceE9 }: { lp: Record<string, string> | null; priceE9: string | null }) {
  if (!lp || !lp.valued_at || BigInt(lp.lp_tokens_onchain ?? "0") === 0n) return null;
  const q = BigInt(lp.value_quote ?? "0");
  const b = BigInt(lp.value_base ?? "0");
  // priceE9 is lamports per whole token * 1e9; value_base is in base units (6 decimals).
  const tokenLamports = priceE9 ? (b * BigInt(priceE9)) / 1_000_000_000_000_000n : null;
  const total = tokenLamports === null ? null : q + tokenLamports;
  const supply = BigInt(lp.lp_supply ?? "0");
  const share = supply > 0n ? Number((BigInt(lp.lp_tokens_onchain) * 1_000_000n) / supply) / 10_000 : null;
  const ok = String(lp.lp_reconciled) === "true";
  return (
    <div className="border-b border-line px-5 py-4 text-[14px]">
      <div className="flex items-baseline justify-between">
        <h3 className="font-semibold">Pool position</h3>
        <span className="tnum font-display text-[17px] font-semibold">{total === null ? "—" : sol(total.toString(), 4)}</span>
      </div>
      <dl className="tnum mt-3 grid grid-cols-2 gap-y-2">
        <dt className="text-muted">SOL in the pool</dt><dd className="text-right">{sol(q.toString(), 4)}</dd>
        <dt className="text-muted">Tokens in the pool</dt><dd className="text-right">{tokens(b.toString())}</dd>
        {share !== null && (<><dt className="text-muted">Share of the pool</dt><dd className="text-right">{share < 0.01 ? "<0.01" : share.toFixed(2)}%</dd></>)}
        <dt className="text-muted">LP tokens</dt><dd className="text-right">{ok ? "match the chain" : "checking against the chain"}</dd>
      </dl>
      <p className="mt-2 text-[12px] text-faint">Total counts the tokens at the current price. Valued {time(lp.valued_at)}.</p>
    </div>
  );
}

export function TokenClient({ mint, symbol, config }: { mint: string; symbol: string; config: Record<string, string | number | boolean | null> | null }) {
  const activity = useTokenActivity(mint);
  const d: Activity | undefined = activity.kind === "ok" || activity.kind === "disconnected" ? activity.data : undefined;
  const ledger = d?.ledger ?? [];
  const fees = ledger.filter((l) => l.kind === "FEE_COLLECTED").map((l) => ({ at: l.block_time, amount: sol(l.sol_delta, 4), sig: l.signature }));
  const buybacks = ledger
    .filter((l) => l.kind === "BUYBACK" || l.kind === "BURN")
    .map((l) => ({ at: l.block_time, amount: l.kind === "BURN" ? tokens((-BigInt(l.token_delta)).toString()) : sol((-BigInt(l.sol_delta)).toString(), 4), sig: l.signature, note: l.kind === "BURN" ? "burned" : `bought ${tokens(l.token_delta)}` }));
  const lp = ledger
    .filter((l) => l.kind === "LP_DEPOSIT" || l.kind === "LP_WITHDRAW")
    .map((l) => ({ at: l.block_time, amount: sol((l.kind === "LP_DEPOSIT" ? -BigInt(l.sol_delta) : BigInt(l.sol_delta)).toString(), 4), sig: l.signature, note: l.kind === "LP_DEPOSIT" ? "added" : "removed" }));

  return (
    <>
      <div className="mt-6 flex items-center gap-4">
        <ConnectionBadge state={activity} />
      </div>
      <div className="mt-4 space-y-3">
        <DataNotice activity={activity} />
      </div>
      <div className="mt-4 grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Phones: chart, then trade and treasury, then history. Wide screens: chart and history on the left. */}
        <div className="contents xl:grid xl:min-w-0 xl:grid-cols-1 xl:content-start xl:gap-4">
          <div className="order-1 min-w-0"><ChartPanel mint={mint} symbol={symbol} activity={activity} /></div>
          <section aria-labelledby="t-tx" className="panel order-3 min-w-0">
            <h2 id="t-tx" className="border-b border-line px-5 py-4 font-display text-[18px] font-bold">Transaction history</h2>
            {d ? <TradeFeed trades={d.trades} /> : <p className="px-5 py-6 text-[14px] text-muted">Loading…</p>}
          </section>
        </div>
        <div className="order-2 grid min-w-0 grid-cols-1 content-start gap-4">
          <TradePanel mint={mint} symbol={symbol} />
          <section aria-labelledby="t-treasury" className="panel">
            <div className="flex items-center justify-between px-5 py-4">
              <h2 id="t-treasury" className="font-display text-[18px] font-semibold">Treasury</h2>
              <span className="tnum font-display text-[20px] font-semibold">{d?.treasury.balance ? sol(d.treasury.balance.lamports) : "—"}</span>
            </div>
            <dl className="tnum grid grid-cols-2 gap-y-3 border-y border-line px-5 py-4 text-[14px]">
              <dt className="text-muted">Fees collected</dt><dd className="text-right">{d ? sol(d.treasury.feesCollected) : "—"}</dd>
              <dt className="text-muted">Waiting to claim</dt><dd className="text-right">{d?.treasury.balance ? sol(d.treasury.balance.claimable, 4) : "—"}</dd>
              <dt className="text-muted">Tokens held</dt><dd className="text-right">{d ? tokens(d.treasury.tokensRetained) : "—"}</dd>
              <dt className="text-muted">Tokens burned</dt><dd className="text-right">{d ? tokens(d.treasury.tokensBurned) : "—"}</dd>
              <dt className="text-muted">Network fees paid</dt><dd className="text-right">{d ? sol(d.treasury.networkFees, 4) : "—"}</dd>
            </dl>
            <PoolPosition lp={d?.liquidity ?? null} priceE9={d?.market?.priceE9 ?? null} />
            <AllocationPanel a={d?.allocation ?? null} balance={d?.treasury.balance?.lamports ?? null} />
          </section>
          <section aria-labelledby="t-engine" className="panel">
            <h2 id="t-engine" className="border-b border-line px-5 py-4 font-display text-[18px] font-semibold">Engine</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 px-5 py-4 text-[14px]">
              <dt className="text-muted">State</dt><dd>{d?.engine.state ? ENGINE_LABEL[d.engine.state] ?? d.engine.state : "No report yet"}</dd>
              <dt className="text-muted">Mode</dt><dd>{engineModeLabel(d?.engine.mode ?? null)}</dd>
              <dt className="text-muted">Venue</dt><dd>{d?.market?.venue === "PUMPSWAP" ? "PumpSwap pool" : d?.market?.venue === "BONDING_CURVE" ? "Bonding curve" : "—"}</dd>
              {d?.engine.reason && (<><dt className="text-muted">Why</dt><dd>{d.engine.reason}</dd></>)}
            </dl>
            {config && (
              <details className="border-t border-line px-5 py-3 text-[14px]">
                <summary className="cursor-pointer text-muted hover:text-fg">Current configuration</summary>
                <dl className="tnum mt-3 grid grid-cols-[1fr_auto] gap-y-2">
                  {[
                    ["Buybacks", config.buybacks_enabled ? "on" : "off"],
                    ["Liquidity after graduation", config.liquidity_enabled ? "on" : "off"],
                    ["Burn share of bought tokens", `${Number(config.burn_bps) / 100}%`],
                    ["Per-operation cap", sol(String(config.max_spend_per_op))],
                    ["Daily limit", sol(String(config.daily_spend_limit))],
                    ["Minimum reserve", sol(String(config.min_reserve))],
                    ["Max slippage", `${Number(config.max_slippage_bps) / 100}%`],
                    ["Max price impact", `${Number(config.max_price_impact_bps) / 100}%`],
                    ["Wait between moves", Number(config.min_interval_ms) <= 15_000 ? "None" : `${Number(config.min_interval_ms) / 60000} min`],
                  ].map(([k, v]) => (
                    <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="text-right">{v}</dd></div>
                  ))}
                </dl>
              </details>
            )}
            <div className="border-t border-line">{d ? <EngineFeed ops={d.operations} /> : null}</div>
          </section>
        </div>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <History title="Creator fee history" rows={fees} empty="Claims of this token's creator fees appear here with their transactions." />
        <History title="Buyback history" rows={buybacks} empty="Treasury buybacks and any burns appear here." />
        <History title="Liquidity history" rows={lp} empty="Liquidity is only added after the token graduates to PumpSwap." />
      </div>
    </>
  );
}
