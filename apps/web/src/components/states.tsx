import type { ReactNode } from "react";

export type StatState = "live" | "prelaunch" | "stale" | "unavailable" | "simulation";

const STATE_COPY: Record<StatState, { label: string; dot: string }> = {
  live: { label: "Live", dot: "bg-up" },
  prelaunch: { label: "Prelaunch", dot: "bg-faint" },
  stale: { label: "Stale", dot: "bg-warn" },
  unavailable: { label: "Unavailable", dot: "bg-down" },
  simulation: { label: "Simulation", dot: "bg-warn" },
};

export function StateBadge({ state, children }: { state: StatState; children?: ReactNode }) {
  const s = STATE_COPY[state];
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-muted">
      <span className={`h-2 w-2 shrink-0 rounded-full ${s.dot}`} aria-hidden />
      {children ?? s.label}
    </span>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn" | "error"; title: string; children?: ReactNode }) {
  const border = tone === "error" ? "border-down/50" : tone === "warn" ? "border-warn/40" : "border-line";
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-[10px] border ${border} bg-surface px-5 py-4`}>
      <p className="font-semibold text-fg">{title}</p>
      {children && <div className="mt-1 text-[14px] leading-relaxed text-muted">{children}</div>}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 px-6 py-10">
      <p className="font-display text-[18px] font-semibold">{title}</p>
      {children && <div className="max-w-[56ch] text-[14px] leading-relaxed text-muted">{children}</div>}
      {action}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`block animate-pulse rounded bg-raised ${className}`} />;
}
