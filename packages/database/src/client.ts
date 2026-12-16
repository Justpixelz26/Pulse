import pg from "pg";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// BIGINT (int8) and NUMERIC come back as strings from pg; parse int8 to bigint explicitly.
pg.types.setTypeParser(20, (v) => BigInt(v));

export type Db = pg.Pool;

export function createPool(connectionString: string, max = 5, onError?: (e: Error) => void, idleTimeoutMillis = 30_000): Db {
  const pool = new pg.Pool({
    connectionString,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis: 10_000,
    ssl: /localhost|127\.0\.0\.1|@db:|@postgres:/.test(connectionString) ? undefined : { rejectUnauthorized: false },
  });
  // An idle client killed by the server (restart, failover, pooler recycle) emits 'error' on the pool.
  // Unhandled, that crashes the process; handled, pg simply opens a new client on the next query.
  pool.on("error", (e) => (onError ?? ((err: Error) => console.error("[db] idle client error:", err.message)))(e));
  return pool;
}

export function migrationsDir(): string {
  const here = typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  // Source layout: src/../migrations. Bundled worker: dist/migrations (copied at build time).
  const bundled = join(here, "migrations");
  return existsSync(bundled) ? bundled : join(here, "..", "migrations");
}

/** Apply pending migrations in order inside transactions. Safe to run on every start. */
export async function migrate(db: Db, dir = migrationsDir()): Promise<string[]> {
  // Only create the tracking table when missing: a least-privilege app role may lack CREATE on public.
  const exists = await db.query(`select to_regclass('public.pulse_migrations') as t`);
  if (!exists.rows[0]?.t) {
    await db.query(`create table public.pulse_migrations (name text primary key, applied_at timestamptz not null default now())`);
  }
  const done = new Set((await db.query<{ name: string }>(`select name from public.pulse_migrations`)).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const client = await db.connect();
    try {
      await client.query("begin");
      await client.query(readFileSync(join(dir, file), "utf8"));
      await client.query(`insert into public.pulse_migrations(name) values ($1)`, [file]);
      await client.query("commit");
      applied.push(file);
    } catch (e) {
      await client.query("rollback");
      throw new Error(`migration ${file} failed: ${(e as Error).message}`);
    } finally {
      client.release();
    }
  }
  return applied;
}
