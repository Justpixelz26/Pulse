import { NextResponse } from "next/server";
import { solUsd } from "@/lib/sol-usd";

export const revalidate = 60;

export async function GET() {
  const usd = await solUsd();
  return NextResponse.json({ usd }, { headers: { "cache-control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300" } });
}
