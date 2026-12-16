"use client";
import { useEffect, useState } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";
import type { Network } from "@pulse/shared";

export const NET = (process.env.NEXT_PUBLIC_SOLANA_NETWORK ?? "devnet") as Network;
/** Browser RPC goes through the site's own relay (/api/rpc), so no RPC key reaches the browser. */
function rpcEndpoint(): string {
  if (process.env.NEXT_PUBLIC_RPC_URL) return process.env.NEXT_PUBLIC_RPC_URL;
  if (typeof window !== "undefined") return `${window.location.origin}/api/rpc`;
  return NET === "mainnet-beta" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com";
}

/** Wallet context for a page. Wallet Standard wallets (Phantom, Solflare, Backpack…) are detected automatically. */
export function WalletShell({ children }: { children: React.ReactNode }) {
  return (
    <ConnectionProvider endpoint={rpcEndpoint()} config={{ commitment: "confirmed", disableRetryOnRateLimit: false }}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

/** True once wallets have had a moment to register and none did (e.g. Safari on a phone). */
export function useNoWalletInBrowser(): boolean {
  const { wallets } = useWallet();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), 800);
    return () => clearTimeout(t);
  }, []);
  return settled && wallets.length === 0;
}

/** Universal links that open this page inside the wallet app's own browser, where the wallet can connect. */
export function walletBrowseLink(w: "phantom" | "solflare"): string {
  if (typeof window === "undefined") return "#";
  const url = encodeURIComponent(window.location.href);
  const ref = encodeURIComponent(window.location.origin);
  return w === "phantom" ? `https://phantom.app/ul/browse/${url}?ref=${ref}` : `https://solflare.com/ul/v1/browse/${url}?ref=${ref}`;
}
