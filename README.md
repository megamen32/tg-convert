# tg-convert

> Convert Telegram session files between **Telethon**, **Pyrogram**, **GramJS**, **web.telegram.org**, and **TDesktop tdata** — CLI and web UI, 100% client-side.

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1.svg)](https://bun.sh)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-black.svg)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6.svg)](https://www.typescriptlang.org)

## ⚡ One-line install (CLI)

```bash
curl -fsSL https://raw.githubusercontent.com/megamen32/tg-convert/main/install.sh | bash
```

Then use it anywhere:

```bash
tg-convert --list-formats
tg-convert ./web.telegram.org.json --to telethon-string
tg-convert ./pyrogram.session --to tdata --out ./tdata.zip
tg-convert --string "1ApWapzMBu4MX6M9UIb5…" --to pyrogram-string
```

## 🌐 Web UI (no install)

```bash
git clone https://github.com/megamen32/tg-convert.git
cd tg-convert
bun install
bun run dev
```

Open <http://localhost:3000> — drag a session file, pick the target format, download. **Nothing leaves your browser.**

## 📦 Supported formats

| Format                | Extensions           | Read | Write |
| --------------------- | -------------------- | :--: | :---: |
| Telethon StringSession| `.txt`, `.str`       |  ✅  |  ✅   |
| Pyrogram StringSession| `.txt`, `.str`       |  ✅  |  ✅   |
| GramJS StringSession  | `.txt`, `.str`       |  ✅  |  ✅   |
| Telethon `.session`   | `.session` (SQLite)  |  ✅  |  ✅   |
| Pyrogram `.session`   | `.session` (SQLite)  |  ✅  |  ✅   |
| web.telegram.org JSON | `.json`              |  ✅  |  ✅   |
| TDesktop tdata        | `.zip` (key_datas)   |  ✅  |  ✅   |

Format is auto-detected from the file contents. Use `--detect` to inspect without converting.

**Note on GramJS:** non-web variant (default, with packed IPv4/IPv6) is byte-identical to the Telethon struct and accepted by GramJS-based clients like [`@overpod/mcp-telegram`](https://github.com/mcp-telegram/mcp-telegram) and the original [GramJS](https://github.com/gram-js/gramjs). The web variant (with explicit-length hostname) is used when the source carries a hostname.

## 🔐 Privacy

No servers, no telemetry, no uploads. All parsing happens in your browser (sql.js + Web Crypto) or locally in the CLI. The web UI never makes a network request with your session data.

## 🧪 CLI examples

```bash
# Round-trip any format
tg-convert ./input.session --to telethon-string --print

# Interactive wizard
tg-convert --interactive

# Read from stdin
cat pyrogram.session | tg-convert - --to telethon-string

# Convert tdata → Pyrogram
tg-convert ./tdata.zip --to pyrogram-session --out ./pyro.session
```

## 📜 License

[MIT](LICENSE) © megamen32
