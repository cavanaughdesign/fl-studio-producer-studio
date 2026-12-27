#!/usr/bin/env bash
# Configure Claude Desktop / Claude Code to use FL Studio Producer Studio v2.0
# Registers the compiled Node.js MCP v2 server (dist/server/stdio.js).
set -euo pipefail

BRIDGE_MODE="auto"
TARGET=""

while [ $# -gt 0 ]; do
  case "$1" in
    --bridge-mode)
      shift
      BRIDGE_MODE="${1:-auto}"
      ;;
    --target)
      shift
      TARGET="${1:-}"
      ;;
    *)
      echo "Unknown option: $1" >&2
      echo "Usage: ./scripts/install_mcp_for_claude.sh [--bridge-mode auto|live|simulator] [--target desktop|code|both|manual]" >&2
      exit 1
      ;;
  esac
  shift
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
STDIO_ENTRY="$PROJECT_DIR/dist/server/stdio.js"

echo ""
echo "FL Studio Producer Studio v2.0 - Claude Configuration"
echo "====================================================="
echo "Project directory: $PROJECT_DIR"
echo "Server entrypoint: $STDIO_ENTRY"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 22+ is required. Install from https://nodejs.org/" >&2
  exit 1
fi
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js 22+ is required (found $(node -v))." >&2
  exit 1
fi
if [ ! -f "$STDIO_ENTRY" ]; then
  echo "Error: Missing $STDIO_ENTRY. Run ./install.sh (or npm run build) first." >&2
  exit 1
fi

if [[ "${OSTYPE:-}" == "darwin"* ]]; then
  CLAUDE_DESKTOP_CONFIG="$HOME/Library/Application Support/Claude/claude_desktop_config.json"
  CLAUDE_CODE_CONFIG="$HOME/.claude.json"
elif [[ "${OSTYPE:-}" == "msys" || "${OSTYPE:-}" == "win32" || "${OSTYPE:-}" == "cygwin" ]]; then
  CLAUDE_DESKTOP_CONFIG="${APPDATA:-$HOME/AppData/Roaming}/Claude/claude_desktop_config.json"
  CLAUDE_CODE_CONFIG="${USERPROFILE:-$HOME}/.claude.json"
else
  CLAUDE_DESKTOP_CONFIG="$HOME/.config/Claude/claude_desktop_config.json"
  CLAUDE_CODE_CONFIG="$HOME/.claude.json"
fi

check_status() {
  local file="$1"
  local label="$2"
  if [ -f "$file" ] && grep -q "fl-studio-producer-studio" "$file" 2>/dev/null; then
    echo "  [OK] $label: Already configured"
  else
    echo "  [ ]  $label: Not configured"
  fi
}

add_mcp_to_config() {
  local config_file="$1"
  local config_name="$2"
  echo "Configuring $config_name..."
  mkdir -p "$(dirname "$config_file")"
  if [ ! -f "$config_file" ]; then
    echo "{}" > "$config_file"
  fi
  node -e "
const fs = require('node:fs');
const [configFile, entryPath, bridgeMode] = process.argv.slice(1);
let config = {};
const raw = fs.readFileSync(configFile, 'utf8').trim();
if (raw) {
  try { config = JSON.parse(raw); }
  catch { fs.copyFileSync(configFile, configFile + '.backup'); config = {}; }
}
if (!config || typeof config !== 'object' || Array.isArray(config)) config = {};
if (!config.mcpServers || typeof config.mcpServers !== 'object') config.mcpServers = {};
config.mcpServers['fl-studio-producer-studio'] = {
  command: 'node',
  args: [entryPath],
  env: { FL_BRIDGE_MODE: bridgeMode },
};
fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n', 'utf8');
" "$config_file" "$STDIO_ENTRY" "$BRIDGE_MODE"
  echo "  [OK] Registered fl-studio-producer-studio in $config_file"
}

echo "Current configuration status:"
check_status "$CLAUDE_DESKTOP_CONFIG" "Claude Desktop"
check_status "$CLAUDE_CODE_CONFIG" "Claude Code"
echo ""

CHOICE=""
case "$TARGET" in
  desktop) CHOICE="1" ;;
  code) CHOICE="2" ;;
  both) CHOICE="3" ;;
  manual) CHOICE="4" ;;
  *)
    echo "Select which Claude client(s) to configure:"
    echo "  1) Claude Desktop only"
    echo "  2) Claude Code only"
    echo "  3) Both Claude Desktop and Code"
    echo "  4) Show manual configuration"
    echo "  5) Skip / Exit"
    read -r -p "Enter choice [1-5]: " CHOICE
    ;;
esac

case "$CHOICE" in
  1) add_mcp_to_config "$CLAUDE_DESKTOP_CONFIG" "Claude Desktop" ;;
  2) add_mcp_to_config "$CLAUDE_CODE_CONFIG" "Claude Code" ;;
  3)
    add_mcp_to_config "$CLAUDE_DESKTOP_CONFIG" "Claude Desktop"
    add_mcp_to_config "$CLAUDE_CODE_CONFIG" "Claude Code"
    ;;
  4)
    cat <<EOF
{
  "mcpServers": {
    "fl-studio-producer-studio": {
      "command": "node",
      "args": ["$STDIO_ENTRY"],
      "env": {
        "FL_BRIDGE_MODE": "$BRIDGE_MODE"
      }
    }
  }
}
EOF
    exit 0
    ;;
  5)
    echo "Skipping configuration."
    exit 0
    ;;
  *)
    echo "Invalid choice. Exiting." >&2
    exit 1
    ;;
esac

echo ""
echo "Configuration complete!"
echo "  1. Restart Claude Desktop / Code to load fl-studio-producer-studio."
echo "  2. In FL Studio: Options > MIDI Settings > enable FLStudioMCP."
echo "  3. Optional: add GEMINI_API_KEY=... to .env for native Gemini audio listening."
