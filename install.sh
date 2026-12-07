#!/usr/bin/env bash
# ============================================================================
#  BLUE • ALL-IN-ONE DISCORD BOT - UNIVERSAL ONE-CLICK INSTALLER
#  Made by Blue
#
#  ONE COMMAND (works on a fresh VPS, installs everything it needs):
#
#      bash <(curl -fsSL https://raw.githubusercontent.com/siddhant77311/exam-smp/main/install.sh)
#
#  What it does:
#    1. installs git / curl / Node.js 18+ if they are missing
#    2. downloads the bot to ./blue-bot
#    3. runs start.sh -> asks for your TOKEN, installs deps, starts the bot
#
#  Options:
#      --dir=NAME        install folder (default: blue-bot)
#      --token=TOKEN     skip the token prompt
#      --private         ask for a GitHub token (private forks/repos)
#      --update          keep the folder, just pull the latest code and restart
# ============================================================================
set -uo pipefail

REPO_OWNER="siddhant77311"
REPO_NAME="exam-smp"
REPO_BRANCH="main"
TARGET_DIR="blue-bot"
ARG_TOKEN=""
WANT_PRIVATE=0
DO_UPDATE=0

BOLD=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; GREEN=$'\033[32m'
YELLOW=$'\033[33m'; CYAN=$'\033[36m'; MAGENTA=$'\033[35m'; RESET=$'\033[0m'

say()  { printf '%s\n' "$*"; }
ok()   { printf '%s✔%s %s\n' "$GREEN" "$RESET" "$*"; }
warn() { printf '%s!%s %s\n' "$YELLOW" "$RESET" "$*"; }
err()  { printf '%s✖%s %s\n' "$RED" "$RESET" "$*"; }
step() { printf '\n%s▸ %s%s\n' "$CYAN$BOLD" "$*" "$RESET"; }

# Were we started from a real terminal or piped (`curl ... | bash`)?
ORIG_TTY=0
[ -t 0 ] && ORIG_TTY=1

# Piped runs cannot be prompted reliably, so re-attach the terminal when possible
# (the token prompt then works and stdin EOF is handled by start.sh).
if [ "$ORIG_TTY" = "0" ] && [ -e /dev/tty ]; then
  exec < /dev/tty 2>/dev/null || true
fi

for arg in "$@"; do
  case "$arg" in
    --dir=*)     TARGET_DIR="${arg#*=}" ;;
    --token=*)   ARG_TOKEN="${arg#*=}" ;;
    --private)   WANT_PRIVATE=1 ;;
    --update)    DO_UPDATE=1 ;;
    -h|--help)
      say "Usage: bash install.sh [--dir=NAME] [--token=TOKEN] [--private] [--update]"
      exit 0 ;;
  esac
done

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
printf '   %sUniversal Installer%s • discord.js v14 • %sMade by Blue%s\n' "$BOLD" "$RESET" "$MAGENTA" "$RESET"

# ------------------------------------------------------------ package manager
SUDO=""
if [ "$(id -u)" != "0" ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo"; fi

pkg_install() {
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO apt-get update -y >/dev/null 2>&1
    $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y "$@" >/dev/null 2>&1
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y "$@" >/dev/null 2>&1
  elif command -v yum >/dev/null 2>&1; then
    $SUDO yum install -y "$@" >/dev/null 2>&1
  elif command -v apk >/dev/null 2>&1; then
    $SUDO apk add --no-cache "$@" >/dev/null 2>&1
  elif command -v pacman >/dev/null 2>&1; then
    $SUDO pacman -Sy --noconfirm "$@" >/dev/null 2>&1
  else
    return 1
  fi
}

# ------------------------------------------------------------ dependencies
step "Checking system requirements"

for bin in curl git tar; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    warn "$bin not found - installing..."
    pkg_install "$bin" || warn "could not install $bin automatically"
  fi
done

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt 18 ]; then
  warn "Node.js 18+ not found - installing..."
  pkg_install curl ca-certificates >/dev/null 2>&1
  if command -v curl >/dev/null 2>&1; then
    if curl -fsSL https://deb.nodesource.com/setup_20.x 2>/dev/null | $SUDO bash - >/dev/null 2>&1; then
      pkg_install nodejs || true
    fi
  fi
  if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt 18 ]; then
    pkg_install nodejs npm || true
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  err "Node.js could not be installed automatically."
  say "  Ubuntu/Debian: curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs"
  say "  Other OS     : https://nodejs.org/en/download"
  exit 1
