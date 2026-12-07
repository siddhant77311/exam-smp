#!/usr/bin/env bash
# ============================================================================
#  BLUE • ALL-IN-ONE DISCORD BOT - ONE COMMAND INSTALLER / LAUNCHER
#  Made by Blue
#
#  Usage (single command):
#      bash start.sh
#
#  It will ask for your bot TOKEN once, save it to .env, install
#  dependencies and start the bot. Every later run is just `bash start.sh`.
#
#  Non-interactive options:
#      TOKEN=xxxx bash start.sh          # token from environment
#      bash start.sh --token=xxxx        # token as argument
#      bash start.sh --reconfigure       # ask for the token again
# ============================================================================
set -uo pipefail

cd "$(dirname "$0")" || exit 1

BOLD=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; GREEN=$'\033[32m'
YELLOW=$'\033[33m'; CYAN=$'\033[36m'; MAGENTA=$'\033[35m'; RESET=$'\033[0m'

say()  { printf '%s\n' "$*"; }
ok()   { printf '%s✔%s %s\n' "$GREEN" "$RESET" "$*"; }
warn() { printf '%s!%s %s\n' "$YELLOW" "$RESET" "$*"; }
err()  { printf '%s✖%s %s\n' "$RED" "$RESET" "$*"; }

banner() {
  printf '\n%s' "$CYAN"
  cat <<'ASCII'
   ██████╗ ██╗     ██╗   ██╗███████╗    █████╗ ██╗ ██████╗
   ██╔══██╗██║     ██║   ██║██╔════╝   ██╔══██╗██║██╔═══██╗
   ██████╔╝██║     ██║   ██║█████╗     ███████║██║██║   ██║
   ██╔══██╗██║     ██║   ██║██╔══╝     ██╔══██║██║██║   ██║
   ██████╔╝███████╗╚██████╔╝███████╗   ██║  ██║██║╚██████╔╝
   ╚═════╝ ╚══════╝ ╚═════╝ ╚══════╝   ╚═╝  ╚═╝╚═╝ ╚═════╝
ASCII
  printf '%s\n' "$RESET"
  printf '   %sAll-in-One Discord Bot%s • discord.js v14 • %sMade by Blue%s\n\n' "$BOLD" "$RESET" "$MAGENTA" "$RESET"
}

# ---------------------------------------------------------------- arguments
ARG_TOKEN=""
RECONFIGURE=0
INSTALL_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --token=*)      ARG_TOKEN="${arg#*=}" ;;
    --reconfigure)  RECONFIGURE=1 ;;
    --install-only) INSTALL_ONLY=1 ;;
    -h|--help)
      say "Usage: bash start.sh [--token=YOUR_TOKEN] [--reconfigure] [--install-only]"
      exit 0 ;;
  esac
done

banner

# ---------------------------------------------------------------- node check
if ! command -v node >/dev/null 2>&1; then
  warn "Node.js is not installed - trying to install it (needs root)..."
  if command -v apt-get >/dev/null 2>&1 && [ "$(id -u)" = "0" ]; then
    apt-get update -y >/dev/null 2>&1
    apt-get install -y nodejs npm >/dev/null 2>&1
  elif command -v yum >/dev/null 2>&1 && [ "$(id -u)" = "0" ]; then
    yum install -y nodejs npm >/dev/null 2>&1
  elif command -v apk >/dev/null 2>&1 && [ "$(id -u)" = "0" ]; then
    apk add --no-cache nodejs npm >/dev/null 2>&1
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  err "Node.js is required (v18 or newer)."
  say "  Ubuntu/Debian : curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs"
  say "  Any OS        : https://nodejs.org/en/download"
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "${NODE_MAJOR:-0}" -lt 18 ]; then
  err "Node.js $(node -v) is too old - please install Node 18+ (Node 20/22 recommended)."
  exit 1
fi
ok "Node.js $(node -v) detected"

# ---------------------------------------------------------------- .env setup
[ -f .env ] || { [ -f .env.example ] && cp .env.example .env; ok "Created .env from .env.example"; }
[ -f .env ] || : > .env

env_get() {
  local key="$1"
  [ -f .env ] || return 0
  grep -E "^${key}=" .env 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d '\r' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//'
}

env_set() { # env_set KEY VALUE  (keeps the rest of the file untouched)
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  if grep -qE "^${key}=" .env 2>/dev/null; then
    awk -v k="$key" -v v="$value" 'BEGIN{done=0} {
      if (!done && $0 ~ "^"k"=") { print k"="v; done=1 } else { print }
    }' .env > "$tmp"
  else
    cat .env > "$tmp" 2>/dev/null || true
    printf '%s=%s\n' "$key" "$value" >> "$tmp"
  fi
  mv "$tmp" .env
  chmod 600 .env 2>/dev/null || true
}

CURRENT_TOKEN="$(env_get TOKEN)"
[ "$RECONFIGURE" = "1" ] && CURRENT_TOKEN=""
[ -n "$ARG_TOKEN" ] && CURRENT_TOKEN="$ARG_TOKEN"
[ -n "${TOKEN:-}" ] && CURRENT_TOKEN="$TOKEN"

need_token=0
if [ -z "$CURRENT_TOKEN" ]; then
  need_token=1
else
  # a token always has 3 dot separated parts
  case "$CURRENT_TOKEN" in
    *.*.*) : ;;
    *) warn "The saved token looks malformed - asking again."; need_token=1; CURRENT_TOKEN="" ;;
  esac
