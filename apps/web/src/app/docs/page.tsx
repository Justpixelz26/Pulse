import type { Metadata } from "next";
import Link from "next/link";
import { DEFAULT_RISK, DEFAULT_POLICY } from "@pulse/market-engine";
import { formatSol } from "@pulse/shared";
import { PROGRAM_IDS } from "@pulse/blockchain";

export const metadata: Metadata = { title: "Docs" };

const SECTIONS = [
  ["overview", "Overview"],
  ["launching", "Launching a token"],
  ["fees", "Creator fees"],
  ["treasury", "Treasuries and custody"],
  ["engine", "The engine"],
  ["states", "Engine states"],
  ["limits", "Risk limits"],
  ["verify", "Verifying activity"],
  ["api", "Public API"],
  ["programs", "Programs used"],
  ["risks", "Risks"],
] as const;

export default function Docs() {
  const r = DEFAULT_RISK;
  return (
    <div className="wrap page-top grid gap-12 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="On this page" className="min-w-0 rounded-[18px] border border-line bg-surface p-1.5 lg:sticky lg:top-24 lg:self-start lg:p-3">
        <p className="hidden px-2 font-display text-[15px] font-bold lg:block">On this page</p>
        <ol className="flex gap-1 overflow-x-auto text-[14px] text-muted [mask-image:linear-gradient(90deg,#000_85%,transparent)] lg:[mask-image:none] lg:mt-3 lg:grid lg:overflow-visible lg:pb-0">
          {SECTIONS.map(([id, t]) => (
            <li key={id}>
              <a href={`#${id}`} className="flex min-h-[44px] items-center whitespace-nowrap rounded-full px-3.5 font-medium hover:bg-blush hover:text-pulse-ink lg:block lg:min-h-0 lg:rounded-[10px] lg:px-2.5 lg:py-1.5">{t}</a>
            </li>
          ))}
        </ol>
      </nav>
      <article className="panel max-w-[80ch] px-6 py-8 text-[16px] sm:px-10 sm:py-10 leading-[1.7] text-fg/90 [&_h2]:mt-14 [&_h2]:scroll-mt-6 [&_h2]:font-display [&_h2]:text-[26px] [&_h2]:font-extrabold [&_h2]:tracking-[-0.02em] [&_h2]:leading-tight [&_h2]:text-fg [&_li]:mt-2 [&_p]:mt-4 [&_ul]:mt-4 [&_ul]:list-disc [&_ul]:pl-5 [&_code]:rounded [&_code]:bg-blush [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[14px]">
        <h1 className="display text-[clamp(40px,5vw,64px)]">Pulse documentation</h1>
        <p className="text-[18px] text-muted">How Pulse launches tokens, collects creator fees and runs each token&apos;s market operations.</p>

        <h2 id="overview">Overview</h2>
        <p>
          Pulse launches native Pump.fun tokens whose creator is a dedicated Pulse treasury. Pump.fun pays the creator share of trading fees to that
          treasury. A persistent engine claims those fees and spends them on transparent buybacks and, after the token graduates to PumpSwap, on
          liquidity. Every operation is a Solana transaction you can open on Solscan.
        </p>

        <h2 id="launching">Launching a token</h2>
        <ul>
          <li>Your browser generates the token&apos;s address. Pulse builds a Pump.fun <code>create_v2</code> transaction with a free treasury from its pool as creator.</li>
          <li>Pulse simulates the transaction before you see it. You sign it in your own wallet, together with the token address key held in your tab.</li>
          <li>Pulse confirms the launch by reading the bonding curve on chain and checking that its creator is the assigned treasury.</li>
          <li>If a launch fails or expires, retrying reuses the same token address. A second token can&apos;t be created by accident.</li>
          <li>Supply, curve parameters and the creator fee rate are Pump.fun protocol rules. Pulse exposes only the settings the protocol supports.</li>
        </ul>

        <h2 id="fees">Creator fees</h2>
        <p>
          Pump.fun accrues creator fees in a creator vault (and, after graduation, a PumpSwap creator vault). Fees from newer trade instructions can sit
          on the curve until a permissionless sweep moves them. The engine sweeps and collects them with the official SDK&apos;s instructions once
          the claimable amount passes a threshold, so small amounts aren&apos;t eaten by network fees. Each claim is recorded once, keyed by its
          transaction signature.
        </p>

        <h2 id="treasury">Treasuries and custody</h2>
        <p>
          Each token has its own treasury wallet, so its fees and spending can be checked independently. In this version the treasury is
          <strong> custodial</strong>: its key sits on Pulse&apos;s engine server, and whoever controls that key can move the funds. It is not an
          immutable or trustless vault. The engine compares its ledger with on-chain balances on every cycle and stops spending if they disagree.
          The treasury interface is built so an audited on-chain program can replace the wallet later.
        </p>

        <h2 id="engine">The engine</h2>
        <ul>
          <li>Observes price, liquidity, trades, treasury balances, claimable fees, data age and graduation status for each token.</li>
          <li>On the bonding curve: claims fees and runs buybacks from the buyback share. There is no pool, so no liquidity is provided.</li>
          <li>After graduation: validates the canonical PumpSwap pool (program, base mint, SOL quote), then adds liquidity using SOL plus tokens the treasury already holds.</li>
          <li>
            Manages its inventory by rule: it sells a slice ({DEFAULT_POLICY.sellSliceBps / 100}% of what it holds) once the price is{" "}
            {DEFAULT_POLICY.takeProfitBps / 100}% above the treasury&apos;s average cost, and trims anything above the inventory cap. Sale proceeds
            go back to the buyback budget.
          </li>
          <li>
            Every buy and sell need a real price move between them, with no timer: a take-profit sale needs the price at least{" "}
            {r.sellGapBps / 100}% above the treasury&apos;s last buy, and a buy after a sale needs it at least {r.rebuyGapBps / 100}% below that sale.
            It never trades against itself, never loops buys and sells to make volume and never targets a price.
          </li>
          <li>
            New tokens start in simulation: transactions are built and simulated, never sent. The engine tracks what it would hold, so later steps
            (sales, liquidity) are planned too; when the real treasury doesn&apos;t hold those assets, the step is shown as modeled rather than
            dry-run on chain. Live execution needs both an operator setting and a separate authorization on the engine server.
          </li>
        </ul>

        <h2 id="states">Engine states</h2>
        <ul>
          <li><strong>Initializing</strong>: starting up or recovering after a restart.</li>
          <li><strong>Monitoring</strong>: reading the market; no operations.</li>
          <li><strong>Simulation</strong>: planning and simulating operations without sending them.</li>
          <li><strong>Active</strong>: executing within the risk limits.</li>
          <li><strong>Accumulating fees</strong> (insufficient funds): the treasury is below its reserve plus the smallest useful operation.</li>
          <li><strong>Stale data</strong>: market data is missing or too old, so nothing executes.</li>
          <li><strong>Migrating</strong>: the curve completed and the PumpSwap pool isn&apos;t validated yet.</li>
          <li><strong>Paused</strong>: stopped by an operator.</li>
          <li><strong>Error</strong>: stopped automatically, for example after repeated failures or a transaction whose outcome is unknown. Only an operator can resume it.</li>
        </ul>

        <h2 id="limits">Risk limits</h2>
        <p>Defaults below. They are enforced in the code that sends transactions, and each token can be set tighter.</p>
        <ul>
          <li>Per operation: at most {formatSol(r.maxSpendPerOperation)} SOL and at most {r.maxTreasuryShareBps / 100}% of the treasury.</li>
          <li>Per day: at most {formatSol(r.dailySpendLimit)} SOL, counting confirmed and unresolved operations.</li>
          <li>Reserve: {formatSol(r.minReserve)} SOL always stays in the treasury.</li>
          <li>Slippage up to {r.maxSlippageBps / 100}%; estimated price impact up to {r.maxPriceImpactBps / 100}%.</li>
          <li>Market data older than {r.maxDataAgeMs / 1000} seconds blocks execution.</li>
          <li>No waiting period between operations: the engine can act on any 15-second check. A take-profit sale only at {r.sellGapBps / 100}%+ above the last buy, and a buy after a sale only at {r.rebuyGapBps / 100}%+ below it.</li>
          <li>Treasury inventory capped at {r.maxInventoryBpsOfLiquidity / 100}% of the pool&apos;s tokens.</li>
          <li>Every transaction is simulated first; a failed simulation is never sent. A transaction with an unknown outcome is never resent: the engine halts until it can read the outcome on chain.</li>
          <li>{r.maxConsecutiveFailures} failures in a row stop the engine.</li>
        </ul>

        <h2 id="verify">Verifying activity</h2>
        <p>
          The terminal and token pages show treasury trades with a Treasury label and keep them out of organic volume figures. Charts are built
          only from confirmed trades. Each fee claim, buyback, burn and liquidity deposit links to its transaction. A burn is shown only when the
          token program&apos;s burn instruction reduced supply; transfers are never called burns.
        </p>

        <h2 id="api">Public API</h2>
        <ul>
          <li><code>GET /api/stats</code>: platform totals.</li>
          <li><code>GET /api/tokens</code>: registered tokens with market and treasury figures.</li>
          <li><code>GET /api/tokens/&lt;mint&gt;/activity</code>: engine state, treasury, operations, trades and ledger for one token.</li>
          <li><code>GET /api/tokens/&lt;mint&gt;/candles?tf=15m</code>: OHLCV from confirmed trades (1m, 5m, 15m, 1h, 4h, 1d).</li>
        </ul>
        <p>Amounts are integer strings in lamports or raw token units. Prices are lamports per whole token, multiplied by 10⁹.</p>

        <h2 id="programs">Programs used</h2>
        <ul>
          <li>Pump.fun: <code className="break-all">{PROGRAM_IDS.pump}</code></li>
          <li>PumpSwap: <code className="break-all">{PROGRAM_IDS.pumpAmm}</code></li>
          <li>Pump fees: <code className="break-all">{PROGRAM_IDS.pumpFees}</code></li>
        </ul>
        <p>All instructions are built with the official <code>@pump-fun/pump-sdk</code>.</p>

        <h2 id="risks">Risks</h2>
        <ul>
          <li>Tokens launched here are speculative and can lose all of their value.</li>
          <li>Buybacks and liquidity don&apos;t guarantee price stability, returns or a floor. They can lose money, for example when the treasury buys before a decline or holds liquidity through one.</li>
          <li>The treasury is custodial. Losing or misusing its key would lose the funds.</li>
          <li>Low-volume tokens may never collect enough fees to cover even network costs.</li>
          <li>Software can fail. The limits above reduce, but don&apos;t remove, that risk.</li>
        </ul>
        <p className="mt-10">
          <Link href="/how-it-works" className="font-semibold underline decoration-pulse decoration-2">Back to how it works</Link>
        </p>
      </article>
    </div>
  );
}
