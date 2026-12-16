/**
 * Integer money helpers. All on-chain amounts are carried as bigint base units
 * (lamports for SOL, raw token units for SPL tokens). Floating point is never
 * used for accounting; `formatUnits` exists only for display.
 */

export const LAMPORTS_PER_SOL = 1_000_000_000n;
export const BPS_DENOMINATOR = 10_000n;

export type Lamports = bigint;

/** Parse a decimal string ("1.25") into base units without touching floats. */
export function parseUnits(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid decimal amount: "${value}"`);
  }
  const negative = trimmed.startsWith("-");
  const [whole = "0", frac = ""] = trimmed.replace("-", "").split(".");
  if (frac.length > decimals) {
    throw new Error(`Too many decimal places (${frac.length} > ${decimals})`);
  }
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
  return negative ? -units : units;
}

/** Format base units as a decimal string. Display only. */
export function formatUnits(units: bigint, decimals: number, maxFraction = decimals): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let frac = (abs % base).toString().padStart(decimals, "0").slice(0, maxFraction);
  frac = frac.replace(/0+$/, "");
  const wholeStr = whole.toLocaleString("en-US");
  return `${negative ? "-" : ""}${wholeStr}${frac ? `.${frac}` : ""}`;
}

export const sol = (value: string): Lamports => parseUnits(value, 9);
export const formatSol = (lamports: Lamports, maxFraction = 4): string => formatUnits(lamports, 9, maxFraction);

/** amount * bps / 10_000, rounded down (never over-allocates). */
export function applyBps(amount: bigint, bps: bigint | number): bigint {
  const b = BigInt(bps);
  if (b < 0n || b > BPS_DENOMINATOR) throw new Error(`bps out of range: ${b}`);
  return (amount * b) / BPS_DENOMINATOR;
}

export function minBig(...values: bigint[]): bigint {
  if (values.length === 0) throw new Error("minBig needs at least one value");
  return values.reduce((a, b) => (b < a ? b : a));
}

export function maxBig(...values: bigint[]): bigint {
  if (values.length === 0) throw new Error("maxBig needs at least one value");
  return values.reduce((a, b) => (b > a ? b : a));
}

/** JSON-safe bigint serialisation for API payloads. */
export function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}