fi

if [ "$need_token" = "1" ] && [ "$INSTALL_ONLY" = "1" ]; then
  need_token=0
  warn "No token yet - run: bash start.sh"
fi

if [ "$need_token" = "1" ]; then
  say "${BOLD}How to get your bot token (30 seconds)${RESET}"
  say "  ${DIM}1.${RESET} Open ${CYAN}https://discord.com/developers/applications${RESET}"
  say "  ${DIM}2.${RESET} Pick your app -> ${BOLD}Bot${RESET} -> ${BOLD}Reset Token${RESET} -> Copy"
  say "  ${DIM}3.${RESET} Paste it below (input is hidden) and press Enter"
  say ""
  ATTEMPTS=0
  while [ -z "$CURRENT_TOKEN" ]; do
    ATTEMPTS=$((ATTEMPTS + 1))
    if [ "$ATTEMPTS" -gt 5 ]; then
      err "Too many invalid attempts."
      break
    fi
    printf '%s?%s Paste your bot TOKEN: ' "$MAGENTA" "$RESET"
    TOKEN_INPUT=""
    if [ -t 0 ]; then
      if ! IFS= read -rs TOKEN_INPUT; then
        say ""
        err "No input received (the terminal/pipe was closed)."
        break
      fi
      say ""
    else
      if ! IFS= read -r TOKEN_INPUT; then
        err "No input received (stdin is not a terminal)."
        break
      fi
    fi
    TOKEN_INPUT="$(printf '%s' "${TOKEN_INPUT:-}" | tr -d '\r' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^Bot //')"
    if [ -z "$TOKEN_INPUT" ]; then
      err "Token cannot be empty. Try again."
      continue
    fi
    case "$TOKEN_INPUT" in
      *.*.*) CURRENT_TOKEN="$TOKEN_INPUT" ;;
      *) err "That does not look like a bot token (expected 3 parts separated by dots)." ;;
    esac
  done

  if [ -z "$CURRENT_TOKEN" ]; then
    say ""
    err "No token was saved, so the bot was not started."
    say "  Run this again and paste the token when asked:"
    say "      ${BOLD}bash start.sh${RESET}"
    say "  Or start without a prompt:"
    say "      ${BOLD}bash start.sh --token=YOUR_BOT_TOKEN${RESET}"
    exit 1
  fi
fi

env_set TOKEN "$CURRENT_TOKEN"
ok "Token saved to .env (permissions 600)"
printf '%s\n' "  ${DIM}Keep .env private - never commit or share it.${RESET}"

# auto-detect CLIENT_ID from the token (first part is base64 of the app id)
CLIENT_ID="$(env_get CLIENT_ID)"
if [ -z "$CLIENT_ID" ]; then
  part1="$(printf '%s' "$CURRENT_TOKEN" | cut -d'.' -f1)"
  decoded=""
  case $((${#part1} % 4)) in
    2) decoded="$(printf '%s==' "$part1" | base64 -d 2>/dev/null)" ;;
    3) decoded="$(printf '%s=' "$part1" | base64 -d 2>/dev/null)" ;;
    0) decoded="$(printf '%s' "$part1" | base64 -d 2>/dev/null)" ;;
  esac
  case "$decoded" in
    ''|*[!0-9]*) decoded="" ;;
  esac
  if [ -n "$decoded" ]; then
    env_set CLIENT_ID "$decoded"
    CLIENT_ID="$decoded"
    ok "CLIENT_ID detected automatically: $CLIENT_ID"
  fi
fi

PREFIX_VALUE="$(env_get PREFIX)"
if [ -z "$PREFIX_VALUE" ]; then
  if [ -t 0 ]; then
    printf '%s?%s Command prefix (press Enter for %s.%s): ' "$MAGENTA" "$RESET" "$BOLD" "$RESET"
    IFS= read -r PREFIX_INPUT || true
    PREFIX_INPUT="$(printf '%s' "${PREFIX_INPUT:-}" | tr -d '\r')"
    [ -z "$PREFIX_INPUT" ] && PREFIX_INPUT="."
    env_set PREFIX "$PREFIX_INPUT"
    PREFIX_VALUE="$PREFIX_INPUT"
  else
    env_set PREFIX "."
    PREFIX_VALUE="."
  fi
fi
ok "Command prefix: ${BOLD}${PREFIX_VALUE}${RESET} (slash commands are always available)"

# ---------------------------------------------------------------- dependencies
if [ ! -d node_modules ] || [ ! -d node_modules/discord.js ]; then
  say ""
  say "${DIM}Installing dependencies (discord.js, dotenv, axios)...${RESET}"
  if ! npm install --no-audit --no-fund --loglevel=error; then
    err "npm install failed. Check your internet connection and try again."
    exit 1
  fi
  ok "Dependencies installed"
else
  ok "Dependencies already installed"
fi

# ---------------------------------------------------------------- start
chmod +x start.sh 2>/dev/null || true
mkdir -p logs transcripts 2>/dev/null || true

if [ "$INSTALL_ONLY" = "1" ]; then
  say ""
  ok "Install complete - template ready in $(pwd)"
  say ""
  say "  Start the bot with:  ${BOLD}bash start.sh${RESET}"
  exit 0
fi

say ""
say "${GREEN}${BOLD}Starting the bot...${RESET} ${DIM}(Ctrl+C to stop)${RESET}"
say ""

# exec so Ctrl+C / SIGTERM reach node directly (graceful shutdown + DB save)
exec node index.js
