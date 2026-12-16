import Link from "next/link";
import { TreasuryPanel } from "@/components/platform-strip";
import { Mascot } from "@/components/mascot";
import { FlowSteps } from "@/components/flow";
import { ProductPreview } from "@/components/product-preview";
import { Reveal } from "@/components/reveal";
import { PulseMark } from "@/components/logo";
import { loadPlatform } from "@/lib/platform";
import { Arrow } from "@/components/arrows";
import { PulseCA } from "@/components/pulse-ca";

export const revalidate = 30;

const NEVER = [
  "Trade against itself or loop buys and sells to inflate volume.",
  "Promise a price, a floor or a recovery.",
  "Spend past its daily limit, its per-trade cap or the treasury's reserve.",
  "Act on market data older than thirty seconds.",
  "Resend a transaction whose outcome it can't confirm on chain.",
  "Call a transfer a burn. Burns use the token program's burn instruction.",
];

export default async function Home() {
  const { stats, preview } = await loadPlatform();

  return (
    <>
      <section className="wrap pt-[clamp(16px,4vh,48px)]">
        <div className="grid items-center gap-6 lg:grid-cols-[1.3fr_1fr] lg:gap-2">
          <div className="relative z-10">
            <p className="pill hero-in">
              <PulseMark className="h-3.5 w-auto" title="" /> Autonomous market infrastructure
            </p>
            <h1 className="display hero-rise mt-5 text-[clamp(44px,5.3vw,78px)]">
              Give every token a <span className="text-pulse">heartbeat<span className="punc">.</span></span>
            </h1>
            <p className="hero-in mt-5 max-w-[34ch] text-[clamp(18px,1.6vw,21px)] leading-[1.5] text-muted [--d:80ms]">
              Turn creator fees into a dedicated treasury for liquidity and buybacks.
            </p>
            <div className="hero-in mt-8 flex flex-wrap gap-3 [--d:160ms]">
              <Link href="/launch" prefetch={false} className="btn btn-primary min-h-[54px] px-7 text-[17px]">
                Launch Token <Arrow />
              </Link>
              <Link href="/how-it-works" className="btn btn-quiet min-h-[54px] px-7 text-[17px]">
                How It Works
                <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round"><path d="M8 5.5v13l10-6.5z" /></svg>
              </Link>
            </div>
            <PulseCA className="hero-in mt-5 [--d:200ms]" />
          </div>
          <div className="hero-mascot relative mx-auto w-[min(500px,86vw)] md:w-[340px] lg:mr-0 lg:w-full lg:max-w-[540px]">
            <Mascot name="coin" priority className="relative z-10 ml-[14%] w-[86%]" sizes="(min-width: 1024px) 470px, 75vw" />
            <Mascot name="stack" motion="float" className="absolute bottom-[4%] left-0 z-0 w-[30%]" />
          </div>
        </div>
        <div className="hero-in relative z-10 mt-8 [--d:240ms] lg:mt-2">
          <TreasuryPanel stats={stats} />
        </div>
      </section>

      <section aria-labelledby="flow" className="wrap pt-[clamp(80px,13vh,150px)]">
        <div className="text-center">
          <p className="pill">How it works</p>
          <h2 id="flow" className="h2 mx-auto mt-4 max-w-[22ch]">Fees in<span className="punc">.</span> Buybacks and liquidity out<span className="punc">.</span></h2>
        </div>
        <div className="mt-12 md:mt-16">
          <FlowSteps />
        </div>
      </section>

      <section aria-labelledby="track" className="wrap pt-[clamp(80px,13vh,150px)]">
        <div className="grid items-center gap-10 rounded-[28px] bg-blush/60 p-5 sm:p-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-14 lg:p-12">
          <div>
            <p className="pill bg-surface">The Pulse terminal</p>
            <h2 id="track" className="h2 mt-4">Track it all in real time<span className="punc">.</span></h2>
            <p className="mt-4 max-w-[40ch] text-[17px] leading-relaxed text-muted">
              Every treasury balance, fee claim and engine trade, read from the chain and linked to its transaction. The preview below uses the same data as the terminal.
            </p>
            <Link href="/terminal" className="btn btn-primary mt-7">
              Open Terminal <Arrow />
            </Link>
          </div>
          <ProductPreview data={preview} />
        </div>
      </section>

      <section aria-labelledby="limits" className="wrap pt-[clamp(80px,13vh,150px)]">
        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
          <div>
            <h2 id="limits" className="h2 max-w-[14ch]">What the engine will never do<span className="punc">.</span></h2>
            <p className="mt-4 max-w-[42ch] text-[17px] leading-relaxed text-muted">
              Here, market making means buying back with real fee revenue and adding depth after graduation. It never means manufacturing activity.
            </p>
            <Link href="/docs#risks" className="mt-6 inline-flex min-h-[44px] items-center text-[15px] font-semibold text-pulse-ink underline decoration-2 underline-offset-4">
              Read the risks and custody notes
            </Link>
          </div>
          <Reveal as="ul" className="panel grid content-start divide-y divide-line-soft px-6 py-2 sm:px-8">
            {NEVER.map((t) => (
              <li key={t} data-r className="flex gap-4 py-4 text-[16px] leading-relaxed">
                <span aria-hidden className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blush text-pulse-ink">
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M7 7l10 10M17 7 7 17" /></svg>
                </span>
                <span>{t}</span>
              </li>
            ))}
          </Reveal>
        </div>
      </section>

      <section className="wrap pt-[clamp(80px,13vh,150px)]">
        <div className="panel flex flex-col items-start gap-6 bg-gradient-to-r from-surface to-blush/70 px-6 py-7 sm:flex-row sm:items-center sm:px-10 sm:py-9">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[18px] bg-pulse-btn text-white shadow-[0_12px_24px_-12px_rgb(217_54_54/0.8)]">
            <svg viewBox="100 360 1060 470" className="h-6 w-auto" aria-hidden><polyline points="108,642 444,642 493,548 559,712 668,376 716,815 810,578 846,642 1146,642" fill="none" stroke="#fff" strokeWidth="40" strokeLinejoin="round" strokeLinecap="round" /></svg>
          </span>
          <div className="flex-1">
            <h2 className="font-display text-[clamp(24px,2.4vw,32px)] font-extrabold tracking-[-0.025em]">Launch a token with Pulse<span className="punc">.</span></h2>
            <p className="mt-1 text-[16px] text-muted">A treasury and an engine from the first trade. You sign everything yourself.</p>
          </div>
          <Link href="/launch" prefetch={false} className="btn btn-primary">
            Launch Token <Arrow />
          </Link>
        </div>
      </section>
    </>
  );
}
