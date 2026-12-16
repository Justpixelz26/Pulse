import {
  ComputeBudgetProgram,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type Keypair,
  type TransactionInstruction,
} from "@solana/web3.js";
import type { PlannedOperation } from "@pulse/shared";
import type { RpcPool } from "./rpc";
import {
  buildCurveBuybackInstructions,
  buildLpDepositInstructions,
  buildPoolBuybackInstructions,
  buildBurnInstruction,
  buildCurveSellInstructions,
  buildPoolSellInstructions,
  buildCollectFeeInstructions,
} from "./pump";

// Structural copy of the market-engine gateway types (avoids a package cycle).
export interface BuiltTransaction {
  serialized: Uint8Array;
  lastValidBlockHeight: number;
}

export interface GatewayConfig {
  /** Treasury signer for this token. Loaded from a file on the worker host only. */
  signer: Keypair;
  /** Resolves the validated pool for a mint (null pre-graduation). */
  poolFor: (mint: string) => Promise<string | null>;
  /** Floor for the compute-unit price (micro-lamports). */
  priorityMicroLamports: number;
  /** Cap for the compute-unit price; the fee follows recent network fees between floor and cap. */
  priorityMaxMicroLamports?: number;
  computeUnitLimit: number;
}

/**
 * Chooses a compute-unit price from recent prioritization-fee samples for the
 * accounts a transaction writes: the 75th percentile of non-zero samples,
 * clamped to [floor, cap]. With no samples it uses the floor.
 */
export function pickPriorityFee(samples: number[], floor: number, cap: number, percentile = 0.75): number {
  const lo = Math.max(0, Math.floor(floor));
  const hi = Math.max(lo, Math.floor(cap));
  const xs = samples.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (xs.length === 0) return lo;
  const idx = Math.min(xs.length - 1, Math.ceil(percentile * xs.length) - 1);
  return Math.min(hi, Math.max(lo, Math.floor(xs[Math.max(0, idx)]!)));
}

const RESEND_EVERY_MS = 2_000;

/**
 * Implements the executor's TransactionGateway against Solana.
 * Holds the only reference to a treasury signer in the system.
 */
export class SolanaGateway {
  /** Signed transactions awaiting confirmation, kept so the same bytes can be re-sent. */
  private readonly inFlight = new Map<string, Uint8Array>();
  /** Compute-unit price used by the most recent build (for logs/tests). */
  lastPriorityMicroLamports = 0;

  constructor(
    private readonly rpc: RpcPool,
    private readonly cfg: GatewayConfig,
  ) {}

  private async priorityFor(ixs: TransactionInstruction[]): Promise<number> {
    const floor = this.cfg.priorityMicroLamports;
    const cap = this.cfg.priorityMaxMicroLamports ?? floor;
    if (cap <= floor) return floor;
    const writable = new Map<string, PublicKey>();
    writable.set(this.cfg.signer.publicKey.toBase58(), this.cfg.signer.publicKey);
    for (const ix of ixs) for (const k of ix.keys) if (k.isWritable) writable.set(k.pubkey.toBase58(), k.pubkey);
    try {
      const fees = await this.rpc.call((c) =>
        c.getRecentPrioritizationFees({ lockedWritableAccounts: [...writable.values()].slice(0, 128) }),
      );
      return pickPriorityFee(fees.map((f) => f.prioritizationFee), floor, cap);
    } catch {
      return floor;
    }
  }

  private async instructionsFor(op: PlannedOperation): Promise<TransactionInstruction[]> {
    const conn = this.rpc.primary();
    const owner = this.cfg.signer.publicKey;
    const mint = new PublicKey(op.mint);
    const slippagePct = op.maxSlippageBps / 100;
    switch (op.kind) {
      case "FEE_CLAIM":
        return buildCollectFeeInstructions(conn, owner, [mint]);
      case "BUYBACK": {
        const pool = await this.cfg.poolFor(op.mint);
        return pool
          ? buildPoolBuybackInstructions(conn, new PublicKey(pool), owner, op.quoteAmount, slippagePct)
          : buildCurveBuybackInstructions(conn, mint, owner, op.quoteAmount, slippagePct);
      }
      case "LP_DEPOSIT": {
        const pool = await this.cfg.poolFor(op.mint);
        if (!pool) throw new Error("no validated PumpSwap pool");
        return (await buildLpDepositInstructions(conn, new PublicKey(pool), owner, op.quoteAmount, slippagePct)).instructions;
      }
      case "BURN":
        return [await buildBurnInstruction(conn, mint, owner, op.baseAmount)];
      case "INVENTORY_SELL": {
        const pool = await this.cfg.poolFor(op.mint);
        return pool
          ? buildPoolSellInstructions(conn, new PublicKey(pool), owner, op.baseAmount, slippagePct)
          : buildCurveSellInstructions(conn, mint, owner, op.baseAmount, slippagePct);
      }
      case "LP_WITHDRAW":
        throw new Error("LP withdrawals are operator-only and not automated");
    }
  }

