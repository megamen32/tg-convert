/**
 * Full round-trip test: tdata → telethon-string → pyrogram-string → telethon-session →
 * pyrogram-session → web-telegram-org → tdata. Auth key must match the original.
 *
 * Run: bun /home/z/my-project/scripts/test-all-formats.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import {
  convert,
  parseAnyInput,
  describeSession,
  FORMATS,
} from "../src/lib/tg-session";

async function main() {
  const inputPath = "/home/z/my-project/upload/Архив/234103687_tdata.zip";
  const input = new Uint8Array(readFileSync(inputPath));

  console.log("=== Input format detection ===");
  const parsed = await parseAnyInput(input);
  console.log(`Detected format: ${parsed.format}`);
  console.log();
  console.log("=== Parsed session ===");
  console.log(describeSession(parsed.data));
  console.log();

  const outDir = "/home/z/my-project/download/test-all-formats";
  mkdirSync(outDir, { recursive: true });

  const steps: Array<{ format: typeof FORMATS[number]["id"]; filename: string }> = [
    { format: "telethon-string", filename: "telethon-string.txt" },
    { format: "pyrogram-string", filename: "pyrogram-string.txt" },
    { format: "telethon-session", filename: "telethon.session" },
    { format: "pyrogram-session", filename: "pyrogram.session" },
    { format: "web-telegram-org", filename: "web-telegram-org.json" },
    { format: "tdata", filename: "tdata.zip" },
  ];

  let current: string | Uint8Array = input;
  let currentFormat = parsed.format;

  for (const step of steps) {
    if (step.format === currentFormat) {
      console.log(`Skipping ${step.format} (same as current)`);
      continue;
    }
    console.log(`=== Converting ${currentFormat} → ${step.format} ===`);
    const result = await convert(current, step.format, currentFormat);
    const outPath = `${outDir}/${step.filename}`;
    if (typeof result.content === "string") {
      writeFileSync(outPath, result.content, "utf-8");
      console.log(`Wrote ${outPath} (${result.content.length} bytes)`);
    } else {
      writeFileSync(outPath, result.content);
      console.log(`Wrote ${outPath} (${result.content.length} bytes)`);
    }
    current = result.content;
    currentFormat = step.format;
    console.log();
  }

  console.log("=== Final verification: parse the round-tripped tdata ===");
  const finalParsed = await parseAnyInput(new Uint8Array(readFileSync(`${outDir}/tdata.zip`)));
  console.log(`Detected format: ${finalParsed.format}`);
  console.log(describeSession(finalParsed.data));

  const originalKey = parsed.data.authKeys[parsed.data.dcId]?.authKey;
  const finalKey = finalParsed.data.authKeys[finalParsed.data.dcId]?.authKey;
  if (originalKey && finalKey) {
    const match = originalKey.length === finalKey.length &&
      originalKey.every((b, i) => b === finalKey[i]);
    console.log();
    console.log(`Auth key match: ${match ? "YES ✓" : "NO ✗"}`);
  }
}

main().catch((e) => {
  console.error("Test failed:", e);
  process.exit(1);
});
