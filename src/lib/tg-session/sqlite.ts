/**
 * SQLite loader — lazy-loads sql.js (WASM) in browser, falls back to
 * better-sqlite3/native sqlite3 in Node when explicitly requested.
 *
 * We use sql.js everywhere for consistency: it produces byte-identical
 * SQLite files in both environments and the API is the same.
 */
import type { Database, SqlJsStatic } from "sql.js";

let sqlPromise: Promise<SqlJsStatic> | null = null;

/** Locate the WASM file. In browser, use /public path. In Node, use the file from node_modules. */
function getWasmLocator(): Partial<{
  locateFile: (file: string) => string;
}> {
  // Browser
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    return {
      // Static export: the wasm lives next to index.html. Use the current page's
      // directory as the base so this works both with and without Next.js basePath.
      locateFile: (file: string) => {
        const dir = window.location.pathname.replace(/\/[^/]*$/, "/");
        return `${dir}${file}`;
      },
    };
  }
  // Node.js / Bun — let sql.js use its default (file:// URL to node_modules)
  return {};
}

/** Get the sql.js module (singleton). */
export async function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = (async () => {
      const mod = await import("sql.js");
      const init = mod.default ?? mod;
      const sql = await init(getWasmLocator());
      return sql;
    })();
  }
  return sqlPromise;
}

/** Open a SQLite database from raw bytes (a .session file). */
export async function openDbFromBytes(data: Uint8Array): Promise<Database> {
  const SQL = await getSqlJs();
  return new SQL.Database(data);
}

/** Open a new empty SQLite database (for writing). */
export async function createNewDb(): Promise<Database> {
  const SQL = await getSqlJs();
  return new SQL.Database();
}

/** Export a SQLite database to bytes (for writing to a .session file). */
export function exportDb(db: Database): Uint8Array {
  const data = db.export();
  return data;
}

/** Run a query and return rows as plain objects. */
export function queryAll(
  db: Database,
  sql: string,
  params: unknown[] = []
): Record<string, unknown>[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params as any);
    const rows: Record<string, unknown>[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as Record<string, unknown>);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

/** Get a single row (or null). */
export function queryOne(
  db: Database,
  sql: string,
  params: unknown[] = []
): Record<string, unknown> | null {
  const rows = queryAll(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

/** SQLite BLOB → Uint8Array (sql.js returns Uint8Array already, but be defensive). */
export function blobToBytes(v: unknown): Uint8Array {
  if (v == null) return new Uint8Array(0);
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v)) return new Uint8Array(v as number[]);
  if (typeof v === "string") {
    const out = new Uint8Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = v.charCodeAt(i) & 0xff;
    return out;
  }
  // Fallback: assume array-like
  return new Uint8Array(v as Iterable<number> as any);
}

/** SQLite INTEGER → JS number (handles BigInt from sql.js). */
export function intToNumber(v: unknown): number | undefined {
  if (v == null) return undefined;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") return parseInt(v, 10);
  return undefined;
}

/** SQLite TEXT → JS string | undefined. */
export function textToString(v: unknown): string | undefined {
  if (v == null) return undefined;
  return String(v);
}
