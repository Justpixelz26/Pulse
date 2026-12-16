import { platformActivity, platformStats, treasuryHistory } from "@pulse/database";
import { load, network } from "./server";
import { sol } from "./format";
import { capitalDeployed, statFigures } from "@/components/platform-strip";
import type { PreviewData } from "@/components/product-preview";

/** Everything the marketing pages show about the platform, loaded once per request. All of it read from the database. */
export async function loadPlatform() {
  const net = network();
  const [stats, history, events] = await Promise.all([
    load((d) => platformStats(d, net)),
    load((d) => treasuryHistory(d, net, 7)),
    load((d) => platformActivity(d, net, 12)),
  ]);
  const { state, d } = statFigures(stats);
  const preview: PreviewData = {
    network: net,
    state,
    treasury: d ? sol(d.treasuryLamports) : "—",
    fees: d ? sol(d.feesCollectedLamports) : "—",
    deployed: d ? sol(capitalDeployed(d)) : "—",
    buybacks: d ? sol(d.buybackLamports) : "—",
    liquidity: d ? sol(d.liquidityDeployedLamports) : "—",
    uptime: d && d.uptime24hBps !== null ? `${(d.uptime24hBps / 100).toFixed(2)}%` : "—",
    history: history.status === "ok" && d ? history.data : [],
    events: events.status === "ok" && d ? events.data : [],
  };
  return { stats, state, d, preview, network: net };
}
