/**
 * Test the tdata parser on the uploaded tdata folder.
 * Run: bun /home/z/my-project/scripts/test-tdata.ts
 */
import { readFileSync } from "fs";
import JSZip from "jszip";
import { parseTdata, serializeTdata } from "../src/lib/tg-session/tdata";
import { parsePyrogramSession, serializePyrogramSession } from "../src/lib/tg-session/pyrogram-session";
import { parseTelethonSession } from "../src/lib/tg-session/telethon-session";
import { describeSession } from "../src/lib/tg-session";

async function main() {
  // Read the tdata zip
  const zipData = readFileSync("/home/z/my-project/upload/Архив/234103687_tdata.zip");
  const zip = await JSZip.loadAsync(zipData);
  const files: Record<string, Uint8Array> = {};
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const data = await entry.async("uint8array");
    files[path] = data;
  }
  console.log("Files in zip:");
  for (const p of Object.keys(files)) console.log("  ", p, `(${files[p].length} bytes)`);

  // Find the 3 files we need:
  // - tdata/key_datas
  // - tdata/D877F783D5D3EF8Cs (or any *s file at top level inside tdata/)
  // - tdata/D877F783D5D3EF8C/maps

  const findFile = (pattern: RegExp): { path: string; data: Uint8Array } | null => {
    for (const [p, d] of Object.entries(files)) {
      if (pattern.test(p)) return { path: p, data: d };
    }
    return null;
  };

  const keyDatas = findFile(/key_datas$/);
  // mtp file is at tdata/<hex>s (16-hex-char name + 's' suffix), NOT key_datas
  const mtpFile = findFile(/tdata\/[0-9A-F]{16}s$/);
  const mapsFile = findFile(/maps$/);

  if (!keyDatas) throw new Error("key_datas not found in zip");
  if (!mtpFile) throw new Error("mtp file (*s) not found in zip");
  if (!mapsFile) throw new Error("maps file not found in zip");

  console.log("\nFound files:");
  console.log("  key_datas:", keyDatas.path, `(${keyDatas.data.length} bytes)`);
  console.log("  mtp file: ", mtpFile.path, `(${mtpFile.data.length} bytes)`);
  console.log("  maps file:", mapsFile.path, `(${mapsFile.data.length} bytes)`);

  // Parse
  console.log("\n=== Parsing tdata ===");
  const { data: session, localKey } = await parseTdata({
    keyDatas: keyDatas.data,
    mtpFile: mtpFile.data,
    mapsFile: mapsFile.data,
  });
  console.log(describeSession(session));
  console.log(`localKey first 16: ${Buffer.from(localKey.slice(0, 16)).toString("hex")}`);

  // Compare with the .session files
  console.log("\n=== Comparing with .session files ===");
  const pyroSession = readFileSync("/home/z/my-project/upload/Архив/234103687_pyrogram.session");
  const pyroData = await parsePyrogramSession(pyroSession);
  console.log("Pyrogram .session:");
  console.log(describeSession(pyroData));

  const telethonSession = readFileSync("/home/z/my-project/upload/Архив/234103687_telethon.session");
  const telethonData = await parseTelethonSession(telethonSession);
  console.log("\nTelethon .session:");
  console.log(describeSession(telethonData));

  // Verify auth key match
  const tdataKey = session.authKeys[session.dcId]?.authKey;
  const pyroKey = pyroData.authKeys[pyroData.dcId]?.authKey;
  const telethonKey = telethonData.authKeys[telethonData.dcId]?.authKey;

  console.log("\n=== Auth key comparison ===");
  if (tdataKey && pyroKey) {
    const match = tdataKey.length === pyroKey.length && tdataKey.every((b, i) => b === pyroKey[i]);
    console.log(`tdata vs pyrogram: ${match ? "MATCH ✓" : "NO MATCH ✗"}`);
  }
  if (tdataKey && telethonKey) {
    const match = tdataKey.length === telethonKey.length && tdataKey.every((b, i) => b === telethonKey[i]);
    console.log(`tdata vs telethon: ${match ? "MATCH ✓" : "NO MATCH ✗"}`);
  }

  // Round-trip: serialize tdata back and re-parse
  console.log("\n=== Round-trip test: serialize tdata → re-parse ===");
  const serialized = await serializeTdata(session, localKey);
  console.log(`Serialized sizes: keyDatas=${serialized.keyDatas.length}, mtpFile=${serialized.mtpFile.length}, mapsFile=${serialized.mapsFile.length}`);

  const reparsed = await parseTdata(serialized);
  console.log("\nRe-parsed session:");
  console.log(describeSession(reparsed.data));

  const reparsedKey = reparsed.data.authKeys[reparsed.data.dcId]?.authKey;
  if (tdataKey && reparsedKey) {
    const match = tdataKey.length === reparsedKey.length && tdataKey.every((b, i) => b === reparsedKey[i]);
    console.log(`\nOriginal vs round-tripped: ${match ? "MATCH ✓" : "NO MATCH ✗"}`);
  }
}

main().catch((e) => {
  console.error("Test failed:", e);
  process.exit(1);
});
