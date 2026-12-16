import type { TokenRow } from "@pulse/database";
import { StateBadge } from "./states";

export function engineBadge(t: TokenRow) {
  const s = t.engineState;
  if (!s) return <StateBadge state="prelaunch">Not started</StateBadge>;
  if (s === "ACTIVE") return <StateBadge state="live">Active</StateBadge>;
  if (s === "SIMULATION") return <StateBadge state="simulation">Simulating</StateBadge>;
  if (s === "MONITORING") return <StateBadge state="live">Monitoring</StateBadge>;
  if (s === "INSUFFICIENT_FUNDS") return <StateBadge state="stale">Accumulating</StateBadge>;
  if (s === "PAUSED") return <StateBadge state="unavailable">Paused</StateBadge>;
  if (s === "ERROR") return <StateBadge state="unavailable">Stopped</StateBadge>;
  return <StateBadge state="stale">{s === "STALE_DATA" ? "Stale data" : s === "MIGRATING" ? "Graduating" : s}</StateBadge>;
}

export function TokenAvatar({ t, size = 44 }: { t: Pick<TokenRow, "imageUrl" | "symbol">; size?: number }) {
  return t.imageUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={t.imageUrl} alt="" width={size} height={size} loading="lazy" className="shrink-0 rounded-full border border-line bg-raised object-cover" style={{ width: size, height: size }} />
  ) : (
    <span aria-hidden className="flex shrink-0 items-center justify-center rounded-full border border-line bg-raised font-display text-[13px] font-semibold text-muted" style={{ width: size, height: size }}>
      {t.symbol.slice(0, 3)}
    </span>
  );
}

