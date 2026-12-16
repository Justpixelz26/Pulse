import { formatUnits } from "@pulse/shared";

const day = (s: string) => new Date(s + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "Last 7 days" only when there are seven days of history; otherwise say where it starts. */
export function historyLabel(points: { day: string }[], days = 7): string {
  if (points.length >= days) return `Last ${days} days`;
  return points[0] ? `Since ${day(points[0].day)}` : `Last ${days} days`;
}

/**
 * Daily treasury balances as an area chart. The plot is an SVG stretched to its box;
 * labels are HTML so they stay readable at any width. With fewer than two points it renders nothing.
 */
export function AreaChart({ points, height = 200, axis = true, label }: { points: { day: string; lamports: string }[]; height?: number; axis?: boolean; label: string }) {
  if (points.length < 2) return null;
  const vals = points.map((p) => Number(BigInt(p.lamports)) / 1e9);
  const max = Math.max(...vals);
  const min = Math.min(...vals);
  const flat = max === min;
  const top = flat ? max * 1.5 || 1 : max + (max - min) * 0.15;
  const bottom = flat ? max * 0.5 : Math.max(0, min - (max - min) * 0.4);
  const xp = (i: number) => (i / (points.length - 1)) * 100;
  const yp = (v: number) => (1 - (v - bottom) / (top - bottom || 1)) * 100;
  const line = vals.map((v, i) => `${i ? "L" : "M"}${xp(i).toFixed(2)} ${yp(v).toFixed(2)}`).join(" ");
  const area = `${line} L100 100 L0 100 Z`;
  const ticks = [top, (bottom + top) / 2, bottom];
  const fmt = (v: number) => `${v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2)} SOL`;
  const last = vals.length - 1;
  const every = Math.ceil(points.length / 6);
  const summary = `${label}: ${points.map((p) => `${day(p.day)} ${formatUnits(BigInt(p.lamports), 9, 2)} SOL`).join(", ")}`;
  return (
    <div role="img" aria-label={summary} className={axis ? "grid grid-cols-[auto_minmax(0,1fr)] gap-x-3" : ""}>
      {axis && (
        <div aria-hidden className="tnum relative w-[56px] text-right text-[12px] text-faint" style={{ height }}>
          {ticks.map((t, i) => (
            <span key={i} className="absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${(i / 2) * 100}%` }}>{fmt(t)}</span>
          ))}
        </div>
      )}
      <div className="relative" style={{ height }}>
        {axis && [0, 50, 100].map((y) => <span key={y} aria-hidden className="absolute inset-x-0 h-px bg-line-soft" style={{ top: `${y}%` }} />)}
        <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          <defs>
            <linearGradient id="area-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#ff4848" stopOpacity="0.26" />
              <stop offset="1" stopColor="#ff4848" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <path d={area} fill="url(#area-fill)" />
          <path d={line} fill="none" stroke="#ff4848" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <span aria-hidden className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-pulse shadow-[0_0_0_5px_rgb(255_72_72/0.18)]" style={{ left: `${xp(last)}%`, top: `${yp(vals[last]!)}%` }} />
      </div>
      {axis && (
        <>
          <span />
          <div aria-hidden className="relative mt-2 h-4 text-[12px] text-faint">
            {points.map((p, i) =>
              i % every === 0 || i === last ? (
                <span key={p.day} className={`absolute whitespace-nowrap ${i === 0 ? "" : i === last ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${xp(i)}%` }}>{day(p.day)}</span>
              ) : null,
            )}
          </div>
        </>
      )}
    </div>
  );
}
