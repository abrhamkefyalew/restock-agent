#requires -Version 5.1
<#
  One-command check for the optional Python forecast sidecar.

  Run from anywhere:

      powershell -ExecutionPolicy Bypass -File .\scripts\test-forecast.ps1

  What it does, in order:
    1. checks Docker is running
    2. enables the sidecar for this run and starts the forecast container
    3. waits for the API and the sidecar to answer
    4. sends one forecast request and prints the reply
    5. turns the sidecar back off, so the demo ends in its safe default state

  Flags:
    -KeepOn      leave the sidecar running at the end
    -RestoreOnly just turn the sidecar off and confirm the default state
#>
[CmdletBinding()]
param(
  [switch]$KeepOn,
  [switch]$RestoreOnly
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$sidecarInternal = 'http://forecast:8001'   # name the API uses inside Docker
$sidecarHost = 'http://localhost:8001'      # name this computer uses
$apiBase = 'http://localhost:4000'

function Write-Step([string]$text) {
  Write-Host ''
  Write-Host "== $text" -ForegroundColor Cyan
}

function Write-Ok([string]$text) {
  Write-Host "   OK  $text" -ForegroundColor Green
}

function Write-Bad([string]$text) {
  Write-Host "   !!  $text" -ForegroundColor Red
}

# Docker writes normal progress lines to stderr. With ErrorActionPreference
# set to Stop, PowerShell would treat those as fatal, so run Docker through
# this helper and judge it by the exit code instead.
function Invoke-Docker {
  param([string[]]$Arguments)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = & docker @Arguments 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  return [pscustomobject]@{ Code = $code; Output = $lines }
}

function Assert-Docker {
  $result = Invoke-Docker -Arguments @('info', '--format', '{{.ServerVersion}}')
  $version = ($result.Output -join ' ').Trim()
  if ($result.Code -ne 0 -or $version -notmatch '^\d+\.\d+') {
    Write-Bad 'Docker is not running. Start Docker Desktop, wait for it to finish starting, then run this again.'
    exit 1
  }
  Write-Ok "Docker engine $version"
}

function Wait-Health {
  param(
    [string]$Url,
    [int]$Tries = 60
  )
  for ($i = 0; $i -lt $Tries; $i++) {
    try {
      $body = Invoke-RestMethod $Url -TimeoutSec 5
      if ($body.status -eq 'ok') { return $body }
    } catch {
      # not ready yet
    }
    Start-Sleep -Seconds 2
  }
  return $null
}

function Stop-Sidecar {
  Write-Step 'Turning the sidecar back off'
  Remove-Item Env:FORECAST_SIDECAR_URL -ErrorAction SilentlyContinue
  Invoke-Docker -Arguments @('compose', 'stop', 'forecast') | Out-Null
  Invoke-Docker -Arguments @('compose', 'up', '-d') | Out-Null

  $health = Wait-Health -Url "$apiBase/api/health"
  if (-not $health) {
    Write-Bad 'The API did not come back in time. Run: docker compose up -d'
    exit 1
  }
  $flag = [bool]$health.config.forecast
  if ($flag) {
    Write-Bad 'The API still reports forecast=True. Run: docker compose up -d --force-recreate api'
    exit 1
  }
  Write-Ok 'Sidecar stopped, API reports forecast=False (safe default)'
}

function Invoke-SidecarCheck {
  Write-Step 'Checking Docker'
  Assert-Docker

  Write-Step 'Starting the optional sidecar'
  $env:FORECAST_SIDECAR_URL = $sidecarInternal
  $start = Invoke-Docker -Arguments @('compose', '--profile', 'forecast', 'up', '-d')
  if ($start.Code -ne 0) {
    Write-Bad 'docker compose could not start the stack. Run: docker compose --profile forecast up -d'
    $start.Output | Select-Object -Last 10 | Write-Host
    exit 1
  }
  Write-Ok 'forecast container started'

  Write-Step 'Waiting for the sidecar'
  $sidecar = Wait-Health -Url "$sidecarHost/health"
  if (-not $sidecar) {
    Write-Bad 'The sidecar did not answer on http://localhost:8001/health'
    Write-Host '   Try: docker compose logs forecast'
    exit 1
  }
  Write-Ok "Sidecar answered: $($sidecar.status) / $($sidecar.service)"

  Write-Step 'Waiting for the API'
  $api = Wait-Health -Url "$apiBase/api/health"
  if (-not $api) {
    Write-Bad 'The API did not answer on http://localhost:4000/api/health'
    Write-Host '   Try: docker logs --tail 40 1-ai-project-api-1'
    exit 1
  }
  Write-Ok "API answered: $($api.status), configured forecast=$($api.config.forecast)"

  Write-Step 'Sending one forecast request'
  $payload = @{
    sku              = 'SKU-1011'
    avgDailySales7d  = 12
    avgDailySales30d = 10
    onHand           = 40
    leadTimeDays     = 5
    history          = @(
      @{ sku = 'SKU-1011'; date = '2026-11-20'; unitsSold = 10; promotionFlag = $false }
      @{ sku = 'SKU-1011'; date = '2026-11-21'; unitsSold = 14; promotionFlag = $false }
    )
  } | ConvertTo-Json -Depth 5

  $reply = Invoke-RestMethod "$apiBase/api/forecast" -Method Post -ContentType 'application/json' -Body $payload -TimeoutSec 30

  Write-Host ''
  Write-Host '   Engine used : ' -NoNewline
  if ($reply.source -eq 'python') {
    Write-Host 'python' -ForegroundColor Green
  } else {
    Write-Host "$($reply.source) (fell back: $($reply.fallbackReason))" -ForegroundColor Yellow
  }
  Write-Host "   Daily demand   : $($reply.forecast.dailyDemand)"
  Write-Host "   Lead-time need : $($reply.forecast.leadTimeDemand)"
  Write-Host "   Stockout risk  : $($reply.forecast.stockoutRisk)"
  Write-Host ''
  Write-Host '   Full reply:' -ForegroundColor DarkGray
  $reply | ConvertTo-Json -Depth 6 | Write-Host

  if ($reply.source -eq 'python') {
    Write-Ok 'Python sidecar is working. The request above was answered by Python.'
  } else {
    Write-Bad "The request was answered by $($reply.source), not Python. The app still works; the sidecar is just not reachable."
  }

  if ($KeepOn) {
    Write-Step 'Sidecar left running (-KeepOn)'
    Write-Host '   To stop it later: powershell -ExecutionPolicy Bypass -File .\scripts\test-forecast.ps1 -RestoreOnly'
  } else {
    Stop-Sidecar
  }
}

if ($RestoreOnly) {
  Write-Step 'Restoring the safe default'
  Stop-Sidecar
  Write-Host ''
  Write-Host 'Done. The app is back to TypeScript-only forecasting.' -ForegroundColor Green
  exit 0
}

Invoke-SidecarCheck
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
