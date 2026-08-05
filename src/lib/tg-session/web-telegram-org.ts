/**
 * web.telegram.org localStorage JSON.
 *
 * The web.telegram.org/a/ (web K, formerly web Z) client stores its session
 * in localStorage. The "storage-control" browser extension exports this as a
 * JSON file with the following structure:
 *
 *   {
 *     "version": 1,
 *     "exportedAt": "...",
 *     "source": { "url": "https://web.telegram.org/a/#...", "host": "web.telegram.org" },
 *     "selectedTypes": ["cookies", "localStorage", "sessionStorage"],
 *     "cookies": [],
 *     "localStorage": [
 *       { "key": "account1", "value": "<JSON string>" },
 *       { "key": "dc", "value": "2" },
 *       { "key": "dc1_auth_key", "value": "\"<hex>\"" },
 *       ...
 *     ],
 *     "sessionStorage": []
 *   }
 *
 * The inner `account1` value is itself a JSON string with:
 *   {
 *     "dcId": 2,
 *     "dc1_auth_key": "<hex>",
 *     "dc2_auth_key": "<hex>",
 *     ...
 *     "userId": "540308572",
 *     "firstName": "...",
 *     "lastName": "...",
 *     "phone": "...",
 *     "isPremium": false,
 *     "avatarUri": "data:image/png;base64,..."
 *   }
 *
 * Top-level legacy keys (older web.telegram.org versions):
 *   - "dc": "<number>"
 *   - "user_auth": "{\"dcID\":N,\"id\":\"USERID\"}"
 *   - "dc{N}_auth_key": "\"<hex>\""  (note the extra quotes — strings stored as JSON-encoded strings)
 *   - "auth_key_fingerprint": "\"<8 hex chars>\""
 *
 * Note on fingerprint: per tweb source (src/lib/accounts/accountController.ts:56),
 *   auth_key_fingerprint = authKey.slice(0, 8)
 * i.e. the first 8 hex chars of the dc{dcId}_auth_key string (NOT a hash).
 */
import {
  AUTH_KEY_SIZE,
  type DcId,
  type SessionData,
  type DcAuthEntry,
} from "./types";
import { bytesToHex, hexToBytes } from "./types";

/** Shape of a single localStorage entry in the export. */
interface StorageEntry {
  key: string;
  value: string;
}

/** Shape of the storage-control export file. */
interface StorageControlExport {
  version?: number;
  exportedAt?: string;
  source?: { url?: string; host?: string };
  selectedTypes?: string[];
  cookies?: StorageEntry[];
  localStorage?: StorageEntry[];
  sessionStorage?: StorageEntry[];
}

/** Parse a JSON string that may be double-encoded (e.g. "\"<hex>\"" → "<hex>"). */
function unwrapJsonString(v: string | undefined): string | undefined {
  if (v == null) return undefined;
  try {
    const parsed = JSON.parse(v);
    if (typeof parsed === "string") return parsed;
    return v;
  } catch {
    return v;
  }
}

/** Extract the localStorage array from the parsed JSON. Accepts multiple shapes:
 *  - The storage-control export format (with .localStorage array)
 *  - A bare array of {key, value} entries
 *  - A bare object like { "dc": "2", "account1": "...", ... } (raw localStorage dump)
 */
function extractLocalStorage(json: any): StorageEntry[] {
  if (Array.isArray(json)) {
    return json as StorageEntry[];
  }
  if (Array.isArray(json?.localStorage)) {
    return json.localStorage as StorageEntry[];
  }
  if (json && typeof json === "object") {
    // Raw object: { key: value, ... }
    return Object.entries(json).map(([key, value]) => ({
      key,
      value: typeof value === "string" ? value : JSON.stringify(value),
    }));
  }
  return [];
}

