import type { ExecutionMode, Network } from "@pulse/shared";

export interface WorkerConfig {
  databaseUrl: string;
  rpcUrls: string[];
  network: Network;
  mode: ExecutionMode;
  liveTradingAuthorized: boolean;
  keypairDir: string;
  tickMs: number;
  healthPort: number;
  minFeeClaimLamports: bigint;
  priorityMicroLamports: number;
  priorityMaxMicroLamports: number;
  workerName: string;
}

export class ConfigError extends Error {}

/**
 * Safety defaults: SIMULATION mode, nothing sent. LIVE needs BOTH
 * EXECUTION_MODE=LIVE and LIVE_TRADING_AUTHORIZED=yes-i-accept-the-risk;
 * on mainnet it additionally needs MAINNET_AUTHORIZED=yes-mainnet.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const req = (k: string) => {
    const v = env[k]?.trim();
    if (!v) throw new ConfigError(`${k} is required`);
    return v;
  };
  const network = (env.SOLANA_NETWORK ?? "devnet") as Network;
  if (!["devnet", "mainnet-beta", "localnet"].includes(network)) throw new ConfigError("SOLANA_NETWORK invalid");
  const mode = (env.EXECUTION_MODE ?? "SIMULATION") as ExecutionMode;
  if (!["READ_ONLY", "SIMULATION", "LIVE"].includes(mode)) throw new ConfigError("EXECUTION_MODE invalid");

  let liveTradingAuthorized = mode === "LIVE" && env.LIVE_TRADING_AUTHORIZED === "yes-i-accept-the-risk";
  if (liveTradingAuthorized && network === "mainnet-beta" && env.MAINNET_AUTHORIZED !== "yes-mainnet") {
    throw new ConfigError("LIVE on mainnet-beta requires MAINNET_AUTHORIZED=yes-mainnet");
  }
  if (mode === "LIVE" && !liveTradingAuthorized) {
    console.warn("[config] EXECUTION_MODE=LIVE without LIVE_TRADING_AUTHORIZED: running as SIMULATION");
    liveTradingAuthorized = false;
  }

  const rpcUrls = req("RPC_URLS").split(",").map((s) => s.trim()).filter(Boolean);
  for (const u of rpcUrls) if (!/^https?:\/\//.test(u)) throw new ConfigError(`RPC url invalid: ${u.replace(/api-key=[^&]+/, "api-key=***")}`);
  if (network !== "mainnet-beta" && rpcUrls.some((u) => /mainnet/.test(u))) {
    throw new ConfigError("SOLANA_NETWORK is not mainnet but an RPC url points at mainnet");
  }

  return {
    databaseUrl: req("DATABASE_URL"),
    rpcUrls,
    network,
    mode,
    liveTradingAuthorized,
    keypairDir: env.TREASURY_KEYPAIR_DIR ?? "/run/secrets/treasury",
    tickMs: Number(env.TICK_MS ?? 15_000),
    healthPort: Number(env.HEALTH_PORT ?? 8791),
    minFeeClaimLamports: BigInt(env.MIN_FEE_CLAIM_LAMPORTS ?? "50000000"),
    priorityMicroLamports: Number(env.PRIORITY_MICRO_LAMPORTS ?? 20_000),
    // Cap ~0.0002 SOL per tx at the 400k compute-unit limit.
    priorityMaxMicroLamports: Number(env.PRIORITY_MAX_MICRO_LAMPORTS ?? 500_000),
    workerName: env.WORKER_NAME ?? "pulse-worker-1",
  };
}

/** Redact secrets for logs. */
export function redact(text: string): string {
  return text
    .replace(/api-key=[A-Za-z0-9-]+/g, "api-key=***")
    .replace(/postgres(ql)?:\/\/[^@\s]+@/g, "postgres://***@")
    .replace(/\[(\s*\d{1,3}\s*,){31,}\s*\d{1,3}\s*\]/g, "[secret key redacted]");
}
