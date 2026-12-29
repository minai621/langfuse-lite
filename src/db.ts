import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, types, type PoolClient } from "pg";
// One asynchronous interface for PostgreSQL and the built-in SQLite drivers.

export type Param = string | number | bigint | null | Uint8Array;
export interface Db {
  readonly dialect: "postgres" | "sqlite";
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: Param[]): Promise<{ changes: number }>;
  all<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<T | undefined>;
  tx<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

type Stmt = { run(...p: Param[]): unknown; all(...p: Param[]): unknown[]; get(...p: Param[]): unknown };

export async function openDb(path: string, { readOnly = false } = {}): Promise<Db> {
  if (/^postgres(?:ql)?:/.test(path)) return postgresDb(path, readOnly);
  let raw: { exec(sql: string): void; prepare(sql: string): Stmt; close(): void };
  let changes: () => number;
  if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
    const { Database } = await import("bun:sqlite");
    const d = new Database(path, { readonly: readOnly, create: !readOnly, strict: true });
    raw = { exec: (s) => d.exec(s), prepare: (s) => d.prepare(s) as unknown as Stmt, close: () => d.close() };
    changes = () => (d.query("SELECT changes() AS n").get() as { n: number }).n;
  } else {
    silenceSqliteWarning();
    const { DatabaseSync } = await import("node:sqlite");
    const d = new DatabaseSync(path, { readOnly });
    raw = { exec: (s) => d.exec(s), prepare: (s) => d.prepare(s) as unknown as Stmt, close: () => d.close() };
    changes = () => (d.prepare("SELECT changes() AS n").get() as { n: number }).n;
  }
  const cache = new Map<string, Stmt>();
  const stmt = (sql: string) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = raw.prepare(sql)));
    return s;
  };
  const transaction = new AsyncLocalStorage<boolean>();
  let queue: Promise<unknown> = Promise.resolve();
  function exclusive<T>(fn: () => T | Promise<T>): Promise<T> {
    if (transaction.getStore()) return Promise.resolve().then(fn);
    const result = queue.then(fn, fn);
    queue = result.catch(() => undefined);
    return result;
  }
  const db: Db = {
    dialect: "sqlite",
    exec: (sql) => exclusive(() => { raw.exec(sql); }),
    run: (sql, ...p) => exclusive(() => {
      stmt(sql).run(...p);
      return { changes: changes() };
    }),
    all: <T>(sql: string, ...p: Param[]) => exclusive(() => stmt(sql).all(...p) as T[]),
    get: <T>(sql: string, ...p: Param[]) => exclusive(() => (stmt(sql).get(...p) ?? undefined) as T | undefined),
    tx: (fn) => {
      if (transaction.getStore()) return fn();
      return exclusive(() => transaction.run(true, async () => {
        raw.exec("BEGIN IMMEDIATE");
        try {
          const result = await fn();
          raw.exec("COMMIT");
          return result;
        } catch (error) {
          raw.exec("ROLLBACK");
          throw error;
        }
      }));
    },
    close: () => exclusive(() => raw.close()),
  };
  await db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  if (!readOnly) await db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  return db;
}

// node:sqlite prints an ExperimentalWarning on Node 22; it is noise for a CLI.
function silenceSqliteWarning() {
  const original = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === "string" ? warning : warning?.message;
    if (text && text.includes("SQLite")) return;
    return (original as (...a: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
}

// Number-valued counts keep the public API equal to SQLite's numeric aggregates.
types.setTypeParser(20, value => {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error("PostgreSQL integer exceeds JavaScript safe range");
  return n;
});
function placeholders(sql: string) {
  let n = 0;
  return sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|\?/g, token => token === "?" ? "$" + ++n : token);
}
async function postgresDb(url: string, readOnly: boolean): Promise<Db> {
  const pool = new Pool({ connectionString: url, max: 6, connectionTimeoutMillis: 5000,
    options: readOnly ? "-c default_transaction_read_only=on" : undefined });
  const context = new AsyncLocalStorage<PoolClient>();
  const query = (sql: string, params: Param[] = []) =>
    (context.getStore() ?? pool).query(params.length ? placeholders(sql) : sql, params.map(p => p instanceof Uint8Array ? Buffer.from(p) : p));
  pool.on("error", () => console.error("Removed disconnected PostgreSQL client"));
  try { await pool.query("SELECT 1"); } catch (err) { await pool.end(); throw err; }
  return {
    dialect: "postgres",
    exec: async sql => { await query(sql); },
    run: async (sql, ...params) => ({ changes: (await query(sql, params)).rowCount ?? 0 }),
    all: async <T>(sql: string, ...params: Param[]) => (await query(sql, params)).rows as T[],
    get: async <T>(sql: string, ...params: Param[]) => (await query(sql, params)).rows[0] as T | undefined,
    tx: async fn => {
      if (context.getStore()) return fn();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await context.run(client, fn);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
    close: () => pool.end(),
  };
}
