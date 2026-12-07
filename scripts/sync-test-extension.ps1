param(
  [Parameter(Mandatory=$true)][string]$SourceDir,
  [Parameter(Mandatory=$true)][string]$ExpectedUserDataDir,
  [Parameter(Mandatory=$true)][string]$ExpectedProfileDirectory,
  [Parameter(Mandatory=$true)][string]$BridgeExtensionId,
  [Parameter(Mandatory=$true)][string]$ExpectedVersion,
  [int]$DebugPort = 9225
)

$ErrorActionPreference = 'Stop'

function Get-ChromeArguments([string]$commandLine) {
  if (!('BridgeChromeArgvParser' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BridgeChromeArgvParser {
  [DllImport("shell32.dll", SetLastError=true)] public static extern IntPtr CommandLineToArgvW([MarshalAs(UnmanagedType.LPWStr)] string commandLine, out int argc);
  [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr handle);
}
'@
  }
  $count = 0
  $pointer = [BridgeChromeArgvParser]::CommandLineToArgvW($commandLine, [ref]$count)
  $result = [System.Collections.Generic.List[string]]::new()
  try {
    for ($index = 0; $index -lt $count; $index++) {
      $item = [Runtime.InteropServices.Marshal]::ReadIntPtr($pointer, $index * [IntPtr]::Size)
      $result.Add([Runtime.InteropServices.Marshal]::PtrToStringUni($item))
    }
  } finally { [void][BridgeChromeArgvParser]::LocalFree($pointer) }
  return ,$result.ToArray()
}

function Get-ArgumentValue([string[]]$arguments, [string]$name) {
  $prefix = "--$name="
  for ($index = 0; $index -lt $arguments.Length; $index++) {
    if ($arguments[$index].StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
      return $arguments[$index].Substring($prefix.Length)
    }
    if ($arguments[$index] -ieq "--$name" -and $index + 1 -lt $arguments.Length) {
      return $arguments[$index + 1]
    }
  }
  return ''
}

function Invoke-CdpEvaluation($socket, [int]$id, [string]$expression) {
  $request = @{ id = $id; method = 'Runtime.evaluate'; params = @{ expression = $expression; returnByValue = $true } } |
    ConvertTo-Json -Depth 8 -Compress
  $sendBytes = [Text.Encoding]::UTF8.GetBytes($request)
  $socket.SendAsync([ArraySegment[byte]]::new($sendBytes), [System.Net.WebSockets.WebSocketMessageType]::Text,
    $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
  $buffer = New-Object byte[] 65536
  $response = $null
  $deadline = [DateTime]::UtcNow.AddSeconds(8)
  while ([DateTime]::UtcNow -lt $deadline) {
    $builder = [Text.StringBuilder]::new()
  do {
    $result = $socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), [Threading.CancellationToken]::None).GetAwaiter().GetResult()
    [void]$builder.Append([Text.Encoding]::UTF8.GetString($buffer, 0, $result.Count))
  } while (!$result.EndOfMessage)
    $message = $builder.ToString() | ConvertFrom-Json
    if ($message.id -eq $id) { $response = $message; break }
  }
  if (!$response) { throw 'Chrome did not answer the extension check over CDP within 8 seconds.' }
  if ($response.error) { throw 'Chrome rejected the read-only extension check.' }
  return $response.result.result.value
}

