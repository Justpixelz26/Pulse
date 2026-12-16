import { solscanAccount, solscanTx, shortAddress, isBase58Signature, isBase58Address, type Network } from "@pulse/shared";
import { IconExternal } from "./icons";

const NET = (process.env.NEXT_PUBLIC_SOLANA_NETWORK ?? "devnet") as Network;

export function TxLink({ signature, label }: { signature: string | null | undefined; label?: string }) {
  if (!signature || !isBase58Signature(signature)) return <span className="text-faint">not on chain</span>;
  return (
    <a href={solscanTx(signature, NET)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-fg underline decoration-line underline-offset-4 hover:decoration-pulse">
      {label ?? shortAddress(signature, 5)}
      <IconExternal className="h-3.5 w-3.5 text-muted" />
      <span className="sr-only">(opens Solscan)</span>
    </a>
  );
}

export function AccountLink({ address, label }: { address: string; label?: string }) {
  if (!isBase58Address(address)) return <span>{address}</span>;
  return (
    <a href={solscanAccount(address, NET)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline decoration-line underline-offset-4 hover:decoration-pulse">
      {label ?? shortAddress(address)}
      <IconExternal className="h-3.5 w-3.5 text-muted" />
      <span className="sr-only">(opens Solscan)</span>
    </a>
  );
}