fi
if [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt 18 ]; then
  err "Node.js $(node -v) is too old - need 18+ (20/22 recommended)."
  exit 1
fi
ok "Node.js $(node -v) ready"
command -v git >/dev/null 2>&1 && ok "git ready"

# ------------------------------------------------------------ get the code
step "Downloading the bot"

CLONE_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}.git"

if [ "$WANT_PRIVATE" = "1" ]; then
  printf '%s?%s GitHub personal access token (only for private repos, Enter to skip): ' "$MAGENTA" "$RESET"
  if [ -t 0 ]; then IFS= read -rs GH_TOKEN_INPUT || true; say ""; else IFS= read -r GH_TOKEN_INPUT || true; fi
  GH_TOKEN_INPUT="$(printf '%s' "${GH_TOKEN_INPUT:-}" | tr -d '\r')"
  if [ -n "$GH_TOKEN_INPUT" ]; then
    CLONE_URL="https://${GH_TOKEN_INPUT}@github.com/${REPO_OWNER}/${REPO_NAME}.git"
  fi
fi

download_with_curl() {
  local url="$1" out="$2"
  curl -fsSL "$url" -o "$out"
}

download_zip() {
  if command -v unzip >/dev/null 2>&1; then
    unzip -q -o source.zip && rm -f source.zip && return 0
  fi
  if command -v tar >/dev/null 2>&1; then
    # bsdtar handles zip; GNU tar does not - fall back to python
    tar -xf source.zip 2>/dev/null && rm -f source.zip && return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 - <<'PY' && rm -f source.zip && return 0
import zipfile, sys
try:
    zipfile.ZipFile('source.zip').extractall('.')
except Exception as exc:
    print(exc, file=sys.stderr)
    sys.exit(1)
PY
  fi
  return 1
}

