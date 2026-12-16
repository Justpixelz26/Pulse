import type { ExecutionMode, OperationStatus, PlannedOperation } from "@pulse/shared";
import { evaluateRisk, type RiskConfig, type RiskContext, type RiskDecision } from "./risk";

export interface OperationRecord extends PlannedOperation {
  status: OperationStatus;
  signature?: string;
  lastValidBlockHeight?: number;
  error?: string;
  simulationLogs?: string[];
  /** Amounts actually confirmed on chain (filled by the reconciler). */
  confirmedQuote?: bigint;
  confirmedBase?: bigint;
  /** Outside LIVE: "chain" = dry-run against the chain, "model" = computed from the simulated treasury. */
  simMethod?: "chain" | "model";
  updatedAt: number;
}

export interface OperationStore {
  get(key: string): Promise<OperationRecord | null>;
  /** Atomic insert; returns false if the key already exists. */
  insertIfAbsent(record: OperationRecord): Promise<boolean>;
  update(key: string, patch: Partial<OperationRecord>): Promise<void>;
  /** Ops for a mint in SUBMITTED or UNCERTAIN status. */
  inFlight(mint: string): Promise<OperationRecord[]>;
  /** All SUBMITTED / UNCERTAIN ops (restart recovery). */
  allInFlight(): Promise<OperationRecord[]>;
}

export interface BuiltTransaction {
  serialized: Uint8Array;
  lastValidBlockHeight: number;
}

export type ConfirmOutcome = "confirmed" | "failed" | "expired" | "unknown";
export type StatusLookup = "confirmed" | "failed" | "not_found" | "unknown";

/** Everything that touches the chain. Mocked in tests; real one lives in @pulse/blockchain. */
export interface TransactionGateway {
  build(op: PlannedOperation): Promise<BuiltTransaction>;
  simulate(tx: BuiltTransaction): Promise<{ ok: boolean; error?: string; logs: string[] }>;
  send(tx: BuiltTransaction): Promise<string>;
  confirm(signature: string, lastValidBlockHeight: number): Promise<ConfirmOutcome>;
  getStatus(signature: string): Promise<StatusLookup>;
  currentBlockHeight(): Promise<number>;
}

export interface ExecuteResult {
  status: OperationStatus | "DUPLICATE" | "BLOCKED";
  decision?: RiskDecision;
  record?: OperationRecord;
  message: string;
}

export interface ExecutorOptions {
  mode: ExecutionMode;
  risk: RiskConfig;
  /** Must be true (from env) in addition to mode LIVE before anything is sent. */
  liveTradingAuthorized: boolean;
  now?: () => number;
}

/**
 * The only path from a planned operation to the network.
 *   risk check -> idempotent record -> build -> simulate -> (LIVE only) send -> confirm
 * A transaction whose fate is unknown is marked UNCERTAIN and the mint is
 * blocked until `recover` resolves it from chain status. It is never resent.
 */
export class Executor {
  private readonly now: () => number;
  constructor(
    private readonly store: OperationStore,
    private readonly gateway: TransactionGateway,
    private readonly opts: ExecutorOptions,
  ) {
    this.now = opts.now ?? Date.now;
  }

  async execute(op: PlannedOperation, ctx: RiskContext): Promise<ExecuteResult> {
    if (this.opts.mode === "READ_ONLY") return { status: "BLOCKED", message: "read-only mode" };

    const existing = await this.store.get(op.idempotencyKey);
    if (existing) return { status: "DUPLICATE", record: existing, message: "operation already recorded" };

    const pending = await this.store.inFlight(op.mint);
    if (pending.length > 0) {
      return { status: "BLOCKED", message: `${pending.length} unresolved operation(s) for this mint` };
    }

    const decision = evaluateRisk(op, ctx, this.opts.risk);
    const base: OperationRecord = { ...op, status: decision.approved ? "PLANNED" : "REJECTED", updatedAt: this.now() };
    if (!decision.approved) base.error = decision.detail.join("; ");
    const inserted = await this.store.insertIfAbsent(base);
    if (!inserted) return { status: "DUPLICATE", message: "lost insert race; already recorded" };
    if (!decision.approved) return { status: "REJECTED", decision, record: base, message: base.error ?? "rejected" };

    // Outside LIVE the plan may rest on assets the simulated treasury holds but
    // the real one doesn't (tokens from simulated buybacks, SOL from simulated
    // fee claims). Those can't be dry-run against the chain, so they're recorded
    // as modeled — clearly labelled, never presented as chain-verified.
    if (this.opts.mode !== "LIVE" && ctx.realHoldings && !coveredByReal(op, ctx.realHoldings)) {
      return this.finish(
        op.idempotencyKey,
        { status: "SIMULATED", simMethod: "model", simulationLogs: ["modeled from the simulated treasury: the real treasury doesn't hold these assets, so no chain dry run"] },
        decision,
      );
    }

    let tx: BuiltTransaction;
    try {
      tx = await this.gateway.build(op);
    } catch (e) {
      return this.finish(op.idempotencyKey, { status: "FAILED", error: `build: ${msg(e)}` }, decision);
    }

    const sim = await this.gateway.simulate(tx).catch((e) => ({ ok: false, error: msg(e), logs: [] as string[] }));
    if (!sim.ok) {
      return this.finish(op.idempotencyKey, { status: "FAILED", error: `simulation: ${sim.error}`, simulationLogs: sim.logs }, decision);
    }
    if (this.opts.mode === "SIMULATION" || !this.opts.liveTradingAuthorized) {
      return this.finish(op.idempotencyKey, { status: "SIMULATED", simMethod: "chain", simulationLogs: sim.logs }, decision);
    }

    let signature: string;
    try {
      signature = await this.gateway.send(tx);
    } catch (e) {
      // A send error doesn't prove the tx didn't land. Without a signature we
      // can't look it up, but the blockhash bounds its lifetime: mark UNCERTAIN
      // with the expiry so recovery can fail it once the blockhash is dead.
      return this.finish(
        op.idempotencyKey,
        { status: "UNCERTAIN", error: `send: ${msg(e)}`, lastValidBlockHeight: tx.lastValidBlockHeight },
        decision,
      );
    }
    await this.store.update(op.idempotencyKey, {
      status: "SUBMITTED",
      signature,
      lastValidBlockHeight: tx.lastValidBlockHeight,
      updatedAt: this.now(),
    });

    const outcome = await this.gateway.confirm(signature, tx.lastValidBlockHeight).catch(() => "unknown" as const);
    const status: OperationStatus =
      outcome === "confirmed" ? "CONFIRMED" : outcome === "failed" || outcome === "expired" ? "FAILED" : "UNCERTAIN";
    return this.finish(op.idempotencyKey, { status, error: status === "FAILED" ? `confirmation: ${outcome}` : undefined }, decision);
  }

