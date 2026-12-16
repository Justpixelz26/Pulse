import type { Metadata } from "next";
import { LaunchClient } from "./launch-client";
import { Mascot } from "@/components/mascot";

export const metadata: Metadata = { title: "Launch Token" };

export default function Launch() {
  const net = process.env.NEXT_PUBLIC_SOLANA_NETWORK ?? "devnet";
  return (
    <div className="wrap page-top">
      <div className="grid items-center gap-4 md:grid-cols-[1fr_auto]">
        <div>
          <h1 className="display text-[clamp(40px,5vw,68px)]">
            Launch a token with <span className="text-pulse">Pulse</span>
          </h1>
          <p className="mt-4 max-w-[54ch] text-[clamp(17px,1.5vw,20px)] leading-relaxed text-muted">
            Creates a native Pump.fun token on Solana {net}, with its own Pulse treasury as creator. You sign the transaction with your own wallet.
          </p>
        </div>
        <Mascot name="collect" className="hidden w-[180px] md:block lg:mr-6" />
      </div>
      <LaunchClient />
    </div>
  );
}
