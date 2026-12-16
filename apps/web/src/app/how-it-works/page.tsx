import type { Metadata } from "next";
import Link from "next/link";
import { DEFAULT_RISK, DEFAULT_POLICY } from "@pulse/market-engine";
import { formatSol } from "@pulse/shared";
import { FlowSteps } from "@/components/flow";
import { ProductPreview } from "@/components/product-preview";
import { Reveal } from "@/components/reveal";
import { Arrow } from "@/components/arrows";
import { loadPlatform } from "@/lib/platform";

export const metadata: Metadata = { title: "How It Works" };
export const revalidate = 30;

export default async function HowItWorks() {
  const { preview } = await loadPlatform();
  const r = DEFAULT_RISK;
  return (
    <>
      <section className="wrap page-top text-center">
        <p className="pill hero-in">How it works</p>
        <h1 className="display hero-rise mx-auto mt-5 max-w-[17ch] text-[clamp(40px,5.6vw,76px)]">
          Turn creator fees into a <span className="text-pulse">working treasury<span className="punc">.</span></span>
        </h1>
        <p className="hero-in mx-auto mt-5 max-w-[52ch] text-[clamp(17px,1.5vw,20px)] leading-relaxed text-muted [--d:80ms]">
          Pulse is a launchpad with a built-in engine. Every token gets its own treasury, funded by its creator fees and spent on buybacks and liquidity
          within hard limits.
        </p>
        <div className="mt-14 text-left md:mt-16">
          <FlowSteps numbered cards />
        </div>
      </section>

      <section aria-labelledby="track" className="wrap mt-[clamp(72px,12vh,140px)]">
        <div className="grid items-center gap-10 rounded-[28px] bg-blush/60 p-5 sm:p-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-14 lg:p-12">
          <div>
            <p className="pill bg-surface">The Pulse terminal</p>
            <h2 id="track" className="h2 mt-4">Track it all in real time<span className="punc">.</span></h2>
            <p className="mt-4 max-w-[40ch] text-[17px] leading-relaxed text-muted">
              Monitor treasuries, fee inflows and engine activity in one place. Everything shown is read from the chain.
            </p>
            <Link href="/terminal" className="btn btn-primary mt-7">Open Terminal <Arrow /></Link>
          </div>
          <ProductPreview data={preview} />
        </div>
      </section>

      <section aria-labelledby="stages" className="wrap mt-[clamp(72px,12vh,140px)]">
        <h2 id="stages" className="h2 max-w-[22ch]">Before and after graduation</h2>
        <p className="mt-4 max-w-[62ch] text-[17px] leading-relaxed text-muted">
          A Pump.fun token starts on a bonding curve and moves to a PumpSwap pool when the curve completes. The two venues allow different operations, so
          the engine behaves differently on each.
        </p>
        <Reveal className="mt-10 grid gap-4 md:grid-cols-2">
          <article data-r className="panel p-7 sm:p-8">
            <h3 className="font-display text-[22px] font-bold tracking-[-0.02em]">On the bonding curve</h3>
            <ul className="mt-5 space-y-3 text-[16px] leading-relaxed text-muted marker:text-pulse [&>li]:ml-5 [&>li]:list-disc [&>li]:pl-1">
              <li>Creator fees accumulate and are claimed into the treasury.</li>
              <li>The engine can run buybacks on the curve, sized from the buyback allocation.</li>
              <li>There is no liquidity pool yet, so no liquidity is provided. Any page that says otherwise is wrong.</li>
              <li>Inventory bought back is tracked and capped. When the price is well above what the treasury paid, and well above its last buy, it sells a slice back.</li>
            </ul>
          </article>
          <article data-r className="panel p-7 sm:p-8">
            <h3 className="font-display text-[22px] font-bold tracking-[-0.02em]">On PumpSwap, after graduation</h3>
            <ul className="mt-5 space-y-3 text-[16px] leading-relaxed text-muted marker:text-pulse [&>li]:ml-5 [&>li]:list-disc [&>li]:pl-1">
              <li>The engine finds the canonical pool and checks its program, base mint and SOL quote before trusting it.</li>
              <li>It deposits treasury SOL alongside tokens the treasury already holds. It never buys only to deposit.</li>
              <li>Liquidity positions are tracked, including impermanent loss.</li>
              <li>Buybacks continue from their own allocation, and inventory sales follow the same rules as on the curve.</li>
            </ul>
          </article>
        </Reveal>
      </section>

      <section aria-labelledby="controls" className="wrap mt-[clamp(72px,12vh,140px)] grid gap-12 lg:grid-cols-[5fr_7fr]">
        <div>
          <h2 id="controls" className="h2 max-w-[16ch]">Risk controls<span className="punc">,</span> enforced where money moves</h2>
          <p className="mt-4 max-w-[48ch] text-[17px] leading-relaxed text-muted">
            These limits live in the execution layer, not the interface. An operation that breaks any of them is recorded as rejected and never reaches the
            network. Defaults below; each token can be set tighter.
          </p>
        </div>
        <dl className="panel grid gap-px overflow-hidden bg-line-soft sm:grid-cols-2">
          {[
            ["Per-operation cap", `${formatSol(r.maxSpendPerOperation)} SOL`],
            ["Daily spending limit", `${formatSol(r.dailySpendLimit)} SOL`],
            ["Minimum treasury reserve", `${formatSol(r.minReserve)} SOL`],
            ["Share of treasury per operation", `${r.maxTreasuryShareBps / 100}%`],
            ["Maximum slippage", `${r.maxSlippageBps / 100}%`],
            ["Maximum price impact", `${r.maxPriceImpactBps / 100}%`],
            ["Market data freshness", `${r.maxDataAgeMs / 1000} seconds`],
            ["Wait between operations", "None: it can act on any 15-second check"],
            ["Inventory cap", `${r.maxInventoryBpsOfLiquidity / 100}% of pool tokens`],
            ["Automatic shutdown", `after ${r.maxConsecutiveFailures} failures in a row`],
          ].map(([k, v]) => (
            <div key={k} className="bg-surface px-6 py-5">
              <dt className="text-[14px] text-muted">{k}</dt>
              <dd className="tnum mt-1 font-display text-[20px] font-bold tracking-[-0.015em]">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="verify" className="wrap mt-[clamp(72px,12vh,140px)]">
        <h2 id="verify" className="h2">Check it yourself<span className="punc">.</span></h2>
        <div className="mt-8 grid gap-8 md:grid-cols-3">
          {[
            ["Every transaction links out", "Fee claims, buybacks, burns and liquidity deposits each link to their transaction on Solscan."],
            ["Treasury and organic trades are separated", "Trades signed by a treasury are labelled as treasury activity in every feed and chart."],
            ["Ledger reconciles with the chain", "If recorded balances and on-chain balances disagree, the engine stops spending until the difference is explained."],
          ].map(([t, d]) => (
            <div key={t} className="border-t-2 border-blush-deep pt-5">
              <h3 className="font-display text-[19px] font-bold tracking-[-0.015em]">{t}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">{d}</p>
            </div>
          ))}
        </div>
        <p className="mt-12 max-w-[70ch] text-[14px] leading-relaxed text-faint">
          The treasury is a custodial wallet operated by Pulse; the operator holds its key. Buybacks and liquidity do not guarantee price stability, returns
          or protection from losses. <Link href="/docs#risks" className="underline hover:text-pulse-ink">Read the risks</Link>.
        </p>
      </section>
    </>
  );
}
