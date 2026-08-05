/**
 * Main entry: detect format, parse, serialize, convert.
 *
 * Supports 7 formats:
 *   - Telethon StringSession (string)
 *   - Pyrogram StringSession (string, v1+v2)
 *   - GramJS StringSession (string, non-web + web variants)
 *   - Telethon .session (SQLite)
 *   - Pyrogram .session (SQLite)
 *   - web.telegram.org localStorage JSON
 *   - TDesktop tdata folder (ZIP containing key_datas + D877F783D5D3EF8Cs + D877F783D5D3EF8C/maps)
 */
import {
  FORMATS,
  type SessionData,
  type SessionFormat,
} from "./types";
import {
  isTelethonString,
  parseTelethonString,
  serializeTelethonString,
} from "./telethon-string";
import {
  isPyrogramString,
  parsePyrogramString,
  serializePyrogramString,
} from "./pyrogram-string";
import {
  isGramjsString,
  parseGramjsString,
  serializeGramjsString,
} from "./gramjs-string";
import {
  isTelethonSession,
  parseTelethonSession,
  serializeTelethonSession,
} from "./telethon-session";
import {
  isPyrogramSession,
  parsePyrogramSession,
  serializePyrogramSession,
} from "./pyrogram-session";
import {
  isWebTelegramOrgJson,
  parseWebTelegramOrg,
  serializeWebTelegramOrg,
} from "./web-telegram-org";
import {
  isZip,
  parseTdata,
  serializeTdata,
  type TdataFiles,
} from "./tdata";

export * from "./types";

/** A parsed input — the SessionData plus the detected source format. */
export interface ParsedInput {
  data: SessionData;
  format: SessionFormat;
  /** Optional metadata carried over from the source (e.g. the tdata localKey for round-tripping). */
  meta?: {
    /** For tdata: the 256-byte localKey, needed to produce a fully round-trippable tdata on re-serialization. */
    localKey?: Uint8Array;
  };
}

/** Detect the format of a string input. Returns the format id or null. */
export function detectStringFormat(s: string): SessionFormat | null {
  // Telethon first — non-web GramJS is byte-identical, so a Telethon session
  // also matches isGramjsString. We pick Telethon as the more common producer.
  if (isTelethonString(s)) return "telethon-string";
  if (isPyrogramString(s)) return "pyrogram-string";
  if (isWebTelegramOrgJson(s)) return "web-telegram-org";
  // GramJS last — catches the web variant (with hostname length prefix) that
  // Telethon rejects because the payload size doesn't match its fixed sizes.
  if (isGramjsString(s)) return "gramjs-string";
  return null;
}

/** Detect the format of a binary input. Returns the format id or null.
 *  Requires async because SQLite parsing loads sql.js. */
export async function detectBinaryFormat(
  data: Uint8Array
): Promise<SessionFormat | null> {
  // 1. Check ZIP (tdata folder)
  if (isZip(data)) {
    // Verify the ZIP contains a tdata/key_datas file
    if (await isTdataZip(data)) return "tdata";
    // Not a tdata ZIP, but still a ZIP — unsupported
    return null;
  }

  // 2. Check SQLite header — if not SQLite, can't be a .session file
  const header = "SQLite format 3\0";
  let isSqlite = data.length >= 16;
  if (isSqlite) {
    for (let i = 0; i < 16; i++) {
      if (data[i] !== header.charCodeAt(i)) {
        isSqlite = false;
        break;
      }
    }
  }
  if (!isSqlite) return null;

  // 3. Distinguish Telethon vs Pyrogram by table structure
  if (await isPyrogramSession(data)) return "pyrogram-session";
  if (await isTelethonSession(data)) return "telethon-session";
  return null;
}

/** Check if a ZIP buffer contains a tdata folder. */
async function isTdataZip(data: Uint8Array): Promise<boolean> {
  try {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(data);
    // Look for "tdata/key_datas" or just "key_datas" at any path
    const files = Object.keys(zip.files);
    return files.some((f) => /(^|\/)key_datas$/.test(f));
  } catch {
    return false;
  }
}

