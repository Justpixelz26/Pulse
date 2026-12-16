import type { Metadata } from "next";
import Link from "next/link";
import { listTokens, type TokenRow } from "@pulse/database";
import { load, network as net } from "@/lib/server";
import { loadPlatform } from "@/lib/platform";
import { Mascot } from "@/components/mascot";
import { Reveal } from "@/components/reveal";
import { ActivityList } from "@/components/activity-list";
import { EngineStatus } from "@/components/platform-strip";
import { PulseMark } from "@/components/logo";
import { IconCoins, IconCycle, IconLayers, IconPulse } from "@/components/icons";
import { Arrow } from "@/components/arrows";
import { engineBadge, TokenAvatar } from "@/components/token-bits";
import { EngineCycle } from "./engine-cycle";

export const metadata: Metadata = { title: "The Pulse Engine" };
export const revalidate = 30;

const STAGES = [
  { icon: IconCoins, title: "Collect fees", body: "Claims the creator share of every trade into the token's own treasury." },
  { icon: IconPulse, title: "Build the treasury", body: "Keeps a ledger per token and checks it against the chain before spending anything." },
  { icon: IconCycle, title: "Deploy capital", body: "Buys back, trims inventory when the price runs well above cost, and adds liquidity after graduation." },
];

/** The single most informative engine state across a network's tokens. */
function overall(tokens: TokenRow[]): { state: "live" | "simulation" | "stale" | "prelaunch" | "unavailable"; label: string } {
  const s = new Set(tokens.map((t) => t.engineState));
  if (tokens.length === 0) return { state: "prelaunch", label: "Prelaunch" };
  if (s.has("ACTIVE")) return { state: "live", label: "Running live" };
  if (s.has("SIMULATION")) return { state: "simulation", label: "Running in simulation" };
  if (s.has("MONITORING") || s.has("INSUFFICIENT_FUNDS")) return { state: "live", label: "Monitoring" };
  if (s.has("PAUSED")) return { state: "unavailable", label: "Paused" };
  return { state: "stale", label: "Waiting for data" };
}