  /** Restart recovery: resolve every in-flight op from chain state. Never resends. */
  async recover(): Promise<{ resolved: number; stillUncertain: number }> {
    let resolved = 0;
    let stillUncertain = 0;
    const height = await this.gateway.currentBlockHeight().catch(() => undefined);
    for (const rec of await this.store.allInFlight()) {
      let status: StatusLookup = "unknown";
      if (rec.signature) status = await this.gateway.getStatus(rec.signature).catch(() => "unknown" as const);
      if (status === "confirmed") {
        await this.store.update(rec.idempotencyKey, { status: "CONFIRMED", updatedAt: this.now() });
        resolved++;
      } else if (status === "failed") {
        await this.store.update(rec.idempotencyKey, { status: "FAILED", error: "failed on chain", updatedAt: this.now() });
        resolved++;
      } else if (
        (status === "not_found" || !rec.signature) &&
        height !== undefined &&
        rec.lastValidBlockHeight !== undefined &&
        height > rec.lastValidBlockHeight + 150
      ) {
        // Blockhash expired well past its window and the tx is not on chain: it can never land.
        await this.store.update(rec.idempotencyKey, { status: "FAILED", error: "expired, never landed", updatedAt: this.now() });
        resolved++;
      } else {
        if (rec.status !== "UNCERTAIN") await this.store.update(rec.idempotencyKey, { status: "UNCERTAIN", updatedAt: this.now() });
        stillUncertain++;
      }
    }
    return { resolved, stillUncertain };
  }

  private async finish(key: string, patch: Partial<OperationRecord>, decision: RiskDecision): Promise<ExecuteResult> {
    await this.store.update(key, { ...patch, updatedAt: this.now() });
    const record = (await this.store.get(key)) ?? undefined;
    return { status: patch.status!, decision, record, message: patch.error ?? patch.status! };
  }
}

/** Margin kept for network fees and token-account rent when judging a dry run. */
const FEE_MARGIN = 10_000_000n;

/** Whether the real treasury holds what this operation needs, so it can be dry-run on chain. */
export function coveredByReal(op: PlannedOperation, real: { lamports: bigint; tokens: bigint }): boolean {
  const needsSol = op.kind === "BUYBACK" || op.kind === "LP_DEPOSIT" ? op.quoteAmount + FEE_MARGIN : FEE_MARGIN;
  const needsTokens = op.kind === "INVENTORY_SELL" || op.kind === "LP_DEPOSIT" || op.kind === "BURN" ? op.baseAmount : 0n;
  return real.lamports >= needsSol && real.tokens >= needsTokens;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** In-memory store (tests, simulation). The worker uses the Postgres store. */
export class MemoryOperationStore implements OperationStore {
  readonly records = new Map<string, OperationRecord>();
  async get(key: string) {
    return this.records.get(key) ?? null;
  }
  async insertIfAbsent(r: OperationRecord) {
    if (this.records.has(r.idempotencyKey)) return false;
    this.records.set(r.idempotencyKey, { ...r });
    return true;
  }
  async update(key: string, patch: Partial<OperationRecord>) {
    const r = this.records.get(key);
    if (!r) throw new Error(`unknown op ${key}`);
    this.records.set(key, { ...r, ...patch });
  }
  async inFlight(mint: string) {
    return [...this.records.values()].filter((r) => r.mint === mint && (r.status === "SUBMITTED" || r.status === "UNCERTAIN"));
  }
  async allInFlight() {
    return [...this.records.values()].filter((r) => r.status === "SUBMITTED" || r.status === "UNCERTAIN");
  }
}
