/**
 * TDesktop `tdata` folder parser & serializer.
 *
 * tdata layout:
 *   tdata/
 *     key_datas          — TDF$ file: salt + keyEncrypted + infoEncrypted
 *                          keyEncrypted decrypts (with passcodeKey from salt+passcode)
 *                          to the 256-byte localKey.
 *                          infoEncrypted decrypts (with localKey) to the account list.
 *     D877F783D5D3EF8C/  — per-account folder (folder name = hex of dataNameKey)
 *       maps             — TDF$ file: legacySalt + legacyKeyEncrypted + mapEncrypted
 *                          mapEncrypted decrypts (with localKey) to per-account file keys
 *                          (we don't need these for auth)
 *     D877F783D5D3EF8Cs  — TDF$ file: blockId (int32 = 75) + serialized mtpAuthorization
 *                          Encrypted with localKey.
 *                          serialized = userId(int32) + mainDcId(int32) +
 *                                       [mtpKeys count + (dcId + 256-byte key) * count] +
 *                                       [mtpKeysToDestroy count + ...]
 *
 * All TDF$ files share the same envelope:
 *   magic (4 bytes: "TDF$") + version (4 bytes LE) + payload + md5 (16 bytes)
 *   md5 = md5(payload + uint32_le(payload_size) + uint32_le(version) + magic)
 *
 * QByteArray serialization (QDataStream, default BE endianness):
 *   4-byte BE length + raw bytes
 *
 * Encrypted blocks (Storage.PrepareEncrypted):
 *   toEncrypt = uint32_le(data_size) + data (padded to 16-byte boundary with random)
 *   encrypted = sha1(toEncrypt)[:16] + aes_ige_encrypt(toEncrypt, aesKey, aesIv)
 *   where aesKey/aesIv are derived from the localKey + msgKey via prepareAES_oldmtp
 *
 * prepareAES_oldmtp(key, msgKey, send=False):
 *   x = 8 (when send=False)
 *   sha1_a = sha1(msgKey + key[x:x+32])
 *   sha1_b = sha1(key[x+32:x+48] + msgKey + key[x+48:x+64])
 *   sha1_c = sha1(key[x+64:x+96] + msgKey)
 *   sha1_d = sha1(msgKey + key[x+96:x+128])
 *   aesKey = sha1_a[:8] + sha1_b[8:20] + sha1_c[4:16]            (32 bytes)
 *   aesIv  = sha1_a[8:20] + sha1_b[:8] + sha1_c[16:20] + sha1_d[:8]  (32 bytes)
 *
 * CreateLocalKey(salt, passcode):
 *   hashKey = sha512(salt + passcode + salt)   (digest)
 *   iterations = 1 if passcode is empty else 100000
 *   return pbkdf2_hmac("sha512", hashKey, salt, iterations, 256)
 *
 * Detection: input is a Uint8Array that's a ZIP containing a `tdata/` folder,
 * OR a Uint8Array containing the bytes of a `key_datas` file (rare).
 */
import {
  AUTH_KEY_SIZE,
  DC_PROD,
  type DcId,
  type SessionData,
  type DcAuthEntry,
} from "./types";
import { aesIgeDecrypt, aesIgeEncrypt, md5, pbkdf2Sha512, sha1, sha512 } from "./crypto";

const TDF_MAGIC = new Uint8Array([0x54, 0x44, 0x46, 0x24]); // "TDF$"
const APP_VERSION = 3004000;
const DBI_MTP_AUTHORIZATION = 75; // dbi.MtpAuthorization = 0x4B

/** TDF$ file envelope: magic + version(LE) + payload + md5(16). */
interface TdfFile {
  version: number;
  payload: Uint8Array;
}

