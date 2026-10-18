#Requires -Version 5.1
[CmdletBinding()]
param(
    [switch]$Start,
    [switch]$SkipRuntime
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $projectRoot 'config\muse-glimmer-iq2-xxs.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json

# These values are pinned independently of the editable display metadata in the
# manifest.  A changed source or weight can therefore never be downloaded by
# accident during a deployment.
$expectedRevision = '41bbbd5e5a815ad2274f9a123b80777eb462c8d2'
$expectedModelBytes = 7955169408
$expectedModelSha256 = '2e45e0543b9fb9a724763966e4ed3198f74d7071f68ce2473285f381e9c99739'
$expectedRuntimeVersion = 'b11635'
$expectedRuntimeBytes = 266565529
$expectedRuntimeSha256 = '5966ee9a338b8095dada51b780b564ff43f062dd81add1747f5932a64cb37bc2'
$expectedCudartBytes = 391443627
$expectedCudartSha256 = '8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6'

if ($manifest.weights.revision -ne $expectedRevision -or
    $manifest.weights.bytes -ne $expectedModelBytes -or
    $manifest.weights.sha256 -ne $expectedModelSha256 -or
    $manifest.runtimePackage.version -ne $expectedRuntimeVersion -or
    $manifest.runtimePackage.binaryZip.bytes -ne $expectedRuntimeBytes -or
    $manifest.runtimePackage.binaryZip.sha256 -ne $expectedRuntimeSha256 -or
    $manifest.runtimePackage.cudartZip.bytes -ne $expectedCudartBytes -or
    $manifest.runtimePackage.cudartZip.sha256 -ne $expectedCudartSha256) {
    throw 'The Muse manifest does not match the pinned IQ2_XXS and CUDA 12.4 runtime artifacts.'
}

$weightsDir = Join-Path $projectRoot '.local-data\models\Muse-Glimmer-30B-IQ2_XXS'
$modelPath = Join-Path $weightsDir 'Muse-Glimmer-30B-IQ2_XXS.gguf'
$runtimeDir = Join-Path $projectRoot '.local-runtime\muse-llama'
$runtimeZip = Join-Path $runtimeDir 'llama-b11635-bin-win-cuda-12.4-x64.zip'
$cudartZip = Join-Path $runtimeDir 'cudart-llama-bin-win-cuda-12.4-x64.zip'
$runtimeBin = Join-Path $runtimeDir 'bin'
$binary = Join-Path $runtimeBin 'llama-server.exe'
$defaultModelUrl = "https://huggingface.co/NANI-Nithin/Muse-Glimmer-30B-GGUF/resolve/$expectedRevision/Muse-Glimmer-30B-IQ2_XXS.gguf"
$modelUrl = $defaultModelUrl
$overrideModelUrl = [string]$env:MUSE_MODEL_URL_OVERRIDE
if (-not [string]::IsNullOrWhiteSpace($overrideModelUrl)) {
    $overrideModelUrl = $overrideModelUrl.Trim()
    if (-not $overrideModelUrl.StartsWith('https://us.aws.cdn.hf.co/', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'MUSE_MODEL_URL_OVERRIDE must be a signed Hugging Face CDN URL.'
    }
    $modelUrl = $overrideModelUrl
}
$releaseBase = "https://github.com/ggml-org/llama.cpp/releases/download/$expectedRuntimeVersion"

New-Item -ItemType Directory -Path $weightsDir, $runtimeDir, $runtimeBin -Force | Out-Null

function Assert-File([string]$Path, [Int64]$Bytes, [string]$Sha256) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing artifact: $Path" }
    $item = Get-Item -LiteralPath $Path
    if ($item.Length -ne $Bytes) { throw "Unexpected size for $($Path): $($item.Length), expected $Bytes." }
    $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $Sha256.ToLowerInvariant()) { throw "SHA256 mismatch for $($Path): $actual" }
}

function Download-Verified([string]$Url, [string]$Path, [Int64]$Bytes, [string]$Sha256) {
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
        Assert-File $Path $Bytes $Sha256
        Write-Host "Verified: $(Split-Path $Path -Leaf)"
        return
    }
    $partial = "$Path.partial"
    if (Test-Path -LiteralPath $partial -PathType Leaf) {
        $partialLength = (Get-Item -LiteralPath $partial).Length
        if ($partialLength -gt $Bytes) { throw "Partial artifact is larger than expected; it was kept for inspection: $partial" }
        if ($partialLength -eq $Bytes) {
            Assert-File $partial $Bytes $Sha256
            Move-Item -LiteralPath $partial -Destination $Path
            Write-Host "Verified resumed artifact: $(Split-Path $Path -Leaf)"
            return
        }
    }
    & curl.exe --fail --location --retry 3 --retry-delay 5 --connect-timeout 30 --max-time 14400 --speed-time 60 --speed-limit 1024 --continue-at - --output $partial $Url
    if ($LASTEXITCODE -ne 0) { throw "Download incomplete; rerun to resume: $partial" }
    Assert-File $partial $Bytes $Sha256
    Move-Item -LiteralPath $partial -Destination $Path
    Write-Host "Downloaded and verified: $(Split-Path $Path -Leaf)"
}