/** Extract the 3 tdata files we need from a ZIP. */
async function extractTdataZip(data: Uint8Array): Promise<TdataFiles> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(data);
  const files: Record<string, Uint8Array> = {};
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    files[path] = await entry.async("uint8array");
  }
  // Find by pattern
  const findFile = (pattern: RegExp): { path: string; data: Uint8Array } | null => {
    for (const [p, d] of Object.entries(files)) {
      if (pattern.test(p)) return { path: p, data: d };
    }
    return null;
  };
  const keyDatas = findFile(/key_datas$/);
  // mtp file is at <tdata>/<16-hex-char-name>s (USID-suffixed)
  // Avoid matching key_datas — the 16-hex pattern is specific
  const mtpFile = findFile(/(^|\/)[0-9A-Fa-f]{16}s$/);
  const mapsFile = findFile(/maps$/);
  if (!keyDatas) throw new Error("tdata/key_datas not found in ZIP");
  if (!mtpFile) throw new Error("tdata mtp file (*s) not found in ZIP");
  if (!mapsFile) throw new Error("tdata maps file not found in ZIP");
  return {
    keyDatas: keyDatas.data,
    mtpFile: mtpFile.data,
    mapsFile: mapsFile.data,
  };
}

/** Pack 3 tdata files into a ZIP (mimicking the original layout). */
async function packTdataZip(files: TdataFiles): Promise<Uint8Array> {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  // Use the standard tdata folder layout: tdata/key_datas, tdata/D877F783D5D3EF8Cs, tdata/D877F783D5D3EF8C/maps
  // The D877F783D5D3EF8C name is the hex of ComputeDataNameKey("data") — same for all tdesktop installs.
  zip.file("tdata/key_datas", files.keyDatas);
  zip.file("tdata/D877F783D5D3EF8Cs", files.mtpFile);
  zip.file("tdata/D877F783D5D3EF8C/maps", files.mapsFile);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** Parse a string input, auto-detecting the format. */
export function parseStringInput(s: string): ParsedInput {
  const format = detectStringFormat(s);
  if (!format) {
    throw new Error(
      "Could not detect format. Supported: Telethon StringSession, Pyrogram StringSession, GramJS StringSession, web.telegram.org JSON."
    );
  }
  let data: SessionData;
  switch (format) {
    case "telethon-string":
      data = parseTelethonString(s);
      break;
    case "pyrogram-string":
      data = parsePyrogramString(s);
      break;
    case "gramjs-string":
      data = parseGramjsString(s);
      break;
    case "web-telegram-org":
      data = parseWebTelegramOrg(s);
      break;
    default:
      throw new Error(`Unsupported string format: ${format}`);
  }
  return { data, format };
}

/** Parse a binary input, auto-detecting the format. */
export async function parseBinaryInput(
  data: Uint8Array
): Promise<ParsedInput> {
  const format = await detectBinaryFormat(data);
  if (!format) {
    throw new Error(
      "Could not detect format. Supported: Telethon .session, Pyrogram .session, tdata ZIP."
    );
  }
  let parsed: SessionData;
  let meta: ParsedInput["meta"] = {};
  switch (format) {
    case "telethon-session":
      parsed = await parseTelethonSession(data);
      break;
    case "pyrogram-session":
      parsed = await parsePyrogramSession(data);
      break;
    case "tdata": {
      const files = await extractTdataZip(data);
      const result = await parseTdata(files);
      parsed = result.data;
      meta.localKey = result.localKey;
      break;
    }
    default:
      throw new Error(`Unsupported binary format: ${format}`);
  }
  return { data: parsed, format, meta };
}

/** Parse any input (string or binary), auto-detecting the format. */
export async function parseAnyInput(
  input: string | Uint8Array
): Promise<ParsedInput> {
  if (typeof input === "string") {
    return parseStringInput(input);
  }
  // Could be a SQLite file, ZIP (tdata), or string-format file read as bytes
  // Try string first if it looks like text
  const looksLikeText = isProbablyText(input);
  if (looksLikeText) {
    try {
      const text = bytesToText(input);
      const parsed = parseStringInput(text);
      return parsed;
    } catch {
      // fall through to binary
    }
  }
  return parseBinaryInput(input);
}

/** Serialize SessionData to the requested format. Returns string for text formats, Uint8Array for binary. */
export async function serializeToFormat(
  data: SessionData,
  format: SessionFormat,
  meta?: ParsedInput["meta"]
): Promise<{ content: string | Uint8Array; extension: string; mimeType: string }> {
  switch (format) {
    case "telethon-string":
      return {
        content: serializeTelethonString(data),
        extension: ".txt",
        mimeType: "text/plain",
      };
    case "pyrogram-string":
      return {
        content: serializePyrogramString(data),
        extension: ".txt",
        mimeType: "text/plain",
      };
    case "gramjs-string":
      return {
        content: serializeGramjsString(data),
        extension: ".txt",
        mimeType: "text/plain",
      };
    case "telethon-session":
      return {
        content: await serializeTelethonSession(data),
        extension: ".session",
        mimeType: "application/octet-stream",
      };
    case "pyrogram-session":
      return {
        content: await serializePyrogramSession(data),
        extension: ".session",
        mimeType: "application/octet-stream",
      };
    case "web-telegram-org":
      return {
        content: serializeWebTelegramOrg(data),
        extension: ".json",
        mimeType: "application/json",
      };
    case "tdata": {
      // Use the localKey from meta if available (for round-tripping); otherwise generate a new one.
      const files = await serializeTdata(data, meta?.localKey);
      const zip = await packTdataZip(files);
      return {
        content: zip,
        extension: ".zip",
        mimeType: "application/zip",
      };
    }
    default:
      throw new Error(`Unsupported format: ${format}`);
  }
}

/** Convert from any format to any other format. */
export async function convert(
  input: string | Uint8Array,
  toFormat: SessionFormat,
  fromFormat?: SessionFormat
): Promise<{
  content: string | Uint8Array;
  extension: string;
  mimeType: string;
  detectedFromFormat: SessionFormat;
  data: SessionData;
}> {
  const parsed = await parseAnyInput(input);
  if (fromFormat && parsed.format !== fromFormat) {
    throw new Error(
      `Format mismatch: expected ${fromFormat}, detected ${parsed.format}`
    );
  }
  const result = await serializeToFormat(parsed.data, toFormat, parsed.meta);
  return {
    ...result,
    detectedFromFormat: parsed.format,
    data: parsed.data,
  };
}

/** Format a SessionData as a human-readable summary (for CLI display / UI preview). */
export function describeSession(data: SessionData): string {
  const lines: string[] = [];
  lines.push(`DC: ${data.dcId}`);
  const mainKey = data.authKeys[data.dcId];
  if (mainKey?.authKey) {
    const hex = Array.from(mainKey.authKey.slice(0, 16))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    lines.push(`Auth key (first 16 bytes): ${hex}...`);
    lines.push(`Auth key length: ${mainKey.authKey.length} bytes`);
  }
  if (data.serverAddress) lines.push(`Server: ${data.serverAddress}:${data.port ?? 443}`);
  if (data.apiId) lines.push(`API ID: ${data.apiId}`);
  if (data.testMode !== undefined) lines.push(`Test mode: ${data.testMode}`);
  if (data.user?.userId) lines.push(`User ID: ${data.user.userId}`);
  if (data.user?.firstName || data.user?.lastName) {
    lines.push(`Name: ${data.user?.firstName ?? ""} ${data.user?.lastName ?? ""}`.trim());
  }
  if (data.user?.phone) lines.push(`Phone: ${data.user.phone}`);
  if (data.user?.username) lines.push(`Username: @${data.user.username}`);
  if (data.user?.isBot) lines.push(`Bot: yes`);
  if (data.user?.isPremium) lines.push(`Premium: yes`);
  const dcList = Object.keys(data.authKeys)
    .map((k) => `DC${k}`)
    .join(", ");
  if (dcList) lines.push(`Auth keys present: ${dcList}`);
  return lines.join("\n");
}

/** List of all supported formats (for UI/CLI display). */
export { FORMATS };

// --- Helpers ---

function isProbablyText(bytes: Uint8Array): boolean {
  // Check SQLite magic first (16 bytes: "SQLite format 3\0")
  if (bytes.length >= 16) {
    const sqliteMagic = "SQLite format 3\0";
    let isSqlite = true;
    for (let i = 0; i < 16; i++) {
      if (bytes[i] !== sqliteMagic.charCodeAt(i)) {
        isSqlite = false;
        break;
      }
    }
    if (isSqlite) return false; // It's a SQLite binary file
  }
  // Check ZIP magic (4 bytes: PK\x03\x04)
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B) {
    return false;
  }
  // Otherwise, assume text if no null bytes in first 1KB
  const checkLen = Math.min(bytes.length, 1024);
  for (let i = 0; i < checkLen; i++) {
    if (bytes[i] === 0) return false;
  }
  return true;
}

function bytesToText(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  return Buffer.from(bytes).toString("utf-8");
}