if ($BridgeExtensionId -notmatch '^[a-p]{32}$') { throw 'Bridge extension ID must be 32 lowercase Chromium ID characters.' }
$source = (Resolve-Path -LiteralPath $SourceDir).ProviderPath
$userData = [IO.Path]::GetFullPath($ExpectedUserDataDir).TrimEnd('\')
$expectedProfile = [IO.Path]::GetFullPath((Join-Path $userData $ExpectedProfileDirectory)).TrimEnd('\')
$manifestPath = Join-Path $source 'manifest.json'
if (!(Test-Path -LiteralPath $manifestPath)) { throw 'Source package manifest is missing.' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.name -ne 'Stremio Migaku Bridge' -or $manifest.version -ne $ExpectedVersion) { throw 'Source package name/version mismatch.' }
if ($manifest.key -or $manifest.update_url) { throw 'Refusing a source package pinned to an extension ID or private update service.' }
if (@($manifest.permissions) -contains 'debugger' -or @($manifest.permissions) -contains 'nativeMessaging') {
  throw 'Refusing a source package with prohibited debugger or Native Messaging permissions.'
}

$listener = Get-NetTCPConnection -State Listen -LocalPort $DebugPort -ErrorAction Stop | Select-Object -First 1
if (!$listener) { throw "No existing Chrome CDP listener is available on port $DebugPort; this script never launches Chrome." }
$browserProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
if (!$browserProcess -or $browserProcess.Name -ne 'chrome.exe') { throw 'The selected CDP port is not owned by Chrome.' }
$arguments = Get-ChromeArguments ([string]$browserProcess.CommandLine)
if (($arguments | Where-Object { $_ -like '--type=*' }).Count -gt 0) { throw 'CDP listener is not owned by the Chrome browser process.' }
$actualUserData = Get-ArgumentValue $arguments 'user-data-dir'
if (!$actualUserData -or [IO.Path]::GetFullPath($actualUserData).TrimEnd('\') -ine $userData) {
  throw 'The running Chrome user-data directory does not match the explicitly selected profile.'
}
$actualProfile = Get-ArgumentValue $arguments 'profile-directory'
if (!$actualProfile) { $actualProfile = 'Default' }
if ($actualProfile -ine $ExpectedProfileDirectory) { throw 'The running Chrome profile directory does not match the explicitly selected profile.' }

$versionInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$DebugPort/json/version" -TimeoutSec 3
if ($versionInfo.Browser -notmatch '^Chrome/') { throw 'The selected CDP endpoint is not Google Chrome.' }
$extensionTargets = Invoke-RestMethod -Uri "http://127.0.0.1:$DebugPort/json/list" -TimeoutSec 3
$extensionTab = $null
foreach ($candidate in $extensionTargets) {
  if ($candidate.type -eq 'page' -and $candidate.url -eq 'chrome://extensions/') {
    $extensionTab = $candidate
    break
  }
}
if (!$extensionTab) { throw 'Open the standard Extensions tab in the selected profile first; this script will not navigate or open tabs.' }
$socket = [System.Net.WebSockets.ClientWebSocket]::new()
try {
  $webSocketUrl = [string]$extensionTab.webSocketDebuggerUrl
  $portPattern = [regex]::Escape([string]$DebugPort)
  if ($webSocketUrl -notmatch "^ws://(?:127\.0\.0\.1|localhost|\[::1\]):$portPattern/") {
    throw 'Chrome returned a DevTools endpoint outside the explicitly selected loopback port.'
  }
  try { $socket.ConnectAsync([Uri]$webSocketUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult() }
  catch { throw "Could not attach to the existing Extensions tab over loopback CDP: $($_.Exception.Message)" }
  $inspectExpression = @"
(() => {
  const manager = document.querySelector('extensions-manager');
  const list = manager?.shadowRoot?.querySelector('extensions-item-list');
  const items = [...(list?.shadowRoot?.querySelectorAll('extensions-item') || [])];
  const item = items.find((candidate) => candidate.id === '$BridgeExtensionId');
  if (!item) return null;
  const data = item.data || {};
  return { id: item.id || data.id || '', name: data.name || '', version: data.version || '',
    state: data.state || '', location: data.location || '', path: data.path || '' };
})()
"@
  $installed = Invoke-CdpEvaluation $socket 1 $inspectExpression
  if (!$installed -or $installed.id -ne $BridgeExtensionId -or $installed.name -ne 'Stremio Migaku Bridge') {
    throw 'The selected profile does not show the expected Bridge extension ID/name.'
  }
  if ($installed.state -ne 'ENABLED' -or $installed.location -ne 'UNPACKED' -or !$installed.path) {
    throw 'Bridge must already be enabled and unpacked in the selected profile.'
  }
  $destination = [IO.Path]::GetFullPath($installed.path).TrimEnd('\')
  $actualProfilePath = [IO.Path]::GetFullPath((Join-Path $userData $actualProfile)).TrimEnd('\')
  if ($actualProfilePath -ine $expectedProfile) { throw 'Resolved Chrome profile changed during verification.' }

  $backup = Join-Path $env:TEMP ("stremio-migaku-bridge-before-sync-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  Copy-Item -LiteralPath $destination -Destination $backup -Recurse -Force
  $backupManifest = Get-Content -LiteralPath (Join-Path $backup 'manifest.json') -Raw | ConvertFrom-Json
  if ($backupManifest.name -ne $manifest.name) { throw 'Pre-sync Bridge backup verification failed.' }

  $directories = Get-ChildItem -LiteralPath $source -Directory -Recurse -Force
  foreach ($directory in $directories) {
    $relative = $directory.FullName.Substring($source.TrimEnd('\').Length + 1)
    $targetDirectory = Join-Path $destination $relative
    if (!(Test-Path -LiteralPath $targetDirectory)) { New-Item -ItemType Directory -Path $targetDirectory -Force | Out-Null }
  }
  $files = Get-ChildItem -LiteralPath $source -File -Recurse -Force
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($source.TrimEnd('\').Length + 1)
    Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $destination $relative) -Force
  }
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($source.TrimEnd('\').Length + 1)
    $target = Join-Path $destination $relative
    $expectedHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    if (!(Test-Path -LiteralPath $target) -or (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $expectedHash) {
      throw "Synchronized file hash mismatch: $relative"
    }
  }

  $reloadExpression = @"
(() => {
  const list = document.querySelector('extensions-manager')?.shadowRoot?.querySelector('extensions-item-list');
  const item = [...(list?.shadowRoot?.querySelectorAll('extensions-item') || [])].find((candidate) => candidate.id === '$BridgeExtensionId');
  const button = item?.shadowRoot?.querySelector('#dev-reload-button');
  if (!button) return false;
  button.click();
  return true;
})()
"@
  if (!(Invoke-CdpEvaluation $socket 2 $reloadExpression)) { throw 'Copied files, but Chrome did not expose the existing Bridge Reload button.' }
  Start-Sleep -Milliseconds 1200
  $verified = Invoke-CdpEvaluation $socket 3 $inspectExpression
  if ($verified.version -ne $ExpectedVersion -or $verified.state -ne 'ENABLED' -or $verified.path -ine $installed.path) {
    throw 'Chrome did not verify the expected Bridge version at the same unpacked path after reload.'
  }
  [pscustomobject]@{ status='verified'; version=$verified.version; extensionId=$verified.id; files=$files.Count; sha256Matched=$true; backupRetained=$true } |
    ConvertTo-Json -Compress
} finally { $socket.Dispose() }
