import { describe, expect, it, vi, afterEach } from "vitest";
import { Keypair } from "@solana/web3.js";
import { pickPriorityFee, SolanaGateway } from "@pulse/blockchain";

describe("pickPriorityFee", () => {
  it("uses the floor when there are no samples or only zeros", () => {
    expect(pickPriorityFee([], 20_000, 500_000)).toBe(20_000);
    expect(pickPriorityFee([0, 0, 0], 20_000, 500_000)).toBe(20_000);
  });
  it("takes the 75th percentile of non-zero samples", () => {
    expect(pickPriorityFee([0, 30_000, 40_000, 50_000, 60_000], 20_000, 500_000)).toBe(50_000);
  });
  it("clamps to the floor and the cap", () => {
    expect(pickPriorityFee([1, 2, 3], 20_000, 500_000)).toBe(20_000);
    expect(pickPriorityFee([9_000_000, 9_000_000], 20_000, 500_000)).toBe(500_000);
  });
  it("never lets the cap fall below the floor", () => {
    expect(pickPriorityFee([100_000], 20_000, 10_000)).toBe(20_000);
  });
});

function fakeRpc(conn: Record<string, unknown>) {
  return { primary: () => conn, call: (fn: (c: unknown) => unknown) => fn(conn) } as never;
}

describe("SolanaGateway delivery", () => {
  afterEach(() => vi.useRealTimers());

  it("re-sends the same signed bytes until the transaction confirms", async () => {
    vi.useFakeTimers();
    const bytes = new Uint8Array([1, 2, 3]);
    const sent: Array<{ bytes: Uint8Array; skipPreflight: boolean }> = [];
    let statusCalls = 0;
    const conn = {
      sendRawTransaction: async (b: Uint8Array, o: { skipPreflight: boolean }) => {
        sent.push({ bytes: b, skipPreflight: o.skipPreflight });
        return "SIG";
      },
      getSignatureStatuses: async () => {
        statusCalls++;
        return { value: [statusCalls >= 4 ? { err: null, confirmationStatus: "confirmed" } : null] };
      },
      getBlockHeight: async () => 100,
    };
    const gw = new SolanaGateway(fakeRpc(conn), {
      signer: Keypair.generate(),
      poolFor: async () => null,
      priorityMicroLamports: 20_000,
      computeUnitLimit: 400_000,
    });
    const sig = await gw.send({ serialized: bytes, lastValidBlockHeight: 200 });
    const p = gw.confirm(sig, 200);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(p).resolves.toBe("confirmed");
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.every((s) => s.bytes === bytes)).toBe(true);
    expect(sent[0]!.skipPreflight).toBe(false);
    expect(sent.slice(1).every((s) => s.skipPreflight)).toBe(true);
  });

  it("stops re-sending and reports expired once the blockhash is past its last valid height", async () => {
    vi.useFakeTimers();
    let height = 100;
    let sends = 0;
    const conn = {
      sendRawTransaction: async () => {
        sends++;
        return "SIG2";
      },
      getSignatureStatuses: async () => ({ value: [null] }),
      getBlockHeight: async () => (height += 30),
    };
    const gw = new SolanaGateway(fakeRpc(conn), {
      signer: Keypair.generate(),
      poolFor: async () => null,
      priorityMicroLamports: 20_000,
      computeUnitLimit: 400_000,
    });
    const sig = await gw.send({ serialized: new Uint8Array([9]), lastValidBlockHeight: 200 });
    const p = gw.confirm(sig, 200);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(p).resolves.toBe("expired");
    const after = sends;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sends).toBe(after);
  });
});
