/**
 * Generate treasury keypairs on the worker host. Private keys are written to
 * TREASURY_KEYPAIR_DIR (mode 0600, directory 0700) and never printed. Only the
 * public addresses are printed, for pasting into the admin "Treasury pool".
 *
 *   node dist/treasury-generate.cjs 5
 */
import { Keypair } from "@solana/web3.js";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPool } from "@pulse/database";

const n = Number(process.argv[2] ?? "1");
if (!Number.isInteger(n) || n < 1 || n > 100) {
  console.error("usage: treasury-generate <count 1-100>");
  process.exit(1);
}
const dir = process.env.TREASURY_KEYPAIR_DIR ?? "/run/secrets/treasury";
if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
chmodSync(dir, 0o700);
const addresses: string[] = [];
for (let i = 0; i < n; i++) {
  const kp = Keypair.generate();
  const addr = kp.publicKey.toBase58();
  const file = join(dir, `${addr}.json`);
  writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600, flag: "wx" });
  addresses.push(addr);
  console.log(addr);
}
console.error(`wrote ${n} keypair file(s) to ${dir}. Back this folder up offline; losing it loses the treasuries.`);

// With DATABASE_URL set, register the PUBLIC addresses in the treasury pool so launches can use them.
if (process.env.DATABASE_URL) {
  const network = process.env.SOLANA_NETWORK ?? "devnet";
  const db = createPool(process.env.DATABASE_URL, 1);
  (async () => {
    for (const a of addresses) await db.query(`insert into pulse.treasury_pool (address, network) values ($1,$2) on conflict do nothing`, [a, network]);
    await db.query(`insert into pulse.admin_audit_log (actor, action, target, payload) values ('vps','ADD_TREASURIES',$1,$2)`, [network, JSON.stringify({ count: addresses.length })]);
    console.error(`registered ${addresses.length} treasury address(es) for ${network}`);
    await db.end();
  })().catch((e) => {
    console.error("registering failed (keys are still saved):", e.message);
    process.exit(1);
  });
}