export default async function Engine() {
  const [{ state, preview, network }, tokensRes] = await Promise.all([loadPlatform(), load((d) => listTokens(d, net()))]);
  const tokens = tokensRes.status === "ok" ? tokensRes.data : [];
  const eng = state === "live" ? overall(tokens) : { state, label: undefined };
  const ops = [
    { label: "Buybacks", value: preview.buybacks, note: "spent to date" },
    { label: "Liquidity", value: preview.liquidity, note: "deployed, after graduation only" },
    { label: "Fees claimed", value: preview.fees, note: "into treasuries" },
  ];
  return (
    <>
      <section className="wrap page-top">
        <div className="grid items-center gap-6 lg:grid-cols-[1.35fr_1fr]">
          <div>
            <p className="pill hero-in">
              <span className="h-2 w-2 rounded-full bg-pulse" aria-hidden /> The Pulse engine
            </p>
            <h1 className="display hero-rise mt-5 text-[clamp(40px,5vw,72px)]">
              Autonomous market operations<span className="punc">,</span> <span className="text-pulse">made simple<span className="punc">.</span></span>
            </h1>
            <p className="hero-in mt-5 max-w-[46ch] text-[clamp(17px,1.5vw,20px)] leading-relaxed text-muted [--d:80ms]">
              A dedicated engine that turns creator fees into buybacks and liquidity for your token, inside limits it cannot override.
            </p>
          </div>
          <Mascot name="coin" className="hero-mascot mx-auto w-[min(380px,74vw)] lg:mr-0" sizes="(min-width: 1024px) 380px, 74vw" />
        </div>

        <div className="mt-10 grid gap-5 lg:grid-cols-[0.85fr_1.15fr]">
          <Reveal as="ul" className="grid content-start gap-4">
            {STAGES.map((s) => (
              <li key={s.title} data-r className="panel flex items-start gap-4 p-5 sm:p-6">
                <span className="icon-tile h-14 w-14"><s.icon className="h-7 w-7" /></span>
                <div>
                  <h2 className="font-display text-[20px] font-bold tracking-[-0.02em]">{s.title}</h2>
                  <p className="mt-1 text-[15px] leading-relaxed text-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </Reveal>

          <section aria-label="Engine status" className="panel p-5 sm:p-7" style={{ boxShadow: "var(--shadow-float)" }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-3">
                <PulseMark className="h-6 w-auto" title="" />
                <span className="wordmark text-[15px]">PULSE ENGINE</span>
              </p>
              <EngineStatus state={eng.state} label={eng.label} />
            </div>
            <div className="mt-5 grid gap-4 md:grid-cols-[1fr_1fr]">
              <div className="tile relative overflow-hidden p-5">
                <p className="text-[14px] font-semibold text-muted">Treasury balance</p>
                <p className="tnum mt-1 font-display text-[clamp(28px,3vw,36px)] font-extrabold tracking-[-0.03em]">{preview.treasury}</p>
                <p className="mt-1 text-[13px] text-faint">All Pulse treasuries on {network}</p>
                <Mascot name="stack" motion="float" className="pointer-events-none absolute bottom-4 right-4 w-[84px]" />
              </div>
              <div className="tile p-5">
                <p className="font-display text-[16px] font-bold">Market operations</p>
                <ul className="mt-3 space-y-2.5">
                  {ops.map((o) => (
                    <li key={o.label} className="flex items-baseline justify-between gap-3 text-[14px]">
                      <span>
                        <span className="font-semibold">{o.label}</span>
                        <span className="block text-[12px] text-faint">{o.note}</span>
                      </span>
                      <span className="tnum whitespace-nowrap font-semibold">{o.value}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-3 divide-x divide-line-soft rounded-[16px] bg-raised/60 py-4 text-center">
              {[
                ["Creator fees", preview.fees],
                ["Capital deployed", preview.deployed],
                ["Uptime (24h)", preview.uptime],
              ].map(([k, v]) => (
                <div key={k} className="px-2">
                  <dd className="tnum font-display text-[clamp(16px,1.6vw,21px)] font-bold">{v}</dd>
                  <dt className="mt-0.5 text-[12px] text-muted sm:text-[13px]">{k}</dt>
                </div>
              ))}
            </dl>
            {state !== "live" && (
              <p className="mt-4 text-[13px] text-muted">
                {state === "prelaunch" ? "Prelaunch: figures fill in from the chain once the first token is live." : state === "stale" ? "The engine isn't reporting right now. Figures are the last ones recorded." : "The data service can't be reached right now."}
              </p>
            )}
          </section>
        </div>
      </section>

      <section aria-labelledby="cycle" className="wrap mt-[clamp(72px,12vh,140px)]">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-12 [&>*]:min-w-0">
          <div>
            <h2 id="cycle" className="h2">One cycle<span className="punc">,</span> every fifteen seconds<span className="punc">.</span></h2>
            <p className="mt-4 max-w-[52ch] text-[17px] leading-relaxed text-muted">
              Each token runs through the same steps on every pass. Most passes end in step five with a decision to wait. That is the engine working as
              intended, not idling.
            </p>
            <div className="mt-8">
              <EngineCycle />
            </div>
          </div>
          <section aria-labelledby="latest" className="panel self-start p-5 sm:p-6 lg:sticky lg:top-24">
            <div className="flex items-center justify-between gap-3">
              <h3 id="latest" className="font-display text-[19px] font-bold tracking-[-0.015em]">Latest operations</h3>
              <Link href="/terminal" className="text-[14px] font-semibold text-pulse-ink underline decoration-2 underline-offset-4">Terminal</Link>
            </div>
            <p className="mt-1 text-[13px] text-faint">Live from the ledger. Each row opens its transaction.</p>
            <div className="mt-3">
              <ActivityList events={preview.events.slice(0, 6)} network={network} empty="No operations recorded yet. They appear here the moment the engine claims fees or trades." />
            </div>
          </section>
        </div>
      </section>

      <section aria-labelledby="per-token" className="wrap mt-[clamp(72px,12vh,140px)]">
        <h2 id="per-token" className="h2">Engine status by token</h2>
        <p className="mt-3 max-w-[56ch] text-[17px] text-muted">Every token has its own engine, its own limits and its own state. New engines start in simulation.</p>
        {tokens.length === 0 ? (
          <div className="panel mt-8 flex flex-col items-start gap-4 p-7 sm:flex-row sm:items-center">
            <Mascot name="collect" className="w-[110px] shrink-0" />
            <div className="flex-1">
              <p className="font-display text-[19px] font-bold">No engines running yet</p>
              <p className="mt-1 text-[15px] text-muted">An engine starts the moment a token launches through Pulse.</p>
            </div>
            <Link href="/launch" prefetch={false} className="btn btn-primary">Launch Token <Arrow /></Link>
          </div>
        ) : (
          <ul className="mt-8 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {tokens.map((t) => (
              <li key={t.mint}>
                <Link href={`/terminal?mint=${t.mint}`} className="panel lift flex items-center gap-4 p-4">
                  <TokenAvatar t={t} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-display text-[17px] font-bold">{t.symbol}</span>
                    <span className="block truncate text-[13px] text-muted">{t.name}</span>
                  </span>
                  {engineBadge(t)}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-10 flex items-start gap-2 text-[14px] leading-relaxed text-faint">
          <IconLayers className="mt-0.5 h-4 w-4 shrink-0" />
          Buybacks and liquidity do not guarantee price stability, returns or protection from losses. Treasuries are custodial wallets operated by Pulse.
        </p>
      </section>
    </>
  );
}
