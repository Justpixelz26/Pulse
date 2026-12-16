import type { Metadata } from "next";
import { listTokens } from "@pulse/database";
import { load, network } from "@/lib/server";
import { IconBars, IconLayers, IconPulse, IconRocket } from "@/components/icons";
import { Notice } from "@/components/states";
import { sol, usdOrSol } from "@/lib/format";
import { solUsd } from "@/lib/sol-usd";
import { ExploreClient } from "./explore-client";
import { Mascot } from "@/components/mascot";

export const metadata: Metadata = { title: "Explore" };
export const revalidate = 30;

const ACTIVE = new Set(["ACTIVE", "SIMULATION", "MONITORING", "INSUFFICIENT_FUNDS"]);

export default async function Explore() {
  const [res, usd] = await Promise.all([load((d) => listTokens(d, network())), solUsd()]);
  const tokens = res.status === "ok" ? res.data : [];
  const sum = (f: (t: (typeof tokens)[number]) => string | null) => tokens.reduce((a, t) => a + (f(t) ? BigInt(f(t)!) : 0n), 0n).toString();
  const active = tokens.filter((t) => t.engineState && ACTIVE.has(t.engineState)).length;
  const empty = tokens.length === 0;
  const stats = [
    { label: "Total tokens", value: String(tokens.length), icon: <IconRocket className="h-6 w-6" /> },
    { label: "Total treasury", value: empty ? "—" : sol(sum((t) => t.treasuryLamports)), icon: <IconLayers className="h-6 w-6" /> },
    { label: "Total volume (24h)", value: empty ? "—" : usdOrSol(sum((t) => t.volume24hLamports), usd), icon: <IconBars className="h-6 w-6" /> },
    { label: "Active engines", value: empty ? "—" : `${active} / ${tokens.length}`, icon: <IconPulse className="h-6 w-6" /> },
  ];
  return (
    <div className="wrap page-top">
      <div className="grid items-center gap-4 md:grid-cols-[1fr_auto]">
        <div>
          <h1 className="display text-[clamp(40px,5vw,68px)]">
            Explore <span className="text-pulse">Pulse Tokens</span>
          </h1>
          <p className="mt-4 max-w-[50ch] text-balance text-[clamp(17px,1.5vw,20px)] leading-relaxed text-muted">
            Tokens launched on Pulse, with their treasuries and engine status. Verified on chain.
          </p>
        </div>
        <Mascot name="coinSm" className="hidden w-[190px] md:block lg:mr-6" />
      </div>
      <ul className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <li key={s.label} className="panel flex items-center gap-4 px-4 py-4 sm:px-5">
            <span className="icon-tile hidden h-11 w-11 rounded-[14px] sm:inline-flex">{s.icon}</span>
            <div>
              <p className="text-[13px] font-medium text-muted sm:text-[14px]">{s.label}</p>
              <p className="tnum mt-0.5 font-display text-[clamp(19px,1.9vw,24px)] font-bold">{s.value}</p>
            </div>
          </li>
        ))}
      </ul>
      {res.status === "error" && (
        <div className="mt-6">
          <Notice tone="error" title="Listings unavailable">{res.message}</Notice>
        </div>
      )}
      <ExploreClient tokens={tokens} solUsd={usd} />
    </div>
  );
}
