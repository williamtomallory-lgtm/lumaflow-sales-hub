#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
$folder=Join-Path $projectRoot '.local-data\virtual-windows'
New-Item -ItemType Directory -Path $folder -Force|Out-Null
$boot=(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('o')
$result=Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All -NoRestart
$report=@{feature='Containers-DisposableClientVM';restartRequired=[bool]$result.RestartNeeded;bootAt=$boot;updatedAt=[DateTime]::UtcNow.ToString('o')}
$report|ConvertTo-Json -Compress|Set-Content -LiteralPath (Join-Path $folder 'prerequisites.json') -Encoding UTF8
$report|ConvertTo-Json -Compress
