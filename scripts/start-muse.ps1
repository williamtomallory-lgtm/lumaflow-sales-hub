#Requires -Version 5.1
[CmdletBinding()]
param(
    [switch]$NoWait,
    [switch]$Restart,
    [ValidateSet(8192, 16384, 32768)]
    [int]$ContextTokens = 16384,
    [ValidateRange(1, 2)]
    [int]$ParallelSlots = 2,
    [ValidateRange(1, 600)]
    [int]$TimeoutSeconds = 300
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $projectRoot '.local-runtime\muse-llama'
$binary = Join-Path $runtime 'bin\llama-server.exe'
$model = Join-Path $projectRoot '.local-data\models\Muse-Glimmer-30B-IQ2_XXS\Muse-Glimmer-30B-IQ2_XXS.gguf'
$url = 'http://127.0.0.1:8082'
$alias = 'muse-glimmer-30b-iq2-xxs'
$expectedBytes = 7955169408
$expectedSha256 = '2e45e0543b9fb9a724763966e4ed3198f74d7071f68ce2473285f381e9c99739'
$chatTemplateKwargs = '"{\"reasoning_strength\":\"low\"}"'

if (-not (Test-Path -LiteralPath $binary -PathType Leaf) -or -not (Test-Path -LiteralPath $model -PathType Leaf)) {
    throw 'Muse IQ2_XXS is not installed. Run ./scripts/setup-muse.ps1 first.'
}
$modelItem = Get-Item -LiteralPath $model
if ($modelItem.Length -ne $expectedBytes) { throw "Unexpected Muse weight size: $($modelItem.Length)." }
if ((Get-FileHash -LiteralPath $model -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedSha256) {
    throw 'Muse IQ2_XXS weight SHA256 verification failed; the file was not executed.'
}

$arguments = @(
    '--model', ('"' + $model + '"'), '--alias', $alias,
    '--host', '127.0.0.1', '--port', '8082', '--no-webui',
    '-ngl', '99', '-c', "$($ContextTokens * $ParallelSlots)", '-np', "$ParallelSlots", '-b', '256', '-ub', '128',
    '--threads', '8', '--threads-batch', '8', '--flash-attn', 'on',
    '--cache-type-k', 'q4_0', '--cache-type-v', 'q4_0', '--jinja',
    '--chat-template-kwargs', $chatTemplateKwargs,
    '--temp', '1.0', '--top-p', '0.95', '--top-k', '64'
)

function Test-MuseReady {
    try {
        $health = Invoke-RestMethod "$url/health" -TimeoutSec 3
        $models = Invoke-RestMethod "$url/v1/models" -TimeoutSec 3
        $slots = @(Invoke-RestMethod "$url/slots" -TimeoutSec 3)
        return $health.status -eq 'ok' -and @($models.data.id) -contains $alias `
            -and $slots.Count -eq $ParallelSlots -and @($slots | Where-Object { $_.n_ctx -ne $ContextTokens }).Count -eq 0
    } catch { return $false }
}

$listener = Get-NetTCPConnection -LocalPort 8082 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" -ErrorAction Stop
    if ($owner.ExecutablePath -ne $binary) { throw 'Port 8082 is occupied by an unrelated application; it was left running.' }
    if ((Test-MuseReady) -and -not $Restart) { Write-Host "Muse IQ2_XXS ready: $url (existing service, context=$ContextTokens)"; return }
    if (-not $Restart) { throw 'Port 8082 is serving Muse with different context settings. Retry with -Restart when it is idle.' }
    $slots = @(Invoke-RestMethod "$url/slots" -TimeoutSec 3)
    if ($slots | Where-Object { $_.is_processing }) { throw 'Muse is processing a request. Retry after it finishes; no request was interrupted.' }
    Stop-Process -Id $listener.OwningProcess -Force
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        if (-not (Get-NetTCPConnection -LocalPort 8082 -State Listen -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 250
    }
    if (Get-NetTCPConnection -LocalPort 8082 -State Listen -ErrorAction SilentlyContinue) { throw 'Port 8082 was not released.' }
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$process = Start-Process -FilePath $binary -ArgumentList $arguments -WorkingDirectory $runtime `
    -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtime "server-$stamp.out.log") `
    -RedirectStandardError (Join-Path $runtime "server-$stamp.err.log") -PassThru
Write-Host "Muse IQ2_XXS loading, PID $($process.Id). Logs: $runtime"
if ($NoWait) { return }

for ($attempt = 0; $attempt -lt $TimeoutSeconds; $attempt++) {
    if (Test-MuseReady) {
        Write-Host "Muse IQ2_XXS ready: $url/v1; model=$alias; context=$ContextTokens per slot; slots=$ParallelSlots; text-only"
        return
    }
    if ($process.HasExited) { throw "Muse exited with code $($process.ExitCode). Check logs in $runtime" }
    Start-Sleep -Seconds 1
}
throw "Muse did not become ready within $TimeoutSeconds seconds. Check logs in $runtime"
