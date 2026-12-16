"use client";
import { confirmByPolling } from "@/lib/confirm";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { NET, WalletShell, useNoWalletInBrowser, walletBrowseLink } from "@/components/wallet-shell";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import Link from "next/link";
import { formatUnits, parseUnits, shortAddress, solscanTx } from "@pulse/shared";
import { Notice } from "@/components/states";
import { Arrow } from "@/components/arrows";

const DRAFT_KEY = "pulse:launch-mint";

export function LaunchClient() {
  return (
    <WalletShell>
      <LaunchForm />
    </WalletShell>
  );
}

type Phase =
  | { k: "edit" }
  | { k: "preparing" }
  | { k: "review"; tx: string; buyTx: string | null; buyLamports: string; seedLamports: string; lastValidBlockHeight: number; treasury: string; sim: { ok: boolean; error?: string; logs?: string[]; unitsConsumed?: number | null } }
  | { k: "signing" }
  | { k: "confirming"; signature: string }
  | { k: "buying" }
  | { k: "done"; signature: string | null; verified: boolean; buy?: { signature: string | null; error?: string } }
  | { k: "failed"; message: string; retry: boolean };

/** The mint keypair lives only in this tab. Reusing it on retry makes a duplicate token impossible. */
function useDraftMint() {
  const [kp, setKp] = useState<Keypair | null>(null);
  useEffect(() => {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    try {
      setKp(raw ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw))) : null);
    } catch {
      setKp(null);
    }
    if (!raw) {
      const k = Keypair.generate();
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(Array.from(k.secretKey)));
      setKp(k);
    }
  }, []);
  const reset = useCallback(() => {
    const k = Keypair.generate();
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(Array.from(k.secretKey)));
    setKp(k);
  }, []);
  return { kp, reset };
}

const ALLOC = [
  { id: "buybackBps", label: "Buybacks", hint: "Bought on the curve or pool, sized by the risk limits.", def: 40 },
  { id: "liquidityBps", label: "Liquidity", hint: "Added to the PumpSwap pool after graduation.", def: 40 },
  { id: "reserveBps", label: "Reserve", hint: "Kept untouched.", def: 10 },
  { id: "operationsBps", label: "Operations", hint: "Network fees and running costs.", def: 10 },
] as const;