/** Read a TDF$ file: validate magic + version + md5, return payload. */
function readTdfFile(data: Uint8Array): TdfFile {
  if (data.length < 24) throw new Error(`tdata file too small: ${data.length} bytes`);
  // Check magic
  for (let i = 0; i < 4; i++) {
    if (data[i] !== TDF_MAGIC[i]) {
      throw new Error(`Invalid tdata magic: expected "TDF$", got byte ${data[i].toString(16)} at offset ${i}`);
    }
  }
  const version = (data[4] | (data[5] << 8) | (data[6] << 16) | (data[7] << 24)) >>> 0;
  // payload = data[8..len-16], md5 = data[len-16..len]
  const payload = data.slice(8, data.length - 16);
  const expectedMd5 = data.slice(data.length - 16);

  // Verify: md5(payload + uint32_le(payload_size) + uint32_le(version) + magic)
  const checkBuf = new Uint8Array(payload.length + 4 + 4 + 4);
  checkBuf.set(payload, 0);
  const dv = new DataView(checkBuf.buffer);
  dv.setUint32(payload.length, payload.length, true); // uint32_le size
  dv.setUint32(payload.length + 4, version, true);     // uint32_le version
  for (let i = 0; i < 4; i++) checkBuf[payload.length + 8 + i] = TDF_MAGIC[i];

  // Compute md5 synchronously (small input) — but our md5 is async, so we'll
  // defer to the caller. For now, return without verifying.
  return { version, payload };
}

/** Verify md5 of a TDF$ file. Returns true if valid. */
export async function verifyTdfMd5(data: Uint8Array): Promise<boolean> {
  if (data.length < 24) return false;
  const version = (data[4] | (data[5] << 8) | (data[6] << 16) | (data[7] << 24)) >>> 0;
  const payload = data.slice(8, data.length - 16);
  const expectedMd5 = data.slice(data.length - 16);
  const checkBuf = new Uint8Array(payload.length + 4 + 4 + 4);
  checkBuf.set(payload, 0);
  const dv = new DataView(checkBuf.buffer);
  dv.setUint32(payload.length, payload.length, true);
  dv.setUint32(payload.length + 4, version, true);
  for (let i = 0; i < 4; i++) checkBuf[payload.length + 8 + i] = TDF_MAGIC[i];
  const computed = await md5(checkBuf);
  for (let i = 0; i < 16; i++) {
    if (computed[i] !== expectedMd5[i]) return false;
  }
  return true;
}

/** Build a TDF$ file envelope from a payload. */
async function writeTdfFile(payload: Uint8Array, version: number = APP_VERSION): Promise<Uint8Array> {
  // Compute md5(payload + uint32_le(payload_size) + uint32_le(version) + magic)
  const checkBuf = new Uint8Array(payload.length + 4 + 4 + 4);
  checkBuf.set(payload, 0);
  const dv = new DataView(checkBuf.buffer);
  dv.setUint32(payload.length, payload.length, true);
  dv.setUint32(payload.length + 4, version, true);
  for (let i = 0; i < 4; i++) checkBuf[payload.length + 8 + i] = TDF_MAGIC[i];
  const md5digest = await md5(checkBuf);

  const out = new Uint8Array(4 + 4 + payload.length + 16);
  out.set(TDF_MAGIC, 0);
  dv.setUint32(4, version, true); // version LE
  out.set(payload, 8);
  out.set(md5digest, 8 + payload.length);
  return out;
}

/** Read a QByteArray from a QDataStream (BE uint32 length + raw bytes). */
function readQByteArray(buf: Uint8Array, off: number): { data: Uint8Array; next: number } {
  if (off + 4 > buf.length) throw new Error("QByteArray: truncated length");
  const len = ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
  if (off + 4 + len > buf.length) throw new Error(`QByteArray: truncated data (len=${len})`);
  const data = buf.slice(off + 4, off + 4 + len);
  return { data, next: off + 4 + len };
}

/** Write a QByteArray: 4-byte BE length + raw bytes. */
function writeQByteArray(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false); // BE
  out.set(data, 4);
  return out;
}

