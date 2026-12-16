import type { EngineState, ExecutionMode, MarketObservation, TradeRef, TreasurySnapshot } from "@pulse/shared";
import { EngineStateMachine, type StateTransition } from "./state-machine";
import { planNextOperation, type PolicyConfig } from "./policy";
import type { RiskConfig } from "./risk";
import type { ExecuteResult, Executor } from "./executor";

export interface TickInput {
  now: number;
  observation: MarketObservation | null;
  treasury: TreasurySnapshot | null;
  paused: boolean;
  spentLast24h: bigint;
  lastOperationAt?: number;
  /** The treasury's last buyback and last inventory sale (their prices gate round trips). */
  lastBuy?: TradeRef;
  lastSell?: TradeRef;
  /** Average-cost basis of current inventory (lamports). */
  inventoryCostLamports?: bigint;
  /** What the treasury really holds; set outside LIVE, where `treasury` is the simulated one. */
  realHoldings?: { lamports: bigint; tokens: bigint };
  bucketSpent: { buyback: bigint; liquidity: bigint };
  totalCollected: bigint;
  /** Previous observation's venue, to detect graduation. */
  previousVenue?: MarketObservation["venue"];
}

export interface TickResult {
  state: EngineState;
  executed?: ExecuteResult;
  note: string;
}

/**
 * One token's engine. Observation (input) is separate from execution
 * (Executor); this class only decides state and what to ask the executor for.
 */
export class TokenEngine {
  readonly machine: EngineStateMachine;
  private consecutiveFailures = 0;

  constructor(
    readonly mint: string,
    private readonly executor: Executor,
    private readonly policy: PolicyConfig,
    private readonly risk: RiskConfig,
    private readonly mode: ExecutionMode,
    initial: EngineState = "INITIALIZING",
    onTransition?: (t: StateTransition) => void,
  ) {
    this.machine = new EngineStateMachine(mint, initial);
    if (onTransition) this.machine.onTransition(onTransition);
  }

  private idleState(): EngineState {
    return this.mode === "LIVE" ? "ACTIVE" : this.mode === "SIMULATION" ? "SIMULATION" : "MONITORING";
  }

  async tick(t: TickInput): Promise<TickResult> {
    const m = this.machine;
    if (t.paused) {
      if (m.state !== "PAUSED") m.pause("pause flag set", "control-flag");
      return { state: m.state, note: "paused" };
    }
    if (m.state === "PAUSED") m.resume("control-flag", this.mode === "SIMULATION" ? "SIMULATION" : "MONITORING");
    if (m.isHalted()) return { state: m.state, note: "halted in ERROR; operator must resume" };
    if (m.state === "INITIALIZING") m.transition("MONITORING", "engine initialized");

    if (!t.observation || !t.treasury || t.now - t.observation.observedAt > this.risk.maxDataAgeMs) {
      m.transition("STALE_DATA", t.observation ? "market data too old" : "no market data");
      return { state: m.state, note: "stale data; nothing executes" };
    }

    const obs = t.observation;
    if (obs.bondingCurveComplete && (obs.venue !== "PUMPSWAP" || !obs.poolAddress)) {
      m.transition("MIGRATING", "curve complete, canonical pool not yet validated");
      return { state: m.state, note: "waiting for PumpSwap pool" };
    }
    if (t.previousVenue === "BONDING_CURVE" && obs.venue === "PUMPSWAP") {
      m.transition("MIGRATING", "graduated to PumpSwap");
    }

    const spendable = t.treasury.availableLamports - this.risk.minReserve - t.treasury.reservedLamports;
    if (spendable < this.policy.minOperationLamports) {
      m.transition("INSUFFICIENT_FUNDS", "treasury below minimum reserve + minimum operation");
      return { state: m.state, note: "accumulating fees" };
    }

    m.transition(this.idleState(), "market data fresh, treasury funded");
    if (this.mode === "READ_ONLY") return { state: m.state, note: "monitoring only" };

    const op = planNextOperation(
      {
        now: t.now,
        observation: obs,
        treasury: t.treasury,
        lastOperationAt: t.lastOperationAt,
        bucketSpent: t.bucketSpent,
        totalCollected: t.totalCollected,
        spentLast24h: t.spentLast24h,
        inventoryCostLamports: t.inventoryCostLamports,
        lastBuy: t.lastBuy,
        lastSell: t.lastSell,
      },
      this.policy,
      this.risk,
    );
    if (!op) return { state: m.state, note: "no operation due" };

    const res = await this.executor.execute(op, {
      now: t.now,
      paused: t.paused,
      observation: obs,
      treasury: t.treasury,
      spentLast24h: t.spentLast24h,
      lastBuy: t.lastBuy,
      lastSell: t.lastSell,
      realHoldings: t.realHoldings,
    });
    if (res.status === "FAILED") this.consecutiveFailures++;
    else if (res.status === "CONFIRMED" || res.status === "SIMULATED") this.consecutiveFailures = 0;
    if (res.status === "UNCERTAIN") {
      m.fail("transaction outcome uncertain; halted until recovery resolves it");
    } else if (this.consecutiveFailures >= this.risk.maxConsecutiveFailures) {
      m.fail(`${this.consecutiveFailures} consecutive failures: automatic shutdown`);
    }
    return { state: m.state, executed: res, note: res.message };
  }
}
