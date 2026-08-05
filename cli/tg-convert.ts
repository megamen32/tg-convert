#!/usr/bin/env bun
/**
 * tg-convert — Telegram session converter CLI.
 *
 * Convert between all Telegram session formats:
 *   - Telethon StringSession (string)
 *   - Pyrogram StringSession (string, v1 + v2)
 *   - Telethon .session (SQLite)
 *   - Pyrogram .session (SQLite)
 *   - web.telegram.org localStorage JSON
 *
 * Usage:
 *   tg-convert <input> [--to <format>] [--out <path>] [--from <format>]
 *   tg-convert <input> [--detect]
 *   tg-convert --string "<session-string>" --to <format>
 *   tg-convert --interactive
 *   tg-convert --list-formats
 *
 * Examples:
 *   tg-convert ./web.telegram.org.json --to telethon-string
 *   tg-convert ./pyrogram.session --to telethon-session --out ./telethon.session
 *   tg-convert --string "1ApWapzMBu4MX6M9UIb5..." --to pyrogram-string
 *   tg-convert ./telethon.session --detect
 */
import { Command } from "commander";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { basename, dirname, extname, join, resolve } from "path";
import * as prompts from "@inquirer/prompts";
import {
  convert,
  describeSession,
  detectBinaryFormat,
  detectStringFormat,
  FORMATS,
  parseAnyInput,
  type SessionFormat,
} from "../src/lib/tg-session";

const program = new Command();

program
  .name("tg-convert")
  .description("Convert between Telegram session formats (Telethon, Pyrogram, GramJS, web.telegram.org, tdata)")
  .version("1.0.0")
  .argument("[input]", "Path to the input session file")
  .option("-s, --string <string>", "Read session from a string argument instead of a file")
  .option("-t, --to <format>", "Target format (telethon-string, pyrogram-string, gramjs-string, telethon-session, pyrogram-session, web-telegram-org, tdata)")
  .option("-f, --from <format>", "Source format (auto-detected if omitted)")
  .option("-o, --out <path>", "Output file path (defaults to ./<basename>.<ext>)")
  .option("-d, --detect", "Only detect the input format, do not convert")
  .option("-i, --interactive", "Run in interactive mode (prompts for everything)")
  .option("-l, --list-formats", "List all supported formats and exit")
  .option("--print", "Print the converted output to stdout instead of writing a file")
  .option("--stdin", "Read input from stdin (use - as input path or --stdin)")
  .action(async (inputArg: string | undefined, opts: any) => {
    try {
      if (opts.listFormats) {
        console.log("Supported formats:");
        for (const f of FORMATS) {
          console.log(`  ${f.id.padEnd(20)} ${f.label} (${f.extensions.join(", ")})`);
          console.log(`  ${"".padEnd(20)} ${f.description}`);
        }
        return;
      }

      // Interactive mode
      if (opts.interactive) {
        await runInteractive();
        return;
      }

      let input: string | Uint8Array;
      let inputLabel: string;

      if (opts.string) {
        input = opts.string;
        inputLabel = "<string>";
      } else if (opts.stdin || inputArg === "-") {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) chunks.push(chunk);
        const buf = Buffer.concat(chunks);
        // Try as text first
        const text = buf.toString("utf-8");
        if (detectStringFormat(text)) {
          input = text;
        } else {
          input = new Uint8Array(buf);
        }
        inputLabel = "<stdin>";
      } else if (inputArg) {
        if (!existsSync(inputArg)) {
          console.error(`Error: Input file not found: ${inputArg}`);
          process.exit(1);
        }
        const buf = readFileSync(inputArg);
        // Try as text first
        const text = buf.toString("utf-8");
        if (detectStringFormat(text)) {
          input = text;
        } else {
          input = new Uint8Array(buf);
        }
        inputLabel = inputArg;
      } else {
        program.help();
        return;
      }

      // Detect format
      let detected: SessionFormat | null = null;
      if (typeof input === "string") {
        detected = detectStringFormat(input);
      } else {
        detected = await detectBinaryFormat(input);
      }

      if (!detected) {
        console.error("Error: Could not detect input format.");
        console.error("Supported: Telethon StringSession, Pyrogram StringSession, web.telegram.org JSON, .session SQLite files");
        process.exit(1);
      }

      if (opts.from && opts.from !== detected) {
        console.error(`Error: --from specified as '${opts.from}' but detected '${detected}'`);
        process.exit(1);
      }

      console.log(`Input: ${inputLabel}`);
      console.log(`Detected format: ${detected}`);

      // Parse and show details
      const parsed = await parseAnyInput(input);
      console.log();
      console.log("=== Session info ===");
      console.log(describeSession(parsed.data));
      console.log();

      if (opts.detect) {
        return;
      }

      if (!opts.to) {
        console.error("Error: --to <format> is required (or use --detect / --interactive)");
        console.error("Available formats: " + FORMATS.map((f) => f.id).join(", "));
        process.exit(1);
      }

      const validTargets = FORMATS.map((f) => f.id);
      if (!validTargets.includes(opts.to)) {
        console.error(`Error: Invalid --to format: ${opts.to}`);
        console.error("Available: " + validTargets.join(", "));
        process.exit(1);
      }

      console.log(`Converting ${detected} → ${opts.to}...`);
      const result = await convert(input, opts.to as SessionFormat, detected as SessionFormat);

      // Output handling
      if (opts.print) {
        if (typeof result.content === "string") {
          console.log(result.content);
        } else {
          process.stdout.write(Buffer.from(result.content));
        }
        return;
      }

      let outPath: string;
      if (opts.out) {
        outPath = resolve(opts.out);
      } else {
        // Default: ./<basename>.<ext>
        const baseName = typeof inputLabel === "string" && inputArg
          ? basename(inputArg, extname(inputArg))
          : "session";
        outPath = resolve(`./${baseName}.${result.extension.replace(/^\./, "")}`);
      }

      // Ensure parent dir exists
      const parent = dirname(outPath);
      if (!existsSync(parent)) mkdirSync(parent, { recursive: true });

      if (typeof result.content === "string") {
        writeFileSync(outPath, result.content, "utf-8");
      } else {
        writeFileSync(outPath, result.content);
      }

      const size = typeof result.content === "string"
        ? result.content.length
        : result.content.length;
      console.log(`✓ Wrote ${outPath} (${size} bytes)`);
    } catch (e: any) {
      console.error("Error:", e.message || e);
      if (process.env.DEBUG) console.error(e.stack);
      process.exit(1);
    }
  });

