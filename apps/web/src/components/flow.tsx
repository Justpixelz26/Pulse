import { Mascot } from "./mascot";
import { Reveal } from "./reveal";

const STEPS = [
  { m: "collect" as const, title: "Collect fees", body: "Pump.fun pays the creator share of every trade to the token's own treasury. The engine claims it." },
  { m: "treasury" as const, title: "Build the treasury", body: "Each token has its own on-chain treasury, accounted separately and checked against the chain." },
  { m: "deploy" as const, title: "Deploy capital", body: "Buybacks, and liquidity once the token graduates, inside hard daily and per-trade limits." },
];

/** Arrow between steps with coins travelling along it. Decorative. */
function Connector() {
  return (
    <div aria-hidden className="relative hidden h-10 w-full self-start xl:mt-[clamp(80px,9.5vw,118px)] xl:block">
      <svg viewBox="0 0 80 20" className="absolute inset-x-1 top-1/2 h-5 w-[calc(100%-8px)] -translate-y-1/2 text-pulse" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 10h70M64 3l8 7-8 7" vectorEffect="non-scaling-stroke" />
      </svg>
      {[0, 1.8].map((d) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={d} src="/mascots/coin.webp" alt="" width={26} height={28} className="coin-run left-0 top-1/2 -mt-[34px]" style={{ animationDelay: `${d}s` }} />
      ))}
    </div>
  );
}

export function FlowSteps({ numbered = false, cards = false }: { numbered?: boolean; cards?: boolean }) {
  return (
    <Reveal as="ol" className="grid gap-8 md:gap-5 xl:grid-cols-[1fr_88px_1fr_88px_1fr] xl:gap-2">
      {STEPS.flatMap((s, i) => {
        const card = (
          <li key={s.title} data-r className={`flex flex-col items-center text-center md:flex-row md:gap-8 md:text-left xl:flex-col xl:items-start xl:gap-0 ${cards ? "rounded-[24px] bg-gradient-to-b from-blush/80 to-surface px-5 pb-7 pt-4 shadow-[var(--shadow-card)] md:px-6" : ""}`}>
            <div className="flex aspect-[1/0.9] w-[min(250px,64vw)] shrink-0 items-end justify-center md:w-[220px] xl:w-full xl:max-w-[260px] xl:justify-start">
              <Mascot name={s.m} delay={i * 1.3} className="h-full" imgClassName="block h-full w-auto max-w-full object-contain object-bottom" sizes="(min-width: 768px) 260px, 64vw" />
            </div>
            <div>
            <h3 className="mt-5 flex items-center gap-3 md:mt-0 xl:mt-5 font-display text-[22px] font-bold tracking-[-0.02em]">
              {numbered && <span className="tnum flex h-8 w-8 items-center justify-center rounded-full bg-pulse-btn text-[15px] font-bold text-white">{i + 1}</span>}
              {s.title}
            </h3>
            <p className="mt-2 max-w-[34ch] text-[16px] leading-relaxed text-muted">{s.body}</p>
            </div>
          </li>
        );
        return i < STEPS.length - 1 ? [card, <li key={`c${i}`} aria-hidden className="hidden xl:block" data-r><Connector /></li>] : [card];
      })}
    </Reveal>
  );
}
