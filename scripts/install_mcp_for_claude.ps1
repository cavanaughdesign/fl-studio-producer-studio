# Configure Claude Desktop / Claude Code to use FL Studio Producer Studio v2.0 (Windows)
# Registers the compiled Node.js MCP v2 server (dist/server/stdio.js).
[CmdletBinding()]
param(
    [ValidateSet("auto", "live", "simulator")]
    [string]$BridgeMode = "auto",
    [ValidateSet("", "desktop", "code", "both", "manual")]
    [string]$Target = ""
)

$ErrorActionPreference = "Stop"

function Write-Color {
    param([string]$Message, [ConsoleColor]$Color = "Gray")
    Write-Host $Message -ForegroundColor $Color
}

$ScriptDir = $PSScriptRoot
$ProjectDir = Split-Path -Parent $ScriptDir
$StdioEntry = Join-Path $ProjectDir "dist\server\stdio.js"

Write-Host ""
Write-Color "FL Studio Producer Studio v2.0 - Claude Configuration" "Cyan"
Write-Host "====================================================="
Write-Host ""
Write-Host "Project directory: $ProjectDir"
Write-Host "Server entrypoint: $StdioEntry"
Write-Host ""

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js 22+ is required. Install from https://nodejs.org/"
}
$NodeVer = (node -v).TrimStart("v")
$NodeMajor = [int]($NodeVer.Split(".")[0])
if ($NodeMajor -lt 22) {
    Write-Error "Node.js 22+ is required (found v$NodeVer)."
}
if (-not (Test-Path -LiteralPath $StdioEntry)) {
    Write-Error "Missing $StdioEntry. Run .\install.ps1 (or npm run build) first."
}

$ClaudeDesktopConfig = Join-Path $env:APPDATA "Claude\claude_desktop_config.json"
$ClaudeCodeConfig = Join-Path $env:USERPROFILE ".claude.json"

function Test-ConfigHasFlStudio {
    param([string]$ConfigFile)
    if (-not (Test-Path -LiteralPath $ConfigFile)) { return $false }
    $raw = Get-Content -LiteralPath $ConfigFile -Raw -ErrorAction SilentlyContinue
    if (-not $raw) { return $false }
    return $raw -match "fl-studio-producer-studio"
}

function Add-McpToConfig {
    param(
        [string]$ConfigFile,
        [string]$ConfigName
    )

    Write-Host "Configuring $ConfigName..."
    $dir = [System.IO.Path]::GetDirectoryName($ConfigFile)
    if (-not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $ConfigFile)) {
        "{}" | Set-Content -LiteralPath $ConfigFile -Encoding utf8
        Write-Host "  Created new config file"
    }

    $nodePatch = @'
const fs = require('node:fs');
const [configFile, entryPath, bridgeMode] = process.argv.slice(1);
let config = {};
const raw = fs.readFileSync(configFile, 'utf8').trim();
if (raw) {
  try {
    config = JSON.parse(raw);
  } catch {
    fs.copyFileSync(configFile, configFile + '.backup');
    config = {};
  }
}
if (!config || typeof config !== 'object' || Array.isArray(config)) config = {};
if (!config.mcpServers || typeof config.mcpServers !== 'object') config.mcpServers = {};
config.mcpServers['fl-studio-producer-studio'] = {
  command: 'node',
  args: [entryPath],
  env: { FL_BRIDGE_MODE: bridgeMode },
};
fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n', 'utf8');
'@

    node -e $nodePatch $ConfigFile $StdioEntry $BridgeMode
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to update $ConfigFile (exit $LASTEXITCODE)"
    }
    Write-Color "  [OK] Registered fl-studio-producer-studio in $ConfigFile" "Green"
}

Write-Host "Current configuration status:"
if (Test-ConfigHasFlStudio $ClaudeDesktopConfig) {
    Write-Color "  Claude Desktop: Already configured" "Green"
} else {
    Write-Color "  Claude Desktop: Not configured" "Yellow"
}
if (Test-ConfigHasFlStudio $ClaudeCodeConfig) {
    Write-Color "  Claude Code: Already configured" "Green"
} else {
    Write-Color "  Claude Code: Not configured" "Yellow"
}
Write-Host ""

$choice = ""
switch ($Target) {
    "desktop" { $choice = "1" }
    "code"    { $choice = "2" }
    "both"    { $choice = "3" }
    "manual"  { $choice = "4" }
    default {
        Write-Host "Select which Claude client(s) to configure:"
        Write-Host ""
        Write-Host "  1) Claude Desktop only"
        Write-Host "  2) Claude Code only"
        Write-Host "  3) Both Claude Desktop and Code"
        Write-Host "  4) Show manual configuration"
        Write-Host "  5) Skip / Exit"
        Write-Host ""
        $choice = Read-Host "Enter choice [1-5]"
    }
}

switch ($choice) {
    "1" { Add-McpToConfig $ClaudeDesktopConfig "Claude Desktop" }
    "2" { Add-McpToConfig $ClaudeCodeConfig "Claude Code" }
    "3" {
        Add-McpToConfig $ClaudeDesktopConfig "Claude Desktop"
        Add-McpToConfig $ClaudeCodeConfig "Claude Code"
    }
    "4" {
        $EscapedEntry = $StdioEntry.Replace("\", "\\")
        Write-Host ""
        Write-Color "Manual Configuration" "Cyan"
        Write-Host "  Claude Desktop: $ClaudeDesktopConfig"
        Write-Host "  Claude Code:    $ClaudeCodeConfig"
        Write-Host ""
        Write-Host @"
{
  "mcpServers": {
    "fl-studio-producer-studio": {
      "command": "node",
      "args": ["$EscapedEntry"],
      "env": {
        "FL_BRIDGE_MODE": "$BridgeMode"
      }
    }
  }
}
"@
        exit 0
    }
    "5" {
        Write-Host "Skipping configuration."
        exit 0
    }
    default {
        Write-Color "Invalid choice. Exiting." "Red"
        exit 1
    }
}

Write-Host ""
Write-Color "Configuration complete!" "Green"
Write-Host "  1. Restart Claude Desktop / Code to load fl-studio-producer-studio."
Write-Host "  2. In FL Studio: Options > MIDI Settings > enable FLStudioMCP."
Write-Host "  3. Optional: add GEMINI_API_KEY=... to .env for native Gemini audio listening."
Write-Host ""
