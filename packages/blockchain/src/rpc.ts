import { Connection, type Commitment } from "@solana/web3.js";

export interface RpcPoolOptions {
  endpoints: string[];
  commitment?: Commitment;
  maxAttempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const RETRYABLE = /(429|too many requests|rate limit|502|503|504|timeout|timed out|ECONNRESET|ENOTFOUND|fetch failed|socket hang up)/i;

export function isRetryableRpcError(e: unknown): boolean {
  return RETRYABLE.test(e instanceof Error ? e.message : String(e));
}

/**
 * Round-robin RPC failover with exponential backoff + jitter. Use `call` for
 * reads. Writes (sendTransaction) should go through `primary()` only once:
 * retries of sends are handled by the executor, never blindly here.
 */
export class RpcPool {
  private readonly connections: Connection[];
  private index = 0;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: RpcPoolOptions) {
    if (opts.endpoints.length === 0) throw new Error("RpcPool needs at least one endpoint");
    this.connections = opts.endpoints.map((e) => new Connection(e, { commitment: opts.commitment ?? "confirmed" }));
    this.maxAttempts = opts.maxAttempts ?? 5;
    this.baseDelayMs = opts.baseDelayMs ?? 400;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  primary(): Connection {
    return this.connections[this.index % this.connections.length]!;
  }

  async call<T>(fn: (c: Connection) => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      const conn = this.connections[this.index % this.connections.length]!;
      try {
        return await fn(conn);
      } catch (e) {
        lastErr = e;
        if (!isRetryableRpcError(e)) throw e;
        this.index++; // fail over
        const delay = this.baseDelayMs * 2 ** attempt + Math.floor(Math.random() * this.baseDelayMs);
        await this.sleep(Math.min(delay, 15_000));
      }
    }
    throw lastErr;
  }
}
