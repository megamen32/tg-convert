/**
 * Round-trip + cross-format tests for the GramJS StringSession format.
 *
 *   bun scripts/test-gramjs.ts
 *
 * Verifies:
 *  - Non-web variant: Telethon StringSession <-> GramJS StringSession (byte-identical struct)
 *  - Web variant: hostname-based struct round-trips through serialize + parse
 *  - IPv6 round-trip
 *  - Auth key is preserved across all paths
 */
import { convert } from "../src/lib/tg-session";
import {
  isGramjsString,
  parseGramjsString,
  serializeGramjsString,
} from "../src/lib/tg-session/gramjs-string";
import { parseTelethonString } from "../src/lib/tg-session/telethon-string";
import { parseWebTelegramOrg } from "../src/lib/tg-session/web-telegram-org";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) {
    console.log(`  ✓ ${msg}`);
  } else {
    console.error(`  ✗ ${msg}`);
    failed++;
  }
}

function keysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function main() {
  // ---------------------------------------------------------------------
  console.log("\n1. Detection on existing demo files");
  // ---------------------------------------------------------------------
  const telethonStr = (
    await Bun.file("./download-demo/from-web-to-telethon-string.txt").text()
  ).trim();
  assert(isGramjsString(telethonStr), "isGramjsString(telethon-string) === true (byte-identical struct)");

  // ---------------------------------------------------------------------
  console.log("\n2. Telethon <-> GramJS round-trip (non-web IPv4)");
  // ---------------------------------------------------------------------
  const tg1 = (await convert(telethonStr, "gramjs-string")).content as string;
  assert(isGramjsString(tg1), "converted output is detected as GramJS StringSession");
  assert(tg1 === telethonStr, "byte-identical (non-web GramJS == Telethon struct)");

  const back = (await convert(tg1, "telethon-string")).content as string;
  assert(back === telethonStr, "Telethon round-trip preserves original string exactly");

  const parsedTg = parseGramjsString(tg1);
  const parsedT = parseTelethonString(telethonStr);
  assert(
    keysEqual(parsedTg.authKeys[parsedTg.dcId].authKey, parsedT.authKeys[parsedT.dcId].authKey),
    "auth key matches between Telethon and GramJS parses"
  );
  assert(parsedTg.dcId === parsedT.dcId, "dcId matches");
  assert(parsedTg.serverAddress === parsedT.serverAddress, "serverAddress matches");

  // ---------------------------------------------------------------------
  console.log("\n3. Web variant: hostname-based serialize + parse");
  // ---------------------------------------------------------------------
  const webData = parseGramjsString(tg1); // start from a known-good session
  webData.serverAddress = "pluto.web.telegram.org"; // force web variant
  const webOut = serializeGramjsString(webData);
  assert(isGramjsString(webOut), "web variant output passes isGramjsString");
  assert(webOut.length > tg1.length, "web variant is longer than non-web (hostname takes more bytes than 4-byte IP)");
  const webParsed = parseGramjsString(webOut);
  assert(webParsed.serverAddress === "pluto.web.telegram.org", "hostname preserved through round-trip");
  assert(
    keysEqual(webParsed.authKeys[webParsed.dcId].authKey, webData.authKeys[webData.dcId].authKey),
    "auth key preserved in web variant round-trip"
  );

  // ---------------------------------------------------------------------
  console.log("\n4. IPv6 round-trip");
  // ---------------------------------------------------------------------
  const v6Data = parseGramjsString(tg1);
  v6Data.serverAddress = "2001:67c:4e8:f002::a";
  const v6Out = serializeGramjsString(v6Data);
  const v6Parsed = parseGramjsString(v6Out);
  assert(v6Parsed.serverAddress === "2001:67c:4e8:f002:0:0:0:a", "IPv6 serverAddress round-trips");
  assert(
    keysEqual(v6Parsed.authKeys[v6Parsed.dcId].authKey, v6Data.authKeys[v6Data.dcId].authKey),
    "auth key preserved in IPv6 round-trip"
  );

  // ---------------------------------------------------------------------
  console.log("\n5. web.telegram-org JSON -> GramJS StringSession (web variant)");
  // ---------------------------------------------------------------------
  const webFiles = [
    "./download-demo/from-tdata-to-web-telegram-org.json",
    "./download-demo/from-web-to-pyrogram-string.txt", // sanity check: this is NOT web JSON
  ];
  // find first file that actually looks like web JSON
  let webJsonPath: string | null = null;
  for (const f of webFiles) {
    try {
      const text = await Bun.file(f).text();
      parseWebTelegramOrg(text);
      webJsonPath = f;
      break;
    } catch {
      // not web JSON, try next
    }
  }
  if (webJsonPath) {
    const webJson = await Bun.file(webJsonPath).text();
    const tgFromWeb = (await convert(webJson, "gramjs-string")).content as string;
    assert(isGramjsString(tgFromWeb), "web JSON -> GramJS string passes isGramjsString");
    const parsedFromWeb = parseGramjsString(tgFromWeb);
    assert(parsedFromWeb.dcId >= 1 && parsedFromWeb.dcId <= 5, "dcId in valid range after web JSON conversion");
    assert(parsedFromWeb.authKeys[parsedFromWeb.dcId]?.authKey.length === 256, "auth key is 256 bytes after web JSON conversion");
  } else {
    console.log("  (skipped — no web.telegram-org JSON in download-demo)");
  }

  // ---------------------------------------------------------------------
  console.log("\n6. Detection order: Telethon takes priority over GramJS for byte-identical input");
  // ---------------------------------------------------------------------
  const { detectStringFormat } = await import("../src/lib/tg-session");
  const detected = detectStringFormat(telethonStr);
  assert(detected === "telethon-string", `non-web session detected as telethon-string (got: ${detected})`);

  // Web variant: only GramJS detects it
  const detectedWeb = detectStringFormat(webOut);
  assert(detectedWeb === "gramjs-string", `web variant detected as gramjs-string (got: ${detectedWeb})`);

  console.log();
  if (failed > 0) {
    console.error(`FAILED: ${failed} assertion(s)`);
    process.exit(1);
  }
  console.log("All tests passed ✓");
}

main().catch((e) => {
  console.error("Test crashed:", e);
  process.exit(1);
});
