[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$HostExecutable,
  [Parameter(Mandatory)][string]$InstallDirectory,
  [Parameter(Mandatory)][string]$EndpointFile,
  [Parameter(Mandatory)][ValidateCount(1,4)][string[]]$ExtensionIds,
  [ValidatePattern('^com\.minima\.focus(?:\.test_[a-f0-9]{16,32})?$')][string]$HostName = 'com.minima.focus'
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($ExtensionIds.Where({ $_ -cnotmatch '^[a-p]{32}$' }).Count -gt 0) { throw 'Provide verified Chrome or Edge extension IDs only.' }
$origins = @($ExtensionIds | Select-Object -Unique | ForEach-Object { "chrome-extension://$_/" })
$source = (Get-Item -LiteralPath $HostExecutable).FullName
$directory = [IO.Path]::GetFullPath($InstallDirectory)
$endpoint = [IO.Path]::GetFullPath($EndpointFile)
if ($directory -notmatch '^[a-z]:\\' -or $endpoint -notmatch '^[a-z]:\\') { throw 'Use local, absolute Windows paths.' }
[void][IO.Directory]::CreateDirectory($directory)
$binary = Join-Path $directory 'MinimaFocusHost.exe'
if ($source -ine $binary) { Copy-Item -LiteralPath $source -Destination $binary -Force }
$manifestPath = Join-Path $directory 'native-host.json'
$utf8 = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText((Join-Path $directory 'desktop-endpoint.json'), (@{endpointFile=$endpoint} | ConvertTo-Json -Compress), $utf8)
[IO.File]::WriteAllText($manifestPath, (@{
  name=$HostName
  description='Minima website activity bridge'
  path=$binary
  type='stdio'
  allowed_origins=$origins
} | ConvertTo-Json -Depth 3 -Compress), $utf8)
$vendors = 'Software\Google\Chrome\NativeMessagingHosts', 'Software\Microsoft\Edge\NativeMessagingHosts'
# Chromium explicitly searches the 32-bit registry view first. Register both on 64-bit Windows.
$views = if ([Environment]::Is64BitOperatingSystem) { 'Registry32', 'Registry64' } else { 'Default' }
foreach($view in $views) {
  $user = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', $view)
  try {
    foreach ($vendor in $vendors) {
      $existing = $user.OpenSubKey("$vendor\$HostName")
      if (!$existing) { continue }
      try {
        if ($existing.GetValue('') -ine $manifestPath) { throw 'A different Minima host is already registered. Uninstall that host before switching builds.' }
      } finally { $existing.Dispose() }
    }
  } finally { $user.Dispose() }
}
foreach($view in $views) {
  $user = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', $view)
  try {
    foreach ($vendor in $vendors) {
      $key = $user.CreateSubKey("$vendor\$HostName")
      try { $key.SetValue('', $manifestPath, [Microsoft.Win32.RegistryValueKind]::String) }
      finally { $key.Dispose() }
    }
  } finally { $user.Dispose() }
}
