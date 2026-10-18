#Requires -Version 5.1
[CmdletBinding()]
param([ValidateSet('status','start')][string]$Action='status', [string]$SessionId)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
$dataRoot=Join-Path $projectRoot '.local-data\virtual-windows'
$feature=Get-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -ErrorAction Stop
$state=[string]$feature.State
$binary=Join-Path $env:WINDIR 'System32\WindowsSandbox.exe'
$restartRequired=$state -eq 'EnablePending'
$prerequisites=Join-Path $dataRoot 'prerequisites.json'
if(Test-Path -LiteralPath $prerequisites){
 $prior=Get-Content -Raw -LiteralPath $prerequisites|ConvertFrom-Json
 $boot=(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('o')
 if($prior.restartRequired -and $prior.bootAt -eq $boot){$restartRequired=$true}
}
$available=$state -eq 'Enabled' -and -not $restartRequired -and (Test-Path -LiteralPath $binary)
$result=@{available=$available; featureState=$state; restartRequired=$restartRequired; provider='windows-sandbox'}
if($Action -eq 'status') { $result|ConvertTo-Json -Compress;exit 0 }
if(-not $available){throw 'Windows Sandbox is not ready. Enable its Windows feature and complete the required restart first.'}
if($SessionId -notmatch '^[a-f0-9]{32}$'){throw 'Invalid session identifier.'}
if(Get-Process -Name WindowsSandbox,WindowsSandboxClient -ErrorAction SilentlyContinue){throw 'A Windows Sandbox already exists. Close it yourself before starting the dedicated Work computer.'}
$session=Join-Path $dataRoot "sessions\$SessionId"
$bridge=Join-Path $session 'bridge'
$bootstrap=Join-Path $session 'bootstrap'
$workspace=Join-Path $dataRoot 'workspace'
New-Item -ItemType Directory -Path $bridge,$bootstrap,$workspace,(Join-Path $bridge 'inbox'),(Join-Path $bridge 'outbox') -Force|Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'work-windows-guest.ps1') -Destination (Join-Path $bootstrap 'guest.ps1')
$escape={param($value)[System.Security.SecurityElement]::Escape($value)}
$config=@"
<Configuration>
 <MemoryInMB>4096</MemoryInMB>
 <vGPU>Disable</vGPU>
 <Networking>Enable</Networking>
 <AudioInput>Disable</AudioInput><VideoInput>Disable</VideoInput>
 <PrinterRedirection>Disable</PrinterRedirection><ClipboardRedirection>Disable</ClipboardRedirection>
 <MappedFolders>
  <MappedFolder><HostFolder>$(& $escape $bootstrap)</HostFolder><SandboxFolder>C:\WorkBootstrap</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
  <MappedFolder><HostFolder>$(& $escape $bridge)</HostFolder><SandboxFolder>C:\WorkBridge</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  <MappedFolder><HostFolder>$(& $escape $workspace)</HostFolder><SandboxFolder>C:\WorkFiles</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
 </MappedFolders>
 <LogonCommand><Command>powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\WorkBootstrap\guest.ps1</Command></LogonCommand>
</Configuration>
"@
$configPath=Join-Path $session 'Work.wsb'
[System.IO.File]::WriteAllText($configPath,$config,(New-Object System.Text.UTF8Encoding($false)))
# Windows Sandbox is the user's interactive computer. Its RDP display must stay available.
$process=Start-Process -FilePath $binary -ArgumentList ('"'+$configPath+'"') -WindowStyle Normal -PassThru
@{pid=$process.Id;sessionId=$SessionId;workspace=$workspace;startedAt=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json -Compress
