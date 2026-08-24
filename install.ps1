# fokme installer — Windows (PowerShell 5+ / Windows Terminal)
#
# One line — PowerShell:
#   irm https://raw.githubusercontent.com/arielTROY/fokme/main/install.ps1 | iex
# One line — Command Prompt (cmd):
#   powershell -NoProfile -Command "irm https://raw.githubusercontent.com/arielTROY/fokme/main/install.ps1 | iex"
#
# iex-safe: never calls `exit`, so a piped run can't close your shell.
# What it does:
#   1. ensures Node.js >= 20 (winget install if missing)
#   2. installs omp (npm i -g @oh-my-pi/pi-coding-agent)
#   3. bundles the fokme skill + 5 task agents into ~\.omp\agent\
#   4. sets the default model to openrouter/stealth/ox-alpha (only if unset)
#   5. installs the `fokme` command and launches onboarding

$ErrorActionPreference = 'Stop'

$Repo     = if ($env:FOKME_REPO)   { $env:FOKME_REPO }   else { 'arielTROY/fokme' }  # change after you push
$Branch   = if ($env:FOKME_BRANCH) { $env:FOKME_BRANCH } else { 'main' }
$OmpPkg   = '@oh-my-pi/pi-coding-agent'
$ModelId  = 'openrouter/stealth/ox-alpha'
$RolesJson = '{"default":"' + $ModelId + '","smol":"' + $ModelId + '","slow":"' + $ModelId + '","task":"' + $ModelId + '","plan":"' + $ModelId + '"}'

function Step($msg) { Write-Host ""; Write-Host ("▶ " + $msg) -ForegroundColor Cyan }
function Die($msg)  { throw "fokme install failed: $msg" }

# ---------------------------------------------------------------- 1. node
$needNode = $true
try {
  $v = (& node --version) 2>$null
  if ($v -match '^v(\d+)') { if ([int]$Matches[1] -ge 18) { $needNode = $false } }
} catch {}
if ($needNode) {
  Step "Installing Node.js LTS (winget)"
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Die "winget is unavailable and Node.js >= 18 is missing. Install Node from https://nodejs.org then rerun."
  }
  & winget install --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) { Die "winget could not install Node.js. Install from https://nodejs.org then rerun." }
  # refresh PATH for this session
  $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
}
try { $null = (& npm --version) } catch { Die "npm still unavailable after Node install." }

# ---------------------------------------------------------------- 2. omp
$ompCmd = Get-Command omp -ErrorAction SilentlyContinue
if (-not $ompCmd) {
  Step "Installing omp ($OmpPkg)"
  & npm install -g $OmpPkg
  if ($LASTEXITCODE -ne 0) { Die "npm install of omp failed." }
  $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
} else {
  Write-Host "omp already installed — skipping" -ForegroundColor DarkGray
}

# ---------------------------------------------------------------- 3. fetch fokme
Step "Fetching fokme bundle (github.com/$Repo@$Branch)"
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("fokme-" + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $tmp | Out-Null
$zip = Join-Path $tmp "fokme.zip"
Invoke-WebRequest -Uri "https://codeload.github.com/$Repo/zip/refs/heads/$Branch" -OutFile $zip -UseBasicParsing
Expand-Archive -Path $zip -DestinationPath $tmp -Force
$src = Get-ChildItem -Path $tmp -Directory | Where-Object { $_.Name -like 'fokme*' } | Select-Object -First 1
if (-not $src) { Die "downloaded archive did not contain a fokme directory" }

# ---------------------------------------------------------------- 4. bundle skill + agents
Step "Bundling fokme skill + agents into ~\.omp\agent\"
$skillsDir = Join-Path $HOME '.omp\agent\skills'
$agentsDir = Join-Path $HOME '.omp\agent\agents'
New-Item -ItemType Directory -Force -Path $skillsDir, $agentsDir | Out-Null
$dstSkill = Join-Path $skillsDir 'fokme-method'
if (Test-Path $dstSkill) { Remove-Item -Recurse -Force $dstSkill }
Copy-Item -Recurse -Force (Join-Path $src.FullName 'skill\fokme-method') $dstSkill
Copy-Item -Force (Join-Path $src.FullName 'agents\fokme-*.md') $agentsDir

# ---------------------------------------------------------------- 5. install program files + shim
$fokmeHome = Join-Path $HOME '.fokme'
New-Item -ItemType Directory -Force -Path $fokmeHome | Out-Null
foreach ($d in 'bin','lib','tools','config','agents','skill') {
  Copy-Item -Recurse -Force (Join-Path $src.FullName $d) $fokmeHome
}
foreach ($f in 'install.ps1','install.sh','LICENSE','README.md') {
  Copy-Item -Force (Join-Path $src.FullName $f) $fokmeHome -ErrorAction SilentlyContinue
}

$binDir = Join-Path $fokmeHome 'bin'
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
$shim = Join-Path $binDir 'fokme.cmd'
Set-Content -Path $shim -Encoding ASCII -Value "@echo off`r`nnode `"$fokmeHome\bin\fokme.js`" %*"
$userPath = [Environment]::GetEnvironmentVariable('Path','User')
if ([string]::IsNullOrEmpty($userPath)) { $userPath = '' }
if ($userPath -notlike "*$binDir*") {
  [Environment]::SetEnvironmentVariable('Path', (($userPath.TrimEnd(';')) + ';' + $binDir), 'User')
  Write-Host "added $binDir to your user PATH (new terminals get 'fokme')" -ForegroundColor DarkGray
}
$env:Path += ';' + $binDir

# ---------------------------------------------------------------- 6. default model config
Step "Setting default model → $ModelId"
$existing = ''
try { $existing = (& omp config get modelRoles 2>$null | Out-String).Trim() } catch {}
if ([string]::IsNullOrWhiteSpace($existing) -or $existing -eq '{}' -or $existing -eq 'null') {
  & omp config set modelRoles $RolesJson | Out-Null
} else {
  Write-Host "existing modelRoles kept (hunts still pin ox-alpha per-run)" -ForegroundColor DarkGray
}

# ---------------------------------------------------------------- done
Write-Host ""
Write-Host ("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━") -ForegroundColor Cyan
Write-Host " fokme installed." -ForegroundColor White
Write-Host " skill:  ~\.omp\agent\skills\fokme-method"
Write-Host " agents: ~\.omp\agent\agents\fokme-*.md"
Write-Host " model:  $ModelId"
Write-Host " next:   you will be asked for your OpenRouter key + bounty URL"
Write-Host ("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━") -ForegroundColor Cyan
# Launch fokme. iex-safe: only a saved-file run may set a process exit code.
& node "$fokmeHome\bin\fokme.js" @args
if ($PSCommandPath) { exit $LASTEXITCODE }
