import type { PlatformEvent } from "@pulse/database";
import { solscanTx, type Network } from "@pulse/shared";
import { ago, sol } from "@/lib/format";
import { IconArrowRight, IconCycle, IconLayers } from "./icons";

const KIND: Record<string, { label: string; icon: "in" | "cycle" | "layers" }> = {
  FEE_COLLECTED: { label: "Fees collected", icon: "in" },
  BUYBACK: { label: "Buyback", icon: "cycle" },
  LP_DEPOSIT: { label: "Liquidity added", icon: "layers" },
  LP_WITHDRAW: { label: "Liquidity removed", icon: "layers" },
  BURN: { label: "Tokens burned", icon: "cycle" },
};

function KindIcon({ k }: { k: "in" | "cycle" | "layers" }) {
  if (k === "cycle") return <IconCycle className="h-[18px] w-[18px]" />;
  if (k === "layers") return <IconLayers className="h-[18px] w-[18px]" />;
  return <IconArrowRight className="h-[18px] w-[18px] -rotate-45" />;
}

/** Treasury ledger events across Pulse tokens. Every row links to its transaction. */
export function ActivityList({ events, network, empty }: { events: PlatformEvent[]; network: Network; empty: string }) {
  if (events.length === 0) return <p className="px-1 py-6 text-[14px] leading-relaxed text-muted">{empty}</p>;
  return (
    <ul className="@container divide-y divide-line-soft">
      {events.map((e) => {
        const k = KIND[e.kind] ?? { label: e.kind, icon: "cycle" as const };
        const v = BigInt(e.solDelta);
        let href: string | null = null;
        try { href = solscanTx(e.signature, network); } catch { href = null; }
        const row = (
          <>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blush text-pulse"><KindIcon k={k.icon} /></span>
            <span className="min-w-[7.5rem] flex-1 truncate text-[14px] font-semibold @md:text-[15px]">{k.label}</span>
            <span className="hidden rounded-full border border-line px-2.5 py-0.5 text-[12px] font-semibold text-muted @lg:inline">{e.symbol}</span>
            <span className={`tnum shrink-0 text-right text-[14px] font-semibold @md:w-[108px] @md:text-[15px] ${v > 0n ? "text-up" : v < 0n ? "text-down" : "text-muted"}`}>
              {v > 0n ? "+" : ""}{sol(e.solDelta)}
            </span>
            <span className="tnum w-[52px] shrink-0 text-right text-[12px] text-faint @md:w-[64px] @md:text-[13px]">{ago(e.blockTime)}</span>
          </>
        );
        return (
          <li key={`${e.signature}-${e.kind}`}>
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className="flex min-h-[56px] items-center gap-3 rounded-[12px] px-1 transition-colors hover:bg-raised/60" aria-label={`${k.label}, ${e.symbol}, ${sol(e.solDelta)}, ${ago(e.blockTime)}. View on Solscan`}>
                {row}
              </a>
            ) : (
              <div className="flex min-h-[56px] items-center gap-3 px-1">{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
