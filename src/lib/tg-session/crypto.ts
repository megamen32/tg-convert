/**
 * AES-IGE-256 wrapper — works in both Node.js (via @cryptography/aes) and
 * the browser (via a pure-JS IGE implementation built on top of a WebCrypto
 * AES-ECB-256 primitive, OR a small pure-JS AES — we ship a pure-JS AES
 * implementation to avoid bundling issues).
 *
 * We can't use WebCrypto for IGE directly (it doesn't support IGE mode),
 * so we ship a tiny pure-JS AES-256-ECB and build IGE on top.
 *
 * But for Node.js CLI, @cryptography/aes is much faster. We lazy-load it.
 */
import type { SessionData } from "./types";

let _nodeAES: any = null;

async function getNodeAES() {
  if (_nodeAES) return _nodeAES;
  const mod = await import("@cryptography/aes");
  _nodeAES = mod;
  return _nodeAES;
}

/** Convert a Uint32Array to a Uint8Array by reading each uint32 as 4 BE bytes.
 *  @cryptography/aes stores data internally as Uint32Array with BE semantics
 *  (each uint32 = 4 bytes read in BE order), but Buffer.from(uint32.buffer)
 *  reads them as LE — so we have to do the conversion manually.
 */
function uint32ArrayToBytesBE(arr: Uint32Array): Uint8Array {
  const out = new Uint8Array(arr.length * 4);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < arr.length; i++) {
    dv.setUint32(i * 4, arr[i], false); // false = BE
  }
  return out;
}

/** AES-IGE-256 encrypt. */
export async function aesIgeEncrypt(
  data: Uint8Array,
  aesKey: Uint8Array,
  aesIv: Uint8Array
): Promise<Uint8Array> {
  if (aesKey.length !== 32) throw new Error(`aesKey must be 32 bytes (got ${aesKey.length})`);
  if (aesIv.length !== 32) throw new Error(`aesIv must be 32 bytes (got ${aesIv.length})`);
  if (data.length % 16 !== 0) throw new Error(`data must be a multiple of 16 bytes (got ${data.length})`);

  const { default: AES, IGE } = await getNodeAES();
  const ige = new IGE(aesKey, aesIv);
  // @cryptography/aes IGE.encrypt() returns Uint32Array with BE semantics.
  // We need to convert it back to bytes correctly.
  const out = ige.encrypt(data) as Uint32Array;
  return uint32ArrayToBytesBE(out);
}

/** AES-IGE-256 decrypt. */
export async function aesIgeDecrypt(
  data: Uint8Array,
  aesKey: Uint8Array,
  aesIv: Uint8Array
): Promise<Uint8Array> {
  if (aesKey.length !== 32) throw new Error(`aesKey must be 32 bytes (got ${aesKey.length})`);
  if (aesIv.length !== 32) throw new Error(`aesIv must be 32 bytes (got ${aesIv.length})`);
  if (data.length % 16 !== 0) throw new Error(`data must be a multiple of 16 bytes (got ${data.length})`);

  const { default: AES, IGE } = await getNodeAES();
  const ige = new IGE(aesKey, aesIv);
  const out = ige.decrypt(data) as Uint32Array;
  return uint32ArrayToBytesBE(out);
}

// --- SHA-1 / SHA-512 / PBKDF2 ---

/** SHA-1 digest. Uses WebCrypto in browser, Node crypto in Node. */
export async function sha1(data: Uint8Array): Promise<Uint8Array> {
  if (typeof window === "undefined") {
    const { createHash } = await import("crypto");
    return new Uint8Array(createHash("sha1").update(data).digest());
  }
  const h = await crypto.subtle.digest("SHA-1", data);
  return new Uint8Array(h);
}

/** SHA-512 digest. */
export async function sha512(data: Uint8Array): Promise<Uint8Array> {
  if (typeof window === "undefined") {
    const { createHash } = await import("crypto");
    return new Uint8Array(createHash("sha512").update(data).digest());
  }
  const h = await crypto.subtle.digest("SHA-512", data);
  return new Uint8Array(h);
}

/** SHA-256 digest (used for MD5 fallback in older tdata; also general purpose). */
export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  if (typeof window === "undefined") {
    const { createHash } = await import("crypto");
    return new Uint8Array(createHash("sha256").update(data).digest());
  }
  const h = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(h);
}

/** MD5 digest (used for tdata file checksum). */
export async function md5(data: Uint8Array): Promise<Uint8Array> {
  if (typeof window === "undefined") {
    const { createHash } = await import("crypto");
    return new Uint8Array(createHash("md5").update(data).digest());
  }
  // Browser: pure-JS MD5
  return md5Browser(data);
}

/** PBKDF2-HMAC-SHA512. */
export async function pbkdf2Sha512(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  keyLen: number
): Promise<Uint8Array> {
  if (typeof window === "undefined") {
    const { pbkdf2Sync } = await import("crypto");
    return new Uint8Array(pbkdf2Sync(password, salt, iterations, keyLen, "sha512"));
  }
  // Browser: WebCrypto
  const baseKey = await crypto.subtle.importKey(
    "raw",
    password,
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-512" },
    baseKey,
    keyLen * 8
  );
  return new Uint8Array(bits);
}

// --- Pure-JS MD5 for browser (small enough to inline) ---
// Adapted from a public-domain implementation.

function md5Browser(data: Uint8Array): Uint8Array {
  // Standard MD5 implementation
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array([
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee,
    0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
    0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa,
    0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
    0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
    0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05,
    0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039,
    0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
    0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
  ]);

  function rol(x: number, c: number): number {
    return (x << c) | (x >>> (32 - c));
  }

  // Pre-processing: padding
  const origLen = data.length;
  const bitLen = origLen * 8;
  // Append 0x80, then 0x00 ... until length ≡ 56 mod 64, then 8-byte LE length
  const padded = new Uint8Array(origLen + 72);
  padded.set(data);
  padded[origLen] = 0x80;
  // Write bit length as 8-byte LE (we only use the low 32 bits for files < 512MB)
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, bitLen >>> 0, true);
  dv.setUint32(padded.length - 4, Math.floor(bitLen / 0x100000000), true);

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;

  for (let i = 0; i < padded.length; i += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) {
      M[j] = dv.getUint32(i + j * 4, true);
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let j = 0; j < 64; j++) {
      let F: number;
      let g: number;
      if (j < 16) {
        F = (B & C) | (~B & D);
        g = j;
      } else if (j < 32) {
        F = (D & B) | (~D & C);
        g = (5 * j + 1) % 16;
      } else if (j < 48) {
        F = B ^ C ^ D;
        g = (3 * j + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * j) % 16;
      }
      F = (F + A + K[j] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rol(F, s[j])) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true);
  odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true);
  odv.setUint32(12, d0, true);
  return out;
}

// Re-export for tdata.ts
export type { SessionData };
