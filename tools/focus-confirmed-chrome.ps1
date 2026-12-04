# Bring the previously confirmed Windows test profile forward without launching or altering a profile.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BridgeWindowFocus {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
}
'@

$process = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -eq 'chrome.exe' -and $_.CommandLine -match 'StremioMigakuBridge\\PlaywrightProfile' -and $_.CommandLine -notmatch '--type='
} | Select-Object -First 1
if (-not $process) { throw 'Confirmed Chrome profile process was not found.' }
$window = Get-Process -Id $process.ProcessId
if (-not $window.MainWindowHandle) { throw 'Confirmed Chrome process has no visible main window.' }
[BridgeWindowFocus]::ShowWindow($window.MainWindowHandle, 3) | Out-Null
Start-Sleep -Milliseconds 120
$focused = [BridgeWindowFocus]::SetForegroundWindow($window.MainWindowHandle)
Start-Sleep -Milliseconds 120
[pscustomobject]@{
  Title = $window.MainWindowTitle
  FocusRequested = $focused
  Foreground = ([BridgeWindowFocus]::GetForegroundWindow() -eq $window.MainWindowHandle)
  Maximized = [BridgeWindowFocus]::IsZoomed($window.MainWindowHandle)
} | ConvertTo-Json -Compress
if (-not [BridgeWindowFocus]::IsZoomed($window.MainWindowHandle)) { throw 'Confirmed Chrome window is not maximized.' }
