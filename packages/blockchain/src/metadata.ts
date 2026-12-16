/**
 * Token metadata JSON (Metaplex fungible standard) referenced by create_v2's
 * `uri`. Pump.fun's own upload endpoint is not part of the public SDK, so
 * Pulse hosts the JSON and image itself (Supabase Storage, public bucket).
 */
export interface TokenMetadataInput {
  name: string;
  symbol: string;
  description: string;
  imageUrl: string;
  website?: string;
  twitter?: string;
  telegram?: string;
}

const URL_RE = /^https:\/\/[^\s<>"]+$/i;

export function validateHttpsUrl(value: string | undefined, field: string, hostAllow?: RegExp): string | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const v = value.trim();
  if (!URL_RE.test(v)) throw new Error(`${field} must be an https:// URL`);
  const host = new URL(v).hostname;
  if (hostAllow && !hostAllow.test(host)) throw new Error(`${field} must be on ${hostAllow.source}`);
  return v;
}

export function buildMetadataJson(input: TokenMetadataInput) {
  const name = input.name.trim();
  const symbol = input.symbol.trim().toUpperCase();
  if (!/^[\p{L}\p{N} .'\-]{1,32}$/u.test(name)) throw new Error("name: 1-32 letters, numbers, spaces");
  if (!/^[A-Z0-9]{1,10}$/.test(symbol)) throw new Error("ticker: 1-10 letters or numbers");
  if (input.description.length > 500) throw new Error("description: max 500 characters");
  return {
    name,
    symbol,
    description: input.description.trim(),
    image: validateHttpsUrl(input.imageUrl, "image")!,
    showName: true,
    createdOn: "https://pulse",
    website: validateHttpsUrl(input.website, "website"),
    twitter: validateHttpsUrl(input.twitter, "X account", /(^|\.)(x|twitter)\.com$/),
    telegram: validateHttpsUrl(input.telegram, "Telegram", /(^|\.)t\.me$/),
  };
}
