import { describe, expect, it } from "vitest";
import { parseUnits, formatUnits, applyBps, sol, formatSol, solscanTx, solscanAccount } from "@pulse/shared";

describe("integer money", () => {
  it("parses decimals exactly with no float error", () => {
    expect(parseUnits("0.1", 9) + parseUnits("0.2", 9)).toBe(parseUnits("0.3", 9));
    expect(sol("12.48")).toBe(12_480_000_000n);
    expect(parseUnits("-1.5", 6)).toBe(-1_500_000n);
  });
  it("rejects garbage and over-precision", () => {
    expect(() => parseUnits("1e9", 9)).toThrow();
    expect(() => parseUnits("0.0000000001", 9)).toThrow();
    expect(() => parseUnits("abc", 9)).toThrow();
  });
  it("formats for display", () => {
    expect(formatSol(12_480_000_000n)).toBe("12.48");
    expect(formatUnits(1_000_000_000_000n, 9, 2)).toBe("1,000");
    expect(formatSol(-5n, 9)).toBe("-0.000000005");
  });
  it("applies bps rounding down", () => {
    expect(applyBps(999n, 3_333)).toBe(332n);
    expect(() => applyBps(1n, 10_001)).toThrow();
  });
  it("builds Solscan links with cluster and validates input", () => {
    const sig = "5".repeat(88);
    expect(solscanTx(sig, "devnet")).toBe(`https://solscan.io/tx/${sig}?cluster=devnet`);
    expect(solscanTx(sig, "mainnet-beta")).toBe(`https://solscan.io/tx/${sig}`);
    expect(() => solscanTx("not a sig<script>", "devnet")).toThrow();
    expect(() => solscanAccount("0OIl", "devnet")).toThrow();
  });
});
