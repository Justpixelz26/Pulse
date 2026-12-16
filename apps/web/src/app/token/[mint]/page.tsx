import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getToken } from "@pulse/database";
import { shortAddress } from "@pulse/shared";
import { load, network } from "@/lib/server";
import { isPubkey } from "@/lib/validate";
import { CopyButton } from "@/components/copy-button";
import { AccountLink } from "@/components/tx-link";
import { Notice } from "@/components/states";
import { IconExternal } from "@/components/icons";
import { TokenAvatar } from "@/components/token-bits";
import { TokenClient } from "./token-client";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ mint: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { mint } = await params;
  if (!isPubkey(mint)) return { title: "Token" };
  const r = await load((db) => getToken(db, mint, network()));
  return { title: r.status === "ok" && r.data ? `${r.data.name} (${r.data.symbol})` : "Token" };
}

export default async function TokenPage({ params }: Props) {
  const { mint } = await params;
  if (!isPubkey(mint)) notFound();
  const r = await load((db) => getToken(db, mint, network()));
  if (r.status === "unconfigured") {
    return (
      <div className="wrap">
        <Notice title="Prelaunch">Token pages go live once Pulse's data service is connected.</Notice>
      </div>
    );
  }
  if (r.status === "error") {
    return (
      <div className="wrap">
        <Notice tone="error" title="Couldn't load this token">{r.message}</Notice>
      </div>
    );
  }
  const t = r.data;
  if (!t || !["LAUNCHED", "REGISTERED"].includes(t.status)) notFound();
  const net = network();
  const cluster = net === "mainnet-beta" ? "" : `?cluster=${net}`;
  const config = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v instanceof Date ? v.toISOString() : v])) as Record<string, string | number | boolean | null>;

  return (
    <div className="wrap page-top">
      <nav aria-label="Breadcrumb" className="text-[14px] text-muted">
        <Link href="/explore" className="hover:text-fg">Explore</Link> <span aria-hidden>/</span> <span className="text-fg">{t.symbol}</span>
      </nav>
      <header className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex items-center gap-5">
          <TokenAvatar t={{ imageUrl: t.image_url, symbol: t.symbol }} size={64} />
          <div>
            <h1 className="display text-[clamp(32px,4vw,56px)]">{t.name}</h1>
            <p className="mt-1 text-[16px] text-muted">
              {t.symbol}
              {t.verified ? <span className="ml-3 text-up">Treasury verified on chain</span> : <span className="ml-3 text-warn">Creator not yet verified</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* Pump.fun and DEX Screener only index mainnet. */}
          {net === "mainnet-beta" && (
            <>
          <a className="btn btn-quiet" href={`https://pump.fun/coin/${t.mint}`} target="_blank" rel="noopener noreferrer">Pump.fun <IconExternal className="h-4 w-4" /></a>
          <a className="btn btn-quiet" href={`https://dexscreener.com/solana/${t.mint}`} target="_blank" rel="noopener noreferrer">DEX Screener <IconExternal className="h-4 w-4" /></a>
            </>
          )}
          <a className="btn btn-quiet" href={`https://solscan.io/token/${t.mint}${cluster}`} target="_blank" rel="noopener noreferrer">Solscan <IconExternal className="h-4 w-4" /></a>
        </div>
      </header>
      {t.description && <p className="mt-6 max-w-[70ch] text-[16px] leading-relaxed text-muted">{t.description}</p>}

      <dl className="panel mt-6 grid gap-y-4 px-5 py-4 text-[14px] md:grid-cols-2">
        <div>
          <dt className="text-muted">Contract address</dt>
          <dd className="mt-1 flex items-center gap-1 break-all text-[15px]">
            <span className="md:hidden">{shortAddress(t.mint, 6)}</span>
            <span className="hidden md:inline">{t.mint}</span>
            <CopyButton value={t.mint} label="Copy contract address" />
          </dd>
        </div>
        <div>
          <dt className="text-muted">Treasury address (custodial, operated by Pulse)</dt>
          <dd className="mt-1 flex items-center gap-1 text-[15px]">
            <AccountLink address={t.treasury_address} label={shortAddress(t.treasury_address, 6)} />
            <CopyButton value={t.treasury_address} label="Copy treasury address" />
          </dd>
        </div>
        {(t.website || t.twitter || t.telegram) && (
          <div className="flex flex-wrap gap-4 md:col-span-2">
            {t.website && <a className="underline hover:text-pulse" href={t.website} target="_blank" rel="noopener noreferrer nofollow">Website</a>}
            {t.twitter && <a className="underline hover:text-pulse" href={t.twitter} target="_blank" rel="noopener noreferrer nofollow">X</a>}
            {t.telegram && <a className="underline hover:text-pulse" href={t.telegram} target="_blank" rel="noopener noreferrer nofollow">Telegram</a>}
          </div>
        )}
      </dl>

      <TokenClient mint={t.mint} symbol={t.symbol} config={config} />
    </div>
  );
}
