/**
 * Pyrogram StringSession — base64url-encoded binary struct, no version prefix.
 *
 * Format (from pyrogram/storage/storage.py + memory_storage.py):
 *
 * Modern (v2):
 *   base64url( struct.pack('>BI?256sQ?', dc_id, api_id, test_mode, auth_key, user_id, is_bot) )
 *   Size: 1 + 4 + 1 + 256 + 8 + 1 = 271 bytes → 361 base64 chars (no padding)
 *
 * Old (v1, 64-bit user_id):
 *   base64url( struct.pack('>B?256sQ?', dc_id, test_mode, auth_key, user_id, is_bot) )
 *   Size: 1 + 1 + 256 + 8 + 1 = 267 bytes → 356 base64 chars
 *
 * Oldest (v1, 32-bit user_id):
 *   base64url( struct.pack('>B?256sI?', dc_id, test_mode, auth_key, user_id, is_bot) )
 *   Size: 1 + 1 + 256 + 4 + 1 = 263 bytes → 351 base64 chars
 *
 * Detection: pure base64url string, decodable to one of the three known sizes.
 */
import {
  AUTH_KEY_SIZE,
  DC_PROD,
  type DcId,
  type SessionData,
  DEFAULT_API_ID,
  validateAuthKey,
} from "./types";

const PYRO_V2_SIZE = 1 + 4 + 1 + 256 + 8 + 1; // 271
const PYRO_V1_64_SIZE = 1 + 1 + 256 + 8 + 1; // 267
const PYRO_V1_32_SIZE = 1 + 1 + 256 + 4 + 1; // 263

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa !== "undefined" ? btoa(bin) : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  if (typeof atob !== "undefined") {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, "base64"));
}

function readU32BE(buf: Uint8Array, off: number): number {
  return (
    ((buf[off] << 24) >>> 0) +
    (buf[off + 1] << 16) +
    (buf[off + 2] << 8) +
    buf[off + 3]
  ) >>> 0;
}

function readU64BE(buf: Uint8Array, off: number): bigint {
  let hi = BigInt(readU32BE(buf, off));
  let lo = BigInt(readU32BE(buf, off + 4));
  return (hi << 32n) | lo;
}

function writeU32BE(buf: Uint8Array, off: number, v: number): void {
  buf[off] = (v >>> 24) & 0xff;
  buf[off + 1] = (v >>> 16) & 0xff;
  buf[off + 2] = (v >>> 8) & 0xff;
  buf[off + 3] = v & 0xff;
}

function writeU64BE(buf: Uint8Array, off: number, v: bigint): void {
  const hi = Number((v >> 32n) & 0xffffffffn);
  const lo = Number(v & 0xffffffffn);
  writeU32BE(buf, off, hi);
  writeU32BE(buf, off + 4, lo);
}

/** Serialize SessionData → Pyrogram StringSession (always modern v2 format). */
export function serializePyrogramString(data: SessionData): string {
  if (!data.dcId) throw new Error("dcId is required");
  const entry = data.authKeys[data.dcId];
  if (!entry || !entry.authKey || entry.authKey.length !== AUTH_KEY_SIZE) {
    throw new Error("Valid 256-byte auth_key for the main DC is required");
  }

  const apiId = data.apiId ?? DEFAULT_API_ID;
  const testMode = data.testMode ? 1 : 0;
  const userId = data.user?.userId ?? 0;
  const isBot = data.user?.isBot ? 1 : 0;

  const buf = new Uint8Array(PYRO_V2_SIZE);
  buf[0] = data.dcId & 0xff; // B: dc_id
  writeU32BE(buf, 1, apiId); // I: api_id
  buf[5] = testMode; // ?: test_mode
  buf.set(entry.authKey, 6); // 256s: auth_key
  writeU64BE(buf, 6 + 256, BigInt(userId)); // Q: user_id
  buf[6 + 256 + 8] = isBot; // ?: is_bot

  return base64UrlEncode(buf);
}

/** Parse a Pyrogram StringSession → SessionData. Supports v1 (32/64-bit user_id) and v2. */
export function parsePyrogramString(s: string): SessionData {
  const str = s.trim();
  const buf = base64UrlDecode(str);

  let dcId: DcId;
  let apiId: number | undefined;
  let testMode: boolean;
  let authKeyOff: number;
  let userId: number | string;
  let isBot: boolean;

  if (buf.length === PYRO_V2_SIZE) {
    // Modern: >BI?256sQ?
    dcId = buf[0] as DcId;
    apiId = readU32BE(buf, 1);
    testMode = buf[5] !== 0;
    authKeyOff = 6;
    userId = Number(readU64BE(buf, 6 + 256));
    isBot = buf[6 + 256 + 8] !== 0;
  } else if (buf.length === PYRO_V1_64_SIZE) {
    // Old: >B?256sQ?
    dcId = buf[0] as DcId;
    testMode = buf[1] !== 0;
    authKeyOff = 2;
    userId = Number(readU64BE(buf, 2 + 256));
    isBot = buf[2 + 256 + 8] !== 0;
  } else if (buf.length === PYRO_V1_32_SIZE) {
    // Oldest: >B?256sI?
    dcId = buf[0] as DcId;
    testMode = buf[1] !== 0;
    authKeyOff = 2;
    userId = readU32BE(buf, 2 + 256);
    isBot = buf[2 + 256 + 4] !== 0;
  } else {
    throw new Error(
      `Not a Pyrogram StringSession (unexpected decoded length ${buf.length})`
    );
  }

  if (dcId < 1 || dcId > 5) throw new Error(`Invalid dc_id: ${dcId}`);

  const authKey = buf.slice(authKeyOff, authKeyOff + AUTH_KEY_SIZE);
  if (!validateAuthKey(authKey)) {
    throw new Error(`Invalid auth_key length: ${authKey.length}`);
  }

  const isZero = authKey.every((b) => b === 0);
  const authKeys: SessionData["authKeys"] = {};
  if (!isZero) authKeys[dcId] = { authKey };

  const dcInfo = DC_PROD[dcId];
  return {
    dcId,
    authKeys,
    apiId,
    testMode,
    serverAddress: dcInfo?.host,
    port: dcInfo?.port,
    user: {
      userId: userId === 0 ? undefined : userId,
      isBot,
    },
  };
}

/** Quick detection: does this string look like a Pyrogram StringSession? */
export function isPyrogramString(s: string): boolean {
  if (typeof s !== "string") return false;
  const str = s.trim();
  // Pyrogram strings are pure base64url (no version prefix)
  if (!/^[A-Za-z0-9_-]+$/.test(str)) return false;
  // Length must be one of the three known sizes (after base64 decode, no padding)
  // 271 bytes → 362 chars; 267 bytes → 356 chars; 263 bytes → 351 chars
  if (![351, 356, 362].includes(str.length)) return false;
  try {
    const buf = base64UrlDecode(str);
    return (
      buf.length === PYRO_V2_SIZE ||
      buf.length === PYRO_V1_64_SIZE ||
      buf.length === PYRO_V1_32_SIZE
    );
  } catch {
    return false;
  }
}
