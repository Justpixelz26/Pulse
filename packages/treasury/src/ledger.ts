/**
 * Double-entry-ish treasury ledger. Every entry is derived from a confirmed
 * transaction and keyed by (signature, kind, leg) so re-processing the same
 * transaction can never double count.
 */

export type LedgerKind =
  | "FEE_COLLECTED" // creator fees claimed into the treasury
  | "BUYBACK" // SOL out, tokens in
  | "BURN" // tokens destroyed (SPL burn instruction, verified)
  | "LP_DEPOSIT" // SOL + tokens out, LP tokens in
  | "LP_WITHDRAW" // LP tokens out, SOL + tokens in
  | "NETWORK_FEE" // tx fees + priority fees paid by treasury signer
  | "TRADING_FEE" // venue fees paid on buybacks (informational split of BUYBACK)
  | "OPERATOR_WITHDRAWAL" // custodial: operator moved SOL out
  | "DEPOSIT" // external SOL sent in (e.g. initial funding)
  | "INVENTORY_SELL"; // tokens out, SOL in (rule-based inventory sale)

export interface LedgerEntry {
  mint: string;
  signature: string;
  kind: LedgerKind;
  leg: number;
  slot: number;
  blockTime: number;
  /** Signed lamport delta for the treasury. */
  solDelta: bigint;
  /** Signed raw-unit token delta. */
  tokenDelta: bigint;
  /** Signed LP token delta. */
  lpDelta: bigint;
  memo?: string;
}

export interface TreasuryTotals {
  sol: bigint;
  tokens: bigint;
  lpTokens: bigint;
  feesCollected: bigint;
  buybackSpent: bigint;
  tokensBought: bigint;
  tokensSold: bigint;
  sellProceeds: bigint;
  tokensBurned: bigint;
  liquidityDeployed: bigint;
  networkFees: bigint;
  tradingFees: bigint;
}

export const entryKey = (e: Pick<LedgerEntry, "signature" | "kind" | "leg">) => `${e.signature}:${e.kind}:${e.leg}`;

const SIGN_RULES: Record<LedgerKind, { sol: -1 | 0 | 1 | 2; token: -1 | 0 | 1 | 2 }> = {
  // 2 = either sign allowed
  FEE_COLLECTED: { sol: 1, token: 0 },
  BUYBACK: { sol: -1, token: 1 },
  BURN: { sol: 0, token: -1 },
  LP_DEPOSIT: { sol: -1, token: -1 },
  LP_WITHDRAW: { sol: 1, token: 1 },
  NETWORK_FEE: { sol: -1, token: 0 },
  TRADING_FEE: { sol: 0, token: 0 },
  OPERATOR_WITHDRAWAL: { sol: -1, token: 2 },
  DEPOSIT: { sol: 1, token: 2 },
  INVENTORY_SELL: { sol: 1, token: -1 },
};

function checkSign(value: bigint, rule: -1 | 0 | 1 | 2, what: string, kind: LedgerKind) {
  if (rule === 2) return;
  if (rule === 0 && value !== 0n) throw new Error(`${kind} must not change ${what}`);
  if (rule === 1 && value < 0n) throw new Error(`${kind} ${what} delta must be >= 0`);
  if (rule === -1 && value > 0n) throw new Error(`${kind} ${what} delta must be <= 0`);
}

export function validateEntry(e: LedgerEntry): void {
  const r = SIGN_RULES[e.kind];
  checkSign(e.solDelta, r.sol, "SOL", e.kind);
  checkSign(e.tokenDelta, r.token, "token", e.kind);
  if (e.kind === "TRADING_FEE" && e.memo === undefined) throw new Error("TRADING_FEE needs memo with amount");
}

export class TreasuryLedger {
  private readonly entries = new Map<string, LedgerEntry>();

  /** Returns false (no-op) for an entry already recorded. */
  record(e: LedgerEntry): boolean {
    validateEntry(e);
    const k = entryKey(e);
    if (this.entries.has(k)) return false;
    this.entries.set(k, e);
    return true;
  }

  list(mint?: string): LedgerEntry[] {
    return [...this.entries.values()].filter((e) => !mint || e.mint === mint).sort((a, b) => a.slot - b.slot);
  }

  totals(mint?: string): TreasuryTotals {
    const t: TreasuryTotals = {
      sol: 0n,
      tokens: 0n,
      lpTokens: 0n,
      feesCollected: 0n,
      buybackSpent: 0n,
      tokensBought: 0n,
      tokensSold: 0n,
      sellProceeds: 0n,
      tokensBurned: 0n,
      liquidityDeployed: 0n,
      networkFees: 0n,
      tradingFees: 0n,
    };
    for (const e of this.list(mint)) {
      t.sol += e.solDelta;
      t.tokens += e.tokenDelta;
      t.lpTokens += e.lpDelta;
      switch (e.kind) {
        case "FEE_COLLECTED":
          t.feesCollected += e.solDelta;
          break;
        case "BUYBACK":
          t.buybackSpent += -e.solDelta;
          t.tokensBought += e.tokenDelta;
          break;
        case "BURN":
          t.tokensBurned += -e.tokenDelta;
          break;
        case "INVENTORY_SELL":
          t.tokensSold += -e.tokenDelta;
          t.sellProceeds += e.solDelta;
          break;
        case "LP_DEPOSIT":
          t.liquidityDeployed += -e.solDelta;
          break;
        case "LP_WITHDRAW":
          t.liquidityDeployed -= e.solDelta;
          break;
        case "NETWORK_FEE":
          t.networkFees += -e.solDelta;
          break;
        case "TRADING_FEE":
          t.tradingFees += BigInt(e.memo ?? "0");
          break;
      }
    }
    if (t.liquidityDeployed < 0n) t.liquidityDeployed = 0n;
    return t;
  }
}

export interface ReconciliationResult {
  ok: boolean;
  solDrift: bigint;
  tokenDrift: bigint;
  message: string;
}

/**
 * Compare ledger-derived balances with on-chain balances for a dedicated
 * treasury wallet. Any drift means a transaction was missed or misclassified;
 * the engine must not spend until it is explained.
 */
export function reconcile(
  ledger: TreasuryTotals,
  onChain: { lamports: bigint; tokens: bigint },
  toleranceLamports = 0n,
): ReconciliationResult {
  const solDrift = onChain.lamports - ledger.sol;
  const tokenDrift = onChain.tokens - ledger.tokens;
  const abs = (x: bigint) => (x < 0n ? -x : x);
  const ok = abs(solDrift) <= toleranceLamports && tokenDrift === 0n;
  return {
    ok,
    solDrift,
    tokenDrift,
    message: ok ? "ledger matches chain" : `drift: ${solDrift} lamports, ${tokenDrift} token units`,
  };
}
