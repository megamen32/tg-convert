/**
 * GramJS (telegram) StringSession — base64url-encoded binary struct.
 *
 * Used by https://github.com/gram-js/gramjs (a JS port of the TDesktop MTProto
 * code) and by tools that load their sessions through it (e.g. mcp-telegram,
 * @overpod/mcp-telegram).
 *
 * GramJS has two variants of the StringSession format:
 *
 *   1. Non-web (default — used by regular MTProto clients):
 *        '1' + base64url( struct '>B{ip_len}sH256s' )
 *        where ip_len = 4 (IPv4) or 16 (IPv6)
 *      This is BYTE-IDENTICAL to Telethon StringSession.
 *      Total payload: 263 (IPv4) or 275 (IPv6) bytes.
 *
 *   2. Web (used when the source is web.telegram.org/a/):
 *        '1' + base64url( struct '>BH{N}sH256s' )
 *        where N is a variable-length hostname (e.g. "pluto.web.telegram.org")
 *      Total payload: 262 + N bytes.
 *
 * Both variants share the auth_key (256 bytes) and port (uint16 BE). The only
 * difference is how the server address is stored (padded IP vs explicit-length
 * hostname).
 *
 * Reference: https://gram.js.org/beta/classes/sessions.StringSession.html
 *            github.com/divyam234/.../convertors (cross-converter)
 */
import {
  AUTH_KEY_SIZE,
  DC_PROD,
  type DcId,
  type SessionData,
  validateAuthKey,
} from "./types";

const GRAMJS_STRING_VERSION = "1";

/** base64url-encode without padding (GramJS save() rstrip's '='). */
function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa !== "undefined" ? btoa(bin) : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** base64url-decode (GramJS adds back padding internally). */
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

function packU16BE(v: number): [number, number] {
  return [(v >>> 8) & 0xff, v & 0xff];
}

function unpackU16BE(a: number, b: number): number {
  return ((a & 0xff) << 8) | (b & 0xff);
}

/** Check if a string looks like a 4-byte IPv4 or 16-byte IPv6 address. */
function isIpAddress(s: string): boolean {
  // IPv4
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(s)) return true;
  // IPv6 — contains ":" and is hex
  if (s.includes(":")) return true;
  return false;
}

/** Pack an IPv4 string into 4 bytes. Throws on invalid input. */
function packIpv4(ip: string): Uint8Array {
  const parts = ip.split(".");
  if (parts.length !== 4) throw new Error(`Not an IPv4 address: ${ip}`);
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    const n = parseInt(parts[i], 10);
    if (isNaN(n) || n < 0 || n > 255) throw new Error(`Invalid IPv4 octet: ${parts[i]}`);
    out[i] = n;
  }
  return out;
}

/** Pack an IPv6 string into 16 bytes. Throws on invalid input. */
function packIpv6(ip: string): Uint8Array {
  const halves = ip.split("::");
  let left: string[] = [];
  let right: string[] = [];
  if (halves.length === 2) {
    left = halves[0] ? halves[0].split(":") : [];
    right = halves[1] ? halves[1].split(":") : [];
  } else if (halves.length === 1) {
    left = ip.split(":");
    if (left.length !== 8) throw new Error(`Invalid IPv6 (need exactly 8 groups): ${ip}`);
  } else {
    throw new Error(`Invalid IPv6: ${ip}`);
  }
  const missing = 8 - left.length - right.length;
  if (missing < 0) throw new Error(`Invalid IPv6: ${ip}`);
  const full = [...left, ...Array(missing).fill("0"), ...right];
  if (full.length !== 8) throw new Error(`Invalid IPv6: ${ip}`);
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const n = parseInt(full[i], 16);
    if (isNaN(n) || n < 0 || n > 0xffff) throw new Error(`Invalid IPv6 group: ${full[i]}`);
    out[i * 2] = (n >>> 8) & 0xff;
    out[i * 2 + 1] = n & 0xff;
  }
  return out;
}

/** Unpack 4 bytes into an IPv4 string. */
function unpackIpv4(bytes: Uint8Array): string {
  return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
}

/** Unpack 16 bytes into an IPv6 string. */
function unpackIpv6(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < 8; i++) {
    parts.push(((bytes[i * 2] << 8) | bytes[i * 2 + 1]).toString(16));
  }
  return parts.join(":");
}

export interface SerializeGramjsOptions {
  /**
   * "non-web" (default) — serialize with packed IP (4 or 16 bytes).
   *   Compatible with regular MTProto clients and overpod-style MCPs.
   * "web" — serialize with explicit-length hostname (web.telegram.org source).
   */
  variant?: "non-web" | "web";
}