/** Parse web.telegram.org JSON (any of the three shapes above) → SessionData. */
export function parseWebTelegramOrg(jsonText: string): SessionData {
  let parsed: any;
  try {
    parsed = JSON.parse(jsonText);
  } catch (e: any) {
    throw new Error(`Invalid JSON: ${e.message}`);
  }

  const entries = extractLocalStorage(parsed);
  if (entries.length === 0) {
    throw new Error("No localStorage entries found in JSON");
  }

  const map = new Map<string, string>();
  for (const e of entries) {
    if (e.key && e.value != null) {
      map.set(e.key, e.value);
    }
  }

  // Helper: get the raw value (string, may be JSON-encoded)
  const raw = (k: string): string | undefined => map.get(k);
  // Helper: get the unwrapped value (if it's a JSON-encoded string, unwrap once)
  const unwrapped = (k: string): string | undefined => unwrapJsonString(map.get(k));

  // Step 1: find the account{N} entry (preferred source of truth)
  // web.telegram.org supports up to 4 accounts; pick the first one with auth keys.
  let accountData: any = null;
  let accountNumber = 1;
  for (let i = 1; i <= 4; i++) {
    const raw = map.get(`account${i}`);
    if (!raw) continue;
    try {
      const data = JSON.parse(raw);
      if (data && typeof data === "object") {
        // Check if it has at least one dc{N}_auth_key
        const hasKey = Object.keys(data).some((k) =>
          /^dc[1-5]_auth_key$/.test(k)
        );
        if (hasKey) {
          accountData = data;
          accountNumber = i;
          break;
        }
      }
    } catch {
      // ignore parse errors
    }
  }

  // If no account entry, fall back to top-level dc{N}_auth_key entries
  const hasTopLevelKeys = [...map.keys()].some((k) =>
    /^dc[1-5]_auth_key$/.test(k)
  );

  if (!accountData && !hasTopLevelKeys) {
    throw new Error(
      "No dc{N}_auth_key found in account data or top-level localStorage"
    );
  }

  // Collect per-DC auth keys (account entry takes priority, then top-level)
  const authKeys: Record<number, DcAuthEntry> = {};
  const source: Record<string, any> = accountData || {};

  for (let dc = 1; dc <= 5; dc++) {
    // From account entry: dc1_auth_key is a hex string
    let hex: string | undefined;
    if (source[`dc${dc}_auth_key`]) {
      hex = String(source[`dc${dc}_auth_key`]);
    } else {
      // From top-level: dc1_auth_key is a JSON-encoded string "\"<hex>\""
      hex = unwrapped(`dc${dc}_auth_key`);
    }
    if (!hex) continue;
    const bytes = hexToBytes(hex);
    if (bytes.length !== AUTH_KEY_SIZE) {
      // Skip invalid
      continue;
    }
    if (bytes.every((b) => b === 0)) continue;

    // Optional server salt
    let salt: Uint8Array | undefined;
    const saltHex =
      source[`dc${dc}_server_salt`] ?? unwrapped(`dc${dc}_server_salt`);
    if (saltHex) {
      try {
        const sb = hexToBytes(saltHex);
        if (sb.length > 0 && sb.length <= 16) salt = sb;
      } catch {
        // ignore
      }
    }
    authKeys[dc] = { authKey: bytes, serverSalt: salt };
  }

  if (Object.keys(authKeys).length === 0) {
    throw new Error("No valid 256-byte auth_key found in JSON");
  }

  // Determine the main DC ID
  let dcId: DcId | undefined;
  if (accountData?.dcId) {
    dcId = Number(accountData.dcId) as DcId;
  } else if (raw("dc")) {
    dcId = Number(raw("dc")) as DcId;
  } else {
    // Pick the first DC with an auth key
    dcId = Number(Object.keys(authKeys)[0]) as DcId;
  }
  if (!dcId || dcId < 1 || dcId > 5) {
    throw new Error(`Invalid dcId: ${dcId}`);
  }

  // Extract user info
  let userId: string | number | undefined;
  if (accountData?.userId != null) {
    userId = accountData.userId;
  } else {
    const userAuthRaw = raw("user_auth");
    if (userAuthRaw) {
      try {
        const userAuth = JSON.parse(userAuthRaw);
        userId = userAuth?.id;
      } catch {
        // ignore
      }
    }
  }

  const user: SessionData["user"] = {
    userId,
    firstName: accountData?.firstName,
    lastName: accountData?.lastName,
    username: accountData?.username,
    phone: accountData?.phone,
    isPremium: accountData?.isPremium ?? false,
  };

  return {
    dcId,
    authKeys,
    user,
  };
}