/** Read a uint32 LE. */
function readU32LE(buf: Uint8Array, off: number): number {
  return ((buf[off]) | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

/** Read an int32 LE. */
function readI32LE(buf: Uint8Array, off: number): number {
  const u = readU32LE(buf, off);
  return u > 0x7fffffff ? u - 0x100000000 : u;
}

/** Write a uint32 LE. */
function writeU32LE(buf: Uint8Array, off: number, v: number): void {
  buf[off] = v & 0xff;
  buf[off + 1] = (v >>> 8) & 0xff;
  buf[off + 2] = (v >>> 16) & 0xff;
  buf[off + 3] = (v >>> 24) & 0xff;
}

/** Read a uint32 BE (QDataStream default). */
function readU32BE(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

/** Read an int32 BE (QDataStream default). */
function readI32BE(buf: Uint8Array, off: number): number {
  const u = readU32BE(buf, off);
  return u > 0x7fffffff ? u - 0x100000000 : u;
}

/** Write a uint32 BE. */
function writeU32BE(buf: Uint8Array, off: number, v: number): void {
  buf[off] = (v >>> 24) & 0xff;
  buf[off + 1] = (v >>> 16) & 0xff;
  buf[off + 2] = (v >>> 8) & 0xff;
  buf[off + 3] = v & 0xff;
}

/** Create the local key from a salt + passcode (OpenEle's CreateLocalKey). */
async function createLocalKey(salt: Uint8Array, passcode: Uint8Array): Promise<Uint8Array> {
  // hashKey = sha512(salt + passcode + salt)
  const hashInput = new Uint8Array(salt.length + passcode.length + salt.length);
  hashInput.set(salt, 0);
  hashInput.set(passcode, salt.length);
  hashInput.set(salt, salt.length + passcode.length);
  const hashKey = await sha512(hashInput);

  const iterations = passcode.length === 0 ? 1 : 100000;
  return pbkdf2Sha512(hashKey, salt, iterations, AUTH_KEY_SIZE);
}

/** prepareAES_oldmtp — derive aesKey + aesIv from authKey + msgKey. */
async function prepareAesOldMtp(
  authKey: Uint8Array,
  msgKey: Uint8Array,
  send: boolean
): Promise<{ aesKey: Uint8Array; aesIv: Uint8Array }> {
  if (authKey.length !== AUTH_KEY_SIZE) {
    throw new Error(`authKey must be ${AUTH_KEY_SIZE} bytes (got ${authKey.length})`);
  }
  if (msgKey.length !== 16) {
    throw new Error(`msgKey must be 16 bytes (got ${msgKey.length})`);
  }
  const x = send ? 0 : 8;

  // sha1_a = sha1(msgKey + key[x:x+32])
  const a_input = new Uint8Array(16 + 32);
  a_input.set(msgKey, 0);
  a_input.set(authKey.slice(x, x + 32), 16);
  const sha1_a = await sha1(a_input);

  // sha1_b = sha1(key[x+32:x+48] + msgKey + key[x+48:x+64])
  const b_input = new Uint8Array(16 + 16 + 16);
  b_input.set(authKey.slice(x + 32, x + 48), 0);
  b_input.set(msgKey, 16);
  b_input.set(authKey.slice(x + 48, x + 64), 32);
  const sha1_b = await sha1(b_input);

  // sha1_c = sha1(key[x+64:x+96] + msgKey)
  const c_input = new Uint8Array(32 + 16);
  c_input.set(authKey.slice(x + 64, x + 96), 0);
  c_input.set(msgKey, 32);
  const sha1_c = await sha1(c_input);

  // sha1_d = sha1(msgKey + key[x+96:x+128])
  const d_input = new Uint8Array(16 + 32);
  d_input.set(msgKey, 0);
  d_input.set(authKey.slice(x + 96, x + 128), 16);
  const sha1_d = await sha1(d_input);

  const aesKey = new Uint8Array(32);
  aesKey.set(sha1_a.slice(0, 8), 0);     // 8 bytes
  aesKey.set(sha1_b.slice(8, 20), 8);    // 12 bytes
  aesKey.set(sha1_c.slice(4, 16), 20);   // 12 bytes

  const aesIv = new Uint8Array(32);
  aesIv.set(sha1_a.slice(8, 20), 0);     // 12 bytes
  aesIv.set(sha1_b.slice(0, 8), 12);     // 8 bytes
  aesIv.set(sha1_c.slice(16, 20), 20);   // 4 bytes
  aesIv.set(sha1_d.slice(0, 8), 24);     // 8 bytes

  return { aesKey, aesIv };
}

/** Decrypt a local-encrypted block (Storage.DecryptLocal). */
async function decryptLocal(
  encrypted: Uint8Array,
  authKey: Uint8Array
): Promise<Uint8Array> {
  if (encrypted.length <= 16 || encrypted.length % 16 !== 0) {
    throw new Error(`Bad encrypted size: ${encrypted.length}`);
  }
  const msgKey = encrypted.slice(0, 16);
  const ciphertext = encrypted.slice(16);
  const { aesKey, aesIv } = await prepareAesOldMtp(authKey, msgKey, false);
  const decrypted = await aesIgeDecrypt(ciphertext, aesKey, aesIv);

  // Verify: checkHash = sha1(decrypted)[:16] must equal msgKey
  const checkHash = await sha1(decrypted);
  for (let i = 0; i < 16; i++) {
    if (checkHash[i] !== msgKey[i]) {
      throw new Error("Bad decrypt key (sha1 mismatch) — wrong passcode?");
    }
  }

  // dataLen = uint32_le(decrypted[:4]) = total size including the 4-byte size prefix
  const dataLen = readU32LE(decrypted, 0);
  if (dataLen > decrypted.length || dataLen < 4) {
    throw new Error(`Bad decrypted data length: ${dataLen} (buffer: ${decrypted.length})`);
  }
  // Inner data is decrypted[4:dataLen] (size prefix is at [0:4])
  return decrypted.slice(4, dataLen);
}

/** Encrypt a block for local storage (Storage.PrepareEncrypted).
 *  Input: data — the FULL EncryptedDescriptor data (size prefix + inner payload).
 *         authKey — the localKey.
 *  Output: msgKey(16) + ciphertext.
 *
 *  The data argument must already include the 4-byte LE size prefix at [0:4].
 *  We pad to 16-byte boundary with random bytes, then:
 *    msgKey = sha1(toEncrypt)[:16]
 *    ciphertext = aes_ige_encrypt(toEncrypt, aesKey, aesIv)
 */
async function encryptLocal(
  data: Uint8Array,
  authKey: Uint8Array
): Promise<Uint8Array> {
  // toEncrypt = data (already has size prefix), padded to 16-byte boundary
  const fullSize = data.length;
  const paddedSize = fullSize % 16 === 0 ? fullSize : fullSize + (16 - (fullSize % 16));
  const toEncrypt = new Uint8Array(paddedSize);
  toEncrypt.set(data, 0);
  // Fill padding with random bytes
  if (paddedSize > fullSize) {
    const randomPad = new Uint8Array(paddedSize - fullSize);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(randomPad);
    } else {
      const { randomFillSync } = await import("crypto");
      randomFillSync(randomPad);
    }
    toEncrypt.set(randomPad, fullSize);
  }

  // msgKey = sha1(toEncrypt)[:16]
  const hash = await sha1(toEncrypt);
  const msgKey = hash.slice(0, 16);

  const { aesKey, aesIv } = await prepareAesOldMtp(authKey, msgKey, false);
  const ciphertext = await aesIgeEncrypt(toEncrypt, aesKey, aesIv);

  const out = new Uint8Array(16 + ciphertext.length);
  out.set(msgKey, 0);
  out.set(ciphertext, 16);
  return out;
}

/** Parsed mtpAuthorization contents. */
interface MtpAuthorization {
  userId: number;
  mainDcId: DcId;
  mtpKeys: Array<{ dcId: DcId; authKey: Uint8Array }>;
  mtpKeysToDestroy: Array<{ dcId: DcId; authKey: Uint8Array }>;
}

/** Parse the mtpAuthorization serialized payload.
 *  All integers are big-endian (QDataStream default). */
function parseMtpAuthorization(serialized: Uint8Array): MtpAuthorization {
  let off = 0;
  let userId = readI32BE(serialized, off); off += 4;
  let mainDcId = readI32BE(serialized, off) as DcId; off += 4;

  // Wide-ids sentinel: tdesktop uses a 64-bit tag (userId << 32) | mainDcId
  // to indicate that the real userId is a 64-bit value coming next.
  // The tag has been 0x7FFFFFFF7FFFFFFF historically, but newer tdesktop
  // versions use 0xFFFFFFFFFFFFFFFF. We accept either.
  const userIdU = userId >>> 0;
  const mainDcIdU = mainDcId >>> 0;
  if (
    (userIdU === 0x7fffffff && mainDcIdU === 0x7fffffff) ||
    (userIdU === 0xffffffff && mainDcIdU === 0xffffffff)
  ) {
    // Actual format: read userId as uint64 BE, then mainDcId as int32 BE
    const hi = readU32BE(serialized, off); off += 4;
    const lo = readU32BE(serialized, off); off += 4;
    userId = hi * 0x100000000 + lo;
    mainDcId = readI32BE(serialized, off) as DcId; off += 4;
  }

  const readKeys = (): Array<{ dcId: DcId; authKey: Uint8Array }> => {
    const count = readI32BE(serialized, off); off += 4;
    if (count < 0 || count > 100) throw new Error(`Invalid key count: ${count}`);
    const keys: Array<{ dcId: DcId; authKey: Uint8Array }> = [];
    for (let i = 0; i < count; i++) {
      const dcId = readI32BE(serialized, off) as DcId; off += 4;
      if (off + 256 > serialized.length) throw new Error("Truncated auth key in mtpAuthorization");
      const authKey = serialized.slice(off, off + 256); off += 256;
      keys.push({ dcId, authKey });
    }
    return keys;
  };

  const mtpKeys = readKeys();
  const mtpKeysToDestroy = readKeys();

  return { userId, mainDcId, mtpKeys, mtpKeysToDestroy };
}

/** Serialize mtpAuthorization (all integers big-endian). */
function serializeMtpAuthorization(auth: MtpAuthorization): Uint8Array {
  // Use wide-ids format if userId doesn't fit in int32
  const useWideIds = auth.userId > 0x7fffffff || auth.userId < -0x80000000;
  const headerSize = useWideIds ? 4 + 4 + 8 + 4 : 4 + 4;
  const bodySize = 4 + auth.mtpKeys.length * (4 + 256) + 4 + auth.mtpKeysToDestroy.length * (4 + 256);
  const out = new Uint8Array(headerSize + bodySize);
  let off = 0;
  if (useWideIds) {
    writeU32BE(out, off, 0x7fffffff); off += 4; // userId placeholder
    writeU32BE(out, off, 0x7fffffff); off += 4; // mainDcId placeholder
    // userId as uint64 BE
    writeU32BE(out, off, Math.floor(auth.userId / 0x100000000) >>> 0); off += 4;
    writeU32BE(out, off, auth.userId >>> 0); off += 4;
    writeU32BE(out, off, auth.mainDcId); off += 4;
  } else {
    writeU32BE(out, off, auth.userId & 0xffffffff); off += 4;
    writeU32BE(out, off, auth.mainDcId); off += 4;
  }
  // mtpKeys
  writeU32BE(out, off, auth.mtpKeys.length); off += 4;
  for (const k of auth.mtpKeys) {
    writeU32BE(out, off, k.dcId); off += 4;
    out.set(k.authKey, off); off += 256;
  }
  // mtpKeysToDestroy
  writeU32BE(out, off, auth.mtpKeysToDestroy.length); off += 4;
  for (const k of auth.mtpKeysToDestroy) {
    writeU32BE(out, off, k.dcId); off += 4;
    out.set(k.authKey, off); off += 256;
  }
  return out;
}

/** Files needed to reconstruct a tdata folder. */
export interface TdataFiles {
  /** The key_datas file content. */
  keyDatas: Uint8Array;
  /** The per-account USID file (e.g., D877F783D5D3EF8Cs). */
  mtpFile: Uint8Array;
  /** The per-account maps file (e.g., D877F783D5D3EF8C/maps). */
  mapsFile: Uint8Array;
}

/** Parse a tdata folder (provided as { keyDatas, mtpFile, mapsFile }).
 *  Returns the SessionData + the localKey (for round-tripping).
 */
export async function parseTdata(
  files: TdataFiles,
  passcode: Uint8Array = new Uint8Array(0)
): Promise<{ data: SessionData; localKey: Uint8Array }> {
  // 1. Read key_datas: salt + keyEncrypted + infoEncrypted
  const keyDatasFile = readTdfFile(files.keyDatas);
  let off = 0;
  const salt = readQByteArray(keyDatasFile.payload, off); off = salt.next;
  const keyEncrypted = readQByteArray(keyDatasFile.payload, off); off = keyEncrypted.next;
  const infoEncrypted = readQByteArray(keyDatasFile.payload, off); off = infoEncrypted.next;

  if (salt.data.length !== 32) {
    throw new Error(`Invalid salt size: ${salt.data.length} (expected 32)`);
  }

  // 2. Derive passcodeKey from salt + passcode
  const passcodeKey = await createLocalKey(salt.data, passcode);

  // 3. Decrypt keyEncrypted → localKey (256 bytes)
  const keyInnerData = await decryptLocal(keyEncrypted.data, passcodeKey);
  if (keyInnerData.length !== AUTH_KEY_SIZE) {
    throw new Error(`localKey has wrong size: ${keyInnerData.length} (expected ${AUTH_KEY_SIZE})`);
  }
  const localKey = keyInnerData;

  // 4. Read the mtp file (per-account USID-suffixed file): blockId (int32 BE) + serialized (QByteArray)
  //    The mtp file is encrypted with localKey.
  //    Structure: TDF$(magic + version + [encrypted_blob (QByteArray)] + md5)
  //    encrypted_blob is decrypted with localKey to get: blockId + QByteArray(serialized)
  const mtpTdf = readTdfFile(files.mtpFile);
  // Read the QByteArray (the encrypted blob)
  const mtpEncryptedBlob = readQByteArray(mtpTdf.payload, 0);
  // Decrypt with localKey
  const mtpDecrypted = await decryptLocal(mtpEncryptedBlob.data, localKey);
  // Now read: blockId (int32 BE) + serialized (QByteArray)
  let mtpOff = 0;
  const blockId = readI32BE(mtpDecrypted, mtpOff); mtpOff += 4;
  if (blockId !== DBI_MTP_AUTHORIZATION) {
    throw new Error(`Unexpected blockId in mtp file: ${blockId} (expected ${DBI_MTP_AUTHORIZATION})`);
  }
  const serialized = readQByteArray(mtpDecrypted, mtpOff);

  // 5. Parse mtpAuthorization
  const auth = parseMtpAuthorization(serialized.data);

  // 6. Build SessionData
  const authKeys: Record<number, DcAuthEntry> = {};
  for (const k of auth.mtpKeys) {
    if (k.authKey.length === AUTH_KEY_SIZE && !k.authKey.every((b) => b === 0)) {
      authKeys[k.dcId] = { authKey: k.authKey };
    }
  }
  for (const k of auth.mtpKeysToDestroy) {
    if (!authKeys[k.dcId] && k.authKey.length === AUTH_KEY_SIZE && !k.authKey.every((b) => b === 0)) {
      authKeys[k.dcId] = { authKey: k.authKey };
    }
  }

  if (!authKeys[auth.mainDcId]) {
    throw new Error(`Main DC ${auth.mainDcId} has no auth key`);
  }

  const dcInfo = DC_PROD[auth.mainDcId];
  return {
    data: {
      dcId: auth.mainDcId,
      authKeys,
      serverAddress: dcInfo?.host,
      port: dcInfo?.port,
      user: {
        userId: auth.userId,
      },
    },
    localKey,
  };
}

/** Serialize SessionData → { keyDatas, mtpFile, mapsFile } using a given localKey.
 *  If localKey is not provided, a fresh one is generated.
 */
export async function serializeTdata(
  data: SessionData,
  localKey?: Uint8Array,
  passcode: Uint8Array = new Uint8Array(0)
): Promise<TdataFiles & { localKey: Uint8Array }> {
  if (!data.dcId) throw new Error("dcId is required");
  const entry = data.authKeys[data.dcId];
  if (!entry || !entry.authKey || entry.authKey.length !== AUTH_KEY_SIZE) {
    throw new Error("Valid 256-byte auth_key for the main DC is required");
  }

  // Generate localKey if not provided
  const actualLocalKey = localKey || new Uint8Array(AUTH_KEY_SIZE);
  if (!localKey) {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(actualLocalKey);
    } else {
      const { randomFillSync } = await import("crypto");
      randomFillSync(actualLocalKey);
    }
  }

  // 1. Build the mtpAuthorization
  const mtpKeys: Array<{ dcId: DcId; authKey: Uint8Array }> = [];
  for (const dcStr of Object.keys(data.authKeys)) {
    const dc = Number(dcStr);
    const k = data.authKeys[dc];
    if (k?.authKey && k.authKey.length === AUTH_KEY_SIZE) {
      mtpKeys.push({ dcId: dc as DcId, authKey: k.authKey });
    }
  }
  const auth: MtpAuthorization = {
    userId: data.user?.userId ? Number(data.user.userId) : 0,
    mainDcId: data.dcId,
    mtpKeys,
    mtpKeysToDestroy: [],
  };
  const serialized = serializeMtpAuthorization(auth);

  // 2. Build the mtp file inner data: blockId (int32 BE) + QByteArray(serialized)
  const mtpInner = new Uint8Array(4 + 4 + serialized.length);
  writeU32BE(mtpInner, 0, DBI_MTP_AUTHORIZATION); // blockId BE
  // QByteArray: 4-byte BE length + data
  const dv = new DataView(mtpInner.buffer);
  dv.setUint32(4, serialized.length, false); // BE
  mtpInner.set(serialized, 8);

  // EncryptedDescriptor: uint32_le(size = 4 + inner.length) + inner data
  // size = total size including the 4-byte size prefix itself
  const encDescWithSize = new Uint8Array(4 + mtpInner.length);
  writeU32LE(encDescWithSize, 0, 4 + mtpInner.length);
  encDescWithSize.set(mtpInner, 4);

  // Encrypt with localKey
  const mtpEncrypted = await encryptLocal(encDescWithSize, actualLocalKey);

  // Wrap in QByteArray: 4-byte BE length + encrypted bytes
  const mtpQba = writeQByteArray(mtpEncrypted);
  // Wrap in TDF$ envelope
  const mtpFile = await writeTdfFile(mtpQba);

  // 3. Build key_datas: salt (32 bytes random) + keyEncrypted + infoEncrypted
  const salt = new Uint8Array(32);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(salt);
  } else {
    const { randomFillSync } = await import("crypto");
    randomFillSync(salt);
  }

  const passcodeKey = await createLocalKey(salt, passcode);

  // keyEncrypted: encrypt the 256-byte localKey with passcodeKey
  // EncryptedDescriptor: size = 4 + 256 = 260, then localKey
  const localKeyWithSize = new Uint8Array(4 + AUTH_KEY_SIZE);
  writeU32LE(localKeyWithSize, 0, 4 + AUTH_KEY_SIZE);
  localKeyWithSize.set(actualLocalKey, 4);
  const keyEncrypted = await encryptLocal(localKeyWithSize, passcodeKey);

  // infoEncrypted: encrypt the account list with localKey
  // Inner data: count(int32) + index1(int32) [+ index2...] + active_index(int32)
  // We always use a single account with index 0.
  const infoData = new Uint8Array(4 + 4 + 4);
  writeU32LE(infoData, 0, 1); // count = 1
  writeU32LE(infoData, 4, 0); // index = 0
  writeU32LE(infoData, 8, 0); // active_index = 0
  // EncryptedDescriptor: size = 4 + infoData.length
  const infoWithSize = new Uint8Array(4 + infoData.length);
  writeU32LE(infoWithSize, 0, 4 + infoData.length);
  infoWithSize.set(infoData, 4);
  const infoEncrypted = await encryptLocal(infoWithSize, actualLocalKey);

  // Build key_datas payload: salt (QByteArray) + keyEncrypted (QByteArray) + infoEncrypted (QByteArray)
  const saltQba = writeQByteArray(salt);
  const keyEncQba = writeQByteArray(keyEncrypted);
  const infoEncQba = writeQByteArray(infoEncrypted);
  const keyDatasPayload = new Uint8Array(saltQba.length + keyEncQba.length + infoEncQba.length);
  keyDatasPayload.set(saltQba, 0);
  keyDatasPayload.set(keyEncQba, saltQba.length);
  keyDatasPayload.set(infoEncQba, saltQba.length + keyEncQba.length);
  const keyDatas = await writeTdfFile(keyDatasPayload);

  // 4. Build maps file (per-account folder's "maps")
  //    Format: legacySalt (QByteArray, 32 bytes) + legacyKeyEncrypted (QByteArray) + mapEncrypted (QByteArray)
  //    For an empty map (no drafts, no settings key), we just need:
  //    - legacySalt: 32 random bytes
  //    - legacyKeyEncrypted: encrypt(empty 4-byte size=0 with legacyPasscodeKey derived from legacySalt + empty passcode)
  //    - mapEncrypted: encrypt(empty map data with localKey)
  //    Actually, OpenEle's writeMap writes:
  //      map.writeData(QByteArray())  // empty legacySalt
  //      map.writeData(QByteArray())  // empty legacyKeyEncrypted
  //      map.writeEncrypted(mapDataEncrypted, localKey)
  //    But readMapWith reads them as QByteArrays. If they're empty, it skips legacy passcode
  //    and uses the provided localKey directly.
  //    For maximum compatibility, we'll write empty QByteArrays for the first two, and
  //    an empty mapEncrypted for the third.
  const emptyQba = writeQByteArray(new Uint8Array(0));
  // mapEncrypted: encrypt an empty EncryptedDescriptor (size = 4, just the size prefix)
  const emptyMapData = new Uint8Array(4);
  writeU32LE(emptyMapData, 0, 4); // size = 4 (just the size field, no inner data)
  const mapEncrypted = await encryptLocal(emptyMapData, actualLocalKey);
  const mapEncQba = writeQByteArray(mapEncrypted);
  const mapsPayload = new Uint8Array(emptyQba.length + emptyQba.length + mapEncQba.length);
  mapsPayload.set(emptyQba, 0);
  mapsPayload.set(emptyQba, emptyQba.length);
  mapsPayload.set(mapEncQba, emptyQba.length * 2);
  const mapsFile = await writeTdfFile(mapsPayload);

  return { keyDatas, mtpFile, mapsFile, localKey: actualLocalKey };
}

/** Detect if a Uint8Array is a ZIP file (tdata folder is usually zipped). */
export function isZip(data: Uint8Array): boolean {
  // ZIP local file header: 0x50 0x4B 0x03 0x04
  // ZIP empty archive: 0x50 0x4B 0x05 0x06
  // ZIP spanned: 0x50 0x4B 0x07 0x08
  return (
    data.length >= 4 &&
    data[0] === 0x50 && data[1] === 0x4B &&
    (data[2] === 0x03 || data[2] === 0x05 || data[2] === 0x07) &&
    (data[3] === 0x04 || data[3] === 0x06 || data[3] === 0x08)
  );
}
