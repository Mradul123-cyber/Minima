[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$PayloadDirectory,
  [ValidatePattern('^[a-p]{32}$')][string]$ChromeStoreId,
  [ValidatePattern('^[a-p]{32}$')][string]$EdgeStoreId,
  [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\Minima Board')
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$devId = 'fcochicncnjbmlggbmhnpmdpmchaamjl'
$stores = @{}
if ($ChromeStoreId) { $stores.chrome = $ChromeStoreId }
if ($EdgeStoreId) { $stores.edge = $EdgeStoreId }
if (!$stores.Count -or $stores.Values -contains $devId) { throw 'Use the verified public-store IDs, not the unpacked development ID.' }
$payload = (Resolve-Path -LiteralPath $PayloadDirectory).ProviderPath
$destination = [IO.Path]::GetFullPath($InstallDirectory).TrimEnd('\')
if ($destination -notmatch '^[a-z]:\\' -or
    $destination -ieq $payload -or $destination.StartsWith("$payload\", [StringComparison]::OrdinalIgnoreCase) -or
    $payload.StartsWith("$destination\", [StringComparison]::OrdinalIgnoreCase)) { throw 'Choose a separate local install directory.' }
if (Test-Path -LiteralPath $destination) { throw 'Exit Minima and uninstall the desktop program first. Student data is preserved by uninstall.' }
$binary = Join-Path $payload 'resources\native-host\MinimaFocusHost.exe'
if (!(Test-Path -LiteralPath $binary -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $payload 'Minima.exe') -PathType Leaf) -or
    (!(Test-Path -LiteralPath (Join-Path $payload 'resources\app.asar') -PathType Leaf) -and
     !(Test-Path -LiteralPath (Join-Path $payload 'resources\app\package.json') -PathType Leaf))) {
  throw 'The staged Electron distribution must include Minima.exe, the packaged app, and resources\native-host\MinimaFocusHost.exe.'
}
$verifier = Join-Path $destination 'minima-install.json'
$utf8 = [Text.UTF8Encoding]::new($false)
$endpoint = Join-Path $env:APPDATA 'Minima Board\focus-native-endpoint.json'
$registeredHost = Join-Path $destination 'resources\native-host'
try {
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))
  Copy-Item -LiteralPath $payload -Destination $destination -Recurse
  [IO.File]::WriteAllText((Join-Path $destination 'resources\focus-extension-release.json'), ($stores | ConvertTo-Json -Compress), $utf8)
  [IO.File]::WriteAllText($verifier, (@{app='Minima Board';version=1} | ConvertTo-Json -Compress), $utf8)
  foreach ($script in ('Uninstall-MinimaDesktop.ps1', 'Unregister-FocusHost.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $script) -Destination (Join-Path $destination $script)
  }
  & (Join-Path $PSScriptRoot 'Register-FocusHost.ps1') -HostExecutable (Join-Path $registeredHost 'MinimaFocusHost.exe') -InstallDirectory $registeredHost -EndpointFile $endpoint -ExtensionIds @($stores.Values)
} catch {
  # Only roll back the newly created directory; no user data is under this path.
  if (Test-Path -LiteralPath $destination -PathType Container) {
    & (Join-Path $PSScriptRoot 'Unregister-FocusHost.ps1') -InstallDirectory $registeredHost -ErrorAction Continue
    if ((Resolve-Path -LiteralPath $destination).ProviderPath -ieq $destination) {
      Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction Continue
    }
  }
  throw
}
