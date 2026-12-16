/**
 * Treasury custody abstraction.
 *
 * v1 is CUSTODIAL: a dedicated operational wallet whose key lives only on the
 * worker host. Whoever holds that key can move the funds. This must be
 * disclosed wherever the treasury is shown; it is not trustless, immutable or
 * non-withdrawable.
 *
 * A future audited on-chain treasury program implements the same interface,
 * so the engine and ledger don't change when custody does.
 */
export type CustodyModel = "CUSTODIAL_WALLET" | "ONCHAIN_PROGRAM";

export interface TreasuryCustody {
  readonly model: CustodyModel;
  /** Address that receives creator fees and holds treasury funds. */
  readonly address: string;
  /** Human-readable disclosure shown on every treasury surface. */
  readonly disclosure: string;
  balances(mint: string): Promise<{ lamports: bigint; tokens: bigint }>;
}

export const CUSTODIAL_DISCLOSURE =
  "Custodial treasury: funds sit in a Pulse-operated wallet. The operator holds its key and can move funds. " +
  "It is not an immutable or trustless vault. Every movement is recorded on chain and shown here.";

export class CustodialWalletCustody implements TreasuryCustody {
  readonly model = "CUSTODIAL_WALLET" as const;
  readonly disclosure = CUSTODIAL_DISCLOSURE;
  constructor(
    readonly address: string,
    private readonly fetchBalances: (owner: string, mint: string) => Promise<{ lamports: bigint; tokens: bigint }>,
  ) {}
  balances(mint: string) {
    return this.fetchBalances(this.address, mint);
  }
}
