/**
 * Common session data model — the intermediate representation that all
 * format-specific parsers produce and all serializers consume.
 *
 * Design goal: round-trippable across all supported formats (Telethon
 * StringSession, Pyrogram StringSession v1/v2, Telethon .session SQLite,
 * Pyrogram .session SQLite, web.telegram.org localStorage JSON).
 */

/** Telegram Data Center IDs (1..5 for production, 1..2 for test). */
export type DcId = 1 | 2 | 3 | 4 | 5;

/** Telegram production DC IP/port mapping. Used when the source format doesn't carry server info (e.g. Pyrogram StringSession). */
export const DC_PROD: Record<number, { host: string; port: number; ipv6?: { host: string; port: number } }> = {
  1: { host: "149.154.175.50", port: 443, ipv6: { host: "2001:b28:f23d:f001::a", port: 443 } },
  2: { host: "149.154.167.51", port: 443, ipv6: { host: "2001:67c:4e8:f002::a", port: 443 } },
  3: { host: "149.154.175.100", port: 443, ipv6: { host: "2001:b28:f23d:f003::a", port: 443 } },
  4: { host: "149.154.167.91", port: 443, ipv6: { host: "2001:67c:4e8:f004::a", port: 443 } },
  5: { host: "91.108.56.130", port: 443, ipv6: { host: "2001:b28:f23f:f005::a", port: 443 } },
};

/** Telegram test DC IP/port mapping. */
export const DC_TEST: Record<number, { host: string; port: number }> = {
  1: { host: "149.154.175.10", port: 443 },
  2: { host: "149.154.167.40", port: 443 },
  3: { host: "149.154.175.117", port: 443 },
};

/** Auth key + optional server salt for a single DC. */
export interface DcAuthEntry {
  /** 256-byte MTProto auth key. */
  authKey: Uint8Array;
  /** Optional 8-byte server salt (web.telegram.org stores this but it's not strictly required). */
  serverSalt?: Uint8Array;
}

/** User info attached to a session. Most fields are optional because not every format carries them. */
export interface SessionUser {
  userId?: string | number;
  firstName?: string;
  lastName?: string;
  username?: string;
  phone?: string;
  isPremium?: boolean;
  isBot?: boolean;
}

/** The intermediate session representation. */
export interface SessionData {
  /** The "main" DC the user is currently authenticated against. Required. */
  dcId: DcId;
  /** Per-DC auth keys. Always includes at least `dcId`'s key. */
  authKeys: Record<number, DcAuthEntry>;
  /** Server address for the main DC (Telethon stores this; Pyrogram/web don't). */
  serverAddress?: string;
  /** Server port for the main DC. */
  port?: number;
  /** Whether the session uses test DCs. Pyrogram stores this; Telethon/web don't. */
  testMode?: boolean;
  /** Pyrogram api_id (defaults to 611335 if missing — Pyrogram's "no api_id" placeholder). */
  apiId?: number;
  /** User info (userId is the only field most formats carry). */
  user?: SessionUser;
  /** Date the session was created/last-active, in unix seconds. */
  date?: number;
}

/** Supported session formats. */
export type SessionFormat =
  | "telethon-string"
  | "pyrogram-string"
  | "gramjs-string"
  | "telethon-session"
  | "pyrogram-session"
  | "web-telegram-org"
  | "tdata";

/** All supported formats with metadata for UI/CLI display. */
export const FORMATS: Array<{
  id: SessionFormat;
  label: string;
  description: string;
  extensions: string[];
  /** True if the format is text (string), false if binary/file. */
  isText: boolean;
}> = [
  {
    id: "telethon-string",
    label: "Telethon StringSession",
    description: "Base64 string from Telethon's StringSession.save()",
    extensions: [".txt", ".str"],
    isText: true,
  },
  {
    id: "pyrogram-string",
    label: "Pyrogram StringSession",
    description: "Base64 string from Pyrogram's export_session_string()",
    extensions: [".txt", ".str"],
    isText: true,
  },
  {
    id: "gramjs-string",
    label: "GramJS StringSession",
    description: "Base64 string for GramJS (mcp-telegram, @overpod/mcp-telegram). Non-web uses packed IP; web variant uses hostnames.",
    extensions: [".txt", ".str"],
    isText: true,
  },
  {
    id: "telethon-session",
    label: "Telethon .session (SQLite)",
    description: "Telethon's default on-disk SQLite session file",
    extensions: [".session"],
    isText: false,
  },
  {
    id: "pyrogram-session",
    label: "Pyrogram .session (SQLite)",
    description: "Pyrogram's default on-disk SQLite session file",
    extensions: [".session"],
    isText: false,
  },
  {
    id: "web-telegram-org",
    label: "web.telegram.org (localStorage JSON)",
    description: "localStorage dump for web.telegram.org/a/ (web.k/z)",
    extensions: [".json"],
    isText: true,
  },
  {
    id: "tdata",
    label: "TDesktop tdata (ZIP)",
    description: "Telegram Desktop's tdata folder, zipped (key_datas + maps + mtp)",
    extensions: [".zip"],
    isText: false,
  },
];

export const AUTH_KEY_SIZE = 256;

/** Helper: are two Uint8Arrays equal? */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Helper: clone a Uint8Array. */
export function cloneBytes(b: Uint8Array): Uint8Array {
  return new Uint8Array(b);
}

/** Helper: convert Uint8Array → hex string. */
export function bytesToHex(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
  return s;
}

/** Helper: convert hex string → Uint8Array. */
export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "");
  if (clean.length % 2 !== 0) throw new Error("Hex string has odd length");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.substr(i * 2, 2), 16);
  }
  return out;
}

/** Helper: validate that an auth key is exactly 256 bytes (or empty). */
export function validateAuthKey(key: Uint8Array): boolean {
  return key.length === AUTH_KEY_SIZE || key.length === 0;
}

/** Default api_id used by Pyrogram when none is set (Pyrogram's "anonymous" placeholder). */
export const DEFAULT_API_ID = 611335;
