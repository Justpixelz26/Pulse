"use client";
import { useEffect, useRef, useState } from "react";

/**
 * The hero heartbeat: the logo's waveform, extended across the page. A dim
 * base line holds the shape; a single brighter trace runs along it like a
 * monitor sweep. Decorative only (aria-hidden): it never encodes market data.
 */
// Logo zig-zag normalised to a 0..1 box (from components/logo.tsx MARK_POINTS).
const BEAT = [
  [0, 0.597],
  [0.066, 0.383],
  [0.155, 0.756],
  [0.302, 0],
  [0.367, 1],
  [0.494, 0.459],
  [0.543, 0.597],
] as const;

function beatPath(width: number, height: number, beats: number[]): string {
  const mid = height * 0.6;
  const amp = height * 0.92;
  const w = width;
  let d = `M0 ${mid}`;
  for (const cx of beats) {
    const bw = Math.min(260, w * 0.26);
    const x0 = cx - bw * 0.27;
    d += ` L${x0.toFixed(1)} ${mid}`;
    for (const [px, py] of BEAT) d += ` L${(x0 + px * bw).toFixed(1)} ${(mid + (py - 0.597) * amp).toFixed(1)}`;
  }
  d += ` L${w} ${mid}`;
  return d;
}

export function Heartbeat({ className = "", beats = [0.62], height = 220, glow = false }: { className?: string; beats?: number[]; height?: number; glow?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const [w, setW] = useState(1200);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(320, Math.round(e!.contentRect.width))));
    ro.observe(el);
    // Pause the sweep while it is off screen, so it doesn't repaint for nothing.
    const io = new IntersectionObserver(([e]) => el.classList.toggle("hb-off", !e?.isIntersecting));
    io.observe(el);
    return () => { ro.disconnect(); io.disconnect(); };
  }, []);
  const d = beatPath(w, height, beats.map((b) => b * w));
  return (
    <svg ref={ref} aria-hidden viewBox={`0 ${-height * 0.1} ${w} ${height * 1.2}`} className={`block w-full overflow-visible ${className}`} style={{ height: height * 1.2 }}>
      {glow && <path d={d} fill="none" stroke="var(--color-pulse)" strokeOpacity={0.16} strokeWidth={6} strokeLinejoin="round" />}
      <path d={d} fill="none" stroke="var(--color-pulse)" strokeOpacity={0.28} strokeWidth={3} strokeLinejoin="miter" strokeMiterlimit={8} />
      <path d={d} pathLength={1000} fill="none" stroke="var(--color-pulse)" strokeWidth={3.4} strokeLinejoin="miter" strokeMiterlimit={8} className="hb-trace" />
      <style>{`
        .hb-trace { stroke-dasharray: 260 740; animation: hb-run 3.2s linear infinite; }
        .hb-off .hb-trace { animation-play-state: paused; }
        @keyframes hb-run { from { stroke-dashoffset: 1000; } to { stroke-dashoffset: 0; } }
        @media (prefers-reduced-motion: reduce) { .hb-trace { animation: none; stroke-dasharray: none; } }
      `}</style>
    </svg>
  );
}
