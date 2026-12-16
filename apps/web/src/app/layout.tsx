import type { Metadata, Viewport } from "next";
import Link from "next/link";
import localFont from "next/font/local";
import "./globals.css";
import { Nav } from "@/components/nav";
import { MotionPause } from "@/components/motion-pause";
import { Wordmark } from "@/components/logo";
import { PulseCA } from "@/components/pulse-ca";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://pulselaunch.fun"),
  title: { default: "Pulse — The heartbeat of every market", template: "%s · Pulse" },
  description: "Give every token a heartbeat. Pulse turns creator fees into a dedicated treasury for liquidity and buybacks.",
  icons: { icon: "/icon.svg" },
  openGraph: { title: "Pulse", description: "The heartbeat of every market.", type: "website", url: "/" },
};

export const viewport: Viewport = { themeColor: "#faf6f2", width: "device-width", initialScale: 1 };

/** Self-hosted variable font; next/font adds a size-matched fallback so the swap doesn't shift layout. */
const jakarta = localFont({ src: "./fonts/plus-jakarta-sans-latin-wght-normal.woff2", weight: "200 800", variable: "--font-jakarta", display: "swap" });

const NETWORK = process.env.NEXT_PUBLIC_SOLANA_NETWORK ?? "devnet";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={jakarta.variable} suppressHydrationWarning>
      <head>
        {/* Content that reveals on scroll stays visible if scripts never run. */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
      </head>
      <body className="relative isolate flex min-h-dvh flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-surface focus:px-4 focus:shadow focus:py-2">
          Skip to content
        </a>
        {NETWORK !== "mainnet-beta" && (
          <div className="bg-fg px-4 py-2 text-center text-[13px] font-medium text-white">
            Running on Solana {NETWORK}. Nothing here moves real funds.
          </div>
        )}
        <MotionPause />
        <Nav />
        <main id="main" className="min-h-[100svh] flex-1">
          {children}
        </main>
        <footer className="mt-24 border-t border-line bg-surface">
          <div className="wrap grid gap-10 py-12 md:grid-cols-[1.2fr_1fr_1fr]">
            <div className="space-y-4">
              <Wordmark />
              <p className="max-w-[46ch] text-[14px] leading-relaxed text-muted">
                Pulse treasuries are custodial wallets operated by Pulse. Buybacks and liquidity are funded by creator fees and do not guarantee any price
                outcome. Tokens are speculative and can lose all value.
              </p>
              <PulseCA />
            </div>
            <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-0 text-[14px] text-muted md:col-span-2 md:grid-cols-3">
              <Link className="inline-flex min-h-[44px] items-center hover:text-pulse-ink" href="/how-it-works">How it works</Link>
              <Link className="inline-flex min-h-[44px] items-center hover:text-pulse-ink" href="/engine">The Pulse Engine</Link>
              <Link className="inline-flex min-h-[44px] items-center hover:text-pulse-ink" href="/terminal">Live terminal</Link>
              <Link className="inline-flex min-h-[44px] items-center hover:text-pulse-ink" href="/explore">Explore</Link>
              <Link className="inline-flex min-h-[44px] items-center hover:text-pulse-ink" href="/launch">Launch a token</Link>
              <Link className="inline-flex min-h-[44px] items-center hover:text-pulse-ink" href="/docs">Docs</Link>
              <Link className="inline-flex min-h-[44px] items-center hover:text-pulse-ink" href="/docs#risks">Risks and custody</Link>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
