#!/usr/bin/env bash
# tg-convert one-line installer
# Usage: curl -fsSL https://raw.githubusercontent.com/megamen32/tg-convert/main/install.sh | bash

set -euo pipefail

REPO="https://github.com/megamen32/tg-convert.git"
INSTALL_DIR="${TG_CONVERT_HOME:-$HOME/.tg-convert}"
BIN_DIR="${TG_CONVERT_BIN:-$HOME/.local/bin}"

# Colors (only if attached to a tty)
if [ -t 1 ]; then
  C_CYAN='\033[0;36m'
  C_GREEN='\033[0;32m'
  C_YELLOW='\033[0;33m'
  C_RESET='\033[0m'
else
  C_CYAN=''; C_GREEN=''; C_YELLOW=''; C_RESET=''
fi

info()  { printf "${C_CYAN}==>${C_RESET} %s\n" "$*"; }
ok()    { printf "${C_GREEN}✓${C_RESET} %s\n" "$*"; }
warn()  { printf "${C_YELLOW}!${C_RESET} %s\n" "$*"; }

# 1. Make sure Bun is installed
if ! command -v bun >/dev/null 2>&1; then
  info "Installing Bun…"
  curl -fsSL https://bun.sh/install | bash
  # shellcheck disable=SC1090,SC1091
  source "$HOME/.bun/bin/bun" 2>/dev/null || true
  export PATH="$HOME/.bun/bin:$PATH"
fi
command -v bun >/dev/null 2>&1 || { warn "Bun not found in PATH after install. Aborting."; exit 1; }
ok "Bun $(bun --version)"

# 2. Clone or update the repo
if [ -d "$INSTALL_DIR/.git" ]; then
  info "Updating existing install in $INSTALL_DIR…"
  git -C "$INSTALL_DIR" pull --ff-only
else
  info "Cloning $REPO into $INSTALL_DIR…"
  git clone --depth 1 "$REPO" "$INSTALL_DIR"
fi

# 3. Install deps (CLI-only path, no Next.js build needed)
cd "$INSTALL_DIR"
info "Installing dependencies (CLI only)…"
cd "$INSTALL_DIR"
BUN_INSTALL_PRODUCTION=1 bun install --production --no-save >/dev/null 2>&1 || true
# A second pass with full deps is cheap and lets `tg-convert` resolve transitive packages
bun install >/dev/null 2>&1

# 4. Symlink the bin into a PATH directory
mkdir -p "$BIN_DIR"
chmod +x "$INSTALL_DIR/cli/tg-convert.ts"
ln -sf "$INSTALL_DIR/cli/tg-convert.ts" "$BIN_DIR/tg-convert"

# 5. PATH hint
case ":$PATH:" in
  *":$BIN_DIR:"*) ok "Installed → $(command -v tg-convert)" ;;
  *)
    warn "Installed to $BIN_DIR/tg-convert, but it's not in your PATH."
    printf "    Add this to your shell rc:\n"
    printf "      export PATH=\"$BIN_DIR:\$PATH\"\n"
    ;;
esac

ok "Done. Try: tg-convert --list-formats"
