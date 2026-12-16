"use client";
import { confirmByPolling } from "@/lib/confirm";
import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { VersionedTransaction } from "@solana/web3.js";
import { formatUnits, parseUnits, shortAddress } from "@pulse/shared";
import { NET, WalletShell, useNoWalletInBrowser, walletBrowseLink } from "@/components/wallet-shell";
import { TxLink } from "@/components/tx-link";

const TOKEN_DECIMALS = 6;

/** Raw units as a plain decimal for the input: no thousands separators, no trailing zeros. */
export function plainUnits(raw: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const frac = (raw % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${raw / base}${frac ? `.${frac}` : ""}`;
}
type Side = "buy" | "sell";
type Status =
  | { k: "idle" }
  | { k: "working"; step: string }
  | { k: "done"; side: Side; signature: string }
  | { k: "error"; message: string };

export function TradePanel(props: { mint: string; symbol: string }) {
  return (
    <WalletShell>
      <Trade {...props} />
    </WalletShell>
  );
}

function Trade({ mint, symbol }: { mint: string; symbol: string }) {
  const { connection } = useConnection();
  const { publicKey, connected, signTransaction } = useWallet();
  const { setVisible } = useWalletModal();
  const noWallet = useNoWalletInBrowser();
  const [side, setSide] = useState<Side>("buy");
  const [amount, setAmount] = useState("");
  const [bal, setBal] = useState<{ lamports: bigint; tokens: bigint } | null>(null);
  const [status, setStatus] = useState<Status>({ k: "idle" });

  const wallet = publicKey?.toBase58() ?? null;
  const refresh = useCallback(async () => {
    if (!wallet) return setBal(null);
    const r = await fetch(`/api/trade/balance?mint=${mint}&wallet=${wallet}`).catch(() => null);
    const b = r?.ok ? await r.json() : null;
    if (b) setBal({ lamports: BigInt(b.lamports), tokens: BigInt(b.tokens) });
  }, [mint, wallet]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const unit = side === "buy" ? "SOL" : symbol;
  const parsed = (() => {
    const v = amount.trim();
    if (!v) return null;
    try {
      const raw = parseUnits(v, side === "buy" ? 9 : TOKEN_DECIMALS);
      return raw > 0n ? raw : null;
    } catch {
      return null;
    }
  })();
  const over = parsed != null && bal != null && (side === "buy" ? parsed > bal.lamports : parsed > bal.tokens);
  const working = status.k === "working";

  const switchSide = (s: Side) => {
    setSide(s);
    setAmount("");
    if (status.k !== "working") setStatus({ k: "idle" });
  };

  const fillPct = (pct: number) => {
    if (!bal) return;
    const raw = (bal.tokens * BigInt(pct)) / 100n;
    setAmount(plainUnits(raw, TOKEN_DECIMALS));
  };

  const submit = async () => {
    if (!wallet || !signTransaction || parsed == null || over) return;
    setStatus({ k: "working", step: "Preparing" });
    try {
      const res = await fetch("/api/trade/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mint, wallet, side, amount: parsed.toString() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return setStatus({ k: "error", message: body.error ?? "The trade couldn't be prepared." });
      setStatus({ k: "working", step: "Approve in your wallet" });
      const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(body.transaction), (c) => c.charCodeAt(0)));
      const signed = await signTransaction(tx);
      setStatus({ k: "working", step: "Confirming on chain" });
      const raw = signed.serialize();
      const signature = await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3 });
      const conf = await confirmByPolling(connection, signature, raw, body.lastValidBlockHeight);
      if (conf.err) return setStatus({ k: "error", message: `The trade failed on chain: ${JSON.stringify(conf.err)}` });
      setStatus({ k: "done", side, signature });
      setAmount("");
      void refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setStatus({ k: "error", message: /reject|denied|cancel/i.test(msg) ? "You declined in your wallet. Nothing was sent." : `Sending failed: ${msg}` });
    }
  };

  return (
    <section aria-labelledby="t-trade" className="panel">
      <div className="flex items-center justify-between px-5 py-4">
        <h2 id="t-trade" className="font-display text-[18px] font-semibold">Trade</h2>
        {NET !== "mainnet-beta" && <span className="text-[13px] text-muted">{NET} SOL</span>}
      </div>

      <div className="grid grid-cols-2 gap-2 px-5" role="group" aria-label="Buy or sell">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={side === s}
            onClick={() => switchSide(s)}
            disabled={working}
            className={side === s ? (s === "buy" ? "btn bg-up/15 text-up ring-1 ring-up/40" : "btn bg-down/15 text-down ring-1 ring-down/40") : "btn btn-quiet text-muted"}
          >
            {s === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>

      <div className="grid gap-3 px-5 py-4">
        {!connected ? (
          noWallet ? (
            <div className="grid gap-2">
              <p className="text-[14px] text-muted">This browser can't see a Solana wallet. Open the page in your wallet app to trade.</p>
              <div className="flex flex-wrap gap-2">
                <a className="btn btn-primary" href={walletBrowseLink("phantom")}>Open in Phantom</a>
                <a className="btn btn-quiet" href={walletBrowseLink("solflare")}>Open in Solflare</a>
              </div>
            </div>
          ) : (
            <button type="button" className="btn btn-primary w-full" onClick={() => setVisible(true)}>Connect wallet to trade</button>
          )
        ) : (
          <>
            <div className="tnum flex justify-between text-[13px] text-muted">
              <span>{shortAddress(wallet!)}</span>
              <span>
                {bal == null ? "Loading balance…" : side === "buy" ? `${formatUnits(bal.lamports, 9, 4)} SOL` : `${formatUnits(bal.tokens, TOKEN_DECIMALS, 2)} ${symbol}`}
              </span>
            </div>
            <label htmlFor="trade-amount" className="sr-only">Amount in {unit}</label>
            <div className="relative">
              <input
                id="trade-amount"
                inputMode="decimal"
                autoComplete="off"
                className="field tnum pr-20"
                placeholder="0.0"
                value={amount}
                aria-invalid={over || (amount.trim() !== "" && parsed == null)}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                disabled={working}
              />
              <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[14px] text-muted">{unit}</span>
            </div>
            <div className="flex gap-2">
              {side === "buy"
                ? ["0.1", "0.5", "1"].map((v) => (
                    <button key={v} type="button" className="btn btn-quiet flex-1 px-0 text-[13px]" onClick={() => setAmount(v)} disabled={working}>{v} SOL</button>
                  ))
                : [25, 50, 100].map((p) => (
                    <button key={p} type="button" className="btn btn-quiet flex-1 px-0 text-[13px]" onClick={() => fillPct(p)} disabled={working || !bal || bal.tokens === 0n}>{p === 100 ? "All" : `${p}%`}</button>
                  ))}
            </div>
            {over && <p className="text-[13px] text-down">That's more than this wallet holds.</p>}
            <button type="button" className="btn btn-primary w-full" onClick={submit} disabled={working || parsed == null || over}>
              {working ? `${status.step}…` : side === "buy" ? `Buy ${symbol}` : `Sell ${symbol}`}
            </button>
            <p className="text-[12px] text-faint">Up to 5% slippage. Pump.fun's trading fee applies. You sign every trade in your wallet.</p>
          </>
        )}

        <div aria-live="polite">
          {status.k === "done" && (
            <p className="text-[14px] text-up">
              {status.side === "buy" ? "Bought." : "Sold."} <TxLink signature={status.signature} label="View transaction" /> It shows in the trade list within a minute.
            </p>
          )}
          {status.k === "error" && <p className="break-words text-[14px] text-down">{status.message}</p>}
        </div>
      </div>
    </section>
  );
}
