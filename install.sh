#!/usr/bin/env bash
set -euo pipefail

SKIP_BUILD=0
SKIP_FL_SCRIPTS=0
CONFIGURE_CLIENTS=0
BRIDGE_MODE="auto"

while [ $# -gt 0 ]; do
  case "$1" in
    --skip-build) SKIP_BUILD=1 ;;
    --skip-fl-scripts) SKIP_FL_SCRIPTS=1 ;;
    --configure-clients) CONFIGURE_CLIENTS=1 ;;
    --bridge-mode)
      shift
      BRIDGE_MODE="${1:-auto}"
      ;;
    *)
      echo "Unknown option: $1" >&2
      echo "Usage: ./install.sh [--skip-build] [--skip-fl-scripts] [--configure-clients] [--bridge-mode auto|live|simulator]" >&2
      exit 1
      ;;
  esac
  shift
done

case "$BRIDGE_MODE" in
  auto|live|simulator) ;;
  *)
    echo "Error: --bridge-mode must be auto, live, or simulator (got: $BRIDGE_MODE)" >&2
    exit 1
    ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "================================================="
echo "  FL Studio Producer AI Studio v2.0 - Installer"
echo "================================================="
echo ""

# 1. Check Node.js >= 22 (and optional Python)
echo "[1/5] Checking runtime prerequisites..."
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 22+ is required. Install from https://nodejs.org/" >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js 22+ is required (found $(node -v))." >&2
  exit 1
fi
echo "  [OK] Node.js $(node -v)"

if command -v python3 >/dev/null 2>&1; then
  echo "  [OK] Optional $(python3 --version) detected (for dsp/analyze.py)"
else
  echo "  [INFO] python3 not found; built-in TypeScript DSP analyzer will be used."
fi

# 2. Install & Build
echo "[2/5] Installing npm dependencies and building MCP v2 server + UI + skills..."
if [ "$SKIP_BUILD" -eq 1 ]; then
  echo "  [SKIP] Build skipped (--skip-build)"
else
  if [ -f "$SCRIPT_DIR/package-lock.json" ]; then
    npm ci || npm install
  else
    npm install
  fi
  npm run build
fi

for req in "$SCRIPT_DIR/dist/server/stdio.js" "$SCRIPT_DIR/dist/server/http.js" "$SCRIPT_DIR/dist/ui/mcp-app.html" "$SCRIPT_DIR/dist/skills"; do
  if [ ! -e "$req" ]; then
    echo "Error: Missing required build artifact: $req (run without --skip-build)." >&2
    exit 1
  fi
done
SKILL_COUNT="$(find "$SCRIPT_DIR/dist/skills" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
echo "  [OK] Verified dist/server, dist/ui/mcp-app.html, and $SKILL_COUNT bundled skills"

# 3. Environment file (.env) & Studio data directories
echo "[3/5] Preparing environment (.env) and local data directories..."
STUDIO_HOME="$HOME/.fl-studio-producer-studio"
mkdir -p "$STUDIO_HOME/samples" "$STUDIO_HOME/exports"

if [ -f "$SCRIPT_DIR/.env.example" ] && [ ! -f "$SCRIPT_DIR/.env" ]; then
  cp "$SCRIPT_DIR/.env.example" "$SCRIPT_DIR/.env"
  echo "  [OK] Created .env from .env.example (edit to add optional GEMINI_API_KEY / FL_ALLOWED_DIRS)"
elif [ -f "$SCRIPT_DIR/.env" ]; then
  echo "  [OK] Preserved existing .env file"
fi

# 4. Copy upgraded FL Studio Controller & Piano Roll scripts
echo "[4/5] Installing FL Studio bridge scripts..."
if [ "$SKIP_FL_SCRIPTS" -eq 1 ]; then
  echo "  [SKIP] FL Studio script copy skipped (--skip-fl-scripts)"
else
  FL_SETTINGS="$HOME/Documents/Image-Line/FL Studio/Settings"
  HARDWARE_DIR="$FL_SETTINGS/Hardware/FLStudioMCP"
  PIANO_DIR="$FL_SETTINGS/Piano roll scripts"
  mkdir -p "$HARDWARE_DIR/queue" "$HARDWARE_DIR/responses" "$PIANO_DIR"
  cp "$SCRIPT_DIR/fl_controller/device_FLStudioMCP.py" "$HARDWARE_DIR/device_FLStudioMCP.py"
  cp "$SCRIPT_DIR/scripts/ComposeWithLLM.pyscript" "$PIANO_DIR/ComposeWithLLM.pyscript"
  echo "  [OK] Installed FLStudioMCP controller & ComposeWithLLM.pyscript to $FL_SETTINGS"
fi

# 5. Compiled config smoke check & optional client registration
echo "[5/5] Verifying compiled server config..."
node -e "import('./dist/server/config.js').then((m) => { m.loadDotEnvIfPresent(); const c = m.loadConfig(); console.log('  [OK] Config valid (bridge=' + c.bridgeMode + ', httpPort=' + c.httpPort + ', geminiModel=' + c.geminiModel + ')'); })"

if [ "$CONFIGURE_CLIENTS" -eq 1 ]; then
  echo ""
  bash "$SCRIPT_DIR/scripts/install_mcp_for_claude.sh" --bridge-mode "$BRIDGE_MODE"
fi

echo ""
echo "Add this server to your MCP client config (Claude Desktop / Code / Antigravity):"
cat <<EOF
{
  "mcpServers": {
    "fl-studio-producer-studio": {
      "command": "node",
      "args": ["$SCRIPT_DIR/dist/server/stdio.js"],
      "env": {
        "FL_BRIDGE_MODE": "$BRIDGE_MODE"
      }
    }
  }
}
EOF
echo ""
echo "Tips:"
echo "  - Streamable HTTP + standalone UI: npm run start:http (http://127.0.0.1:3480/mcp-app.html)"
echo "  - Optional auto-register Claude:   ./scripts/install_mcp_for_claude.sh"
echo "  - Optional Gemini Audio AI:        add GEMINI_API_KEY=... to .env"
echo "  - FL Studio setup:                 Options > MIDI Settings > enable FLStudioMCP"
echo ""
echo "Installation complete!"