Download-Verified $modelUrl $modelPath $expectedModelBytes $expectedModelSha256

if (-not $SkipRuntime) {
    Download-Verified "$releaseBase/llama-b11635-bin-win-cuda-12.4-x64.zip" $runtimeZip $expectedRuntimeBytes $expectedRuntimeSha256
    Download-Verified "$releaseBase/cudart-llama-bin-win-cuda-12.4-x64.zip" $cudartZip $expectedCudartBytes $expectedCudartSha256
    if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
        Expand-Archive -LiteralPath $runtimeZip -DestinationPath $runtimeBin -Force
        Expand-Archive -LiteralPath $cudartZip -DestinationPath $runtimeBin -Force
    }
    if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) { throw 'llama-server.exe was not present after extracting the pinned CUDA 12 runtime.' }
    & $binary --version
    if ($LASTEXITCODE -ne 0) { throw 'The pinned Muse llama.cpp runtime could not execute.' }
}

# Keep the server-owned registry additive: existing Bonsai, Strata, and other
# local profiles remain selectable.  This file is local deployment state and is
# intentionally ignored by Git.
$registryPath = Join-Path $projectRoot '.local-data\local-models.json'
$existing = @()
if (Test-Path -LiteralPath $registryPath -PathType Leaf) {
    $parsed = Get-Content -LiteralPath $registryPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($null -ne $parsed) { $existing = @($parsed) }
}
$entry = [ordered]@{
    id = 'local:muse-glimmer-iq2-xxs'
    label = 'Muse Glimmer 30B IQ2_XXS (experimental)'
    model = 'muse-glimmer-30b-iq2-xxs'
    baseURL = 'http://127.0.0.1:8082/v1'
    backend = 'openai-compatible'
    description = 'Muse Glimmer 30B IQ2_XXS text-only GGUF; local experimental endpoint; tool calling requires acceptance.'
    family = 'Muse Glimmer'
    parameterSizeB = 30
    contextTokens = 16384
    maxOutputTokens = 4096
    runtime = 'llama-cpp'
    installationStatus = if ($SkipRuntime) { 'not-downloaded' } else { 'ready' }
}
$merged = @($existing | Where-Object { $_.id -ne $entry.id }) + [pscustomobject]$entry
$registryTemp = "$registryPath.tmp"
ConvertTo-Json -InputObject @($merged) -Depth 8 | Set-Content -LiteralPath $registryTemp -Encoding UTF8
Move-Item -LiteralPath $registryTemp -Destination $registryPath -Force
Write-Host "Registered $($entry.id) at $($entry.baseURL)"

# Make the profile visible to the local model menu without changing the
# selected/default model.  Only this allowlist line is touched; credentials
# and every other environment setting remain byte-for-byte unchanged.
$envPath = Join-Path $projectRoot '.env.local'
if (Test-Path -LiteralPath $envPath -PathType Leaf) {
    $lines = @(Get-Content -LiteralPath $envPath -Encoding UTF8)
    $found = $false
    $updated = foreach ($line in $lines) {
        if ($line -match '^LLM_VISIBLE_PROFILES=(.*)$') {
            $found = $true
            $prefix = 'LLM_VISIBLE_PROFILES='
            $value = $Matches[1].Trim().Trim('"').Trim("'")
            $ids = @($value -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
            if ($ids -notcontains $entry.id) { $ids += $entry.id }
            $prefix + ($ids -join ',')
        } else { $line }
    }
    if (-not $found) { $updated += "LLM_VISIBLE_PROFILES=$($entry.id)" }
    $envTemp = "$envPath.muse.tmp"
    $updated | Set-Content -LiteralPath $envTemp -Encoding UTF8
    Move-Item -LiteralPath $envTemp -Destination $envPath -Force
    Write-Host "Added $($entry.id) to LLM_VISIBLE_PROFILES; the website must restart to reload .env.local."
}

if ($Start) {
    if ($SkipRuntime) { throw 'Cannot start Muse when -SkipRuntime was supplied.' }
    & (Join-Path $PSScriptRoot 'manage-local-model.ps1') -Profile muse -TimeoutSeconds 300
}