function LaunchForm() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, signAllTransactions, connected, wallet } = useWallet();
  const noWalletInBrowser = useNoWalletInBrowser();
  const { setVisible } = useWalletModal();
  const { kp, reset } = useDraftMint();
  const [phase, setPhase] = useState<Phase>({ k: "edit" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alloc, setAlloc] = useState<Record<string, number>>(Object.fromEntries(ALLOC.map((a) => [a.id, a.def])));
  const [preview, setPreview] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fileName, setFileName] = useState<string | null>(null);
  const stepHead = useRef<HTMLHeadingElement>(null);
  const firstStep = useRef(true);
  // Moving between steps puts focus on the new step's heading, so keyboard and screen-reader users land in it.
  useEffect(() => {
    if (firstStep.current) { firstStep.current = false; return; }
    stepHead.current?.focus();
  }, [step]);
  const formRef = useRef<HTMLFormElement>(null);
  const allocTotal = useMemo(() => Object.values(alloc).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0), [alloc]);

  const validate = (fd: FormData) => {
    const e: Record<string, string> = {};
    const name = String(fd.get("name") ?? "").trim();
    const symbol = String(fd.get("symbol") ?? "").trim();
    if (!name || name.length > 32) e.name = "Use 1 to 32 characters.";
    if (!/^[A-Za-z0-9]{1,10}$/.test(symbol)) e.symbol = "Use 1 to 10 letters or numbers.";
    if (String(fd.get("description") ?? "").length > 500) e.description = "Keep it under 500 characters.";
    const img = fd.get("image");
    if (!(img instanceof File) || img.size === 0) e.image = "Add a logo.";
    else if (img.size > 1_048_576) e.image = "The logo must be 1 MB or smaller.";
    for (const [k, host] of [["website", null], ["twitter", /(^|\.)(x|twitter)\.com$/], ["telegram", /(^|\.)t\.me$/]] as const) {
      const v = String(fd.get(k) ?? "").trim();
      if (!v) continue;
      try {
        const u = new URL(v);
        if (u.protocol !== "https:") e[k] = "Use an https:// link.";
        else if (host && !host.test(u.hostname)) e[k] = k === "twitter" ? "Use an x.com link." : "Use a t.me link.";
      } catch {
        e[k] = "That isn't a valid link.";
      }
    }
    if (allocTotal !== 100) e.allocation = `The shares add up to ${allocTotal}%. They need to add up to 100%.`;
    const buy = String(fd.get("initialBuy") ?? "").trim();
    if (buy) {
      try {
        const l = parseUnits(buy, 9);
        if (l < 0n || l > 5_000_000_000n) e.initialBuy = "Between 0 and 5 SOL.";
      } catch {
        e.initialBuy = "Enter an amount like 0.5";
      }
    }
    return e;
  };

  const prepare = async (ev: React.FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (!connected || !publicKey) {
      setVisible(true);
      return;
    }
    if (!kp) return;
    const fd = new FormData(ev.currentTarget);
    const e = validate(fd);
    setErrors(e);
    if (Object.keys(e).length) {
      const first = Object.keys(e)[0]!;
      const owner = stepOf(first);
      if (owner) setStep(owner);
      setTimeout(() => formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus(), 0);
      return;
    }
    setPhase({ k: "preparing" });
    fd.set("wallet", publicKey.toBase58());
    fd.set("mint", kp.publicKey.toBase58());
    fd.set("symbol", String(fd.get("symbol")).toUpperCase());
    for (const a of ALLOC) fd.set(a.id, String(Math.round(alloc[a.id]! * 100)));
    const buy = String(fd.get("initialBuy") ?? "").trim();
    fd.set("initialBuyLamports", buy ? parseUnits(buy, 9).toString() : "0");
    fd.set("buybacksEnabled", fd.get("buybacksEnabled") ? "true" : "false");
    fd.set("liquidityEnabled", fd.get("liquidityEnabled") ? "true" : "false");
    fd.set("burnBps", String(Math.round(Number(fd.get("burnPct") || 0) * 100)));
    try {
      const res = await fetch("/api/launch/prepare", { method: "POST", body: fd });
      const body = await res.json();
      if (!res.ok) {
        if (body.field) {
          setErrors({ [body.field]: body.error });
          const owner = stepOf(body.field);
          if (owner) setStep(owner);
          setTimeout(() => formRef.current?.querySelector<HTMLElement>(`[name="${body.field}"]`)?.focus(), 0);
        }
        if (body.status === "CONFIRMED") return setPhase({ k: "done", signature: null, verified: true });
        if (body.status === "SUBMITTED" && body.signature) return void confirm(body.signature);
        return setPhase({ k: "failed", message: body.error ?? "The launch couldn't be prepared.", retry: res.status !== 409 });
      }
      setPhase({
        k: "review",
        tx: body.transaction,
        buyTx: body.buyTransaction ?? null,
        buyLamports: String(fd.get("initialBuyLamports") ?? "0"),
        seedLamports: String(body.treasurySeedLamports ?? "0"),
        lastValidBlockHeight: Number(body.lastValidBlockHeight),
        treasury: body.treasury,
        sim: body.simulation,
      });
    } catch {
      setPhase({ k: "failed", message: "Couldn't reach Pulse. Check your connection; nothing was sent to the chain.", retry: true });
    }
  };

  /** Sends the signed first buy once the coin exists. The launch itself has already succeeded. */
  const sendBuy = useCallback(
    async (buy: VersionedTransaction, lastValidBlockHeight: number): Promise<{ signature: string | null; error?: string }> => {
      let signature: string | null = null;
      try {
        const raw = buy.serialize();
        signature = await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3 });
        const res = await confirmByPolling(connection, signature, raw, lastValidBlockHeight);
        if (res.err) return { signature, error: `The first buy failed on chain: ${JSON.stringify(res.err)}` };
        return { signature };
      } catch (e) {
        return { signature, error: `The first buy didn't go through: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
    [connection],
  );

  const confirm = useCallback(
    async (signature: string | null, buy?: { tx: VersionedTransaction; lastValidBlockHeight: number }) => {
      if (!kp) return;
      setPhase({ k: "confirming", signature: signature ?? "" });
      for (let i = 0; i < 40; i++) {
        const res = await fetch("/api/launch/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mint: kp.publicKey.toBase58(), signature }) }).catch(() => null);
        const body = res ? await res.json().catch(() => ({})) : {};
        if (body.status === "CONFIRMED") {
          sessionStorage.removeItem(DRAFT_KEY);
          if (buy) {
            setPhase({ k: "buying" });
            const result = await sendBuy(buy.tx, buy.lastValidBlockHeight);
            return setPhase({ k: "done", signature, verified: Boolean(body.verified), buy: result });
          }
          return setPhase({ k: "done", signature, verified: Boolean(body.verified) });
        }
        if (body.status === "FAILED") return setPhase({ k: "failed", message: body.error, retry: true });
        if (body.status === "EXPIRED") return setPhase({ k: "failed", message: body.message, retry: true });
        await new Promise((r) => setTimeout(r, 3000));
      }
      setPhase({ k: "failed", message: "Still not confirmed after two minutes. Retrying is safe: it reuses the same token address, so it can't create a second token.", retry: true });
    },
    [kp, sendBuy],
  );

  const sign = async () => {
    if (phase.k !== "review" || !signTransaction || !kp) return;
    const { tx: txb64, buyTx: buyb64, lastValidBlockHeight } = phase;
    if (buyb64 && !signAllTransactions) {
      setPhase({ k: "failed", message: "This wallet can't approve two transactions at once, which a first buy needs. Clear the first buy and launch, then buy on the token page.", retry: true });
      return;
    }
    setPhase({ k: "signing" });
    const decode = (b64: string) => VersionedTransaction.deserialize(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    try {
      const tx = decode(txb64);
      tx.sign([kp]);
      let signed: VersionedTransaction;
      let signedBuy: VersionedTransaction | undefined;
      if (buyb64 && signAllTransactions) {
        // One wallet prompt for both: create, then the first buy.
        [signed, signedBuy] = (await signAllTransactions([tx, decode(buyb64)])) as [VersionedTransaction, VersionedTransaction];
      } else {
        signed = await signTransaction(tx);
      }
      const signature = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false, maxRetries: 3 });
      await confirm(signature, signedBuy ? { tx: signedBuy, lastValidBlockHeight } : undefined);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setPhase({ k: "failed", message: /reject|denied|cancel/i.test(msg) ? "You declined the signature in your wallet. Nothing was sent." : `Sending failed: ${msg}`, retry: true });
    }
  };

  const busy = phase.k === "preparing" || phase.k === "signing" || phase.k === "confirming" || phase.k === "buying";

  /** Moves forward only when the current step's own fields are valid. */
  const next = (ev?: React.MouseEvent) => {
    ev?.preventDefault();
    if (!formRef.current) return;
    const all = validate(new FormData(formRef.current));
    const mine = Object.fromEntries(Object.entries(all).filter(([k]) => stepOf(k) === step));
    setErrors(mine);
    const first = Object.keys(mine)[0];
    if (first) {
      formRef.current.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setStep((x) => (x === 1 ? 2 : 3));
    requestAnimationFrame(() => document.getElementById("wizard")?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  if (phase.k === "done") {
    const mint = kp?.publicKey.toBase58();
    return (
      <div className="panel mt-10 max-w-[720px] p-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/mascots/heart-coin.webp" alt="" width={120} height={116} className="mb-4 h-auto w-[120px]" />
        <h2 className="display text-[32px]">Token launched</h2>
        <p className="mt-3 text-muted">
          Its creator fees now accrue to its Pulse treasury. {phase.verified ? "The creator was verified on chain." : "The creator check is still pending."} The engine starts in simulation mode.
        </p>
        {phase.buy && (
          phase.buy.error ? (
            <p className="mt-3 text-down">{phase.buy.error} The token itself launched fine. You can buy it on the token page.</p>
          ) : (
            <p className="mt-3 text-muted">Your first buy went through.</p>
          )
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          {mint && <Link className="btn btn-primary" href={`/token/${mint}`}>Open token page</Link>}
          {phase.signature && <a className="btn btn-quiet" href={solscanTx(phase.signature, NET)} target="_blank" rel="noopener noreferrer">View transaction</a>}
          {phase.buy?.signature && <a className="btn btn-quiet" href={solscanTx(phase.buy.signature, NET)} target="_blank" rel="noopener noreferrer">View first buy</a>}
          <button className="btn btn-quiet" onClick={() => { reset(); setPhase({ k: "edit" }); formRef.current?.reset(); setPreview(null); setFileName(null); setStep(1); }}>Launch another</button>
        </div>
      </div>
    );
  }

  const locked = busy || phase.k === "review";
  return (
    <div className="mt-10 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <form
        id="wizard"
        ref={formRef}
        onSubmit={prepare}
        onKeyDown={(e) => {
          // Steps 1 and 2 have no submit button: Enter in a field means Continue.
          if (e.key === "Enter" && step < 3 && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault();
            next();
          }
        }}
        noValidate className="panel min-w-0 scroll-mt-24 overflow-hidden" style={{ boxShadow: "var(--shadow-float)" }}>
        <ol aria-label="Launch steps" className="grid grid-cols-3 border-b border-line-soft">
          {STEPS.map((t, i) => {
            const n = (i + 1) as 1 | 2 | 3;
            const done = n < step;
            const current = n === step;
            return (
              <li key={t} className="min-w-0">
                <button
                  type="button"
                  disabled={!done || locked}
                  onClick={() => setStep(n)}
                  aria-current={current ? "step" : undefined}
                  className={`flex min-h-[64px] w-full items-center justify-center gap-2.5 px-2 text-[14px] font-bold sm:text-[16px] ${current ? "text-fg" : done ? "text-fg hover:bg-raised/60" : "text-faint"} disabled:cursor-default`}
                >
                  <span className={`tnum flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] ${current ? "bg-pulse-btn text-white" : done ? "bg-blush text-pulse-ink" : "border-2 border-line"}`}>
                    {done ? <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg> : n}
                  </span>
                  <span className={current ? "" : "hidden sm:inline"}>{t}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="p-5 sm:p-8">
          <h2 ref={stepHead} tabIndex={-1} className="mb-6 text-[13px] font-semibold text-muted outline-none">
            Step {step} of 3: {STEPS[step - 1]}
          </h2>
          <fieldset hidden={step !== 1} disabled={locked} className="grid min-w-0 content-start gap-6">
            <legend className="sr-only">Token details</legend>
            <div className="grid gap-6 sm:grid-cols-[1fr_200px]">
              <Field label="Token name" name="name" error={errors.name}>
                <input id="name" name="name" maxLength={32} required className="field" aria-invalid={!!errors.name} aria-describedby={errors.name ? "name-err" : undefined} placeholder="e.g. Pulse Coin" />
              </Field>
              <Field label="Ticker" name="symbol" error={errors.symbol}>
                <input id="symbol" name="symbol" maxLength={10} required className="field uppercase placeholder:normal-case" aria-invalid={!!errors.symbol} aria-describedby={errors.symbol ? "symbol-err" : undefined} placeholder="e.g. PULSE" />
              </Field>
            </div>
            <Field label="Description" name="description" error={errors.description} hint="Up to 500 characters.">
              <textarea id="description" name="description" maxLength={500} rows={4} className="field" placeholder="Tell the story of your token" aria-invalid={!!errors.description} />
            </Field>
            <Field label="Logo" name="image" error={errors.image} hint="PNG, JPEG, WebP or GIF, up to 1 MB. Square works best.">
              <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
                <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-raised">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {preview ? <img src={preview} alt="Logo preview" className="h-full w-full object-cover" /> : <span className="text-[12px] text-faint">None</span>}
                </span>
                <input
                  id="image"
                  name="image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="peer sr-only"
                  aria-invalid={!!errors.image}
                  aria-describedby="image-name"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    setPreview(f ? URL.createObjectURL(f) : null);
                    setFileName(f?.name ?? null);
                  }}
                />
                <label htmlFor="image" className="btn btn-quiet btn-sm cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-pulse-ink">
                  {fileName ? "Change image" : "Choose image"}
                </label>
                <span id="image-name" className="min-w-0 truncate text-[14px] text-muted">{fileName ?? "No image yet"}</span>
              </div>
            </Field>
            <div className="grid gap-6 sm:grid-cols-3">
              <Field label="Website" name="website" error={errors.website} optional>
                <input id="website" name="website" type="url" inputMode="url" className="field" placeholder="https://" aria-invalid={!!errors.website} />
              </Field>
              <Field label="X account" name="twitter" error={errors.twitter} optional>
                <input id="twitter" name="twitter" type="url" inputMode="url" className="field" placeholder="https://x.com/…" aria-invalid={!!errors.twitter} />
              </Field>
              <Field label="Telegram" name="telegram" error={errors.telegram} optional>
                <input id="telegram" name="telegram" type="url" inputMode="url" className="field" placeholder="https://t.me/…" aria-invalid={!!errors.telegram} />
              </Field>
            </div>
          </fieldset>

          <fieldset hidden={step !== 2} disabled={locked} className="grid min-w-0 content-start gap-6">
            <legend className="sr-only">Configuration</legend>
            <fieldset className="tile min-w-0 p-5 sm:p-6">
              <legend className="float-left w-full font-display text-[18px] font-bold">Treasury allocation</legend>
              <p className="clear-left pt-1 text-[14px] text-muted">How this token&apos;s collected creator fees are split. Must total 100%.</p>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                {ALLOC.map((a) => (
                  <label key={a.id} className="grid gap-1.5">
                    <span className="flex items-baseline justify-between text-[15px] font-semibold">
                      {a.label}
                      <span className="tnum flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          value={alloc[a.id]}
                          onChange={(e) => setAlloc((s) => ({ ...s, [a.id]: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) }))}
                          className="field min-h-[42px] w-20 px-2 text-right"
                          aria-label={`${a.label} share in percent`}
                        />
                        %
                      </span>
                    </span>
                    <span className="text-[13px] text-faint">{a.hint}</span>
                  </label>
                ))}
              </div>
              <div className="mt-5 flex h-2.5 overflow-hidden rounded-full bg-raised" aria-hidden>
                {ALLOC.map((a, i) => (
                  <span key={a.id} className={["bg-pulse", "bg-[#ff9a8f]", "bg-[#c9b8ae]", "bg-fg/70"][i]} style={{ width: `${Math.min(100, alloc[a.id] ?? 0)}%` }} />
                ))}
              </div>
              <p role={errors.allocation ? "alert" : undefined} className={`tnum mt-3 text-[14px] ${allocTotal === 100 ? "text-muted" : "text-down"}`}>
                {errors.allocation ?? `Total ${allocTotal}%`}
              </p>
            </fieldset>

            <fieldset className="tile min-w-0 p-5 sm:p-6">
              <legend className="float-left w-full font-display text-[18px] font-bold">Engine settings</legend>
              <div className="clear-left grid gap-4 pt-3">
                <label className="flex items-start gap-3">
                  <input type="checkbox" name="buybacksEnabled" defaultChecked className="mt-1 h-5 w-5 accent-[#d93636]" />
                  <span><span className="font-semibold">Buybacks</span><span className="block text-[14px] text-muted">Buy the token with the buyback share, within the risk limits.</span></span>
                </label>
                <label className="flex items-start gap-3">
                  <input type="checkbox" name="liquidityEnabled" defaultChecked className="mt-1 h-5 w-5 accent-[#d93636]" />
                  <span><span className="font-semibold">Liquidity after graduation</span><span className="block text-[14px] text-muted">Pair bought-back tokens with SOL in the PumpSwap pool. Not possible on the bonding curve.</span></span>
                </label>
                <label className="grid gap-1.5 sm:grid-cols-[1fr_120px] sm:items-center">
                  <span><span className="font-semibold">Burn share</span><span className="block text-[14px] text-muted">Share of held tokens burned with the token program&apos;s burn instruction once the inventory cap is reached.</span></span>
                  <span className="tnum flex items-center gap-1"><input name="burnPct" type="number" min={0} max={100} defaultValue={0} className="field min-h-[42px] text-right" aria-label="Burn share in percent" />%</span>
                </label>
              </div>
            </fieldset>

            <Field label="First buy (optional)" name="initialBuy" error={errors.initialBuy} hint="Bought from your wallet right after the token is created, up to 5 SOL. Leave empty to create only.">
              <div className="relative">
                <input id="initialBuy" name="initialBuy" inputMode="decimal" className="field pr-14" placeholder="0" aria-invalid={!!errors.initialBuy} />
                <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[14px] text-muted">SOL</span>
              </div>
            </Field>
          </fieldset>

          {step === 3 && (
            <div className="grid gap-5">
              <div className="tile flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[15px] text-muted">
                  {connected && publicKey ? (
                    <>{wallet?.adapter.name ?? "Wallet"} connected: <span className="tnum font-semibold text-fg">{shortAddress(publicKey.toBase58())}</span></>
                  ) : noWalletInBrowser ? (
                    "This browser can't see a Solana wallet. Open the page inside your wallet app to connect."
                  ) : (
                    "Connect your wallet to launch. You sign everything yourself; Pulse never sees your keys."
                  )}
                </p>
                {noWalletInBrowser && !connected ? (
                  <div className="flex flex-wrap gap-2">
                    <a className="btn btn-primary btn-sm" href={walletBrowseLink("phantom")}>Open in Phantom</a>
                    <a className="btn btn-quiet btn-sm" href={walletBrowseLink("solflare")}>Open in Solflare</a>
                  </div>
                ) : (
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => setVisible(true)}>
                    {connected ? "Change wallet" : "Connect wallet"}
                  </button>
                )}
              </div>

              {phase.k === "review" && (
                <section className="tile border-2 border-blush-deep p-5 sm:p-6" aria-labelledby="review-h">
                  <h2 id="review-h" className="font-display text-[19px] font-bold">{phase.buyTx ? "Review the transactions" : "Review the transaction"}</h2>
                  <dl className="tnum mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[14px]">
                    <dt className="text-muted">Network</dt><dd>{NET}</dd>
                    <dt className="text-muted">Token address</dt><dd>{kp ? shortAddress(kp.publicKey.toBase58(), 6) : ""}</dd>
                    <dt className="text-muted">Creator (treasury)</dt><dd>{shortAddress(phase.treasury, 6)}</dd>
                    <dt className="text-muted">Program</dt><dd>Pump.fun create_v2</dd>
                    {phase.seedLamports !== "0" && (<><dt className="text-muted">Treasury start-up</dt><dd>{formatUnits(BigInt(phase.seedLamports), 9)} SOL to the coin&apos;s treasury, to pay its first network fees</dd></>)}
                    {phase.buyTx && (<><dt className="text-muted">First buy</dt><dd>{formatUnits(BigInt(phase.buyLamports), 9)} SOL, sent right after the token is created</dd></>)}
                    <dt className="text-muted">{phase.buyTx ? "Simulation (create)" : "Simulation"}</dt>
                    <dd className={phase.sim.ok ? "text-up" : "text-down"}>{phase.sim.ok ? `Passed${phase.sim.unitsConsumed ? `, ${phase.sim.unitsConsumed.toLocaleString()} compute units` : ""}` : "Failed"}</dd>
                  </dl>
                  {!phase.sim.ok && <p className="mt-3 break-words text-[13px] text-down">{phase.sim.error}</p>}
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button type="button" className="btn btn-primary flex-1" onClick={sign} disabled={!phase.sim.ok}>Sign and launch</button>
                    <button type="button" className="btn btn-quiet" onClick={() => setPhase({ k: "edit" })}>Edit</button>
                  </div>
                </section>
              )}

              {phase.k === "failed" && (
                <Notice tone="error" title="Launch didn't complete">
                  <p>{phase.message}</p>
                </Notice>
              )}
              {(phase.k === "confirming" || phase.k === "signing" || phase.k === "buying") && (
                <Notice title={phase.k === "signing" ? "Waiting for your wallet" : phase.k === "buying" ? "Sending your first buy" : "Confirming on chain"}>
                  {phase.k === "confirming"
                    ? "Checking the bonding curve and its creator. This usually takes a few seconds."
                    : phase.k === "buying"
                      ? "The token is live. Your first buy is going through now."
                      : "Approve in your wallet. With a first buy you'll approve two transactions in the same prompt."}
                </Notice>
              )}
            </div>
          )}

          <ul className="mt-8 grid grid-cols-3 gap-2 rounded-[18px] bg-blush/70 p-3 sm:p-4" aria-label="What happens after launch">
            {[
              ["Collect fees", "automatically"],
              ["Build treasury", "on chain"],
              ["Deploy capital", "within limits"],
            ].map(([a, b], i) => (
              <li key={a} className={`flex flex-col items-center gap-1 text-center sm:flex-row sm:gap-3 sm:text-left ${i ? "sm:border-l sm:border-blush-deep sm:pl-3" : ""}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/mascots/coin.webp" alt="" width={28} height={30} className="h-7 w-auto" />
                <span className="text-[12px] leading-tight sm:text-[14px]"><span className="block font-bold">{a}</span><span className="text-muted">{b}</span></span>
              </li>
            ))}
          </ul>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            {step > 1 ? (
              <button type="button" className="btn btn-quiet" disabled={locked} onClick={() => setStep((x) => (x === 3 ? 2 : 1))}>Back</button>
            ) : <span />}
            {step < 3 ? (
              <button key="continue" type="button" className="btn btn-primary min-w-[200px]" onClick={next}>Continue <Arrow /></button>
            ) : phase.k !== "review" ? (
              <button key="submit" type="submit" className="btn btn-primary min-w-[220px]" disabled={busy || !kp}>
                {phase.k === "preparing" ? "Preparing…" : !connected ? "Connect wallet to continue" : phase.k === "failed" && phase.retry ? "Try again" : "Review launch"}
              </button>
            ) : null}
          </div>
        </div>
      </form>

      <aside className="grid content-start gap-4 lg:sticky lg:top-24">
        <section className="panel p-6" aria-labelledby="fees-h">
          <h2 id="fees-h" className="font-display text-[18px] font-bold">Fees and what you&apos;re agreeing to</h2>
          <ul className="mt-3 space-y-2.5 text-[14px] leading-relaxed text-muted">
            <li>Pump.fun charges no fee to create a coin. You pay the Solana network fee and account rent from your wallet.</li>
            <li>A first buy pays Pump.fun&apos;s bonding-curve trading fee on top of the amount.</li>
            <li>The token&apos;s creator is its Pulse treasury, not your wallet. Creator fees go to that treasury and fund the engine. You don&apos;t receive them.</li>
            <li>The creator fee rate and total supply are set by Pump.fun&apos;s protocol rules. Pulse can&apos;t change them.</li>
            <li>The treasury is custodial: Pulse operates its key. Buybacks don&apos;t guarantee any price outcome.</li>
          </ul>
        </section>
      </aside>
    </div>
  );
}

const STEPS = ["Token details", "Configuration", "Launch"] as const;
const STEP_OF: Record<string, 1 | 2> = { name: 1, symbol: 1, description: 1, image: 1, website: 1, twitter: 1, telegram: 1, allocation: 2, initialBuy: 2, buybacksEnabled: 2, liquidityEnabled: 2, burnBps: 2, burnPct: 2 };
function stepOf(field: string): 1 | 2 | null {
  return STEP_OF[field] ?? (/Bps$/.test(field) ? 2 : null);
}

function Field({ label, name, error, hint, optional, children }: { label: string; name: string; error?: string; hint?: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <div className="grid gap-2">
      <label htmlFor={name} className="text-[15px] font-semibold">
        {label} {optional && <span className="font-normal text-faint">(optional)</span>}
      </label>
      {children}
      {hint && !error && <p className="text-[13px] text-faint">{hint}</p>}
      {error && (
        <p id={`${name}-err`} role="alert" className="text-[13px] text-down">
          {error}
        </p>
      )}
    </div>
  );
}
