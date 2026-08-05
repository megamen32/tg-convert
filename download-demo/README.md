# Telegram Session Converter — Demo Output

This folder contains example conversions covering all **6 supported formats**.

## Files (from `234103687_tdata.zip` source — DC 1, User ID 8683568057)

### From tdata ZIP → other formats
| File | Format | Size |
|------|--------|------|
| `from-tdata-to-telethon-string.txt` | Telethon StringSession | 352 B |
| `from-tdata-to-pyrogram-string.txt` | Pyrogram StringSession | 362 B |
| `from-tdata-to-telethon.session` | Telethon SQLite .session | 28 KB |
| `from-tdata-to-pyrogram.session` | Pyrogram SQLite .session | 28 KB |
| `from-tdata-to-web-telegram-org.json` | web.telegram.org localStorage | ~2 KB |

### From .session → tdata
| File | Format | Size |
|------|--------|------|
| `from-pyrogram-session-to-tdata.zip` | TDesktop tdata (from Pyrogram .session) | ~1.4 KB |
| `from-telethon-session-to-tdata.zip` | TDesktop tdata (from Telethon .session) | ~1.4 KB |

### From `web.telegram.org` JSON (DC2, Никита Розанов)
| File | Format | Size |
|------|--------|------|
| `from-web-to-telethon-string.txt` | Telethon StringSession | 352 B |
| `from-web-to-pyrogram-string.txt` | Pyrogram StringSession | 362 B |
| `from-web-to-telethon.session` | Telethon SQLite .session | 28 KB |
| `from-web-to-pyrogram.session` | Pyrogram SQLite .session | 28 KB |

## Auth key verification

All conversions preserve the 256-byte MTProto auth key. You can verify by parsing
any output back through the CLI:

```bash
bun run tg-convert ./download/demo/from-pyrogram-session-to-tdata.zip --detect
# Should print the same auth key as the original .session file
```

## How to use

### Telethon StringSession

```python
from telethon import TelegramClient, StringSession
client = TelegramClient(StringSession("<paste contents of telethon-string.txt>"), api_id, api_hash)
```

### Pyrogram StringSession

```python
from pyrogram import Client
app = Client("my_account", session_string="<paste contents of pyrogram-string.txt>")
```

### Telethon / Pyrogram .session files

Place the `.session` file in your working directory and reference it by name
(without the extension). Telethon/Pyrogram will pick it up automatically.

### TDesktop tdata ZIP

Unzip the file into your Telegram Desktop working directory:
- **Windows**: `%APPDATA%\Telegram Desktop\`
- **macOS**: `~/Library/Application Support/Telegram Desktop/`
- **Linux**: `~/.local/share/TelegramDesktop/`

Make sure Telegram Desktop is closed first, and that you **overwrite** the existing
`tdata/` folder if present.

### web.telegram.org JSON

Use a browser extension like "Storage" or "EditThisCookie" to inject the
localStorage values from the JSON file into `https://web.telegram.org/a/`.
Reload the page and you should be logged in.

## Notes

- The source tdata ZIP had auth keys for DC1 only (modern tdesktop stores only
  the main DC's auth key in mtpAuthorization). Conversions through Telethon/
  Pyrogram string formats also carry only the main DC's auth key.
- The `web.telegram.org → tdata` round-trip regenerates a new localKey (since
  web.telegram.org doesn't store one). The result is functionally equivalent
  but won't byte-match the original tdata.
- The `tdata → tdata` round-trip (via the CLI's `convert()` API) preserves
  the original localKey when the source format is tdata, so the round-trip
  produces a fully byte-compatible tdata structure (only the random padding
  bytes in encrypted blocks differ).