async function runInteractive() {
  console.log("=== Telegram Session Converter (interactive) ===\n");

  // 1. Choose input method
  const method = await prompts.select({
    message: "How do you want to provide the input?",
    choices: [
      { value: "file", name: "📁 From a file" },
      { value: "string", name: "📋 Paste a session string" },
      { value: "stdin", name: "📥 From stdin (pipe)" },
    ],
  });

  let input: string | Uint8Array;
  let inputLabel: string;

  if (method === "file") {
    const filePath = await prompts.input({
      message: "Path to the input file:",
      validate: (v) => (existsSync(v) ? true : "File not found"),
    });
    const buf = readFileSync(filePath);
    const text = buf.toString("utf-8");
    if (detectStringFormat(text)) {
      input = text;
    } else {
      input = new Uint8Array(buf);
    }
    inputLabel = filePath;
  } else if (method === "string") {
    const s = await prompts.input({
      message: "Paste the session string:",
    });
    input = s;
    inputLabel = "<string>";
  } else {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const buf = Buffer.concat(chunks);
    const text = buf.toString("utf-8");
    if (detectStringFormat(text)) {
      input = text;
    } else {
      input = new Uint8Array(buf);
    }
    inputLabel = "<stdin>";
  }

  // 2. Detect format
  let detected: SessionFormat | null = null;
  if (typeof input === "string") {
    detected = detectStringFormat(input);
  } else {
    detected = await detectBinaryFormat(input);
  }

  if (!detected) {
    console.error("Could not detect format.");
    process.exit(1);
  }
  console.log(`\nDetected format: ${detected}\n`);

  // 3. Parse and show details
  const parsed = await parseAnyInput(input);
  console.log("=== Session info ===");
  console.log(describeSession(parsed.data));
  console.log();

  // 4. Choose target format
  const target = await prompts.select({
    message: "Convert to which format?",
    choices: FORMATS.filter((f) => f.id !== detected).map((f) => ({
      value: f.id,
      name: `${f.label} — ${f.description}`,
    })),
  });

  // 5. Convert
  console.log(`\nConverting ${detected} → ${target}...`);
  const result = await convert(input, target as SessionFormat, detected as SessionFormat);

  // 6. Choose output method
  const outMethod = await prompts.select({
    message: "How do you want to save the result?",
    choices: [
      { value: "file", name: "💾 Save to file" },
      { value: "print", name: "📤 Print to stdout" },
    ],
  });

  if (outMethod === "print") {
    if (typeof result.content === "string") {
      console.log("\n--- Result ---");
      console.log(result.content);
    } else {
      process.stdout.write(Buffer.from(result.content));
    }
  } else {
    const defaultName = `converted-${Date.now()}${result.extension}`;
    const outPath = await prompts.input({
      message: "Output file path:",
      default: defaultName,
    });
    const parent = dirname(resolve(outPath));
    if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
    if (typeof result.content === "string") {
      writeFileSync(outPath, result.content, "utf-8");
    } else {
      writeFileSync(outPath, result.content);
    }
    const size = typeof result.content === "string"
      ? result.content.length
      : result.content.length;
    console.log(`✓ Wrote ${outPath} (${size} bytes)`);
  }
}

program.parseAsync(process.argv);
