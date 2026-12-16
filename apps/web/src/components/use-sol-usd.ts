"use client";
import { useEffect, useState } from "react";

let cached: number | null = null;
let inflight: Promise<number | null> | null = null;

/** SOL/USD for display. `initial` comes from the server render when available. */
export function useSolUsd(initial: number | null = null): number | null {
  const [v, setV] = useState<number | null>(initial ?? cached);
  useEffect(() => {
    let live = true;
    const load = () => {
      inflight ??= fetch("/api/sol-usd").then((r) => r.json()).then((j: { usd: number | null }) => (cached = j.usd ?? cached)).catch(() => cached).finally(() => { inflight = null; });
      inflight.then((x) => live && x != null && setV(x));
    };
    load();
    const id = setInterval(load, 60_000);
    return () => { live = false; clearInterval(id); };
  }, []);
  return v;
}