  async build(op: PlannedOperation): Promise<BuiltTransaction> {
    const ixs = await this.instructionsFor(op);
    const price = await this.priorityFor(ixs);
    this.lastPriorityMicroLamports = price;
    const { blockhash, lastValidBlockHeight } = await this.rpc.call((c) => c.getLatestBlockhash("confirmed"));
    const message = new TransactionMessage({
      payerKey: this.cfg.signer.publicKey,
      recentBlockhash: blockhash,
      instructions: [
        ComputeBudgetProgram.setComputeUnitLimit({ units: this.cfg.computeUnitLimit }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price }),
        ...ixs,
      ],
    }).compileToV0Message();
    const tx = new VersionedTransaction(message);
    tx.sign([this.cfg.signer]);
    return { serialized: tx.serialize(), lastValidBlockHeight };
  }

  async simulate(tx: BuiltTransaction) {
    const vtx = VersionedTransaction.deserialize(tx.serialized);
    const res = await this.rpc.call((c) => c.simulateTransaction(vtx, { sigVerify: true, commitment: "confirmed" }));
    return {
      ok: res.value.err === null,
      error: res.value.err ? JSON.stringify(res.value.err) : undefined,
      logs: res.value.logs ?? [],
    };
  }

  async send(tx: BuiltTransaction): Promise<string> {
    // First send runs preflight. confirm() then re-sends the SAME signed bytes
    // until it lands or its blockhash expires. Same signature, so it can land
    // at most once; never re-signed with a new blockhash.
    const sig = await this.rpc.primary().sendRawTransaction(tx.serialized, { skipPreflight: false, maxRetries: 0 });
    this.inFlight.set(sig, tx.serialized);
    return sig;
  }

  private resend(signature: string) {
    const bytes = this.inFlight.get(signature);
    if (!bytes) return;
    this.rpc
      .primary()
      .sendRawTransaction(bytes, { skipPreflight: true, maxRetries: 0 })
      .catch(() => undefined);
  }

  async confirm(signature: string, lastValidBlockHeight: number) {
    try {
      return await this.confirmLoop(signature, lastValidBlockHeight);
    } finally {
      this.inFlight.delete(signature);
    }
  }

  private async confirmLoop(signature: string, lastValidBlockHeight: number) {
    const conn = this.rpc.primary();
    const deadline = Date.now() + 90_000;
    let lastResend = Date.now();
    while (Date.now() < deadline) {
      const st = await this.getStatus(signature);
      if (st === "confirmed" || st === "failed") return st;
      const height = await conn.getBlockHeight("confirmed").catch(() => undefined);
      if (height !== undefined && height > lastValidBlockHeight) {
        // Re-check once after expiry: a tx can land in the final slots.
        const final = await this.getStatus(signature);
        return final === "confirmed" || final === "failed" ? final : "expired";
      }
      if (Date.now() - lastResend >= RESEND_EVERY_MS) {
        this.resend(signature);
        lastResend = Date.now();
      }
      await new Promise((r) => setTimeout(r, 2_000));
    }
    return "unknown" as const;
  }

  async getStatus(signature: string) {
    const res = await this.rpc.call((c) => c.getSignatureStatuses([signature], { searchTransactionHistory: true }));
    const s = res.value[0];
    if (!s) return "not_found" as const;
    if (s.err) return "failed" as const;
    if (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized") return "confirmed" as const;
    return "unknown" as const;
  }

  currentBlockHeight() {
    return this.rpc.call((c) => c.getBlockHeight("confirmed"));
  }
}
