import type { EngineState } from "@pulse/shared";

/**
 * Allowed engine state transitions. Anything not listed is rejected, so a bug
 * can't silently move the engine from PAUSED straight to ACTIVE.
 *
 * PAUSED and ERROR are sticky: only an explicit operator `resume` leaves them.
 */
const TRANSITIONS: Record<EngineState, readonly EngineState[]> = {
  INITIALIZING: ["MONITORING", "SIMULATION", "ERROR", "PAUSED", "STALE_DATA"],
  MONITORING: ["SIMULATION", "ACTIVE", "STALE_DATA", "MIGRATING", "INSUFFICIENT_FUNDS", "PAUSED", "ERROR"],
  SIMULATION: ["MONITORING", "ACTIVE", "STALE_DATA", "MIGRATING", "INSUFFICIENT_FUNDS", "PAUSED", "ERROR"],
  ACTIVE: ["MONITORING", "SIMULATION", "STALE_DATA", "MIGRATING", "INSUFFICIENT_FUNDS", "PAUSED", "ERROR"],
  INSUFFICIENT_FUNDS: ["MONITORING", "SIMULATION", "ACTIVE", "STALE_DATA", "PAUSED", "ERROR", "MIGRATING"],
  STALE_DATA: ["MONITORING", "SIMULATION", "ACTIVE", "PAUSED", "ERROR", "MIGRATING", "INSUFFICIENT_FUNDS"],
  MIGRATING: ["MONITORING", "SIMULATION", "ACTIVE", "STALE_DATA", "INSUFFICIENT_FUNDS", "PAUSED", "ERROR"],
  PAUSED: ["MONITORING", "SIMULATION"],
  ERROR: ["MONITORING", "PAUSED"],
};

export interface StateTransition {
  mint: string;
  from: EngineState;
  to: EngineState;
  reason: string;
  at: number;
  operator?: string;
}

export class InvalidTransitionError extends Error {
  constructor(from: EngineState, to: EngineState) {
    super(`Illegal engine transition ${from} -> ${to}`);
    this.name = "InvalidTransitionError";
  }
}

export function canTransition(from: EngineState, to: EngineState): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}

export type TransitionListener = (t: StateTransition) => void;

export class EngineStateMachine {
  private current: EngineState;
  private readonly listeners: TransitionListener[] = [];

  constructor(
    readonly mint: string,
    initial: EngineState = "INITIALIZING",
    private readonly now: () => number = Date.now,
  ) {
    this.current = initial;
  }

  get state(): EngineState {
    return this.current;
  }

  onTransition(listener: TransitionListener): void {
    this.listeners.push(listener);
  }

  /** Sticky states can only be left through `resume`. */
  isHalted(): boolean {
    return this.current === "PAUSED" || this.current === "ERROR";
  }

  transition(to: EngineState, reason: string, operator?: string): boolean {
    if (to === this.current) return false;
    if (this.isHalted() && !operator) {
      // Automatic logic never un-halts the engine.
      return false;
    }
    if (!canTransition(this.current, to)) throw new InvalidTransitionError(this.current, to);
    const t: StateTransition = { mint: this.mint, from: this.current, to, reason, at: this.now(), operator };
    this.current = to;
    for (const l of this.listeners) l(t);
    return true;
  }

  pause(reason: string, operator: string): void {
    if (this.current !== "PAUSED") this.transition("PAUSED", reason, operator);
  }

  fail(reason: string): void {
    if (this.current === "PAUSED" || this.current === "ERROR") return;
    this.transition("ERROR", reason);
  }

  resume(operator: string, to: "MONITORING" | "SIMULATION" = "MONITORING"): void {
    this.transition(to, "operator resume", operator);
  }
}
