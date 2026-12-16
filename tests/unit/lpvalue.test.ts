import { describe, expect, it } from "vitest";
import { lpPositionValue } from "@pulse/blockchain";

describe("lpPositionValue", () => {
  it("is the pro-rata share of pool liquidity, rounded down", () => {
    const v = lpPositionValue(25n, 100n, 1_000_003n, 4_000_001n);
    expect(v.valueQuote).toBe(250_000n);
    expect(v.valueBase).toBe(1_000_000n);
    expect(v.sharePpm).toBe(250_000n);
  });
  it("is zero for no position or an empty pool", () => {
    expect(lpPositionValue(0n, 100n, 10n, 10n)).toEqual({ valueQuote: 0n, valueBase: 0n, sharePpm: 0n });
    expect(lpPositionValue(5n, 0n, 10n, 10n)).toEqual({ valueQuote: 0n, valueBase: 0n, sharePpm: 0n });
  });
  it("matches the live TEST numbers' scale without overflow", () => {
    const v = lpPositionValue(18_621_082_275n, 4_000_000_000_000n, 90_000_000_000n, 200_000_000_000_000_000n);
    expect(v.valueQuote).toBe((90_000_000_000n * 18_621_082_275n) / 4_000_000_000_000n);
  });
});
