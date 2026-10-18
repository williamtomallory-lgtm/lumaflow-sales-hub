#Requires -Version 5.1
[CmdletBinding()]
param([ValidateSet('protect','unprotect')][string]$Mode='protect')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$inputValue=[Console]::In.ReadToEnd()
$entropy=[Text.Encoding]::UTF8.GetBytes('LumaFlow.Work.Credentials.v1')
if($Mode -eq 'protect'){
 $sealed=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($inputValue),$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 [Console]::Out.Write([Convert]::ToBase64String($sealed))
}else{
 $plain=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($inputValue),$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 [Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))
}
