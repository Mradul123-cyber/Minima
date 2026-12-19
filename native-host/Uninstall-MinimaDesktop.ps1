[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $PSScriptRoot).ProviderPath
$markerPath = Join-Path $root 'minima-install.json'
if (!(Test-Path -LiteralPath $markerPath -PathType Leaf)) { throw 'Run the uninstaller from an installed Minima Board directory.' }
$marker = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json
if ($marker.app -cne 'Minima Board' -or $marker.version -ne 1 -or $root -notmatch '^[a-z]:\\[^\\]+') { throw 'Unrecognized installation directory.' }
$hostRoot = Join-Path $root 'resources\native-host'
& (Join-Path $root 'Unregister-FocusHost.ps1') -InstallDirectory $hostRoot
# Invoke from outside the install folder so Windows is free to remove it.
Set-Location -LiteralPath $env:LOCALAPPDATA
if ((Resolve-Path -LiteralPath $root).ProviderPath -ine $root) { throw 'Installation path changed.' }
Remove-Item -LiteralPath $root -Recurse -Force
