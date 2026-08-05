/**
 * Pyrogram SQLite .session file.
 *
 * Schema (pyrogram v3):
 *   CREATE TABLE sessions (
 *     dc_id INTEGER PRIMARY KEY,
 *     api_id INTEGER,
 *     test_mode INTEGER,
 *     auth_key BLOB,
 *     date INTEGER NOT NULL,
 *     user_id INTEGER,
 *     is_bot INTEGER
 *   );
 *   CREATE TABLE peers (
 *     id INTEGER PRIMARY KEY,
 *     access_hash INTEGER,
 *     type INTEGER NOT NULL,
 *     username TEXT,
 *     phone_number TEXT,
 *     last_update_on INTEGER NOT NULL DEFAULT (...)
 *   );
 *   CREATE TABLE version (number INTEGER PRIMARY KEY);     -- row: (3)
 *   + indexes + trigger on peers.last_update_on
 *
 * Only the `sessions` row is required for auth; we read `peers` for the
 * user_id ↔ access_hash mapping if the user is in there.
 */
import {
  AUTH_KEY_SIZE,
  DC_PROD,
  type DcId,
  type SessionData,
  DEFAULT_API_ID,
  validateAuthKey,
} from "./types";
import {
  blobToBytes,
  createNewDb,
  exportDb,
  intToNumber,
  openDbFromBytes,
  queryAll,
} from "./sqlite";

const PYROGRAM_DB_VERSION = 3;

const SCHEMA_PYROGRAM = `
CREATE TABLE sessions (
  dc_id     INTEGER PRIMARY KEY,
  api_id    INTEGER,
  test_mode INTEGER,
  auth_key  BLOB,
  date      INTEGER NOT NULL,
  user_id   INTEGER,
  is_bot    INTEGER
);
CREATE TABLE peers (
  id             INTEGER PRIMARY KEY,
  access_hash    INTEGER,
  type           INTEGER NOT NULL,
  username       TEXT,
  phone_number   TEXT,
  last_update_on INTEGER NOT NULL DEFAULT (CAST(STRFTIME('%s', 'now') AS INTEGER))
);
CREATE TABLE version (number INTEGER PRIMARY KEY);
CREATE INDEX idx_peers_id ON peers (id);
CREATE INDEX idx_peers_username ON peers (username);
CREATE INDEX idx_peers_phone_number ON peers (phone_number);
`;

/** Parse a Pyrogram .session SQLite file → SessionData. */
export async function parsePyrogramSession(data: Uint8Array): Promise<SessionData> {
  const db = await openDbFromBytes(data);
  try {
    const tables = queryAll(
      db,
      "SELECT name FROM sqlite_master WHERE type='table'"
    ).map((r) => String(r.name));
    if (!tables.includes("sessions")) {
      throw new Error(
        `Not a Pyrogram .session file (no 'sessions' table; found: ${tables.join(", ")})`
      );
    }

    const row = queryAll(db, "SELECT * FROM sessions LIMIT 1");
    if (row.length === 0) {
      throw new Error("Pyrogram .session has no rows in 'sessions' table");
    }
    const r = row[0];

    const dcId = intToNumber(r.dc_id) as DcId;
    if (!dcId || dcId < 1 || dcId > 5) {
      throw new Error(`Invalid dc_id: ${r.dc_id}`);
    }

    const authKey = blobToBytes(r.auth_key);
    if (!validateAuthKey(authKey)) {
      throw new Error(`Invalid auth_key length: ${authKey.length}`);
    }

    const authKeys: SessionData["authKeys"] = {};
    if (authKey.length === AUTH_KEY_SIZE && !authKey.every((b) => b === 0)) {
      authKeys[dcId] = { authKey };
    }

    const apiId = intToNumber(r.api_id) ?? DEFAULT_API_ID;
    const testMode = intToNumber(r.test_mode) === 1;
    const userId = intToNumber(r.user_id);
    const isBot = intToNumber(r.is_bot) === 1;
    const date = intToNumber(r.date);

    // Best-effort: look up the user's own peer by id == user_id
    let username: string | undefined;
    let phone: string | undefined;
    if (userId) {
      const peerRow = queryAll(db, "SELECT username, phone_number FROM peers WHERE id = ? LIMIT 1", [userId]);
      if (peerRow.length > 0) {
        username = (peerRow[0].username as string) || undefined;
        phone = (peerRow[0].phone_number as string) || undefined;
      }
    }

    const dcInfo = DC_PROD[dcId];
    return {
      dcId,
      authKeys,
      apiId,
      testMode,
      serverAddress: dcInfo?.host,
      port: dcInfo?.port,
      date,
      user: {
        userId,
        isBot,
        username,
        phone,
      },
    };
  } finally {
    db.close();
  }
}

/** Serialize SessionData → Pyrogram .session SQLite bytes. */
export async function serializePyrogramSession(data: SessionData): Promise<Uint8Array> {
  if (!data.dcId) throw new Error("dcId is required");
  const entry = data.authKeys[data.dcId];
  if (!entry || !entry.authKey || entry.authKey.length !== AUTH_KEY_SIZE) {
    throw new Error("Valid 256-byte auth_key for the main DC is required");
  }

  const db = await createNewDb();
  try {
    db.run(SCHEMA_PYROGRAM);
    db.run("INSERT INTO version (number) VALUES (?);", [PYROGRAM_DB_VERSION]);

    const apiId = data.apiId ?? DEFAULT_API_ID;
    const testMode = data.testMode ? 1 : 0;
    const userId = data.user?.userId ? Number(data.user.userId) : 0;
    const isBot = data.user?.isBot ? 1 : 0;
    const date = data.date ?? Math.floor(Date.now() / 1000);

    db.run(
      "INSERT INTO sessions (dc_id, api_id, test_mode, auth_key, date, user_id, is_bot) VALUES (?, ?, ?, ?, ?, ?, ?);",
      [data.dcId, apiId, testMode, entry.authKey, date, userId, isBot]
    );

    // Optionally seed the peers table with the user's own row
    if (data.user?.userId && (data.user.username || data.user.phone)) {
      db.run(
        "INSERT OR REPLACE INTO peers (id, access_hash, type, username, phone_number) VALUES (?, ?, ?, ?, ?);",
        [
          Number(data.user.userId),
          0n, // access_hash unknown
          0, // type: user
          data.user.username ?? null,
          data.user.phone ?? null,
        ]
      );
    }

    return exportDb(db);
  } finally {
    db.close();
  }
}

/** Detect if bytes look like a Pyrogram .session SQLite file. */
export async function isPyrogramSession(data: Uint8Array): Promise<boolean> {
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
      // Pyrogram-specific: has `sessions` AND `peers` (no `entities` table)
      return tables.includes("sessions") && tables.includes("peers");
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}
