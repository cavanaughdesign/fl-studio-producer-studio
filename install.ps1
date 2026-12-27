# FL Studio Producer AI Studio v2.0 (MCP v2 + MCP App) — Windows Installer
[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [switch]$SkipFlScripts,
    [switch]$ConfigureClients,
    [ValidateSet("auto", "live", "simulator")]
    [string]$BridgeMode = "auto"
)

$ErrorActionPreference = "Stop"

$ScriptDir = $PSScriptRoot
Set-Location $ScriptDir

Write-Host "=================================================" -ForegroundColor Cyan
Write-Host "  FL Studio Producer Studio v2.0 - Installer" -ForegroundColor Cyan
Write-Host "=================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Check Node.js >= 22 (and optional Python for dsp/analyze.py)
Write-Host "[1/5] Checking runtime prerequisites..." -ForegroundColor Yellow
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js 22+ is required. Install from https://nodejs.org/"
}
$NodeVer = (node -v).TrimStart("v")
$NodeMajor = [int]($NodeVer.Split(".")[0])
if ($NodeMajor -lt 22) {
    Write-Error "Node.js 22+ is required (found v$NodeVer)."
}
Write-Host "  [OK] Node.js v$NodeVer" -ForegroundColor Green

if (Get-Command python -ErrorAction SilentlyContinue) {
    $PyVer = (python --version 2>&1)
    Write-Host "  [OK] Optional $PyVer detected (for dsp/analyze.py)" -ForegroundColor DarkGreen
}
else {
    Write-Host "  [INFO] Python not found; built-in TypeScript DSP analyzer will be used." -ForegroundColor Gray
}

# 2. Install & Build
Write-Host "[2/5] Installing npm dependencies and building MCP v2 server + UI + skills..." -ForegroundColor Yellow
if ($SkipBuild) {
    Write-Host "  [SKIP] Build skipped (-SkipBuild)" -ForegroundColor Gray
}
else {
    if (Test-Path -LiteralPath (Join-Path $ScriptDir "package-lock.json")) {
        npm ci
        if ($LASTEXITCODE -ne 0) {
            Write-Host "  [INFO] npm ci failed; falling back to npm install..." -ForegroundColor Gray
            npm install
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
    }
    else {
        npm install
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$StdioEntry = Join-Path $ScriptDir "dist\server\stdio.js"
$HttpEntry = Join-Path $ScriptDir "dist\server\http.js"
$UiBundle = Join-Path $ScriptDir "dist\ui\mcp-app.html"
$SkillsDist = Join-Path $ScriptDir "dist\skills"
foreach ($ReqPath in @($StdioEntry, $HttpEntry, $UiBundle, $SkillsDist)) {
    if (-not (Test-Path -LiteralPath $ReqPath)) {
        Write-Error "Missing required build artifact: $ReqPath. Run without -SkipBuild."
    }
}
$SkillCount = (Get-ChildItem -LiteralPath $SkillsDist -Directory -ErrorAction SilentlyContinue).Count
Write-Host "  [OK] Verified dist/server, dist/ui/mcp-app.html, and $SkillCount bundled skills" -ForegroundColor Green

# 3. Environment file (.env) & Studio data directories
Write-Host "[3/5] Preparing environment (.env) and local data directories..." -ForegroundColor Yellow
$StudioHome = Join-Path $env:USERPROFILE ".fl-studio-producer-studio"
New-Item -ItemType Directory -Path $StudioHome -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $StudioHome "samples") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $StudioHome "exports") -Force | Out-Null

$EnvExample = Join-Path $ScriptDir ".env.example"
$EnvFile = Join-Path $ScriptDir ".env"
if ((Test-Path -LiteralPath $EnvExample) -and -not (Test-Path -LiteralPath $EnvFile)) {
    Copy-Item -LiteralPath $EnvExample -Destination $EnvFile
    Write-Host "  [OK] Created .env from .env.example (edit to add optional GEMINI_API_KEY / FL_ALLOWED_DIRS)" -ForegroundColor Green
}
elseif (Test-Path -LiteralPath $EnvFile) {
    Write-Host "  [OK] Preserved existing .env file" -ForegroundColor Green
}
else {
    Write-Host "  [INFO] No .env.example found; skipping .env creation." -ForegroundColor Gray
}

# 4. Copy upgraded FL Studio Controller & Piano Roll scripts (OneDrive-aware Documents path)
Write-Host "[4/5] Installing FL Studio bridge scripts..." -ForegroundColor Yellow
if ($SkipFlScripts) {
    Write-Host "  [SKIP] FL Studio script copy skipped (-SkipFlScripts)" -ForegroundColor Gray
}
else {
    $DocsDir = [Environment]::GetFolderPath("MyDocuments")
    if (-not $DocsDir) {
        $DocsDir = Join-Path $env:USERPROFILE "Documents"
    }
    $FlSettings = Join-Path $DocsDir "Image-Line\FL Studio\Settings"
    $HardwareDir = Join-Path $FlSettings "Hardware\FLStudioMCP"
    $PianoScriptsDir = Join-Path $FlSettings "Piano roll scripts"

    New-Item -ItemType Directory -Path $HardwareDir -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $HardwareDir "queue") -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $HardwareDir "responses") -Force | Out-Null
    New-Item -ItemType Directory -Path $PianoScriptsDir -Force | Out-Null

    Copy-Item -LiteralPath (Join-Path $ScriptDir "fl_controller\device_FLStudioMCP.py") -Destination (Join-Path $HardwareDir "device_FLStudioMCP.py") -Force
    Copy-Item -LiteralPath (Join-Path $ScriptDir "scripts\ComposeWithLLM.pyscript") -Destination (Join-Path $PianoScriptsDir "ComposeWithLLM.pyscript") -Force
    Write-Host "  [OK] Installed FLStudioMCP controller & ComposeWithLLM.pyscript to $FlSettings" -ForegroundColor Green
}

