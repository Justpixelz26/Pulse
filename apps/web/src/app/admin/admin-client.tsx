"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { shortAddress } from "@pulse/shared";
import { Notice } from "@/components/states";
import { TxLink } from "@/components/tx-link";
import { sol, ago } from "@/lib/format";

type Row = Record<string, unknown>;
interface Overview { flags: Row[]; pending: Row[]; recentOps: Row[]; risk: Row[]; workers: Row[]; audit: Row[]; simulations: Row[]; tokens: Row[] }

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? `Request failed (${res.status})`);
  return j;
}

export function AdminLogin() {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="panel mt-6 grid gap-4 p-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        try {
          await post("/api/admin/login", { password: new FormData(e.currentTarget).get("password") });
          router.refresh();
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor="pw" className="font-semibold">Password</label>
      <input id="pw" name="password" type="password" autoComplete="current-password" required className="field" />
      {err && <p role="alert" className="text-[14px] text-down">{err}</p>}
      <button className="btn btn-primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}

function Table({ rows, cols, empty }: { rows: Row[]; cols: [string, (r: Row) => React.ReactNode][]; empty: string }) {
  if (rows.length === 0) return <p className="px-5 py-6 text-[14px] text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="tnum w-full min-w-[720px] text-left text-[13px]">
        <thead><tr className="border-b border-line text-muted">{cols.map(([h]) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-line-soft align-top">{cols.map(([h, f]) => <td key={h} className="px-4 py-2">{f(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel mt-4" aria-label={title}>
      <h2 className="border-b border-line px-5 py-4 font-display text-[18px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function AdminConsole({ data }: { data: Overview }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const run = async (url: string, body: unknown, ok: string) => {
    setMsg(null);
    try {
      await post(url, body);
      setMsg({ tone: "info", text: ok });
      router.refresh();
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message });
    }
  };
  const globalPaused = Boolean(data.flags.find((f) => f.scope === "global")?.paused);
  const s = (v: unknown) => String(v ?? "");

  return (
    <div className="mt-6">
      {msg && <div className="mb-4"><Notice tone={msg.tone} title={msg.text} /></div>}

      <section className={`panel flex flex-wrap items-center justify-between gap-4 p-6 ${globalPaused ? "border-down" : ""}`}>
        <div>
          <p className="font-display text-[20px] font-semibold">{globalPaused ? "All engines are paused" : "Engines running"}</p>
          <p className="text-[14px] text-muted">Emergency control. Applies to every token immediately on the next engine cycle.</p>
        </div>
        <button
          className={`btn ${globalPaused ? "btn-quiet" : "btn-primary"}`}
          onClick={() => {
            const reason = prompt(globalPaused ? "Reason for resuming all engines:" : "Reason for pausing all engines:");
            if (reason) run("/api/admin/control", { action: globalPaused ? "resume" : "pause", scope: "global", reason }, globalPaused ? "Resumed all engines" : "Paused all engines");
          }}
        >
          {globalPaused ? "Resume all engines" : "Pause all engines"}
        </button>
      </section>

      <Section title="Workers">
        <Table rows={data.workers} empty="No worker has reported. Start the engine on the VPS." cols={[
          ["Worker", (r) => s(r.worker)], ["Last heartbeat", (r) => ago(s(r.beat_at))], ["Started", (r) => ago(s(r.started_at))], ["Version", (r) => s(r.version)], ["Detail", (r) => <code className="text-[12px]">{JSON.stringify(r.detail)}</code>],
        ]} />
      </Section>

      <Section title="Tokens">
        <Table rows={data.tokens} empty="No tokens registered." cols={[
          ["Token", (r) => `${s(r.symbol)} ${shortAddress(s(r.mint))}`],
          ["Engine", (r) => `${s(r.engineState) || "—"} / ${s(r.engineMode) || "—"}`],
          ["Treasury", (r) => sol(r.treasuryLamports as string | null)],
          ["Verified", (r) => (r.verified ? "yes" : "no")],
          ["Actions", (r) => (
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-quiet min-h-[36px] px-3 text-[13px]" onClick={() => { const reason = prompt(`Reason for pausing ${s(r.symbol)}:`); if (reason) run("/api/admin/control", { action: "pause", scope: r.mint, reason }, `Paused ${s(r.symbol)}`); }}>Pause</button>
              <button className="btn btn-quiet min-h-[36px] px-3 text-[13px]" onClick={() => { const reason = prompt(`Reason for resuming ${s(r.symbol)}:`); if (reason) run("/api/admin/control", { action: "resume", scope: r.mint, reason }, `Resumed ${s(r.symbol)}`); }}>Resume</button>
              <select aria-label={`Mode for ${s(r.symbol)}`} className="field min-h-[36px] w-auto py-1 text-[13px]" defaultValue={s(r.engineMode) || "SIMULATION"} onChange={(e) => {
                const mode = e.target.value;
                const confirm = mode === "LIVE" ? prompt(`Type LIVE ${s(r.mint)} to allow live execution for this token. The worker also needs its own LIVE authorization.`) : undefined;
                run("/api/admin/control", { action: "set_mode", scope: r.mint, mode, confirm, reason: "admin console" }, `Mode set to ${mode}`);
              }}>
                <option value="READ_ONLY">Read only</option><option value="SIMULATION">Simulation</option><option value="LIVE">Live</option>
              </select>
            </div>
          )],
        ]} />
      </Section>

      <Section title="Pending and uncertain operations">
        <Table rows={data.pending} empty="Nothing pending." cols={[
          ["When", (r) => ago(s(r.created_at))], ["Token", (r) => shortAddress(s(r.mint))], ["Kind", (r) => s(r.kind)], ["Status", (r) => s(r.status)], ["Amount", (r) => sol(s(r.quote_amount), 4)], ["Tx", (r) => <TxLink signature={r.signature as string | null} />],
        ]} />
      </Section>

      <Section title="Recent operations">
        <Table rows={data.recentOps} empty="No operations yet." cols={[
          ["When", (r) => ago(s(r.created_at))], ["Token", (r) => shortAddress(s(r.mint))], ["Kind", (r) => s(r.kind)], ["Status", (r) => s(r.status)], ["Amount", (r) => sol(s(r.quote_amount), 4)], ["Error", (r) => <span className="text-faint">{s(r.error)}</span>], ["Tx", (r) => <TxLink signature={r.signature as string | null} />],
        ]} />
      </Section>

      <Section title="Risk alerts and errors">
        <Table rows={data.risk} empty="No risk events." cols={[
          ["When", (r) => ago(s(r.at))], ["Severity", (r) => <span className={r.severity === "critical" ? "text-down" : r.severity === "warning" ? "text-warn" : ""}>{s(r.severity)}</span>], ["Code", (r) => s(r.code)], ["Token", (r) => (r.mint ? shortAddress(s(r.mint)) : "—")], ["Detail", (r) => s(r.detail)],
        ]} />
      </Section>

      <Section title="Treasury pool">
        <form className="grid gap-3 p-5" onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const addresses = String(fd.get("addresses")).split(/[\s,]+/).filter(Boolean);
          run("/api/admin/control", { action: "add_treasuries", addresses, network: fd.get("network") }, `Added ${addresses.length} treasury addresses`);
        }}>
          <label htmlFor="addresses" className="text-[14px] text-muted">Public addresses from <code>pnpm --filter @pulse/worker treasury:generate</code> on the VPS. Never paste private keys here.</label>
          <textarea id="addresses" name="addresses" rows={3} className="field font-mono text-[13px]" />
          <div className="flex gap-2">
            <select name="network" className="field w-auto" defaultValue="devnet"><option>devnet</option><option>mainnet-beta</option></select>
            <button className="btn btn-quiet">Add addresses</button>
          </div>
        </form>
      </Section>

      <Section title="Register an existing token">
        <form className="grid gap-3 p-5 sm:grid-cols-2" onSubmit={(e) => {
          e.preventDefault();
          const fd = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
          run("/api/admin/register", { ...fd, native: fd.native === "on" ? "true" : "false" }, "Token registered");
        }}>
          <input name="mint" placeholder="Mint address" required className="field" aria-label="Mint address" />
          <input name="treasury" placeholder="Treasury address (its creator)" required className="field" aria-label="Treasury address" />
          <input name="name" placeholder="Name" required className="field" aria-label="Name" />
          <input name="symbol" placeholder="Ticker" required className="field" aria-label="Ticker" />
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" name="native" className="h-4 w-4 accent-[#ff0028]" /> This is $PULSE</label>
          <button className="btn btn-quiet">Register</button>
        </form>
      </Section>

      <Section title="Simulation runs">
        <Table rows={data.simulations} empty="No simulation runs stored. Run pnpm simulate and see SIMULATION_REPORT.md." cols={[["When", (r) => ago(s(r.created_at))], ["Label", (r) => s(r.label)], ["Synthetic", (r) => (r.synthetic ? "yes" : "no")]]} />
      </Section>

      <Section title="Audit log">
        <Table rows={data.audit} empty="No admin actions yet." cols={[["When", (r) => ago(s(r.at))], ["Actor", (r) => s(r.actor)], ["Action", (r) => s(r.action)], ["Target", (r) => s(r.target)], ["IP", (r) => s(r.ip)]]} />
      </Section>

      <div className="mt-6">
        <button className="btn btn-quiet" onClick={() => run("/api/admin/logout", {}, "Signed out")}>Sign out</button>
      </div>
    </div>
  );
}
