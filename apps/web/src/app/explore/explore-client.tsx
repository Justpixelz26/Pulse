"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { TokenRow } from "@pulse/database";
import { shortAddress } from "@pulse/shared";
import { IconArrowRight, IconSearch } from "@/components/icons";
import { CopyButton } from "@/components/copy-button";
import { Empty } from "@/components/states";
import { Mascot } from "@/components/mascot";
import { onTabKeys } from "@/components/tabs";
import { engineBadge, TokenAvatar } from "@/components/token-bits";
export { engineBadge, TokenAvatar };
import { bps, mcapUsd, sol, usdOrSol } from "@/lib/format";
import { useSolUsd } from "@/components/use-sol-usd";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "recent", label: "Newest" },
  { id: "treasury", label: "Treasury" },
  { id: "volume", label: "Volume" },
  { id: "active", label: "Active" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

const ACTIVE = new Set(["ACTIVE", "SIMULATION", "MONITORING", "INSUFFICIENT_FUNDS"]);
const big = (v: string | null) => (v == null ? -1n : BigInt(v));

export function ExploreClient({ tokens, solUsd: initialUsd = null }: { tokens: TokenRow[]; solUsd?: number | null }) {
  const solUsd = useSolUsd(initialUsd);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let r = tokens.filter((t) => !needle || t.name.toLowerCase().includes(needle) || t.symbol.toLowerCase().includes(needle) || t.mint.toLowerCase() === needle);
    if (filter === "active") r = r.filter((t) => t.engineState && ACTIVE.has(t.engineState));
    const by = (f: (t: TokenRow) => bigint) => [...r].sort((a, b) => (f(b) > f(a) ? 1 : f(b) < f(a) ? -1 : 0));
    if (filter === "recent") r = [...r].sort((a, b) => (b.launchedAt ?? b.createdAt).localeCompare(a.launchedAt ?? a.createdAt));
    if (filter === "treasury") r = by((t) => big(t.treasuryLamports));
    if (filter === "volume") r = by((t) => big(t.volume24hLamports));
    return r;
  }, [tokens, filter, q]);

  return (
    <section aria-label="Tokens" className="panel mt-6 p-3 sm:p-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <label className="relative block lg:w-[420px]">
          <span className="sr-only">Search tokens by name, ticker or address</span>
          <IconSearch className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, ticker or address" className="field rounded-full pl-12" />
        </label>
        <div role="tablist" aria-label="Filter tokens" onKeyDown={onTabKeys} className="seg max-w-full overflow-x-auto [mask-image:linear-gradient(90deg,#000_88%,transparent)] sm:[mask-image:none]">
          {FILTERS.map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id} tabIndex={filter === f.id ? 0 : -1} onClick={() => setFilter(f.id)} className="shrink-0">
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {tokens.length === 0 ? (
        <div className="mt-4 flex flex-col items-center px-4 py-10 text-center">
          <Mascot name="collect" className="w-[150px]" />
          <p className="mt-4 font-display text-[22px] font-bold tracking-[-0.02em]">No tokens yet</p>
          <p className="mt-2 max-w-[46ch] text-[15px] leading-relaxed text-muted">
            Tokens appear here once they launch through Pulse or are registered by the operator. Listings are never filled with examples.
          </p>
          <Link href="/launch" prefetch={false} className="btn btn-primary mt-6">Launch the first one</Link>
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-4"><Empty title="No tokens match">Try a different name, ticker or filter.</Empty></div>
      ) : (
        <ul className="mt-4 grid gap-3">
          {rows.map((t) => (
            <li key={t.mint} className="tile lift relative flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center">
              <div className="flex min-w-0 items-center gap-4 lg:w-[300px]">
                <TokenAvatar t={t} size={56} />
                <div className="min-w-0">
                  <Link href={`/token/${t.mint}`} className="block truncate font-display text-[19px] font-extrabold tracking-[-0.02em] after:absolute after:inset-0 after:rounded-[16px]">
                    ${t.symbol}
                  </Link>
                  <span className="block truncate text-[14px] text-muted">{t.name}</span>
                  <span className="relative z-10 mt-1 inline-flex items-center gap-1 text-[12px] text-faint">{shortAddress(t.mint)} <CopyButton value={t.mint} label={`Copy ${t.symbol} contract address`} /></span>
                </div>
              </div>
              <dl className="tnum grid flex-1 grid-cols-2 gap-x-4 gap-y-3 text-[14px] sm:grid-cols-4">
                <div><dt className="text-[12px] text-muted">Treasury</dt><dd className="text-[16px] font-bold">{sol(t.treasuryLamports)}</dd></div>
                <div><dt className="text-[12px] text-muted">Volume (24h)</dt><dd className="text-[16px] font-bold">{usdOrSol(t.volume24hLamports, solUsd)}</dd></div>
                <div><dt className="text-[12px] text-muted">Market cap</dt><dd className="text-[16px] font-bold">{mcapUsd(t.priceE9, solUsd)}</dd></div>
                <div><dt className="text-[12px] text-muted">24h</dt><dd className={`text-[16px] font-bold ${t.priceChange24hBps == null ? "text-faint" : t.priceChange24hBps > 0 ? "text-up" : t.priceChange24hBps < 0 ? "text-down" : "text-muted"}`}>{bps(t.priceChange24hBps, true)}</dd></div>
              </dl>
              <div className="flex items-center justify-between gap-4 lg:w-[190px] lg:justify-end">
                {engineBadge(t)}
                <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-full bg-blush text-pulse-ink"><IconArrowRight className="h-5 w-5" /></span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 && rows.length < 6 && (
        <p className="mt-4 flex items-center gap-3 rounded-[16px] bg-blush/60 px-4 py-3 text-[14px] text-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/mascots/coin.webp" alt="" width={24} height={26} className="h-6 w-auto" />
          New tokens appear here as soon as they launch through Pulse.
          <Link href="/launch" prefetch={false} className="ml-auto shrink-0 font-semibold text-pulse-ink underline decoration-2 underline-offset-4">Launch one</Link>
        </p>
      )}
    </section>
  );
}