# 5. Compiled config smoke check & MCP client config
Write-Host "[5/5] Verifying compiled server config..." -ForegroundColor Yellow
node -e "import('./dist/server/config.js').then((m) => { m.loadDotEnvIfPresent(); const c = m.loadConfig(); console.log('  [OK] Config valid (bridge=' + c.bridgeMode + ', httpPort=' + c.httpPort + ', geminiModel=' + c.geminiModel + ')'); })"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($ConfigureClients) {
    Write-Host ""
    & (Join-Path $ScriptDir "scripts\install_mcp_for_claude.ps1") -BridgeMode $BridgeMode
}

$EntryPath = $StdioEntry.Replace("\", "\\")
Write-Host ""
Write-Host "Add this server to your MCP client config (Claude Desktop / Code / Antigravity):" -ForegroundColor Yellow
Write-Host @"
{
  "mcpServers": {
    "fl-studio-producer-studio": {
      "command": "node",
      "args": ["$EntryPath"],
      "env": {
        "FL_BRIDGE_MODE": "$BridgeMode"
      }
    }
  }
}
"@
Write-Host ""
Write-Host "Tips:" -ForegroundColor Gray
Write-Host "  - Streamable HTTP + standalone UI: npm run start:http (http://127.0.0.1:3480/mcp-app.html)" -ForegroundColor Gray
Write-Host "  - Optional auto-register Claude:   .\scripts\install_mcp_for_claude.ps1" -ForegroundColor Gray
Write-Host "  - Optional Gemini Audio AI:        add GEMINI_API_KEY=... to .env" -ForegroundColor Gray
Write-Host "  - FL Studio setup:                 Options > MIDI Settings > enable FLStudioMCP" -ForegroundColor Gray
Write-Host ""
Write-Host "Installation complete!" -ForegroundColor Green
