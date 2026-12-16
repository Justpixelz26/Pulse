import { formatUnits } from "@pulse/shared";

/** All amounts arrive as integer strings; formatting is display-only. */
export function sol(lamports: string | null | undefined, dp = 2): string {
  if (lamports == null) return "—";
  const v = BigInt(lamports);
  const abs = v < 0n ? -v : v;
  // Small amounts (fees, dust) keep enough digits to stay visible instead of rounding to 0.
  const places = abs === 0n ? 0 : abs < 1_000_000n ? 6 : abs < 10_000_000n ? Math.max(dp, 4) : dp;
  return `${formatUnits(v, 9, places)} SOL`;
}

const SUB = "₀₁₂₃₄₅₆₇₈₉";
/** 0.00000003377 -> "0.0₇3377": the zero count in subscript, as trading terminals show tiny prices. */
export function tinyNumber(x: number, sig = 4): string {
  if (!Number.isFinite(x)) return "—";
  if (x === 0) return "0";
  if (x >= 0.001) return x.toLocaleString("en-US", { maximumSignificantDigits: sig + 1 });
  const exp = Math.floor(Math.log10(x));
  const zeros = -exp - 1;
  const digits = Math.round(x * 10 ** (-exp + sig - 1)).toString().replace(/0+$/, "") || "0";
  return `0.0${String(zeros).split("").map((d) => SUB[Number(d)]).join("")}${digits}`;
}

export function solShort(lamports: string | null | undefined): string {
  if (lamports == null) return "—";
  const v = BigInt(lamports);
  const abs = v < 0n ? -v : v;
  if (abs >= 1_000_000_000_000n) return `${formatUnits(v / 1_000_000n, 3, 1)}k SOL`;
  return sol(lamports, abs < 1_000_000_000n ? 4 : 2);
}

/** priceE9 = lamports per whole token * 1e9. Returns SOL per token with significant digits. */
export function price(priceE9: string | null | undefined): string {
  if (priceE9 == null) return "—";
  return `${tinyNumber(Number(BigInt(priceE9)) / 1e18)} SOL`;
}

/** Market cap in SOL for pump coins (1B supply). */
export function mcap(priceE9: string | null | undefined): string {
  if (priceE9 == null) return "—";
  // priceE9 is lamports per token * 1e9; Pump.fun supply is 1e9 tokens, so market cap in lamports equals priceE9.
  return solShort(priceE9);
}

/** Compact USD: $940, $12.3K, $1.2M, $3.4B. */
export function usdCompact(x: number): string {
  if (!Number.isFinite(x)) return "—";
  const a = Math.abs(x);
  const f = (v: number, u: string) => `$${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1).replace(/\.0$/, "") : v.toFixed(2).replace(/\.?0+$/, "")}${u}`;
  if (a >= 1e9) return f(x / 1e9, "B");
  if (a >= 1e6) return f(x / 1e6, "M");
  if (a >= 1e3) return f(x / 1e3, "K");
  return `$${x.toFixed(a >= 10 ? 0 : 2)}`;
}

/** Lamports shown in USD when the SOL price is known, otherwise in SOL. */
export function usdOrSol(lamports: string | null | undefined, solUsd: number | null): string {
  if (lamports == null) return "—";
  if (solUsd == null) return solShort(lamports);
  return usdCompact((Number(BigInt(lamports)) / 1e9) * solUsd);
}

/** Market cap the way traders read it: USD when the SOL price is known (Pump.fun supply is 1B tokens). */
export function mcapUsd(priceE9: string | null | undefined, solUsd: number | null): string {
  if (priceE9 == null) return "—";
  return solUsd == null ? mcap(priceE9) : usdOrSol(priceE9, solUsd);
}

/** Price per token in USD (tiny prices keep the subscript-zero style), or SOL as a fallback. */
export function priceUsd(priceE9: string | null | undefined, solUsd: number | null): string {
  if (priceE9 == null) return "—";
  if (solUsd == null) return price(priceE9);
  return `$${tinyNumber((Number(BigInt(priceE9)) / 1e18) * solUsd)}`;
}

export function bps(v: number | null | undefined, signed = false): string {
  if (v == null) return "—";
  const s = (v / 100).toFixed(2) + "%";
  return signed && v > 0 ? `+${s}` : s;
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}
