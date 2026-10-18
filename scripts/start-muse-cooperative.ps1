#Requires -Version 5.1
[CmdletBinding()]
param([string]$NodePath)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$registry = Join-Path $projectRoot '.local-data\local-models.json'
if (-not (Test-Path -LiteralPath $registry)) { return }
if (-not ((Get-Content -LiteralPath $registry -Raw -Encoding UTF8 | ConvertFrom-Json) | Where-Object { $_.id -eq 'local:muse-cooperative' })) { return }
if (-not $NodePath) { $NodePath = (Get-Command node -ErrorAction Stop).Source }
function Test-CooperativeGateway {
    try { return (Invoke-RestMethod 'http://127.0.0.1:8085/health' -TimeoutSec 2).service -eq 'lumaflow-muse-cooperative' }
    catch { return $false }
}
if (Test-CooperativeGateway) { return }
if (Get-NetTCPConnection -LocalPort 8085 -State Listen -ErrorAction SilentlyContinue) { throw 'Cooperative model port 8085 is occupied by another service.' }
$logs = Join-Path $projectRoot '.local-data\logs'
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$entry = Join-Path $PSScriptRoot 'start-muse-cooperative.mjs'
Start-Process -FilePath $NodePath -ArgumentList @('"' + $entry + '"') -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs "muse-cooperative-$stamp.out.log") -RedirectStandardError (Join-Path $logs "muse-cooperative-$stamp.err.log") | Out-Null
for ($i = 0; $i -lt 20; $i++) {
    if (Test-CooperativeGateway) { return }
    Start-Sleep -Milliseconds 250
}
throw 'Cooperative model gateway did not start. See .local-data/logs.'