/** Serialize SessionData → GramJS StringSession string. */
export function serializeGramjsString(
  data: SessionData,
  opts: SerializeGramjsOptions = {}
): string {
  const variant = opts.variant ?? "non-web";

  if (!data.dcId) throw new Error("dcId is required");
  const entry = data.authKeys[data.dcId];
  if (!entry || !entry.authKey || entry.authKey.length !== AUTH_KEY_SIZE) {
    throw new Error("Valid 256-byte auth_key for the main DC is required");
  }

  const serverAddress = data.serverAddress || DC_PROD[data.dcId]?.host;
  if (!serverAddress) throw new Error(`Unknown DC ${data.dcId}, no server address`);

  const port = data.port ?? DC_PROD[data.dcId]?.port ?? 443;

  if (variant === "web" || !isIpAddress(serverAddress)) {
    // Web variant: explicit 2-byte length + hostname bytes
    const hostBytes = new TextEncoder().encode(serverAddress);
    if (hostBytes.length > 0xffff) throw new Error(`Hostname too long: ${serverAddress}`);
    const buf = new Uint8Array(1 + 2 + hostBytes.length + 2 + AUTH_KEY_SIZE);
    buf[0] = data.dcId & 0xff;
    const [lenHi, lenLo] = packU16BE(hostBytes.length);
    buf[1] = lenHi;
    buf[2] = lenLo;
    buf.set(hostBytes, 3);
    const [portHi, portLo] = packU16BE(port);
    buf[3 + hostBytes.length] = portHi;
    buf[3 + hostBytes.length + 1] = portLo;
    buf.set(entry.authKey, 3 + hostBytes.length + 2);
    return GRAMJS_STRING_VERSION + base64UrlEncode(buf);
  }

  // Non-web variant: packed IP (4 or 16 bytes)
  const isIpv6 = serverAddress.includes(":");
  const ipPacked = isIpv6 ? packIpv6(serverAddress) : packIpv4(serverAddress);
  const buf = new Uint8Array(1 + ipPacked.length + 2 + AUTH_KEY_SIZE);
  buf[0] = data.dcId & 0xff;
  buf.set(ipPacked, 1);
  const [portHi, portLo] = packU16BE(port);
  buf[1 + ipPacked.length] = portHi;
  buf[1 + ipPacked.length + 1] = portLo;
  buf.set(entry.authKey, 1 + ipPacked.length + 2);
  return GRAMJS_STRING_VERSION + base64UrlEncode(buf);
}

/** Parse a GramJS StringSession string → SessionData. Auto-detects non-web vs web variant. */
export function parseGramjsString(s: string): SessionData {
  const str = s.trim();
  if (!str.startsWith(GRAMJS_STRING_VERSION)) {
    throw new Error(
      `Not a GramJS StringSession (expected prefix '1', got '${str[0] ?? ""}')`
    );
  }
  const payload = str.slice(1);
  const buf = base64UrlDecode(payload);

  if (buf.length < 1 + 2 + 2 + AUTH_KEY_SIZE) {
    throw new Error(`GramJS StringSession payload too short: ${buf.length} bytes`);
  }

  const dcId = buf[0] as DcId;
  if (dcId < 1 || dcId > 5) throw new Error(`Invalid dc_id: ${dcId}`);

  let serverAddress: string;
  let portOffset: number;

  // Non-web IPv4: 1 + 4 + 2 + 256 = 263
  if (buf.length === 1 + 4 + 2 + AUTH_KEY_SIZE) {
    serverAddress = unpackIpv4(buf.slice(1, 5));
    portOffset = 5;
  }
  // Non-web IPv6: 1 + 16 + 2 + 256 = 275
  else if (buf.length === 1 + 16 + 2 + AUTH_KEY_SIZE) {
    serverAddress = unpackIpv6(buf.slice(1, 17));
    portOffset = 17;
  }
  // Web: 1 + 2 (length) + N (hostname) + 2 (port) + 256 (auth_key)
  else {
    const hostLen = unpackU16BE(buf[1], buf[2]);
    if (buf.length !== 1 + 2 + hostLen + 2 + AUTH_KEY_SIZE) {
      throw new Error(
        `Unexpected GramJS StringSession payload length: ${buf.length} (web variant says hostname=${hostLen})`
      );
    }
    const hostBytes = buf.slice(3, 3 + hostLen);
    serverAddress = new TextDecoder().decode(hostBytes);
    portOffset = 3 + hostLen;
  }

  const port = unpackU16BE(buf[portOffset], buf[portOffset + 1]);
  const authKey = buf.slice(portOffset + 2, portOffset + 2 + AUTH_KEY_SIZE);

  if (!validateAuthKey(authKey)) {
    throw new Error(`Invalid auth_key length: ${authKey.length}`);
  }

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

/** Quick detection: does this string look like a GramJS StringSession? */
export function isGramjsString(s: string): boolean {
  if (typeof s !== "string") return false;
  const str = s.trim();
  if (!str.startsWith(GRAMJS_STRING_VERSION)) return false;
  if (str.length < 50) return false;
  try {
    const payload = str.slice(1);
    const buf = base64UrlDecode(payload);
    // Non-web variants have fixed sizes; web variant has any size >= 1+2+2+256.
    if (buf.length === 1 + 4 + 2 + AUTH_KEY_SIZE) return true;
    if (buf.length === 1 + 16 + 2 + AUTH_KEY_SIZE) return true;
    if (buf.length >= 1 + 2 + 2 + AUTH_KEY_SIZE) {
      // For web variant, verify the embedded length matches the buffer
      const hostLen = unpackU16BE(buf[1], buf[2]);
      return buf.length === 1 + 2 + hostLen + 2 + AUTH_KEY_SIZE;
    }
    return false;
  } catch {
    return false;
  }
}
