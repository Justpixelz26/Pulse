import "server-only";
import { createPool, type Db } from "@pulse/database";
import type { Network } from "@pulse/shared";

let pool: Db | null = null;

/** Null when the database isn't configured: pages then render their prelaunch/unavailable state. */
export function db(): Db | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  // Serverless: many instances share the pooler's 200-client limit, so each holds at most one
  // connection and lets it go quickly when idle.
  if (!pool) pool = createPool(url, 1, undefined, 5_000);
  return pool;
}

export function network(): Network {
  const n = process.env.NEXT_PUBLIC_SOLANA_NETWORK ?? "devnet";
  return n === "mainnet-beta" || n === "localnet" ? n : "devnet";
}

export function rpcUrl(): string | null {
  return process.env.SOLANA_RPC_URL ?? null;
}

export type Loaded<T> = { status: "ok"; data: T } | { status: "unconfigured" } | { status: "error"; message: string };

/** Run a read; never throw into a page. Errors are reported as a state the UI renders. */
export async function load<T>(fn: (d: Db) => Promise<T>): Promise<Loaded<T>> {
  const d = db();
  if (!d) return { status: "unconfigured" };
  try {
    return { status: "ok", data: await fn(d) };
  } catch (e) {
    console.error("[load]", e instanceof Error ? e.message : e);
    return { status: "error", message: "The data service did not respond. Retrying shortly." };
  }
}