/** Serialize SessionData → web.telegram.org JSON (storage-control export format). */
export function serializeWebTelegramOrg(data: SessionData): string {
  if (!data.dcId) throw new Error("dcId is required");
  const entry = data.authKeys[data.dcId];
  if (!entry || !entry.authKey || entry.authKey.length !== AUTH_KEY_SIZE) {
    throw new Error("Valid 256-byte auth_key for the main DC is required");
  }

  // Build the account1 object
  const account1: Record<string, any> = {
    dcId: data.dcId,
    userId: data.user?.userId != null ? String(data.user.userId) : "0",
    firstName: data.user?.firstName ?? "",
    lastName: data.user?.lastName ?? "",
    phone: data.user?.phone ?? "",
    isPremium: data.user?.isPremium ?? false,
  };

  // Per-DC auth keys (and optional server salts)
  for (let dc = 1; dc <= 5; dc++) {
    const k = data.authKeys[dc];
    if (k?.authKey && k.authKey.length === AUTH_KEY_SIZE) {
      account1[`dc${dc}_auth_key`] = bytesToHex(k.authKey);
      if (k.serverSalt) {
        account1[`dc${dc}_server_salt`] = bytesToHex(k.serverSalt);
      }
    }
  }

  // Compute auth_key_fingerprint = first 8 hex chars of dc{dcId}_auth_key
  const mainKeyHex = account1[`dc${data.dcId}_auth_key`];
  const fingerprint = mainKeyHex.slice(0, 8);

  // Build the legacy top-level entries (web.telegram.org still reads these for compat)
  const legacyEntries: StorageEntry[] = [
    { key: "dc", value: String(data.dcId) },
    {
      key: "user_auth",
      value: JSON.stringify({
        date: Math.floor(Date.now() / 1000),
        id: account1.userId,
        dcID: data.dcId,
      }),
    },
  ];
  for (let dc = 1; dc <= 5; dc++) {
    if (account1[`dc${dc}_auth_key`]) {
      legacyEntries.push({
        key: `dc${dc}_auth_key`,
        value: JSON.stringify(account1[`dc${dc}_auth_key`]),
      });
    }
    if (account1[`dc${dc}_server_salt`]) {
      legacyEntries.push({
        key: `dc${dc}_server_salt`,
        value: JSON.stringify(account1[`dc${dc}_server_salt`]),
      });
    }
  }
  legacyEntries.push({
    key: "auth_key_fingerprint",
    value: JSON.stringify(fingerprint),
  });

  // Combine: account1 + legacy entries + a few UI state fields
  const allEntries: StorageEntry[] = [
    { key: "account1", value: JSON.stringify(account1) },
    ...legacyEntries,
    { key: "number_of_accounts", value: "0" },
    { key: "k_build", value: "664" },
    { key: "kz_version", value: JSON.stringify("Z") },
    { key: "tt-multitab_1", value: "1" },
  ];

  const exportObj: StorageControlExport = {
    version: 1,
    exportedAt: new Date().toISOString(),
    source: {
      url: `https://web.telegram.org/a/#${data.user?.userId ?? ""}`,
      host: "web.telegram.org",
    },
    selectedTypes: ["localStorage"],
    cookies: [],
    localStorage: allEntries,
    sessionStorage: [],
  };

  return JSON.stringify(exportObj, null, 2);
}

/** Detect if a string looks like a web.telegram.org JSON export. */
export function isWebTelegramOrgJson(s: string): boolean {
  if (typeof s !== "string") return false;
  const str = s.trim();
  if (!str.startsWith("{") && !str.startsWith("[")) return false;
  try {
    const parsed = JSON.parse(str);
    const entries = extractLocalStorage(parsed);
    if (entries.length === 0) return false;
    const keys = entries.map((e) => e.key);
    // Either has account1 OR has any dc{N}_auth_key
    return (
      keys.some((k) => /^account[1-4]$/.test(k || "")) ||
      keys.some((k) => /^dc[1-5]_auth_key$/.test(k || ""))
    );
  } catch {
    return false;
  }
}
