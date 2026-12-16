import type { Metadata } from "next";
import { adminOverview } from "@pulse/database";
import { currentAdmin, adminConfigured } from "@/lib/auth";
import { load } from "@/lib/server";
import { Notice } from "@/components/states";
import { AdminLogin, AdminConsole } from "./admin-client";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function Admin() {
  if (!adminConfigured()) {
    return (
      <div className="wrap max-w-[720px]">
        <h1 className="display text-[44px]">Admin</h1>
        <div className="mt-6"><Notice tone="warn" title="Admin access isn't configured">Set ADMIN_PASSWORD_HASH and ADMIN_SESSION_SECRET on this deployment. See ENVIRONMENT.md.</Notice></div>
      </div>
    );
  }
  const admin = await currentAdmin();
  if (!admin) return <div className="wrap max-w-[480px]"><h1 className="display text-[44px]">Admin</h1><AdminLogin /></div>;
  const data = await load(adminOverview);
  return (
    <div className="wrap">
      <h1 className="display text-[44px]">Admin</h1>
      {data.status === "ok" ? <AdminConsole data={JSON.parse(JSON.stringify(data.data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)))} /> : <div className="mt-6"><Notice tone="error" title="Database unavailable">{data.status === "error" ? data.message : "DATABASE_URL is not set."}</Notice></div>}
    </div>
  );
}
