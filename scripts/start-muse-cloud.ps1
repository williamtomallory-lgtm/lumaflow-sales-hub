#Requires -Version 5.1
[CmdletBinding()]
param([string]$NodePath)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot '.local-data\muse-cloud.json'
if (-not (Test-Path -LiteralPath $configPath)) { return }
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if ($config.enabled -ne $true) { return }
if (-not $NodePath) { $NodePath = (Get-Command node -ErrorAction Stop).Source }
function Test-MuseCloudGateway {
    try { return (Invoke-RestMethod 'http://127.0.0.1:8083/health' -TimeoutSec 2).service -eq 'lumaflow-muse-cloud' }
    catch { return $false }
}
if (Test-MuseCloudGateway) { return }
if (Get-NetTCPConnection -LocalPort 8083 -State Listen -ErrorAction SilentlyContinue) { throw 'Cloud model port 8083 is occupied by another service.' }
$logs = Join-Path $projectRoot '.local-data\logs'
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$entry = Join-Path $PSScriptRoot 'muse-cloud-proxy.mjs'
Start-Process -FilePath $NodePath -ArgumentList @('"' + $entry + '"') -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs "muse-cloud-$stamp.out.log") -RedirectStandardError (Join-Path $logs "muse-cloud-$stamp.err.log") | Out-Null
for ($i = 0; $i -lt 20; $i++) {
    if (Test-MuseCloudGateway) { return }
    Start-Sleep -Milliseconds 250
}
throw 'Muse cloud gateway did not start. See .local-data/logs.'
