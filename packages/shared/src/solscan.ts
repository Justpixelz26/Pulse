import type { Network } from "./types";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

export function isBase58Address(value: string): boolean {
  return value.length >= 32 && value.length <= 44 && BASE58.test(value);
}

export function isBase58Signature(value: string): boolean {
  return value.length >= 64 && value.length <= 90 && BASE58.test(value);
}

function clusterSuffix(network: Network): string {
  return network === "mainnet-beta" ? "" : `?cluster=${network === "localnet" ? "custom" : network}`;
}

export function solscanTx(signature: string, network: Network): string {
  if (!isBase58Signature(signature)) throw new Error("Invalid transaction signature");
  return `https://solscan.io/tx/${signature}${clusterSuffix(network)}`;
}

export function solscanAccount(address: string, network: Network): string {
  if (!isBase58Address(address)) throw new Error("Invalid address");
  return `https://solscan.io/account/${address}${clusterSuffix(network)}`;
}

export function shortAddress(address: string, chars = 4): string {
  return address.length <= chars * 2 + 1 ? address : `${address.slice(0, chars)}…${address.slice(-chars)}`;
}
