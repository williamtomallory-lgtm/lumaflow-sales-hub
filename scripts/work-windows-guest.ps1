#Requires -Version 5.1
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WorkPointer {
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
 [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
 [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action,uint param,IntPtr value,uint flags);
}
'@
$bridge='C:\WorkBridge';$workspace='C:\WorkFiles'
$script:WorkBrowserTab=$null
New-Item -ItemType Directory -Path 'C:\WorkAgent','C:\WorkAgent\jobs' -Force|Out-Null
$utf8=New-Object System.Text.UTF8Encoding($false)
[void][WorkPointer]::SetThreadExecutionState([uint32]2147483651)
[void][WorkPointer]::SystemParametersInfo(17,0,[IntPtr]::Zero,0)
try {Set-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -Name InactivityTimeoutSecs -Value 0 -Type DWord -ErrorAction Stop}catch{}
function Save-Json($value,$path){
 $temporary=$path+'.tmp';[IO.File]::WriteAllText($temporary,($value|ConvertTo-Json -Depth 12 -Compress),$utf8)
 Move-Item -LiteralPath $temporary -Destination $path -Force
}
function Work-Path([string]$relative){
 if([string]::IsNullOrWhiteSpace($relative)){$relative='.'}
 $resolved=[IO.Path]::GetFullPath((Join-Path $workspace $relative))
 if($resolved -ne $workspace -and -not $resolved.StartsWith($workspace+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'File path must stay inside C:\WorkFiles.'}
 $current=$resolved
 while($current -ne $workspace -and $current.StartsWith($workspace+'\',[StringComparison]::OrdinalIgnoreCase)){
  if((Test-Path -LiteralPath $current) -and ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Linked paths cannot be used for shared work files.'}
  $current=[IO.Path]::GetDirectoryName($current)
 }
 return $resolved
}
function Open-Browser([string]$url){
 $uri=[Uri]$url;if($uri.Scheme -notin @('http','https')){throw 'Only HTTP and HTTPS pages can be opened.'}
 $edge=@('C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe','C:\Program Files\Microsoft\Edge\Application\msedge.exe')|Where-Object{Test-Path -LiteralPath $_}|Select-Object -First 1
 if(-not $edge){throw 'Microsoft Edge is not installed inside this Windows computer.'}
 $knownIds=@()
 try {$knownIds=@(Invoke-RestMethod 'http://127.0.0.1:9222/json' -TimeoutSec 2|ForEach-Object{$_}|Where-Object{$_.type -eq 'page'}|ForEach-Object{$_.id})}catch{}
 # Use an isolated in-guest browser profile; host browser accounts are never copied.
 Start-Process -FilePath $edge -ArgumentList @('--remote-debugging-port=9222','--remote-debugging-address=127.0.0.1','--user-data-dir=C:\WorkAgent\Browser','--no-first-run','--no-default-browser-check',('--app="'+$uri.AbsoluteUri+'"'))|Out-Null
 for($attempt=0;$attempt -lt 30;$attempt++){
  try {
   $tabs=@(Invoke-RestMethod 'http://127.0.0.1:9222/json' -TimeoutSec 2|ForEach-Object{$_})
   $pages=@($tabs|Where-Object{$_.type -eq 'page' -and $_.url -match '^https?://'})
   $exact=@($pages|Where-Object{([Uri]$_.url).AbsoluteUri -eq $uri.AbsoluteUri})
   $tab=$exact|Where-Object{$knownIds -notcontains $_.id}|Select-Object -First 1
   if(-not $tab){$tab=$exact|Select-Object -First 1}
   $newPages=@($pages|Where-Object{$knownIds -notcontains $_.id})
   if(-not $tab){$tab=$newPages|Where-Object{([Uri]$_.url).GetLeftPart([UriPartial]::Authority) -eq $uri.GetLeftPart([UriPartial]::Authority)}|Select-Object -First 1}
   if(-not $tab -and $newPages.Count -eq 1){$tab=$newPages[0]}
   if($tab){$script:WorkBrowserTab=$tab.id;return @{opened=$true;url=$tab.url}}
  }catch{}
  Start-Sleep -Milliseconds 300
 }
 throw 'The browser has not confirmed the requested page. Inspect its screen before retrying.'
}
function Browser-Snapshot {
 $tabs=@(Invoke-RestMethod 'http://127.0.0.1:9222/json' -TimeoutSec 5|ForEach-Object{$_}|Where-Object{$_.type -eq 'page' -and $_.url -match '^https?://'})
 $tab=$tabs|Where-Object{$_.id -eq $script:WorkBrowserTab}|Select-Object -First 1
 if(-not $tab){$tab=$tabs|Select-Object -First 1};if(-not $tab){throw 'Open a page in the Windows browser first.'}
 $socket=New-Object System.Net.WebSockets.ClientWebSocket
 $cancel=New-Object Threading.CancellationTokenSource(12000)
 try {
  [void]$socket.ConnectAsync([Uri]$tab.webSocketDebuggerUrl,$cancel.Token).GetAwaiter().GetResult()
  $expression='JSON.stringify({title:document.title,url:location.href,text:(document.body?.innerText||"").slice(0,12000),elements:Array.from(document.querySelectorAll("input:not([type=hidden]):not([type=password]),button,select,textarea,a[href]")).map(e=>{const b=e.getBoundingClientRect();return {tag:e.tagName.toLowerCase(),type:e.type||"",name:e.name||"",label:(e.labels?.[0]?.innerText||e.getAttribute("aria-label")||e.innerText||e.name||e.id||"").trim().slice(0,160),x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2),width:Math.round(b.width),height:Math.round(b.height),checked:e.checked===true,disabled:e.disabled===true};}).filter(e=>e.width>0&&e.height>0).slice(0,60)})'
  $bytes=$utf8.GetBytes((@{id=1;method='Runtime.evaluate';params=@{expression=$expression;returnByValue=$true}}|ConvertTo-Json -Depth 6 -Compress))
  [void]$socket.SendAsync((New-Object 'ArraySegment[byte]' -ArgumentList @(,$bytes)),[Net.WebSockets.WebSocketMessageType]::Text,$true,$cancel.Token).GetAwaiter().GetResult()
  $buffer=New-Object byte[] 65536
  do {
   $stream=New-Object IO.MemoryStream
   try {
    do {$received=$socket.ReceiveAsync((New-Object 'ArraySegment[byte]' -ArgumentList @(,$buffer)),$cancel.Token).GetAwaiter().GetResult();$stream.Write($buffer,0,$received.Count)}while(-not $received.EndOfMessage)
    $answer=$utf8.GetString($stream.ToArray())|ConvertFrom-Json
   }finally{$stream.Dispose()}
  }while($answer.id -ne 1)
  if($answer.error){throw $answer.error.message}
  return ($answer.result.result.value|ConvertFrom-Json)
 }finally{$socket.Dispose();$cancel.Dispose()}
}
function Get-WorkBrowserTab {
 $tabs=@(Invoke-RestMethod 'http://127.0.0.1:9222/json' -TimeoutSec 2|ForEach-Object{$_}|Where-Object{$_.type -eq 'page' -and $_.url -match '^https?://'})
 $tab=$tabs|Where-Object{$_.id -eq $script:WorkBrowserTab}|Select-Object -First 1
 if(-not $tab){$tab=$tabs|Select-Object -First 1}
 if(-not $tab){throw 'Open a page in the Work browser first.'}
 return $tab
}
# Browser frames and input share one CDP target. Desktop pixels and desktop
# coordinates are never used by the user-facing browser surface.
function Invoke-WorkBrowser($tab,$commands) {
 $socket=New-Object System.Net.WebSockets.ClientWebSocket
 $cancel=New-Object Threading.CancellationTokenSource(8000)
 try {
  [void]$socket.ConnectAsync([Uri]$tab.webSocketDebuggerUrl,$cancel.Token).GetAwaiter().GetResult()
  $buffer=New-Object byte[] 65536;$id=0
  foreach($command in $commands){
   $id++
   $bytes=$utf8.GetBytes((@{id=$id;method=$command.method;params=$command.params}|ConvertTo-Json -Depth 12 -Compress))
   [void]$socket.SendAsync((New-Object 'ArraySegment[byte]' -ArgumentList @(,$bytes)),[Net.WebSockets.WebSocketMessageType]::Text,$true,$cancel.Token).GetAwaiter().GetResult()
   do {
    $stream=New-Object IO.MemoryStream
    try {
     do {$received=$socket.ReceiveAsync((New-Object 'ArraySegment[byte]' -ArgumentList @(,$buffer)),$cancel.Token).GetAwaiter().GetResult();if($received.MessageType -eq [Net.WebSockets.WebSocketMessageType]::Close){throw 'Browser connection closed.'};$stream.Write($buffer,0,$received.Count)}while(-not $received.EndOfMessage)
     $answer=$utf8.GetString($stream.ToArray())|ConvertFrom-Json
    }finally{$stream.Dispose()}
   }while($answer.id -ne $id)
   if($answer.error){throw $answer.error.message}
   Write-Output $answer.result
  }
 }finally{$socket.Dispose();$cancel.Dispose()}
}
function Save-BrowserFrame {
 $tab=Get-WorkBrowserTab
 $answers=@(Invoke-WorkBrowser $tab @(
  @{method='Runtime.evaluate';params=@{expression='JSON.stringify({width:innerWidth,height:innerHeight,url:location.href,title:document.title})';returnByValue=$true}},
  @{method='Page.captureScreenshot';params=@{format='jpeg';quality=80;fromSurface=$true;captureBeyondViewport=$false}}
 ))
 $view=$answers[0].result.value|ConvertFrom-Json
 if($view.width -le 0 -or $view.height -le 0){throw 'Browser viewport is unavailable.'}
 $frame=[Convert]::FromBase64String($answers[1].data)
 [IO.File]::WriteAllBytes((Join-Path $bridge 'browser.tmp.jpg'),$frame)
 Move-Item -LiteralPath (Join-Path $bridge 'browser.tmp.jpg') -Destination (Join-Path $bridge 'browser.jpg') -Force
 # Capture dimensions are CSS pixels, matching Input.dispatchMouseEvent.
 Save-Json @{lastSeen=[DateTime]::UtcNow.ToString('o');tabId=$tab.id;width=$view.width;height=$view.height;url=$view.url;title=$view.title} (Join-Path $bridge 'browser.json')
}
function Browser-Input($request) {
 $tab=Get-WorkBrowserTab
 if($request.tabId -and $request.tabId -ne $tab.id){throw 'The browser tab changed. Wait for the current page before interacting.'}
 $commands=@()
 switch($request.action){
  'click' {
   $view=@(Invoke-WorkBrowser $tab @(@{method='Runtime.evaluate';params=@{expression='JSON.stringify({width:innerWidth,height:innerHeight})';returnByValue=$true}}))[0].result.value|ConvertFrom-Json
   if($request.x -lt 0 -or $request.y -lt 0 -or $request.x -ge $view.width -or $request.y -ge $view.height){throw 'Click is outside the browser viewport.'}
   $commands=@(@{method='Input.dispatchMouseEvent';params=@{type='mousePressed';x=$request.x;y=$request.y;button='left';clickCount=1}},@{method='Input.dispatchMouseEvent';params=@{type='mouseReleased';x=$request.x;y=$request.y;button='left';clickCount=1}})
  }
  'scroll' {$commands=@(@{method='Input.dispatchMouseEvent';params=@{type='mouseWheel';x=0;y=0;deltaX=$request.deltaX;deltaY=$request.deltaY}})}
  'type' {if($request.defaultClipboard){[Windows.Forms.Clipboard]::SetText([string]$request.text)};$commands=@(@{method='Input.insertText';params=@{text=[string]$request.text}})}
  'key' {
   if($request.key -eq 'CTRL+L'){return @{addressBar=$true}}
   if($request.key -eq 'CTRL+V'){$commands=@(@{method='Input.insertText';params=@{text=[string][Windows.Forms.Clipboard]::GetText()}})}
   elseif($request.key -eq 'CTRL+C'){
    $selection=@(Invoke-WorkBrowser $tab @(@{method='Runtime.evaluate';params=@{expression='(()=>{const e=document.activeElement;return e&&typeof e.selectionStart==="number"?e.value.slice(e.selectionStart,e.selectionEnd):String(window.getSelection()||"")})()';returnByValue=$true}}))[0].result.value
    if($selection){[Windows.Forms.Clipboard]::SetText([string]$selection)}
    return @{copied=$true;surface='browser'}
   }
   elseif($request.key -eq 'CTRL+A'){
    $code=([string]$request.key).Substring(5).ToLowerInvariant()
    $commands=@(@{method='Input.dispatchKeyEvent';params=@{type='rawKeyDown';key=$code;code=('Key'+$code.ToUpperInvariant());windowsVirtualKeyCode=[int][char]$code.ToUpperInvariant();modifiers=2}},@{method='Input.dispatchKeyEvent';params=@{type='keyUp';key=$code;modifiers=2}})
   }else{
    $keys=@{'ENTER'=@('Enter',13);'TAB'=@('Tab',9);'ESC'=@('Escape',27);'BACKSPACE'=@('Backspace',8);'ARROWUP'=@('ArrowUp',38);'ARROWDOWN'=@('ArrowDown',40);'ARROWLEFT'=@('ArrowLeft',37);'ARROWRIGHT'=@('ArrowRight',39);'DELETE'=@('Delete',46)}
    if(-not $keys.ContainsKey([string]$request.key)){throw 'Unsupported browser key.'}
    $key=$keys[[string]$request.key]
    $commands=@(@{method='Input.dispatchKeyEvent';params=@{type='keyDown';key=$key[0];code=$key[0];windowsVirtualKeyCode=$key[1]}},@{method='Input.dispatchKeyEvent';params=@{type='keyUp';key=$key[0];code=$key[0];windowsVirtualKeyCode=$key[1]}})
   }
  }
 }
 if(-not $commands.Count){throw 'Unsupported browser input.'}
 $null=Invoke-WorkBrowser $tab $commands
 return @{sent=$true;surface='browser';tabId=$tab.id}
}
function Perform($request){
 if($request.surface -eq 'browser' -and $request.action -in @('click','type','key','scroll')){return Browser-Input $request}
 switch($request.action){
  'browser_open' {return Open-Browser $request.url}
  'browser_snapshot' {return Browser-Snapshot}
  'click' {
   $bounds=[Windows.Forms.SystemInformation]::VirtualScreen
   if($request.x -lt 0 -or $request.y -lt 0 -or $request.x -ge $bounds.Width -or $request.y -ge $bounds.Height){throw 'Click is outside the guest screen.'}
   [WorkPointer]::SetCursorPos([int]$request.x+$bounds.Left,[int]$request.y+$bounds.Top)|Out-Null
   [WorkPointer]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[WorkPointer]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
   return @{clicked=$true}
  }
  'type' {[Windows.Forms.Clipboard]::SetText([string]$request.text);[Windows.Forms.SendKeys]::SendWait('^v');return @{typed=$true}}
  'key' {
   $keys=@{'ENTER'='{ENTER}';'TAB'='{TAB}';'ESC'='{ESC}';'CTRL+L'='^l';'CTRL+A'='^a';'CTRL+C'='^c';'CTRL+V'='^v';'BACKSPACE'='{BACKSPACE}';'ARROWUP'='{UP}';'ARROWDOWN'='{DOWN}';'ARROWLEFT'='{LEFT}';'ARROWRIGHT'='{RIGHT}';'DELETE'='{DELETE}'}
   if(-not $keys.ContainsKey([string]$request.key)){throw 'Unsupported key.'}
   [Windows.Forms.SendKeys]::SendWait($keys[[string]$request.key]);return @{pressed=$true}
  }
  'read_file' {$path=Work-Path $request.path;$content=[IO.File]::ReadAllText($path);return @{path=$path;content=$content.Substring(0,[Math]::Min(16000,$content.Length));fileSha256=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()}}
  'write_file' {$path=Work-Path $request.path;[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))|Out-Null;[IO.File]::WriteAllText($path,[string]$request.content,$utf8);return @{path=$path;bytes=(Get-Item -LiteralPath $path).Length;fileSha256=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()}}
  'list_files' {return @{files=@(Get-ChildItem -LiteralPath (Work-Path $request.path)|Select-Object -First 100 Name,Length,PSIsContainer)}}
  'command' {
   $info=New-Object Diagnostics.ProcessStartInfo
   $info.FileName='powershell.exe';$info.Arguments='-NoProfile -NonInteractive -EncodedCommand '+[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes([string]$request.command))
   $info.WorkingDirectory=$workspace;$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
   $p=[Diagnostics.Process]::Start($info);$out=$p.StandardOutput.ReadToEndAsync();$err=$p.StandardError.ReadToEndAsync()
   try {
    if(-not $p.WaitForExit(25000)){$p.Kill();throw 'Guest command exceeded 25 seconds.'}
    [void][Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]@($out,$err),1500)
    $outComplete=$out.Status -eq [Threading.Tasks.TaskStatus]::RanToCompletion
    $errComplete=$err.Status -eq [Threading.Tasks.TaskStatus]::RanToCompletion
    $stdout=if($outComplete){[string]$out.Result}else{''};$stderr=if($errComplete){[string]$err.Result}else{''}
    return @{exitCode=$p.ExitCode;stdout=$stdout.Substring(0,[Math]::Min(16000,$stdout.Length));stderr=$stderr.Substring(0,[Math]::Min(4000,$stderr.Length));stdoutComplete=$outComplete;stderrComplete=$errComplete;computer=$env:COMPUTERNAME}
   }finally{try{$p.StandardOutput.Close()}catch{};try{$p.StandardError.Close()}catch{};$p.Dispose()}
  }
  default {throw 'Unsupported Windows computer action.'}
 }
}
$lastFrame=[DateTime]::MinValue
while($true){
 try {
  $bounds=[Windows.Forms.SystemInformation]::VirtualScreen
  if(([DateTime]::UtcNow-$lastFrame).TotalSeconds -ge 1){
   try {
    $bitmap=New-Object Drawing.Bitmap($bounds.Width,$bounds.Height);$graphics=[Drawing.Graphics]::FromImage($bitmap)
    try {$graphics.CopyFromScreen($bounds.Left,$bounds.Top,0,0,$bounds.Size);$bitmap.Save((Join-Path $bridge 'screen.tmp.jpg'),[Drawing.Imaging.ImageFormat]::Jpeg)}finally{$graphics.Dispose();$bitmap.Dispose()}
    Move-Item -LiteralPath (Join-Path $bridge 'screen.tmp.jpg') -Destination (Join-Path $bridge 'screen.jpg') -Force
    Save-Json @{protocolVersion=3;lastSeen=[DateTime]::UtcNow.ToString('o');computer=$env:COMPUTERNAME;screen=@{width=$bounds.Width;height=$bounds.Height};workspace=$workspace} (Join-Path $bridge 'heartbeat.json')
    Remove-Item -LiteralPath (Join-Path $bridge 'guest-error.json') -Force -ErrorAction SilentlyContinue
   }catch{Save-Json @{error=$_.Exception.Message;lastSeen=[DateTime]::UtcNow.ToString('o')} (Join-Path $bridge 'guest-error.json')}
   try {Save-BrowserFrame}catch{Remove-Item -LiteralPath (Join-Path $bridge 'browser.json') -Force -ErrorAction SilentlyContinue}
   $lastFrame=[DateTime]::UtcNow
  }
  foreach($file in @(Get-ChildItem -LiteralPath (Join-Path $bridge 'inbox') -Filter '*.json'|Select-Object -First 8)){
   if($file.BaseName -notmatch '^[a-f0-9]{32}$'){continue}
   $request=Get-Content -Raw -Encoding UTF8 -LiteralPath $file.FullName|ConvertFrom-Json
   try {
    if([DateTimeOffset]::UtcNow -gt [DateTimeOffset]::Parse([string]$request.expiresAt).ToUniversalTime()){throw 'Request expired before execution.'}
    if($request.action -notin @('browser_snapshot','read_file','list_files')){
     $controlPath=Join-Path $bridge 'control.json';$mode='agent'
     if(Test-Path -LiteralPath $controlPath){$mode=[string](Get-Content -Raw -Encoding UTF8 -LiteralPath $controlPath|ConvertFrom-Json).mode}
     $actor=if($request.actor){[string]$request.actor}else{'agent'}
     if(($actor -eq 'agent' -and $mode -ne 'agent') -or ($actor -eq 'user' -and $mode -ne 'user')){throw 'Computer control changed before this action started.'}
    }
    $output=Perform $request;$result=@{id=$file.BaseName;ok=$true;action=$request.action;output=$output;computer=$env:COMPUTERNAME}
   }catch{$result=@{id=$file.BaseName;ok=$false;action=$request.action;error=$_.Exception.Message}}
   Save-Json $result (Join-Path $bridge ('outbox\'+$file.Name))
   Remove-Item -LiteralPath $file.FullName -Force
  }
 }catch{try{Save-Json @{error=$_.Exception.Message;lastSeen=[DateTime]::UtcNow.ToString('o')} (Join-Path $bridge 'guest-error.json')}catch{}}
 Start-Sleep -Milliseconds 200
}
