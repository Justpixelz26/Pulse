const STEPS = [
  { t: "Read the market", d: "Price, reserves and venue from the bonding curve or the PumpSwap pool." },
  { t: "Index new transactions", d: "Trades on the venue and every transaction that touches the treasury." },
  { t: "Reconcile the ledger", d: "Recorded balances are checked against the chain. Any gap stops spending." },
  { t: "Check the limits", d: "Pause switches, daily and per-trade caps, reserve and data freshness." },
  { t: "Decide", d: "Claim fees, buy back, trim inventory, add liquidity, or wait." },
  { t: "Execute and confirm", d: "Signed, sent and confirmed on chain, then written to the ledger." },
];

/**
 * The engine's per-tick sequence. The moving highlight is an illustration of the order of steps,
 * not a live readout; the live record sits beside it on the page. Highlights fade by opacity only.
 */
export function EngineCycle() {
  return (
    <figure>
      <ol className="relative grid gap-2">
        <span aria-hidden className="absolute bottom-6 left-[21px] top-6 w-[2px] rounded bg-line" />
        {STEPS.map((s, i) => {
          const delay = { animationDelay: `${i * 1.2}s` };
          return (
            <li key={s.t} className="relative flex gap-4 rounded-[16px] p-2.5">
              <span aria-hidden className="cycle-hl absolute inset-0 rounded-[16px] bg-surface shadow-[var(--shadow-card)]" style={delay} />
              <span className="tnum relative z-10 flex h-[26px] w-[26px] shrink-0 translate-x-[5px] items-center justify-center rounded-full border-2 border-line bg-surface text-[12px] font-bold text-muted">
                <span className="relative">{i + 1}</span>
                <span aria-hidden className="cycle-hl absolute -inset-[2px] flex items-center justify-center rounded-full bg-pulse-btn text-white" style={delay}>{i + 1}</span>
              </span>
              <span className="relative pt-0.5">
                <span className="block font-display text-[17px] font-bold tracking-[-0.01em]">{s.t}</span>
                <span className="mt-0.5 block text-[14px] leading-relaxed text-muted">{s.d}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <figcaption className="mt-3 pl-2.5 text-[13px] text-faint">The moving highlight shows the order of steps. It is an illustration, not live data.</figcaption>
    </figure>
  );
}
