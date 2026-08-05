/**
 * Telethon StringSession — base64url-encoded binary struct.
 *
 * Format (from telethon/sessions/string.py):
 *   prefix: '1' (CURRENT_VERSION character, not base64)
 *   then base64url( struct.pack('>B{ip_len}sH256s', dc_id, server_ip_packed, port, auth_key) )
 *
 *   ip_len = 4 for IPv4, 16 for IPv6.
 *   - 'B' = uint8 (dc_id)
 *   - '{n}s' = n bytes (server IP packed, big-endian)
 *   - 'H' = uint16 big-endian (port)
 *   - '256s' = 256 bytes (auth_key)
 *
 * Total packed size: 1 + 4 + 2 + 256 = 263 (IPv4) or 1 + 16 + 2 + 256 = 275 (IPv6).
 *
 * Detection: starts with '1'.
 */
import {
  AUTH_KEY_SIZE,
  DC_PROD,
  type DcId,
  type SessionData,
  validateAuthKey,
} from "./types";

const TELETHON_STRING_VERSION = "1";

/** base64url-encode without padding (Telethon's save() rstrip's '='). */
function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa !== "undefined" ? btoa(bin) : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** base64url-decode (Telethon adds back padding internally). */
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

/** Pack a uint16 big-endian. */
function packU16BE(v: number): [number, number] {
  return [(v >>> 8) & 0xff, v & 0xff];
}

/** Unpack a uint16 big-endian. */
function unpackU16BE(a: number, b: number): number {
  return ((a & 0xff) << 8) | (b & 0xff);
}

/** Pack an IPv4 or IPv6 string into 4 or 16 bytes. Returns null if invalid. */
function packIp(ip: string): Uint8Array | null {
  // IPv4
  const v4parts = ip.split(".");
  if (v4parts.length === 4) {
    const out = new Uint8Array(4);
    for (let i = 0; i < 4; i++) {
      const n = parseInt(v4parts[i], 10);
      if (isNaN(n) || n < 0 || n > 255) return null;
      out[i] = n;
    }
    return out;
  }
  // IPv6 — parse via URL trick
  try {
    const url = new URL(`http://[${ip}]`);
    const host = url.hostname;
    // Use native URL to validate, then convert
    const parts = host.split(":");
    if (parts.length < 3) return null;
    // Full 16-byte IPv6 expansion
    const expanded = expandIPv6(host);
    if (!expanded) return null;
    return expanded;
  } catch {
    return null;
  }
}

/** Expand an IPv6 string into 16 bytes. */
function expandIPv6(ip: string): Uint8Array | null {
  // Handle :: shorthand
  const halves = ip.split("::");
  let left: string[] = [];
  let right: string[] = [];
  if (halves.length === 2) {
    left = halves[0] ? halves[0].split(":") : [];
    right = halves[1] ? halves[1].split(":") : [];
  } else if (halves.length === 1) {
    left = ip.split(":");
    if (left.length !== 8) return null;
  } else {
    return null;
  }
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const full = [...left, ...Array(missing).fill("0"), ...right];
  if (full.length !== 8) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const n = parseInt(full[i], 16);
    if (isNaN(n) || n < 0 || n > 0xffff) return null;
    out[i * 2] = (n >>> 8) & 0xff;
    out[i * 2 + 1] = n & 0xff;
  }
  return out;
}

/** Unpack 4 or 16 bytes into an IP string. */
function unpackIp(bytes: Uint8Array): string {
  if (bytes.length === 4) {
    return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
  }
  if (bytes.length === 16) {
    const parts: string[] = [];
    for (let i = 0; i < 8; i++) {
      parts.push(
        ((bytes[i * 2] << 8) | bytes[i * 2 + 1]).toString(16)
      );
    }
    return parts.join(":");
  }
  throw new Error(`Invalid IP length: ${bytes.length}`);
}

/** Serialize SessionData → Telethon StringSession string. */
export function serializeTelethonString(data: SessionData): string {
  if (!data.dcId) throw new Error("dcId is required");
  const entry = data.authKeys[data.dcId];
  if (!entry || !entry.authKey || entry.authKey.length !== AUTH_KEY_SIZE) {
    throw new Error("Valid 256-byte auth_key for the main DC is required");
  }

  const serverAddress = data.serverAddress || DC_PROD[data.dcId]?.host;
  if (!serverAddress) throw new Error(`Unknown DC ${data.dcId}, no server address`);

  const ipPacked = packIp(serverAddress);
  if (!ipPacked) throw new Error(`Cannot parse server address: ${serverAddress}`);

  const port = data.port ?? DC_PROD[data.dcId]?.port ?? 443;

  // struct: B + ipPacked.length bytes + H (2) + 256s
  const buf = new Uint8Array(1 + ipPacked.length + 2 + AUTH_KEY_SIZE);
  buf[0] = data.dcId & 0xff;
  buf.set(ipPacked, 1);
  const [portHi, portLo] = packU16BE(port);
  buf[1 + ipPacked.length] = portHi;
  buf[1 + ipPacked.length + 1] = portLo;
  buf.set(entry.authKey, 1 + ipPacked.length + 2);

  return TELETHON_STRING_VERSION + base64UrlEncode(buf);
}

/** Parse a Telethon StringSession string → SessionData. */
export function parseTelethonString(s: string): SessionData {
  const str = s.trim();
  if (!str.startsWith(TELETHON_STRING_VERSION)) {
    throw new Error(
      `Not a Telethon StringSession (expected prefix '1', got '${
        str[0] ?? ""
      }')`
    );
  }
  const payload = str.slice(1);
  const buf = base64UrlDecode(payload);

  // Determine ip_len: 4 for IPv4, 16 for IPv6.
  // Expected size: 1 + ip_len + 2 + 256
  let ipLen: number;
  if (buf.length === 1 + 4 + 2 + 256) ipLen = 4;
  else if (buf.length === 1 + 16 + 2 + 256) ipLen = 16;
  else throw new Error(`Unexpected Telethon StringSession payload length: ${buf.length}`);

  const dcId = buf[0] as DcId;
  if (dcId < 1 || dcId > 5) throw new Error(`Invalid dc_id: ${dcId}`);

  const ipBytes = buf.slice(1, 1 + ipLen);
  const serverAddress = unpackIp(ipBytes);
  const port = unpackU16BE(buf[1 + ipLen], buf[1 + ipLen + 1]);
  const authKey = buf.slice(1 + ipLen + 2, 1 + ipLen + 2 + AUTH_KEY_SIZE);

  if (!validateAuthKey(authKey)) {
    throw new Error(`Invalid auth_key length: ${authKey.length}`);
  }

  // If the auth_key is all zeros, treat as no auth_key.
  const isZero = authKey.every((b) => b === 0);
  const authKeys: SessionData["authKeys"] = {};
  if (!isZero) {
    authKeys[dcId] = { authKey };
  }

  return {
    dcId,
    authKeys,
    serverAddress,
    port,
  };
}

/** Quick detection: does this string look like a Telethon StringSession? */
export function isTelethonString(s: string): boolean {
  if (typeof s !== "string") return false;
  const str = s.trim();
  if (!str.startsWith(TELETHON_STRING_VERSION)) return false;
  // Length sanity check
  if (str.length < 50) return false;
  // Verify base64url payload is decodable
  try {
    const payload = str.slice(1);
    const buf = base64UrlDecode(payload);
    return (
      buf.length === 1 + 4 + 2 + AUTH_KEY_SIZE ||
      buf.length === 1 + 16 + 2 + AUTH_KEY_SIZE
    );
  } catch {
    return false;
  }
}