fetch_repo() { # fetch_repo <destination>
  local dest="$1"
  mkdir -p "$dest" || return 1
  if command -v git >/dev/null 2>&1; then
    if git clone --depth 1 --branch "$REPO_BRANCH" "$CLONE_URL" "$dest/.tmp-clone" >/dev/null 2>&1; then
      shopt -s dotglob 2>/dev/null || true
      mv "$dest/.tmp-clone"/* "$dest"/ 2>/dev/null
      rm -rf "$dest/.tmp-clone"
      return 0
    fi
    warn "git clone failed - trying a zip download instead."
  fi

  local zip_url="https://codeload.github.com/${REPO_OWNER}/${REPO_NAME}/zip/refs/heads/${REPO_BRANCH}"
  local tar_url="https://codeload.github.com/${REPO_OWNER}/${REPO_NAME}/tar.gz/refs/heads/${REPO_BRANCH}"
  local tmpdir
  tmpdir="$(mktemp -d)" || return 1

  ( cd "$tmpdir" || exit 1
    if download_with_curl "$tar_url" source.tar.gz >/dev/null 2>&1; then
      tar -xzf source.tar.gz >/dev/null 2>&1 && rm -f source.tar.gz && return 0
    fi
    if download_with_curl "$zip_url" source.zip >/dev/null 2>&1; then
      download_zip >/dev/null 2>&1 && return 0
    fi
    return 1
  ) || { rm -rf "$tmpdir"; return 1; }

  # move the single extracted folder content
  local inner
  inner="$(find "$tmpdir" -maxdepth 1 -mindepth 1 -type d | head -n1)"
  if [ -z "$inner" ]; then rm -rf "$tmpdir"; return 1; fi
  shopt -s dotglob 2>/dev/null || true
  mv "$inner"/* "$dest"/ 2>/dev/null
  rm -rf "$tmpdir"
  return 0
}

# `curl ... | bash` cannot be prompted reliably -> refresh only the code (token stays)
if [ "$ORIG_TTY" = "0" ] && [ -f "$TARGET_DIR/index.js" ] && [ -f "$TARGET_DIR/start.sh" ]; then
  step "Piped run detected - refreshing the bot code only"
  fetch_repo "$TARGET_DIR.refresh" && {
    for f in index.js start.sh package.json package-lock.json README.md install.sh .env.example; do
      [ -f "$TARGET_DIR.refresh/$f" ] && cp -f "$TARGET_DIR.refresh/$f" "$TARGET_DIR/$f" 2>/dev/null
    done
    rm -rf "$TARGET_DIR.refresh"
    ok "Code refreshed (your .env / database.json were kept)"
  } || warn "Refresh failed - keeping the current files"
  chmod +x "$TARGET_DIR/start.sh" 2>/dev/null || true
fi

if [ -f "$TARGET_DIR/index.js" ] && [ -f "$TARGET_DIR/start.sh" ]; then
  ok "Bot already downloaded in ./${TARGET_DIR}"
  if [ "$DO_UPDATE" = "1" ] || [ "${ASSUME_YES:-0}" = "1" ]; then
    step "Updating to the latest version"
    if ( cd "$TARGET_DIR" && command -v git >/dev/null 2>&1 && git rev-parse --git-dir >/dev/null 2>&1 ); then
      ( cd "$TARGET_DIR" && git pull --ff-only -q origin "$REPO_BRANCH" ) && ok "Updated via git" || warn "git pull failed - keeping current files"
    else
      fetch_repo "$TARGET_DIR.update" && { cp -f "$TARGET_DIR.update/index.js" "$TARGET_DIR/index.js" 2>/dev/null; cp -f "$TARGET_DIR.update/start.sh" "$TARGET_DIR/start.sh" 2>/dev/null; cp -f "$TARGET_DIR.update/package.json" "$TARGET_DIR/package.json" 2>/dev/null; rm -rf "$TARGET_DIR.update"; ok "Updated index.js / start.sh / package.json"; }
    fi
    chmod +x "$TARGET_DIR/start.sh" 2>/dev/null || true
  else
    warn "Using the existing folder (delete ./${TARGET_DIR} for a clean install, or run with --update)."
  fi
else
  if ! fetch_repo "$TARGET_DIR"; then
    err "Download failed. Check the internet connection and try again."
    say "  Manual install: git clone ${CLONE_URL} ${TARGET_DIR} && cd ${TARGET_DIR} && bash start.sh"
    exit 1
  fi
  ok "Code downloaded to ./${TARGET_DIR}"
fi

for f in index.js package.json start.sh; do
  if [ ! -f "$TARGET_DIR/$f" ]; then
    err "Missing $f after download - aborting."
    exit 1
  fi
done
chmod +x "$TARGET_DIR/start.sh" 2>/dev/null || true
ok "Files verified (index.js, package.json, start.sh)"

# ------------------------------------------------------------ run the bot
step "Starting the setup (token, dependencies, boot)"

cd "$TARGET_DIR" || exit 1

# From `curl | bash` the stdin is not a TTY: never exec the long-running bot,
# just install and tell the user the one command to run.
if [ "$ORIG_TTY" = "0" ]; then
  ARG_TOKEN="${ARG_TOKEN:-${TOKEN:-}}"
  if [ -z "$ARG_TOKEN" ]; then
    TOKEN_CURRENT="$(grep -E '^TOKEN=' .env 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d '\r')"
    [ -n "$TOKEN_CURRENT" ] && ARG_TOKEN="$TOKEN_CURRENT"
  fi
  if [ -n "$ARG_TOKEN" ]; then
    bash start.sh --token="$ARG_TOKEN" --install-only
  else
    bash start.sh --install-only
  fi
  say ""
  ok "Everything is installed in ${BOLD}$(pwd)${RESET}"
  say ""
  say "  Start the bot with:"
  say "      ${BOLD}cd $(pwd) && bash start.sh${RESET}"
  say ""
  say "  ${DIM}It will ask for your bot token once (or pass --token=...).${RESET}"
  exit 0
fi

if [ -n "$ARG_TOKEN" ]; then
  exec bash start.sh --token="$ARG_TOKEN"
fi
exec bash start.sh
