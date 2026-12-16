import "server-only";

const SOL_MINT = "So11111111111111111111111111111111111111112";

/** Live SOL/USD from public price feeds (Jupiter, then Coinbase), cached for a minute.
 *  Returns null when no feed answers: callers then show SOL figures instead of guessing. */
export async function solUsd(): Promise<number | null> {
  const sources: [string, (j: unknown) => unknown][] = [
    [`https://lite-api.jup.ag/price/v3?ids=${SOL_MINT}`, (j) => (j as Record<string, { usdPrice?: number }>)[SOL_MINT]?.usdPrice],
    ["https://api.coinbase.com/v2/prices/SOL-USD/spot", (j) => (j as { data?: { amount?: string } }).data?.amount],
  ];
  for (const [url, pick] of sources) {
    try {
      const res = await fetch(url, { next: { revalidate: 60 }, signal: AbortSignal.timeout(3000) });
      if (!res.ok) continue;
      const v = Number(pick(await res.json()));
      if (Number.isFinite(v) && v > 1 && v < 100_000) return v;
    } catch {
      /* try the next feed */
    }
  }
  return null;
}
