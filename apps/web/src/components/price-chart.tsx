"use client";
import { useEffect, useRef } from "react";
import { tinyNumber, usdCompact } from "@/lib/format";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";

export interface CandleRow {
  time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}
export interface OpMarker {
  time: number;
  kind: string;
}

const toSol = (e9: string) => Number(BigInt(e9)) / 1e18;

/** Candles from real trades only. Treasury operations are drawn as markers so they're never mistaken for organic flow. */
/** With `solUsd` the chart reads in market cap (USD), the way traders scan Pump.fun coins; without it, price in SOL. */
export function PriceChart({ candles, markers, height = 380, solUsd = null }: { candles: CandleRow[]; markers: OpMarker[]; height?: number; solUsd?: number | null }) {
  const usd = solUsd != null;
  // Pump.fun supply is 1B tokens, so market cap in lamports equals priceE9.
  const val = (e9: string) => (usd ? (Number(BigInt(e9)) / 1e9) * solUsd! : toSol(e9));
  const fmt = (p: number) => (usd ? usdCompact(p) : tinyNumber(p));
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<{ c: ISeriesApi<"Candlestick">; v: ISeriesApi<"Histogram"> } | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const c = createChart(host.current, {
      height,
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#76706b", fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-jakarta") || "system-ui, sans-serif", fontSize: 12, attributionLogo: true },
      grid: { vertLines: { color: "rgba(120,80,60,0.07)" }, horzLines: { color: "rgba(120,80,60,0.07)" } },
      rightPriceScale: { borderColor: "#e9e1db" },
      timeScale: { borderColor: "#e9e1db", timeVisible: true, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "#cbbdb4", labelBackgroundColor: "#171717" }, horzLine: { color: "#d93636", style: 2, labelBackgroundColor: "#d93636" } },
      localization: { priceFormatter: fmt },
    });
    const cs = c.addSeries(CandlestickSeries, {
      upColor: "#1f9d55",
      downColor: "#e04848",
      wickUpColor: "#1f9d55",
      wickDownColor: "#e04848",
      borderVisible: false,
      // The price is in the chart header; a tag here covers the axis labels.
      lastValueVisible: false,
      priceFormat: { type: "custom", minMove: usd ? 0.01 : 1e-12, formatter: fmt },
    });
    const vs = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, color: "rgba(120,100,90,0.25)", lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    cs.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.22 } });
    chart.current = c;
    series.current = { c: cs, v: vs };
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height, usd]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    s.c.setData(candles.map((k) => ({ time: k.time as UTCTimestamp, open: val(k.open), high: val(k.high), low: val(k.low), close: val(k.close) })));
    s.v.setData(
      candles.map((k) => ({
        time: k.time as UTCTimestamp,
        value: (Number(BigInt(k.volume)) / 1e9) * (usd ? solUsd! : 1),
        color: BigInt(k.close) >= BigInt(k.open) ? "rgba(31,157,85,0.28)" : "rgba(224,72,72,0.28)",
      })),
    );
    const times = new Set(candles.map((k) => k.time));
    const sorted = [...markers].sort((a, b) => a.time - b.time).filter((m) => times.size === 0 || m.time >= (candles[0]?.time ?? 0));
    createSeriesMarkers(
      s.c,
      sorted.map((m) => ({
        time: snap(m.time, candles) as UTCTimestamp,
        position: m.kind === "INVENTORY_SELL" ? ("aboveBar" as const) : ("belowBar" as const),
        color: m.kind === "INVENTORY_SELL" ? "#c92a2a" : "#171717",
        shape: m.kind === "INVENTORY_SELL" ? ("arrowDown" as const) : ("arrowUp" as const),
        // Labels collide with candles and the price scale; the legend under the chart explains the arrows.
        text: "",
      })),
    );
    chart.current?.timeScale().fitContent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, markers, solUsd, usd]);

  return <div ref={host} className="w-full" style={{ height }} role="img" aria-label={usd ? "Candlestick chart of the market cap in US dollars. A table of recent candles follows." : "Candlestick chart of the token price. A table of recent candles follows."} />;
}

function snap(t: number, candles: CandleRow[]): number {
  let best = candles[0]?.time ?? t;
  for (const c of candles) if (c.time <= t) best = c.time;
  return best;
}
