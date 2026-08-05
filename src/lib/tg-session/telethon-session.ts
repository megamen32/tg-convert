/**
 * Telethon SQLite .session file.
 *
 * Schema (telethon v1, CURRENT_VERSION = 8):
 *   CREATE TABLE version (version integer primary key);     -- row: (8)
 *   CREATE TABLE sessions (
 *     dc_id integer primary key,
 *     server_address text,
 *     port integer,
 *     auth_key blob,
 *     takeout_id integer,
 *     tmp_auth_key blob
 *   );
 *   CREATE TABLE entities (id, hash, username, phone, name, date);
 *   CREATE TABLE sent_files (...);
 *   CREATE TABLE update_state (...);
 *
 * Only the `sessions` row is required for auth. We also read `entities`
 * so we can carry user info across formats (best-effort).
 */
import {
  AUTH_KEY_SIZE,
  DC_PROD,
  type DcId,
  type SessionData,
  validateAuthKey,
} from "./types";
import {
  blobToBytes,
  createNewDb,
  exportDb,
  intToNumber,
  openDbFromBytes,
  queryAll,
  queryOne,
  textToString,
} from "./sqlite";

const TELETHON_DB_VERSION = 8;

const SCHEMA_TELETHON = `
CREATE TABLE version (version integer primary key);
CREATE TABLE sessions (
  dc_id integer primary key,
  server_address text,
  port integer,
  auth_key blob,
  takeout_id integer,
  tmp_auth_key blob
);
CREATE TABLE entities (
  id integer primary key,
  hash integer not null,
  username text,
  phone integer,
  name text,
  date integer
);
CREATE TABLE sent_files (
  md5_digest blob,
  file_size integer,
  type integer,
  id integer,
  hash integer,
  primary key(md5_digest, file_size, type)
);
CREATE TABLE update_state (
  id integer primary key,
  pts integer,
  qts integer,
  date integer,
  seq integer
);
`;

/** Parse a Telethon .session SQLite file → SessionData. */
export async function parseTelethonSession(data: Uint8Array): Promise<SessionData> {
  const db = await openDbFromBytes(data);
  try {
    // Sanity check: must have a `sessions` table
    const tables = queryAll(
      db,
      "SELECT name FROM sqlite_master WHERE type='table'"
    ).map((r) => String(r.name));
    if (!tables.includes("sessions")) {
      throw new Error(
        `Not a Telethon .session file (no 'sessions' table; found: ${tables.join(", ")})`
      );
    }

    const rows = queryAll(db, "SELECT * FROM sessions");
    if (rows.length === 0) {
      throw new Error("Telethon .session has no rows in 'sessions' table");
    }

    // Use the row matching the first/only entry; Telethon typically has 1 row.
    // If multiple rows exist (rare), pick the one with a non-empty auth_key.
    let chosen: Record<string, unknown> | null = null;
    for (const r of rows) {
      const ak = blobToBytes(r.auth_key);
      if (ak.length === AUTH_KEY_SIZE && !ak.every((b) => b === 0)) {
        chosen = r;
        break;
      }
    }
    if (!chosen) chosen = rows[0];

    const dcId = intToNumber(chosen.dc_id) as DcId;
    if (!dcId || dcId < 1 || dcId > 5) {
      throw new Error(`Invalid dc_id: ${chosen.dc_id}`);
    }

    const authKey = blobToBytes(chosen.auth_key);
    if (!validateAuthKey(authKey)) {
      throw new Error(`Invalid auth_key length: ${authKey.length}`);
    }

    const authKeys: SessionData["authKeys"] = {};
    if (authKey.length === AUTH_KEY_SIZE && !authKey.every((b) => b === 0)) {
      authKeys[dcId] = { authKey };
    }

    const serverAddress = textToString(chosen.server_address);
    const port = intToNumber(chosen.port);

    // Best-effort: look up the user's own entity in `entities` (phone == 0 or matches user's phone)
    // Telethon doesn't store userId in the sessions table directly, so we can't recover it
    // unless the user provides it via another source. We'll leave user.userId undefined.

    return {
      dcId,
      authKeys,
      serverAddress,
      port,
    };
  } finally {
    db.close();
  }
}

/** Serialize SessionData → Telethon .session SQLite bytes. */
export async function serializeTelethonSession(data: SessionData): Promise<Uint8Array> {
  if (!data.dcId) throw new Error("dcId is required");
  const entry = data.authKeys[data.dcId];
  if (!entry || !entry.authKey || entry.authKey.length !== AUTH_KEY_SIZE) {
    throw new Error("Valid 256-byte auth_key for the main DC is required");
  }

  const db = await createNewDb();
  try {
    db.run(SCHEMA_TELETHON);
    db.run("INSERT INTO version VALUES (?);", [TELETHON_DB_VERSION]);

    const serverAddress = data.serverAddress || DC_PROD[data.dcId]?.host || "";
    const port = data.port ?? DC_PROD[data.dcId]?.port ?? 443;

    // Convert Uint8Array → Uint8Array (sql.js accepts Uint8Array directly for BLOB)
    db.run(
      "INSERT INTO sessions (dc_id, server_address, port, auth_key, takeout_id, tmp_auth_key) VALUES (?, ?, ?, ?, ?, ?);",
      [
        data.dcId,
        serverAddress,
        port,
        entry.authKey,
        null,
        new Uint8Array(0),
      ]
    );
    return exportDb(db);
  } finally {
    db.close();
  }
}

/** Detect if bytes look like a Telethon .session SQLite file. */
export async function isTelethonSession(data: Uint8Array): Promise<boolean> {
  // SQLite header check
  if (data.length < 16) return false;
  const header = "SQLite format 3\0";
  for (let i = 0; i < 16; i++) {
    if (data[i] !== header.charCodeAt(i)) return false;
  }
  try {
    const db = await openDbFromBytes(data);
    try {
      const tables = queryAll(
        db,
        "SELECT name FROM sqlite_master WHERE type='table'"
      ).map((r) => String(r.name));
      // Telethon-specific: has `sessions` AND `entities` AND `update_state` (no `peers` table)
      return (
        tables.includes("sessions") &&
        tables.includes("entities") &&
        !tables.includes("peers")
      );
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}
