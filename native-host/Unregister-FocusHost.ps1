[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$InstallDirectory,
  [ValidatePattern('^com\.minima\.focus(?:\.test_[a-f0-9]{16,32})?$')][string]$HostName = 'com.minima.focus'
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$directory = [IO.Path]::GetFullPath($InstallDirectory)
$manifestPath = Join-Path $directory 'native-host.json'
$vendors = 'Software\Google\Chrome\NativeMessagingHosts', 'Software\Microsoft\Edge\NativeMessagingHosts'
$views = if ([Environment]::Is64BitOperatingSystem) { 'Registry32', 'Registry64' } else { 'Default' }
foreach ($view in $views) {
  $user = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', $view)
  try {
    foreach ($vendor in $vendors) {
      $path = "$vendor\$HostName"
      $key = $user.OpenSubKey($path)
      if (!$key) { continue }
      try { $owned = $key.GetValue('') -ieq $manifestPath } finally { $key.Dispose() }
      if ($owned) { $user.DeleteSubKey($path, $false) }
    }
  } finally { $user.Dispose() }
}
# Only remove this exact host's adjacent artifacts. Leave app data and privacy preferences untouched.
if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  $binary = Join-Path $directory 'MinimaFocusHost.exe'
  if ($manifest.name -ceq $HostName -and $manifest.path -ieq $binary) {
    # Stop only the host in this installation, after unregistering it so browsers cannot relaunch it.
    Get-Process -Name MinimaFocusHost -ErrorAction SilentlyContinue | Where-Object { $_.Path -ieq $binary } |
      Stop-Process -ErrorAction SilentlyContinue
    foreach ($artifact in ($manifestPath, (Join-Path $directory 'desktop-endpoint.json'), $binary)) {
      if(Test-Path -LiteralPath $artifact -PathType Leaf) { Remove-Item -LiteralPath $artifact -Force }
    }
  }
}
